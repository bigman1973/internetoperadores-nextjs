'use client'

import { useEffect, useRef, useState } from 'react'
import { ConfirmingFolderImportButton } from './ConfirmingFolderImportButton'
import type { DraxtonFinanceResult } from '@/lib/finanzas/draxton-finance-report'
import { ConfirmingAttachmentButton } from '@/app/admin/finanzas/clientes/ggcc-draxton/ConfirmingAttachmentButton'
import { loadDraxtonFinance, DRAXTON_READ_ERROR } from '@/lib/finanzas/draxton-finance-client'

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const eur = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
const date = (value: string | null) => value ? value.slice(0, 10).split('-').reverse().join('/') : 'No consta'
const th = 'px-4 py-3 text-left text-xs font-semibold'
const td = 'px-4 py-3 align-top'

export default function DraxtonFinanzasPage() {
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(currentYear)
  const [version, setVersion] = useState(0)
  const [data, setData] = useState<DraxtonFinanceResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sociedad, setSociedad] = useState('')
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const invalidate = () => { generation.current++; controller.current?.abort(); setData(null); setError(null); setLoading(true) }
  const changeYear = (next: number) => { invalidate(); setSociedad(''); setYear(next) }
  const reload = () => { invalidate(); setVersion(v => v + 1) }
  useEffect(() => {
    const abort = new AbortController()
    controller.current = abort
    const requestGeneration = ++generation.current
    setData(null); setError(null); setLoading(true)
    loadDraxtonFinance(year, abort.signal).then(result => {
      if (!abort.signal.aborted && generation.current === requestGeneration) setData(result)
    }).catch(() => {
      if (!abort.signal.aborted && generation.current === requestGeneration) setError(DRAXTON_READ_ERROR)
    }).finally(() => {
      if (!abort.signal.aborted && generation.current === requestGeneration) setLoading(false)
    })
    return () => { abort.abort(); if (generation.current === requestGeneration) generation.current++ }
  }, [year, version])

  const filtered = data?.detalle.filter(row => !sociedad || row.sociedad === sociedad) ?? []
  return <div className="min-w-0 space-y-6 text-[#2D2A26]">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-bold">Finanzas Draxton</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">Facturación por fecha de emisión. Cobrado nominal incluye los cobros confirmados, tanto por confirming como por otros medios, sin contarlos dos veces. Sin confirmar no significa deuda confirmada.</p>
      </div>
      <nav className="flex flex-wrap items-center gap-2" aria-label="Año e informes">
        <button type="button" aria-label="Año anterior" disabled={year <= 2000} onClick={() => changeYear(year - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">←</button>
        <span className="rounded-lg border bg-white px-4 py-2 font-semibold">{year}</span>
        <button type="button" aria-label="Año siguiente" disabled={year >= currentYear} onClick={() => changeYear(year + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-50">→</button>
        <a target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#FF5300] px-3 py-2 text-sm font-medium text-white" href={`/api/admin/clientes/ggcc/draxton/finanzas/informe?anio=${year}&tipo=interno`}>Informe Interno</a>
        <a target="_blank" rel="noopener noreferrer" className="rounded-lg border px-3 py-2 text-sm font-medium" href={`/api/admin/clientes/ggcc/draxton/finanzas/informe?anio=${year}&tipo=cliente`}>Informe Cliente</a>
      </nav>
    </header>
    {year === 2026 && <section aria-label="Leer liquidaciones" className="rounded-xl border bg-white p-4"><ConfirmingFolderImportButton onSuccess={reload} /></section>}
    {loading && <p role="status" className="rounded-xl border bg-white p-6">Comprobando datos financieros…</p>}
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4"><p>{error}</p><button type="button" onClick={reload} className="mt-3 rounded-lg border px-3 py-2">Reintentar</button></div>}
    {!loading && !error && data && <>
      <section aria-label="Resumen financiero" className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Facturado neto" value={eur(data.resumen.totalBase)} note={`Base imponible · Total IVA incluido: ${eur(data.resumen.totalTotal)}`} />
        <Kpi label="Cobrado nominal" value={eur(data.resumen.totalCobrado)} note={`${data.resumen.cobradas} facturas completamente cobradas · IVA incluido`} />
        <Kpi label="Sin confirmar" value={eur(data.resumen.totalPendiente)} note={`${data.resumen.pendientes} sin confirmar · ${data.resumen.revision} por revisar · ${data.resumen.devueltas} devueltas · IVA incluido`} />
        <Kpi label="Facturas" value={String(data.resumen.totalFacturas)} note="Facturas del grupo · año de emisión" />
      </section>
      {data.confirming.faltan > 0 && <section aria-label="Liquidaciones pendientes" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-200 bg-orange-50 p-4">
        <div><h2 className="font-semibold">Falta liquidación</h2><p className="text-sm">{data.confirming.faltan} facturas con fecha de pago alcanzada y sin liquidación. Revisa el soporte; no se presentan como deuda confirmada.</p></div>
        <ConfirmingAttachmentButton onSuccess={() => reload()} />
      </section>}
      {(data.confirming.aunNoVence ?? 0) > 0 && <p role="status" className="rounded-lg border bg-white p-3 text-sm">Aún no vence: {data.confirming.aunNoVence} facturas con fecha de pago futura y sin liquidación. Todavía no falta un cobro.</p>}
      {(data.confirming.fechaPagoSinConfirmar ?? 0) > 0 && <p role="status" className="rounded-lg border bg-white p-3 text-sm">{data.confirming.fechaPagoSinConfirmar} facturas sin fecha de pago confirmada. No se clasifican como vencidas ni como deuda.</p>}
      {data.confirming.composicionRepetida > 0 && <p role="status" className="rounded-lg border bg-white p-3 text-sm">Facturas que aparecen en varios documentos: {data.confirming.composicionRepetida}. El importe de cada factura se cuenta una sola vez.</p>}
      <section className="min-w-0 rounded-xl border bg-white">
        <h2 className="border-b px-4 py-3 font-semibold">Resumen mensual por emisión</h2>
        <p className="px-4 py-3 text-sm text-gray-600">Doce meses del año; los cobros se atribuyen al mes de emisión de la factura, no al de liquidación. Diciembre no se presenta como cierre definitivo.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
          <thead className="bg-gray-50"><BucketHead label="Mes de emisión" /></thead>
          <tbody className="divide-y">{data.porMes.map(row => <tr key={row.mes}><td className={td}>{MESES[Number(row.mes.slice(5)) - 1]}{row.mes === `${currentYear}-12` ? ' · abierto' : ''}</td><BucketCells row={row} /></tr>)}</tbody>
          <tfoot className="border-t bg-gray-50 font-semibold"><tr><td className={td}>TOTAL</td><BucketCells row={{ facturas: data.resumen.totalFacturas, base: data.resumen.totalBase, total: data.resumen.totalTotal, cobrado: data.resumen.totalCobrado, pendiente: data.resumen.totalPendiente }} /></tr></tfoot>
        </table></div>
      </section>
      <details className="min-w-0 rounded-xl border bg-white"><summary className="cursor-pointer px-4 py-3 font-semibold">Sociedades ({data.porSociedad.length})</summary>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm"><thead className="bg-gray-50"><BucketHead label="Sociedad" /></thead><tbody className="divide-y">{data.porSociedad.map(row => <tr key={row.codigo}><td className={td}>{row.nombre}</td><BucketCells row={row} /></tr>)}</tbody></table></div>
      </details>
      <details className="min-w-0 rounded-xl border bg-white"><summary className="cursor-pointer px-4 py-3 font-semibold">Detalle de facturas ({data.detalle.length})</summary>
        <div className="flex flex-wrap items-center gap-3 border-t px-4 py-3"><label className="text-sm">Sociedad <select className="ml-2 max-w-full rounded-lg border px-2 py-2" value={sociedad} onChange={event => setSociedad(event.target.value)}><option value="">Todas</option>{data.porSociedad.map(row => <option key={row.codigo} value={row.nombre}>{row.nombre}</option>)}</select></label><span className="text-sm">{filtered.length} de {data.detalle.length} facturas</span></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[1300px] text-xs"><thead className="bg-gray-50"><tr>{['Factura', 'Fecha emisión', 'Sociedad', 'Base', 'IVA', 'Total', 'Cobrado nominal', 'Sin confirmar', 'Situación', 'Fecha cobro', 'Origen', 'Liquidaciones', 'Contratos'].map(label => <th className={th} key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y">{filtered.map(row => <tr key={row.id}><td className={td}>{row.numero}</td><td className={td}>{date(row.fecha)}</td><td className={td}>{row.sociedad}</td><td className={td}>{eur(row.base)}</td><td className={td}>{eur(row.iva)}</td><td className={td}>{eur(row.total)}</td><td className={td}>{eur(row.cobrado)}</td><td className={td}>{eur(row.pendiente)}</td><td className={td}>{row.situacion}{row.estadoLiquidacion && <p className={`mt-1 ${row.faltaLiquidacion ? 'text-orange-700' : 'text-gray-600'}`}>{row.estadoLiquidacion}{row.fechaPagoPrevista ? ` · pago previsto ${date(row.fechaPagoPrevista)}` : ''}</p>}</td><td className={td}>{date(row.fechaCobro)}</td><td className={td}>{row.origenes.join(', ') || 'No confirmado'}</td><td className={`${td} max-w-xs break-words`}>{row.liquidacionReferencias.map(ref => <p key={`${ref.id}-${ref.version}`}>Liquidación {ref.id} · Confirming {ref.confirmingId} · versión {ref.version}</p>)}{!row.liquidacionReferencias.length && 'No consta'}</td><td className={`${td} max-w-xs break-words`}>{row.contractReferences.join(', ') || 'No consta'}</td></tr>)}</tbody>
        </table></div>
      </details>
      <details className="min-w-0 rounded-xl border bg-white"><summary className="cursor-pointer px-4 py-3 font-semibold">Confirming por fecha de liquidación · desglose separado</summary><p className="px-4 py-3 text-sm">{data.confirming.facturas} facturas · nominal {eur(data.confirming.nominal)}. Ya incluido en Cobrado nominal; no se añade otra vez. No representa neto bancario ni gastos.</p><div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead className="bg-gray-50"><tr><th className={th}>Fecha liquidación</th><th className={th}>Facturas</th><th className={th}>Nominal</th></tr></thead><tbody className="divide-y">{data.confirming.porFechaLiquidacion.map(row => <tr key={row.fechaLiquidacionISO}><td className={td}>{date(row.fechaLiquidacionISO)}</td><td className={td}>{row.facturas}</td><td className={td}>{eur(row.nominal)}</td></tr>)}</tbody></table></div></details>
    </>}
  </div>
}
function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="min-w-0 rounded-xl border bg-white p-4"><h2 className="text-sm text-gray-600">{label}</h2><p className="mt-2 break-words text-2xl font-bold text-[#FF5300]">{value}</p><p className="mt-2 break-words text-xs text-gray-500">{note}</p></div>
}
type Bucket = DraxtonFinanceResult['porMes'][number]
function BucketHead({ label }: { label: string }) { return <tr>{[label, 'Facturas', 'Facturado neto', 'Total IVA incluido', 'Cobrado nominal', 'Sin confirmar'].map(value => <th key={value} className={th}>{value}</th>)}</tr> }
function BucketCells({ row }: { row: Pick<Bucket, 'facturas' | 'base' | 'total' | 'cobrado' | 'pendiente'> }) { return <><td className={`${td} text-right`}>{row.facturas}</td>{[row.base, row.total, row.cobrado, row.pendiente].map((value, index) => <td key={index} className={`${td} whitespace-nowrap text-right`}>{eur(value)}</td>)}</> }
