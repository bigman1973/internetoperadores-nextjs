export const dynamic = 'force-dynamic'
export const revalidate = 0
import { requireAuth } from '@/lib/middleware/auth'
import { readDashboardForSession } from '@/lib/area4/dashboard-server'
import DashboardClient from '@/components/admin/DashboardClient'
import DashboardStatusClient from '@/components/admin/estado-panel/DashboardStatusClient'
import { panelStatusStagingEnabled } from '@/lib/estado-panel/access'
export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ dashboardPersona?: string | string[] }> }) {
  const session = await requireAuth('admin')
  const params = await searchParams
  const model = await readDashboardForSession(session, new Date(), params.dashboardPersona)
  if (panelStatusStagingEnabled() && model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson) {
    return <DashboardStatusClient model={model} />
  }
  return <DashboardClient model={model} />
}
