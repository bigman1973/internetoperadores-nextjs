import { z } from 'zod'
import type { DashboardContext, DashboardFinance, DashboardReaders } from '@/lib/area4/dashboard-model'
import type { DashboardPoint, DashboardRow } from '@/lib/area4/dashboard-contract'
import type { ResumenCrm } from '@/lib/area1-crm-resumen'
import type { PanelStatus } from '@/lib/estado-panel/types'
import type { Source } from './dashboard-summary-types'

export type M2ReaderSource = Source
export type M2ReaderEntry = { state: string; payload: unknown }
const number = z.number().finite()
const count = number.int().nonnegative()
const point = z.object({ month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/), value: number.nullable(), provisional: z.boolean().optional(), reliability: number.nullable().optional() })
const finance = z.object({ points: z.array(point), yearTotal: number.nullable(), monthTotal: number.nullable(), invoiceCount: count.nullable(), monthCount: count.nullable(), confirmed: number.nullable(), pendingReal: number.nullable(), withoutStatement: number.nullable(), revisionCount: count.nullable(), cutoff: z.string().nullable() })
const row = z.object({ badge: z.string(), title: z.string(), detail: z.string(), tone: z.enum(['g', 'w', 'b', 'a']).optional(), href: z.string().optional(), action: z.string().optional() })
// Main uses native contactoId links, not Stage's alternative href-only CRM rows.
const crm = z.object({
  fecha: z.union([z.string().datetime(), z.date()]).optional(),
  kpis: z.object({ leadsSinContactar: count, leadsAbiertos: count, reunionesSemana: count, ganadosMes: count }).passthrough(),
  reunionesHoy: z.array(z.object({ hora: z.string(), quien: z.string(), que: z.string(), contactoId: z.string().nullable() }).passthrough()),
  tareas: z.array(z.object({ grupo: z.enum(['VENCIDA', 'HOY', 'SEMANA']), titulo: z.string(), detalle: z.string(), contactoId: z.string().nullable() }).passthrough()),
  pipelines: z.array(z.object({ id: z.string(), nombre: z.string(), total: count, etapas: z.array(z.object({ nombre: z.string(), n: count }).passthrough()) }).passthrough()),
}).passthrough()
const light = z.enum(['green', 'amber', 'red'])
const panelStatus = z.object({
  generatedAt: z.string(), day: z.string(),
  processes: z.array(z.object({ id: z.string(), name: z.string(), lastRunAt: z.string().nullable(), result: z.string(), processedRows: count.nullable(), error: z.string().nullable(), light, detail: z.string(), href: z.string(), evidence: z.string() })),
  alerts: z.array(z.object({ key: z.enum(['missing-invoice', 'wrong-customer', 'missing-payment', 'returned-payment', 'pending-confirming']), label: z.string(), state: z.enum(['ready', 'unavailable']), detail: z.string(), count: count.nullable(), truncated: z.boolean(),
    items: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string(), light: z.enum(['amber', 'red']), href: z.string(), action: z.string() })),
  })),
})

export function parseM2DecisionEnvelope(payload: unknown): { rows: DashboardRow[]; panelStatus: PanelStatus | null; panelStatusUnavailable: boolean } {
  // strictNullChecks=false makes inferred Zod required keys appear optional; parsing still runs.
  return z.object({ rows: z.array(row), panelStatus: panelStatus.nullable(), panelStatusUnavailable: z.boolean() }).parse(payload) as { rows: DashboardRow[]; panelStatus: PanelStatus | null; panelStatusUnavailable: boolean }
}

/** Only original JSON payloads. No source IO, fallback, authority cache or durable Margin DTO. */
export function createM2DashboardSummaryReaders(
  context: DashboardContext,
  getEntry: (source: M2ReaderSource) => Promise<M2ReaderEntry | undefined>,
  guards: { finance: () => Promise<void>; rentabilidad: () => Promise<void>; decisions: () => Promise<void> },
): DashboardReaders {
  const value = async (source: M2ReaderSource, guard?: () => Promise<void>) => {
    if (guard) await guard()
    const entry = await getEntry(source)
    if (!entry || entry.state !== 'ready' || entry.payload === null || entry.payload === undefined) throw new Error('M2_SUMMARY_UNAVAILABLE')
    return entry.payload
  }
  const calendar = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit' }).formatToParts(context.now)
  const year = calendar.find(part => part.type === 'year')!.value
  const month = calendar.find(part => part.type === 'month')!.value
  return {
    finance: async () => {
      const data = finance.parse(await value('finance', guards.finance)) as DashboardFinance
      if (data.points.some(p => !p.month.startsWith(`${year}-`))) throw new Error('M2_SUMMARY_PERIOD_MISMATCH')
      // Exactly the native projectDashboardFinance bankAllowed=false mask.
      return context.canRead('conciliacion', '/admin/finanzas/conciliar') ? data : {
        ...data, confirmed: null, pendingReal: null, withoutStatement: null, revisionCount: null, cutoff: null,
      }
    },
    clients: async () => z.object({ total: count, empresas: count, particulares: count }).parse(await value('clients')) as { total: number; empresas: number; particulares: number },
    contracts: async () => {
      const data = z.object({ total: count, tarifas: count.nullable() }).parse(await value('contracts')) as { total: number; tarifas: number | null }
      return { ...data, tarifas: context.canRead('tarifas', '/admin/tarifas') ? data.tarifas : null }
    },
    crm: async () => {
      const data = crm.parse(await value('crm'))
      return { ...data, ...(data.fecha === undefined ? {} : { fecha: new Date(data.fecha) }) } as unknown as ResumenCrm
    },
    rentabilidad: async (): Promise<DashboardPoint[]> => {
      const points = z.array(point).parse(await value('rentabilidad', guards.rentabilidad)) as DashboardPoint[]
      // Native Main deliberately permits December's previous-year snapshot in January.
      const reportYear = points[0]?.month.slice(0, 4)
      if (points.some(p => p.month.slice(0, 4) !== reportYear)
        || (reportYear && reportYear !== year && !(month === '01' && reportYear === String(Number(year) - 1)))) {
        throw new Error('M2_SUMMARY_PERIOD_MISMATCH')
      }
      return points
    },
    decisions: async () => parseM2DecisionEnvelope(await value('decisions', guards.decisions)).rows,
  }
}
