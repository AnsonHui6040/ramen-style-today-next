import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { normalizeText, readSheetRows, pickCell } from './normalize.js'
import { repositoryRoot, shopDataPaths } from './pipeline.js'
import {
  aiRawColumns,
  metaColumns,
  seedColumns,
  sheetNames,
  shopColumns,
  styleLookupColumns,
  type ShopColumn,
  type TypeProfile,
} from './schema.js'
import { readWorkbook, writeWorkbook, type CellValue, type SheetSpec, type Workbook } from './xlsx/workbook.js'

// Converts published region JSON (the legacy app's public/ramen-map/data, or
// this pipeline's own output) back into editable workbooks. Used once to seed
// data/shops/excel from ramen-style-today@eebf00b and by the round-trip test.

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export const instructionRows: readonly (readonly CellValue[])[] = [
  ['拉麵店家資料 Excel（ramen-style-today-next）', null, null],
  [null, null, null],
  ['日常流程', null, null],
  ['1', '已核實、可上站的店', '填到 shops_main，status=published'],
  ['2', '新增但尚未核實的店', '填到 shops_manual_add；需 review_flag=approved 且 status=published 才會上站（空白 review_flag 不算核准）'],
  ['3', 'AI 或批次匯入的原始結果', '貼到 shops_ai_raw；這張表永遠不會上站'],
  ['4', '存檔後', '執行 npm run shops:build 產生 data/shops/generated/*.json，再執行 npm run shops:check 檢查'],
  [null, null, null],
  ['上站必要欄位（curated 格式）', null, null],
  ['shop_id', '小寫英數與連字號，所有縣市唯一', '例：tcg-central-yoshi-ramen'],
  ['district / address', 'address 必須包含 district', '例：台中市中區中山路82號'],
  ['name_zh / name_original', '店名；name_original 為原文店名，可空白', null],
  ['style_code / style_codes', '16 種四字代碼；style_codes 以逗號分隔並需包含 style_code', '例：CWLF, CWHF, CKLF'],
  ['lat / lng', '數字，必須落在本縣市範圍內', null],
  ['website / map_url / source_urls', '只接受 https；source_urls 一行一個，需包含 website 與 OpenStreetMap 來源', 'map_url 內的座標必須與 lat/lng 一致'],
  ['last_verified', '最後核實日期 YYYY-MM-DD（輸出為 verifiedAt）', null],
  ['open_hours / notes', '選填；有填才會輸出', null],
  [null, null, null],
  ['不會上站的欄位', null, null],
  ['source_type, style_confidence, rating, rating_count, price_min, price_max, price_range_label, phone, editor_note', '保留與 shop-finder 相容，curated 格式不輸出', '填寫評分或價格會出現警告'],
  [null, null, null],
  ['meta 工作表', null, null],
  ['last_update', '輸出為該縣市的 updatedAt；修改店家時請一併更新', null],
  ['publish_schema', 'curated：有店家的縣市', 'finder-seed：沒有店家，只輸出 district_area_seed 的商圈清單'],
  [null, null, null],
  ['請勿放入示範或虛構店家；名稱或備註含 example / 範例 / 示例 / 測試店 會被拒絕。', null, null],
]

function shopRow(shop: JsonRecord): CellValue[] {
  const values: Partial<Record<ShopColumn, CellValue>> = {
    shop_id: text(shop.shopId),
    status: text(shop.status),
    source_type: 'manual',
    region: text(shop.region),
    district: text(shop.district),
    area_tag: text(shop.areaTag),
    name_zh: text(shop.name),
    name_original: text(shop.nameOriginal),
    style_code: text(shop.styleCode),
    style_codes: Array.isArray(shop.styleCodes) ? shop.styleCodes.map(String).join(', ') : '',
    style_4char: text(shop.style4char),
    address: text(shop.address),
    lat: typeof shop.lat === 'number' ? shop.lat : null,
    lng: typeof shop.lng === 'number' ? shop.lng : null,
    open_hours: text(shop.openHours),
    website: text(shop.website),
    map_url: text(shop.mapUrl),
    source_urls: Array.isArray(shop.sourceUrls) ? shop.sourceUrls.map(String).join('\n') : '',
    notes: text(shop.notes),
    last_verified: text(shop.verifiedAt),
  }
  return shopColumns.map((column) => {
    const value = values[column]
    return value === undefined || value === '' ? null : value
  })
}

const shopColumnWidths = shopColumns.map((column) => ({
  shop_id: 30,
  name_zh: 26,
  name_original: 22,
  style_codes: 20,
  address: 36,
  website: 40,
  map_url: 48,
  source_urls: 56,
  notes: 30,
  last_verified: 14,
}[column as string] ?? 12))

function indexSet(columns: readonly string[], names: readonly string[]) {
  return new Set(names.map((name) => columns.indexOf(name)).filter((index) => index >= 0))
}

export interface LegacyRegionInput {
  readonly region: unknown
  /** The matching shop-finder workbook, used for seed rows and owner notes. */
  readonly finderWorkbook?: Workbook
}

export function sheetsFromRegion(
  input: LegacyRegionInput,
  profiles: readonly TypeProfile[],
): SheetSpec[] {
  if (!isRecord(input.region)) throw new Error('region JSON must be an object')
  const region = input.region
  const defaultMap = isRecord(region.defaultMap) ? region.defaultMap : {}
  const shops = Array.isArray(region.shops) ? region.shops.filter(isRecord) : []
  const finderMeta = input.finderWorkbook ? readSheetRows(input.finderWorkbook, sheetNames.meta)?.rows[0] : undefined
  const finderSeed = input.finderWorkbook ? readSheetRows(input.finderWorkbook, sheetNames.seed)?.rows ?? [] : []

  const seedRows: CellValue[][] = finderSeed.length
    ? finderSeed.map((row) => seedColumns.map((column) => {
        const value = pickCell(row, column)
        return value === null ? null : typeof value === 'string' ? normalizeText(value) : value
      }))
    : (Array.isArray(region.districts) ? region.districts.filter(isRecord) : []).flatMap((entry) => {
        const areas = Array.isArray(entry.areas) ? entry.areas.map(String) : []
        return areas.length
          ? areas.map((area) => [text(entry.district), area, '商圈', null])
          : [[text(entry.district), null, '商圈', null]]
      })

  const shopSheet = (name: string, rows: CellValue[][]): SheetSpec => ({
    name,
    rows: [[...shopColumns], ...rows],
    headerRow: true,
    columnWidths: shopColumnWidths,
    textColumns: indexSet(shopColumns, ['shop_id', 'style_codes', 'last_verified', 'source_urls']),
    wrapColumns: indexSet(shopColumns, ['source_urls']),
  })

  return [
    { name: sheetNames.instructions, rows: instructionRows, columnWidths: [44, 48, 64] },
    shopSheet(sheetNames.main, shops.map(shopRow)),
    shopSheet(sheetNames.manual, []),
    { name: sheetNames.aiRaw, rows: [[...aiRawColumns]], headerRow: true },
    {
      name: sheetNames.meta,
      headerRow: true,
      columnWidths: [16, 12, 18, 18, 14, 28, 16, 40],
      textColumns: indexSet(metaColumns, ['last_update']),
      rows: [[...metaColumns], [
        text(region.regionCode),
        text(region.region),
        typeof defaultMap.lat === 'number' ? defaultMap.lat : null,
        typeof defaultMap.lng === 'number' ? defaultMap.lng : null,
        typeof defaultMap.zoom === 'number' ? defaultMap.zoom : null,
        text(region.updatedAt),
        'districts' in region ? 'finder-seed' : 'curated',
        finderMeta ? normalizeText(pickCell(finderMeta, 'owner_note')) || null : null,
      ]],
    },
    {
      name: sheetNames.styleLookup,
      headerRow: true,
      columnWidths: [12, 14, 10, 40],
      rows: [[...styleLookupColumns], ...profiles.map((profile) => [profile.code, profile.name, profile.family, profile.summary])],
    },
    { name: sheetNames.seed, headerRow: true, columnWidths: [12, 20, 8, 20], rows: [[...seedColumns], ...seedRows] },
  ]
}

export function sha256(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

function main() {
  const { values } = parseArgs({
    options: {
      'legacy-data': { type: 'string' },
      'finder-excel': { type: 'string' },
      'legacy-commit': { type: 'string' },
    },
  })
  const legacyDir = values['legacy-data']
  const finderDir = values['finder-excel']
  const commit = values['legacy-commit']
  if (!legacyDir || !finderDir || !commit) {
    console.error('usage: legacy-import.ts --legacy-data <ramen-style-today/public/ramen-map/data> --finder-excel <ramen-shop-finder/data/excel> --legacy-commit <sha>')
    return 2
  }
  const profilesText = readFileSync(join(legacyDir, 'type-profiles.json'), 'utf8')
  const profiles = JSON.parse(profilesText) as TypeProfile[]
  const meta = JSON.parse(readFileSync(join(legacyDir, 'meta.json'), 'utf8')) as { updatedAt: string; regions: { regionCode: string }[] }
  const finderFiles = readdirSync(finderDir).filter((file) => file.endsWith('.xlsx')).sort()
  const excelOut = join(repositoryRoot, shopDataPaths.excelDir)
  mkdirSync(excelOut, { recursive: true })

  meta.regions.forEach(({ regionCode }, index) => {
    const finderFile = finderFiles.find((file) => file.replace(/^\d+-/, '').replace(/\.xlsx$/, '') === regionCode)
    const fileName = finderFile ?? `${String(index + 1).padStart(2, '0')}-${regionCode}.xlsx`
    const sheets = sheetsFromRegion({
      region: JSON.parse(readFileSync(join(legacyDir, `${regionCode}.json`), 'utf8')),
      ...(finderFile ? { finderWorkbook: readWorkbook(readFileSync(join(finderDir, finderFile))) } : {}),
    }, profiles)
    writeFileSync(join(excelOut, fileName), writeWorkbook(sheets))
  })
  writeFileSync(resolve(repositoryRoot, shopDataPaths.typeProfiles), profilesText)
  writeFileSync(resolve(repositoryRoot, shopDataPaths.publishConfig), `${JSON.stringify({ metaUpdatedAt: meta.updatedAt }, null, 2)}\n`)
  const files = Object.fromEntries(readdirSync(legacyDir).filter((file) => file.endsWith('.json')).sort()
    .map((file) => [file, sha256(readFileSync(join(legacyDir, file)))]))
  writeFileSync(resolve(repositoryRoot, shopDataPaths.legacyBaseline), `${JSON.stringify({
    repository: 'AnsonHui6040/ramen-style-today',
    commit,
    path: 'public/ramen-map/data',
    algorithm: 'sha256',
    files,
  }, null, 2)}\n`)
  console.log(`imported ${meta.regions.length} regions from ${basename(legacyDir)} into ${shopDataPaths.excelDir}`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = main()
}
