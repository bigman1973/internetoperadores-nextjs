import { z } from 'zod'
import type { DashboardContext, DashboardFinance, DashboardReaders } from '@/lib/area4/dashboard-model'
import type { DashboardRow } from '@/lib/area4/dashboard-contract'
import type { ResumenCrm } from '@/lib/area1-crm-resumen'
import type { DashboardRentabilidad } from '@/lib/area4/dashboard-readers'
import type { PanelStatus } from '@/lib/estado-panel/types'

export type M2ReaderSource = 'finance' | 'clients' | 'contracts' | 'crm' | 'rentabilidad' | 'decisions'
export type M2ReaderEntry = { state: string; payload: unknown }
const number = z.number().finite()
const count = number.int().nonnegative()
const point = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), value: number.nullable(), provisional: z.boolean().optional(), reliability: number.nullable().optional() }).passthrough()
const finance = z.object({ points: z.array(point), yearTotal: number.nullable(), monthTotal: number.nullable(), invoiceCount: count.nullable(), monthCount: count.nullable(), confirmed: number.nullable(), pendingReal: number.nullable(), withoutStatement: number.nullable(), revisionCount: count.nullable(), cutoff: z.string().nullable() })
const row = z.object({ badge: z.string(), title: z.string(), detail: z.string(), tone: z.enum(['g', 'w', 'b', 'a']).optional(), href: z.string().optional(), action: z.string().optional() })
const contactId = z.string().nullable().optional()
const crm = z.object({
  fecha: z.union([z.string().datetime(), z.date()]).optional(),
  kpis: z.object({ leadsSinContactar: count, leadsAbiertos: count, reunionesSemana: count, ganadosMes: count }).passthrough(),
  reunionesHoy: z.array(z.object({ hora: z.string(), quien: z.string(), que: z.string(), contactoId: contactId, href: z.string().optional() }).passthrough()),
  tareas: z.array(z.object({ grupo: z.enum(['VENCIDA', 'HOY', 'SEMANA']), titulo: z.string(), detalle: z.string(), contactoId: contactId, href: z.string().optional() }).passthrough()),
  pipelines: z.array(z.object({ id: z.string(), nombre: z.string(), total: count, etapas: z.array(z.object({ nombre: z.string(), n: count }).passthrough()) }).passthrough()),
}).passthrough()
const margin = z.object({ state: z.enum(['ready', 'unavailable']), points: z.array(point), message: z.string(), total: z.record(z.unknown()).nullable(), ytd: z.record(z.unknown()).nullable() })
const light = z.enum(['green', 'amber', 'red'])
const panelStatus = z.object({
  generatedAt: z.string(), day: z.string(),
  processes: z.array(z.object({ id: z.string(), name: z.string(), lastRunAt: z.string().nullable(), result: z.string(), processedRows: count.nullable(), error: z.string().nullable(), light, detail: z.string(), href: z.string(), evidence: z.string() })),
  alerts: z.array(z.object({ key: z.enum(['missing-invoice', 'wrong-customer', 'missing-payment', 'returned-payment', 'pending-confirming']), label: z.string(), state: z.enum(['ready', 'unavailable']), detail: z.string(), count: count.nullable(), truncated: z.boolean(),
    items: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string(), light: z.enum(['amber', 'red']), href: z.string(), action: z.string() })),
  })),
})

export function parseM2DecisionEnvelope(payload: unknown): { rows: DashboardRow[]; panelStatus: PanelStatus | null; panelStatusUnavailable: boolean } {
  // The repository has strictNullChecks=false; Zod's inferred required keys then look optional.
  // The cast follows the unchanged runtime parser, never bypasses it.
  return z.object({ rows: z.array(row), panelStatus: panelStatus.nullable(), panelStatusUnavailable: z.boolean() }).parse(payload) as { rows: DashboardRow[]; panelStatus: PanelStatus | null; panelStatusUnavailable: boolean }
}

/** No native business IO or fallback. Missing/error/generation-stale remains unknown. */
export function createM2DashboardSummaryReaders(
  context: DashboardContext,
  getEntry: (source: M2ReaderSource) => Promise<M2ReaderEntry | undefined>,
  guards: { finance: () => Promise<void>; rentabilidad: () => Promise<void>; decisions: () => Promise<void>; canReadExpenses?: () => boolean },
): DashboardReaders {
  const value = async (source: M2ReaderSource, guard?: () => Promise<void>) => {
    if (guard) await guard()
    const entry = await getEntry(source)
    if (!entry || entry.state !== 'ready' || entry.payload === null) throw new Error('M2_SUMMARY_UNAVAILABLE')
    return entry.payload
  }
  return {
    finance: async () => {
      const data = finance.parse(await value('finance', guards.finance)) as DashboardFinance
      const year = context.now.toLocaleDateString('en-GB', { year: 'numeric', timeZone: 'Europe/Madrid' })
      if (data.points.some(p => !p.month.startsWith(`${year}-`))) throw new Error('M2_SUMMARY_PERIOD_MISMATCH')
      // Same fields projectDashboardFinance masks when bankAllowed is false. Never cache authority.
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
    rentabilidad: async () => [], // Legacy callback remains unconsumed.
    durableRentabilidad: async () => margin.parse(await value('rentabilidad', guards.rentabilidad)) as DashboardRentabilidad,
    decisions: async () => {
      const data = parseM2DecisionEnvelope(await value('decisions', guards.decisions))
      // The private job counts PENDIENTE, but native reviewer authorization is LIVE at serving.
      return data.rows.filter(item => item.title !== 'Gastos de trabajadores por aprobar' || guards.canReadExpenses?.() === true)
    },
  }
}
