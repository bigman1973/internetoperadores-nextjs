import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import net from 'node:net'
import tls from 'node:tls'
import type { ActuacionDraft, ActuacionRate, ActuacionRow, ActuacionDelivery } from '../lib/draxton-actuaciones-contract'

/**
 * Run: ./node_modules/.bin/tsx scripts/test-draxton-actuaciones-store.ts
 * Entirely synthetic, opt-in child process. Never load .env, connect Prisma,
 * seed users, obtain sessions, call a provider, or write payroll/business tables.
 * The shared Prisma instance is replaced BEFORE any application runtime import.
 * The fake interprets only reviewed parameterized SQL and rolls back cloned state.
 * It checks sequential stale requests, NOT PostgreSQL lock/concurrency semantics;
 * installed Prisma middleware is not executed by this in-memory double.
 */
const CHILD = '--synthetic-actuaciones-child'
const ROOT = resolve(__dirname, '..')
const SYNTHETIC_ENV: NodeJS.ProcessEnv & Record<string, string> = {
  PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/ubuntu', TZ: 'UTC', NODE_ENV: 'test',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  FINANCE_STAGING_SANDBOX: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1',
  FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
  AREA4_OWNER_USER_ID: '3',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic-never-connect@127.0.0.1:1/io_staging_finanzas',
  DIRECT_URL: 'postgresql://io_staging_finanzas:synthetic-never-connect@127.0.0.1:1/io_staging_finanzas',
  DRAXTON_ACTUACIONES_SYNTHETIC_TEST: '1',
}

type Event = { id: string; kind: string; key: string; version: number; payload: any; actorId: number }
type Sql = { text: string; strings: string[]; values: unknown[] }
type Trace = { transaction: number; operation: string; text?: string; values?: unknown[]; args?: any }
type Receipt = { id: number; options: any; readOnly: boolean; locked: boolean; attemptedInserts: number; events: Event[]; committed: boolean }
const clone = <T>(value: T): T => structuredClone(value)
const TECH = { id: randomUUID(), nombreCompleto: 'Técnico exclusivamente sintético' }
const INCIDENT = { id: randomUUID(), fechaHora: new Date('2026-12-01T09:00:00Z'), resumen: 'Incidencia exclusivamente sintética' }
const OWNER = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const CONTRACT_ID = '8d5e4790-cf71-4047-a286-9b0d6e6e8cef'

class MemoryPrisma {
  events: Event[] = []
  traces: Trace[] = []
  receipts: Receipt[] = []
  middlewareCount = 0
  identity = { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }
  rawActorActive = true
  principalActive = true
  principalRole = 'SUPER_ADMIN'
  schemaPresent = true
  failInsertKind: string | null = null
  staffOverflow = false
  unexpectedCalls = 0

  forbidden = (operation: string): never => {
    this.unexpectedCalls += 1
    throw new Error(`Forbidden real/out-of-transaction operation: ${operation}`)
  }
  sql(input: unknown): { text: string; values: unknown[] } {
    assert.ok(input && typeof input === 'object', 'Raw SQL must be Prisma.sql, never an unsafe string')
    const sql = input as Sql
    assert.ok(Array.isArray(sql.strings) && sql.strings.every(s => typeof s === 'string'))
    assert.ok(Array.isArray(sql.values))
    assert.equal(sql.strings.length, sql.values.length + 1)
    const text = sql.text.replace(/\$\d+/g, '?').replace(/\s+/g, ' ').trim()
    assert.equal(text, sql.strings.join('?').replace(/\s+/g, ' ').trim())
    assert.ok(!/;|\b(?:UPDATE|DELETE|DROP|ALTER|CREATE|COPY)\b/i.test(text), 'Only append events are allowed')
    assert.ok(!/\b(?:nominas|salarios|cuentas_bancarias|facturas|impersonation_sessions)\b/i.test(text))
    return { text, values: clone(sql.values) }
  }

  client() {
    return {
      $transaction: this.transaction.bind(this),
      $use: (_middleware: unknown) => { this.middlewareCount += 1 },
      $connect: () => this.forbidden('$connect'),
      $disconnect: () => this.forbidden('$disconnect'),
      $queryRaw: () => this.forbidden('root.$queryRaw'),
      $executeRaw: () => this.forbidden('root.$executeRaw'),
      $queryRawUnsafe: () => this.forbidden('$queryRawUnsafe'),
      $executeRawUnsafe: () => this.forbidden('$executeRawUnsafe'),
      usuarioAdmin: new Proxy({}, { get: (_t, key) => () => this.forbidden(`root.usuarioAdmin.${String(key)}`) }),
      permisoArea: new Proxy({}, { get: (_t, key) => () => this.forbidden(`root.permisoArea.${String(key)}`) }),
      permisoUsuario: new Proxy({}, { get: (_t, key) => () => this.forbidden(`root.permisoUsuario.${String(key)}`) }),
    }
  }

  async transaction(callback: unknown, options: any) {
    assert.equal(typeof callback, 'function', 'Only native interactive transactions are supported')
    assert.ok(['Serializable', 'RepeatableRead'].includes(options?.isolationLevel))
    const receipt: Receipt = { id: this.receipts.length + 1, options: clone(options), readOnly: false, locked: false, attemptedInserts: 0, events: [], committed: false }
    this.receipts.push(receipt)
    const working = clone(this.events)
    const trace = (operation: string, args: any) => {
      this.traces.push({ transaction: receipt.id, operation, args: clone(args) })
    }
    const latest = (kind: string) => {
      const heads = new Map<string, Event>()
      for (const event of working.filter(e => e.kind === kind)) {
        if (!heads.has(event.key) || heads.get(event.key)!.version < event.version) heads.set(event.key, event)
      }
      return [...heads.values()].sort((a, b) => a.key.localeCompare(b.key))
    }
    const query = async (input: unknown) => {
      const { text, values } = this.sql(input)
      this.traces.push({ transaction: receipt.id, operation: '$queryRaw', text, values })
      assert.match(text, /^SELECT /)
      assert.match(text, /\bLIMIT (?:1|100)\b/, 'Every read must be bounded')
      if (text === 'SELECT current_database() AS db,current_user AS usuario LIMIT 1') return [clone(this.identity)]
      if (/^SELECT id FROM usuarios_admin WHERE id=\? AND activo=true LIMIT 1(?: FOR SHARE)?$/.test(text)) {
        assert.equal(values.length, 1)
        if (options.isolationLevel === 'Serializable') assert.match(text, /FOR SHARE$/)
        return values[0] === OWNER && this.rawActorActive ? [{ id: OWNER }] : []
      }
      if (text === "SELECT to_regclass('draxton_actuaciones_eventos') IS NOT NULL AS ok LIMIT 1") return [{ ok: this.schemaPresent }]
      if (text === "SELECT payload FROM draxton_actuaciones_eventos WHERE kind='request' AND entity_key=? LIMIT 1") {
        assert.equal(values.length, 1)
        return clone(working.filter(e => e.kind === 'request' && e.key === values[0]).slice(0, 1).map(e => ({ payload: e.payload })))
      }
      if (text === "SELECT payload FROM draxton_actuaciones_eventos WHERE kind='tarifa' ORDER BY version DESC LIMIT 100 OFFSET ?") {
        assert.equal(values.length, 1)
        assert.ok(Number.isInteger(values[0]) && Number(values[0]) >= 0)
        return clone(working.filter(e => e.kind === 'tarifa').sort((a, b) => b.version - a.version).slice(Number(values[0]), Number(values[0]) + 100).map(e => ({ payload: e.payload })))
      }
      if (text === 'SELECT payload FROM (SELECT DISTINCT ON (entity_key) entity_key,payload,created_at FROM draxton_actuaciones_eventos WHERE kind=? ORDER BY entity_key,version DESC) heads ORDER BY entity_key LIMIT 100 OFFSET ?') {
        assert.equal(values.length, 2)
        assert.ok(['actuacion', 'albaran', 'importacion'].includes(String(values[0])))
        assert.ok(Number.isInteger(values[1]) && Number(values[1]) >= 0)
        return clone(latest(String(values[0])).slice(Number(values[1]), Number(values[1]) + 100).map(e => ({ payload: e.payload })))
      }
      if (text === "SELECT payload FROM draxton_actuaciones_eventos WHERE kind='albaran' AND entity_key=? ORDER BY version DESC LIMIT 1") {
        assert.equal(values.length, 1)
        return clone(working.filter(e => e.kind === 'albaran' && e.key === values[0]).sort((a, b) => b.version - a.version).slice(0, 1).map(e => ({ payload: e.payload })))
      }
      return this.forbidden(`unreviewed query ${text}`)
    }
    const execute = async (input: unknown) => {
      const { text, values } = this.sql(input)
      this.traces.push({ transaction: receipt.id, operation: '$executeRaw', text, values })
      if (text === 'SET TRANSACTION READ ONLY') {
        assert.equal(values.length, 0)
        assert.equal(options.isolationLevel, 'RepeatableRead')
        receipt.readOnly = true
        return 0
      }
      if (text === "SELECT pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'))") {
        assert.equal(values.length, 0)
        assert.equal(options.isolationLevel, 'Serializable')
        receipt.locked = true
        return 0 // Records intent only; never claims to simulate PostgreSQL locks.
      }
      assert.equal(text, 'INSERT INTO draxton_actuaciones_eventos(id,kind,entity_key,version,payload,actor_id) VALUES(?::uuid,?,?,?,?::jsonb,?)')
      assert.equal(receipt.readOnly, false)
      assert.equal(receipt.locked, true)
      assert.equal(values.length, 6)
      const [id, kind, key, version, payloadJson, actorId] = values
      assert.match(String(id), UUID)
      assert.ok(['tarifa', 'actuacion', 'albaran', 'request'].includes(String(kind)))
      assert.equal(typeof key, 'string')
      assert.ok(Number.isSafeInteger(version) && Number(version) > 0)
      assert.equal(typeof payloadJson, 'string')
      assert.equal(actorId, OWNER)
      receipt.attemptedInserts += 1
      if (this.failInsertKind === kind) throw new Error('Synthetic append failure')
      const event: Event = { id: String(id), kind: String(kind), key: String(key), version: Number(version), payload: JSON.parse(String(payloadJson)), actorId: OWNER }
      assert.ok(!working.some(e => e.id === event.id || (e.kind === event.kind && e.key === event.key && e.version === event.version)), 'Unique event identity and entity/version')
      working.push(event)
      receipt.events.push(clone(event))
      return 1
    }
    const target = {
      $queryRaw: query, $executeRaw: execute,
      usuarioAdmin: {
        findUnique: async (args: any) => {
          trace('usuarioAdmin.findUnique', args)
          assert.deepEqual(args, { where: { id: OWNER }, select: { id: true, activo: true, rol: true, roles: true } })
          return { id: OWNER, activo: this.principalActive, rol: this.principalRole, roles: [this.principalRole] }
        },
      },
      permisoArea: { findUnique: async (args: any) => { trace('permisoArea.findUnique', args); return { activo: true } } },
      permisoUsuario: { findMany: async (args: any) => { trace('permisoUsuario.findMany', args); return [] } },
      auditoriaPermisosArea4: undefined, // Optional delegate: unadopted non-owner fails closed.
      empleado: {
        findFirst: async (args: any) => {
          trace('empleado.findFirst', args)
          assert.deepEqual(args.select, { id: true, nombreCompleto: true })
          assert.equal(args.where.estado, 'ACTIVO')
          return args.where.id === TECH.id ? clone(TECH) : null
        },
        findMany: async (args: any) => {
          trace('empleado.findMany', args)
          assert.deepEqual(args, { where: { estado: 'ACTIVO' }, select: { id: true, nombreCompleto: true }, orderBy: { nombreCompleto: 'asc' }, take: 501 })
          return this.staffOverflow ? Array.from({ length: 501 }, () => clone(TECH)) : [clone(TECH)]
        },
      },
      guardiaIncidencia: {
        findFirst: async (args: any) => {
          trace('guardiaIncidencia.findFirst', args)
          assert.deepEqual(args.select, { id: true })
          assert.deepEqual(args.where.config, { contratoId: CONTRACT_ID })
          return args.where.id === INCIDENT.id ? { id: INCIDENT.id } : null
        },
        findMany: async (args: any) => {
          trace('guardiaIncidencia.findMany', args)
          assert.deepEqual(args, { where: { config: { contratoId: CONTRACT_ID } }, select: { id: true, fechaHora: true, resumen: true }, orderBy: { fechaHora: 'desc' }, take: 200 })
          return [clone(INCIDENT)]
        },
      },
    }
    const tx = new Proxy(target, { get: (object, key) => {
      if (key in object) return object[key as keyof typeof object]
      return this.forbidden(`tx.${String(key)}`)
    } })
    try {
      const result = await (callback as (tx: any) => Promise<unknown>)(tx)
      this.events = working
      receipt.committed = true
      return result
    } catch (error) {
      // working and its business/request events are discarded atomically.
      throw error
    }
  }
}

function draft(changes: Partial<ActuacionDraft> = {}): ActuacionDraft {
  return {
    tecnicoId: TECH.id, tecnicoNombre: 'Nombre enviado no autorizado', fecha: '2026-05-02',
    horas: '01:00', tipo: 'presencial', km: '0', gasto: '0', tarifaHora: '',
    descripcion: 'Actuación SINTÉTICA; nunca persistir en DB', solicitadoPor: 'Solicitante sintético',
    incidenciaId: null, pagadoNomina: false, mesNomina: null, observaciones: '', ...changes,
  }
}
const command = (action: string, fields: Record<string, unknown> = {}): { action: string; requestId: string; [key: string]: unknown } => ({ action, requestId: randomUUID(), ...fields })

async function run() {
  assert.equal(process.env.DRAXTON_ACTUACIONES_SYNTHETIC_TEST, '1')
  assert.equal(process.env.DATABASE_URL, SYNTHETIC_ENV.DATABASE_URL)
  const memory = new MemoryPrisma()
  const shared = memory.client()
  ;(globalThis as any).prisma = shared
  let networkAttempts = 0
  const noNetwork = () => { networkAttempts += 1; throw new Error('Network forbidden in synthetic store tests') }
  globalThis.fetch = noNetwork as any
  net.connect = noNetwork as any
  net.createConnection = noNetwork as any
  tls.connect = noNetwork as any

  // prisma.ts must reuse this instance; no PrismaClient constructor/connection.
  const native = await import('../lib/prisma')
  assert.equal(native.prisma, shared)
  assert.equal(native.default, shared)
  assert.equal(memory.middlewareCount, 1)
  const store = await import('../lib/draxton-actuaciones-store')
  let passed = 0
  const check = async (name: string, operation: () => void | Promise<void>) => {
    try { await operation(); passed += 1; console.log(`PASS ${name}`) }
    catch (error) { console.error(`FAIL ${name}`); throw error }
  }
  const expectStatus = async (operation: () => Promise<unknown>, status: number, match?: RegExp) => {
    await assert.rejects(operation, error => {
      assert.ok(error instanceof Error)
      assert.equal((error as any).status, status)
      if (match) assert.match(error.message, match)
      return true
    })
  }
  const noWrites = async (operation: () => Promise<unknown>, status: number) => {
    const before = clone(memory.events), receiptCount = memory.receipts.length
    await expectStatus(operation, status)
    assert.deepEqual(memory.events, before)
    assert.equal(memory.receipts.slice(receiptCount).reduce((sum, r) => sum + r.attemptedInserts, 0), 0)
  }
  const withEnv = async (changes: Record<string, string>, operation: () => Promise<void>) => {
    for (const [key, value] of Object.entries(changes)) process.env[key] = value
    try { await operation() }
    finally { for (const key of Object.keys(changes)) process.env[key] = SYNTHETIC_ENV[key] }
  }
  const save = async (value: ActuacionDraft, old?: ActuacionRow) => {
    const result = await store.mutateActuaciones(OWNER, command('guardar', { draft: value, ...(old ? { id: old.id, expectedVersion: old.version } : {}) })) as { success: boolean; row: ActuacionRow }
    assert.equal(result.success, true)
    return result.row
  }
  const rateDraft = { from: '2025-05-01', hourCents: 5166, kmCents: 0, fixedCents: 2500, travelMode: 'pendiente' as const, notes: '[SYNTHETIC TEST ONLY] No datos ni tarifa de producción' }
  let rate1: ActuacionRate, rate2: ActuacionRate
  // "historical" means a 2026 row on the older v1 tariff, not an informative 2023–2025 row.
  let first: ActuacionRow, second: ActuacionRow, historical: ActuacionRow, unknown: ActuacionRow, override: ActuacionRow
  let delivery: ActuacionDelivery, secondDelivery: ActuacionDelivery
  let deliveryRequest: ReturnType<typeof command>

  await check('empty synthetic store does not invent rates/imported rows', async () => {
    const data = await store.readActuaciones(OWNER)
    assert.deepEqual(data.rows, []); assert.deepEqual(data.rates, []); assert.deepEqual(data.deliveries, [])
    assert.match(data.importStatus, /no se han inventado datos/)
    assert.deepEqual(data.permissions, { read: true, write: true, confirm: true, export: true })
    assert.deepEqual(data.tecnicos, [{ id: TECH.id, nombre: TECH.nombreCompleto }])
    assert.equal(data.incidencias[0].id, INCIDENT.id)
    assert.equal(memory.receipts.at(-1)!.readOnly, true)
    assert.equal(memory.events.length, 0)
  })
  await check('production environment requires every explicit gate and exact Railway destination', async () => {
    const productionEnv = { ...SYNTHETIC_ENV, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', FINANCE_STAGING_SANDBOX: '0', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1', DATABASE_URL: 'postgresql://postgres:synthetic-never-connect@yamanote.proxy.rlwy.net:34880/railway' }
    assert.doesNotThrow(() => store.assertActuacionesEnvironment(productionEnv))
    for (const changes of [
      { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }, { RENTABILIDAD_ENABLED: '0' }, { RENTABILIDAD_PRODUCTION_READ_ONLY: '0' },
      { FINANCE_STAGING_SANDBOX: '1' }, { DATABASE_URL: 'postgresql://postgres:x@wrong.example:34880/railway' },
      { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/otra_base' },
      { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:5432/railway' }, { DATABASE_URL: 'postgresql://io_staging_finanzas:x@127.0.0.1:1/io_staging_finanzas' },
    ]) assert.throws(() => store.assertActuacionesEnvironment({ ...productionEnv, ...changes }))
  })
  await check('strict staging environment rejects production/branch/DB/flags before transaction', async () => {
    store.assertActuacionesEnvironment(SYNTHETIC_ENV)
    for (const changes of [
      { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' },
      { FINANCE_STAGING_SANDBOX: '0' }, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' },
      { DATABASE_URL: 'postgresql://wrong:fake@127.0.0.1:1/io_staging_finanzas' },
      { DATABASE_URL: 'postgresql://io_staging_finanzas:fake@127.0.0.1:1/wrong' },
      { DATABASE_URL: 'not-a-url' },
    ]) {
      await withEnv(changes, async () => {
        const before = memory.receipts.length
        await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 404)
        assert.equal(store.actuacionesAvailable(), false)
        assert.equal(memory.receipts.length, before)
      })
    }
    assert.equal(store.actuacionesAvailable(), true)
  })
  await check('real Preview without global Production-only flag remains available, without weakening isolation', async () => {
    const actualPreview = { ...SYNTHETIC_ENV }
    delete (actualPreview as Record<string, string | undefined>).FINANCE_EXTERNAL_ACTIONS_DISABLED
    assert.doesNotThrow(() => store.assertActuacionesEnvironment(actualPreview))
    for (const changes of [
      { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' },
      { FINANCE_STAGING_SANDBOX: undefined }, { FINANCE_STAGING_SANDBOX: '0' },
      { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' }, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '' },
      { FINANCE_EXTERNAL_ACTIONS_DISABLED: '1\n' },
      { DATABASE_URL: 'postgresql://postgres:fake@127.0.0.1:1/railway' },
    ]) assert.throws(() => store.assertActuacionesEnvironment({ ...actualPreview, ...changes }))
    const previous = process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED
    delete process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED
    try {
      assert.equal(store.actuacionesAvailable(), true)
      const before = memory.events.length
      const data = await store.readActuaciones(OWNER)
      assert.equal(data.permissions.read, true)
      assert.equal(memory.events.length, before)
      assert.equal(memory.receipts.at(-1)!.readOnly, true)
    } finally {
      if (previous === undefined) delete process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED
      else process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED = previous
    }
  })
  await check('both readonly switches reject before opening any transaction', async () => {
    for (const key of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
      await withEnv({ [key]: '1' }, async () => {
        const before = memory.receipts.length
        await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 403)
        assert.equal(memory.receipts.length, before)
        const data = await store.readActuaciones(OWNER)
        assert.equal(data.readOnly, true)
      })
    }
  })
  await check('runtime database identity must match both exact DB and current_user', async () => {
    for (const identity of [{ db: 'wrong', usuario: 'io_staging_finanzas' }, { db: 'io_staging_finanzas', usuario: 'wrong' }]) {
      memory.identity = identity
      try { await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 404) }
      finally { memory.identity = { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' } }
    }
  })
  await check('missing/inactive actor fails the transactional live actor check', async () => {
    await noWrites(() => store.mutateActuaciones(99, command('tarifa', { draft: rateDraft })), 403)
    memory.rawActorActive = false
    try { await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 403) }
    finally { memory.rawActorActive = true }
  })
  await check('canonical permission verifier rechecks active owner and SUPER_ADMIN role', async () => {
    memory.principalActive = false
    try { await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 403) }
    finally { memory.principalActive = true }
    memory.principalRole = 'ADMIN'
    try { await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 403) }
    finally { memory.principalRole = 'SUPER_ADMIN' }
    await withEnv({ AREA4_OWNER_USER_ID: '4' }, async () => {
      await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 403)
    })
  })
  await check('missing schema rejects atomically without bootstrapping any DB', async () => {
    memory.schemaPresent = false
    try { await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })), 409) }
    finally { memory.schemaPresent = true }
  })
  await check('native initial tariff v1 starts 2025-05-01 in explicit synthetic mode', async () => {
    const result = await store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })) as { rate: ActuacionRate }
    rate1 = result.rate
    assert.equal(rate1.version, 1); assert.equal(rate1.from, '2025-05-01')
    assert.equal(rate1.actorId, OWNER); assert.match(rate1.id, UUID)
    assert.match(rate1.notes, /SYNTHETIC TEST ONLY/)
    assert.equal(memory.events.length, 2)
  })
  await check('tariff before initial cutoff rejects without append', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, from: '2025-04-30' } })), 400)
  })
  await check('new kmCents 28 tariff is genuinely rejected by literal-zero validation with zero writes', async () => {
    const before = clone(memory.events), receiptCount = memory.receipts.length
    await assert.rejects(() => store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, kmCents: 28 } })), error => {
      assert.ok(error instanceof Error)
      assert.equal(error.name, 'ZodError')
      assert.ok((error as any).issues.some((issue: any) => issue.code === 'invalid_literal' && issue.expected === 0 && issue.received === 28 && issue.path.join('.') === 'kmCents'))
      return true
    })
    assert.deepEqual(memory.events, before)
    assert.equal(memory.receipts.slice(receiptCount).reduce((sum, r) => sum + r.attemptedInserts, 0), 0)
  })
  await check('manual guardar in 2025 returns 409 and zero attempted business/audit writes', async () => {
    for (const fecha of ['2025-05-02', '2025-12-31']) {
      await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { draft: draft({ fecha }) })), 409)
    }
  })
  await check('native create uses authoritative technician and append-only row/request pair', async () => {
    first = await save(draft({ incidenciaId: INCIDENT.id, pagadoNomina: true, mesNomina: '2026-05' }))
    assert.equal(first.version, 1); assert.equal(first.estado, 'pendiente'); assert.match(first.id, UUID)
    assert.equal(first.tecnicoNombre, TECH.nombreCompleto); assert.equal(first.amountCents, 5166)
    assert.equal(first.pagadoNomina, true); assert.equal(first.mesNomina, '2026-05')
    assert.deepEqual(first.rate, rate1)
    assert.deepEqual(memory.receipts.at(-1)!.events.map(e => e.kind), ['actuacion', 'request'])
  })
  await check('native edit increments version and preserves historical event/rate', async () => {
    const original = clone(memory.events.find(e => e.kind === 'actuacion' && e.key === first.id)!)
    first = await save(draft({ horas: '02:00', incidenciaId: INCIDENT.id }), first)
    assert.equal(first.version, 2); assert.equal(first.amountCents, 10332)
    assert.deepEqual(first.rate, rate1)
    assert.deepEqual(memory.events.find(e => e.id === original.id), original)
  })
  await check('native tariff v2 never mutates earlier row/rate events', async () => {
    const before = clone(memory.events)
    const result = await store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, from: '2026-07-01', hourCents: 6000, notes: '[SYNTHETIC TEST ONLY] versión 2' } })) as { rate: ActuacionRate }
    rate2 = result.rate
    assert.equal(rate2.version, 2); assert.notEqual(rate2.id, rate1.id)
    assert.deepEqual(memory.events.slice(0, before.length), before)
    assert.deepEqual(first.rate, rate1)
  })
  await check('editing old-rate 2026 row in new period freezes tariff; km stay nonbillable', async () => {
    first = await save(draft({ fecha: '2026-12-01', horas: '03:00' }), first)
    assert.equal(first.version, 3); assert.equal(first.amountCents, 15498)
    assert.equal(first.hourRateCents, 5166); assert.deepEqual(first.rate, rate1)
  })
  await check('new earlier-period 2026 row uses v1; new current-period row uses v2', async () => {
    historical = await save(draft({ fecha: '2026-06-01' }))
    second = await save(draft({ fecha: '2026-12-01', horas: '02:00' }))
    assert.deepEqual(historical.rate, rate1); assert.equal(historical.amountCents, 5166)
    assert.deepEqual(second.rate, rate2); assert.equal(second.amountCents, 12000)
  })
  await check('explicit hourly override remains frozen on a blank-hourly-rate edit', async () => {
    override = await save(draft({ fecha: '2026-12-01', tarifaHora: '49,00' }))
    override = await save(draft({ fecha: '2026-12-01', horas: '02:00', tarifaHora: '' }), override)
    assert.equal(override.hourRateCents, 4900); assert.equal(override.amountCents, 9800)
  })
  await check('list returns every tariff version and only latest row versions', async () => {
    const data = await store.readActuaciones(OWNER)
    assert.deepEqual(data.rates.map(r => r.version), [2, 1])
    assert.deepEqual(data.rates.find(r => r.version === 1), rate1)
    assert.equal(data.rows.filter(r => r.id === first.id).length, 1)
    assert.equal(data.rows.find(r => r.id === first.id)!.version, 3)
    assert.equal(data.rows.length, 4)
  })
  await check('stale edit produces 409 and zero attempted inserts', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: historical.id, expectedVersion: 0, draft: draft() })), 409)
  })
  await check('invalid technician and wrong-contract incidence cannot be saved', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { draft: draft({ tecnicoId: randomUUID() }) })), 400)
    await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { draft: draft({ incidenciaId: randomUUID() }) })), 400)
  })
  await check('null hours remain unresolved and block the entire selected delivery', async () => {
    unknown = await save(draft({ horas: 'PENDIENTES' }))
    assert.equal(unknown.minutos, null); assert.equal(unknown.amountCents, null)
    assert.deepEqual(unknown.pendingReasons, ['Horas pendientes'])
    await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: historical.id, version: historical.version }, { id: unknown.id, version: unknown.version }] })), 409)
  })
  await check('duplicate selection is rejected before any event append', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: first.id, version: first.version }, { id: first.id, version: first.version }] })), 400)
  })
  await check('two-row draft delivery appends delivery + two row heads + own audit atomically', async () => {
    const before = clone(memory.events)
    deliveryRequest = command('albaran', { selection: [{ id: first.id, version: first.version }, { id: second.id, version: second.version }] })
    const result = await store.mutateActuaciones(OWNER, deliveryRequest) as { delivery: ActuacionDelivery }
    delivery = result.delivery
    assert.equal(delivery.estado, 'borrador'); assert.equal(delivery.version, 1)
    assert.equal(delivery.totalCents, first.amountCents! + second.amountCents!)
    assert.match(delivery.numero, /^BOR-DRAX-\d{4}-00001$/)
    assert.deepEqual(delivery.lines, [first, second])
    assert.deepEqual(memory.events.slice(0, before.length), before)
    assert.deepEqual(memory.receipts.at(-1)!.events.map(e => e.kind), ['albaran', 'actuacion', 'actuacion', 'request'])
    const data = await store.readActuaciones(OWNER)
    for (const row of [first, second]) {
      const head = data.rows.find(r => r.id === row.id)!
      assert.equal(head.estado, 'en_albaran'); assert.equal(head.version, row.version + 1)
      assert.equal(head.albaranId, delivery.id); assert.equal(head.albaranNumero, delivery.numero)
      assert.deepEqual(head.rate, row.rate)
    }
    assert.ok(!('lines' in data.deliveries[0]))
  })
  await check('same delivery requestId/payload returns cached result and no extra events', async () => {
    const before = clone(memory.events)
    const result = await store.mutateActuaciones(OWNER, deliveryRequest) as { delivery: ActuacionDelivery }
    assert.deepEqual(result.delivery, delivery)
    assert.deepEqual(memory.events, before); assert.equal(memory.receipts.at(-1)!.attemptedInserts, 0)
  })
  await check('same requestId with a mutated field returns 409, not another delivery', async () => {
    const mutated = clone(deliveryRequest)
    ;(mutated.selection as { id: string; version: number }[])[0].version += 1
    await noWrites(() => store.mutateActuaciones(OWNER, mutated), 409)
  })
  await check('sequential overlapping stale selection returns 409 without any writes', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: first.id, version: first.version }, { id: historical.id, version: historical.version }] })), 409)
    assert.equal((await store.readActuaciones(OWNER)).rows.find(r => r.id === historical.id)!.estado, 'pendiente')
  })
  await check('second delivery has a unique sequential draft number', async () => {
    const result = await store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: historical.id, version: historical.version }] })) as { delivery: ActuacionDelivery }
    secondDelivery = result.delivery
    assert.match(secondDelivery.numero, /^BOR-DRAX-\d{4}-00002$/)
    assert.notEqual(secondDelivery.id, delivery.id); assert.notEqual(secondDelivery.numero, delivery.numero)
  })
  await check('delivery export read returns the frozen original row snapshots', async () => {
    const result = await store.readActuacionDelivery(OWNER, delivery.id)
    assert.deepEqual(result, delivery)
    assert.equal(result.lines[0].estado, 'pendiente')
    assert.deepEqual(result.lines[0].rate, rate1)
    result.lines[0].descripcion = 'MUTATED RETURN OBJECT'
    assert.deepEqual(await store.readActuacionDelivery(OWNER, delivery.id), delivery)
    await expectStatus(() => store.readActuacionDelivery(OWNER, randomUUID()), 404)
  })
  await check('pending row cannot be marked billed; delivery row cannot be edited', async () => {
    await noWrites(() => store.mutateActuaciones(OWNER, command('facturar', { id: override.id, expectedVersion: override.version, facturaNumero: 'SYNTHETIC-INV' })), 409)
    await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: first.id, expectedVersion: first.version + 1, draft: draft() })), 409)
  })
  await check('facturar only marks internal row and own request event, never issues an external invoice', async () => {
    const head = (await store.readActuaciones(OWNER)).rows.find(r => r.id === first.id)!
    const beforeDelivery = clone(memory.events.find(e => e.kind === 'albaran' && e.key === delivery.id)!)
    const req = command('facturar', { id: head.id, expectedVersion: head.version, facturaNumero: ' SYNTHETIC-INV-001 ' })
    const result = await store.mutateActuaciones(OWNER, req) as { row: ActuacionRow }
    assert.equal(result.row.estado, 'facturado'); assert.equal(result.row.facturaNumero, 'SYNTHETIC-INV-001')
    assert.equal(result.row.version, head.version + 1); assert.deepEqual(result.row.rate, rate1)
    assert.deepEqual(memory.receipts.at(-1)!.events.map(e => e.kind), ['actuacion', 'request'])
    assert.deepEqual(memory.events.find(e => e.id === beforeDelivery.id), beforeDelivery)
    await noWrites(() => store.mutateActuaciones(OWNER, command('facturar', { id: head.id, expectedVersion: head.version, facturaNumero: 'SYNTHETIC-INV-002' })), 409)
    await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: head.id, expectedVersion: result.row.version, draft: draft() })), 409)
    assert.equal(networkAttempts, 0)
  })
  await check('failed request-audit append rolls back already appended business event', async () => {
    const before = clone(memory.events)
    memory.failInsertKind = 'request'
    try { await assert.rejects(() => save(draft()), /Synthetic append failure/) }
    finally { memory.failInsertKind = null }
    const receipt = memory.receipts.at(-1)!
    assert.equal(receipt.committed, false); assert.equal(receipt.attemptedInserts, 2)
    assert.deepEqual(receipt.events.map(e => e.kind), ['actuacion'])
    assert.deepEqual(memory.events, before)
  })
  await check('failed delivery-row append cannot leave a partial delivery', async () => {
    const before = clone(memory.events)
    memory.failInsertKind = 'actuacion'
    try {
      await assert.rejects(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: override.id, version: override.version }] })), /Synthetic append failure/)
    } finally { memory.failInsertKind = null }
    assert.equal(memory.receipts.at(-1)!.committed, false)
    assert.deepEqual(memory.receipts.at(-1)!.events.map(e => e.kind), ['albaran'])
    assert.deepEqual(memory.events, before)
  })
  await check('filter state/year validation rejects before DB; filtered totals use latest rows', async () => {
    const before = memory.receipts.length
    await noWrites(() => store.readActuaciones(OWNER, { estado: 'invalid' }), 400)
    await noWrites(() => store.readActuaciones(OWNER, { anio: '2026 OR 1=1' }), 400)
    assert.equal(memory.receipts.length, before)
    const data = await store.readActuaciones(OWNER, { anio: '2026', estado: 'pendiente', tecnico: TECH.id })
    assert.deepEqual(new Set(data.rows.map(r => r.id)), new Set([override.id, unknown.id]))
    assert.deepEqual(data.totals, { pendingCount: 2, pendingKnownCents: 9800, pendingUnknownCount: 1 })
    const pending = await store.readActuaciones(OWNER, { estado: 'pendiente' })
    assert.equal(pending.totals.pendingUnknownCount, 1)
  })
  await check('oversized staff roster fails closed instead of returning a partial list', async () => {
    memory.staffOverflow = true
    try { await noWrites(() => store.readActuaciones(OWNER), 409) }
    finally { memory.staffOverflow = false }
  })
  // A separate synthetic fixture scope exercises same-date explicit repricing
  // without changing the main delivery/sequence/pagination scenario above.
  const mainEvents = clone(memory.events)
  try {
    memory.events = []
    const initial = await store.mutateActuaciones(OWNER, command('tarifa', { draft: rateDraft })) as { rate: ActuacionRate }
    let travel = await save(draft({ tipo: 'desplazamiento', km: '10' }))
    const originalTravel = clone(travel)
    const explicit = await store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, travelMode: 'horas_km', hourCents: 6000 } })) as { rate: ActuacionRate }
    const future = await store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, from: '2027-01-01', travelMode: 'fijo_horas_km', hourCents: 9000 } })) as { rate: ActuacionRate }
    await check('ordinary edits preserve historical pending travel mode even after same-date tariff v2', async () => {
      assert.equal(initial.rate.version, 1); assert.equal(explicit.rate.version, 2)
      assert.equal(initial.rate.from, explicit.rate.from)
      travel = await save(draft({ tipo: 'desplazamiento', km: '10', horas: '02:00' }), travel)
      assert.deepEqual(travel.rate, initial.rate)
      assert.equal(travel.rate.travelMode, 'pendiente'); assert.equal(travel.amountCents, null)
      assert.deepEqual(travel.pendingReasons, ['Modo de desplazamiento pendiente'])
      travel = await save(draft({ tipo: 'desplazamiento', km: '10', horas: '02:00', aplicarTarifaVigente: false }), travel)
      assert.deepEqual(travel.rate, initial.rate); assert.equal(travel.amountCents, null)
    })
    await check('explicit aplicarTarifaVigente resolves with v2 effective on row date, never future v3', async () => {
      travel = await save(draft({ tipo: 'desplazamiento', km: '10', horas: '02:00', aplicarTarifaVigente: true }), travel)
      assert.deepEqual(travel.rate, explicit.rate)
      assert.notEqual(travel.rate.id, future.rate.id)
      assert.equal(travel.rate.travelMode, 'horas_km'); assert.equal(travel.hourRateCents, 6000)
      assert.equal(travel.kmHundredths, 1000)
      assert.equal(travel.rate.kmCents, 0)
      assert.equal(travel.amountCents, 12000); assert.deepEqual(travel.pendingReasons, [])
      assert.deepEqual(travel.privateCost, { hourCents: 1800, kmCents: 28, totalCents: 3880 })
      assert.deepEqual(memory.events.find(e => e.kind === 'actuacion' && e.key === travel.id && e.version === 1)!.payload, originalTravel)
      assert.deepEqual(originalTravel.rate, initial.rate); assert.equal(originalTravel.amountCents, null)
    })
    await check('aplicarTarifaVigente rejects nonboolean input without writes', async () => {
      await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: travel.id, expectedVersion: travel.version, draft: { ...draft(), aplicarTarifaVigente: 'true' } })), 400)
    })
    await check('known zero total never hides an unknown pending row or permits mixed delivery', async () => {
      const zero = await save(draft({ horas: '00:00', km: '0' }))
      const unresolved = await save(draft({ horas: 'PENDIENTES', km: '0' }))
      assert.equal(zero.amountCents, 0); assert.equal(unresolved.amountCents, null)
      const data = await store.readActuaciones(OWNER, { estado: 'pendiente' })
      assert.equal(data.totals.pendingUnknownCount, 1)
      assert.equal(data.totals.pendingKnownCents, travel.amountCents)
      await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: zero.id, version: zero.version }, { id: unresolved.id, version: unresolved.version }] })), 409)
      const result = await store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: zero.id, version: zero.version }] })) as { delivery: ActuacionDelivery }
      assert.equal(result.delivery.totalCents, 0); assert.equal(result.delivery.lines.length, 1)
    })
  } finally {
    memory.events = mainEvents
  }
  // Archived/imported events are seeded ONLY into this local double. They are
  // intentionally not created through guardar, which must reject 2023–2025.
  try {
    const legacy: ActuacionRow = {
      ...clone(historical), id: randomUUID(), fecha: '2025-06-01', estado: 'pendiente',
      kmHundredths: 1000, rate: { ...rate1, kmCents: 28 }, amountCents: 5446,
      privateCost: { hourCents: 1800, kmCents: 28, totalCents: 2080 },
      descripcion: 'ARCHIVED SYNTHETIC 2025; old stored amount is not a current invoice',
    }
    const legacyUnknown: ActuacionRow = {
      ...clone(legacy), id: randomUUID(), fecha: '2025-12-31', minutos: null,
      amountCents: null, pendingReasons: ['Horas pendientes'],
      privateCost: { hourCents: 1800, kmCents: 28, totalCents: null },
    }
    const seeds: Event[] = [legacy, legacyUnknown].map(row => ({
      id: randomUUID(), kind: 'actuacion', key: row.id, version: row.version, payload: clone(row), actorId: OWNER,
    }))
    memory.events.push(...seeds)
    await check('old stored pending 2025 rows read as informative, excluded from known/unknown pending totals without rewrites', async () => {
      const before = clone(memory.events), receiptCount = memory.receipts.length
      const data = await store.readActuaciones(OWNER, { anio: '2025' })
      assert.equal(data.rows.length, 2)
      assert.ok(data.rows.every(row => row.estado === 'informativo'))
      assert.equal(data.rows.find(row => row.id === legacy.id)!.amountCents, 5446)
      assert.equal(data.rows.find(row => row.id === legacyUnknown.id)!.amountCents, null)
      assert.deepEqual(data.totals, { pendingCount: 0, pendingKnownCents: 0, pendingUnknownCount: 0 })
      const informative = await store.readActuaciones(OWNER, { anio: '2025', estado: 'informativo' })
      assert.deepEqual(new Set(informative.rows.map(row => row.id)), new Set([legacy.id, legacyUnknown.id]))
      const pending = await store.readActuaciones(OWNER, { estado: 'pendiente' })
      assert.deepEqual(new Set(pending.rows.map(row => row.id)), new Set([override.id, unknown.id]))
      assert.deepEqual(pending.totals, { pendingCount: 2, pendingKnownCents: 9800, pendingUnknownCount: 1 })
      assert.deepEqual(memory.events, before)
      assert.ok(memory.receipts.slice(receiptCount).every(receipt => receipt.readOnly && receipt.attemptedInserts === 0))
      assert.equal(memory.events.find(event => event.id === seeds[0].id)!.payload.estado, 'pendiente')
    })
    await check('old stored 2025 pending row cannot enter any single/mixed albaran or be manually rewritten', async () => {
      for (const archived of [legacy, legacyUnknown]) {
        await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: archived.id, version: archived.version }] })), 409)
      }
      await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: override.id, version: override.version }, { id: legacy.id, version: legacy.version }] })), 409)
      await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: legacy.id, expectedVersion: legacy.version, draft: draft({ fecha: legacy.fecha }) })), 409)
      // Select v1 explicitly so the rejection is the historical policy, not v2's future effective date.
      await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: override.id, expectedVersion: override.version, draft: draft({ fecha: '2025-12-31', aplicarTarifaVigente: true }) })), 409)
    })
  } finally {
    memory.events = clone(mainEvents)
  }
  try {
    let parking: ActuacionRow
    await check('parking 9.80 without receipt remains a known 980-cent amount but blocks single/mixed delivery', async () => {
      parking = await save(draft({ tipo: 'gasto', horas: '00:00', km: '0', gasto: '9,80', expenseReceiptRef: null }))
      assert.equal(parking.amountCents, 980)
      assert.deepEqual(parking.pendingReasons, ['Pendiente de justificante'])
      const data = await store.readActuaciones(OWNER, { estado: 'pendiente' })
      assert.deepEqual(data.totals, { pendingCount: 3, pendingKnownCents: 10780, pendingUnknownCount: 1 })
      await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: parking.id, version: parking.version }] })), 409)
      await noWrites(() => store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: override.id, version: override.version }, { id: parking.id, version: parking.version }] })), 409)
    })
    await check('verified receipt resolves parking without changing its amount and allows delivery', async () => {
      parking = await save(draft({ tipo: 'gasto', horas: '00:00', km: '0', gasto: '9,80', expenseReceiptRef: 'SYNTHETIC RECEIPT ONLY' }), parking)
      assert.equal(parking.amountCents, 980); assert.deepEqual(parking.pendingReasons, [])
      const result = await store.mutateActuaciones(OWNER, command('albaran', { selection: [{ id: parking.id, version: parking.version }] })) as { delivery: ActuacionDelivery }
      assert.equal(result.delivery.totalCents, 980)
      assert.equal(result.delivery.lines[0].expenseReceiptRef, 'SYNTHETIC RECEIPT ONLY')
    })
    await check('actualizacion bills 10652 per real hour, ignores hourly override/km for billing and keeps private real cost', async () => {
      const update = await save(draft({ tipo: 'actualizacion', horas: '01:00', km: '10', tarifaHora: '49,00' }))
      assert.equal(update.hourRateCents, 10652); assert.equal(update.amountCents, 10652)
      assert.equal(update.minutos, 60); assert.equal(update.kmHundredths, 1000)
      assert.deepEqual(update.privateCost, { hourCents: 1800, kmCents: 28, totalCents: 2080 })
      assert.deepEqual(update.pendingReasons, [])
      const data = await store.readActuaciones(OWNER)
      assert.equal(data.canManagePrivateData, true)
      assert.deepEqual(data.rows.find(row => row.id === update.id)!.privateCost, update.privateCost)
      await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { draft: draft({ tipo: 'actualizacion', actualizacionId: randomUUID() }) })), 403)
    })
  } finally {
    memory.events = clone(mainEvents)
  }
  try {
    const core = await import('../lib/draxton-actuaciones-core')
    const importedDraft = draft({ horas: '00:03', km: '12,50', pagadoNomina: true, mesNomina: '2026-05', observaciones: 'PRIVATE SYNTHETIC OBSERVATIONS', expenseReceiptRef: 'SYNTHETIC RECEIPT', descripcion: 'SYNTHETIC IMPORT GROUP' })
    const source = { sheet: 'SYNTHETIC ONLY', row: 2, fingerprint: core.sourceFingerprint({ synthetic: true, duration: '00:03' }), fileSha256: createHash('sha256').update('SYNTHETIC; no source file read').digest('hex') }
    const imported = core.reconcileBillingGroup([2, 3].map(row => ({
      ...core.buildActuacion(importedDraft, rate1, { id: TECH.id, nombre: TECH.nombreCompleto }),
      source: { ...source, row }, declaredBy: 'SYNTHETIC DECLARANT',
    })))
    const importedOriginal = imported.find(row => row.roundingAdjustmentCents === 1)!
    assert.ok(importedOriginal, 'The actual reconciler must allocate the authentic group rounding cent')
    memory.events.push(...imported.map(row => ({ id: randomUUID(), kind: 'actuacion', key: row.id, version: row.version, payload: clone(row), actorId: OWNER })))
    await check('imported rounding group rejects edits to economic inputs with 409 and zero writes', async () => {
      assert.equal(imported.reduce((total, row) => total + row.amountCents!, 0), 517)
      assert.equal(importedOriginal.amountCents, 259)
      assert.equal(core.calcAmount(importedOriginal).amountCents, 258)
      for (const changes of [
        { horas: '00:04' }, { tarifaHora: '52,00' }, { tipo: 'remoto' as const }, { gasto: '1,00' },
        { fecha: '2026-12-01', aplicarTarifaVigente: true },
      ]) {
        await noWrites(() => store.mutateActuaciones(OWNER, command('guardar', { id: importedOriginal.id, expectedVersion: importedOriginal.version, draft: { ...importedDraft, ...changes } })), 409)
      }
    })
    await check('imported group description-only edit preserves adjustment, snapshot, source and all private fields', async () => {
      const originalEvent = clone(memory.events.find(event => event.kind === 'actuacion' && event.key === importedOriginal.id)!)
      const edited = await save({ ...importedDraft, descripcion: 'EDITED SYNTHETIC DESCRIPTION' }, importedOriginal)
      assert.equal(edited.version, importedOriginal.version + 1)
      assert.equal(edited.descripcion, 'EDITED SYNTHETIC DESCRIPTION')
      for (const field of ['minutos', 'tipo', 'hourRateCents', 'gastoCents', 'amountCents', 'roundingAdjustmentCents', 'roundingGroup', 'rate', 'source', 'declaredBy', 'expenseReceiptRef', 'pagadoNomina', 'mesNomina', 'observaciones', 'kmHundredths', 'privateCost'] as const) {
        assert.deepEqual(edited[field], importedOriginal[field], field)
      }
      assert.deepEqual(edited.privateCost, { hourCents: 1800, kmCents: 28, totalCents: 440 })
      assert.deepEqual(memory.events.find(event => event.id === originalEvent.id), originalEvent)
      assert.deepEqual(memory.receipts.at(-1)!.events.map(event => event.kind), ['actuacion', 'request'])
      const data = await store.readActuaciones(OWNER)
      assert.deepEqual(data.rows.find(row => row.id === edited.id), edited)
    })
  } finally {
    memory.events = clone(mainEvents)
  }
  await check('parameterized tariff pagination retains all versions, not just common entity head', async () => {
    for (let n = 3; n <= 101; n += 1) {
      await store.mutateActuaciones(OWNER, command('tarifa', { draft: { ...rateDraft, from: '2027-01-01', notes: `[SYNTHETIC TEST ONLY] pagination ${n}` } }))
    }
    const start = memory.traces.length
    const data = await store.readActuaciones(OWNER)
    assert.equal(data.rates.length, 101)
    assert.deepEqual(data.rates.map(r => r.version), Array.from({ length: 101 }, (_, n) => 101 - n))
    assert.deepEqual(data.rates.find(r => r.version === 1), rate1)
    assert.deepEqual(data.rows.find(r => r.id === second.id)!.rate, rate2)
    const tariffQueries = memory.traces.slice(start).filter(t => t.text?.includes("kind='tarifa' ORDER BY version DESC"))
    assert.deepEqual(tariffQueries.map(t => t.values), [[0], [100]])
  })
  await check('own request audit is minimal, actor-bound, unique and atomic with domain events', async () => {
    const requests = memory.events.filter(e => e.kind === 'request')
    assert.ok(requests.length > 0)
    assert.equal(new Set(memory.events.map(e => e.id)).size, memory.events.length)
    assert.equal(new Set(memory.events.map(e => `${e.kind}:${e.key}:${e.version}`)).size, memory.events.length)
    for (const event of requests) {
      assert.equal(event.actorId, OWNER); assert.equal(event.version, 1)
      assert.match(event.key, /^3:/); assert.match(event.key.slice(2), UUID)
      assert.deepEqual(Object.keys(event.payload).sort(), ['action', 'hash', 'result'])
      assert.match(event.payload.hash, /^[0-9a-f]{64}$/)
      assert.equal(event.payload.result.success, true)
    }
    const deliveryAudit = requests.find(e => e.key === `3:${deliveryRequest.requestId}`)!
    assert.equal(deliveryAudit.payload.hash, createHash('sha256').update(JSON.stringify(deliveryRequest)).digest('hex'))
    for (const receipt of memory.receipts.filter(r => r.committed && r.events.length)) {
      assert.equal(receipt.options.isolationLevel, 'Serializable'); assert.equal(receipt.locked, true)
      assert.equal(receipt.events.filter(e => e.kind === 'request').length, 1)
      assert.equal(receipt.events.at(-1)!.kind, 'request')
      const audit = receipt.events.at(-1)!
      const expected = audit.payload.action === 'albaran' ? audit.payload.result.delivery.lines.length + 2 : 2
      assert.equal(receipt.events.length, expected, 'Only required business events and a single request audit')
    }
    const liveActorTrace = memory.traces.find(t => t.text?.includes('usuarios_admin') && t.text.endsWith('FOR SHARE'))!
    assert.ok(liveActorTrace)
    assert.ok(memory.traces.some(t => t.operation === 'usuarioAdmin.findUnique'))
    assert.equal(memory.traces.some(t => t.operation.startsWith('permisoArea') || t.operation.startsWith('permisoUsuario')), false, 'Canonical owner short-circuits without permission seeding')
    assert.equal(memory.unexpectedCalls, 0)
    assert.equal(networkAttempts, 0)
  })
  await check('static native auth uses live Area4 capabilities, same-origin and impersonation denial', () => {
    const auth = readFileSync(resolve(ROOT, 'lib/draxton-actuaciones-auth.ts'), 'utf8')
    assert.match(auth, /import\s*\{\s*requireArea4Capability\s*\}\s*from ['"]\.\/area4\/live-admin['"]/)
    assert.match(auth, /requireArea4Capability\(prisma,\s*ACTUACIONES_AREA,\s*'lectura',\s*req\.nextUrl\.pathname\)/)
    for (const fragment of ["caps.push('escritura')", "action==='albaran'||action==='facturar'", "caps.push('confirmar')", "exporting||action==='albaran'", "caps.push('exportar')", "requireArea4Capability(prisma,ACTUACIONES_AREA,cap,req.nextUrl.pathname)", "check.principal.id!==auth.principal.id", "auth.session.impersonation", "x-io-acting-session", "next-action", "url.protocol!=='https:'", "req.headers.get('origin')!==url.origin", "req.headers.get('sec-fetch-site')!=='same-origin'", "application/json", "64*1024", "reader.cancel()", "'Cache-Control': 'private, no-store'"]) assert.ok(auth.includes(fragment), fragment)
    assert.ok(!/getServerSession|credentials|signIn|createSession|usuarioAdmin\.create/.test(auth))
  })
  await check('static handlers authorize before body/service and recheck command C/X capabilities', () => {
    const route = readFileSync(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/route.ts'), 'utf8')
    const post = route.slice(route.indexOf('export async function POST'))
    assert.ok(post.indexOf('requireActuacionesRequest(req)') < post.indexOf('boundedActuacionesJson(req)'))
    assert.ok(post.indexOf('requireActuacionesRequest(req,body.action)') < post.indexOf('mutateActuaciones(actor,raw)'))
    assert.ok(post.includes('actor!==actor2'))
    assert.ok(post.includes("req.nextUrl.searchParams.has('action')") && post.includes("req.nextUrl.searchParams.has('accion')"))
    const exportRoute = readFileSync(resolve(ROOT, 'app/api/admin/clientes/ggcc/draxton/actuaciones-facturables/albaranes/[id]/exportar/route.ts'), 'utf8')
    assert.ok(exportRoute.includes('requireActuacionesRequest(req,undefined,true)'))
    assert.ok(exportRoute.indexOf('requireActuacionesRequest(req,undefined,true)') < exportRoute.indexOf('readActuacionDelivery(actorId,id)'))
    assert.match(route, /runtime='nodejs'/); assert.match(exportRoute, /runtime='nodejs'/)
  })
  await check('static store never persists to payroll/provider or broad personal projections', () => {
    const source = readFileSync(resolve(ROOT, 'lib/draxton-actuaciones-store.ts'), 'utf8')
    assert.ok(!/fetch\(|axios|stripe|nomina\.(?:create|update)|empleado\.(?:create|update)|usuarioAdmin\.(?:create|update)|\$queryRawUnsafe|\$executeRawUnsafe|SELECT\s+\*/i.test(source))
    assert.ok(source.includes('verificarPermisoServer(actorId, ACTUACIONES_AREA, undefined, tx)'))
    for (const trace of memory.traces.filter(t => t.operation.startsWith('empleado.'))) {
      assert.deepEqual(trace.args.select, { id: true, nombreCompleto: true })
    }
    for (const trace of memory.traces.filter(t => t.operation === '$executeRaw' && t.text!.startsWith('INSERT'))) {
      assert.ok(trace.text!.startsWith('INSERT INTO draxton_actuaciones_eventos('))
    }
    assert.equal(networkAttempts, 0)
  })

  console.log(`OK Draxton store: ${passed} grupos sintéticos; ${memory.events.length} eventos exclusivamente en memoria; DB/red/proveedores/sesiones/usuarios/nóminas reales: 0.`)
  console.log('Alcance: servicio nativo y lectura estática de handlers/auth. Sin prueba de concurrencia PostgreSQL ni ejecución de middleware/auth de sesión.')
}

if (!process.argv.includes(CHILD)) {
  // Do not inherit DATABASE_URL, auth credentials, or any real environment flags.
  const child = spawnSync(process.execPath, [...process.execArgv, resolve(__dirname, 'test-draxton-actuaciones-store.ts'), CHILD], {
    cwd: ROOT, env: SYNTHETIC_ENV, stdio: 'inherit', timeout: 120_000,
  })
  if (child.error) throw child.error
  if (child.signal || child.status === null) throw new Error('Synthetic test child did not finish normally')
  process.exitCode = child.status
} else {
  run().catch(error => { console.error(error); process.exitCode = 1 })
}
