import {
  applyAnswer,
  evaluateFlow,
  getNextInteractiveQuestion,
  getPreviousInteractiveQuestion,
  questionModel,
  updatePendingSelection,
  type AnswerDraft,
  type FlowState,
  type OptionId,
  type PendingQuestionState,
  type QuestionId,
} from '@ramen-style/classification-core'

import type { ParityAnswers, ParityEngine } from './engine.js'

type Question = (typeof questionModel.questions)[number]

const questions = [...questionModel.questions].sort((left, right) => left.order - right.order)
const byId = new Map<string, Question>(questions.map((question) => [question.id, question]))
const singleIds = ['form', 'archetype', 'tare', 'body', 'noodle'] as const
const multipleIds = ['source', 'signature', 'exclusions'] as const

/**
 * Legacy answers to a draft of submitted answers. A legacy empty multi-select or missing
 * single answer is "not answered", which this line represents by an absent key.
 */
export function toDraft(answers: ParityAnswers): AnswerDraft {
  const draft: Record<string, readonly string[]> = {}
  for (const id of singleIds) {
    const value = answers[id]
    if (value !== undefined) draft[id] = [value]
  }
  for (const id of multipleIds) {
    if (answers[id].length) draft[id] = [...answers[id]]
  }
  return draft as AnswerDraft
}

/**
 * A draft back to the legacy answer shape the user sees: an unanswered multi-select shows
 * its initial UI selection (`none` for exclusions, nothing for the others).
 */
export function fromDraft(draft: AnswerDraft): ParityAnswers {
  const single = (id: QuestionId) => draft[id]?.[0]
  const multiple = (id: QuestionId) => [...(draft[id] ?? byId.get(id)!.initialUiOptionIds)]
  return {
    form: single('form'),
    archetype: single('archetype'),
    tare: single('tare'),
    source: multiple('source'),
    body: single('body'),
    noodle: single('noodle'),
    signature: multiple('signature'),
    exclusions: multiple('exclusions'),
  }
}

/** The same pending-selection state the web questionnaire builds for a question. */
export function pendingState(questionId: QuestionId, flow: FlowState): PendingQuestionState {
  const question = byId.get(questionId)!
  return {
    questionId,
    optionOrder: question.options.map(({ id }) => id),
    allowedOptionIds: flow.allowedOptionIdsByQuestion[questionId] ?? [],
    exclusiveOptionIds: question.options.filter(({ exclusive }) => exclusive).map(({ id }) => id),
    minSelections: question.selection.min,
    maxSelections: question.selection.max,
    initialUiOptionIds: question.initialUiOptionIds,
    emptyBehavior: question.pendingSelection.emptyBehavior,
  }
}

function interactiveFrom(state: FlowState, questionId: QuestionId, direction: 1 | -1) {
  if (state.status === 'incomplete') {
    return direction === 1
      ? getNextInteractiveQuestion(state, questionId)
      : getPreviousInteractiveQuestion(state, questionId)
  }
  // The navigation helpers only answer for incomplete flows; walk the same interactive set.
  const interactive = new Set(state.interactiveQuestionIds)
  const position = questions.findIndex(({ id }) => id === questionId)
  for (let index = position + direction; index >= 0 && index < questions.length; index += direction) {
    if (interactive.has(questions[index]!.id as QuestionId)) return questions[index]!.id as QuestionId
  }
  return undefined
}

/**
 * Adapter from the parity engine surface onto this line's public flow runtime: options,
 * forced answers and interactivity come from `evaluateFlow`; multi-select clicks go through
 * `updatePendingSelection` exactly as the web questionnaire does; single-select clicks are
 * committed with `applyAnswer` (legacy writes them, and resets dependants, immediately).
 */
export function createCodexFlowEngine(): ParityEngine {
  const flow = (answers: ParityAnswers) => evaluateFlow(questionModel, toDraft(answers))
  return {
    questions: () => questions.map((question) => ({
      id: question.id,
      selectionType: question.selection.type,
      minSelections: question.selection.min,
      maxSelections: question.selection.max,
    })),
    options: (questionId, answers) => [
      ...(flow(answers).allowedOptionIdsByQuestion[questionId as QuestionId] ?? []),
    ],
    forced: (questionId, answers) => {
      const forced = flow(answers).forcedAnswers.find((entry) => entry.questionId === questionId)
      return forced?.optionIds.length === 1 ? forced.optionIds[0] : undefined
    },
    select: (questionId, answers, value) => {
      const id = questionId as QuestionId
      const draft = toDraft(answers)
      const state = flow(answers)
      if (byId.get(id)!.selection.type === 'single') {
        const committed = applyAnswer(questionModel, draft, { questionId: id, optionIds: [value as OptionId] })
        return fromDraft(committed.accepted ? committed.draft : { ...draft, [id]: [value] })
      }
      const pending = draft[id] ?? byId.get(id)!.initialUiOptionIds
      const next = updatePendingSelection(pendingState(id, state), pending, {
        type: pending.includes(value as OptionId) ? 'deselect' : 'select',
        optionId: value as OptionId,
      })
      const updated: Record<string, readonly string[]> = { ...draft }
      if (next.optionIds.length) updated[id] = next.optionIds
      else delete updated[id]
      return fromDraft(updated as AnswerDraft)
    },
    settle: (answers, questionId) => {
      const id = questionId as QuestionId
      const state = flow(answers)
      const interactive = new Set(state.interactiveQuestionIds)
      const landing = interactive.has(id) ? id : interactiveFrom(state, id, 1) ?? questions.at(-1)!.id
      const from = questions.findIndex((question) => question.id === id)
      const to = questions.findIndex((question) => question.id === landing)
      const written: Record<string, readonly string[]> = { ...toDraft(answers) }
      for (const forced of state.forcedAnswers) {
        const position = questions.findIndex((question) => question.id === forced.questionId)
        if (position >= from && position < to) written[forced.questionId] = forced.optionIds
      }
      return { questionId: landing, answers: fromDraft(written as AnswerDraft) }
    },
    previous: (answers, questionId) => (
      interactiveFrom(flow(answers), questionId as QuestionId, -1) ?? questions[0]!.id
    ),
    canContinue: (answers, questionId) => {
      const id = questionId as QuestionId
      const question = byId.get(id)!
      const pending = toDraft(answers)[id] ?? question.initialUiOptionIds
      return pending.length >= question.selection.min && pending.length <= question.selection.max
    },
    complete: (answers) => {
      const state = flow(answers)
      return state.status === 'complete' ? fromDraft(state.completedAnswers) : null
    },
    exclusiveValues: (questionId) => byId.get(questionId)!.options
      .filter(({ exclusive }) => exclusive)
      .map(({ id }) => id),
  }
}
