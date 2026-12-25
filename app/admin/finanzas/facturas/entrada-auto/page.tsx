import Link from 'next/link'
import { notFound } from 'next/navigation'
import M9InvoiceInbox from '@/components/admin/finanzas/M9InvoiceInbox'
import { assertPrototypeStaging } from '@/lib/finanzas/prototype-staging'
import { requireFacturaAccess } from '@/lib/finanzas/invoice-quality-db'
import { verificarPermisoServer } from '@/lib/permisos'

export const dynamic = 'force-dynamic'

export default async function M9InvoiceInboxPage() {
  try {
    await assertPrototypeStaging()
  } catch {
    notFound()
  }

  let access: Awaited<ReturnType<typeof requireFacturaAccess>>
  try {
    access = await requireFacturaAccess(false)
  } catch {
    return <NoAutorizado />
  }
  if (access.error) return <NoAutorizado />

  let canExport = false
  try {
    const role = (access.session.user as typeof access.session.user & { role?: string }).role
    const permisos = await verificarPermisoServer(access.userId, 'admin.finanzas.facturas', role)
    canExport = permisos.lectura === true && permisos.exportar === true
  } catch { /* Sin permiso de descarga si la comprobación falla. */ }

  return <M9InvoiceInbox canWrite={access.canWriteB2 === true} canExport={canExport} initialMes={new Date().toISOString().slice(0, 7)} />
}

function NoAutorizado() {
  return (
    <section className="mx-auto max-w-7xl space-y-4 p-6" aria-labelledby="m9-acceso">
      <h1 id="m9-acceso" className="text-2xl font-semibold text-gray-900">Entrada automática de facturas</h1>
      <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">No autorizado. No se han cargado datos de facturas.</p>
      <Link href="/admin/finanzas/facturas" className="text-sm text-blue-700 underline">Volver a facturas</Link>
    </section>
  )
}
