import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { assertFinanceRuntimeReady } from './finance-runtime-safety'
import { requireB4ActorAccess } from './reconciliation-auth'
import { confirmingArchiveDestination, putConfirmingOriginal } from './confirming-attachment-graph'
import { attachmentFail as fail, type AttachmentPorts, type ConfirmingAttachmentSuccess } from './confirming-attachment'
type Row = { actorId: number; id: string; filename: string; fileSha256: string; bundleHash: string; estado: string; itemId: string | null; driveId: string; catalogId: string }
const txOptions = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
function result(rows: readonly Row[], replay: boolean): ConfirmingAttachmentSuccess {
  return { ok: true, estado: 'ARCHIVADO_PENDIENTE_VALIDAR_LIQUIDACION', noMonetario: true, bankLinkRequired: false, idempotente: replay, archivos: rows.map(r => ({ id: r.catalogId, filename: r.filename, fileSha256: r.fileSha256, driveId: r.driveId, oneDriveItemId: r.itemId! })) }
}
const selection = Prisma.sql`actor_id AS "actorId",id::text AS id,nombre_original AS filename,hash_binario AS "fileSha256",bundle_hash AS "bundleHash",estado,onedrive_item_id AS "itemId",drive_id AS "driveId",catalogo_id AS "catalogId"`
export const confirmingAttachmentPorts: AttachmentPorts = {
  async authorize(actorId) {
    await assertFinanceRuntimeReady()
    const access = await requireB4ActorAccess(actorId, 'escritura')
    if ('response' in access) fail(access.response.status, 'ACTOR_NO_AUTORIZADO', 'El actor ya no dispone de permiso documental')
  },
  destination: confirmingArchiveDestination,
  put: putConfirmingOriginal,
  async claim(actorId, input, destination) {
    return prisma.$transaction(async tx => {
      await assertFinanceRuntimeReady(tx)
      const access = await requireB4ActorAccess(actorId, 'escritura', tx)
      if ('response' in access) fail(access.response.status, 'ACTOR_NO_AUTORIZADO', 'Actor no autorizado')
      for (const f of input.files) await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`confirming-archive:${destination.namespace}:${destination.driveId}:${destination.folderId}:${f.filenameKey}`},0))::text AS locked LIMIT 1`)
      const rows = await tx.$queryRaw<Row[]>(Prisma.sql`SELECT ${selection} FROM confirming_adjuntos_documentales WHERE namespace=${destination.namespace} AND drive_id=${destination.driveId} AND carpeta_id=${destination.folderId} AND (nombre_key IN (${Prisma.join(input.files.map(f => f.filenameKey))}) OR hash_binario IN (${Prisma.join(input.files.map(f => f.fileSha256))})) ORDER BY nombre_key LIMIT 3 FOR UPDATE`)
      if (rows.length) {
        if (rows.length === input.files.length && rows.every(r => r.bundleHash === input.bundleHash && r.estado === 'ARCHIVADO' && !!r.itemId && input.files.some(f => f.originFilename === r.filename && f.fileSha256 === r.fileSha256))) return { ids: rows.map(r => r.id), replay: result(rows, true) }
        fail(409, 'RESERVA_DOCUMENTAL_EXISTENTE', 'El nombre o contenido ya tiene una reserva, incluso pendiente. Revisa el archivo existente; no se reintentará Graph')
      }
      const ids: string[] = []
      for (const f of input.files) {
        const id = randomUUID(); ids.push(id)
        await tx.$executeRaw(Prisma.sql`INSERT INTO confirming_adjuntos_documentales (id,namespace,site_id,drive_id,carpeta_id,ruta_carpeta,banco,fecha_indicada,nombre_original,nombre_key,mime_type,bytes,hash_binario,bundle_hash,actor_id,catalogo_id) VALUES (CAST(${id} AS uuid),${destination.namespace},${destination.siteId},${destination.driveId},${destination.folderId},${destination.path},${input.bank},CAST(${input.settlementDate} AS date),${f.originFilename},${f.filenameKey},${f.mimeType},${f.bytes.length},${f.fileSha256},${input.bundleHash},${actorId},${randomUUID()})`)
      }
      return { ids, replay: null }
    }, txOptions)
  },
  async complete(claim, input, destination, itemIds) {
    return prisma.$transaction(async tx => {
      await assertFinanceRuntimeReady(tx)
      const rows: Row[] = []
      for (let i = 0; i < input.files.length; i++) {
        const f = input.files[i]
        const current = await tx.$queryRaw<Row[]>(Prisma.sql`SELECT ${selection} FROM confirming_adjuntos_documentales WHERE id=CAST(${claim.ids[i]} AS uuid) AND estado='RESERVADO' AND bundle_hash=${input.bundleHash} AND drive_id=${destination.driveId} AND carpeta_id=${destination.folderId} LIMIT 1 FOR UPDATE`)
        if (current.length !== 1) fail(409, 'RESERVA_CAMBIADA', 'La reserva documental requiere revisión')
        const row = current[0]
        const access = await requireB4ActorAccess(row.actorId, 'escritura', tx)
        if ('response' in access) fail(access.response.status, 'ACTOR_NO_AUTORIZADO', 'Actor no autorizado')
        // Structural numeric/date fields are mandatory in the legacy inventory.
        // Zeros are NOT extracted costs or invoice amounts; classification excludes
        // the raw source from FACTURA_RECIBIDA economics. No B4/C9/C11 is created.
        await tx.facturaRecibida.create({ data: { id: row.catalogId, proveedor: input.bank, fecha: new Date(`${input.settlementDate || new Date().toISOString().slice(0,10)}T00:00:00Z`), base: 0, tipoIva: 0, importeIva: 0, total: 0, estado: 'PENDIENTE_REVISION', naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE', concepto: 'Original confirming archivado pendiente de validar liquidación; sin importes extraídos. Fecha de catálogo, no fecha de cobro.', archivoOneDrive: `${destination.path}/${f.originFilename}`, oneDriveRutaActual: `${destination.path}/${f.originFilename}`, oneDriveDriveId: destination.driveId, oneDriveItemId: itemIds[i], carpetaOrigen: destination.path, estadoCarpeta: 'CONFIRMING', ocrCompletado: false, deducibleIva: false } })
        const updated = await tx.$queryRaw<Row[]>(Prisma.sql`UPDATE confirming_adjuntos_documentales SET estado='ARCHIVADO',onedrive_item_id=${itemIds[i]},archivado_at=now() WHERE id=CAST(${row.id} AS uuid) AND estado='RESERVADO' RETURNING ${selection}`)
        rows.push(updated[0])
      }
      return result(rows, false)
    }, txOptions)
  },
}
