import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import { columnName, excelSerialToIsoDate, readWorkbook, writeWorkbook } from './workbook.js'
import { parseXml } from './xml.js'
import { readZip, writeZip } from './zip.js'

describe('xlsx writer and reader', () => {
  const rows = [
    ['text', 'number', 'flag', 'empty'],
    ['A & B < C > "D"', 24.1391709, true, null],
    ['多行\n第二行', 0, false, ''],
    ['literal _x000D_ stays', -120.5, null, null],
  ]

  it('round-trips strings, numbers, booleans and blanks', () => {
    const workbook = readWorkbook(writeWorkbook([{ name: 'data', rows, headerRow: true, textColumns: new Set([0]) }]))
    expect(workbook.sheets).toHaveLength(1)
    expect(workbook.sheets[0]!.rows).toEqual([
      ['text', 'number', 'flag', 'empty'],
      ['A & B < C > "D"', 24.1391709, true, null],
      ['多行\n第二行', 0, false, null],
      ['literal _x000D_ stays', -120.5, null, null],
    ])
  })

  it('writes identical bytes for identical input', () => {
    const first = writeWorkbook([{ name: 'a', rows }, { name: '使用說明', rows: [['x']] }])
    const second = writeWorkbook([{ name: 'a', rows }, { name: '使用說明', rows: [['x']] }])
    expect(first.equals(second)).toBe(true)
  })

  it('rejects invalid or duplicate sheet names', () => {
    expect(() => writeWorkbook([{ name: 'a/b', rows: [] }])).toThrow(/invalid sheet name/)
    expect(() => writeWorkbook([{ name: 'a', rows: [] }, { name: 'a', rows: [] }])).toThrow(/duplicate/)
  })

  it('reads shared strings without phonetic runs and decodes OOXML escapes', () => {
    const part = (xml: string) => Buffer.from(xml, 'utf8')
    const archive = writeZip([
      { name: '[Content_Types].xml', data: part('<Types/>') },
      { name: '_rels/.rels', data: part('<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
      { name: 'xl/workbook.xml', data: part('<x:workbook xmlns:x="main" xmlns:r="rel"><x:workbookPr date1904="1"/><x:sheets><x:sheet name="s" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>') },
      { name: 'xl/_rels/workbook.xml.rels', data: part('<Relationships><Relationship Id="rId1" Type=".../worksheet" Target="/xl/worksheets/one.xml"/><Relationship Id="rId2" Type=".../sharedStrings" Target="sharedStrings.xml"/></Relationships>') },
      { name: 'xl/sharedStrings.xml', data: part('<sst><si><r><t>拉</t></r><r><t xml:space="preserve">麵 </t></r><rPh sb="0" eb="1"><t>ラ</t></rPh><phoneticPr fontId="1"/></si><si><t>a_x000A_b &amp; c</t></si></sst>') },
      { name: 'xl/worksheets/one.xml', data: part('<x:worksheet><x:sheetData><x:row r="2"><x:c r="B2" t="s"><x:v>0</x:v></x:c><x:c r="D2" t="s"><x:v>1</x:v></x:c><x:c r="E2"><x:v>45000</x:v></x:c><x:c r="F2" t="str"><x:f>A1</x:f><x:v>calc</x:v></x:c></x:row></x:sheetData></x:worksheet>') },
    ])
    const workbook = readWorkbook(archive)
    expect(workbook.date1904).toBe(true)
    expect(workbook.sheets[0]!.rows).toEqual([
      [null, null, null, null, null, null],
      [null, '拉麵 ', null, 'a\nb & c', 45000, 'calc'],
    ])
  })

  it('detects corrupted archives', () => {
    const archive = writeWorkbook([{ name: 'a', rows: [['hello']] }])
    const corrupted = Buffer.from(archive)
    const sheetOffset = corrupted.indexOf(Buffer.from('xl/worksheets/sheet1.xml')) + 'xl/worksheets/sheet1.xml'.length
    corrupted[sheetOffset + 2] = corrupted[sheetOffset + 2]! ^ 0xff
    expect(() => readWorkbook(corrupted)).toThrow()
    expect(() => readZip(Buffer.from('not a zip at all, definitely not'))).toThrow(/not a ZIP/)
  })

  it('stores entries with stable checksums', () => {
    const data = Buffer.from('payload')
    const entries = readZip(writeZip([{ name: 'a.txt', data }]))
    expect(entries.get('a.txt')?.toString()).toBe('payload')
    expect(deflateRawSync(data).length).toBeGreaterThan(0)
  })
})

describe('xml parser', () => {
  it('rejects document type declarations', () => {
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')).toThrow(/not allowed/)
  })

  it('rejects mismatched tags and unknown entities', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(/mismatched/)
    expect(() => parseXml('<a>&nbsp;</a>')).toThrow(/unsupported XML entity/)
  })
})

describe('helpers', () => {
  it('names columns and converts Excel serial dates', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
    expect(excelSerialToIsoDate(46212)).toBe('2026-07-09')
    expect(excelSerialToIsoDate(44750, true)).toBe('2026-07-09')
  })
})
