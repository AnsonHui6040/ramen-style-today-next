// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'

import { createTranslator } from '../i18n/messages.js'
import { FinderMap } from './FinderMap.js'
import type { FinderMeta, FinderRegionData } from './finder-data.js'

function readData<T>(file: string): T {
  // jsdom tests do not expose a file URL for the module; the suite runs from the repository root.
  return JSON.parse(readFileSync(
    resolve(process.cwd(), 'apps/web/public/ramen-map/data', file),
    'utf8',
  )) as T
}

const taichung = readData<FinderRegionData>('taichung.json')
const meta = readData<FinderMeta>('meta.json')

afterEach(() => cleanup())

function renderFinder(regionData = taichung, leadStyleId = 'iekei') {
  const t = createTranslator('zh-TW')
  return render(
    <FinderMap
      leadStyleId={leadStyleId}
      heading={t('map-title')}
      body={t('map-body', { params: { style: '家系' } })}
      locale="zh-TW"
      t={t}
      initialMeta={meta}
      initialRegionData={regionData}
      interactiveMap={false}
    />,
  )
}

describe('Finder map', () => {
  test('filters published shops by the lead style, style select and search', async () => {
    const user = userEvent.setup()
    renderFinder()
    expect(screen.getByRole('combobox', { name: '縣市' })).toHaveDisplayValue('台中市 (30)')
    expect(screen.getByRole('combobox', { name: '問卷風格輪廓' })).toHaveDisplayValue('家系')
    expect(screen.getByText('21 間')).toBeInTheDocument()
    expect(screen.getByText('目前口味輪廓：家系')).toBeInTheDocument()
    expect(screen.getByText('資料更新：2026/7/9')).toBeInTheDocument()
    expect(screen.getByText('測試環境不載入互動地圖，但店家列表仍可檢查。')).toBeInTheDocument()

    await user.selectOptions(screen.getByRole('combobox', { name: '問卷風格輪廓' }), '')
    expect(screen.getByText('30 間')).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox', { name: '搜尋店名、地址或商圈' }), '一風堂')
    expect(screen.getByText('2 間')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /一風堂/ })).toHaveLength(2)
  })

  test('selects a shop and only links https destinations', async () => {
    const user = userEvent.setup()
    const [first, second] = taichung.shops
    const unsafe = {
      ...taichung,
      shopCount: 2,
      shops: [
        { ...first!, website: 'http://insecure.example.test/' },
        second!,
      ],
    }
    renderFinder(unsafe, '')
    const cards = screen.getAllByRole('button', { name: new RegExp(first!.name) })
    await user.click(cards[0]!)
    expect(cards[0]).toHaveAttribute('aria-pressed', 'true')
    const detail = document.getElementById('finder-shop-detail')!
    expect(within(detail).getByRole('heading', { name: first!.name })).toBeInTheDocument()
    expect(within(detail).getByText('營業時間請查看店家官方資訊')).toBeInTheDocument()
    expect(within(detail).getByRole('link', { name: '查看地圖（在新分頁開啟）' }))
      .toHaveAttribute('href', first!.mapUrl)
    expect(within(detail).queryByRole('link', { name: '官方資訊（在新分頁開啟）' })).toBeNull()
  })
})
