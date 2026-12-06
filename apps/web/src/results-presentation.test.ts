import { readFileSync } from 'node:fs'

import {
  classificationModel,
  type EligibilityOutcome,
} from '@ramen-style/classification-core'
import { describe, expect, test } from 'vitest'

import { displayedConfidence, listConfidence } from './confidence-adapter.js'
import type { Locale } from './i18n/locales.js'
import { createTranslator } from './i18n/messages.js'
import { presentResults } from './results-presentation.js'
import { composeRuntimeResult } from './runtime.js'
import { legacyStateStorageKey, restoreWebState } from './web-persistence.js'

interface LegacyCase {
  readonly answers: Record<string, unknown>
  readonly views: Partial<Record<Locale, unknown>>
}

const fixture = JSON.parse(readFileSync(
  new URL('./fixtures/legacy-results.json', import.meta.url),
  'utf8',
)) as { readonly cases: readonly LegacyCase[] }

// The web path a legacy visitor takes: restore the legacy payload, run the core, present it.
function presentLegacyAnswers(answers: Record<string, unknown>, locale: Locale) {
  const restored = restoreWebState({
    getItem: (key) => key === legacyStateStorageKey
      ? JSON.stringify({ phase: 'results', stepIndex: 7, answers, locale })
      : null,
    setItem: () => undefined,
  })
  expect(restored.session.phase).toBe('results')
  const runtime = composeRuntimeResult(restored.session.draft)
  if (!runtime.ok) throw new Error('runtime failed')
  return {
    runtime,
    view: presentResults(
      runtime.eligibility,
      runtime.flow.completedAnswers,
      restored.session.answerOrder,
      createTranslator(locale),
    ),
  }
}

describe('results presentation parity', () => {
  test('fixture covers the legacy result branches', () => {
    const zh = fixture.cases.map(({ views }) => views['zh-TW'] as Record<string, unknown>)
    expect(zh.some((view) => view.kind === 'no-results')).toBe(true)
    expect(zh.some((view) => view.blockedLead)).toBe(true)
    expect(zh.some((view) => view.lowConfidence)).toBe(true)
  })

  for (const [index, testCase] of fixture.cases.entries()) {
    for (const [locale, expected] of Object.entries(testCase.views)) {
      test(`matches the legacy results panel for case ${index + 1} (${locale})`, () => {
        expect(presentLegacyAnswers(testCase.answers, locale as Locale).view).toEqual(expected)
      })
    }
  }
})

describe('confidence adapter', () => {
  const blockedCase = fixture.cases.find(({ views }) => (
    (views['zh-TW'] as { blockedLead?: unknown }).blockedLead
  ))!

  test('core post-exclusion confidence matches the independent web recomputation', () => {
    const { runtime } = presentLegacyAnswers(blockedCase.answers, 'zh-TW')
    const confidence = displayedConfidence(runtime.eligibility, runtime.flow.completedAnswers)
    expect(confidence.source).toBe('core')
    expect(confidence.primary).toEqual(listConfidence(
      runtime.eligibility.selectedPrimaryResults,
      runtime.flow.completedAnswers,
    ))
    expect(confidence.primary.every((value) => (
      value >= classificationModel.policy.confidence.minimum
      && value <= classificationModel.policy.confidence.maximum
    ))).toBe(true)
  })

  test('uses post-exclusion values when the core reports them', () => {
    const { runtime } = presentLegacyAnswers(blockedCase.answers, 'zh-TW')
    const reported = {
      ...runtime.eligibility,
      lowConfidence: false,
      selectedPrimaryResults: runtime.eligibility.selectedPrimaryResults
        .map((candidate, index) => ({ ...candidate, confidence: 90 - index })),
      selectedAlternatives: runtime.eligibility.selectedAlternatives
        .map((candidate) => ({ ...candidate, confidence: 50 })),
    } as EligibilityOutcome
    const confidence = displayedConfidence(reported, runtime.flow.completedAnswers)
    expect(confidence.source).toBe('core')
    expect(confidence.lowConfidence).toBe(false)
    expect(confidence.primary[0]).toBe(90)
  })
})
