import { describe, expect, it } from 'vitest'

import { csvRecordToCandidate, eventCsvColumns, eventToCsvRecord, parseCsv, toCsv } from './csv.js'
import { quizCatalog } from './generated/catalog.js'
import { completedEvent } from './testing/fixtures.js'
import { generateSyntheticRuns } from './testing/synthetic.js'
import { validateQuizEvent } from './validate.js'

describe('event CSV layout', () => {
  it('round-trips an event through CSV text', () => {
    const event = completedEvent()
    const text = toCsv(eventCsvColumns, [eventToCsvRecord(event)])
    const [record] = parseCsv(text)
    const result = csvRecordToCandidate(record!)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.candidate).toEqual(event)
    expect(validateQuizEvent(result.candidate, { catalog: quizCatalog }).ok).toBe(true)
  })

  it('quotes commas, quotes and newlines and strips a byte-order mark', () => {
    const text = `\uFEFF${toCsv(['a', 'b'], [{ a: 'x,"y"', b: 'line\nbreak' }])}`
    expect(parseCsv(text)).toEqual([{ a: 'x,"y"', b: 'line\nbreak' }])
  })

  it('reports missing columns and broken payload JSON', () => {
    expect(csvRecordToCandidate({ event_id: 'x' })).toMatchObject({ ok: false, code: 'CSV_COLUMN_MISSING' })
    const record = { ...eventToCsvRecord(completedEvent()), payload: '{oops' }
    expect(csvRecordToCandidate(record)).toMatchObject({ ok: false, code: 'CSV_PAYLOAD_INVALID' })
    expect(csvRecordToCandidate({ ...eventToCsvRecord(completedEvent()), is_test: 'maybe' })).toMatchObject({ ok: false, code: 'CSV_VALUE_INVALID' })
  })
})

describe('synthetic runs', () => {
  const shops = [{ regionCode: 'taichung', shopId: 'tcg-central-example-free-id' }]
  const runs = generateSyntheticRuns({ runs: 60, seed: 7, testShare: 0.1, shops, finderShare: 0.5 })

  it('are deterministic for a seed', () => {
    expect(generateSyntheticRuns({ runs: 60, seed: 7, testShare: 0.1, shops, finderShare: 0.5 })).toEqual(runs)
  })

  it('only produce events that pass the v2 contract and catalog checks', () => {
    const events = runs.flatMap(({ events }) => events)
    expect(events.length).toBeGreaterThan(60)
    for (const event of events) {
      const result = validateQuizEvent(event, { catalog: quizCatalog })
      expect(result.diagnostics).toEqual([])
    }
    expect(new Set(events.map(({ eventId }) => eventId)).size).toBe(events.length)
  })

  it('cover completion, feedback, finder and test traffic', () => {
    const types = new Set(runs.flatMap(({ events }) => events.map(({ eventType }) => eventType)))
    expect([...types].sort()).toEqual([
      'finder_filter_changed',
      'finder_outbound_clicked',
      'finder_shop_selected',
      'quiz_completed',
      'quiz_feedback_submitted',
      'quiz_started',
    ])
    expect(runs.some(({ isTest }) => isTest)).toBe(true)
    expect(runs.some(({ completed }) => !completed)).toBe(true)
  })
})
