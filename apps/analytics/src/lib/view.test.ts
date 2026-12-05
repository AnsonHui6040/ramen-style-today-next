import { describe, expect, it } from 'vitest'

import { createEvent, eventToCsvRecord, quizCatalog, type QuizEvent } from '@ramen-style/quiz-events'
import { chickenPaitanAnswers, sampleResult, sequentialId } from '@ramen-style/quiz-events/testing'

import { buildDataset, parseEventRecords } from './dataset.js'
import { answeredOutOfOrder, buildView, defaultFilters, NO_ELIGIBLE_STYLE } from './view.js'

const runA = '11111111-1111-4111-8111-111111111111'
const runB = '22222222-2222-4222-8222-222222222222'
const runC = '33333333-3333-4333-8333-333333333333'

function context(appVersion = '0.1.0', isTest = false, at = '2026-12-01T10:00:00.000Z') {
  return { appVersion, locale: 'zh-TW' as const, isTest, now: () => new Date(at), randomId: sequentialId }
}

function load(events: readonly QuizEvent[], fileName = 'events.csv') {
  return parseEventRecords(events.map(eventToCsvRecord), fileName)
}

const completedA = [
  createEvent('quiz_started', { entry: 'home' }, runA, context()),
  createEvent('quiz_completed', { answers: chickenPaitanAnswers, result: sampleResult }, runA, context()),
  createEvent('quiz_feedback_submitted', { rating: 4 }, runA, context()),
]

describe('parseEventRecords', () => {
  it('accepts v2 rows and reports contract violations per row', () => {
    const good = eventToCsvRecord(completedA[1]!)
    const parsed = parseEventRecords([good, { ...good, event_id: 'nope' }, { ...good, payload: '[' }], 'mixed.csv')
    expect(parsed.summary).toEqual({ fileName: 'mixed.csv', rows: 3, accepted: 1, rejected: 2 })
    expect(parsed.issues.map(({ code, rowNumber }) => `${code}@${rowNumber}`)).toEqual(['EVENT_INVALID_FIELD@3', 'CSV_PAYLOAD_INVALID@4'])
  })

  it('recognises a v1 export and refuses to convert it', () => {
    const parsed = parseEventRecords([{ eventType: 'answer_snapshot', quizRunId: 'r1', payload: '{}' }], 'v1.csv')
    expect(parsed.events).toEqual([])
    expect(parsed.issues.map(({ code }) => code)).toEqual(['LEGACY_V1_EXPORT'])
  })
})

describe('buildDataset and buildView', () => {
  it('keeps finder events out of quiz runs even when they carry a quizRunId', () => {
    const finder = [
      createEvent('finder_shop_selected', { regionCode: 'taichung', shopId: 'tcg-shop', surface: 'list' }, runA, context()),
      createEvent('finder_outbound_clicked', { regionCode: 'taichung', shopId: 'tcg-shop', linkKind: 'map' }, runB, context()),
      createEvent('finder_filter_changed', { regionCode: 'taichung', styleFilterId: null, resultCount: 30 }, null, context()),
    ]
    const dataset = buildDataset([load([...completedA, ...finder])])
    expect(dataset.runs.map(({ quizRunId }) => quizRunId)).toEqual([runA])
    expect(dataset.runs[0]!.eventCount).toBe(3)
    const view = buildView(dataset)
    expect(view.kpis).toMatchObject({ runs: 1, completedRuns: 1, completionRate: 1, finderEvents: 3 })
    expect(view.finder.linkedToQuizRun).toBe(2)
    expect(view.finder.shops).toEqual([{ regionCode: 'taichung', shopId: 'tcg-shop', selections: 1, outboundClicks: 1 }])
  })

  it('treats only isTest as test traffic, so "k6" in a version is ordinary data', () => {
    const events = [
      createEvent('quiz_started', { entry: 'home' }, runB, context('2.0.0-k6')),
      createEvent('quiz_started', { entry: 'home' }, runC, context('0.1.0', true)),
    ]
    const view = buildView(buildDataset([load([...completedA, ...events])]))
    expect(view.kpis.runs).toBe(2)
    expect(view.kpis.excludedTestRuns).toBe(1)
    expect(view.versions.map(({ appVersion }) => appVersion)).toEqual(['0.1.0', '2.0.0-k6'])
    expect(buildView(buildDataset([load([...completedA, ...events])]), { ...defaultFilters, includeTest: true }).kpis.runs).toBe(3)
  })

  it('breaks answers down by the eight catalog questions', () => {
    const view = buildView(buildDataset([load(completedA)]))
    expect(view.questions).toHaveLength(8)
    expect(view.questions.map(({ questionId }) => questionId)).toEqual(quizCatalog.questions.map(({ id }) => id))
    const form = view.questions[0]!
    expect(form.answeredRuns).toBe(1)
    expect(form.options.find(({ id }) => id === 'soup')).toEqual({ id: 'soup', count: 1, share: 1 })
    expect(form.options.find(({ id }) => id === 'dry')).toEqual({ id: 'dry', count: 0, share: 0 })
    expect(view.styles).toEqual([{ id: 'chicken-paitan', count: 1, share: 1, family: quizCatalog.styles.find(({ id }) => id === 'chicken-paitan')!.family }])
    expect(view.intensities.find(({ id }) => id === 'standard')?.count).toBe(1)
    expect(view.kpis.averageRating).toBe(4)
    expect(view.confidence.find(({ id }) => id === '80–100')?.count).toBe(1)
  })

  it('counts runs without an eligible style and duplicate events', () => {
    const blocked = { ...sampleResult, primary: null, alternatives: [], blocked: { ...sampleResult.blocked, noPrimaryEligible: true, noEligibleCandidate: true, styleIds: ['chicken-paitan'], exclusionOptionIds: ['chicken'] } }
    const answers = chickenPaitanAnswers.map((entry) => (entry.questionId === 'exclusions' ? { questionId: 'exclusions', optionIds: ['chicken'] } : entry))
    const run = createEvent('quiz_completed', { answers, result: blocked }, runB, context())
    const file = load([...completedA, run])
    const dataset = buildDataset([file, load(completedA, 'copy.csv')])
    expect(dataset.issues.filter(({ code }) => code === 'DUPLICATE_EVENT')).toHaveLength(3)
    const view = buildView(dataset)
    expect(view.kpis.noEligibleRate).toBe(0.5)
    expect(view.kpis.blockedRate).toBe(0.5)
    expect(view.styles.find(({ id }) => id === NO_ELIGIBLE_STYLE)?.count).toBe(1)
    expect(view.exclusions.find(({ id }) => id === 'chicken')?.count).toBe(1)
    expect(buildView(dataset, { ...defaultFilters, styleId: NO_ELIGIBLE_STYLE }).kpis.runs).toBe(1)
  })

  it('filters by date range and version', () => {
    const late = createEvent('quiz_started', { entry: 'retake' }, runB, context('0.2.0', false, '2026-12-05T08:00:00.000Z'))
    const dataset = buildDataset([load([...completedA, late])])
    expect(buildView(dataset, { ...defaultFilters, dateFrom: '2026-12-02' }).kpis.runs).toBe(1)
    expect(buildView(dataset, { ...defaultFilters, dateTo: '2026-12-01' }).kpis.runs).toBe(1)
    expect(buildView(dataset, { ...defaultFilters, appVersion: '0.2.0' }).kpis.completedRuns).toBe(0)
    expect(buildView(dataset).daily).toEqual([
      { date: '2026-12-01', runs: 1, completedRuns: 1 },
      { date: '2026-12-05', runs: 1, completedRuns: 0 },
    ])
  })

  it('detects answers given out of catalog order', () => {
    const [run] = buildDataset([load(completedA)]).runs
    expect(answeredOutOfOrder(run!)).toBe(false)
    expect(answeredOutOfOrder({ ...run!, answers: [chickenPaitanAnswers[1]!, chickenPaitanAnswers[0]!, ...chickenPaitanAnswers.slice(2)] })).toBe(true)
  })
})
