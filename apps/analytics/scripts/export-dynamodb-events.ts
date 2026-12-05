import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
  eventCsvColumns,
  eventToCsvRecord,
  quizCatalog,
  toCsv,
  validateQuizEvent,
  type QuizEvent,
} from '@ramen-style/quiz-events'

// Exports v2 events from a DynamoDB table into the event CSV the dashboard
// reads. Read-only: it only runs `aws dynamodb scan`.
//
// Fixes the v1 script, which ran `aws dynamodb scan` through execFileSync with
// Node's default 1 MiB maxBuffer while the AWS CLI auto-paginated the whole
// table into one response: any table over ~1 MiB of JSON failed with ENOBUFS.
// Pages are now bounded with --max-items and followed via NextToken, and each
// page gets an explicit, generous buffer.

export const PAGE_BUFFER_BYTES = 64 * 1024 * 1024

export type AwsRunner = (args: readonly string[]) => Promise<string>

export const runAws: AwsRunner = (args) => new Promise((resolveOutput, reject) => {
  execFile('aws', [...args], { encoding: 'utf8', maxBuffer: PAGE_BUFFER_BYTES }, (error, stdout, stderr) => {
    if (error) reject(new Error(`aws ${args.slice(0, 2).join(' ')} failed: ${stderr.trim() || error.message}`))
    else resolveOutput(stdout)
  })
})

export interface ScanOptions {
  readonly table: string
  readonly region: string
  readonly profile?: string
  readonly pageSize: number
}

type AttributeValue = Record<string, unknown>

export async function scanTable(options: ScanOptions, run: AwsRunner = runAws) {
  const items: Record<string, AttributeValue>[] = []
  let token: string | undefined
  let pages = 0
  do {
    const args = ['dynamodb', 'scan', '--table-name', options.table, '--region', options.region, '--output', 'json',
      '--max-items', String(options.pageSize), '--page-size', String(Math.min(options.pageSize, 1000))]
    if (options.profile) args.push('--profile', options.profile)
    if (token) args.push('--starting-token', token)
    const page = JSON.parse(await run(args)) as { Items?: Record<string, AttributeValue>[]; NextToken?: string }
    items.push(...(page.Items ?? []))
    token = page.NextToken
    pages += 1
  } while (token)
  return { items, pages }
}

export function unmarshall(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const attribute = value as Record<string, unknown>
  if ('S' in attribute) return attribute.S
  if ('N' in attribute) return Number(attribute.N)
  if ('BOOL' in attribute) return Boolean(attribute.BOOL)
  if ('NULL' in attribute) return null
  if ('M' in attribute) return unmarshallItem(attribute.M as Record<string, unknown>)
  if ('L' in attribute) return (attribute.L as unknown[]).map(unmarshall)
  if ('SS' in attribute) return attribute.SS
  if ('NS' in attribute) return (attribute.NS as string[]).map(Number)
  return value
}

export function unmarshallItem(item: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, unmarshall(value)]))
}

export interface ConversionResult {
  readonly events: QuizEvent[]
  readonly legacy: number
  readonly invalid: { readonly eventId: string | undefined; readonly codes: readonly string[] }[]
}

/**
 * Keeps items that pass the v2 contract. Items without schemaVersion 2 are v1
 * (39-question) events: they are archived as-is in DynamoDB and not converted.
 */
export function convertItems(items: readonly Record<string, unknown>[]): ConversionResult {
  const events: QuizEvent[] = []
  const invalid: { eventId: string | undefined; codes: string[] }[] = []
  let legacy = 0
  for (const item of items) {
    const record = unmarshallItem(item)
    if (record.schemaVersion !== 2) {
      legacy += 1
      continue
    }
    if (typeof record.payload === 'string') {
      try {
        record.payload = JSON.parse(record.payload)
      } catch {
        // validation reports the string payload
      }
    }
    const candidate = Object.fromEntries(Object.entries(record).filter(([key]) => [
      'eventId', 'eventType', 'schemaVersion', 'app', 'appVersion', 'questionnaireVersion', 'resultVersion',
      'quizRunId', 'locale', 'createdAt', 'isTest', 'payload',
    ].includes(key)))
    if (!('quizRunId' in candidate)) candidate.quizRunId = null
    const result = validateQuizEvent(candidate, { catalog: quizCatalog })
    if (result.ok && result.event) events.push(result.event)
    else {
      invalid.push({
        eventId: typeof record.eventId === 'string' ? record.eventId : undefined,
        codes: [...new Set(result.diagnostics.filter(({ severity }) => severity === 'error').map(({ code }) => code))],
      })
    }
  }
  events.sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))
  return { events, legacy, invalid }
}

export function filterSince(events: readonly QuizEvent[], since: string | undefined) {
  return since ? events.filter(({ createdAt }) => createdAt >= since) : [...events]
}

async function main(argv: readonly string[]) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      table: { type: 'string' },
      region: { type: 'string' },
      profile: { type: 'string' },
      output: { type: 'string' },
      since: { type: 'string' },
      'page-size': { type: 'string' },
    },
  })
  const table = values.table ?? process.env.RAMEN_EVENTS_TABLE
  const region = values.region ?? process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION
  if (!table || !region) {
    console.error('usage: export-dynamodb-events.ts --table <name> --region <aws-region> [--profile <p>] [--since <ISO time>] [--output <file.csv>] [--page-size 500]')
    return 2
  }
  const pageSize = Number(values['page-size'] ?? 500)
  if (!Number.isInteger(pageSize) || pageSize < 1) {
    console.error('--page-size must be a positive integer')
    return 2
  }
  const { items, pages } = await scanTable({ table, region, pageSize, ...(values.profile ? { profile: values.profile } : {}) })
  const converted = convertItems(items)
  const events = filterSince(converted.events, values.since)
  const output = resolve(values.output ?? `exports/ramen-events-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`)
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, toCsv(eventCsvColumns, events.map(eventToCsvRecord)), 'utf8')
  console.log(`scanned ${items.length} item(s) in ${pages} page(s) from ${table} (${region})`)
  console.log(`exported ${events.length} v2 event(s); skipped ${converted.legacy} archived v1 item(s) and ${converted.invalid.length} invalid item(s)`)
  for (const item of converted.invalid.slice(0, 20)) console.warn(`  invalid ${item.eventId ?? '(no eventId)'}: ${item.codes.join(', ')}`)
  console.log(output)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code
  }, (error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
