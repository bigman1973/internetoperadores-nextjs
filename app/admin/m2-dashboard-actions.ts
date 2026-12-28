'use server'

import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { resolveLiveAdminPrincipal } from '@/lib/area4/live-admin'
import { canRecalculateM2Dashboard, m2DashboardStagingEnabled } from '@/lib/m2/dashboard-summary-access'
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

/** No browser selector or identity is accepted. The engine repeats its own Stage guards. */
export async function recalculateM2DashboardAction(): Promise<M2DashboardSummaryRecalculation> {
  const started = performance.now()
  const elapsed = () => Math.max(0, Math.round(performance.now() - started))
  try {
    if (!m2DashboardStagingEnabled()) return technicalFailure('forbidden', elapsed())
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.userType !== 'admin' || session.impersonation
      || Number(session.user.id) !== 3) return technicalFailure('forbidden', elapsed())
    const { prisma } = await import('@/lib/prisma')
    const principal = await resolveLiveAdminPrincipal(prisma, Number(session.user.id))
    if (!principal || principal.id !== 3 || principal.activo !== true
      || !canRecalculateM2Dashboard(session, principal)) return technicalFailure('forbidden', elapsed())
    const { recalculateM2DashboardSummary } = await import('@/lib/m2/dashboard-summary-producer')
    return await recalculateM2DashboardSummary(principal.id, 'manual')
  } catch {
    // Do not return exception messages, session/principal material or source payloads.
    return technicalFailure('error', elapsed())
  }
}
