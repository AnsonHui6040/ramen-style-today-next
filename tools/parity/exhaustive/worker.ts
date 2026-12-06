import { loadLegacyOracle } from './legacy-oracle.js'
import { createChunkEvaluator, type ExhaustiveMode } from './evaluate-chunk.js'
import { buildChunkPlan, enumerateNewSpace, newExclusionSpace } from './space.js'
import type { CatalogEntry } from './projection.js'
import { legacyCatalogTable } from './projection.js'

interface InitMessage {
  readonly type: 'init'
  readonly mode: ExhaustiveMode
  readonly legacyRoot?: string
  readonly chunkSize: number
  readonly catalog?: readonly { readonly key: string; readonly recommendations: readonly CatalogEntry[] }[]
}

interface ChunkMessage {
  readonly type: 'chunk'
  readonly id: string
}

type ParentMessage = InitMessage | ChunkMessage | { readonly type: 'exit' }

const send = (message: unknown) => new Promise<void>((resolve, reject) => {
  process.send!(message, (error: Error | null) => (error ? reject(error) : resolve()))
})

let evaluate: ReturnType<typeof createChunkEvaluator> | undefined
let chunks: ReadonlyMap<string, ReturnType<typeof buildChunkPlan>[number]> = new Map()

process.on('message', async (raw: ParentMessage) => {
  try {
    if (raw.type === 'init') {
      const space = enumerateNewSpace()
      // The parent verified the checkout identity once; workers only import it.
      const oracle = raw.legacyRoot
        ? await loadLegacyOracle(raw.legacyRoot, { verify: false })
        : undefined
      const catalog = oracle
        ? legacyCatalogTable(oracle)
        : new Map((raw.catalog ?? []).map(({ key, recommendations }) => [key, recommendations]))
      evaluate = createChunkEvaluator({
        mode: raw.mode,
        space,
        exclusions: newExclusionSpace(),
        catalog,
        ...(oracle ? { oracle } : {}),
      })
      chunks = new Map(buildChunkPlan(space, raw.chunkSize).map((chunk) => [chunk.id, chunk]))
      await send({ type: 'ready' })
    } else if (raw.type === 'chunk') {
      const chunk = chunks.get(raw.id)
      if (!chunk || !evaluate) throw new Error(`unknown chunk ${raw.id}`)
      await send({ type: 'result', result: evaluate(chunk) })
    } else {
      process.exit(0)
    }
  } catch (error) {
    await send({ type: 'error', message: error instanceof Error ? error.stack ?? error.message : String(error) })
    process.exit(1)
  }
})
