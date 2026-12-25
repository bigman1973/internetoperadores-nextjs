'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePanelReport, type PanelReportData } from '@/components/admin/m11/PanelReports'
import type { M8Invoice, M8Proposal } from '@/lib/finanzas/easy-collections-matching'
import { cents, displayDate } from './easy-contract'
import { buildM8CollectionsPanelReport, m8CollectionMethodLabels, M8_COLLECTIONS_NOTICE, M8_COLLECTIONS_NO_CANDIDATE, M8_COLLECTIONS_REVIEW, M8_COLLECTIONS_RESIDUAL } from './m8-collections-panel-report'

export type Preview = Readonly<{ factura: M8Invoice; propuestas: readonly M8Proposal[]; lecturasTruncadas: boolean; advertencias: readonly string[]; confirmacionHref: string }>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('La respuesta de propuestas no es verificable.')
  return value as Record<string, unknown>
}
function text(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0 && value.length <= 2_000 }
function integer(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) >= -2_147_483_648 && (value as number) <= 2_147_483_647 }
function date(value: unknown): value is string { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) }
function nullableText(value: unknown): boolean { return value === null || text(value) }
/** El navegador no convierte esta lectura en una orden de confirmación. */
export function parseM8CollectionsPreview(value: unknown, invoiceId: string): Preview {
  const raw = record(value), invoice = record(raw.factura)
  if (invoice.id !== invoiceId || !UUID.test(invoiceId) || !nullableText(invoice.numero) || !nullableText(invoice.cliente)
    || !date(invoice.fecha) || !(invoice.vencimiento === null || date(invoice.vencimiento))
    || !(invoice.objetivoCentimos === null || integer(invoice.objetivoCentimos)) || !integer(invoice.asignadoCentimos)
    || typeof invoice.stale !== 'boolean' || raw.noEscrituras !== true || raw.requiereConfirmacionHumana !== true
    || !Array.isArray(raw.propuestas) || raw.propuestas.length > 200 || typeof raw.lecturasTruncadas !== 'boolean'
    || !Array.isArray(raw.advertencias) || raw.advertencias.some(value => !text(value))
    || typeof raw.confirmacionHref !== 'string' || !raw.confirmacionHref.startsWith('/admin/finanzas/conciliar?')) throw new Error('La respuesta de propuestas no conserva la factura ni las garantías de sólo lectura.')
  const seen = new Set<string>()
  const proposals = raw.propuestas.map(value => {
    const proposal = record(value)
    if (!text(proposal.movimientoId) || proposal.movimientoId.length > 160 || seen.has(proposal.movimientoId)
      || !date(proposal.fechaBanco) || proposal.fechaBanco < (invoice.fecha as string) || typeof proposal.concepto !== 'string'
      || !integer(proposal.importeBancoCentimos) || proposal.importeBancoCentimos <= 0 || !integer(proposal.version) || proposal.version < 1
      || !['ALTA', 'MEDIA', 'BAJA'].includes(String(proposal.confianza)) || !['REFERENCIA', 'CLIENTE', 'REMESA', 'CONFIRMING_DRAXTON'].includes(String(proposal.metodo))
      || !Array.isArray(proposal.facturaIds) || !proposal.facturaIds.includes(invoiceId) || proposal.facturaIds.some(value => !text(value))
      || !(proposal.totalFacturasCentimos === null || integer(proposal.totalFacturasCentimos)) || !(proposal.residualCentimos === null || integer(proposal.residualCentimos))
      || !Array.isArray(proposal.razones) || proposal.razones.some(value => !text(value)) || !Array.isArray(proposal.diferencias)
      || typeof proposal.vencimientoCoincide !== 'boolean' || typeof proposal.cierreExacto !== 'boolean'
      || proposal.requiereConfirmacionHumana !== true || proposal.noEscrituras !== true || !Array.isArray(proposal.facturasAMarcarCobradas) || proposal.facturasAMarcarCobradas.length) throw new Error('Una propuesta no conserva fecha, importe o confirmación humana verificables.')
    const deductions = proposal.diferencias.map(value => {
      const difference = record(value)
      if (!['COMISION', 'INTERESES', 'IVA_COMISION', 'REDONDEO'].includes(String(difference.motivo)) || !integer(difference.importeCentimos) || !text(difference.evidenciaId)) throw new Error('Una diferencia no conserva evidencia explícita.')
      return difference.importeCentimos
    })
    if (proposal.confianza === 'ALTA' && (raw.lecturasTruncadas || !proposal.cierreExacto || proposal.residualCentimos !== 0
      || proposal.totalFacturasCentimos === null || (proposal.totalFacturasCentimos as number) + deductions.reduce((sum, amount) => sum + amount, 0) !== proposal.importeBancoCentimos)) throw new Error('Una propuesta alta debe cerrar exactamente y no puede venir de una lectura truncada.')
    seen.add(proposal.movimientoId)
    return proposal as unknown as M8Proposal
  })
  return { factura: invoice as unknown as M8Invoice, propuestas: proposals, lecturasTruncadas: raw.lecturasTruncadas, advertencias: raw.advertencias as string[], confirmacionHref: raw.confirmacionHref }
}

export function M8CollectionsPreview({ data }: Readonly<{ data: Preview }>) {
  const invoice = data.factura
  return <div className="space-y-4">
    <div className="rounded-lg border bg-slate-50 p-3 text-sm text-slate-800">
      <p className="font-bold">Factura {invoice.numero ?? 'sin número'} · {invoice.cliente ?? 'Cliente no informado'}</p>
      <p className="mt-1">Emisión: {invoice.fecha ? displayDate(invoice.fecha) : 'No verificable'} · Vencimiento: {invoice.vencimiento ? displayDate(invoice.vencimiento) : 'No informado'}</p>
      <p className="mt-1">Nominal: {invoice.objetivoCentimos === null ? 'No verificable' : cents(invoice.objetivoCentimos)} · Capacidad pendiente B4: {invoice.objetivoCentimos === null ? 'No verificable' : cents(invoice.objetivoCentimos - invoice.asignadoCentimos)}</p>
    </div>
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950"><strong>Nada se confirma automáticamente.</strong> {M8_COLLECTIONS_NOTICE}</p>
    {data.lecturasTruncadas && <p role="status" className="text-sm font-semibold text-amber-900">La búsqueda alcanzó su límite: no se puede acreditar unicidad ni confianza alta.</p>}
    {!data.propuestas.length && <p className="rounded-lg border border-dashed p-4 text-sm text-slate-700">{M8_COLLECTIONS_NO_CANDIDATE}</p>}
    <ul className="space-y-3" aria-label="Movimientos propuestos para esta factura">{data.propuestas.map(proposal => <li key={proposal.movimientoId} className="rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold text-slate-950">Banco · {displayDate(proposal.fechaBanco)}</p><p className="mt-1 break-words text-sm text-slate-700">{proposal.concepto || 'Sin concepto publicado'}</p></div><span className={`rounded-full px-2 py-1 text-xs font-bold ${proposal.confianza === 'ALTA' ? 'bg-emerald-100 text-emerald-950' : 'bg-amber-100 text-amber-950'}`}>Confianza {proposal.confianza.toLocaleLowerCase('es-ES')}</span></div>
      <p className="mt-2 text-sm">{m8CollectionMethodLabels[proposal.metodo]} · {proposal.facturaIds.length} factura(s){proposal.vencimientoCoincide ? ' · Vencimiento coincidente (sólo pista)' : ''}</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm"><dt>Importe banco</dt><dd className="text-right font-bold">{cents(proposal.importeBancoCentimos)}</dd><dt>Facturas propuestas</dt><dd className="text-right">{proposal.totalFacturasCentimos === null ? 'No verificable' : cents(proposal.totalFacturasCentimos)}</dd><dt>Residual sin justificar</dt><dd className="text-right font-bold">{proposal.residualCentimos === null ? 'No verificable' : cents(proposal.residualCentimos)}</dd></dl>
      {proposal.diferencias.map((difference, index) => <p key={index} className="mt-2 text-sm text-slate-800">{difference.motivo}: {cents(difference.importeCentimos)} · Prueba explícita: {difference.evidenciaId}</p>)}
      {proposal.residualCentimos !== null && proposal.residualCentimos !== 0 && <p className="mt-2 rounded bg-amber-50 p-2 text-sm font-semibold text-amber-950">{M8_COLLECTIONS_RESIDUAL}</p>}
      {proposal.confianza !== 'ALTA' && <p className="mt-2 text-sm text-amber-950">{M8_COLLECTIONS_REVIEW}</p>}
      <details className="mt-2 text-xs text-slate-700"><summary className="cursor-pointer font-semibold">Comprobaciones y límites</summary><ul className="mt-1 list-inside list-disc">{proposal.razones.map((reason, index) => <li key={index}>{reason}</li>)}</ul></details>
      <a className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-blue-300 px-3 py-2 text-sm font-bold text-blue-800 hover:bg-blue-50" href={`/admin/finanzas/conciliar?q=${encodeURIComponent(proposal.movimientoId)}`}>Revisar este cobro en Conciliar</a>
    </li>)}</ul>
    <a href={data.confirmacionHref} className="inline-flex min-h-10 items-center text-sm font-semibold text-blue-800 underline">Ver esta factura en la cola de cobros de Conciliar</a>
  </div>
}

export default function PendingCollectionProposals({ facturaId, onClose }: Readonly<{ facturaId: string; onClose: () => void }>) {
  const [snapshot, setSnapshot] = useState<Readonly<{ facturaId: string; revision: number; data: Preview }> | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  // Invalidar durante el render, incluso antes del reset del efecto de carga.
  const data = snapshot?.facturaId === facturaId && snapshot.revision === revision && snapshot.data.factura.id === facturaId ? snapshot.data : null
  const report = useMemo<PanelReportData | null>(() => error ? null : buildM8CollectionsPanelReport(data), [data, error])
  usePanelReport(report)
  useEffect(() => {
    const controller = new AbortController()
    setSnapshot(null); setError('')
    fetch(`/api/admin/finanzas/conciliacion-propuestas?facturaEmitidaId=${encodeURIComponent(facturaId)}`, { method: 'GET', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const raw: unknown = await response.json().catch(() => null)
        if (!response.ok) throw new Error(raw && typeof raw === 'object' && typeof (raw as { error?: unknown }).error === 'string' ? (raw as { error: string }).error : 'No se pudo leer la propuesta.')
        const parsed = parseM8CollectionsPreview(raw, facturaId)
        if (!controller.signal.aborted) setSnapshot({ facturaId, revision, data: parsed })
      }).catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'No se pudo leer la propuesta.') })
    return () => controller.abort()
  }, [facturaId, revision])
  return <section aria-labelledby="m8-collections-title" className="mb-4 rounded-xl border border-blue-200 bg-white p-4">
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 id="m8-collections-title" className="text-lg font-bold text-slate-950">Propuestas de cobro de la factura</h2><div className="flex gap-2"><button type="button" onClick={() => setRevision(value => value + 1)} className="min-h-10 rounded border px-3 text-sm font-semibold">Volver a buscar</button><button type="button" onClick={onClose} className="min-h-10 rounded border px-3 text-sm font-semibold">Cerrar propuestas</button></div></header>
    {error ? <p role="alert" className="text-sm text-red-800">{error}</p> : data ? <M8CollectionsPreview data={data} /> : <p role="status" className="text-sm text-slate-600">Buscando propuestas de sólo lectura…</p>}
  </section>
}
