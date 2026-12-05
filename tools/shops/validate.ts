import type { ShopDiagnostic } from './diagnostics.js'
import { normalizeText, pickCell, type NormalizedRegion } from './normalize.js'
import { regionBounds, sheetNames, taiwanBounds, type PublishedShop, type TypeProfile } from './schema.js'

const COORDINATE_TOLERANCE = 1e-7

/** Coordinates encoded in an OpenStreetMap or Google Maps link, if any. */
export function coordinatesFromMapUrl(mapUrl: string): { lat: number; lng: number } | undefined {
  let url: URL
  try {
    url = new URL(mapUrl)
  } catch {
    return undefined
  }
  const pair = (lat: string | null | undefined, lng: string | null | undefined) => {
    const parsedLat = Number(lat)
    const parsedLng = Number(lng)
    return lat && lng && Number.isFinite(parsedLat) && Number.isFinite(parsedLng)
      ? { lat: parsedLat, lng: parsedLng }
      : undefined
  }
  if (url.hostname.endsWith('openstreetmap.org')) {
    const fromQuery = pair(url.searchParams.get('mlat'), url.searchParams.get('mlon'))
    const hash = /map=\d+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(url.hash)
    const fromHash = hash ? pair(hash[1], hash[2]) : undefined
    if (fromQuery && fromHash
      && (Math.abs(fromQuery.lat - fromHash.lat) > COORDINATE_TOLERANCE
        || Math.abs(fromQuery.lng - fromHash.lng) > COORDINATE_TOLERANCE)) {
      return { lat: Number.NaN, lng: Number.NaN }
    }
    return fromQuery ?? fromHash
  }
  if (url.hostname.includes('google.')) {
    const query = url.searchParams.get('q') ?? url.searchParams.get('query')
    const fromQuery = query ? /^(-?[\d.]+),\s*(-?[\d.]+)$/.exec(query) : null
    if (fromQuery) return pair(fromQuery[1], fromQuery[2])
    const at = /@(-?[\d.]+),(-?[\d.]+)/.exec(url.pathname)
    if (at) return pair(at[1], at[2])
  }
  return undefined
}

export function osmSourceIds(shop: PublishedShop) {
  return shop.sourceUrls.flatMap((url) => {
    const match = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/(\d+)/.exec(url)
    return match ? [`${match[1]}/${match[2]}`] : []
  })
}

function withinBounds(lat: number, lng: number, bounds: readonly [number, number, number, number]) {
  return lat >= bounds[0] && lat <= bounds[1] && lng >= bounds[2] && lng <= bounds[3]
}

const unifyTai = (value: string) => value.replace(/臺/g, '台')

export function validateRegions(
  regions: readonly NormalizedRegion[],
  profiles: ReadonlyMap<string, TypeProfile>,
): ShopDiagnostic[] {
  const diagnostics: ShopDiagnostic[] = []
  const regionSources = new Map<string, string>()
  const shopSources = new Map<string, string>()
  const osmOwners = new Map<string, string[]>()

  for (const region of regions) {
    const model = region.model
    if (!model) continue
    const source = model.sourceFile
    const metaAt = { source, sheet: sheetNames.meta, row: 2 }

    const previous = regionSources.get(model.regionCode)
    if (previous) {
      diagnostics.push({ code: 'REGION_DUPLICATE', severity: 'error', ...metaAt, column: 'region_code', message: `region_code "${model.regionCode}" is also used by ${previous}` })
    }
    regionSources.set(model.regionCode, source)

    const bounds = regionBounds[model.regionCode]
    const boundsFor = bounds ?? taiwanBounds
    if (!bounds) {
      diagnostics.push({ code: 'META_INVALID', severity: 'warning', ...metaAt, column: 'region_code', message: `no county bounding box for "${model.regionCode}"; only Taiwan-wide bounds are checked` })
    }
    if (!withinBounds(model.defaultMap.lat, model.defaultMap.lng, boundsFor)) {
      diagnostics.push({ code: 'META_INVALID', severity: 'error', ...metaAt, column: 'default_center_lat', message: 'default map centre lies outside the region bounds' })
    }

    for (const shop of model.shops) {
      const at = region.provenance.get(shop.shopId)
      const where = { source, ...(at ? { sheet: at.sheet, row: at.row } : {}), shopId: shop.shopId }

      const other = shopSources.get(shop.shopId)
      if (other) {
        diagnostics.push({ code: 'SHOP_ID_DUPLICATE', severity: 'error', ...where, column: 'shop_id', message: `shop_id is also published by ${other}` })
      }
      shopSources.set(shop.shopId, source)

      if (!withinBounds(shop.lat, shop.lng, taiwanBounds)) {
        diagnostics.push({ code: 'SHOP_OUT_OF_BOUNDS', severity: 'error', ...where, column: 'lat', message: `(${shop.lat}, ${shop.lng}) is outside Taiwan` })
      } else if (!withinBounds(shop.lat, shop.lng, boundsFor)) {
        diagnostics.push({ code: 'SHOP_OUT_OF_BOUNDS', severity: 'error', ...where, column: 'lat', message: `(${shop.lat}, ${shop.lng}) is outside ${model.region}` })
      }

      const encoded = coordinatesFromMapUrl(shop.mapUrl)
      if (!encoded) {
        diagnostics.push({ code: 'SHOP_MAP_URL_UNCHECKED', severity: 'warning', ...where, column: 'map_url', message: 'map_url has no coordinates to cross-check against lat/lng' })
      } else if (Number.isNaN(encoded.lat)
        || Math.abs(encoded.lat - shop.lat) > COORDINATE_TOLERANCE
        || Math.abs(encoded.lng - shop.lng) > COORDINATE_TOLERANCE) {
        diagnostics.push({ code: 'SHOP_MAP_URL_MISMATCH', severity: 'error', ...where, column: 'map_url', message: `map_url points to (${encoded.lat}, ${encoded.lng}) but lat/lng is (${shop.lat}, ${shop.lng})` })
      }

      if (!shop.address.includes(shop.district)) {
        diagnostics.push({ code: 'SHOP_DISTRICT_NOT_IN_ADDRESS', severity: 'error', ...where, column: 'address', message: `address does not contain district "${shop.district}"` })
      }
      if (!unifyTai(shop.address).includes(unifyTai(model.region))) {
        diagnostics.push({ code: 'SHOP_REGION_NOT_IN_ADDRESS', severity: 'warning', ...where, column: 'address', message: `address does not contain region "${model.region}"` })
      }
      if (region.seedDistricts.size > 0 && !region.seedDistricts.has(shop.district)) {
        diagnostics.push({ code: 'SHOP_DISTRICT_UNSEEDED', severity: 'warning', ...where, column: 'district', message: `district "${shop.district}" is not listed in ${sheetNames.seed}` })
      }

      for (const id of osmSourceIds(shop)) {
        const owners = osmOwners.get(id) ?? []
        owners.push(shop.shopId)
        osmOwners.set(id, owners)
      }
    }

    for (const row of region.styleLookup) {
      const code = normalizeText(pickCell(row, 'style_code')).toUpperCase()
      const profile = profiles.get(code)
      const at = { source, sheet: sheetNames.styleLookup, row: row.rowNumber }
      if (!profile) {
        diagnostics.push({ code: 'STYLE_LOOKUP_DRIFT', severity: 'warning', ...at, column: 'style_code', message: `"${code}" is not in type-profiles.json` })
        continue
      }
      for (const [column, expected] of [
        ['style_4char', profile.name],
        ['family', profile.family],
        ['summary', profile.summary],
      ] as const) {
        if (normalizeText(pickCell(row, column)) !== expected) {
          diagnostics.push({ code: 'STYLE_LOOKUP_DRIFT', severity: 'warning', ...at, column, message: `${column} differs from type-profiles.json (${expected})` })
        }
      }
    }
  }

  for (const [id, owners] of osmOwners) {
    if (owners.length > 1) {
      const first = owners[0]!
      diagnostics.push({
        code: 'SHOP_OSM_SOURCE_DUPLICATE',
        severity: 'warning',
        source: shopSources.get(first) ?? '',
        shopId: owners.join(', '),
        column: 'source_urls',
        message: `OpenStreetMap ${id} is cited by ${owners.length} shops; at most one can sit at that node's position`,
      })
    }
  }
  return diagnostics
}
