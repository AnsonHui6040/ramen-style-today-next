import { deepFreeze } from '../contracts/deep-freeze.js'
import type {
  EligibilityDiagnostic,
  EvaluateEligibilityResult,
} from '../contracts/eligibility.js'
import type { ClassificationModel } from '../contracts/model.js'
import type {
  ScoreCompletedAnswersResult,
  ScoringDiagnostic,
  ScoringOutcome,
} from '../contracts/scoring.js'
import {
  applyEligibilityPolicy,
  EligibilityDecisionError,
  eligibilityDiagnostics,
  eligibilityFailure,
  evaluateEligibility,
  hasAcceptedEligibilityIdentity,
} from '../eligibility/evaluate.js'
import type { CompletedAnswers, OptionId, QuestionId } from '../flow/types.js'
import { classificationModel as acceptedModel } from '../generated/classification-model.js'
import { validateCompletedAnswers } from '../scoring/answers.js'
import {
  assertTrustedScoringStructure,
  hasAcceptedScoringIdentity,
  scoreVerifiedModel,
  scoringDiagnostics,
  scoringFailure,
} from '../scoring/score.js'

export interface ExclusionVariantsResult {
  readonly ok: true
  /** The scoring outcome shared by every variant; scoring never reads exclusions. */
  readonly scoring: ScoringOutcome
  /** One eligibility result per requested exclusion selection, in request order. */
  readonly variants: readonly EvaluateEligibilityResult[]
}

export type EvaluateExclusionVariantsResult =
  | ExclusionVariantsResult
  | { readonly ok: false; readonly diagnostics: readonly [ScoringDiagnostic] }

/**
 * A classification model verified once and reused for many evaluations. Every method
 * returns exactly what the public `scoreCompletedAnswers` / `evaluateEligibility`
 * functions return for the same inputs; only repeated model verification, snapshot
 * cloning and re-verification of scoring outcomes this evaluator produced are skipped.
 */
export interface ClassificationEvaluator {
  readonly modelVersion: string
  readonly dataVersion: string
  score(answers: CompletedAnswers): ScoreCompletedAnswersResult
  evaluateEligibility(
    answers: CompletedAnswers,
    scoringOutcome: ScoringOutcome,
  ): EvaluateEligibilityResult
  evaluateExclusionVariants(
    answers: CompletedAnswers,
    exclusionSelections: readonly (readonly OptionId[])[],
  ): EvaluateExclusionVariantsResult
}

export type CreateClassificationEvaluatorResult =
  | { readonly ok: true; readonly evaluator: ClassificationEvaluator }
  | {
      readonly ok: false
      readonly diagnostics: readonly [ScoringDiagnostic | EligibilityDiagnostic]
    }

function isDeeplyFrozen(value: unknown): boolean {
  const seen = new WeakSet<object>()
  const stack: unknown[] = [value]
  while (stack.length) {
    const current = stack.pop()
    if (!current || typeof current !== 'object' || seen.has(current)) continue
    if (!Object.isFrozen(current)) return false
    seen.add(current)
    for (const child of Object.values(current)) stack.push(child)
  }
  return true
}

function trustedSnapshot(model: ClassificationModel): ClassificationModel {
  if (isDeeplyFrozen(model)) return model
  return deepFreeze(structuredClone(model)) as ClassificationModel
}

/**
 * Scoring is independent of the exclusions question when no scoring input reads it and
 * the compiled flow proves it has no dependencies or dependents. Only then may one scored
 * outcome be shared by all exclusion variants and exclusion validity be memoized.
 */
function exclusionsAreIndependent(model: ClassificationModel): boolean {
  const exclusionsId = model.eligibilityPolicy.exclusionsQuestionId as string
  const policy = model.policy
  const readers = new Set<string>([
    ...policy.scoredQuestions.map(({ questionId }) => questionId),
    policy.ranking.primaryFamilyQuestionId,
    ...policy.confidence.uncertainty.flatMap((entry) => (
      entry.kind === 'answer-includes' ? [entry.questionId] : []
    )),
    ...model.styleModel.styles.flatMap(({ adjustments }) => adjustments.flatMap((adjustment) => (
      (adjustment.kind === 'bonus' ? adjustment.conditions : adjustment.whenAll)
        .map(({ questionId }) => questionId)
    ))),
  ])
  const dependencies = model.questionModel.semanticDependencies[exclusionsId]
  const dependents = model.questionModel.dependentClosures[exclusionsId]
  return !readers.has(exclusionsId)
    && Array.isArray(dependencies) && dependencies.length === 0
    && Array.isArray(dependents) && dependents.length === 0
    && Object.entries(model.questionModel.semanticDependencies)
      .every(([, ids]) => !ids.includes(exclusionsId))
}

export function createClassificationEvaluator(
  input: ClassificationModel,
): CreateClassificationEvaluatorResult {
  let model: ClassificationModel
  try {
    if (!hasAcceptedScoringIdentity(input)) {
      return deepFreeze({ ok: false, diagnostics: [scoringDiagnostics.model] }) as
        CreateClassificationEvaluatorResult
    }
    if (!hasAcceptedEligibilityIdentity(input)) {
      return deepFreeze({ ok: false, diagnostics: [eligibilityDiagnostics.model] }) as
        CreateClassificationEvaluatorResult
    }
    model = trustedSnapshot(input)
    assertTrustedScoringStructure(model)
    if (!hasAcceptedScoringIdentity(model) || !hasAcceptedEligibilityIdentity(model)) {
      throw new Error('snapshot identity drift')
    }
  } catch {
    return deepFreeze({ ok: false, diagnostics: [scoringDiagnostics.model] }) as
      CreateClassificationEvaluatorResult
  }

  const exclusionsId = acceptedModel.eligibilityPolicy.exclusionsQuestionId as QuestionId
  const independent = exclusionsAreIndependent(model)
    && exclusionsAreIndependent(acceptedModel)
  /** Scoring outcomes produced (and deep-frozen) here, with the answers they were scored for. */
  const produced = new WeakMap<ScoringOutcome, CompletedAnswers>()
  const exclusionValidity = new Map<string, boolean>()

  const score = (answers: CompletedAnswers): ScoreCompletedAnswersResult => {
    const validation = validateCompletedAnswers(model.questionModel, answers)
    if (!validation.ok) return scoringFailure(scoringDiagnostics.answers)
    try {
      const outcome = scoreVerifiedModel(model, validation.answers)
      const result = deepFreeze({ ok: true, outcome }) as ScoreCompletedAnswersResult
      produced.set(outcome, validation.answers)
      return result
    } catch {
      return scoringFailure(scoringDiagnostics.invariant)
    }
  }

  const trustedEligibility = (
    answers: CompletedAnswers,
    scoringOutcome: ScoringOutcome,
  ): EvaluateEligibilityResult => {
    try {
      const outcome = applyEligibilityPolicy(acceptedModel, answers, scoringOutcome)
      const frozen = new Set<object>([
        scoringOutcome,
        ...scoringOutcome.trace.styleCandidates,
      ])
      return deepFreeze({ ok: true, outcome }, frozen) as EvaluateEligibilityResult
    } catch (error) {
      if (error instanceof EligibilityDecisionError) {
        return eligibilityFailure(eligibilityDiagnostics.unresolved)
      }
      return eligibilityFailure(eligibilityDiagnostics.invariant)
    }
  }

  const sameScoredAnswers = (left: CompletedAnswers, right: CompletedAnswers) => (
    Object.keys(left).length === Object.keys(right).length
      && (Object.keys(left) as QuestionId[]).every((questionId) => (
        questionId === exclusionsId
          || (
            Array.isArray(right[questionId])
              && left[questionId].length === right[questionId].length
              && left[questionId].every((value, index) => value === right[questionId][index])
          )
      ))
  )

  /**
   * Validates an exclusions variant of already validated answers. When the exclusions
   * question is independent its validity cannot depend on the other answers, so the
   * full validator's verdict is memoized per ordered selection.
   */
  const validateVariant = (
    base: CompletedAnswers,
    exclusions: unknown,
  ): CompletedAnswers | undefined => {
    const candidate = { ...base, [exclusionsId]: exclusions } as unknown as CompletedAnswers
    if (!independent) {
      const validation = validateCompletedAnswers(acceptedModel.questionModel, candidate)
      return validation.ok ? validation.answers : undefined
    }
    if (!Array.isArray(exclusions) || exclusions.some((value) => typeof value !== 'string')) {
      return undefined
    }
    const key = JSON.stringify(exclusions)
    let valid = exclusionValidity.get(key)
    if (valid === undefined) {
      valid = validateCompletedAnswers(acceptedModel.questionModel, candidate).ok
      exclusionValidity.set(key, valid)
    }
    return valid
      ? { ...base, [exclusionsId]: [...exclusions] } as unknown as CompletedAnswers
      : undefined
  }

  const evaluator: ClassificationEvaluator = {
    modelVersion: model.modelVersion,
    dataVersion: model.dataVersion,
    score,
    evaluateEligibility: (answers, scoringOutcome) => {
      const scoredFor = produced.get(scoringOutcome)
      if (!independent || !scoredFor) {
        return evaluateEligibility(acceptedModel, answers, scoringOutcome)
      }
      const validation = validateCompletedAnswers(acceptedModel.questionModel, answers)
      if (!validation.ok) return eligibilityFailure(eligibilityDiagnostics.answers)
      if (!sameScoredAnswers(validation.answers, scoredFor)) {
        return eligibilityFailure(eligibilityDiagnostics.scoring)
      }
      return trustedEligibility(validation.answers, scoringOutcome)
    },
    evaluateExclusionVariants: (answers, exclusionSelections) => {
      const scored = score(answers)
      if (!scored.ok) return scored
      const base = produced.get(scored.outcome)!
      const variants = exclusionSelections.map((exclusions) => {
        if (!independent) {
          const candidate = { ...answers, [exclusionsId]: exclusions } as CompletedAnswers
          const rescored = score(candidate)
          if (!rescored.ok) return eligibilityFailure(eligibilityDiagnostics.answers)
          return evaluator.evaluateEligibility(candidate, rescored.outcome)
        }
        const variant = validateVariant(base, exclusions)
        if (!variant) return eligibilityFailure(eligibilityDiagnostics.answers)
        return trustedEligibility(variant, scored.outcome)
      })
      return Object.freeze({ ok: true, scoring: scored.outcome, variants: Object.freeze(variants) })
    },
  }
  return deepFreeze({ ok: true, evaluator: Object.freeze(evaluator) }) as
    CreateClassificationEvaluatorResult
}
