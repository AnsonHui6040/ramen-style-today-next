import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { z } from 'zod'

export const legacyFlowFixturePath = resolve(
  import.meta.dirname,
  '../fixtures/legacy-flow/legacy-flow-digests.json',
)
export const legacyFlowProjection = 'legacy-flow-restore-parity-v1' as const

const sha = z.string().regex(/^[a-f0-9]{64}$/)
const digest = z.object({ count: z.number().int().nonnegative(), sha256: sha }).strict()
const classes = z.record(z.string(), z.number().int().positive())

export const legacyFlowFixtureSchema = z.object({
  schemaVersion: z.literal(1),
  projection: z.literal(legacyFlowProjection),
  legacy: z.object({
    repository: z.string(),
    commit: z.string(),
    treeHash: z.string(),
    sourceHashes: z.record(z.string(), sha),
  }).strict(),
  flow: z.record(z.string(), z.object({
    legacy: digest,
    codex: digest,
    classes,
  }).strict()),
  restore: z.object({
    scenarios: z.number().int().positive(),
    sampleStride: z.number().int().positive(),
    legacy: digest,
    codex: digest,
    codexSample: digest,
    classes,
    categories: z.string(),
  }).strict(),
}).strict()

export type LegacyFlowFixture = z.infer<typeof legacyFlowFixtureSchema>

export function readLegacyFlowFixture(path = legacyFlowFixturePath): LegacyFlowFixture {
  return legacyFlowFixtureSchema.parse(JSON.parse(readFileSync(path, 'utf8')) as unknown)
}
