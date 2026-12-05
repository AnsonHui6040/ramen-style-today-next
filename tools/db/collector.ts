import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'

import { databaseStats, ingestEvents } from './database.js'

// LOCAL-ONLY event collector for testing the v2 tracker end to end. It binds
// to 127.0.0.1 and cannot be configured to listen on another interface. It is
// not a production service: a hosted collector will replace it.

export const COLLECTOR_HOST = '127.0.0.1'
export const COLLECTOR_PATH = '/collect'
export const MAX_BODY_BYTES = 256 * 1024
export const MAX_BATCH_EVENTS = 100

export interface CollectorOptions {
  /** Extra browser origins allowed by CORS besides http://localhost:* and http://127.0.0.1:*. */
  readonly allowedOrigins?: readonly string[]
  readonly now?: () => Date
}

const loopbackOrigin = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = body === undefined ? '' : JSON.stringify(body)
  response.writeHead(status, {
    ...headers,
    ...(text ? { 'content-type': 'application/json; charset=utf-8' } : {}),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(text)
}

function readBody(request: IncomingMessage): Promise<Buffer | 'too-large'> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let tooLarge = false
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) tooLarge = true
      else chunks.push(chunk)
    })
    request.on('end', () => resolveBody(tooLarge ? 'too-large' : Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

export function createCollector(db: DatabaseSync, options: CollectorOptions = {}): Server {
  const allowed = new Set(options.allowedOrigins ?? [])
  const now = options.now ?? (() => new Date())

  return createServer(async (request, response) => {
    const origin = request.headers.origin
    const cors: Record<string, string> = origin && (loopbackOrigin.test(origin) || allowed.has(origin))
      ? { 'access-control-allow-origin': origin, vary: 'Origin' }
      : {}
    const url = new URL(request.url ?? '/', `http://${COLLECTOR_HOST}`)
    try {
      if (url.pathname === '/health' && request.method === 'GET') {
        send(response, 200, { ok: true, ...databaseStats(db) }, cors)
        return
      }
      if (url.pathname !== COLLECTOR_PATH) {
        send(response, 404, { error: 'not found' }, cors)
        return
      }
      if (request.method === 'OPTIONS') {
        send(response, origin && !cors['access-control-allow-origin'] ? 403 : 204, undefined, {
          ...cors,
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '600',
        })
        return
      }
      if (request.method !== 'POST') {
        send(response, 405, { error: 'use POST' }, { ...cors, allow: 'POST, OPTIONS' })
        return
      }
      if (origin && !cors['access-control-allow-origin']) {
        send(response, 403, { error: `origin ${origin} is not allowed` })
        return
      }
      if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
        send(response, 415, { error: 'content-type must be application/json' }, cors)
        return
      }
      const body = await readBody(request)
      if (body === 'too-large') {
        send(response, 413, { error: `body exceeds ${MAX_BODY_BYTES} bytes` }, cors)
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(body.toString('utf8'))
      } catch {
        send(response, 400, { error: 'body is not valid JSON' }, cors)
        return
      }
      const candidates = Array.isArray(parsed) ? parsed : [parsed]
      if (candidates.length === 0 || candidates.length > MAX_BATCH_EVENTS) {
        send(response, 400, { error: `send between 1 and ${MAX_BATCH_EVENTS} events` }, cors)
        return
      }
      const result = ingestEvents(db, candidates, 'collector', now().toISOString())
      const status = result.rejected.length === candidates.length ? 400 : 202
      send(response, status, result, cors)
    } catch (error) {
      send(response, 500, { error: error instanceof Error ? error.message : 'internal error' }, cors)
    }
  })
}

/** Starts the collector on 127.0.0.1. Port 0 picks a free port. */
export function listenCollector(server: Server, port: number): Promise<AddressInfo> {
  return new Promise((resolveAddress, reject) => {
    server.once('error', reject)
    server.listen({ host: COLLECTOR_HOST, port }, () => {
      server.off('error', reject)
      resolveAddress(server.address() as AddressInfo)
    })
  })
}
