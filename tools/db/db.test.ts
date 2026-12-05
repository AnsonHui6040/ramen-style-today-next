import { readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { eventCsvColumns, parseCsv, type QuizEvent } from '@ramen-style/quiz-events'
import { completedEvent, generateSyntheticRuns } from '@ramen-style/quiz-events/testing'

import { buildDataset, parseEventRecords } from '../../apps/analytics/src/lib/dataset.js'
import { buildView, defaultFilters } from '../../apps/analytics/src/lib/view.js'
import { COLLECTOR_HOST, createCollector, listenCollector } from './collector.js'
import {
  databaseStats,
  exportEventsCsv,
  generatedShopsDir,
  ingestEvents,
  initDatabase,
  loadShops,
  openDatabase,
} from './database.js'

const taichung = JSON.parse(readFileSync(join(generatedShopsDir, 'taichung.json'), 'utf8')) as {
  shops: { shopId: string }[]
}
const shops = taichung.shops.map(({ shopId }) => ({ regionCode: 'taichung', shopId }))
const runs = generateSyntheticRuns({ runs: 80, seed: 42, testShare: 0.15, completionShare: 0.75, feedbackShare: 0.5, finderShare: 0.6, shops, appVersions: ['0.1.0', '0.2.0-k6'] })
const events = runs.flatMap((run) => run.events)

describe('local database', () => {
  it('loads the reference catalogs and the generated shop data', () => {
    const db = openDatabase(':memory:')
    initDatabase(db)
    expect(loadShops(db)).toEqual({ regions: 22, shops: 30 })
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n
    expect(count('SELECT COUNT(*) AS n FROM finder_codes')).toBe(16)
    expect(count('SELECT COUNT(*) AS n FROM display_styles')).toBe(18)
    expect(count('SELECT COUNT(*) AS n FROM core_types')).toBe(54)
    expect(count('SELECT COUNT(*) AS n FROM questions')).toBe(8)
    expect(count("SELECT COUNT(*) AS n FROM shops WHERE region_code = 'taichung'")).toBe(30)
    expect(count('SELECT COUNT(*) AS n FROM shop_sources')).toBeGreaterThanOrEqual(60)
    expect(count('SELECT COUNT(*) AS n FROM region_districts')).toBeGreaterThan(100)
    // Loading again replaces rather than duplicates.
    expect(loadShops(db)).toEqual({ regions: 22, shops: 30 })
    initDatabase(db)
    expect(count('SELECT COUNT(*) AS n FROM finder_codes')).toBe(16)
  })

  it('keeps events append-only', () => {
    const db = openDatabase(':memory:')
    initDatabase(db)
    expect(ingestEvents(db, [completedEvent()], 'file').accepted).toBe(1)
    expect(() => db.exec("UPDATE events SET app_version = 'x'")).toThrow(/append-only/)
    expect(() => db.exec('DELETE FROM events')).toThrow(/append-only/)
  })

  it('rejects invalid events and ignores duplicates', () => {
    const db = openDatabase(':memory:')
    initDatabase(db)
    const event = completedEvent()
    const result = ingestEvents(db, [event, event, { ...event, eventId: 'not-a-uuid' }, { ...event, sessionId: 'x' }], 'file')
    expect(result.accepted).toBe(1)
    expect(result.duplicates).toBe(1)
    expect(result.rejected.map(({ codes }) => codes)).toEqual([['EVENT_INVALID_FIELD'], ['EVENT_UNKNOWN_FIELD']])
    const log = db.prepare('SELECT accepted, duplicates, rejected, rejection_codes FROM ingest_log').all()
    expect(log).toEqual([{ accepted: 1, duplicates: 1, rejected: 2, rejection_codes: '["EVENT_INVALID_FIELD","EVENT_UNKNOWN_FIELD"]' }])
  })
})

describe('synthetic events → collector → SQLite → CSV → analytics', () => {
  const db = openDatabase(':memory:')
  let server: Server
  let endpoint = ''

  beforeAll(async () => {
    initDatabase(db)
    loadShops(db)
    server = createCollector(db)
    const address = await listenCollector(server, 0)
    expect(address.address).toBe(COLLECTOR_HOST)
    endpoint = `http://${COLLECTOR_HOST}:${address.port}`
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    db.close()
  })

  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${endpoint}/collect`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

  it('accepts single events and batches from the tracker', async () => {
    const [first, ...rest] = events
    const single = await post(first)
    expect(single.status).toBe(202)
    expect(await single.json()).toEqual({ accepted: 1, duplicates: 0, rejected: [] })
    for (let start = 0; start < rest.length; start += 50) {
      const response = await post(rest.slice(start, start + 50), { origin: 'http://localhost:5173' })
      expect(response.status).toBe(202)
      expect(response.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    }
    const again = await post(first)
    expect(await again.json()).toEqual({ accepted: 0, duplicates: 1, rejected: [] })
  })

  it('refuses invalid input, other origins and other routes', async () => {
    const invalid = await post({ ...completedEvent(), payload: { comment: 'free text' } })
    expect(invalid.status).toBe(400)
    expect((await post('{oops')).status).toBe(400)
    expect((await post([])).status).toBe(400)
    expect((await post(completedEvent(), { origin: 'https://evil.example' })).status).toBe(403)
    expect((await fetch(`${endpoint}/collect`, { method: 'POST', body: '{}', headers: { 'content-type': 'text/plain' } })).status).toBe(415)
    expect((await post('x'.repeat(300 * 1024))).status).toBe(413)
    expect((await fetch(`${endpoint}/collect`)).status).toBe(405)
    expect((await fetch(`${endpoint}/other`)).status).toBe(404)
    const preflight = await fetch(`${endpoint}/collect`, { method: 'OPTIONS', headers: { origin: 'http://127.0.0.1:4173' } })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST')
  })

  it('stores every valid event once', async () => {
    const health = await (await fetch(`${endpoint}/health`)).json() as Record<string, unknown>
    expect(health.events).toBe(events.length)
    expect(databaseStats(db).events).toBe(events.length)
  })

  it('exports a CSV that the analytics dashboard turns into the expected numbers', () => {
    const csv = exportEventsCsv(db)
    const records = parseCsv(csv)
    expect(Object.keys(records[0]!)).toEqual([...eventCsvColumns])
    const parsed = parseEventRecords(records, 'events.csv')
    expect(parsed.issues).toEqual([])
    expect(parsed.summary).toEqual({ fileName: 'events.csv', rows: events.length, accepted: events.length, rejected: 0 })

    const view = buildView(buildDataset([parsed]), defaultFilters)
    const real = runs.filter((run) => !run.isTest)
    const completed = real.filter((run) => run.completed)
    const result = (run: (typeof runs)[number]) => run.events.find((event): event is Extract<QuizEvent, { eventType: 'quiz_completed' }> => event.eventType === 'quiz_completed')!.payload.result
    const ratings = real.flatMap((run) => run.events.flatMap((event) => (event.eventType === 'quiz_feedback_submitted' ? [event.payload.rating] : [])))
    const finder = real.flatMap((run) => run.events.filter((event) => event.app === 'finder'))

    // Expected values come straight from the generator, independent of the dashboard code.
    expect(view.kpis.runs).toBe(real.length)
    expect(view.kpis.completedRuns).toBe(completed.length)
    expect(view.kpis.completionRate).toBeCloseTo(completed.length / real.length)
    expect(view.kpis.excludedTestRuns).toBe(runs.length - real.length)
    expect(view.kpis.excludedTestRuns).toBeGreaterThan(0)
    expect(view.kpis.feedbackRuns).toBe(ratings.length)
    expect(view.kpis.averageRating).toBeCloseTo(ratings.reduce((sum, value) => sum + value, 0) / ratings.length)
    expect(view.kpis.finderEvents).toBe(finder.length)
    expect(view.finder.linkedToQuizRun).toBe(finder.length)
    expect(view.kpis.lowConfidenceRate).toBeCloseTo(completed.filter((run) => result(run).lowConfidence).length / completed.length)

    const expectedStyles = new Map<string, number>()
    for (const run of completed) {
      const id = result(run).primary?.styleId ?? '(no eligible style)'
      expectedStyles.set(id, (expectedStyles.get(id) ?? 0) + 1)
    }
    expect(new Map(view.styles.map(({ id, count }) => [id, count]))).toEqual(expectedStyles)
    expect(view.questions.map(({ questionId }) => questionId)).toEqual(['form', 'archetype', 'tare', 'source', 'body', 'noodle', 'signature', 'exclusions'])
    expect(view.questions.find(({ questionId }) => questionId === 'form')!.answeredRuns).toBe(completed.length)
    // Finder events share quizRunId with their quiz run but never create runs:
    // the 0.2.0-k6 version is not mistaken for load-test traffic either.
    expect(view.versions.map(({ appVersion }) => appVersion)).toEqual(['0.1.0', '0.2.0-k6'])
    expect(view.versions.reduce((sum, row) => sum + row.runs, 0)).toBe(real.length)
  })

  it('can export only real traffic', () => {
    const records = parseCsv(exportEventsCsv(db, { includeTest: false }))
    expect(records.every((record) => record.is_test === 'false')).toBe(true)
    expect(records).toHaveLength(runs.filter((run) => !run.isTest).flatMap((run) => run.events).length)
  })
})
