import { describe, expect, it } from 'vitest'

import {
  classificationModel,
  evaluateEligibility,
  evaluateFlow,
  questionModel,
  scoreCompletedAnswers,
} from '@ramen-style/classification-core'

import { createEvent, summarizeOutcome } from './build.js'
import { quizCatalog } from './generated/catalog.js'
import { chickenPaitanAnswers, completedEvent, fixedRunId, sequentialId } from './testing/fixtures.js'
import { validateQuizEvent } from './validate.js'

const context = {
  appVersion: '0.1.0',
  locale: 'en' as const,
  now: () => new Date('2026-12-01T10:00:00.000Z'),
  randomId: sequentialId,
}

function codes(input: unknown) {
  const result = validateQuizEvent(input, { catalog: quizCatalog })
  return result.diagnostics.map(({ code, path }) => `${code}@${path}`)
}

describe('validateQuizEvent', () => {
  it('accepts a quiz_completed event built from a real classification outcome', () => {
    const draft = Object.fromEntries(chickenPaitanAnswers.map(({ questionId, optionIds }) => [questionId, optionIds]))
    const flow = evaluateFlow(questionModel, draft)
    expect(flow.status).toBe('complete')
    if (flow.status !== 'complete') return
    const scored = scoreCompletedAnswers(classificationModel, flow.completedAnswers)
    expect(scored.ok).toBe(true)
    if (!scored.ok) return
    const eligible = evaluateEligibility(classificationModel, flow.completedAnswers, scored.outcome)
    expect(eligible.ok).toBe(true)
    if (!eligible.ok) return

    const result = summarizeOutcome(eligible.outcome)
    expect(result.primary?.coreTypeId.startsWith(`${result.primary?.styleId}:`)).toBe(true)
    const event = createEvent('quiz_completed', { answers: chickenPaitanAnswers, result }, fixedRunId, context)
    const validation = validateQuizEvent(event, { catalog: quizCatalog })
    expect(validation.diagnostics).toEqual([])
    expect(validation.ok).toBe(true)
  })

  it('summarizes blocked candidates without free text', () => {
    const answers = chickenPaitanAnswers.map((entry) => entry.questionId === 'exclusions'
      ? { questionId: 'exclusions', optionIds: ['chicken'] }
      : entry)
    const draft = Object.fromEntries(answers.map(({ questionId, optionIds }) => [questionId, optionIds]))
    const flow = evaluateFlow(questionModel, draft)
    if (flow.status !== 'complete') throw new Error('flow incomplete')
    const scored = scoreCompletedAnswers(classificationModel, flow.completedAnswers)
    if (!scored.ok) throw new Error('scoring failed')
    const eligible = evaluateEligibility(classificationModel, flow.completedAnswers, scored.outcome)
    if (!eligible.ok) throw new Error('eligibility failed')
    const result = summarizeOutcome(eligible.outcome)
    expect(result.blocked.exclusionOptionIds).toEqual(['chicken'])
    expect(result.blocked.styleIds).toContain('chicken-paitan')
    expect(result.primary?.styleId).not.toBe('chicken-paitan')
    const event = createEvent('quiz_completed', { answers, result }, fixedRunId, context)
    expect(validateQuizEvent(event, { catalog: quizCatalog }).ok).toBe(true)
  })

  it('rejects unknown fields, free text and persistent identifiers', () => {
    const event = { ...completedEvent(), sessionId: 'device-123', payload: { ...completedEvent().payload, comment: 'hello' } }
    expect(codes(event)).toEqual([
      'EVENT_UNKNOWN_FIELD@/sessionId',
      'EVENT_UNKNOWN_FIELD@/payload/comment',
    ])
  })

  it('aggregates independent envelope errors', () => {
    const event = {
      ...completedEvent(),
      eventId: 'not-a-uuid',
      schemaVersion: 1,
      app: 'finder',
      quizRunId: null,
      createdAt: '2026-13-01',
      locale: 'fr',
    }
    expect(codes(event)).toEqual([
      'EVENT_UNSUPPORTED_SCHEMA@/schemaVersion',
      'EVENT_INVALID_FIELD@/eventId',
      'EVENT_APP_MISMATCH@/app',
      'EVENT_RUN_ID_REQUIRED@/quizRunId',
      'EVENT_INVALID_FIELD@/locale',
      'EVENT_INVALID_FIELD@/createdAt',
    ])
  })

  it('checks answers against the catalog in click order', () => {
    const answers = [
      { questionId: 'form', optionIds: ['soup'] },
      { questionId: 'archetype', optionIds: ['aburasoba'] },
      { questionId: 'tare', optionIds: ['shio'] },
      { questionId: 'source', optionIds: ['chicken', 'unsure'] },
      { questionId: 'body', optionIds: ['rich', 'light'] },
      { questionId: 'noodle', optionIds: ['spaghetti'] },
      { questionId: 'signature', optionIds: ['no-preference'] },
      { questionId: 'signature', optionIds: ['no-preference'] },
    ]
    expect(codes(completedEvent({ answers }))).toEqual([
      'ANSWER_DUPLICATE_QUESTION@/payload/answers/7/questionId',
      'ANSWER_OPTION_NOT_ALLOWED@/payload/answers/1/optionIds/0',
      // a dry archetype under a soup form also narrows the later questions
      'ANSWER_OPTION_NOT_ALLOWED@/payload/answers/2/optionIds/0',
      'ANSWER_OPTION_NOT_ALLOWED@/payload/answers/3/optionIds/0',
      'ANSWER_EXCLUSIVE_CONFLICT@/payload/answers/3/optionIds',
      'ANSWER_SELECTION_COUNT@/payload/answers/4/optionIds',
      'ANSWER_UNKNOWN_OPTION@/payload/answers/5/optionIds/0',
      'ANSWER_MISSING_QUESTION@/payload/answers',
    ])
  })

  it('rejects results outside the catalog hierarchy', () => {
    const event = completedEvent()
    const bad = {
      ...event,
      payload: {
        ...event.payload,
        result: {
          ...event.payload.result,
          primary: {
            styleId: 'miso',
            coreTypeId: 'chicken-paitan:standard',
            subtypeId: 'unknown:standard:thin',
            score: 50,
            confidence: 60,
          },
        },
      },
    }
    expect(codes(bad)).toEqual([
      'RESULT_INCONSISTENT_HIERARCHY@/payload/result/primary/coreTypeId',
      'RESULT_UNKNOWN_SUBTYPE@/payload/result/primary/subtypeId',
    ])
  })

  it('keeps events from another catalog version valid with a warning', () => {
    const event = { ...completedEvent(), questionnaireVersion: 'batch1.0.0+000000000000' }
    const result = validateQuizEvent(event, { catalog: quizCatalog })
    expect(result.ok).toBe(true)
    expect(result.diagnostics.map(({ code, severity }) => `${code}:${severity}`)).toEqual([
      'EVENT_CATALOG_VERSION_MISMATCH:warning',
    ])
  })

  it('accepts finder events with or without a quiz run link', () => {
    const linked = createEvent('finder_shop_selected', { regionCode: 'taichung', shopId: 'tcg-central-yoshi-ramen', surface: 'marker' }, fixedRunId, context)
    const unlinked = createEvent('finder_filter_changed', { regionCode: 'taichung', styleFilterId: 'iekei', resultCount: 4 }, null, context)
    expect(validateQuizEvent(linked, { catalog: quizCatalog }).ok).toBe(true)
    expect(validateQuizEvent(unlinked, { catalog: quizCatalog }).ok).toBe(true)
    expect(codes({ ...unlinked, payload: { ...unlinked.payload, styleFilterId: 'RWHT' } })).toEqual([
      'EVENT_INVALID_FIELD@/payload/styleFilterId',
    ])
  })

  it('rejects non-objects', () => {
    expect(codes('[]')).toEqual(['EVENT_NOT_OBJECT@'])
    expect(codes(null)).toEqual(['EVENT_NOT_OBJECT@'])
  })
})
