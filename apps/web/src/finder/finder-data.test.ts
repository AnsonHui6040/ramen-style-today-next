import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

import { afterEach, describe, expect, test } from 'vitest'

import { finderProfileCodes } from '../finder-adapter.js'
import {
  assertFinderRegionData,
  filterFinderShops,
  formatFinderDate,
  getPopulatedFinderRegions,
  isFinderMeta,
  toSafeHttpsUrl,
  validateFinderRegionData,
  type FinderRegion,
  type FinderRegionData,
  type FinderShop,
} from './finder-data.js'

const dataDirectory = new URL('../../public/ramen-map/data/', import.meta.url)

function readData(file: string): unknown {
  return JSON.parse(readFileSync(new URL(file, dataDirectory), 'utf8'))
}

// SHA-256 of ramen-style-today@eebf00b public/ramen-map/data/*, copied byte-for-byte.
const legacyDataHashes: Readonly<Record<string, string>> = {
  'changhua.json': '08dfc1a418a71aa4cbcf9a982fc17ca36f84963606439778a80d7643fa5ff771',
  'chiayi-city.json': 'd84176a4ea8ace59b3a0d0b6db8be8c596e46318a7a23cbd149bd7a3115c0511',
  'chiayi.json': '9ab8989c86ddd9fa60315b4e955a82159940b0b6b878e939aa70f9d9986ad3f5',
  'hsinchu-city.json': 'e3a6104465f7ca1a51e24423bc63f786cc4c9c3f97965d03827257331795751a',
  'hsinchu.json': 'cdd87277905d6521e2c997e17df17bd453fd7b94e57ab06f700e98c376e3aa91',
  'hualien.json': '4ccbad491e9f5aca2dbb242cf671401b1f769b18b416287f90e6d987a3ff231c',
  'kaohsiung.json': 'b9363ab7243cd0231b8ae02b7df6d8ab9f48851aee141cfae71281537883cc22',
  'keelung.json': '22c0b6b0faae4eb1fd68a8647813bfbf548f6e09cd04e8d7f3894ace89deabb1',
  'kinmen.json': 'c629e08d672ec9bae7282633a559d632774e20171b99a822895bc024e5aaa84c',
  'lienchiang.json': '241fb740c7557ca922711f045b52ec86b60e0ce58dbab1b910144be93e8c754a',
  'meta.json': '0a87c85cc50c329aa9d4899508b838b6b05443b9b8c9444722dabc86283fc8b3',
  'miaoli.json': 'b1710403921be0e4f661d66d59f1ca4b5c83a9e7698f9ac7346531a915ecfacb',
  'nantou.json': '73ee6de286ea4a3c3e0830434c97e30b6303d319b62388fbfbebb8436ad9712f',
  'new-taipei.json': '6d440b1f272a535dae359a14bb516c509f610eec5d0ee187a976b1736b966bc4',
  'penghu.json': 'c9d4e8d1df54f3b875502865a64a1931ab5c1bb7c685204d76f8de64c24348d5',
  'pingtung.json': '6373aeb31997b8a192915ead5334b6b75eadccfc840c7f4cdedea6e12190d144',
  'taichung.json': '418b9577db81cbff2b3f8e03906e6839fe72dd27e76baab7f93a965116ef3012',
  'tainan.json': 'c5a826d4f6aebf0781b435438d99054261b4299068b7fbbdd7fa2849f3f661ce',
  'taipei.json': '294e66a2e6fe146ba18f63550973e2c3584bbab2f49031deede267d61764c3a8',
  'taitung.json': 'a7ee297554234e172d9096f61d06d049247d1298f2bd4c741b37aea6cab5aa7e',
  'taoyuan.json': '310936b92e8a5f2bc257ffbe7ba2845d15397706cd9e3e48cabb81f2c7bb9636',
  'type-profiles.json': '4d443950e633849a15aa1ed09795c00a36f86bb543d42b426faef8881d299b49',
  'yilan.json': '5d8b13b0a81f64a4329a607c2ad5c6d2c49096c702037059b69e2f29c80626ef',
  'yunlin.json': '747f3a7e0ae73884a9662eef9f29e258690be16ac156bd3ddd93f6107d6fe4ef',
}

const validShop: FinderShop = {
  shopId: 'tcg-west-menya-kokoro',
  status: 'published',
  region: '台中市',
  regionCode: 'taichung',
  district: '西區',
  areaTag: '勤美',
  name: '麵屋心',
  styleCode: 'RWHT',
  styleCodes: ['RWHT', 'RKHT'],
  style4char: '濃白重口型',
  styleFamily: '濃白系',
  address: '台中市西區範例路1號',
  lat: 24.15,
  lng: 120.67,
  openHours: '請查看官方頁面',
  website: 'https://example.com/official',
  mapUrl: 'https://www.openstreetmap.org/?mlat=24.15&mlon=120.67',
  sourceUrls: ['https://example.com/official', 'https://www.openstreetmap.org/node/1'],
  verifiedAt: '2026-07-09',
}

function regionData(overrides: Partial<FinderRegionData> = {}): FinderRegionData {
  return {
    region: '台中市',
    regionCode: 'taichung',
    updatedAt: '2026-07-09',
    defaultMap: { lat: 24.1617, lng: 120.6468, zoom: 12 },
    shopCount: 1,
    shops: [validShop],
    ...overrides,
  }
}

const originalTimeZone = process.env.TZ
afterEach(() => {
  if (originalTimeZone === undefined) delete process.env.TZ
  else process.env.TZ = originalTimeZone
})

describe('published Finder data', () => {
  test('is the byte-for-byte legacy dataset', () => {
    const files = readdirSync(dataDirectory).sort()
    expect(files).toEqual(Object.keys(legacyDataHashes).sort())
    for (const file of files) {
      const hash = createHash('sha256').update(readFileSync(new URL(file, dataDirectory))).digest('hex')
      expect(hash, file).toBe(legacyDataHashes[file])
    }
  })

  test('passes validation with 30 verified Taichung shops', () => {
    const profiles = readData('type-profiles.json') as { code: string }[]
    expect(profiles.map(({ code }) => code)).toEqual([...finderProfileCodes])
    const taichung = readData('taichung.json')
    expect(validateFinderRegionData(taichung, finderProfileCodes)).toEqual([])
    const meta = readData('meta.json')
    expect(isFinderMeta(meta)).toBe(true)
    if (!isFinderMeta(meta)) return
    expect(getPopulatedFinderRegions(meta.regions).map(({ regionCode, shopCount }) => (
      `${regionCode}:${shopCount}`
    ))).toEqual(['taichung:30'])
  })
})

describe('Finder validator', () => {
  test('accepts a verified shop and aggregates every rejected field', () => {
    expect(validateFinderRegionData(regionData(), ['RWHT', 'RKHT'])).toEqual([])
    const invalidCases: [Readonly<Record<string, unknown>>, string][] = [
      [{ sourceUrls: [] }, 'FINDER_SOURCE_INVALID'],
      [{ sourceUrls: [validShop.website] }, 'FINDER_OSM_SOURCE_MISSING'],
      [{ website: 'https://example.com/another-official-page' }, 'FINDER_WEBSITE_NOT_SOURCED'],
      [{ lat: undefined }, 'FINDER_COORDINATES_INVALID'],
      [{ styleCode: 'UNKNOWN', styleCodes: ['UNKNOWN'] }, 'FINDER_STYLE_UNSUPPORTED'],
      [{ styleCode: 'RKHT', styleCodes: ['RWHT'] }, 'FINDER_PRIMARY_STYLE_MISSING'],
      [{ name: 'Example Ramen' }, 'FINDER_PLACEHOLDER_CONTENT'],
      [{ verifiedAt: '9 July 2026' }, 'FINDER_DATE_INVALID'],
      [{ mapUrl: 'http://www.openstreetmap.org/' }, 'FINDER_LINK_INVALID'],
    ]
    for (const [overrides, code] of invalidCases) {
      const codes = validateFinderRegionData(
        { ...regionData(), shops: [{ ...validShop, ...overrides }] },
        ['RWHT', 'RKHT'],
      ).map((diagnostic) => diagnostic.code)
      expect(codes, code).toContain(code)
    }
    const duplicate = validateFinderRegionData(
      regionData({ shopCount: 1, shops: [validShop, { ...validShop }] }),
      ['RWHT', 'RKHT'],
    ).map(({ code }) => code)
    expect(duplicate).toEqual(['FINDER_DUPLICATE_SHOP', 'FINDER_SHOP_COUNT_MISMATCH'])
    expect(validateFinderRegionData({ shops: 'none' }, [])[0]?.code)
      .toBe('FINDER_STRUCTURE_INVALID')
    expect(() => assertFinderRegionData(regionData({ shopCount: 2 }), ['RWHT', 'RKHT']))
      .toThrow('shop count mismatch')
  })
})

describe('Finder filtering and formatting', () => {
  test('matches any supported style code and searchable shop text', () => {
    const clear: FinderShop = {
      ...validShop,
      shopId: 'tcg-north-clear',
      name: '清湯製作所',
      district: '北區',
      styleCode: 'CKLF',
      styleCodes: ['CKLF'],
      style4char: '清亮細緻型',
      styleFamily: '清亮系',
    }
    expect(filterFinderShops([validShop, clear], ['RKHT'], '')).toEqual([validShop])
    expect(filterFinderShops([validShop, clear], [], '北區')).toEqual([clear])
    expect(filterFinderShops([validShop, clear], [], '濃白重口')).toEqual([validShop])
    expect(filterFinderShops([validShop, clear], [], '').map(({ district }) => district))
      .toEqual(['北區', '西區'])
  })

  test('orders published shops with the explicit zh-Hant collation', () => {
    const taichung = readData('taichung.json') as FinderRegionData
    const ordered = filterFinderShops(taichung.shops, [], '')
    const expected = [...taichung.shops].sort((left, right) => (
      left.district.localeCompare(right.district, 'zh-Hant')
      || left.name.localeCompare(right.name, 'zh-Hant')
    ))
    expect(ordered.map(({ shopId }) => shopId)).toEqual(expected.map(({ shopId }) => shopId))
  })

  test('only returns absolute https URLs and populated regions', () => {
    expect(toSafeHttpsUrl('https://example.com/menu?lang=zh-TW'))
      .toBe('https://example.com/menu?lang=zh-TW')
    for (const value of ['http://example.com', 'javascript:alert(1)', '//example.com', 'not a url', 3]) {
      expect(toSafeHttpsUrl(value)).toBeNull()
    }
    const regions: FinderRegion[] = [
      { region: '台北市', regionCode: 'taipei', shopCount: 0, dataPath: '/taipei.json' },
      { region: '台中市', regionCode: 'taichung', shopCount: 30, dataPath: '/taichung.json' },
      { region: '高雄市', regionCode: 'kaohsiung', shopCount: -1, dataPath: '/kaohsiung.json' },
    ]
    expect(getPopulatedFinderRegions(regions)).toEqual([regions[1]])
  })

  test('formats calendar dates identically in every visitor time zone', () => {
    for (const timeZone of ['Asia/Taipei', 'America/Los_Angeles', 'Pacific/Kiritimati', 'UTC']) {
      process.env.TZ = timeZone
      expect(formatFinderDate('2026-07-09', 'zh-TW'), timeZone).toBe('2026/7/9')
      expect(formatFinderDate('2026-07-09', 'en'), timeZone).toBe('7/9/2026')
      expect(formatFinderDate('2026-07-09', 'ja'), timeZone).toBe('2026/7/9')
      expect(formatFinderDate('2026-05-13T20:00:00.000Z', 'zh-TW'), timeZone).toBe('2026/5/14')
    }
    expect(formatFinderDate('unknown', 'en')).toBe('unknown')
  })
})
