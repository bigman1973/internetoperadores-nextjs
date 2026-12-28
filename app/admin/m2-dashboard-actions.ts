'use server'

import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLiveAdminPrincipal } from '@/lib/area4/live-admin'
import { isArea4Owner } from '@/lib/area4/policy'
import { canRecalculateM2Dashboard, m2DashboardSummaryEnabled } from '@/lib/m2/dashboard-summary-access'
import { M2_DASHBOARD_SOURCES } from '@/lib/m2/dashboard-summary-types'
import type { M2DashboardSummaryRecalculation } from '@/lib/m2/dashboard-summary-producer'

function technicalFailure(state: 'forbidden' | 'error', elapsedMs: number): M2DashboardSummaryRecalculation {
  return {
    state,
    counts: Object.fromEntries(M2_DASHBOARD_SOURCES.map(source => [source, { ready: 0, error: 0 }])) as M2DashboardSummaryRecalculation['counts'],
    updatedAt: null,
    equivalence: { checked: 0, matched: 0, differences: [] },
    elapsedMs,
  }
}

/** No client identity/selector input, fake session, scheduling or source-table writes. */
export async function recalculateM2DashboardAction(): Promise<M2DashboardSummaryRecalculation> {
  const started = performance.now()
  const elapsed = () => Math.max(0, Math.round(performance.now() - started))
  try {
    if (!m2DashboardSummaryEnabled()) return technicalFailure('forbidden', elapsed())
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.userType !== 'admin' || session.impersonation
      || Number(session.user.id) !== 3) return technicalFailure('forbidden', elapsed())
    const { prisma } = await import('@/lib/prisma')
    const principal = await resolveLiveAdminPrincipal(prisma, Number(session.user.id))
    if (!principal || principal.id !== 3 || principal.activo !== true || principal.rol !== 'SUPER_ADMIN'
      || !isArea4Owner(principal) || !canRecalculateM2Dashboard(session, principal)) return technicalFailure('forbidden', elapsed())
    const { assertM2DashboardSummaryEnvironment, recalculateM2DashboardSummary } = await import('@/lib/m2/dashboard-summary-producer')
    assertM2DashboardSummaryEnvironment()
    return await recalculateM2DashboardSummary(principal.id, 'manual')
  } catch {
    // Never return exception messages, session/principal material or original source payloads.
    return technicalFailure('error', elapsed())
  }
}
