import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ChunkResult, ExhaustiveMode, MismatchExample } from './evaluate-chunk.js'
import { literalSampleRate } from './evaluate-chunk.js'
import {
  exhaustiveFixturePaths,
  readExhaustiveFixture,
  sampleChunkIds,
  type ExhaustiveFixture,
} from './fixture.js'
import {
  legacyBaseline,
  loadLegacyOracle,
  verifyLegacyCheckout,
} from './legacy-oracle.js'
import {
  legacyCatalogTable,
  projectionVersion,
  serializeCatalogTable,
} from './projection.js'
import {
  answerKey,
  buildChunkPlan,
  defaultChunkSize,
  enumerateLegacySpace,
  enumerateNewSpace,
  legacyExclusionSpace,
  newExclusionSpace,
  orderVariants,
  type PairSpace,
} from './space.js'

const usage = `usage: tsx tools/parity/exhaustive/run.ts --mode legacy|check|all256
  [--legacy-checkout <absolute path>]   (or LEGACY_CHECKOUT; required for legacy and all256)
  [--chunks all|sample|<id,id,...>]     (default: all)
  [--workers <n>]                       (default: min(4, available cores))
  [--write-fixture]                     (legacy mode, all chunks, zero mismatches only)
  [--report <path>]                     (write the full JSON report)`

interface Options {
  readonly mode: ExhaustiveMode
  readonly legacyRoot?: string
  readonly chunks: string
  readonly workers: number
  readonly writeFixture: boolean
  readonly report?: string
}

export function parseArguments(argv: readonly string[], env: NodeJS.ProcessEnv): Options {
  let mode: string | undefined
  let legacyRoot = env.LEGACY_CHECKOUT
  let chunks = 'all'
  let workers = Math.min(4, availableParallelism())
  let writeFixture = false
  let report: string | undefined
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!
    const value = () => {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error(usage)
      index += 1
      return next
    }
    if (argument === '--mode') mode = value()
    else if (argument === '--legacy-checkout') legacyRoot = value()
    else if (argument === '--chunks') chunks = value()
    else if (argument === '--workers') workers = Number(value())
    else if (argument === '--write-fixture') writeFixture = true
    else if (argument === '--report') report = resolve(value())
    else throw new Error(usage)
  }
  if (mode !== 'legacy' && mode !== 'check' && mode !== 'all256') throw new Error(usage)
  if (mode !== 'check' && (!legacyRoot || !isAbsolute(legacyRoot))) {
    throw new Error(`${mode} mode needs an absolute --legacy-checkout or LEGACY_CHECKOUT\n${usage}`)
  }
  if (!Number.isInteger(workers) || workers < 1) throw new Error(usage)
  if (writeFixture && (mode !== 'legacy' || chunks !== 'all')) {
    throw new Error('--write-fixture requires --mode legacy and --chunks all')
  }
  return {
    mode,
    ...(mode === 'check' ? {} : { legacyRoot: resolve(legacyRoot!) }),
    chunks,
    workers,
    writeFixture,
    ...(report ? { report } : {}),
  }
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

export function enumerationDigest(space: readonly PairSpace[]) {
  const hash = createHash('sha256')
  for (const pair of space) {
    for (const answers of pair.answerSets) {
      hash.update(answerKey(answers))
      hash.update('\n')
    }
  }
  return hash.digest('hex')
}

function sameSpace(left: readonly PairSpace[], right: readonly PairSpace[]) {
  return left.length === right.length && enumerationDigest(left) === enumerationDigest(right)
}

async function runWorkers(
  options: Options,
  chunkIds: readonly string[],
  catalog: ExhaustiveFixture['catalog'] | undefined,
  onResult: (result: ChunkResult, done: number) => void,
) {
  const workerPath = fileURLToPath(new URL('./worker.ts', import.meta.url))
  const queue = [...chunkIds]
  let done = 0
  const runOne = () => new Promise<void>((resolveWorker, rejectWorker) => {
    const child = fork(workerPath, [], {
      execArgv: ['--import', 'tsx'],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    const next = () => {
      const id = queue.shift()
      if (id === undefined) child.send({ type: 'exit' })
      else child.send({ type: 'chunk', id })
    }
    child.on('message', (message: { type: string; result?: ChunkResult; message?: string }) => {
      if (message.type === 'ready') next()
      else if (message.type === 'result') {
        done += 1
        onResult(message.result!, done)
        next()
      } else if (message.type === 'error') {
        rejectWorker(new Error(message.message))
      }
    })
    child.on('exit', (code) => (
      code === 0 ? resolveWorker() : rejectWorker(new Error(`worker exited with ${code}`))
    ))
    child.send({
      type: 'init',
      mode: options.mode,
      chunkSize: defaultChunkSize,
      ...(options.legacyRoot ? { legacyRoot: options.legacyRoot } : {}),
      ...(catalog ? { catalog } : {}),
    })
  })
  await Promise.all(Array.from({ length: Math.min(options.workers, chunkIds.length) }, runOne))
}

export async function main(argv: readonly string[]) {
  const options = parseArguments(argv, process.env)
  const started = Date.now()
  const space = enumerateNewSpace()
  const plan = buildChunkPlan(space)
  const exclusions = newExclusionSpace()
  const fixture = existsSync(exhaustiveFixturePaths.digests) ? readExhaustiveFixture() : undefined

  let legacySourceHashes: Readonly<Record<string, string>> | undefined
  let catalog: ExhaustiveFixture['catalog'] | undefined = fixture?.catalog
  if (options.legacyRoot) {
    legacySourceHashes = verifyLegacyCheckout(options.legacyRoot)
    const oracle = await loadLegacyOracle(options.legacyRoot, { verify: false })
    const legacySpace = enumerateLegacySpace(oracle)
    if (!sameSpace(space, legacySpace)) throw new Error('legacy and new answer spaces differ')
    const legacyExclusions = legacyExclusionSpace(oracle)
    if (JSON.stringify(legacyExclusions) !== JSON.stringify(exclusions)) {
      throw new Error('legacy and new exclusion spaces differ')
    }
    catalog = serializeCatalogTable(legacyCatalogTable(oracle))
    if (fixture && JSON.stringify(fixture.catalog) !== JSON.stringify(catalog)) {
      throw new Error('committed catalog table differs from the legacy enricher')
    }
  } else if (!fixture) {
    throw new Error(`check mode needs the committed fixture ${exhaustiveFixturePaths.digests}`)
  }
  if (fixture && fixture.space.enumerationSha256 !== enumerationDigest(space)) {
    throw new Error('the new answer space differs from the frozen legacy enumeration')
  }

  const chunkIds = options.chunks === 'all'
    ? plan.map(({ id }) => id)
    : options.chunks === 'sample'
      ? sampleChunkIds(plan)
      : options.chunks.split(',')
  const known = new Set(plan.map(({ id }) => id))
  for (const id of chunkIds) if (!known.has(id)) throw new Error(`unknown chunk ${id}`)

  const results = new Map<string, ChunkResult>()
  const expected = new Map(fixture?.chunks.map((chunk) => [chunk.id, chunk]) ?? [])
  let lastLog = 0
  await runWorkers(options, chunkIds, catalog, (result, done) => {
    results.set(result.id, result)
    const now = Date.now()
    if (now - lastLog > 30_000 || done === chunkIds.length) {
      lastLog = now
      const mismatches = [...results.values()].reduce((total, entry) => total + entry.mismatches, 0)
      process.stderr.write(`[exhaustive ${options.mode}] ${done}/${chunkIds.length} chunks, `
        + `${mismatches} mismatches, ${Math.round((now - started) / 1000)}s\n`)
    }
  })

  if (
    options.legacyRoot
      && JSON.stringify(verifyLegacyCheckout(options.legacyRoot)) !== JSON.stringify(legacySourceHashes)
  ) throw new Error('legacy checkout changed during the run')

  const ordered = chunkIds.map((id) => results.get(id)!)
  const sum = (pick: (result: ChunkResult) => number) => ordered.reduce((total, entry) => total + pick(entry), 0)
  // all256 re-derives the 64 legacy class lines, so their digest must equal the frozen one
  const digestMismatches = ordered.flatMap((result) => {
    const frozen = expected.get(result.id)
    if (!frozen) return options.mode === 'check' ? [{ id: result.id, reason: 'not in fixture' }] : []
    const problems = [
      frozen.sha256 === result.sha256 ? '' : 'sha256',
      options.mode === 'all256' || frozen.orderSha256 === result.orderSha256 ? '' : 'orderSha256',
      options.mode === 'all256' || frozen.pairs === result.pairs ? '' : 'pairs',
      options.mode === 'all256' || frozen.orderPairs === result.orderPairs ? '' : 'orderPairs',
    ].filter(Boolean)
    return problems.length ? [{ id: result.id, reason: problems.join(',') }] : []
  })
  const statsTotals = options.mode === 'legacy'
    ? {
        lowConfidence: sum((result) => result.stats!.lowConfidence),
        blockedLead: sum((result) => result.stats!.blockedLead),
        noPrimary: sum((result) => result.stats!.noPrimary),
        floatGap: sum((result) => result.stats!.floatGap),
        floatGapQuirk: sum((result) => result.stats!.floatGapQuirk),
      }
    : null
  const examples: (MismatchExample & { chunk: string })[] = ordered
    .flatMap((result) => result.examples.map((example) => ({ chunk: result.id, ...example })))
    .slice(0, 20)
  const summary = {
    mode: options.mode,
    projection: projectionVersion,
    legacy: options.legacyRoot
      ? { ...legacyBaseline, checkout: options.legacyRoot, sourceHashes: legacySourceHashes }
      : null,
    chunks: ordered.length,
    allChunks: ordered.length === plan.length,
    answerSets: sum((result) => result.answerSets),
    pairs: sum((result) => result.pairs),
    orderPairs: sum((result) => result.orderPairs),
    compared: sum((result) => result.compared),
    mismatches: sum((result) => result.mismatches),
    literalSampleRate: options.mode === 'all256' ? literalSampleRate : null,
    literalSamples: sum((result) => result.literalSamples),
    literalSampleMismatches: sum((result) => result.literalSampleMismatches),
    digestMismatches,
    fixtureChunksVerified: fixture ? ordered.length - digestMismatches.length : 0,
    stats: statsTotals,
    examples,
    seconds: Math.round((Date.now() - started) / 1000),
    workers: options.workers,
  }

  if (options.writeFixture) {
    if (summary.mismatches !== 0) throw new Error('refusing to freeze digests while mismatches exist')
    const digests: ExhaustiveFixture = {
      schemaVersion: 1,
      projection: projectionVersion,
      legacy: { ...legacyBaseline, sourceHashes: legacySourceHashes! },
      chunkSize: defaultChunkSize,
      space: {
        answerSets: summary.answerSets,
        pairs: summary.pairs,
        orderPairs: summary.orderPairs,
        exclusionClasses: exclusions.classes,
        enumerationSha256: enumerationDigest(space),
        orderVariantCount: space.reduce((total, pair) => (
          total + pair.answerSets.reduce((count, answers) => count + orderVariants(answers).length, 0)
        ), 0),
      },
      catalogSha256: sha256(JSON.stringify(catalog)),
      catalog: catalog!,
      chunks: ordered.map((result) => ({
        id: result.id,
        answerSets: result.answerSets,
        pairs: result.pairs,
        orderPairs: result.orderPairs,
        sha256: result.sha256,
        orderSha256: result.orderSha256,
      })),
    }
    mkdirSync(dirname(exhaustiveFixturePaths.digests), { recursive: true })
    writeFileSync(exhaustiveFixturePaths.digests, `${JSON.stringify(digests, null, 2)}\n`)
  }
  if (options.report) {
    mkdirSync(dirname(options.report), { recursive: true })
    writeFileSync(options.report, `${JSON.stringify({ ...summary, results: ordered }, null, 2)}\n`)
  }
  const { examples: shown, ...printable } = summary
  process.stdout.write(`${JSON.stringify({ ...printable, examples: shown.slice(0, 3) }, null, 2)}\n`)
  const failed = summary.mismatches > 0
    || summary.literalSampleMismatches > 0
    || (fixture !== undefined && !options.writeFixture && digestMismatches.length > 0)
  if (failed) process.exitCode = 1
  return summary
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}

