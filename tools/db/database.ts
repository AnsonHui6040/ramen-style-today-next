import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import {
  csvRecordToCandidate,
  eventCsvColumns,
  eventToCsvRecord,
  parseCsv,
  quizCatalog,
  toCsv,
  validateQuizEvent,
  type QuizEvent,
} from '@ramen-style/quiz-events'

import { LOCAL_DB_SCHEMA_VERSION, schemaSql } from './schema.js'

export const repositoryRoot = resolve(import.meta.dirname, '../..')
/** Git-ignored location of the local database. */
export const defaultDatabasePath = join(repositoryRoot, '.local/db/ramen-local.sqlite')
export const generatedShopsDir = join(repositoryRoot, 'data/shops/generated')

export type IngestSource = 'collector' | 'file'

export function openDatabase(path = defaultDatabasePath) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;')
  return db
}

function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Creates tables and views, then (re)loads the reference catalogs. Idempotent. */
export function initDatabase(db: DatabaseSync, root = repositoryRoot) {
  db.exec(schemaSql)
  const version = db.prepare('SELECT value FROM schema_meta WHERE key = ?').get('schema_version') as { value: string } | undefined
  if (version && Number(version.value) !== LOCAL_DB_SCHEMA_VERSION) {
    throw new Error(`database schema version ${version.value} is not ${LOCAL_DB_SCHEMA_VERSION}; delete the local database and run db:init again`)
  }
  const profiles = JSON.parse(readFileSync(join(root, 'data/shops/type-profiles.json'), 'utf8')) as {
    code: string; name: string; family: string; summary: string
  }[]
  transaction(db, () => {
    const meta = db.prepare('INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    meta.run('schema_version', String(LOCAL_DB_SCHEMA_VERSION))
    meta.run('questionnaire_version', quizCatalog.questionnaireVersion)
    meta.run('result_version', quizCatalog.resultVersion)

    const code = db.prepare(`INSERT INTO finder_codes (code, name, family, summary) VALUES (?, ?, ?, ?)
      ON CONFLICT (code) DO UPDATE SET name = excluded.name, family = excluded.family, summary = excluded.summary`)
    for (const profile of profiles) code.run(profile.code, profile.name, profile.family, profile.summary)

    const style = db.prepare(`INSERT INTO display_styles (style_id, family, display_priority) VALUES (?, ?, ?)
      ON CONFLICT (style_id) DO UPDATE SET family = excluded.family, display_priority = excluded.display_priority`)
    const core = db.prepare(`INSERT INTO core_types (core_type_id, style_id, intensity) VALUES (?, ?, ?)
      ON CONFLICT (core_type_id) DO UPDATE SET style_id = excluded.style_id, intensity = excluded.intensity`)
    for (const item of quizCatalog.styles) style.run(item.id, item.family, item.displayPriority)
    for (const item of quizCatalog.coreTypes) core.run(item.id, item.styleId, item.intensity)

    const question = db.prepare(`INSERT INTO questions (question_id, position, weight, selection_type, min_select, max_select)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (question_id) DO UPDATE SET position = excluded.position, weight = excluded.weight,
      selection_type = excluded.selection_type, min_select = excluded.min_select, max_select = excluded.max_select`)
    const option = db.prepare(`INSERT INTO question_options (question_id, option_id, position, exclusive) VALUES (?, ?, ?, ?)
      ON CONFLICT (question_id, option_id) DO UPDATE SET position = excluded.position, exclusive = excluded.exclusive`)
    for (const item of quizCatalog.questions) {
      question.run(item.id, item.order, item.weight, item.selection.type, item.selection.min, item.selection.max)
      item.options.forEach((choice, index) => option.run(item.id, choice.id, index + 1, choice.exclusive ? 1 : 0))
    }
  })
}

interface RegionFile {
  region: string
  regionCode: string
  updatedAt: string
  defaultMap: { lat: number; lng: number; zoom: number }
  districts?: { district: string; areas: string[] }[]
  shops: {
    shopId: string; status: string; district: string; areaTag?: string; name: string; nameOriginal?: string
    styleCode: string; styleCodes: string[]; style4char: string; styleFamily: string; address: string
    lat: number; lng: number; openHours?: string; website: string; mapUrl: string; sourceUrls: string[]
    verifiedAt: string; notes?: string
  }[]
}

/** Replaces regions and shops with the generated region JSON (data/shops/generated). */
export function loadShops(db: DatabaseSync, directory = generatedShopsDir) {
  const meta = JSON.parse(readFileSync(join(directory, 'meta.json'), 'utf8')) as { regions: { regionCode: string }[] }
  const known = new Set(readdirSync(directory))
  const regions = meta.regions.map(({ regionCode }) => {
    if (!known.has(`${regionCode}.json`)) throw new Error(`${regionCode}.json is listed in meta.json but missing`)
    return JSON.parse(readFileSync(join(directory, `${regionCode}.json`), 'utf8')) as RegionFile
  })
  return transaction(db, () => {
    db.exec('DELETE FROM shop_sources; DELETE FROM shop_codes; DELETE FROM shops; DELETE FROM region_districts; DELETE FROM regions;')
    const region = db.prepare(`INSERT INTO regions (region_code, region_name, updated_at, default_lat, default_lng, default_zoom, position)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
    const district = db.prepare('INSERT OR IGNORE INTO region_districts (region_code, district, area_tag) VALUES (?, ?, ?)')
    const shop = db.prepare(`INSERT INTO shops (shop_id, region_code, status, district, area_tag, name, name_original, style_code,
      style_4char, style_family, address, lat, lng, open_hours, website, map_url, verified_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    const code = db.prepare('INSERT INTO shop_codes (shop_id, code, position) VALUES (?, ?, ?)')
    const source = db.prepare('INSERT INTO shop_sources (shop_id, position, url) VALUES (?, ?, ?)')
    let shops = 0
    regions.forEach((item, index) => {
      region.run(item.regionCode, item.region, item.updatedAt, item.defaultMap.lat, item.defaultMap.lng, item.defaultMap.zoom, index + 1)
      for (const entry of item.districts ?? []) {
        if (entry.areas.length === 0) district.run(item.regionCode, entry.district, '')
        for (const area of entry.areas) district.run(item.regionCode, entry.district, area)
      }
      for (const row of item.shops) {
        shop.run(row.shopId, item.regionCode, row.status, row.district, row.areaTag ?? null, row.name, row.nameOriginal ?? null,
          row.styleCode, row.style4char, row.styleFamily, row.address, row.lat, row.lng, row.openHours ?? null, row.website,
          row.mapUrl, row.verifiedAt, row.notes ?? null)
        row.styleCodes.forEach((value, position) => code.run(row.shopId, value, position + 1))
        row.sourceUrls.forEach((url, position) => source.run(row.shopId, position + 1, url))
        shops += 1
      }
    })
    return { regions: regions.length, shops }
  })
}

export interface IngestRejection {
  readonly index: number
  readonly eventId?: string
  readonly codes: readonly string[]
}

export interface IngestResult {
  readonly accepted: number
  readonly duplicates: number
  readonly rejected: readonly IngestRejection[]
}

/** Validates each candidate against the v2 contract and appends the valid ones. */
export function ingestEvents(
  db: DatabaseSync,
  candidates: readonly unknown[],
  source: IngestSource,
  receivedAt = new Date().toISOString(),
): IngestResult {
  const rejected: IngestRejection[] = []
  const valid: QuizEvent[] = []
  candidates.forEach((candidate, index) => {
    const result = validateQuizEvent(candidate, { catalog: quizCatalog })
    if (result.ok && result.event) valid.push(result.event)
    else {
      const eventId = typeof candidate === 'object' && candidate !== null && 'eventId' in candidate
        && typeof candidate.eventId === 'string' ? candidate.eventId : undefined
      rejected.push({
        index,
        ...(eventId ? { eventId } : {}),
        codes: [...new Set(result.diagnostics.filter(({ severity }) => severity === 'error').map(({ code }) => code))],
      })
    }
  })
  return transaction(db, () => {
    const insert = db.prepare(`INSERT INTO events (event_id, event_type, schema_version, app, app_version, questionnaire_version,
      result_version, quiz_run_id, locale, created_at, is_test, payload, received_at, ingest_source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (event_id) DO NOTHING`)
    let accepted = 0
    for (const event of valid) {
      const change = insert.run(event.eventId, event.eventType, event.schemaVersion, event.app, event.appVersion,
        event.questionnaireVersion, event.resultVersion, event.quizRunId, event.locale, event.createdAt,
        event.isTest ? 1 : 0, JSON.stringify(event.payload), receivedAt, source)
      accepted += Number(change.changes)
    }
    const duplicates = valid.length - accepted
    db.prepare(`INSERT INTO ingest_log (received_at, ingest_source, accepted, duplicates, rejected, rejection_codes)
      VALUES (?, ?, ?, ?, ?, ?)`).run(receivedAt, source, accepted, duplicates, rejected.length,
      JSON.stringify([...new Set(rejected.flatMap(({ codes }) => codes))].sort()))
    return { accepted, duplicates, rejected }
  })
}

/** Reads events from .json (one event or an array), .jsonl/.ndjson or the event CSV layout. */
export function readEventFile(path: string): unknown[] {
  const text = readFileSync(path, 'utf8')
  if (/\.csv$/i.test(path)) {
    return parseCsv(text).map((record) => {
      const result = csvRecordToCandidate(record)
      return result.ok ? result.candidate : { csvError: result.code }
    })
  }
  if (/\.(?:jsonl|ndjson)$/i.test(path)) {
    return text.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      try {
        return JSON.parse(line) as unknown
      } catch {
        return { jsonError: 'line is not valid JSON' }
      }
    })
  }
  const parsed = JSON.parse(text) as unknown
  return Array.isArray(parsed) ? parsed : [parsed]
}

interface EventRow {
  event_id: string; event_type: string; schema_version: number; app: string; app_version: string
  questionnaire_version: string; result_version: string; quiz_run_id: string | null; locale: string
  created_at: string; is_test: number; payload: string
}

export function readStoredEvents(db: DatabaseSync, options: { includeTest?: boolean } = {}): QuizEvent[] {
  const rows = db.prepare(`SELECT event_id, event_type, schema_version, app, app_version, questionnaire_version, result_version,
    quiz_run_id, locale, created_at, is_test, payload FROM events ${options.includeTest === false ? 'WHERE is_test = 0' : ''}
    ORDER BY created_at, seq`).all() as unknown as EventRow[]
  return rows.map((row) => ({
    eventId: row.event_id,
    eventType: row.event_type,
    schemaVersion: row.schema_version,
    app: row.app,
    appVersion: row.app_version,
    questionnaireVersion: row.questionnaire_version,
    resultVersion: row.result_version,
    quizRunId: row.quiz_run_id,
    locale: row.locale,
    createdAt: row.created_at,
    isTest: row.is_test === 1,
    payload: JSON.parse(row.payload) as unknown,
  }) as QuizEvent)
}

/** The event CSV that the analytics dashboard uploads. */
export function exportEventsCsv(db: DatabaseSync, options: { includeTest?: boolean } = {}) {
  return toCsv(eventCsvColumns, readStoredEvents(db, options).map(eventToCsvRecord))
}

export function databaseStats(db: DatabaseSync) {
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n)
  return {
    regions: count('SELECT COUNT(*) AS n FROM regions'),
    shops: count('SELECT COUNT(*) AS n FROM shops'),
    events: count('SELECT COUNT(*) AS n FROM events'),
    quizRuns: count('SELECT COUNT(*) AS n FROM quiz_runs WHERE is_test = 0'),
    completedRuns: count('SELECT COUNT(*) AS n FROM quiz_runs WHERE is_test = 0 AND completed_events > 0'),
    finderEvents: count('SELECT COUNT(*) AS n FROM finder_events WHERE is_test = 0'),
    testEvents: count('SELECT COUNT(*) AS n FROM events WHERE is_test = 1'),
  }
}
