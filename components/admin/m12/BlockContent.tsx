'use client'

import type { ReactNode } from 'react'
import type { M12Event, M12Header, M12Response } from '@/lib/m12/types'
import { filterInternalEvents } from './contract'
import NoteComposer from './NoteComposer'
import { mergeCustomerTimeline } from './timeline'

export const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? 'Sin dato' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(value)
export const number = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? 'Sin dato' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: 4 }).format(value)
export const date = (value: string | null | undefined) => {
  if (!value) return 'Sin dato'
  // Fechas civiles conservan su día, independientemente del huso del navegador.
  const civil = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const parsed = new Date(civil ? `${value}T12:00:00Z` : value)
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: civil ? 'UTC' : 'Europe/Madrid' }).format(parsed)
}
const text = (value: string | null | undefined) => value?.trim() || 'Sin dato'
export function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-950 [overflow-wrap:anywhere]">{children}</div>
}
function Empty({ children = 'No hay registros disponibles.' }: { children?: ReactNode }) {
  return <p className="py-3 text-sm text-slate-500">{children}</p>
}
function Fields({ fields }: { fields: [string, ReactNode][] }) {
  return <dl className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">{fields.map(([label, value], i) => <div key={`${label}-${i}`} className="min-w-0"><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="mt-1 text-sm text-slate-900 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
}
type Row = { key: string; values: ReactNode[] }
/** La tabla sólo desplaza su propia caja; en móvil se convierte en fichas. */
function Rows({ title, columns, rows }: { title: string; columns: string[]; rows: Row[] }) {
  if (!rows.length) return <Empty />
  return <>
    <div className="hidden w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-slate-200 sm:block" role="region" aria-label={`${title}: tabla desplazable`} tabIndex={0}>
      <table className="w-full text-left text-sm"><caption className="sr-only">{title}</caption><thead className="bg-slate-50 text-xs text-slate-600"><tr>{columns.map(column => <th key={column} scope="col" className="whitespace-nowrap px-3 py-3 font-semibold">{column}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map(row => <tr key={row.key}>{row.values.map((value, i) => <td key={i} className="min-w-[7rem] max-w-xs px-3 py-3 align-top text-slate-800 [overflow-wrap:anywhere]">{value}</td>)}</tr>)}</tbody></table>
    </div>
    <ul className="space-y-3 sm:hidden" aria-label={title}>{rows.map(row => <li key={row.key} className="min-w-0 rounded-xl border border-slate-200 p-3"><dl className="grid min-w-0 grid-cols-2 gap-3">{row.values.map((value, i) => <div key={i} className={`min-w-0 ${i === 0 ? 'col-span-2' : ''}`}><dt className="text-xs text-slate-500">{columns[i]}</dt><dd className="mt-1 text-sm text-slate-900 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl></li>)}</ul>
  </>
}
function Events({ title, events }: { title: string; events: M12Event[] }) {
  if (!events.length) return <Empty>No hay {title.toLowerCase()} disponibles.</Empty>
  return <ol className="space-y-4 border-l-2 border-orange-100 pl-4" aria-label={title}>{[...events].sort((a, b) => b.fecha.localeCompare(a.fecha)).map((event, index) => <li key={`${event.id}-${index}`} className="min-w-0 [overflow-wrap:anywhere]"><div className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><h4 className="text-sm font-semibold text-slate-900">{event.titulo}</h4><time dateTime={event.fecha} className="text-xs text-slate-500">{date(event.fecha)}</time></div><p className="mt-1 text-xs text-slate-500">{event.tipo} · {text(event.autor)} · {event.fuente}</p>{event.texto && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{event.texto}</p>}</li>)}</ol>
}

export default function BlockContent({ header, response, canRegisterActivity, relatedEvents = [], onNoteSaved = () => {} }: { header: M12Header; response: M12Response; canRegisterActivity: boolean; relatedEvents?: M12Event[]; onNoteSaved?: () => void }) {
  switch (response.bloque) {
    case 'datos': {
      const data = (response as M12Response<'datos'>).datos
      return <div className="space-y-5">{data.completa === false && <Notice>Datos parciales: la fuente ha recortado la carga. No representan toda la ficha.</Notice>}{data.aviso && <Notice>{data.aviso}</Notice>}{data.campos.length ? <Fields fields={data.campos.map(([label, value]) => [label, text(value)])} /> : <Empty>No hay más datos de identificación disponibles.</Empty>}{header.permissions.contactos && <div><h3 className="mb-3 text-sm font-semibold text-slate-900">Contactos vinculados</h3><Rows title="Contactos" columns={['Nombre', 'Papel', 'Email', 'Teléfono']} rows={data.contactos.map((c, index) => ({ key: `${c.id}-${index}`, values: [c.nombre, text(c.papel), text(c.email), text(c.telefono)] }))} /></div>}</div>
    }
    case 'contratos': {
      const data = (response as M12Response<'contratos'>).datos
      return <div className="space-y-3"><p className="text-sm text-slate-500">Cantidad, precio unitario y venta según ISP Gestión. Un dato ausente no equivale a cero.</p>{!data.completa && <Notice>Listado parcial: no representa todos los contratos del cliente.</Notice>}{data.aviso && <Notice>{data.aviso}</Notice>}<Rows title="Contratos ISP Gestión" columns={['Contrato / servicio', 'Estado', 'Cantidad', 'Precio unitario', 'Venta', 'Periodicidad', 'Alta', 'Fin', 'Fuente / actualización']} rows={data.contratos.map((c, index) => ({ key: `${c.id}-${index}`, values: [<><b>{c.codigo}</b><br />{c.servicio}</>, c.estado, number(c.cantidad), money(c.precioUnitario), money(c.venta), text(c.periodicidad), date(c.alta), date(c.fin), <>{c.fuente}<br />{date(c.actualizado)}</>] }))} /></div>
    }
    case 'facturas': {
      const data = (response as M12Response<'facturas'>).datos
      return <div className="space-y-4"><div className="rounded-xl bg-slate-50 p-4"><p className="text-xs font-medium text-slate-500">Saldo pendiente según la fuente</p><p className="mt-1 text-2xl font-semibold text-slate-900">{money(data.deuda.total)}</p><p className="mt-2 text-sm text-slate-600">Criterio de antigüedad: {data.deuda.criterio || 'Sin dato'}</p><p className="mt-1 text-xs text-slate-500">No se deduce el saldo restando ni se confunde una factura sin dato con una deuda.</p></div>{(!data.completa || !data.deuda.completa) && <Notice>Información parcial. El listado o el saldo no cubren toda la facturación; no son un total completo.</Notice>}{data.aviso && <Notice>{data.aviso}</Notice>}{data.deuda.tramos.length > 0 && <Fields fields={data.deuda.tramos.map(t => [t.etiqueta, money(t.importe)])} />}<Rows title="Facturas" columns={['Número', 'Fecha', 'Vencimiento', 'Total', 'Pendiente', 'Estado', 'Fuente']} rows={data.facturas.map((f, index) => ({ key: `${f.id}-${index}`, values: [f.numero, date(f.fecha), date(f.vencimiento), money(f.total), money(f.pendiente), f.estado, f.fuente] }))} /></div>
    }
    case 'margen': {
      if (!header.permissions.margen) return null
      const data = (response as M12Response<'margen'>).datos
      return <div className="space-y-4"><p className="text-sm text-slate-500">Información interna · Periodo: {text(data.mes)}. El coste estimado se muestra separado del coste registrado.</p>{data.aviso && <Notice>{data.aviso}</Notice>}{data.total && <Fields fields={[["Venta total", money(data.total.venta)], ["Coste registrado", money(data.total.coste)], ["Coste estimado", money(data.total.costeEstimado)], ["Margen total", money(data.total.margen)], ["Margen (%)", data.total.porcentaje == null ? 'Sin dato' : `${number(data.total.porcentaje)} %`]]} />}<Rows title="Margen por servicio (interno)" columns={['Contrato / servicio', 'Venta', 'Coste registrado', 'Coste estimado', 'Margen', 'Margen (%)']} rows={data.servicios.map((m, index) => ({ key: `${m.contrato}-${index}`, values: [<>{m.contrato}<br />{m.servicio}</>, money(m.venta), money(m.coste), money(m.costeEstimado), money(m.margen), m.porcentaje == null ? 'Sin dato' : `${number(m.porcentaje)} %`] }))} /></div>
    }
    case 'renovaciones': {
      const data = (response as M12Response<'renovaciones'>).datos
      return <div className="space-y-4">{data.completa === false && <Notice>Renovaciones y periodos parciales: la fuente ha recortado la carga. No representan todos los registros.</Notice>}<Notice>Los periodos marcados «Revisar» requieren comprobación. No acreditan un impago ni una interrupción del servicio.</Notice>{data.aviso && <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{data.aviso}</p>}<Rows title="Renovaciones" columns={['Contrato', 'Servicio', 'Fecha', 'Tipo']} rows={data.renovaciones.map((r, index) => ({ key: `${r.contrato}-${r.fecha}-${index}`, values: [r.contrato, r.servicio, date(r.fecha), r.tipo] }))} /><h3 className="text-sm font-semibold text-slate-900">Periodos a revisar</h3><Rows title="Periodos a revisar" columns={['Periodo', 'Estado', 'Qué revisar']} rows={data.periodos.map((gap, index) => ({ key: `${gap.mes}-${index}`, values: [gap.mes, 'Revisar', gap.descripcion] }))} /></div>
    }
    case 'actividad': {
      const data = filterInternalEvents(header, (response as M12Response<'actividad'>).datos)
      const timeline = mergeCustomerTimeline(data.eventos, data.actuaciones, data.notas, relatedEvents)
      return <div className="space-y-5">{!data.completa && <Notice>Actividad parcial: no representa todo el historial.</Notice>}{data.aviso && <Notice>{data.aviso}</Notice>}{canRegisterActivity && header.empresaId && <a className="inline-flex min-h-11 items-center rounded-xl border border-orange-200 px-4 py-2 text-sm font-semibold text-orange-800 hover:bg-orange-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600" href={`/admin/crm/empresas/${encodeURIComponent(header.empresaId)}#actividad`}>Registrar actividad en el CRM</a>}{header.permissions.crm && <div><h3 className="mb-3 text-sm font-semibold text-slate-900">Actuaciones</h3><Events title="Actuaciones" events={data.actuaciones} /></div>}{header.permissions.notas && <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="mb-2 text-sm font-semibold text-slate-900">Notas internas{!canRegisterActivity && ' · Solo lectura'}</h3><p className="mb-4 text-xs text-slate-500">Nunca se incluyen en la versión cliente del informe.</p><Events title="Notas internas" events={data.notas} />{canRegisterActivity && header.empresaId && <NoteComposer empresaId={header.empresaId} onSaved={onNoteSaved} />}</div>}<div><h3 className="mb-3 text-sm font-semibold text-slate-900">Últimos eventos · Cronología interna</h3><p className="mb-4 text-xs text-slate-500">Mostrando {Math.min(20, timeline.length)} de {timeline.length} eventos disponibles en los bloques ya cargados. No es el historial completo; el informe conserva todos los registros cargados.</p><Events title="Últimos eventos" events={timeline.slice(0, 20)} /></div></div>
    }
    case 'correos': {
      const data = (response as M12Response<'correos'>).datos
      if (!header.permissions.correos || !data.visible) return null
      return <div className="space-y-4"><p className="text-sm text-slate-500">Solo lectura de Outlook. No se envían correos ni se crean reuniones desde esta ficha.</p>{data.aviso && <Notice>{data.aviso}</Notice>}<Events title="Correos de Outlook" events={data.eventos} /></div>
    }
  }
}
