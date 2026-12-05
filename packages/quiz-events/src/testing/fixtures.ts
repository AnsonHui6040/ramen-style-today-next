import { createEvent } from '../build.js'
import type { AnswerEntry, QuizEventOf, QuizResultSummary } from '../contract.js'

export const fixedRunId = '6f1c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f'

/** A complete answer set in click order that the classification model accepts. */
export const chickenPaitanAnswers: readonly AnswerEntry[] = [
  { questionId: 'form', optionIds: ['soup'] },
  { questionId: 'archetype', optionIds: ['paitan'] },
  { questionId: 'tare', optionIds: ['shio'] },
  { questionId: 'source', optionIds: ['chicken'] },
  { questionId: 'body', optionIds: ['rich'] },
  { questionId: 'noodle', optionIds: ['medium-thin-straight'] },
  { questionId: 'signature', optionIds: ['no-preference'] },
  { questionId: 'exclusions', optionIds: ['none'] },
]

export const sampleResult: QuizResultSummary = {
  primary: {
    styleId: 'chicken-paitan',
    coreTypeId: 'chicken-paitan:standard',
    subtypeId: 'chicken-paitan:standard:medium-thin-straight',
    score: 81.5,
    confidence: 84,
  },
  alternatives: [
    {
      styleId: 'tonkotsu',
      coreTypeId: 'tonkotsu:standard',
      subtypeId: 'tonkotsu:standard:thin-straight',
      score: 70,
    },
  ],
  lowConfidence: false,
  blocked: {
    leadStyleId: null,
    styleIds: [],
    exclusionOptionIds: [],
    noPrimaryEligible: false,
    noEligibleCandidate: false,
  },
}

let counter = 0

export function sequentialId() {
  counter += 1
  return `00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}`
}

export function completedEvent(
  overrides: Partial<{ answers: readonly AnswerEntry[]; result: QuizResultSummary; isTest: boolean }> = {},
): QuizEventOf<'quiz_completed'> {
  return createEvent(
    'quiz_completed',
    { answers: overrides.answers ?? chickenPaitanAnswers, result: overrides.result ?? sampleResult },
    fixedRunId,
    {
      appVersion: '0.1.0',
      locale: 'zh-TW',
      isTest: overrides.isTest ?? false,
      now: () => new Date('2026-12-01T10:00:00.000Z'),
      randomId: sequentialId,
    },
  )
}
