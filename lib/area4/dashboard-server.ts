import prisma from '@/lib/prisma'
import type { Session } from 'next-auth'
import { redirect } from 'next/navigation'
import { readAdminPermissionsSsrWithFallback } from '@/lib/admin-permissions-ssr'
import { hasAccess } from '@/components/admin/sidebar-access-evaluator'
import { checkAdminAreaRead } from '@/lib/api-admin-area-read'
import { isArea4Owner } from './policy'
import { resolveLiveAdminPrincipal, readLiveArea4Adoption } from './live-admin'
import { readArea4SurfacePermissionSeedWithFallback } from './surface-access'
import { area4SurfaceSeedAllows } from './surface-access-contract'
import { dashboardRole, dashboardReadPlan, loadDashboardModel, type DashboardContext, type DashboardFinance, type DashboardReaders } from './dashboard-model'
import { AREA4_DRAXTON_TECHNICAL_MENU, area4RegisteredSurface, area4SectionByKey } from './section-registry'
import { protectedPersonReason } from './approved-roles'
import { parseDashboardPerson, selectDashboardPerson } from './dashboard-person-preview'
import type { DashboardPerson, DashboardPoint } from './dashboard-contract'
import { DASHBOARD_READER_TIMEOUT_MS } from './dashboard-reader-budget'
import { panelStatusStagingEnabled } from '@/lib/estado-panel/access'
import { m2DashboardSummaryEnabled, canRecalculateM2Dashboard } from '@/lib/m2/dashboard-summary-access'
import { readM2DashboardSummary, m2DashboardMadridCalendar, type Source, type M2DashboardSummaryReadResult } from '@/lib/m2/dashboard-summary-store'
import { createM2DashboardSummaryReaders, parseM2DecisionEnvelope } from '@/lib/m2/dashboard-summary-reader'
/** One authenticated SSR response. No persistent caches, HTTP/Graph, sync or writes. */
export async function prepareDashboardForSession(session: Session, now = new Date(), personSelector?: unknown) {
  const viewerId = Number(session.user.id)
  const viewer = await resolveLiveAdminPrincipal(prisma, viewerId)
  if (!viewer) redirect('/login')
  const acting = Boolean(session.impersonation)
  const realOwner = !acting && isArea4Owner(viewer)
  let personId: number | null = null
  try { personId = parseDashboardPerson(personSelector) } catch { redirect('/admin') }
  // Rechazar antes de leer el directorio o cualquier dato de la otra persona.
  if (personId !== null && (!realOwner || acting)) redirect('/admin')
  const people: DashboardPerson[] = realOwner ? (await prisma.usuarioAdmin.findMany({
    where: { activo: true }, orderBy: { nombre: 'asc' }, take: 100,
    select: { id: true, nombre: true, rol: true, roles: true, perfilAsignado: true,
      permisos: { where: { lectura: true }, select: { area: { select: { codigo: true } } } } },
  })).filter(p => !protectedPersonReason({ id: p.id, name: p.nombre }, viewerId) && p.rol !== 'SUPER_ADMIN').map(p => ({
    id: p.id, name: p.nombre,
    role: dashboardRole({ principal: { ...p, activo: true }, profile: p.perfilAsignado, owner: false },
      AREA4_DRAXTON_TECHNICAL_MENU.some(m => p.permisos.some(g => g.area.codigo === area4SectionByKey(m.section)?.areaCode))),
  })) : []
  let selected: DashboardPerson | null = null
  try { selected = selectDashboardPerson(realOwner, acting, viewerId, personId, people) } catch { redirect('/admin') }
  const userId = selected?.id ?? viewerId
  const principal = selected ? await resolveLiveAdminPrincipal(prisma, userId) : viewer
  if (!principal || (selected && principal.rol === 'SUPER_ADMIN')) redirect('/admin')
  const name = selected?.name ?? session.user.name ?? 'Usuario'
  const owner = realOwner && !selected
  const previewing = acting || Boolean(selected)
  const [permissions, adopted, surfaces, profile] = await Promise.all([
    readAdminPermissionsSsrWithFallback(prisma, userId), readLiveArea4Adoption(prisma, userId),
    owner ? Promise.resolve([]) : readArea4SurfacePermissionSeedWithFallback(prisma, userId),
    prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { perfilAsignado: true } }),
  ])
  const canRead = (sectionKey: string, sourcePath: string) => (owner || permissions !== null) && hasAccess({ section: sectionKey, effectiveRole: principal.rol, isSuperAdmin: principal.rol === 'SUPER_ADMIN', isArea4Owner: owner, isViewingAs: false, isViewingAsUser: previewing, viewAsRole: null, userRoles: [...(principal.roles || [])], viewingUser: previewing ? { id: principal.id, nombre: name, email: '', rol: principal.rol, roles: [...(principal.roles || [])] } : null, permisosGranulares: permissions || [], tienePermisosGranulares: adopted || (permissions?.length || 0) > 0, permissionsAdopted: adopted, surfacePermissions: surfaces }) && (owner || area4SurfaceSeedAllows(surfaces, sourcePath))
  const year = Number(now.toLocaleDateString('en-GB', { year: 'numeric', timeZone: 'Europe/Madrid' }))
  const monthNumber = Number(now.toLocaleDateString('en-GB', { month: '2-digit', timeZone: 'Europe/Madrid' }))
  const context: DashboardContext = { principal, name, profile: profile?.perfilAsignado, owner, acting, now, canRead }
  const authorizeFinance = async () => {
    if (selected) {
      const { verificarPermisoServer } = await import('@/lib/permisos')
      if (!(await verificarPermisoServer(principal.id, 'admin.facturacion', principal.rol)).lectura) throw new Error('DASHBOARD_SOURCE_DENIED')
    } else if (await checkAdminAreaRead('admin.facturacion', [], session)) throw new Error('DASHBOARD_SOURCE_DENIED')
  }
  const authorizeRentabilidad = async () => {
    if (!owner || acting || selected) throw new Error('DASHBOARD_OWNER_REQUIRED')
    const { requireRentabilidadAdmin } = await import('@/lib/rentabilidad/auth')
    const auth = await requireRentabilidadAdmin()
    if ('error' in auth || auth.userId !== principal.id) throw new Error('DASHBOARD_SOURCE_DENIED')
  }
  const readers: DashboardReaders = {
    finance: async (): Promise<DashboardFinance> => {
      // Native source guard is retained in addition to registry V.
      if (selected) {
        const { verificarPermisoServer } = await import('@/lib/permisos')
        if (!(await verificarPermisoServer(principal.id, 'admin.facturacion', principal.rol)).lectura) throw new Error('DASHBOARD_SOURCE_DENIED')
      } else if (await checkAdminAreaRead('admin.facturacion', [], session)) throw new Error('DASHBOARD_SOURCE_DENIED')
      const { assertFinanceRuntimeReady } = await import('@/lib/finanzas/finance-runtime-safety')
      const { readBankInvoicingPopulation } = await import('@/lib/finanzas/bank-invoicing-db')
      const { projectDashboardFinance } = await import('./dashboard-native-projection')
      const result = await prisma.$transaction(async tx => {
        await assertFinanceRuntimeReady(tx)
        return readBankInvoicingPopulation(tx, { enabled: true, assertIsolatedStaging: async () => {} })
      }, { isolationLevel: 'RepeatableRead', timeout: 60000, maxWait: 10000 })
      const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Madrid' }).format(now)
      return projectDashboardFinance(result, year, monthNumber, today, canRead('conciliacion', '/admin/finanzas/conciliar'))
    },
    clients: async () => {
      const rows = await prisma.$queryRaw<Array<{ total: number; empresas: number; particulares: number }>>`
        SELECT COUNT(DISTINCT c.id)::int AS total,
          COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = false)::int AS empresas,
          COUNT(DISTINCT c.id) FILTER (WHERE c.persona_fisica = true)::int AS particulares
        FROM clientes_web c INNER JOIN contratos_servicio cs ON cs.cliente_id = c.cliente_id_isp
        WHERE c.activo = true AND cs.activo = true LIMIT 1`
      if (rows.length !== 1) throw new Error('DASHBOARD_CLIENTS_UNKNOWN')
      return rows[0]
    },
    contracts: async () => {
      const [rows, tarifas] = await Promise.all([
        prisma.$queryRaw<Array<{ total: number }>>`SELECT COUNT(*)::int AS total FROM contratos_servicio WHERE activo = true LIMIT 1`,
        canRead('tarifas', '/admin/tarifas') ? prisma.tarifa.count({ where: { activa: true } }) : Promise.resolve(null),
      ])
      if (rows.length !== 1) throw new Error('DASHBOARD_CONTRACTS_UNKNOWN')
      return { total: rows[0].total, tarifas }
    },
    crm: async () => {
      const { resolverVista } = await import('@/lib/area1-crm-resumen-vista')
      const { cargarResumenCrm } = await import('@/lib/area1-crm-resumen')
      const vista = resolverVista({ id: principal.id, nombre: name, rol: principal.rol, roles: [...(principal.roles || [])] }, { alcance: 'mio', verComo: null })
      // Summary extras belong to different sources and are not needed here.
      vista.puede = { ...vista.puede, avisosMargen: false, importesMargen: false, consentimiento: false, limpieza: false, importarIsp: false, vinculosIsp: false, pipelinesPorComercial: false, verComo: false }
      return cargarResumenCrm(vista, now)
    },
    decisions: async () => {
      if (!owner || acting || selected) throw new Error('DASHBOARD_OWNER_REQUIRED')
      const { readDashboardDecisions } = await import('./dashboard-decisions')
      return readDashboardDecisions(viewerId, now, canRead)
    },
    rentabilidad: async (): Promise<DashboardPoint[]> => {
      if (!owner || acting) throw new Error('DASHBOARD_OWNER_REQUIRED')
      const { requireRentabilidadAdmin } = await import('@/lib/rentabilidad/auth')
      const auth = await requireRentabilidadAdmin()
      if ('error' in auth || auth.userId !== principal.id) throw new Error('DASHBOARD_SOURCE_DENIED')
      const { listSnapshots } = await import('@/lib/rentabilidad/store')
      const { getRentabilidadReport } = await import('@/lib/rentabilidad/report')
      const { monthProducts } = await import('@/app/admin/rentabilidad/io-model')
      const { projectDashboardMargin, latestDashboardMarginSnapshot } = await import('./dashboard-native-projection')
      const snapshots = await listSnapshots()
      const latest = latestDashboardMarginSnapshot(snapshots, year, monthNumber)
      if (!latest) throw new Error('DASHBOARD_NO_PREPARED_REPORT')
      const report = await getRentabilidadReport(latest.month, 'real')
      // Reuse exactly the current Rentabilidad UI aggregator; no hand-coded percentages.
      const reportYear = report.period.slice(0, 4)
      const reportMonth = Number(report.period.slice(5, 7))
      return Array.from({ length: reportMonth }, (_,i) => {
        const m = `${reportYear}-${String(i+1).padStart(2,'0')}`
        const products = monthProducts(report, m)
        return projectDashboardMargin(products, m, report.period)
      })
    },
  }
  // Same authenticated request; all live, selector and permission checks above precede the shell.
  return {
    canStream: owner && principal.rol === 'SUPER_ADMIN' && !acting && !selected,
    read: async () => {
      const summaryMode = m2DashboardSummaryEnabled()
      let snapshot: M2DashboardSummaryReadResult | undefined
      let effectiveReaders = readers
      const failures = new Set<Source>()
      let authorizedSources: Source[] = []
      if (summaryMode) {
        const plan = dashboardReadPlan(context)
        const needed = [...plan.needed].filter((source): source is Source => source !== 'soon')
        const authorization = new Map<Source, Promise<void>>()
        const authorize = (source: Source): Promise<void> => {
          if (!needed.includes(source)) return Promise.reject(new Error('DASHBOARD_SOURCE_DENIED'))
          if (!authorization.has(source)) authorization.set(source, (async () => {
            if (source === 'finance') {
              await authorizeFinance()
              const { assertFinanceRuntimeReady } = await import('@/lib/finanzas/finance-runtime-safety')
              await assertFinanceRuntimeReady(prisma)
            } else if (source === 'rentabilidad') await authorizeRentabilidad()
            else if (source === 'decisions' && (!owner || acting || selected)) throw new Error('DASHBOARD_OWNER_REQUIRED')
          })())
          return authorization.get(source)!
        }
        let pendingSnapshot: Promise<M2DashboardSummaryReadResult> | undefined
        const getSnapshot = () => pendingSnapshot ||= (async () => {
          // All live registry and native guards run BEFORE the single m2_ source SELECT.
          await Promise.all(needed.map(async source => { try { await authorize(source) } catch { failures.add(source) } }))
          authorizedSources = needed.filter(source => !failures.has(source))
          try {
            snapshot = await readM2DashboardSummary(prisma, { ...m2DashboardMadridCalendar(now), userId, sources: authorizedSources })
            return snapshot
          } catch {
            authorizedSources.forEach(source => failures.add(source))
            throw new Error('M2_SUMMARY_UNAVAILABLE')
          }
        })()
        const summaryReaders = createM2DashboardSummaryReaders(context, async source => {
          await authorize(source)
          const data = await getSnapshot()
          return data.entries.find(entry => entry.source === source)
        }, { finance: () => authorize('finance'), rentabilidad: () => authorize('rentabilidad'), decisions: () => authorize('decisions') })
        effectiveReaders = Object.fromEntries(Object.entries(summaryReaders).map(([source, read]) => [source, async () => {
          try { return await read() } catch { failures.add(source as Source); throw new Error('M2_SUMMARY_UNAVAILABLE') }
        }])) as DashboardReaders
      }
      let model = await loadDashboardModel(context, effectiveReaders, summaryMode || panelStatusStagingEnabled() ? {
        timeoutMs: DASHBOARD_READER_TIMEOUT_MS,
        onMetric: metric => console.info('[dashboard-reader]', JSON.stringify(metric)),
      } : undefined)
      if (summaryMode && owner && !previewing && authorizedSources.includes('decisions')) {
        const { withPanelStatusSummary, withPanelStatusUnavailable } = await import('@/lib/estado-panel/dashboard')
        const entry = snapshot?.entries.find(row => row.source === 'decisions')
        try {
          if (entry?.state !== 'ready' || !entry.payload) throw new Error('M2_SUMMARY_UNAVAILABLE')
          const envelope = parseM2DecisionEnvelope(entry.payload)
          if (envelope.panelStatusUnavailable || !envelope.panelStatus) {
            failures.add('decisions')
            model = withPanelStatusUnavailable(model)
          } else model = withPanelStatusSummary(model, envelope.panelStatus)
        } catch {
          failures.add('decisions')
          model = withPanelStatusUnavailable(model)
        }
        // Stored M3 additions intersect the same live drill-down rule as native Main rows.
        model = { ...model, columns: model.columns.map(column => column.map(block => ({ ...block, rows: block.rows?.filter(row => {
          if (!row.href) return true
          const target = area4RegisteredSurface(row.href, 'page')
          return Boolean(target && canRead(target.section.key, row.href))
        }) }))) }
      }
      return { ...model, owner: realOwner, viewerId, previewingPerson: Boolean(selected), people: realOwner ? people : undefined,
        ...(summaryMode ? { summaryMode: true,
          summaryUpdatedAt: snapshot?.entries.filter(entry => authorizedSources.includes(entry.source) && entry.calculatedAt !== null).map(entry => entry.calculatedAt!).sort()[0] ?? null,
          canRecalculateSummary: !selected && !acting && canRecalculateM2Dashboard(session, viewer) } : {}),
        notice: selected ? `Vista de ${name}, de solo lectura. Usa sus permisos y su ámbito de datos; no cambia el menú, la sesión ni «Actuar como».`
          : summaryMode ? `Datos del último resumen calculado; los permisos y el ámbito se comprueban ahora.${failures.size ? ' Hay fuentes sin dato: resumen pendiente o no disponible. No se confirma que no haya incidencias.' : ''}` : model.notice,
        kpis: selected ? model.kpis.map(({ href, ...k }) => k) : model.kpis,
        columns: selected ? model.columns.map(c => c.map(({ href, ...b }) => ({ ...b, rows: b.rows?.map(({ href, action, ...r }) => r) }))) : model.columns,
      }
    },
  }
}

/** Compatibility entry point: same complete native model, never cached authority. */
export async function readDashboardForSession(session: Session, now = new Date(), personSelector?: unknown) {
  const prepared = await prepareDashboardForSession(session, now, personSelector)
  return prepared.read()
}
