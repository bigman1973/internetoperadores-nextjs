import {
  CARPETAS, FACTURAS_BASE_PATH, getAccessToken, getFolderByPath,
  listFolderContents, resolveInvoiceLibrary,
  type GraphItemWithPath, type InvoiceLibrary,
} from './microsoft-graph'

/** Originales de Lorena: sólo GET, nunca crear, mover ni renombrar. */
export const CONFIRMING_FOLDER_ROOTS = [
  `${FACTURAS_BASE_PATH}/${CARPETAS.CONFIRMING_DRAXTON}`,
  `${FACTURAS_BASE_PATH.replace(/\/2026$/, '/2027')}/1. Confirming Draxton 2026`,
] as const
export type ConfirmingFolderState = Readonly<{ path: string; status: 'DISPONIBLE' | 'NO_EXISTE'; archivos: number }>
export const CONFIRMING_INVENTORY_MAX_FILES = 200
export type ConfirmingFolderReadPort = Readonly<{
  resolveLibrary(): Promise<InvoiceLibrary>
  verifySite(library: InvoiceLibrary): Promise<void>
  getFolder(driveId: string, path: string): Promise<{ id: string; name: string }>
  list(driveId: string, path: string, recursive: boolean): Promise<GraphItemWithPath[]>
}>
const nativeRead: ConfirmingFolderReadPort = {
  resolveLibrary: resolveInvoiceLibrary,
  async verifySite(library) {
    const token = await getAccessToken()
    const response = await fetch(`https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(library.siteId)}?$select=webUrl`, {
      headers: { Authorization: `Bearer ${token}` }, redirect: 'error', cache: 'no-store',
    })
    if (!response.ok) throw new Error('CONFIRMING_SITE_UNAVAILABLE')
    const site = await response.json()
    let valid = false
    try { const url = new URL(site.webUrl); valid = url.protocol === 'https:' && url.pathname.toLowerCase().split('/').includes('vola_finance') } catch { /* no fallback */ }
    if (!valid) throw new Error('CONFIRMING_SITE_MISMATCH')
  },
  getFolder: getFolderByPath,
  list: listFolderContents,
}

/** Exhaustive pagination/recursion stays in the native Graph reader. Only an exact
 * 404 on the optional root means absent; a child or permission failure aborts. */
export async function listConfirmingFolderFiles(port: ConfirmingFolderReadPort = nativeRead): Promise<{
  library: InvoiceLibrary; files: GraphItemWithPath[]; folders: ConfirmingFolderState[]
}> {
  const library = await port.resolveLibrary()
  await port.verifySite(library)
  const files: GraphItemWithPath[] = [], folders: ConfirmingFolderState[] = []
  const ids = new Set<string>()
  for (const [index, root] of CONFIRMING_FOLDER_ROOTS.entries()) {
    if (index > 0) {
      try { await port.getFolder(library.driveId, root) }
      catch (error) {
        if (error instanceof Error && error.message === 'Graph API error (404)') {
          folders.push({ path: root, status: 'NO_EXISTE', archivos: 0 }); continue
        }
        throw error
      }
    }
    const items = await port.list(library.driveId, root, true)
    const supported = items.filter(item => !item.folder && /\.(pdf|xls|xlsx)$/i.test(item.name))
    for (const item of supported) {
      if (!item.id || ids.has(item.id) || !item.fullPath.startsWith(`${root}/`) || item.fullPath !== `${item.folderPath}/${item.name}`) throw new Error('CONFIRMING_INVENTORY_IDENTITY_INVALID')
      ids.add(item.id); files.push(item)
      if (files.length > CONFIRMING_INVENTORY_MAX_FILES) throw new Error('CONFIRMING_INVENTORY_LIMIT')
    }
    folders.push({ path: root, status: 'DISPONIBLE', archivos: supported.length })
  }
  files.sort((a, b) => a.fullPath.localeCompare(b.fullPath, 'es'))
  return { library, files, folders }
}

/** Supporting bank bills are a separate catalogue, never another liquidation or
 * a second charge. No OCR, amount inference or classification write occurs. */
export async function listConfirmingBankBills(library: InvoiceLibrary, port: Pick<ConfirmingFolderReadPort, 'list'> = nativeRead): Promise<GraphItemWithPath[]> {
  const root = `${FACTURAS_BASE_PATH}/${CARPETAS.PENDIENTE_CONTABILIZAR}`
  const items = await port.list(library.driveId, root, false)
  return items.filter(item => !item.folder && /\.pdf$/i.test(item.name)
    && /^(?:CAIXABANK|BANCO BILBAO VIZCAYA ARGENTARIA)\s+FRA\./i.test(item.name))
    .sort((a, b) => a.fullPath.localeCompare(b.fullPath, 'es'))
}
