import { styleModel } from '@ramen-style/classification-core'

// Migrated from ramen-style-today@eebf00b src/data/catalog.json and
// src/lib/catalog/enricher.ts. Visible names and summaries are message IDs
// (store-<id>-name, item-<id>-name, ...); `priority` encodes the legacy file order, which
// the legacy stable sort used to break equal match weights.

export type CatalogCurrency = 'JPY' | 'TWD'

export interface CatalogStore {
  readonly id: string
  readonly priority: number
  readonly styleIds: readonly string[]
  readonly sourceUrl?: string
}

export interface CatalogItem {
  readonly id: string
  readonly priority: number
  readonly storeId: string
  readonly styleId: string
  readonly coreIds: readonly string[]
  readonly subtypeIds: readonly string[]
  readonly price?: number
  readonly currency?: CatalogCurrency
}

export interface CatalogDataset {
  readonly stores: readonly CatalogStore[]
  readonly items: readonly CatalogItem[]
}

export const catalogMatchReasonMessageIds = {
  subtype: 'catalog-match-subtype',
  core: 'catalog-match-core',
  style: 'catalog-match-style',
} as const

export type CatalogMatchReason = keyof typeof catalogMatchReasonMessageIds

export interface CatalogRecommendation {
  readonly store: CatalogStore
  readonly items: readonly CatalogItem[]
  readonly matchReason: CatalogMatchReason
}

export interface CatalogTarget {
  readonly styleId: string
  readonly coreId: string
  readonly subtypeId: string
}

export const catalogPolicy = {
  weights: { style: 1, core: 2, subtype: 3 },
  matchReasonThresholds: { subtype: 6, core: 3 },
  itemsPerStore: 2,
  storesPerResult: 2,
} as const

export const catalogDataset: CatalogDataset = {
  stores: [
    {
      id: 'ippudo-japan',
      priority: 0,
      styleIds: ['hakata', 'tonkotsu'],
      sourceUrl: 'https://www.ippudo.com/menu/',
    },
    {
      id: 'yamatoya-japan',
      priority: 1,
      styleIds: ['iekei', 'gyokai-tsukemen'],
      sourceUrl: 'https://iekei-yamatoya.com/menu',
    },
    {
      id: 'tokyo-aburagumi',
      priority: 2,
      styleIds: ['aburasoba'],
      sourceUrl: 'https://www.tokyo-aburasoba.com/',
    },
    {
      id: 'menya-hanabi',
      priority: 3,
      styleIds: ['taiwan-mazesoba'],
      sourceUrl: 'https://www.menya-hanabi.com/taiwanmazesoba',
    },
    {
      id: 'chukasoba-tomita',
      priority: 4,
      styleIds: ['gyokai-tsukemen'],
      sourceUrl: 'https://www.tomita-cocoro.jp/',
    },
  ],
  items: [
    {
      id: 'ippudo-shiromaru',
      priority: 0,
      storeId: 'ippudo-japan',
      styleId: 'hakata',
      coreIds: ['hakata:standard'],
      subtypeIds: ['hakata:standard:thin-straight'],
    },
    {
      id: 'ippudo-akamaru',
      priority: 1,
      storeId: 'ippudo-japan',
      styleId: 'tonkotsu',
      coreIds: ['tonkotsu:heavy'],
      subtypeIds: ['tonkotsu:heavy:medium-thin-straight'],
    },
    {
      id: 'yamatoya-631-ramen',
      priority: 2,
      storeId: 'yamatoya-japan',
      styleId: 'iekei',
      coreIds: ['iekei:heavy'],
      subtypeIds: ['iekei:heavy:medium-thick-straight'],
    },
    {
      id: 'yamatoya-ramen-shoyu',
      priority: 3,
      storeId: 'yamatoya-japan',
      styleId: 'iekei',
      coreIds: ['iekei:standard'],
      subtypeIds: ['iekei:standard:medium-thick-straight'],
    },
    {
      id: 'yamatoya-tsukemen-gyokai',
      priority: 4,
      storeId: 'yamatoya-japan',
      styleId: 'gyokai-tsukemen',
      coreIds: ['gyokai-tsukemen:standard'],
      subtypeIds: ['gyokai-tsukemen:standard:medium-thick-straight'],
    },
    {
      id: 'aburagumi-aburasoba',
      priority: 5,
      storeId: 'tokyo-aburagumi',
      styleId: 'aburasoba',
      coreIds: ['aburasoba:standard'],
      subtypeIds: ['aburasoba:standard:medium-thick-straight'],
      price: 880,
      currency: 'JPY',
    },
    {
      id: 'aburagumi-karamiso-aburasoba',
      priority: 6,
      storeId: 'tokyo-aburagumi',
      styleId: 'aburasoba',
      coreIds: ['aburasoba:heavy'],
      subtypeIds: ['aburasoba:heavy:medium-thick-straight'],
      price: 980,
      currency: 'JPY',
    },
    {
      id: 'hanabi-taiwan-mazesoba',
      priority: 7,
      storeId: 'menya-hanabi',
      styleId: 'taiwan-mazesoba',
      coreIds: ['taiwan-mazesoba:heavy'],
      subtypeIds: ['taiwan-mazesoba:heavy:extra-thick'],
    },
    {
      id: 'tomita-tsukemen',
      priority: 8,
      storeId: 'chukasoba-tomita',
      styleId: 'gyokai-tsukemen',
      coreIds: ['gyokai-tsukemen:heavy'],
      subtypeIds: ['gyokai-tsukemen:heavy:extra-thick'],
    },
  ],
}

export interface CatalogDiagnostic {
  readonly code:
    | 'CATALOG_DUPLICATE_ID'
    | 'CATALOG_DUPLICATE_PRIORITY'
    | 'CATALOG_UNKNOWN_STYLE'
    | 'CATALOG_UNKNOWN_STORE'
    | 'CATALOG_STYLE_NOT_DECLARED'
    | 'CATALOG_UNKNOWN_CORE'
    | 'CATALOG_UNKNOWN_SUBTYPE'
    | 'CATALOG_INSECURE_URL'
    | 'CATALOG_PRICE_INVALID'
  readonly entityId: string
  readonly path: string
  readonly message: string
}

function isHttpsUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && Boolean(url.hostname)
  } catch {
    return false
  }
}

// Validates catalog references against the public style model and aggregates every issue.
export function validateCatalogDataset(dataset: CatalogDataset): readonly CatalogDiagnostic[] {
  const diagnostics: CatalogDiagnostic[] = []
  const styles = new Map(styleModel.styles.map((style) => [style.id as string, style]))
  const stores = new Map<string, CatalogStore>()
  const report = (
    code: CatalogDiagnostic['code'],
    entityId: string,
    path: string,
    message: string,
  ) => diagnostics.push({ code, entityId, path, message })

  const checkUniquePriorities = (
    records: readonly { readonly id: string; readonly priority: number }[],
    collection: string,
  ) => {
    const seen = new Set<number>()
    records.forEach((record, index) => {
      if (!Number.isSafeInteger(record.priority) || seen.has(record.priority)) {
        report('CATALOG_DUPLICATE_PRIORITY', record.id, `/${collection}/${index}/priority`,
          `${record.id} needs a unique integer priority`)
      }
      seen.add(record.priority)
    })
  }
  checkUniquePriorities(dataset.stores, 'stores')
  checkUniquePriorities(dataset.items, 'items')

  dataset.stores.forEach((store, index) => {
    if (stores.has(store.id)) {
      report('CATALOG_DUPLICATE_ID', store.id, `/stores/${index}/id`, `duplicate store id ${store.id}`)
    }
    stores.set(store.id, store)
    store.styleIds.forEach((styleId, styleIndex) => {
      if (!styles.has(styleId)) {
        report('CATALOG_UNKNOWN_STYLE', store.id, `/stores/${index}/styleIds/${styleIndex}`,
          `${store.id} declares unknown style ${styleId}`)
      }
    })
    if (store.sourceUrl !== undefined && !isHttpsUrl(store.sourceUrl)) {
      report('CATALOG_INSECURE_URL', store.id, `/stores/${index}/sourceUrl`,
        `${store.id} must use an https source URL`)
    }
  })

  const itemIds = new Set<string>()
  dataset.items.forEach((item, index) => {
    const path = `/items/${index}`
    if (itemIds.has(item.id)) {
      report('CATALOG_DUPLICATE_ID', item.id, `${path}/id`, `duplicate menu item id ${item.id}`)
    }
    itemIds.add(item.id)
    const store = stores.get(item.storeId)
    if (!store) {
      report('CATALOG_UNKNOWN_STORE', item.id, `${path}/storeId`,
        `${item.id} points to unknown store ${item.storeId}`)
    } else if (!store.styleIds.includes(item.styleId)) {
      report('CATALOG_STYLE_NOT_DECLARED', item.id, `${path}/styleId`,
        `${item.id} uses style ${item.styleId} not declared by ${store.id}`)
    }
    const style = styles.get(item.styleId)
    if (!style) {
      report('CATALOG_UNKNOWN_STYLE', item.id, `${path}/styleId`,
        `${item.id} points to unknown style ${item.styleId}`)
      return
    }
    const cores = new Map(style.cores.map((core) => [core.id as string, core]))
    item.coreIds.forEach((coreId, coreIndex) => {
      if (!cores.has(coreId)) {
        report('CATALOG_UNKNOWN_CORE', item.id, `${path}/coreIds/${coreIndex}`,
          `${item.id} core ${coreId} does not belong to style ${item.styleId}`)
      }
    })
    const applicableCores = item.coreIds.length
      ? style.cores.filter((core) => item.coreIds.includes(core.id))
      : style.cores
    const subtypeIds = new Set<string>(applicableCores
      .flatMap((core) => core.subtypes.map(({ id }) => id as string)))
    item.subtypeIds.forEach((subtypeId, subtypeIndex) => {
      if (!subtypeIds.has(subtypeId)) {
        report('CATALOG_UNKNOWN_SUBTYPE', item.id, `${path}/subtypeIds/${subtypeIndex}`,
          `${item.id} subtype ${subtypeId} does not belong to its cores`)
      }
    })
    if ((item.price === undefined) !== (item.currency === undefined)
      || (item.price !== undefined && !(Number.isFinite(item.price) && item.price >= 0))) {
      report('CATALOG_PRICE_INVALID', item.id, `${path}/price`,
        `${item.id} needs both a non-negative price and a currency, or neither`)
    }
  })
  return diagnostics
}

const catalogDiagnostics = validateCatalogDataset(catalogDataset)
if (catalogDiagnostics.length > 0) {
  throw new Error(`Catalog dataset is invalid: ${catalogDiagnostics
    .map(({ code, entityId }) => `${code} ${entityId}`).join(', ')}`)
}

function matchWeight(item: CatalogItem, target: CatalogTarget) {
  const { weights } = catalogPolicy
  return (item.styleId === target.styleId ? weights.style : 0)
    + (item.coreIds.includes(target.coreId) ? weights.core : 0)
    + (item.subtypeIds.includes(target.subtypeId) ? weights.subtype : 0)
}

function matchReason(weight: number): CatalogMatchReason {
  const { matchReasonThresholds } = catalogPolicy
  if (weight >= matchReasonThresholds.subtype) return 'subtype'
  if (weight >= matchReasonThresholds.core) return 'core'
  return 'style'
}

export function recommendCatalog(
  target: CatalogTarget,
  dataset: CatalogDataset = catalogDataset,
): readonly CatalogRecommendation[] {
  const stores = new Map(dataset.stores.map((store) => [store.id, store]))
  const scored = dataset.items
    .map((item) => ({ item, weight: matchWeight(item, target) }))
    .filter(({ weight }) => weight > 0)
    .sort((left, right) => right.weight - left.weight || left.item.priority - right.item.priority)
  const groups = new Map<string, { items: CatalogItem[]; strongestWeight: number }>()
  for (const { item, weight } of scored) {
    const group = groups.get(item.storeId) ?? { items: [], strongestWeight: 0 }
    if (group.items.length >= catalogPolicy.itemsPerStore) continue
    groups.set(item.storeId, {
      items: [...group.items, item],
      strongestWeight: Math.max(group.strongestWeight, weight),
    })
  }
  return [...groups.entries()]
    .flatMap(([storeId, group]) => {
      const store = stores.get(storeId)
      return store
        ? [{ store, items: group.items, matchReason: matchReason(group.strongestWeight) }]
        : []
    })
    .slice(0, catalogPolicy.storesPerResult)
}

const priceFormatters: Readonly<Record<CatalogCurrency, Intl.NumberFormat>> = {
  JPY: new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY', maximumFractionDigits: 0 }),
  TWD: new Intl.NumberFormat('zh-TW', { style: 'currency', currency: 'TWD', maximumFractionDigits: 0 }),
}

// Prices keep the legacy currency-native formatting regardless of the interface locale.
export function formatCatalogPrice(item: CatalogItem) {
  if (item.price === undefined || !item.currency) return null
  return priceFormatters[item.currency].format(item.price)
}
