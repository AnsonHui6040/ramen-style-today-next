import {
  classificationModel,
  evaluateFlow,
  questionModel,
  type CompletedAnswers,
} from '@ramen-style/classification-core'

import type { LegacyOracle } from './legacy-oracle.js'

/** One complete answer set without exclusions, in legacy shape (singles as strings). */
export interface AnswerSet {
  readonly form: string
  readonly archetype: string
  readonly tare: string
  readonly source: readonly string[]
  readonly body: string
  readonly noodle: string
  readonly signature: readonly string[]
}

export interface PairSpace {
  readonly form: string
  readonly archetype: string
  readonly answerSets: readonly AnswerSet[]
}

/** Questions enumerated after the (form, archetype) pair, in question order. */
export const preferenceQuestionIds = ['tare', 'source', 'body', 'noodle', 'signature'] as const

/**
 * Every valid selection for one question: each allowed option alone, then every
 * combination of non-exclusive options up to `max` in allowed-option order. Exclusive
 * options are only ever selected alone.
 */
export function selectionChoices(
  allowed: readonly string[],
  exclusive: ReadonlySet<string>,
  max: number,
): string[][] {
  const result: string[][] = []
  const ordinary = allowed.filter((value) => !exclusive.has(value))
  const extend = (start: number, prefix: readonly string[]) => {
    for (let index = start; index < ordinary.length; index += 1) {
      const next = [...prefix, ordinary[index]!]
      result.push(next)
      if (next.length < max) extend(index + 1, next)
    }
  }
  extend(0, [])
  for (const value of allowed) if (exclusive.has(value)) result.push([value])
  return result
}

function product(pair: { form: string; archetype: string }, choices: readonly string[][][]) {
  const [tares, sources, bodies, noodles, signatures] = choices as [
    string[][], string[][], string[][], string[][], string[][],
  ]
  const answerSets: AnswerSet[] = []
  for (const [tare] of tares) {
    for (const source of sources) {
      for (const [body] of bodies) {
        for (const [noodle] of noodles) {
          for (const signature of signatures) {
            answerSets.push({
              form: pair.form,
              archetype: pair.archetype,
              tare: tare!,
              source,
              body: body!,
              noodle: noodle!,
              signature,
            })
          }
        }
      }
    }
  }
  return answerSets
}

/** The complete valid answer space derived only from the new compiled question model. */
export function enumerateNewSpace(): readonly PairSpace[] {
  const questions = new Map(questionModel.questions.map((question) => [question.id, question]))
  const pairs: PairSpace[] = []
  const forms = evaluateFlow(questionModel, {}).allowedOptionIdsByQuestion.form ?? []
  for (const form of forms) {
    const archetypes = evaluateFlow(questionModel, { form: [form] })
      .allowedOptionIdsByQuestion.archetype ?? []
    for (const archetype of archetypes) {
      const state = evaluateFlow(questionModel, { form: [form], archetype: [archetype] })
      const choices = preferenceQuestionIds.map((questionId) => {
        const question = questions.get(questionId)!
        const allowed = state.allowedOptionIdsByQuestion[questionId] ?? []
        const exclusive = new Set<string>(question.options
          .filter(({ exclusive: isExclusive }) => isExclusive)
          .map(({ id }) => id))
        return selectionChoices(
          allowed,
          exclusive,
          question.selection.type === 'multiple' ? question.selection.max : 1,
        )
      })
      pairs.push({ form, archetype, answerSets: product({ form, archetype }, choices) })
    }
  }
  return pairs
}

/** The same space derived independently from the legacy question bank and option rules. */
export function enumerateLegacySpace(oracle: LegacyOracle): readonly PairSpace[] {
  const byId = new Map(oracle.questionBank.map((question) => [question.id, question]))
  const options = (questionId: string, form?: string, archetype?: string) => (
    oracle.resolveQuestionOptions(byId.get(questionId)!, form, archetype)
  )
  const pairs: PairSpace[] = []
  for (const { value: form } of options('form')) {
    for (const { value: archetype } of options('archetype', form)) {
      const choices = preferenceQuestionIds.map((questionId) => {
        const question = byId.get(questionId)!
        const resolved = options(questionId, form, archetype)
        return selectionChoices(
          resolved.map(({ value }) => value),
          new Set(resolved.filter(({ exclusive }) => exclusive).map(({ value }) => value)),
          question.selectionType === 'multiple' ? question.maxSelections : 1,
        )
      })
      pairs.push({ form, archetype, answerSets: product({ form, archetype }, choices) })
    }
  }
  return pairs
}

export function answerKey(answers: AnswerSet) {
  return [
    answers.form,
    answers.archetype,
    answers.tare,
    answers.source.join('+'),
    answers.body,
    answers.noodle,
    answers.signature.join('+'),
  ].join('/')
}

export function toNewAnswers(
  answers: AnswerSet,
  exclusions: readonly string[],
): CompletedAnswers {
  return {
    form: [answers.form],
    archetype: [answers.archetype],
    tare: [answers.tare],
    source: [...answers.source],
    body: [answers.body],
    noodle: [answers.noodle],
    signature: [...answers.signature],
    exclusions: [...exclusions],
  } as unknown as CompletedAnswers
}

export function toLegacyAnswers(answers: AnswerSet, exclusions: readonly string[]) {
  return {
    form: answers.form,
    archetype: answers.archetype,
    tare: answers.tare,
    source: [...answers.source],
    body: answers.body,
    noodle: answers.noodle,
    signature: [...answers.signature],
    exclusions: [...exclusions],
  }
}

/**
 * Click-order variants: every other ordering of the multi-select answers. Legacy keeps
 * click order, which only changes explanation evidence order.
 */
export function orderVariants(answers: AnswerSet): AnswerSet[] {
  const orders = (values: readonly string[]) => (
    values.length === 2 ? [values, [values[1]!, values[0]!]] : [values]
  )
  const result: AnswerSet[] = []
  for (const source of orders(answers.source)) {
    for (const signature of orders(answers.signature)) {
      if (source === answers.source && signature === answers.signature) continue
      result.push({ ...answers, source, signature })
    }
  }
  return result
}

export interface ExclusionSpace {
  /** Options that block at least one style, in exclusions-question order. */
  readonly blockingOptions: readonly string[]
  /** Every non-exclusive exclusions option, in question order. */
  readonly allOptions: readonly string[]
  readonly noneOption: string
  /** 2^blocking effective classes: class 0 is `[none]`, then bitmask subsets. */
  readonly classes: readonly (readonly string[])[]
  /** 2^all literal selections: index 0 is `[none]`, then bitmask subsets. */
  readonly selections: readonly (readonly string[])[]
  /** Effective class index of every literal selection. */
  readonly classOfSelection: readonly number[]
}

function subsetsByMask(values: readonly string[], none: string) {
  const result: string[][] = [[none]]
  for (let mask = 1; mask < 1 << values.length; mask += 1) {
    result.push(values.filter((_, index) => mask & (1 << index)))
  }
  return result
}

export function buildExclusionSpace(
  allOptions: readonly string[],
  blockingOptions: readonly string[],
  noneOption: string,
): ExclusionSpace {
  const classes = subsetsByMask(blockingOptions, noneOption)
  const selections = subsetsByMask(allOptions, noneOption)
  const classIndex = new Map(classes.map((values, index) => [values.join('+'), index]))
  const blocking = new Set(blockingOptions)
  const classOfSelection = selections.map((selection) => {
    const effective = selection.filter((value) => blocking.has(value))
    const key = effective.length ? effective.join('+') : noneOption
    const index = classIndex.get(key)
    if (index === undefined) throw new Error(`no effective class for ${selection.join('+')}`)
    return index
  })
  return { blockingOptions, allOptions, noneOption, classes, selections, classOfSelection }
}

/** Exclusion space derived from the new compiled question model and eligibility policy. */
export function newExclusionSpace(): ExclusionSpace {
  const policy = classificationModel.eligibilityPolicy
  const question = questionModel.questions.find(({ id }) => id === policy.exclusionsQuestionId)!
  const options = [...question.options].sort((left, right) => left.order - right.order)
  const blocking = new Set<string>(policy.rules
    .filter(({ blockedStyleIds }) => blockedStyleIds.length > 0)
    .map(({ exclusionOptionId }) => exclusionOptionId))
  return buildExclusionSpace(
    options.filter(({ exclusive }) => !exclusive).map(({ id }) => id),
    options.filter(({ id }) => blocking.has(id)).map(({ id }) => id),
    policy.noneOptionId,
  )
}

/** Exclusion space derived from legacy questions.json and styles.json ingredients. */
export function legacyExclusionSpace(oracle: LegacyOracle): ExclusionSpace {
  const question = oracle.questionBank.find(({ id }) => id === 'exclusions')!
  const options = oracle.resolveQuestionOptions(question)
  const tags = new Set(oracle.styleCatalog.flatMap(({ ingredients }) => ingredients))
  const none = options.filter(({ exclusive }) => exclusive)
  if (none.length !== 1) throw new Error('legacy exclusions must have one exclusive option')
  return buildExclusionSpace(
    options.filter(({ exclusive }) => !exclusive).map(({ value }) => value),
    options.filter(({ value }) => tags.has(value)).map(({ value }) => value),
    none[0]!.value,
  )
}

export interface ChunkSpec {
  readonly id: string
  readonly form: string
  readonly archetype: string
  readonly start: number
  readonly end: number
}

export const defaultChunkSize = 512

/** Fixed chunks: each (form, archetype) pair split into blocks of `size` answer sets. */
export function buildChunkPlan(
  space: readonly PairSpace[],
  size = defaultChunkSize,
): readonly ChunkSpec[] {
  return space.flatMap(({ form, archetype, answerSets }) => {
    const chunks: ChunkSpec[] = []
    for (let start = 0, block = 0; start < answerSets.length; start += size, block += 1) {
      chunks.push({
        id: `${form}/${archetype}/${String(block).padStart(3, '0')}`,
        form,
        archetype,
        start,
        end: Math.min(answerSets.length, start + size),
      })
    }
    return chunks
  })
}

export function chunkAnswerSets(space: readonly PairSpace[], chunk: ChunkSpec) {
  const pair = space.find(({ form, archetype }) => (
    form === chunk.form && archetype === chunk.archetype
  ))
  if (!pair) throw new Error(`unknown chunk pair ${chunk.id}`)
  return pair.answerSets.slice(chunk.start, chunk.end)
}

/** Deterministic 32-bit PRNG for sampling and shuffling (no runtime randomness). */
export function mulberry32(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function seedFor(text: string) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}
