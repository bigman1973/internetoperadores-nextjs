import { Prisma, type PrismaClient } from '@prisma/client'
import type { verificarPermisoServer } from '@/lib/permisos'
import { highRiskApiRequirement } from '../high-risk-api-policy'
import { area4RegisteredSurface, area4RegisteredSurfaceArea } from './section-registry'
import { draxtonProductionEnvironment, DRAXTON_PAGE_SURFACES, DRAXTON_PRODUCTION_ORIGIN } from './draxton-page-contract'

/** PRIVATE PROPOSAL ONLY; intended path lib/area4/draxton-proxy-permission-snapshot.ts.
 * No stored client, TTL, token, scope, global promise or policy decision.
 * to_jsonb is NOT in Stage's reviewed raw grammar; row_to_json(u)::jsonb is.
 */
export type PermissionDatabase = NonNullable<Parameters<typeof verificarPermisoServer>[3]>
type Principal = { id: number; activo: boolean; rol: string; roles: string[] }
type Grant = { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean; area: { codigo: string } }
type Area = { codigo: string; activo: boolean }
type Marker = { present: boolean; value: boolean | null }
type Snapshot = { principal: Principal | null; marker: Marker | null; grants: Grant[]; areas: Area[]; legacyCount: number }
export type PermissionContext = Readonly<{ userId: number; codes: readonly [string, string] }>
type RequestShape = { method: string; nextUrl: { pathname: string; origin: string; searchParams: URLSearchParams }; headers: { has(name: string): boolean } }
type TokenShape = { id?: unknown; userType?: unknown; impersonation?: unknown } | null

/** Call only with the scope returned by the successful native impersonation boundary.
 * Its real field is userId, NOT usuarioId; no client-provided scope is accepted.
 */
export function draxtonProxyPermissionContext(request: RequestShape, scope: { userId: number; valid: boolean } | undefined,
  token: TokenShape, env: Record<string, string | undefined> = process.env): PermissionContext | null {
  if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main'
    || request.nextUrl.origin !== DRAXTON_PRODUCTION_ORIGIN || !draxtonProductionEnvironment(env)
    || request.method !== 'GET' || request.nextUrl.searchParams.size !== 0 || request.headers.has('next-action')
    || scope?.valid !== true || !Number.isSafeInteger(scope.userId) || scope.userId <= 0
    || token?.userType !== 'admin' || token.impersonation === undefined || token.impersonation === null
    || !Number.isSafeInteger(Number(token.id)) || Number(token.id) !== scope.userId) return null
  if (!DRAXTON_PAGE_SURFACES.some(s => s.api === request.nextUrl.pathname)) return null
  const surface = area4RegisteredSurface(request.nextUrl.pathname, 'api')
  const registered = area4RegisteredSurfaceArea(request.nextUrl.pathname, 'api')
  const risk = highRiskApiRequirement(request.nextUrl.pathname, request.method)
  // Do not support future/non-baseline consent/audit paths through this facade.
  if (!surface?.baseline || !registered || !risk || risk.action !== 'lectura') return null
  return { userId: scope.userId, codes: [registered, risk.area] }
}

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const flags = ['lectura', 'escritura', 'confirmar', 'exportar'] as const
function validate(raw: unknown, context: PermissionContext): Snapshot {
  const bad = () => { throw new Error('DRAXTON_PERMISSION_SNAPSHOT_SHAPE') }
  if (!Array.isArray(raw) || raw.length !== 1 || !object(raw[0])) return bad()
  const r = raw[0]
  const p = r.principal, m = r.marker
  if (!(p === null || object(p) && p.id === context.userId && typeof p.activo === 'boolean'
    && typeof p.rol === 'string' && Array.isArray(p.roles) && p.roles.every(v => typeof v === 'string'))) return bad()
  if (p === null ? m !== null : !object(m) || typeof m.present !== 'boolean'
    || (m.present ? typeof m.value !== 'boolean' : m.value !== null)) return bad()
  if (!Array.isArray(r.grants) || !r.grants.every(g => object(g) && flags.every(k => typeof g[k] === 'boolean')
    && object(g.area) && typeof g.area.codigo === 'string')) return bad()
  if (!Array.isArray(r.areas) || !r.areas.every(a => object(a) && typeof a.codigo === 'string'
    && context.codes.includes(a.codigo) && typeof a.activo === 'boolean')
    || new Set(r.areas.map(a => a.codigo)).size !== r.areas.length) return bad()
  if (typeof r.legacyCount !== 'string' || !/^(0|[1-9]\d*)$/.test(r.legacyCount)
    || !Number.isSafeInteger(Number(r.legacyCount))) return bad()
  // Copy only the reviewed projection, never raw result extras or identities.
  return { principal: p === null ? null : { id: p.id as number, activo: p.activo as boolean, rol: p.rol as string, roles: [...p.roles as string[]] },
    marker: m === null ? null : { present: (m as Marker).present, value: (m as Marker).value },
    grants: r.grants.map(g => ({ lectura: g.lectura, escritura: g.escritura, confirmar: g.confirmar, exportar: g.exportar, area: { codigo: g.area.codigo } })),
    areas: r.areas.map(a => ({ codigo: a.codigo, activo: a.activo })), legacyCount: Number(r.legacyCount) }
}
function missingColumn(): Error & { code: string; meta: { column: string } } {
  // EXACT shape recognized by real policy.isArea4MissingAdoptionColumn.
  // Preserve an error, not a false/unadopted value. No SQL/PII in the message.
  return Object.assign(new Error('The column usuarios_admin.permisos_area4_vivos does not exist in the current database.'),
    { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } })
}
const principalSelect = { id: true, activo: true, rol: true, roles: true }
const markerSelect = { permisosArea4Vivos: true }
const grantSelect = { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true } } }
const legacyGrantSelect = { lectura: true, escritura: true, area: { select: { codigo: true } } }
const userSelect = { ...principalSelect, permisosArea4Vivos: true,
  permisos: { where: { area: { activo: true } }, select: grantSelect } }
function canonical(value: unknown): string {
  if (value === null || ['boolean', 'number', 'string'].includes(typeof value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!object(value) || Object.getOwnPropertySymbols(value).length) throw new Error('DRAXTON_PERMISSION_FACADE_ARGS')
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
}
function same(a: unknown, b: unknown): boolean { return canonical(a) === canonical(b) }
function reject(): never { throw new Error('DRAXTON_PERMISSION_FACADE_ARGS') }
function closed<T extends object>(methods: T): T {
  Object.freeze(methods)
  return new Proxy(methods, {
    get(target, key, receiver) {
      if (key === 'then') return undefined // Promise resolution protocol, not a delegate.
      if (!Object.prototype.hasOwnProperty.call(target, key)) return reject()
      return Reflect.get(target, key, receiver)
    }, set: reject, defineProperty: reject, deleteProperty: reject,
  })
}

/** One fresh SQL statement; returns a closure usable ONLY by these real guards.
 * No general raw API, transaction, writes, audit delegate, body or business IO.
 */
export async function readDraxtonProxyPermissionDatabase(database: Pick<PrismaClient, '$queryRaw'>,
  context: PermissionContext): Promise<PermissionDatabase> {
  if (!Number.isSafeInteger(context.userId) || context.userId <= 0 || context.codes.length !== 2
    || context.codes.some(c => typeof c !== 'string' || !c)) throw new Error('DRAXTON_PERMISSION_SNAPSHOT_CONTEXT')
  const result = await database.$queryRaw<unknown>(Prisma.sql`
    SELECT
      (SELECT row_to_json(p) FROM
        (SELECT id, activo, rol, roles FROM usuarios_admin WHERE id = ${context.userId}) AS p) AS principal,
      (SELECT jsonb_build_object('present', row_to_json(u)::jsonb ? 'permisos_area4_vivos',
        'value', row_to_json(u)::jsonb -> 'permisos_area4_vivos')
        FROM usuarios_admin AS u WHERE u.id = ${context.userId}) AS marker,
      (SELECT coalesce(json_agg(row_to_json(g)), '[]'::json) FROM
        (SELECT p.lectura, p.escritura, p.confirmar, p.exportar,
          jsonb_build_object('codigo', a.codigo) AS area
          FROM permiso_usuarios AS p JOIN permiso_areas AS a ON a.id = p.area_id
          WHERE p.usuario_id = ${context.userId} AND a.activo = true) AS g) AS grants,
      (SELECT coalesce(json_agg(row_to_json(a)), '[]'::json) FROM
        (SELECT codigo, activo FROM permiso_areas
          WHERE codigo IN (${context.codes[0]}, ${context.codes[1]})) AS a) AS areas,
      (SELECT count(*)::text FROM permiso_usuarios
        WHERE usuario_id = ${context.userId} AND (lectura = true OR escritura = true)) AS "legacyCount"
  `)
  const snapshot = validate(result, context)
  const marker = () => {
    if (snapshot.principal === null) return null
    if (!snapshot.marker?.present) throw missingColumn()
    return { permisosArea4Vivos: snapshot.marker.value }
  }
  const usuarioAdmin = closed({ findUnique: async (args: unknown) => {
    const where = { id: context.userId }
    if (same(args, { where, select: principalSelect })) return snapshot.principal === null ? null : structuredClone(snapshot.principal)
    if (same(args, { where, select: markerSelect })) return marker()
    if (same(args, { where, select: userSelect })) {
      const adoption = marker()
      return snapshot.principal === null ? null : { ...structuredClone(snapshot.principal), ...adoption, permisos: structuredClone(snapshot.grants) }
    }
    return reject()
  } })
  const permisoArea = closed({ findUnique: async (args: unknown) => {
    for (const codigo of new Set(context.codes)) if (same(args, { where: { codigo }, select: { activo: true } })) {
      const area = snapshot.areas.find(a => a.codigo === codigo)
      return area ? { activo: area.activo } : null
    }
    return reject()
  } })
  const permisoUsuario = closed({ findMany: async (args: unknown) => {
    for (const codigo of new Set(context.codes)) {
      const codes = codigo.split('.').map((_, i, p) => p.slice(0, i + 1).join('.'))
      const where = { usuarioId: context.userId, area: { codigo: { in: codes }, activo: true } }
      const full = same(args, { where, select: grantSelect })
      if (full || same(args, { where, select: legacyGrantSelect })) return snapshot.grants.filter(g => codes.includes(g.area.codigo)).map(g => full
        ? structuredClone(g) : { lectura: g.lectura, escritura: g.escritura, area: { codigo: g.area.codigo } })
    }
    return reject()
  }, count: async (args: unknown) => same(args, { where: { usuarioId: context.userId, OR: [{ lectura: true }, { escritura: true }] } })
    ? snapshot.legacyCount : reject() })
  return closed({ usuarioAdmin, permisoArea, permisoUsuario }) as unknown as PermissionDatabase
}
