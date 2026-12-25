'use client'

import { useState } from 'react'
import type { DiagnosticResult } from '@/lib/m17/model'

export default function PdfButton({ result }: { result: DiagnosticResult }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download() {
    setBusy(true); setError('')
    try {
      const [{ diagnosticPdfReport }, { downloadReportPdf }] = await Promise.all([
        import('@/lib/m17/model'), import('@/lib/m11/report-pdf'),
      ])
      await downloadReportPdf(diagnosticPdfReport(result), '/logo_transparent.png')
    } catch {
      setError('No se ha podido generar el PDF. Tu resultado sigue visible; vuelve a intentarlo sin introducir ningún correo.')
    } finally { setBusy(false) }
  }
  return <div className="m17-stack">
    <div className="m17-actions"><button className="m17-button" type="button" disabled={busy} onClick={download}>{busy ? 'Preparando PDF…' : 'Descargar PDF gratis'}</button><span className="m17-help">Sin correo ni consentimiento de contacto.</span></div>
    {error && <p role="alert" className="m17-error">{error}</p>}
  </div>
}
