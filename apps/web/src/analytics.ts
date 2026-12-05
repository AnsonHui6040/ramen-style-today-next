import {
  createTracker,
  summarizeOutcome,
  type QuizCompletedPayload,
  type Tracker,
} from '@ramen-style/quiz-events'

import type { Locale } from './i18n/locales.js'
import {
  orderedQuestions,
  selectionInClickOrder,
  type AnswerOrder,
  type QuestionId,
} from './questionnaire.js'
import { composeRuntimeResult } from './runtime.js'
import type { QuizSession } from './quiz-session.js'

export const webAppVersion = '0.1.0'

/** Reads the collector URL from the build environment. Unset means tracking is off. */
export function configuredEndpoint(): string | null {
  const value = import.meta.env.VITE_ANALYTICS_ENDPOINT as string | undefined
  return value?.trim() ? value.trim() : null
}

export function createWebTracker(
  locale: Locale,
  endpoint: string | null = configuredEndpoint(),
): Tracker {
  return createTracker({ endpoint, appVersion: webAppVersion, locale })
}

/** Builds the quiz_completed payload, or null when the session has no result. */
export function quizCompletedPayload(
  session: Pick<QuizSession, 'draft' | 'answerOrder'>,
): QuizCompletedPayload | null {
  const runtime = composeRuntimeResult(session.draft)
  if (!runtime.ok) return null
  const answers = runtime.flow.completedAnswers
  return {
    answers: orderedQuestions
      .map(({ id }) => id as QuestionId)
      .filter((id) => answers[id] !== undefined)
      .map((id) => ({
        questionId: id,
        optionIds: [...selectionInClickOrder(id, answers[id], session.answerOrder as AnswerOrder)],
      })),
    result: summarizeOutcome(runtime.eligibility),
  }
}
