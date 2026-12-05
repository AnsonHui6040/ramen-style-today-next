import {
  allowedOptionIds,
  indexCatalog,
  isQuestionAvailable,
  selectionBounds,
  type CatalogIndex,
  type QuizCatalog,
} from './catalog.js'
import {
  MAX_ALTERNATIVES,
  QUIZ_EVENT_SCHEMA_VERSION,
  appForEventType,
  envelopeFields,
  eventTypes,
  finderLinkKinds,
  finderSurfaces,
  isQuizEventType,
  quizStartEntries,
  supportedLocales,
  type EventType,
  type QuizEvent,
} from './contract.js'

export type EventDiagnosticCode =
  | 'EVENT_NOT_OBJECT'
  | 'EVENT_UNKNOWN_FIELD'
  | 'EVENT_MISSING_FIELD'
  | 'EVENT_INVALID_FIELD'
  | 'EVENT_UNSUPPORTED_SCHEMA'
  | 'EVENT_UNKNOWN_TYPE'
  | 'EVENT_APP_MISMATCH'
  | 'EVENT_RUN_ID_REQUIRED'
  | 'EVENT_CATALOG_VERSION_MISMATCH'
  | 'ANSWER_UNKNOWN_QUESTION'
  | 'ANSWER_DUPLICATE_QUESTION'
  | 'ANSWER_MISSING_QUESTION'
  | 'ANSWER_UNAVAILABLE_QUESTION'
  | 'ANSWER_UNKNOWN_OPTION'
  | 'ANSWER_OPTION_NOT_ALLOWED'
  | 'ANSWER_DUPLICATE_OPTION'
  | 'ANSWER_SELECTION_COUNT'
  | 'ANSWER_EXCLUSIVE_CONFLICT'
  | 'RESULT_UNKNOWN_STYLE'
  | 'RESULT_UNKNOWN_CORE_TYPE'
  | 'RESULT_UNKNOWN_SUBTYPE'
  | 'RESULT_INCONSISTENT_HIERARCHY'

export interface EventDiagnostic {
  readonly code: EventDiagnosticCode
  readonly severity: 'error' | 'warning'
  /** JSON pointer into the submitted event. */
  readonly path: string
  readonly message: string
  readonly eventId?: string
}

export type ValidateEventResult =
  | { readonly ok: true; readonly event: QuizEvent; readonly diagnostics: readonly EventDiagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly EventDiagnostic[] }

export interface ValidateEventOptions {
  /**
   * Catalog used for semantic checks (answers, style IDs). When the event's
   * questionnaire/result version differs, semantic checks are skipped and a
   * warning is reported instead, because older events stay valid for their
   * own catalog version.
   */
  readonly catalog?: QuizCatalog
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const versionPattern = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$/
const catalogIdPattern = /^[a-z0-9][a-z0-9:-]{0,119}$/
const regionCodePattern = /^[a-z][a-z0-9-]{0,39}$/
const shopIdPattern = /^[a-z0-9][a-z0-9-]{0,79}$/

type JsonObject = Record<string, unknown>

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

class Collector {
  readonly diagnostics: EventDiagnostic[] = []
  eventId: string | undefined

  add(
    code: EventDiagnosticCode,
    path: string,
    message: string,
    severity: 'error' | 'warning' = 'error',
  ) {
    this.diagnostics.push({
      code,
      severity,
      path,
      message,
      ...(this.eventId ? { eventId: this.eventId } : {}),
    })
  }

  get hasErrors() {
    return this.diagnostics.some(({ severity }) => severity === 'error')
  }
}

function checkKeys(
  value: JsonObject,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
  out: Collector,
) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      out.add('EVENT_UNKNOWN_FIELD', `${path}/${key}`, `unknown field "${key}" is not part of the v2 contract`)
    }
  }
  for (const key of required) {
    if (!(key in value)) out.add('EVENT_MISSING_FIELD', `${path}/${key}`, `missing required field "${key}"`)
  }
}

function expectString(
  value: unknown,
  pattern: RegExp,
  path: string,
  out: Collector,
  label: string,
): value is string {
  if (typeof value !== 'string' || !pattern.test(value)) {
    out.add('EVENT_INVALID_FIELD', path, `${label} is invalid`)
    return false
  }
  return true
}

function expectEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  path: string,
  out: Collector,
): value is T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    out.add('EVENT_INVALID_FIELD', path, `must be one of: ${allowed.join(', ')}`)
    return false
  }
  return true
}

function expectBoolean(value: unknown, path: string, out: Collector): value is boolean {
  if (typeof value !== 'boolean') {
    out.add('EVENT_INVALID_FIELD', path, 'must be a boolean')
    return false
  }
  return true
}

function expectNumber(
  value: unknown,
  path: string,
  out: Collector,
  { min, max, integer = false }: { min: number; max: number; integer?: boolean },
): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max
    || (integer && !Number.isInteger(value))) {
    out.add('EVENT_INVALID_FIELD', path, `must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`)
    return false
  }
  return true
}

function expectIdList(
  value: unknown,
  path: string,
  out: Collector,
  maxItems: number,
): value is string[] {
  if (!Array.isArray(value) || value.length > maxItems) {
    out.add('EVENT_INVALID_FIELD', path, `must be an array of at most ${maxItems} IDs`)
    return false
  }
  let ok = true
  value.forEach((item, index) => {
    ok = expectString(item, catalogIdPattern, `${path}/${index}`, out, 'ID') && ok
  })
  return ok
}

function validatePick(
  value: unknown,
  path: string,
  out: Collector,
  withConfidence: boolean,
) {
  if (!isObject(value)) {
    out.add('EVENT_INVALID_FIELD', path, 'must be an object')
    return
  }
  const fields = withConfidence
    ? ['styleId', 'coreTypeId', 'subtypeId', 'score', 'confidence']
    : ['styleId', 'coreTypeId', 'subtypeId', 'score']
  checkKeys(value, fields, fields, path, out)
  for (const key of ['styleId', 'coreTypeId', 'subtypeId']) {
    if (key in value) expectString(value[key], catalogIdPattern, `${path}/${key}`, out, key)
  }
  if ('score' in value) expectNumber(value.score, `${path}/score`, out, { min: -1000, max: 1000 })
  if (withConfidence && 'confidence' in value && value.confidence !== null) {
    expectNumber(value.confidence, `${path}/confidence`, out, { min: 0, max: 100 })
  }
}

function validateResult(value: unknown, path: string, out: Collector) {
  if (!isObject(value)) {
    out.add('EVENT_INVALID_FIELD', path, 'must be an object')
    return
  }
  const fields = ['primary', 'alternatives', 'lowConfidence', 'blocked']
  checkKeys(value, fields, fields, path, out)
  if ('primary' in value && value.primary !== null) {
    validatePick(value.primary, `${path}/primary`, out, true)
  }
  if ('alternatives' in value) {
    if (!Array.isArray(value.alternatives) || value.alternatives.length > MAX_ALTERNATIVES) {
      out.add('EVENT_INVALID_FIELD', `${path}/alternatives`, `must be an array of at most ${MAX_ALTERNATIVES} picks`)
    } else {
      value.alternatives.forEach((item, index) => {
        validatePick(item, `${path}/alternatives/${index}`, out, false)
      })
    }
  }
  if ('lowConfidence' in value) expectBoolean(value.lowConfidence, `${path}/lowConfidence`, out)
  if ('blocked' in value) {
    const blocked = value.blocked
    const blockedPath = `${path}/blocked`
    if (!isObject(blocked)) {
      out.add('EVENT_INVALID_FIELD', blockedPath, 'must be an object')
    } else {
      const blockedFields = [
        'leadStyleId',
        'styleIds',
        'exclusionOptionIds',
        'noPrimaryEligible',
        'noEligibleCandidate',
      ]
      checkKeys(blocked, blockedFields, blockedFields, blockedPath, out)
      if ('leadStyleId' in blocked && blocked.leadStyleId !== null) {
        expectString(blocked.leadStyleId, catalogIdPattern, `${blockedPath}/leadStyleId`, out, 'leadStyleId')
      }
      if ('styleIds' in blocked) expectIdList(blocked.styleIds, `${blockedPath}/styleIds`, out, 32)
      if ('exclusionOptionIds' in blocked) {
        expectIdList(blocked.exclusionOptionIds, `${blockedPath}/exclusionOptionIds`, out, 16)
      }
      if ('noPrimaryEligible' in blocked) {
        expectBoolean(blocked.noPrimaryEligible, `${blockedPath}/noPrimaryEligible`, out)
      }
      if ('noEligibleCandidate' in blocked) {
        expectBoolean(blocked.noEligibleCandidate, `${blockedPath}/noEligibleCandidate`, out)
      }
    }
  }
}

function validateAnswersShape(value: unknown, path: string, out: Collector) {
  if (!Array.isArray(value) || value.length > 32) {
    out.add('EVENT_INVALID_FIELD', path, 'must be an array of answer entries')
    return
  }
  value.forEach((entry, index) => {
    const entryPath = `${path}/${index}`
    if (!isObject(entry)) {
      out.add('EVENT_INVALID_FIELD', entryPath, 'must be an object')
      return
    }
    checkKeys(entry, ['questionId', 'optionIds'], ['questionId', 'optionIds'], entryPath, out)
    if ('questionId' in entry) {
      expectString(entry.questionId, catalogIdPattern, `${entryPath}/questionId`, out, 'questionId')
    }
    if ('optionIds' in entry) expectIdList(entry.optionIds, `${entryPath}/optionIds`, out, 16)
  })
}

function validatePayloadShape(type: EventType, payload: unknown, out: Collector) {
  const path = '/payload'
  if (!isObject(payload)) {
    out.add('EVENT_INVALID_FIELD', path, 'payload must be an object')
    return
  }
  switch (type) {
    case 'quiz_started':
      checkKeys(payload, ['entry'], ['entry'], path, out)
      if ('entry' in payload) expectEnum(payload.entry, quizStartEntries, `${path}/entry`, out)
      return
    case 'quiz_completed':
      checkKeys(payload, ['answers', 'result'], ['answers', 'result'], path, out)
      if ('answers' in payload) validateAnswersShape(payload.answers, `${path}/answers`, out)
      if ('result' in payload) validateResult(payload.result, `${path}/result`, out)
      return
    case 'quiz_feedback_submitted':
      checkKeys(payload, ['rating'], ['rating'], path, out)
      if ('rating' in payload) {
        expectNumber(payload.rating, `${path}/rating`, out, { min: 1, max: 5, integer: true })
      }
      return
    case 'finder_filter_changed': {
      const fields = ['regionCode', 'styleFilterId', 'resultCount']
      checkKeys(payload, fields, fields, path, out)
      if ('regionCode' in payload) {
        expectString(payload.regionCode, regionCodePattern, `${path}/regionCode`, out, 'regionCode')
      }
      if ('styleFilterId' in payload && payload.styleFilterId !== null) {
        expectString(payload.styleFilterId, catalogIdPattern, `${path}/styleFilterId`, out, 'styleFilterId')
      }
      if ('resultCount' in payload) {
        expectNumber(payload.resultCount, `${path}/resultCount`, out, { min: 0, max: 100_000, integer: true })
      }
      return
    }
    case 'finder_shop_selected':
    case 'finder_outbound_clicked': {
      const kindField = type === 'finder_shop_selected' ? 'surface' : 'linkKind'
      const fields = ['regionCode', 'shopId', kindField]
      checkKeys(payload, fields, fields, path, out)
      if ('regionCode' in payload) {
        expectString(payload.regionCode, regionCodePattern, `${path}/regionCode`, out, 'regionCode')
      }
      if ('shopId' in payload) expectString(payload.shopId, shopIdPattern, `${path}/shopId`, out, 'shopId')
      if (kindField in payload) {
        expectEnum(
          payload[kindField],
          type === 'finder_shop_selected' ? finderSurfaces : finderLinkKinds,
          `${path}/${kindField}`,
          out,
        )
      }
      return
    }
  }
}

function checkPickAgainstCatalog(
  pick: { styleId: string; coreTypeId: string; subtypeId: string },
  path: string,
  index: CatalogIndex,
  out: Collector,
) {
  if (!index.styles.has(pick.styleId)) {
    out.add('RESULT_UNKNOWN_STYLE', `${path}/styleId`, `unknown style "${pick.styleId}"`)
  }
  const core = index.coreTypes.get(pick.coreTypeId)
  if (!core) {
    out.add('RESULT_UNKNOWN_CORE_TYPE', `${path}/coreTypeId`, `unknown core type "${pick.coreTypeId}"`)
  } else if (core.styleId !== pick.styleId) {
    out.add('RESULT_INCONSISTENT_HIERARCHY', `${path}/coreTypeId`, `core type "${pick.coreTypeId}" does not belong to style "${pick.styleId}"`)
  }
  const subtype = index.subtypes.get(pick.subtypeId)
  if (!subtype) {
    out.add('RESULT_UNKNOWN_SUBTYPE', `${path}/subtypeId`, `unknown subtype "${pick.subtypeId}"`)
  } else if (subtype.coreTypeId !== pick.coreTypeId) {
    out.add('RESULT_INCONSISTENT_HIERARCHY', `${path}/subtypeId`, `subtype "${pick.subtypeId}" does not belong to core type "${pick.coreTypeId}"`)
  }
}

/** Semantic checks of a quiz_completed payload against a catalog. */
export function validateAnswersAgainstCatalog(
  answers: readonly { questionId: string; optionIds: readonly string[] }[],
  catalog: QuizCatalog,
  path = '/payload/answers',
): EventDiagnostic[] {
  const out = new Collector()
  const index = indexCatalog(catalog)
  const answered = new Map<string, readonly string[]>()
  answers.forEach((entry, position) => {
    const entryPath = `${path}/${position}`
    const question = index.questions.get(entry.questionId)
    if (!question) {
      out.add('ANSWER_UNKNOWN_QUESTION', `${entryPath}/questionId`, `unknown question "${entry.questionId}"`)
      return
    }
    if (answered.has(entry.questionId)) {
      out.add('ANSWER_DUPLICATE_QUESTION', `${entryPath}/questionId`, `question "${entry.questionId}" is answered more than once`)
      return
    }
    answered.set(entry.questionId, entry.optionIds)
  })

  for (const question of catalog.questions) {
    const position = answers.findIndex(({ questionId }) => questionId === question.id)
    const entryPath = `${path}/${position}`
    const selected = answered.get(question.id)
    const available = isQuestionAvailable(question, answered)
    if (!selected) {
      if (available) {
        out.add('ANSWER_MISSING_QUESTION', path, `question "${question.id}" has no answer`)
      }
      continue
    }
    if (!available) {
      out.add('ANSWER_UNAVAILABLE_QUESTION', `${entryPath}/questionId`, `question "${question.id}" is not available for the other answers`)
      continue
    }
    const known = new Set(question.options.map(({ id }) => id))
    const allowed = new Set(allowedOptionIds(question, answered))
    const seen = new Set<string>()
    selected.forEach((optionId, optionIndex) => {
      const optionPath = `${entryPath}/optionIds/${optionIndex}`
      if (seen.has(optionId)) {
        out.add('ANSWER_DUPLICATE_OPTION', optionPath, `option "${optionId}" is selected twice`)
        return
      }
      seen.add(optionId)
      if (!known.has(optionId)) {
        out.add('ANSWER_UNKNOWN_OPTION', optionPath, `unknown option "${optionId}" for question "${question.id}"`)
      } else if (!allowed.has(optionId)) {
        out.add('ANSWER_OPTION_NOT_ALLOWED', optionPath, `option "${optionId}" is not allowed for question "${question.id}" with the earlier answers`)
      }
    })
    const bounds = selectionBounds(question, answered)
    if (seen.size < bounds.min || seen.size > bounds.max) {
      out.add('ANSWER_SELECTION_COUNT', `${entryPath}/optionIds`, `question "${question.id}" needs ${bounds.min}–${bounds.max} selections, got ${seen.size}`)
    }
    const exclusive = question.options.filter(({ exclusive: flag }) => flag).map(({ id }) => id)
    if (seen.size > 1 && exclusive.some((id) => seen.has(id))) {
      out.add('ANSWER_EXCLUSIVE_CONFLICT', `${entryPath}/optionIds`, `an exclusive option of "${question.id}" was combined with other options`)
    }
  }
  return out.diagnostics
}

function validateCompletedAgainstCatalog(event: JsonObject, catalog: QuizCatalog, out: Collector) {
  const payload = event.payload as {
    answers: { questionId: string; optionIds: string[] }[]
    result: {
      primary: { styleId: string; coreTypeId: string; subtypeId: string } | null
      alternatives: { styleId: string; coreTypeId: string; subtypeId: string }[]
      blocked: { leadStyleId: string | null; styleIds: string[]; exclusionOptionIds: string[] }
    }
  }
  out.diagnostics.push(...validateAnswersAgainstCatalog(payload.answers, catalog).map((item) => ({
    ...item,
    ...(out.eventId ? { eventId: out.eventId } : {}),
  })))
  const index = indexCatalog(catalog)
  const { result } = payload
  if (result.primary) checkPickAgainstCatalog(result.primary, '/payload/result/primary', index, out)
  result.alternatives.forEach((pick, position) => {
    checkPickAgainstCatalog(pick, `/payload/result/alternatives/${position}`, index, out)
  })
  const blockedIds = [
    ...(result.blocked.leadStyleId ? [result.blocked.leadStyleId] : []),
    ...result.blocked.styleIds,
  ]
  for (const styleId of blockedIds) {
    if (!index.styles.has(styleId)) {
      out.add('RESULT_UNKNOWN_STYLE', '/payload/result/blocked', `unknown blocked style "${styleId}"`)
    }
  }
  const exclusions = index.questions.get('exclusions')
  const exclusionOptions = new Set(exclusions?.options.map(({ id }) => id) ?? [])
  result.blocked.exclusionOptionIds.forEach((optionId, position) => {
    if (!exclusionOptions.has(optionId)) {
      out.add('ANSWER_UNKNOWN_OPTION', `/payload/result/blocked/exclusionOptionIds/${position}`, `unknown exclusion option "${optionId}"`)
    }
  })
}

/**
 * Validates untrusted input against the v2 contract. Independent problems are
 * all reported; the event is returned only when no error was found.
 */
export function validateQuizEvent(
  input: unknown,
  options: ValidateEventOptions = {},
): ValidateEventResult {
  const out = new Collector()
  if (!isObject(input)) {
    out.add('EVENT_NOT_OBJECT', '', 'event must be a JSON object')
    return { ok: false, diagnostics: out.diagnostics }
  }
  if (typeof input.eventId === 'string' && uuidPattern.test(input.eventId)) {
    out.eventId = input.eventId
  }
  checkKeys(input, envelopeFields, envelopeFields, '', out)

  if ('schemaVersion' in input && input.schemaVersion !== QUIZ_EVENT_SCHEMA_VERSION) {
    out.add('EVENT_UNSUPPORTED_SCHEMA', '/schemaVersion', `only schemaVersion ${QUIZ_EVENT_SCHEMA_VERSION} is accepted; v1 events are archived, not converted`)
  }
  if ('eventId' in input) expectString(input.eventId, uuidPattern, '/eventId', out, 'eventId (random UUID)')
  let eventType: EventType | undefined
  if ('eventType' in input) {
    if (typeof input.eventType === 'string'
      && (eventTypes as readonly string[]).includes(input.eventType)) {
      eventType = input.eventType as EventType
    } else {
      out.add('EVENT_UNKNOWN_TYPE', '/eventType', `eventType must be one of: ${eventTypes.join(', ')}`)
    }
  }
  if ('app' in input && expectEnum(input.app, ['quiz', 'finder'] as const, '/app', out)
    && eventType && input.app !== appForEventType(eventType)) {
    out.add('EVENT_APP_MISMATCH', '/app', `${eventType} must be sent by app "${appForEventType(eventType)}"`)
  }
  for (const key of ['appVersion', 'questionnaireVersion', 'resultVersion'] as const) {
    if (key in input) expectString(input[key], versionPattern, `/${key}`, out, key)
  }
  if ('quizRunId' in input) {
    if (input.quizRunId === null) {
      if (eventType && isQuizEventType(eventType)) {
        out.add('EVENT_RUN_ID_REQUIRED', '/quizRunId', `${eventType} requires a quizRunId`)
      }
    } else {
      expectString(input.quizRunId, uuidPattern, '/quizRunId', out, 'quizRunId (random UUID)')
    }
  }
  if ('locale' in input) expectEnum(input.locale, supportedLocales, '/locale', out)
  if ('createdAt' in input) {
    if (expectString(input.createdAt, timestampPattern, '/createdAt', out, 'createdAt (UTC ISO timestamp)')
      && Number.isNaN(Date.parse(input.createdAt))) {
      out.add('EVENT_INVALID_FIELD', '/createdAt', 'createdAt is not a real date')
    }
  }
  if ('isTest' in input) expectBoolean(input.isTest, '/isTest', out)
  if (eventType && 'payload' in input) validatePayloadShape(eventType, input.payload, out)

  const catalog = options.catalog
  if (!out.hasErrors && catalog && eventType) {
    const versionMatches = input.questionnaireVersion === catalog.questionnaireVersion
      && input.resultVersion === catalog.resultVersion
    if (!versionMatches) {
      out.add('EVENT_CATALOG_VERSION_MISMATCH', '/questionnaireVersion', `event was produced for ${String(input.questionnaireVersion)} / ${String(input.resultVersion)}; semantic checks use ${catalog.questionnaireVersion} / ${catalog.resultVersion} and were skipped`, 'warning')
    } else if (eventType === 'quiz_completed') {
      validateCompletedAgainstCatalog(input, catalog, out)
    } else if (eventType === 'finder_filter_changed') {
      const styleFilterId = (input.payload as { styleFilterId: string | null }).styleFilterId
      if (styleFilterId !== null && !indexCatalog(catalog).styles.has(styleFilterId)) {
        out.add('RESULT_UNKNOWN_STYLE', '/payload/styleFilterId', `unknown style "${styleFilterId}"`)
      }
    }
  }

  if (out.hasErrors) return { ok: false, diagnostics: out.diagnostics }
  return { ok: true, event: input as unknown as QuizEvent, diagnostics: out.diagnostics }
}
