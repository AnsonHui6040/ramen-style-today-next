import {
  MAX_ALTERNATIVES,
  QUIZ_EVENT_SCHEMA_VERSION,
  appForEventType,
  type EventLocale,
  type EventPayloads,
  type EventType,
  type QuizEventOf,
  type QuizResultSummary,
} from './contract.js'
import { quizCatalog } from './generated/catalog.js'

export interface EventContext {
  readonly appVersion: string
  readonly locale: EventLocale
  readonly isTest?: boolean
  readonly questionnaireVersion?: string
  readonly resultVersion?: string
  readonly now?: () => Date
  readonly randomId?: () => string
}

export function randomEventId(): string {
  return globalThis.crypto.randomUUID()
}

/** A fresh random ID for one quiz attempt. Never persist it across sessions. */
export function createQuizRunId(randomId: () => string = randomEventId): string {
  return randomId()
}

export function createEvent<Type extends EventType>(
  eventType: Type,
  payload: EventPayloads[Type],
  quizRunId: QuizEventOf<Type>['quizRunId'],
  context: EventContext,
): QuizEventOf<Type> {
  const now = context.now ?? (() => new Date())
  const randomId = context.randomId ?? randomEventId
  return {
    eventId: randomId(),
    eventType,
    schemaVersion: QUIZ_EVENT_SCHEMA_VERSION,
    app: appForEventType(eventType),
    appVersion: context.appVersion,
    questionnaireVersion: context.questionnaireVersion ?? quizCatalog.questionnaireVersion,
    resultVersion: context.resultVersion ?? quizCatalog.resultVersion,
    quizRunId,
    locale: context.locale,
    createdAt: now().toISOString(),
    isTest: context.isTest ?? false,
    payload,
  } as QuizEventOf<Type>
}

/** Structural subset of classification-core's EligibilityCandidate. */
export interface CandidateLike {
  readonly styleId: string
  readonly coreId: string
  readonly subtypeId: string
  readonly score: number
  readonly confidence: number | null
  readonly reasons?: readonly { readonly exclusionOptionId: string }[]
}

/** Structural subset of classification-core's EligibilityOutcome. */
export interface EligibilityOutcomeLike {
  readonly selectedPrimary: CandidateLike | null
  readonly selectedAlternatives: readonly CandidateLike[]
  readonly blockedLead: CandidateLike | null
  readonly blockedCandidates: readonly CandidateLike[]
  readonly noPrimaryEligible: boolean
  readonly noEligibleCandidate: boolean
  /** Post-exclusion flag, as shown to the user (matches legacy). */
  readonly lowConfidence?: boolean
  readonly originalScoringOutcome: { readonly lowConfidence: boolean }
}

function unique(values: readonly string[]) {
  return [...new Set(values)]
}

/** Reduces an eligibility outcome to the ID-only result summary of quiz_completed. */
export function summarizeOutcome(outcome: EligibilityOutcomeLike): QuizResultSummary {
  const primary = outcome.selectedPrimary
  return {
    primary: primary
      ? {
          styleId: primary.styleId,
          coreTypeId: primary.coreId,
          subtypeId: primary.subtypeId,
          score: primary.score,
          confidence: primary.confidence,
        }
      : null,
    alternatives: outcome.selectedAlternatives.slice(0, MAX_ALTERNATIVES).map((candidate) => ({
      styleId: candidate.styleId,
      coreTypeId: candidate.coreId,
      subtypeId: candidate.subtypeId,
      score: candidate.score,
    })),
    lowConfidence: outcome.lowConfidence ?? outcome.originalScoringOutcome.lowConfidence,
    blocked: {
      leadStyleId: outcome.blockedLead?.styleId ?? null,
      styleIds: unique(outcome.blockedCandidates.map(({ styleId }) => styleId)),
      exclusionOptionIds: unique(outcome.blockedCandidates.flatMap(
        ({ reasons }) => (reasons ?? []).map(({ exclusionOptionId }) => exclusionOptionId),
      )),
      noPrimaryEligible: outcome.noPrimaryEligible,
      noEligibleCandidate: outcome.noEligibleCandidate,
    },
  }
}
