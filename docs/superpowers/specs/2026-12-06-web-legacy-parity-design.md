# Web legacy parity design (Batches 4A, 4B, 5A, 5B, 5C — web slice)

Status: approved. Owner delegated goal-setting and approval to the implementing agent on 2026-12-06.

## Goal

`apps/web` reaches full user-visible feature parity with the legacy app
(`ramen-style-today@eebf00b`) in zh-TW, English and Japanese while consuming only the public
`@ramen-style/classification-core` runtime API. The Ramen Lab visual theme the owner applied
to the web slice is kept; legacy copy, behaviour and result content are restored inside it.

## Scope

1. **Localization (5B).** `apps/web/src/i18n` holds one message catalog per locale, keyed by
   stable message IDs. Core-owned IDs (question, option, style, adjustment, intensity and
   noodle message IDs) are resolved here; web-owned IDs cover application copy, catalog and
   Finder copy. Per-form question copy and option descriptions are form variants of the same
   ID. All copy is migrated from legacy `src/i18n.ts`, `src/data/questions.json` and
   `src/data/styles.json` with the legacy fallback rules (for example English option
   descriptions never vary by form). A completeness test fails when any rendered ID lacks a
   message in any locale. Internal IDs are never rendered; a missing message renders an empty
   product-safe string in production. The locale switcher, `<html lang>` and document title
   follow legacy.
2. **Questionnaire (5A).** Every click computes the next selection with
   `updatePendingSelection` and commits it immediately through `applyAnswer`, as the legacy app
   stored each click. Legacy semantics are kept: single-select options replace each other, a
   selected single option or exclusive option cannot be toggled off, the selection cap disables
   further non-exclusive options, and an untouched exclusions question starts on "none".
   Click order of multi-select answers is tracked by the web layer because the core stores
   canonical order. Navigation walks interactive questions in model order even after the flow
   is complete (for "adjust answers"); results open only from the last interactive question,
   whose button reads "看結果" / "Show results" / "結果を見る". Focus moves to the new heading on
   every phase or step change.
3. **Persistence (5A).** The web envelope `ramen-style-today-next.state.v1` stores
   `{ envelopeVersion, savedAt, phase, locale, questionId?, classification, answerOrder }` where
   `classification` is the core `StoredClassificationPayloadV1` (with its cursor only while the
   flow is incomplete) and `questionId` is the reviewed question of a complete flow. On first
   load without an envelope, the legacy key `ramen-style-today.state.v1` is read (never written
   or deleted), migrated through `restoreClassification({ kind: 'legacy-unversioned' })`, and
   its phase, step index, locale and click order are mapped as the legacy app would restore
   them. A state that cannot reach a complete result is never restored into the results phase.
   Unreadable envelopes are preserved under a quarantine key instead of being deleted. All
   storage access is guarded; failures show the legacy "progress not saved" notice.
4. **Results (5B).** Lead heading, summary, confidence, descriptor, low-confidence notice,
   blocked-lead notice, adjust/restart actions, up to three primary cards with bonus/penalty
   reasons, catalog recommendations and the per-question breakdown (first card open),
   alternatives, and the legacy "no results" branch when every primary is blocked.
   Confidence and low confidence come from the core when it reports post-exclusion values;
   until then a web presentation adapter recomputes them over the displayed lists from the
   compiled scoring policy (no hard-coded constants).
5. **Catalog (4A).** Legacy `src/data/catalog.json` is migrated into a validated adapter with
   explicit store and item priorities that record the legacy file order (item priority breaks
   equal match weights; store order follows the ranked items); recommendations use the
   legacy weights (style 1, core 2, subtype 3), two items per store and two stores, and
   structured match-reason message IDs.
6. **Finder (4B).** Legacy `public/ramen-map/data/*.json` is copied byte-for-byte to
   `apps/web/public/ramen-map/data/`. The 18-style → 16-code bridge moves into a validated
   adapter; the Leaflet map, region select, style select, search, shop list, detail panel,
   https-only links and the build-time validator are ported. Date-only values are parsed as
   calendar days and formatted in UTC, and timestamps are formatted in Asia/Taipei, so every
   time zone shows the zh-TW/Asia/Taipei rendering. Ordering keeps the explicit `zh-Hant`
   collation, which does not depend on browser locale.
7. **Tests (5C).** Unit and component tests for every adapter; Playwright tests for a full
   quiz → results → Finder path in each locale, legacy payload restore, blocked-lead cases and
   a side-by-side comparison with the running legacy app.

## Non-goals

No change to classification definitions, scoring, eligibility or Finder shop records. No
deployment. Ratings, prices and analytics from the separate shop-finder are not added.
