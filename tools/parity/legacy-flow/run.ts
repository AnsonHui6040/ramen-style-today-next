import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { legacyBaseline, verifyLegacyCheckout } from '../exhaustive/legacy-oracle.js'
import { classifyFlowRow, classifyRestoreRow, flowClasses, restoreClasses } from './classify.js'
import { createCodexFlowEngine } from './codex-engine.js'
import { restoreLegacyRaw } from './codex-restore.js'
import { record, RowDigest, tally } from './compare.js'
import {
  legacyFlowFixturePath,
  legacyFlowProjection,
  readLegacyFlowFixture,
  type LegacyFlowFixture,
} from './fixture.js'
import { legacyFlowSourceHashes, loadLegacyFlowEngine } from './legacy-engine.js'
import { loadLegacyRestoreOracle } from './legacy-restore.js'
import { buildRestoreScenarios } from './restore-scenarios.js'
import { buildTables, digestTables } from './scenarios.js'

const usage = `usage: tsx tools/parity/legacy-flow/run.ts
  --legacy-checkout <absolute path> [--write]   compare with the frozen legacy app (and freeze digests)
  --check [--sample]                            offline: reproduce the frozen digests with this line`

/** Every `sampleStride`-th restore scenario is replayed by the sampled offline check. */
export const sampleStride = 16

export function codexRestoreRow(index: number, raw: string | null) {
  const restored = restoreLegacyRaw(raw)
  return [index, restored.status, restored.answers, restored.complete, restored.resumeQuestionId, restored.repairs]
}

/** Offline: this line's flow tables and restore rows against the frozen digests. */
export function checkOffline(fixture: LegacyFlowFixture, { sample }: { readonly sample: boolean }) {
  const problems: string[] = []
  const codexTables = digestTables(buildTables(createCodexFlowEngine()))
  for (const [section, frozen] of Object.entries(fixture.flow)) {
    const received = codexTables[section]
    if (!received || received.sha256 !== frozen.codex.sha256 || received.count !== frozen.codex.count) {
      problems.push(`flow section ${section} differs from the frozen codex digest`)
    }
  }
  const scenarios = buildRestoreScenarios()
  if (scenarios.length !== fixture.restore.scenarios) problems.push('restore scenario count changed')
  const digest = new RowDigest()
  scenarios.forEach((raw, index) => {
    if (!sample || index % fixture.restore.sampleStride === 0) digest.add(codexRestoreRow(index, raw))
  })
  const received = digest.result()
  const frozen = sample ? fixture.restore.codexSample : fixture.restore.codex
  if (received.sha256 !== frozen.sha256 || received.count !== frozen.count) {
    problems.push(`restore ${sample ? 'sample' : 'rows'} differ from the frozen codex digest`)
  }
  return { problems, flowSections: Object.keys(fixture.flow).length, restoreRows: received.count }
}

export async function compareWithLegacy(legacyRoot: string) {
  verifyLegacyCheckout(legacyRoot)
  const sourceHashes = legacyFlowSourceHashes(legacyRoot)
  const legacyEngine = await loadLegacyFlowEngine(legacyRoot)
  const codexEngine = createCodexFlowEngine()
  const legacyTables = buildTables(legacyEngine)
  const codexTables = buildTables(codexEngine)
  const legacyDigests = digestTables(legacyTables)
  const codexDigests = digestTables(codexTables)
  const flow: LegacyFlowFixture['flow'] = {}
  const examples: Record<string, unknown> = {}
  for (const section of Object.keys(legacyTables)) {
    const legacyRows = legacyTables[section]!
    const codexRows = codexTables[section]!
    if (legacyRows.length !== codexRows.length) throw new Error(`flow section ${section} row counts differ`)
    const classes = tally()
    legacyRows.forEach((row, index) => {
      const name = classifyFlowRow(section, row, codexRows[index], legacyEngine)
      record(classes, name, () => ({ legacy: row, codex: codexRows[index] }))
    })
    flow[section] = { legacy: legacyDigests[section]!, codex: codexDigests[section]!, classes: classes.counts }
    examples[`flow.${section}`] = classes.examples
  }

  const oracle = await loadLegacyRestoreOracle(legacyRoot)
  const scenarios = buildRestoreScenarios()
  const legacyDigest = new RowDigest()
  const codexDigest = new RowDigest()
  const codexSample = new RowDigest()
  const restoreTally = tally()
  const classNames = Object.keys(restoreClasses)
  let categories = ''
  scenarios.forEach((raw, index) => {
    const legacy = oracle.restore(raw)
    const codex = restoreLegacyRaw(raw)
    const codexRow = codexRestoreRow(index, raw)
    legacyDigest.add([index, legacy, oracle.completable(legacy.answers)])
    codexDigest.add(codexRow)
    if (index % sampleStride === 0) codexSample.add(codexRow)
    const name = classifyRestoreRow(oracle, legacyEngine, raw, legacy, codex)
    record(restoreTally, name, () => ({ index, raw, legacy, codex }))
    categories += classNames.indexOf(name).toString(36)
  })
  const fixture: LegacyFlowFixture = {
    schemaVersion: 1,
    projection: legacyFlowProjection,
    legacy: { ...legacyBaseline, sourceHashes },
    flow,
    restore: {
      scenarios: scenarios.length,
      sampleStride,
      legacy: legacyDigest.result(),
      codex: codexDigest.result(),
      codexSample: codexSample.result(),
      classes: restoreTally.counts,
      categories,
    },
  }
  examples.restore = restoreTally.examples
  const unclassified = Object.values(flow).reduce((total, section) => total + (section.classes.unclassified ?? 0), 0)
    + (restoreTally.counts.unclassified ?? 0)
  return { fixture, examples, unclassified }
}

export async function main(argv: readonly string[]) {
  const legacyIndex = argv.indexOf('--legacy-checkout')
  if (legacyIndex >= 0) {
    const legacyRoot = argv[legacyIndex + 1] ?? process.env.LEGACY_CHECKOUT
    if (!legacyRoot || !isAbsolute(legacyRoot)) throw new Error(usage)
    const { fixture, examples, unclassified } = await compareWithLegacy(resolve(legacyRoot))
    const summary = {
      mode: 'legacy',
      flow: Object.fromEntries(Object.entries(fixture.flow).map(([section, value]) => [section, value.classes])),
      restore: { scenarios: fixture.restore.scenarios, classes: fixture.restore.classes },
      classDescriptions: { flow: flowClasses, restore: restoreClasses },
      unclassified,
    }
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
    if (unclassified > 0) {
      process.stderr.write(`${JSON.stringify(examples, null, 2).slice(0, 20000)}\n`)
      process.exitCode = 1
      return
    }
    if (argv.includes('--write')) {
      mkdirSync(dirname(legacyFlowFixturePath), { recursive: true })
      writeFileSync(legacyFlowFixturePath, `${JSON.stringify(fixture, null, 2)}\n`)
    } else if (existsSync(legacyFlowFixturePath)
      && JSON.stringify(readLegacyFlowFixture()) !== JSON.stringify(fixture)) {
      process.stderr.write('legacy comparison differs from the committed fixture\n')
      process.exitCode = 1
    }
    return
  }
  if (!argv.includes('--check')) throw new Error(usage)
  const result = checkOffline(readLegacyFlowFixture(), { sample: argv.includes('--sample') })
  process.stdout.write(`${JSON.stringify({ mode: 'check', ...result }, null, 2)}\n`)
  if (result.problems.length) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
