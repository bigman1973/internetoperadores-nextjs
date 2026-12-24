import type { Area4Grant } from './policy'

export const DRAXTON_PAGE_PROFILE = 'area4:draxton-pages:v1' as const
export const DRAXTON_PAGE_TARGETS = [5, 7] as const
export const DRAXTON_PAGE_ACL_ROWS = 122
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

export const DRAXTON_PAGE_GRANTS: readonly Area4Grant[] = [
  ...DRAXTON_PAGE_SURFACES.map(s => ({ codigo: s.code, lectura: true, escritura: s.editable, confirmar: false, exportar: false })),
  { codigo: 'empleado.portal', lectura: true, escritura: false, confirmar: false, exportar: false },
  { codigo: 'empleado.peticiones', lectura: true, escritura: true, confirmar: false, exportar: false },
]

export function isDraxtonPageTarget(id: number): boolean {
  return DRAXTON_PAGE_TARGETS.some(target => target === id)
}

/** Unknown versions remain identifiable and fail closed rather than reverting to legacy. */
export function hasDraxtonPageMarker(marker: unknown): boolean {
  return typeof marker === 'string' && marker.startsWith('area4:draxton-pages:')
}

export function draxtonStageEnvironment(env: Record<string, string | undefined> = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV === 'production'
    || env.IO_PRODUCTION_READ_ONLY === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1') return false
  try {
    const url = new URL(env.DATABASE_URL || '')
    const parameters = [...url.searchParams.entries()]
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.username === 'io_staging_finanzas' && url.pathname === '/io_staging_finanzas'
      && Boolean(url.password) && !url.hash
      && parameters.every(([key, value]) => key === 'sslmode' && ['require', 'prefer', 'verify-full'].includes(value))
      && new Set(parameters.map(([key]) => key)).size === parameters.length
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

export function draxtonExactAcl(grants: readonly Area4Grant[]): boolean {
  if (grants.length !== DRAXTON_PAGE_ACL_ROWS || new Set(grants.map(g => g.codigo)).size !== grants.length) return false
  for (const expected of DRAXTON_PAGE_GRANTS) {
    if (!grants.some(g => g.codigo === expected.codigo)) return false
  }
  return grants.every(grant => {
    const expected = DRAXTON_PAGE_GRANTS.find(g => g.codigo === grant.codigo)
    return grant.lectura === (expected?.lectura ?? false)
      && grant.escritura === (expected?.escritura ?? false)
      && grant.confirmar === false && grant.exportar === false
  })
}

const IDENTITY_SELECTORS = new Set(['as', 'empleado', 'empleadoid', 'usuarioid', 'userid', 'actorid', 'targetid', 'vercomo', 'viewas', 'impersonate'])
export function draxtonHasIdentitySelector(query: URLSearchParams): boolean {
  return [...query.keys()].some(key => IDENTITY_SELECTORS.has(key.toLowerCase().replace(/[_-]/g, '')))
}

/** Request shape only, never identity/ownership authority. The dedicated Stage
 * guard still resolves the effective native session, live scope and own file.
 */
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

/** No parent-prefix grants: the method contract is explicit for every destination. */
export function draxtonApiCapability(path: string, method: string): { code: string; capability: 'lectura' | 'escritura' } | null {
  const surface = DRAXTON_PAGE_SURFACES.find(s => s.api === path)
  if (surface) {
    if (method === 'GET') return { code: surface.code, capability: 'lectura' }
    if (method === 'POST' && surface.editable) return { code: surface.code, capability: 'escritura' }
    return null
  }
  if (path === '/api/peticiones' && ['GET', 'POST', 'PUT', 'DELETE'].includes(method)) {
    return { code: 'empleado.peticiones', capability: method === 'GET' ? 'lectura' : 'escritura' }
  }
  // Native own uploads historically use portal read access; the handler attributes
  // ownership to the effective session. This is not an administrative write grant.
  if (path === '/api/empleado/gastos' && ['GET', 'POST'].includes(method)) return { code: 'empleado.portal', capability: 'lectura' }
  if (draxtonOwnPayrollRequestAllowed(path, method, new URLSearchParams())) return { code: 'empleado.portal', capability: 'lectura' }
  return null
}

/** Query validation is not a grant; Own acting/scoped requests remain GET-only. */
export function draxtonOwnQueryAllowed(kind: 'gastos' | 'peticiones', method: string, query: URLSearchParams): boolean {
  const keys = [...query.keys()]
  if (new Set(keys).size !== keys.length) return false
  if (kind === 'gastos') return method === 'GET'
    && keys.every(key => ['page', 'limit'].includes(key))
    && keys.every(key => /^[1-9]\d{0,5}$/.test(query.get(key) || ''))
    && Number(query.get('page') || 1) <= 200
    && Number(query.get('limit') || 50) <= 100
  if (method === 'GET') return query.size === 0 || query.size === 1 && query.get('resumen') === 'validacion'
  if (method === 'DELETE') return query.size === 1 && /^[1-9]\d{0,9}$/.test(query.get('id') || '')
    && Number.isSafeInteger(Number(query.get('id')))
  return ['POST', 'PUT'].includes(method) && query.size === 0
}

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
  return path === '/api/admin/permisos' && method === 'GET' && query.size === 2
    && query.get('action') === 'usuario' && query.get('usuarioId') === String(userId)
}
