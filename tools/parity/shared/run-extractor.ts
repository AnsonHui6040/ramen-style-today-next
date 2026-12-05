import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { sanitizeExternalError } from './authoring.js'
import { installHostToolchain, resolveHostToolchain } from './host-toolchain.js'

const extractors = {
  questions: () => import('../questions/extract.js'),
  persistence: () => import('../persistence/extract.js'),
  scoring: () => import('../scoring/extract.js'),
  styles: () => import('../styles/extract.js'),
} as const

export type HostExtractorName = keyof typeof extractors

const usage = [
  'usage: tsx tools/parity/shared/run-extractor.ts <questions|persistence|scoring|styles>',
  '[--node <absolute path>] [--npm-cli <absolute path>] -- <extractor arguments>',
].join(' ')

export function parseRunExtractorArguments(argv: readonly string[]) {
  const [name, ...rest] = argv
  if (!name || !Object.hasOwn(extractors, name)) throw new Error(usage)
  let node: string | undefined
  let npmCli: string | undefined
  let index = 0
  for (; index < rest.length; index += 1) {
    const argument = rest[index]!
    if (argument === '--') {
      index += 1
      break
    }
    const value = rest[index + 1]
    if (!value || !isAbsolute(value)) throw new Error(usage)
    if (argument === '--node' && node === undefined) node = value
    else if (argument === '--npm-cli' && npmCli === undefined) npmCli = value
    else throw new Error(usage)
    index += 1
  }
  return {
    name: name as HostExtractorName,
    ...(node ? { node } : {}),
    ...(npmCli ? { npmCli } : {}),
    extractorArguments: rest.slice(index),
  }
}

export async function main(argv: readonly string[]) {
  const parsed = parseRunExtractorArguments(argv)
  const tools = installHostToolchain(resolveHostToolchain({
    ...(parsed.node ? { node: parsed.node } : {}),
    ...(parsed.npmCli ? { npmCli: parsed.npmCli } : {}),
  }))
  process.stderr.write(`${JSON.stringify({ platform: process.platform, tools })}\n`)
  const extractor = await extractors[parsed.name]()
  return extractor.main(parsed.extractorArguments)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    process.stderr.write(`${sanitizeExternalError(error, 300)}\n`)
    process.exitCode = 1
  })
}
