import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { formatDiagnostic, hasErrors, type ShopDiagnostic } from './diagnostics.js'
import { sha256 } from './legacy-import.js'
import { buildShopData, repositoryRoot, shopDataPaths } from './pipeline.js'

function printDiagnostics(diagnostics: readonly ShopDiagnostic[]) {
  for (const diagnostic of diagnostics) {
    const line = formatDiagnostic(diagnostic)
    if (diagnostic.severity === 'error') console.error(line)
    else console.warn(line)
  }
  const errors = diagnostics.filter(({ severity }) => severity === 'error').length
  console.log(`${errors} error(s), ${diagnostics.length - errors} warning(s)`)
}

export function compareWithDirectory(files: ReadonlyMap<string, string>, directory: string) {
  const problems: string[] = []
  const existing = existsSync(directory)
    ? readdirSync(directory).filter((file) => file.endsWith('.json'))
    : []
  for (const [name, content] of files) {
    const path = join(directory, name)
    if (!existsSync(path)) problems.push(`${name} is missing`)
    else if (readFileSync(path, 'utf8') !== content) problems.push(`${name} differs`)
  }
  for (const name of existing) {
    if (!files.has(name)) problems.push(`${name} is not produced by the workbooks`)
  }
  return problems
}

function build(root: string) {
  const result = buildShopData(root)
  printDiagnostics(result.diagnostics)
  if (hasErrors(result.diagnostics)) return 1
  const output = join(root, shopDataPaths.generatedDir)
  mkdirSync(output, { recursive: true })
  for (const file of readdirSync(output)) {
    if (file.endsWith('.json') && !result.files.has(file)) rmSync(join(output, file))
  }
  for (const [name, content] of result.files) writeFileSync(join(output, name), content, 'utf8')
  console.log(`wrote ${result.files.size} files to ${shopDataPaths.generatedDir}`)
  return 0
}

function check(root: string) {
  const result = buildShopData(root)
  printDiagnostics(result.diagnostics)
  const drift = compareWithDirectory(result.files, join(root, shopDataPaths.generatedDir))
  for (const problem of drift) console.error(`ERROR GENERATED_OUTPUT_STALE ${shopDataPaths.generatedDir}: ${problem}; run npm run shops:build`)
  const shops = result.regions.reduce((sum, region) => sum + (region.model?.shops.length ?? 0), 0)
  console.log(`checked ${result.regions.length} workbooks, ${shops} published shops, ${result.files.size} generated files`)
  return hasErrors(result.diagnostics) || drift.length ? 1 : 0
}

function parity(root: string, legacyDir: string | undefined) {
  const result = buildShopData(root)
  if (hasErrors(result.diagnostics)) {
    printDiagnostics(result.diagnostics)
    return 1
  }
  const baseline = JSON.parse(readFileSync(join(root, shopDataPaths.legacyBaseline), 'utf8')) as {
    repository: string
    commit: string
    path: string
    files: Record<string, string>
  }
  const problems: string[] = []
  const expected = new Set(Object.keys(baseline.files))
  for (const name of expected) {
    const content = result.files.get(name)
    if (content === undefined) problems.push(`${name} is not generated`)
    else if (sha256(content) !== baseline.files[name]) problems.push(`${name} sha256 differs from the legacy baseline`)
  }
  for (const name of result.files.keys()) {
    if (!expected.has(name)) problems.push(`${name} has no legacy counterpart`)
  }
  if (legacyDir) {
    for (const problem of compareWithDirectory(result.files, legacyDir)) problems.push(`direct comparison: ${problem}`)
  }
  for (const problem of problems) console.error(`ERROR LEGACY_PARITY_MISMATCH ${problem}`)
  const identical = [...expected].filter((name) => {
    const content = result.files.get(name)
    return content !== undefined && sha256(content) === baseline.files[name]
  }).length
  console.log(`legacy parity (${baseline.repository}@${baseline.commit.slice(0, 7)} ${baseline.path}): ${identical}/${expected.size} files byte-identical${legacyDir ? ', direct byte comparison included' : ''}`)
  return problems.length ? 1 : 0
}

function main(argv: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { root: { type: 'string' }, 'legacy-dir': { type: 'string' } },
  })
  const root = resolve(values.root ?? repositoryRoot)
  switch (positionals[0]) {
    case 'build':
      return build(root)
    case 'check':
      return check(root)
    case 'parity':
      return parity(root, values['legacy-dir'] ? resolve(values['legacy-dir']) : undefined)
    default:
      console.error('usage: cli.ts build | check | parity [--legacy-dir <dir>]')
      return 2
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = main(process.argv.slice(2))
}
