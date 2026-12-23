import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { Session } from 'next-auth'
import { NextResponse, type NextRequest } from 'next/server'
import { configuredArea4OwnerId, type Area4Grant } from './policy'
import {
  DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_DENIED, DRAXTON_PRODUCTION_BINDING_HASH, DRAXTON_PRODUCTION_ORIGIN,
  DRAXTON_PAGE_SURFACES, DRAXTON_PAGE_GRANTS, draxtonProductionEnvironment, hasDraxtonPageMarker,
  DRAXTON_PRODUCTION_TARGET_BINDING_HINTS,
  draxtonExactAcl, draxtonApiCapability, draxtonHasIdentitySelector, draxtonActingReadAllows,
} from './draxton-page-contract'

export const DRAXTON_PAGE_AUDIT_ORIGIN = 'area4/production/draxton-pages/v1' as const
export const DRAXTON_PRODUCTION_RECEIPT_SCHEMA = 'area4.production.draxton-pages.receipt.v1' as const
export const DRAXTON_PRODUCTION_BEFORE_SCHEMA = 'area4.production.draxton-pages.before2.v1' as const
export type DraxtonPageDatabase = Pick<PrismaClient, 'usuarioAdmin' | 'permisoUsuario' | 'permisoArea' | 'auditoriaPermisosArea4' | '$queryRaw'>
export type DraxtonPageScope = Readonly<{
  userId: number; valid: boolean; email: string; revision: string; grants: readonly Area4Grant[];
  operationId?: string; bindingHash?: string; reason?: string
}>
export type DraxtonBinding = Readonly<{ ownerId: number; targets: readonly Readonly<{ id: number; identityHash: string }>[] }>
export type DraxtonFlags = Readonly<{ lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean }>
export type DraxtonPermissionState = DraxtonFlags & Readonly<{ id: string; areaId: string; codigo: string; activo: boolean }>
export type DraxtonOwnerState = Readonly<{ id: number; identityHash: string; activo: boolean; rol: string; roles: readonly string[] }>
export type DraxtonTargetState = Readonly<{
  userId: number; identityHash: string; activo: boolean; rol: string; roles: readonly string[];
  perfilAsignado: string | null; permisosArea4Vivos: boolean; rows: readonly DraxtonPermissionState[]
}>
export type DraxtonCatalogState = Readonly<{ id: string; codigo: string; activo: boolean }>
export type DraxtonProductionEvidence = Readonly<{
  backup: Readonly<{ verified: true; snapshotHash: string; archiveHash: string; verificationHash: string; verifiedAt: string }>;
  ready: Readonly<{ status: 'READY'; target: 'production'; origin: typeof DRAXTON_PRODUCTION_ORIGIN; deployedSha: string;
    deploymentId: string; proofHash: string; newReady: true }>;
  destination: Readonly<{ database: 'railway'; user: 'postgres'; proofHash: string }>;
  ownerIdentityHash: string
}>
export type DraxtonCreatedPermission = DraxtonPermissionState & Readonly<{ usuarioId: number; beforeExists: false }>
export type DraxtonProductionBefore2 = Readonly<{
  schema: typeof DRAXTON_PRODUCTION_BEFORE_SCHEMA; operationId: string; binding: DraxtonBinding; bindingHash: string;
  deployedSha: string; evidence: DraxtonProductionEvidence; owner: DraxtonOwnerState;
  catalog: readonly DraxtonCatalogState[]; targets: readonly DraxtonTargetState[];
  postStates: readonly DraxtonTargetState[]; createdRows: readonly DraxtonCreatedPermission[];
  priorAuditIds: readonly Readonly<{ userId: number; auditId: string | null }>[];
  confirmedRevision: string
}>
export type DraxtonProductionReceipt = Readonly<{
  schema: typeof DRAXTON_PRODUCTION_RECEIPT_SCHEMA; kind: 'APPLIED' | 'ROLLED_BACK'; operationId: string;
  usuarioId: number; binding: DraxtonBinding; bindingHash: string; deployedSha: string;
  before2: DraxtonProductionBefore2; before2Hash: string; revision: string; postRevision: string;
  durableBefore2: Readonly<{ before2Hash: string; fsynced: true; directoryFsynced: true; exclusive: true; mode: 384 }>;
  restoredRevision?: string; rollbackOfAuditIds?: readonly Readonly<{ userId: number; auditId: string }>[]
}>
export type DraxtonAuditRow = Readonly<{
  id: string; actorId: number; objetivoUsuarioId: number | null; operacion: string; origen: string | null;
  antes: unknown; despues: unknown; createdAt: Date
}>
export type DraxtonLiveSnapshot = Readonly<{
  owner: DraxtonOwnerState; catalog: readonly DraxtonCatalogState[]; targets: readonly DraxtonTargetState[];
  latestAuditIds: readonly Readonly<{ userId: number; auditId: string | null }>[]
}>

export function draxtonSha256(value: string): string { return createHash('sha256').update(value).digest('hex') }
/** Locale-independent canonical JSON, including PKs, false flags and null existence. */
export function draxtonCanonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(draxtonCanonicalJson).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return '{' + Object.keys(record).sort().map(k => JSON.stringify(k) + ':' + draxtonCanonicalJson(record[k])).join(',') + '}'
  }
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new Error('DRAXTON_NON_JSON_EVIDENCE')
  return encoded
}
export function draxtonStateHash(value: unknown): string { return draxtonSha256(draxtonCanonicalJson(value)) }
export function draxtonIdentityHash(nombre: string, email: string): string {
  const normalize = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
  return draxtonSha256(normalize(nombre) + '\n' + normalize(email))
}
/** Binding format intentionally uses JSON.stringify and precisely this property order. */
export function draxtonBindingHash(binding: DraxtonBinding): string {
  return draxtonSha256(JSON.stringify({ ownerId: binding.ownerId,
    targets: [...binding.targets].sort((a, b) => a.id - b.id).map(t => ({ id: t.id, identityHash: t.identityHash })) }))
}
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const positiveId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
export function draxtonHasReceiptNamespace(value: unknown): boolean {
  if (!object(value)) return false
  return typeof value.schema === 'string' && value.schema.includes('draxton-pages')
    || object(value.before2) && typeof value.before2.schema === 'string' && value.before2.schema.includes('draxton-pages')
}
/** Explicit synthetic digest is permitted only in this pure predicate; runtime never supplies one. */
export function draxtonBindingValid(value: unknown, ownerId: number | null, expectedBindingHash: string = DRAXTON_PRODUCTION_BINDING_HASH): value is DraxtonBinding {
  if (!object(value) || !positiveId(value.ownerId) || value.ownerId !== ownerId || !Array.isArray(value.targets) || value.targets.length !== 2) return false
  if (!value.targets.every(t => object(t) && positiveId(t.id) && t.id !== ownerId && hash(t.identityHash))) return false
  const binding = value as unknown as DraxtonBinding
  return new Set(binding.targets.map(t => t.id)).size === 2 && new Set(binding.targets.map(t => t.identityHash)).size === 2
    && hash(expectedBindingHash) && draxtonBindingHash(binding) === expectedBindingHash
}
export function draxtonEvidenceValid(v: unknown, deployedSha: string): v is DraxtonProductionEvidence {
  if (!object(v) || !object(v.backup) || !object(v.ready) || !object(v.destination)) return false
  return /^[a-f0-9]{40}$/.test(deployedSha) && v.backup.verified === true && hash(v.backup.snapshotHash)
    && hash(v.backup.archiveHash) && hash(v.backup.verificationHash) && typeof v.backup.verifiedAt === 'string'
    && Number.isFinite(Date.parse(v.backup.verifiedAt)) && v.ready.status === 'READY' && v.ready.newReady === true
    && v.ready.target === 'production' && v.ready.origin === DRAXTON_PRODUCTION_ORIGIN && v.ready.deployedSha === deployedSha
    && typeof v.ready.deploymentId === 'string' && v.ready.deploymentId.length > 0 && hash(v.ready.proofHash)
    && v.destination.database === 'railway' && v.destination.user === 'postgres' && hash(v.destination.proofHash) && hash(v.ownerIdentityHash)
}
export function draxtonPageRevision(input: { userId: number; activo: boolean; permisosArea4Vivos: boolean; perfilAsignado: string | null; grants: readonly Area4Grant[] }): string {
  return draxtonStateHash({ userId: input.userId, activo: input.activo, permisosArea4Vivos: input.permisosArea4Vivos,
    perfilAsignado: input.perfilAsignado, grants: input.grants.map(g => ({ codigo: g.codigo, lectura: g.lectura,
      escritura: g.escritura, confirmar: g.confirmar, exportar: g.exportar })).sort((a, b) => a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0) })
}
export function draxtonTargetRevision(state: DraxtonTargetState): string { return draxtonStateHash(state) }
export function draxtonSnapshotRevision(snapshot: DraxtonLiveSnapshot): string { return draxtonStateHash(snapshot) }
export function draxtonPostRevision(states: readonly DraxtonTargetState[]): string { return draxtonStateHash(states) }
export function draxtonTargetExact(state: DraxtonTargetState): boolean {
  return state.activo && state.permisosArea4Vivos && state.perfilAsignado === DRAXTON_PAGE_PROFILE
    && state.rows.length === 10 && new Set(state.rows.map(r => r.id)).size === state.rows.length
    && new Set(state.rows.map(r => r.areaId)).size === state.rows.length && draxtonExactAcl(state.rows)
    && state.rows.every(r => !r.lectura || r.activo)
}
function targetShape(v: unknown): v is DraxtonTargetState {
  return object(v) && positiveId(v.userId) && hash(v.identityHash) && typeof v.activo === 'boolean'
    && typeof v.rol === 'string' && Array.isArray(v.roles) && v.roles.every(r => typeof r === 'string')
    && (v.perfilAsignado === null || typeof v.perfilAsignado === 'string') && typeof v.permisosArea4Vivos === 'boolean'
    && Array.isArray(v.rows) && v.rows.every(r => object(r) && typeof r.id === 'string' && r.id.length > 0
      && typeof r.areaId === 'string' && r.areaId.length > 0 && typeof r.codigo === 'string'
      && ['activo', 'lectura', 'escritura', 'confirmar', 'exportar'].every(k => typeof r[k] === 'boolean'))
}
export function draxtonBefore2Valid(value: unknown, ownerId: number | null, expectedBindingHash: string = DRAXTON_PRODUCTION_BINDING_HASH): value is DraxtonProductionBefore2 {
  try { return draxtonBefore2ShapeValid(value, ownerId, expectedBindingHash) } catch { return false }
}
function draxtonBefore2ShapeValid(value: unknown, ownerId: number | null, expectedBindingHash: string): value is DraxtonProductionBefore2 {
  if (!object(value) || value.schema !== DRAXTON_PRODUCTION_BEFORE_SCHEMA || typeof value.operationId !== 'string'
    || !/^[A-Za-z0-9_-]{16,128}$/.test(value.operationId) || !draxtonBindingValid(value.binding, ownerId, expectedBindingHash)
    || value.bindingHash !== expectedBindingHash || typeof value.deployedSha !== 'string' || !draxtonEvidenceValid(value.evidence, value.deployedSha)
    || !object(value.owner) || value.owner.id !== ownerId || value.owner.activo !== true || value.owner.rol !== 'SUPER_ADMIN'
    || value.owner.identityHash !== value.evidence.ownerIdentityHash || !Array.isArray(value.owner.roles)
    || !value.owner.roles.every(r => typeof r === 'string')
    || !Array.isArray(value.catalog) || !value.catalog.every(a => object(a) && typeof a.id === 'string' && typeof a.codigo === 'string' && typeof a.activo === 'boolean')
    || !Array.isArray(value.targets) || value.targets.length !== 2 || !value.targets.every(targetShape)
    || !Array.isArray(value.postStates) || value.postStates.length !== 2 || !value.postStates.every(targetShape)
    || !Array.isArray(value.createdRows) || value.createdRows.length !== 4 || !Array.isArray(value.priorAuditIds)
    || value.priorAuditIds.length !== 2 || !hash(value.confirmedRevision)) return false
  const b = value as unknown as DraxtonProductionBefore2
  if (new Set(b.catalog.map(a => a.codigo)).size !== b.catalog.length || new Set(b.catalog.map(a => a.id)).size !== b.catalog.length
    || new Set(b.createdRows.map(r => r.id)).size !== 4 || !DRAXTON_PAGE_GRANTS.every(g => b.catalog.some(a => a.codigo === g.codigo && a.activo))) return false
  for (const bindingTarget of b.binding.targets) {
    const before = b.targets.filter(t => t.userId === bindingTarget.id)
    const post = b.postStates.filter(t => t.userId === bindingTarget.id)
    if (before.length !== 1 || post.length !== 1 || before[0].identityHash !== bindingTarget.identityHash
      || before[0].rows.length !== 8 || !before[0].activo || before[0].permisosArea4Vivos || before[0].rol === 'SUPER_ADMIN'
      || !draxtonTargetExact(post[0]) || b.priorAuditIds.filter(p => p.userId === bindingTarget.id && (p.auditId === null || typeof p.auditId === 'string')).length !== 1) return false
    if (new Set(before[0].rows.map(r => r.id)).size !== 8 || new Set(before[0].rows.map(r => r.areaId)).size !== 8) return false
    const own = b.createdRows.filter(r => r.usuarioId === bindingTarget.id)
    if (own.length !== 2 || !['empleado.portal', 'empleado.peticiones'].every(c => own.some(r => r.codigo === c && r.beforeExists === false))) return false
    const desiredRows: DraxtonPermissionState[] = [...before[0].rows.map(r => {
      const e = DRAXTON_PAGE_GRANTS.find(g => g.codigo === r.codigo)
      return { ...r, lectura: e?.lectura ?? false, escritura: e?.escritura ?? false, confirmar: false, exportar: false }
    }), ...own.map(({ usuarioId: _user, beforeExists: _exists, ...r }) => r)].sort((a, c) => a.id < c.id ? -1 : a.id > c.id ? 1 : 0)
    const expected = { ...before[0], perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true, rows: desiredRows }
    if (draxtonTargetRevision(expected) !== draxtonTargetRevision(post[0])) return false
    for (const r of [...before[0].rows, ...own]) {
      if (!b.catalog.some(a => a.id === r.areaId && a.codigo === r.codigo && a.activo === r.activo)) return false
    }
    if (own.some(r => before[0].rows.some(old => old.id === r.id || old.areaId === r.areaId))) return false
  }
  return b.confirmedRevision === draxtonSnapshotRevision({ owner: b.owner, catalog: b.catalog, targets: b.targets, latestAuditIds: b.priorAuditIds })
}
export function draxtonParseReceipt(value: unknown, ownerId: number | null, expectedBindingHash: string = DRAXTON_PRODUCTION_BINDING_HASH): DraxtonProductionReceipt | null {
  try {
    if (!object(value) || value.schema !== DRAXTON_PRODUCTION_RECEIPT_SCHEMA || !['APPLIED', 'ROLLED_BACK'].includes(String(value.kind))
      || !positiveId(value.usuarioId) || !draxtonBefore2Valid(value.before2, ownerId, expectedBindingHash)
      || !draxtonBindingValid(value.binding, ownerId, expectedBindingHash) || value.bindingHash !== expectedBindingHash
      || value.operationId !== value.before2.operationId || value.deployedSha !== value.before2.deployedSha
      || value.before2Hash !== draxtonStateHash(value.before2) || value.postRevision !== draxtonPostRevision(value.before2.postStates)
      || !object(value.durableBefore2) || value.durableBefore2.before2Hash !== value.before2Hash
      || value.durableBefore2.fsynced !== true || value.durableBefore2.directoryFsynced !== true
      || value.durableBefore2.exclusive !== true || value.durableBefore2.mode !== 0o600
      || !value.binding.targets.some(t => t.id === value.usuarioId)) return null
    const r = value as unknown as DraxtonProductionReceipt
    const state = (r.kind === 'APPLIED' ? r.before2.postStates : r.before2.targets).find(t => t.userId === r.usuarioId)
    if (!state || r.revision !== draxtonTargetRevision(state)) return null
    if (r.kind === 'ROLLED_BACK' && (r.restoredRevision !== draxtonPostRevision(r.before2.targets)
      || !Array.isArray(r.rollbackOfAuditIds) || r.rollbackOfAuditIds.length !== 2
      || !r.binding.targets.every(t => r.rollbackOfAuditIds!.filter(a => a.userId === t.id && typeof a.auditId === 'string' && a.auditId.length > 0).length === 1)
      || new Set(r.rollbackOfAuditIds.map(a => a.auditId)).size !== 2)) return null
    return r
  } catch { return null }
}
export const DRAXTON_AUDIT_SELECT = { id: true, actorId: true, objetivoUsuarioId: true, operacion: true, origen: true, antes: true, despues: true, createdAt: true } as const
export const DRAXTON_AUDIT_ORDER = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
export const DRAXTON_USER_SELECT = { id: true, nombre: true, email: true, activo: true, rol: true, roles: true, perfilAsignado: true, permisosArea4Vivos: true } as const
export const DRAXTON_PERMISSION_SELECT = { id: true, areaId: true, lectura: true, escritura: true, confirmar: true, exportar: true,
  area: { select: { codigo: true, activo: true } } } as const

/** No fabricated Stage flags: query the actual connection's identity on every native operation. */
export async function draxtonAssertProductionDatabase(database: Pick<PrismaClient, '$queryRaw'>): Promise<void> {
  if (!draxtonProductionEnvironment()) throw new Error('DRAXTON_NOT_PRODUCTION')
  const rows = await database.$queryRaw<Array<{ database_name: string; database_user: string }>>(Prisma.sql`
    SELECT current_database() AS database_name, current_user AS database_user LIMIT 1
  `)
  if (rows.length !== 1 || rows[0].database_name !== 'railway' || rows[0].database_user !== 'postgres') throw new Error('DRAXTON_LIVE_DESTINATION_MISMATCH')
}
export async function draxtonReadLiveSnapshot(database: DraxtonPageDatabase, binding: DraxtonBinding): Promise<DraxtonLiveSnapshot> {
  const owner = await database.usuarioAdmin.findUnique({ where: { id: binding.ownerId }, select: DRAXTON_USER_SELECT })
  if (!owner) throw new Error('DRAXTON_OWNER_MISSING')
  const catalog = await database.permisoArea.findMany({ select: { id: true, codigo: true, activo: true }, orderBy: { id: 'asc' } })
  const targets: DraxtonTargetState[] = []
  const latestAuditIds: Array<{ userId: number; auditId: string | null }> = []
  for (const t of [...binding.targets].sort((a, b) => a.id - b.id)) {
    const user = await database.usuarioAdmin.findUnique({ where: { id: t.id }, select: DRAXTON_USER_SELECT })
    if (!user) throw new Error('DRAXTON_TARGET_MISSING')
    const rows = await database.permisoUsuario.findMany({ where: { usuarioId: t.id }, select: DRAXTON_PERMISSION_SELECT, orderBy: { id: 'asc' } })
    const latest = await database.auditoriaPermisosArea4.findFirst({ where: { objetivoUsuarioId: t.id }, orderBy: DRAXTON_AUDIT_ORDER, select: { id: true } })
    targets.push({ userId: user.id, identityHash: draxtonIdentityHash(user.nombre, user.email), activo: user.activo,
      rol: user.rol, roles: [...user.roles], perfilAsignado: user.perfilAsignado, permisosArea4Vivos: user.permisosArea4Vivos,
      rows: rows.map(({ area, ...r }) => ({ ...r, codigo: area.codigo, activo: area.activo })) })
    latestAuditIds.push({ userId: t.id, auditId: latest?.id ?? null })
  }
  return { owner: { id: owner.id, identityHash: draxtonIdentityHash(owner.nombre, owner.email), activo: owner.activo, rol: owner.rol, roles: [...owner.roles] }, catalog, targets, latestAuditIds }
}

/** Both complete receipts, exact live state, and no intervening lineage are mandatory. */
export function draxtonReceiptPairValid(audits: readonly DraxtonAuditRow[], live: DraxtonLiveSnapshot, kind: 'APPLIED' | 'ROLLED_BACK',
  operationId: string, ownerId: number | null, expectedBindingHash: string = DRAXTON_PRODUCTION_BINDING_HASH): boolean {
  const matching = audits.flatMap(a => {
    const r = draxtonParseReceipt(a.despues, ownerId, expectedBindingHash)
    return r && r.operationId === operationId && r.kind === kind ? [{ a, r }] : []
  })
  if (matching.length !== 2 || new Set(matching.map(m => m.a.objetivoUsuarioId)).size !== 2) return false
  const first = matching[0].r
  if (draxtonStateHash(live.owner) !== draxtonStateHash(first.before2.owner)
    || draxtonStateHash(live.catalog) !== draxtonStateHash(first.before2.catalog)) return false
  const expectedStates = kind === 'APPLIED' ? first.before2.postStates : first.before2.targets
  if (draxtonPostRevision(live.targets) !== draxtonPostRevision(expectedStates)) return false
  for (const { a, r } of matching) {
    if (a.origen !== DRAXTON_PAGE_AUDIT_ORIGIN || a.operacion !== 'PERMISO_CAMBIO' || a.actorId !== ownerId
      || a.objetivoUsuarioId !== r.usuarioId || r.before2Hash !== first.before2Hash
      || draxtonStateHash(a.antes) !== r.before2Hash
      || live.latestAuditIds.find(t => t.userId === r.usuarioId)?.auditId !== a.id) return false
    const priorId = r.before2.priorAuditIds.find(p => p.userId === r.usuarioId)?.auditId
    if (priorId && !audits.some(old => old.id === priorId && old.objetivoUsuarioId === r.usuarioId)) return false
    if (kind === 'ROLLED_BACK') {
      for (const ref of r.rollbackOfAuditIds!) {
        const original = audits.find(old => old.id === ref.auditId)
        const applied = original && draxtonParseReceipt(original.despues, ownerId, expectedBindingHash)
        if (!original || !applied || original.origen !== DRAXTON_PAGE_AUDIT_ORIGIN || original.operacion !== 'PERMISO_CAMBIO'
          || original.actorId !== ownerId || original.objetivoUsuarioId !== ref.userId || applied.usuarioId !== ref.userId
          || applied.kind !== 'APPLIED' || applied.operationId !== operationId || applied.before2Hash !== r.before2Hash
          || draxtonStateHash(original.antes) !== r.before2Hash) return false
      }
      if (draxtonStateHash(r.rollbackOfAuditIds) !== draxtonStateHash(first.rollbackOfAuditIds)) return false
    }
  }
  const own = audits.filter(a => (a.origen?.includes('draxton-pages') || draxtonHasReceiptNamespace(a.despues) || draxtonHasReceiptNamespace(a.antes)) && a.objetivoUsuarioId !== null
    && first.binding.targets.some(t => t.id === a.objetivoUsuarioId))
  // No duplicate, partial, alien namespace or malformed receipt may disappear in parsing.
  if (own.some(a => !draxtonParseReceipt(a.despues, ownerId, expectedBindingHash))) return false
  if (own.some(a => draxtonParseReceipt(a.despues, ownerId, expectedBindingHash)!.operationId !== operationId)) return false
  if (kind === 'APPLIED' && own.some(a => {
    const r = draxtonParseReceipt(a.despues, ownerId, expectedBindingHash)!
    return r.operationId === operationId && r.kind === 'ROLLED_BACK'
  })) return false
  if (kind === 'ROLLED_BACK' && own.filter(a => {
    const r = draxtonParseReceipt(a.despues, ownerId, expectedBindingHash)!
    return r.operationId === operationId && r.kind === 'APPLIED'
  }).length !== 2) return false
  return true
}

export function draxtonPersonalProfileValid(input: Readonly<{
  state: DraxtonTargetState; ownerId: number | null; binding: unknown; audited: unknown; positiveAreasActive: boolean
}>, expectedBindingHash: string = DRAXTON_PRODUCTION_BINDING_HASH): boolean {
  const receipt = draxtonParseReceipt(input.audited, input.ownerId, expectedBindingHash)
  return draxtonBindingValid(input.binding, input.ownerId, expectedBindingHash) && input.binding.targets.some(t => t.id === input.state.userId && t.identityHash === input.state.identityHash)
    && draxtonTargetExact(input.state) && input.positiveAreasActive && receipt?.kind === 'APPLIED'
    && receipt.usuarioId === input.state.userId && receipt.revision === draxtonTargetRevision(input.state)
}

type DraxtonScopeUser = Readonly<{
  id: number; nombre: string; email: string; activo: boolean; rol: string; roles: readonly string[];
  perfilAsignado: string | null; permisosArea4Vivos: boolean
}>
type DraxtonScopePermission = Readonly<{
  usuarioId: number; id: string; areaId: string; lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean;
  area: Readonly<{ codigo: string; activo: boolean }>
}>
type DraxtonScopeAuditJson = Omit<DraxtonAuditRow, 'createdAt'> & Readonly<{ createdAt: string }>
type DraxtonScopeEvidence = Readonly<{
  ownerId: number | null; requestedUser: DraxtonScopeUser | null; users: readonly DraxtonScopeUser[];
  permissions: readonly DraxtonScopePermission[]; catalog: readonly DraxtonCatalogState[]; history: readonly DraxtonAuditRow[]
}>
function draxtonScopeUserShape(v: unknown): v is DraxtonScopeUser {
  return object(v) && positiveId(v.id) && typeof v.nombre === 'string' && typeof v.email === 'string'
    && typeof v.activo === 'boolean' && typeof v.rol === 'string' && Array.isArray(v.roles)
    && v.roles.every(r => typeof r === 'string') && (v.perfilAsignado === null || typeof v.perfilAsignado === 'string')
    && typeof v.permisosArea4Vivos === 'boolean'
}
function draxtonScopePermissionShape(v: unknown): v is DraxtonScopePermission {
  return object(v) && positiveId(v.usuarioId) && typeof v.id === 'string' && v.id.length > 0
    && typeof v.areaId === 'string' && v.areaId.length > 0
    && ['lectura', 'escritura', 'confirmar', 'exportar'].every(k => typeof v[k] === 'boolean')
    && object(v.area) && typeof v.area.codigo === 'string' && typeof v.area.activo === 'boolean'
}
function draxtonScopeCatalogShape(v: unknown): v is DraxtonCatalogState {
  return object(v) && typeof v.id === 'string' && typeof v.codigo === 'string' && typeof v.activo === 'boolean'
}
function draxtonScopeAuditShape(v: unknown): v is DraxtonScopeAuditJson {
  return object(v) && typeof v.id === 'string' && v.id.length > 0 && typeof v.actorId === 'number' && Number.isSafeInteger(v.actorId)
    && (v.objetivoUsuarioId === null || positiveId(v.objetivoUsuarioId)) && typeof v.operacion === 'string'
    && (v.origen === null || typeof v.origen === 'string') && 'antes' in v && 'despues' in v
    && typeof v.createdAt === 'string' && Number.isFinite(Date.parse(v.createdAt))
}

/** Scope-only, one statement snapshot. Never used by native apply/rollback.
 * Full history for the requested ID (even non-hints) and both hints, with no namespace/origin filter.
 * Aggregate each independent relation before combining; relation PKs are projected literally.
 */
async function draxtonReadScopeEvidence(database: DraxtonPageDatabase, userId: number, ownerId: number | null): Promise<DraxtonScopeEvidence> {
  const [first, second] = DRAXTON_PRODUCTION_TARGET_BINDING_HINTS
  const result = await database.$queryRaw<unknown>(Prisma.sql`
    SELECT
      (SELECT coalesce(json_agg(row_to_json(u)), '[]'::json)
         FROM (SELECT id, nombre, email, activo, rol, roles, perfil_asignado AS "perfilAsignado",
                      permisos_area4_vivos AS "permisosArea4Vivos"
                 FROM usuarios_admin WHERE id IN (${userId}, ${ownerId}, ${first.id}, ${second.id})) AS u) AS users,
      (SELECT coalesce(json_agg(row_to_json(p) ORDER BY p.id ASC), '[]'::json)
         FROM (SELECT p.usuario_id AS "usuarioId", p.id, p.area_id AS "areaId",
                      p.lectura, p.escritura, p.confirmar, p.exportar,
                      jsonb_build_object('codigo', a.codigo, 'activo', a.activo) AS area
                 FROM permiso_usuarios AS p LEFT JOIN permiso_areas AS a ON a.id = p.area_id
                WHERE p.usuario_id IN (${first.id}, ${second.id})) AS p) AS permissions,
      (SELECT coalesce(json_agg(row_to_json(c) ORDER BY c.id ASC), '[]'::json)
         FROM (SELECT id, codigo, activo FROM permiso_areas) AS c) AS catalog,
      (SELECT coalesce(json_agg(row_to_json(h) ORDER BY h."createdAt" DESC, h.id DESC), '[]'::json)
         FROM (SELECT id, actor_id AS "actorId", objetivo_usuario_id AS "objetivoUsuarioId", operacion,
                      origen, antes, despues, created_at AS "createdAt"
                 FROM auditoria_permisos_area4
                WHERE objetivo_usuario_id IN (${userId}, ${first.id}, ${second.id})) AS h) AS history
  `)
  if (!Array.isArray(result) || result.length !== 1 || !object(result[0])) throw new Error('DRAXTON_SCOPE_EVIDENCE_SHAPE')
  const raw = result[0]
  if (!Array.isArray(raw.users) || !raw.users.every(draxtonScopeUserShape)
    || !Array.isArray(raw.permissions) || !raw.permissions.every(draxtonScopePermissionShape)
    || !Array.isArray(raw.catalog) || !raw.catalog.every(draxtonScopeCatalogShape)
    || !Array.isArray(raw.history) || !raw.history.every(draxtonScopeAuditShape)) throw new Error('DRAXTON_SCOPE_EVIDENCE_SHAPE')
  const users: DraxtonScopeUser[] = raw.users
  const permissions: DraxtonScopePermission[] = raw.permissions
  const catalog: DraxtonCatalogState[] = raw.catalog
  const auditJson: DraxtonScopeAuditJson[] = raw.history
  const userIds = new Set([userId, ownerId, first.id, second.id])
  const historyIds = new Set([userId, first.id, second.id])
  if (users.some(u => !userIds.has(u.id)) || new Set(users.map(u => u.id)).size !== users.length
    || permissions.some(p => p.usuarioId !== first.id && p.usuarioId !== second.id)
    || new Set(permissions.map(p => p.id)).size !== permissions.length
    || new Set(catalog.map(a => a.id)).size !== catalog.length
    || auditJson.some(a => a.objetivoUsuarioId === null || !historyIds.has(a.objetivoUsuarioId))
    || new Set(auditJson.map(a => a.id)).size !== auditJson.length) throw new Error('DRAXTON_SCOPE_EVIDENCE_COVERAGE')
  // SQL orders at PostgreSQL timestamp precision. Do not re-sort after JS millisecond conversion.
  const history: DraxtonAuditRow[] = auditJson.map(a => ({ ...a, createdAt: new Date(a.createdAt) }))
  return { ownerId, requestedUser: users.find(u => u.id === userId) ?? null, users, permissions, catalog, history }
}

/** Parsed binding must be exactly covered by this statement's server-selected owner and pair. */
function draxtonScopeLiveSnapshot(evidence: DraxtonScopeEvidence, binding: DraxtonBinding): DraxtonLiveSnapshot {
  const hints = DRAXTON_PRODUCTION_TARGET_BINDING_HINTS
  if (binding.ownerId !== evidence.ownerId || binding.targets.length !== hints.length
    || new Set(binding.targets.map(t => t.id)).size !== hints.length
    || !binding.targets.every(t => hints.some(h => h.id === t.id && h.identityHash === t.identityHash))) {
    throw new Error('DRAXTON_SCOPE_BINDING_NOT_COVERED')
  }
  const owner = evidence.users.find(u => u.id === binding.ownerId)
  if (!owner) throw new Error('DRAXTON_OWNER_MISSING')
  const targets: DraxtonTargetState[] = []
  const latestAuditIds: Array<{ userId: number; auditId: string | null }> = []
  for (const t of [...binding.targets].sort((a, b) => a.id - b.id)) {
    const user = evidence.users.find(u => u.id === t.id)
    if (!user) throw new Error('DRAXTON_TARGET_MISSING')
    const rows = evidence.permissions.filter(p => p.usuarioId === t.id)
    targets.push({ userId: user.id, identityHash: draxtonIdentityHash(user.nombre, user.email), activo: user.activo,
      rol: user.rol, roles: [...user.roles], perfilAsignado: user.perfilAsignado, permisosArea4Vivos: user.permisosArea4Vivos,
      rows: rows.map(({ usuarioId: _userId, area, ...r }) => ({ ...r, codigo: area.codigo, activo: area.activo })) })
    // History includes EVERY audit of each target, in the same order as DRAXTON_AUDIT_ORDER.
    latestAuditIds.push({ userId: t.id, auditId: evidence.history.find(a => a.objetivoUsuarioId === t.id)?.id ?? null })
  }
  return { owner: { id: owner.id, identityHash: draxtonIdentityHash(owner.nombre, owner.email), activo: owner.activo,
    rol: owner.rol, roles: [...owner.roles] }, catalog: evidence.catalog, targets, latestAuditIds }
}

/** null exclusively means no identifiable namespace/receipt, or fully proven compensation to the prior state. */
export async function readDraxtonPageScope(database: DraxtonPageDatabase, userId: number): Promise<DraxtonPageScope | null> {
  const invalid = (reason: string, email = '', revision = '', grants: readonly Area4Grant[] = []): DraxtonPageScope => ({ userId, valid: false, email, revision, grants, reason })
  if (!positiveId(userId)) return invalid('INVALID_LIVE_ID')
  let identifiable = false
  try {
    const ownerId = configuredArea4OwnerId()
    const evidence = await draxtonReadScopeEvidence(database, userId, ownerId)
    const user = evidence.requestedUser
    const identityHash = user && typeof user.nombre === 'string' && typeof user.email === 'string'
      ? draxtonIdentityHash(user.nombre, user.email) : null
    // ID or identity overlap is only a denial signal; mismatches never enable legacy or grant access.
    const targetHint = DRAXTON_PRODUCTION_TARGET_BINDING_HINTS.find(t => t.id === userId || t.identityHash === identityHash)
    const ownHistory = evidence.history.filter(a => a.objetivoUsuarioId === userId)
    const namespace = ownHistory.find(a => a.origen?.includes('draxton-pages')
      || draxtonHasReceiptNamespace(a.despues) || draxtonHasReceiptNamespace(a.antes))
    identifiable = hasDraxtonPageMarker(user?.perfilAsignado) || !!namespace
      || !!(targetHint && user?.permisosArea4Vivos === true)
    if (!identifiable) return null
    const sourceBindingValid = !targetHint || draxtonBindingValid({ ownerId, targets: DRAXTON_PRODUCTION_TARGET_BINDING_HINTS }, ownerId)
    if (!user || !namespace) return invalid('MARKER_OR_RECEIPT_MISSING', user?.email)
    if (!sourceBindingValid) return invalid('CONFIGURED_SOURCE_BINDING_INVALID', user.email)
    if (targetHint && (targetHint.id !== userId || targetHint.identityHash !== identityHash)) return invalid('SOURCE_TARGET_IDENTITY_MISMATCH', user.email)
    await draxtonAssertProductionDatabase(database)
    const receipt = draxtonParseReceipt(namespace.despues, ownerId)
    if (!receipt) return invalid('INVALID_BINDING_OR_RECEIPT', user.email)
    const live = draxtonScopeLiveSnapshot(evidence, receipt.binding)
    const state = live.targets.find(t => t.userId === userId)
    if (!state) return invalid('NOT_BOUND_LIVE_TARGET', user.email)
    if (draxtonIdentityHash(user.nombre, user.email) !== state.identityHash) return invalid('LIVE_EMAIL_IDENTITY_RACE', user.email)
    const grants: Area4Grant[] = state.rows.map(r => ({ codigo: r.codigo, lectura: r.lectura, escritura: r.escritura, confirmar: r.confirmar, exportar: r.exportar }))
    const revision = draxtonPageRevision({ ...state, grants })
    const audits = evidence.history.filter(a => receipt.binding.targets.some(t => t.id === a.objetivoUsuarioId))
    if (!draxtonReceiptPairValid(audits, live, receipt.kind, receipt.operationId, ownerId)) return invalid('PAIR_STATE_OR_LINEAGE_INVALID', user.email, revision, grants)
    if (receipt.kind === 'ROLLED_BACK') return null
    if (!draxtonPersonalProfileValid({ state, ownerId, binding: receipt.binding, audited: receipt,
      positiveAreasActive: state.rows.every(r => !r.lectura || r.activo) })) return invalid('LIVE_PROFILE_INVALID', user.email, revision, grants)
    return { userId, valid: true, email: user.email, revision, grants, operationId: receipt.operationId, bindingHash: receipt.bindingHash }
  } catch {
    // Failed reads are never evidence of non-adoption, including Own wrappers.
    return invalid(identifiable ? 'IDENTIFIABLE_SCOPE_UNAVAILABLE' : 'SCOPE_UNAVAILABLE')
  }
}
export function draxtonScopeCapability(scope: DraxtonPageScope, code: string, capability: 'lectura' | 'escritura'): boolean {
  return scope.valid && scope.grants.some(g => g.codigo === code && g.lectura && g[capability] === true)
}
export type DraxtonOperationalAuthorization = null | Readonly<{ ok: false; response: NextResponse }> | Readonly<{ ok: true; scope: DraxtonPageScope; session: Session }>
/** Effective native session only. Acting additionally requires the proxy MAC and native ledger revalidation. */
export async function authorizeDraxtonOperationalRequest(database: DraxtonPageDatabase, request: NextRequest, capability?: 'lectura' | 'escritura'): Promise<DraxtonOperationalAuthorization> {
  const deny = (): Exclude<DraxtonOperationalAuthorization, null | { ok: true }> => ({ ok: false, response: NextResponse.json({ error: DRAXTON_PAGE_DENIED },
    { status: 403, headers: { 'Cache-Control': 'private, no-store' } }) })
  try {
    // Native token and MAC must precede every ordinary early-null/session/scope path.
    const { resolveSignedImpersonationContext } = await import('@/lib/impersonation-context')
    const context = resolveSignedImpersonationContext(request.headers.get('x-io-impersonation-context'))
    if (context.status === 'invalid' || request.headers.has('x-io-acting-session')) return deny()
    const [{ getToken }, { resolveLiveImpersonation, nextAuthSessionCookieName }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation'),
    ])
    const cookieName = nextAuthSessionCookieName()
    const decodedToken = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName })
    const nativeCredential = request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))
      || /^Bearer\s/i.test(request.headers.get('authorization') || '')
    if (!decodedToken && nativeCredential) return deny()
    const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('@/lib/auth')])
    const session = await getServerSession(authOptions)
    const identifiableActing = Boolean(decodedToken?.impersonation) || Boolean(session?.impersonation) || context.status !== 'absent'
    if (!session?.user || session.user.userType !== 'admin') return identifiableActing ? deny() : null
    const scope = await readDraxtonPageScope(database, Number(session.user.id))
    if (scope === null) return identifiableActing ? deny() : null
    if (!scope.valid || scope.userId !== Number(session.user.id) || request.headers.has('next-action')
      || request.nextUrl.origin !== DRAXTON_PRODUCTION_ORIGIN || !draxtonProductionEnvironment()
      || draxtonHasIdentitySelector(request.nextUrl.searchParams)) return deny()
    const path = request.nextUrl.pathname
    const match = DRAXTON_PAGE_SURFACES.find(s => s.api === path)
    const needed = draxtonApiCapability(path, request.method)
    if (!match || !needed || request.nextUrl.searchParams.size !== 0 || (capability && needed.capability !== capability)
      || !draxtonScopeCapability(scope, needed.code, needed.capability)) return deny()
    if (identifiableActing) {
      if (!decodedToken?.impersonation || decodedToken.userType !== 'admin' || Number(decodedToken.id) !== scope.userId
        || !session.impersonation || context.status !== 'valid' || !draxtonActingReadAllows(path, request.method, request.nextUrl.searchParams)
        || context.context.path !== path || context.context.method !== request.method || context.context.action !== null
        || context.context.targetId !== scope.userId || context.context.actorId !== configuredArea4OwnerId()
        || context.context.actorId !== Number(session.impersonation.actorId) || context.context.targetId !== Number(session.impersonation.targetId)
        || context.context.sessionId !== session.impersonation.sessionId) return deny()
      // Fresh global ledger/fingerprint and both identities, even during tx revalidation.
      const live = await resolveLiveImpersonation(decodedToken)
      if (Number(live.target.id) !== scope.userId || Number(live.actor.id) !== context.context.actorId || live.active.sessionId !== context.context.sessionId) return deny()
      // The signed context is emitted only after the existing proxy's durable audit boundary.
    }
    return { ok: true, scope, session }
  } catch { return deny() }
}
