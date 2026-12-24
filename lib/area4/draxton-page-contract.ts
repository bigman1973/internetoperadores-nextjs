import type { Area4Grant } from './policy'

/** Production has its own namespace. No target ID or catalogue cardinality is authority. */
export const DRAXTON_PAGE_PROFILE = 'area4:production:draxton-pages:v1' as const
export const DRAXTON_PRODUCTION_BINDING_HASH = '5610f8b34e14562d92889274cc31a2bedcf68d6951addb108d07fc97045093da' as const
/** Verified Source binding-private snapshot: identification for DENY only, never grant authority.
 * Runtime must recompose with configuredArea4OwnerId and validate the compiled binding hash. */
export const DRAXTON_PRODUCTION_TARGET_BINDING_HINTS = Object.freeze([
  Object.freeze({ id: 5, identityHash: '3804bb21b917c203353e3b0fc843165ca9b0ae6c7f6dda15b8167541a1acf2a8' }),
  Object.freeze({ id: 7, identityHash: 'ada6fa5528cfb5524f956420ceb68c49dec4c6388f1c40a11810d79a47325868' }),
] as const)
export const DRAXTON_PRODUCTION_ORIGIN = 'https://www.internetoperadores.com' as const
export const DRAXTON_PAGE_DENIED = 'No tienes acceso a esta página'

export const DRAXTON_PAGE_SURFACES = [
  { name: 'Actualizaciones', path: '/admin/clientes/ggcc/draxton/actualizaciones', api: '/api/admin/clientes/ggcc/draxton/actualizaciones', code: 'admin.clientes.ggcc.draxton.actualizaciones', editable: true },
  { name: 'Contrato de guardias', path: '/admin/clientes/ggcc/draxton/contrato-guardias', api: '/api/admin/clientes/ggcc/draxton/guardias', code: 'admin.clientes.ggcc.draxton.contrato_guardias', editable: true },
  { name: 'Organigrama', path: '/admin/clientes/ggcc/draxton/organigrama', api: '/api/admin/clientes/ggcc/draxton/organigrama', code: 'admin.clientes.ggcc.draxton.organigrama', editable: false },
  { name: 'Personal', path: '/admin/clientes/ggcc/draxton/personal', api: '/api/admin/clientes/ggcc/draxton/personal-contrato', code: 'admin.clientes.ggcc.draxton.personal', editable: false },
] as const
export const DRAXTON_OWN_PAGES = [
  { name: 'Mi portal', path: '/empleado' },
  { name: 'Mis peticiones', path: '/peticiones' },
  { name: 'Mis gastos', path: '/empleado/gastos' },
  { name: 'Mis nóminas', path: '/empleado/nominas' },
] as const
export const DRAXTON_PAGE_GRANTS: readonly Area4Grant[] = Object.freeze([
  ...DRAXTON_PAGE_SURFACES.map(s => Object.freeze({ codigo: s.code, lectura: true, escritura: s.editable, confirmar: false, exportar: false })),
  Object.freeze({ codigo: 'empleado.portal', lectura: true, escritura: false, confirmar: false, exportar: false }),
  Object.freeze({ codigo: 'empleado.peticiones', lectura: true, escritura: true, confirmar: false, exportar: false }),
])

/** Old/unknown/altered namespaces remain identifiable; they never reopen legacy. */
export function hasDraxtonPageMarker(marker: unknown): boolean {
  return typeof marker === 'string' && /^area4:(?:[^:]+:)*draxton-pages(?::|$)/.test(marker)
}

/** Server configuration only. Passwords are never returned, logged or hashed here. */
export function draxtonProductionEnvironment(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.VERCEL_ENV !== 'production' || env.FINANCE_STAGING_SANDBOX === '1'
    || env.IO_PRODUCTION_READ_ONLY === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1') return false
  try {
    const url = new URL(env.DATABASE_URL || '')
    const params = [...url.searchParams.entries()]
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === 'yamanote.proxy.rlwy.net'
      && url.port === '34880' && decodeURIComponent(url.username) === 'postgres' && url.pathname === '/railway'
      && Boolean(url.password) && !url.hash
      && params.every(([k, v]) => k === 'sslmode' && ['require', 'prefer', 'verify-full'].includes(v))
      && new Set(params.map(([k]) => k)).size === params.length
  } catch { return false }
}

export function draxtonPagePath(href: string): string | null {
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('#') || href.includes('\\')) return null
  const path = href.split('?')[0]
  if (path.includes('%') || path.includes('//') || path.split('/').some(p => p === '.' || p === '..')) return null
  return path
}
export function draxtonPageAllows(href: string): boolean {
  const path = draxtonPagePath(href)
  return DRAXTON_PAGE_SURFACES.some(s => s.path === path) || DRAXTON_OWN_PAGES.some(s => s.path === path)
}

/** Six exact positives; every other stored row must explicitly be all-false. */
export function draxtonExactAcl(grants: readonly Area4Grant[]): boolean {
  if (new Set(grants.map(g => g.codigo)).size !== grants.length) return false
  if (!DRAXTON_PAGE_GRANTS.every(e => grants.some(g => g.codigo === e.codigo))) return false
  return grants.every(g => {
    const expected = DRAXTON_PAGE_GRANTS.find(e => e.codigo === g.codigo)
    return typeof g.codigo === 'string' && g.codigo.length > 0
      && g.lectura === (expected?.lectura ?? false) && g.escritura === (expected?.escritura ?? false)
      && g.confirmar === false && g.exportar === false
  })
}

const IDENTITY_SELECTORS = new Set(['as', 'empleado', 'empleadoid', 'usuario', 'usuarioid', 'userid', 'actorid', 'targetid', 'persona', 'personaid', 'revisor', 'revisorid', 'censo', 'vercomo', 'viewas', 'impersonate'])
export function draxtonHasIdentitySelector(query: URLSearchParams): boolean {
  return [...query.keys()].some(k => IDENTITY_SELECTORS.has(k.toLowerCase().replace(/[_-]/g, '')))
}
export function draxtonOwnPayrollRequestAllowed(path: string, method: string, query: URLSearchParams): boolean {
  if (method !== 'GET') return false
  if (path === '/api/empleado/nominas') {
    if (query.size === 0) return true // Canonical default offset is 0.
    if (query.size !== 1 || !query.has('offset')) return false
    const offset = query.get('offset') || ''
    return /^(?:0|[1-9][0-9]{0,5})$/.test(offset)
      && Number(offset) <= 100000 && String(Number(offset)) === offset
  }
  const document = path.match(/^\/api\/empleado\/nominas\/documento\/[A-Za-z0-9!_.~-]{4,220}$/)
  // Full-match equality also rejects JavaScript `$`'s final-newline exception.
  return document?.[0] === path && query.size === 0
}


export type DraxtonApiCapability = Readonly<{ code: string; capability: 'lectura' | 'escritura' }>
export function draxtonApiCapability(path: string, method: string): DraxtonApiCapability | null {
  const surface = DRAXTON_PAGE_SURFACES.find(s => s.api === path)
  if (surface) {
    if (method === 'GET') return { code: surface.code, capability: 'lectura' }
    if (method === 'POST' && surface.editable) return { code: surface.code, capability: 'escritura' }
    return null
  }
  if (path === '/api/peticiones' && ['GET', 'POST', 'PUT', 'DELETE'].includes(method)) {
    return { code: 'empleado.peticiones', capability: method === 'GET' ? 'lectura' : 'escritura' }
  }
  // E0: no upload, OCR, Graph or other gastos write can borrow portal V.
  if (path === '/api/empleado/gastos' && method === 'GET') return { code: 'empleado.portal', capability: 'lectura' }
  if (draxtonOwnPayrollRequestAllowed(path, method, new URLSearchParams())) return { code: 'empleado.portal', capability: 'lectura' }
  return null
}
export function draxtonOwnQueryAllowed(kind: 'gastos' | 'peticiones', method: string, query: URLSearchParams): boolean {
  const keys = [...query.keys()]
  if (new Set(keys).size !== keys.length) return false
  if (kind === 'gastos') return method === 'GET' && keys.every(key => ['page', 'limit'].includes(key))
    && keys.every(key => /^[1-9]\d{0,5}$/.test(query.get(key) || '')) && Number(query.get('limit') || 50) <= 100
  if (method === 'GET') return query.size === 0 || query.size === 1 && query.get('resumen') === 'validacion'
  if (method === 'DELETE') return query.size === 1 && /^[1-9]\d{0,9}$/.test(query.get('id') || '') && Number.isSafeInteger(Number(query.get('id')))
  return ['POST', 'PUT'].includes(method) && query.size === 0
}
/** Exact leaves only; returns an existing code, never a new grant. */
export function draxtonActingReadCode(path: string): string | null {
  const surface = DRAXTON_PAGE_SURFACES.find(s => s.path === path || s.api === path)
  if (surface) return surface.code
  if (path === '/peticiones' || path === '/api/peticiones') return 'empleado.peticiones'
  if (path === '/empleado' || path === '/empleado/gastos' || path === '/api/empleado/gastos'
    || path === '/empleado/nominas' || draxtonOwnPayrollRequestAllowed(path, 'GET', new URLSearchParams())) return 'empleado.portal'
  return null
}
export function draxtonActingReadAllows(path: string, method: string, query: URLSearchParams): boolean {
  if (method !== 'GET') return false
  if (path === '/api/peticiones') return draxtonOwnQueryAllowed('peticiones', method, query)
  if (path === '/api/empleado/gastos') return draxtonOwnQueryAllowed('gastos', method, query)
  if (draxtonOwnPayrollRequestAllowed(path, method, query)) return true
  if (DRAXTON_PAGE_SURFACES.some(s => s.api === path)) return query.size === 0
  return (DRAXTON_PAGE_SURFACES.some(s => s.path === path) || DRAXTON_OWN_PAGES.some(s => s.path === path))
    && (query.size === 0 || query.size === 1 && /^[A-Za-z0-9_-]{1,100}$/.test(query.get('_rsc') || ''))
}
export function draxtonOwnPermissionsRead(path: string, method: string, query: URLSearchParams, userId: number): boolean {
  return Number.isSafeInteger(userId) && userId > 0 && path === '/api/admin/permisos' && method === 'GET'
    && query.size === 2 && query.get('action') === 'usuario' && query.get('usuarioId') === String(userId)
}
