# Exhaustive Legacy Parity Design

**Status:** approved; implementation authorized

**Approval:** Owner delegated goal-setting and approval to the implementing agent on 2026-12-06.

**Date:** 2026-12-06

**Frozen legacy source:** `ramen-style-today` commit `eebf00b7ddfbbe6f01ff598e57f1e17197068a37`, tree `3e527de876cfeccfd3154ddc492830d71c4cfd9a`

**Ledger batch:** `Parity` (in-progress)

## Goal

The accepted Batch 3B and 3C parity corpora are bounded samples. This batch proves the
classification core against the real frozen legacy application for every valid
completed answer set and every exclusion selection, and records the flow, selection and
restore surfaces the web product reaches through the core. The acceptance bar is that
everything a user can see on the legacy results page (results, alternatives, scores,
breakdowns, bonus and penalty rules, catalog items, displayed confidence, the
low-confidence flag, and the blocked-lead warning) is identical.

## Core fix

The exhaustive comparison found three visible differences in the accepted core. They
are fixed in place; scoring arithmetic, ranking, the compiled policies and every accepted
identity (question, style, scoring-policy and eligibility-policy hashes, the global
classification model and all accepted fixture manifests) are unchanged.

1. **Displayed confidence after eligibility.** Legacy partitions the ranking by the
   selected exclusions and only then runs `withConfidence` over each displayed list, so a
   style that moves up because another style is blocked gets a confidence computed from
   its new neighbour. Eligibility now recomputes `candidate.confidence` with the accepted
   scoring confidence policy over the eligible displayed list it belongs to and records
   `confidenceTrace` and `displayPosition`. Candidates that are not displayed (blocked
   candidates, the blocked lead, eligible candidates beyond the limits) carry `null`.
   The legacy blocked lead shows a placeholder confidence of 0; the core reports `null`.
2. **Low confidence after eligibility.** `EligibilityOutcome.lowConfidence` (and
   `trace.lowConfidence`) evaluates the accepted legacy rule over the eligible displayed
   primary results: no result, displayed confidence below 72, or a lead under 5 points.
   The comparison keeps legacy's floating-point behaviour (a 68.6 / 63.6 gap counts as
   under 5), which the exhaustive run counts as `floatGapQuirk`.
3. **Click order.** Multi-select order never changes a score, ranking or confidence, but
   legacy explanation evidence lists the answers in click order. Validated completed
   answers now keep the caller's selection order (in canonical question order) instead of
   the canonical option order used for flow identity. The web must pass click order to
   keep evidence order identical.

`ScoringOutcome` keeps the pre-eligibility confidence; consumers that display results
must read `EligibilityOutcome.results[].confidence` and `EligibilityOutcome.lowConfidence`.

## Batch evaluator

`createClassificationEvaluator(model)` verifies a classification model once (accepted
identity, trusted scoring structure, eligibility-policy identity) and returns an
evaluator with `score`, `evaluateEligibility` and `evaluateExclusionVariants`. Every
method returns exactly what `scoreCompletedAnswers` / `evaluateEligibility` return for
the same inputs (tested), without repeating model verification and snapshot cloning.
`evaluateExclusionVariants` scores once and evaluates many exclusion selections, which
is valid because the compiled flow proves `exclusions` has no dependencies or dependents
and no scoring input reads it; the evaluator checks that proof and otherwise falls back
to scoring each variant. The entry point stays browser-neutral and is exported from the
package root.

## Exhaustive answer space

`tools/parity/exhaustive` enumerates every completed answer set the legacy flow accepts
(`toCompletedAnswers` is the oracle) for the ten reachable form/archetype pairs:
369,966 answer sets. The eight exclusion options reduce to six blocking tags because
`beef` and `shrimp-crab` block nothing in the accepted policy; exclusions are a pure
post-scoring filter. The 256 literal exclusion selections (none plus every non-empty
subset of the eight options) therefore fall into 64 effective classes, and each answer
set is compared under all 64 classes: 23,677,824 answer/exclusion pairs. For every answer
set with more than one multi-select answer, the other click orders are compared under
one rotating exclusion class.

The legacy side runs the real frozen modules (`src/domain/schema.ts`,
`src/lib/scoring/scorer.ts`, `src/lib/catalog/enricher.ts` and their data) from an
absolute, clean checkout whose HEAD, tree, origin and source hashes are verified before
any comparison. Nothing legacy is transcribed. The new side runs the public core through
the batch evaluator; catalog items come from a 270-row `(style, core, subtype)` table
extracted from the legacy enricher, because catalog mapping is an adapter and not part
of the core.

Both sides are projected to `exhaustive-parity-projection-v1` (see `projection.ts`) and
compared as exact strings. The 727 chunks (at most 512 answer sets) are processed by
four worker threads. Each chunk records the SHA-256 of the legacy projection lines and of
the click-order lines, so the frozen fixture
`tools/parity/fixtures/exhaustive/legacy-digests.json` lets the new engine be checked
offline without the legacy checkout.

### Literal selections

The 64-class factorisation is proven twice: by construction (only blocking tags reach
the eligibility policy, `beef`/`shrimp-crab` select no rule) and by running the real
legacy app on randomly ordered literal selections. The `all256` mode compares the new
engine for every literal selection (94,711,296 pairs) against the legacy line of its
class, and re-runs the real legacy scorer on 1 in 32 literal pairs with a shuffled click
order to confirm it returns the class line.

## Flow, selection and restore surfaces

`tools/parity/legacy-flow` ports the claude line's flow parity harness onto this line's
APIs. The legacy side extracts verbatim top-level helpers from the frozen `src/App.tsx`
(restore, forced answers, reset rules) and the legacy question configuration; the new
side drives `questionModel`, `evaluateFlow`/`applyAnswer` and `restoreClassification`.
Tables cover questions, offered options, forced answers, navigation, every single click
from every reachable selection state, reset rules and completion validation; restore
covers 58,478 raw storage values. Every row is either identical or assigned to a named,
bounded class decided from legacy facts only (`classify.ts`, `restore-classify.ts`):

- `canonical-order`: same selections; this line stores multi-select answers in option
  order (Batch 2A).
- `unreachable-question`, `synthetic-start-state`, `synthetic-completion-input`: inputs
  the legacy UI cannot produce.
- `exclusive-reclick`: clicking an already selected exclusive option; legacy keeps it,
  the web toggle deselects it.
- restore `repaired-stale-answers`, `rejected-malformed-storage`,
  `rejected-non-ui-storage`, `forced-answer-written`, `exclusions-not-defaulted`: the
  approved Batch 2B strict legacy-lineage restore and repair rules.

`unclassified` fails the legacy run. The fixture
`tools/parity/fixtures/legacy-flow/legacy-flow-digests.json` freezes the legacy and new
digests, class counts and per-scenario categories.

## Extraction on Linux

Accepted extractor sources (`tools/parity/shared/authoring.ts`, `contracts.ts` and every
`extract.ts`) are hashed into accepted fixture manifests and stay byte-identical. Linux
support is an adapter: `tools/parity/shared/host-toolchain.ts` resolves an explicit legacy
root and a Linux network sandbox (`linux-network-sandbox.sh`, `unshare -n`), and
`run-extractor.ts` runs the unchanged extractor with that host toolchain. The
dirty-tree, commit, tree and lockfile checks are unchanged.

## Commands and verification

```text
npm run parity:exhaustive:legacy   # all 727 chunks vs the legacy checkout (LEGACY_CHECKOUT)
npm run parity:exhaustive:all256   # every literal selection, 1/32 literal legacy re-runs
npm run parity:exhaustive:check    # offline: all chunks vs the frozen digests
npm run parity:exhaustive:sample   # offline: 15 sampled chunks (in verify)
npm run parity:legacy-flow         # flow and restore vs the legacy checkout
npm run parity:legacy-flow:check   # offline: flow tables and every restore row
npm run parity:legacy-flow:sample  # offline: flow tables and 1/16 restore rows
```

`npm run verify` runs two sampled offline checks. `parity:exhaustive:sample` checks 15
of the 727 chunks against the frozen digests: every chunk of the six small pairs plus the
first and last chunk of each of the four large pairs (`exhaustive.test.ts` additionally
checks the two smallest chunks inside `npm test`). The flow sample (every flow table
and one in sixteen restore rows) runs inside `npm test` through `legacy-flow.test.ts`,
so it is not repeated as a separate step. The full offline checks and the legacy runs
are explicit commands because they take minutes to hours.
