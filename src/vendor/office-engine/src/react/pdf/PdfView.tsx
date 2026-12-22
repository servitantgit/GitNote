// GitNote selective vendoring: pdf.js viewing is not shipped (GitNote has its own PDF viewer).
import type { DocumentClient } from '../../core/worker/client'
import type { Zoom } from '../common/ZoomControl'
import type { PdfJsSource } from './source'

export interface PdfViewProps {
  client: DocumentClient
  pdfjs?: PdfJsSource
  initialZoom?: Zoom
  onStatus?: (s: string) => void
}

export function PdfView(_props: PdfViewProps) {
  return null
}
