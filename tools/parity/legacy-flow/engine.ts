/**
 * Legacy-shaped answers, so the same scenarios drive the frozen legacy questionnaire and
 * this line's flow runtime. Ported from the claude line's flow parity harness.
 */
export interface ParityAnswers {
  form?: string | undefined
  archetype?: string | undefined
  tare?: string | undefined
  source: string[]
  body?: string | undefined
  noodle?: string | undefined
  signature: string[]
  exclusions: string[]
}

export interface ParityQuestion {
  id: string
  selectionType: 'single' | 'multiple'
  minSelections: number
  maxSelections: number
}

export interface ParityPosition {
  questionId: string
  answers: ParityAnswers
}

/** One questionnaire behaviour surface, implemented by the legacy oracle and the adapter. */
export interface ParityEngine {
  questions(): ParityQuestion[]
  /** Offered option values for a question under the given answers. */
  options(questionId: string, answers: ParityAnswers): string[]
  /** The single forced value of a question, if the flow forces one. */
  forced(questionId: string, answers: ParityAnswers): string | undefined
  /** The answers after one click on `value` while `questionId` is shown. */
  select(questionId: string, answers: ParityAnswers, value: string): ParityAnswers
  /** Where the user lands when entering `questionId`, after forced answers are written. */
  settle(answers: ParityAnswers, questionId: string): ParityPosition
  /** The question the back button goes to. */
  previous(answers: ParityAnswers, questionId: string): string
  canContinue(answers: ParityAnswers, questionId: string): boolean
  /** Completed answers, or null when the answers cannot be scored. */
  complete(answers: ParityAnswers): ParityAnswers | null
  /** Option values that replace every other selection of a multi-select question. */
  exclusiveValues(questionId: string, answers: ParityAnswers): string[]
}

export const multipleQuestionIds = ['source', 'signature', 'exclusions'] as const

export function emptyAnswers(): ParityAnswers {
  return { source: [], signature: [], exclusions: ['none'] }
}
