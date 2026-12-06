import type { Locale } from './locales.js'
import type {
  FormVariantId,
  MessageCatalog,
  MessageId,
} from './message-types.js'
import { enFormVariants, enMessages } from './messages-en.js'
import { jaFormVariants, jaMessages } from './messages-ja.js'
import { zhTWFormVariants, zhTWMessages } from './messages-zh-TW.js'

export type { FormVariantId, MessageCatalog, MessageId } from './message-types.js'

export const messageCatalogs: Readonly<Record<Locale, MessageCatalog>> = {
  'zh-TW': { messages: zhTWMessages, formVariants: zhTWFormVariants },
  en: { messages: enMessages, formVariants: enFormVariants },
  ja: { messages: jaMessages, formVariants: jaFormVariants },
}

export type MessageParams = Readonly<Record<string, string | number>>

export interface TranslateOptions {
  readonly form?: string | undefined
  readonly params?: MessageParams
}

export function hasMessage(id: string): id is MessageId {
  return Object.prototype.hasOwnProperty.call(zhTWMessages, id)
}

function isFormVariant(value: string | undefined): value is FormVariantId {
  return value === 'soup' || value === 'tsukemen' || value === 'dry'
}

function interpolate(template: string, params: MessageParams | undefined) {
  if (!params) return template
  return template.replace(/\{([a-z]+)\}/g, (match, name: string) => (
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  ))
}

// Resolves a stable message ID. Unknown IDs resolve to an empty, product-safe string so an
// internal ID can never become visible copy; completeness tests guard every rendered ID.
export function translate(
  locale: Locale,
  id: string,
  options: TranslateOptions = {},
): string {
  if (!hasMessage(id)) return ''
  const catalog = messageCatalogs[locale]
  const variant = isFormVariant(options.form)
    ? catalog.formVariants[id]?.[options.form]
    : undefined
  return interpolate(variant ?? catalog.messages[id], options.params)
}

export type Translator = (id: string, options?: TranslateOptions) => string

export function createTranslator(locale: Locale): Translator {
  return (id, options) => translate(locale, id, options)
}
