import { rawRequestPathBeforeNormalization, strictSameOrigin } from '../impersonation-policy'
import { area4CrmStagingImportEnabled } from './crm-staging-import'
import { area4RegisteredSurface } from './section-registry'
import { financeEnvironment } from '../finanzas/finance-environment'

export const ISP_MANDA_API = '/api/admin/crm/isp/regla-isp-manda'
export const ISP_MANDA_BYTES = 16384
export const ISP_MANDA_CONFIRMACION = 'CONFIRMAR_ISP_MANDA'

/** La excepción de staging queda idéntica. */
export function ispMandaStagingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return area4CrmStagingImportEnabled(env)
}
/** Víctor 01/12: puerta independiente, literal 1. No crea ni modifica la variable.
 * No abre el importador, HubSpot, vínculos manuales ni el bloque anterior.
 */
export function ispMandaProductionEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV !== 'production' || env.AREA1_ISP_MANDA_PRODUCCION !== '1'
    || env.FINANCE_STAGING_SANDBOX === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1') return false
  try {
    return financeEnvironment({ vercelEnvironment: env.VERCEL_ENV, databaseUrl: env.DATABASE_URL,
      productionEnabled: '1', automaticLinksDisabled: '1' }) === 'production'
  } catch { return false }
}
export function ispMandaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ispMandaStagingEnabled(env) || ispMandaProductionEnabled(env)
}
/** Entrada directa al mismo panel, sin ofrecer la carga cuando su puerta está cerrada. */
export function ispMandaPageSurface(request: Request): boolean {
  try {
    const url = new URL(request.url)
    return rawRequestPathBeforeNormalization(request.url) === '/admin/crm/isp'
      && url.pathname === '/admin/crm/isp' && url.protocol === 'https:' && !url.search && !url.hash
      && !request.headers.has('next-action') && ['GET', 'HEAD'].includes(request.method)
  } catch { return false }
}
export function ispMandaSurface(request: Request): boolean {
  try {
    const url = new URL(request.url)
    if (rawRequestPathBeforeNormalization(request.url) !== ISP_MANDA_API || url.pathname !== ISP_MANDA_API
      || url.search || url.hash || request.headers.has('next-action') || !['GET', 'POST'].includes(request.method)
      || (request.method === 'GET' && request.body !== null)) return false
    const match = area4RegisteredSurface(ISP_MANDA_API, 'api')
    return match?.section.key === 'crm-isp' && !match.baseline
      && match.surface.request?.stagingImport === 'isp-manda-v1' && match.surface.request.commandBodyLimit === ISP_MANDA_BYTES
  } catch { return false }
}
export function ispMandaOriginAllowed(request: Request): boolean {
  if (!ispMandaSurface(request) || request.headers.get('sec-fetch-site') !== 'same-origin') return false
  const origin = request.headers.get('origin')
  if (origin !== null) return strictSameOrigin(origin, request.url)
  try { return request.method === 'GET' && new URL(request.url).protocol === 'https:' }
  catch { return false }
}
export type IspMandaCommand = { body?: { confirmacion: 'CONFIRMAR_ISP_MANDA'; hashEsperado: string }; errorStatus?: 400 | 413 | 415 }
/** Dos claves literales, sin duplicados, campos extra, selectores ni tamaños ilimitados. */
export async function readIspMandaCommand(request: Request, maximumBytes = ISP_MANDA_BYTES): Promise<IspMandaCommand> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return { errorStatus: 415 }
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes <= 0 || maximumBytes > ISP_MANDA_BYTES) return { errorStatus: 400 }
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximumBytes)) return { errorStatus: 413 }
  try {
    const reader = request.clone().body?.getReader()
    if (!reader) return { errorStatus: 400 }
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    let text = '', bytes = 0
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maximumBytes) { void reader.cancel().catch(() => undefined); return { errorStatus: 413 } }
      text += decoder.decode(part.value, { stream: true })
    }
    text += decoder.decode()
    const w = '[\\x20\\x09\\x0a\\x0d]*'
    const confirmation = `"confirmacion"${w}:${w}"CONFIRMAR_ISP_MANDA"`
    const hash = `"hashEsperado"${w}:${w}"[a-f0-9]{64}"`
    if (!new RegExp(`^${w}\\{${w}(?:${confirmation}${w},${w}${hash}|${hash}${w},${w}${confirmation})${w}\\}${w}$`).test(text)) return { errorStatus: 400 }
    return { body: JSON.parse(text) }
  } catch { return { errorStatus: 400 } }
}
