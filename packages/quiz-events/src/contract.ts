// Version 2 analytics event contract shared by the quiz, the Finder map, the
// local collector and the analytics dashboard.
//
// Privacy rules encoded here:
// - identifiers are random UUIDs generated per event (eventId) and per quiz
//   attempt (quizRunId); there is no persistent device, user or session ID
// - payloads contain only catalog IDs, numbers and booleans; there is no
//   free-text field anywhere in the contract
// - unknown fields are rejected by the validator, so extra data cannot ride
//   along unnoticed

export const QUIZ_EVENT_SCHEMA_VERSION = 2 as const

export const quizEventTypes = [
  'quiz_started',
  'quiz_completed',
  'quiz_feedback_submitted',
] as const

export const finderEventTypes = [
  'finder_filter_changed',
  'finder_shop_selected',
  'finder_outbound_clicked',
] as const

export const eventTypes = [...quizEventTypes, ...finderEventTypes] as const

export const supportedLocales = ['zh-TW', 'en', 'ja'] as const

export const quizStartEntries = ['home', 'retake'] as const
export const finderSurfaces = ['list', 'marker'] as const
export const finderLinkKinds = ['map', 'website'] as const

export const MAX_ALTERNATIVES = 5

export type QuizEventType = (typeof quizEventTypes)[number]
export type FinderEventType = (typeof finderEventTypes)[number]
export type EventType = QuizEventType | FinderEventType
export type EventLocale = (typeof supportedLocales)[number]
export type EventApp = 'quiz' | 'finder'

export interface AnswerEntry {
  readonly questionId: string
  /** Option IDs in the order the respondent selected them. */
  readonly optionIds: readonly string[]
}

export interface ResultPick {
  readonly styleId: string
  readonly coreTypeId: string
  readonly subtypeId: string
  readonly score: number
  readonly confidence: number | null
}

export interface AlternativePick {
  readonly styleId: string
  readonly coreTypeId: string
  readonly subtypeId: string
  readonly score: number
}

export interface BlockedSummary {
  /** Highest-ranked style removed by an exclusion, if any. */
  readonly leadStyleId: string | null
  readonly styleIds: readonly string[]
  readonly exclusionOptionIds: readonly string[]
  readonly noPrimaryEligible: boolean
  readonly noEligibleCandidate: boolean
}

export interface QuizResultSummary {
  readonly primary: ResultPick | null
  readonly alternatives: readonly AlternativePick[]
  readonly lowConfidence: boolean
  readonly blocked: BlockedSummary
}

export interface QuizStartedPayload {
  readonly entry: (typeof quizStartEntries)[number]
}

export interface QuizCompletedPayload {
  /** Questions in the order they were answered. */
  readonly answers: readonly AnswerEntry[]
  readonly result: QuizResultSummary
}

export interface QuizFeedbackSubmittedPayload {
  readonly rating: 1 | 2 | 3 | 4 | 5
}

export interface FinderFilterChangedPayload {
  readonly regionCode: string
  readonly styleFilterId: string | null
  readonly resultCount: number
}

export interface FinderShopSelectedPayload {
  readonly regionCode: string
  readonly shopId: string
  readonly surface: (typeof finderSurfaces)[number]
}

export interface FinderOutboundClickedPayload {
  readonly regionCode: string
  readonly shopId: string
  readonly linkKind: (typeof finderLinkKinds)[number]
}

export interface EventPayloads {
  readonly quiz_started: QuizStartedPayload
  readonly quiz_completed: QuizCompletedPayload
  readonly quiz_feedback_submitted: QuizFeedbackSubmittedPayload
  readonly finder_filter_changed: FinderFilterChangedPayload
  readonly finder_shop_selected: FinderShopSelectedPayload
  readonly finder_outbound_clicked: FinderOutboundClickedPayload
}

interface EnvelopeFields {
  readonly eventId: string
  readonly schemaVersion: typeof QUIZ_EVENT_SCHEMA_VERSION
  readonly appVersion: string
  readonly questionnaireVersion: string
  readonly resultVersion: string
  readonly locale: EventLocale
  readonly createdAt: string
  readonly isTest: boolean
}

export type QuizEventOf<Type extends EventType> = EnvelopeFields & {
  readonly eventType: Type
  readonly app: Type extends QuizEventType ? 'quiz' : 'finder'
  /** Required for quiz events; optional link from Finder events to a quiz run. */
  readonly quizRunId: Type extends QuizEventType ? string : string | null
  readonly payload: EventPayloads[Type]
}

export type QuizEvent = { [Type in EventType]: QuizEventOf<Type> }[EventType]

export const envelopeFields = [
  'eventId',
  'eventType',
  'schemaVersion',
  'app',
  'appVersion',
  'questionnaireVersion',
  'resultVersion',
  'quizRunId',
  'locale',
  'createdAt',
  'isTest',
  'payload',
] as const

export function isQuizEventType(value: string): value is QuizEventType {
  return (quizEventTypes as readonly string[]).includes(value)
}

export function isFinderEventType(value: string): value is FinderEventType {
  return (finderEventTypes as readonly string[]).includes(value)
}

export function appForEventType(type: EventType): EventApp {
  return isQuizEventType(type) ? 'quiz' : 'finder'
}
