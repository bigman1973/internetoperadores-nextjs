import type { M12Block, M12Permissions } from './types'

export const M12_BLOCKS: readonly M12Block[] = ['datos', 'contratos', 'facturas', 'margen', 'renovaciones', 'actividad', 'correos']
export const M12_LIMIT = 200
export const M12_LINK_LIMIT = 500

/** Staging o Preview propia aislada; nunca se falsea la rama ni se abre Production. */
export function m12StageEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV === 'production') return false
  if (env.VERCEL_ENV === 'preview') {
    if (env.VERCEL_GIT_COMMIT_REF === 'staging') return true
    if (env.VERCEL_GIT_COMMIT_REF !== 'feat/m12-ficha-cliente'
      || env.FINANCE_STAGING_SANDBOX !== '1' || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1'
      || env.IO_PRODUCTION_READ_ONLY === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1'
      || [env.FINANCE_EASY_PRODUCTION_ENABLED, env.FINANCE_MODEL_PRODUCTION_ENABLED]
        .some(value => value !== undefined && value !== '0')) return false
    try {
      const url = new URL(env.DATABASE_URL || '')
      return ['postgres:', 'postgresql:'].includes(url.protocol)
        && url.username === 'io_staging_finanzas' && url.pathname === '/io_staging_finanzas'
    } catch { return false }
  }
  return env.NODE_ENV === 'development' && !env.VERCEL && !env.VERCEL_ENV
}

export const isM12Staging = m12StageEnabled

/** Pase selectivo autorizado: sólo el main real de Vercel y su base no-staging. */
export function m12ProductionEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL !== '1' || env.VERCEL_ENV !== 'production' || env.NODE_ENV !== 'production'
    || env.VERCEL_GIT_COMMIT_REF !== 'main' || env.FINANCE_STAGING_SANDBOX === '1') return false
  try {
    const url = new URL(env.DATABASE_URL || '')
    const role = decodeURIComponent(url.username)
    const database = decodeURIComponent(url.pathname.slice(1))
    return ['postgres:', 'postgresql:'].includes(url.protocol) && role.length > 0 && database.length > 0
      && role !== 'io_staging_finanzas' && database !== 'io_staging_finanzas'
  } catch { return false }
}

export function m12DeploymentEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return m12ProductionEnabled(env) || m12StageEnabled(env)
}

export type M12Identity = { kind: 'cliente'; clienteId: number } | { kind: 'crm'; empresaId: string }
export function parseM12Id(id: string): M12Identity | null {
  if (/^[1-9]\d*$/.test(id)) {
    const clienteId = Number(id)
    return Number.isSafeInteger(clienteId) && clienteId <= 2147483647 ? { kind: 'cliente', clienteId } : null
  }
  if (/^crm-[A-Za-z0-9_-]{1,128}$/.test(id)) return { kind: 'crm', empresaId: id.slice(4) }
  return null
}

export function m12BlockAllowed(permissions: M12Permissions, block: M12Block): boolean {
  switch (block) {
    case 'datos': return permissions.clientes || permissions.crm
    case 'contratos': case 'renovaciones': return permissions.clientes
    case 'facturas': return permissions.clientes && permissions.finanzas
    case 'margen': return permissions.clientes && permissions.margen
    case 'actividad': return permissions.crm
    case 'correos': return permissions.crm && permissions.contactos && permissions.correos
    default: return false
  }
}

export class M12AccessError extends Error {
  constructor(public readonly status: 400 | 401 | 403 | 404 | 503, message: string) { super(message); this.name = 'M12AccessError' }
}

export const m12Number = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
export const m12Iso = (value: Date | null | undefined): string | null => value ? value.toISOString() : null
export const m12Text = (value: string | null | undefined, max = 1000): string | null => value ? value.slice(0, max) : null

/** No se confunde el id web con id_cliente del ISP ni se aceptan prefijos manuales. */
export function persistedIspNumericId(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 && n <= 2147483647 ? n : null
}
