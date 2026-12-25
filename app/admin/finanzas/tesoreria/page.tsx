import { redirect } from 'next/navigation'
import { requireTreasuryAccess } from '@/lib/tesoreria/access'
import TesoreriaClient from '@/components/admin/tesoreria/TesoreriaAccessClient'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Tesorería · Internet Operadores' }

export default async function TesoreriaPage() {
  const access = await requireTreasuryAccess()
  if (!access.ok) redirect(access.response.status === 401 ? '/login' : '/admin')
  return <TesoreriaClient />
}
