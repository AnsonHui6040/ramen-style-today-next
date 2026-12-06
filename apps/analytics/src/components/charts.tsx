'use client'

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import type { CountRow, DailyRow } from '../lib/view'
import { integer, percent } from '../lib/format'

/** Horizontal bars as plain HTML: readable labels, no chart library needed. */
export function BarList({ rows, empty = '沒有資料', limit }: {
  readonly rows: readonly CountRow[]
  readonly empty?: string
  readonly limit?: number
}) {
  const shown = limit ? rows.slice(0, limit) : rows
  if (shown.length === 0 || shown.every(({ count }) => count === 0)) return <p className="empty">{empty}</p>
  const max = Math.max(...shown.map(({ count }) => count), 1)
  return (
    <ul className="bar-list">
      {shown.map((row) => (
        <li key={row.id}>
          <span className="bar-label" title={row.id}>{row.id}</span>
          <span className="bar-track" aria-hidden="true">
            <span className="bar-fill" style={{ width: `${(row.count / max) * 100}%` }} />
          </span>
          <span className="bar-value">{integer(row.count)} · {percent(row.share)}</span>
        </li>
      ))}
    </ul>
  )
}

const series = { runs: '#2f6f9f', completed: '#d9822b' }

export function DailyChart({ rows }: { readonly rows: readonly DailyRow[] }) {
  if (rows.length === 0) return <p className="empty">沒有資料</p>
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={[...rows]} margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={36} />
          <Tooltip />
          <Legend />
          <Bar dataKey="runs" name="測驗次數" fill={series.runs} />
          <Bar dataKey="completedRuns" name="完成" fill={series.completed} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
