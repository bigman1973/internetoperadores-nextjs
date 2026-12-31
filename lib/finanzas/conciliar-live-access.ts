import { Prisma } from '@prisma/client'
import { assertConciliarRuntime } from './conciliar-runtime'
import { requireB4ActorAccess, B4_CONCILIACION_AREA } from './reconciliation-auth'
import { requireActualActorPermissionB8Tx } from './centros-coste-db'

type Tx = Prisma.TransactionClient & Record<string, any>
type AccessPhoto = Readonly<{
  database_name: string; database_user: string;
  actor: { id: number; activo: boolean; rol: string; roles: string[] | null; permisosArea4Vivos: boolean | null } | null;
  target: { activo: boolean } | null;
  permissions: readonly { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean; area: { codigo: string } }[];
  granular: number;
}>
const AREA_CODES = B4_CONCILIACION_AREA.split('.').map((_, index, parts) => parts.slice(0, index + 1).join('.'))
function deny(): never { throw new Error('CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO') }
function exact(value: unknown, expected: unknown): boolean {
  return JSON.stringify(value) === JSON.stringify(expected)
}
function shape(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && exact(Object.keys(value).sort(), [...keys].sort())
}
function list(value: unknown): value is unknown[] {
  return Array.isArray(value) && exact(Object.keys(value), Array.from({ length: value.length }, (_, index) => String(index)))
}

/** Executes the SAME runtime/B4/B8 policies against one fresh authorization
 * read in this caller-owned transaction. B8's actor/permission FOR SHARE locks
 * still execute in their original order, through MATERIALIZED dependencies.
 * No permission, role or environment decision is cached, returned, or shared
 * across retries. Only these validators' exact queries may consume the photo;
 * no financial read or unrecognised query is admitted to this adapter. */
export async function assertConciliarLiveAccessTx(base: Prisma.TransactionClient, actorId: number, requireB8 = false) {
  if (!Number.isSafeInteger(actorId) || actorId < 1 || typeof requireB8 !== 'boolean') deny()
  const tx = base as Tx
  // Null adoption evidence means the physical column is absent, not false.
  // JSON extraction avoids aborting the transaction on an absent legacy column;
  // the marker query below replays P2022 for the native A4 fallback to consume.
  const rows = await tx.$queryRaw<AccessPhoto[]>(Prisma.sql`
    ${requireB8 ? Prisma.sql`WITH actor_locked AS MATERIALIZED (
      SELECT u.id,u.activo,u.rol,u.roles,row_to_json(u)::jsonb->'permisos_area4_vivos' AS permisos_area4_vivos
      FROM usuarios_admin u WHERE u.id=${actorId} FOR SHARE OF u
    ), permissions_locked AS MATERIALIZED (
      SELECT p.id,p.area_id,p.lectura,p.escritura,p.confirmar,p.exportar FROM permiso_usuarios p
      CROSS JOIN actor_locked u WHERE p.usuario_id=u.id FOR SHARE OF p
    )` : Prisma.empty}
    SELECT current_database() AS database_name,current_user AS database_user,
      (SELECT jsonb_build_object('id',u.id,'activo',u.activo,'rol',u.rol::text,'roles',u.roles,
        'permisosArea4Vivos',${requireB8 ? Prisma.sql`u.permisos_area4_vivos` : Prisma.sql`row_to_json(u)::jsonb->'permisos_area4_vivos'`})
        FROM ${requireB8 ? Prisma.sql`actor_locked` : Prisma.sql`usuarios_admin`} u WHERE u.id=${actorId}) AS actor,
      (SELECT jsonb_build_object('activo',a.activo) FROM permiso_areas a WHERE a.codigo=${B4_CONCILIACION_AREA}) AS target,
      COALESCE((SELECT json_agg(jsonb_build_object('lectura',p.lectura,'escritura',p.escritura,
        'confirmar',p.confirmar,'exportar',p.exportar,'area',jsonb_build_object('codigo',a.codigo)))
        FROM ${requireB8 ? Prisma.sql`permissions_locked` : Prisma.sql`permiso_usuarios`} p JOIN permiso_areas a ON a.id=p.area_id
        WHERE ${requireB8 ? Prisma.sql`TRUE` : Prisma.sql`p.usuario_id=${actorId}`} AND a.activo=true AND a.codigo IN (${Prisma.join(AREA_CODES)})),'[]'::json) AS permissions,
      (SELECT COUNT(*)::integer FROM ${requireB8 ? Prisma.sql`permissions_locked` : Prisma.sql`permiso_usuarios`} p WHERE ${requireB8 ? Prisma.sql`TRUE` : Prisma.sql`p.usuario_id=${actorId}`} AND (p.lectura=true OR p.escritura=true)) AS granular
    LIMIT 1
  `)
  const photo = Array.isArray(rows) && rows.length === 1 ? rows[0] : null
  if (!shape(photo, ['database_name', 'database_user', 'actor', 'target', 'permissions', 'granular'])
    || typeof photo.database_name !== 'string' || typeof photo.database_user !== 'string'
    || !list(photo.permissions) || photo.permissions.length > AREA_CODES.length
    || !Number.isSafeInteger(photo.granular) || photo.granular < 0
    || photo.permissions.some(p => !shape(p, ['lectura', 'escritura', 'confirmar', 'exportar', 'area'])
      || typeof p.lectura !== 'boolean' || typeof p.escritura !== 'boolean'
      || typeof p.confirmar !== 'boolean' || typeof p.exportar !== 'boolean'
      || !shape(p.area, ['codigo']) || !AREA_CODES.includes(p.area.codigo))
    || new Set(photo.permissions.map(p => p.area.codigo)).size !== photo.permissions.length
    || (photo.target !== null && (!shape(photo.target, ['activo']) || typeof photo.target.activo !== 'boolean'))
    || (photo.actor !== null && (!shape(photo.actor, ['id', 'activo', 'rol', 'roles', 'permisosArea4Vivos'])
      || photo.actor.id !== actorId || typeof photo.actor.activo !== 'boolean' || typeof photo.actor.rol !== 'string'
      || (photo.actor.permisosArea4Vivos !== null && typeof photo.actor.permisosArea4Vivos !== 'boolean')
      || (photo.actor.roles !== null && (!list(photo.actor.roles) || photo.actor.roles.some(role => typeof role !== 'string')))))) deny()
  let open = true
  const read = (value: unknown) => { if (!open) deny(); return structuredClone(value) }
  const accessTx = {
    $queryRaw: (...args: unknown[]) => {
      if (!open || args.length !== 1) deny()
      const statement = args[0] as { strings?: string[]; values?: unknown[] }
      const text = Array.isArray(statement?.strings) ? statement.strings.join('?') : Array.isArray(args[0]) ? (args[0] as string[]).join('?') : ''
      if (/^\s*SELECT current_database\(\) AS database_name, current_user AS database_user LIMIT 1\s*$/.test(text)
        && (Array.isArray(args[0]) || exact(statement.values, []))) {
        return Promise.resolve(read([{ database_name: photo.database_name, database_user: photo.database_user }]))
      }
      // Only the two exact B8 calls acknowledge locks already acquired above.
      if (/^\s*SELECT id FROM (?:usuarios_admin WHERE id|permiso_usuarios WHERE usuario_id) = \? FOR SHARE\s*$/.test(text)
        && exact(statement.values, [actorId]) && requireB8) {
        return Promise.resolve(read([]))
      }
      return deny()
    },
    usuarioAdmin: { findUnique: async (args: unknown) => {
      if (!open) deny()
      if (exact(args, { where: { id: actorId }, select: { id: true, activo: true, rol: true, roles: true } })) {
        return read(photo.actor === null ? null : { id: photo.actor.id, activo: photo.actor.activo, rol: photo.actor.rol, roles: photo.actor.roles })
      }
      if (!exact(args, { where: { id: actorId }, select: { permisosArea4Vivos: true } })) deny()
      if (photo.actor === null) return read(null)
      if (photo.actor.permisosArea4Vivos === null) {
        throw Object.assign(new Error('Missing adoption column'), { code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' } })
      }
      return read({ permisosArea4Vivos: photo.actor.permisosArea4Vivos })
    } },
    permisoArea: { findUnique: async (args: unknown) => {
      if (!exact(args, { where: { codigo: B4_CONCILIACION_AREA }, select: { activo: true } })) deny()
      return read(photo.target)
    } },
    permisoUsuario: {
      findMany: async (args: unknown) => {
        const where = { usuarioId: actorId, area: { codigo: { in: AREA_CODES }, activo: true } }
        if (exact(args, { where, select: { lectura: true, escritura: true, area: { select: { codigo: true } } } })) {
          return read(photo.permissions.map(p => ({ lectura: p.lectura, escritura: p.escritura, area: p.area })))
        }
        if (!exact(args, { where, select: { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true } } } })) deny()
        return read(photo.permissions)
      },
      count: async (args: unknown) => {
        if (!exact(args, { where: { usuarioId: actorId, OR: [{ lectura: true }, { escritura: true }] } })) deny()
        return read(photo.granular)
      },
    },
  } as unknown as Tx
  try {
    await assertConciliarRuntime(accessTx)
    const access = await requireB4ActorAccess(actorId, 'escritura', accessTx)
    if ('response' in access) return access
    if (requireB8) await requireActualActorPermissionB8Tx(accessTx, actorId, 'escritura')
    return access
  } finally { open = false }
}
