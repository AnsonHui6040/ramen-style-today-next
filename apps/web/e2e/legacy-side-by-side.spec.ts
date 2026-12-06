import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test, type Browser, type Page } from '@playwright/test'

import {
  chooseOption,
  readFinder,
  readQuestion,
  readResults,
  screenshotPath,
  seedLegacyState,
  stubMapTiles,
} from './support.js'

// Compares the next app with a running legacy app (ramen-style-today@eebf00b), for example
// `LEGACY_BASE_URL=http://127.0.0.1:5180`. Skipped when no legacy app is configured.
const legacyBaseUrl = process.env.LEGACY_BASE_URL

interface LegacyCase {
  readonly answers: Record<string, unknown>
  readonly views: Record<string, unknown>
}

const fixture = JSON.parse(readFileSync(
  resolve(import.meta.dirname, '../src/fixtures/legacy-results.json'),
  'utf8',
)) as { readonly cases: readonly LegacyCase[] }

test.skip(!legacyBaseUrl, 'LEGACY_BASE_URL is not set')

async function openLegacy(browser: Browser) {
  const page = await browser.newPage({
    baseURL: legacyBaseUrl ?? '',
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
  })
  await stubMapTiles(page)
  return page
}

async function openBoth(browser: Browser, page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 })
  await stubMapTiles(page)
  return { legacy: await openLegacy(browser), next: page }
}

for (const [index, testCase] of fixture.cases.entries()) {
  for (const locale of ['zh-TW', 'en', 'ja'] as const) {
    test(`case ${index + 1} results match the legacy app (${locale})`, async ({ browser, page }) => {
      const pages = await openBoth(browser, page)
      const state = { phase: 'results', stepIndex: 7, locale, answers: testCase.answers }
      for (const target of [pages.legacy, pages.next]) {
        await seedLegacyState(target, state)
        await target.goto('/')
      }
      const legacyResults = await readResults(pages.legacy, 'legacy')
      const nextResults = await readResults(pages.next, 'next')
      expect(nextResults).toEqual(legacyResults)
      if (legacyResults.cards.length) {
        expect(await readFinder(pages.next, 'next')).toEqual(await readFinder(pages.legacy, 'legacy'))
      }
      if (locale === 'zh-TW' && (index === 2 || index === 0)) {
        await pages.legacy.screenshot({
          path: screenshotPath(`side-by-side-case-${index + 1}-legacy`),
          fullPage: true,
        })
        await pages.next.screenshot({
          path: screenshotPath(`side-by-side-case-${index + 1}-next`),
          fullPage: true,
        })
      }
      await pages.legacy.close()
    })
  }
}

const walk = {
  'zh-TW': {
    switchLabel: '繁中',
    start: '開始問卷',
    next: '下一題',
    answers: [
      ['沾麵'], ['濃厚味噌'], ['魚介', '豬'], ['濃厚'], ['極粗'], ['玉米 + 奶油'], ['奶'],
    ],
  },
  en: {
    switchLabel: 'EN',
    start: 'Start',
    next: 'Next',
    answers: [
      ['Soup ramen'], ['Chintan'], ['Shio'], ['Chicken', 'Duck'], ['Light'],
      ['Thin straight'], ['Yuzu / citrus'], ['Shellfish'],
    ],
  },
  ja: {
    switchLabel: '日本語',
    start: '診断を始める',
    next: '次へ',
    answers: [
      ['汁なし / 油そば'], ['油そば'], ['素味 / 強調しない'], ['豚'], ['濃厚'], ['極太'], ['特になし'],
      ['なし'],
    ],
  },
} as const

for (const [locale, plan] of Object.entries(walk)) {
  test(`questionnaire steps match the legacy app (${locale})`, async ({ browser, page }) => {
    const pages = await openBoth(browser, page)
    for (const target of [pages.legacy, pages.next]) {
      await target.goto('/')
      await target.getByRole('button', { name: plan.switchLabel, exact: true }).click()
      await target.getByRole('button', { name: plan.start, exact: true }).click()
    }
    for (const labels of plan.answers) {
      expect(await readQuestion(pages.next, 'next')).toEqual(await readQuestion(pages.legacy, 'legacy'))
      for (const label of labels) {
        for (const target of [pages.legacy, pages.next]) await chooseOption(target, label)
      }
      expect(await readQuestion(pages.next, 'next')).toEqual(await readQuestion(pages.legacy, 'legacy'))
      const button = (await readQuestion(pages.next, 'next')).actions.at(-1) ?? plan.next
      for (const target of [pages.legacy, pages.next]) {
        await target.getByRole('button', { name: button, exact: true }).click()
      }
    }
    expect(await readResults(pages.next, 'next')).toEqual(await readResults(pages.legacy, 'legacy'))
    await pages.legacy.close()
  })
}
