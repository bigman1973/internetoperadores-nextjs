import { getAccessToken } from '@/lib/finanzas/microsoft-graph'
import { descargarGraphPrivadoAcotado } from '@/lib/finanzas/descarga-privada-graph'
import { PDFDocument } from 'pdf-lib'
import {
  ReportsError, REPORTS_STAGE_ROOT, MAX_REPORT_BYTES, assertReportsStage, reportAccount, hashReport,
  validatePdfHeader, reportIdentity, reportStorageName, checkedManifest, publicManifest,
  type ReportUpload, type ReportManifest, type ArchivedReport,
} from './core'

type Item = {id: string; name: string; size?: number; folder?: object; file?: object; parentReference?: {id?: string; driveId?: string}}
export type ArchiveTransport = {
  request: (path: string, init?: RequestInit) => Promise<Response>
  download: (itemId: string, maxBytes: number) => Promise<Buffer>
  driveId: string; siteId: string
}
type ArchiveGuard = () => Promise<{id: number}>
const graphId = (value: string) => {
  if (!/^[A-Za-z0-9!_.~,-]{1,220}$/.test(value)) throw new ReportsError('Identificador de OneDrive no válido.', 502)
  return encodeURIComponent(value)
}
const graphName = (value: string) => {
  if (!value || value.length > 220 || /[\/\\\u0000-\u001f\u007f]/.test(value) || value.includes('..')) throw new ReportsError('Nombre de archivo no válido.', 502)
  return encodeURIComponent(value)
}
async function limitedJson(response: Response, maxBytes = 256 * 1024): Promise<any> {
  if (!response.ok) throw new ReportsError(response.status === 403 ? 'OneDrive no permite acceder al archivo de informes.' : 'OneDrive no pudo completar la operación. Inténtalo de nuevo.', [409, 412].includes(response.status) ? 409 : 502)
  if (!response.body) throw new ReportsError('OneDrive no confirmó la operación.', 502)
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > maxBytes) { await reader.cancel(); throw new ReportsError('La respuesta de OneDrive supera el límite permitido.', 502) }; chunks.push(part.value) }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) } catch { throw new ReportsError('OneDrive devolvió datos no válidos.', 502) }
}
export async function validateArchivedPdf(bytes: Buffer, name: string, mime: string) {
  validatePdfHeader(bytes, name, mime)
  try {
    const pdf = await PDFDocument.load(bytes, {updateMetadata: false})
    if (pdf.getPageCount() < 1 || pdf.getPageCount() > 300) throw new Error('pages')
    for (const [, object] of pdf.context.enumerateIndirectObjects()) {
      if (/\/(?:JavaScript|JS|Launch|EmbeddedFiles|RichMedia|SubmitForm|ImportData)\b/.test(object.toString())) throw new Error('active-content')
    }
    // Uploaded files are retained verbatim, not rewritten or claimed to be sanitised.
  } catch { throw new ReportsError('No se puede archivar este PDF. No debe estar dañado, protegido con contraseña ni contener acciones activas o archivos incrustados.') }
}
function liveTransport(guard: ArchiveGuard): ArchiveTransport {
  assertReportsStage()
  let isolated = false
  try { const db = new URL(process.env.DATABASE_URL || ''); isolated = db.username === 'io_staging_finanzas' && db.pathname === '/io_staging_finanzas' } catch { /* no credential diagnostics */ }
  if (process.env.FINANCE_STAGING_SANDBOX !== '1' || !isolated) throw new ReportsError('El archivo de OneDrive sólo se utiliza desde el entorno aislado de staging.', 503)
  const driveId = process.env.SHAREPOINT_DRIVE_ID?.trim() || process.env.DRIVE_ID?.trim() || ''
  const siteId = process.env.SHAREPOINT_SITE_ID?.trim() || ''
  if (!driveId || !siteId || (process.env.SHAREPOINT_DRIVE_ID && process.env.DRIVE_ID && process.env.SHAREPOINT_DRIVE_ID.trim() !== process.env.DRIVE_ID.trim())) throw new ReportsError('El archivo de OneDrive no está disponible con la configuración actual.', 503)
  graphId(driveId); graphId(siteId)
  return {
    driveId, siteId,
    async request(path, init = {}) {
      await guard(); assertReportsStage()
      const url = new URL('https://graph.microsoft.com/v1.0' + path)
      if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/') || url.username || url.password || url.hash) throw new ReportsError('Ruta de OneDrive no válida.', 502)
      const token = await getAccessToken(); await guard(); assertReportsStage()
      return fetch(url, {...init, headers: {...init.headers, Authorization: `Bearer ${token}`}, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000)})
    },
    async download(itemId, maxBytes) { await guard(); assertReportsStage(); return descargarGraphPrivadoAcotado(driveId, itemId, maxBytes) },
  }
}
/** Each call has its own live principal and fixed namespace; no public links or shared drives are discovered. */
export function createReportArchive(guard: ArchiveGuard, injected?: ArchiveTransport) {
  const transport = () => injected ?? liveTransport(guard)
  async function context(cuentaValue: string, create = false) {
    const cuenta = reportAccount(cuentaValue), t = transport()
    await guard()
    const drive = graphId(t.driveId), site = graphId(t.siteId)
    const association = await limitedJson(await t.request(`/sites/${site}/drives/${drive}?$select=id,parentReference`))
    if (association.id !== t.driveId || (association.parentReference?.siteId && association.parentReference.siteId !== t.siteId)) throw new ReportsError('OneDrive no corresponde a la biblioteca configurada.', 502)
    let parent: string | null = null
    for (const segment of [...REPORTS_STAGE_ROOT.split('/'), cuenta]) {
      const path = parent ? `/drives/${drive}/items/${graphId(parent)}:/${graphName(segment)}` : `/drives/${drive}/root:/${graphName(segment)}`
      const response = await t.request(path + '?$select=id,name,folder,file,parentReference')
      if (response.status === 404 && parent === null) throw new ReportsError('El espacio privado de pruebas de OneDrive no está disponible.', 503)
      if (response.status === 404 && !create) return {cuenta, t, parent: null, drive}
      let item: Item
      if (response.status === 404) {
        const created = await t.request(parent ? `/drives/${drive}/items/${graphId(parent)}/children` : `/drives/${drive}/root/children`, {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({name: segment, folder: {}, '@microsoft.graph.conflictBehavior': 'fail'}),
        })
        item = await limitedJson(created.status === 409 ? await t.request(path + '?$select=id,name,folder,file,parentReference') : created)
      } else item = await limitedJson(response)
      if (!item.folder || item.file || item.name !== segment || !item.id || (parent && item.parentReference?.id !== parent) || (item.parentReference?.driveId && item.parentReference.driveId !== t.driveId)) throw new ReportsError('La carpeta de informes no se puede verificar.', 502)
      graphId(item.id); parent = item.id
    }
    return {cuenta, t, parent, drive}
  }
  type Context = Awaited<ReturnType<typeof context>>
  async function children(c: Context): Promise<Item[]> {
    if (!c.parent) return []
    const base = `/drives/${c.drive}/items/${graphId(c.parent)}/children`
    let path: string | null = base + '?$select=id,name,file,folder,size,parentReference&$top=200'
    const items: Item[] = [], seen = new Set<string>(), pages = new Set<string>()
    while (path) {
      if (pages.has(path) || pages.size >= 26) throw new ReportsError('El histórico es demasiado grande. No se devuelve una lista incompleta.', 409)
      pages.add(path)
      const page = await limitedJson(await c.t.request(path))
      if (!Array.isArray(page.value)) throw new ReportsError('OneDrive devolvió una lista no válida.', 502)
      for (const item of page.value as Item[]) {
        if (!item.id || !item.name || seen.has(item.id) || item.parentReference?.id !== c.parent || (item.parentReference.driveId && item.parentReference.driveId !== c.t.driveId)) throw new ReportsError('No se puede verificar el histórico completo.', 502)
        graphId(item.id); seen.add(item.id); items.push(item)
      }
      if (items.length > 5000) throw new ReportsError('El histórico es demasiado grande. No se devuelve una lista incompleta.', 409)
      const next = page['@odata.nextLink']
      path = null
      if (next !== undefined) {
        let url: URL; try { url = new URL(next) } catch { throw new ReportsError('Paginación de OneDrive no válida.', 502) }
        if (url.origin !== 'https://graph.microsoft.com' || url.username || url.password || url.hash || url.pathname !== '/v1.0' + base) throw new ReportsError('Paginación de OneDrive fuera del histórico.', 502)
        path = url.pathname.slice('/v1.0'.length) + url.search
      }
    }
    return items
  }
  function manifestFiles(c: Context, items: Item[]) {
    return items.filter(item => item.file && item.name.startsWith(c.cuenta + '_') && /_v\d{1,3}_[a-f0-9]{32}\.json$/.test(item.name))
      .sort((a, b) => {
        const dateA = a.name.slice(c.cuenta.length + 1, c.cuenta.length + 11), dateB = b.name.slice(c.cuenta.length + 1, c.cuenta.length + 11)
        const stemA = a.name.replace(/_v\d+_[a-f0-9]{32}\.json$/, ''), stemB = b.name.replace(/_v\d+_[a-f0-9]{32}\.json$/, '')
        return dateB.localeCompare(dateA) || stemA.localeCompare(stemB) || Number(b.name.match(/_v(\d+)_/)?.[1]) - Number(a.name.match(/_v(\d+)_/)?.[1]) || a.name.localeCompare(b.name)
      })
  }
  async function readManifest(c: Context, item: Item, items: Item[], id?: string) {
    if (!Number.isSafeInteger(item.size) || item.size! < 1 || item.size! > 32 * 1024) throw new ReportsError('Metadatos del histórico fuera de límite.', 502)
    const bytes = await c.t.download(item.id, 32 * 1024)
    let value: unknown; try { value = JSON.parse(bytes.toString('utf8')) } catch { throw new ReportsError('Metadatos del histórico no válidos.', 502) }
    const m = checkedManifest(value, c.cuenta, id)
    if (item.name !== m.nombreArchivo.replace(/\.pdf$/, '.json')) throw new ReportsError('Nombre del informe no verificable.', 409)
    const pdf = items.find(p => p.id === m.itemId)
    if (!pdf?.file || pdf.name !== m.nombreArchivo || pdf.size !== m.size || pdf.parentReference?.id !== c.parent) throw new ReportsError('El PDF archivado no está disponible o ha cambiado.', 409)
    return m
  }
  async function rawDownload(c: Context, m: ReportManifest) {
    const bytes = await c.t.download(m.itemId, MAX_REPORT_BYTES)
    if (bytes.length !== m.size || hashReport(bytes) !== m.sha256) throw new ReportsError('El archivo de OneDrive ha cambiado. No se descarga una versión distinta.', 409)
    validatePdfHeader(bytes, m.nombreArchivo, 'application/pdf')
    return bytes
  }
  async function putImmutable(c: Context, name: string, bytes: Buffer, mime: string): Promise<Item> {
    const path = `/drives/${c.drive}/items/${graphId(c.parent!)}:/${graphName(name)}`
    const existing = await c.t.request(path + '?$select=id,name,file,size,parentReference')
    let item: Item
    if (existing.status === 404) {
      const upload = await c.t.request(path + ':/content?%40microsoft.graph.conflictBehavior=fail', {
        method: 'PUT', headers: {'Content-Type': mime, 'Content-Length': String(bytes.length), 'If-None-Match': '*'}, body: new Uint8Array(bytes).buffer,
      })
      item = await limitedJson([409, 412].includes(upload.status) ? await c.t.request(path + '?$select=id,name,file,size,parentReference') : upload)
    } else item = await limitedJson(existing)
    if (!item.file || item.name !== name || item.parentReference?.id !== c.parent || item.size !== bytes.length || (item.parentReference.driveId && item.parentReference.driveId !== c.t.driveId)) throw new ReportsError('Ya existe otra versión con esos datos. Usa una versión nueva.', 409)
    const downloaded = await c.t.download(item.id, Math.max(bytes.length, 32 * 1024))
    if (hashReport(downloaded) !== hashReport(bytes)) throw new ReportsError('Ya existe un PDF distinto con esa fecha, tipo, título y versión. Usa una versión nueva.', 409)
    return item
  }
  return {
    async list(cuenta: string, limit = 20, offset = 0): Promise<{items: ArchivedReport[]; hasMore: boolean}> {
      const c = await context(cuenta), items = await children(c), files = manifestFiles(c, items)
      const selected = files.slice(offset, offset + limit)
      // Bounded parallelism: a large archive never downloads all PDF originals just to list a page.
      const result: ArchivedReport[] = []
      for (let i = 0; i < selected.length; i += 4) result.push(...await Promise.all(selected.slice(i, i + 4).map(async file => publicManifest(await readManifest(c, file, items)))))
      await guard()
      return {items: result, hasMore: files.length > offset + limit}
    },
    async original(cuenta: string, id: string) {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new ReportsError('Informe no válido.')
      const c = await context(cuenta), items = await children(c), files = manifestFiles(c, items).filter(f => f.name.endsWith('_' + id + '.json'))
      if (!files.length) throw new ReportsError('Informe no encontrado en esta gran cuenta.', 404)
      if (files.length !== 1) throw new ReportsError('El identificador del informe no es único.', 409)
      const m = await readManifest(c, files[0], items, id), bytes = await rawDownload(c, m)
      await guard()
      return {item: publicManifest(m), bytes}
    },
    async upload(cuenta: string, fields: ReportUpload, bytes: Buffer): Promise<ArchivedReport> {
      await validateArchivedPdf(bytes, 'informe.pdf', 'application/pdf')
      const actor = await guard(), c = await context(cuenta, true), items = await children(c)
      const id = reportIdentity(cuenta, fields), name = reportStorageName(cuenta, fields), hash = hashReport(bytes)
      const matches = manifestFiles(c, items).filter(f => f.name.endsWith('_' + id + '.json'))
      if (matches.length > 1) throw new ReportsError('La versión archivada no es única.', 409)
      if (matches.length) {
        const m = await readManifest(c, matches[0], items, id)
        if (m.sha256 !== hash || m.size !== bytes.length) throw new ReportsError('Ya existe un PDF distinto con esos datos. Usa una versión nueva.', 409)
        await rawDownload(c, m); await guard(); return publicManifest(m)
      }
      const pdf = await putImmutable(c, name, bytes, 'application/pdf')
      const m: ReportManifest = {schema: 1, cuenta, id, titulo: fields.titulo, fecha: fields.fecha, tipo: fields.tipo, version: fields.version, nombreArchivo: name, size: bytes.length, createdAt: new Date().toISOString(), sha256: hash, itemId: pdf.id, actorId: actor.id}
      // A completed PDF is visible only when its immutable manifest also exists.
      // Interrupted requests retry the same identity; no old version is overwritten.
      const metadataName = name.replace(/\.pdf$/, '.json')
      const existingMetadata = await c.t.request(`/drives/${c.drive}/items/${graphId(c.parent!)}:/${graphName(metadataName)}?$select=id,name,file,size,parentReference`)
      if (existingMetadata.status !== 404) {
        const meta = await limitedJson(existingMetadata), all = await children(c), saved = await readManifest(c, meta, all, id)
        if (saved.sha256 !== hash) throw new ReportsError('Esta versión ya contiene otro archivo.', 409)
        await rawDownload(c, saved); await guard(); return publicManifest(saved)
      }
      try { await putImmutable(c, metadataName, Buffer.from(JSON.stringify(m)), 'application/json') }
      catch (error) {
        // Concurrent identical upload: accept the winner only after checking the whole pair.
        const all = await children(c), file = manifestFiles(c, all).find(f => f.name === metadataName)
        if (!file) throw error
        const saved = await readManifest(c, file, all, id)
        if (saved.sha256 !== hash) throw error
        await rawDownload(c, saved); await guard(); return publicManifest(saved)
      }
      await guard(); return publicManifest(m)
    },
  }
}
