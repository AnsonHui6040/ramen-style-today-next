import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { createCollector, COLLECTOR_HOST, COLLECTOR_PATH, listenCollector } from './collector.js'
import {
  databaseStats,
  defaultDatabasePath,
  exportEventsCsv,
  ingestEvents,
  initDatabase,
  loadShops,
  openDatabase,
  readEventFile,
  repositoryRoot,
} from './database.js'

const usage = `usage: tsx tools/db/cli.ts <command> [--db <path>]
  init                       create tables, views and reference catalogs
  load-shops [--dir <dir>]   load data/shops/generated into regions and shops
  ingest <file>...           append events from .json, .jsonl or event CSV files
  export-csv [--out <file>] [--exclude-test]
                             write the event CSV the analytics dashboard reads
  collector [--port 8787] [--allow-origin <origin>]
                             LOCAL-ONLY HTTP collector on 127.0.0.1 (POST ${COLLECTOR_PATH})
  stats                      print row counts`

async function main(argv: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      db: { type: 'string' },
      dir: { type: 'string' },
      out: { type: 'string' },
      port: { type: 'string' },
      'allow-origin': { type: 'string', multiple: true },
      'exclude-test': { type: 'boolean' },
    },
  })
  const [command, ...files] = positionals
  const path = values.db ? resolve(values.db) : defaultDatabasePath
  if (!command || !['init', 'load-shops', 'ingest', 'export-csv', 'collector', 'stats'].includes(command)) {
    console.error(usage)
    return 2
  }
  const db = openDatabase(path)
  initDatabase(db)
  const where = relative(repositoryRoot, path) || path
  switch (command) {
    case 'init':
      console.log(`initialised ${where}`)
      return 0
    case 'load-shops': {
      const loaded = loadShops(db, values.dir ? resolve(values.dir) : undefined)
      console.log(`loaded ${loaded.regions} regions and ${loaded.shops} shops into ${where}`)
      return 0
    }
    case 'ingest': {
      if (files.length === 0) {
        console.error('ingest needs at least one file')
        return 2
      }
      let failed = false
      for (const file of files) {
        const result = ingestEvents(db, readEventFile(resolve(file)), 'file')
        console.log(`${file}: ${result.accepted} accepted, ${result.duplicates} duplicate(s), ${result.rejected.length} rejected`)
        for (const rejection of result.rejected.slice(0, 20)) {
          console.error(`  #${rejection.index}${rejection.eventId ? ` ${rejection.eventId}` : ''}: ${rejection.codes.join(', ')}`)
        }
        failed ||= result.rejected.length > 0
      }
      return failed ? 1 : 0
    }
    case 'export-csv': {
      const csv = exportEventsCsv(db, { includeTest: !values['exclude-test'] })
      const out = resolve(values.out ?? resolve(dirname(path), 'events.csv'))
      mkdirSync(dirname(out), { recursive: true })
      writeFileSync(out, csv, 'utf8')
      console.log(`wrote ${csv.split('\r\n').length - 2} event(s) to ${relative(repositoryRoot, out) || out}`)
      return 0
    }
    case 'stats':
      console.log(JSON.stringify(databaseStats(db), null, 2))
      return 0
    case 'collector': {
      const port = Number(values.port ?? 8787)
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        console.error('--port must be 0–65535')
        return 2
      }
      const server = createCollector(db, { allowedOrigins: values['allow-origin'] ?? [] })
      const address = await listenCollector(server, port)
      console.log(`LOCAL-ONLY collector listening on http://${COLLECTOR_HOST}:${address.port}${COLLECTOR_PATH} → ${where}`)
      console.log('Not for deployment. Press Ctrl+C to stop.')
      await new Promise<void>((resolveStop) => {
        const stop = () => server.close(() => resolveStop())
        process.once('SIGINT', stop)
        process.once('SIGTERM', stop)
      })
      db.close()
      return 0
    }
  }
  return 2
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = await main(process.argv.slice(2))
}
