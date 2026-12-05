'use client'

import { useMemo, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react'

import { eventCsvColumns, eventToCsvRecord, quizCatalog } from '@ramen-style/quiz-events'

import { buildDataset, parseEventRecords, type ParsedFile } from '../lib/dataset'
import { decimal, integer, percent, shortId } from '../lib/format'
import { readCsvFile } from '../lib/load-csv'
import { buildView, defaultFilters, NO_ELIGIBLE_STYLE, type DashboardFilters } from '../lib/view'
import { BarList, DailyChart } from './charts'

function Section({ title, note, children }: { readonly title: string; readonly note?: string | undefined; readonly children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {note ? <p className="note">{note}</p> : null}
      {children}
    </section>
  )
}

function Kpi({ label, value, hint }: { readonly label: string; readonly value: string; readonly hint?: string | undefined }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {hint ? <span className="kpi-hint">{hint}</span> : null}
    </div>
  )
}

function Select({ label, value, options, onChange }: {
  readonly label: string
  readonly value: string
  readonly options: readonly string[]
  readonly onChange: (value: string) => void
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="all">全部</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  )
}

export function Dashboard() {
  const [files, setFiles] = useState<readonly ParsedFile[]>([])
  const [filters, setFilters] = useState<DashboardFilters>(defaultFilters)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  const dataset = useMemo(() => buildDataset(files), [files])
  const view = useMemo(() => buildView(dataset, filters), [dataset, filters])
  const update = (patch: Partial<DashboardFilters>) => setFilters((current) => ({ ...current, ...patch }))

  async function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const parsed: ParsedFile[] = []
      for (const file of Array.from(list)) {
        const csv = await readCsvFile(file)
        const result = parseEventRecords(csv.records, csv.fileName)
        parsed.push({
          ...result,
          issues: [...csv.parseErrors.map((message) => ({ code: 'CSV_PARSE_ERROR', severity: 'error' as const, fileName: csv.fileName, message })), ...result.issues],
        })
      }
      setFiles((current) => [...current, ...parsed])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  async function loadSample() {
    setBusy(true)
    setError(null)
    try {
      // Loaded on demand: the generator pulls in the classification model.
      const { generateSyntheticRuns } = await import('@ramen-style/quiz-events/testing')
      const shops = ['sample-shop-1', 'sample-shop-2', 'sample-shop-3'].map((shopId) => ({ regionCode: 'taichung', shopId }))
      const events = generateSyntheticRuns({ runs: 240, seed: 2026, testShare: 0.08, shops, appVersions: ['0.1.0', '0.2.0'] })
        .flatMap(({ events: runEvents }) => runEvents)
      setFiles([parseEventRecords(events.map(eventToCsvRecord), 'synthetic-sample.csv')])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragging(false)
    void addFiles(event.dataTransfer.files)
  }

  const { kpis } = view
  return (
    <main>
      <header className="page-header">
        <div>
          <h1>拉麵風格測驗 · 數據分析</h1>
          <p className="note">
            v2 事件（8 題問卷 {quizCatalog.questionnaireVersion}，結果模型 {quizCatalog.resultVersion}）。
            檔案只在瀏覽器內解析，不會上傳。v1（39 題）資料已封存，不會轉換。
          </p>
        </div>
      </header>

      <section
        className={`card upload${dragging ? ' dragging' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <p>拖放事件 CSV（欄位：{eventCsvColumns.join(', ')}），或</p>
        <div className="actions">
          <label className="button">
            選擇檔案
            <input type="file" accept=".csv,text/csv" multiple hidden onChange={(event: ChangeEvent<HTMLInputElement>) => {
              void addFiles(event.target.files)
              event.target.value = ''
            }} />
          </label>
          <button type="button" className="button secondary" onClick={() => void loadSample()}>載入合成範例資料</button>
          {files.length ? <button type="button" className="button secondary" onClick={() => setFiles([])}>清除</button> : null}
        </div>
        {busy ? <p className="note">處理中…</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        {dataset.files.length ? (
          <ul className="file-list">
            {dataset.files.map((file, position) => (
              <li key={`${file.fileName}-${position}`}>{file.fileName}：{integer(file.rows)} 列，接受 {integer(file.accepted)}，拒絕 {integer(file.rejected)}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="card filters" aria-label="篩選">
        <Select label="App 版本" value={filters.appVersion} options={view.options.appVersions} onChange={(appVersion) => update({ appVersion })} />
        <Select label="語系" value={filters.locale} options={view.options.locales} onChange={(locale) => update({ locale })} />
        <Select label="主要風格" value={filters.styleId} options={view.options.styleIds} onChange={(styleId) => update({ styleId })} />
        <label className="field"><span>開始日期</span><input type="date" value={filters.dateFrom} onChange={(event) => update({ dateFrom: event.target.value })} /></label>
        <label className="field"><span>結束日期</span><input type="date" value={filters.dateTo} onChange={(event) => update({ dateTo: event.target.value })} /></label>
        <label className="field checkbox">
          <input type="checkbox" checked={filters.includeTest} onChange={(event) => update({ includeTest: event.target.checked })} />
          <span>包含測試流量（isTest）</span>
        </label>
      </section>

      <section className="kpis" aria-label="主要指標">
        <Kpi label="測驗次數" value={integer(kpis.runs)} hint={kpis.excludedTestRuns ? `已排除 ${integer(kpis.excludedTestRuns)} 次測試` : undefined} />
        <Kpi label="完成" value={integer(kpis.completedRuns)} hint={`完成率 ${percent(kpis.completionRate)}`} />
        <Kpi label="回饋" value={integer(kpis.feedbackRuns)} hint={`回饋率 ${percent(kpis.feedbackRate)}`} />
        <Kpi label="平均評分" value={decimal(kpis.averageRating)} hint="1–5" />
        <Kpi label="平均信心" value={decimal(kpis.averageConfidence, 1)} hint={`低信心 ${percent(kpis.lowConfidenceRate)}`} />
        <Kpi label="排除影響" value={percent(kpis.blockedRate)} hint={`無可推薦 ${percent(kpis.noEligibleRate)}`} />
        <Kpi label="回頭修改答案" value={percent(kpis.reorderedRate)} hint="作答順序與題目順序不同" />
        <Kpi label="找店事件" value={integer(kpis.finderEvents)} hint={`資料問題 ${integer(kpis.errorIssues)}`} />
      </section>

      <div className="grid">
        <Section title="每日測驗" note="依每次測驗的第一個事件日期（UTC）。">
          <DailyChart rows={view.daily} />
        </Section>
        <Section title="主要風格" note={`18 種顯示風格；「${NO_ELIGIBLE_STYLE}」表示排除條件後沒有可推薦的風格。`}>
          <BarList rows={view.styles} />
        </Section>
        <Section title="風格家族">
          <BarList rows={view.families} />
        </Section>
        <Section title="濃淡強度">
          <BarList rows={view.intensities} />
        </Section>
        <Section title="核心類型（前 15）" note="54 種核心類型 = 風格 × 清爽／標準／濃厚。">
          <BarList rows={view.coreTypes} />
        </Section>
        <Section title="結果信心分數">
          <BarList rows={view.confidence} />
        </Section>
        <Section title="排除的食材" note="exclusions 題的選項，比例以完成的測驗為分母。">
          <BarList rows={view.exclusions} />
        </Section>
        <Section title="被排除的風格">
          <BarList rows={view.blockedStyles} empty="沒有風格被排除" />
        </Section>
        <Section title="回饋評分">
          <BarList rows={view.ratings} />
        </Section>
      </div>

      <Section title="各題作答分布" note="複選題的比例加總可超過 100%；分母是回答該題的完成測驗數。">
        <div className="question-grid">
          {view.questions.map((question, position) => (
            <div key={question.questionId} className="question">
              <h3>{position + 1}. {question.questionId} <small>（{question.selection === 'single' ? '單選' : '複選'}，{integer(question.answeredRuns)} 人回答）</small></h3>
              <BarList rows={question.options} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="版本比較">
        <table>
          <thead><tr><th>App 版本</th><th>測驗</th><th>完成</th><th>完成率</th><th>回饋率</th><th>平均評分</th></tr></thead>
          <tbody>
            {view.versions.map((row) => (
              <tr key={row.appVersion}>
                <td>{row.appVersion}</td><td>{integer(row.runs)}</td><td>{integer(row.completedRuns)}</td>
                <td>{percent(row.completionRate)}</td><td>{percent(row.feedbackRate)}</td><td>{decimal(row.averageRating)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="找店（Finder）" note="Finder 事件獨立統計，不會算成測驗次數；帶 quizRunId 的事件只代表與某次測驗相關。">
        <div className="grid">
          <div><h3>事件類型</h3><BarList rows={view.finder.byType} /></div>
          <div><h3>縣市</h3><BarList rows={view.finder.regions} /></div>
          <div><h3>外連類型</h3><BarList rows={view.finder.outboundByKind} /></div>
        </div>
        <p className="note">與測驗相關的事件：{integer(view.finder.linkedToQuizRun)} / {integer(view.finder.events)}</p>
        <table>
          <thead><tr><th>縣市</th><th>店家 ID</th><th>點選</th><th>外連</th></tr></thead>
          <tbody>
            {view.finder.shops.slice(0, 30).map((row) => (
              <tr key={`${row.regionCode}/${row.shopId}`}><td>{row.regionCode}</td><td>{row.shopId}</td><td>{integer(row.selections)}</td><td>{integer(row.outboundClicks)}</td></tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="資料品質" note="依問題代碼彙總；拒絕的列不會進入任何統計。">
        <BarList rows={view.issues} empty="沒有資料問題" />
        {dataset.issues.length ? (
          <table>
            <thead><tr><th>代碼</th><th>嚴重度</th><th>檔案</th><th>列</th><th>說明</th></tr></thead>
            <tbody>
              {dataset.issues.slice(0, 50).map((issue, position) => (
                <tr key={position}><td>{issue.code}</td><td>{issue.severity}</td><td>{issue.fileName ?? ''}</td><td>{issue.rowNumber ?? ''}</td><td>{issue.message}</td></tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Section>

      <Section title="測驗明細（前 100 筆）" note="quizRunId 是每次測驗隨機產生的 ID，不能跨次追蹤使用者。">
        <table>
          <thead><tr><th>Run</th><th>開始</th><th>版本</th><th>語系</th><th>主要風格</th><th>核心類型</th><th>信心</th><th>評分</th><th>測試</th></tr></thead>
          <tbody>
            {view.runs.slice(0, 100).map((run) => (
              <tr key={run.quizRunId}>
                <td title={run.quizRunId}>{shortId(run.quizRunId)}</td>
                <td>{run.firstSeenAt.slice(0, 16).replace('T', ' ')}</td>
                <td>{run.appVersion}</td>
                <td>{run.locale}</td>
                <td>{run.result ? run.result.primary?.styleId ?? NO_ELIGIBLE_STYLE : '未完成'}</td>
                <td>{run.result?.primary?.coreTypeId ?? ''}</td>
                <td>{decimal(run.result?.primary?.confidence ?? null, 0)}</td>
                <td>{run.rating ?? ''}</td>
                <td>{run.isTest ? '是' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </main>
  )
}
