import { esRevisor } from '@/lib/area5/core'
import { isArea4Owner, type Area4Principal } from './policy'

/** Identity is read from usuarios_admin; no token email or environment additions. */
export function area4CanManagePayroll(principal: Area4Principal & { email?: string | null }, isImpersonating = false): boolean {
  if (!principal.activo || isImpersonating) return false
  if (isArea4Owner(principal)) return true
  return principal.rol === 'GERENTE' && esRevisor(principal.email, '')
}

/** HR list/detail are projected by Area 5. Salary-bearing surfaces remain closed. */
export function area4PayrollSurface(path: string): boolean {
  return path === '/admin/empleados/nominas' || path === '/admin/empleados/escenarios-salariales'
    || path.startsWith('/api/admin/nominas/')
    || path === '/api/admin/finanzas/nominas' || path.startsWith('/api/admin/finanzas/nominas/')
    || path === '/api/admin/finanzas/nominas-propuestas'
    || /^\/api\/admin\/empleados\/(?:condiciones-salariales|escenarios-salariales|simulacion-salarial)(?:\/|$)/.test(path)
    || path === '/api/admin/empleados/organigrama/informe'
    || /^\/api\/admin\/empleados\/[^/]+\/documentos(?:\/|$)/.test(path)
}

export function area4OwnPayrollDownload(path: string, method: string): string | null {
  const match = /^\/api\/admin\/nominas\/download\/([A-Za-z0-9!_.~-]{4,220})$/.exec(path)
  return match && ['GET', 'HEAD'].includes(method) ? match[1] : null
}

type OwnDocumentDatabase = {
  empleado: { findFirst: (args: any) => Promise<{ id: string } | null> }
  nominaDocumento: { findUnique: (args: any) => Promise<{ nomina: { empleadoId: string } } | null> }
  nomina: { findFirst: (args: any) => Promise<{ empleadoId: string } | null> }
}
/** The legacy download route is also used by the own portal. Never grant its parent. */
export async function area4CanReadOwnPayrollDocument(db: OwnDocumentDatabase, email: string | null | undefined, fileId: string): Promise<boolean> {
  if (!email || !/^[A-Za-z0-9!_.~-]{4,220}$/.test(fileId)) return false
  const own = await db.empleado.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
  if (!own) return false
  const document = await db.nominaDocumento.findUnique({ where: { driveItemId: fileId }, select: { nomina: { select: { empleadoId: true } } } })
  const legacy = document ? null : await db.nomina.findFirst({ where: { archivoUrl: `/api/admin/nominas/download/${encodeURIComponent(fileId)}` }, select: { empleadoId: true } })
  return (document?.nomina.empleadoId ?? legacy?.empleadoId) === own.id
}
