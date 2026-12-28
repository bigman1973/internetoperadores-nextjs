import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { verificarPermisoServer } from '@/lib/permisos'
import { assertM9Runtime } from './m9-runtime'
import { assertFinanceRuntimeReady } from './finance-runtime-safety'
import { createM9View } from './m9-core'
import { parseM9InvoiceText, type M9Extracted } from './m9-extraction'
import { extractM9Pdf } from './m9-pdf'
import { inventoryM9, downloadM9, m9Root, M9Error, type M9File } from './m9-graph'
import type { M9Company, M9Document, M9View, M9Scan, M9Existing, M9Contract, M9Bank } from './m9-types'

type Tx = Prisma.TransactionClient
type CacheRow = { id: string; empresa: M9Company; driveId: string; itemId: string; nombre: string; ruta: string; etag: string | null; hash: string | null; resultado: unknown; actualizado: Date }
type ScanState = { inventario: string; completo: boolean; total: number; items: M9File[]; actualizado: Date }
export function m9Scope(empresa: unknown, mes: unknown): { empresa: M9Company; mes: string; year: number } {
  if ((empresa !== 'io' && empresa !== 'vola') || typeof mes !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes) || Number(mes.slice(0, 4)) > 2100) throw new M9Error('Selecciona una empresa y un mes válidos.')
  return { empresa, mes, year: Number(mes.slice(0, 4)) }
}
/** Revalidates the current actor and scope in the same financial snapshot. Never changes permissions. */
export async function m9ActorTx(tx: Tx, actorId: number, capability: 'lectura' | 'escritura' | 'exportar') {
  await assertM9Runtime(tx, capability === 'escritura' || capability === 'exportar')
  await assertFinanceRuntimeReady(tx)
  const actor = await tx.usuarioAdmin.findUnique({ where: { id: actorId }, select: { activo: true, rol: true, roles: true } })
  if (!actor?.activo) throw new M9Error('No autorizado.', 403)
  const grant = await verificarPermisoServer(actorId, 'admin.finanzas.facturas', actor.rol, tx)
  if (grant[capability] && grant.lectura) return
  // Preserve the existing B2 legacy read/write compatibility only, never extend export permission.
  const granular = await tx.permisoUsuario.count({ where: { usuarioId: actorId, OR: [{ lectura: true }, { escritura: true }] } })
  if (capability !== 'exportar' && granular === 0 && [actor.rol, ...(actor.roles || [])].includes('CONTABILIDAD')) return
  throw new M9Error('No tienes permiso para esta operación.', 403)
}
function resultOrReview(raw: unknown): M9Extracted {
  const row = raw as M9Extracted
  if (!row || typeof row !== 'object' || !Array.isArray(row.lineas) || !Array.isArray(row.incidencias)) return { ...parseM9InvoiceText(''), incidencias: ['Lectura anterior no verificable; vuelve a leer el documento.'] }
  for (const key of ['proveedor', 'nif', 'numero', 'fecha', 'vencimiento', 'moneda'] as const) if (row[key] !== null && typeof row[key] !== 'string') return { ...parseM9InvoiceText(''), incidencias: ['Lectura no verificable.'] }
  for (const key of ['base', 'iva', 'total'] as const) if (row[key] !== null && (typeof row[key] !== 'number' || !Number.isFinite(row[key]))) return { ...parseM9InvoiceText(''), incidencias: ['Importes no verificables.'] }
  return row
}
async function readRows(tx: Tx, empresa: M9Company, root: string): Promise<CacheRow[]> {
  const rows = await tx.$queryRaw<CacheRow[]>`SELECT id, empresa, drive_id AS "driveId", item_id AS "itemId", nombre, ruta, etag, hash, resultado, actualizado FROM m9_facturas_entrada WHERE empresa=${empresa} AND starts_with(ruta, ${root + '/'}) ORDER BY ruta, id LIMIT 2001`
  if (rows.length > 2000) throw new M9Error('Demasiados documentos para una lectura completa.', 429)
  return rows
}
function cacheDocument(row: CacheRow): M9Document {
  const resultado = resultOrReview(row.resultado)
  return { ...row, resultado, actualizado: new Date(row.actualizado).toISOString(), duplicadoDe: null, estado: resultado.incidencias.length ? 'REVISAR' : 'LEIDA' }
}
async function stateTx(tx: Tx, empresa: M9Company, year: number) {
  const rows = await tx.$queryRaw<ScanState[]>`SELECT inventario, completo, total, items, actualizado FROM m9_lecturas_estado WHERE empresa=${empresa} AND anio=${year} LIMIT 1`
  return rows[0] || null
}
function prefixCompany(path: string | null): M9Company | null {
  if (!path) return null
  if (path.startsWith('2. Contabilidad y finanzas/2. Facturas recibidas/1. Facturas recibidas- Internet Operadores/')) return 'io'
  if (path.startsWith('2. Contabilidad y finanzas/2. Facturas recibidas/2. Facturas recibidas- Vola/')) return 'vola'
  return null
}
/** Complete bounded, read-only snapshot. It never reads external ISP or writes any financial source. */
export async function readM9ViewTx(tx: Tx, empresa: M9Company, mes: string, actorId: number, capability: 'lectura' | 'exportar' = 'lectura', cuentaId: string | null = null): Promise<M9View> {
  await m9ActorTx(tx, actorId, capability)
  const year = Number(mes.slice(0, 4)); const state = await stateTx(tx, empresa, year)
  const root = m9Root(empresa, year)
  const cache = await readRows(tx, empresa, root)
  const manifest = new Map((Array.isArray(state?.items) ? state!.items : []).map(file => [`${file.driveId}:${file.id}`, file]))
  const documents = cache.filter(row => { const file = manifest.get(`${row.driveId}:${row.itemId}`); return file && row.ruta === file.ruta && row.etag === file.etag }).map(cacheDocument)
  const from = new Date(`${mes}-01T00:00:00Z`); from.setUTCMonth(from.getUTCMonth() - 3)
  const end = new Date(`${mes}-01T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1)
  const invoices = await tx.facturaRecibida.findMany({
    where: { fecha: { gte: from, lt: end }, naturalezaDocumento: 'FACTURA_RECIBIDA' }, take: 5001, orderBy: { id: 'asc' },
    select: { id: true, cif: true, numFactura: true, fecha: true, proveedor: true, total: true, oneDriveItemId: true, archivoOneDrive: true, oneDriveRutaActual: true, calidad: true, copiaDeId: true, conflictoIdentidad: true, duplicadoExterno: true, estado: true },
  })
  if (invoices.length > 5000) throw new M9Error('Demasiadas facturas; no se acepta una lectura parcial.', 429)
  const existentes: M9Existing[] = invoices.flatMap(row => {
    const company = prefixCompany(row.oneDriveRutaActual) || prefixCompany(row.archivoOneDrive)
    if (!company || company !== empresa) return []
    return [{ id: row.id, empresa: company, nif: row.cif, numero: row.numFactura, fecha: row.fecha.toISOString().slice(0, 10), proveedor: row.proveedor, total: row.total, itemId: row.oneDriveItemId, valida: row.calidad === 'VALIDA' && !row.copiaDeId && !row.conflictoIdentidad && !row.duplicadoExterno && row.estado !== 'RECHAZADA' }]
  })
  const imported = empresa === 'io' ? await tx.ispContratoArea1.findMany({ where: { activo: true, presenteEnUltimoFichero: true }, take: 5001, orderBy: { id: 'asc' }, select: { id: true, codigoContratoIsp: true, proveedor: true, descripcion: true, clienteNombreFichero: true, activo: true, periodicidad: true, asignacionCliente: true, cliente: { select: { nombre: true } } } }) : []
  if (imported.length > 5000) throw new M9Error('Demasiados contratos; no se acepta una lectura parcial.', 429)
  const contratos: M9Contract[] = imported.map(row => ({ id: row.id, codigo: row.codigoContratoIsp, proveedor: row.proveedor, descripcion: row.descripcion, cliente: row.cliente?.nombre || (row.asignacionCliente === 'UNICO' ? row.clienteNombreFichero : null), activo: row.activo, periodicidad: row.periodicidad }))
  // No company field exists: this account choice belongs ONLY to this read-only proposal.
  const actor = await tx.usuarioAdmin.findUnique({ where: { id: actorId }, select: { rol: true } })
  const bankPermission = await verificarPermisoServer(actorId, 'admin.finanzas.movimientos', actor?.rol || '', tx)
  if (cuentaId && !bankPermission.lectura) throw new M9Error('Sin permiso de lectura de movimientos bancarios.', 403)
  const accounts = bankPermission.lectura ? await tx.cuentaBancaria.findMany({ where: { activa: true }, select: { id: true, banco: true, alias: true }, orderBy: { id: 'asc' }, take: 501 }) : []
  if (accounts.length > 500) throw new M9Error('Demasiadas cuentas para una selección completa.', 429)
  if (cuentaId && !accounts.some(account => account.id === cuentaId)) throw new M9Error('Cuenta bancaria no disponible para esta vista.', 400)
  const bankFrom = new Date(`${mes}-01T00:00:00Z`); bankFrom.setUTCDate(bankFrom.getUTCDate() - 45)
  const bankEnd = new Date(end); bankEnd.setUTCDate(bankEnd.getUTCDate() + 45)
  const movements = cuentaId && bankPermission.lectura ? await tx.movimientoBancario.findMany({ where: { cuentaId, fechaOperacion: { gte: bankFrom, lt: bankEnd }, duplicadoDeId: null }, take: 5001, orderBy: { id: 'asc' }, select: { id: true, fechaOperacion: true, importe: true, concepto: true, tercero: true, referencia: true, facturaId: true, conciliado: true } }) : []
  if (movements.length > 5000) throw new M9Error('Demasiados movimientos; no se acepta una lectura parcial.', 429)
  const banco: M9Bank[] = movements.map(row => ({ id: row.id, empresa, fecha: row.fechaOperacion.toISOString().slice(0, 10), importe: row.importe, concepto: row.concepto, tercero: row.tercero, referencia: row.referencia, facturaId: row.facturaId, conciliado: row.conciliado }))
  const avisos: string[] = []
  let incompleto = !state?.completo || !Array.isArray(state?.items) || documents.length !== state?.total || new Date(state.actualizado).getTime() < Date.now() - 15 * 60 * 1000
  if (incompleto) avisos.push('La carpeta no tiene una lectura completa y reciente. Vuelve a leer; no se consideran definitivas las facturas que faltan.')
  const unknown = documents.filter(doc => !doc.resultado.fecha || !doc.resultado.proveedor).length
  if (unknown) { incompleto = true; avisos.push(`${unknown} PDF sin proveedor o fecha verificables; podrían cubrir una factura del mes. Revisión necesaria.`) }
  if (!cuentaId) avisos.push(bankPermission.lectura ? 'Elige una cuenta y comprueba que pertenece a esta empresa para ver propuestas de pago. No se guarda la elección ni se confirma ningún pago.' : 'No se muestran datos bancarios: falta permiso de lectura de movimientos.')
  else avisos.push('Banco consultado solo en la cuenta elegida para esta vista. Su empresa y cada coincidencia requieren revisión; no se guardan vínculos ni pagos.')
  if (empresa === 'vola') avisos.push('Los contratos ISP importados no se atribuyen a Vola. Sus contratos y clientes quedan por revisar.')
  if (invoices.some(row => !prefixCompany(row.oneDriveRutaActual) && !prefixCompany(row.archivoOneDrive))) avisos.push('Las facturas históricas sin una ruta de empresa verificable no se usan para cerrar faltantes ni duplicados entre empresas.')
  return { ...createM9View({ empresa, mes, documentos: documents, existentes, contratos, banco, incompleto, avisos, totalDocumentos: state?.total || 0 }), cuentasBanco: accounts.map(account => ({ id: account.id, label: account.alias || account.banco })), cuentaSeleccionadaId: cuentaId }
}
export async function readM9View(empresa: M9Company, mes: string, actorId: number, cuentaId: string | null = null) {
  await assertM9Runtime()
  return prisma.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; return readM9ViewTx(tx, empresa, mes, actorId, 'lectura', cuentaId) }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 })
}
async function saveState(empresa: M9Company, year: number, files: M9File[], inventario: string, complete: boolean, actorId: number) {
  await prisma.$transaction(async tx => {
    await m9ActorTx(tx, actorId, 'escritura')
    await tx.$executeRaw`INSERT INTO m9_lecturas_estado (empresa, anio, inventario, total, items, completo) VALUES (${empresa}, ${year}, ${inventario}, ${files.length}, ${JSON.stringify(files)}::jsonb, ${complete}) ON CONFLICT (empresa, anio) DO UPDATE SET inventario=EXCLUDED.inventario, total=EXCLUDED.total, items=EXCLUDED.items, completo=EXCLUDED.completo, actualizado=now()`
  })
}
/** Only M9 cache tables are written. No invoice, payment, ISP or Microsoft mutation is available here. */
export async function scanM9(empresa: M9Company, mes: string, cursor: number, expectedInventory: string | null, actorId: number): Promise<M9Scan> {
  await assertM9Runtime(undefined, true)
  await prisma.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; await m9ActorTx(tx, actorId, 'escritura') })
  const year = Number(mes.slice(0, 4))
  let files: M9File[], inventario: string
  if (cursor === 0) {
    const scan = await inventoryM9(empresa, year); files = scan.files; inventario = scan.inventario
    await saveState(empresa, year, files, inventario, false, actorId)
  } else {
    const state = await prisma.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; await m9ActorTx(tx, actorId, 'escritura'); return stateTx(tx, empresa, year) })
    if (!state || state.inventario !== expectedInventory || !Array.isArray(state.items) || new Date(state.actualizado).getTime() < Date.now() - 60 * 60 * 1000) throw new M9Error('El inventario cambió o caducó. Vuelve a leer desde el principio.', 409)
    files = state.items; inventario = state.inventario
  }
  if (cursor > files.length || (cursor > 0 && expectedInventory !== inventario)) throw new M9Error('La carpeta cambió durante la lectura. Vuelve a leer desde el principio.', 409)
  const cached = await prisma.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; await m9ActorTx(tx, actorId, 'escritura'); return readRows(tx, empresa, m9Root(empresa, year)) })
  const previousByItem = new Map(cached.map(row => [`${row.driveId}:${row.itemId}`, row]))
  let leidas = 0, reutilizadas = 0, errores = 0
  let stop = cursor
  while (stop < files.length && leidas + errores < 5) {
    const file = files[stop++]
    const previous = previousByItem.get(`${file.driveId}:${file.id}`)
    if (file.etag && previous?.etag === file.etag && previous.hash && previous.ruta === file.ruta) { reutilizadas++; continue }
    let hash: string | null = null; let resultado: M9Extracted
    try {
      const bytes = await downloadM9(file)
      hash = createHash('sha256').update(bytes).digest('hex')
      resultado = await extractM9Pdf(bytes)
      leidas++
    } catch (error) {
      if (error instanceof M9Error && error.status === 409) throw error
      resultado = { ...parseM9InvoiceText(''), incidencias: [error instanceof M9Error && error.status === 413 ? error.message : 'No se pudo leer este PDF. Revisión local necesaria; no se ha enviado a servicios externos.'] }
      errores++
    }
    await prisma.$transaction(async tx => {
      await m9ActorTx(tx, actorId, 'escritura')
      const state = await stateTx(tx, empresa, year)
      if (state?.inventario !== inventario) throw new M9Error('Otra lectura cambió el inventario. Vuelve a leer.', 409)
      await tx.$executeRaw`INSERT INTO m9_facturas_entrada (id, empresa, drive_id, item_id, nombre, ruta, etag, hash, resultado) VALUES (${randomUUID()}, ${empresa}, ${file.driveId}, ${file.id}, ${file.nombre}, ${file.ruta}, ${file.etag}, ${hash}, ${JSON.stringify(resultado)}::jsonb) ON CONFLICT (empresa, drive_id, item_id) DO UPDATE SET nombre=EXCLUDED.nombre, ruta=EXCLUDED.ruta, etag=EXCLUDED.etag, hash=EXCLUDED.hash, resultado=EXCLUDED.resultado, actualizado=now()`
    })
  }
  const next = stop < files.length ? stop : null
  if (next === null) {
    const finalInventory = await inventoryM9(empresa, year)
    if (finalInventory.inventario !== inventario) throw new M9Error('La carpeta cambió durante la lectura. Vuelve a leer: no se consideran definitivos los faltantes.', 409)
    await prisma.$transaction(async tx => {
      await m9ActorTx(tx, actorId, 'escritura')
      const state = await stateTx(tx, empresa, year)
      if (state?.inventario !== inventario) throw new M9Error('Otra lectura cambió el inventario. Vuelve a leer.', 409)
      const rows = await readRows(tx, empresa, m9Root(empresa, year))
      const complete = files.every(file => rows.some(row => row.driveId === file.driveId && row.itemId === file.id && row.etag === file.etag))
      await tx.$executeRaw`UPDATE m9_lecturas_estado SET completo=${complete}, actualizado=now() WHERE empresa=${empresa} AND anio=${year} AND inventario=${inventario}`
    })
  }
  return { leidas, reutilizadas, errores, cursor: next, total: files.length, incompleto: next !== null, inventario }
}
