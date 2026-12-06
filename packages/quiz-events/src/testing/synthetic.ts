import {
  classificationModel,
  evaluateEligibility,
  evaluateFlow,
  questionModel,
  scoreCompletedAnswers,
} from '@ramen-style/classification-core'

import { createEvent, summarizeOutcome, type EventContext } from '../build.js'
import { allowedOptionIds, isQuestionAvailable, selectionBounds } from '../catalog.js'
import { supportedLocales, type AnswerEntry, type QuizEvent } from '../contract.js'
import { quizCatalog } from '../generated/catalog.js'

// Deterministic synthetic traffic for demos and pipeline tests. Answers are
// drawn from the catalog's allowed options and results come from the real
// classification model, so every quiz_completed event is internally
// consistent. Nothing here represents real respondents.

export interface SyntheticOptions {
  /** Number of quiz runs to simulate. */
  readonly runs: number
  readonly seed?: number
  readonly start?: Date
  /** Minutes between consecutive run starts. */
  readonly spacingMinutes?: number
  readonly appVersions?: readonly string[]
  /** Share of runs that are marked isTest (load or QA traffic). */
  readonly testShare?: number
  readonly completionShare?: number
  readonly feedbackShare?: number
  readonly finderShare?: number
  /** Shops the finder events may reference (regionCode + shopId). */
  readonly shops?: readonly { readonly regionCode: string; readonly shopId: string }[]
}

export interface SyntheticRun {
  readonly quizRunId: string
  readonly completed: boolean
  readonly isTest: boolean
  readonly events: readonly QuizEvent[]
}

/** mulberry32: small, fast and good enough for synthetic data. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function uuidFrom(next: () => number) {
  const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16))
  hex[12] = '4'
  hex[16] = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  const text = hex.join('')
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`
}

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)]!
}

/** A valid answer sequence in catalog order, chosen at random. */
export function randomAnswers(next: () => number): AnswerEntry[] {
  const answers = new Map<string, readonly string[]>()
  const entries: AnswerEntry[] = []
  for (const question of quizCatalog.questions) {
    if (!isQuestionAvailable(question, answers)) continue
    const allowed = allowedOptionIds(question, answers)
    const { min, max } = selectionBounds(question, answers)
    const exclusive = new Set(question.options.filter((option) => option.exclusive).map(({ id }) => id))
    const regular = allowed.filter((id) => !exclusive.has(id))
    const exclusives = allowed.filter((id) => exclusive.has(id))
    let chosen: string[]
    // Exclusive answers (none / unsure / no-preference) are common in practice.
    const exclusiveChance = question.id === 'exclusions' ? 0.7 : 0.25
    if (exclusives.length && (regular.length === 0 || next() < exclusiveChance)) {
      chosen = [pick(next, exclusives)]
    } else {
      const count = Math.max(min, Math.min(max, regular.length, 1 + Math.floor(next() * max)))
      const pool = [...regular]
      chosen = []
      while (chosen.length < count && pool.length) {
        chosen.push(pool.splice(Math.floor(next() * pool.length), 1)[0]!)
      }
    }
    answers.set(question.id, chosen)
    entries.push({ questionId: question.id, optionIds: chosen })
  }
  return entries
}

export function classifyAnswers(entries: readonly AnswerEntry[]) {
  const draft = Object.fromEntries(entries.map(({ questionId, optionIds }) => [questionId, [...optionIds]]))
  const flow = evaluateFlow(questionModel, draft)
  if (flow.status !== 'complete') throw new Error(`synthetic answers are incomplete: ${flow.status}`)
  const scored = scoreCompletedAnswers(classificationModel, flow.completedAnswers)
  if (!scored.ok) throw new Error('synthetic answers could not be scored')
  const eligible = evaluateEligibility(classificationModel, flow.completedAnswers, scored.outcome)
  if (!eligible.ok) throw new Error('synthetic answers failed eligibility')
  return summarizeOutcome(eligible.outcome)
}

export function generateSyntheticRuns(options: SyntheticOptions): SyntheticRun[] {
  const next = random(options.seed ?? 20261206)
  const start = options.start ?? new Date('2026-12-01T00:00:00.000Z')
  const spacing = (options.spacingMinutes ?? 7) * 60_000
  const versions = options.appVersions ?? ['0.1.0']
  const runs: SyntheticRun[] = []
  for (let index = 0; index < options.runs; index += 1) {
    const quizRunId = uuidFrom(next)
    const isTest = next() < (options.testShare ?? 0)
    let clock = start.getTime() + index * spacing
    const context: EventContext = {
      appVersion: pick(next, versions),
      locale: pick(next, supportedLocales),
      isTest,
      now: () => new Date(clock),
      randomId: () => uuidFrom(next),
    }
    const events: QuizEvent[] = [
      createEvent('quiz_started', { entry: next() < 0.8 ? 'home' : 'retake' }, quizRunId, context),
    ]
    const completed = next() < (options.completionShare ?? 0.8)
    if (completed) {
      const answers = randomAnswers(next)
      clock += 60_000 + Math.floor(next() * 120_000)
      events.push(createEvent('quiz_completed', { answers, result: classifyAnswers(answers) }, quizRunId, context))
      if (next() < (options.feedbackShare ?? 0.4)) {
        clock += 20_000
        events.push(createEvent('quiz_feedback_submitted', { rating: (1 + Math.floor(next() * 5)) as 1 | 2 | 3 | 4 | 5 }, quizRunId, context))
      }
      if (options.shops?.length && next() < (options.finderShare ?? 0.5)) {
        const shop = pick(next, options.shops)
        clock += 30_000
        events.push(createEvent('finder_filter_changed', { regionCode: shop.regionCode, styleFilterId: null, resultCount: options.shops.length }, quizRunId, context))
        clock += 15_000
        events.push(createEvent('finder_shop_selected', { regionCode: shop.regionCode, shopId: shop.shopId, surface: next() < 0.5 ? 'list' : 'marker' }, quizRunId, context))
        if (next() < 0.6) {
          clock += 10_000
          events.push(createEvent('finder_outbound_clicked', { regionCode: shop.regionCode, shopId: shop.shopId, linkKind: next() < 0.7 ? 'map' : 'website' }, quizRunId, context))
        }
      }
    }
    runs.push({ quizRunId, completed, isTest, events })
  }
  return runs
}
