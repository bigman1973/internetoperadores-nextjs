'use client'

import { Fragment, useEffect, useId, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { FLOW_LABELS } from '@/lib/tesoreria/types'
import type { FlowCategory, Money, TreasuryCustomer, TreasuryFlow, TreasurySnapshot, TreasuryWeek } from '@/lib/tesoreria/types'

const moneyFormatter = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const dayFormatter = new Intl.DateTimeFormat('es-ES', { timeZone: 'UTC' })
const timestampFormatter = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid',
})
const categories = Object.keys(FLOW_LABELS) as FlowCategory[]
const control = 'min-h-11 rounded-xl px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
const secondaryButton = `${control} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`
const th = 'px-4 py-3 text-left text-xs font-semibold text-slate-600'
const td = 'px-4 py-3 align-top text-sm text-slate-700'
const amountCell = `${td} whitespace-nowrap text-right tabular-nums`

function formatMoney(value: Money): string {
  return typeof value === 'number' && Number.isFinite(value) ? moneyFormatter.format(value / 100) : 'sin dato'
}

function formatDate(value: string | null, timestamp = false): string {
  if (!value) return 'sin dato'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'sin dato'
  return (timestamp ? timestampFormatter : dayFormatter).format(date)
}

// Missing documents or an unknown amount never become a zero total.
function sumMoney(values: Money[]): Money {
  if (values.length === 0) return null
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value))) return null
  const total = (values as number[]).reduce((sum, value) => sum + value, 0)
  return Number.isSafeInteger(total) ? total : null
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es')
}

function usePage<T>(items: T[], size = 20) {
  const [requestedPage, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(items.length / size))
  const page = Math.min(requestedPage, pages - 1)
  return { items: items.slice(page * size, (page + 1) * size), page, pages, size, total: items.length, setPage }
}

function Pagination({ page, pages, size, total, setPage, label }: {
  page: number; pages: number; size: number; total: number; setPage: (page: number) => void; label: string
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
      <p className="text-sm text-slate-600" role="status" aria-live="polite">
        {total === 0 ? '0 resultados' : `${page * size + 1}–${Math.min((page + 1) * size, total)} de ${total}`} · {label}
      </p>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={secondaryButton} disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={`Página anterior: ${label}`}>Anterior</button>
          <span className="text-xs tabular-nums text-slate-600">{page + 1} / {pages}</span>
          <button type="button" className={secondaryButton} disabled={page === pages - 1} onClick={() => setPage(page + 1)} aria-label={`Página siguiente: ${label}`}>Siguiente</button>
        </div>
      )}
    </div>
  )
}

function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 max-w-full">
      <p className="mb-2 text-xs text-slate-500">Tabla: {label}. Desliza horizontalmente si lo necesitas.</p>
      <div role="region" aria-label={`Tabla de ${label}, con desplazamiento horizontal`} tabIndex={0}
        className="min-w-0 max-w-full overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
        {children}
      </div>
    </div>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-sm text-slate-600">{children}</p>
}

function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="break-words text-lg font-semibold tracking-tight text-slate-900">{title}</h2>
      {description && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{description}</p>}
      <div className="mt-5 min-w-0">{children}</div>
    </section>
  )
}

function TreasuryHeader({ generatedAt }: { generatedAt?: string }) {
  return (
    <header className="min-w-0">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">Tesorería</h1>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">Solo consulta</span>
      </div>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Saldos, cobros y movimientos con fecha registrada.
        {' '}Actualizado: {generatedAt ? formatDate(generatedAt, true) : 'sin dato'}{generatedAt ? ' (hora de Madrid).' : '.'}
      </p>
    </header>
  )
}

function Kpi({ title, amount, note }: { title: string; amount: Money; note: string }) {
  return (
    <article className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">{title}</h2>
      <p className="mt-3 break-all text-2xl font-semibold tracking-tight text-slate-950 tabular-nums">{formatMoney(amount)}</p>
      <p className="mt-2 break-words text-xs leading-5 text-slate-600">{note}</p>
    </article>
  )
}

function Accounts({ data }: { data: TreasurySnapshot }) {
  return (
    <Panel title="Cuentas bancarias" description="El saldo conocido no equivale al saldo bancario completo. Comprueba la fecha de cada saldo y de su extracto.">
      {data.cuentas.length === 0 ? <Empty>No hay cuentas registradas. Saldo: sin dato. Fecha de extracto: sin dato.</Empty> : (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.cuentas.map(account => (
            <article key={account.id} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <h3 className="min-w-0 break-words font-semibold text-slate-900">{account.nombre}</h3>
                <span className="rounded-full bg-white px-2 py-1 text-xs text-slate-600">{account.activa ? 'Activa' : 'Inactiva'}</span>
              </div>
              <p className="mt-1 break-words text-xs text-slate-600">Terminación: {account.terminacion || 'sin dato'}</p>
              <p className="mt-4 break-all text-xl font-semibold tabular-nums text-slate-950"><span className="sr-only">Saldo: </span>{formatMoney(account.saldoCentimos)}</p>
              <dl className="mt-3 space-y-2 text-xs leading-5 text-slate-600">
                <div><dt className="inline font-medium">Fecha del saldo: </dt><dd className="inline">{formatDate(account.fechaSaldo)}</dd></div>
                <div><dt className="inline font-medium">Fecha de extracto: </dt><dd className="inline">{formatDate(account.fechaExtracto)}</dd></div>
                <div className="break-words"><dt className="inline font-medium">Origen: </dt><dd className="inline">{account.origen || 'sin dato'}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      )}
    </Panel>
  )
}

function WeeklyChart({ weeks }: { weeks: TreasuryWeek[] }) {
  const values = weeks.flatMap(week => [week.entradasCentimos, week.salidasCentimos])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  if (weeks.length === 0 || values.length === 0) return <Empty>No hay importes semanales conocidos para representar. Los importes sin dato no se dibujan como cero.</Empty>
  const maximum = Math.max(1, ...values.map(value => Math.abs(value)))
  return (
    <figure className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-5">
      <figcaption className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
        <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-blue-600" aria-hidden="true" />Entradas</span>
        <span className="inline-flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-slate-500" aria-hidden="true" />Salidas</span>
        <span>? / borde discontinuo = sin dato, no cero.</span>
      </figcaption>
      <div role="img" aria-label="Entradas y salidas por semana. Altura proporcional al importe absoluto; los valores exactos y las fechas están en la tabla semanal siguiente.">
        <div className="grid h-44 min-w-0 items-end gap-1 border-b border-slate-300 sm:gap-3" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
          {weeks.map((week, index) => (
            <div key={`${week.desde}-${index}`} className="flex h-full min-w-0 items-end justify-center gap-0.5 sm:gap-1" aria-hidden="true">
              {(['entrada', 'salida'] as const).map(direction => {
                const amount = direction === 'entrada' ? week.entradasCentimos : week.salidasCentimos
                const known = typeof amount === 'number' && Number.isFinite(amount)
                return (
                  <div key={direction} title={`Semana ${index + 1}, ${direction}: ${formatMoney(amount)}`}
                    className={`relative w-full max-w-7 rounded-t-sm ${known ? (direction === 'entrada' ? 'bg-blue-600' : 'bg-slate-500') : 'h-full border border-dashed border-slate-400 bg-white'}`}
                    style={known ? { height: `${Math.max(1, Math.abs(amount) / maximum * 100)}%`, minHeight: 2 } : undefined}>
                    {!known && <span className="absolute inset-x-0 top-1 text-center text-[10px] text-slate-600">?</span>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <div className="mt-2 grid min-w-0 gap-1 text-center text-[10px] tabular-nums text-slate-600 sm:gap-3" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }} aria-hidden="true">
          {weeks.map((week, index) => <span key={`${week.desde}-${index}`} className="min-w-0">S{index + 1}</span>)}
        </div>
      </div>
      <p className="mt-4 text-xs leading-5 text-slate-600">Escala común en euros. S1, S2… corresponden a las semanas de la tabla. No representa un saldo futuro ni garantiza que los importes se cobren o paguen.</p>
    </figure>
  )
}

function FlowTable({ flows, label }: { flows: TreasuryFlow[]; label: string }) {
  const pagination = usePage(flows, 10)
  if (flows.length === 0) return <Empty>No hay movimientos registrados en este grupo.</Empty>
  return (
    <div className="min-w-0">
      <TableRegion label={label}>
        <table className="w-full min-w-[760px] border-collapse">
          <caption className="sr-only">{label}. Importes en euros.</caption>
          <thead className="bg-slate-50"><tr>
            <th scope="col" className={th}>Fecha</th><th scope="col" className={th}>Categoría / sentido</th>
            <th scope="col" className={th}>Referencia / tercero</th><th scope="col" className={`${th} text-right`}>Importe</th><th scope="col" className={th}>Nota</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {pagination.items.map(flow => <tr key={flow.id}>
              <td className={`${td} whitespace-nowrap`}>{formatDate(flow.fecha)}</td>
              <td className={td}>{FLOW_LABELS[flow.categoria]}<span className="mt-1 block text-xs text-slate-500">{flow.sentido === 'entrada' ? 'Entrada' : 'Salida'}</span></td>
              <td className={`${td} max-w-xs break-words`}><span className="font-medium text-slate-900">{flow.referencia || 'sin dato'}</span><span className="mt-1 block">{flow.tercero || 'sin dato'}</span></td>
              <td className={amountCell}>{formatMoney(flow.importeCentimos)}</td><td className={`${td} max-w-xs break-words`}>{flow.nota || 'sin dato'}</td>
            </tr>)}
          </tbody>
        </table>
      </TableRegion>
      <Pagination {...pagination} label={label} />
    </div>
  )
}

function WeekBreakdown({ week, number }: { week: TreasuryWeek; number: number }) {
  const presentCategories = categories.filter(category => week.detalle.some(flow => flow.categoria === category))
  if (presentCategories.length === 0) return <Empty>Desglose por categoría: sin dato. No hay movimientos detallados para esta semana.</Empty>
  return (
    <div className="min-w-0 space-y-4 pb-3 pt-2">
      <TableRegion label={`categorías de la semana ${number}`}>
        <table className="w-full min-w-[480px] border-collapse bg-white">
          <caption className="sr-only">Desglose de la semana {number} por categoría, en euros. Si falta un importe, su suma se muestra sin dato.</caption>
          <thead className="bg-slate-50"><tr><th scope="col" className={th}>Categoría</th><th scope="col" className={`${th} text-right`}>Entradas</th><th scope="col" className={`${th} text-right`}>Salidas</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{presentCategories.map(category => {
            const flows = week.detalle.filter(flow => flow.categoria === category)
            return <tr key={category}>
              <th scope="row" className={`${td} text-left font-medium`}>{FLOW_LABELS[category]}</th>
              <td className={amountCell}>{formatMoney(sumMoney(flows.filter(flow => flow.sentido === 'entrada').map(flow => flow.importeCentimos)))}</td>
              <td className={amountCell}>{formatMoney(sumMoney(flows.filter(flow => flow.sentido === 'salida').map(flow => flow.importeCentimos)))}</td>
            </tr>
          })}</tbody>
        </table>
      </TableRegion>
      <FlowTable flows={week.detalle} label={`movimientos de la semana ${number}`} />
    </div>
  )
}

function WeeklyTable({ weeks }: { weeks: TreasuryWeek[] }) {
  if (weeks.length === 0) return <Empty>No hay semanas disponibles para el periodo consultado.</Empty>
  return (
    <TableRegion label="previsión semanal">
      <table className="w-full min-w-[640px] border-collapse">
        <caption className="sr-only">Entradas, salidas y neto registrados por semana, en euros. Abre cada desglose para consultar sus categorías y documentos.</caption>
        <thead className="bg-slate-50"><tr>
          <th scope="col" className={th}>Semana / fechas</th><th scope="col" className={`${th} text-right`}>Entradas</th>
          <th scope="col" className={`${th} text-right`}>Salidas</th><th scope="col" className={`${th} text-right`}>Neto registrado</th>
        </tr></thead>
        <tbody>{weeks.map((week, index) => (
          <Fragment key={`${week.desde}-${index}`}>
            <tr className="border-t border-slate-200">
              <th scope="row" className={`${td} text-left font-medium text-slate-900`}>S{index + 1}<span className="mt-1 block whitespace-nowrap text-xs font-normal text-slate-600">{formatDate(week.desde)} – {formatDate(week.hasta)}</span></th>
              <td className={amountCell}>{formatMoney(week.entradasCentimos)}</td><td className={amountCell}>{formatMoney(week.salidasCentimos)}</td>
              <td className={`${amountCell} font-semibold text-slate-900`}>{formatMoney(week.netoCentimos)}</td>
            </tr>
            <tr><td colSpan={4} className="px-4 pb-3">
              <details className="min-w-0 rounded-lg bg-slate-50 px-3">
                <summary className="min-h-11 cursor-pointer rounded-lg py-3 text-sm font-medium text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                  Ver categorías y movimientos · S{index + 1} ({week.detalle.length})
                </summary>
                <WeekBreakdown week={week} number={index + 1} />
              </details>
            </td></tr>
          </Fragment>
        ))}</tbody>
      </table>
    </TableRegion>
  )
}

function Coverage({ data }: { data: TreasurySnapshot }) {
  return (
    <Panel title="Cobertura de los datos" description="Las categorías sin registros no son gastos o cobros de cero euros. Los importes sin fecha quedan excluidos de la distribución semanal; los importes desconocidos se muestran como sin dato.">
      <TableRegion label="cobertura por categoría">
        <table className="w-full min-w-[880px] border-collapse">
          <caption className="sr-only">Cobertura por categoría y cantidades sin fecha excluidas de la previsión. Importes en euros.</caption>
          <thead className="bg-slate-50"><tr>
            <th scope="col" className={th}>Categoría</th><th scope="col" className={th}>Documentos</th><th scope="col" className={th}>En 90 días</th>
            <th scope="col" className={th}>Sin fecha</th><th scope="col" className={`${th} text-right`}>Importe sin fecha (excluido)</th><th scope="col" className={th}>Cobertura / observación</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">{categories.map(category => {
            const coverage = data.cobertura.find(item => item.categoria === category)
            return <tr key={category}>
              <th scope="row" className={`${td} text-left font-medium`}>{FLOW_LABELS[category]}</th>
              <td className={td}>{coverage?.documentos ?? 'sin dato'}</td><td className={td}>{coverage?.programados ?? 'sin dato'}</td>
              <td className={td}>{coverage?.sinFecha ?? 'sin dato'}</td><td className={amountCell}>{formatMoney(coverage?.importeSinFechaCentimos ?? null)}</td>
              <td className={`${td} min-w-[220px] max-w-sm break-words`}>{(!coverage || coverage.documentos === 0) && <span className="mb-1 block font-medium text-slate-600">Sin dato: no hay documentos registrados.</span>}{coverage?.nota || (!coverage ? 'Fuente no disponible para esta categoría.' : 'Sin observaciones registradas.')}</td>
            </tr>
          })}</tbody>
        </table>
      </TableRegion>
    </Panel>
  )
}

function CustomerBalances({ customers }: { customers: TreasuryCustomer[] }) {
  const searchId = useId()
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const query = normalizeSearch(search.trim())
    return customers.filter(customer => normalizeSearch(`${customer.nombre} ${customer.id}`).includes(query))
  }, [customers, search])
  const pagination = usePage(filtered, 20)
  return (
    <Panel title="Pendientes por cliente" description="Antigüedad del importe vencido en días: 0–30, 31–60, 61–90 y más de 90. Los importes en plazo y sin vencimiento se muestran por separado; no se les asigna una fecha estimada de cobro.">
      <div className="mb-5 max-w-md">
        <label htmlFor={searchId} className="mb-2 block text-sm font-medium text-slate-700">Buscar cliente</label>
        <input id={searchId} type="search" value={search} onChange={event => { setSearch(event.target.value); pagination.setPage(0) }}
          placeholder="Nombre o identificador" className="min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
      </div>
      {filtered.length === 0 ? <Empty>{customers.length === 0 ? 'No hay pendientes de clientes registrados.' : 'No hay clientes que coincidan con la búsqueda.'}</Empty> : (
        <TableRegion label="pendientes por cliente">
          <table className="w-full min-w-[1120px] border-collapse">
            <caption className="sr-only">Pendientes por cliente, en euros. Los cuatro tramos corresponden a deuda vencida. Paginación local de 20 clientes.</caption>
            <thead className="bg-slate-50"><tr>
              <th scope="col" className={th}>Cliente</th><th scope="col" className={`${th} text-right`}>Pendiente total</th><th scope="col" className={`${th} text-right`}>Facturas</th>
              <th scope="col" className={`${th} text-right`}>0–30 días</th><th scope="col" className={`${th} text-right`}>31–60 días</th>
              <th scope="col" className={`${th} text-right`}>61–90 días</th><th scope="col" className={`${th} text-right`}>Más de 90 días</th>
              <th scope="col" className={`${th} text-right`}>En plazo</th><th scope="col" className={`${th} text-right`}>Sin vencimiento</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">{pagination.items.map(customer => <tr key={customer.id}>
              <th scope="row" className={`${td} min-w-[200px] max-w-xs break-words text-left font-medium text-slate-900`}>{customer.nombre}</th>
              <td className={`${amountCell} font-semibold`}>{formatMoney(customer.pendienteCentimos)}</td><td className={amountCell}>{customer.facturas}</td>
              {customer.tramos.map((amount, index) => <td key={index} className={amountCell}>{formatMoney(amount)}</td>)}
              <td className={amountCell}>{formatMoney(customer.enPlazoCentimos)}</td><td className={amountCell}>{formatMoney(customer.sinVencimientoCentimos)}</td>
            </tr>)}</tbody>
          </table>
        </TableRegion>
      )}
      <Pagination {...pagination} label="clientes" />
    </Panel>
  )
}

function AlertCustomers({ customers }: { customers: TreasuryCustomer[] }) {
  const alerts = customers.filter(customer => customer.motivoAlerta)
  const pagination = usePage(alerts, 20)
  return (
    <Panel title="Clientes que han dejado de pagar" description="Clientes con recibos devueltos o facturas vencidas posteriores al último pago conocido. Revisa el motivo de cada fila antes de contactar con el cliente.">
      {alerts.length === 0 ? <Empty>No hay clientes con un motivo de alerta registrado.</Empty> : (
        <TableRegion label="clientes con alerta de pago">
          <table className="w-full min-w-[860px] border-collapse">
            <caption className="sr-only">Clientes con alertas de pago, importes en euros y última fecha de pago registrada.</caption>
            <thead className="bg-slate-50"><tr><th scope="col" className={th}>Cliente</th><th scope="col" className={`${th} text-right`}>Vencido</th><th scope="col" className={`${th} text-right`}>Pendiente total</th><th scope="col" className={th}>Último pago registrado</th><th scope="col" className={th}>Motivo de alerta</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{pagination.items.map(customer => <tr key={customer.id}>
              <th scope="row" className={`${td} max-w-xs break-words text-left font-medium text-slate-900`}>{customer.nombre}</th>
              <td className={amountCell}>{formatMoney(customer.vencidoCentimos)}</td><td className={amountCell}>{formatMoney(customer.pendienteCentimos)}</td>
              <td className={`${td} whitespace-nowrap`}>{formatDate(customer.ultimaFechaPago)}</td><td className={`${td} min-w-[240px] max-w-sm break-words`}>{customer.motivoAlerta}</td>
            </tr>)}</tbody>
          </table>
        </TableRegion>
      )}
      <Pagination {...pagination} label="clientes con alerta" />
    </Panel>
  )
}

function Returns({ data }: { data: TreasurySnapshot }) {
  const pagination = usePage(data.devoluciones, 20)
  return (
    <Panel title="Devoluciones" description="Importes pendientes vinculados a devoluciones registradas. No se añaden de nuevo al pendiente total de clientes.">
      {data.devoluciones.length === 0 ? <Empty>No hay devoluciones registradas.</Empty> : (
        <TableRegion label="devoluciones">
          <table className="w-full min-w-[760px] border-collapse">
            <caption className="sr-only">Devoluciones registradas, importes pendientes en euros.</caption>
            <thead className="bg-slate-50"><tr><th scope="col" className={th}>Fecha</th><th scope="col" className={th}>Cliente</th><th scope="col" className={th}>Factura</th><th scope="col" className={`${th} text-right`}>Pendiente devuelto</th><th scope="col" className={th}>Motivo</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{pagination.items.map(item => <tr key={item.id}>
              <td className={`${td} whitespace-nowrap`}>{formatDate(item.fecha)}</td><td className={`${td} max-w-xs break-words`}>{item.cliente}</td>
              <td className={`${td} max-w-xs break-words`}>{item.factura}</td><td className={amountCell}>{formatMoney(item.pendienteCentimos)}</td>
              <td className={`${td} max-w-xs break-words`}>{item.motivo || 'sin dato'}</td>
            </tr>)}</tbody>
          </table>
        </TableRegion>
      )}
      <Pagination {...pagination} label="devoluciones" />
    </Panel>
  )
}

function Confirming({ data }: { data: TreasurySnapshot }) {
  const items = [...data.confirming].sort((a, b) => (a.fecha || '9999').localeCompare(b.fecha || '9999'))
  const pagination = usePage(items, 20)
  return (
    <Panel title="Confirming por vencer" description="Vencimientos registrados, no cobros garantizados. Los documentos sin fecha se identifican explícitamente y no se sitúan en la previsión semanal.">
      {items.length === 0 ? <Empty>No hay documentos de confirming por vencer registrados.</Empty> : (
        <TableRegion label="confirming por vencer">
          <table className="w-full min-w-[760px] border-collapse">
            <caption className="sr-only">Documentos de confirming por vencer, importes en euros y vencimientos registrados.</caption>
            <thead className="bg-slate-50"><tr><th scope="col" className={th}>Vencimiento</th><th scope="col" className={th}>Referencia</th><th scope="col" className={th}>Cliente</th><th scope="col" className={`${th} text-right`}>Importe</th><th scope="col" className={th}>Nota</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{pagination.items.map(item => <tr key={item.id}>
              <td className={`${td} whitespace-nowrap`}>{formatDate(item.fecha)}</td><td className={`${td} max-w-xs break-words`}>{item.referencia || 'sin dato'}</td>
              <td className={`${td} max-w-xs break-words`}>{item.cliente}</td><td className={amountCell}>{formatMoney(item.importeCentimos)}</td><td className={`${td} max-w-xs break-words`}>{item.nota || 'sin dato'}</td>
            </tr>)}</tbody>
          </table>
        </TableRegion>
      )}
      <Pagination {...pagination} label="documentos de confirming" />
    </Panel>
  )
}

/** Presentation-only: no requests, mutations or access-management controls. */
export function TesoreriaView({ data }: { data: TreasurySnapshot }) {
  const [section, setSection] = useState<'resumen' | 'prevision' | 'cobros'>('resumen')
  const panelId = useId()
  const upcomingConfirming = data.confirming.filter(item => item.fecha && item.fecha.slice(0, 10) >= data.desde.slice(0, 10) && item.fecha.slice(0, 10) <= data.hasta.slice(0, 10))
  const undatedConfirming = data.confirming.filter(item => !item.fecha).length
  const unknownConfirming = upcomingConfirming.filter(item => item.importeCentimos === null).length
  const pendingCustomers = sumMoney(data.clientes.map(customer => customer.pendienteCentimos))
  const returned = sumMoney(data.devoluciones.map(item => item.pendienteCentimos))
  const tabs = [{ key: 'resumen', label: 'Resumen' }, { key: 'prevision', label: 'Previsión 90 días' }, { key: 'cobros', label: 'Cobros' }] as const
  return (
    <div className="w-full min-w-0 max-w-full space-y-6 text-slate-900">
      <TreasuryHeader generatedAt={data.generadoEn} />
      <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-4 text-sm leading-6 text-blue-950">
        No se repiten facturas ya incluidas en remesas o confirming. Solo se sitúan por semana importes con fecha o plazo de pago registrado; no se estiman nuevos cobros ni pagos.
      </div>
      {data.avisos.length > 0 && <aside aria-label="Avisos de cobertura" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
        <h2 className="font-semibold">Avisos sobre los datos</h2><ul className="mt-2 list-disc space-y-1 break-words pl-5">{data.avisos.map((notice, index) => <li key={index}>{notice}</li>)}</ul>
      </aside>}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi title="Saldo conocido · parcial" amount={data.saldoConocidoCentimos} note={`${data.cuentasSinSaldo} ${data.cuentasSinSaldo === 1 ? 'cuenta sin saldo' : 'cuentas sin saldo'}. Solo suma saldos conocidos; no es el saldo completo ni un saldo en tiempo real.`} />
        <Kpi title="Pendiente conocido de clientes" amount={pendingCustomers} note={`${data.clientes.length} clientes con importe acreditado. Los casos sin dato quedan fuera de este total; consulta los avisos de cobertura.`} />
        <Kpi title="Devueltos pendientes" amount={returned} note={`${data.devoluciones.length} devoluciones registradas. Este importe puede estar incluido en el pendiente de clientes.`} />
        <Kpi title="Próximos confirming" amount={sumMoney(upcomingConfirming.map(item => item.importeCentimos))} note={`${upcomingConfirming.length} documentos con fecha en el periodo de 90 días. ${undatedConfirming} sin fecha, excluidos.${unknownConfirming > 0 ? ` ${unknownConfirming} con importe sin dato: total no disponible.` : ''}`} />
      </div>
      <nav aria-label="Vistas de tesorería" className="flex min-w-0 flex-wrap gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-2">
        {tabs.map(tab => <button key={tab.key} type="button" aria-pressed={section === tab.key} aria-controls={panelId} onClick={() => setSection(tab.key)}
          className={`${control} flex-1 whitespace-nowrap ${section === tab.key ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>{tab.label}</button>)}
      </nav>
      <div id={panelId} className="min-w-0 space-y-6">
        {section === 'resumen' && <>
          <Accounts data={data} />
          <Panel title="Entradas y salidas registradas" description={`Periodo de 90 días: ${formatDate(data.desde)} – ${formatDate(data.hasta)}. Solo documentos con fecha o plazo de pago registrado; consulta las categorías y el detalle en Previsión 90 días.`}>
            <WeeklyChart weeks={data.semanas} />
          </Panel>
          <Confirming data={data} />
        </>}
        {section === 'prevision' && <>
          <Panel title="Previsión 90 días" description={`${formatDate(data.desde)} – ${formatDate(data.hasta)}. Distribución de importes con fecha o plazo de pago registrado, no una estimación. El neto semanal no es un saldo bancario proyectado.`}>
            <div className="space-y-6"><WeeklyChart weeks={data.semanas} /><WeeklyTable weeks={data.semanas} /></div>
          </Panel>
          <Coverage data={data} />
          <Panel title="Importes sin programar" description="Movimientos sin fecha registrada o con fecha anterior al periodo, excluidos de las semanas. Esta lista no les asigna una nueva fecha; se muestran hasta 10 registros por página.">
            <FlowTable flows={data.sinProgramar} label="movimientos sin programar" />
          </Panel>
        </>}
        {section === 'cobros' && <>
          <CustomerBalances customers={data.clientes} />
          <AlertCustomers customers={data.clientes} />
          <Returns data={data} />
          <Confirming data={data} />
        </>}
      </div>
    </div>
  )
}

type QueryState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'success'; data: TreasurySnapshot }

// Check the response before rendering: a malformed or unsuccessful response is never an empty snapshot.
function isSnapshot(value: unknown): value is TreasurySnapshot {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  const isMoney = (amount: unknown) => amount === null || (typeof amount === 'number' && Number.isFinite(amount))
  const isDate = (date: unknown) => typeof date === 'string' && Number.isFinite(new Date(date).getTime())
  const isNullableDate = (date: unknown) => date === null || isDate(date)
  const isObject = (item: unknown): item is Record<string, unknown> => !!item && typeof item === 'object'
  const isNullableText = (text: unknown) => text === null || typeof text === 'string'
  const hasCategory = (category: unknown) => typeof category === 'string' && categories.includes(category as FlowCategory)
  const hasRows = (key: string, check: (item: Record<string, unknown>) => boolean) => Array.isArray(data[key]) && data[key].every(item => isObject(item) && check(item))
  const isFlow = (flow: Record<string, unknown>) => typeof flow.id === 'string' && hasCategory(flow.categoria) && (flow.sentido === 'entrada' || flow.sentido === 'salida') && isNullableDate(flow.fecha) && isMoney(flow.importeCentimos) && typeof flow.referencia === 'string' && typeof flow.tercero === 'string' && isNullableText(flow.nota)
  return isDate(data.generadoEn) && isDate(data.desde) && isDate(data.hasta) && isMoney(data.saldoConocidoCentimos)
    && typeof data.cuentasSinSaldo === 'number' && Number.isInteger(data.cuentasSinSaldo) && data.cuentasSinSaldo >= 0
    && hasRows('cuentas', account => typeof account.id === 'string' && typeof account.nombre === 'string' && typeof account.terminacion === 'string' && typeof account.activa === 'boolean' && isNullableText(account.origen) && isMoney(account.saldoCentimos) && isNullableDate(account.fechaSaldo) && isNullableDate(account.fechaExtracto))
    && hasRows('clientes', customer => typeof customer.id === 'string' && typeof customer.nombre === 'string'
      && typeof customer.facturas === 'number' && isMoney(customer.pendienteCentimos) && isMoney(customer.vencidoCentimos)
      && isMoney(customer.enPlazoCentimos) && isMoney(customer.sinVencimientoCentimos)
      && Array.isArray(customer.tramos) && customer.tramos.length === 4 && customer.tramos.every(isMoney)
      && isNullableDate(customer.ultimaFechaPago) && (customer.motivoAlerta === null || typeof customer.motivoAlerta === 'string'))
    && hasRows('devoluciones', item => typeof item.id === 'string' && typeof item.cliente === 'string' && typeof item.factura === 'string' && isDate(item.fecha) && isMoney(item.pendienteCentimos) && isNullableText(item.motivo))
    && hasRows('confirming', item => typeof item.id === 'string' && typeof item.cliente === 'string' && typeof item.referencia === 'string' && isNullableDate(item.fecha) && isMoney(item.importeCentimos) && isNullableText(item.nota))
    && hasRows('semanas', week => isDate(week.desde) && isDate(week.hasta) && isMoney(week.entradasCentimos) && isMoney(week.salidasCentimos) && isMoney(week.netoCentimos) && Array.isArray(week.detalle) && week.detalle.every(item => isObject(item) && isFlow(item)))
    && hasRows('cobertura', item => hasCategory(item.categoria) && typeof item.documentos === 'number' && typeof item.programados === 'number' && typeof item.sinFecha === 'number' && isMoney(item.importeSinFechaCentimos) && typeof item.nota === 'string')
    && hasRows('sinProgramar', isFlow)
    && Array.isArray(data.avisos) && data.avisos.every(notice => typeof notice === 'string')
}

export default function TesoreriaClient() {
  const [request, setRequest] = useState(0)
  const [state, setState] = useState<QueryState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch('/api/admin/finanzas/tesoreria', {
          method: 'GET', cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' },
        })
        if (!response.ok) {
          const message = response.status === 401 ? 'La sesión ha caducado. Vuelve a iniciar sesión para consultar los datos.'
            : response.status === 403 ? 'La consulta de tesorería no está disponible para esta sesión.'
              : `No se ha podido consultar la tesorería (HTTP ${response.status}).`
          throw new Error(message)
        }
        const data: unknown = await response.json()
        if (!isSnapshot(data)) throw new Error('La respuesta de tesorería no contiene datos válidos. No se han calculado importes.')
        if (!controller.signal.aborted) setState({ status: 'success', data })
      } catch (error) {
        if (controller.signal.aborted) return
        setState({ status: 'error', message: error instanceof Error ? error.message : 'No se ha podido conectar con tesorería.' })
      }
    }
    void load()
    return () => controller.abort()
  }, [request])

  return (
    <div className="w-full min-w-0 max-w-full space-y-5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">Datos registrados · sin operaciones de escritura</p>
        <button type="button" className={secondaryButton} disabled={state.status === 'loading'} onClick={() => { setState({ status: 'loading' }); setRequest(value => value + 1) }}>
          {state.status === 'error' ? 'Reintentar' : state.status === 'loading' ? 'Consultando…' : 'Actualizar'}
        </button>
      </div>
      {state.status === 'success' ? <TesoreriaView data={state.data} /> : <>
        <TreasuryHeader />
        {state.status === 'loading' && <div role="status" aria-live="polite" aria-busy="true" className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-700">
          <p className="font-medium">Consultando tesorería…</p><p className="mt-2">Los importes se mostrarán al recibir los datos. Todavía no hay saldos ni totales disponibles.</p>
        </div>}
        {state.status === 'error' && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm leading-6 text-red-950">
          <h2 className="font-semibold">No se han podido cargar los datos</h2><p className="mt-2 break-words">{state.message}</p>
          <p className="mt-2">Los saldos y los totales no están disponibles; un error no significa que sean cero. Usa Reintentar para repetir únicamente la consulta.</p>
        </div>}
      </>}
    </div>
  )
}
