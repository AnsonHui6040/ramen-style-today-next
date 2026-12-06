import { describe, expect, test } from 'vitest'

import { evaluateEligibility } from '../eligibility/evaluate.js'
import type { CompletedAnswers, OptionId } from '../flow/types.js'
import { scoreCompletedAnswers } from '../scoring/score.js'
import {
  classificationModel,
  cloneClassificationModel,
  completedAnswers,
} from '../scoring/test-fixtures.js'
import { createClassificationEvaluator } from './create.js'

function expectDeeplyFrozen(value: unknown, seen = new WeakSet<object>()): void {
  if (!value || typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  expect(Object.isFrozen(value)).toBe(true)
  for (const child of Object.values(value)) expectDeeplyFrozen(child, seen)
}

function evaluator() {
  const created = createClassificationEvaluator(classificationModel)
  if (!created.ok) throw new Error('accepted model must create an evaluator')
  return created.evaluator
}

const paitan = {
  form: ['soup'],
  archetype: ['paitan'],
  tare: ['shoyu'],
  source: ['pork'],
  body: ['rich'],
  noodle: ['medium-thick-straight'],
  signature: ['nori-spinach'],
  exclusions: ['none'],
} as unknown as CompletedAnswers

/** The public two-step pipeline; an invalid variant fails eligibility answer validation. */
function publicEligibility(answers: CompletedAnswers, base: CompletedAnswers) {
  const scored = scoreCompletedAnswers(classificationModel, answers)
  if (scored.ok) return evaluateEligibility(classificationModel, answers, scored.outcome)
  const baseScored = scoreCompletedAnswers(classificationModel, base)
  if (!baseScored.ok) throw new Error('base answers must score')
  return evaluateEligibility(classificationModel, answers, baseScored.outcome)
}

const selections = [
  ['none'],
  ['pork'],
  ['pork', 'chicken'],
  ['chicken', 'pork'],
  ['beef', 'shrimp-crab'],
  ['pork', 'chicken', 'duck', 'fish-seafood', 'shellfish', 'dairy'],
  ['none', 'pork'],
  [],
  ['not-an-option'],
] as unknown as readonly (readonly OptionId[])[]

describe('createClassificationEvaluator', () => {
  test('verifies the accepted model once and exposes its identity', () => {
    const created = createClassificationEvaluator(classificationModel)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.evaluator.modelVersion).toBe(classificationModel.modelVersion)
    expect(created.evaluator.dataVersion).toBe(classificationModel.dataVersion)
    expectDeeplyFrozen(created)
  })

  test('accepts an equal unfrozen model snapshot and rejects identity drift', () => {
    expect(createClassificationEvaluator(cloneClassificationModel()).ok).toBe(true)
    const drifted = cloneClassificationModel()
    ;(drifted as { dataVersion: string }).dataVersion = '0'.repeat(64)
    const rejected = createClassificationEvaluator(drifted)
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.diagnostics[0].code).toBe('SCORING_MODEL_IDENTITY_MISMATCH')
    expectDeeplyFrozen(rejected)
  })

  test('scores exactly like the public scoring function', () => {
    const batch = evaluator()
    for (const answers of [completedAnswers, paitan]) {
      const received = batch.score(answers)
      expect(JSON.stringify(received)).toBe(
        JSON.stringify(scoreCompletedAnswers(classificationModel, answers)),
      )
      expectDeeplyFrozen(received)
    }
    const invalid = { ...paitan, form: ['not-a-form'] } as unknown as CompletedAnswers
    expect(batch.score(invalid)).toEqual(scoreCompletedAnswers(classificationModel, invalid))
  })

  test('evaluates eligibility exactly like the public eligibility function', () => {
    const batch = evaluator()
    const answers = { ...paitan, exclusions: ['pork'] } as unknown as CompletedAnswers
    const own = batch.score(answers)
    const external = scoreCompletedAnswers(classificationModel, answers)
    if (!own.ok || !external.ok) throw new Error('fixture must score')
    const expected = JSON.stringify(evaluateEligibility(classificationModel, answers, external.outcome))
    expect(JSON.stringify(batch.evaluateEligibility(answers, own.outcome))).toBe(expected)
    expect(JSON.stringify(batch.evaluateEligibility(answers, external.outcome))).toBe(expected)
    expectDeeplyFrozen(batch.evaluateEligibility(answers, own.outcome))

    const otherAnswers = { ...answers, body: ['light'] } as unknown as CompletedAnswers
    expect(batch.evaluateEligibility(otherAnswers, own.outcome))
      .toEqual(evaluateEligibility(classificationModel, otherAnswers, external.outcome))
    expect(batch.evaluateEligibility(otherAnswers, own.outcome).ok).toBe(false)
  })

  test('evaluates every exclusion variant exactly like scoring and eligibility per variant', () => {
    const batch = evaluator()
    const received = batch.evaluateExclusionVariants(paitan, selections)
    expect(received.ok).toBe(true)
    if (!received.ok) return
    expect(JSON.stringify(received.scoring)).toBe(
      JSON.stringify(scoreCompletedAnswers(classificationModel, paitan).ok
        && (scoreCompletedAnswers(classificationModel, paitan) as { outcome: unknown }).outcome),
    )
    expect(received.variants).toHaveLength(selections.length)
    selections.forEach((exclusions, index) => {
      const answers = { ...paitan, exclusions } as unknown as CompletedAnswers
      expect(JSON.stringify(received.variants[index]))
        .toBe(JSON.stringify(publicEligibility(answers, paitan)))
    })
    expect(received.variants.map(({ ok }) => ok)).toEqual([
      true, true, true, true, true, true, false, false, false,
    ])
    const invalid = received.variants[6]!
    if (!invalid.ok) expect(invalid.diagnostics[0].code).toBe('ELIGIBILITY_COMPLETED_ANSWERS_INVALID')
    expectDeeplyFrozen(received)
  })

  test('rejects invalid base answers before evaluating variants', () => {
    const invalid = { ...paitan, source: ['pork', 'pork'] } as unknown as CompletedAnswers
    expect(evaluator().evaluateExclusionVariants(invalid, selections))
      .toEqual(scoreCompletedAnswers(classificationModel, invalid))
  })
})
