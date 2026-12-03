import { notFound } from 'next/navigation'
import DraxtonActuacionesPanel from '@/components/admin/DraxtonActuacionesPanel'
import { actuacionesAvailable } from '@/lib/draxton-actuaciones-store'

export const dynamic = 'force-dynamic'

export default async function ActuacionesFacturablesPage() {
  if (!(await actuacionesAvailable())) notFound()

  // La disponibilidad no concede acceso: el GET autenticado aplica los permisos.
  return <DraxtonActuacionesPanel />
}
