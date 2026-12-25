import { createHash } from 'node:crypto'
import { getAccessToken, findSharePointSite, getSiteDrive } from './microsoft-graph'
import type { M9Company } from './m9-types'

export class M9Error extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
export const M9_MAX_BYTES = 8 * 1024 * 1024
const BASE = 'https://graph.microsoft.com/v1.0'
export function m9Root(empresa: M9Company, year: number) {
  if (!['io', 'vola'].includes(empresa) || !Number.isInteger(year) || year < 2020 || year > 2100) throw new M9Error('Empresa o año no válido.')
  const folder = empresa === 'io' ? '1. Facturas recibidas- Internet Operadores' : '2. Facturas recibidas- Vola'
  return `2. Contabilidad y finanzas/2. Facturas recibidas/${folder}/${year}`
}
export type M9File = { id: string; driveId: string; nombre: string; ruta: string; etag: string | null; size: number }
const enc = encodeURIComponent
function validateUrl(raw: string, pathname?: string): URL {
  let url: URL
  try { url = new URL(raw) } catch { throw new M9Error('Paginación documental inválida.', 502) }
  if (url.origin !== 'https://graph.microsoft.com' || !url.pathname.startsWith('/v1.0/') || url.username || url.password || url.hash || (pathname && url.pathname !== pathname)) throw new M9Error('Paginación documental fuera de ámbito.', 502)
  return url
}
async function jsonGet(token: string, raw: string, pathname?: string) {
  const url = validateUrl(raw, pathname)
  const response = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(25_000) })
  if (!response.ok) throw new M9Error(response.status === 404 ? 'No existe la carpeta de esta empresa y año; no se ha creado ni modificado ninguna carpeta.' : 'No se pudo leer la biblioteca de Microsoft con el acceso actual.', response.status === 404 ? 404 : 502)
  return response.json()
}
async function collection(token: string, initial: string) {
  const pathname = validateUrl(initial).pathname
  const seen = new Set<string>(); const out: any[] = []
  let next: string | null = initial
  while (next) {
    if (seen.has(next) || seen.size >= 50) throw new M9Error('Inventario incompleto: paginación excesiva o repetida.', 429)
    seen.add(next)
    const data = await jsonGet(token, next, pathname)
    if (!Array.isArray(data.value)) throw new M9Error('Inventario documental no válido.', 502)
    out.push(...data.value)
    if (out.length > 5000) throw new M9Error('Inventario demasiado grande; no se acepta una lectura parcial.', 429)
    next = data['@odata.nextLink'] == null ? null : validateUrl(data['@odata.nextLink'], pathname).toString()
  }
  return out
}
function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\\/\u0000-\u001f]/.test(value) && value !== '.' && value !== '..'
}
/** Uses the panel's existing credentials, and verifies the site/library relationship. No mutation transport exists. */
export async function inventoryM9(empresa: M9Company, year: number): Promise<{ files: M9File[]; inventario: string }> {
  const token = await getAccessToken()
  const { siteId } = await findSharePointSite()
  const driveId = await getSiteDrive(siteId)
  const site = await jsonGet(token, `${BASE}/sites/${enc(siteId)}`)
  let siteUrl: URL | null = null
  try { siteUrl = new URL(site.webUrl) } catch { /* fail closed */ }
  if (site.id !== siteId || !siteUrl || siteUrl.protocol !== 'https:' || !siteUrl.pathname.toLowerCase().split('/').includes('vola_finance')) throw new M9Error('El sitio no corresponde a vola_finance; no se amplía el acceso.', 403)
  const drive = await jsonGet(token, `${BASE}/sites/${enc(siteId)}/drives/${enc(driveId)}`)
  if (drive.id !== driveId || (drive.parentReference?.siteId && drive.parentReference.siteId !== siteId)) throw new M9Error('La biblioteca no pertenece al sitio del panel.', 403)
  const root = m9Root(empresa, year)
  const rootItem = await jsonGet(token, `${BASE}/drives/${enc(driveId)}/root:/${root.split('/').map(enc).join('/')}`)
  if (!rootItem.folder || typeof rootItem.id !== 'string') throw new M9Error('La raíz documental no es una carpeta.', 502)
  const queue = [{ id: rootItem.id, ruta: root, depth: 0 }]
  const seen = new Set<string>([rootItem.id]); const files: M9File[] = []
  for (let i = 0; i < queue.length; i++) {
    const folder = queue[i]
    const children = await collection(token, `${BASE}/drives/${enc(driveId)}/items/${enc(folder.id)}/children?$select=id,name,folder,file,size,eTag&$top=200`)
    for (const child of children) {
      if (typeof child.id !== 'string' || !validName(child.name) || seen.has(child.id)) throw new M9Error('Inventario con identidad o ruta no válida; no se acepta como completo.', 502)
      seen.add(child.id)
      const ruta = `${folder.ruta}/${child.name}`
      if (child.folder) {
        if (folder.depth >= 16 || queue.length >= 500) throw new M9Error('Inventario incompleto: se excedió el límite de carpetas.', 429)
        queue.push({ id: child.id, ruta, depth: folder.depth + 1 }); continue
      }
      if (!child.name.toLowerCase().endsWith('.pdf')) continue
      if (!Number.isSafeInteger(child.size) || child.size < 0) throw new M9Error('Tamaño del documento no válido.', 502)
      if (files.length >= 2000) throw new M9Error('Más de 2.000 PDF; no se acepta un inventario parcial.', 429)
      files.push({ id: child.id, driveId, nombre: child.name, ruta, etag: typeof child.eTag === 'string' ? child.eTag : null, size: child.size })
    }
  }
  files.sort((a, b) => a.ruta.localeCompare(b.ruta, 'es') || a.id.localeCompare(b.id))
  return { files, inventario: createHash('sha256').update(JSON.stringify(files)).digest('hex') }
}
/** Download URLs supplied by Graph receive no Microsoft bearer token. Bytes are bounded from the stream. */
export async function downloadM9(file: M9File): Promise<Buffer> {
  if (file.size > M9_MAX_BYTES) throw new M9Error('PDF superior a 8 MB: revisar manualmente, no se envía a servicios externos.', 413)
  const token = await getAccessToken()
  const path = `${BASE}/drives/${enc(file.driveId)}/items/${enc(file.id)}`
  const before = await jsonGet(token, `${path}?$select=id,name,eTag,size`)
  if (before.id !== file.id || before.name !== file.nombre || before.size !== file.size || (file.etag !== null && before.eTag !== file.etag)) throw new M9Error('El archivo ha cambiado; vuelve a leer la carpeta.', 409)
  let response = await fetch(`${path}/content`, { method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  if (response.status >= 300 && response.status < 400) {
    let url: URL
    try { url = new URL(response.headers.get('location') || '') } catch { throw new M9Error('Descarga documental no válida.', 502) }
    const host = url.hostname.toLowerCase()
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !(host.endsWith('.sharepoint.com') || host.endsWith('.sharepointonline.com') || host.endsWith('.1drv.com') || host.endsWith('.onedrive.com'))) throw new M9Error('Redirección documental no permitida.', 502)
    response = await fetch(url, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) })
  }
  if (!response.ok || !response.body) throw new M9Error('No se pudo descargar el PDF.', 502)
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break
      size += part.value.byteLength
      if (size > M9_MAX_BYTES) { await reader.cancel(); throw new M9Error('PDF superior al límite de lectura.', 413) }
      chunks.push(part.value)
    }
  } finally { reader.releaseLock() }
  const after = await jsonGet(token, `${path}?$select=id,eTag,size`)
  if (after.id !== file.id || after.size !== file.size || (file.etag !== null && after.eTag !== file.etag)) throw new M9Error('El PDF cambió durante la lectura; vuelve a leer la carpeta.', 409)
  return Buffer.concat(chunks, size)
}
