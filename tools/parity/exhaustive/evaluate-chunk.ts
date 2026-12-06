import { createHash } from 'node:crypto'

import {
  classificationModel,
  createClassificationEvaluator,
  type ClassificationEvaluator,
} from '@ramen-style/classification-core'

import type { LegacyOracle, LegacyOutcome } from './legacy-oracle.js'
import {
  LegacyProjector,
  NewProjector,
  type CatalogTable,
} from './projection.js'
import {
  answerKey,
  chunkAnswerSets,
  mulberry32,
  orderVariants,
  seedFor,
  toLegacyAnswers,
  toNewAnswers,
  type AnswerSet,
  type ChunkSpec,
  type ExclusionSpace,
  type PairSpace,
} from './space.js'

export type ExhaustiveMode = 'legacy' | 'check' | 'all256'

export interface MismatchExample {
  readonly kind: string
  readonly answers: string
  readonly exclusions: readonly string[]
  readonly expected: string
  readonly received: string
  readonly fields: readonly string[]
}

export interface ChunkStats {
  readonly lowConfidence: number
  readonly blockedLead: number
  readonly noPrimary: number
  /** primary gap renders as 5.0 but is a float below 5 (e.g. 68.6 - 63.6) */
  readonly floatGap: number
  /** ...and that float gap alone makes the outcome low-confidence */
  readonly floatGapQuirk: number
}

export interface ChunkResult {
  readonly id: string
  readonly mode: ExhaustiveMode
  readonly answerSets: number
  /** answer sets x effective exclusion classes (legacy/check) or x literal selections (all256) */
  readonly pairs: number
  readonly orderPairs: number
  readonly sha256: string
  readonly orderSha256: string
  readonly newSha256: string
  readonly newOrderSha256: string
  readonly compared: number
  readonly mismatches: number
  readonly literalSamples: number
  readonly literalSampleMismatches: number
  readonly examples: readonly MismatchExample[]
  readonly stats: ChunkStats | null
  readonly milliseconds: number
}

/** 1 in `literalSampleRate` literal (answer, selection) pairs re-runs the real legacy scorer. */
export const literalSampleRate = 32

class Digest {
  readonly #hash = createHash('sha256')
  #buffer: string[] = []
  #size = 0
  add(text: string) {
    this.#buffer.push(text, '\n')
    this.#size += text.length
    if (this.#size > 1 << 20) this.#flush()
  }
  #flush() {
    this.#hash.update(this.#buffer.join(''))
    this.#buffer = []
    this.#size = 0
  }
  hex() {
    this.#flush()
    return this.#hash.digest('hex')
  }
}

/** Names the top-level projection fields that differ, for mismatch classification. */
function differingFields(expected: string, received: string) {
  try {
    const left = JSON.parse(expected) as Record<string, unknown[]>
    const right = JSON.parse(received) as Record<string, unknown[]>
    const names = ['styleId', 'coreId', 'subtypeId', 'score', 'breakdown', 'bonuses',
      'penalties', 'catalog', 'confidence', 'blockedBy']
    const fields = new Set<string>()
    for (const group of ['r', 'a'] as const) {
      const a = left[group] ?? []
      const b = right[group] ?? []
      if (a.length !== b.length) fields.add(`${group}.length`)
      for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
        names.forEach((name, position) => {
          if (JSON.stringify((a[index] as unknown[])[position])
            !== JSON.stringify((b[index] as unknown[])[position])) fields.add(`${group}.${name}`)
        })
      }
    }
    if (JSON.stringify(left.b) !== JSON.stringify(right.b)) fields.add('blockedLead')
    if (JSON.stringify(left.l) !== JSON.stringify(right.l)) fields.add('lowConfidence')
    return [...fields]
  } catch {
    return ['unparseable']
  }
}

export interface ChunkContext {
  readonly mode: ExhaustiveMode
  readonly space: readonly PairSpace[]
  readonly exclusions: ExclusionSpace
  readonly catalog: CatalogTable
  readonly oracle?: LegacyOracle
}

export function createChunkEvaluator(context: ChunkContext) {
  const created = createClassificationEvaluator(classificationModel)
  if (!created.ok) throw new Error('classification evaluator rejected the accepted model')
  const evaluator: ClassificationEvaluator = created.evaluator
  const newProjector = new NewProjector(context.catalog)
  const legacyProjector = context.oracle ? new LegacyProjector(context.oracle) : undefined
  const { classes, selections, classOfSelection } = context.exclusions

  const newLines = (answers: AnswerSet, exclusionSets: readonly (readonly string[])[]) => {
    const result = evaluator.evaluateExclusionVariants(
      toNewAnswers(answers, [context.exclusions.noneOption]),
      exclusionSets as never,
    )
    if (!result.ok) throw new Error(`new engine rejected ${answerKey(answers)}`)
    return result.variants.map((variant, index) => {
      if (!variant.ok) {
        throw new Error(`new eligibility rejected ${answerKey(answers)} ${exclusionSets[index]!.join('+')}`)
      }
      return newProjector.project(variant.outcome)
    })
  }

  const legacyOutcome = (answers: AnswerSet, exclusions: readonly string[]) => {
    const oracle = context.oracle!
    const completed = oracle.toCompletedAnswers(toLegacyAnswers(answers, exclusions))
    if (!completed) throw new Error(`legacy rejected ${answerKey(answers)} ${exclusions.join('+')}`)
    return oracle.enrichScoringOutcome(oracle.scoreQuestionnaire(completed))
  }

  return (chunk: ChunkSpec): ChunkResult => {
    const started = performance.now()
    const answerSets = chunkAnswerSets(context.space, chunk)
    const legacyDigest = new Digest()
    const legacyOrderDigest = new Digest()
    const newDigest = new Digest()
    const newOrderDigest = new Digest()
    const examples: MismatchExample[] = []
    let compared = 0
    let mismatches = 0
    let orderPairs = 0
    let pairs = 0
    let literalSamples = 0
    let literalSampleMismatches = 0
    const stats = { lowConfidence: 0, blockedLead: 0, noPrimary: 0, floatGap: 0, floatGapQuirk: 0 }
    const random = mulberry32(seedFor(chunk.id))

    const compare = (kind: string, answers: AnswerSet, exclusions: readonly string[], expected: string, received: string) => {
      compared += 1
      if (expected === received) return
      mismatches += 1
      if (examples.length < 3) {
        examples.push({
          kind,
          answers: answerKey(answers),
          exclusions,
          expected,
          received,
          fields: differingFields(expected, received),
        })
      }
    }
    const count = (outcome: LegacyOutcome) => {
      if (outcome.lowConfidence) stats.lowConfidence += 1
      if (outcome.blockedLead) stats.blockedLead += 1
      if (!outcome.results.length) stats.noPrimary += 1
      const [first, second] = outcome.results
      if (
        !first || !second || first.score - second.score >= 5
          || Math.round((first.score - second.score) * 10) !== 50
      ) return
      stats.floatGap += 1
      if (outcome.lowConfidence && first.confidence >= 72) stats.floatGapQuirk += 1
    }

    answerSets.forEach((answers, offset) => {
      const key = answerKey(answers)
      if (context.mode === 'all256') {
        const legacyClassLines = classes.map((exclusions) => {
          const outcome = legacyOutcome(answers, exclusions)
          return legacyProjector!.project(outcome)
        })
        legacyClassLines.forEach((text, index) => legacyDigest.add(`${key}|${index}|${text}`))
        const received = newLines(answers, selections)
        received.forEach((text, index) => {
          pairs += 1
          newDigest.add(`${key}|${index}|${text}`)
          compare('selection', answers, selections[index]!, legacyClassLines[classOfSelection[index]!]!, text)
          if (random() * literalSampleRate < 1) {
            const literal = [...selections[index]!]
            for (let position = literal.length - 1; position > 0; position -= 1) {
              const swap = Math.floor(random() * (position + 1))
              ;[literal[position], literal[swap]] = [literal[swap]!, literal[position]!]
            }
            literalSamples += 1
            const legacyLiteral = legacyProjector!.project(legacyOutcome(answers, literal))
            if (legacyLiteral !== legacyClassLines[classOfSelection[index]!]) {
              literalSampleMismatches += 1
              if (examples.length < 3) {
                examples.push({
                  kind: 'legacy-literal-factorisation',
                  answers: key,
                  exclusions: literal,
                  expected: legacyClassLines[classOfSelection[index]!]!,
                  received: legacyLiteral,
                  fields: differingFields(legacyClassLines[classOfSelection[index]!]!, legacyLiteral),
                })
              }
            }
          }
        })
        return
      }

      const received = newLines(answers, classes)
      received.forEach((text, index) => {
        pairs += 1
        newDigest.add(`${key}|${index}|${text}`)
        if (context.mode === 'legacy') {
          const outcome = legacyOutcome(answers, classes[index]!)
          count(outcome)
          const expected = legacyProjector!.project(outcome)
          legacyDigest.add(`${key}|${index}|${expected}`)
          compare('class', answers, classes[index]!, expected, text)
        }
      })
      const classIndex = (chunk.start + offset) % classes.length
      for (const variant of orderVariants(answers)) {
        orderPairs += 1
        const variantKey = answerKey(variant)
        const [text] = newLines(variant, [classes[classIndex]!])
        newOrderDigest.add(`${variantKey}|${classIndex}|${text}`)
        if (context.mode === 'legacy') {
          const expected = legacyProjector!.project(legacyOutcome(variant, classes[classIndex]!))
          legacyOrderDigest.add(`${variantKey}|${classIndex}|${expected}`)
          compare('click-order', variant, classes[classIndex]!, expected, text!)
        }
      }
    })

    const newSha256 = newDigest.hex()
    const newOrderSha256 = newOrderDigest.hex()
    return {
      id: chunk.id,
      mode: context.mode,
      answerSets: answerSets.length,
      pairs,
      orderPairs,
      sha256: context.mode === 'check' ? newSha256 : legacyDigest.hex(),
      orderSha256: context.mode === 'legacy' ? legacyOrderDigest.hex() : newOrderSha256,
      newSha256,
      newOrderSha256,
      compared,
      mismatches,
      literalSamples,
      literalSampleMismatches,
      examples,
      stats: context.mode === 'legacy' ? stats : null,
      milliseconds: Math.round(performance.now() - started),
    }
  }
}
