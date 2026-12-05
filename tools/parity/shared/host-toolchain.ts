import { isAbsolute, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { trustedTools } from './authoring.js'
import type { ExtractorTools } from './contracts.js'

/**
 * Host toolchain adapter for the accepted fixture-authoring transaction.
 *
 * `authoring.ts` (and every `extract.ts`) is hashed into the accepted question,
 * persistence, style, and scoring fixture manifests, so it stays byte-identical.
 * Its macOS defaults are replaced at run time instead: the commit, tree,
 * clean-status, remote, lockfile, dependency-tree, patch, and Node/npm version
 * checks inside the transaction are untouched.
 */
export const linuxNetworkSandboxPath = fileURLToPath(
  new URL('./linux-network-sandbox.sh', import.meta.url),
)

export interface HostToolchainOptions {
  readonly platform?: NodeJS.Platform
  readonly environment?: Readonly<Record<string, string | undefined>>
  readonly executablePath?: string
  readonly node?: string
  readonly npmCli?: string
}

export function resolveHostToolchain(options: HostToolchainOptions = {}): ExtractorTools {
  const platform = options.platform ?? process.platform
  const environment = options.environment ?? process.env
  const explicitNode = options.node ?? environment.RAMEN_PARITY_NODE
  const explicitNpmCli = options.npmCli ?? environment.RAMEN_PARITY_NPM_CLI
  if (platform === 'darwin' && !explicitNode && !explicitNpmCli) {
    return { ...trustedTools }
  }
  const node = explicitNode || options.executablePath || process.execPath
  const npmCli = explicitNpmCli
    || resolve(dirname(node), '../lib/node_modules/npm/bin/npm-cli.js')
  const tools = {
    git: '/usr/bin/git',
    node,
    npmCli,
    sandboxExec: platform === 'darwin' ? '/usr/bin/sandbox-exec' : linuxNetworkSandboxPath,
  }
  for (const path of Object.values(tools)) {
    if (!isAbsolute(path)) throw new Error('host extractor tools must be absolute paths')
  }
  return tools
}

/** Makes `tools` the shared trusted toolchain that authoring defaults to. */
export function installHostToolchain(tools: ExtractorTools) {
  Object.assign(trustedTools, tools)
  return { ...trustedTools }
}
