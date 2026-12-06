# Third-Party Notices

Batch 0 contains only original repository-governance and architecture documents. No third-party code, datasets, fonts, map tiles, images, or other assets have been migrated into this repository.

Future migration batches must record each third-party material here before it is committed, including its source, owner, applicable license or terms, required attribution, destination path, and verification date. The repository-level rights notice does not replace those third-party terms.

## Recorded materials

Verified on 2026-12-06.

| Material | Source and owner | License or terms | Required attribution | Destination |
| --- | --- | --- | --- | --- |
| Leaflet 1.9.4 | npm `leaflet`, Volodymyr Agafonkin and contributors | BSD-2-Clause | Keep the copyright and license notice with redistributed builds | `apps/web` dependency |
| OpenStreetMap map tiles | tile.openstreetmap.org, OpenStreetMap Foundation | OSM Tile Usage Policy; data under ODbL 1.0 | "© OpenStreetMap contributors" shown on the map | Loaded at runtime, not stored |
| Shop coordinates and source links | Compiled by the repository owner from public sources including OpenStreetMap and shops' own pages; migrated byte-for-byte from `ramen-style-today@eebf00b` `public/ramen-map/data/` | OSM-derived data under ODbL 1.0 | "© OpenStreetMap contributors" | `apps/web/public/ramen-map/data/`, `data/shops/` |
| React, React DOM | npm, Meta Platforms and contributors | MIT | Keep license notice | `apps/web`, `apps/analytics` dependencies |
| Next.js | npm `next`, Vercel and contributors | MIT | Keep license notice | `apps/analytics` dependency |
| Recharts | npm `recharts`, Recharts Group | MIT | Keep license notice | `apps/analytics` dependency |
| Papa Parse | npm `papaparse`, Matthew Holt and contributors | MIT | Keep license notice | `apps/analytics` dependency |

Before a public deployment, the built web site must ship the Leaflet notice (the minified bundle drops license comments).
