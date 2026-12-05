// Workbook layout and published JSON shapes for the shop data pipeline.
//
// Excel (data/shops/excel/*.xlsx) is the editing format. The build turns every
// workbook into one region JSON file in the legacy Finder schema
// (ramen-style-today@eebf00b public/ramen-map/data), plus meta.json and
// type-profiles.json.

export const sheetNames = {
  instructions: '使用說明',
  main: 'shops_main',
  manual: 'shops_manual_add',
  aiRaw: 'shops_ai_raw',
  meta: 'meta',
  styleLookup: 'style_lookup',
  seed: 'district_area_seed',
} as const

export const workbookSheetOrder = [
  sheetNames.instructions,
  sheetNames.main,
  sheetNames.manual,
  sheetNames.aiRaw,
  sheetNames.meta,
  sheetNames.styleLookup,
  sheetNames.seed,
] as const

/** Shop columns. Every workbook uses the same superset of the shop-finder columns. */
export const shopColumns = [
  'shop_id',
  'status',
  'source_type',
  'region',
  'district',
  'area_tag',
  'name_zh',
  'name_original',
  'style_code',
  'style_codes',
  'style_4char',
  'style_confidence',
  'rating',
  'rating_count',
  'price_min',
  'price_max',
  'price_range_label',
  'address',
  'lat',
  'lng',
  'open_hours',
  'phone',
  'website',
  'map_url',
  'source_urls',
  'notes',
  'last_verified',
  'review_flag',
  'editor_note',
] as const

export type ShopColumn = (typeof shopColumns)[number]

/** Columns kept for shop-finder compatibility that the curated schema does not publish. */
export const unpublishedShopColumns = [
  'source_type',
  'style_confidence',
  'rating',
  'rating_count',
  'price_min',
  'price_max',
  'price_range_label',
  'phone',
  'editor_note',
] as const satisfies readonly ShopColumn[]

/** camelCase aliases accepted when reading (shop-finder accepted both). */
export const shopColumnAliases: Readonly<Partial<Record<ShopColumn, readonly string[]>>> = {
  shop_id: ['shopId'],
  source_type: ['sourceType'],
  area_tag: ['areaTag'],
  name_zh: ['name'],
  name_original: ['nameOriginal'],
  style_code: ['styleCode'],
  style_codes: ['styleCodes'],
  style_4char: ['style4char'],
  style_confidence: ['styleConfidence'],
  rating_count: ['ratingCount'],
  price_min: ['priceMin'],
  price_max: ['priceMax'],
  price_range_label: ['priceRangeLabel'],
  open_hours: ['openHours'],
  map_url: ['mapUrl'],
  source_urls: ['sourceUrls'],
  last_verified: ['lastVerified', 'verified_at', 'verifiedAt'],
  review_flag: ['reviewFlag'],
  editor_note: ['editorNote'],
}

export const aiRawColumns = [
  'import_batch',
  'raw_name',
  'raw_address',
  'raw_style_code',
  'raw_style_text',
  'raw_rating',
  'raw_detail',
  'normalize_status',
  'editor_note',
] as const

export const metaColumns = [
  'region_code',
  'region_name',
  'default_center_lat',
  'default_center_lng',
  'default_zoom',
  'last_update',
  'publish_schema',
  'owner_note',
] as const

export const styleLookupColumns = ['style_code', 'style_4char', 'family', 'summary'] as const
export const seedColumns = ['district', 'area_tag', 'type', 'note'] as const

/**
 * - `curated`: the legacy Finder schema (styleCodes, sourceUrls, verifiedAt; no
 *   districts). Required for any region that publishes shops.
 * - `finder-seed`: the shop-finder schema for regions without shops; it
 *   publishes the district/area seed list and an empty shop array.
 */
export const publishSchemas = ['curated', 'finder-seed'] as const
export type PublishSchema = (typeof publishSchemas)[number]

export const shopStatuses = ['draft', 'published', 'hidden'] as const
export type ShopStatus = (typeof shopStatuses)[number]

export const sourceTypes = ['manual', 'ai_import', 'mixed'] as const

export interface TypeProfile {
  readonly code: string
  readonly name: string
  readonly family: string
  readonly summary: string
  readonly axisLabels: Readonly<Record<string, string>>
  readonly ingredientTags: readonly string[]
}

export interface MapPosition {
  readonly lat: number
  readonly lng: number
  readonly zoom: number
}

/** A shop in the published (legacy Finder) schema. Key order is the output order. */
export interface PublishedShop {
  readonly shopId: string
  readonly status: 'published'
  readonly region: string
  readonly regionCode: string
  readonly district: string
  readonly areaTag?: string
  readonly name: string
  readonly nameOriginal?: string
  readonly styleCode: string
  readonly styleCodes: readonly string[]
  readonly style4char: string
  readonly styleFamily: string
  readonly address: string
  readonly lat: number
  readonly lng: number
  readonly openHours?: string
  readonly website: string
  readonly mapUrl: string
  readonly sourceUrls: readonly string[]
  readonly verifiedAt: string
  readonly notes?: string
}

export interface DistrictAreas {
  readonly district: string
  readonly areas: readonly string[]
}

export interface RegionModel {
  readonly sourceFile: string
  readonly order: number
  readonly region: string
  readonly regionCode: string
  readonly updatedAt: string
  readonly defaultMap: MapPosition
  readonly publishSchema: PublishSchema
  readonly shops: readonly PublishedShop[]
  readonly districts: readonly DistrictAreas[]
}

/** Approximate county bounding boxes (degrees) used to catch misplaced coordinates. */
export const regionBounds: Readonly<Record<string, readonly [latMin: number, latMax: number, lngMin: number, lngMax: number]>> = {
  'taipei': [24.94, 25.24, 121.43, 121.69],
  'new-taipei': [24.65, 25.32, 121.26, 122.03],
  'taoyuan': [24.57, 25.15, 120.95, 121.52],
  'taichung': [23.97, 24.47, 120.44, 121.48],
  'tainan': [22.86, 23.44, 120.0, 120.68],
  'kaohsiung': [22.44, 23.5, 120.15, 121.07],
  'keelung': [25.02, 25.22, 121.6, 121.82],
  'hsinchu-city': [24.7, 24.88, 120.86, 121.05],
  'hsinchu': [24.4, 24.97, 120.92, 121.44],
  'miaoli': [24.24, 24.77, 120.58, 121.29],
  'changhua': [23.76, 24.23, 120.21, 120.68],
  'nantou': [23.41, 24.28, 120.59, 121.37],
  'yunlin': [23.47, 23.86, 120.1, 120.77],
  'chiayi-city': [23.41, 23.54, 120.36, 120.52],
  'chiayi': [23.25, 23.68, 120.08, 120.95],
  'pingtung': [21.86, 22.91, 120.31, 120.93],
  'yilan': [24.28, 25.01, 121.29, 121.99],
  'hualien': [23.07, 24.4, 121.01, 121.72],
  'taitung': [21.98, 23.47, 120.71, 121.64],
  'penghu': [23.16, 23.82, 119.28, 119.75],
  'kinmen': [24.36, 24.54, 118.11, 118.52],
  'lienchiang': [25.9, 26.42, 119.86, 120.54],
}

export const taiwanBounds = [21.85, 26.45, 118.1, 122.1] as const
