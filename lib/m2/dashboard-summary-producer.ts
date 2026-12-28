import { Prisma } from '@prisma/client'
import { evaluateArea4Capability, isArea4Owner, type Area4Principal } from '../area4/policy'
import { area4RegisteredSurface } from '../area4/section-registry'
import { m2DashboardSummaryEnvironment } from './dashboard-summary-access'
import {
  getM2DashboardGeneration, publishM2DashboardSummary, readM2DashboardSummary, withM2SummaryLock,
  type M2DashboardSummaryDatabase,
} from './dashboard-summary-store'
import {
  M2_DASHBOARD_SOURCES, m2DashboardMadridCalendar, m2DashboardPersonScope,
  type Entry, type Source, type M2DashboardSummaryErrorCode,
} from './dashboard-summary-types'

export type M2DashboardSummaryReason = 'manual' | 'import'
export type M2DashboardSummaryCounts = Record<Source, { ready: number; error: number }>
export interface M2DashboardSummaryRecalculation {
  state: 'ready' | 'error' | 'pending' | 'busy' | 'forbidden'
  counts: M2DashboardSummaryCounts
  updatedAt: string | null
  equivalence: { checked: number; matched: number; differences: Source[] }
  elapsedMs: number
}

class SummaryAuthorizationError extends Error {
  constructor() { super('M2_SERVICE_FORBIDDEN') }
}
class SummaryPendingError extends Error {
  readonly code = 'M2_SOURCE_CHANGED'
  constructor() { super('M2_SOURCE_CHANGED') }
}

/** Service authorization, not an SSR session or a permission snapshot. No environment overrides. */
export function assertM2DashboardSummaryEnvironment(): void {
  if (!m2DashboardSummaryEnvironment()) throw new SummaryAuthorizationError()
}

/** Reusable by the import notifier BEFORE touching even the technical generation. */
export async function authorizeM2DashboardSummaryService(
  actorId: number, db: M2DashboardSummaryDatabase,
): Promise<Area4Principal> {
  assertM2DashboardSummaryEnvironment()
  if (actorId !== 3) throw new SummaryAuthorizationError()
  const identity = await db.$queryRaw<Array<{ db: string; usr: string }>>(Prisma.sql`
    SELECT current_database() AS db, current_user AS usr LIMIT 1
  `)
  const mode = m2DashboardSummaryEnvironment()
  const expected = mode === 'PRODUCTION' ? { db: 'railway', usr: 'postgres' }
    : mode === 'STAGING' ? { db: 'io_staging_finanzas', usr: 'io_staging_finanzas' } : null
  if (!expected || identity.length !== 1 || identity[0].db !== expected.db || identity[0].usr !== expected.usr) {
    throw new SummaryAuthorizationError()
  }
  const actors = await db.$queryRaw<Array<{ id: number; activo: boolean; rol: string }>>(Prisma.sql`
    SELECT id, activo, rol::text AS rol FROM usuarios_admin
    WHERE id = ${actorId} AND activo = true AND rol::text = 'SUPER_ADMIN' LIMIT 1
  `)
  const actor = actors[0]
  if (actors.length !== 1 || actor.id !== 3 || actor.activo !== true || actor.rol !== 'SUPER_ADMIN' || !isArea4Owner(actor)) {
    throw new SummaryAuthorizationError()
  }
  return actor
}

const emptyCounts = (): M2DashboardSummaryCounts => Object.fromEntries(
  M2_DASHBOARD_SOURCES.map(source => [source, { ready: 0, error: 0 }]),
) as M2DashboardSummaryCounts

/** Match the original JSON transport (including omitted undefined); never reorder arrays. */
function jsonValue(value: unknown): unknown {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('M2_PAYLOAD_INVALID')
  return JSON.parse(json)
}
function canonicalJson(value: unknown): string {
  const normalized = jsonValue(value)
  function ordered(item: any): any {
    if (Array.isArray(item)) return item.map(ordered)
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(Object.keys(item).sort().map(key => [key, ordered(item[key])]))
    }
    return item
  }
  return JSON.stringify(ordered(normalized))
}
function sourceErrorCode(error: unknown): M2DashboardSummaryErrorCode {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : null
  if (code === 'M2_SOURCE_CHANGED') return 'M2_SOURCE_CHANGED'
  if (code === 'P2028' || code === 'P1008' || code === 'ETIMEDOUT') return 'M2_SOURCE_TIMEOUT'
  return 'M2_SOURCE_ERROR'
}
function ownerRegistryReader(principal: Area4Principal) {
  return (key: string, path: string): boolean => {
    const registered = area4RegisteredSurface(path, 'page')
    return Boolean(registered && registered.section.key === key
      && registered.surface.actions.includes('V') && isArea4Owner(principal)
      && evaluateArea4Capability({ principal, grants: [], codigoArea: registered.section.areaCode, capability: 'lectura' }))
  }
}

/**
 * Private internally-authorized released summary job. Never call an SSR adapter, fabricate a session,
 * import a financial writer, or retain auth/ACL material. Returned data are technical only.
 * The coordinator transaction holds ONLY a transaction-scoped advisory lock. Source readers,
 * their native integrity/RepeatableRead guards, and the store's atomic publication use the
 * root client outside it. Requires spare pool connections; no retry or queued second run.
 */
export async function recalculateM2DashboardSummary(
  actorId: number, reason: M2DashboardSummaryReason, now: Date = new Date(), runId?: string,
): Promise<M2DashboardSummaryRecalculation> {
  const started = performance.now()
  const counts = emptyCounts()
  let updatedAt: string | null = null
  let equivalence: M2DashboardSummaryRecalculation['equivalence'] = { checked: 0, matched: 0, differences: [] }
  let authorizedDb: typeof import('../prisma').prisma | undefined
  let auditAttempted = false
  const finish = (state: M2DashboardSummaryRecalculation['state']): M2DashboardSummaryRecalculation => ({
    state, counts, updatedAt, equivalence, elapsedMs: Math.max(0, Math.round(performance.now() - started)),
  })
  try {
    // Fail closed before importing the runtime Prisma singleton (and before any SQL).
    assertM2DashboardSummaryEnvironment()
    if (actorId !== 3 || !['manual', 'import'].includes(reason)) throw new SummaryAuthorizationError()
    // runId is a caller's correlation token, not a business/identity field; never log/store it.
    if (runId !== undefined && (typeof runId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(runId))) {
      throw new SummaryAuthorizationError()
    }
    const fixedNow = new Date(now.getTime())
    const { period, businessDay } = m2DashboardMadridCalendar(fixedNow)
    const calculatedAt = fixedNow.toISOString()
    const { prisma } = await import('../prisma')
    await authorizeM2DashboardSummaryService(actorId, prisma)
    authorizedDb = prisma
    const locked = await withM2SummaryLock(prisma, async () => {
      const deadline = performance.now() + 270000
      const principal = await authorizeM2DashboardSummaryService(actorId, prisma)
      const { readM2DashboardExecutionReceipt, appendM2DashboardExecutionReceipt } = await import('./dashboard-summary-audit')
      const previous = await readM2DashboardExecutionReceipt(prisma, reason, runId)
      if (previous) return previous
      const expectedGeneration = await getM2DashboardGeneration(prisma)
      const canReadOwnerSource = ownerRegistryReader(principal)
      const entries: Entry[] = []
      const capture = async (source: Source, scopeKey: Entry['scopeKey'], read: () => Promise<unknown>) => {
        const key = { source, scopeKey, period, businessDay, calculatedAt }
        try {
          const original = await read()
          entries.push({ ...key, state: 'ready', payload: jsonValue(original), errorCode: null })
          if ((source === 'rentabilidad' && (!Array.isArray(original) || !original.some(point => point.value !== null)))
            || (source === 'decisions' && (original as { panelStatusUnavailable?: unknown })?.panelStatusUnavailable === true)) {
            // Preserve original pending DTO/M3 notice, but never count missing figures as PASS.
            counts[source].error++
          } else counts[source].ready++
        } catch (error) {
          const errorCode = sourceErrorCode(error)
          entries.push({ ...key, state: 'error', payload: null, errorCode })
          counts[source].error++
          console.info('[m2-dashboard-summary-source]', JSON.stringify({ source, code: errorCode }))
        }
      }
      const year = Number(period.slice(0, 4)), monthNumber = Number(period.slice(5))
      await Promise.all([
        capture('finance', 'global', async () => {
          const { assertFinanceRuntimeReady } = await import('../finanzas/finance-runtime-safety')
          const { readBankInvoicingPopulation } = await import('../finanzas/bank-invoicing-db')
          const { projectDashboardFinance } = await import('../area4/dashboard-native-projection')
          const population = await prisma.$transaction(async tx => {
            await assertFinanceRuntimeReady(tx)
            return readBankInvoicingPopulation(tx, {
              enabled: true,
              assertIsolatedStaging: async () => { await authorizeM2DashboardSummaryService(actorId, tx) },
            })
          }, { isolationLevel: 'RepeatableRead', timeout: 60000, maxWait: 10000 })
          // Full original global result. Live bank visibility must be masked by the serving adapter.
          return projectDashboardFinance(population, year, monthNumber, businessDay, true)
        }),
        capture('clients', 'global', async () => {
          const rows = await prisma.$queryRaw<Array<{ total: number; empresas: number; particulares: number }>>`
            SELECT COUNT(DISTINCT c.id)::int AS total,
              COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = false)::int AS empresas,
              COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = true)::int AS particulares
            FROM clientes_web c INNER JOIN contratos_servicio cs ON cs.cliente_id = c.cliente_id_isp
            WHERE c.activo = true AND cs.activo = true LIMIT 1`
          if (rows.length !== 1) throw new Error('M2_SOURCE_ERROR')
          return rows[0]
        }),
        capture('contracts', 'global', async () => {
          const [rows, tarifas] = await Promise.all([
            prisma.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS total FROM contratos_servicio WHERE activo = true LIMIT 1`,
            prisma.tarifa.count({ where: { activa: true } }),
          ])
          if (rows.length !== 1) throw new Error('M2_SOURCE_ERROR')
          return { total: rows[0].total, tarifas }
        }),
        capture('decisions', 'global', async () => {
          // Main's existing decisions only: no Stage-only Area 5 reader or invented reviewer.
          const { readDashboardDecisions } = await import('../area4/dashboard-decisions')
          const rows = await readDashboardDecisions(actorId, fixedNow, canReadOwnerSource)
          try {
            // Same M3 adapter as the owner dashboard. Native business guards, read deadlines,
            // source-level unavailable groups and execution receipts remain untouched.
            const { readPanelStatus } = await import('../estado-panel/server')
            return { rows, panelStatus: await readPanelStatus(fixedNow), panelStatusUnavailable: false }
          } catch {
            console.info('[m2-dashboard-summary-source]', JSON.stringify({ source: 'decisions', code: 'M2_SOURCE_UNAVAILABLE' }))
            return { rows, panelStatus: null, panelStatusUnavailable: true }
          }
        }),
        capture('rentabilidad', 'global', async () => {
          // Native Main read configuration and real DB identity remain required. No fake SSR.
          const { assertRentabilidadReadIdentity, listSnapshots } = await import('../rentabilidad/store')
          await assertRentabilidadReadIdentity(prisma)
          const { getRentabilidadReport } = await import('../rentabilidad/report')
          const { monthProducts } = await import('../../app/admin/rentabilidad/io-model')
          const { projectDashboardMargin, latestDashboardMarginSnapshot } = await import('../area4/dashboard-native-projection')
          const snapshots = await listSnapshots()
          const latest = latestDashboardMarginSnapshot(snapshots, year, monthNumber)
          if (!latest) throw new Error('DASHBOARD_NO_PREPARED_REPORT')
          const report = await getRentabilidadReport(latest.month, 'real')
          const reportYear = report.period.slice(0, 4)
          const reportMonth = Number(report.period.slice(5, 7))
          return Array.from({ length: reportMonth }, (_, i) => {
            const m = `${reportYear}-${String(i + 1).padStart(2, '0')}`
            return projectDashboardMargin(monthProducts(report, m), m, report.period)
          })
        }),
      ])
      // Bounded keyset pages: existing active users only, no emails/profiles/ACL/auth snapshots.
      const users: Array<{ id: number; nombre: string; rol: string; roles: string[] }> = []
      let cursor: number | undefined
      while (true) {
        const page = await prisma.usuarioAdmin.findMany({
          where: { activo: true, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
          orderBy: { id: 'asc' }, take: 100,
          select: { id: true, nombre: true, rol: true, roles: true },
        })
        if (!page.length) break
        if (page.some((user, index) => !Number.isSafeInteger(user.id) || user.id <= (index ? page[index - 1].id : cursor ?? 0))) {
          throw new SummaryPendingError()
        }
        users.push(...page)
        // The store rejects larger packages; never publish silently truncated CRM coverage.
        if (users.length > 1024 - (M2_DASHBOARD_SOURCES.length - 1)) throw new Error('M2_CALCULATION_FAILED')
        cursor = page[page.length - 1].id
        if (page.length < 100) break
      }
      if (!users.some(user => user.id === actorId)) throw new SummaryAuthorizationError()
      const { resolverVista } = await import('../area1-crm-resumen-vista')
      const { cargarResumenCrm } = await import('../area1-crm-resumen')
      for (let offset = 0; offset < users.length; offset += 4) {
        if (performance.now() >= deadline) throw new SummaryPendingError()
        await Promise.all(users.slice(offset, offset + 4).map(user => capture('crm', m2DashboardPersonScope(user.id), async () => {
          const vista = resolverVista({ id: user.id, nombre: user.nombre, rol: user.rol, roles: [...(user.roles || [])] }, { alcance: 'mio', verComo: null })
          vista.puede = { ...vista.puede, avisosMargen: false, importesMargen: false, consentimiento: false, limpieza: false, importarIsp: false, vinculosIsp: false, pipelinesPorComercial: false, verComo: false }
          return cargarResumenCrm(vista, fixedNow)
        })))
      }
      await authorizeM2DashboardSummaryService(actorId, prisma)
      if (performance.now() >= deadline || await getM2DashboardGeneration(prisma) !== expectedGeneration) throw new SummaryPendingError()
      const published = await publishM2DashboardSummary(prisma, entries, expectedGeneration)
      if (published.generation !== expectedGeneration || published.publishedCount !== entries.length) throw new SummaryPendingError()
      const differences = new Set<Source>()
      for (const user of users) {
        const stored = await readM2DashboardSummary(prisma, { period, businessDay, userId: user.id })
        if (stored.generation !== expectedGeneration) throw new SummaryPendingError()
        for (const source of M2_DASHBOARD_SOURCES) {
          const expected = entries.find(entry => entry.source === source && entry.scopeKey === (source === 'crm' ? m2DashboardPersonScope(user.id) : 'global'))!
          const actual = stored.entries.find(entry => entry.source === source)
          equivalence.checked++
          // An unavailable/error source can never count as a data-equivalence PASS.
          if (expected.state === 'ready' && actual?.state === 'ready'
            && !(source === 'decisions' && (expected.payload as { panelStatusUnavailable?: boolean })?.panelStatusUnavailable)
            && !(source === 'rentabilidad' && (!Array.isArray(expected.payload) || !expected.payload.some(point => point.value !== null)))
            && actual.scopeKey === expected.scopeKey && actual.period === period && actual.businessDay === businessDay
            && actual.calculatedAt === calculatedAt && actual.generation === expectedGeneration && actual.errorCode === null
            && canonicalJson(actual.payload) === canonicalJson(expected.payload)) equivalence.matched++
          else differences.add(source)
        }
      }
      if (await getM2DashboardGeneration(prisma) !== expectedGeneration) throw new SummaryPendingError()
      await authorizeM2DashboardSummaryService(actorId, prisma)
      if (await getM2DashboardGeneration(prisma) !== expectedGeneration) throw new SummaryPendingError()
      equivalence.differences = M2_DASHBOARD_SOURCES.filter(source => differences.has(source))
      updatedAt = calculatedAt
      const result = finish(equivalence.differences.length || M2_DASHBOARD_SOURCES.some(source => counts[source].error > 0) ? 'error' : 'ready')
      auditAttempted = true
      await appendM2DashboardExecutionReceipt(prisma, actorId, reason, result, runId)
      return result
    })
    return locked.status === 'busy' ? finish('busy') : locked.result
  } catch (error) {
    updatedAt = null
    const changed = error && typeof error === 'object' && (error as { code?: unknown }).code === 'M2_SOURCE_CHANGED'
    if (changed) {
      equivalence = { checked: equivalence.checked, matched: 0, differences: [...M2_DASHBOARD_SOURCES] }
      if (authorizedDb && !auditAttempted) {
        auditAttempted = true
        try {
          const { appendM2DashboardExecutionReceipt } = await import('./dashboard-summary-audit')
          await appendM2DashboardExecutionReceipt(authorizedDb, actorId, reason, finish('pending'), runId)
        } catch { console.info('[m2-dashboard-summary]', JSON.stringify({ code: 'M2_AUDIT_FAILED' })) }
      }
      return finish('pending')
    }
    const denied = error instanceof SummaryAuthorizationError
    equivalence = { checked: equivalence.checked, matched: 0, differences: [...M2_DASHBOARD_SOURCES] }
    console.info('[m2-dashboard-summary]', JSON.stringify({ code: denied ? 'M2_SERVICE_FORBIDDEN' : 'M2_CALCULATION_FAILED', counts }))
    if (authorizedDb && !auditAttempted) {
      auditAttempted = true
      try {
        const { appendM2DashboardExecutionReceipt } = await import('./dashboard-summary-audit')
        await appendM2DashboardExecutionReceipt(authorizedDb, actorId, reason, finish(denied ? 'forbidden' : 'error'), runId)
      } catch { console.info('[m2-dashboard-summary]', JSON.stringify({ code: 'M2_AUDIT_FAILED' })) }
    }
    return finish(denied ? 'forbidden' : 'error')
  }
}
