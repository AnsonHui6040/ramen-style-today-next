import {
  questionModel,
  updatePendingSelection,
  type AnswerDraft,
  type CompiledQuestion,
  type FlowState,
  type OptionId,
  type PendingQuestionState,
  type QuestionId,
} from '@ramen-style/classification-core'

export type { OptionId, QuestionId } from '@ramen-style/classification-core'

export type AnswerOrder = Readonly<Partial<Record<QuestionId, readonly OptionId[]>>>

function compareText(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

export const orderedQuestions: readonly CompiledQuestion[] = [...questionModel.questions]
  .sort((left, right) => left.order - right.order || compareText(left.id, right.id))

export const orderedQuestionIds: readonly QuestionId[] = orderedQuestions
  .map(({ id }) => id as QuestionId)

const questionPositions = new Map(orderedQuestionIds.map((id, index) => [id, index]))

export function questionById(questionId: QuestionId): CompiledQuestion {
  const question = orderedQuestions.find(({ id }) => id === questionId)
  if (!question) throw new Error(`Unknown question ${questionId}`)
  return question
}

export function isQuestionId(value: unknown): value is QuestionId {
  return typeof value === 'string' && questionPositions.has(value as QuestionId)
}

function position(questionId: QuestionId) {
  return questionPositions.get(questionId) ?? Number.MAX_SAFE_INTEGER
}

export function questionStep(questionId: QuestionId) {
  return { stepNumber: position(questionId) + 1, totalSteps: orderedQuestionIds.length }
}

function interactiveIds(flow: FlowState) {
  return [...flow.interactiveQuestionIds].sort((left, right) => position(left) - position(right))
}

// The core navigation helpers only answer while the flow is incomplete. Reviewing answers
// after completion ("adjust answers") still walks the interactive questions in model order.
export function nextInteractiveQuestion(flow: FlowState, from: QuestionId) {
  return interactiveIds(flow).find((questionId) => position(questionId) > position(from))
}

export function previousInteractiveQuestion(flow: FlowState, from: QuestionId) {
  return interactiveIds(flow).reverse().find((questionId) => position(questionId) < position(from))
}

export function firstInteractiveQuestion(flow: FlowState) {
  return interactiveIds(flow)[0]
}

export function isLastInteractiveQuestion(flow: FlowState, questionId: QuestionId) {
  return nextInteractiveQuestion(flow, questionId) === undefined
}

function hasAnswer(draft: AnswerDraft, questionId: QuestionId) {
  return Object.prototype.hasOwnProperty.call(draft, questionId)
}

function firstUnansweredInteractive(flow: FlowState) {
  return interactiveIds(flow).find((questionId) => !hasAnswer(flow.canonicalAnswers, questionId))
}

// Mirrors the core resume rule: a cursor is usable when it is interactive and does not lie
// beyond the first unanswered interactive question.
export function resolveQuestionCursor(flow: FlowState, candidate: QuestionId | undefined) {
  const interactive = new Set(flow.interactiveQuestionIds)
  const firstOpen = flow.status === 'complete' ? undefined : firstUnansweredInteractive(flow)
  if (
    candidate
    && interactive.has(candidate)
    && (firstOpen === undefined || position(candidate) <= position(firstOpen))
  ) return candidate
  return firstOpen ?? firstInteractiveQuestion(flow)
}

export function pendingStateFor(questionId: QuestionId, flow: FlowState): PendingQuestionState {
  const question = questionById(questionId)
  const allowedOptionIds = flow.allowedOptionIdsByQuestion[questionId] ?? []
  const optionOrder = question.options.map(({ id }) => id as OptionId)
  // A single-select option replaces the previous choice, so every option behaves as exclusive.
  const exclusiveOptionIds = question.selection.type === 'single'
    ? optionOrder
    : question.options.filter(({ exclusive }) => exclusive).map(({ id }) => id as OptionId)
  return {
    questionId,
    optionOrder,
    allowedOptionIds,
    exclusiveOptionIds,
    minSelections: question.selection.min,
    maxSelections: question.selection.max,
    initialUiOptionIds: question.initialUiOptionIds as readonly OptionId[],
    emptyBehavior: question.pendingSelection.emptyBehavior,
  }
}

// The selection shown for a question: the submitted answer, or the initial UI selection.
export function currentSelection(questionId: QuestionId, flow: FlowState): readonly OptionId[] {
  const allowed = new Set(flow.allowedOptionIdsByQuestion[questionId] ?? [])
  const submitted = flow.canonicalAnswers[questionId]
  const selection = submitted ?? (questionById(questionId).initialUiOptionIds as readonly OptionId[])
  return selection.filter((optionId) => allowed.has(optionId))
}

export function nextPendingSelection(
  questionId: QuestionId,
  flow: FlowState,
  optionId: OptionId,
): readonly OptionId[] {
  const state = pendingStateFor(questionId, flow)
  const current = currentSelection(questionId, flow)
  const exclusive = state.exclusiveOptionIds.includes(optionId)
  // A selected single option or exclusive option stays selected when clicked again.
  const type = !exclusive && current.includes(optionId) ? 'deselect' : 'select'
  return updatePendingSelection(state, current, { type, optionId }).optionIds
}

export function isOptionDisabled(
  questionId: QuestionId,
  selection: readonly OptionId[],
  optionId: OptionId,
) {
  const question = questionById(questionId)
  if (question.selection.type !== 'multiple') return false
  const exclusive = new Set(
    question.options.filter((option) => option.exclusive).map(({ id }) => id as OptionId),
  )
  const capReached = selection.length >= question.selection.max
  const exclusiveSelected = selection.some((selected) => exclusive.has(selected))
  return !selection.includes(optionId) && !exclusive.has(optionId) && capReached
    && !exclusiveSelected
}

// The core stores multi-select answers in canonical order; the web layer keeps click order.
export function mergeClickOrder(
  canonical: readonly OptionId[],
  previousOrder: readonly OptionId[] = [],
): readonly OptionId[] {
  const selected = new Set(canonical)
  const kept = previousOrder.filter((optionId, index) => (
    selected.has(optionId) && previousOrder.indexOf(optionId) === index
  ))
  const keptSet = new Set(kept)
  return [...kept, ...canonical.filter((optionId) => !keptSet.has(optionId))]
}

export function selectionInClickOrder(
  questionId: QuestionId,
  canonical: readonly OptionId[],
  answerOrder: AnswerOrder,
): readonly OptionId[] {
  return mergeClickOrder(canonical, answerOrder[questionId])
}

export function reconcileAnswerOrder(
  answers: AnswerDraft,
  answerOrder: AnswerOrder,
): AnswerOrder {
  const next: Partial<Record<QuestionId, readonly OptionId[]>> = {}
  for (const question of orderedQuestions) {
    const questionId = question.id as QuestionId
    const answer = answers[questionId]
    if (question.selection.type !== 'multiple' || !answer) continue
    next[questionId] = mergeClickOrder(answer, answerOrder[questionId])
  }
  return next
}

// A question counts as answered when its answer differs from the untouched initial selection.
export function answeredQuestionCount(flow: FlowState) {
  return orderedQuestions.filter((question) => {
    const answer = flow.canonicalAnswers[question.id as QuestionId]
    if (!answer || answer.length === 0) return false
    const initial = question.initialUiOptionIds
    return !(initial.length > 0
      && answer.length === initial.length
      && answer.every((optionId) => initial.includes(optionId)))
  }).length
}
