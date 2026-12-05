import {
  classificationModel,
  type CompiledScoringPolicy,
  type CompletedAnswers,
  type EligibilityCandidate,
  type EligibilityOutcome,
} from '@ramen-style/classification-core'

export interface DisplayedConfidence {
  readonly primary: readonly number[]
  readonly alternatives: readonly number[]
  readonly lowConfidence: boolean
  readonly source: 'core' | 'web-adapter'
}

type ConfidencePolicy = CompiledScoringPolicy['confidence']

export function appliedConflictCount(candidate: EligibilityCandidate) {
  const trace = candidate.scoringTrace
  const core = trace.coreCandidates.find(({ coreId }) => coreId === trace.selectedCoreId)
  return core?.adjustmentLines
    .filter(({ kind, appliedPoints }) => kind === 'conflict' && appliedPoints > 0)
    .length ?? 0
}

function uncertainty(
  policy: ConfidencePolicy,
  candidate: EligibilityCandidate,
  answers: CompletedAnswers,
) {
  let total = 0
  for (const rule of [...policy.uncertainty].sort((left, right) => left.priority - right.priority)) {
    if (rule.kind === 'answer-includes') {
      const answer: readonly string[] | undefined = (answers as Readonly<Record<string, readonly string[]>>)[rule.questionId]
      if (answer?.includes(rule.optionId)) total += rule.deduction
    } else {
      const count = appliedConflictCount(candidate)
      if (count > 0) total += Math.min(rule.deductionCap, count * rule.deductionEach)
    }
  }
  return total
}

// Mirrors the accepted confidence policy over one displayed list (legacy `withConfidence`):
// the gap is measured against the next displayed candidate after the exclusion partition.
export function listConfidence(
  candidates: readonly EligibilityCandidate[],
  answers: CompletedAnswers,
  scoringPolicy: CompiledScoringPolicy = classificationModel.policy,
): readonly number[] {
  const policy = scoringPolicy.confidence
  const maximumScore = scoringPolicy.derived.maximumScore
  return candidates.map((candidate, index) => {
    const nextScore = candidates[index + 1]?.score ?? candidate.score - policy.lastResultGap
    const base = (candidate.score / maximumScore) * 100
    const gapBoost = Math.min(
      policy.gapBoostCap,
      Math.max(0, candidate.score - nextScore) * policy.gapMultiplier,
    )
    const raw = Math.round(base + gapBoost - uncertainty(policy, candidate, answers))
    return Math.max(policy.minimum, Math.min(policy.maximum, raw))
  })
}

function reportedLowConfidence(outcome: EligibilityOutcome): boolean | undefined {
  const value: unknown = Reflect.get(outcome, 'lowConfidence')
  return typeof value === 'boolean' ? value : undefined
}

function reportedConfidences(candidates: readonly EligibilityCandidate[]) {
  const values = candidates.map(({ confidence }) => confidence)
  return values.every((value): value is number => typeof value === 'number') ? values : undefined
}

// Uses the core's post-exclusion confidence when the eligibility outcome reports it;
// otherwise recomputes it over the displayed lists from the compiled scoring policy.
export function displayedConfidence(
  outcome: EligibilityOutcome,
  answers: CompletedAnswers,
  scoringPolicy: CompiledScoringPolicy = classificationModel.policy,
): DisplayedConfidence {
  const primary = outcome.selectedPrimaryResults
  const alternatives = outcome.selectedAlternatives
  const coreLowConfidence = reportedLowConfidence(outcome)
  const corePrimary = reportedConfidences(primary)
  const coreAlternatives = reportedConfidences(alternatives)
  if (coreLowConfidence !== undefined && corePrimary && coreAlternatives) {
    return {
      primary: corePrimary,
      alternatives: coreAlternatives,
      lowConfidence: coreLowConfidence,
      source: 'core',
    }
  }
  const policy = scoringPolicy.confidence
  const primaryConfidence = listConfidence(primary, answers, scoringPolicy)
  const lead = primary[0]
  const leadConfidence = primaryConfidence[0]
  const lowConfidence = !lead
    || leadConfidence === undefined
    || leadConfidence < policy.lowConfidenceThreshold
    || lead.score - (primary[1]?.score ?? 0) < policy.lowConfidenceTieGap
  return {
    primary: primaryConfidence,
    alternatives: listConfidence(alternatives, answers, scoringPolicy),
    lowConfidence,
    source: 'web-adapter',
  }
}
