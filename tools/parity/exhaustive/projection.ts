import type {
  EligibilityCandidate,
  EligibilityOutcome,
  StyleScoreTrace,
} from '@ramen-style/classification-core'

import type {
  LegacyOracle,
  LegacyOutcome,
  LegacyRankedStyle,
} from './legacy-oracle.js'

/**
 * Canonical, id-based projection of everything the legacy app derives from one complete
 * answer set and one exclusion selection (see docs/superpowers/specs/2026-12-06-exhaustive-
 * legacy-parity-design.md). Each displayed style becomes
 *
 *   [styleId, coreId, subtypeId, score, breakdown, bonuses, penalties, catalog,
 *    confidence, blockedBy]
 *
 * breakdown  [[questionId, answerValues (click order), tier, points] x 7]
 * bonuses    [[ruleId, "points"]]   from legacy "<label> +<points>"
 * penalties  [[ruleId, "points"]]   from legacy "<label> -<points>"
 * catalog    [[storeId, [itemId...], strength]] with strength style|style-core|style-core-noodle
 * confidence integer for results/alternatives, null for the blocked lead (legacy placeholder 0)
 *
 * and the outcome line is {"r":[results],"a":[alternatives],"b":blockedLead|null,"l":lowConfidence}.
 */
export const projectionVersion = 'exhaustive-parity-projection-v1'

export type CatalogEntry = readonly [string, readonly string[], CatalogStrength]
export type CatalogStrength = 'style' | 'style-core' | 'style-core-noodle'
/** Catalog recommendations keyed by `${styleId}|${coreId}|${subtypeId}`. */
export type CatalogTable = ReadonlyMap<string, readonly CatalogEntry[]>

export const catalogKey = (styleId: string, coreId: string, subtypeId: string) => (
  `${styleId}|${coreId}|${subtypeId}`
)

const legacyMatchStrength: Readonly<Record<string, CatalogStrength>> = {
  '風格、核心型別與麵型都直接對上。': 'style-core-noodle',
  '風格與核心型別吻合，適合直接落到實際品項。': 'style-core',
  '至少對上前台風格，可以當作探索起點。': 'style',
}

function line(
  results: readonly string[],
  alternatives: readonly string[],
  blockedLead: string | null,
  lowConfidence: boolean,
) {
  return `{"r":[${results.join(',')}],"a":[${alternatives.join(',')}],"b":${blockedLead ?? 'null'},"l":${lowConfidence}}`
}

function displayed(staticJson: string, confidence: number | null, blockedBy: readonly string[]) {
  return `${staticJson.slice(0, -1)},${JSON.stringify(confidence)},${JSON.stringify(blockedBy)}]`
}

export class LegacyProjector {
  readonly #reasonIds = new Map<string, Map<string, string>>()

  constructor(oracle: LegacyOracle) {
    for (const style of oracle.styleCatalog) {
      for (const core of style.coreTypes) {
        const labels = new Map<string, string>()
        for (const rule of [...core.bonuses, ...(core.conflicts ?? [])]) {
          if (labels.has(rule.label)) throw new Error(`ambiguous legacy reason label in ${core.id}`)
          labels.set(rule.label, rule.id)
        }
        this.#reasonIds.set(core.id, labels)
      }
    }
  }

  #reasons(coreId: string, reasons: readonly string[], sign: '+' | '-') {
    const labels = this.#reasonIds.get(coreId)!
    return reasons.map((reason) => {
      const match = /^(.*) ([+-])(\d+(?:\.\d+)?)$/.exec(reason)
      const id = match ? labels.get(match[1]!) : undefined
      if (!match || match[2] !== sign || !id) throw new Error(`unparseable legacy reason ${reason}`)
      return [id, match[3]!]
    })
  }

  catalog(result: LegacyRankedStyle): CatalogEntry[] {
    return result.catalogRecommendations.map(({ store, items, matchReason }) => {
      const strength = legacyMatchStrength[matchReason]
      if (!strength) throw new Error(`unknown legacy match reason ${matchReason}`)
      return [store.id, items.map(({ id }) => id), strength] as const
    })
  }

  #static(result: LegacyRankedStyle) {
    return JSON.stringify([
      result.style.id,
      result.coreType.id,
      result.subtype.id,
      result.score,
      result.breakdown.map(({ questionId, answerValues, tier, points }) => (
        [questionId, answerValues, tier, points]
      )),
      this.#reasons(result.coreType.id, result.bonusReasons, '+'),
      this.#reasons(result.coreType.id, result.penaltyReasons, '-'),
      this.catalog(result),
    ])
  }

  project(outcome: LegacyOutcome): string {
    const shown = (result: LegacyRankedStyle) => displayed(
      this.#static(result),
      result.confidence,
      result.blockedBy,
    )
    let blockedLead: string | null = null
    if (outcome.blockedLead) {
      if (outcome.blockedLead.confidence !== 0) {
        throw new Error('legacy blocked lead confidence is not the 0 placeholder')
      }
      blockedLead = displayed(this.#static(outcome.blockedLead), null, outcome.blockedLead.blockedBy)
    }
    return line(
      outcome.results.map(shown),
      outcome.alternativeResults.map(shown),
      blockedLead,
      outcome.lowConfidence,
    )
  }
}

export class NewProjector {
  /** Exclusion-independent part of each style, cached by trace identity (exact). */
  readonly #staticByTrace = new WeakMap<StyleScoreTrace, string>()

  constructor(readonly catalog: CatalogTable) {}

  #static(candidate: EligibilityCandidate) {
    const trace = candidate.scoringTrace
    const cached = this.#staticByTrace.get(trace)
    if (cached) return cached
    const core = trace.coreCandidates.find(({ selected }) => selected)!
    const catalog = this.catalog.get(catalogKey(candidate.styleId, candidate.coreId, candidate.subtypeId))
    if (!catalog) throw new Error(`no catalog entry for ${candidate.subtypeId}`)
    const adjustments = (kind: 'bonus' | 'conflict') => core.adjustmentLines
      .filter((adjustment) => adjustment.kind === kind && adjustment.appliedPoints > 0)
      .map(({ id, appliedPoints }) => [id, String(appliedPoints)])
    const json = JSON.stringify([
      candidate.styleId,
      candidate.coreId,
      candidate.subtypeId,
      candidate.score,
      core.questionLines.map(({ questionId, answerOptionIds, tier, points }) => (
        [questionId, answerOptionIds, tier, points]
      )),
      adjustments('bonus'),
      adjustments('conflict'),
      catalog,
    ])
    this.#staticByTrace.set(trace, json)
    return json
  }

  project(outcome: EligibilityOutcome): string {
    const shown = (candidate: EligibilityCandidate) => displayed(
      this.#static(candidate),
      candidate.confidence,
      candidate.reasons.map(({ restrictionTagId }) => restrictionTagId),
    )
    return line(
      outcome.selectedPrimaryResults.map(shown),
      outcome.selectedAlternatives.map(shown),
      outcome.blockedLead ? shown(outcome.blockedLead) : null,
      outcome.lowConfidence,
    )
  }
}

/**
 * The legacy catalog enricher evaluated once for every (style, core, subtype) triple.
 * The exhaustive run proves every displayed recommendation equals its triple's entry.
 */
export function legacyCatalogTable(oracle: LegacyOracle): Map<string, CatalogEntry[]> {
  const projector = new LegacyProjector(oracle)
  const table = new Map<string, CatalogEntry[]>()
  for (const style of oracle.styleCatalog) {
    for (const coreType of style.coreTypes) {
      for (const subtype of coreType.noodleVariants) {
        const ranked = {
          style,
          coreType,
          subtype,
          catalogRecommendations: [],
        } as unknown as LegacyRankedStyle
        const enriched = oracle.enrichScoringOutcome({
          results: [ranked],
          alternativeResults: [],
          blockedLead: null,
          lowConfidence: false,
        })
        table.set(catalogKey(style.id, coreType.id, subtype.id), projector.catalog(enriched.results[0]!))
      }
    }
  }
  return table
}

export function serializeCatalogTable(table: ReadonlyMap<string, readonly CatalogEntry[]>) {
  return [...table.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, entries]) => ({ key, recommendations: entries }))
}
