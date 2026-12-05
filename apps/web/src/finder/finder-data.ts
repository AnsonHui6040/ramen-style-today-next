// Ported from ramen-style-today@eebf00b src/domain/ramenMap.ts. Shop records are published
// data and are never rewritten here; this module only validates, filters and formats them.

export interface FinderMapPosition {
  readonly lat: number
  readonly lng: number
  readonly zoom?: number
}

export interface FinderRegion {
  readonly region: string
  readonly regionCode: string
  readonly shopCount: number
  readonly dataPath: string
  readonly defaultMap?: FinderMapPosition
}

export interface FinderMeta {
  readonly regions: readonly FinderRegion[]
}

export interface FinderShop {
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
  readonly lat?: number
  readonly lng?: number
  readonly openHours?: string
  readonly website: string
  readonly mapUrl: string
  readonly sourceUrls: readonly string[]
  readonly verifiedAt: string
  readonly notes?: string
}

export interface FinderRegionData {
  readonly region: string
  readonly regionCode: string
  readonly updatedAt: string
  readonly defaultMap?: FinderMapPosition
  readonly shopCount: number
  readonly shops: readonly FinderShop[]
}

export interface FinderDiagnostic {
  readonly code:
    | 'FINDER_STRUCTURE_INVALID'
    | 'FINDER_DUPLICATE_SHOP'
    | 'FINDER_SHOP_COUNT_MISMATCH'
    | 'FINDER_PLACEHOLDER_CONTENT'
    | 'FINDER_COORDINATES_INVALID'
    | 'FINDER_SOURCE_INVALID'
    | 'FINDER_LINK_INVALID'
    | 'FINDER_WEBSITE_NOT_SOURCED'
    | 'FINDER_OSM_SOURCE_MISSING'
    | 'FINDER_PRIMARY_STYLE_MISSING'
    | 'FINDER_STYLE_UNSUPPORTED'
    | 'FINDER_DATE_INVALID'
  readonly entityId?: string
  readonly path: string
  readonly message: string
}

const placeholderPattern = /example|範例|示例|測試店/i
const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/
// The published dataset covers Taichung; coordinates outside this box are rejected.
const taichungBounds = { minLat: 23.9, maxLat: 24.5, minLng: 120.4, maxLng: 121.1 } as const

export function toSafeHttpsUrl(value: unknown) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname ? url.href : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isOptionalString(value: unknown) {
  return value === undefined || typeof value === 'string'
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isMapPosition(value: unknown) {
  return value === undefined || (isRecord(value)
    && typeof value.lat === 'number'
    && typeof value.lng === 'number'
    && (value.zoom === undefined || typeof value.zoom === 'number'))
}

function shopStructureValid(shop: unknown): shop is FinderShop {
  return isRecord(shop)
    && isString(shop.shopId)
    && shop.status === 'published'
    && isString(shop.region)
    && isString(shop.regionCode)
    && isString(shop.district)
    && isOptionalString(shop.areaTag)
    && isString(shop.name)
    && isOptionalString(shop.nameOriginal)
    && isString(shop.styleCode)
    && isStringArray(shop.styleCodes)
    && isString(shop.style4char)
    && isString(shop.styleFamily)
    && isString(shop.address)
    && (shop.lat === undefined || typeof shop.lat === 'number')
    && (shop.lng === undefined || typeof shop.lng === 'number')
    && isOptionalString(shop.openHours)
    && isString(shop.website)
    && isString(shop.mapUrl)
    && isStringArray(shop.sourceUrls)
    && isString(shop.verifiedAt)
    && isOptionalString(shop.notes)
}

export function isFinderMeta(value: unknown): value is FinderMeta {
  return isRecord(value) && Array.isArray(value.regions) && value.regions.every((region) => (
    isRecord(region)
      && isString(region.region)
      && isString(region.regionCode)
      && typeof region.shopCount === 'number'
      && isString(region.dataPath)
      && isMapPosition(region.defaultMap)
  ))
}

export function isFinderRegionData(value: unknown): value is FinderRegionData {
  return isRecord(value)
    && isString(value.region)
    && isString(value.regionCode)
    && isString(value.updatedAt)
    && isMapPosition(value.defaultMap)
    && typeof value.shopCount === 'number'
    && Array.isArray(value.shops)
    && value.shops.every(shopStructureValid)
}

// Validates untrusted region data and aggregates every issue (build-time and test gate).
export function validateFinderRegionData(
  input: unknown,
  supportedStyleCodes: readonly string[],
): readonly FinderDiagnostic[] {
  if (!isFinderRegionData(input)) {
    return [{
      code: 'FINDER_STRUCTURE_INVALID',
      path: '',
      message: 'Finder region data does not match the published shop structure',
    }]
  }
  const diagnostics: FinderDiagnostic[] = []
  const shopIds = new Set<string>()
  input.shops.forEach((shop, index) => {
    const path = `/shops/${index}`
    const report = (code: FinderDiagnostic['code'], field: string, message: string) => (
      diagnostics.push({ code, entityId: shop.shopId, path: `${path}${field}`, message })
    )
    if (shopIds.has(shop.shopId)) {
      report('FINDER_DUPLICATE_SHOP', '/shopId', `duplicate shop id: ${shop.shopId}`)
    }
    shopIds.add(shop.shopId)
    if (placeholderPattern.test(`${shop.name} ${shop.nameOriginal ?? ''} ${shop.notes ?? ''}`)) {
      report('FINDER_PLACEHOLDER_CONTENT', '/name', `${shop.shopId} contains placeholder content`)
    }
    if (
      typeof shop.lat !== 'number'
      || typeof shop.lng !== 'number'
      || shop.lat < taichungBounds.minLat
      || shop.lat > taichungBounds.maxLat
      || shop.lng < taichungBounds.minLng
      || shop.lng > taichungBounds.maxLng
    ) {
      report('FINDER_COORDINATES_INVALID', '/lat', `${shop.shopId} has invalid Taichung coordinates`)
    }
    if (!shop.sourceUrls.length || shop.sourceUrls.some((url) => !toSafeHttpsUrl(url))) {
      report('FINDER_SOURCE_INVALID', '/sourceUrls',
        `${shop.shopId} must declare at least one valid source URL`)
    }
    if (!toSafeHttpsUrl(shop.website) || !toSafeHttpsUrl(shop.mapUrl)) {
      report('FINDER_LINK_INVALID', '/website', `${shop.shopId} must use valid https links`)
    }
    if (!shop.sourceUrls.includes(shop.website)) {
      report('FINDER_WEBSITE_NOT_SOURCED', '/sourceUrls',
        `${shop.shopId} must include its official website in sourceUrls`)
    }
    if (!shop.sourceUrls.some((url) => url.startsWith('https://www.openstreetmap.org/'))) {
      report('FINDER_OSM_SOURCE_MISSING', '/sourceUrls',
        `${shop.shopId} must include an OpenStreetMap source`)
    }
    if (!shop.styleCodes.length || !shop.styleCodes.includes(shop.styleCode)) {
      report('FINDER_PRIMARY_STYLE_MISSING', '/styleCodes',
        `${shop.shopId} styleCodes must contain its primary style`)
    }
    shop.styleCodes.forEach((styleCode, codeIndex) => {
      if (!supportedStyleCodes.includes(styleCode)) {
        report('FINDER_STYLE_UNSUPPORTED', `/styleCodes/${codeIndex}`,
          `${shop.shopId} uses unsupported style code: ${styleCode}`)
      }
    })
    if (!isoDatePattern.test(shop.verifiedAt)) {
      report('FINDER_DATE_INVALID', '/verifiedAt', `${shop.shopId} must use an ISO verifiedAt date`)
    }
  })
  if (input.shopCount !== input.shops.length) {
    diagnostics.push({
      code: 'FINDER_SHOP_COUNT_MISMATCH',
      path: '/shopCount',
      message: `shop count mismatch: declared ${input.shopCount}, received ${input.shops.length}`,
    })
  }
  return diagnostics
}

export function assertFinderRegionData(input: unknown, supportedStyleCodes: readonly string[]) {
  const diagnostics = validateFinderRegionData(input, supportedStyleCodes)
  if (diagnostics.length > 0) {
    throw new Error(diagnostics.map(({ message }) => message).join('\n'))
  }
}

export function getPopulatedFinderRegions(regions: readonly FinderRegion[]) {
  return regions.filter((region) => Number.isSafeInteger(region.shopCount) && region.shopCount > 0)
}

function shopSearchText(shop: FinderShop) {
  return [
    shop.name,
    shop.nameOriginal,
    shop.address,
    shop.district,
    shop.areaTag,
    shop.styleCode,
    shop.styleCodes.join(' '),
    shop.style4char,
    shop.styleFamily,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

// Shop order uses an explicit Traditional Chinese collation so it never depends on the
// browser locale: district first, then shop name.
const shopCollator = new Intl.Collator('zh-Hant')

export function filterFinderShops(
  shops: readonly FinderShop[],
  styleCodes: readonly string[],
  query: string,
) {
  const normalizedQuery = query.trim().toLowerCase()
  return shops
    .filter((shop) => !styleCodes.length
      || styleCodes.some((styleCode) => shop.styleCodes.includes(styleCode)))
    .filter((shop) => !normalizedQuery || shopSearchText(shop).includes(normalizedQuery))
    .sort((left, right) => (
      shopCollator.compare(left.district, right.district)
      || shopCollator.compare(left.name, right.name)
    ))
}

export function shopLabel(shop: FinderShop) {
  return [shop.style4char, shop.styleFamily].join(' · ')
}

const calendarDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/
// The reference rendering of the published data is Asia/Taipei.
const referenceTimeZone = 'Asia/Taipei'

// Calendar dates (YYYY-MM-DD) are formatted as UTC calendar days, so every visitor time zone
// shows the same day the Asia/Taipei reference rendering shows. Timestamps use that zone.
export function formatFinderDate(value: string, locale: string) {
  const calendar = calendarDatePattern.exec(value)
  if (calendar) {
    const date = new Date(Date.UTC(Number(calendar[1]), Number(calendar[2]) - 1, Number(calendar[3])))
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString(locale, { timeZone: 'UTC' })
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(locale, { timeZone: referenceTimeZone })
}
