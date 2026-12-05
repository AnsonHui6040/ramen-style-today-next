import { posix } from 'node:path'

import { readZip, writeZip } from './zip.js'
import {
  attributeByLocalName,
  childElements,
  escapeXmlText,
  firstChild,
  parseXml,
  textContent,
  type XmlElement,
} from './xml.js'

export type CellValue = string | number | boolean | null

export interface Sheet {
  readonly name: string
  /** Dense rows; missing cells are null. Row 0 is the first spreadsheet row. */
  readonly rows: readonly (readonly CellValue[])[]
}

export interface Workbook {
  readonly sheets: readonly Sheet[]
  /** True when the workbook uses the 1904 date system. */
  readonly date1904: boolean
}

const RELATIONSHIP_OFFICE_DOCUMENT = '/officeDocument'
const RELATIONSHIP_SHARED_STRINGS = '/sharedStrings'

function readPart(parts: Map<string, Buffer>, path: string) {
  const data = parts.get(path)
  if (!data) throw new Error(`workbook part is missing: ${path}`)
  return parseXml(data.toString('utf8'))
}

function relationships(parts: Map<string, Buffer>, partPath: string) {
  const relsPath = posix.join(posix.dirname(partPath), '_rels', `${posix.basename(partPath)}.rels`)
  const data = parts.get(relsPath)
  if (!data) return []
  return childElements(parseXml(data.toString('utf8')), 'Relationship').map((relationship) => {
    const target = relationship.attributes.Target ?? ''
    const resolved = target.startsWith('/')
      ? target.slice(1)
      : posix.normalize(posix.join(posix.dirname(partPath), target))
    return {
      id: relationship.attributes.Id ?? '',
      type: relationship.attributes.Type ?? '',
      target: resolved,
    }
  })
}

/** OOXML escapes control characters as _xHHHH_ inside strings. */
function decodeOoxmlEscapes(value: string) {
  return value.replace(/_x([0-9A-Fa-f]{4})_/g, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
}

function encodeOoxmlEscapes(value: string) {
  return value
    .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, (character) => (
      `_x${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`
    ))
}

/** Text of a shared or inline string item, skipping phonetic (rPh) runs. */
function stringItemText(item: XmlElement): string {
  let result = ''
  for (const child of childElements(item)) {
    if (child.name === 't') result += textContent(child)
    else if (child.name === 'r') {
      for (const run of childElements(child, 't')) result += textContent(run)
    }
  }
  return decodeOoxmlEscapes(result)
}

function columnIndex(reference: string) {
  const letters = /^[A-Z]+/.exec(reference.toUpperCase())?.[0]
  if (!letters) return undefined
  let index = 0
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

export function columnName(index: number) {
  let name = ''
  let value = index + 1
  while (value > 0) {
    const remainder = (value - 1) % 26
    name = String.fromCharCode(65 + remainder) + name
    value = Math.floor((value - 1) / 26)
  }
  return name
}

function cellValue(cell: XmlElement, sharedStrings: readonly string[]): CellValue {
  const type = cell.attributes.t ?? 'n'
  const valueElement = firstChild(cell, 'v')
  const raw = valueElement ? textContent(valueElement) : undefined
  switch (type) {
    case 's': {
      const shared = sharedStrings[Number(raw)]
      if (shared === undefined) throw new Error(`shared string ${raw} is missing`)
      return shared
    }
    case 'inlineStr': {
      const inline = firstChild(cell, 'is')
      return inline ? stringItemText(inline) : ''
    }
    case 'str':
    case 'd':
    case 'e':
      return raw === undefined ? null : decodeOoxmlEscapes(raw)
    case 'b':
      return raw === undefined ? null : raw.trim() === '1'
    default: {
      if (raw === undefined || raw.trim() === '') return null
      const number = Number(raw)
      return Number.isFinite(number) ? number : raw
    }
  }
}

function readSheetRows(sheet: XmlElement, sharedStrings: readonly string[]): CellValue[][] {
  const data = firstChild(sheet, 'sheetData')
  if (!data) return []
  const rows: CellValue[][] = []
  let nextRow = 0
  for (const row of childElements(data, 'row')) {
    const rowNumber = row.attributes.r ? Number(row.attributes.r) - 1 : nextRow
    nextRow = rowNumber + 1
    const values: CellValue[] = []
    let nextColumn = 0
    for (const cell of childElements(row, 'c')) {
      const column = cell.attributes.r ? columnIndex(cell.attributes.r) ?? nextColumn : nextColumn
      nextColumn = column + 1
      while (values.length < column) values.push(null)
      values[column] = cellValue(cell, sharedStrings)
    }
    while (rows.length < rowNumber) rows.push([])
    rows[rowNumber] = values
  }
  const width = Math.max(0, ...rows.map((row) => row.length))
  return rows.map((row) => [...row, ...Array<CellValue>(width - row.length).fill(null)])
}

export function readWorkbook(buffer: Buffer): Workbook {
  const parts = readZip(buffer)
  const workbookPath = relationships(parts, '')
    .find(({ type }) => type.endsWith(RELATIONSHIP_OFFICE_DOCUMENT))?.target ?? 'xl/workbook.xml'
  const workbook = readPart(parts, workbookPath)
  const workbookRelationships = relationships(parts, workbookPath)
  const sharedStringsPath = workbookRelationships
    .find(({ type }) => type.endsWith(RELATIONSHIP_SHARED_STRINGS))?.target
  const sharedStrings = sharedStringsPath && parts.has(sharedStringsPath)
    ? childElements(readPart(parts, sharedStringsPath), 'si').map(stringItemText)
    : []
  const properties = firstChild(workbook, 'workbookPr')
  const date1904 = ['1', 'true'].includes(properties?.attributes.date1904 ?? '')
  const sheetList = firstChild(workbook, 'sheets')
  const sheets = (sheetList ? childElements(sheetList, 'sheet') : []).map((sheet) => {
    const id = attributeByLocalName(sheet, 'id')
    const target = workbookRelationships.find((relationship) => relationship.id === id)?.target
    if (!target) throw new Error(`sheet ${sheet.attributes.name} has no worksheet part`)
    return {
      name: sheet.attributes.name ?? '',
      rows: readSheetRows(readPart(parts, target), sharedStrings),
    }
  })
  return { sheets, date1904 }
}

export interface SheetSpec {
  readonly name: string
  readonly rows: readonly (readonly CellValue[])[]
  /** Column widths in characters, by column index. */
  readonly columnWidths?: readonly number[]
  /** Columns whose cells are formatted as text so Excel keeps dates/IDs verbatim. */
  readonly textColumns?: ReadonlySet<number>
  /** Columns that wrap text (multi-line cells). */
  readonly wrapColumns?: ReadonlySet<number>
  /** Bold, frozen first row. */
  readonly headerRow?: boolean
}

const STYLE_DEFAULT = 0
const STYLE_HEADER = 1
const STYLE_TEXT = 2
const STYLE_TEXT_WRAP = 3

const stylesXml = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>',
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>',
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="4">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  '<xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>',
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>',
  '</cellXfs>',
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
  '</styleSheet>',
].join('')

function cellXml(value: CellValue, reference: string, style: number) {
  const styleAttribute = style === STYLE_DEFAULT ? '' : ` s="${style}"`
  if (value === null || value === '') {
    return style === STYLE_DEFAULT ? '' : `<c r="${reference}"${styleAttribute}/>`
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`cannot write non-finite number at ${reference}`)
    return `<c r="${reference}"${styleAttribute}><v>${String(value)}</v></c>`
  }
  if (typeof value === 'boolean') {
    return `<c r="${reference}" t="b"${styleAttribute}><v>${value ? 1 : 0}</v></c>`
  }
  const text = escapeXmlText(encodeOoxmlEscapes(value))
  return `<c r="${reference}" t="inlineStr"${styleAttribute}><is><t xml:space="preserve">${text}</t></is></c>`
}

function sheetXml(spec: SheetSpec) {
  const width = Math.max(0, ...spec.rows.map((row) => row.length))
  const rows = spec.rows.map((row, rowIndex) => {
    const cells = Array.from({ length: width }, (_unused, columnIndex) => {
      const value = row[columnIndex] ?? null
      const style = spec.headerRow && rowIndex === 0
        ? STYLE_HEADER
        : spec.wrapColumns?.has(columnIndex)
          ? STYLE_TEXT_WRAP
          : spec.textColumns?.has(columnIndex) && typeof value !== 'number'
            ? STYLE_TEXT
            : STYLE_DEFAULT
      return cellXml(value, `${columnName(columnIndex)}${rowIndex + 1}`, style)
    }).join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }).join('')
  const pane = spec.headerRow
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
  const columns = spec.columnWidths?.length
    ? `<cols>${spec.columnWidths.map((columnWidth, index) => (
        `<col min="${index + 1}" max="${index + 1}" width="${columnWidth}" customWidth="1"/>`
      )).join('')}</cols>`
    : ''
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    pane,
    columns,
    `<sheetData>${rows}</sheetData>`,
    '</worksheet>',
  ].join('')
}

/** Writes a deterministic workbook: identical input always yields identical bytes. */
export function writeWorkbook(sheets: readonly SheetSpec[]): Buffer {
  const names = new Set<string>()
  for (const sheet of sheets) {
    if (!sheet.name || sheet.name.length > 31 || /[\\/?*[\]:]/.test(sheet.name)) {
      throw new Error(`invalid sheet name: ${sheet.name}`)
    }
    if (names.has(sheet.name)) throw new Error(`duplicate sheet name: ${sheet.name}`)
    names.add(sheet.name)
  }
  const sheetOverrides = sheets.map((_sheet, index) => (
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  )).join('')
  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    sheetOverrides,
    '</Types>',
  ].join('')
  const rootRelationships = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('')
  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<bookViews><workbookView/></bookViews>',
    `<sheets>${sheets.map((sheet, index) => (
      `<sheet name="${escapeXmlText(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
    )).join('')}</sheets>`,
    '</workbook>',
  ].join('')
  const workbookRelationships = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...sheets.map((_sheet, index) => (
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
    )),
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('')

  return writeZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelationships, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRelationships, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml, 'utf8') },
    ...sheets.map((sheet, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: Buffer.from(sheetXml(sheet), 'utf8'),
    })),
  ])
}

/** Converts an Excel serial date to YYYY-MM-DD (UTC). */
export function excelSerialToIsoDate(serial: number, date1904 = false) {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)
  const date = new Date(epoch + Math.round(serial * 86_400_000))
  return date.toISOString().slice(0, 10)
}
