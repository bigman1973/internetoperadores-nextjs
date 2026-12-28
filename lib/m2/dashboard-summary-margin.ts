import type { DashboardPoint } from '../area4/dashboard-contract'
import { evaluateArea4Capability, isArea4Owner } from '../area4/policy'
import { area4RegisteredSurface } from '../area4/section-registry'
import { assertM2DashboardSummaryEnvironment, authorizeM2DashboardSummaryService, type M2DashboardSummaryRecalculation } from './dashboard-summary-producer'
import { m2DashboardSummaryEnvironment } from './dashboard-summary-access'
import { getM2DashboardGeneration, publishM2DashboardSummary, readM2DashboardSummary, withM2SummaryLock } from './dashboard-summary-store'
import { M2_DASHBOARD_SOURCES, m2DashboardMadridCalendar } from './dashboard-summary-types'

/** Internal service reader, not an HTTP/auth adapter. No caller-supplied principal or auth switch.
 * The same prepared report and pure UI projector as native Main; never rebuilds Rentabilidad.
 * SSR entry points keep requireRentabilidadAdmin unchanged. */
export async function readM2DashboardMargin(actorId: number, now: Date): Promise<DashboardPoint[]> {
  assertM2DashboardSummaryEnvironment()
  if (actorId !== 3 || process.env.RENTABILIDAD_ENABLED !== '1') throw new Error('M2_SERVICE_FORBIDDEN')
  const { prisma } = await import('../prisma')
  const principal = await authorizeM2DashboardSummaryService(actorId, prisma)
  const registered = area4RegisteredSurface('/admin/rentabilidad', 'page')
  if (!registered || registered.section.key !== 'rentabilidad' || !registered.surface.actions.includes('V')
    || !isArea4Owner(principal)
    || !evaluateArea4Capability({ principal, grants: [], codigoArea: registered.section.areaCode, capability: 'lectura' })) {
    throw new Error('M2_SERVICE_FORBIDDEN')
  }
  const { assertRentabilidadReadIdentity, listSnapshots } = await import('../rentabilidad/store')
  await assertRentabilidadReadIdentity(prisma)
  const { period } = m2DashboardMadridCalendar(now)
  const { latestDashboardMarginSnapshot, projectDashboardMargin } = await import('../area4/dashboard-native-projection')
  const snapshots = await listSnapshots()
  const latest = latestDashboardMarginSnapshot(snapshots, Number(period.slice(0, 4)), Number(period.slice(5)))
  if (!latest) throw new Error('DASHBOARD_NO_PREPARED_REPORT')
  let report: any
  if (m2DashboardSummaryEnvironment() === 'PRODUCTION') {
    const { detailCacheEnvironment, readDetailCache } = await import('../rentabilidad/detail-cache-store')
    if (detailCacheEnvironment() !== 'PRODUCTION') throw new Error('M2_SERVICE_FORBIDDEN')
    // Explicit live service authorization above replaces ONLY the SSR adapter, not the
    // native RR/RO, revision/head, installation, hash or Red-componentes validations.
    const cached = await readDetailCache(latest.month, 'real')
    if (!cached) throw new Error('RED_COMPONENTES_PRODUCTION_PENDING')
    report = cached.report
  } else {
    const { getRentabilidadReport } = await import('../rentabilidad/report')
    report = await getRentabilidadReport(latest.month, 'real')
  }
  const { monthProducts } = await import('../../app/admin/rentabilidad/io-model')
  const reportYear = report.period.slice(0, 4), reportMonth = Number(report.period.slice(5, 7))
  return Array.from({ length: reportMonth }, (_, i) => {
    const month = `${reportYear}-${String(i + 1).padStart(2, '0')}`
    return projectDashboardMargin(monthProducts(report, month), month, report.period)
  })
}

function canonical(value: unknown): string {
  const sorted = (item: any): any => Array.isArray(item) ? item.map(sorted)
    : item !== null && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, sorted(item[key])])) : item
  return JSON.stringify(sorted(value))
}

/** Corrective owner command, not exposed as a route/action or scheduled job.
 * Publishes ONLY rentabilidad at the current generation; other five sources are never read,
 * recalculated, overwritten or invalidated. Execution receipt has its own correlation namespace. */
export async function recalculateM2DashboardMarginSummary(
  actorId: number, now = new Date(), runId?: string,
): Promise<M2DashboardSummaryRecalculation> {
  const started = performance.now()
  const counts = Object.fromEntries(M2_DASHBOARD_SOURCES.map(source => [source, { ready: 0, error: 0 }])) as M2DashboardSummaryRecalculation['counts']
  let updatedAt: string | null = null
  const equivalence: M2DashboardSummaryRecalculation['equivalence'] = { checked: 0, matched: 0, differences: ['rentabilidad'] }
  const finish = (state: M2DashboardSummaryRecalculation['state']): M2DashboardSummaryRecalculation => ({
    state, counts, updatedAt, equivalence, elapsedMs: Math.max(0, Math.round(performance.now() - started)),
  })
  let db: typeof import('../prisma').prisma | undefined
  let auditAttempted = false
  let receiptId: string | undefined
  try {
    assertM2DashboardSummaryEnvironment()
    if (actorId !== 3 || !runId || !/^[A-Za-z0-9_-]{1,121}$/.test(runId)) return finish('forbidden')
    receiptId = `margin_${runId}`
    const fixedNow = new Date(now.getTime())
    const { period, businessDay } = m2DashboardMadridCalendar(fixedNow)
    const calculatedAt = fixedNow.toISOString()
    db = (await import('../prisma')).prisma
    await authorizeM2DashboardSummaryService(actorId, db)
    const prisma = db
    const { readM2DashboardExecutionReceipt, appendM2DashboardExecutionReceipt } = await import('./dashboard-summary-audit')
    const locked = await withM2SummaryLock(prisma, async () => {
      await authorizeM2DashboardSummaryService(actorId, prisma)
      const previous = await readM2DashboardExecutionReceipt(prisma, 'manual', receiptId)
      if (previous) return previous
      const expectedGeneration = await getM2DashboardGeneration(prisma)
      const points = await readM2DashboardMargin(actorId, fixedNow)
      // Missing financial evidence is not zero or successful equivalence. Preserve the old error.
      if (!points.some(point => point.value !== null)) throw new Error('M2_MARGIN_UNAVAILABLE')
      const payload = JSON.parse(JSON.stringify(points))
      counts.rentabilidad.ready = 1
      await authorizeM2DashboardSummaryService(actorId, prisma)
      if (await getM2DashboardGeneration(prisma) !== expectedGeneration) throw Object.assign(new Error('M2_SOURCE_CHANGED'), { code: 'M2_SOURCE_CHANGED' })
      const published = await publishM2DashboardSummary(prisma, [{ source: 'rentabilidad', scopeKey: 'global', period, businessDay,
        calculatedAt, state: 'ready', payload, errorCode: null }], expectedGeneration)
      if (published.generation !== expectedGeneration || published.publishedCount !== 1) throw new Error('M2_PUBLICATION_FAILED')
      const stored = await readM2DashboardSummary(prisma, { period, businessDay, userId: actorId, sources: ['rentabilidad'] })
      const entry = stored.entries.find(row => row.source === 'rentabilidad')
      equivalence.checked = 1
      if (stored.generation !== expectedGeneration || entry?.state !== 'ready' || entry.scopeKey !== 'global'
        || entry.period !== period || entry.businessDay !== businessDay || entry.calculatedAt !== calculatedAt
        || entry.generation !== expectedGeneration || entry.errorCode !== null || canonical(entry.payload) !== canonical(payload)) {
        throw new Error('M2_MARGIN_EQUIVALENCE_FAILED')
      }
      await authorizeM2DashboardSummaryService(actorId, prisma)
      if (await getM2DashboardGeneration(prisma) !== expectedGeneration) throw Object.assign(new Error('M2_SOURCE_CHANGED'), { code: 'M2_SOURCE_CHANGED' })
      equivalence.matched = 1
      equivalence.differences = []
      updatedAt = calculatedAt
      auditAttempted = true
      const result = finish('ready')
      await appendM2DashboardExecutionReceipt(prisma, actorId, 'manual', result, receiptId)
      return result
    })
    return locked.status === 'busy' ? finish('busy') : locked.result
  } catch (error) {
    updatedAt = null
    equivalence.matched = 0
    equivalence.differences = ['rentabilidad']
    counts.rentabilidad.ready = 0
    counts.rentabilidad.error = 1
    const pending = (error as { code?: unknown })?.code === 'M2_SOURCE_CHANGED'
    const state = pending ? 'pending' : 'error'
    if (db && receiptId && !auditAttempted) {
      try {
        await authorizeM2DashboardSummaryService(actorId, db)
        const { appendM2DashboardExecutionReceipt } = await import('./dashboard-summary-audit')
        await appendM2DashboardExecutionReceipt(db, actorId, 'manual', finish(state), receiptId)
      } catch { console.info('[m2-dashboard-margin]', JSON.stringify({ code: 'M2_AUDIT_FAILED' })) }
    }
    console.info('[m2-dashboard-margin]', JSON.stringify({ code: pending ? 'M2_SOURCE_CHANGED' : 'M2_SOURCE_ERROR' }))
    return finish(state)
  }
}
