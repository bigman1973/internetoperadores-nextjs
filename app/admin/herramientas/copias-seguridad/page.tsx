import { notFound, redirect } from 'next/navigation'
import { requireAuth } from '@/lib/middleware/auth'
import prisma from '@/lib/prisma'
import { resolveLiveAdminPrincipal } from '@/lib/area4/live-admin'
import { canReadM15, m15Enabled, m15RuntimeEnvironment } from '@/lib/m15/access'
import { readM15BackupStatus } from '@/lib/m15/server'
import BackupSecurityView from '@/components/admin/m15/BackupSecurityView'

export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function BackupSecurityPage() {
  if (!m15Enabled()) notFound()
  const session = await requireAuth('admin')
  const principal = await resolveLiveAdminPrincipal(prisma, Number(session.user.id))
  if (!canReadM15(session, principal)) redirect('/admin')
  return <BackupSecurityView model={await readM15BackupStatus()} environment={m15RuntimeEnvironment()!} />
}
