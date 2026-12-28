export const dynamic = 'force-dynamic'
export const revalidate = 0
import { Suspense } from 'react'
import { requireAuth } from '@/lib/middleware/auth'
import { prepareDashboardForSession } from '@/lib/area4/dashboard-server'
import DashboardClient from '@/components/admin/DashboardClient'
import DashboardStatusClient from '@/components/admin/estado-panel/DashboardStatusClient'
import { panelStatusStagingEnabled } from '@/lib/estado-panel/access'
import DashboardLoadState, { DashboardReadySignal } from '@/components/admin/dashboard/DashboardLoadState'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { readProductionHomeForSession } from '@/lib/area4/production-home-server'
import { productionPresentationOrigin } from '@/lib/area4/production-presentation'
import { ProductionHome } from '@/components/admin/ProtectedRoute'
import { DRAXTON_PAGE_DENIED } from '@/lib/area4/draxton-page-contract'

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
  const home = await readProductionHomeForSession(prisma, session, productionPresentationOrigin(await headers()))
  if (home.kind === 'denied') return <section role="alert">{DRAXTON_PAGE_DENIED}</section>
  if (home.kind === 'redirect') redirect(home.path)
  if (home.kind === 'home') return <ProductionHome items={home.items} />
  const params = await searchParams
  const prepared = await prepareDashboardForSession(session, new Date(), params.dashboardPersona)
  if (panelStatusStagingEnabled() && prepared.canStream) {
    return <DashboardLoadState><Suspense fallback={null}>
      <DashboardStreamReady prepared={prepared} />
    </Suspense></DashboardLoadState>
  }
  // Non-owner, acting, person-preview and unreleased environments keep awaiting the complete model.
  return DashboardReady({ prepared })
}
