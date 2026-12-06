export type ShopDiagnosticCode =
  | 'WORKBOOK_UNREADABLE'
  | 'SHEET_MISSING'
  | 'COLUMN_MISSING'
  | 'COLUMN_UNKNOWN'
  | 'META_INVALID'
  | 'REGION_CODE_MISMATCH'
  | 'REGION_DUPLICATE'
  | 'SHOP_FIELD_REQUIRED'
  | 'SHOP_FIELD_INVALID'
  | 'SHOP_FIELD_TOO_LONG'
  | 'SHOP_STATUS_INVALID'
  | 'SHOP_STATUS_BLANK'
  | 'SHOP_NOT_APPROVED'
  | 'SHOP_ID_DUPLICATE'
  | 'SHOP_PLACEHOLDER'
  | 'SHOP_STYLE_CODE_INVALID'
  | 'SHOP_STYLE_CODES_DEFAULTED'
  | 'SHOP_STYLE_LABEL_MISMATCH'
  | 'SHOP_REGION_MISMATCH'
  | 'SHOP_OUT_OF_BOUNDS'
  | 'SHOP_MAP_URL_MISMATCH'
  | 'SHOP_MAP_URL_UNCHECKED'
  | 'SHOP_URL_NOT_HTTPS'
  | 'SHOP_WEBSITE_NOT_SOURCED'
  | 'SHOP_OSM_SOURCE_MISSING'
  | 'SHOP_DISTRICT_NOT_IN_ADDRESS'
  | 'SHOP_REGION_NOT_IN_ADDRESS'
  | 'SHOP_DISTRICT_UNSEEDED'
  | 'SHOP_UNPUBLISHED_COLUMN'
  | 'SHOP_OSM_SOURCE_DUPLICATE'
  | 'SHOPS_IN_SEED_REGION'
  | 'STYLE_LOOKUP_DRIFT'
  | 'GENERATED_OUTPUT_STALE'
  | 'LEGACY_PARITY_MISMATCH'

export interface ShopDiagnostic {
  readonly code: ShopDiagnosticCode
  readonly severity: 'error' | 'warning'
  /** Repository-relative source path, e.g. data/shops/excel/04-taichung.xlsx. */
  readonly source: string
  readonly sheet?: string
  /** 1-based spreadsheet row. */
  readonly row?: number
  readonly column?: string
  readonly shopId?: string
  readonly message: string
}

export function formatDiagnostic(diagnostic: ShopDiagnostic) {
  const location = [
    diagnostic.source,
    diagnostic.sheet,
    diagnostic.row === undefined ? undefined : `row ${diagnostic.row}`,
    diagnostic.column,
  ].filter(Boolean).join(' › ')
  const subject = diagnostic.shopId ? ` [${diagnostic.shopId}]` : ''
  return `${diagnostic.severity.toUpperCase()} ${diagnostic.code}${subject} ${location}: ${diagnostic.message}`
}

export function hasErrors(diagnostics: readonly ShopDiagnostic[]) {
  return diagnostics.some(({ severity }) => severity === 'error')
}
