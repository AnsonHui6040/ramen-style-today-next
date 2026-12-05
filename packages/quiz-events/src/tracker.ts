import { createEvent, createQuizRunId, randomEventId, type EventContext } from './build.js'
import type {
  EventPayloads,
  EventType,
  FinderFilterChangedPayload,
  FinderOutboundClickedPayload,
  FinderShopSelectedPayload,
  QuizCompletedPayload,
  QuizFeedbackSubmittedPayload,
  QuizStartedPayload,
} from './contract.js'
import { quizCatalog } from './generated/catalog.js'
import { validateQuizEvent, type EventDiagnostic } from './validate.js'

type FetchLike = (
  input: string,
  init: {
    method: 'POST'
    headers: Record<string, string>
    body: string
    keepalive: boolean
    credentials: 'omit'
    referrerPolicy: 'no-referrer'
  },
) => Promise<{ ok: boolean; status: number }>

export interface TrackerOptions extends EventContext {
  /** Collector URL. Empty or missing means the tracker does nothing. */
  readonly endpoint?: string | null
  readonly fetch?: FetchLike
  readonly onError?: (error: TrackerError) => void
}

export type TrackerError =
  | { readonly kind: 'invalid-event'; readonly eventType: EventType; readonly diagnostics: readonly EventDiagnostic[] }
  | { readonly kind: 'transport'; readonly eventType: EventType; readonly status?: number; readonly message: string }

export interface Tracker {
  /** False when no endpoint is configured; every call is then a no-op. */
  readonly enabled: boolean
  /** Starts a quiz attempt and returns its random run ID. */
  startQuizRun(entry?: QuizStartedPayload['entry']): Promise<string>
  quizCompleted(quizRunId: string, payload: QuizCompletedPayload): Promise<boolean>
  feedbackSubmitted(quizRunId: string, rating: QuizFeedbackSubmittedPayload['rating']): Promise<boolean>
  finderFilterChanged(payload: FinderFilterChangedPayload, quizRunId?: string | null): Promise<boolean>
  finderShopSelected(payload: FinderShopSelectedPayload, quizRunId?: string | null): Promise<boolean>
  finderOutboundClicked(payload: FinderOutboundClickedPayload, quizRunId?: string | null): Promise<boolean>
}

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Accepts https collectors and plain http only on loopback (the local test collector). */
export function normalizeEndpoint(endpoint: string | null | undefined): string | null {
  const trimmed = endpoint?.trim() ?? ''
  if (!trimmed) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new Error(`invalid analytics endpoint: ${trimmed}`)
  }
  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.has(url.hostname))) {
    return url.href
  }
  throw new Error('analytics endpoint must use https (http is allowed only for loopback)')
}

export function createTracker(options: TrackerOptions): Tracker {
  const endpoint = normalizeEndpoint(options.endpoint)
  const randomId = options.randomId ?? randomEventId
  const context: EventContext = {
    ...options,
    randomId,
    questionnaireVersion: options.questionnaireVersion ?? quizCatalog.questionnaireVersion,
    resultVersion: options.resultVersion ?? quizCatalog.resultVersion,
  }
  const transport = options.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined)

  async function send<Type extends EventType>(
    eventType: Type,
    payload: EventPayloads[Type],
    quizRunId: string | null,
  ): Promise<boolean> {
    if (!endpoint || !transport) return false
    const event = createEvent(eventType, payload, quizRunId as never, context)
    const validation = validateQuizEvent(event, { catalog: quizCatalog })
    if (!validation.ok) {
      options.onError?.({ kind: 'invalid-event', eventType, diagnostics: validation.diagnostics })
      return false
    }
    try {
      const response = await transport(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) {
        options.onError?.({ kind: 'transport', eventType, status: response.status, message: `collector responded ${response.status}` })
      }
      return response.ok
    } catch (error) {
      options.onError?.({
        kind: 'transport',
        eventType,
        message: error instanceof Error ? error.message : String(error),
      })
      return false
    }
  }

  return {
    enabled: endpoint !== null,
    async startQuizRun(entry = 'home') {
      const quizRunId = createQuizRunId(randomId)
      await send('quiz_started', { entry }, quizRunId)
      return quizRunId
    },
    quizCompleted: (quizRunId, payload) => send('quiz_completed', payload, quizRunId),
    feedbackSubmitted: (quizRunId, rating) => send('quiz_feedback_submitted', { rating }, quizRunId),
    finderFilterChanged: (payload, quizRunId = null) => send('finder_filter_changed', payload, quizRunId),
    finderShopSelected: (payload, quizRunId = null) => send('finder_shop_selected', payload, quizRunId),
    finderOutboundClicked: (payload, quizRunId = null) => send('finder_outbound_clicked', payload, quizRunId),
  }
}
