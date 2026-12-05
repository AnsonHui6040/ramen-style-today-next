export type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T

/** Roots whose whole reachable graph was frozen by `deepFreeze`; immutable forever. */
const sharedDeepFrozen = new WeakSet<object>()

/**
 * Deep-freezes `value`. `alreadyDeepFrozen` may name objects the caller has itself
 * produced through `deepFreeze` earlier; their subtrees are known to be immutable and are
 * not walked again.
 */
export function deepFreeze<T>(
  value: T,
  alreadyDeepFrozen?: ReadonlySet<object>,
): DeepReadonly<T> {
  // A short-lived Set is markedly cheaper than a WeakSet for this single walk.
  const seen = new Set<object>()
  const freeze = (current: unknown): void => {
    if (!current || typeof current !== 'object' || seen.has(current)) return
    if (sharedDeepFrozen.has(current)) return
    if (alreadyDeepFrozen?.has(current) && Object.isFrozen(current)) return
    seen.add(current)
    if (!Object.isFrozen(current)) Object.freeze(current)
    for (const child of Object.values(current)) freeze(child)
  }
  freeze(value)
  return value as DeepReadonly<T>
}

/**
 * Deep-freezes a value that will be shared between many outputs (for example memoized
 * evidence). Later `deepFreeze` calls skip its already immutable subtree.
 */
export function deepFreezeShared<T extends object>(value: T): DeepReadonly<T> {
  const frozen = deepFreeze(value)
  sharedDeepFrozen.add(value)
  return frozen
}
