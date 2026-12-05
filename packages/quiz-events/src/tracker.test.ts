import { describe, expect, it, vi } from 'vitest'

import { sampleResult, chickenPaitanAnswers, sequentialId } from './testing/fixtures.js'
import { createTracker, normalizeEndpoint } from './tracker.js'
import { validateQuizEvent } from './validate.js'
import { quizCatalog } from './generated/catalog.js'

describe('createTracker', () => {
  it('is a no-op without an endpoint', async () => {
    const fetch = vi.fn()
    const tracker = createTracker({ appVersion: '0.1.0', locale: 'zh-TW', fetch })
    expect(tracker.enabled).toBe(false)
    const runId = await tracker.startQuizRun()
    expect(runId).toMatch(/^[0-9a-f-]{36}$/)
    expect(await tracker.quizCompleted(runId, { answers: chickenPaitanAnswers, result: sampleResult })).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('posts valid v2 events without credentials or referrer', async () => {
    const bodies: unknown[] = []
    const fetch = vi.fn(async (_url: string, init: { body: string; credentials: string; referrerPolicy: string }) => {
      bodies.push(JSON.parse(init.body))
      expect(init.credentials).toBe('omit')
      expect(init.referrerPolicy).toBe('no-referrer')
      return { ok: true, status: 202 }
    })
    const tracker = createTracker({
      endpoint: 'http://127.0.0.1:8787/collect',
      appVersion: '0.1.0',
      locale: 'ja',
      fetch,
      randomId: sequentialId,
      now: () => new Date('2026-12-01T00:00:00Z'),
    })
    expect(tracker.enabled).toBe(true)
    const runId = await tracker.startQuizRun('retake')
    await tracker.quizCompleted(runId, { answers: chickenPaitanAnswers, result: sampleResult })
    await tracker.feedbackSubmitted(runId, 5)
    await tracker.finderOutboundClicked({ regionCode: 'taichung', shopId: 'tcg-central-yoshi-ramen', linkKind: 'map' }, runId)
    expect(fetch).toHaveBeenCalledTimes(4)
    expect(bodies.map((body) => (body as { eventType: string }).eventType)).toEqual([
      'quiz_started',
      'quiz_completed',
      'quiz_feedback_submitted',
      'finder_outbound_clicked',
    ])
    for (const body of bodies) {
      expect(validateQuizEvent(body, { catalog: quizCatalog }).diagnostics).toEqual([])
      expect((body as { quizRunId: string }).quizRunId).toBe(runId)
    }
  })

  it('reports invalid events instead of sending them', async () => {
    const fetch = vi.fn()
    const onError = vi.fn()
    const tracker = createTracker({ endpoint: 'https://collector.example/collect', appVersion: '0.1.0', locale: 'en', fetch, onError })
    const sent = await tracker.quizCompleted('6f1c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f', {
      answers: [{ questionId: 'form', optionIds: ['pizza'] }],
      result: sampleResult,
    })
    expect(sent).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ kind: 'invalid-event' }))
  })

  it('reports transport failures', async () => {
    const onError = vi.fn()
    const tracker = createTracker({
      endpoint: 'https://collector.example/collect',
      appVersion: '0.1.0',
      locale: 'en',
      fetch: async () => { throw new Error('offline') },
      onError,
    })
    expect(await tracker.feedbackSubmitted('6f1c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f', 3)).toBe(false)
    expect(onError).toHaveBeenCalledWith({ kind: 'transport', eventType: 'quiz_feedback_submitted', message: 'offline' })
  })
})

describe('normalizeEndpoint', () => {
  it('allows https and loopback http only', () => {
    expect(normalizeEndpoint(undefined)).toBeNull()
    expect(normalizeEndpoint('  ')).toBeNull()
    expect(normalizeEndpoint('https://example.com/collect')).toBe('https://example.com/collect')
    expect(normalizeEndpoint('http://localhost:8787/collect')).toBe('http://localhost:8787/collect')
    expect(() => normalizeEndpoint('http://example.com/collect')).toThrow(/https/)
    expect(() => normalizeEndpoint('not a url')).toThrow(/invalid/)
  })
})
