'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowDownTrayIcon, ArrowPathIcon, MagnifyingGlassIcon, XMarkIcon, ChevronLeftIcon, ChevronRightIcon, ShieldCheckIcon, CircleStackIcon } from '@heroicons/react/24/outline'
import { catalogoPeriod, type CatalogoDetail, type CatalogoFilters, type CatalogoResult, type CatalogoTarifa } from '@/lib/m10/catalogo'
import { usePanelReport, TableExportActions, focusPanelReportActions } from '@/components/admin/m11/PanelReports'
import { buildCatalogoPanelReport, catalogoReportExportAllowed } from '@/lib/m10/catalogo-report'
import { useRole } from '@/components/admin/RoleContext'

const eur = (value: number | null) => value === null ? 'Sin dato' : value.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
const day = (value: string | null) => value ? new Date(value).toLocaleDateString('es-ES', { timeZone: 'UTC' }) : 'Sin fecha'
const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:opacity-50'
const button = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-40'
const tabs = [{ key: 'clientes', label: 'Clientes y contratos locales' }, { key: 'historial', label: 'Historial de precios' }, { key: 'facturacion', label: 'Comparar facturación ISP' }] as const
function query(filters: Partial<CatalogoFilters>) {
  const params = new URLSearchParams()
  Object.entries(filters).forEach(([key, value]) => { if (value !== null && value !== undefined && value !== '') params.set(key, String(value)) })
  return params.toString()
}
async function json<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin' })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'No se pudo cargar la consulta. Reintenta.')
  return data
}
function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"><p>{message}</p>{retry && <button className={`${button} mt-3`} onClick={retry}><ArrowPathIcon className="h-4 w-4" />Reintentar</button>}</div>
}
function Pagination({ page, pages, total, loading, change }: { page: number; pages: number; total: number; loading: boolean; change: (page: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600"><span>{total.toLocaleString('es-ES')} resultados · Página {page} de {pages}</span><div className="flex gap-2"><button className={button} disabled={loading || page <= 1} onClick={() => change(page - 1)} aria-label="Página anterior"><ChevronLeftIcon className="h-4 w-4" />Anterior</button><button className={button} disabled={loading || page >= pages} onClick={() => change(page + 1)} aria-label="Página siguiente">Siguiente<ChevronRightIcon className="h-4 w-4" /></button></div></div>
}
function Proposal({ item }: { item: CatalogoTarifa }) {
  if (item.precio2027 !== null) return <><span className="font-semibold text-indigo-800">{eur(item.precio2027)}</span><span className="block text-xs text-slate-500">{item.propuestas}/{item.contratosNativos} contratos nativos · propuesta</span></>
  if (item.propuestaMin !== null) return <><span className="font-medium text-indigo-800">{eur(item.propuestaMin)} – {eur(item.propuestaMax)}</span><span className="block text-xs text-amber-700">Variable o parcial · {item.propuestas}/{item.contratosNativos} contratos nativos</span></>
  return <span className="text-xs text-slate-500">Sin propuesta documentada</span>
}
function Detail({ item, mes, close }: { item: CatalogoTarifa; mes: string; close: () => void }) {
  const [tab, setTab] = useState<CatalogoFilters['detalle']>('clientes')
  const [page, setPage] = useState(1), [attempt, setAttempt] = useState(0)
  const [data, setData] = useState<CatalogoDetail | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); setData(null)
    json<CatalogoDetail>(`/api/admin/tarifas/catalogo?${query({ tarifaId: item.id, detalle: tab, detallePage: page, mes })}`, controller.signal)
      .then(setData).catch(e => { if (!controller.signal.aborted) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [item.id, mes, tab, page, attempt])
  return <section aria-labelledby="catalogo-detalle" className="overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-sm">
    <div className="flex items-start justify-between gap-4 border-b border-slate-200 bg-indigo-50/50 p-5"><div><p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">Ficha del producto · solo lectura</p><h2 ref={heading} tabIndex={-1} id="catalogo-detalle" className="mt-1 text-xl font-semibold text-slate-900 outline-none">{item.nombreComercial || item.nombre}</h2><p className="mt-1 text-sm text-slate-500">ID {item.id} · ISP {item.ispGestionId || 'sin identificador'} · {catalogoPeriod(item.periodicidad)}</p></div><button className={button} onClick={close} aria-label="Cerrar detalle"><XMarkIcon className="h-5 w-5" /></button></div>
    <div className="grid grid-cols-2 gap-4 border-b border-slate-200 p-5 sm:grid-cols-4"><div><p className="text-xs text-slate-500">Venta mensual sin IVA</p><p className="mt-1 font-semibold text-slate-900">{eur(item.venta)}</p></div><div><p className="text-xs text-slate-500">Coste operador de ficha</p><p className="mt-1 font-semibold text-slate-900">{eur(item.coste)}</p></div><div><p className="text-xs text-slate-500">Precio del periodo</p><p className="mt-1 font-semibold text-slate-900">{eur(item.precioPeriodo)}</p></div><div><p className="text-xs text-slate-500">Actualizado en origen</p><p className="mt-1 font-semibold text-slate-900">{day(item.updatedAt)}</p></div></div>
    <div role="tablist" aria-label="Detalle de tarifa" className="flex overflow-x-auto border-b border-slate-200 px-3">{tabs.map(t => <button key={t.key} id={`catalogo-tab-${t.key}`} role="tab" aria-selected={tab === t.key} aria-controls="catalogo-tabpanel" className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium ${tab === t.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`} onClick={() => { setTab(t.key); setPage(1) }}>{t.label}</button>)}</div>
    <div role="tabpanel" id="catalogo-tabpanel" aria-labelledby={`catalogo-tab-${tab}`} aria-busy={loading}>
      <p className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs leading-relaxed text-slate-600">{tab === 'clientes' ? 'Universo local (contratos_servicio), separado de los contratos nativos usados para proveedor, propuesta y facturación. Contratos locales activos que conservan exactamente esta etiqueta de tarifa. Las relaciones ambiguas se señalan, nunca se asignan por parecido. Clientes identificados por su ID ISP; no por nombre ni CIF.' : tab === 'historial' ? 'Registros existentes de historial_cambios. Si no constan el precio anterior y el posterior, se muestran sin dato; una sincronización no crea un cambio histórico.' : `Mes ${mes}. Se listan líneas reales enlazadas por código de contrato nativo y tarifa exacta única, sin exigir FK local. La identidad del cliente queda por revisar si no está acreditado el mismo namespace en el contrato y la factura fuente. Se comparan exclusivamente líneas netas de servicio con factura ISP, contrato y tarifa inequívocos, cantidad y periodo completo. Fechas incompletas, prorrateos o precio histórico no acreditado: por revisar. Nunca se comparan totales de factura.`}</p>
      {loading && <div role="status" className="p-8 text-sm text-slate-500">Cargando {tabs.find(t => t.key === tab)?.label.toLowerCase()}…</div>}
      {error && <div className="p-5"><ErrorBox message={error} retry={() => setAttempt(n => n + 1)} /></div>}
      {!loading && !error && data && <>
        {!data.total ? <div className="p-8 text-center text-sm text-slate-500">{tab === 'historial' ? 'No hay historial registrado para esta tarifa. No se inventa una evolución de precios.' : tab === 'clientes' ? 'No hay contratos locales activos con esta etiqueta exacta.' : 'No hay líneas reales enlazadas por contrato nativo y tarifa exacta única para este mes. La ausencia de datos no acredita que la facturación sea correcta.'}</div> : <div className="overflow-x-auto">
          {tab === 'clientes' && <table className="w-full min-w-[750px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['Cliente ISP', 'Contrato', 'Precio contractual', 'Alta / baja', 'Relación'].map(h => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.clientes.map(c => <tr key={c.id}><td className="px-5 py-4"><p className="font-medium text-slate-800">{c.cliente || 'Identidad por revisar'}</p><p className="text-xs text-slate-500">ID ISP {c.clienteId}</p></td><td className="px-5 py-4 text-slate-600">ISP {c.contratoIspId}<span className="block text-xs">Rentabilidad: {c.codigoRentabilidad || 'sin vínculo inequívoco'}</span></td><td className="px-5 py-4 text-slate-700">{eur(c.precioContrato)}<span className="block text-xs text-slate-500">No se presupone precio unitario</span></td><td className="px-5 py-4 text-xs text-slate-600">{day(c.inicio)} / {c.baja ? day(c.baja) : 'sin baja'}</td><td className={`px-5 py-4 text-xs ${c.estado.startsWith('Por revisar') ? 'text-amber-700' : 'text-emerald-700'}`}>{c.estado}</td></tr>)}</tbody></table>}
          {tab === 'historial' && <table className="w-full min-w-[650px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['Fecha', 'Acción registrada', 'Antes sin IVA', 'Después sin IVA', 'Evidencia'].map(h => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.historial.map(h => <tr key={h.id}><td className="px-5 py-4 text-slate-600">{day(h.fecha)}</td><td className="px-5 py-4 text-slate-700">{h.accion}</td><td className="px-5 py-4 text-slate-700">{eur(h.antes)}</td><td className="px-5 py-4 font-medium text-slate-800">{eur(h.despues)}</td><td className="max-w-sm px-5 py-4 text-xs text-slate-500">{h.nota}</td></tr>)}</tbody></table>}
          {tab === 'facturacion' && <table className="w-full min-w-[1050px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['Factura / contrato', 'Servicio', 'Neto línea / cantidad', 'Unitario facturado', 'Catálogo periodo', 'Diferencia / estado'].map(h => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.facturacion.map(l => <tr key={l.id}><td className="px-5 py-4"><p className="font-medium text-slate-800">{l.factura || 'Sin factura ISP'}</p><p className="text-xs text-slate-500">Contrato {l.contrato} · {day(l.fecha)}</p></td><td className="max-w-xs px-5 py-4 text-xs text-slate-600"><p>{l.concepto || 'Sin concepto'}</p><p className="mt-1">{day(l.desde)} → {day(l.hasta)}</p></td><td className="px-5 py-4 text-slate-700">{eur(l.base)} / {l.cantidad ?? 'sin cantidad'}</td><td className="px-5 py-4 text-slate-700">{eur(l.precioUnitario)}</td><td className="px-5 py-4 text-slate-700">{eur(l.precioCatalogo)}</td><td className="max-w-sm px-5 py-4"><span className={`rounded-full px-2 py-1 text-xs font-medium ${l.estado === 'COINCIDE' ? 'bg-emerald-50 text-emerald-700' : l.estado === 'DIFERENCIA' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>{l.estado === 'COINCIDE' ? 'Coincide' : l.estado === 'DIFERENCIA' ? `Diferencia ${eur(l.diferencia)}` : 'Por revisar'}</span><p className="mt-2 text-xs text-slate-500">{l.motivo}</p></td></tr>)}</tbody></table>}
        </div>}
        <Pagination page={data.page} pages={data.pages} total={data.total} loading={loading} change={setPage} />
      </>}
    </div>
  </section>
}
export default function CatalogoPanel() {
  const [filters, setFilters] = useState({ q: '', categoria: '', estado: 'todas', coste: 'todos', mes: new Date().toISOString().slice(0, 7), page: 1 })
  const [search, setSearch] = useState(''), [data, setData] = useState<CatalogoResult | null>(null)
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState<CatalogoTarifa | null>(null)
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState('')
  const [loadedKey, setLoadedKey] = useState('')
  const requestKey = `${query(filters as Partial<CatalogoFilters>)}#${attempt}`
  const role = useRole()
  const canExport = catalogoReportExportAllowed(role.hasAreaAccess)
  const report = useMemo(() => canExport && !loading && !error && data && loadedKey === requestKey ? buildCatalogoPanelReport(data, filters) : null, [canExport, loading, error, data, loadedKey, requestKey, filters])
  usePanelReport(report)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); setSelected(null)
    json<CatalogoResult>(`/api/admin/tarifas/catalogo?${query(filters as Partial<CatalogoFilters>)}`, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setData(result); setLoadedKey(requestKey) } }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [filters, attempt, requestKey])
  const submit = (event: FormEvent) => { event.preventDefault(); setFilters(f => ({ ...f, q: search.trim(), page: 1 })) }
  const change = (key: string, value: string) => setFilters(f => ({ ...f, [key]: value, page: 1 }))
  const excel = async () => {
    if (!canExport) { setExportError('No tienes permiso de exportación del catálogo.'); return }
    setExporting(true); setExportError('')
    try {
      const response = await fetch(`/api/admin/tarifas/catalogo/excel?${query(filters as Partial<CatalogoFilters>)}`, { cache: 'no-store', credentials: 'same-origin' })
      if (!response.ok) { const body = await response.json().catch(() => null); throw new Error(body?.error || 'No se pudo exportar el catálogo.') }
      const url = URL.createObjectURL(await response.blob()), anchor = document.createElement('a')
      anchor.href = url; anchor.download = `catalogo-tarifas-${filters.mes}.xlsx`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setExportError(e instanceof Error ? e.message : 'No se pudo exportar. Reintenta.') }
    finally { setExporting(false) }
  }
  return <main className="mx-auto max-w-[1600px] space-y-6 p-4 text-slate-900 sm:p-6 lg:p-8">
    <header className="overflow-hidden rounded-2xl bg-slate-900 p-6 text-white shadow-sm sm:p-8"><div className="flex flex-wrap items-start justify-between gap-5"><div><div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-indigo-200"><CircleStackIcon className="h-4 w-4" />M10 · Catálogo de tarifas<span className="rounded bg-white/10 px-2 py-1 tracking-normal">STAGING</span></div><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Cada producto, con sus cifras claras.</h1><p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300">Venta, coste, margen y clientes en una sola consulta. Revisa el historial y contrasta las líneas facturadas sin modificar los datos de origen.</p></div><span className="flex items-center gap-2 rounded-full border border-white/15 px-3 py-2 text-xs text-slate-200"><ShieldCheckIcon className="h-4 w-4 text-emerald-300" />ISP manda · solo lectura</span></div></header>
    <section aria-label="Resumen del catálogo" className="grid gap-3 sm:grid-cols-3">{[{ title: 'Productos en catálogo', value: data?.resumen.total, note: 'Recuento real de tarifas' }, { title: 'Tarifas activas', value: data?.resumen.activas, note: 'Estado actual en origen' }, { title: 'Sin coste documentado', value: data?.resumen.sinCoste, note: 'Sin coste no significa coste cero' }].map(c => <div key={c.title} className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{c.title}</p><p className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">{error ? '—' : c.value?.toLocaleString('es-ES') ?? '—'}</p><p className="mt-2 text-xs text-slate-500">{c.note}</p></div>)}</section>
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="Lista de productos">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><h2 className="font-semibold">Catálogo de productos</h2><p className="mt-1 text-xs text-slate-500">Importes sin IVA · márgenes orientativos de la ficha de tarifa</p></div><div className="flex gap-2"><button className={button} disabled={loading} onClick={() => setAttempt(n => n + 1)} aria-label="Actualizar catálogo"><ArrowPathIcon className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button><button className={button} onClick={excel} disabled={!canExport || exporting || loading || !!error}><ArrowDownTrayIcon className="h-4 w-4" />{exporting ? 'Preparando…' : 'Exportar Excel'}</button></div></div>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-3"><button className={button} onClick={focusPanelReportActions} disabled={!report}>Informe de la página</button><p className="text-xs text-slate-500">M11 exporta solo la página actual; el Excel del catálogo incluye todos los resultados de los filtros.</p>{report && <TableExportActions table={report.tables[0]} title={report.title} filters={report.filters} />}</div>
      <form onSubmit={submit} className="grid items-end gap-3 border-b border-slate-200 p-5 sm:grid-cols-2 xl:grid-cols-[minmax(220px,2fr)_1fr_1fr_1fr_160px]">
        <label className="text-xs font-medium text-slate-600">Buscar producto o ID ISP<div className="relative mt-1"><MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={search} onChange={e => setSearch(e.target.value)} maxLength={100} placeholder="Nombre, producto, ID…" className={`${control} w-full pl-9 pr-16`} /><button type="submit" className="absolute right-2 top-2 rounded px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">Buscar</button></div></label>
        <label className="text-xs font-medium text-slate-600">Categoría<select className={`${control} mt-1 w-full`} value={filters.categoria} onChange={e => change('categoria', e.target.value)}><option value="">Todas las categorías</option>{data?.categorias.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="text-xs font-medium text-slate-600">Estado<select className={`${control} mt-1 w-full`} value={filters.estado} onChange={e => change('estado', e.target.value)}><option value="todas">Todas las tarifas</option><option value="activas">Activas</option><option value="inactivas">Inactivas</option></select></label>
        <label className="text-xs font-medium text-slate-600">Coste documentado<select className={`${control} mt-1 w-full`} value={filters.coste} onChange={e => change('coste', e.target.value)}><option value="todos">Con y sin coste</option><option value="con">Con coste</option><option value="sin">Sin coste</option></select></label>
        <label className="text-xs font-medium text-slate-600">Mes facturado<input type="month" className={`${control} mt-1 w-full`} value={filters.mes} onChange={e => { if (e.target.value) change('mes', e.target.value) }} /></label>
      </form>
      {exportError && <div className="p-4"><ErrorBox message={exportError} /></div>}
      <div aria-live="polite" aria-busy={loading}>
        {loading && <div role="status" className="space-y-4 p-6"><p className="text-sm text-slate-500">Consultando catálogo y fuentes vinculadas…</p>{[1, 2, 3, 4].map(n => <div key={n} className="h-12 animate-pulse rounded-lg bg-slate-100" />)}</div>}
        {!loading && error && <div className="p-5"><ErrorBox message={error} retry={() => setAttempt(n => n + 1)} /></div>}
        {!loading && !error && data && <>
          {!data.items.length ? <div className="px-6 py-14 text-center"><MagnifyingGlassIcon className="mx-auto h-8 w-8 text-slate-300" /><h3 className="mt-3 font-medium text-slate-800">No hay productos con estos filtros</h3><p className="mt-2 text-sm text-slate-500">Prueba con otra búsqueda o elimina los filtros.</p><button className={`${button} mt-4`} onClick={() => { setSearch(''); setFilters(f => ({ ...f, q: '', categoria: '', estado: 'todas', coste: 'todos', page: 1 })) }}>Limpiar filtros</button></div> : <div className="overflow-x-auto"><table className="w-full min-w-[1150px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr>{['Producto / proveedor', 'Venta €/mes', 'Coste €/mes', 'Margen', 'Clientes activos locales', 'Precio 2027 propuesto', ''].map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-5 py-3 font-medium">{h || <span className="sr-only">Detalle</span>}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{data.items.map(t => <tr key={t.id} className={`${selected?.id === t.id ? 'bg-indigo-50/60' : 'hover:bg-slate-50/70'}`}><td className="max-w-sm px-5 py-4"><p className="font-semibold text-slate-900">{t.nombreComercial || t.nombre}</p>{t.nombreComercial && t.nombreComercial !== t.nombre && <p className="mt-1 text-xs text-slate-500">{t.nombre}</p>}<div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><span className={`rounded px-2 py-0.5 ${t.activa ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{t.activa ? 'Activa' : 'Inactiva'}</span><span className="text-slate-500">{t.categoria} · {catalogoPeriod(t.periodicidad)}</span></div><p className="mt-2 text-xs text-slate-500">{t.proveedores.length ? t.proveedores.join(' · ') : 'Proveedor sin documentar'}</p><p className="mt-1 text-xs text-slate-500">{t.contratosNativos === null ? 'Fuente nativa no disponible' : `${t.contratosNativos} contratos nativos exactos · última versión`}</p></td><td className="whitespace-nowrap px-5 py-4 font-semibold text-slate-800">{eur(t.venta)}</td><td className={`whitespace-nowrap px-5 py-4 ${t.coste === null ? 'text-amber-700' : 'text-slate-600'}`}>{eur(t.coste)}</td><td className="whitespace-nowrap px-5 py-4"><p className={`font-medium ${t.margen !== null && t.margen < 0 ? 'text-red-700' : 'text-slate-800'}`}>{eur(t.margen)}</p><p className="mt-1 text-xs text-slate-500">{t.margenPct === null ? 'Sin porcentaje' : `${t.margenPct.toLocaleString('es-ES')} %`}</p></td><td className="px-5 py-4"><p className="font-medium text-slate-800">{t.clientes.toLocaleString('es-ES')}</p><p className="mt-1 text-xs text-slate-500">{t.contratos} contratos locales exactos</p>{t.ambiguos > 0 && <p className="mt-1 text-xs text-amber-700">{t.ambiguos} por revisar</p>}</td><td className="px-5 py-4"><Proposal item={t} /></td><td className="px-5 py-4"><button className={`${button} whitespace-nowrap`} onClick={() => setSelected(t)} aria-label={`Ver detalle de ${t.nombre}`}>Ver ficha<ChevronRightIcon className="h-4 w-4" /></button></td></tr>)}</tbody></table></div>}
          <Pagination page={data.page} pages={data.pages} total={data.total} loading={loading} change={page => setFilters(f => ({ ...f, page }))} />
        </>}
      </div>
      <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs leading-relaxed text-slate-500"><p>{data?.escenario ? `Propuesta 2027: «${data.escenario.nombre}», resultado aprobado congelado con efecto ${day(data.escenario.fechaEfecto)}. Cobertura sobre contratos nativos exactos (última versión), no sobre contratos locales activos. Un rango puede ser parcial. No se aplica ningún cambio.` : 'Precio 2027: no hay resultado aprobado de 2027 disponible. No se calculan ni se presentan propuestas inventadas.'}</p><p className="mt-1">Proveedor y propuesta: contratos nativos con código acreditado y tarifa exacta única global; no se presume que estén activos. Clientes: universo local separado. El Excel incluye todos los resultados autorizados de los filtros aplicados; la pantalla muestra solo la página actual y no se exporta otra página como si fuera completa. Coste y margen de ficha; no representan el margen real de cada cliente.</p></div>
    </section>
    {selected && <Detail key={selected.id} item={selected} mes={filters.mes} close={() => setSelected(null)} />}
  </main>
}
