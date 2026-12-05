import { spawnSync } from 'node:child_process'
import { accessSync, constants } from 'node:fs'

import { afterEach, expect, test } from 'vitest'

import { trustedTools } from './authoring.js'
import {
  installHostToolchain,
  linuxNetworkSandboxPath,
  resolveHostToolchain,
} from './host-toolchain.js'
import { parseRunExtractorArguments } from './run-extractor.js'

const original = { ...trustedTools }
const profile = '(version 1)(allow default)(deny network*)'

afterEach(() => {
  Object.assign(trustedTools, original)
})

test('resolves a Linux toolchain without user-specific paths', () => {
  expect(resolveHostToolchain({
    platform: 'linux',
    environment: {},
    executablePath: '/opt/node-24/bin/node',
  })).toEqual({
    git: '/usr/bin/git',
    node: '/opt/node-24/bin/node',
    npmCli: '/opt/node-24/lib/node_modules/npm/bin/npm-cli.js',
    sandboxExec: linuxNetworkSandboxPath,
  })
  expect(resolveHostToolchain({
    platform: 'linux',
    environment: { RAMEN_PARITY_NODE: '/srv/node', RAMEN_PARITY_NPM_CLI: '/srv/npm-cli.js' },
  })).toMatchObject({ node: '/srv/node', npmCli: '/srv/npm-cli.js' })
  expect(() => resolveHostToolchain({ platform: 'linux', environment: {}, node: 'node' }))
    .toThrow('host extractor tools must be absolute paths')
})

test('keeps the accepted macOS toolchain unless a Node toolchain is named', () => {
  expect(resolveHostToolchain({ platform: 'darwin', environment: {} })).toEqual(original)
  expect(resolveHostToolchain({
    platform: 'darwin',
    environment: {},
    node: '/opt/homebrew/bin/node',
  })).toEqual({
    git: '/usr/bin/git',
    node: '/opt/homebrew/bin/node',
    npmCli: '/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js',
    sandboxExec: '/usr/bin/sandbox-exec',
  })
})

test('installs the host toolchain as the shared trusted toolchain', () => {
  const tools = { git: '/g', node: '/n', npmCli: '/c', sandboxExec: '/s' }
  expect(installHostToolchain(tools)).toEqual(tools)
  expect({ ...trustedTools }).toEqual(tools)
})

test('the Linux launcher accepts only the exact deny-network profile', () => {
  accessSync(linuxNetworkSandboxPath, constants.X_OK)
  for (const args of [[], ['-p', profile], ['-p', '(version 1)(allow default)', '/bin/true'], ['/bin/true']]) {
    const result = spawnSync(linuxNetworkSandboxPath, args, { encoding: 'utf8' })
    expect(result.status).toBe(64)
  }
})

test.runIf(process.platform === 'linux' && spawnSync('/usr/bin/unshare', ['--map-root-user', '--net', '--', '/bin/true']).status === 0)(
  'the Linux launcher runs commands without network interfaces beyond loopback',
  () => {
    const result = spawnSync(linuxNetworkSandboxPath, ['-p', profile, '/bin/cat', '/proc/net/dev'], {
      encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    const interfaces = result.stdout.split('\n').slice(2).filter(Boolean)
      .map((line) => line.trim().split(':')[0])
    expect(interfaces).toEqual(['lo'])
  },
)

test('parses the host extractor command line', () => {
  expect(parseRunExtractorArguments(['scoring', '--node', '/n', '--', '--legacy-checkout', '/l']))
    .toEqual({ name: 'scoring', node: '/n', extractorArguments: ['--legacy-checkout', '/l'] })
  expect(parseRunExtractorArguments(['questions', '--', '--legacy', '/l', '--verify-only']))
    .toEqual({ name: 'questions', extractorArguments: ['--legacy', '/l', '--verify-only'] })
  for (const argv of [[], ['eligibility'], ['scoring', '--node', 'node'], ['scoring', '--bogus', '/x']]) {
    expect(() => parseRunExtractorArguments(argv)).toThrow(/usage/)
  }
})
