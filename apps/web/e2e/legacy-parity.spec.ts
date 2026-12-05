import { expect, test } from '@playwright/test'

import {
  chooseOption,
  collectBrowserErrors,
  expectNoHorizontalOverflow,
  legacyStateKey,
  readFinder,
  readResults,
  screenshotPath,
  seedLegacyState,
  stubMapTiles,
  webStateKey,
} from './support.js'

interface LocaleCase {
  readonly locale: 'zh-TW' | 'en' | 'ja'
  readonly lang: string
  readonly switchLabel?: string
  readonly start: string
  readonly next: string
  readonly showResults: string
  readonly answers: readonly (readonly string[])[]
  readonly heading: string
  readonly mapTitle: string
  readonly shopCount: string
  readonly openMap: string
  readonly notFound: string
}

// One soup → paitan → shoyu path whose lead is 家系 (Iekei) in every locale.
const localeCases: readonly LocaleCase[] = [
  {
    locale: 'zh-TW',
    lang: 'zh-Hant-TW',
    start: '開始問卷',
    next: '下一題',
    showResults: '看結果',
    answers: [['湯拉麵'], ['白湯'], ['醬油'], ['雞', '豬'], ['濃厚'], ['中粗直'], ['海苔 + 菠菜']],
    heading: '今天先吃 家系',
    mapTitle: '台中拉麵地圖',
    shopCount: '21 間',
    openMap: '查看地圖（在新分頁開啟）',
    notFound: '找不到這個頁面',
  },
  {
    locale: 'en',
    lang: 'en',
    switchLabel: 'EN',
    start: 'Start',
    next: 'Next',
    showResults: 'Show results',
    answers: [
      ['Soup ramen'], ['Paitan'], ['Shoyu'], ['Chicken', 'Pork'], ['Rich'],
      ['Medium-thick straight'], ['Nori + spinach'],
    ],
    heading: 'Try Iekei today',
    mapTitle: 'Taichung ramen map',
    shopCount: '21 shops',
    openMap: 'View map (opens in new tab)',
    notFound: 'Page not found',
  },
  {
    locale: 'ja',
    lang: 'ja',
    switchLabel: '日本語',
    start: '診断を始める',
    next: '次へ',
    showResults: '結果を見る',
    answers: [
      ['汁ありラーメン'], ['白湯'], ['醤油'], ['鶏', '豚'], ['濃厚'], ['中太ストレート'],
      ['海苔 + ほうれん草'],
    ],
    heading: '今日は 家系',
    mapTitle: '台中ラーメンマップ',
    shopCount: '21 件',
    openMap: '地図を見る（新しいタブで開く）',
    notFound: 'ページが見つかりません',
  },
]

test.beforeEach(async ({ page }) => {
  await stubMapTiles(page)
})

for (const localeCase of localeCases) {
  test(`quiz → results → Finder in ${localeCase.locale}`, async ({ page }) => {
    const errors = collectBrowserErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    if (localeCase.switchLabel) {
      await page.getByRole('button', { name: localeCase.switchLabel, exact: true }).click()
    }
    await expect(page.locator('html')).toHaveAttribute('lang', localeCase.lang)
    await expectNoHorizontalOverflow(page)
    await page.screenshot({ path: screenshotPath(`${localeCase.locale}-intro`), fullPage: true })

    await page.getByRole('button', { name: localeCase.start, exact: true }).click()
    await expect(page).toHaveURL(/\/questionnaire$/)
    await expect(page.getByRole('heading', { level: 2 })).toBeFocused()
    for (const [index, labels] of localeCase.answers.entries()) {
      for (const label of labels) await chooseOption(page, label)
      if (index === 3) {
        await page.screenshot({
          path: screenshotPath(`${localeCase.locale}-question-source`),
          fullPage: true,
        })
      }
      await page.getByRole('button', { name: localeCase.next, exact: true }).click()
    }
    await page.getByRole('button', { name: localeCase.showResults, exact: true }).click()

    await expect(page).toHaveURL(/\/results$/)
    const heading = page.getByRole('heading', { level: 2, name: localeCase.heading })
    await expect(heading).toBeFocused()
    const results = await readResults(page, 'next')
    expect(results.cards[0]?.confidence).toBe('99%')
    expect(results.cards[0]?.breakdownOpen).toBe(true)
    expect(results.cards.slice(1).every(({ breakdownOpen }) => !breakdownOpen)).toBe(true)
    expect(results.notices).toEqual([])

    const finder = page.locator('.rl-finder-section')
    await expect(finder.getByRole('heading', { name: localeCase.mapTitle })).toBeVisible()
    await expect(finder.getByText(localeCase.shopCount, { exact: true })).toBeVisible()
    await expect(finder.locator('.leaflet-container')).toBeVisible()
    await expect(finder.locator('path.leaflet-interactive')).toHaveCount(21)
    const cards = finder.locator('.rl-finder-shop-card')
    await expect(cards).toHaveCount(21)
    await cards.nth(1).click()
    await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true')
    const shopName = await cards.nth(1).locator('strong').textContent()
    const detail = page.locator('#finder-shop-detail')
    await expect(detail.getByRole('heading', { name: shopName ?? '' })).toBeVisible()
    await expect(detail.getByRole('link', { name: localeCase.openMap }))
      .toHaveAttribute('href', /^https:\/\//)
    await expectNoHorizontalOverflow(page)
    await page.screenshot({ path: screenshotPath(`${localeCase.locale}-results`), fullPage: true })

    await page.reload()
    await expect(page.getByRole('heading', { level: 2, name: localeCase.heading })).toBeVisible()
    expect(await readResults(page, 'next')).toEqual(results)

    await page.goto('/finder')
    const standalone = await readFinder(page, 'next')
    expect(standalone.heading).toBe(localeCase.mapTitle)
    expect(standalone.selects[1]?.value).toBe('iekei')
    await page.screenshot({ path: screenshotPath(`${localeCase.locale}-finder`), fullPage: true })

    await page.goto('/not-a-route')
    await expect(page.getByRole('heading', { level: 2, name: localeCase.notFound })).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('blocked lead keeps the remaining primaries and explains the exclusion', async ({ page }) => {
  const errors = collectBrowserErrors(page)
  await page.goto('/results')
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('button', { name: '開始問卷', exact: true }).click()
  for (const labels of [
    ['湯拉麵'], ['清湯'], ['醬油'], ['蝦蟹', '豬'], ['平衡順口'], ['中細直'], ['魚粉 / 節香 / 昆布'],
  ]) {
    for (const label of labels) await chooseOption(page, label)
    await page.getByRole('button', { name: '下一題', exact: true }).click()
  }
  await chooseOption(page, '魚 / 魚介')
  await expect(page.getByRole('button', { name: /^無/ })).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: '看結果', exact: true }).click()

  await expect(page.getByRole('heading', { level: 2, name: '今天先吃 貝出汁' })).toBeVisible()
  const notice = page.getByTestId('blocked-lead-notice')
  await expect(notice).toContainText('有一碗本來很合，但被避開了')
  await expect(notice).toContainText('魚 / 魚介')
  const results = await readResults(page, 'next')
  expect(results.cards).toHaveLength(3)
  expect(results.alternatives).toHaveLength(2)
  await page.screenshot({ path: screenshotPath('zh-TW-blocked-lead'), fullPage: true })
  expect(errors).toEqual([])
})

test('restores a legacy result where every primary is blocked', async ({ page }) => {
  const errors = collectBrowserErrors(page)
  const legacy = {
    phase: 'results',
    stepIndex: 7,
    locale: 'en',
    answers: {
      form: 'dry',
      archetype: 'aburasoba',
      tare: 'none',
      source: ['mixed'],
      body: 'balanced',
      noodle: 'medium-thick-straight',
      signature: ['no-preference'],
      exclusions: ['pork', 'beef', 'chicken'],
    },
  }
  await seedLegacyState(page, legacy)
  await page.goto('/')
  await expect(page).toHaveURL(/\/results$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { level: 2, name: 'No visible result' })).toBeVisible()
  const results = await readResults(page, 'next')
  expect(results.cards).toEqual([])
  expect(results.alternatives).toHaveLength(3)
  await page.screenshot({ path: screenshotPath('en-all-primaries-blocked'), fullPage: true })

  expect(await page.evaluate((key) => localStorage.getItem(key), legacyStateKey))
    .toBe(JSON.stringify(legacy))
  const envelope = JSON.parse(
    await page.evaluate((key) => localStorage.getItem(key) ?? '{}', webStateKey),
  ) as { phase?: string; locale?: string }
  expect(envelope).toMatchObject({ phase: 'results', locale: 'en' })

  await page.getByRole('button', { name: 'Adjust answers', exact: true }).click()
  await expect(page).toHaveURL(/\/questionnaire$/)
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Q1. What do you want today?')
  expect(errors).toEqual([])
})

test('restores a legacy questionnaire on the step the legacy app would show', async ({ page }) => {
  const errors = collectBrowserErrors(page)
  await seedLegacyState(page, {
    phase: 'questions',
    stepIndex: 2,
    locale: 'ja',
    answers: {
      form: 'tsukemen',
      archetype: 'miso-rich',
      source: [],
      signature: [],
      exclusions: ['none'],
    },
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page).toHaveURL(/\/questionnaire$/)
  await expect(page.getByText('Step 4 / 8', { exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: screenshotPath('ja-mobile-legacy-resume'), fullPage: true })
  await page.getByRole('button', { name: '戻る', exact: true }).click()
  await expect(page.getByText('Step 2 / 8', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('restores a blocked, low-confidence legacy result on a phone', async ({ page }) => {
  const errors = collectBrowserErrors(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await seedLegacyState(page, {
    phase: 'results',
    stepIndex: 7,
    locale: 'zh-TW',
    answers: {
      form: 'soup',
      archetype: 'paitan',
      tare: 'spicy-sesame',
      source: ['mixed', 'duck'],
      body: 'rich',
      noodle: 'thin-straight',
      signature: ['nori-spinach', 'corn-butter'],
      exclusions: ['pork', 'shellfish'],
    },
  })
  await page.goto('/')
  await expect(page).toHaveURL(/\/results$/)
  await expect(page.getByTestId('low-confidence-notice')).toBeVisible()
  await expect(page.getByTestId('blocked-lead-notice')).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: screenshotPath('zh-TW-mobile-results'), fullPage: true })
  expect(errors).toEqual([])
})
