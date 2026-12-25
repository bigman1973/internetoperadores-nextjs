import { notFound, redirect } from 'next/navigation'
import { requireAuth } from '@/lib/middleware/auth'
import prisma from '@/lib/prisma'
import { resolveLiveAdminPrincipal } from '@/lib/area4/live-admin'
import { canReadPanelStatus, panelStatusStagingEnabled } from '@/lib/estado-panel/access'
import { readPanelStatus } from '@/lib/estado-panel/server'
import PanelStatusView from '@/components/admin/estado-panel/PanelStatusView'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function PanelStatusPage() {
  if (!panelStatusStagingEnabled()) notFound()
  const session = await requireAuth('admin')
  const principal = await resolveLiveAdminPrincipal(prisma, Number(session.user.id))
  if (!canReadPanelStatus(session, principal)) redirect('/admin')
  const model = await readPanelStatus()
  return <PanelStatusView model={model} />
}
