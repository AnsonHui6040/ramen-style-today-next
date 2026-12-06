import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { z } from 'zod'

import { legacyBaseline } from './legacy-oracle.js'
import { projectionVersion, type CatalogEntry } from './projection.js'
import type { ChunkSpec } from './space.js'

export const exhaustiveFixturePaths = {
  digests: resolve(import.meta.dirname, '../fixtures/exhaustive/legacy-digests.json'),
} as const

const sha = z.string().regex(/^[a-f0-9]{64}$/)

const catalogEntrySchema = z.tuple([
  z.string().min(1),
  z.array(z.string().min(1)),
  z.enum(['style', 'style-core', 'style-core-noodle']),
])

const fixtureSchema = z.object({
  schemaVersion: z.literal(1),
  projection: z.literal(projectionVersion),
  legacy: z.object({
    repository: z.literal(legacyBaseline.repository),
    commit: z.literal(legacyBaseline.commit),
    treeHash: z.literal(legacyBaseline.treeHash),
    sourceHashes: z.record(z.string(), sha),
  }).strict(),
  chunkSize: z.number().int().positive(),
  space: z.object({
    answerSets: z.number().int().positive(),
    pairs: z.number().int().positive(),
    orderPairs: z.number().int().nonnegative(),
    exclusionClasses: z.array(z.array(z.string())),
    enumerationSha256: sha,
    orderVariantCount: z.number().int().nonnegative(),
  }).strict(),
  catalogSha256: sha,
  catalog: z.array(z.object({
    key: z.string().min(1),
    recommendations: z.array(catalogEntrySchema),
  }).strict()),
  chunks: z.array(z.object({
    id: z.string().min(1),
    answerSets: z.number().int().positive(),
    pairs: z.number().int().positive(),
    orderPairs: z.number().int().nonnegative(),
    sha256: sha,
    orderSha256: sha,
  }).strict()).min(1),
}).strict()

export interface ExhaustiveFixture {
  readonly schemaVersion: 1
  readonly projection: typeof projectionVersion
  readonly legacy: {
    readonly repository: typeof legacyBaseline.repository
    readonly commit: typeof legacyBaseline.commit
    readonly treeHash: typeof legacyBaseline.treeHash
    readonly sourceHashes: Readonly<Record<string, string>>
  }
  readonly chunkSize: number
  readonly space: {
    readonly answerSets: number
    readonly pairs: number
    readonly orderPairs: number
    readonly exclusionClasses: readonly (readonly string[])[]
    readonly enumerationSha256: string
    readonly orderVariantCount: number
  }
  readonly catalogSha256: string
  readonly catalog: readonly { readonly key: string; readonly recommendations: readonly CatalogEntry[] }[]
  readonly chunks: readonly {
    readonly id: string
    readonly answerSets: number
    readonly pairs: number
    readonly orderPairs: number
    readonly sha256: string
    readonly orderSha256: string
  }[]
}

/** Reads and validates the frozen legacy digests; the file is untrusted input. */
export function readExhaustiveFixture(path = exhaustiveFixturePaths.digests): ExhaustiveFixture {
  const parsed = fixtureSchema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown)
  const catalogSha256 = createHash('sha256').update(JSON.stringify(parsed.catalog)).digest('hex')
  if (catalogSha256 !== parsed.catalogSha256) throw new Error('catalog table hash mismatch')
  const ids = new Set(parsed.chunks.map(({ id }) => id))
  if (ids.size !== parsed.chunks.length) throw new Error('duplicate chunk ids')
  const sum = (pick: (chunk: (typeof parsed.chunks)[number]) => number) => (
    parsed.chunks.reduce((total, chunk) => total + pick(chunk), 0)
  )
  if (
    sum(({ answerSets }) => answerSets) !== parsed.space.answerSets
      || sum(({ pairs }) => pairs) !== parsed.space.pairs
      || sum(({ orderPairs }) => orderPairs) !== parsed.space.orderPairs
      || parsed.space.pairs !== parsed.space.answerSets * parsed.space.exclusionClasses.length
      || parsed.space.orderPairs !== parsed.space.orderVariantCount
  ) throw new Error('fixture totals are inconsistent')
  return parsed as ExhaustiveFixture
}

/**
 * The verify-time sample: every chunk of the small (form, archetype) pairs (restricted
 * archetypes, forced answers) plus the first and last block of each large pair.
 */
export function sampleChunkIds(plan: readonly ChunkSpec[]): string[] {
  const byPair = new Map<string, ChunkSpec[]>()
  for (const chunk of plan) {
    const key = `${chunk.form}/${chunk.archetype}`
    byPair.set(key, [...(byPair.get(key) ?? []), chunk])
  }
  return [...byPair.values()].flatMap((chunks) => (
    chunks.length <= 2 ? chunks : [chunks[0]!, chunks.at(-1)!]
  )).map(({ id }) => id)
}
