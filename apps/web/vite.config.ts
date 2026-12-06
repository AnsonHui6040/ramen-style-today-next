import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

import { assertFinderRegionData } from './src/finder/finder-data.js'

function readFinderData(file: string): unknown {
  return JSON.parse(readFileSync(
    resolve(import.meta.dirname, 'public/ramen-map/data', file),
    'utf8',
  ))
}

// Build-time gate ported from the legacy vite config: the published shop data must validate.
function validateFinderData() {
  const profiles = readFinderData('type-profiles.json')
  const codes = Array.isArray(profiles)
    ? profiles.flatMap((profile: unknown) => (
        typeof profile === 'object' && profile !== null && 'code' in profile
          && typeof profile.code === 'string' ? [profile.code] : []
      ))
    : []
  assertFinderRegionData(readFinderData('taichung.json'), codes)
}

const isGitHubPages = process.env.GITHUB_PAGES === 'true'
const base = isGitHubPages ? '/ramen-style-today-next/' : '/'

export default defineConfig({
  base,
  plugins: [
    {
      name: 'validate-ramen-map-data',
      buildStart: validateFinderData,
    },
    react(),
    {
      name: 'prepare-sites-worker',
      closeBundle() {
        const clientDirectory = resolve(import.meta.dirname, 'dist/client')
        for (const route of ['questionnaire', 'results', 'finder']) {
          const routeDirectory = resolve(clientDirectory, route)
          mkdirSync(routeDirectory, { recursive: true })
          copyFileSync(
            resolve(clientDirectory, 'index.html'),
            resolve(routeDirectory, 'index.html'),
          )
        }
        if (isGitHubPages) {
          copyFileSync(
            resolve(clientDirectory, 'index.html'),
            resolve(clientDirectory, '404.html'),
          )
        }
        const serverDirectory = resolve(import.meta.dirname, 'dist/server')
        mkdirSync(serverDirectory, { recursive: true })
        copyFileSync(
          resolve(import.meta.dirname, 'sites-worker.js'),
          resolve(serverDirectory, 'index.js'),
        )
      },
    },
  ],
  build: { outDir: 'dist/client' },
  server: { port: 4173 },
  preview: { port: 4173 },
})
