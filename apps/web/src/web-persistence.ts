import {
  createStoredClassificationPayloadV1,
  evaluateFlow,
  questionModel,
  restoreClassification,
  type AnswerDraft,
  type OptionId,
  type QuestionId,
  type StoredClassificationPayloadV1,
} from '@ramen-style/classification-core'

import { defaultLocale, isLocale, type Locale } from './i18n/locales.js'
import {
  isQuestionId,
  orderedQuestionIds,
  orderedQuestions,
  type AnswerOrder,
} from './questionnaire.js'
import { sessionFrom, type Phase, type QuizSession } from './quiz-session.js'

export const webStateStorageKey = 'ramen-style-today-next.state.v1'
export const webStateQuarantineKey = 'ramen-style-today-next.state.v1.quarantine'
// Read-only: the legacy key is migrated on first load and is never written or deleted.
export const legacyStateStorageKey = 'ramen-style-today.state.v1'
export const legacySourceId = 'ramen-style-today@eebf00b7ddfbbe6f01ff598e57f1e17197068a37'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface WebStateEnvelopeV1 {
  readonly envelopeVersion: 1
  readonly savedAt: string
  readonly phase: Phase
  readonly locale: Locale
  readonly questionId?: QuestionId
  readonly classification: StoredClassificationPayloadV1
  readonly answerOrder: AnswerOrder
}

export type RestoreSource = 'empty' | 'envelope' | 'legacy' | 'quarantined' | 'unavailable'

export interface RestoredWebState {
  readonly session: QuizSession
  readonly source: RestoreSource
}

type ReadResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false }

function readKey(storage: StorageLike | null, key: string): ReadResult {
  if (!storage) return { ok: false }
  try {
    return { ok: true, value: storage.getItem(key) }
  } catch {
    return { ok: false }
  }
}

function writeKey(storage: StorageLike | null, key: string, value: string) {
  if (!storage) return false
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function browserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage ?? null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPhase(value: unknown): value is Phase {
  return value === 'intro' || value === 'questions' || value === 'results'
}

const multipleQuestionIds = new Set<string>(orderedQuestions
  .filter(({ selection }) => selection.type === 'multiple')
  .map(({ id }) => id))

function readAnswerOrder(value: unknown): AnswerOrder | undefined {
  if (!isRecord(value)) return undefined
  const order: Partial<Record<QuestionId, readonly OptionId[]>> = {}
  for (const [questionId, optionIds] of Object.entries(value)) {
    if (!multipleQuestionIds.has(questionId)) return undefined
    if (!Array.isArray(optionIds)
      || !optionIds.every((optionId) => typeof optionId === 'string')) return undefined
    order[questionId as QuestionId] = optionIds as OptionId[]
  }
  return order
}

function quarantine(storage: StorageLike | null, raw: string) {
  writeKey(storage, webStateQuarantineKey, raw)
}

function fresh(locale: Locale, source: RestoreSource): RestoredWebState {
  return {
    session: sessionFrom({ phase: 'intro', locale, draft: {} }),
    source,
  }
}

function restoreEnvelope(storage: StorageLike | null, raw: string): RestoredWebState {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    quarantine(storage, raw)
    return fresh(defaultLocale, 'quarantined')
  }
  const answerOrder = isRecord(parsed) ? readAnswerOrder(parsed.answerOrder) : undefined
  if (
    !isRecord(parsed)
    || parsed.envelopeVersion !== 1
    || typeof parsed.savedAt !== 'string'
    || !isPhase(parsed.phase)
    || !isLocale(parsed.locale)
    || (parsed.questionId !== undefined && !isQuestionId(parsed.questionId))
    || !answerOrder
  ) {
    quarantine(storage, raw)
    return fresh(isRecord(parsed) && isLocale(parsed.locale) ? parsed.locale : defaultLocale, 'quarantined')
  }
  const restored = restoreClassification(questionModel, {
    kind: 'versioned',
    payload: parsed.classification,
  })
  if (restored.status !== 'restored' && restored.status !== 'restored-with-changes') {
    quarantine(storage, raw)
    return fresh(parsed.locale, 'quarantined')
  }
  return {
    session: sessionFrom({
      phase: parsed.phase,
      locale: parsed.locale,
      draft: restored.submittedAnswers,
      questionId: restored.resumeQuestionId ?? (parsed.questionId as QuestionId | undefined),
      answerOrder,
    }),
    source: 'envelope',
  }
}

function legacyStepIndex(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? Math.min(value, orderedQuestionIds.length - 1)
    : 0
}

function legacyAnswerOrder(answers: unknown): AnswerOrder {
  if (!isRecord(answers)) return {}
  const order: Partial<Record<QuestionId, readonly OptionId[]>> = {}
  for (const questionId of multipleQuestionIds) {
    const values = answers[questionId]
    if (Array.isArray(values)) {
      order[questionId as QuestionId] = values
        .filter((value): value is string => typeof value === 'string') as OptionId[]
    }
  }
  return order
}

// The legacy step index points at a question in model order. A forced question is skipped
// forward like the legacy restore did; the session then applies the core resume rule.
export function legacyStepQuestion(draft: AnswerDraft, stepIndex: unknown) {
  const flow = evaluateFlow(questionModel, draft)
  const interactive = new Set(flow.interactiveQuestionIds)
  return orderedQuestionIds
    .slice(legacyStepIndex(stepIndex))
    .find((questionId) => interactive.has(questionId))
}

function restoreLegacy(raw: string): RestoredWebState {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return fresh(defaultLocale, 'empty')
  }
  if (!isRecord(parsed)) return fresh(defaultLocale, 'empty')
  const locale = isLocale(parsed.locale) ? parsed.locale : defaultLocale
  const restored = restoreClassification(questionModel, {
    kind: 'legacy-unversioned',
    sourceId: legacySourceId,
    answers: parsed.answers,
  })
  const draft: AnswerDraft = restored.status === 'restored'
    || restored.status === 'restored-with-changes'
    ? restored.submittedAnswers
    : {}
  return {
    session: sessionFrom({
      phase: isPhase(parsed.phase) ? parsed.phase : 'intro',
      locale,
      draft,
      questionId: legacyStepQuestion(draft, parsed.stepIndex),
      answerOrder: legacyAnswerOrder(parsed.answers),
    }),
    source: 'legacy',
  }
}

export function restoreWebState(storage: StorageLike | null): RestoredWebState {
  const envelope = readKey(storage, webStateStorageKey)
  if (!envelope.ok) return fresh(defaultLocale, 'unavailable')
  if (envelope.value !== null) return restoreEnvelope(storage, envelope.value)
  const legacy = readKey(storage, legacyStateStorageKey)
  if (!legacy.ok || legacy.value === null) return fresh(defaultLocale, 'empty')
  return restoreLegacy(legacy.value)
}

export function createEnvelope(session: QuizSession, savedAt: string): WebStateEnvelopeV1 | null {
  // The core payload carries a cursor only while the flow is incomplete; the envelope keeps
  // the web cursor so reviewing a complete questionnaire resumes on the same question.
  const cursor = session.flow.status === 'incomplete' ? session.questionId : undefined
  let created = createStoredClassificationPayloadV1(questionModel, session.draft, cursor)
  if (created.status !== 'created' && cursor !== undefined) {
    created = createStoredClassificationPayloadV1(questionModel, session.draft)
  }
  if (created.status !== 'created') return null
  return {
    envelopeVersion: 1,
    savedAt,
    phase: session.phase,
    locale: session.locale,
    questionId: session.questionId,
    classification: created.payload,
    answerOrder: session.answerOrder,
  }
}

export function saveWebState(
  storage: StorageLike | null,
  session: QuizSession,
  savedAt = new Date().toISOString(),
) {
  const envelope = createEnvelope(session, savedAt)
  if (!envelope) return false
  return writeKey(storage, webStateStorageKey, JSON.stringify(envelope))
}
