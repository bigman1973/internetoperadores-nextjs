import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { verificarPermisoServer } from '@/lib/permisos'
import { requireFacturaAccess, readBoundedJsonB2, jsonPrivado } from './invoice-quality-db'
import { assertPrototypeStaging, PrototypeStagingError } from './prototype-staging'
import { m9Scope, scanM9, readM9View, readM9ViewTx } from './m9-db'
import { M9Error } from './m9-graph'
import { prepareM9Export } from './m9-core'

export function m9Failure(error: unknown) {
  if (error instanceof M9Error) return jsonPrivado({ error: error.message }, error.status)
  if (error instanceof PrototypeStagingError) return jsonPrivado({ error: 'M9 solo está disponible en staging financiero aislado.' }, 404)
  const code = error && typeof error === 'object' ? (error as { code?: string; meta?: { code?: string } }).code : null
  if (code === 'P2010' && (error as { meta?: { code?: string } }).meta?.code === '42P01') return jsonPrivado({ error: 'Falta preparar la caché M9 en staging. No se ha tocado producción ni los documentos.' }, 503)
  return jsonPrivado({ error: 'No se pudo completar la lectura M9. No se ha contabilizado ni confirmado ningún pago.' }, 500)
}
async function body(req: NextRequest) {
  if (req.headers.get('origin') !== req.nextUrl.origin) throw new M9Error('Origen de la solicitud no válido.', 403)
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new M9Error('Se requiere contenido JSON.', 415)
  const parsed = await readBoundedJsonB2(req)
  if (parsed.status) throw new M9Error(parsed.status === 413 ? 'Solicitud demasiado grande.' : 'Solicitud JSON no válida.', parsed.status)
  if (!parsed.body || typeof parsed.body !== 'object' || Array.isArray(parsed.body)) throw new M9Error('Solicitud no válida.')
  return parsed.body as Record<string, unknown>
}
export async function m9GET(req: NextRequest) {
  try {
    await assertPrototypeStaging()
    const access = await requireFacturaAccess(false); if ('error' in access) return access.error
    const { empresa, mes } = m9Scope(req.nextUrl.searchParams.get('empresa'), req.nextUrl.searchParams.get('mes'))
    const cuentaId = req.nextUrl.searchParams.get('cuentaId')
    if (cuentaId !== null && !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(cuentaId)) throw new M9Error('Cuenta bancaria no válida.')
    return jsonPrivado(await readM9View(empresa, mes, access.userId, cuentaId))
  } catch (error) { return m9Failure(error) }
}
export async function m9POST(req: NextRequest) {
  try {
    await assertPrototypeStaging()
    const access = await requireFacturaAccess(true); if ('error' in access) return access.error
    const raw = await body(req)
    if (raw.accion !== 'LEER' || Object.keys(raw).some(key => !['accion', 'empresa', 'mes', 'cursor', 'inventario'].includes(key))) throw new M9Error('M9 solo permite leer la carpeta indicada; no activa el buzón.')
    const { empresa, mes } = m9Scope(raw.empresa, raw.mes)
    const cursor = raw.cursor ?? 0
    if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0 || cursor > 2000) throw new M9Error('Cursor no válido.')
    const inventario = raw.inventario == null ? null : typeof raw.inventario === 'string' && /^[a-f0-9]{64}$/.test(raw.inventario) ? raw.inventario : undefined
    if (inventario === undefined) throw new M9Error('Inventario no válido.')
    return jsonPrivado(await scanM9(empresa, mes, cursor, inventario, access.userId))
  } catch (error) { return m9Failure(error) }
}
export async function m9ExportPOST(req: NextRequest) {
  try {
    await assertPrototypeStaging()
    // Existing global registry requires V + E + X for this export POST; preserve that contract.
    const access = await requireFacturaAccess(true); if ('error' in access) return access.error
    const permission = await verificarPermisoServer(access.userId, 'admin.finanzas.facturas', access.session.user.role)
    if (!permission.lectura || !permission.exportar) throw new M9Error('No tienes permiso de exportación de facturas.', 403)
    const raw = await body(req)
    if (!['PREVIEW', 'DESCARGAR'].includes(String(raw.accion)) || Object.keys(raw).some(key => !['accion', 'empresa', 'mes', 'cuentas', 'hash', 'confirmacion'].includes(key))) throw new M9Error('Acción de exportación no válida.')
    const { empresa, mes } = m9Scope(raw.empresa, raw.mes)
    if (!raw.cuentas || typeof raw.cuentas !== 'object' || Array.isArray(raw.cuentas)) throw new M9Error('Revisa las tres cuentas contables antes de exportar.')
    const accounts = raw.cuentas as Record<string, unknown>
    if (Object.keys(accounts).length !== 3 || ['proveedores', 'compras', 'iva'].some(key => typeof accounts[key] !== 'string' || !/^\d{3,12}$/.test(accounts[key] as string))) throw new M9Error('Las cuentas deben contener de 3 a 12 dígitos, sin valores por defecto.')
    const cuentas = accounts as { proveedores: string; compras: string; iva: string }
    const preview = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      const view = await readM9ViewTx(tx, empresa, mes, access.userId, 'exportar')
      return prepareM9Export(view, cuentas)
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
    if (raw.accion === 'PREVIEW') return jsonPrivado(preview)
    if (raw.confirmacion !== true) throw new M9Error('Revisa la vista previa y marca la confirmación antes de descargar.')
    if (typeof raw.hash !== 'string' || raw.hash !== preview.hash) throw new M9Error('Los documentos o las cuentas han cambiado. Repite la vista previa.', 409)
    if (!preview.listo) throw new M9Error('El borrador tiene incidencias; revísalas antes de descargar.', 409)
    return new NextResponse(preview.csv, { headers: {
      'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="M9_A3_BORRADOR_${empresa}_${mes}.csv"`,
      'X-M9-Review-Hash': preview.hash,
    } })
  } catch (error) { return m9Failure(error) }
}
