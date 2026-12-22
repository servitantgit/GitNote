// GitNote selective vendoring: PDF export is not shipped.
import type { Page } from '../draw/types'

export interface PdfOptions {
  title?: string
  author?: string
  subject?: string
  producer?: string
  outline?: boolean
  onWarning?: (text: string) => void
}

export async function writePdf(_pages: Page[], _opts: PdfOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  throw new Error('PDF export is not supported in GitNote')
}
