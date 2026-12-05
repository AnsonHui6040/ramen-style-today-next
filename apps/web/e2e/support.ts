import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, type Page } from '@playwright/test'

export const legacyStateKey = 'ramen-style-today.state.v1'
export const webStateKey = 'ramen-style-today-next.state.v1'

const screenshotDirectory = process.env.WEB_SHOTS_DIR
  ?? resolve(import.meta.dirname, '../../../output/playwright/screenshots')
mkdirSync(screenshotDirectory, { recursive: true })

export function screenshotPath(name: string) {
  return resolve(screenshotDirectory, `${name}.png`)
}

// A transparent 1x1 PNG: map tiles are external and may be blocked, so tests never wait on them.
const tileUrl = /^https:\/\/[a-z]\.tile\.openstreetmap\.org\//
const blankTile = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

export async function stubMapTiles(page: Page) {
  await page.route(tileUrl, (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: blankTile,
  }))
}

export function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('requestfailed', (request) => {
    // Leaflet cancels tile images it no longer needs when the view changes.
    const cancelledTile = tileUrl.test(request.url())
      && request.failure()?.errorText === 'net::ERR_ABORTED'
    if (!cancelledTile) {
      errors.push(`request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`)
    }
  })
  page.on('response', (response) => {
    if (response.status() >= 400) {
      errors.push(`response ${response.status()}: ${response.request().method()} ${response.url()}`)
    }
  })
  return errors
}

export async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ))).toBeLessThanOrEqual(1)
}

export async function seedLegacyState(page: Page, state: unknown) {
  await page.addInitScript(({ key, value }) => {
    // Seed once per test so a later reload sees what the app itself saved.
    if (!sessionStorage.getItem('e2e-seeded')) {
      localStorage.setItem(key, value)
      sessionStorage.setItem('e2e-seeded', '1')
    }
  }, { key: legacyStateKey, value: JSON.stringify(state) })
}

export type AppFlavor = 'legacy' | 'next'

// Both apps render the same structure; the next app prefixes its classes with `rl-`.
const selectors = {
  legacy: {
    shell: '.results-shell',
    summary: '.results-summary',
    metric: '.metric-card',
    notice: '.notice-card',
    card: '.result-card',
    rank: '.rank-badge',
    confidence: '.confidence-pill',
    descriptor: '.result-card__descriptor',
    cardSummary: '.result-card__summary',
    support: '.support-list',
    catalog: '.catalog-block',
    breakdown: '.breakdown-panel',
    breakdownItem: '.breakdown-list li',
    alternative: '.alternative-card',
    finder: '.finder-map-section',
    finderSummary: '.finder-shop-panel__summary',
    finderCard: '.finder-shop-card',
    stepLabel: '.question-header .eyebrow',
    questionDescription: '.question-description',
    selectionMeta: '.selection-meta',
  },
  next: {
    shell: '.rl-results-shell',
    summary: '.rl-results-summary',
    metric: '.rl-metric-card',
    notice: '.rl-notice',
    card: '.rl-result-card',
    rank: '.rl-rank-badge',
    confidence: '.rl-confidence-pill',
    descriptor: '.rl-result-card__descriptor',
    cardSummary: '.rl-result-card__summary',
    support: '.rl-support-list',
    catalog: '.rl-catalog-block',
    breakdown: '.rl-breakdown',
    breakdownItem: '.rl-breakdown-list li',
    alternative: '.rl-alternative-card',
    finder: '.rl-finder-section',
    finderSummary: '.rl-finder-summary',
    finderCard: '.rl-finder-shop-card',
    stepLabel: '.rl-step-label',
    questionDescription: '.rl-question-heading p',
    selectionMeta: '.rl-selection-hint',
  },
} as const

export type FlavorSelectors = (typeof selectors)[AppFlavor]

export interface ResultsSnapshot {
  readonly heading: string
  readonly summary: string | null
  readonly metrics: readonly string[]
  readonly notices: readonly string[]
  readonly cards: readonly {
    readonly rank: string
    readonly confidence: string
    readonly label: string
    readonly descriptor: string
    readonly summary: string
    readonly support: string
    readonly catalog: string
    readonly breakdownOpen: boolean
    readonly breakdown: readonly string[]
  }[]
  readonly alternatives: readonly string[]
}

export async function readResults(page: Page, flavor: AppFlavor): Promise<ResultsSnapshot> {
  await expect(page.locator(`${selectors[flavor].shell} h2`)).toBeVisible()
  return page.evaluate((s: FlavorSelectors) => {
    const text = (node: Element | null | undefined) => (
      node?.textContent ?? ''
    ).replace(/\s+/g, ' ').trim()
    const shell = document.querySelector(s.shell)!
    const all = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)]
    return {
      heading: text(shell.querySelector('h2')),
      summary: shell.querySelector(s.summary) ? text(shell.querySelector(s.summary)) : null,
      metrics: all(shell, s.metric).map(text),
      notices: all(shell, s.notice).map(text),
      cards: all(shell, s.card).map((card) => ({
        rank: text(card.querySelector(s.rank)),
        confidence: text(card.querySelector(s.confidence)),
        label: text(card.querySelector('h3')),
        descriptor: text(card.querySelector(s.descriptor)),
        summary: text(card.querySelector(s.cardSummary)),
        support: text(card.querySelector(s.support)),
        catalog: text(card.querySelector(s.catalog)),
        breakdownOpen: (card.querySelector(s.breakdown) as HTMLDetailsElement | null)?.open ?? false,
        breakdown: all(card, s.breakdownItem).map(text),
      })),
      alternatives: all(shell, s.alternative).map(text),
    }
  }, selectors[flavor])
}

export interface FinderSnapshot {
  readonly heading: string
  readonly selects: readonly { readonly value: string; readonly options: readonly string[] }[]
  readonly summary: string
  readonly shops: readonly string[]
  readonly detail: string
}

export async function readFinder(page: Page, flavor: AppFlavor): Promise<FinderSnapshot> {
  const s = selectors[flavor]
  await expect(page.locator(`${s.finder} ${s.finderCard}`).first()).toBeVisible()
  return page.evaluate((s: FlavorSelectors) => {
    const text = (node: Element | null | undefined) => (
      node?.textContent ?? ''
    ).replace(/\s+/g, ' ').trim()
    const section = document.querySelector(s.finder)!
    return {
      heading: text(section.querySelector('h3')),
      selects: [...section.querySelectorAll('select')].map((select) => ({
        value: select.value,
        options: [...select.options].map((option) => `${option.value}=${text(option)}`),
      })),
      summary: text(section.querySelector(s.finderSummary)),
      shops: [...section.querySelectorAll(s.finderCard)].map(text),
      detail: text(section.querySelector('#finder-shop-detail')),
    }
  }, s)
}

export interface QuestionSnapshot {
  readonly step: string
  readonly heading: string
  readonly description: string
  readonly options: string
  readonly selectionMeta: string
  readonly actions: readonly string[]
}

export async function readQuestion(page: Page, flavor: AppFlavor): Promise<QuestionSnapshot> {
  const s = selectors[flavor]
  const heading = page.getByRole('heading', { level: 2 })
  const group = await questionGroup(page)
  const actionTexts = await page.locator('button').evaluateAll((buttons) => buttons
    .filter((button) => !button.closest('[role="group"]') && !button.closest('header'))
    .map((button) => `${(button.textContent ?? '').trim()}${
      (button as HTMLButtonElement).disabled ? ' [disabled]' : ''}`))
  return {
    step: ((await page.locator(s.stepLabel).textContent()) ?? '').trim(),
    heading: ((await heading.textContent()) ?? '').trim(),
    description: ((await page.locator(s.questionDescription).first().textContent()) ?? '').trim(),
    options: await group.ariaSnapshot(),
    selectionMeta: ((await page.locator(s.selectionMeta).textContent()) ?? '').trim(),
    actions: actionTexts,
  }
}

export async function questionGroup(page: Page) {
  const heading = page.getByRole('heading', { level: 2 })
  await expect(heading).toBeVisible()
  return page.getByRole('group', { name: (await heading.textContent()) ?? '', exact: true })
}

export async function chooseOption(page: Page, label: string) {
  await (await questionGroup(page)).getByText(label, { exact: true }).click()
}
