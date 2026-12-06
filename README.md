# Ramen Style Today Next

`ramen-style-today-next` 是 Ramen Style Today 的下一代 monorepo。它會以分批遷移方式重建分類底層架構，讓規則更容易修改、驗證、追蹤和除錯，同時保留現有產品流程與結果行為。

## Current status

本 repository 已統整 `ramen-style-today`（測驗與評分）、`ramen-shop-finder`（店舖 Excel 數據流程）及 `ramen-analytics`（數據儀表板）。Batch 0 至 3C 已完成；Web、Data 與 Parity 三批已實作並通過驗證，等待正式 cutover。

- 評分核心以原版 `eebf00b` 的全部有效答案組合逐一對照：369,966 組答案 × 64 個排除類別，加上多選次序對照，共 24,377,268 次比較，0 差異。
- 店舖數據沿用原版 30 間台中店（經網上來源核實為真實店舖），未作修改；`ramen-shop-finder` 的 31 間模擬資料未遷移。
- 事件記錄預設關閉；只有設定 `VITE_ANALYTICS_ENDPOINT` 才會送出，且不包含個人資料。
- 正式伺服器尚未架設；`tools/db` 提供只綁定 127.0.0.1 的臨時 SQLite 資料庫與 collector 作測試。

舊版 production 與行為基準仍在 [`AnsonHui6040/ramen-style-today`](https://github.com/AnsonHui6040/ramen-style-today)，凍結比較基準為 commit `eebf00b`。

## Workspace

```text
apps/web/                         React 問卷、結果、catalog、Finder 地圖、三語、瀏覽器儲存、事件記錄
apps/analytics/                   Next.js 數據儀表板（v2 事件、8 題問卷）
packages/classification-core/     純 TypeScript 分類 contracts、compiler 與 runtime
packages/quiz-events/             v2 事件 contract、驗證、CSV 與 tracker
data/shops/                       店舖 Excel（編輯來源）與產生的 region JSON
tools/shops/                      Excel → JSON 轉換與嚴格驗證
tools/db/                         臨時 SQLite 資料庫與本機 collector（只作測試）
tools/parity/                     新舊輸出比較，包括全量對照
tools/migration/                  migration ledger
tools/documentation/              分類索引與 manifest 產生器
docs/                             架構、分類、決策與遷移文件
```

## Running locally

需要 Node.js 24。

```bash
npm ci
npm run verify                    # lint、測試、typecheck、build、parity、店舖驗證、ledger
npm run dev                       # Web：http://127.0.0.1:4173
npm run analytics:dev             # 儀表板
npm run shops:build               # Excel → data/shops/generated
npm run shops:check               # 店舖數據嚴格驗證

# 臨時資料庫與事件測試
npm run db:init && npm run db:load-shops
npm run db:collector -- --port 8787 --allow-origin http://127.0.0.1:4173
VITE_ANALYTICS_ENDPOINT=http://127.0.0.1:8787/collect npm run dev
npm run db:stats && npm run db:export-csv

# 全量對照（需要原版 checkout，於 eebf00b 且沒有未提交修改）
npm run parity:exhaustive:legacy -- --legacy-checkout /path/to/ramen-style-today
npm run parity:exhaustive:check   # 不需原版，以凍結 digest 驗證新版
```

## Documentation

- [Architecture design](docs/superpowers/specs/2026-07-11-classification-architecture-design.md)
- [Batch 1 implementation plan](docs/superpowers/plans/2026-07-11-batch-1-compiler-foundation.md)
- [Batch 2A question-flow specification](docs/superpowers/specs/2026-07-13-batch-2a-questions-flow-design.md)
- [Canonical classification index](docs/classification/index.md) ([machine manifest](docs/classification/manifest.json), [change map](docs/classification/change-map.md))
- [Legacy baseline](docs/migration/baseline.md)
- [Migration ledger](docs/migration/ledger.md) ([machine source](docs/migration/ledger.json))
- [Repository rules](AGENTS.md)
- [Rights notice](RIGHTS.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## Migration rule

每一批只遷移一個可獨立驗證的責任範圍。新舊 parity、資料驗證、測試、lint、build 和相關文件索引全部通過後，才可進入下一批。舊 repo 在正式 cutover 前保持可部署和不受新架構影響。

## Rights

本 repository 公開供展示與審閱，但未提供開源授權。詳見 [RIGHTS.md](RIGHTS.md)。
