import {
  csvRecordToCandidate,
  isFinderEventType,
  quizCatalog,
  validateQuizEvent,
  type AnswerEntry,
  type QuizCatalog,
  type QuizEvent,
  type QuizEventOf,
  type QuizResultSummary,
} from '@ramen-style/quiz-events'

// Turns uploaded v2 event CSV rows into quiz runs and finder activity.
// v1 (39-question) exports are archived and deliberately not converted.

export type IssueSeverity = 'error' | 'warning' | 'info'

export interface DataIssue {
  readonly code: string
  readonly severity: IssueSeverity
  readonly message: string
  readonly fileName?: string
  readonly rowNumber?: number
  readonly eventId?: string
  readonly quizRunId?: string
}

export interface FileSummary {
  readonly fileName: string
  readonly rows: number
  readonly accepted: number
  readonly rejected: number
}

export interface ParsedFile {
  readonly summary: FileSummary
  readonly events: readonly QuizEvent[]
  readonly issues: readonly DataIssue[]
}

const legacyColumns = ['eventType', 'quizRunId', 'answerDirection', 'questionStage', 'typeCode']

/** Validates CSV records (header-keyed rows) against the v2 contract and catalog. */
export function parseEventRecords(
  records: readonly Readonly<Record<string, string | undefined>>[],
  fileName: string,
  catalog: QuizCatalog = quizCatalog,
): ParsedFile {
  const events: QuizEvent[] = []
  const issues: DataIssue[] = []
  const first = records[0]
  if (first && !('event_type' in first) && legacyColumns.some((column) => column in first)) {
    issues.push({
      code: 'LEGACY_V1_EXPORT',
      severity: 'error',
      fileName,
      message: 'This looks like a v1 (39-question) export. v1 events are archived and are not converted to the v2 quiz.',
    })
    return { summary: { fileName, rows: records.length, accepted: 0, rejected: records.length }, events, issues }
  }
  records.forEach((record, index) => {
    const rowNumber = index + 2
    const converted = csvRecordToCandidate(record)
    if (!converted.ok) {
      issues.push({ code: converted.code, severity: 'error', fileName, rowNumber, message: converted.message })
      return
    }
    const result = validateQuizEvent(converted.candidate, { catalog })
    const eventId = typeof converted.candidate.eventId === 'string' ? converted.candidate.eventId : undefined
    for (const diagnostic of result.diagnostics) {
      issues.push({
        code: diagnostic.code,
        severity: diagnostic.severity,
        fileName,
        rowNumber,
        message: `${diagnostic.path || '/'}: ${diagnostic.message}`,
        ...(eventId ? { eventId } : {}),
      })
    }
    if (result.ok && result.event) events.push(result.event)
  })
  return {
    summary: { fileName, rows: records.length, accepted: events.length, rejected: records.length - events.length },
    events,
    issues,
  }
}

export interface QuizRun {
  readonly quizRunId: string
  readonly isTest: boolean
  readonly appVersion: string
  readonly locale: string
  readonly firstSeenAt: string
  readonly lastSeenAt: string
  readonly started: boolean
  readonly completedAt: string | null
  readonly answers: readonly AnswerEntry[]
  readonly result: QuizResultSummary | null
  readonly rating: number | null
  readonly eventCount: number
}

export interface FinderActivity {
  readonly eventId: string
  readonly eventType: 'finder_filter_changed' | 'finder_shop_selected' | 'finder_outbound_clicked'
  readonly createdAt: string
  readonly isTest: boolean
  readonly appVersion: string
  readonly quizRunId: string | null
  readonly regionCode: string
  readonly shopId: string | null
  readonly styleFilterId: string | null
  readonly resultCount: number | null
  readonly surface: string | null
  readonly linkKind: string | null
}

export interface AnalyticsDataset {
  readonly files: readonly FileSummary[]
  readonly runs: readonly QuizRun[]
  readonly finder: readonly FinderActivity[]
  readonly issues: readonly DataIssue[]
  readonly eventCount: number
}

function finderActivity(event: QuizEvent): FinderActivity {
  const payload = event.payload as unknown as Record<string, unknown>
  const text = (key: string) => (typeof payload[key] === 'string' ? payload[key] : null)
  return {
    eventId: event.eventId,
    eventType: event.eventType as FinderActivity['eventType'],
    createdAt: event.createdAt,
    isTest: event.isTest,
    appVersion: event.appVersion,
    quizRunId: event.quizRunId,
    regionCode: text('regionCode') ?? '',
    shopId: text('shopId'),
    styleFilterId: text('styleFilterId'),
    resultCount: typeof payload.resultCount === 'number' ? payload.resultCount : null,
    surface: text('surface'),
    linkKind: text('linkKind'),
  }
}

/**
 * Groups events into quiz runs. Only quiz events form runs: finder events
 * that carry a quizRunId link stay in `finder` and never create, complete or
 * otherwise alter a run (the v1 dashboard counted them as runs). Test traffic
 * is recognised only by the explicit isTest flag, never by guessing from
 * version or source strings (v1 flagged anything containing "k6").
 */
export function buildDataset(files: readonly ParsedFile[]): AnalyticsDataset {
  const issues: DataIssue[] = files.flatMap((file) => file.issues)
  const seen = new Set<string>()
  const unique: QuizEvent[] = []
  for (const file of files) {
    for (const event of file.events) {
      if (seen.has(event.eventId)) {
        issues.push({ code: 'DUPLICATE_EVENT', severity: 'info', fileName: file.summary.fileName, eventId: event.eventId, message: 'event already loaded; the copy is ignored' })
        continue
      }
      seen.add(event.eventId)
      unique.push(event)
    }
  }
  unique.sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))

  const grouped = new Map<string, QuizEvent[]>()
  const finder: FinderActivity[] = []
  for (const event of unique) {
    if (isFinderEventType(event.eventType)) {
      finder.push(finderActivity(event))
      continue
    }
    const runId = event.quizRunId!
    const list = grouped.get(runId) ?? []
    list.push(event)
    grouped.set(runId, list)
  }

  const runs: QuizRun[] = []
  for (const [quizRunId, events] of grouped) {
    const completions = events.filter((event): event is QuizEventOf<'quiz_completed'> => event.eventType === 'quiz_completed')
    const feedback = events.filter((event): event is QuizEventOf<'quiz_feedback_submitted'> => event.eventType === 'quiz_feedback_submitted')
    const completion = completions[0]
    if (completions.length > 1) {
      issues.push({ code: 'RUN_COMPLETED_TWICE', severity: 'warning', quizRunId, message: `${completions.length} quiz_completed events; the first one is used` })
    }
    if (feedback.length && !completion) {
      issues.push({ code: 'RUN_FEEDBACK_WITHOUT_RESULT', severity: 'warning', quizRunId, message: 'feedback was submitted for a run without quiz_completed' })
    }
    const testFlags = new Set(events.map(({ isTest }) => isTest))
    if (testFlags.size > 1) {
      issues.push({ code: 'RUN_MIXED_TEST_FLAG', severity: 'warning', quizRunId, message: 'some events of this run are marked isTest and some are not; the run is treated as test traffic' })
    }
    const anchor = completion ?? events[0]!
    runs.push({
      quizRunId,
      isTest: testFlags.has(true),
      appVersion: anchor.appVersion,
      locale: anchor.locale,
      firstSeenAt: events[0]!.createdAt,
      lastSeenAt: events.at(-1)!.createdAt,
      started: events.some(({ eventType }) => eventType === 'quiz_started'),
      completedAt: completion?.createdAt ?? null,
      answers: completion?.payload.answers ?? [],
      result: completion?.payload.result ?? null,
      rating: feedback.at(-1)?.payload.rating ?? null,
      eventCount: events.length,
    })
  }
  runs.sort((left, right) => (left.firstSeenAt < right.firstSeenAt ? -1 : left.firstSeenAt > right.firstSeenAt ? 1 : 0))
  return { files: files.map(({ summary }) => summary), runs, finder, issues, eventCount: unique.length }
}
