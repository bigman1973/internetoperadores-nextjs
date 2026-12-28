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
import { AREA4_DRAXTON_TECHNICAL_MENU, area4SectionByKey } from './section-registry'
import { protectedPersonReason } from './approved-roles'
import { parseDashboardPerson, selectDashboardPerson } from './dashboard-person-preview'
import type { DashboardPerson } from './dashboard-contract'
import { DASHBOARD_READER_TIMEOUT_MS } from './dashboard-reader-budget'
import { m2DashboardStagingEnabled, canRecalculateM2Dashboard } from '@/lib/m2/dashboard-summary-access'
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
  const readers: DashboardReaders = {
    finance: async (): Promise<DashboardFinance> => {
      // Native source guard is retained in addition to registry V.
      await authorizeFinance()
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
    rentabilidad: async () => [], // Legacy callback is never consumed by the model.
    durableRentabilidad: async () => {
      if (!owner || previewing) throw new Error('DASHBOARD_OWNER_REQUIRED')
      const { readDashboardRentabilidad } = await import('./dashboard-readers')
      return readDashboardRentabilidad({ principal, name, profile: profile?.perfilAsignado, owner, acting: previewing, now, canRead })
    },
  }
  // The closure stays on the server and belongs only to this authenticated request.
  // Explicit live/selector/permission gates above still precede any streamed shell.
  return {
    canStream: owner && principal.rol === 'SUPER_ADMIN' && !acting && !selected,
    read: async () => {
      const staging = process.env.VERCEL_ENV === 'preview' || (process.env.VERCEL_ENV !== 'production' && process.env.VERCEL_GIT_COMMIT_REF === 'staging')
      const summaryMode = m2DashboardStagingEnabled()
      let snapshot: M2DashboardSummaryReadResult | undefined
      let effectiveReaders = readers
      let canShowPendingExpenses = false
      if (summaryMode) {
        const plan = dashboardReadPlan(context)
        const needed = [...plan.needed].filter((source): source is Source => source !== 'soon')
        const failures = new Set<Source>()
        const authorization = new Map<Source, Promise<void>>()
        const authorize = (source: Source): Promise<void> => {
          if (!needed.includes(source)) return Promise.reject(new Error('DASHBOARD_SOURCE_DENIED'))
          if (!authorization.has(source)) authorization.set(source, (async () => {
            if (source === 'finance') {
              await authorizeFinance()
              const { assertFinanceRuntimeReady } = await import('@/lib/finanzas/finance-runtime-safety')
              await assertFinanceRuntimeReady(prisma)
            } else if (source === 'rentabilidad') {
              const { authorizeDashboardRentabilidad } = await import('./dashboard-readers')
              await authorizeDashboardRentabilidad({ ...context, acting: previewing })
            } else if (source === 'decisions') {
              if (!owner || acting || selected) throw new Error('DASHBOARD_OWNER_REQUIRED')
              if (canRead('personal-nominas', '/admin/gastos-nominas')) {
                try {
                  const { actorRevisor } = await import('@/lib/area5/server')
                  const actor = await actorRevisor()
                  canShowPendingExpenses = actor.usuarioId === viewerId && !actor.actuando && actor.revisor
                } catch { canShowPendingExpenses = false }
              }
            }
          })())
          return authorization.get(source)!
        }
        let pendingSnapshot: Promise<M2DashboardSummaryReadResult> | undefined
        const getSnapshot = () => pendingSnapshot ||= (async () => {
          // Every native source guard precedes the SINGLE business-table SELECT.
          await Promise.all(needed.map(async source => { try { await authorize(source) } catch { failures.add(source) } }))
          snapshot = await readM2DashboardSummary(prisma, { ...m2DashboardMadridCalendar(now), userId,
            sources: needed.filter(source => !failures.has(source)) })
          return snapshot
        })()
        effectiveReaders = createM2DashboardSummaryReaders(context, async source => {
          await authorize(source)
          const data = await getSnapshot()
          return data.entries.find(entry => entry.source === source)
        }, { finance: () => authorize('finance'), rentabilidad: () => authorize('rentabilidad'),
          decisions: () => authorize('decisions'), canReadExpenses: () => canShowPendingExpenses })
      }
      let model = await loadDashboardModel(context, effectiveReaders, staging ? {
        timeoutMs: DASHBOARD_READER_TIMEOUT_MS,
        onMetric: metric => console.info('[dashboard-reader]', JSON.stringify(metric)),
      } : undefined)
      if (summaryMode && owner && !previewing && snapshot) {
        const entry = snapshot.entries.find(row => row.source === 'decisions')
        if (entry?.state === 'ready' && entry.payload) {
          try {
            const envelope = parseM2DecisionEnvelope(entry.payload)
            const { withPanelStatusSummary, withPanelStatusUnavailable } = await import('@/lib/estado-panel/dashboard')
            model = envelope.panelStatusUnavailable || !envelope.panelStatus
              ? withPanelStatusUnavailable(model) : withPanelStatusSummary(model, envelope.panelStatus)
          } catch {
            const { withPanelStatusUnavailable } = await import('@/lib/estado-panel/dashboard')
            model = withPanelStatusUnavailable(model)
          }
        }
      }
      return { ...model, owner: realOwner, viewerId, previewingPerson: Boolean(selected), people: realOwner ? people : undefined,
        ...(summaryMode ? { summaryMode: true, summaryUpdatedAt: snapshot?.entries.filter(entry => entry.calculatedAt !== null).map(entry => entry.calculatedAt!).sort()[0] ?? null,
          canRecalculateSummary: !selected && canRecalculateM2Dashboard(session, viewer) } : {}),
        notice: selected ? `Vista de ${name}, de solo lectura. Usa sus permisos y su ámbito de datos; no cambia el menú, la sesión ni «Actuar como».`
          : summaryMode ? 'Datos del último resumen calculado. La hora indica cuándo se comprobaron las fuentes; los permisos y el ámbito se comprueban ahora.' : model.notice,
        kpis: selected ? model.kpis.map(({ href, ...k }) => k) : model.kpis,
        columns: selected ? model.columns.map(c => c.map(({ href, ...b }) => ({ ...b, rows: b.rows?.map(({ href, action, ...r }) => r) }))) : model.columns,
      }
    },
  }
}

/** Compatibility entry point: same complete native model, never a cached authority. */
export async function readDashboardForSession(session: Session, now = new Date(), personSelector?: unknown) {
  const prepared = await prepareDashboardForSession(session, now, personSelector)
  return prepared.read()
}
