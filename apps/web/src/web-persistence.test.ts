import { describe, expect, test } from 'vitest'

import type { OptionId } from './questionnaire.js'
import {
  adjustAnswers,
  continueSession,
  createSession,
  selectOption,
  startQuestions,
  type QuizSession,
} from './quiz-session.js'
import {
  createEnvelope,
  legacyStateStorageKey,
  restoreWebState,
  saveWebState,
  webStateQuarantineKey,
  webStateStorageKey,
  type StorageLike,
} from './web-persistence.js'

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>()
  readonly writes: string[] = []

  constructor(entries: Record<string, string> = {}) {
    for (const [key, value] of Object.entries(entries)) this.values.set(key, value)
  }

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.writes.push(key)
    this.values.set(key, value)
  }
}

const failingStorage: StorageLike = {
  getItem() {
    throw new Error('blocked')
  },
  setItem() {
    throw new Error('blocked')
  },
}

function answer(session: QuizSession, ...optionIds: string[]) {
  let next = session
  for (const optionId of optionIds) next = selectOption(next, optionId as OptionId)
  return continueSession(next)
}

function completeSession() {
  let session = startQuestions(createSession('en'))
  for (const options of [
    ['soup'], ['paitan'], ['shoyu'], ['chicken', 'pork'], ['rich'],
    ['medium-thick-straight'], ['nori-spinach'], ['dairy', 'pork'],
  ]) session = answer(session, ...options)
  return session
}

const legacyComplete = {
  phase: 'results',
  stepIndex: 7,
  locale: 'ja',
  answers: {
    form: 'soup',
    archetype: 'paitan',
    tare: 'shoyu',
    source: ['chicken', 'pork'],
    body: 'rich',
    noodle: 'medium-thick-straight',
    signature: ['yuzu-citrus', 'nori-spinach'],
    exclusions: ['shellfish', 'pork'],
  },
}

describe('web state envelope', () => {
  test('round-trips phase, locale, answers and click order', () => {
    const storage = new MemoryStorage()
    const session = completeSession()
    expect(session.phase).toBe('results')
    expect(saveWebState(storage, session, '2026-12-06T00:00:00.000Z')).toBe(true)
    const stored = JSON.parse(storage.getItem(webStateStorageKey) ?? '')
    expect(stored).toMatchObject({
      envelopeVersion: 1,
      savedAt: '2026-12-06T00:00:00.000Z',
      phase: 'results',
      locale: 'en',
      classification: { schemaVersion: 1 },
      answerOrder: { source: ['chicken', 'pork'], exclusions: ['dairy', 'pork'] },
    })
    expect(stored.classification.cursorQuestionId).toBeUndefined()
    const restored = restoreWebState(storage)
    expect(restored.source).toBe('envelope')
    expect(restored.session.phase).toBe('results')
    expect(restored.session.draft).toEqual(session.draft)
    expect(restored.session.answerOrder).toEqual(session.answerOrder)
  })

  test('resumes the reviewed question of a complete questionnaire', () => {
    const storage = new MemoryStorage()
    const reviewing = continueSession(continueSession(adjustAnswers(completeSession())))
    expect(reviewing.questionId).toBe('tare')
    saveWebState(storage, reviewing)
    const restored = restoreWebState(storage).session
    expect(restored.phase).toBe('questions')
    expect(restored.questionId).toBe('tare')
  })

  test('stores the core cursor while the questionnaire is incomplete', () => {
    const session = answer(answer(startQuestions(createSession()), 'dry'), 'aburasoba')
    const envelope = createEnvelope(session, '2026-12-06T00:00:00.000Z')
    expect(envelope?.classification.cursorQuestionId).toBe('tare')
    const storage = new MemoryStorage()
    saveWebState(storage, session)
    expect(restoreWebState(storage).session.questionId).toBe('tare')
  })

  test('quarantines unreadable envelopes instead of deleting them', () => {
    for (const raw of [
      '{not json',
      JSON.stringify({ envelopeVersion: 2 }),
      JSON.stringify({
        envelopeVersion: 1,
        savedAt: 'x',
        phase: 'results',
        locale: 'en',
        answerOrder: {},
        classification: { schemaVersion: 99 },
      }),
    ]) {
      const storage = new MemoryStorage({ [webStateStorageKey]: raw })
      const restored = restoreWebState(storage)
      expect(restored.source).toBe('quarantined')
      expect(restored.session.phase).toBe('intro')
      expect(storage.getItem(webStateQuarantineKey)).toBe(raw)
      expect(storage.getItem(webStateStorageKey)).toBe(raw)
    }
  })

  test('reports unavailable storage without throwing', () => {
    expect(restoreWebState(failingStorage).source).toBe('unavailable')
    expect(restoreWebState(null).source).toBe('unavailable')
    expect(saveWebState(failingStorage, createSession())).toBe(false)
    expect(saveWebState(null, createSession())).toBe(false)
  })
})

describe('legacy state migration', () => {
  test('restores a complete legacy result with its locale and click order', () => {
    const storage = new MemoryStorage({ [legacyStateStorageKey]: JSON.stringify(legacyComplete) })
    const restored = restoreWebState(storage)
    expect(restored.source).toBe('legacy')
    expect(restored.session.phase).toBe('results')
    expect(restored.session.locale).toBe('ja')
    expect(restored.session.draft.source).toEqual(['pork', 'chicken'])
    expect(restored.session.answerOrder).toEqual({
      source: ['chicken', 'pork'],
      signature: ['yuzu-citrus', 'nori-spinach'],
      exclusions: ['shellfish', 'pork'],
    })
    expect(storage.writes).toEqual([])
  })

  test('never writes or deletes the legacy key and prefers the new envelope', () => {
    const legacyRaw = JSON.stringify(legacyComplete)
    const storage = new MemoryStorage({ [legacyStateStorageKey]: legacyRaw })
    const restored = restoreWebState(storage)
    saveWebState(storage, restored.session)
    expect(storage.getItem(legacyStateStorageKey)).toBe(legacyRaw)
    expect(storage.writes).toEqual([webStateStorageKey])
    const fresh = createSession('en')
    saveWebState(storage, fresh)
    expect(restoreWebState(storage).session.locale).toBe('en')
  })

  test('opens the intro when a legacy results state cannot reach a complete result', () => {
    const storage = new MemoryStorage({
      [legacyStateStorageKey]: JSON.stringify({
        ...legacyComplete,
        answers: { ...legacyComplete.answers, noodle: undefined },
      }),
    })
    const session = restoreWebState(storage).session
    expect(session.phase).toBe('intro')
    expect(session.questionId).toBe('form')
    expect(session.draft.noodle).toBeUndefined()
  })

  test('maps the legacy step index and skips a forced question forward', () => {
    const storage = new MemoryStorage({
      [legacyStateStorageKey]: JSON.stringify({
        phase: 'questions',
        stepIndex: 2,
        locale: 'en',
        answers: { form: 'tsukemen', archetype: 'miso-rich', source: [], signature: [], exclusions: ['none'] },
      }),
    })
    const session = restoreWebState(storage).session
    expect(session.phase).toBe('questions')
    expect(session.questionId).toBe('source')
  })

  test('resumes at the first unanswered question when the legacy step is ahead of it', () => {
    const storage = new MemoryStorage({
      [legacyStateStorageKey]: JSON.stringify({
        phase: 'questions',
        stepIndex: 6,
        answers: { form: 'soup', archetype: 'chintan', tare: 'shio', source: [], signature: [] },
      }),
    })
    const session = restoreWebState(storage).session
    expect(session.locale).toBe('zh-TW')
    expect(session.questionId).toBe('source')
  })

  test('expands the retired legacy seafood exclusion and ignores unreadable legacy data', () => {
    const storage = new MemoryStorage({
      [legacyStateStorageKey]: JSON.stringify({
        ...legacyComplete,
        answers: { ...legacyComplete.answers, exclusions: ['seafood'] },
      }),
    })
    expect(restoreWebState(storage).session.draft.exclusions)
      .toEqual(['fish-seafood', 'shellfish', 'shrimp-crab'])
    const broken = new MemoryStorage({ [legacyStateStorageKey]: '{' })
    expect(restoreWebState(broken).session.phase).toBe('intro')
    expect(broken.getItem(webStateQuarantineKey)).toBeNull()
  })
})
