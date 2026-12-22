// GitNote selective vendoring: mail (.eml/.msg) support is not shipped.
// These stubs keep the upstream runtime compiling without the mail reader.
import type { MailAttachment, MailInfo, MailTexts } from './types'

export { MAIL_EXT, MAIL_TEXTS, type MailInfo, type MailTexts } from './types'

export type MailFormat = 'eml' | 'msg'

export function isMsg(_bytes: Uint8Array): boolean {
  return false
}

export function mailTextFormat(_name: string | undefined, _type: string | undefined, _head: Uint8Array): 'eml' | 'emlx' | null {
  return null
}

export interface OpenedMail {
  docx: Blob
  from: MailFormat
  info: MailInfo
  attachments: MailAttachment[]
}

export async function openMail(_bytes: Uint8Array, _format: 'eml' | 'emlx' | 'msg', _texts: Partial<MailTexts> = {}, _locale?: string): Promise<OpenedMail> {
  throw new Error('Mail files are not supported in GitNote')
}
