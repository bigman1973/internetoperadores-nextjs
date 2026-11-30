import { createHash } from 'node:crypto'
import { financeEnvironment } from '../finanzas/finance-environment'
import { rawRequestPathBeforeNormalization } from '../impersonation-policy'
import { area4RegisteredSurface } from './section-registry'
import { area4CrmStagingImportOriginAllowed, readArea4IspStagingCommand, type Area4IspStagingCommand } from './crm-staging-import'

export const AREA4_ISP_PRODUCTION_IMPORT_API = '/api/admin/crm/isp/importar'
export const AREA4_ISP_PRODUCTION_IMPORT_SHA256 = 'b698aa6fa64d8bab890f01fd6fe8417982d656aef27b5994f2ad327409f4c3f2'
export const AREA4_ISP_PRODUCTION_IMPORT_BYTES = 4 * 1024 * 1024 + 64 * 1024

type Env = Record<string, string | undefined>

/** Víctor/Claude 30/11/2026, TANDA 3c: only this local XLSX, not a CRM-wide escape.
 * The existing flag closes the exception. No configuration or database I/O here.
 */
export function area4IspProductionImportEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV !== 'production' || env.AREA1_IMPORTACIONES_PRODUCCION !== '1'
    || env.FINANCE_STAGING_SANDBOX === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1') return false
  try {
    return financeEnvironment({ vercelEnvironment: env.VERCEL_ENV, databaseUrl: env.DATABASE_URL,
      productionEnabled: '1', automaticLinksDisabled: '1' }) === 'production'
  } catch { return false }
}

/** No adjacent route, query selector, server action or normalized path is authority. */
export function area4IspProductionImportSurface(request: Request): boolean {
  try {
    const url = new URL(request.url)
    const path = rawRequestPathBeforeNormalization(request.url)
    if (request.method !== 'POST' || path !== AREA4_ISP_PRODUCTION_IMPORT_API || path !== url.pathname
      || url.search || url.hash || request.headers.has('next-action')) return false
    const match = area4RegisteredSurface(path, 'api')
    return match?.section.key === 'crm-isp' && match.surface.path === path
      && match.surface.request?.stagingImport === 'isp-multipart-v1'
      && match.surface.request.multipartBodyLimit === AREA4_ISP_PRODUCTION_IMPORT_BYTES
  } catch { return false }
}

/** Same HTTPS browser origin; does not replace the live canonical-owner guard. */
export function area4IspProductionImportOriginAllowed(request: Request): boolean {
  return area4IspProductionImportSurface(request) && area4CrmStagingImportOriginAllowed(request)
}

/** The original staging decoder supplies the unchanged closed envelope and limits.
 * Only after bounded validation do we inspect a second clone to hash actual bytes.
 * No provider, parser, planner or mutation runs here. Original body stays untouched.
 */
export async function readArea4IspProductionImportCommand(request: Request): Promise<Area4IspStagingCommand | { errorStatus: 403 }> {
  const command = await readArea4IspStagingCommand(request, AREA4_ISP_PRODUCTION_IMPORT_BYTES)
  if (command.errorStatus) return command
  try {
    const form = await request.clone().formData()
    if (form.get('consultarBrevo') !== '0') return { errorStatus: 403 }
    const file = form.get('fichero')
    if (!file || typeof file === 'string') return { errorStatus: 400 }
    const hash = createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex')
    if (hash !== AREA4_ISP_PRODUCTION_IMPORT_SHA256
      || (command.body?.modo === 'aplicar' && form.get('hashEsperado') !== hash)) return { errorStatus: 403 }
    return command
  } catch { return { errorStatus: 400 } }
}
