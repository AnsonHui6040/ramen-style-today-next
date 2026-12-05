export const locales = ['zh-TW', 'en', 'ja'] as const

export type Locale = (typeof locales)[number]

export const defaultLocale: Locale = 'zh-TW'

const languageTags: Readonly<Record<Locale, string>> = {
  'zh-TW': 'zh-Hant-TW',
  en: 'en',
  ja: 'ja',
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value)
}

export function languageTag(locale: Locale) {
  return languageTags[locale]
}
