export const CONCILIAR_REBUILD_ACTION = 'reconstruir_bandeja' as const

export type ConciliarRebuildCommand = Readonly<{
  action: typeof CONCILIAR_REBUILD_ACTION
  idempotencyKey: string
}>

/** A durable summary, never an authoritative view of today's projection. */
export type ConciliarRebuildResponse = Readonly<{
  action: typeof CONCILIAR_REBUILD_ACTION
  operationId: string
  rows: number
  emitted: number
  rebuiltAt: string
  projectionVersion: string
  confirmed: 0
  idempotent: boolean
}>

export class ConciliarRebuildValidationError extends Error {
  readonly status = 400
  readonly code = 'VALIDATION_ERROR'
  constructor(message: string) { super(message) }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const RESPONSE_KEYS = ['action', 'operationId', 'rows', 'emitted', 'rebuiltAt', 'projectionVersion', 'confirmed', 'idempotent'] as const

function invalid(message: string): never { throw new ConciliarRebuildValidationError(message) }

function closedObject(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid('La solicitud no es válida.')
  const prototype = Object.getPrototypeOf(raw)
  if (prototype !== Object.prototype && prototype !== null) invalid('La solicitud no es válida.')
  const actual = Reflect.ownKeys(raw)
  if (actual.length !== keys.length || actual.some(key => typeof key !== 'string' || !keys.includes(key))) {
    invalid('La solicitud contiene campos no admitidos.')
  }
  // JSON requests contain only own data properties; accessors cannot choose an
  // actor, change the typed hash, or mutate validation while it is being read.
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key)
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) invalid('La solicitud no es válida.')
  }
  return raw as Record<string, unknown>
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) invalid(`${field} no es válido.`)
  return value.toLowerCase()
}

function count(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) {
    invalid(`${field} no es válido.`)
  }
  return value
}

/** Pure, exact JSON command. No actor, amount, source, filter or capability is accepted. */
export function parseConciliarRebuildCommand(raw: unknown): ConciliarRebuildCommand {
  const value = closedObject(raw, ['action', 'idempotencyKey'])
  if (value.action !== CONCILIAR_REBUILD_ACTION) invalid('La acción de reconstrucción no es válida.')
  return { action: CONCILIAR_REBUILD_ACTION, idempotencyKey: uuid(value.idempotencyKey, 'idempotencyKey') }
}

/** Shared by HTTP/UI and receipt replay; it never imports a server dependency. */
export function parseConciliarRebuildResponse(raw: unknown): ConciliarRebuildResponse {
  const value = closedObject(raw, RESPONSE_KEYS)
  if (value.action !== CONCILIAR_REBUILD_ACTION || value.confirmed !== 0 || typeof value.idempotent !== 'boolean') {
    invalid('La respuesta de reconstrucción no es válida.')
  }
  if (typeof value.rebuiltAt !== 'string' || !ISO_INSTANT.test(value.rebuiltAt)) invalid('rebuiltAt no es válido.')
  const instant = new Date(value.rebuiltAt)
  if (!Number.isFinite(instant.getTime()) || instant.toISOString() !== value.rebuiltAt) invalid('rebuiltAt no es válido.')
  if (typeof value.projectionVersion !== 'string' || !/^[1-9][0-9]{0,18}$/.test(value.projectionVersion)
    || (value.projectionVersion.length === 19 && value.projectionVersion > '9223372036854775807')) {
    invalid('projectionVersion no es válido.')
  }
  return {
    action: CONCILIAR_REBUILD_ACTION,
    operationId: uuid(value.operationId, 'operationId'),
    rows: count(value.rows, 'rows'),
    emitted: count(value.emitted, 'emitted'),
    rebuiltAt: value.rebuiltAt,
    projectionVersion: value.projectionVersion,
    confirmed: 0,
    idempotent: value.idempotent,
  }
}
