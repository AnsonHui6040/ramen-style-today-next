import type { RegionModel, TypeProfile } from './schema.js'

const PRINT_WIDTH = 80
const wideCharacter = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3FFFD}]/u

/** Display width with East Asian wide characters counted twice (as Prettier does). */
export function displayWidth(text: string) {
  let width = 0
  for (const character of text) width += wideCharacter.test(character) ? 2 : 1
  return width
}

/**
 * JSON with 2-space indentation in the layout Prettier gives the hand-curated
 * legacy taichung.json: objects always break, and an array of scalars stays on
 * one line (`["CWLF", "CWHF"]`) when the whole line fits in 80 columns.
 */
export function formatCompactJson(value: unknown, indent = '', linePrefix = '', lineSuffix = ''): string {
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    if (value.every((item) => item === null || typeof item !== 'object')) {
      const flat = `[${value.map((item) => JSON.stringify(item)).join(', ')}]`
      if (displayWidth(`${indent}${linePrefix}${flat}${lineSuffix}`) <= PRINT_WIDTH) return flat
    }
    return `[\n${value.map((item, index) => (
      `${inner}${formatCompactJson(item, inner, '', index < value.length - 1 ? ',' : '')}`
    )).join(',\n')}\n${indent}]`
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
    if (entries.length === 0) return '{}'
    return `{\n${entries.map(([key, item], index) => {
      const prefix = `${JSON.stringify(key)}: `
      const suffix = index < entries.length - 1 ? ',' : ''
      return `${inner}${prefix}${formatCompactJson(item, inner, prefix, suffix)}`
    }).join(',\n')}\n${indent}}`
  }
  return JSON.stringify(value)
}

export function regionDocument(region: RegionModel) {
  const base = {
    region: region.region,
    regionCode: region.regionCode,
    updatedAt: region.updatedAt,
    defaultMap: region.defaultMap,
    shopCount: region.shops.length,
  }
  return region.publishSchema === 'curated'
    ? { ...base, shops: region.shops }
    : { ...base, districts: region.districts, shops: region.shops }
}

/**
 * Serialises a region exactly as the legacy app stores it: curated regions use
 * the compact hand-edited layout with a trailing newline; finder-seed regions
 * are plain `JSON.stringify(…, null, 2)` output, as shop-finder wrote them.
 */
export function serializeRegion(region: RegionModel) {
  const document = regionDocument(region)
  return region.publishSchema === 'curated'
    ? `${formatCompactJson(document)}\n`
    : JSON.stringify(document, null, 2)
}

export function serializeMeta(regions: readonly RegionModel[], updatedAt: string) {
  const meta = {
    updatedAt,
    regionCount: regions.length,
    regions: regions.map((region) => ({
      region: region.region,
      regionCode: region.regionCode,
      shopCount: region.shops.length,
      defaultMap: region.defaultMap,
      dataPath: `./data/${region.regionCode}.json`,
    })),
  }
  return `${JSON.stringify(meta, null, 2)}\n`
}

export function serializeTypeProfiles(profiles: readonly TypeProfile[]) {
  return JSON.stringify(profiles, null, 2)
}

/** All published files keyed by file name, in a stable order. */
export function publishFiles(
  regions: readonly RegionModel[],
  profiles: readonly TypeProfile[],
  metaUpdatedAt: string,
): Map<string, string> {
  const ordered = [...regions].sort((left, right) => left.order - right.order)
  const files = new Map<string, string>()
  for (const region of ordered) files.set(`${region.regionCode}.json`, serializeRegion(region))
  files.set('meta.json', serializeMeta(ordered, metaUpdatedAt))
  files.set('type-profiles.json', serializeTypeProfiles(profiles))
  return new Map([...files].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
}
