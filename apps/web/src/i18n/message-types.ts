import type { zhTWMessages } from './messages-zh-TW.js'

export type MessageId = keyof typeof zhTWMessages
export type FormVariantId = 'soup' | 'tsukemen' | 'dry'

export interface MessageCatalog {
  readonly messages: Readonly<Record<MessageId, string>>
  readonly formVariants: Readonly<
    Partial<Record<MessageId, Readonly<Partial<Record<FormVariantId, string>>>>>
  >
}
