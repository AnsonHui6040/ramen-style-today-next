import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, test } from 'vitest'

import { createChunkEvaluator } from './evaluate-chunk.js'
import {
  exhaustiveFixturePaths,
  readExhaustiveFixture,
  sampleChunkIds,
} from './fixture.js'
import { legacyBaseline, verifyLegacyCheckout } from './legacy-oracle.js'
import { projectionVersion } from './projection.js'
import { enumerationDigest, parseArguments } from './run.js'
import {
  buildChunkPlan,
  enumerateNewSpace,
  newExclusionSpace,
  orderVariants,
} from './space.js'

const space = enumerateNewSpace()
const plan = buildChunkPlan(space)
const exclusions = newExclusionSpace()
const temporary: string[] = []

afterAll(() => {
  for (const path of temporary) rmSync(path, { recursive: true, force: true })
})

describe('exhaustive answer space', () => {
  test('enumerates every valid completed answer set once', () => {
    const counts = Object.fromEntries(space.map(({ form, archetype, answerSets }) => (
      [`${form}/${archetype}`, answerSets.length]
    )))
    expect(counts).toEqual({
      'soup/chintan': 92000,
      'soup/paitan': 92000,
      'tsukemen/konbusui-light': 352,
      'tsukemen/miso-rich': 576,
      'tsukemen/gyokai-rich': 378,
      'tsukemen/tsukemen-other': 92000,
      'dry/aburasoba': 288,
      'dry/taiwan-mazesoba': 288,
      'dry/soupless-tantan': 84,
      'dry/dry-other': 92000,
    })
    expect(space.reduce((total, pair) => total + pair.answerSets.length, 0)).toBe(369966)
    const keys = new Set(space.flatMap(({ answerSets }) => answerSets.map((answers) => JSON.stringify(answers))))
    expect(keys.size).toBe(369966)
  })

  test('splits the space into fixed chunks', () => {
    expect(plan).toHaveLength(727)
    expect(new Set(plan.map(({ id }) => id)).size).toBe(727)
    expect(plan.every(({ start, end }) => end - start > 0 && end - start <= 512)).toBe(true)
    // every chunk of the six small pairs (7) plus first and last of the four large pairs (8)
    expect(sampleChunkIds(plan)).toHaveLength(15)
  })

  test('reduces the 256 literal exclusion selections to 64 effective classes', () => {
    expect(exclusions.blockingOptions).toEqual(['pork', 'chicken', 'duck', 'fish-seafood', 'shellfish', 'dairy'])
    expect(exclusions.allOptions).toEqual([...exclusions.blockingOptions, 'beef', 'shrimp-crab'].sort(
      (left, right) => exclusions.allOptions.indexOf(left) - exclusions.allOptions.indexOf(right),
    ))
    expect(exclusions.classes).toHaveLength(64)
    expect(exclusions.selections).toHaveLength(256)
    expect(exclusions.classes[0]).toEqual(['none'])
    expect(exclusions.classOfSelection[0]).toBe(0)
    const beefOnly = exclusions.selections.findIndex((selection) => selection.join() === 'beef')
    expect(exclusions.classOfSelection[beefOnly]).toBe(0)
    exclusions.selections.forEach((selection, index) => {
      const effective = selection.filter((value) => exclusions.blockingOptions.includes(value))
      expect(exclusions.classes[exclusions.classOfSelection[index]!])
        .toEqual(effective.length ? effective : ['none'])
    })
  })

  test('enumerates the other multi-select click orders', () => {
    const answers = {
      form: 'soup', archetype: 'chintan', tare: 'shoyu', source: ['pork', 'chicken'],
      body: 'light', noodle: 'thin-straight', signature: ['nori-spinach', 'yuzu-citrus'],
    }
    expect(orderVariants(answers).map(({ source, signature }) => [source, signature])).toEqual([
      [['pork', 'chicken'], ['yuzu-citrus', 'nori-spinach']],
      [['chicken', 'pork'], ['nori-spinach', 'yuzu-citrus']],
      [['chicken', 'pork'], ['yuzu-citrus', 'nori-spinach']],
    ])
    expect(orderVariants({ ...answers, source: ['pork'], signature: ['no-preference'] })).toEqual([])
  })
})

describe('legacy oracle identity', () => {
  test('requires an absolute clean checkout of the exact baseline', () => {
    expect(() => verifyLegacyCheckout('relative/checkout')).toThrow('must be absolute')
    const root = mkdtempSync(join(tmpdir(), 'exhaustive-legacy-'))
    temporary.push(root)
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
    git('init', '-q')
    git('config', 'user.email', 'parity@example.invalid')
    git('config', 'user.name', 'parity')
    git('remote', 'add', 'origin', `https://${legacyBaseline.repository}.git`)
    writeFileSync(join(root, 'README.md'), 'not the legacy baseline\n')
    git('add', '.')
    git('commit', '-q', '-m', 'synthetic')
    writeFileSync(join(root, 'untracked.txt'), 'dirty\n')
    expect(() => verifyLegacyCheckout(root)).toThrow(
      /legacy checkout rejected: HEAD [a-f0-9]{40} is not eebf00b.*tree .*working tree is not clean/,
    )
  })

  test('parses the runner command line', () => {
    expect(parseArguments(['--mode', 'check'], {})).toMatchObject({ mode: 'check', chunks: 'all' })
    expect(() => parseArguments(['--mode', 'legacy'], {})).toThrow(/absolute --legacy-checkout/)
    expect(parseArguments(['--mode', 'legacy'], { LEGACY_CHECKOUT: '/legacy' }))
      .toMatchObject({ mode: 'legacy', legacyRoot: '/legacy' })
    expect(() => parseArguments(['--mode', 'check', '--write-fixture'], {})).toThrow(/write-fixture/)
    expect(() => parseArguments(['--mode', 'bogus'], {})).toThrow(/usage/)
  })
})

describe.runIf(existsSync(exhaustiveFixturePaths.digests))('frozen legacy digests', () => {
  const fixture = existsSync(exhaustiveFixturePaths.digests) ? readExhaustiveFixture() : undefined

  test('describe the same space, exclusion classes, and chunk plan', () => {
    expect(fixture!.projection).toBe(projectionVersion)
    expect(fixture!.legacy).toMatchObject(legacyBaseline)
    expect(fixture!.space.enumerationSha256).toBe(enumerationDigest(space))
    expect(fixture!.space.exclusionClasses).toEqual(exclusions.classes)
    expect(fixture!.space.answerSets).toBe(369966)
    expect(fixture!.space.pairs).toBe(369966 * 64)
    expect(fixture!.chunks.map(({ id }) => id)).toEqual(plan.map(({ id }) => id))
  })

  test('are reproduced by the new engine for the smallest chunks', () => {
    const evaluate = createChunkEvaluator({
      mode: 'check',
      space,
      exclusions,
      catalog: new Map(fixture!.catalog.map(({ key, recommendations }) => [key, recommendations])),
    })
    for (const id of ['dry/soupless-tantan/000', 'tsukemen/konbusui-light/000']) {
      const chunk = plan.find((entry) => entry.id === id)!
      const frozen = fixture!.chunks.find((entry) => entry.id === id)!
      const result = evaluate(chunk)
      expect({ sha256: result.sha256, orderSha256: result.orderSha256, pairs: result.pairs })
        .toEqual({ sha256: frozen.sha256, orderSha256: frozen.orderSha256, pairs: frozen.pairs })
    }
  }, 120_000)
})
