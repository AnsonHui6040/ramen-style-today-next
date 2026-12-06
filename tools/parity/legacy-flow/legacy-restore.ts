import { resolve } from 'node:path'

import type { ParityAnswers } from './engine.js'
import { importLegacyAppPieces } from './legacy-engine.js'

export type LegacyPhase = 'intro' | 'questions' | 'results'

export interface LegacyState {
  phase: LegacyPhase
  stepIndex: number
  locale: string
  answers: ParityAnswers
}

export interface LegacyQuestionMeta {
  id: string
  minSelections: number
  maxSelections: number
}

/** The frozen legacy persistence behaviour, used as the restore parity oracle. */
export interface LegacyRestoreOracle {
  questions: LegacyQuestionMeta[]
  /** Frozen `readStoredState` run against a storage stub that returns `raw`. */
  restore(raw: string | null): LegacyState
  /** Frozen `restoreUserAnswers`. */
  restoreAnswers(value: unknown): ParityAnswers
  /** Frozen `toCompletedAnswers` is not null. */
  completable(answers: ParityAnswers): boolean
  /** Frozen `resolveQuestionOptions` values. */
  offered(questionId: string, answers: ParityAnswers): string[]
  /** Frozen `getForcedQuestionValue` for a step index. */
  forcedAt(stepIndex: number, answers: ParityAnswers): string | undefined
}

type Question = { id: string; minSelections: number; maxSelections: number }

/**
 * Loads the legacy restore path. Top-level helpers are extracted verbatim from the frozen
 * `src/App.tsx`, so no legacy restore behaviour is transcribed. Ported from the claude line.
 */
export async function loadLegacyRestoreOracle(legacyRoot: string): Promise<LegacyRestoreOracle> {
  const oracle = await importLegacyAppPieces(resolve(legacyRoot), [
    'getStorage',
    'isLocale',
    'isStoredState',
    'getStoredStepIndex',
    'createInitialAnswers',
    'readStoredState',
    'resetPreferenceAnswers',
    'writeForcedQuestionValue',
    'getForcedQuestionValue',
    'applyForcedAnswersFromStep',
  ], ['STORAGE_KEY'], [
    'import { questionBank, resolveQuestionOptions } from {{src/config/questions.ts}}',
    'import { restoreUserAnswers, toCompletedAnswers } from {{src/domain/schema.ts}}',
    'import { locales } from {{src/i18n.ts}}',
    'export { questionBank, resolveQuestionOptions, restoreUserAnswers, toCompletedAnswers }',
  ]) as {
    questionBank: Question[]
    resolveQuestionOptions: (question: Question, form?: string, archetype?: string) => { value: string }[]
    restoreUserAnswers: (value: unknown) => ParityAnswers
    toCompletedAnswers: (answers: unknown) => unknown
    readStoredState: () => LegacyState
    getForcedQuestionValue: (stepIndex: number, answers: ParityAnswers) => string | undefined
  }
  const { questionBank, resolveQuestionOptions } = oracle
  const indexOf = (questionId: string) => questionBank.findIndex((question) => question.id === questionId)
  return {
    questions: questionBank.map((question) => ({
      id: question.id,
      minSelections: question.minSelections,
      maxSelections: question.maxSelections,
    })),
    restore(raw) {
      const target = globalThis as unknown as { window?: unknown }
      const previous = target.window
      target.window = { localStorage: { getItem: () => raw } }
      try {
        return oracle.readStoredState()
      } finally {
        if (previous === undefined) delete target.window
        else target.window = previous
      }
    },
    restoreAnswers: (value) => oracle.restoreUserAnswers(value),
    completable: (answers) => oracle.toCompletedAnswers(answers) !== null,
    offered: (questionId, answers) => (
      resolveQuestionOptions(questionBank[indexOf(questionId)]!, answers.form, answers.archetype)
        .map((option) => option.value)
    ),
    forcedAt: (stepIndex, answers) => oracle.getForcedQuestionValue(stepIndex, answers),
  }
}
