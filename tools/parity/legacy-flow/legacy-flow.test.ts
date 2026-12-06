import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'vitest'

import { legacyBaseline } from '../exhaustive/legacy-oracle.js'
import { flowClasses, legacyUiWritable, restoreClasses, storedAnswers } from './classify.js'
import { createCodexFlowEngine } from './codex-engine.js'
import { restoreLegacyRaw } from './codex-restore.js'
import { canonical, RowDigest, sameIgnoringOrder } from './compare.js'
import { emptyAnswers } from './engine.js'
import { legacyFlowFixturePath, legacyFlowProjection, readLegacyFlowFixture } from './fixture.js'
import { buildRestoreScenarios } from './restore-scenarios.js'
import { checkOffline, sampleStride } from './run.js'
import { fullAnswers, validPairs } from './scenarios.js'

const here = import.meta.dirname
const codex = createCodexFlowEngine()

describe('legacy flow parity harness', () => {
  test('keeps the legacy-side modules free of this line\'s core', () => {
    for (const file of ['restore-classify.ts', 'legacy-restore.ts', 'legacy-engine.ts', 'compare.ts', 'engine.ts']) {
      expect(readFileSync(resolve(here, file), 'utf8')).not.toContain('@ramen-style/classification-core')
    }
  })

  test('compares rows by canonical JSON and multi-select sets', () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toEqual({ a: [2, { c: 2, d: 1 }], b: 1 })
    expect(sameIgnoringOrder({ source: ['pork', 'duck'] }, { source: ['duck', 'pork'] })).toBe(true)
    expect(sameIgnoringOrder({ source: ['pork'] }, { source: ['duck'] })).toBe(false)
    const digest = new RowDigest()
    digest.add([1, 'a'])
    expect(digest.result()).toMatchObject({ count: 1 })
  })

  test('recognises answers the legacy UI can write', () => {
    for (const [form, archetype] of validPairs) {
      expect(legacyUiWritable(codex, fullAnswers(codex, form, archetype)), `${form}/${archetype}`).toBe(true)
    }
    const valid = fullAnswers(codex, 'soup', 'chintan')
    expect(legacyUiWritable(codex, { ...valid, source: ['pork', 'chicken', 'duck'] })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, source: ['unsure', 'pork'] })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, tare: 'not-a-value' })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, tare: '' })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, extra: 'value' })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, archetype: undefined })).toBe(false)
    expect(legacyUiWritable(codex, { ...valid, form: 'dry', archetype: 'soupless-tantan' })).toBe(false)
    expect(legacyUiWritable(codex, { ...emptyAnswers(), form: 'soup' })).toBe(true)
  })

  test('reads stored answers from a raw legacy storage value', () => {
    expect(storedAnswers('{"answers":{"form":"soup"}}')).toEqual({ form: 'soup' })
    expect(storedAnswers('not json')).toBeUndefined()
    expect(storedAnswers(null)).toBeUndefined()
    expect(restoreLegacyRaw('[]')).toMatchObject({ status: 'no-state', answers: null })
  })

  test('builds a fixed restore scenario list', () => {
    const scenarios = buildRestoreScenarios()
    expect(scenarios).toHaveLength(58478)
    expect(buildRestoreScenarios()).toEqual(scenarios)
  })
})

describe.runIf(existsSync(legacyFlowFixturePath))('frozen legacy flow and restore digests', () => {
  const fixture = existsSync(legacyFlowFixturePath) ? readLegacyFlowFixture() : undefined

  test('record a clean legacy comparison with every divergence classified', () => {
    expect(fixture!.projection).toBe(legacyFlowProjection)
    expect(fixture!.legacy).toMatchObject(legacyBaseline)
    expect(fixture!.restore.sampleStride).toBe(sampleStride)
    for (const section of Object.values(fixture!.flow)) {
      expect(section.classes.unclassified).toBeUndefined()
      for (const name of Object.keys(section.classes)) expect(Object.keys(flowClasses)).toContain(name)
    }
    expect(fixture!.restore.classes.unclassified).toBeUndefined()
    for (const name of Object.keys(fixture!.restore.classes)) expect(Object.keys(restoreClasses)).toContain(name)
    expect(fixture!.restore.categories).toHaveLength(fixture!.restore.scenarios)
  })

  test('are reproduced offline by this line for the sampled restore rows', () => {
    const result = checkOffline(fixture!, { sample: true })
    expect(result.problems).toEqual([])
  }, 300_000)
})
