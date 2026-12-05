import { posix } from 'node:path'

import type { ShopDiagnostic, ShopDiagnosticCode } from './diagnostics.js'
import {
  metaColumns,
  publishSchemas,
  seedColumns,
  sheetNames,
  shopColumnAliases,
  shopColumns,
  shopStatuses,
  styleLookupColumns,
  unpublishedShopColumns,
  type DistrictAreas,
  type PublishSchema,
  type PublishedShop,
  type RegionModel,
  type ShopColumn,
  type ShopStatus,
  type TypeProfile,
} from './schema.js'
import { excelSerialToIsoDate, type CellValue, type Workbook } from './xlsx/workbook.js'

export interface SheetRow {
  readonly rowNumber: number
  readonly values: ReadonlyMap<string, CellValue>
}

export interface ShopProvenance {
  readonly source: string
  readonly sheet: string
  readonly row: number
}

export interface NormalizedRegion {
  readonly model: RegionModel | undefined
  readonly provenance: ReadonlyMap<string, ShopProvenance>
  /** Every shop_id that appears in a shop sheet, including drafts. */
  readonly allShopIds: readonly { readonly shopId: string; readonly at: ShopProvenance }[]
  readonly seedDistricts: ReadonlySet<string>
  readonly styleLookup: readonly SheetRow[]
  readonly diagnostics: readonly ShopDiagnostic[]
}

/** Parsed but unpublished shop-finder columns; zeros are preserved. */
export interface ShopExtras {
  readonly sourceType: string
  readonly styleConfidence: number | null
  readonly rating: number | null
  readonly ratingCount: number | null
  readonly priceMin: number | null
  readonly priceMax: number | null
  readonly priceRangeLabel: string
  readonly phone: string
}

const maxLengths: Partial<Record<ShopColumn, number>> = {
  shop_id: 80,
  district: 50,
  area_tag: 80,
  name_zh: 120,
  name_original: 120,
  style_4char: 80,
  address: 240,
  open_hours: 500,
  website: 1000,
  map_url: 1000,
  source_urls: 4000,
  notes: 1000,
  price_range_label: 50,
  phone: 50,
}

const shopIdPattern = /^[a-z0-9][a-z0-9-]{1,79}$/
const regionCodePattern = /^[a-z][a-z0-9-]{1,39}$/
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/
const isoDateTimePattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/
const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const placeholderPattern = /example|範例|示例|測試店/i

/** Removes control characters (keeping tab/newline) and trims, like shop-finder. */
export function normalizeText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return ''
  // eslint-disable-next-line no-control-regex
  return String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
}

function isBlank(value: CellValue | undefined) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

/**
 * First present value among a column and its aliases. Only blank cells fall
 * through, so a real 0 or false is kept (shop-finder's `a || b` lost zeros).
 */
export function pickCell(row: SheetRow, column: string, aliases: readonly string[] = []): CellValue {
  for (const key of [column, ...aliases]) {
    const value = row.values.get(key)
    if (!isBlank(value)) return value ?? null
  }
  return null
}

export type ParsedNumber = { readonly ok: true; readonly value: number | null } | { readonly ok: false }

export function parseNumberCell(value: CellValue): ParsedNumber {
  if (isBlank(value)) return { ok: true, value: null }
  if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value } : { ok: false }
  if (typeof value === 'string' && numberPattern.test(value.trim())) {
    return { ok: true, value: Number(value.trim()) }
  }
  return { ok: false }
}

function splitList(value: string, separator: RegExp) {
  return value.split(separator).map((item) => item.trim()).filter(Boolean)
}

export function readSheetRows(
  workbook: Workbook,
  sheetName: string,
): { header: readonly string[]; rows: readonly SheetRow[] } | undefined {
  const sheet = workbook.sheets.find(({ name }) => name === sheetName)
  if (!sheet) return undefined
  const [headerRow = [], ...body] = sheet.rows
  const header = headerRow.map((cell) => normalizeText(cell))
  const rows: SheetRow[] = []
  body.forEach((cells, index) => {
    if (cells.every((cell) => isBlank(cell))) return
    const values = new Map<string, CellValue>()
    header.forEach((name, column) => {
      if (name) values.set(name, cells[column] ?? null)
    })
    rows.push({ rowNumber: index + 2, values })
  })
  return { header, rows }
}

interface Context {
  readonly source: string
  readonly diagnostics: ShopDiagnostic[]
}

function report(
  context: Context,
  code: ShopDiagnosticCode,
  message: string,
  details: Partial<Pick<ShopDiagnostic, 'sheet' | 'row' | 'column' | 'shopId' | 'severity'>> = {},
) {
  context.diagnostics.push({
    code,
    severity: details.severity ?? 'error',
    source: context.source,
    message,
    ...(details.sheet === undefined ? {} : { sheet: details.sheet }),
    ...(details.row === undefined ? {} : { row: details.row }),
    ...(details.column === undefined ? {} : { column: details.column }),
    ...(details.shopId === undefined ? {} : { shopId: details.shopId }),
  })
}

function checkHeader(
  context: Context,
  sheet: string,
  header: readonly string[],
  expected: readonly string[],
  aliases: Readonly<Record<string, readonly string[] | undefined>> = {},
) {
  const known = new Set([...expected, ...Object.values(aliases).flatMap((names) => names ?? [])])
  for (const column of expected) {
    if (!header.includes(column) && !(aliases[column] ?? []).some((alias) => header.includes(alias))) {
      report(context, 'COLUMN_MISSING', `column "${column}" is missing`, { sheet, column })
    }
  }
  for (const column of header) {
    if (column && !known.has(column)) {
      report(context, 'COLUMN_UNKNOWN', `column "${column}" is not part of the template and is ignored`, {
        sheet,
        column,
        severity: 'warning',
      })
    }
  }
}

function regionCodeFromFile(source: string) {
  return posix.basename(source, '.xlsx').replace(/^\d+-/, '')
}

export function readMeta(workbook: Workbook, context: Context) {
  const sheet = readSheetRows(workbook, sheetNames.meta)
  if (!sheet) {
    report(context, 'SHEET_MISSING', `sheet "${sheetNames.meta}" is missing`, { sheet: sheetNames.meta })
    return undefined
  }
  checkHeader(context, sheetNames.meta, sheet.header, metaColumns)
  const row = sheet.rows[0]
  if (!row) {
    report(context, 'META_INVALID', 'meta sheet needs one data row', { sheet: sheetNames.meta })
    return undefined
  }
  const at = { sheet: sheetNames.meta, row: row.rowNumber }
  const regionCode = normalizeText(pickCell(row, 'region_code'))
  const regionName = normalizeText(pickCell(row, 'region_name'))
  const updatedAt = normalizeText(pickCell(row, 'last_update'))
  const schema = normalizeText(pickCell(row, 'publish_schema')) as PublishSchema
  let ok = true
  if (!regionCodePattern.test(regionCode)) {
    report(context, 'META_INVALID', 'region_code must be lower-case letters, digits and hyphens', { ...at, column: 'region_code' })
    ok = false
  } else if (regionCode !== regionCodeFromFile(context.source)) {
    report(context, 'REGION_CODE_MISMATCH', `region_code "${regionCode}" does not match the file name`, { ...at, column: 'region_code' })
    ok = false
  }
  if (!regionName) {
    report(context, 'META_INVALID', 'region_name is required', { ...at, column: 'region_name' })
    ok = false
  }
  if (!isoDateTimePattern.test(updatedAt) || Number.isNaN(Date.parse(updatedAt))) {
    report(context, 'META_INVALID', 'last_update must be an ISO date (YYYY-MM-DD) or UTC timestamp; it becomes the region updatedAt', { ...at, column: 'last_update' })
    ok = false
  }
  if (!(publishSchemas as readonly string[]).includes(schema)) {
    report(context, 'META_INVALID', `publish_schema must be one of: ${publishSchemas.join(', ')}`, { ...at, column: 'publish_schema' })
    ok = false
  }
  const position: number[] = []
  for (const [column, min, max, integer] of [
    ['default_center_lat', -90, 90, false],
    ['default_center_lng', -180, 180, false],
    ['default_zoom', 1, 19, true],
  ] as const) {
    const parsed = parseNumberCell(pickCell(row, column))
    if (!parsed.ok || parsed.value === null || parsed.value < min || parsed.value > max
      || (integer && !Number.isInteger(parsed.value))) {
      report(context, 'META_INVALID', `${column} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`, { ...at, column })
      ok = false
    } else {
      position.push(parsed.value)
    }
  }
  if (!ok) return undefined
  return {
    regionCode,
    regionName,
    updatedAt,
    publishSchema: schema,
    defaultMap: { lat: position[0]!, lng: position[1]!, zoom: position[2]! },
    row: row.rowNumber,
  }
}

function readSeed(workbook: Workbook, context: Context) {
  const sheet = readSheetRows(workbook, sheetNames.seed)
  if (!sheet) {
    report(context, 'SHEET_MISSING', `sheet "${sheetNames.seed}" is missing`, { sheet: sheetNames.seed })
    return []
  }
  checkHeader(context, sheetNames.seed, sheet.header, seedColumns)
  // Same grouping as shop-finder: first-seen district order, unique areas.
  const districts = new Map<string, Set<string>>()
  for (const row of sheet.rows) {
    const district = normalizeText(pickCell(row, 'district'))
    const area = normalizeText(pickCell(row, 'area_tag'))
    if (!district) continue
    if (!districts.has(district)) districts.set(district, new Set())
    if (area) districts.get(district)!.add(area)
  }
  return [...districts].map(([district, areas]): DistrictAreas => ({ district, areas: [...areas] }))
}

function checkHttps(
  value: string,
  context: Context,
  at: { sheet: string; row: number; column: string; shopId: string },
) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname) return true
  } catch {
    // reported below
  }
  report(context, 'SHOP_URL_NOT_HTTPS', `"${value}" is not a valid https URL`, at)
  return false
}

function normalizeShopRow(
  row: SheetRow,
  sheet: string,
  meta: NonNullable<ReturnType<typeof readMeta>>,
  profiles: ReadonlyMap<string, TypeProfile>,
  context: Context,
): { shop: PublishedShop; extras: ShopExtras } | undefined {
  const shopId = normalizeText(pickCell(row, 'shop_id', shopColumnAliases.shop_id))
  const at = (column: ShopColumn) => ({ sheet, row: row.rowNumber, column, shopId })
  const text = (column: ShopColumn) => {
    const value = normalizeText(pickCell(row, column, shopColumnAliases[column]))
    const limit = maxLengths[column]
    if (limit !== undefined && value.length > limit) {
      report(context, 'SHOP_FIELD_TOO_LONG', `${column} is longer than ${limit} characters`, at(column))
    }
    return value
  }
  const errorsBefore = context.diagnostics.filter(({ severity }) => severity === 'error').length
  const required = (column: ShopColumn, value: string) => {
    if (!value) report(context, 'SHOP_FIELD_REQUIRED', `${column} is required for a published shop`, at(column))
    return value
  }

  if (!shopIdPattern.test(shopId)) {
    report(context, 'SHOP_FIELD_INVALID', 'shop_id must be 2–80 lower-case letters, digits or hyphens', at('shop_id'))
  }
  const regionValue = text('region')
  if (regionValue && regionValue !== meta.regionName) {
    report(context, 'SHOP_REGION_MISMATCH', `region "${regionValue}" differs from meta region_name "${meta.regionName}"`, at('region'))
  }
  const district = required('district', text('district'))
  const areaTag = text('area_tag')
  let name = text('name_zh')
  const nameOriginal = text('name_original')
  if (!name && nameOriginal) {
    report(context, 'SHOP_FIELD_REQUIRED', 'name_zh is empty; name_original is used as the display name', { ...at('name_zh'), severity: 'warning' })
    name = nameOriginal
  }
  required('name_zh', name)

  const styleCode = required('style_code', text('style_code').toUpperCase())
  if (styleCode && !profiles.has(styleCode)) {
    report(context, 'SHOP_STYLE_CODE_INVALID', `style_code "${styleCode}" is not one of the 16 finder codes`, at('style_code'))
  }
  let styleCodes = splitList(text('style_codes').toUpperCase(), /[\s,、|;]+/)
  if (styleCodes.length === 0 && styleCode) {
    report(context, 'SHOP_STYLE_CODES_DEFAULTED', 'style_codes is empty; using [style_code]', { ...at('style_codes'), severity: 'warning' })
    styleCodes = [styleCode]
  }
  for (const code of styleCodes) {
    if (!profiles.has(code)) {
      report(context, 'SHOP_STYLE_CODE_INVALID', `style_codes entry "${code}" is not one of the 16 finder codes`, at('style_codes'))
    }
  }
  if (new Set(styleCodes).size !== styleCodes.length) {
    report(context, 'SHOP_FIELD_INVALID', 'style_codes contains duplicates', at('style_codes'))
  }
  if (styleCode && !styleCodes.includes(styleCode)) {
    report(context, 'SHOP_STYLE_CODE_INVALID', 'style_codes must include style_code', at('style_codes'))
  }
  const profile = profiles.get(styleCode)
  const style4char = text('style_4char') || profile?.name || ''
  if (profile && style4char !== profile.name) {
    report(context, 'SHOP_STYLE_LABEL_MISMATCH', `style_4char "${style4char}" differs from the ${styleCode} profile name "${profile.name}"`, { ...at('style_4char'), severity: 'warning' })
  }

  const address = required('address', text('address'))
  const coordinates: number[] = []
  for (const column of ['lat', 'lng'] as const) {
    const parsed = parseNumberCell(pickCell(row, column))
    if (!parsed.ok) report(context, 'SHOP_FIELD_INVALID', `${column} must be a number`, at(column))
    else if (parsed.value === null) report(context, 'SHOP_FIELD_REQUIRED', `${column} is required for a published shop`, at(column))
    else coordinates.push(parsed.value)
  }

  const website = required('website', text('website'))
  if (website) checkHttps(website, context, at('website'))
  const mapUrl = required('map_url', text('map_url'))
  if (mapUrl) checkHttps(mapUrl, context, at('map_url'))
  const sourceUrls = splitList(text('source_urls'), /\s+/)
  if (sourceUrls.length === 0) {
    report(context, 'SHOP_FIELD_REQUIRED', 'source_urls needs at least one https URL (one per line)', at('source_urls'))
  }
  sourceUrls.forEach((url) => checkHttps(url, context, at('source_urls')))
  if (website && sourceUrls.length && !sourceUrls.includes(website)) {
    report(context, 'SHOP_WEBSITE_NOT_SOURCED', 'source_urls must include the website URL', at('source_urls'))
  }
  if (sourceUrls.length && !sourceUrls.some((url) => url.startsWith('https://www.openstreetmap.org/'))) {
    report(context, 'SHOP_OSM_SOURCE_MISSING', 'source_urls must include an OpenStreetMap source', at('source_urls'))
  }

  const verifiedCell = pickCell(row, 'last_verified', shopColumnAliases.last_verified)
  const verifiedAt = typeof verifiedCell === 'number' ? excelSerialToIsoDate(verifiedCell) : normalizeText(verifiedCell)
  if (!verifiedAt) {
    report(context, 'SHOP_FIELD_REQUIRED', 'last_verified is required (YYYY-MM-DD)', at('last_verified'))
  } else if (!isoDatePattern.test(verifiedAt) || Number.isNaN(Date.parse(verifiedAt))) {
    report(context, 'SHOP_FIELD_INVALID', 'last_verified must be a YYYY-MM-DD date', at('last_verified'))
  }

  const openHours = text('open_hours')
  const notes = text('notes')
  if (placeholderPattern.test(`${name} ${nameOriginal} ${notes}`)) {
    report(context, 'SHOP_PLACEHOLDER', 'name or notes look like placeholder data (example/範例/示例/測試店)', at('name_zh'))
  }
  for (const [column, value] of [['name_zh', name], ['address', address], ['district', district]] as const) {
    if (/[\r\n\t]/.test(value)) report(context, 'SHOP_FIELD_INVALID', `${column} must be a single line`, at(column))
  }

  const extrasNumber = (column: ShopColumn, min: number, max: number, integer = false) => {
    const parsed = parseNumberCell(pickCell(row, column, shopColumnAliases[column]))
    if (!parsed.ok || (parsed.value !== null
      && (parsed.value < min || parsed.value > max || (integer && !Number.isInteger(parsed.value))))) {
      report(context, 'SHOP_FIELD_INVALID', `${column} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`, at(column))
      return null
    }
    return parsed.value
  }
  const extras: ShopExtras = {
    sourceType: text('source_type') || 'manual',
    styleConfidence: extrasNumber('style_confidence', 0, 100),
    rating: extrasNumber('rating', 0, 5),
    ratingCount: extrasNumber('rating_count', 0, Number.MAX_SAFE_INTEGER, true),
    priceMin: extrasNumber('price_min', 0, Number.MAX_SAFE_INTEGER, true),
    priceMax: extrasNumber('price_max', 0, Number.MAX_SAFE_INTEGER, true),
    priceRangeLabel: text('price_range_label'),
    phone: text('phone'),
  }
  for (const column of unpublishedShopColumns) {
    if (column === 'source_type' || column === 'editor_note') continue
    if (!isBlank(pickCell(row, column, shopColumnAliases[column]))) {
      report(context, 'SHOP_UNPUBLISHED_COLUMN', `${column} is kept for reference but is not published by the curated schema`, { ...at(column), severity: 'warning' })
    }
  }

  const errorsAfter = context.diagnostics.filter(({ severity }) => severity === 'error').length
  if (errorsAfter > errorsBefore || coordinates.length !== 2) return undefined
  const shop: PublishedShop = {
    shopId,
    status: 'published',
    region: meta.regionName,
    regionCode: meta.regionCode,
    district,
    ...(areaTag ? { areaTag } : {}),
    name,
    ...(nameOriginal ? { nameOriginal } : {}),
    styleCode,
    styleCodes,
    style4char,
    styleFamily: profile?.family ?? '',
    address,
    lat: coordinates[0]!,
    lng: coordinates[1]!,
    ...(openHours ? { openHours } : {}),
    website,
    mapUrl,
    sourceUrls,
    verifiedAt,
    ...(notes ? { notes } : {}),
  }
  return { shop, extras }
}

function readStatus(row: SheetRow, sheet: string, context: Context, warnBlank: boolean): ShopStatus | undefined {
  const raw = normalizeText(pickCell(row, 'status')).toLowerCase()
  const shopId = normalizeText(pickCell(row, 'shop_id', shopColumnAliases.shop_id))
  if (!raw) {
    if (warnBlank) {
      report(context, 'SHOP_STATUS_BLANK', 'status is blank; the row is treated as draft', {
        sheet, row: row.rowNumber, column: 'status', severity: 'warning', ...(shopId ? { shopId } : {}),
      })
    }
    return 'draft'
  }
  if (!(shopStatuses as readonly string[]).includes(raw)) {
    report(context, 'SHOP_STATUS_INVALID', `status must be one of: ${shopStatuses.join(', ')}`, {
      sheet, row: row.rowNumber, column: 'status', ...(shopId ? { shopId } : {}),
    })
    return undefined
  }
  return raw as ShopStatus
}

export function normalizeRegion(
  workbook: Workbook,
  source: string,
  order: number,
  profiles: ReadonlyMap<string, TypeProfile>,
): NormalizedRegion {
  const context: Context = { source, diagnostics: [] }
  for (const name of Object.values(sheetNames)) {
    if (!workbook.sheets.some((sheet) => sheet.name === name)) {
      if (name === sheetNames.meta || name === sheetNames.seed) continue
      report(context, 'SHEET_MISSING', `sheet "${name}" is missing`, { sheet: name, severity: name === sheetNames.main ? 'error' : 'warning' })
    }
  }
  const meta = readMeta(workbook, context)
  const districts = readSeed(workbook, context)
  const styleLookupSheet = readSheetRows(workbook, sheetNames.styleLookup)
  if (styleLookupSheet) checkHeader(context, sheetNames.styleLookup, styleLookupSheet.header, styleLookupColumns)

  const shops: PublishedShop[] = []
  const provenance = new Map<string, ShopProvenance>()
  const allShopIds: { shopId: string; at: ShopProvenance }[] = []
  for (const sheet of [sheetNames.main, sheetNames.manual]) {
    const table = readSheetRows(workbook, sheet)
    if (!table) continue
    checkHeader(context, sheet, table.header, shopColumns, shopColumnAliases)
    for (const row of table.rows) {
      const shopId = normalizeText(pickCell(row, 'shop_id', shopColumnAliases.shop_id))
      const at = { source, sheet, row: row.rowNumber }
      if (shopId) allShopIds.push({ shopId, at })
      const status = readStatus(row, sheet, context, sheet === sheetNames.main)
      if (status !== 'published' || !meta) continue
      if (sheet === sheetNames.manual) {
        // Fix: shop-finder treated a blank review_flag as approved.
        const flag = normalizeText(pickCell(row, 'review_flag', shopColumnAliases.review_flag)).toLowerCase()
        if (flag !== 'approved') {
          report(context, 'SHOP_NOT_APPROVED', `published manual row is not released: review_flag is "${flag || 'blank'}", expected "approved"`, {
            sheet, row: row.rowNumber, column: 'review_flag', severity: 'warning', ...(shopId ? { shopId } : {}),
          })
          continue
        }
      }
      const normalized = normalizeShopRow(row, sheet, meta, profiles, context)
      if (!normalized) continue
      if (provenance.has(normalized.shop.shopId)) continue
      shops.push(normalized.shop)
      provenance.set(normalized.shop.shopId, at)
    }
  }

  const seen = new Map<string, ShopProvenance>()
  for (const { shopId, at } of allShopIds) {
    const first = seen.get(shopId)
    if (first) {
      report(context, 'SHOP_ID_DUPLICATE', `shop_id is already used at ${first.sheet} row ${first.row}`, {
        sheet: at.sheet, row: at.row, column: 'shop_id', shopId,
      })
    } else {
      seen.set(shopId, at)
    }
  }

  if (meta?.publishSchema === 'finder-seed' && shops.length > 0) {
    report(context, 'SHOPS_IN_SEED_REGION', 'regions with published shops must use publish_schema "curated"', {
      sheet: sheetNames.meta, row: meta.row, column: 'publish_schema',
    })
  }

  return {
    model: meta
      ? {
          sourceFile: source,
          order,
          region: meta.regionName,
          regionCode: meta.regionCode,
          updatedAt: meta.updatedAt,
          defaultMap: meta.defaultMap,
          publishSchema: meta.publishSchema,
          shops,
          districts,
        }
      : undefined,
    provenance,
    allShopIds,
    seedDistricts: new Set(districts.map(({ district }) => district)),
    styleLookup: styleLookupSheet?.rows ?? [],
    diagnostics: context.diagnostics,
  }
}
