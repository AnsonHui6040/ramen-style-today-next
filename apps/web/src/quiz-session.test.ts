import { describe, expect, test } from 'vitest'

import {
  answeredQuestionCount,
  currentSelection,
  isOptionDisabled,
  mergeClickOrder,
  questionStep,
  type OptionId,
} from './questionnaire.js'
import {
  adjustAnswers,
  canContinue,
  continueSession,
  createSession,
  goBack,
  isLastQuestion,
  restart,
  selectOption,
  sessionFrom,
  startQuestions,
  type QuizSession,
} from './quiz-session.js'

function answer(session: QuizSession, ...optionIds: string[]) {
  let next = session
  for (const optionId of optionIds) next = selectOption(next, optionId as OptionId)
  return continueSession(next)
}

function soupPaitan() {
  let session = startQuestions(createSession())
  session = answer(session, 'soup')
  session = answer(session, 'paitan')
  session = answer(session, 'shoyu')
  session = answer(session, 'pork', 'chicken')
  session = answer(session, 'rich')
  session = answer(session, 'medium-thick-straight')
  return answer(session, 'nori-spinach')
}

describe('questionnaire selection semantics', () => {
  test('a single-select option replaces the previous choice and cannot be toggled off', () => {
    let session = startQuestions(createSession())
    session = selectOption(session, 'soup')
    session = selectOption(session, 'tsukemen')
    expect(session.draft.form).toEqual(['tsukemen'])
    session = selectOption(session, 'tsukemen')
    expect(session.draft.form).toEqual(['tsukemen'])
  })

  test('multi-select keeps click order, caps selections and lets exclusive options replace', () => {
    let session = startQuestions(createSession())
    session = answer(session, 'soup')
    session = answer(session, 'paitan')
    session = answer(session, 'shoyu')
    expect(session.questionId).toBe('source')
    session = selectOption(session, 'chicken')
    session = selectOption(session, 'pork')
    expect(session.draft.source).toEqual(['pork', 'chicken'])
    expect(session.answerOrder.source).toEqual(['chicken', 'pork'])
    const selection = currentSelection('source', session.flow)
    expect(isOptionDisabled('source', selection, 'duck' as OptionId)).toBe(true)
    expect(isOptionDisabled('source', selection, 'unsure' as OptionId)).toBe(false)
    session = selectOption(session, 'duck')
    expect(session.draft.source).toEqual(['pork', 'chicken'])
    session = selectOption(session, 'unsure')
    expect(session.draft.source).toEqual(['unsure'])
    session = selectOption(session, 'unsure')
    expect(session.draft.source).toEqual(['unsure'])
    session = selectOption(session, 'duck')
    expect(session.draft.source).toEqual(['duck'])
    session = selectOption(session, 'duck')
    expect(session.draft.source).toBeUndefined()
    expect(canContinue(session)).toBe(false)
  })

  test('exclusions start on the initial "none" selection and restore it when emptied', () => {
    let session = soupPaitan()
    expect(session.questionId).toBe('exclusions')
    expect(currentSelection('exclusions', session.flow)).toEqual(['none'])
    expect(canContinue(session)).toBe(true)
    session = selectOption(session, 'dairy')
    session = selectOption(session, 'pork')
    expect(session.answerOrder.exclusions).toEqual(['dairy', 'pork'])
    session = selectOption(session, 'dairy')
    session = selectOption(session, 'pork')
    expect(session.draft.exclusions).toEqual(['none'])
  })

  test('merges canonical answers with click order', () => {
    expect(mergeClickOrder(['pork', 'chicken'] as OptionId[], ['chicken'] as OptionId[]))
      .toEqual(['chicken', 'pork'])
    expect(mergeClickOrder(['pork'] as OptionId[], ['chicken', 'pork', 'pork'] as OptionId[]))
      .toEqual(['pork'])
  })
})

describe('questionnaire navigation', () => {
  test('skips forced questions and keeps legacy step numbering', () => {
    let session = startQuestions(createSession())
    session = answer(session, 'tsukemen')
    session = answer(session, 'miso-rich')
    expect(session.questionId).toBe('source')
    expect(session.flow.canonicalAnswers.tare).toEqual(['miso'])
    expect(questionStep('source')).toEqual({ stepNumber: 4, totalSteps: 8 })
    expect(goBack(session).questionId).toBe('archetype')
  })

  test('opens results only from the last interactive question', () => {
    let session = soupPaitan()
    expect(isLastQuestion(session)).toBe(true)
    session = continueSession(session)
    expect(session.phase).toBe('results')
    expect(session.flow.status).toBe('complete')
  })

  test('walks every interactive question when adjusting a complete questionnaire', () => {
    let session = adjustAnswers(continueSession(soupPaitan()))
    expect(session.phase).toBe('questions')
    expect(session.questionId).toBe('form')
    expect(isLastQuestion(session)).toBe(false)
    const visited = [session.questionId]
    while (!isLastQuestion(session)) {
      session = continueSession(session)
      visited.push(session.questionId)
    }
    expect(visited).toEqual([
      'form', 'archetype', 'tare', 'source', 'body', 'noodle', 'signature', 'exclusions',
    ])
  })

  test('changing a branch answer resets dependent answers but keeps exclusions', () => {
    let session = continueSession(selectOption(soupPaitan(), 'dairy'))
    session = adjustAnswers(session)
    session = selectOption(session, 'dry')
    expect(session.draft).toEqual({ form: ['dry'], exclusions: ['dairy'] })
    expect(session.answerOrder).toEqual({ exclusions: ['dairy'] })
  })

  test('back from the first question returns to the intro and start resumes there', () => {
    let session = startQuestions(createSession())
    session = goBack(session)
    expect(session.phase).toBe('intro')
    session = startQuestions(session)
    expect(session.questionId).toBe('form')
  })

  test('counts meaningful answers and restarts with the same locale', () => {
    const session = { ...soupPaitan(), locale: 'ja' as const }
    expect(answeredQuestionCount(session.flow)).toBe(7)
    const cleared = restart(session)
    expect(cleared.phase).toBe('intro')
    expect(cleared.locale).toBe('ja')
    expect(answeredQuestionCount(cleared.flow)).toBe(0)
  })

  test('never builds a results session from an incomplete flow', () => {
    const session = sessionFrom({ phase: 'results', locale: 'en', draft: { form: ['soup'] } })
    expect(session.phase).toBe('intro')
    expect(session.questionId).toBe('form')
  })

  test('resolves a cursor beyond the first unanswered question to that question', () => {
    const session = sessionFrom({
      phase: 'questions',
      locale: 'zh-TW',
      draft: { form: ['soup'], archetype: ['paitan'] },
      questionId: 'noodle',
    })
    expect(session.questionId).toBe('tare')
  })
})
