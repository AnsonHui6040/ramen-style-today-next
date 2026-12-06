import type { CodexRestore } from './codex-restore.js'
import { same, sameIgnoringOrder, selectedValues, type ParityClass } from './compare.js'
import { emptyAnswers, type ParityAnswers, type ParityEngine } from './engine.js'
import type { LegacyRestoreOracle, LegacyState } from './legacy-restore.js'
import { BC1, classify as classifyLegacyRestore } from './restore-classify.js'
import { fullAnswers, validPairs } from './scenarios.js'

/**
 * Divergence classes. Every class except `parity` is an explained, bounded difference;
 * `unclassified` fails the legacy run. Classes are decided from legacy facts (the legacy
 * engine's offered and exclusive values, the legacy restore labels) plus row shape.
 */
export const flowClasses = {
  parity: 'identical to legacy',
  'canonical-order': 'same selections; this line stores multi-select answers in option order, legacy in click order (Batch 2A canonical answers)',
  'unreachable-question': 'form/archetype pair the flow cannot reach; legacy still lists global options, this line offers none',
  'synthetic-start-state': 'start selection the legacy UI cannot produce (exclusive mixed with others, over the limit, or empty exclusions)',
  'synthetic-completion-input': 'completion input the legacy UI cannot produce; legacy normalizes it, this line repairs or rejects it',
  'exclusive-reclick': 'clicking an already selected exclusive option: legacy keeps it, the web toggle deselects it',
  unclassified: 'not explained; fails the run',
} as const

export const restoreClasses = {
  parity: 'identical to legacy',
  'canonical-order': 'same answers; restored multi-select answers are in option order',
  'rejected-malformed-storage': 'a stored answer has a malformed value (wrong type or duplicate value); this line restores nothing, legacy salvages the remaining fields',
  'rejected-non-ui-storage': 'well-typed stored answers the legacy UI never writes (unknown or not-offered value, over the limit, exclusive option mixed with others, unknown question, or answers without their form/archetype); this line restores nothing, legacy salvages the remaining fields',
  'repaired-stale-answers': 'legacy keeps stale, unreachable, disallowed, or over-limit answers (BC-1); this line removes them',
  'forced-answer-written': 'legacy completes forced answers only when navigating; this line derives them on restore',
  'exclusions-not-defaulted': 'stored answers lack exclusions; legacy completes them as none, this line asks again',
  unclassified: 'not explained; fails the run',
} as const

const isPair = (form: unknown, archetype: unknown) => validPairs.some(([left, right]) => (
  left === form && right === archetype
))

function uiSelection(
  engine: ParityEngine,
  form: string | undefined,
  archetype: string | undefined,
  questionId: string,
  values: readonly unknown[],
  { allowEmpty }: { readonly allowEmpty: boolean },
) {
  const question = engine.questions().find(({ id }) => id === questionId)!
  const answers = { ...emptyAnswers(), form, archetype }
  const offered = engine.options(questionId, answers)
  const exclusive = engine.exclusiveValues(questionId, answers)
  if (values.some((value) => typeof value !== 'string' || !offered.includes(value))) return false
  if (new Set(values).size !== values.length) return false
  if (values.length === 0) return allowEmpty && questionId !== 'exclusions'
  if (question.selectionType === 'single') return values.length === 1
  if (values.some((value) => exclusive.includes(value as string))) return values.length === 1
  return values.length <= question.maxSelections
}

/**
 * Whether the legacy UI can write these answers: known questions only, each answer offered
 * by the legacy questionnaire for the stored form and archetype (forced values included),
 * and no archetype or preference answer without the answers it depends on.
 */
export function legacyUiWritable(engine: ParityEngine, stored: unknown): boolean {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false
  const record = stored as Record<string, unknown>
  const questions = engine.questions()
  if (Object.keys(record).some((key) => !questions.some(({ id }) => id === key))) return false
  const form = typeof record.form === 'string' ? record.form : undefined
  const archetype = typeof record.archetype === 'string' ? record.archetype : undefined
  for (const question of questions) {
    const value = record[question.id]
    if (value === undefined) continue
    if (question.selectionType === 'single' ? typeof value !== 'string' : !Array.isArray(value)) return false
    const values: unknown[] = Array.isArray(value) ? value : [value]
    if (question.id === 'archetype' && form === undefined) return false
    const preference = question.id !== 'form' && question.id !== 'archetype' && question.id !== 'exclusions'
    if (preference && values.length > 0 && archetype === undefined) return false
    if (!uiSelection(engine, form, archetype, question.id, values, { allowEmpty: true })) return false
    const forced = engine.forced(question.id, { ...emptyAnswers(), form, archetype })
    if (forced !== undefined && values.length > 0 && (values.length !== 1 || values[0] !== forced)) return false
  }
  return true
}

export function classifyFlowRow(
  section: string,
  legacyRow: unknown,
  codexRow: unknown,
  legacy: ParityEngine,
): ParityClass {
  if (same(legacyRow, codexRow)) return 'parity'
  if (sameIgnoringOrder(legacyRow, codexRow)) return 'canonical-order'
  const row = legacyRow as unknown[]
  if (section === 'options' || section === 'forced') {
    return isPair(row[0], row[1]) ? 'unclassified' : 'unreachable-question'
  }
  if (section === 'selection') {
    const [form, archetype, questionId, state, click] = row as [string, string, string, string[], string]
    if (!uiSelection(legacy, form, archetype, questionId, state, { allowEmpty: true })) {
      return 'synthetic-start-state'
    }
    const exclusive = legacy.exclusiveValues(questionId, { ...emptyAnswers(), form, archetype })
    if (state.length === 1 && state[0] === click && exclusive.includes(click)) return 'exclusive-reclick'
    return 'unclassified'
  }
  if (section === 'completion' && row.length === 4) {
    // [form, archetype, label, completed]: `no-form`, `no-archetype` and `pair:<form>:<archetype>`
    // keep the other answers of the row's pair, which the legacy reset rule clears in the UI.
    const [form, archetype, label] = row as [string, string, string]
    if (label === 'no-form' || label === 'no-archetype') return 'synthetic-completion-input'
    if (!label.startsWith('pair:')) return 'unclassified'
    const [, otherForm, otherArchetype] = label.split(':')
    const input = { ...fullAnswers(legacy, form, archetype), form: otherForm, archetype: otherArchetype }
    return legacyUiWritable(legacy, input) ? 'unclassified' : 'synthetic-completion-input'
  }
  if (section === 'completion' && row.length === 5) {
    const [form, archetype, questionId, candidate] = row as [string, string, string, unknown[]]
    return uiSelection(legacy, form, archetype, questionId, candidate, { allowEmpty: false })
      ? 'unclassified'
      : 'synthetic-completion-input'
  }
  return 'unclassified'
}

const singleIds = ['form', 'archetype', 'tare', 'body', 'noodle']
const multipleIds = ['source', 'signature', 'exclusions']

/** A stored answer this line's legacy lineage cannot read field by field. */
function malformedStoredAnswers(stored: unknown) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return true
  const record = stored as Record<string, unknown>
  return singleIds.some((id) => record[id] !== undefined && typeof record[id] !== 'string')
    || multipleIds.some((id) => record[id] !== undefined && (
      !Array.isArray(record[id])
        || (record[id] as unknown[]).some((value) => typeof value !== 'string')
        || new Set(record[id] as unknown[]).size !== (record[id] as unknown[]).length
    ))
}

export function storedAnswers(raw: string | null): unknown {
  if (!raw) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>).answers
      : undefined
  } catch {
    return undefined
  }
}

export function classifyRestoreRow(
  oracle: LegacyRestoreOracle,
  engine: ParityEngine,
  raw: string | null,
  legacy: LegacyState,
  codex: CodexRestore,
): ParityClass {
  const legacyComplete = oracle.completable(legacy.answers)
  const codexAnswers: ParityAnswers = codex.answers ?? emptyAnswers()
  if (legacyComplete === codex.complete) {
    if (same(legacy.answers, codexAnswers)) return 'parity'
    if (sameIgnoringOrder(legacy.answers, codexAnswers)) return 'canonical-order'
  }
  if (codex.status === 'invalid' || codex.status === 'unsupported') {
    const stored = storedAnswers(raw)
    if (malformedStoredAnswers(stored)) return 'rejected-malformed-storage'
    return legacyUiWritable(engine, stored) ? 'unclassified' : 'rejected-non-ui-storage'
  }
  if (codex.answers === null) return 'unclassified'
  const labels = classifyLegacyRestore(oracle, legacy)
  const removed = codex.repairs.some((code) => code.startsWith('remove-'))
  if ((labels & BC1) !== 0 && removed) return 'repaired-stale-answers'
  const stored = storedAnswers(raw) as Record<string, unknown> | undefined
  if (legacyComplete && !codex.complete && stored && stored.exclusions === undefined) {
    return 'exclusions-not-defaulted'
  }
  // Legacy stops before writing a forced answer that this line derives: same submitted
  // answers once the forced values legacy omitted are added.
  const withForced = { ...legacy.answers }
  for (const id of [...singleIds, ...multipleIds]) {
    if (selectedValues(legacy.answers, id).length === 0 && selectedValues(codexAnswers, id).length > 0) {
      ;(withForced as Record<string, unknown>)[id] = (codexAnswers as unknown as Record<string, unknown>)[id]
    }
  }
  if (sameIgnoringOrder(withForced, codexAnswers)) return 'forced-answer-written'
  return 'unclassified'
}
