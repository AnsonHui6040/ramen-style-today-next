import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import type { ShopDiagnostic } from './diagnostics.js'
import { normalizeRegion, type NormalizedRegion } from './normalize.js'
import { publishFiles } from './publish.js'
import type { TypeProfile } from './schema.js'
import { validateRegions } from './validate.js'
import { readWorkbook } from './xlsx/workbook.js'

export const repositoryRoot = resolve(import.meta.dirname, '../..')

export const shopDataPaths = {
  excelDir: 'data/shops/excel',
  typeProfiles: 'data/shops/type-profiles.json',
  publishConfig: 'data/shops/publish.json',
  generatedDir: 'data/shops/generated',
  legacyBaseline: 'data/shops/legacy-baseline.json',
} as const

const styleCodePattern = /^[CR][KW][LH][FT]$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseTypeProfiles(input: unknown, source: string): { profiles: TypeProfile[]; diagnostics: ShopDiagnostic[] } {
  const diagnostics: ShopDiagnostic[] = []
  const fail = (message: string) => diagnostics.push({ code: 'META_INVALID', severity: 'error', source, message })
  if (!Array.isArray(input)) {
    fail('type-profiles.json must be an array')
    return { profiles: [], diagnostics }
  }
  const profiles: TypeProfile[] = []
  input.forEach((item, index) => {
    if (!isRecord(item)
      || typeof item.code !== 'string' || !styleCodePattern.test(item.code)
      || typeof item.name !== 'string' || typeof item.family !== 'string'
      || typeof item.summary !== 'string' || !isRecord(item.axisLabels)
      || !Array.isArray(item.ingredientTags)
      || !item.ingredientTags.every((tag) => typeof tag === 'string')) {
      fail(`profile ${index} must have code (e.g. CKLF), name, family, summary, axisLabels and ingredientTags`)
      return
    }
    profiles.push(item as unknown as TypeProfile)
  })
  const codes = new Set(profiles.map(({ code }) => code))
  if (codes.size !== profiles.length) fail('type-profiles.json has duplicate codes')
  if (codes.size !== 16) fail(`type-profiles.json must define the 16 finder codes, found ${codes.size}`)
  return { profiles, diagnostics }
}

export function parsePublishConfig(input: unknown, source: string) {
  const timestamp = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/
  if (!isRecord(input) || typeof input.metaUpdatedAt !== 'string' || !timestamp.test(input.metaUpdatedAt)) {
    return {
      metaUpdatedAt: undefined,
      diagnostics: [{
        code: 'META_INVALID' as const,
        severity: 'error' as const,
        source,
        message: 'publish.json needs "metaUpdatedAt" (ISO date or UTC timestamp written to meta.json)',
      }],
    }
  }
  return { metaUpdatedAt: input.metaUpdatedAt, diagnostics: [] }
}

export interface ShopBuildResult {
  readonly files: Map<string, string>
  readonly regions: readonly NormalizedRegion[]
  readonly diagnostics: readonly ShopDiagnostic[]
}

export interface WorkbookInput {
  /** Repository-relative path, e.g. data/shops/excel/04-taichung.xlsx. */
  readonly source: string
  readonly data: Buffer
}

export function buildShopDataFromInputs(
  workbooks: readonly WorkbookInput[],
  profileInput: unknown,
  publishInput: unknown,
): ShopBuildResult {
  const profileResult = parseTypeProfiles(profileInput, shopDataPaths.typeProfiles)
  const config = parsePublishConfig(publishInput, shopDataPaths.publishConfig)
  const profilesByCode = new Map(profileResult.profiles.map((profile) => [profile.code, profile]))
  const diagnostics: ShopDiagnostic[] = [...profileResult.diagnostics, ...config.diagnostics]
  const regions: NormalizedRegion[] = []
  const ordered = [...workbooks].sort((left, right) => (left.source < right.source ? -1 : 1))
  ordered.forEach((workbook, order) => {
    try {
      const region = normalizeRegion(readWorkbook(workbook.data), workbook.source, order, profilesByCode)
      regions.push(region)
      diagnostics.push(...region.diagnostics)
    } catch (error) {
      diagnostics.push({
        code: 'WORKBOOK_UNREADABLE',
        severity: 'error',
        source: workbook.source,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  })
  diagnostics.push(...validateRegions(regions, profilesByCode))
  const models = regions.flatMap(({ model }) => (model ? [model] : []))
  const files = config.metaUpdatedAt
    ? publishFiles(models, profileResult.profiles, config.metaUpdatedAt)
    : new Map<string, string>()
  return { files, regions, diagnostics }
}

export function readWorkbookInputs(root = repositoryRoot): WorkbookInput[] {
  const directory = join(root, shopDataPaths.excelDir)
  return readdirSync(directory)
    .filter((file) => file.endsWith('.xlsx') && !file.startsWith('~$'))
    .sort()
    .map((file) => ({
      source: `${shopDataPaths.excelDir}/${file}`,
      data: readFileSync(join(directory, file)),
    }))
}

export function buildShopData(root = repositoryRoot): ShopBuildResult {
  return buildShopDataFromInputs(
    readWorkbookInputs(root),
    JSON.parse(readFileSync(join(root, shopDataPaths.typeProfiles), 'utf8')),
    JSON.parse(readFileSync(join(root, shopDataPaths.publishConfig), 'utf8')),
  )
}
