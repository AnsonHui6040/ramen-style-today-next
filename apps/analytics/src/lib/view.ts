import { indexCatalog, quizCatalog, type QuizCatalog } from '@ramen-style/quiz-events'

import type { AnalyticsDataset, DataIssue, FinderActivity, QuizRun } from './dataset.js'

export interface DashboardFilters {
  /** Test traffic (isTest) is excluded unless this is set. */
  readonly includeTest: boolean
  readonly appVersion: string
  readonly locale: string
  readonly styleId: string
  /** Inclusive YYYY-MM-DD bounds on the run's first event (UTC). */
  readonly dateFrom: string
  readonly dateTo: string
}

export const defaultFilters: DashboardFilters = {
  includeTest: false,
  appVersion: 'all',
  locale: 'all',
  styleId: 'all',
  dateFrom: '',
  dateTo: '',
}

export interface CountRow {
  readonly id: string
  readonly count: number
  /** count / denominator, 0–1. */
  readonly share: number
}

export interface QuestionBreakdown {
  readonly questionId: string
  readonly order: number
  readonly selection: 'single' | 'multiple'
  readonly answeredRuns: number
  readonly options: readonly CountRow[]
}

export interface Kpis {
  readonly runs: number
  readonly startedRuns: number
  readonly completedRuns: number
  readonly completionRate: number
  readonly feedbackRuns: number
  readonly feedbackRate: number
  readonly averageRating: number | null
  readonly averageConfidence: number | null
  readonly lowConfidenceRate: number
  readonly blockedRate: number
  readonly noEligibleRate: number
  readonly reorderedRate: number
  readonly excludedTestRuns: number
  readonly finderEvents: number
  readonly errorIssues: number
}

export interface VersionRow {
  readonly appVersion: string
  readonly runs: number
  readonly completedRuns: number
  readonly completionRate: number
  readonly feedbackRate: number
  readonly averageRating: number | null
}

export interface DailyRow {
  readonly date: string
  readonly runs: number
  readonly completedRuns: number
}

export interface ShopRow {
  readonly regionCode: string
  readonly shopId: string
  readonly selections: number
  readonly outboundClicks: number
}

export interface FinderSummary {
  readonly events: number
  readonly byType: readonly CountRow[]
  readonly linkedToQuizRun: number
  readonly regions: readonly CountRow[]
  readonly shops: readonly ShopRow[]
  readonly outboundByKind: readonly CountRow[]
}

export interface DashboardView {
  readonly kpis: Kpis
  readonly styles: readonly (CountRow & { readonly family: string })[]
  readonly families: readonly CountRow[]
  readonly intensities: readonly CountRow[]
  readonly coreTypes: readonly CountRow[]
  readonly questions: readonly QuestionBreakdown[]
  readonly confidence: readonly CountRow[]
  readonly exclusions: readonly CountRow[]
  readonly blockedStyles: readonly CountRow[]
  readonly ratings: readonly CountRow[]
  readonly versions: readonly VersionRow[]
  readonly daily: readonly DailyRow[]
  readonly finder: FinderSummary
  readonly issues: readonly CountRow[]
  readonly runs: readonly QuizRun[]
  readonly options: {
    readonly appVersions: readonly string[]
    readonly locales: readonly string[]
    readonly styleIds: readonly string[]
  }
}

export const NO_ELIGIBLE_STYLE = '(no eligible style)'

const ratio = (count: number, total: number) => (total > 0 ? count / total : 0)

function average(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function countRows(values: Iterable<string>, denominator: number, order?: readonly string[]): CountRow[] {
  const counts = new Map<string, number>(order?.map((id) => [id, 0]))
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  const rows = [...counts].map(([id, count]) => ({ id, count, share: ratio(count, denominator) }))
  return order ? rows : rows.sort((left, right) => right.count - left.count || (left.id < right.id ? -1 : 1))
}

const day = (timestamp: string) => timestamp.slice(0, 10)

function matches(run: QuizRun, filters: DashboardFilters) {
  if (!filters.includeTest && run.isTest) return false
  if (filters.appVersion !== 'all' && run.appVersion !== filters.appVersion) return false
  if (filters.locale !== 'all' && run.locale !== filters.locale) return false
  if (filters.styleId !== 'all' && (run.result?.primary?.styleId ?? NO_ELIGIBLE_STYLE) !== filters.styleId) return false
  if (filters.dateFrom && day(run.firstSeenAt) < filters.dateFrom) return false
  if (filters.dateTo && day(run.firstSeenAt) > filters.dateTo) return false
  return true
}

function finderMatches(activity: FinderActivity, filters: DashboardFilters) {
  if (!filters.includeTest && activity.isTest) return false
  if (filters.appVersion !== 'all' && activity.appVersion !== filters.appVersion) return false
  if (filters.dateFrom && day(activity.createdAt) < filters.dateFrom) return false
  if (filters.dateTo && day(activity.createdAt) > filters.dateTo) return false
  return true
}

/** True when the answers were not given in catalog order (the respondent went back). */
export function answeredOutOfOrder(run: QuizRun, catalog: QuizCatalog = quizCatalog) {
  const order = new Map(catalog.questions.map(({ id, order: position }) => [id, position]))
  return run.answers.some((answer, index) => index > 0
    && (order.get(answer.questionId) ?? 0) < (order.get(run.answers[index - 1]!.questionId) ?? 0))
}

const confidenceBuckets = ['0–39', '40–59', '60–79', '80–100', 'n/a']

function confidenceBucket(value: number | null | undefined) {
  if (value === null || value === undefined) return 'n/a'
  if (value < 40) return '0–39'
  if (value < 60) return '40–59'
  if (value < 80) return '60–79'
  return '80–100'
}

export function buildView(
  dataset: AnalyticsDataset,
  filters: DashboardFilters = defaultFilters,
  catalog: QuizCatalog = quizCatalog,
): DashboardView {
  const index = indexCatalog(catalog)
  const runs = dataset.runs.filter((run) => matches(run, filters))
  const completed = runs.filter((run) => run.result !== null)
  const withFeedback = completed.filter((run) => run.rating !== null)
  const primaries = completed.map((run) => run.result!.primary)
  const confidences = primaries.flatMap((primary) => (primary?.confidence == null ? [] : [primary.confidence]))
  const excludedTestRuns = filters.includeTest ? 0 : dataset.runs.filter((run) => run.isTest).length
  const finder = dataset.finder.filter((activity) => finderMatches(activity, filters))

  const styleIds = completed.map((run) => run.result!.primary?.styleId ?? NO_ELIGIBLE_STYLE)
  const styles = countRows(styleIds, completed.length).map((row) => ({
    ...row,
    family: index.styles.get(row.id)?.family ?? '',
  }))
  const families = countRows(styleIds.flatMap((id) => {
    const family = index.styles.get(id)?.family
    return family ? [family] : []
  }), completed.length, catalog.families)
  const intensities = countRows(primaries.flatMap((primary) => {
    const intensity = primary ? index.coreTypes.get(primary.coreTypeId)?.intensity : undefined
    return intensity ? [intensity] : []
  }), completed.length, catalog.intensities)
  const coreTypes = countRows(primaries.flatMap((primary) => (primary ? [primary.coreTypeId] : [])), completed.length).slice(0, 15)

  const questions = catalog.questions.map((question): QuestionBreakdown => {
    const answers = completed.flatMap((run) => run.answers.filter(({ questionId }) => questionId === question.id))
    return {
      questionId: question.id,
      order: question.order,
      selection: question.selection.type,
      answeredRuns: answers.length,
      options: countRows(answers.flatMap(({ optionIds }) => optionIds), answers.length, question.options.map(({ id }) => id)),
    }
  })

  const blocked = completed.filter((run) => run.result!.blocked.styleIds.length > 0)
  const exclusionAnswers = completed.flatMap((run) => run.answers.find(({ questionId }) => questionId === 'exclusions')?.optionIds ?? [])

  const versions = [...new Set(runs.map(({ appVersion }) => appVersion))].sort().map((appVersion): VersionRow => {
    const group = runs.filter((run) => run.appVersion === appVersion)
    const done = group.filter((run) => run.result !== null)
    const rated = done.filter((run) => run.rating !== null)
    return {
      appVersion,
      runs: group.length,
      completedRuns: done.length,
      completionRate: ratio(done.length, group.length),
      feedbackRate: ratio(rated.length, done.length),
      averageRating: average(rated.map((run) => run.rating!)),
    }
  })

  const dates = [...new Set(runs.map((run) => day(run.firstSeenAt)))].sort()
  const daily = dates.map((date) => {
    const group = runs.filter((run) => day(run.firstSeenAt) === date)
    return { date, runs: group.length, completedRuns: group.filter((run) => run.result !== null).length }
  })

  const shops = new Map<string, { regionCode: string; shopId: string; selections: number; outboundClicks: number }>()
  for (const activity of finder) {
    if (!activity.shopId) continue
    const key = `${activity.regionCode}/${activity.shopId}`
    const row = shops.get(key) ?? { regionCode: activity.regionCode, shopId: activity.shopId, selections: 0, outboundClicks: 0 }
    if (activity.eventType === 'finder_shop_selected') row.selections += 1
    if (activity.eventType === 'finder_outbound_clicked') row.outboundClicks += 1
    shops.set(key, row)
  }
  const outbound = finder.filter(({ eventType }) => eventType === 'finder_outbound_clicked')

  const issues: readonly DataIssue[] = dataset.issues
  return {
    kpis: {
      runs: runs.length,
      startedRuns: runs.filter((run) => run.started).length,
      completedRuns: completed.length,
      completionRate: ratio(completed.length, runs.length),
      feedbackRuns: withFeedback.length,
      feedbackRate: ratio(withFeedback.length, completed.length),
      averageRating: average(withFeedback.map((run) => run.rating!)),
      averageConfidence: average(confidences),
      lowConfidenceRate: ratio(completed.filter((run) => run.result!.lowConfidence).length, completed.length),
      blockedRate: ratio(blocked.length, completed.length),
      noEligibleRate: ratio(completed.filter((run) => run.result!.primary === null).length, completed.length),
      reorderedRate: ratio(completed.filter((run) => answeredOutOfOrder(run, catalog)).length, completed.length),
      excludedTestRuns,
      finderEvents: finder.length,
      errorIssues: issues.filter(({ severity }) => severity === 'error').length,
    },
    styles,
    families,
    intensities,
    coreTypes,
    questions,
    confidence: countRows(primaries.map((primary) => confidenceBucket(primary?.confidence)), completed.length, confidenceBuckets),
    exclusions: countRows(exclusionAnswers, completed.length),
    blockedStyles: countRows(blocked.flatMap((run) => run.result!.blocked.styleIds), completed.length),
    ratings: countRows(withFeedback.map((run) => String(run.rating)), withFeedback.length, ['1', '2', '3', '4', '5']),
    versions,
    daily,
    finder: {
      events: finder.length,
      byType: countRows(finder.map(({ eventType }) => eventType), finder.length),
      linkedToQuizRun: finder.filter(({ quizRunId }) => quizRunId !== null).length,
      regions: countRows(finder.map(({ regionCode }) => regionCode), finder.length),
      shops: [...shops.values()].sort((left, right) => right.selections - left.selections || right.outboundClicks - left.outboundClicks || (left.shopId < right.shopId ? -1 : 1)),
      outboundByKind: countRows(outbound.flatMap(({ linkKind }) => (linkKind ? [linkKind] : [])), outbound.length),
    },
    issues: countRows(issues.map(({ code }) => code), issues.length),
    runs,
    options: {
      appVersions: [...new Set(dataset.runs.map(({ appVersion }) => appVersion))].sort(),
      locales: [...new Set(dataset.runs.map(({ locale }) => locale))].sort(),
      styleIds: [...catalog.styles.map(({ id }) => id), NO_ELIGIBLE_STYLE],
    },
  }
}
