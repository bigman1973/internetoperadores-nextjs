import { FACTURAS_BASE_PATH, CARPETAS, getAccessToken } from './microsoft-graph'
import { financeEnvironment } from './finance-environment'
import { descargarGraphPrivadoAcotado } from './descarga-privada-graph'
import { attachmentFail as fail, sha256, type ConfirmingBank, type ConfirmingFile, type AttachmentDestination } from './confirming-attachment'
const BASE = 'https://graph.microsoft.com/v1.0'
const component = (s: string) => { if (!s || /[\x00-\x20\x7f\\/%?#]/.test(s) || s === '.' || s === '..') fail(503, 'GRAPH_ID_INVALIDO', 'Identificador Graph no válido'); return encodeURIComponent(s) }
export function confirmingArchiveConfig(env: NodeJS.ProcessEnv = process.env) {
  const mode = financeEnvironment({ stagingSandbox: env.FINANCE_STAGING_SANDBOX, vercelEnvironment: env.VERCEL_ENV, productionEnabled: env.FINANCE_MODEL_PRODUCTION_ENABLED, automaticLinksDisabled: env.FINANCE_AUTOMATIC_LINKS_DISABLED, databaseUrl: env.DATABASE_URL })
  if (!mode) fail(503, 'FINANCE_RUNTIME_NOT_APPROVED', 'Runtime financiero no aprobado')
  const siteId = env.SHAREPOINT_SITE_ID?.trim(), primary = env.SHAREPOINT_DRIVE_ID?.trim(), alias = env.DRIVE_ID?.trim(), driveId = primary || alias
  if (!siteId || !driveId || (primary && alias && primary !== alias) || !env.MICROSOFT_GRAPH_TENANT_ID?.trim() || !env.MICROSOFT_GRAPH_CLIENT_ID?.trim() || !env.MICROSOFT_GRAPH_CLIENT_SECRET?.trim()) fail(503, 'GRAPH_PINS_REQUIRED', 'La biblioteca documental requiere pins Graph concordantes')
  component(siteId); component(driveId)
  return { siteId, driveId, namespace: mode, root: mode === 'staging' ? `STAGING_FINANZAS_NO_CONTABILIZAR/${CARPETAS.CONFIRMING_DRAXTON}` : `${FACTURAS_BASE_PATH}/${CARPETAS.CONFIRMING_DRAXTON}` } as const
}
async function request(route: string, init: RequestInit = {}) {
  const token = await getAccessToken()
  const r = await fetch(BASE + route, { ...init, redirect: 'error', cache: 'no-store', headers: { ...init.headers, Authorization: `Bearer ${token}` } })
  if (r.redirected || r.status >= 300 && r.status < 400) fail(502, 'GRAPH_REDIRECT', 'Graph devolvió una redirección inesperada')
  return r
}
async function metadata(route: string, missing = false) {
  const r = await request(route)
  if (r.status === 404 && missing) return null
  if (!r.ok) fail(r.status === 404 ? 404 : 502, 'GRAPH_METADATA', 'No se pudo verificar la biblioteca documental')
  return r.json()
}
function webUrl(value: unknown): URL {
  let url: URL; try { url = new URL(String(value)) } catch { fail(502, 'GRAPH_WEBURL', 'URL documental no válida') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(url.hostname) || /%(2f|5c|25|00)/i.test(String(value))) fail(502, 'GRAPH_WEBURL', 'URL documental fuera de SharePoint')
  return url
}
export async function confirmingArchiveDestination(bank: ConfirmingBank): Promise<AttachmentDestination> {
  const config = confirmingArchiveConfig()
  const site = await metadata(`/sites/${component(config.siteId)}`)
  const drive = await metadata(`/sites/${component(config.siteId)}/drives/${component(config.driveId)}`)
  if (site?.id !== config.siteId || drive?.id !== config.driveId || drive.parentReference?.siteId && drive.parentReference.siteId !== config.siteId) fail(502, 'GRAPH_PIN_MISMATCH', 'Graph no confirmó los pins de biblioteca')
  const siteUrl = webUrl(site.webUrl), libraryUrl = webUrl(drive.webUrl)
  if (libraryUrl.origin !== siteUrl.origin || !decodeURIComponent(libraryUrl.pathname).startsWith(`${decodeURIComponent(siteUrl.pathname).replace(/\/$/, '')}/`)) fail(502, 'GRAPH_SITE_MISMATCH', 'La biblioteca no pertenece al sitio fijado')
  const route = `/drives/${component(config.driveId)}`
  const root = await metadata(`${route}/root`)
  if (!root?.folder || root.file || !root.id || root.parentReference?.driveId !== config.driveId) fail(502, 'GRAPH_ROOT_MISMATCH', 'Raíz Graph no válida')
  component(root.id)
  const path = `${config.root}/${bank === 'BBVA' ? '1. Confirmings BBVA Draxton 2026' : '2. Confirmings Caixabank Draxton 2026'}`
  const parts = path.split('/'), seen = new Set<string>([root.id]); let parentId = root.id
  for (let i = 0; i < parts.length; i++) {
    const partial = parts.slice(0, i + 1).join('/'), parentPath = parts.slice(0, i).join('/')
    const folder = await metadata(`${route}/root:/${parts.slice(0, i + 1).map(encodeURIComponent).join('/')}`, true)
    if (!folder) fail(404, 'CONFIRMING_FOLDER_MISSING', 'No existe la carpeta documental aprobada; no se ha creado ninguna carpeta ni subido archivo')
    if (!folder.folder || folder.file || !folder.id || folder.name !== parts[i] || seen.has(folder.id) || folder.parentReference?.driveId !== config.driveId || folder.parentReference?.id !== parentId || folder.parentReference?.path !== `${route}/root:${parentPath ? '/' + parentPath : ''}` || folder.parentReference?.siteId && folder.parentReference.siteId !== config.siteId) fail(502, 'GRAPH_ANCESTRY_MISMATCH', 'La ascendencia documental no coincide')
    const actualUrl = webUrl(folder.webUrl)
    if (actualUrl.origin !== libraryUrl.origin || decodeURIComponent(actualUrl.pathname) !== `${decodeURIComponent(libraryUrl.pathname).replace(/\/$/, '')}/${partial}`) fail(502, 'GRAPH_PATH_MISMATCH', 'La ruta documental no coincide')
    component(folder.id); seen.add(folder.id); parentId = folder.id
  }
  const current = confirmingArchiveConfig()
  if (JSON.stringify(current) !== JSON.stringify(config)) fail(503, 'GRAPH_PINS_CHANGED', 'La configuración documental cambió durante la verificación')
  return { siteId: config.siteId, driveId: config.driveId, namespace: config.namespace, folderId: parentId, path }
}
export async function putConfirmingOriginal(file: ConfirmingFile, destination: AttachmentDestination, beforePut: () => Promise<void>): Promise<string> {
  const c = confirmingArchiveConfig()
  if (c.siteId !== destination.siteId || c.driveId !== destination.driveId || c.namespace !== destination.namespace || !destination.path.startsWith(c.root + '/')) fail(503, 'GRAPH_DESTINATION_MISMATCH', 'Destino documental no autorizado')
  const route = `/drives/${component(destination.driveId)}/items/${component(destination.folderId)}:/${encodeURIComponent(file.originFilename)}`
  if (await metadata(route, true)) fail(409, 'ARCHIVO_EXISTENTE', 'Ya existe ese nombre original en OneDrive; no se ha sobrescrito')
  await beforePut()
  // No retry and no DELETE on any error: the committed claim remains pending review.
  const response = await request(`${route}:/content`, { method: 'PUT', headers: { 'Content-Type': file.mimeType, 'Content-Length': String(file.bytes.length), 'If-None-Match': '*' }, body: Uint8Array.from(file.bytes) })
  if (response.status === 409 || response.status === 412) fail(409, 'ARCHIVO_EXISTENTE', 'Conflicto documental; no se ha sobrescrito')
  if (!response.ok) fail(502, 'GRAPH_ACK_PENDING_REVIEW', 'La reserva permanece pendiente de revisión; no repitas la subida a ciegas')
  const item = await response.json()
  if (!item?.id || item.name !== file.originFilename || !item.file || item.folder || item.size !== file.bytes.length || item.file.mimeType !== file.mimeType || item.parentReference?.driveId !== destination.driveId || item.parentReference?.id !== destination.folderId || item.parentReference?.path !== `/drives/${destination.driveId}/root:/${destination.path}`) fail(502, 'GRAPH_FILE_PENDING_REVIEW', 'Graph no confirmó la identidad del original; revisar la reserva')
  component(item.id)
  const bytes = await descargarGraphPrivadoAcotado(destination.driveId, item.id, file.bytes.length)
  if (bytes.length !== file.bytes.length || sha256(bytes) !== file.fileSha256) fail(502, 'GRAPH_HASH_PENDING_REVIEW', 'El original no quedó verificado; revisar la reserva sin repetir la subida')
  return item.id
}
