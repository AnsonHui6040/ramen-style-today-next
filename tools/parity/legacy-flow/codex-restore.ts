import {
  questionModel,
  restoreClassification,
  type RestoreResult,
} from '@ramen-style/classification-core'

import { fromDraft } from './codex-engine.js'
import type { ParityAnswers } from './engine.js'

export const legacySourceId = 'ramen-style-today@eebf00b7ddfbbe6f01ff598e57f1e17197068a37' as const

export interface CodexRestore {
  /** `no-state` when the raw storage value is not a JSON object (legacy starts fresh too). */
  readonly status: RestoreResult['status'] | 'no-state'
  /** Effective answers (submitted plus forced) in legacy shape; null when nothing is restored. */
  readonly answers: ParityAnswers | null
  readonly complete: boolean
  readonly resumeQuestionId: string | null
  readonly repairs: readonly string[]
}

function parsedObject(raw: string | null): Record<string, unknown> | undefined {
  if (!raw) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Restores a raw legacy `localStorage` value through this line's core: the stored
 * `answers` object is handed to `restoreClassification` as the frozen legacy source.
 * The legacy envelope (phase, step, locale) has no core counterpart and is not read.
 */
export function restoreLegacyRaw(raw: string | null): CodexRestore {
  const parsed = parsedObject(raw)
  if (!parsed) return { status: 'no-state', answers: null, complete: false, resumeQuestionId: null, repairs: [] }
  const result = restoreClassification(questionModel, {
    kind: 'legacy-unversioned',
    sourceId: legacySourceId,
    answers: parsed.answers,
  })
  if (result.status !== 'restored' && result.status !== 'restored-with-changes') {
    return { status: result.status, answers: null, complete: false, resumeQuestionId: null, repairs: [] }
  }
  return {
    status: result.status,
    answers: fromDraft(result.flowState.canonicalAnswers),
    complete: result.flowState.status === 'complete',
    resumeQuestionId: result.resumeQuestionId ?? null,
    repairs: [...new Set(result.repairs.map(({ code }) => code))].sort(),
  }
}
