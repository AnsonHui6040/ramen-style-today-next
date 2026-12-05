import {
  questionModel,
  styleModel,
  type CompletedAnswers,
  type EligibilityCandidate,
  type EligibilityOutcome,
  type QuestionId,
} from '@ramen-style/classification-core'

import {
  catalogMatchReasonMessageIds,
  formatCatalogPrice,
  recommendCatalog,
} from './catalog-adapter.js'
import { displayedConfidence } from './confidence-adapter.js'
import type { Translator } from './i18n/messages.js'
import { selectionInClickOrder, type AnswerOrder } from './questionnaire.js'

export interface BreakdownLineView {
  readonly questionId: QuestionId
  readonly tier: string
  readonly question: string
  readonly answer: string
  readonly note: string
  readonly score: string
}

export interface CatalogItemView {
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly price: string | null
}

export interface CatalogRecommendationView {
  readonly storeId: string
  readonly name: string
  readonly sourceUrl: string | null
  readonly location: string
  readonly summary: string
  readonly matchReason: string
  readonly items: readonly CatalogItemView[]
}

export interface ResultCardView {
  readonly styleId: string
  readonly rank: number
  readonly accent: string
  readonly label: string
  readonly summary: string
  readonly descriptor: string
  readonly confidence: number
  readonly bonusReasons: readonly string[]
  readonly penaltyReasons: readonly string[]
  readonly catalog: readonly CatalogRecommendationView[]
  readonly breakdown: readonly BreakdownLineView[]
}

export interface AlternativeView {
  readonly styleId: string
  readonly accent: string
  readonly label: string
  readonly descriptor: string
  readonly confidence: number
}

export interface BlockedLeadView {
  readonly styleId: string
  readonly label: string
  readonly exclusions: string
}

export type ResultsView =
  | {
      readonly kind: 'no-results'
      readonly alternatives: readonly AlternativeView[]
    }
  | {
      readonly kind: 'results'
      readonly lead: ResultCardView
      readonly lowConfidence: boolean
      readonly blockedLead: BlockedLeadView | null
      readonly cards: readonly ResultCardView[]
      readonly alternatives: readonly AlternativeView[]
    }

const styles = new Map(styleModel.styles.map((style) => [style.id as string, style]))
const exclusionQuestion = questionModel.questions.find(({ id }) => id === 'exclusions')
const exclusionOrder = new Map(
  (exclusionQuestion?.options ?? []).map(({ id }, index) => [id as string, index]),
)

function styleRecord(styleId: string) {
  const style = styles.get(styleId)
  if (!style) throw new Error(`Unknown style ${styleId}`)
  return style
}

export function styleLabel(styleId: string, t: Translator) {
  return t(styleRecord(styleId).messageIds.label)
}

function selectedCoreTrace(candidate: EligibilityCandidate) {
  const trace = candidate.scoringTrace
  const core = trace.coreCandidates.find(({ coreId }) => coreId === trace.selectedCoreId)
  if (!core) throw new Error(`Missing selected core trace for ${candidate.styleId}`)
  return core
}

export function formatPoints(points: number) {
  return String(points)
}

export function descriptor(candidate: EligibilityCandidate, t: Translator) {
  const style = styleRecord(candidate.styleId)
  const core = style.cores.find(({ id }) => id === candidate.coreId)
  const subtype = core?.subtypes.find(({ id }) => id === candidate.subtypeId)
  if (!core || !subtype) throw new Error(`Unknown core or subtype for ${candidate.styleId}`)
  return [
    t(style.messageIds.label),
    t(core.messageIds.labelTemplate),
    t(subtype.messageIds.labelTemplate),
  ].join(' / ')
}

function reasons(candidate: EligibilityCandidate, kind: 'bonus' | 'conflict', t: Translator) {
  const sign = kind === 'bonus' ? '+' : '-'
  return [...selectedCoreTrace(candidate).adjustmentLines]
    .filter((line) => line.kind === kind && line.appliedPoints > 0)
    .sort((left, right) => left.priority - right.priority)
    .map((line) => `${t(line.labelMessageId)} ${sign}${formatPoints(line.appliedPoints)}`)
}

function breakdown(
  candidate: EligibilityCandidate,
  answerOrder: AnswerOrder,
  t: Translator,
): readonly BreakdownLineView[] {
  return [...selectedCoreTrace(candidate).questionLines]
    .sort((left, right) => left.questionPriority - right.questionPriority)
    .map((line) => {
      const optionIds = selectionInClickOrder(line.questionId, line.answerOptionIds, answerOrder)
      const answer = optionIds
        .map((optionId) => t(`option-${line.questionId}-${optionId}-label`))
        .join(' / ')
      return {
        questionId: line.questionId,
        tier: line.tier,
        question: t(`question-${line.questionId}-title`),
        answer: t('results-answer-phrase', { params: { answer } }),
        note: t(`tier-${line.tier}-note`),
        score: t('results-score-label', { params: { points: formatPoints(line.points) } }),
      }
    })
}

function catalogViews(candidate: EligibilityCandidate, t: Translator) {
  return recommendCatalog(candidate).map((recommendation) => ({
    storeId: recommendation.store.id,
    name: t(`store-${recommendation.store.id}-name`),
    sourceUrl: recommendation.store.sourceUrl ?? null,
    location: t(`store-${recommendation.store.id}-location`),
    summary: t(`store-${recommendation.store.id}-summary`),
    matchReason: t(catalogMatchReasonMessageIds[recommendation.matchReason]),
    items: recommendation.items.map((item) => ({
      id: item.id,
      name: t(`item-${item.id}-name`),
      summary: t(`item-${item.id}-summary`),
      price: formatCatalogPrice(item),
    })),
  }))
}

function card(
  candidate: EligibilityCandidate,
  index: number,
  confidence: number,
  answerOrder: AnswerOrder,
  t: Translator,
): ResultCardView {
  const style = styleRecord(candidate.styleId)
  return {
    styleId: candidate.styleId,
    rank: index + 1,
    accent: style.accent,
    label: t(style.messageIds.label),
    summary: t(style.messageIds.summary),
    descriptor: descriptor(candidate, t),
    confidence,
    bonusReasons: reasons(candidate, 'bonus', t),
    penaltyReasons: reasons(candidate, 'conflict', t),
    catalog: catalogViews(candidate, t),
    breakdown: breakdown(candidate, answerOrder, t),
  }
}

function blockedExclusions(candidate: EligibilityCandidate, t: Translator) {
  const optionIds = [...new Set(candidate.reasons.map(({ exclusionOptionId }) => exclusionOptionId))]
    .sort((left, right) => (exclusionOrder.get(left) ?? 0) - (exclusionOrder.get(right) ?? 0))
  return optionIds.map((optionId) => t(`option-exclusions-${optionId}-label`)).join(' / ')
}

export function presentResults(
  outcome: EligibilityOutcome,
  answers: CompletedAnswers,
  answerOrder: AnswerOrder,
  t: Translator,
): ResultsView {
  const confidence = displayedConfidence(outcome, answers)
  const alternatives = outcome.selectedAlternatives.map((candidate, index) => ({
    styleId: candidate.styleId,
    accent: styleRecord(candidate.styleId).accent,
    label: styleLabel(candidate.styleId, t),
    descriptor: descriptor(candidate, t),
    confidence: confidence.alternatives[index] ?? 0,
  }))
  const cards = outcome.selectedPrimaryResults.map((candidate, index) => (
    card(candidate, index, confidence.primary[index] ?? 0, answerOrder, t)
  ))
  const lead = cards[0]
  if (!lead) return { kind: 'no-results', alternatives }
  const blocked = outcome.blockedLead
  return {
    kind: 'results',
    lead,
    lowConfidence: confidence.lowConfidence,
    blockedLead: blocked
      ? {
          styleId: blocked.styleId,
          label: styleLabel(blocked.styleId, t),
          exclusions: blockedExclusions(blocked, t),
        }
      : null,
    cards,
    alternatives,
  }
}

