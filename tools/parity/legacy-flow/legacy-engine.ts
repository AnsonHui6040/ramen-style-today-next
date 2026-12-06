import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import ts from 'typescript'

import type { ParityAnswers, ParityEngine, ParityPosition } from './engine.js'

/** Legacy sources the flow and restore oracles execute; their hashes go into the fixture. */
export const legacyFlowSources = [
  'src/App.tsx',
  'src/config/questions.ts',
  'src/data/questions.json',
  'src/domain/questionRules.ts',
  'src/domain/schema.ts',
  'src/i18n.ts',
] as const

export function legacyFlowSourceHashes(root: string) {
  return Object.fromEntries(legacyFlowSources.map((file) => [
    file,
    createHash('sha256').update(readFileSync(join(root, file))).digest('hex'),
  ])) as Record<string, string>
}

/**
 * Writes a module made of verbatim top-level `src/App.tsx` statements (extracted with the
 * TypeScript compiler API, never edited) plus re-exports, and imports it. The temporary
 * directory lives outside the checkout; the checkout itself is only read.
 */
export async function importLegacyAppPieces(
  legacyRoot: string,
  names: readonly string[],
  constants: readonly string[],
  imports: readonly string[],
): Promise<Record<string, unknown>> {
  const root = resolve(legacyRoot)
  const appSource = readFileSync(join(root, 'src/App.tsx'), 'utf8')
  const file = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const pieces: string[] = []
  for (const name of constants) {
    const node = file.statements.find((statement) => (
      ts.isVariableStatement(statement)
        && statement.declarationList.declarations.some((declaration) => (
          ts.isIdentifier(declaration.name) && declaration.name.text === name
        ))
    ))
    if (!node) throw new Error(`legacy App.tsx no longer defines ${name}`)
    pieces.push(node.getText(file))
  }
  for (const name of names) {
    const node = file.statements.find((statement) => (
      ts.isFunctionDeclaration(statement) && statement.name?.text === name
    ))
    if (!node) throw new Error(`legacy App.tsx no longer defines ${name}`)
    pieces.push(node.getText(file).replace(/^function /, 'export function '))
  }
  const url = (path: string) => JSON.stringify(pathToFileURL(join(root, path)).href)
  const source = [
    ...imports.map((line) => line.replace(/\{\{([^}]+)\}\}/g, (_, path: string) => url(path))),
    ...pieces,
  ].join('\n\n')
  const directory = mkdtempSync(join(tmpdir(), 'legacy-flow-oracle-'))
  const modulePath = join(directory, 'oracle.ts')
  writeFileSync(modulePath, source)
  try {
    return await import(pathToFileURL(modulePath).href) as Record<string, unknown>
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

type LegacyQuestion = {
  id: string
  selectionType: 'single' | 'multiple'
  minSelections: number
  maxSelections: number
}
type LegacyOption = { value: string; exclusive?: boolean }

/**
 * The frozen legacy questionnaire as a parity oracle. Top-level App.tsx helpers run
 * verbatim; the two click handlers that live inside the React component are transcribed
 * below with their line references.
 */
export async function loadLegacyFlowEngine(legacyRoot: string): Promise<ParityEngine> {
  const root = resolve(legacyRoot)
  const oracle = await importLegacyAppPieces(root, [
    'getSelectedValues',
    'resetPreferenceAnswers',
    'writeForcedQuestionValue',
    'getForcedQuestionValue',
    'applyForcedAnswersFromStep',
    'getPreviousInteractiveStep',
  ], [], [
    'import { questionBank, resolveQuestionOptions } from {{src/config/questions.ts}}',
    'export { questionBank, resolveQuestionOptions }',
  ]) as {
    questionBank: LegacyQuestion[]
    resolveQuestionOptions: (question: LegacyQuestion, form?: string, archetype?: string) => LegacyOption[]
    getSelectedValues: (questionId: string, answers: ParityAnswers) => string[]
    resetPreferenceAnswers: (answers: ParityAnswers) => ParityAnswers
    getForcedQuestionValue: (stepIndex: number, answers: ParityAnswers) => string | undefined
    applyForcedAnswersFromStep: (answers: ParityAnswers, stepIndex: number) => {
      answers: ParityAnswers
      stepIndex: number
    }
    getPreviousInteractiveStep: (stepIndex: number, answers: ParityAnswers) => number
  }
  const schema = await import(pathToFileURL(join(root, 'src/domain/schema.ts')).href) as {
    toCompletedAnswers: (answers: unknown) => ParityAnswers | null
  }
  const { questionBank, resolveQuestionOptions } = oracle
  const indexOf = (questionId: string) => questionBank.findIndex((question) => question.id === questionId)
  const options = (questionId: string, answers: ParityAnswers): string[] => (
    resolveQuestionOptions(questionBank[indexOf(questionId)]!, answers.form, answers.archetype)
      .map((option) => option.value)
  )
  const clone = (answers: ParityAnswers): ParityAnswers => ({
    ...answers,
    source: [...answers.source],
    signature: [...answers.signature],
    exclusions: [...answers.exclusions],
  })

  // Transcribed from legacy src/App.tsx writeSingleValue (lines 401-436).
  const writeSingle = (questionId: string, previous: ParityAnswers, value: string): ParityAnswers => {
    const next = clone(previous)
    switch (questionId) {
      case 'form':
        if (previous.form === value) return previous
        return oracle.resetPreferenceAnswers({ ...next, form: value, archetype: undefined })
      case 'archetype':
        if (previous.archetype === value) return previous
        return oracle.resetPreferenceAnswers({ ...next, archetype: value })
      case 'tare':
        next.tare = value
        return next
      case 'body':
        next.body = value
        return next
      case 'noodle':
        next.noodle = value
        return next
      default:
        return previous
    }
  }

  // Transcribed from legacy src/App.tsx writeMultipleValue (lines 439-503).
  const writeMultiple = (questionId: string, previous: ParityAnswers, value: string): ParityAnswers => {
    const currentQuestion = questionBank[indexOf(questionId)]!
    const questionOptions = resolveQuestionOptions(currentQuestion, previous.form, previous.archetype)
    const allowedValues = questionOptions.map((option) => option.value)
    const exclusiveValues = questionOptions.filter((option) => option.exclusive).map((option) => option.value)
    const isExclusive = exclusiveValues.includes(value)
    const currentValues = oracle.getSelectedValues(questionId, previous)
      .filter((candidate) => allowedValues.includes(candidate))
    if (isExclusive) return { ...previous, [questionId]: [value] }
    const withoutExclusive = currentValues.filter((candidate) => !exclusiveValues.includes(candidate))
    const nextValues = withoutExclusive.includes(value)
      ? withoutExclusive.filter((candidate) => candidate !== value)
      : withoutExclusive.length < currentQuestion.maxSelections
        ? [...withoutExclusive, value]
        : withoutExclusive
    if (questionId === 'exclusions') {
      return { ...previous, exclusions: nextValues.length ? nextValues : ['none'] }
    }
    return { ...previous, [questionId]: nextValues }
  }

  return {
    questions: () => questionBank.map((question) => ({
      id: question.id,
      selectionType: question.selectionType,
      minSelections: question.minSelections,
      maxSelections: question.maxSelections,
    })),
    options,
    forced: (questionId, answers) => oracle.getForcedQuestionValue(indexOf(questionId), answers),
    select: (questionId, answers, value) => (
      questionBank[indexOf(questionId)]!.selectionType === 'single'
        ? writeSingle(questionId, answers, value)
        : writeMultiple(questionId, answers, value)
    ),
    settle: (answers, questionId): ParityPosition => {
      const settled = oracle.applyForcedAnswersFromStep(answers, indexOf(questionId))
      return { questionId: questionBank[settled.stepIndex]!.id, answers: settled.answers }
    },
    previous: (answers, questionId) => (
      questionBank[oracle.getPreviousInteractiveStep(indexOf(questionId), answers)]!.id
    ),
    // Transcribed from legacy src/App.tsx canContinue (lines 396-399).
    canContinue: (answers, questionId) => {
      const question = questionBank[indexOf(questionId)]!
      const offered = new Set(options(questionId, answers))
      const selected = oracle.getSelectedValues(questionId, answers).filter((value) => offered.has(value))
      return selected.length >= question.minSelections
        && (question.id !== 'archetype' || offered.size > 0)
    },
    complete: (answers) => schema.toCompletedAnswers(answers) ?? null,
    exclusiveValues: (questionId, answers) => (
      resolveQuestionOptions(questionBank[indexOf(questionId)]!, answers.form, answers.archetype)
        .filter((option) => option.exclusive)
        .map((option) => option.value)
    ),
  }
}
