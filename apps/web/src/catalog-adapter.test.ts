import { styleModel } from '@ramen-style/classification-core'
import { describe, expect, test } from 'vitest'

import {
  catalogDataset,
  formatCatalogPrice,
  recommendCatalog,
  validateCatalogDataset,
  type CatalogDataset,
} from './catalog-adapter.js'

// Captured from ramen-style-today@eebf00b src/lib/catalog/enricher.ts for every subtype of the
// legacy style catalog: store:item,item:matchReason, in recommendation order.
const legacyRecommendations: Readonly<Record<string, string>> = {
  'tonkotsu:clean:thin-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:clean:medium-thin-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:clean:medium-thick-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:clean:medium-thick-wavy': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:clean:extra-thick': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:standard:thin-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:standard:medium-thin-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:standard:medium-thick-straight': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:standard:medium-thick-wavy': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:standard:extra-thick': 'ippudo-japan:ippudo-akamaru:style',
  'tonkotsu:heavy:thin-straight': 'ippudo-japan:ippudo-akamaru:core',
  'tonkotsu:heavy:medium-thin-straight': 'ippudo-japan:ippudo-akamaru:subtype',
  'tonkotsu:heavy:medium-thick-straight': 'ippudo-japan:ippudo-akamaru:core',
  'tonkotsu:heavy:medium-thick-wavy': 'ippudo-japan:ippudo-akamaru:core',
  'tonkotsu:heavy:extra-thick': 'ippudo-japan:ippudo-akamaru:core',
  'iekei:clean:thin-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:style',
  'iekei:clean:medium-thin-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:style',
  'iekei:clean:medium-thick-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:style',
  'iekei:clean:medium-thick-wavy': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:style',
  'iekei:clean:extra-thick': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:style',
  'iekei:standard:thin-straight': 'yamatoya-japan:yamatoya-ramen-shoyu,yamatoya-631-ramen:core',
  'iekei:standard:medium-thin-straight': 'yamatoya-japan:yamatoya-ramen-shoyu,yamatoya-631-ramen:core',
  'iekei:standard:medium-thick-straight': 'yamatoya-japan:yamatoya-ramen-shoyu,yamatoya-631-ramen:subtype',
  'iekei:standard:medium-thick-wavy': 'yamatoya-japan:yamatoya-ramen-shoyu,yamatoya-631-ramen:core',
  'iekei:standard:extra-thick': 'yamatoya-japan:yamatoya-ramen-shoyu,yamatoya-631-ramen:core',
  'iekei:heavy:thin-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:core',
  'iekei:heavy:medium-thin-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:core',
  'iekei:heavy:medium-thick-straight': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:subtype',
  'iekei:heavy:medium-thick-wavy': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:core',
  'iekei:heavy:extra-thick': 'yamatoya-japan:yamatoya-631-ramen,yamatoya-ramen-shoyu:core',
  'hakata:clean:thin-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:clean:medium-thin-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:clean:medium-thick-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:clean:medium-thick-wavy': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:clean:extra-thick': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:standard:thin-straight': 'ippudo-japan:ippudo-shiromaru:subtype',
  'hakata:standard:medium-thin-straight': 'ippudo-japan:ippudo-shiromaru:core',
  'hakata:standard:medium-thick-straight': 'ippudo-japan:ippudo-shiromaru:core',
  'hakata:standard:medium-thick-wavy': 'ippudo-japan:ippudo-shiromaru:core',
  'hakata:standard:extra-thick': 'ippudo-japan:ippudo-shiromaru:core',
  'hakata:heavy:thin-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:heavy:medium-thin-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:heavy:medium-thick-straight': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:heavy:medium-thick-wavy': 'ippudo-japan:ippudo-shiromaru:style',
  'hakata:heavy:extra-thick': 'ippudo-japan:ippudo-shiromaru:style',
  'gyokai-tsukemen:clean:thin-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:style | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:clean:medium-thin-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:style | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:clean:medium-thick-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:style | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:clean:medium-thick-wavy': 'yamatoya-japan:yamatoya-tsukemen-gyokai:style | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:clean:extra-thick': 'yamatoya-japan:yamatoya-tsukemen-gyokai:style | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:standard:thin-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:core | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:standard:medium-thin-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:core | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:standard:medium-thick-straight': 'yamatoya-japan:yamatoya-tsukemen-gyokai:subtype | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:standard:medium-thick-wavy': 'yamatoya-japan:yamatoya-tsukemen-gyokai:core | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:standard:extra-thick': 'yamatoya-japan:yamatoya-tsukemen-gyokai:core | chukasoba-tomita:tomita-tsukemen:style',
  'gyokai-tsukemen:heavy:thin-straight': 'chukasoba-tomita:tomita-tsukemen:core | yamatoya-japan:yamatoya-tsukemen-gyokai:style',
  'gyokai-tsukemen:heavy:medium-thin-straight': 'chukasoba-tomita:tomita-tsukemen:core | yamatoya-japan:yamatoya-tsukemen-gyokai:style',
  'gyokai-tsukemen:heavy:medium-thick-straight': 'chukasoba-tomita:tomita-tsukemen:core | yamatoya-japan:yamatoya-tsukemen-gyokai:style',
  'gyokai-tsukemen:heavy:medium-thick-wavy': 'chukasoba-tomita:tomita-tsukemen:core | yamatoya-japan:yamatoya-tsukemen-gyokai:style',
  'gyokai-tsukemen:heavy:extra-thick': 'chukasoba-tomita:tomita-tsukemen:subtype | yamatoya-japan:yamatoya-tsukemen-gyokai:style',
  'aburasoba:clean:thin-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:style',
  'aburasoba:clean:medium-thin-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:style',
  'aburasoba:clean:medium-thick-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:style',
  'aburasoba:clean:medium-thick-wavy': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:style',
  'aburasoba:clean:extra-thick': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:style',
  'aburasoba:standard:thin-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:core',
  'aburasoba:standard:medium-thin-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:core',
  'aburasoba:standard:medium-thick-straight': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:subtype',
  'aburasoba:standard:medium-thick-wavy': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:core',
  'aburasoba:standard:extra-thick': 'tokyo-aburagumi:aburagumi-aburasoba,aburagumi-karamiso-aburasoba:core',
  'aburasoba:heavy:thin-straight': 'tokyo-aburagumi:aburagumi-karamiso-aburasoba,aburagumi-aburasoba:core',
  'aburasoba:heavy:medium-thin-straight': 'tokyo-aburagumi:aburagumi-karamiso-aburasoba,aburagumi-aburasoba:core',
  'aburasoba:heavy:medium-thick-straight': 'tokyo-aburagumi:aburagumi-karamiso-aburasoba,aburagumi-aburasoba:subtype',
  'aburasoba:heavy:medium-thick-wavy': 'tokyo-aburagumi:aburagumi-karamiso-aburasoba,aburagumi-aburasoba:core',
  'aburasoba:heavy:extra-thick': 'tokyo-aburagumi:aburagumi-karamiso-aburasoba,aburagumi-aburasoba:core',
  'taiwan-mazesoba:clean:thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:clean:medium-thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:clean:medium-thick-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:clean:medium-thick-wavy': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:clean:extra-thick': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:standard:thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:standard:medium-thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:standard:medium-thick-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:standard:medium-thick-wavy': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:standard:extra-thick': 'menya-hanabi:hanabi-taiwan-mazesoba:style',
  'taiwan-mazesoba:heavy:thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:core',
  'taiwan-mazesoba:heavy:medium-thin-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:core',
  'taiwan-mazesoba:heavy:medium-thick-straight': 'menya-hanabi:hanabi-taiwan-mazesoba:core',
  'taiwan-mazesoba:heavy:medium-thick-wavy': 'menya-hanabi:hanabi-taiwan-mazesoba:core',
  'taiwan-mazesoba:heavy:extra-thick': 'menya-hanabi:hanabi-taiwan-mazesoba:subtype',
}

function summarize(subtypeId: string) {
  const [styleId, intensityId] = subtypeId.split(':')
  return recommendCatalog({ styleId: styleId!, coreId: `${styleId}:${intensityId}`, subtypeId })
    .map(({ store, items, matchReason }) => (
      `${store.id}:${items.map(({ id }) => id).join(',')}:${matchReason}`
    ))
    .join(' | ')
}

describe('catalog adapter', () => {
  test('recommends the same stores, items, order and match reasons as the legacy enricher', () => {
    const subtypeIds = styleModel.styles.flatMap((style) => style.cores
      .flatMap((core) => core.subtypes.map(({ id }) => id as string)))
    expect(subtypeIds).toHaveLength(270)
    for (const subtypeId of subtypeIds) {
      expect(summarize(subtypeId), subtypeId).toBe(legacyRecommendations[subtypeId] ?? '')
    }
  })

  test('validates the migrated dataset against the style model', () => {
    expect(validateCatalogDataset(catalogDataset)).toEqual([])
    const broken: CatalogDataset = {
      stores: [
        ...catalogDataset.stores,
        { id: 'ippudo-japan', priority: 0, styleIds: ['unknown'], sourceUrl: 'http://x.test' },
      ],
      items: [{
        id: 'broken-item',
        priority: 1,
        storeId: 'missing',
        styleId: 'hakata',
        coreIds: ['hakata:none'],
        subtypeIds: ['iekei:heavy:extra-thick'],
        price: 100,
      }],
    }
    expect(validateCatalogDataset(broken).map(({ code }) => code).sort()).toEqual([
      'CATALOG_DUPLICATE_ID',
      'CATALOG_DUPLICATE_PRIORITY',
      'CATALOG_INSECURE_URL',
      'CATALOG_PRICE_INVALID',
      'CATALOG_UNKNOWN_CORE',
      'CATALOG_UNKNOWN_STORE',
      'CATALOG_UNKNOWN_STYLE',
      'CATALOG_UNKNOWN_SUBTYPE',
    ])
  })

  test('formats prices in the item currency like the legacy panel', () => {
    const [aburasoba] = recommendCatalog({
      styleId: 'aburasoba',
      coreId: 'aburasoba:standard',
      subtypeId: 'aburasoba:standard:medium-thick-straight',
    })
    expect(aburasoba?.items.map(formatCatalogPrice)).toEqual(['￥880', '￥980'])
    expect(formatCatalogPrice(catalogDataset.items[0]!)).toBeNull()
  })
})
