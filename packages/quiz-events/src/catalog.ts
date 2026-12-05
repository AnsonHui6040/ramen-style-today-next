// Structural snapshot of the classification model that event producers and
// consumers need. The data itself is generated from
// @ramen-style/classification-core by scripts/generate-catalog.ts; this file
// only defines its shape and pure lookup helpers.

export type CatalogCondition =
  | { readonly type: 'answered'; readonly questionId: string }
  | { readonly type: 'answer-includes'; readonly questionId: string; readonly optionId: string }
  | { readonly type: 'all'; readonly conditions: readonly CatalogCondition[] }
  | { readonly type: 'any'; readonly conditions: readonly CatalogCondition[] }
  | { readonly type: 'not'; readonly condition: CatalogCondition }

export interface CatalogOption {
  readonly id: string
  readonly exclusive: boolean
  readonly availableWhen?: CatalogCondition
}

export interface CatalogQuestion {
  readonly id: string
  readonly order: number
  readonly weight: number
  readonly selection: {
    readonly type: 'single' | 'multiple'
    readonly min: number
    readonly max: number
    readonly overrides: readonly {
      readonly when: CatalogCondition
      readonly min: number
      readonly max: number
    }[]
  }
  readonly availableWhen?: CatalogCondition
  readonly options: readonly CatalogOption[]
  readonly allowedOptions: readonly {
    readonly when: CatalogCondition
    readonly optionIds: readonly string[] | 'all'
  }[]
}

export interface CatalogStyle {
  readonly id: string
  readonly family: string
  readonly displayPriority: number
  readonly coreTypeIds: readonly string[]
}

export interface CatalogCoreType {
  readonly id: string
  readonly styleId: string
  readonly intensity: string
  readonly subtypeIds: readonly string[]
}

export interface QuizCatalog {
  readonly questionnaireVersion: string
  readonly resultVersion: string
  readonly source: {
    readonly questionModelVersion: string
    readonly questionSemanticHash: string
    readonly classificationModelVersion: string
    readonly classificationDataVersion: string
  }
  readonly questions: readonly CatalogQuestion[]
  readonly families: readonly string[]
  readonly intensities: readonly string[]
  readonly noodles: readonly string[]
  readonly styles: readonly CatalogStyle[]
  readonly coreTypes: readonly CatalogCoreType[]
  readonly exclusionTags: readonly { readonly id: string; readonly optionId: string }[]
}

export type AnswerMap = ReadonlyMap<string, readonly string[]>

export function evaluateCondition(condition: CatalogCondition, answers: AnswerMap): boolean {
  switch (condition.type) {
    case 'answered':
      return (answers.get(condition.questionId)?.length ?? 0) > 0
    case 'answer-includes':
      return answers.get(condition.questionId)?.includes(condition.optionId) ?? false
    case 'all':
      return condition.conditions.every((item) => evaluateCondition(item, answers))
    case 'any':
      return condition.conditions.some((item) => evaluateCondition(item, answers))
    case 'not':
      return !evaluateCondition(condition.condition, answers)
  }
}

export function isQuestionAvailable(question: CatalogQuestion, answers: AnswerMap) {
  return question.availableWhen === undefined || evaluateCondition(question.availableWhen, answers)
}

/** Option IDs a respondent may choose for a question given earlier answers. */
export function allowedOptionIds(question: CatalogQuestion, answers: AnswerMap): readonly string[] {
  const available = question.options
    .filter((option) => option.availableWhen === undefined
      || evaluateCondition(option.availableWhen, answers))
    .map((option) => option.id)
  const row = question.allowedOptions.find(({ when }) => evaluateCondition(when, answers))
  if (!row || row.optionIds === 'all') return available
  const allowed = new Set(row.optionIds)
  return available.filter((id) => allowed.has(id))
}

export function selectionBounds(question: CatalogQuestion, answers: AnswerMap) {
  const override = question.selection.overrides.find(({ when }) => evaluateCondition(when, answers))
  return {
    min: override?.min ?? question.selection.min,
    max: override?.max ?? question.selection.max,
  }
}

export interface CatalogIndex {
  readonly catalog: QuizCatalog
  readonly questions: ReadonlyMap<string, CatalogQuestion>
  readonly styles: ReadonlyMap<string, CatalogStyle>
  readonly coreTypes: ReadonlyMap<string, CatalogCoreType>
  readonly subtypes: ReadonlyMap<string, { readonly coreTypeId: string; readonly styleId: string }>
}

const indexCache = new WeakMap<QuizCatalog, CatalogIndex>()

export function indexCatalog(catalog: QuizCatalog): CatalogIndex {
  const cached = indexCache.get(catalog)
  if (cached) return cached
  const subtypes = new Map<string, { coreTypeId: string; styleId: string }>()
  for (const core of catalog.coreTypes) {
    for (const subtypeId of core.subtypeIds) {
      subtypes.set(subtypeId, { coreTypeId: core.id, styleId: core.styleId })
    }
  }
  const index: CatalogIndex = {
    catalog,
    questions: new Map(catalog.questions.map((question) => [question.id, question])),
    styles: new Map(catalog.styles.map((style) => [style.id, style])),
    coreTypes: new Map(catalog.coreTypes.map((core) => [core.id, core])),
    subtypes,
  }
  indexCache.set(catalog, index)
  return index
}
