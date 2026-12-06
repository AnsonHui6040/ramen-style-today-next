import { createHash } from 'node:crypto'

import type { ParityAnswers } from './engine.js'

/** Key-sorted, undefined-free JSON value (arrays keep their order). */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, entry]) => [key, canonical(entry)]),
    )
  }
  return value
}

/** As `canonical`, with every array of strings sorted: multi-select order is ignored. */
function orderless(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.every((entry) => typeof entry === 'string')
      ? [...value].sort()
      : value.map(orderless)
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([key, entry]) => [key, orderless(entry)]))
  }
  return value
}

export const json = (value: unknown) => JSON.stringify(canonical(value))
export const same = (left: unknown, right: unknown) => json(left) === json(right)
export const sameIgnoringOrder = (left: unknown, right: unknown) => (
  JSON.stringify(orderless(canonical(left))) === JSON.stringify(orderless(canonical(right)))
)

export class RowDigest {
  readonly #hash = createHash('sha256')
  count = 0

  add(row: unknown) {
    this.#hash.update(json(row))
    this.#hash.update('\n')
    this.count += 1
  }

  result() {
    return { count: this.count, sha256: this.#hash.digest('hex') }
  }
}

export type ParityClass = string

export interface ClassTally {
  readonly counts: Record<ParityClass, number>
  readonly examples: Record<ParityClass, unknown[]>
}

export function tally(): ClassTally {
  return { counts: {}, examples: {} }
}

export function record(target: ClassTally, name: ParityClass, example: () => unknown) {
  target.counts[name] = (target.counts[name] ?? 0) + 1
  const examples = (target.examples[name] ??= [])
  if (name !== 'parity' && examples.length < 2) examples.push(example())
}

export function selectedValues(answers: ParityAnswers, questionId: string): string[] {
  const value = (answers as unknown as Record<string, unknown>)[questionId]
  if (Array.isArray(value)) return value as string[]
  return typeof value === 'string' ? [value] : []
}
