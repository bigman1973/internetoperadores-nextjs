'use client'
import { useState } from 'react'
import type { ConfirmingAttachmentSuccess, ConfirmingBank } from '@/lib/finanzas/confirming-attachment'
export type { ConfirmingAttachmentSuccess } from '@/lib/finanzas/confirming-attachment'
export type ConfirmingAttachmentButtonProps = Readonly<{ bank?: ConfirmingBank; settlementDate?: string; disabled?: boolean; onSuccess: (result: ConfirmingAttachmentSuccess) => void }>
const MIME = { pdf: 'application/pdf', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
export function ConfirmingAttachmentButton({ bank: initialBank = 'BBVA', settlementDate = '', disabled, onSuccess }: ConfirmingAttachmentButtonProps) {
  const [open, setOpen] = useState(false), [bank, setBank] = useState<ConfirmingBank>(initialBank), [date, setDate] = useState(settlementDate)
  const [pdf, setPdf] = useState<File | null>(null), [xls, setXls] = useState<File | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState<string | null>(null)
  const archive = async () => {
    setBusy(true); setMessage(null)
    try {
      if (!pdf || bank === 'Caixabank' && !xls) throw new Error('Selecciona PDF y, para Caixa, su XLS/XLSX de detalle')
      const files = await Promise.all((bank === 'Caixabank' ? [pdf, xls!] : [pdf]).map(async file => {
        if (file.size > 4 * 1024 * 1024) throw new Error('Cada archivo debe ocupar como máximo 4 MiB')
        const extension = file.name.split('.').pop()?.toLowerCase() as keyof typeof MIME
        if (!MIME[extension]) throw new Error('Formato documental no admitido')
        const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        return { originFilename: file.name, mimeType: MIME[extension], bytesBase64: btoa(binary) }
      }))
      const response = await fetch('/api/admin/finanzas/confirming-draxton?accion=adjuntar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'adjuntar', bank, settlementDate: date || null, files }) })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error || 'No se confirmó el archivo; revisa la reserva antes de repetir')
      if (body?.estado !== 'ARCHIVADO_PENDIENTE_VALIDAR_LIQUIDACION' || body?.noMonetario !== true || body?.bankLinkRequired !== false || !Array.isArray(body?.archivos) || body.archivos.length !== files.length || body.archivos.some((f: any) => !f.id || !f.oneDriveItemId || !f.driveId)) throw new Error('Respuesta de archivo no confirmada; revisa la reserva antes de repetir')
      setMessage('Archivado pendiente de validar liquidación. No acredita cobro ni costes.'); setPdf(null); setXls(null)
      onSuccess(body)
    } catch (error) { setMessage(error instanceof Error ? error.message : 'No se confirmó el archivo; revisa la reserva antes de repetir') } finally { setBusy(false) }
  }
  return <span className="inline-block">
    <button type="button" disabled={disabled || busy} onClick={() => setOpen(!open)} className="rounded border border-indigo-600 px-2 py-1 text-xs text-indigo-700 disabled:opacity-50">Adjuntar liquidación</button>
    {open && <fieldset disabled={disabled || busy} className="mt-2 rounded border p-2 text-xs">
      <legend>Conservar originales en OneDrive, sin movimiento bancario</legend>
      <label>Banco <select value={bank} onChange={e => { setBank(e.target.value as ConfirmingBank); setPdf(null); setXls(null) }}><option value="BBVA">BBVA</option><option value="Caixabank">Caixabank</option></select></label>
      <label className="ml-2">Fecha indicada en liquidación (opcional) <input type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={e => setDate(e.target.value)} /></label>
      <p>No uses fecha de emisión. El archivo requiere revisión documental y vínculos exactos a facturas antes de acreditar cobro.</p>
      <label>PDF original <input key={`pdf-${bank}`} type="file" accept="application/pdf,.pdf" onChange={e => setPdf(e.target.files?.[0] || null)} /></label>
      {bank === 'Caixabank' && <label>XLS/XLSX de detalle de este PDF <input type="file" accept=".xls,.xlsx" onChange={e => setXls(e.target.files?.[0] || null)} /></label>}
      <button type="button" disabled={!pdf || bank === 'Caixabank' && !xls || busy} onClick={() => void archive()} className="rounded border px-2 py-1">{busy ? 'Archivando…' : 'Archivar originales'}</button>
    </fieldset>}
    {message && <span role="status" className="ml-2 text-xs">{message}</span>}
  </span>
}
