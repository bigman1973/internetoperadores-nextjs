import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'
import { resolve } from 'node:path'

type Sql = { text: string; strings: string[]; values: unknown[] }
type Event = { id: string; kind: string; key: string; version: number; payload: any; actorId: number }
type Execution = any
type Receipt = { options: any; attempted: number; committed: boolean; readOnly: boolean; locked: boolean; events: Event[]; creates: any[] }
const OWNER = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ROOT = resolve(__dirname, '..')
const bytes = readFileSync('/home/ubuntu/upload/IO-DRAXTONRRHHExtrasyactuaciones.xlsx')
const staff = [
  { id: 'synthetic-alejandro', nombreCompleto: 'Alejandro Martinez Cayuelas' },
  { id: 'synthetic-jesus', nombreCompleto: 'Jesús Parra' },
  { id: 'synthetic-patricia', nombreCompleto: 'Patricia Parra' },
  { id: 'synthetic-pol', nombreCompleto: 'Pol Terres', estado: 'BAJA' },
]
const proven2026: [string, string, number][] = [
  ['5c81d1e2-f7cc-4b7a-877e-dbe1d0daed0f', '01-24', 9], ['5eb73286-27ea-46ec-a043-8682f2c78233', '02-14', 1],
  ['5c495a0e-87fa-4e82-ab64-7ad5945c92c3', '02-21', 7], ['54ae7a34-4210-44f2-ad22-8525736595aa', '03-21', 6],
  ['54ad943d-7e17-41bd-82cb-1e58ad756bdb', '04-18', 7], ['d23e180a-dbc7-4427-b74c-d610afd40dce', '05-16', 8],
  ['a8844cb9-fdbf-4aed-b0dd-b47f790a72a0', '06-25', 8], ['5e3bdd57-1c83-4932-beed-e49c90656208', '06-27', 8],
  ['520a3c9c-272b-45cd-91dd-0fbf6124e58a', '07-25', 8],
]
const executions: Execution[] = [
  ...Array.from({ length: 22 }, (_, i) => ({ id: `synthetic-historical-${i}`, fecha: `202${i < 3 ? 3 : i < 13 ? 4 : 5}-01-${String(i + 1).padStart(2, '0')}`, tecnico_nombre: 'Alejandro Martinez Cayuelas', nivel_tecnico: 2, horas_dedicadas: i === 2 ? 2.33 : 1, tipo: 'remoto', descripcion: 'Historical synthetic execution', total_imputado: 0 })),
  ...proven2026.map(([id, date, hours]) => ({ id, fecha: `2026-${date}T00:00:00.000Z`, tecnico_nombre: 'MARTINEZ CAYUELAS, ALEJANDRO', nivel_tecnico: 2, horas_dedicadas: hours, tipo: 'remoto', descripcion: 'Proven update identity fixture', total_imputado: 0 })),
]
const clone = <T>(x: T): T => structuredClone(x)
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')

class MemoryPrisma {
  events: Event[] = []
  executions = clone(executions)
  traces: any[] = []
  receipts: Receipt[] = []
  middlewareCount = 0
  failKind: string | null = null
  actorActive = true
  principalActive = true
  principalRole = 'SUPER_ADMIN'
  schemaPresent = true
  identity = { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }
  unexpected = 0
  forbidden(name: string): never { this.unexpected++; throw new Error(`Unexpected operation: ${name}`) }
  parse(input: any) {
    assert.ok(input && typeof input === 'object' && Array.isArray(input.strings) && Array.isArray(input.values))
    assert.equal(input.strings.length, input.values.length + 1)
    const text = String(input.text || input.strings.join('?')).replace(/\$\d+/g, '?').replace(/\s+/g, ' ').trim()
    assert.ok(!/;|\b(?:UPDATE|DELETE|DROP|ALTER|CREATE|COPY)\b/i.test(text), text)
    assert.ok(!/\b(?:nominas|salarios|cuentas_bancarias|impersonation_sessions)\b/i.test(text), text)
    return { text, values: clone(input.values) }
  }
  client() {
    return {
      $transaction: this.transaction.bind(this), $use: () => { this.middlewareCount++ },
      $connect: () => this.forbidden('$connect'), $disconnect: () => this.forbidden('$disconnect'),
      $queryRaw: () => this.forbidden('root.$queryRaw'), $executeRaw: () => this.forbidden('root.$executeRaw'),
      $queryRawUnsafe: () => this.forbidden('$queryRawUnsafe'), $executeRawUnsafe: () => this.forbidden('$executeRawUnsafe'),
      usuarioAdmin: new Proxy({}, { get: (_t, k) => () => this.forbidden(`root.usuarioAdmin.${String(k)}`) }),
      permisoArea: new Proxy({}, { get: (_t, k) => () => this.forbidden(`root.permisoArea.${String(k)}`) }),
      permisoUsuario: new Proxy({}, { get: (_t, k) => () => this.forbidden(`root.permisoUsuario.${String(k)}`) }),
    }
  }
  async transaction(cb: any, options: any) {
    assert.ok(['Serializable', 'RepeatableRead'].includes(options.isolationLevel))
    const receipt: Receipt = { options: clone(options), attempted: 0, committed: false, readOnly: false, locked: false, events: [], creates: [] }
    this.receipts.push(receipt)
    const workingEvents = clone(this.events), workingExecutions = clone(this.executions)
    const trace = (op: string, args: any) => this.traces.push({ tx: this.receipts.length, op, args: clone(args) })
    const latest = (kind: string) => {
      const map = new Map<string, Event>()
      for (const e of workingEvents.filter(e => e.kind === kind)) if (!map.has(e.key) || map.get(e.key)!.version < e.version) map.set(e.key, e)
      return [...map.values()].sort((a, b) => a.key.localeCompare(b.key)).map(e => ({ payload: clone(e.payload) }))
    }
    const query = async (input: any) => {
      const { text, values } = this.parse(input); this.traces.push({ tx: this.receipts.length, op: '$queryRaw', text, values })
      assert.match(text, /^SELECT /); assert.match(text, /\bLIMIT (?:1|100|200)\b/)
      if (text === 'SELECT current_database() AS db,current_user AS usuario LIMIT 1') return [clone(this.identity)]
      if (/^SELECT id FROM usuarios_admin WHERE id=\? AND activo=true LIMIT 1(?: FOR SHARE)?$/.test(text)) return values[0] === OWNER && this.actorActive ? [{ id: OWNER }] : []
      if (text === "SELECT to_regclass('draxton_actuaciones_eventos') IS NOT NULL AS ok LIMIT 1") return [{ ok: this.schemaPresent }]
      if (/^SELECT id,fecha,tecnico_id AS "tecnicoId"/.test(text)) {
        const offset = Number(values[0] ?? 0), page = workingExecutions.slice(offset, offset + 200)
        return clone(page.map((e: any) => ({ id: e.id, fecha: e.fecha, tecnicoId: e.tecnico_id ?? e.tecnicoId ?? null, tecnicoNombre: e.tecnico_nombre ?? e.tecnicoNombre ?? null, nivelTecnico: e.nivel_tecnico ?? e.nivelTecnico, horasDedicadas: e.horas_dedicadas ?? e.horasDedicadas, tipo: e.tipo, descripcion: e.descripcion, totalImputado: e.total_imputado ?? e.totalImputado ?? 0 })))
      }
      if (text.includes('SELECT id::text,kind,entity_key AS key,version,payload FROM draxton_actuaciones_eventos')) {
        const offset = Number(values[0] ?? 0); return clone(workingEvents.slice(offset, offset + 200).sort((a, b) => a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key) || a.version - b.version).map(e => ({ id: e.id, kind: e.kind, key: e.key, version: e.version, payload: e.payload })))
      }
      if (text.includes("kind='importacion'")) return clone(workingEvents.filter(e => e.kind === 'importacion').sort((a, b) => b.version - a.version).slice(0, 1).map(e => ({ payload: e.payload })))
      if (text.includes("kind='tarifa'")) return latest('tarifa')
      if (text.includes('DISTINCT ON') && text.includes('kind=?')) return latest(String(values[0]))
      return this.forbidden(`query ${text}`)
    }
    const execute = async (input: any) => {
      const { text, values } = this.parse(input); this.traces.push({ tx: this.receipts.length, op: '$executeRaw', text, values })
      if (text === 'SET TRANSACTION READ ONLY') { receipt.readOnly = true; return 0 }
      if (text === "SELECT pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'))") { assert.equal(options.isolationLevel, 'Serializable'); receipt.locked = true; return 0 }
      if (text === 'LOCK TABLE actualizaciones_ejecuciones IN SHARE ROW EXCLUSIVE MODE') { assert.equal(receipt.locked, true); return 0 }
      assert.equal(text, 'INSERT INTO draxton_actuaciones_eventos(id,kind,entity_key,version,payload,actor_id) VALUES(?::uuid,?,?,?,?::jsonb,?)')
      assert.equal(receipt.locked, true); receipt.attempted++
      const [id, kind, key, version, payload, actor] = values
      assert.equal(actor, OWNER); assert.ok(['tarifa', 'actuacion', 'importacion'].includes(String(kind))); assert.match(String(id), UUID)
      if (this.failKind === kind) throw new Error('Synthetic append failure')
      const event = { id: String(id), kind: String(kind), key: String(key), version: Number(version), payload: JSON.parse(String(payload)), actorId: Number(actor) }
      assert.ok(!workingEvents.some(e => e.id === event.id || (e.kind === event.kind && e.key === event.key && e.version === event.version)))
      workingEvents.push(event); receipt.events.push(clone(event)); return 1
    }
    const tx: any = {
      $queryRaw: query, $executeRaw: execute,
      usuarioAdmin: { findUnique: async (args: any) => { trace('usuarioAdmin.findUnique', args); return { id: OWNER, activo: this.principalActive, rol: this.principalRole, roles: [this.principalRole], permisosArea4Vivos: true } } },
      permisoArea: { findUnique: async () => ({ activo: true }) }, permisoUsuario: { findMany: async () => [] }, auditoriaPermisosArea4: undefined,
      empleado: { findMany: async (args: any) => { trace('empleado.findMany', args); assert.equal(args.take, 501); return clone(staff) }, findFirst: async () => null },
      actualizacionEjecucion: { create: async (args: any) => { trace('actualizacionEjecucion.create', args); assert.deepEqual(Object.keys(args.data).sort(), ['descripcion', 'fecha', 'horasDedicadas', 'id', 'nivelTecnico', 'tecnicoId', 'tecnicoNombre', 'tipo'].sort()); assert.ok(!('totalImputado' in args.data)); if (this.failKind === 'execution') throw new Error('Synthetic execution failure'); workingExecutions.push(clone(args.data)); receipt.creates.push(clone(args.data)); return args.data } },
    }
    try { const result = await cb(new Proxy(tx, { get: (o, k) => k in o ? o[k] : this.forbidden(`tx.${String(k)}`) })); this.events = workingEvents; this.executions = workingExecutions; receipt.committed = true; return result } catch (e) { throw e }
  }
}

async function main() {
  process.env.VERCEL_ENV = 'preview'; process.env.VERCEL_GIT_COMMIT_REF = 'staging'; process.env.FINANCE_STAGING_SANDBOX = '1'; process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED = '1'; process.env.FINANCE_DEPLOYMENT_READ_ONLY = '0'; process.env.IO_PRODUCTION_READ_ONLY = '0'; process.env.AREA4_OWNER_USER_ID = '3'; process.env.DATABASE_URL = 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:1/io_staging_finanzas'; process.env.DRAXTON_ACTUACIONES_SYNTHETIC_TEST = '1'
  const memory = new MemoryPrisma(), shared = memory.client(); (globalThis as any).prisma = shared
  let network = 0; const denied = () => { network++; throw new Error('Network forbidden') }; globalThis.fetch = denied as any; net.connect = denied as any; net.createConnection = denied as any; tls.connect = denied as any
  const prisma = await import('../lib/prisma'); assert.equal(prisma.prisma, shared); assert.equal(memory.middlewareCount, 1)
  const store = await import('../lib/draxton-actuaciones-import-store')
  const before = () => ({ events: clone(memory.events), executions: clone(memory.executions) })
  const initialMemoryBeforeApply = before()
  const resetInitialMemory = () => { memory.events = clone(initialMemoryBeforeApply.events); memory.executions = clone(initialMemoryBeforeApply.executions) }
  const unchanged = async (fn: () => Promise<any>, re = /409|cambiado|coincide|failure/i) => { const b = before(); await assert.rejects(fn, re); assert.deepEqual(memory.events, b.events); assert.deepEqual(memory.executions, b.executions) }
  const check = async (name: string, fn: () => Promise<void>) => { await fn(); console.log(`PASS ${name}`) }
  const prepared = await store.prepareNativeActuacionesImport(OWNER, new Uint8Array(bytes))
  assert.equal(prepared.plan.rowsToCreate.length, 33); assert.equal(prepared.plan.newExecutions.length, 3); assert.equal(prepared.plan.rateToCreate?.version, 1)
  await check('prepare uses bounded native projections and read-only actor path', async () => { assert.equal(memory.receipts[0].readOnly, true); assert.equal(memory.receipts[0].locked, false); assert.ok(memory.traces.some(t => t.op === 'empleado.findMany')); assert.equal(network, 0) })
  await check('historical technician BAJA remains linked without employee creation or reactivation', async () => {
    const snapshot = clone(staff), pol = prepared.plan.rowsToCreate.filter(row => row.tecnicoId === 'synthetic-pol')
    assert.ok(pol.length > 0)
    assert.equal(staff.find(person => person.id === 'synthetic-pol')?.estado, 'BAJA')
    for (const trace of memory.traces.filter(t => t.op === 'empleado.findMany')) {
      assert.deepEqual(trace.args.select, { id: true, nombreCompleto: true })
      assert.equal(trace.args.where, undefined, 'Historical import census must not filter out BAJA')
    }
    const result = await store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared, true)
    assert.equal(result.rolledBack, true)
    assert.deepEqual(staff, snapshot)
    assert.ok(!memory.traces.some(t => /^empleado\.(create|update|upsert|delete)/.test(t.op)))
  })
  await check('trial executes all writes and rolls back exactly', async () => { const b = before(); const result = await store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared, true); assert.equal(result.rolledBack, true); assert.equal(result.rowsCreated, 33); assert.equal(result.updatesCreated, 3); assert.equal(result.ratesCreated, 1); assert.equal(result.importEventsCreated, 1); assert.deepEqual(memory.events, b.events); assert.deepEqual(memory.executions, b.executions); const r = memory.receipts.at(-1)!; assert.equal(r.attempted, 35); assert.equal(r.creates.length, 3); assert.equal(r.committed, false) })
  await check('successful apply commits 33 rows, 3 executions, one rate and one import receipt', async () => { const result = await store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared); assert.equal(result.success, true); assert.equal(result.rowsCreated, 33); assert.equal(result.updatesCreated, 3); assert.equal(result.ratesCreated, 1); assert.equal(result.importEventsCreated, 1); assert.equal(memory.events.filter(e => e.kind === 'actuacion').length, 33); assert.equal(memory.events.filter(e => e.kind === 'tarifa').length, 1); assert.equal(memory.events.filter(e => e.kind === 'importacion').length, 1); assert.equal(memory.executions.length, 34) })
  await check('identical replay returns zero proposed writes and preserves state', async () => { const b = before(); const result = await store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), await store.prepareNativeActuacionesImport(OWNER, new Uint8Array(bytes))); assert.equal(result.replay, true); assert.equal(result.rowsCreated, 0); assert.equal(result.updatesCreated, 0); assert.equal(result.ratesCreated, 0); assert.equal(result.importEventsCreated, 0); assert.deepEqual(memory.events, b.events); assert.deepEqual(memory.executions, b.executions); assert.equal(memory.receipts.at(-1)!.attempted, 0) })
  await check('wrong prepared actor, hash, changed execution, and rate-head event reject without writes', async () => { const badActor = clone(prepared); badActor.actorId = 99; await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), badActor)); const badHash = clone(prepared); badHash.nativeHash = 'x'.repeat(64); await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), badHash)); const changed = memory.executions[0].descripcion; memory.executions[0].descripcion = 'changed read fixture'; try { await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared)) } finally { memory.executions[0].descripcion = changed }; const event = { id: randomUUID(), kind: 'tarifa', key: 'tarifas', version: 99, payload: { changed: true }, actorId: OWNER }; memory.events.push(event); try { await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared)) } finally { memory.events.pop() } })
  await check('inactive/non-SUPER_ADMIN/read-only primary actors reject with no writes', async () => { const forbidden = (error: any) => { assert.equal(error?.status, 403); return true }; memory.principalActive = false; await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared), forbidden); memory.principalActive = true; memory.principalRole = 'ADMIN'; await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared), forbidden); memory.principalRole = 'SUPER_ADMIN'; await unchanged(() => store.applyNativeActuacionesImport(99, new Uint8Array(bytes), prepared), forbidden) })
  await check('execution/create or event append failure rolls back all prior writes', async () => { resetInitialMemory(); memory.failKind = 'execution'; await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared), /failure/i); resetInitialMemory(); memory.failKind = 'importacion'; await unchanged(() => store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), prepared), /failure/i); memory.failKind = null })
  await check('existing synthetic tariff version 1 advances import to version 2', async () => { resetInitialMemory(); memory.events.push({ id: randomUUID(), kind: 'tarifa', key: 'tarifas', version: 1, payload: { id: 'synthetic-tarifa-20261202', version: 1, from: '2026-12-02', hourCents: 5500, kmCents: 65, fixedCents: 0, travelMode: 'pendiente', notes: 'Synthetic baseline tariff', actorId: OWNER, createdAt: '2026-12-02T00:00:00.000Z' }, actorId: OWNER }); const baselinePrepared = await store.prepareNativeActuacionesImport(OWNER, new Uint8Array(bytes)); assert.equal(baselinePrepared.plan.rateToCreate?.version, 2); const result = await store.applyNativeActuacionesImport(OWNER, new Uint8Array(bytes), baselinePrepared); assert.equal(result.ratesCreated, 1); assert.equal(memory.events.filter(e => e.kind === 'tarifa').length, 2) })
  assert.equal(memory.unexpected, 0); assert.equal(network, 0)
  console.log('PASS native import-store: prepare/trial/apply/replay/guards/atomic rollback; no DB/network/auth/session/cost access')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
