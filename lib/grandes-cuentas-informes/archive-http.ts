import { NextRequest, NextResponse } from 'next/server'
import { createReportArchive } from './archive'
import { requireReportsRequest, requireReportsAccount, reportsErrorResponse, reportsHeaders } from './auth'
import { MAX_REPORT_BYTES, ReportsError, reportAccount, reportPagination, uploadFields } from './core'

function historyQuery(req: NextRequest, writing = false) {
  const q = req.nextUrl.searchParams
  const allowed = writing ? ['modo', 'cuenta'] : ['modo', 'cuenta', 'limit', 'offset', 'informeId', 'download']
  if ([...q.keys()].some(k => !allowed.includes(k)) || allowed.some(k => q.getAll(k).length > 1) || q.get('modo') !== 'historico') throw new ReportsError('Opciones del histórico no válidas.')
  const cuenta = reportAccount(q.get('cuenta') || '')
  if (q.has('download') && q.get('download') !== '1') throw new ReportsError('Opción de descarga no válida.')
  if (q.has('informeId') && (q.has('limit') || q.has('offset')) || q.has('download') && !q.has('informeId')) throw new ReportsError('La descarga no admite filtros de listado.')
  return {cuenta, id: q.get('informeId'), download: q.has('download'), page: reportPagination(new URLSearchParams([...q.entries()].filter(([k]) => ['limit', 'offset'].includes(k))))}
}
function accountGuard(req: NextRequest, cuenta: string, actorId: number) {
  return async () => {
    const current = await requireReportsAccount(req, cuenta)
    if (current.id !== actorId) throw new ReportsError('La autorización del informe ha cambiado; vuelve a solicitarlo.', 403)
    return current
  }
}
/** Bound bytes before multipart parsing: Content-Length alone is not authority. */
export async function reportsMultipart(req: NextRequest): Promise<FormData> {
  const max = MAX_REPORT_BYTES + 128 * 1024
  const type = req.headers.get('content-type') || ''
  if (!/^multipart\/form-data;\s*boundary=/i.test(type)) throw new ReportsError('Selecciona un PDF y completa los datos del informe.')
  const length = req.headers.get('content-length')
  if (length && (!/^\d+$/.test(length) || Number(length) > max)) throw new ReportsError('El archivo supera el límite de 8 MB.', 413)
  const reader = req.body?.getReader()
  if (!reader) throw new ReportsError('Falta el PDF.')
  const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > max) { await reader.cancel(); throw new ReportsError('El archivo supera el límite de 8 MB.', 413) }; chunks.push(part.value) }
  } finally { reader.releaseLock() }
  try { return await new Response(new Uint8Array(Buffer.concat(chunks, size)).buffer, {headers: {'content-type': type}}).formData() }
  catch { throw new ReportsError('No se pudo leer el archivo adjunto.') }
}
/** One protected facade is reused by any large-account component; no new global permission surface. */
export async function reportHistoryGET(req: NextRequest) {
  try {
    const actor = await requireReportsRequest(req)
    const query = historyQuery(req)
    const guard = accountGuard(req, query.cuenta, actor.id)
    await guard()
    const archive = createReportArchive(guard)
    if (query.id) {
      const {item, bytes} = await archive.original(query.cuenta, query.id)
      return new NextResponse(new Uint8Array(bytes).buffer, {headers: {
        ...reportsHeaders, 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.length),
        'Content-Disposition': `${query.download ? 'attachment' : 'inline'}; filename="${item.nombreArchivo}"`,
        'Content-Security-Policy': "sandbox; default-src 'none'", 'X-Frame-Options': 'SAMEORIGIN',
      }})
    }
    if (req.nextUrl.searchParams.has('informeId')) throw new ReportsError('Informe no válido.')
    return NextResponse.json(await archive.list(query.cuenta, query.page.limit, query.page.offset), {headers: reportsHeaders})
  } catch (error) { return reportsErrorResponse(error) }
}
export async function reportHistoryPOST(req: NextRequest) {
  try {
    const actor = await requireReportsRequest(req)
    const query = historyQuery(req, true)
    const guard = accountGuard(req, query.cuenta, actor.id)
    await guard()
    const form = await reportsMultipart(req)
    const allowed = new Set(['titulo', 'fecha', 'tipo', 'version', 'requestId', 'file'])
    if ([...form.keys()].some(key => !allowed.has(key)) || [...allowed].some(key => form.getAll(key).length !== 1)) throw new ReportsError('Revisa los datos del informe; no se permiten campos duplicados.')
    const fields = uploadFields.parse(Object.fromEntries([...form.entries()].filter(([key]) => key !== 'file')))
    const file = form.get('file')
    if (!file || typeof file === 'string' || !/\.pdf$/i.test(file.name) || file.type !== 'application/pdf') throw new ReportsError('Selecciona un archivo PDF válido.')
    if (file.size > MAX_REPORT_BYTES) throw new ReportsError('El PDF supera el límite de 8 MB.', 413)
    const item = await createReportArchive(guard).upload(query.cuenta, fields, Buffer.from(await file.arrayBuffer()))
    return NextResponse.json({item}, {status: 201, headers: reportsHeaders})
  } catch (error) { return reportsErrorResponse(error) }
}
