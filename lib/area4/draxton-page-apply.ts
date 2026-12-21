import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { appendArea4Audit } from './audit'
import { normalizePersonName } from './approved-roles'
import {
  DRAXTON_PAGE_ACL_ROWS, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_TARGETS,
  draxtonExactAcl, draxtonStageEnvironment, hasDraxtonPageMarker,
} from './draxton-page-contract'
import { draxtonPageRevision, DRAXTON_PAGE_AUDIT_ORIGIN } from './draxton-page-server'
import { AREA4_SECTION_REGISTRY, area4CodeIsBaseline, area4RegistrySurfaceMatches } from './section-registry'
import { configuredArea4OwnerId } from './policy'
import { usersApplyEnvironment, usersApplyOriginAllowed } from './users-proposals'

export const DRAXTON_PAGE_OWNER_ID = 3 as const
export const DRAXTON_PAGE_STAGING_ORIGIN = 'https://staging.internetoperadores.com' as const
const HASH = /^[a-f0-9]{64}$/
const SHA = /^[a-f0-9]{40}$/
const NAMES: Readonly<Record<number, string>> = { 5: 'Jesús Parra', 7: 'Alejandro Martínez' }
/** Exact identities verified in the sole metadata read; never a prefix/role inference. */
export const DRAXTON_PAGE_APPROVED_TARGET_NAMES: Readonly<Record<number, string>> = { 5: 'Jesús Parra García', 7: 'Alejandro Martínez Cayuelas' }

export class DraxtonPageApplicationError extends Error {
  constructor(public readonly code: string) { super(code) }
}
const fail = (code: string): never => { throw new DraxtonPageApplicationError(code) }
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export type DraxtonPageApplicationGrant = {
  areaId: string; codigo: string; lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean
}
export type DraxtonPageApplicationAudit = {
  id: string; actorId: number; usuarioId: number | null; perfilAsignado: string | null; permisosArea4Vivos: boolean | null;
  revision: string | null; sourceRevision: string | null; deployedSha: string | null; applicationRevision: string | null
}
export type DraxtonPageApplicationTarget = {
  id: number; nombre: string; activo: boolean; rol: string; roles: string[];
  perfilAsignado: string | null; permisosArea4Vivos: boolean;
  grants: DraxtonPageApplicationGrant[]; latestAudit: DraxtonPageApplicationAudit | null
}
export type DraxtonPageApplicationState = {
  owner: { id: number; activo: boolean; rol: string };
  targets: DraxtonPageApplicationTarget[];
  areas: { id: string; codigo: string; activo: boolean }[]
}
/** A normal Prisma client is required by the CLI; Pick also permits offline transactional adapters. */
export type DraxtonPageApplicationDatabase = Pick<PrismaClient, '$transaction'>
export type DraxtonPageApplicationInput = { actorId: number; confirmedRevision: string; deployedSha: string }

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}
export function draxtonPageApplicationDigest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex')
}

function assertState(state: DraxtonPageApplicationState): void {
  if (!object(state) || !object(state.owner) || state.owner.id !== DRAXTON_PAGE_OWNER_ID
    || state.owner.activo !== true || state.owner.rol !== 'SUPER_ADMIN') fail('LIVE_OWNER_REQUIRED')
  if (!Array.isArray(state.areas) || state.areas.length !== DRAXTON_PAGE_ACL_ROWS
    || state.areas.some(area => !object(area) || typeof area.id !== 'string' || !area.id
      || typeof area.codigo !== 'string' || !area.codigo || typeof area.activo !== 'boolean')
    || new Set(state.areas.map(area => area.id)).size !== DRAXTON_PAGE_ACL_ROWS
    || new Set(state.areas.map(area => area.codigo)).size !== DRAXTON_PAGE_ACL_ROWS) fail('EXACT_CATALOG_REQUIRED')
  if (DRAXTON_PAGE_GRANTS.length !== 6 || new Set(DRAXTON_PAGE_GRANTS.map(grant => grant.codigo)).size !== 6
    || DRAXTON_PAGE_GRANTS.some(grant => grant.lectura !== true || grant.confirmar !== false || grant.exportar !== false
      || !state.areas.some(area => area.codigo === grant.codigo && area.activo)
      || !area4CodeIsBaseline(grant.codigo))) fail('ACTIVE_BASELINE_GRANTS_REQUIRED')
  const matches = area4RegistrySurfaceMatches()
  for (const grant of DRAXTON_PAGE_GRANTS) {
    if (AREA4_SECTION_REGISTRY.filter(section => section.areaCode === grant.codigo).length !== 1
      || !matches.some(match => match.section.areaCode === grant.codigo && match.baseline)
      || matches.some(match => match.section.areaCode === grant.codigo && !match.baseline)) fail('BASELINE_SECTION_REQUIRED')
  }
  if (!Array.isArray(state.targets) || state.targets.length !== DRAXTON_PAGE_TARGETS.length
    || new Set(state.targets.map(target => target.id)).size !== DRAXTON_PAGE_TARGETS.length) fail('CLOSED_TWO_TARGETS_REQUIRED')
  const names = new Set<string>()
  for (const target of state.targets) {
    if (!object(target) || !DRAXTON_PAGE_TARGETS.some(id => id === target.id)
      || typeof target.nombre !== 'string' || normalizePersonName(target.nombre) !== normalizePersonName(DRAXTON_PAGE_APPROVED_TARGET_NAMES[target.id])
      || names.has(normalizePersonName(target.nombre))) fail('TARGET_IDENTITY_NOT_APPROVED')
    names.add(normalizePersonName(target.nombre))
    if (target.activo !== true) fail('TARGET_INACTIVE')
    // Roles are bound for drift detection, not used to confer authority and never rewritten.
    if (typeof target.rol !== 'string' || !target.rol || !Array.isArray(target.roles)
      || target.roles.some(role => typeof role !== 'string') || typeof target.permisosArea4Vivos !== 'boolean'
      || !(target.perfilAsignado === null || typeof target.perfilAsignado === 'string')) fail('TARGET_STATE_INVALID')
    if (!Array.isArray(target.grants) || target.grants.length !== DRAXTON_PAGE_ACL_ROWS
      || new Set(target.grants.map(grant => grant.areaId)).size !== DRAXTON_PAGE_ACL_ROWS
      || new Set(target.grants.map(grant => grant.codigo)).size !== DRAXTON_PAGE_ACL_ROWS
      || target.grants.some(grant => !object(grant)
        || !state.areas.some(area => area.id === grant.areaId && area.codigo === grant.codigo)
        || [grant.lectura, grant.escritura, grant.confirmar, grant.exportar].some(flag => typeof flag !== 'boolean'))) fail('EXACT_TARGET_ACL_REQUIRED')
  }
}

/** Only owner 3, targets 5/7, their bounded ACL and the 122-row catalogue are read. */
export async function readDraxtonPageApplicationState(tx: Prisma.TransactionClient): Promise<DraxtonPageApplicationState> {
  try {
    const owner = await tx.usuarioAdmin.findUnique({ where: { id: DRAXTON_PAGE_OWNER_ID },
      select: { id: true, activo: true, rol: true } })
    if (!owner?.activo || owner.rol !== 'SUPER_ADMIN') fail('LIVE_OWNER_REQUIRED')
    const targets = await tx.usuarioAdmin.findMany({ where: { id: { in: [...DRAXTON_PAGE_TARGETS] } },
      take: DRAXTON_PAGE_TARGETS.length, orderBy: { id: 'asc' }, select: {
        id: true, nombre: true, activo: true, rol: true, roles: true, perfilAsignado: true, permisosArea4Vivos: true,
        permisos: { take: DRAXTON_PAGE_ACL_ROWS + 1, orderBy: { areaId: 'asc' }, select: {
          areaId: true, lectura: true, escritura: true, confirmar: true, exportar: true,
          area: { select: { codigo: true } },
        } },
      } })
    const areas = await tx.permisoArea.findMany({ take: DRAXTON_PAGE_ACL_ROWS + 1, orderBy: { codigo: 'asc' },
      select: { id: true, codigo: true, activo: true } })
    const state: DraxtonPageApplicationState = { owner, areas, targets: targets.map(target => ({
      id: target.id, nombre: target.nombre, activo: target.activo, rol: target.rol, roles: target.roles,
      perfilAsignado: target.perfilAsignado, permisosArea4Vivos: target.permisosArea4Vivos,
      grants: target.permisos.map(grant => ({ areaId: grant.areaId, codigo: grant.area.codigo,
        lectura: grant.lectura, escritura: grant.escritura, confirmar: grant.confirmar, exportar: grant.exportar })),
      latestAudit: null,
    })) }
    assertState(state)
    for (const target of state.targets) {
      const event = await tx.auditoriaPermisosArea4.findFirst({
        where: { objetivoUsuarioId: target.id, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, actorId: true, despues: true },
      })
      if (event) {
        const after: Record<string, unknown> = object(event.despues) ? event.despues : {}
        // Never retain before/after ACL JSON in the preview or application state.
        target.latestAudit = { id: event.id, actorId: event.actorId,
          usuarioId: typeof after.usuarioId === 'number' ? after.usuarioId : null,
          perfilAsignado: typeof after.perfilAsignado === 'string' ? after.perfilAsignado : null,
          permisosArea4Vivos: typeof after.permisosArea4Vivos === 'boolean' ? after.permisosArea4Vivos : null,
          revision: typeof after.revision === 'string' ? after.revision : null,
          sourceRevision: typeof after.sourceRevision === 'string' ? after.sourceRevision : null,
          deployedSha: typeof after.deployedSha === 'string' ? after.deployedSha : null,
          applicationRevision: typeof after.applicationRevision === 'string' ? after.applicationRevision : null }
      }
    }
    return state
  } catch (error) {
    if (error instanceof DraxtonPageApplicationError) throw error
    fail('APPLICATION_STATE_READ_FAILED')
  }
}

function applicationRevision(state: DraxtonPageApplicationState): string {
  return draxtonPageApplicationDigest({ profile: DRAXTON_PAGE_PROFILE, owner: {
    id: state.owner.id, activo: state.owner.activo, rol: state.owner.rol,
  }, targets: [...state.targets].sort((a, b) => a.id - b.id).map(target => ({
    id: target.id, nombre: normalizePersonName(target.nombre), activo: target.activo,
    rol: target.rol, roles: [...target.roles].sort(), perfilAsignado: target.perfilAsignado,
    permisosArea4Vivos: target.permisosArea4Vivos,
    grants: [...target.grants].sort((a, b) => a.areaId.localeCompare(b.areaId)).map(grant => ({
      areaId: grant.areaId, codigo: grant.codigo, lectura: grant.lectura, escritura: grant.escritura,
      confirmar: grant.confirmar, exportar: grant.exportar,
    })),
  })), areas: [...state.areas].sort((a, b) => a.codigo.localeCompare(b.codigo)).map(area => ({
    id: area.id, codigo: area.codigo, activo: area.activo,
  })), desired: DRAXTON_PAGE_GRANTS })
}
function liveRevision(target: DraxtonPageApplicationTarget): string {
  return draxtonPageRevision({ userId: target.id, activo: target.activo,
    permisosArea4Vivos: target.permisosArea4Vivos, perfilAsignado: target.perfilAsignado, grants: target.grants })
}
function counts(grants: readonly DraxtonPageApplicationGrant[]) {
  return { aclRows: grants.length, lectura: grants.filter(grant => grant.lectura).length,
    escritura: grants.filter(grant => grant.escritura).length, confirmar: grants.filter(grant => grant.confirmar).length,
    exportar: grants.filter(grant => grant.exportar).length }
}
function intendedGrants(state: DraxtonPageApplicationState): DraxtonPageApplicationGrant[] {
  return state.areas.map(area => {
    const expected = DRAXTON_PAGE_GRANTS.find(grant => grant.codigo === area.codigo)
    return { areaId: area.id, codigo: area.codigo, lectura: expected?.lectura ?? false,
      escritura: expected?.escritura ?? false, confirmar: false, exportar: false }
  })
}
/** Private metadata only: no raw ACL, email, credential, other user or business data. */
export function buildDraxtonPagePreview(state: DraxtonPageApplicationState) {
  assertState(state)
  const desired = intendedGrants(state)
  return { version: 1 as const, profile: DRAXTON_PAGE_PROFILE, revision: applicationRevision(state),
    rows: [...state.targets].sort((a, b) => a.id - b.id).map(target => ({
      userId: target.id, name: NAMES[target.id],
      hoy: { activo: target.activo, perfilAsignado: target.perfilAsignado, permisosArea4Vivos: target.permisosArea4Vivos,
        ...counts(target.grants), exactPageAcl: draxtonExactAcl(target.grants) },
      vera: { activo: target.activo, perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true,
        ...counts(desired), visiblePages: 7, allOtherPagesDenied: true },
    })),
  }
}
export type DraxtonPagePreview = ReturnType<typeof buildDraxtonPagePreview>

function assertApplyEnvironment(env: Record<string, string | undefined>): void {
  if (!draxtonStageEnvironment(env) || !usersApplyEnvironment(env).allowed
    || env.AREA4_OWNER_USER_ID !== String(DRAXTON_PAGE_OWNER_ID) || configuredArea4OwnerId(env) !== DRAXTON_PAGE_OWNER_ID
    || !usersApplyOriginAllowed(DRAXTON_PAGE_STAGING_ORIGIN, env)) fail('STAGING_APPLY_NOT_AUTHORIZED')
  // The contract binds the exact host/database; connection/session parameters are also closed here.
  const url = new URL(env.DATABASE_URL!)
  const parameters = [...url.searchParams.entries()]
  if (!url.password || url.hash || parameters.some(([key, value]) => key !== 'sslmode'
    || !['require', 'prefer', 'verify-full'].includes(value))
    || new Set(parameters.map(([key]) => key)).size !== parameters.length) fail('STAGING_DESTINATION_NOT_ALLOWED')
}
async function assertSqlIdentity(tx: Prisma.TransactionClient): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication,inet_server_port() AS port LIMIT 1`)
  const row = rows[0]
  if (rows.length !== 1 || !object(row) || row.db !== 'io_staging_finanzas' || row.usr !== 'io_staging_finanzas'
    || row.replication !== 'origin' || row.port !== 5432) fail('SQL_IDENTITY_MISMATCH')
}
function auditSnapshot(target: DraxtonPageApplicationTarget) {
  return { usuarioId: target.id, perfilAsignado: target.perfilAsignado, permisosArea4Vivos: target.permisosArea4Vivos,
    revision: liveRevision(target), grants: [...target.grants].sort((a, b) => a.codigo.localeCompare(b.codigo)).map(grant => ({
      areaId: grant.areaId, codigo: grant.codigo, lectura: grant.lectura, escritura: grant.escritura,
      confirmar: grant.confirmar, exportar: grant.exportar,
    })) }
}
function committedMatch(target: DraxtonPageApplicationTarget, input: DraxtonPageApplicationInput, revision: string): boolean {
  const audit = target.latestAudit
  return target.perfilAsignado === DRAXTON_PAGE_PROFILE && target.permisosArea4Vivos && draxtonExactAcl(target.grants)
    && audit !== null && audit.actorId === DRAXTON_PAGE_OWNER_ID && audit.usuarioId === target.id
    && audit.perfilAsignado === DRAXTON_PAGE_PROFILE && audit.permisosArea4Vivos === true
    && audit.revision === liveRevision(target) && audit.sourceRevision === input.confirmedRevision
    && audit.deployedSha === input.deployedSha && audit.applicationRevision === revision
}
function receipt(outcome: 'APPLIED' | 'IDEMPOTENT', input: DraxtonPageApplicationInput, revision: string, auditIds: string[]) {
  const applied = outcome === 'APPLIED'
  return { version: 1 as const, environment: 'STAGING_ONLY' as const, outcome,
    userIds: [...DRAXTON_PAGE_TARGETS], aclRowsPerUser: DRAXTON_PAGE_ACL_ROWS,
    positiveCodesPerUser: DRAXTON_PAGE_GRANTS.length, sourceRevision: input.confirmedRevision,
    revision, deployedSha: input.deployedSha, auditIds,
    writes: { users: applied ? DRAXTON_PAGE_TARGETS.length : 0,
      aclRows: applied ? DRAXTON_PAGE_TARGETS.length * (DRAXTON_PAGE_ACL_ROWS + DRAXTON_PAGE_GRANTS.length) : 0,
      audits: applied ? DRAXTON_PAGE_TARGETS.length : 0 } }
}
export type DraxtonPageApplicationReceipt = ReturnType<typeof receipt>

/** Exactly ONE transaction for both users; no flags, middleware bypass, external output or retries.
 * deployedSha is an operator attestation. Publication/tests/build/READY are a separate coordinator gate.
 */
export async function applyDraxtonPagePermissions(
  database: DraxtonPageApplicationDatabase, input: DraxtonPageApplicationInput,
  env: Record<string, string | undefined> = process.env,
): Promise<DraxtonPageApplicationReceipt> {
  try {
    if (!object(input) || Object.keys(input).length !== 3
      || Object.keys(input).some(key => !['actorId', 'confirmedRevision', 'deployedSha'].includes(key))
      || input.actorId !== DRAXTON_PAGE_OWNER_ID || typeof input.confirmedRevision !== 'string' || !HASH.test(input.confirmedRevision)
      || typeof input.deployedSha !== 'string' || !SHA.test(input.deployedSha)) fail('EXPLICIT_APPLICATION_CONFIRMATION_REQUIRED')
    assertApplyEnvironment(env)
    return await database.$transaction(async tx => {
      await assertSqlIdentity(tx)
      const before = await readDraxtonPageApplicationState(tx)
      const currentRevision = applicationRevision(before)
      // The only stale-check exception is a complete, committed receipt for this exact attestation.
      if (before.targets.every(target => committedMatch(target, input, currentRevision))) {
        return receipt('IDEMPOTENT', input, currentRevision, before.targets.map(target => target.latestAudit!.id))
      }
      if (currentRevision !== input.confirmedRevision) fail('STALE_REVISION')
      // Even a newly confirmed partial/fake marker cannot authorize a repair or re-attestation.
      if (before.targets.some(target => hasDraxtonPageMarker(target.perfilAsignado) || target.latestAudit !== null)) fail('PERSONAL_PROFILE_STATE_CONFLICT')
      const desired = intendedGrants(before)
      for (const target of before.targets) {
        const denied = await tx.permisoUsuario.updateMany({ where: { usuarioId: target.id },
          data: { lectura: false, escritura: false, confirmar: false, exportar: false } })
        if (denied.count !== DRAXTON_PAGE_ACL_ROWS) fail('ACL_WRITE_COUNT_MISMATCH')
        for (const grant of desired.filter(row => row.lectura)) {
          await tx.permisoUsuario.update({ where: { usuarioId_areaId: { usuarioId: target.id, areaId: grant.areaId } },
            data: { lectura: grant.lectura, escritura: grant.escritura, confirmar: false, exportar: false }, select: { areaId: true } })
        }
        await tx.usuarioAdmin.update({ where: { id: target.id },
          data: { perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true }, select: { id: true } })
      }
      const expected: DraxtonPageApplicationState = { owner: before.owner, areas: before.areas,
        targets: before.targets.map(target => ({ ...target, perfilAsignado: DRAXTON_PAGE_PROFILE,
          permisosArea4Vivos: true, grants: desired })) }
      const after = await readDraxtonPageApplicationState(tx)
      const revision = applicationRevision(after)
      if (revision !== applicationRevision(expected) || after.targets.some(target => !draxtonExactAcl(target.grants))) fail('POST_WRITE_STATE_MISMATCH')
      const auditIds: string[] = []
      for (const target of after.targets) {
        const original = before.targets.find(row => row.id === target.id)!
        const event = await appendArea4Audit(tx, { actorId: DRAXTON_PAGE_OWNER_ID, objetivoUsuarioId: target.id,
          operacion: 'PERMISO_CAMBIO', areaCodigo: null, origen: DRAXTON_PAGE_AUDIT_ORIGIN,
          antes: auditSnapshot(original), despues: { ...auditSnapshot(target), sourceRevision: input.confirmedRevision,
            deployedSha: input.deployedSha, applicationRevision: revision } })
        auditIds.push(event.id)
      }
      return receipt('APPLIED', input, revision, auditIds)
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5000, timeout: 30000 })
  } catch (error) {
    if (error instanceof DraxtonPageApplicationError) throw error
    if ((error as { code?: unknown } | null)?.code === 'P2034') fail('STALE_REVISION')
    fail('DRAXTON_PAGE_APPLICATION_FAILED')
  }
}
