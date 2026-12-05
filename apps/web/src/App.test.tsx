// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'

import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { App } from './App.js'
import {
  legacyStateStorageKey,
  webStateStorageKey,
  type StorageLike,
} from './web-persistence.js'

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>()

  getItem(key: string) {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    this.values.set(key, value)
  }
}

beforeEach(() => {
  window.history.replaceState({}, '', '/')
})

afterEach(() => {
  cleanup()
})

async function choose(user: ReturnType<typeof userEvent.setup>, ...labels: string[]) {
  for (const label of labels) {
    await user.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }))
  }
}

async function next(user: ReturnType<typeof userEvent.setup>, label = '下一題') {
  await user.click(screen.getByRole('button', { name: label }))
}

describe('web app', () => {
  test('runs the questionnaire to legacy results with focus and history updates', async () => {
    const user = userEvent.setup()
    const storage = new MemoryStorage()
    render(<App storage={storage} />)
    expect(screen.getByRole('heading', { level: 1, name: '今天想吃哪一碗？' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '開始問卷' }))
    expect(window.location.pathname).toBe('/questionnaire')
    const firstHeading = screen.getByRole('heading', { level: 2 })
    expect(firstHeading).toHaveTextContent('Q1. 你今天想吃哪一種？')
    expect(firstHeading).toHaveFocus()
    expect(screen.getByText('第 1 / 8 題')).toBeInTheDocument()

    await choose(user, '湯拉麵')
    await next(user)
    await choose(user, '白湯')
    await next(user)
    await choose(user, '醬油')
    await next(user)
    await choose(user, '雞', '豬')
    expect(screen.getByText('可選 2 個，目前 2 個')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^鴨/ })).toBeDisabled()
    await next(user)
    await choose(user, '濃厚')
    await next(user)
    await choose(user, '中粗直')
    await next(user)
    await choose(user, '海苔 \\+ 菠菜')
    await next(user)
    expect(screen.getByRole('button', { name: /^無/ })).toHaveAttribute('aria-pressed', 'true')
    await next(user, '看結果')

    expect(window.location.pathname).toBe('/results')
    const heading = screen.getByRole('heading', { level: 2, name: '今天先吃 家系' })
    expect(heading).toHaveFocus()
    expect(screen.getAllByText('99%').length).toBeGreaterThan(0)
    const why = screen.getAllByText('為什麼會推這碗？')[0]!.closest('details')!
    expect(why).toHaveAttribute('open')
    expect(within(why).getByText('你剛剛選了「雞 / 豬」')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: '官方頁面（在新分頁開啟）' })[0])
      .toHaveAttribute('href', 'https://iekei-yamatoya.com/menu')
    expect(await screen.findByText('台中拉麵地圖')).toBeInTheDocument()
    expect(JSON.parse(storage.getItem(webStateStorageKey) ?? '').phase).toBe('results')

    await user.click(screen.getByRole('button', { name: '調整答案' }))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Q1.')
    await user.click(screen.getByRole('button', { name: '上一步' }))
    expect(window.location.pathname).toBe('/')
    expect(screen.getByTestId('answered-count')).toHaveTextContent('7')
    expect(screen.getByRole('button', { name: '繼續作答' })).toBeInTheDocument()
  })

  test('labels the last question "看結果" when a forced answer skips a step', async () => {
    const user = userEvent.setup()
    render(<App storage={new MemoryStorage()} />)
    await user.click(screen.getByRole('button', { name: '開始問卷' }))
    await choose(user, '沾麵')
    await next(user)
    await choose(user, '濃厚味噌')
    await next(user)
    expect(screen.getByText('第 4 / 8 題')).toBeInTheDocument()
    await choose(user, '魚介')
    await next(user)
    await choose(user, '濃厚')
    await next(user)
    await choose(user, '極粗')
    await next(user)
    await choose(user, '玉米 \\+ 奶油')
    await next(user)
    expect(screen.getByRole('button', { name: '看結果' })).toBeEnabled()
  })

  test('switches locale, document language and title', async () => {
    const user = userEvent.setup()
    render(<App storage={new MemoryStorage()} />)
    const switcher = screen.getByRole('group', { name: '語言' })
    await user.click(within(switcher).getByRole('button', { name: 'EN' }))
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toMatch(/^Ramen Style Today — /)
    expect(within(screen.getByRole('group', { name: 'Language' })).getByRole('button', { name: 'EN' }))
      .toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: '日本語' }))
    expect(document.documentElement.lang).toBe('ja')
  })

  test('shows the legacy notice when progress cannot be saved', async () => {
    render(<App storage={null} />)
    expect(await screen.findByRole('status')).toHaveTextContent(
      '無法儲存本機作答；你仍可繼續，但重新整理後不會保留進度。',
    )
  })

  test('reopens a complete legacy result from the root URL', async () => {
    const storage = new MemoryStorage()
    storage.setItem(legacyStateStorageKey, JSON.stringify({
      phase: 'results',
      stepIndex: 7,
      locale: 'en',
      answers: {
        form: 'tsukemen',
        archetype: 'gyokai-rich',
        tare: 'shoyu',
        source: ['fish-seafood', 'pork'],
        body: 'rich',
        noodle: 'extra-thick',
        signature: ['fish-kombu'],
        exclusions: ['fish-seafood'],
      },
    }))
    render(<App storage={storage} />)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('No visible result')
    await waitFor(() => expect(window.location.pathname).toBe('/results'))
    expect(storage.getItem(legacyStateStorageKey)).toContain('gyokai-rich')
  })

  test('redirects an incomplete results deep link to the intro', async () => {
    window.history.replaceState({}, '', '/results')
    render(<App storage={new MemoryStorage()} />)
    expect(screen.getByRole('button', { name: '開始問卷' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})
