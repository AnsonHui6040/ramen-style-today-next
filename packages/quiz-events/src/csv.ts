import type { QuizEvent } from './contract.js'

// The flat CSV layout shared by the local database export, the DynamoDB
// export script and the analytics dashboard: one row per v2 event, envelope
// fields as columns and the payload as compact JSON.

export const eventCsvColumns = [
  'event_id',
  'event_type',
  'schema_version',
  'app',
  'app_version',
  'questionnaire_version',
  'result_version',
  'quiz_run_id',
  'locale',
  'created_at',
  'is_test',
  'payload',
] as const

export type EventCsvColumn = (typeof eventCsvColumns)[number]
export type EventCsvRecord = Readonly<Record<EventCsvColumn, string>>

export function eventToCsvRecord(event: QuizEvent): EventCsvRecord {
  return {
    event_id: event.eventId,
    event_type: event.eventType,
    schema_version: String(event.schemaVersion),
    app: event.app,
    app_version: event.appVersion,
    questionnaire_version: event.questionnaireVersion,
    result_version: event.resultVersion,
    quiz_run_id: event.quizRunId ?? '',
    locale: event.locale,
    created_at: event.createdAt,
    is_test: event.isTest ? 'true' : 'false',
    payload: JSON.stringify(event.payload),
  }
}

export type CsvRecordResult =
  | { readonly ok: true; readonly candidate: Record<string, unknown> }
  | { readonly ok: false; readonly code: 'CSV_COLUMN_MISSING' | 'CSV_PAYLOAD_INVALID' | 'CSV_VALUE_INVALID'; readonly message: string }

/**
 * Rebuilds the event object from a CSV row. Only the column layout is checked
 * here; pass the candidate to validateQuizEvent for the contract itself.
 */
export function csvRecordToCandidate(record: Readonly<Record<string, string | undefined>>): CsvRecordResult {
  const missing = eventCsvColumns.filter((column) => record[column] === undefined)
  if (missing.length) return { ok: false, code: 'CSV_COLUMN_MISSING', message: `missing column(s): ${missing.join(', ')}` }
  const value = (column: EventCsvColumn) => (record[column] ?? '').trim()
  let payload: unknown
  try {
    payload = JSON.parse(value('payload'))
  } catch {
    return { ok: false, code: 'CSV_PAYLOAD_INVALID', message: 'payload is not valid JSON' }
  }
  const schemaVersion = Number(value('schema_version'))
  const isTest = value('is_test').toLowerCase()
  if (!['true', 'false', '1', '0'].includes(isTest)) {
    return { ok: false, code: 'CSV_VALUE_INVALID', message: 'is_test must be true or false' }
  }
  return {
    ok: true,
    candidate: {
      eventId: value('event_id'),
      eventType: value('event_type'),
      schemaVersion: Number.isInteger(schemaVersion) ? schemaVersion : value('schema_version'),
      app: value('app'),
      appVersion: value('app_version'),
      questionnaireVersion: value('questionnaire_version'),
      resultVersion: value('result_version'),
      quizRunId: value('quiz_run_id') || null,
      locale: value('locale'),
      createdAt: value('created_at'),
      isTest: isTest === 'true' || isTest === '1',
      payload,
    },
  }
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/** RFC 4180 text with a header row and CRLF line endings. */
export function toCsv(columns: readonly string[], rows: readonly Readonly<Record<string, string>>[]) {
  const lines = [columns.map(csvCell).join(','), ...rows.map((row) => columns.map((column) => csvCell(row[column] ?? '')).join(','))]
  return `${lines.join('\r\n')}\r\n`
}

/** Minimal RFC 4180 parser for trusted local files (tests and CLI tools). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        cell += character
      }
    } else if (character === '"') {
      quoted = true
    } else if (character === ',') {
      row.push(cell)
      cell = ''
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += character
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  const [header = [], ...body] = rows.filter((cells) => cells.some((value) => value !== ''))
  return body.map((cells) => Object.fromEntries(header.map((name, index) => [name.replace(/^\uFEFF/, ''), cells[index] ?? ''])))
}
