import { redirect } from 'next/navigation'
import { requireRenovacionesRead } from '@/lib/renovaciones/auth'
import RenovacionesPanel from '@/components/admin/renovaciones/RenovacionesPanel'
export const dynamic = 'force-dynamic'
export default async function RenovacionesPage() {
  const denied = await requireRenovacionesRead()
  if (denied) redirect(denied.status === 401 ? '/login' : '/admin')
  return <RenovacionesPanel />
}
