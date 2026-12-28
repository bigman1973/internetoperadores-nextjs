'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { usePanelReport } from '@/components/admin/m11/PanelReports'
import { buildM9Report } from '@/lib/finanzas/m9-report'
import type { M9Company, M9ExportPreview, M9Scan, M9View } from '@/lib/finanzas/m9-types'

const API = '/api/admin/finanzas/facturas/entrada-auto'
export const M9_MAX_BATCHES = 100
const panel = 'rounded-xl border border-gray-200 bg-white p-5 shadow-sm'
const button = 'rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50'
const field = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 disabled:bg-gray-100'
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
type Accounts = { proveedores: string; compras: string; iva: string }
type Progress = { batches: number; leidas: number; reutilizadas: number; errores: number; total: number; incompleto: boolean }
type Preview = { data: M9ExportPreview; key: string }

export type M9InvoiceInboxProps = { canWrite: boolean; canExport: boolean; initialMes?: string }

function validMonth(value: string) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) }
function accountKey(empresa: M9Company, mes: string, cuentas: Accounts, cuentaBancoId: string | null) { return JSON.stringify([empresa, mes, cuentas.proveedores, cuentas.compras, cuentas.iva, cuentaBancoId]) }
function validAccounts(cuentas: Accounts) { return Object.values(cuentas).every(value => /^\d{3,12}$/.test(value)) }
function amount(value: unknown, currency: unknown = 'EUR') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  if (currency === 'EUR') return money.format(value)
  const numeric = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
  return typeof currency === 'string' && currency ? `${numeric} ${currency}` : numeric
}
function valueText(value: unknown) { return typeof value === 'string' || typeof value === 'number' ? String(value) : '—' }
function dateText(value: unknown) { return typeof value === 'string' && value ? value.slice(0, 10) : '—' }
function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }

export function m9HttpIncident(status: number) {
  if (status === 401) return 'No autorizado (401). La sesión no permite acceder a las facturas.'
  if (status === 403) return 'Acceso denegado (403). No tienes permisos para esta operación.'
  if (status === 404) return 'Entrada automática no disponible (404) en este entorno.'
  if (status === 503) return 'Servicio no disponible (503). Revisa la configuración o inténtalo manualmente más tarde.'
  if (status === 409) return 'El inventario o la vista previa han cambiado (409). Actualiza la lectura manualmente y genera una nueva vista previa antes de descargar.'
  return `No se pudo completar la operación (${status}). No se reintentará automáticamente.`
}
function checkResponse(response: Response) { if (!response.ok) throw new Error(m9HttpIncident(response.status)) }
function incident(error: unknown) { return error instanceof Error ? error.message : 'No se pudo completar la operación. No se reintentará automáticamente.' }
function parseScan(value: unknown, cursor: number): M9Scan {
  const data = record(value)
  const nonnegative = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (![data.leidas, data.reutilizadas, data.errores, data.total].every(nonnegative) || typeof data.incompleto !== 'boolean'
    || typeof data.inventario !== 'string' || !data.inventario
    || (data.cursor !== null && (!nonnegative(data.cursor) || Number(data.cursor) <= cursor))) {
    throw new Error('Respuesta de lectura no válida. La lectura se ha detenido, sin reintentos automáticos.')
  }
  return data as M9Scan
}
function parseView(value: unknown, empresa: M9Company, mes: string, cuentaBancoId: string | null): M9View {
  const data = record(value)
  if (data.empresa !== empresa || data.mes !== mes || !Array.isArray(data.documentos) || !Array.isArray(data.faltantes)
    || !Array.isArray(data.avisos) || !data.avisos.every(item => typeof item === 'string') || typeof data.incompleto !== 'boolean'
    || typeof data.totalDocumentos !== 'number' || !Number.isSafeInteger(data.totalDocumentos) || data.totalDocumentos < 0
    || (data.cuentaSeleccionadaId ?? null) !== cuentaBancoId
    || (data.cuentasBanco !== undefined && (!Array.isArray(data.cuentasBanco) || !data.cuentasBanco.every(item => typeof record(item).id === 'string' && typeof record(item).label === 'string')))) {
    throw new Error('Respuesta de facturas no válida para la empresa, el mes y la cuenta seleccionados.')
  }
  return data as M9View
}
function parsePreview(value: unknown): M9ExportPreview {
  const data = record(value)
  if (typeof data.hash !== 'string' || !data.hash || typeof data.csv !== 'string' || typeof data.listo !== 'boolean'
    || !Array.isArray(data.incidencias) || !data.incidencias.every(item => typeof item === 'string') || !Array.isArray(data.lineas)) {
    throw new Error('Vista previa no válida. No se puede descargar el borrador.')
  }
  return data as M9ExportPreview
}

export function M9Mailbox() {
  return (
    <section className={panel} aria-labelledby="m9-buzon">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 id="m9-buzon" className="text-lg font-semibold text-gray-900">Buzón de administración</h2>
          <p className="mt-1 text-sm font-medium text-gray-700">PREPARADO / APAGADO</p></div>
        <button type="button" role="switch" aria-label="Buzón de administración apagado" aria-checked={false} aria-describedby="m9-permiso-mail" disabled className="cursor-not-allowed rounded-full border border-gray-300 bg-gray-100 px-4 py-2 text-sm text-gray-600">Apagado</button>
      </div>
      <p id="m9-permiso-mail" className="mt-3 text-sm text-gray-600">Requiere permiso Mail.Read (o Mail.Read.Shared para un buzón compartido): solo lectura, sin enviar correo. No se activa el buzón ni se inicia OAuth desde este panel.</p>
    </section>
  )
}

export function M9InboxDocuments({ view }: { view: M9View }) {
  return (
    <>
      {(view.incompleto || view.avisos.length > 0) && <section role="status" aria-label="Avisos de lectura" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        {view.incompleto && <p className="font-semibold">Lectura incompleta. Los resultados no cubren todos los documentos; revisa las incidencias.</p>}
        {view.avisos.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{view.avisos.map((aviso, i) => <li key={i}>{aviso}</li>)}</ul>}
      </section>}
      <section className={panel} aria-labelledby="m9-documentos">
        <h2 id="m9-documentos" className="text-lg font-semibold text-gray-900">Documentos leídos</h2>
        <p className="mt-1 text-sm text-gray-600">{view.totalDocumentos} documentos en el ámbito. Las coincidencias con contratos, clientes y banco son propuestas, no vínculos confirmados.</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Facturas de {view.empresa.toUpperCase()} en {view.mes}, importes según moneda documental y propuestas pendientes de revisión</caption>
            <thead className="border-b bg-gray-50 text-gray-700"><tr>{['Proveedor', 'NIF', 'Número', 'Fecha', 'Base', 'IVA', 'Total', 'Vencimiento', 'Estado / duplicados', 'Propuestas y detalles'].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{label}</th>)}</tr></thead>
            <tbody className="divide-y divide-gray-100">
              {view.documentos.length === 0 && <tr><td colSpan={10} className="px-3 py-6 text-gray-600">No hay documentos disponibles para esta empresa y mes.</td></tr>}
              {view.documentos.map(propuesta => {
                const documento = propuesta.documento
                const resultado = record(documento.resultado)
                const lineas = Array.isArray(resultado.lineas) ? resultado.lineas : []
                return <tr key={documento.id} className="align-top">
                  <td className="px-3 py-3">{valueText(resultado.proveedor)}<span className="mt-1 block text-xs text-gray-500">{documento.nombre}</span></td>
                  <td className="px-3 py-3">{valueText(resultado.nif)}</td>
                  <td className="px-3 py-3">{valueText(resultado.numero)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{dateText(resultado.fecha)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{amount(resultado.base, resultado.moneda ?? null)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{amount(resultado.iva, resultado.moneda ?? null)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{amount(resultado.total, resultado.moneda ?? null)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{dateText(resultado.vencimiento)}</td>
                  <td className="px-3 py-3"><span className="rounded bg-gray-100 px-2 py-1 text-xs font-medium">{documento.estado}</span>
                    {documento.duplicadoDe && <p className="mt-2 text-amber-800">Duplicado de: {documento.duplicadoDe}</p>}
                    {propuesta.facturaExistenteId && <p className="mt-2 text-gray-600">Factura existente: {propuesta.facturaExistenteId}</p>}
                  </td>
                  <td className="min-w-72 px-3 py-3">
                    <p className="text-xs font-medium text-gray-600">{({ PROPUESTA: 'Propuesta pendiente de revisión', AMBIGUO: 'Coincidencia ambigua', SIN_COINCIDENCIA: 'Sin coincidencia' })[propuesta.estadoVinculo]}</p>
                    <details className="mt-2"><summary className="cursor-pointer text-blue-700">Detalles de {documento.nombre}</summary>
                      <div className="mt-3 space-y-3 text-gray-700">
                        <p className="break-all"><strong>Ruta:</strong> {documento.ruta || 'No disponible'}</p>
                        <p><strong>Regla de proveedor:</strong> {propuesta.proveedorRegla || 'Sin propuesta'}</p>
                        <div><h3 className="font-semibold">Contratos / clientes propuestos</h3>
                          {propuesta.contratos.length === 0 ? <p>Sin contratos propuestos.</p> : <ul className="list-disc space-y-1 pl-4">{propuesta.contratos.map((contrato, i) => <li key={`${contrato.id}-${i}`}>{contrato.codigo} · Cliente: {contrato.cliente || 'Sin cliente'} · {contrato.motivo}</li>)}</ul>}
                        </div>
                        <div><h3 className="font-semibold">Banco: pagos propuestos</h3>
                          {propuesta.pagos.length === 0 ? <p>Sin pagos propuestos.</p> : <ul className="list-disc space-y-1 pl-4">{propuesta.pagos.map((pago, i) => <li key={`${pago.id}-${i}`}>{dateText(pago.fecha)} · {amount(pago.importe)} · {pago.motivo}</li>)}</ul>}
                        </div>
                        <div><h3 className="font-semibold">Líneas extraídas</h3>
                          {lineas.length === 0 ? <p>No hay líneas extraídas.</p> : <ul className="space-y-2">{lineas.map((linea, i) => {
                            const datos = record(linea)
                            return <li key={i} className="rounded bg-gray-50 p-2">{typeof linea === 'string' ? linea : <dl className="space-y-1">{Object.entries(datos).map(([clave, valor]) => <div key={clave}><dt className="inline font-medium">{clave}: </dt><dd className="inline">{valueText(valor)}</dd></div>)}</dl>}</li>
                          })}</ul>}
                        </div>
                        {Array.isArray(resultado.incidencias) && resultado.incidencias.length > 0 && <div><h3 className="font-semibold">Incidencias del documento</h3><ul className="list-disc pl-4">{resultado.incidencias.map((aviso, i) => <li key={i}>{valueText(aviso)}</li>)}</ul></div>}
                      </div>
                    </details>
                  </td>
                </tr>
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section className={panel} aria-labelledby="m9-faltantes">
        <h2 id="m9-faltantes" className="text-lg font-semibold text-gray-900">Facturas que faltan</h2>
        <p className="mt-1 text-sm text-gray-600">Indicios para revisión, no una garantía de que falte una factura.</p>
        {view.faltantes.length === 0 ? <p className="mt-4 text-sm text-gray-600">No se han detectado facturas que falten en los datos disponibles.</p> : <ul className="mt-4 divide-y divide-gray-100">{view.faltantes.map((falta, i) => <li key={i} className="py-3 text-sm"><p className="font-medium text-gray-900">{falta.proveedor} · {falta.mes}</p><p className="text-gray-700">{falta.motivo}</p><p className="text-gray-500">Contratos: {falta.contratos.join(', ') || 'Sin contrato identificado'}</p></li>)}</ul>}
      </section>
    </>
  )
}

export function M9ExportPreviewTable({ preview }: { preview: M9ExportPreview }) {
  return <div className="mt-4 space-y-3">
    <p role="status" className={preview.listo ? 'text-sm text-gray-700' : 'text-sm font-medium text-amber-800'}>{preview.listo ? 'Vista previa lista para revisar como BORRADOR.' : 'Vista previa no lista. Resuelve las incidencias antes de descargar.'}</p>
    {preview.incidencias.length > 0 && <ul aria-label="Incidencias de exportación" className="list-disc space-y-1 pl-5 text-sm text-amber-800">{preview.incidencias.map((item, i) => <li key={i}>{item}</li>)}</ul>}
    <p className="break-all text-xs text-gray-500">Huella de la vista previa: {preview.hash}</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Vista previa de apuntes CSV BORRADOR para A3</caption>
      <thead className="border-b bg-gray-50"><tr>{['Asiento', 'Apunte', 'Fecha', 'Cuenta', 'Concepto', 'Debe', 'Haber', 'Documento', 'Diario'].map(label => <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>)}</tr></thead>
      <tbody className="divide-y">{preview.lineas.length === 0 && <tr><td colSpan={9} className="px-3 py-4 text-gray-600">Sin apuntes en esta vista previa.</td></tr>}{preview.lineas.map((linea, i) => <tr key={i}>{[linea.asiento, linea.apunte, linea.fecha, linea.cuenta, linea.concepto, linea.debe, linea.haber, linea.documento, linea.diario].map((valor, j) => <td key={j} className="px-3 py-2">{valor}</td>)}</tr>)}</tbody>
    </table></div>
  </div>
}

export default function M9InvoiceInbox({ canWrite, canExport, initialMes }: M9InvoiceInboxProps) {
  const [empresa, setEmpresa] = useState<M9Company>('io')
  const [mes, setMes] = useState(initialMes ?? new Date().toISOString().slice(0, 7))
  const [cuentaBancoId, setCuentaBancoId] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [view, setView] = useState<M9View | null>(null)
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(canWrite)
  const [error, setError] = useState<string | null>(null)
  const [scanWarning, setScanWarning] = useState<string | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [cuentas, setCuentas] = useState<Accounts>({ proveedores: '', compras: '', iva: '' })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportMessage, setExportMessage] = useState<string | null>(null)
  const readController = useRef<AbortController | null>(null)
  const readVersion = useRef(0)
  const exportController = useRef<AbortController | null>(null)
  const exportVersion = useRef(0)
  // Locks block double clicks even before React has rendered a disabled button.
  const reading = useRef(true)
  const exporting = useRef(false)
  const scope = `${empresa}:${mes}`
  const currentKey = accountKey(empresa, mes, cuentas, cuentaBancoId)
  const writableExport = canWrite && canExport
  const freshPreview = preview?.key === currentKey ? preview.data : null
  const scopedView = view?.empresa === empresa && view.mes === mes ? view : null
  const currentView = scopedView && (scopedView.cuentaSeleccionadaId ?? null) === cuentaBancoId ? scopedView : null
  const report = useMemo(() => buildM9Report({
    view: currentView, empresa, mes, cuentaBancoId, canWrite, canExport, loading, scanning, error, scanWarning,
  }), [currentView, empresa, mes, cuentaBancoId, canWrite, canExport, loading, scanning, error, scanWarning])
  // Always register, including null: incomplete/unauthorized states must not fall back to DOM capture.
  usePanelReport(report)

  function invalidateExport() {
    exportVersion.current += 1
    exportController.current?.abort()
    exporting.current = false
    setPreview(null)
    setConfirmed(false)
    setExportBusy(false)
    setExportError(null)
    setExportMessage(null)
  }
  function restartReading() {
    readVersion.current += 1
    readController.current?.abort()
    reading.current = true
    invalidateExport()
    setView(null)
    setError(null)
    setScanWarning(null)
    setProgress(null)
    setLoading(true)
    setScanning(canWrite)
  }

  async function selectBankAccount(nextCuentaBancoId: string | null) {
    if (scanning || nextCuentaBancoId === cuentaBancoId || !validMonth(mes)) return
    if (nextCuentaBancoId && !(scopedView?.cuentasBanco || []).some(cuenta => cuenta.id === nextCuentaBancoId)) return
    readController.current?.abort()
    const controller = new AbortController()
    readController.current = controller
    const version = ++readVersion.current
    const active = () => !controller.signal.aborted && readVersion.current === version
    reading.current = true
    setCuentaBancoId(nextCuentaBancoId)
    setLoading(true)
    setError(null)
    invalidateExport()
    try {
      const params = new URLSearchParams({ empresa, mes })
      if (nextCuentaBancoId) params.set('cuentaId', nextCuentaBancoId)
      // Changing the bank account only rereads proposals; it never scans PDFs.
      const response = await fetch(`${API}?${params}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      if (!active()) return
      checkResponse(response)
      const data = parseView(await response.json(), empresa, mes, nextCuentaBancoId)
      if (active()) setView(data)
    } catch (cause) {
      if (active()) setError(incident(cause))
    } finally {
      if (active()) { setLoading(false); reading.current = false }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    readController.current?.abort()
    readController.current = controller
    const version = ++readVersion.current
    const active = () => !controller.signal.aborted && readVersion.current === version
    reading.current = true
    setLoading(true)
    setScanning(canWrite)
    setView(null)
    setError(null)
    setScanWarning(null)
    setProgress(null)
    invalidateExport()
    async function load() {
      try {
        if (!validMonth(mes)) throw new Error('Selecciona un mes válido (AAAA-MM).')
        if (canWrite) {
          let cursor: number | null = 0
          let inventario: string | undefined
          const accumulated: Progress = { batches: 0, leidas: 0, reutilizadas: 0, errores: 0, total: 0, incompleto: false }
          // The server processes five documents per POST; this UI never changes the batch size.
          while (cursor !== null && accumulated.batches < M9_MAX_BATCHES) {
            if (!active()) return
            const response = await fetch(API, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'LEER', empresa, mes, cursor, ...(inventario ? { inventario } : {}) }) })
            if (!active()) return
            checkResponse(response)
            const scan = parseScan(await response.json(), cursor)
            if (!active()) return
            if (inventario && inventario !== scan.inventario) throw new Error(m9HttpIncident(409))
            inventario = scan.inventario
            accumulated.batches += 1
            accumulated.leidas += scan.leidas
            accumulated.reutilizadas += scan.reutilizadas
            accumulated.errores += scan.errores
            accumulated.total = scan.total
            accumulated.incompleto = scan.incompleto
            setProgress({ ...accumulated })
            cursor = scan.cursor
          }
          if (!active()) return
          if (cursor !== null) setScanWarning('Lectura incompleta: se ha alcanzado el límite de 100 lotes en esta actualización. No continuará automáticamente; revisa los resultados y vuelve a leer si procede.')
          else if (accumulated.incompleto || accumulated.errores > 0) setScanWarning('Lectura incompleta o con errores. Revisa los avisos y los documentos antes de exportar.')
        }
        if (!active()) return
        setScanning(false)
        const params = new URLSearchParams({ empresa, mes })
        if (cuentaBancoId) params.set('cuentaId', cuentaBancoId)
        const response = await fetch(`${API}?${params}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
        if (!active()) return
        checkResponse(response)
        const data = parseView(await response.json(), empresa, mes, cuentaBancoId)
        if (active()) setView(data)
      } catch (cause) {
        if (active()) { setError(incident(cause)); setView(null) }
      } finally {
        if (active()) { setLoading(false); setScanning(false); reading.current = false }
      }
    }
    void load()
    return () => {
      controller.abort()
      readVersion.current += 1
      readController.current?.abort()
      exportVersion.current += 1
      exportController.current?.abort()
      exporting.current = false
    }
    // Only a scope, permission or explicit refresh change starts a finite read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, refresh, canWrite, canExport])

  async function previewExport() {
    if (!writableExport || reading.current || exporting.current || !currentView || !validAccounts(cuentas)) return
    invalidateExport()
    const controller = new AbortController()
    exportController.current = controller
    const version = ++exportVersion.current
    const key = currentKey
    const active = () => !controller.signal.aborted && exportVersion.current === version
    exporting.current = true
    setExportBusy(true)
    try {
      const response = await fetch(`${API}/exportar`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'PREVIEW', empresa, mes, cuentas }) })
      if (!active()) return
      checkResponse(response)
      const data = parsePreview(await response.json())
      if (active()) setPreview({ data, key })
    } catch (cause) {
      if (active()) setExportError(incident(cause))
    } finally {
      if (active()) { setExportBusy(false); exporting.current = false }
    }
  }

  async function downloadExport() {
    if (!writableExport || reading.current || exporting.current || !freshPreview?.listo || !confirmed || !validAccounts(cuentas)) return
    const controller = new AbortController()
    exportController.current?.abort()
    exportController.current = controller
    const version = ++exportVersion.current
    const active = () => !controller.signal.aborted && exportVersion.current === version
    exporting.current = true
    setExportBusy(true)
    setExportError(null)
    setExportMessage(null)
    try {
      const response = await fetch(`${API}/exportar`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'DESCARGAR', empresa, mes, cuentas, hash: freshPreview.hash, confirmacion: true }) })
      if (!active()) return
      checkResponse(response)
      if (!response.headers.get('Content-Type')?.toLowerCase().includes('text/csv')) throw new Error('La respuesta no es un CSV. Genera una nueva vista previa.')
      const blob = await response.blob()
      if (!active()) return
      const url = URL.createObjectURL(blob)
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = `M9-BORRADOR-${empresa}-${mes}.csv`
        document.body.appendChild(link)
        try { link.click() } finally { link.remove() }
      } finally { URL.revokeObjectURL(url) }
      if (active()) {
        setExportMessage('CSV BORRADOR descargado. No se ha enviado a A3 ni a terceros.')
        setPreview(null)
        setConfirmed(false)
      }
    } catch (cause) {
      if (active()) { setExportError(incident(cause)); setPreview(null); setConfirmed(false) }
    } finally {
      if (active()) { setExportBusy(false); exporting.current = false }
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-semibold text-gray-900">Entrada automática de facturas</h1><p className="mt-1 text-sm text-gray-600">M9 · Lectura y propuestas para revisión, sin contabilizar.</p></div>
        <nav aria-label="Navegación de facturas" className="flex flex-wrap gap-4 text-sm text-blue-700"><Link className="underline" href="/admin/finanzas/facturas">Volver a facturas</Link><Link className="underline" href="/admin/finanzas/exportar-a3">Exportar A3</Link></nav>
      </header>
      {!canWrite && <p className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">Solo lectura: puedes consultar resultados existentes, pero no iniciar lecturas ni realizar operaciones POST de vista previa o descarga.</p>}
      <section className={panel} aria-labelledby="m9-ambito">
        <h2 id="m9-ambito" className="text-lg font-semibold text-gray-900">Empresa y mes</h2>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <label className="w-48 text-sm font-medium text-gray-700" htmlFor="m9-empresa">Empresa<select id="m9-empresa" className={field} value={empresa} onChange={event => { if (event.target.value === empresa) return; setCuentaBancoId(null); restartReading(); setEmpresa(event.target.value as M9Company) }}><option value="io">IO</option><option value="vola">VOLA</option></select></label>
          <label className="w-48 text-sm font-medium text-gray-700" htmlFor="m9-mes">Mes<input id="m9-mes" className={field} type="month" required value={mes} onChange={event => { if (event.target.value === mes) return; setCuentaBancoId(null); restartReading(); setMes(event.target.value) }} /></label>
          <button type="button" className={button} disabled={!canWrite || loading || !validMonth(mes)} onClick={() => { if (reading.current || !canWrite) return; restartReading(); setRefresh(value => value + 1) }}>Volver a leer</button>
          {!canWrite && <button type="button" className={button} disabled={loading || !validMonth(mes)} onClick={() => { if (reading.current) return; restartReading(); setRefresh(value => value + 1) }}>Actualizar vista</button>}
        </div>
        <label className="mt-4 block max-w-xl text-sm font-medium text-gray-700" htmlFor="m9-cuenta-banco">Cuenta de banco para esta empresa (solo en esta vista)<select id="m9-cuenta-banco" className={field} value={cuentaBancoId ?? ''} disabled={scanning} aria-describedby="m9-cuenta-banco-ayuda" onChange={event => { void selectBankAccount(event.target.value || null) }}><option value="">Sin cuenta seleccionada</option>{(scopedView?.cuentasBanco || []).map(cuenta => <option key={cuenta.id} value={cuenta.id}>{cuenta.label}</option>)}</select></label>
        <p id="m9-cuenta-banco-ayuda" className="mt-2 text-xs text-gray-600">Comprueba que pertenece a la empresa: no se guarda esta elección ni se confirma ningún pago. Las cuentas disponibles no están asignadas a una empresa por esta vista.</p>
        <p className="mt-3 text-xs text-gray-500">La lectura se inicia al abrir o cambiar empresa/mes con permiso de escritura: 5 documentos por lote del servidor, máximo 100 lotes por actualización. Sin lectura periódica ni programación futura.</p>
        <div className="mt-3 text-sm text-gray-700" role="status" aria-live="polite" aria-atomic="true">
          {loading ? <p>{scanning ? 'Leyendo documentos…' : 'Cargando resultados existentes…'}</p> : currentView && <p>Consulta actualizada para {empresa.toUpperCase()} · {mes}.</p>}
          {progress && <p>Lotes: {progress.batches} / 100 · Leídas: {progress.leidas} · Reutilizadas: {progress.reutilizadas} · Errores: {progress.errores} · Documentos disponibles: {progress.total}</p>}
        </div>
      </section>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">Incidencia: {error} No se reintentará automáticamente.</p>}
      {scanWarning && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{scanWarning}</p>}
      <div aria-busy={loading}>{currentView && <M9InboxDocuments view={currentView} />}</div>
      <M9Mailbox />
      <section className={panel} aria-labelledby="m9-a3">
        <h2 id="m9-a3" className="text-lg font-semibold text-gray-900">Exportación A3 · BORRADOR</h2>
        <p className="mt-1 text-sm text-gray-600">Revisa explícitamente las cuentas de proveedores, compras e IVA. No hay cuentas seleccionadas por defecto. El CSV es un BORRADOR: no garantiza la aceptación en A3 y no se envía a terceros.</p>
        {!writableExport && <p className="mt-3 text-sm font-medium text-gray-700">Exportación en solo lectura: permisos no suficientes. La vista previa y la descarga requieren lectura, escritura y exportación.</p>}
        <div className="mt-4 grid gap-4 sm:grid-cols-3">{(['proveedores', 'compras', 'iva'] as const).map(nombre => <label key={nombre} htmlFor={`m9-cuenta-${nombre}`} className="text-sm font-medium text-gray-700">{({ proveedores: 'Cuenta de proveedores', compras: 'Cuenta de compras', iva: 'Cuenta de IVA' })[nombre]}<input id={`m9-cuenta-${nombre}`} className={field} type="text" inputMode="numeric" pattern="[0-9]{3,12}" maxLength={12} required autoComplete="off" aria-describedby="m9-cuentas-ayuda" value={cuentas[nombre]} disabled={!writableExport} onChange={event => { invalidateExport(); setCuentas(value => ({ ...value, [nombre]: event.target.value })) }} /></label>)}</div>
        <p id="m9-cuentas-ayuda" className="mt-2 text-xs text-gray-600">Introduce de 3 a 12 dígitos en las tres cuentas y verifica que correspondan a esta empresa. Cambiar cuentas, empresa, mes o lectura invalida la vista previa y la confirmación.</p>
        <button type="button" className={`${button} mt-4`} disabled={!writableExport || loading || exportBusy || !currentView || !validAccounts(cuentas)} onClick={() => { void previewExport() }}>Vista previa</button>
        {exportBusy && <p role="status" className="mt-3 text-sm text-gray-600">Preparando exportación…</p>}
        {exportError && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{exportError}</p>}
        {exportMessage && <p role="status" className="mt-3 text-sm text-gray-700">{exportMessage}</p>}
        {freshPreview && <M9ExportPreviewTable preview={freshPreview} />}
        <label className="mt-5 flex items-start gap-2 text-sm text-gray-700" htmlFor="m9-confirmacion"><input id="m9-confirmacion" type="checkbox" className="mt-1 h-4 w-4" checked={confirmed && !!freshPreview} disabled={!writableExport || loading || exportBusy || !freshPreview?.listo} onChange={event => setConfirmed(event.target.checked)} />He revisado las cuentas y esta vista previa vigente. Confirmo descargar el CSV BORRADOR, sin garantía de aceptación A3.</label>
        <button type="button" className={`${button} mt-4`} disabled={!writableExport || loading || exportBusy || !freshPreview?.listo || !confirmed} onClick={() => { void downloadExport() }}>Descargar CSV BORRADOR</button>
        {!freshPreview && <p className="mt-2 text-xs text-gray-500">La descarga requiere una vista previa nueva para el ámbito y las cuentas actuales.</p>}
      </section>
    </div>
  )
}
