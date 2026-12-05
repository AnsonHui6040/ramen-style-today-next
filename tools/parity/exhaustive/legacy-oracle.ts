import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The frozen legacy baseline every exhaustive comparison is anchored to. */
export const legacyBaseline = {
  repository: 'github.com/AnsonHui6040/ramen-style-today',
  commit: 'eebf00b7ddfbbe6f01ff598e57f1e17197068a37',
  treeHash: '3e527de876cfeccfd3154ddc492830d71c4cfd9a',
} as const

/** Every legacy source the oracle executes, hashed into reports and the frozen fixture. */
export const legacyOracleSources = [
  'src/config/catalog.ts',
  'src/config/questions.ts',
  'src/config/styles.ts',
  'src/data/catalog.json',
  'src/data/questions.json',
  'src/data/styles.json',
  'src/domain/catalog.ts',
  'src/domain/questionRules.ts',
  'src/domain/schema.ts',
  'src/domain/types.ts',
  'src/lib/catalog/enricher.ts',
  'src/lib/scoring/explainer.ts',
  'src/lib/scoring/scorer.ts',
] as const

export interface LegacyChoiceOption {
  readonly value: string
  readonly exclusive?: boolean
}

export interface LegacyQuestion {
  readonly id: string
  readonly selectionType: 'single' | 'multiple'
  readonly minSelections: number
  readonly maxSelections: number
}

export interface LegacyRankedStyle {
  readonly style: { readonly id: string }
  readonly coreType: { readonly id: string }
  readonly subtype: { readonly id: string }
  readonly score: number
  readonly confidence: number
  readonly breakdown: readonly {
    readonly questionId: string
    readonly answerValues: readonly string[]
    readonly tier: string
    readonly points: number
  }[]
  readonly bonusReasons: readonly string[]
  readonly penaltyReasons: readonly string[]
  readonly blockedBy: readonly string[]
  readonly catalogRecommendations: readonly {
    readonly store: { readonly id: string }
    readonly items: readonly { readonly id: string }[]
    readonly matchReason: string
  }[]
}

export interface LegacyOutcome {
  readonly results: readonly LegacyRankedStyle[]
  readonly alternativeResults: readonly LegacyRankedStyle[]
  readonly blockedLead: LegacyRankedStyle | null
  readonly lowConfidence: boolean
}

export interface LegacyStyleDefinition {
  readonly id: string
  readonly family: string
  readonly ingredients: readonly string[]
  readonly coreTypes: readonly {
    readonly id: string
    readonly bonuses: readonly { readonly id: string; readonly label: string }[]
    readonly conflicts?: readonly { readonly id: string; readonly label: string }[]
    readonly noodleVariants: readonly { readonly id: string; readonly noodle: string }[]
  }[]
}

export interface LegacyOracle {
  readonly root: string
  readonly sourceHashes: Readonly<Record<string, string>>
  readonly questionBank: readonly LegacyQuestion[]
  readonly resolveQuestionOptions: (
    question: LegacyQuestion,
    form?: string,
    archetype?: string,
  ) => readonly LegacyChoiceOption[]
  readonly toCompletedAnswers: (answers: unknown) => unknown
  readonly scoreQuestionnaire: (answers: unknown) => LegacyOutcome
  readonly enrichScoringOutcome: (outcome: LegacyOutcome) => LegacyOutcome
  readonly styleCatalog: readonly LegacyStyleDefinition[]
}

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', LC_ALL: 'C' },
  }).trim()
}

function normalizedRemote(url: string) {
  return url
    .replace(/^git@github\.com:/, 'github.com/')
    .replace(/^https?:\/\/(?:[^@/]+@)?github\.com\//, 'github.com/')
    .replace(/\.git$/, '')
}

export function sha256File(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Fails unless `root` is a clean checkout of the exact legacy baseline commit and tree.
 * Returns the sha256 of every executed legacy source.
 */
export function verifyLegacyCheckout(root: string) {
  if (!isAbsolute(root)) throw new Error('legacy checkout path must be absolute')
  const head = git(root, 'rev-parse', 'HEAD')
  const tree = git(root, 'rev-parse', 'HEAD^{tree}')
  const status = git(root, 'status', '--porcelain=v1', '--untracked-files=all')
  const remote = normalizedRemote(git(root, 'config', '--get', 'remote.origin.url'))
  const problems = [
    head === legacyBaseline.commit ? '' : `HEAD ${head} is not ${legacyBaseline.commit}`,
    tree === legacyBaseline.treeHash ? '' : `tree ${tree} is not ${legacyBaseline.treeHash}`,
    status === '' ? '' : 'working tree is not clean',
    remote === legacyBaseline.repository ? '' : `remote ${remote} is not ${legacyBaseline.repository}`,
  ].filter(Boolean)
  if (problems.length) throw new Error(`legacy checkout rejected: ${problems.join('; ')}`)
  for (const source of legacyOracleSources) {
    const tracked = git(root, 'ls-files', '--error-unmatch', source)
    if (tracked !== source) throw new Error(`legacy source ${source} is not tracked`)
  }
  return Object.fromEntries(legacyOracleSources.map((source) => (
    [source, sha256File(join(root, source))]
  ))) as Readonly<Record<string, string>>
}

/**
 * Imports the unmodified legacy scorer, enricher and schema from the checkout. Requires a
 * TypeScript-capable loader (the repository runs tools through tsx).
 */
export async function loadLegacyOracle(
  legacyRoot: string,
  options: { readonly verify?: boolean } = {},
): Promise<LegacyOracle> {
  const root = resolve(legacyRoot)
  const sourceHashes = options.verify === false
    ? Object.fromEntries(legacyOracleSources.map((source) => (
      [source, sha256File(join(root, source))]
    )))
    : verifyLegacyCheckout(root)
  const load = (path: string) => import(pathToFileURL(join(root, path)).href)
  const [questions, schema, scorer, enricher, styles] = await Promise.all([
    load('src/config/questions.ts'),
    load('src/domain/schema.ts'),
    load('src/lib/scoring/scorer.ts'),
    load('src/lib/catalog/enricher.ts'),
    load('src/config/styles.ts'),
  ])
  return {
    root,
    sourceHashes,
    questionBank: questions.questionBank,
    resolveQuestionOptions: questions.resolveQuestionOptions,
    toCompletedAnswers: schema.toCompletedAnswers,
    scoreQuestionnaire: scorer.scoreQuestionnaire,
    enrichScoringOutcome: enricher.enrichScoringOutcome,
    styleCatalog: styles.styleCatalog,
  }
}
