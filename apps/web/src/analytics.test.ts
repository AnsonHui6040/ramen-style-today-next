import { createEvent, validateQuizEvent } from '@ramen-style/quiz-events'
import { describe, expect, test } from 'vitest'

import { createWebTracker, quizCompletedPayload } from './analytics.js'
import type { OptionId } from './questionnaire.js'
import {
  continueSession,
  createSession,
  selectOption,
  showResults,
  startQuestions,
  type QuizSession,
} from './quiz-session.js'

function answer(session: QuizSession, ...optionIds: string[]) {
  let next = session
  for (const optionId of optionIds) next = selectOption(next, optionId as OptionId)
  return continueSession(next)
}

function completedSession() {
  let session = startQuestions(createSession())
  session = answer(session, 'soup')
  session = answer(session, 'paitan')
  session = answer(session, 'shoyu')
  session = answer(session, 'pork', 'chicken')
  session = answer(session, 'rich')
  session = answer(session, 'medium-thick-straight')
  session = answer(session, 'nori-spinach')
  return answer(session, 'none')
}

describe('web analytics', () => {
  test('is disabled when no collector is configured', () => {
    expect(createWebTracker('zh-TW', null).enabled).toBe(false)
  })

  test('builds a valid quiz_completed payload with answers in click order', () => {
    const session = showResults(completedSession())
    const reversed = { ...session, answerOrder: { ...session.answerOrder, source: ['chicken', 'pork'] as OptionId[] } }
    const payload = quizCompletedPayload(reversed)
    expect(payload).not.toBeNull()
    expect(payload!.answers.find(({ questionId }) => questionId === 'source')?.optionIds)
      .toEqual(['chicken', 'pork'])
    expect(payload!.result.primary).not.toBeNull()
    const event = createEvent('quiz_completed', payload!, '1b4e28ba-2fa1-41d2-883f-0016d3cca427', { appVersion: '0.1.0', locale: 'zh-TW' })
    expect(validateQuizEvent(event)).toEqual(expect.objectContaining({ ok: true }))
  })

  test('returns null for an unfinished session', () => {
    expect(quizCompletedPayload(startQuestions(createSession()))).toBeNull()
  })
})
