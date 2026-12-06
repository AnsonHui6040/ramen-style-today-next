import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  classificationModel,
  questionModel,
  styleModel,
} from '@ramen-style/classification-core'
import { describe, expect, test } from 'vitest'

import { catalogDataset, catalogMatchReasonMessageIds } from '../catalog-adapter.js'
import { languageTag, locales } from './locales.js'
import { hasMessage, messageCatalogs, translate } from './messages.js'

const sourceRoot = fileURLToPath(new URL('..', import.meta.url))

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === 'fixtures' ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

// Every message ID the interface can render: static IDs referenced by source files and the
// IDs derived from the classification, catalog and tier models.
function renderedMessageIds() {
  const ids = new Set<string>()
  for (const file of sourceFiles(sourceRoot)) {
    if (file.includes(`${join('i18n', 'messages')}-`)) continue
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/\bt\(\s*'([a-z0-9-]+)'/g)) ids.add(match[1]!)
    for (const match of source.matchAll(/translate\([^,]+,\s*'([a-z0-9-]+)'/g)) ids.add(match[1]!)
    for (const match of source.matchAll(/'((?:app|map|results|question-ui)-[a-z0-9-]+)'/g)) {
      ids.add(match[1]!)
    }
  }
  for (const question of questionModel.questions) {
    ids.add(`question-${question.id}-title`)
    ids.add(`question-${question.id}-description`)
    for (const option of question.options) {
      ids.add(`option-${question.id}-${option.id}-label`)
      ids.add(`option-${question.id}-${option.id}-description`)
    }
  }
  for (const style of styleModel.styles) {
    ids.add(style.messageIds.label)
    ids.add(style.messageIds.summary)
    for (const adjustment of style.adjustments) ids.add(adjustment.labelMessageId)
    for (const core of style.cores) {
      ids.add(core.messageIds.labelTemplate)
      for (const subtype of core.subtypes) ids.add(subtype.messageIds.labelTemplate)
    }
  }
  for (const { tier } of classificationModel.policy.tiers) ids.add(`tier-${tier}-note`)
  for (const id of Object.values(catalogMatchReasonMessageIds)) ids.add(id)
  for (const store of catalogDataset.stores) {
    for (const field of ['name', 'location', 'summary']) ids.add(`store-${store.id}-${field}`)
  }
  for (const item of catalogDataset.items) {
    for (const field of ['name', 'summary']) ids.add(`item-${item.id}-${field}`)
  }
  ids.add('locale-label')
  return [...ids].sort()
}

describe('message catalogs', () => {
  const ids = renderedMessageIds()

  test('cover every rendered message ID in every locale', () => {
    expect(ids.length).toBeGreaterThan(300)
    const missing = ids.flatMap((id) => locales.flatMap((locale) => {
      const value: unknown = (messageCatalogs[locale].messages as Record<string, unknown>)[id]
      return typeof value === 'string' && value.trim() !== '' ? [] : [`${locale}:${id}`]
    }))
    expect(missing).toEqual([])
  })

  test('declare the same message IDs in every locale and no empty copy', () => {
    const reference = Object.keys(messageCatalogs['zh-TW'].messages).sort()
    for (const locale of locales) {
      const catalog = messageCatalogs[locale]
      expect(Object.keys(catalog.messages).sort()).toEqual(reference)
      for (const [id, value] of Object.entries(catalog.messages)) {
        expect(value.trim(), `${locale}:${id}`).not.toBe('')
      }
      for (const [id, variants] of Object.entries(catalog.formVariants)) {
        expect(hasMessage(id), `${locale}:${id}`).toBe(true)
        for (const [form, value] of Object.entries(variants ?? {})) {
          expect(['soup', 'tsukemen', 'dry']).toContain(form)
          expect(value?.trim(), `${locale}:${id}:${form}`).not.toBe('')
        }
      }
    }
  })

  test('never render an internal ID', () => {
    for (const locale of locales) {
      for (const id of ids) expect(translate(locale, id), `${locale}:${id}`).not.toBe(id)
    }
    expect(translate('en', 'style:iekei')).toBe('')
    expect(translate('ja', 'miso:standard')).toBe('')
  })

  test('resolve form variants with the legacy fallback rules', () => {
    expect(translate('zh-TW', 'question-tare-title', { form: 'tsukemen' }))
      .toBe('Q3. 沾汁調味想偏哪邊？')
    expect(translate('zh-TW', 'question-tare-title')).toBe('Q3. 主要調味想偏哪邊？')
    expect(translate('zh-TW', 'option-tare-shio-description', { form: 'soup' }))
      .toBe(translate('zh-TW', 'option-tare-shio-description'))
    for (const locale of ['en', 'ja'] as const) {
      const variantIds = Object.keys(messageCatalogs[locale].formVariants)
      expect(variantIds.filter((id) => /^option-.*-description$/.test(id))).toEqual([])
    }
  })

  test('interpolate parameters and expose legacy language tags', () => {
    expect(translate('zh-TW', 'question-ui-step', { params: { current: 3, total: 8 } }))
      .toBe('第 3 / 8 題')
    expect(translate('en', 'results-eat-today', { params: { style: 'Iekei' } }))
      .toContain('Iekei')
    expect(locales.map(languageTag)).toEqual(['zh-Hant-TW', 'en', 'ja'])
    expect(locales.map((locale) => translate(locale, 'locale-label'))).toEqual(['繁中', 'EN', '日本語'])
  })
})
