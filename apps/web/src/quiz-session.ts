import {
  applyAnswer,
  evaluateFlow,
  questionModel,
  type AnswerDraft,
  type FlowState,
  type OptionId,
  type QuestionId,
} from '@ramen-style/classification-core'

import { defaultLocale, type Locale } from './i18n/locales.js'
import {
  currentSelection,
  firstInteractiveQuestion,
  isLastInteractiveQuestion,
  mergeClickOrder,
  nextInteractiveQuestion,
  nextPendingSelection,
  previousInteractiveQuestion,
  questionById,
  reconcileAnswerOrder,
  resolveQuestionCursor,
  type AnswerOrder,
} from './questionnaire.js'

export type Phase = 'intro' | 'questions' | 'results'

export interface QuizSession {
  readonly phase: Phase
  readonly locale: Locale
  readonly draft: AnswerDraft
  readonly flow: FlowState
  readonly questionId: QuestionId
  readonly answerOrder: AnswerOrder
}

function firstQuestion(flow: FlowState): QuestionId {
  const questionId = firstInteractiveQuestion(flow)
  if (!questionId) throw new Error('The question model has no interactive question')
  return questionId
}

export function createSession(locale: Locale = defaultLocale): QuizSession {
  const flow = evaluateFlow(questionModel, {})
  return {
    phase: 'intro',
    locale,
    draft: {},
    flow,
    questionId: firstQuestion(flow),
    answerOrder: {},
  }
}

export interface SessionInput {
  readonly phase: Phase
  readonly locale: Locale
  readonly draft: AnswerDraft
  readonly questionId?: QuestionId | undefined
  readonly answerOrder?: AnswerOrder
}

// Builds a consistent session: the cursor is resolved against the flow and results are only
// shown for a complete flow, so an unfinishable state never opens the results phase.
export function sessionFrom(input: SessionInput): QuizSession {
  const flow = evaluateFlow(questionModel, input.draft)
  if (flow.status === 'invalid') return createSession(input.locale)
  const questionId = resolveQuestionCursor(flow, input.questionId) ?? firstQuestion(flow)
  const phase = input.phase === 'results' && flow.status !== 'complete' ? 'intro' : input.phase
  return {
    phase,
    locale: input.locale,
    draft: input.draft,
    flow,
    questionId: phase === 'intro' && input.phase === 'results' ? firstQuestion(flow) : questionId,
    answerOrder: reconcileAnswerOrder(flow.canonicalAnswers, input.answerOrder ?? {}),
  }
}

function withoutAnswer(draft: AnswerDraft, questionId: QuestionId): AnswerDraft {
  const invalidated = new Set<string>([
    questionId,
    ...(questionModel.dependentClosures[questionId] ?? []),
  ])
  return Object.fromEntries(
    Object.entries(draft).filter(([id]) => !invalidated.has(id)),
  ) as AnswerDraft
}

function commit(
  session: QuizSession,
  questionId: QuestionId,
  optionIds: readonly OptionId[],
): QuizSession {
  if (optionIds.length === 0) {
    const draft = withoutAnswer(session.draft, questionId)
    const flow = evaluateFlow(questionModel, draft)
    return {
      ...session,
      draft,
      flow,
      answerOrder: reconcileAnswerOrder(flow.canonicalAnswers, session.answerOrder),
    }
  }
  const result = applyAnswer(questionModel, session.draft, { questionId, optionIds })
  if (!result.accepted) return session
  const answerOrder = questionById(questionId).selection.type === 'multiple'
    ? {
        ...session.answerOrder,
        [questionId]: mergeClickOrder(optionIds, session.answerOrder[questionId]),
      }
    : session.answerOrder
  return {
    ...session,
    draft: result.draft,
    flow: result.state,
    answerOrder: reconcileAnswerOrder(result.state.canonicalAnswers, answerOrder),
  }
}

// Every click is written to the answers immediately, as the legacy app did, so leaving a
// question keeps its selection and a changed branch answer resets dependent answers at once.
export function selectOption(session: QuizSession, optionId: OptionId): QuizSession {
  if (session.phase !== 'questions') return session
  const questionId = session.questionId
  const next = nextPendingSelection(questionId, session.flow, optionId)
  const current = currentSelection(questionId, session.flow)
  const unchanged = next.length === current.length
    && next.every((selected, index) => selected === current[index])
    && Object.prototype.hasOwnProperty.call(session.draft, questionId)
  if (unchanged) return session
  return commit(session, questionId, next)
}

export function canContinue(session: QuizSession) {
  const question = questionById(session.questionId)
  const selection = currentSelection(session.questionId, session.flow)
  if (selection.length < question.selection.min) return false
  return true
}

export function isLastQuestion(session: QuizSession) {
  return isLastInteractiveQuestion(session.flow, session.questionId)
}

export function continueSession(session: QuizSession): QuizSession {
  if (session.phase !== 'questions' || !canContinue(session)) return session
  const questionId = session.questionId
  const committed = Object.prototype.hasOwnProperty.call(session.draft, questionId)
    ? session
    : commit(session, questionId, currentSelection(questionId, session.flow))
  if (!Object.prototype.hasOwnProperty.call(committed.draft, questionId)) return session
  const next = nextInteractiveQuestion(committed.flow, questionId)
  if (next) return { ...committed, questionId: next }
  if (committed.flow.status !== 'complete') return committed
  return { ...committed, phase: 'results' }
}

export function goBack(session: QuizSession): QuizSession {
  if (session.phase !== 'questions') return session
  const previous = previousInteractiveQuestion(session.flow, session.questionId)
  return previous ? { ...session, questionId: previous } : { ...session, phase: 'intro' }
}

export function startQuestions(session: QuizSession): QuizSession {
  return {
    ...session,
    phase: 'questions',
    questionId: resolveQuestionCursor(session.flow, session.questionId)
      ?? firstQuestion(session.flow),
  }
}

export function adjustAnswers(session: QuizSession): QuizSession {
  return { ...session, phase: 'questions', questionId: firstQuestion(session.flow) }
}

export function restart(session: QuizSession): QuizSession {
  return createSession(session.locale)
}

export function showIntro(session: QuizSession): QuizSession {
  return { ...session, phase: 'intro' }
}

export function showResults(session: QuizSession): QuizSession {
  return session.flow.status === 'complete' ? { ...session, phase: 'results' } : session
}

export function setLocale(session: QuizSession, locale: Locale): QuizSession {
  return { ...session, locale }
}
