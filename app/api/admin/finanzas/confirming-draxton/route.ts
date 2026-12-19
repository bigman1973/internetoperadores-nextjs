import { NextRequest, NextResponse } from 'next/server'
import { privateJson, requireB4FinanceAccess, sameOrigin } from '@/lib/finanzas/reconciliation-auth'
import { ConfirmingSupportError, readConfirmingCandidates, readConfirmingCandidateFile, confirmSupport, revokeSupport } from '@/lib/finanzas/confirming-draxton-db'
import { attachConfirming, ConfirmingAttachmentError, MAX_CONFIRMING_ATTACHMENT_BODY } from '@/lib/finanzas/confirming-attachment'
import { HttpGuardError, readJsonLimited } from '@/lib/finanzas/sync-jobs/api-guards'
import { descargarGraphPrivadoAcotado } from '@/lib/finanzas/descarga-privada-graph'
export const dynamic = 'force-dynamic'
function errorResponse(error: unknown) {
  if (error instanceof ConfirmingSupportError || error instanceof ConfirmingAttachmentError || error instanceof HttpGuardError) return privateJson({ error: error.message, codigo: error.code }, error.status)
  if (['P2002', 'P2034'].includes(String((error as any)?.code))) return privateJson({ error: 'Conflicto concurrente; revisa la reserva sin repetir la subida', codigo: 'CONCURRENT_CONFLICT' }, 409)
  if (['STAGING_ISOLATION_REQUIRED', 'FINANCE_RUNTIME_NOT_APPROVED', 'FINANCE_RUNTIME_DATABASE_MISMATCH'].includes((error as Error)?.message)) return privateJson({ error: 'Runtime financiero aislado no verificado' }, 503)
  if (String((error as any)?.code) === 'P2010') return privateJson({ error: 'El archivo documental no está habilitado o requiere revisión de su reserva', codigo: 'ARCHIVE_LEDGER_NOT_READY' }, 503)
  return privateJson({ error: 'Operación no confirmada. Revisa la reserva y OneDrive antes de repetir', codigo: 'ARCHIVE_PENDING_REVIEW' }, 500)
}
export async function GET(req: NextRequest) {
  try {
    const access = await requireB4FinanceAccess('lectura'); if ('response' in access) return access.response
    const movimientoId = req.nextUrl.searchParams.get('movimientoId') || '', documentoId = req.nextUrl.searchParams.get('documentoId')
    if (documentoId) {
      const f = await readConfirmingCandidateFile(movimientoId, documentoId), bytes = await descargarGraphPrivadoAcotado(f.driveId, f.itemId, 12 * 1024 * 1024)
      const name = f.nombre.replace(/[\x00-\x1f\x7f"\\/]/g, ' ').slice(0, 180)
      return new NextResponse(new Uint8Array(bytes), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'X-Content-Type-Options': 'nosniff' } })
    }
    return privateJson(await readConfirmingCandidates(movimientoId))
  } catch (error) { return errorResponse(error) }
}
export async function POST(req: NextRequest) {
  try {
    const access = await requireB4FinanceAccess('escritura'); if ('response' in access) return access.response
    if (!sameOrigin(req)) return privateJson({ error: 'Origen no válido' }, 403)
    const archiveRequest = req.nextUrl.searchParams.get('accion') === 'adjuntar' && req.nextUrl.searchParams.size === 1
    const body = await readJsonLimited(req, archiveRequest ? MAX_CONFIRMING_ATTACHMENT_BODY : 16 * 1024) as any
    if (body?.action === 'adjuntar') {
      if (!archiveRequest) return privateJson({ error: 'La subida requiere la acción documental explícita' }, 400)
      if (Object.keys(body).some(k => !['action', 'bank', 'settlementDate', 'files'].includes(k)) || !Array.isArray(body.files) || body.files.length > 2) return privateJson({ error: 'Archivo documental sin movimientos ni destinos de navegador', codigo: 'CAMPOS_NO_ADMITIDOS' }, 400)
      const files = body.files.map((f: any) => {
        if (!f || Object.keys(f).some(k => !['originFilename', 'mimeType', 'bytesBase64'].includes(k)) || typeof f.bytesBase64 !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.bytesBase64)) throw new ConfirmingAttachmentError(400, 'BASE64_INVALIDO', 'Codificación original no válida')
        const bytes = Buffer.from(f.bytesBase64, 'base64')
        if (bytes.toString('base64') !== f.bytesBase64) throw new ConfirmingAttachmentError(400, 'BASE64_INVALIDO', 'Codificación original no canónica')
        return { originFilename: f.originFilename, mimeType: f.mimeType, bytes }
      })
      return privateJson(await attachConfirming(access.actor.id, { bank: body.bank, settlementDate: body.settlementDate, files }))
    }
    if (archiveRequest) return privateJson({ error: 'Acción documental no válida' }, 400)
    if (JSON.stringify(body).length > 16 * 1024) return privateJson({ error: 'JSON de soporte demasiado grande' }, 413)
    if (body?.action === 'confirmar') return privateJson(await confirmSupport(access.actor.id, body))
    if (body?.action === 'revocar') return privateJson(await revokeSupport(access.actor.id, body))
    return privateJson({ error: 'Acción no válida' }, 400)
  } catch (error) { return errorResponse(error) }
}
