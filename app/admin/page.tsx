export const dynamic = 'force-dynamic'
export const revalidate = 0
export const maxDuration = 300
import { Suspense } from 'react'
import { requireAuth } from '@/lib/middleware/auth'
import { prepareDashboardForSession } from '@/lib/area4/dashboard-server'
import DashboardClient from '@/components/admin/DashboardClient'
import DashboardStatusClient from '@/components/admin/estado-panel/DashboardStatusClient'
import { panelStatusStagingEnabled } from '@/lib/estado-panel/access'
import DashboardLoadState, { DashboardReadySignal } from '@/components/admin/dashboard/DashboardLoadState'

type PreparedDashboard = Awaited<ReturnType<typeof prepareDashboardForSession>>

async function DashboardReady({ prepared }: { prepared: PreparedDashboard }) {
  const model = await prepared.read()
  if (!model.summaryMode && panelStatusStagingEnabled() && model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson) {
    return <DashboardStatusClient model={model} />
  }
  return <DashboardClient model={model} />
}

async function DashboardStreamReady({ prepared }: { prepared: PreparedDashboard }) {
  return <DashboardReadySignal>{await DashboardReady({ prepared })}</DashboardReadySignal>
}

export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ dashboardPersona?: string | string[] }> }) {
  const session = await requireAuth('admin')
  const params = await searchParams
  const prepared = await prepareDashboardForSession(session, new Date(), params.dashboardPersona)
  if (panelStatusStagingEnabled() && prepared.canStream) {
    return <DashboardLoadState><Suspense fallback={null}>
      <DashboardStreamReady prepared={prepared} />
    </Suspense></DashboardLoadState>
  }
  // Native Production, acting and person-preview branches still await the model.
  return DashboardReady({ prepared })
}
