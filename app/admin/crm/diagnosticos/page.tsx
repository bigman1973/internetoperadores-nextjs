import { notFound, redirect } from 'next/navigation'
import DiagnosticsWorkspace from '@/components/admin/m17/DiagnosticsWorkspace'
import '@/components/admin/m17/m17.css'
import { m17Enabled } from '@/lib/m17/environment'
import { requireM17Access } from '@/lib/m17/access'
import { M17Error } from '@/lib/m17/http'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const metadata = { title: 'Diagnósticos · CRM', robots: { index: false, follow: false } }

export default async function DiagnosticsPage() {
  if (!m17Enabled()) notFound()
  let access: Awaited<ReturnType<typeof requireM17Access>>
  try {
    access = await requireM17Access(false, false, '/admin/crm/diagnosticos')
  } catch (error) {
    if (error instanceof M17Error && error.status === 404) notFound()
    if (error instanceof M17Error && error.status === 401) redirect('/login')
    if (error instanceof M17Error && error.status === 403) redirect('/admin')
    throw error
  }
  return <DiagnosticsWorkspace canWrite={access.canWrite} canReview={access.canReview} />
}
