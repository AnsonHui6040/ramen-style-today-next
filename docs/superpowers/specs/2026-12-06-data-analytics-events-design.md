# Shop Data, Quiz Events, Analytics and Local Database Design

**Status:** approved; implemented on branch `unified-data` (ledger batch `Data`, in progress)

**Date:** 2026-12-06

**Approval:** Owner delegated goal-setting and approval to the implementing agent on 2026-12-06.

**Sources (read-only):**

- `AnsonHui6040/ramen-style-today@eebf00b7ddfbbe6f01ff598e57f1e17197068a37` — `public/ramen-map/data/*.json` (canonical shop data)
- `AnsonHui6040/ramen-shop-finder@238ac3476d3639344a5e1e62510277be7b25e539` — `data/excel/*.xlsx`, `scripts/build-data.mjs`, `data/style/type-profiles.json`
- `AnsonHui6040/ramen-analytics@2241dbc9426f929d37d10e8bbd51188bf27219a7` — Next.js dashboard and `scripts/export-dynamodb-events.mjs`

## Purpose and boundaries

Bring shop data, the analytics dashboard and the quiz event contract into the
monorepo, aligned with the 8-question taxonomy (`form`, `archetype`, `tare`,
`source`, `body`, `noodle`, `signature`, `exclusions`; 18 display styles,
54 core types, 270 subtypes), and add a temporary local database for testing.

Fixed decisions:

- Canonical shop data is the legacy app's 30 Taichung shops plus 22 region
  files. No shop record is modified.
- The 31 Taichung shops in shop-finder's workbook are simulated and are **not**
  migrated; neither are its placeholder `shops_manual_add` / `shops_ai_raw`
  rows. The other 21 counties stay empty (district seed lists only).
- Shops keep the 16 four-letter finder codes (`[CR][KW][LH][FT]`).
- v1 (39-question) events are archived where they are and are not converted.
- Nothing is deployed. The collector and database are local-only stand-ins for
  a future hosted service.

Out of scope: `apps/web` wiring of the tracker (owned by the Web slice),
classification-core changes, hosting.

## 1. Shop data (`data/shops`, `tools/shops`)

**Editing format.** One workbook per county, `data/shops/excel/NN-<regionCode>.xlsx`,
with shop-finder's sheet structure: `使用說明`, `shops_main`, `shops_manual_add`,
`shops_ai_raw`, `meta`, `style_lookup`, `district_area_seed`. The 29 shop
columns are shop-finder's; `meta` gains `last_update` (region `updatedAt`) and
`publish_schema` (`curated` for counties with shops, `finder-seed` for
district-only counties). Workbooks were generated once from the legacy JSON by
`tools/shops/legacy-import.ts` (district seeds and owner notes from the
shop-finder workbooks).

**Build.** `npm run shops:build` reads every workbook and writes
`data/shops/generated/*.json`: the 22 region files, `meta.json`
(`metaUpdatedAt` from `data/shops/publish.json`) and `type-profiles.json`.
Output is byte-identical to the legacy files, including their two layouts:
Prettier-style compact JSON for curated regions and `JSON.stringify(…, null, 2)`
for finder-seed regions. `npm run shops:check` fails on any error diagnostic or
when the committed output is stale; `npm run shops:parity` compares SHA-256
hashes against `data/shops/legacy-baseline.json`.

**XLSX.** A dependency-free OOXML reader/writer (`tools/shops/xlsx`, node:zlib)
replaces SheetJS `xlsx@0.18.5` (unpatched prototype-pollution and ReDoS
advisories; the fixed builds are not on npm). `exceljs` was rejected (7 moderate
advisories, 169 packages). The reader handles shared and inline strings,
phonetic runs, `_xHHHH_` escapes, 1900/1904 dates and namespace prefixes, and
rejects DTDs. Writes are deterministic.

**Validation** (errors unless noted): required fields; shop_id format and
uniqueness across all workbooks; https-only `website`, `map_url`,
`source_urls`; `source_urls` must include the website and an OpenStreetMap
source; allowed style codes and `style_codes ⊇ style_code`; coordinates inside
Taiwan and the county bounding box; `map_url` coordinates equal to lat/lng;
district contained in the address; placeholder names rejected; status values;
ISO `last_verified` (Excel serials converted); meta checks including the
default map centre. Warnings: region name missing from address, district not in
`district_area_seed`, unpublished finder columns filled in, style_lookup drift,
and OpenStreetMap IDs cited by more than one shop (the existing case:
`node/8535099625` for `tcg-north-tsunzanro` and `tcg-north-hajimen-enji`).

**shop-finder bugs fixed.** A blank `review_flag` in `shops_manual_add` was
treated as approved; only `approved` publishes now. `a || b` column fallbacks
discarded zeros (`rating_count = 0`); only blank cells fall through now.

## 2. Quiz event contract v2 (`packages/quiz-events`)

Framework-free TypeScript. Envelope: `eventId` (random UUID), `eventType`,
`schemaVersion: 2`, `app` (`quiz` | `finder`), `appVersion`,
`questionnaireVersion`, `resultVersion`, `quizRunId`, `locale`
(`zh-TW` | `en` | `ja`), `createdAt` (UTC), `isTest`, `payload`.

| Event | Payload |
| --- | --- |
| `quiz_started` | `entry`: `home` \| `retake` |
| `quiz_completed` | `answers` in click order (`questionId`, `optionIds`); `result`: primary style/core type/subtype/score/confidence, up to 5 alternatives, `lowConfidence`, blocked summary (lead style, blocked styles, exclusion options, no-primary / no-candidate flags) |
| `quiz_feedback_submitted` | `rating` 1–5 |
| `finder_filter_changed` | `regionCode`, `styleFilterId`, `resultCount` |
| `finder_shop_selected` | `regionCode`, `shopId`, `surface` |
| `finder_outbound_clicked` | `regionCode`, `shopId`, `linkKind` |

Quiz events require `quizRunId`; finder events may carry one as an optional
link. Privacy: per-run random IDs only, no session or device IDs, no free text
(the v1 feedback comment is gone), unknown fields are rejected.

The catalog (`src/generated/catalog.ts`) is generated from classification-core
(`npm run quiz-events:catalog`, checked in `verify`) so producers and consumers
validate answers and result hierarchy without loading the model. Versions:
`questionnaireVersion = <question model version>+<semantic hash prefix>`,
`resultVersion = <classification model version>+<data version prefix>`.

`createTracker({ endpoint })` is a no-op without an endpoint, accepts only
https (or http on loopback), validates every event before sending, and posts
with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`.

The CSV layout shared by the database export, the DynamoDB export and the
dashboard is one row per event: `event_id, event_type, schema_version, app,
app_version, questionnaire_version, result_version, quiz_run_id, locale,
created_at, is_test, payload` (payload as JSON).

`@ramen-style/quiz-events/testing` provides fixtures and a seeded synthetic
traffic generator that scores answers with the real classification model.

## 3. Analytics dashboard (`apps/analytics`)

Next.js 16 static export (webpack build, because workspace packages use
NodeNext `.js` specifiers), React 19, Recharts, PapaParse. Uploaded CSVs are
parsed in the browser and never sent anywhere. Each row is validated against the
v2 contract and catalog; rejected rows are listed under data quality.

Views: KPIs (runs, completion, feedback, rating, confidence, low confidence,
exclusion impact, answer reordering, finder events), daily runs, primary style,
family, intensity, top core types, confidence buckets, excluded ingredients,
blocked styles, ratings, per-question option distribution for the 8 questions,
version comparison, a separate Finder section, data quality and a run table.
Filters: app version, locale, primary style, date range, include test traffic.

**v1 bugs fixed.** Finder events no longer create or alter quiz runs. Test
traffic is identified only by `isTest`; the v1 regex matched any value
containing `k6`. The DynamoDB export pages with `--max-items`/`--starting-token`
and an explicit 64 MiB per-page buffer instead of auto-paginating the whole
table into Node's default 1 MiB `execFileSync` buffer, and it skips v1 items.
All 39-question hard-codes and the v1 axis model are removed; a v1 export is
recognised and refused with an explanation.

## 4. Temporary local database (`tools/db`)

`node:sqlite`, default file `.local/db/ramen-local.sqlite` (git-ignored).

- Reference tables: `finder_codes` (16), `display_styles` (18), `core_types`
  (54), `questions` (8), `question_options`.
- Shops: `regions`, `region_districts`, `shops`, `shop_codes`, `shop_sources`,
  loaded from `data/shops/generated`.
- `events`: append-only (UPDATE/DELETE triggers abort), unique `event_id`,
  JSON-checked payload; `ingest_log` records accepted/duplicate/rejected counts
  and rejection codes without storing rejected input.
- Views: `quiz_runs` (quiz events only), `quiz_results`, `quiz_answers` (click
  order), `finder_events` (joined to shops).

Commands: `npm run db:init`, `db:load-shops`, `db:ingest <files>`,
`db:export-csv`, `db:stats`, `db:collector`. The collector (node:http) always
binds to `127.0.0.1`, accepts `POST /collect` with one event or a batch of up to
100 (256 KiB), validates each event, answers CORS only for loopback origins
(plus explicit `--allow-origin`), and exposes `GET /health`.

## Verification

- `npm run shops:parity`: 24/24 generated files byte-identical to the legacy
  baseline; also confirmed with a direct byte comparison against the legacy
  checkout and after a LibreOffice open/save round trip of all 22 workbooks.
- `tools/shops` tests: xlsx layer, committed-data parity, JSON → workbook → JSON
  round trip for all regions, validator negatives and both bug fixes.
- `packages/quiz-events` tests: contract, catalog, tracker, CSV, synthetic
  events built from real classification outcomes.
- `tools/db` end-to-end test: synthetic events → collector → SQLite → CSV →
  analytics parser, compared with numbers computed directly from the generator.
- `apps/analytics` tests: parser, run building, the three v1 bug fixes, filters
  and the DynamoDB pagination.
- `npm run verify` (now including `shops:check`, `shops:parity`,
  `quiz-events:catalog:check`, the analytics typecheck and build).
