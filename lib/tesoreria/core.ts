import { FLOW_LABELS, type FlowCategory, type Money, type TreasuryCoverage, type TreasuryCustomer, type TreasuryFlow, type TreasuryWeek } from './types'
import { exactSourceCents } from '@/lib/finanzas/bank-invoicing-core'

const DAY = 86_400_000
export function madridDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
export function isoDay(value: Date | string | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null
  const day = value.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const date = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null
}
export function addDays(day: string, amount: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY).toISOString().slice(0, 10)
}
export function dayDifference(later: string, earlier: string): number {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY)
}
/** Null stays unknown; all arithmetic after this boundary uses integer cents. */
export function moneyCents(value: unknown): Money {
  if (value === null || value === undefined || value === '') return null
  return exactSourceCents(String(value))
}
export function knownSum(values: readonly Money[]): Money {
  if (!values.length || values.some(value => value === null)) return null
  const total = (values as number[]).reduce((sum, value) => sum + value, 0)
  return Number.isSafeInteger(total) ? total : null
}
export type Receivable = {
  id: string; clienteId: string; cliente: string; pendienteCentimos: number;
  fechaVencimiento: string | null; ultimaFechaPago: string | null; impagada: boolean
}
export function groupCustomers(invoices: readonly Receivable[], today: string): TreasuryCustomer[] {
  const customers = new Map<string, TreasuryCustomer>()
  const byCustomer = new Map<string, Receivable[]>()
  for (const invoice of invoices) {
    const rows = byCustomer.get(invoice.clienteId) ?? []
    rows.push(invoice)
    byCustomer.set(invoice.clienteId, rows)
    let customer = customers.get(invoice.clienteId)
    if (!customer) {
      customer = { id: invoice.clienteId, nombre: invoice.cliente, pendienteCentimos: 0, facturas: 0, tramos: [0, 0, 0, 0], enPlazoCentimos: 0, sinVencimientoCentimos: 0, vencidoCentimos: 0, ultimaFechaPago: null, motivoAlerta: null }
      customers.set(invoice.clienteId, customer)
    }
    if (invoice.ultimaFechaPago && invoice.ultimaFechaPago <= today && (!customer.ultimaFechaPago || invoice.ultimaFechaPago > customer.ultimaFechaPago)) customer.ultimaFechaPago = invoice.ultimaFechaPago
    if (invoice.pendienteCentimos <= 0) continue
    const pending = invoice.pendienteCentimos
    customer.pendienteCentimos += pending
    customer.facturas++
    if (!invoice.fechaVencimiento) customer.sinVencimientoCentimos += pending
    else {
      const days = dayDifference(today, invoice.fechaVencimiento)
      if (days < 0) customer.enPlazoCentimos += pending
      else {
        customer.tramos[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3] += pending
        if (days > 0) customer.vencidoCentimos += pending
        // An unpaid invoice is a signal, not proof the whole customer stopped paying.
        if (days > 0 && (!customer.ultimaFechaPago || invoice.fechaVencimiento > customer.ultimaFechaPago)) customer.motivoAlerta = 'Tiene facturas vencidas posteriores al último pago registrado.'
      }
    }
    if (invoice.impagada) customer.motivoAlerta = 'Tiene una factura marcada como impagada o un recibo devuelto pendiente.'
  }
  // Re-evaluate after every invoice: the latest payment may be in a later row.
  for (const customer of customers.values()) {
    const rows = (byCustomer.get(customer.id) ?? []).filter(invoice => invoice.pendienteCentimos > 0)
    if (rows.some(invoice => invoice.impagada)) customer.motivoAlerta = 'Tiene una factura marcada como impagada o un recibo devuelto pendiente.'
    else if (rows.some(invoice => invoice.fechaVencimiento && invoice.fechaVencimiento < today && (!customer.ultimaFechaPago || invoice.fechaVencimiento > customer.ultimaFechaPago))) {
      customer.motivoAlerta = customer.ultimaFechaPago ? 'Tiene facturas vencidas posteriores al último pago registrado.' : 'Tiene facturas vencidas; no consta ningún pago con fecha en los datos cargados.'
    } else customer.motivoAlerta = null
  }
  return [...customers.values()].filter(customer => customer.pendienteCentimos > 0).sort((a, b) => b.pendienteCentimos - a.pendienteCentimos || a.nombre.localeCompare(b.nombre, 'es'))
}

export function weeklyForecast(flows: readonly TreasuryFlow[], today: string): { semanas: TreasuryWeek[]; cobertura: TreasuryCoverage[]; sinProgramar: TreasuryFlow[] } {
  const until = addDays(today, 89)
  const weeks: TreasuryWeek[] = []
  for (let start = today; start <= until; start = addDays(start, 7)) {
    const end = addDays(start, 6) > until ? until : addDays(start, 6)
    const detail = flows.filter(flow => flow.fecha !== null && flow.fecha >= start && flow.fecha <= end)
    const incoming = detail.filter(flow => flow.sentido === 'entrada')
    const outgoing = detail.filter(flow => flow.sentido === 'salida')
    const entradasCentimos = knownSum(incoming.map(flow => flow.importeCentimos))
    const salidasCentimos = knownSum(outgoing.map(flow => flow.importeCentimos))
    // A missing side is not silently treated as a known zero.
    weeks.push({ desde: start, hasta: end, entradasCentimos, salidasCentimos, netoCentimos: entradasCentimos === null || salidasCentimos === null ? null : entradasCentimos - salidasCentimos, detalle: detail })
  }
  const categories = Object.keys(FLOW_LABELS) as FlowCategory[]
  const coverage = categories.map(categoria => {
    const rows = flows.filter(flow => flow.categoria === categoria)
    const scheduled = rows.filter(flow => flow.fecha && flow.fecha >= today && flow.fecha <= until)
    const undated = rows.filter(flow => !flow.fecha)
    return { categoria, documentos: rows.length, programados: scheduled.length, sinFecha: undated.length, importeSinFechaCentimos: knownSum(undated.map(flow => flow.importeCentimos)), nota: rows.length ? 'Solo se incluyen en la previsión las fechas registradas dentro de los próximos 90 días.' : 'sin dato: no hay un importe pendiente con fecha de pago registrada.' }
  })
  return { semanas: weeks, cobertura: coverage, sinProgramar: flows.filter(flow => !flow.fecha || flow.fecha < today) }
}
