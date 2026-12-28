import { notFound } from 'next/navigation'
import { requireAdminAreaRead } from '@/lib/admin-area-auth'
import { m12DeploymentEnabled } from '@/lib/m12/policy'
import CustomerRecord from '@/components/admin/m12/CustomerRecord'
import ReportBridge from '@/components/admin/m12/ReportBridge'

export const dynamic = 'force-dynamic'

/** La primera respuesta sólo monta la pantalla; los bloques se leen por separado. */
export default async function CustomerRecordPage({ params }: { params: Promise<{ id: string }> }) {
  if (!m12DeploymentEnabled()) notFound()
  await requireAdminAreaRead('admin.clientes.ficha')
  const { id } = await params
  return <CustomerRecord id={id} reportActions={<ReportBridge />} />
}
