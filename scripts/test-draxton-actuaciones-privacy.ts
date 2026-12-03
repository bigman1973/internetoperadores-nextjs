import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import net from 'node:net'
import tls from 'node:tls'
import ts from 'typescript'
import type { ActuacionDraft, ActuacionRate, ActuacionRow, ActuacionDelivery } from '../lib/draxton-actuaciones-contract'
import {
  actuacionesPrivateDataAllowed, hasPrivateActuacionFields, prepareActuacionPrivateDraft,
  projectActuacionRow, projectActuacionRate, projectActuacionDelivery, projectActuacionesMutation,
} from '../lib/draxton-actuaciones-privacy'

/** No .env, native Prisma, users, sessions or network. ACL is a double returning
 * existing grants: this tests data privacy independently, not Area4 policy. */
const ROOT = resolve(__dirname, '..')
const CHILD = '--synthetic-actuaciones-privacy'
const ENV: NodeJS.ProcessEnv & Record<string, string> = {
  PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/ubuntu', TZ: 'UTC', NODE_ENV: 'test',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', FINANCE_DEPLOYMENT_READ_ONLY: '0', IO_PRODUCTION_READ_ONLY: '0',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic-never-connect@127.0.0.1:1/io_staging_finanzas',
}
const ACTOR = 7
const TECH = { id: randomUUID(), nombreCompleto: 'Técnico sintético privacidad' }
const rate: ActuacionRate = {
  id: randomUUID(), version: 1, from: '2025-05-01', hourCents: 5166, kmCents: 28,
  fixedCents: 2500, travelMode: 'pendiente', notes: 'PRIVATE_RATE_NOTES', actorId: ACTOR,
}
const row: ActuacionRow = {
  id: randomUUID(), version: 1, tecnicoId: TECH.id, tecnicoNombre: TECH.nombreCompleto,
  fecha: '2026-12-01', minutos: 60, tipo: 'presencial', kmHundredths: 12345, gastoCents: 0,
  rate, hourRateCents: 5166, amountCents: 5166, pendingReasons: [], descripcion: 'Trabajo sintético',
  solicitadoPor: 'Solicitante sintético', incidenciaId: null, pagadoNomina: true, mesNomina: '2026-12',
  observaciones: ' PRIVATE_OBSERVATIONS \n', estado: 'pendiente', albaranId: null, albaranNumero: null, facturaNumero: null,
  source: { sheet: 'PRIVATE_SOURCE', row: 1, fingerprint: 'PRIVATE_FINGERPRINT', fileSha256: 'PRIVATE_HASH' },
  privateCost: { hourCents: 1800, kmCents: 28, totalCents: 9876 },
  expenseReceiptRef: null, declaredBy: 'Víctor',
  roundingAdjustmentCents: 0,
}
const draft: ActuacionDraft = {
  tecnicoId: TECH.id, fecha: row.fecha, horas: '01:00', tipo: 'presencial', km: '123.45', gasto: '0', tarifaHora: '',
  descripcion: row.descripcion, solicitadoPor: row.solicitadoPor, incidenciaId: null,
  pagadoNomina: true, mesNomina: row.mesNomina, observaciones: row.observaciones,
}
const { pagadoNomina: _paid, mesNomina: _month, observaciones: _notes, km: _km, ...publicDraft } = draft
const delivery: ActuacionDelivery = {
  id: randomUUID(), version: 1, numero: 'BOR-DRAX-2026-00001', fecha: row.fecha, estado: 'borrador',
  lines: [structuredClone(row)], totalCents: 5166, requestId: randomUUID(),
}
type Event = { kind: string; key: string; version: number; payload: any }
const seed: Event[] = [
  { kind: 'tarifa', key: 'tarifas', version: 1, payload: rate },
  { kind: 'actuacion', key: row.id, version: 1, payload: row },
]
function assertNoPrivate(value: unknown) {
  const encoded = JSON.stringify(value)
  for (const secret of ['pagadoNomina', 'mesNomina', 'observaciones', 'notes', 'kmHundredths', 'kmCents', 'privateCost', 'PRIVATE_', 'unreviewedField']) assert.ok(!encoded.includes(secret), secret)
}
const command = (action: string, fields: Record<string, unknown> = {}) => ({ action, requestId: randomUUID(), ...fields })

async function run() {
  assert.equal(process.env.DATABASE_URL, ENV.DATABASE_URL)
  let networkAttempts = 0
  const noNetwork = () => { networkAttempts++; throw new Error('Network forbidden in synthetic privacy tests') }
  globalThis.fetch = noNetwork as any
  net.connect = noNetwork as any; net.createConnection = noNetwork as any; tls.connect = noNetwork as any
  let passed = 0
  async function check(name: string, fn: () => unknown | Promise<unknown>) {
    try { await fn(); passed++; console.log(`PASS ${name}`) } catch (error) { console.error(`FAIL ${name}`); throw error }
  }
  await check('only the active canonical primary SUPER_ADMIN role qualifies; claims and extra roles do not', () => {
    assert.equal(actuacionesPrivateDataAllowed({ activo: true, rol: 'SUPER_ADMIN' }), true)
    for (const principal of [null, undefined, {}, { activo: false, rol: 'SUPER_ADMIN' }, { activo: true, rol: 'ADMIN', roles: ['SUPER_ADMIN'] }, { activo: true, rol: 'super_admin' }]) assert.equal(actuacionesPrivateDataAllowed(principal), false)
  })
  await check('pure allowlist strips payroll/observations/rate notes/source and unknown future fields recursively', () => {
    const broadRow = { ...row, unreviewedField: 'PRIVATE_FUTURE', rate: { ...rate, unreviewedField: 'PRIVATE_FUTURE' },
      privateCost: { ...row.privateCost!, unreviewedField: 'PRIVATE_FUTURE' } }
    const broadDelivery = { ...delivery, lines: [broadRow], unreviewedField: 'PRIVATE_FUTURE' }
    assertNoPrivate(projectActuacionRow(broadRow))
    assertNoPrivate(projectActuacionRate(broadRow.rate))
    assertNoPrivate(projectActuacionDelivery(broadDelivery))
    const projected = projectActuacionesMutation({ success: true, row: broadRow, rate: broadRow.rate, delivery: broadDelivery, unreviewedField: 'PRIVATE_FUTURE' })
    assertNoPrivate(projected)
    assert.equal(projected.row!.amountCents, row.amountCents)
    assert.equal(projected.delivery!.totalCents, delivery.totalCents)
    assert.equal(projected.row!.rate.hourCents, rate.hourCents)
    assert.equal(projected.row!.actualizacionId, row.actualizacionId)
    assert.equal(projected.row!.declaredBy, row.declaredBy)
    assert.equal(projectActuacionRow({ ...row, actualizacionId: 'synthetic-reviewed-link' }).actualizacionId, 'synthetic-reviewed-link')
    assert.equal(projected.row!.expenseReceiptRef, null)
    assert.equal(projected.row!.roundingAdjustmentCents, 0)
    assert.equal('kmHundredths' in projected.row!, false)
    assert.equal('kmCents' in projected.row!.rate, false)
    assert.equal('privateCost' in projected.row!, false)
    assert.deepEqual(projectActuacionRow(broadRow, true), row)
    projected.row!.pendingReasons.push('Test mutation')
    assert.deepEqual(row.pendingReasons, [])
  })
  await check('SUPER_ADMIN projection preserves reviewed private fields and frozen snapshots without aliasing', () => {
    assert.deepEqual(projectActuacionRow(row, true), row)
    assert.deepEqual(projectActuacionDelivery(delivery, true), delivery)
    const projected = projectActuacionRow(row, true)
    projected.rate.notes = 'CHANGED'; projected.source!.sheet = 'CHANGED'; projected.privateCost!.totalCents = 1
    assert.equal(row.rate.notes, 'PRIVATE_RATE_NOTES'); assert.equal(row.source!.sheet, 'PRIVATE_SOURCE')
    assert.equal(row.privateCost!.totalCents, 9876)
    assert.equal(projected.kmHundredths, row.kmHundredths)
    assert.equal(projected.rate.kmCents, rate.kmCents)
  })
  await check('non-SA draft preparation preserves exact previous private values and ignores hostile overwrites', () => {
    const prepared = prepareActuacionPrivateDraft({ ...draft, pagadoNomina: false, mesNomina: null, observaciones: '', km: '0' }, false, row)
    assert.equal(prepared.pagadoNomina, true); assert.equal(prepared.mesNomina, row.mesNomina)
    assert.equal(prepared.observaciones, row.observaciones)
    assert.equal(prepared.km, '123.45')
    assert.equal(prepareActuacionPrivateDraft(publicDraft, false, { ...row, kmHundredths: 100000000 }).km, '1000000.00')
    assert.equal(prepareActuacionPrivateDraft(publicDraft, false, { ...row, kmHundredths: 1 }).km, '0.01')
    assert.deepEqual(prepareActuacionPrivateDraft(publicDraft, false), { ...publicDraft, km: '0', pagadoNomina: false, mesNomina: null, observaciones: '' })
    assert.deepEqual(prepareActuacionPrivateDraft(draft, true, row), draft)
    for (const field of ['pagadoNomina', 'mesNomina', 'observaciones', 'km', 'kmCents', 'kmHundredths', 'privateCost', 'source', 'notes']) {
      assert.equal(hasPrivateActuacionFields({ [field]: undefined }), true)
      assert.equal(hasPrivateActuacionFields({ nested: [{ [field]: undefined }] }), true)
    }
    const circular = { nested: null as unknown }; circular.nested = circular
    assert.equal(hasPrivateActuacionFields(circular), false)
    assert.equal(hasPrivateActuacionFields(publicDraft), false)
  })

  let events = structuredClone(seed)
  let role = 'ADMIN', active = true, aclAllowed = true
  let transactions = 0, liveReads = 0, aclReads = 0
  const transactionContexts = new Set<object>()
  const heads = (kind: string, working: Event[]) => {
    const map = new Map<string, Event>()
    for (const event of working.filter(event => event.kind === kind)) if (!map.has(event.key) || event.version > map.get(event.key)!.version) map.set(event.key, event)
    return [...map.values()].map(event => ({ payload: structuredClone(event.payload) }))
  }
  const prismaDouble = {
    async $transaction(callback: (tx: any) => Promise<unknown>, options: any) {
      transactions++
      assert.ok(['RepeatableRead', 'Serializable'].includes(options.isolationLevel))
      const working = structuredClone(events)
      let locked = false
      const tx: any = {
        async $queryRaw(sql: any) {
          const text = sql.text.replace(/\$\d+/g, '?').replace(/\s+/g, ' ').trim()
          const values = sql.values
          assert.match(text, /\bLIMIT (?:1|100)\b/)
          if (text === 'SELECT current_database() AS db,current_user AS usuario LIMIT 1') return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas' }]
          if (/^SELECT id FROM usuarios_admin WHERE id=/.test(text)) {
            assert.equal(values[0], ACTOR)
            if (options.isolationLevel === 'Serializable') assert.ok(text.endsWith('FOR SHARE'))
            return active ? [{ id: ACTOR }] : []
          }
          if (text.includes("to_regclass('draxton_actuaciones_eventos')")) return [{ ok: true }]
          if (text.includes("WHERE kind='request'")) return working.filter(e => e.kind === 'request' && e.key === values[0]).map(e => ({ payload: structuredClone(e.payload) }))
          if (text.includes("WHERE kind='tarifa'")) return heads('tarifa', working).slice(Number(values[0]), Number(values[0]) + 100)
          if (text.includes('SELECT DISTINCT ON (entity_key)')) return heads(String(values[0]), working).slice(Number(values[1]), Number(values[1]) + 100)
          throw new Error(`Unreviewed SQL ${text}`)
        },
        async $executeRaw(sql: any) {
          const text = sql.text.replace(/\$\d+/g, '?').replace(/\s+/g, ' ').trim()
          if (text === 'SET TRANSACTION READ ONLY') { assert.equal(options.isolationLevel, 'RepeatableRead'); return 0 }
          if (text === "SELECT pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'))") { locked = true; return 0 }
          assert.match(text, /^INSERT INTO draxton_actuaciones_eventos\(/)
          assert.equal(options.isolationLevel, 'Serializable'); assert.equal(locked, true)
          const [, kind, key, version, payload, actor] = sql.values
          assert.equal(actor, ACTOR)
          working.push({ kind, key, version, payload: JSON.parse(payload) }); return 1
        },
        usuarioAdmin: { async findUnique(args: any) {
          liveReads++
          assert.deepEqual(args, { where: { id: ACTOR }, select: { id: true, activo: true, rol: true, roles: true } })
          return { id: ACTOR, activo: active, rol: role, roles: ['SUPER_ADMIN'] }
        } },
        empleado: {
          async findFirst(args: any) { assert.equal(args.where.id, TECH.id); return TECH },
          async findMany() { return [TECH] },
        },
        guardiaIncidencia: { async findMany() { return [] } },
      }
      transactionContexts.add(tx)
      const result = await callback(tx)
      events = working
      return result
    },
  }
  // Load the real store with ONLY its DB and ACL dependencies replaced. Do not
  // import native prisma.ts or change the application's permission policy.
  const filename = resolve(ROOT, 'lib/draxton-actuaciones-store.ts')
  const source = readFileSync(filename, 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename }).outputText
  const mod = new Module(filename, module)
  ;(mod as any).filename = filename; (mod as any).paths = (Module as any)._nodeModulePaths(resolve(filename, '..'))
  const originalRequire = mod.require.bind(mod)
  // A module-local require also catches the store's deferred import('./prisma')
  // at call time, without restoring a global hook before the async call occurs.
  mod.require = function (id: string) {
    if (id === './prisma') return { prisma: prismaDouble }
    if (id === './permisos') return { verificarPermisoServer: async (actor: number, area: string, claim: unknown, tx: object) => {
      aclReads++; assert.equal(actor, ACTOR); assert.equal(claim, undefined)
      assert.equal(area, 'admin.clientes.ggcc.draxton.actuaciones_facturables'); assert.ok(transactionContexts.has(tx))
      return { lectura: aclAllowed, escritura: aclAllowed, confirmar: aclAllowed, exportar: aclAllowed }
    } }
    return originalRequire(id)
  }
  ;(mod as any)._compile(compiled, filename)
  const store = (mod as any).exports as typeof import('../lib/draxton-actuaciones-store')
  const status = async (operation: () => Promise<unknown>, expected: number) => {
    const before = structuredClone(events)
    await assert.rejects(operation, (error: any) => { assert.equal(error.status, expected); return true })
    assert.deepEqual(events, before)
  }
  const savedRow = () => heads('actuacion', events).find(item => item.payload.id === row.id)!.payload as ActuacionRow

  await check('GET with existing non-SA grants strips all private fields and returns explicit false flag', async () => {
    const before = structuredClone(events)
    const result = await store.readActuaciones(ACTOR)
    assert.equal(result.canManagePrivateData, false); assertNoPrivate(result)
    assert.equal(result.permissions.write, true); assert.equal(result.totals.pendingKnownCents, 5166)
    assert.deepEqual(events, before)
  })
  await check('non-SA cannot forge each private field, including false/null/empty reset values', async () => {
    for (const [field, value] of [['pagadoNomina', false], ['mesNomina', null], ['observaciones', ''], ['km', '0'], ['kmHundredths', 0], ['kmCents', 0], ['privateCost', null]]) {
      await status(() => store.mutateActuaciones(ACTOR, command('guardar', { id: row.id, expectedVersion: 1, draft: { ...publicDraft, [field as string]: value } })), 403)
    }
    await status(() => store.mutateActuaciones(ACTOR, command('guardar', { id: row.id, expectedVersion: 1, draft: { ...publicDraft, nested: [{ privateCost: { totalCents: 1 } }] } })), 403)
    await status(() => store.mutateActuaciones(ACTOR, command('tarifa', { draft: { ...rate, notes: '' } })), 403)
  })
  let editCommand: ReturnType<typeof command>
  await check('non-SA edit changes billable work while preserving stored payroll/private text exactly', async () => {
    editCommand = command('guardar', { id: row.id, expectedVersion: 1, draft: { ...publicDraft, horas: '02:00' } })
    const result = await store.mutateActuaciones(ACTOR, editCommand)
    assertNoPrivate(result)
    assert.equal(result.row!.amountCents, 10332); assert.equal(result.row!.version, 2)
    assert.equal(savedRow().pagadoNomina, true); assert.equal(savedRow().mesNomina, row.mesNomina)
    assert.equal(savedRow().observaciones, row.observaciones); assert.deepEqual(savedRow().rate, rate)
    assert.equal(savedRow().kmHundredths, row.kmHundredths)
    assert.deepEqual(savedRow().privateCost, row.privateCost)
    const before = structuredClone(events)
    assert.deepEqual(await store.mutateActuaciones(ACTOR, editCommand), result)
    assert.deepEqual(events, before)
    await status(() => store.mutateActuaciones(ACTOR, { ...editCommand, draft: { ...publicDraft, horas: '03:00' } }), 409)
  })
  await check('non-SA create initializes defaults server-side without exposing or granting private write', async () => {
    const result = await store.mutateActuaciones(ACTOR, command('guardar', { draft: publicDraft }))
    assertNoPrivate(result)
    const stored = heads('actuacion', events).find(item => item.payload.id === result.row!.id)!.payload
    assert.equal(stored.pagadoNomina, false); assert.equal(stored.mesNomina, null); assert.equal(stored.observaciones, '')
    assert.equal(stored.kmHundredths, 0)
  })
  let albaranCommand: ReturnType<typeof command>, deliveryId: string
  await check('non-SA albaran response and replay strip frozen delivery.lines without altering stored snapshots', async () => {
    albaranCommand = command('albaran', { selection: [{ id: row.id, version: 2 }] })
    const result = await store.mutateActuaciones(ACTOR, albaranCommand)
    assertNoPrivate(result); assert.equal(result.delivery!.totalCents, 10332)
    deliveryId = result.delivery!.id
    const frozen = heads('albaran', events)[0].payload as ActuacionDelivery
    assert.equal(frozen.lines[0].pagadoNomina, true); assert.equal(frozen.lines[0].observaciones, row.observaciones)
    const before = structuredClone(events)
    assert.deepEqual(await store.mutateActuaciones(ACTOR, albaranCommand), result)
    assert.deepEqual(events, before)
    const data = await store.readActuaciones(ACTOR)
    assertNoPrivate(data); assert.equal(data.deliveries[0].id, deliveryId)
    assert.equal('lines' in data.deliveries[0], false)
  })
  await check('non-SA facturar and replay hide payroll while keeping live row and frozen delivery untouched', async () => {
    const frozen = structuredClone(heads('albaran', events))
    const cmd = command('facturar', { id: row.id, expectedVersion: 3, facturaNumero: 'SYNTHETIC-001' })
    const result = await store.mutateActuaciones(ACTOR, cmd)
    assertNoPrivate(result); assert.equal(result.row!.estado, 'facturado')
    assert.equal(savedRow().pagadoNomina, true); assert.equal(savedRow().observaciones, row.observaciones)
    assert.deepEqual(heads('albaran', events), frozen)
    assertNoPrivate(await store.mutateActuaciones(ACTOR, cmd))
  })
  await check('non-SA tariff version omits private notes in result, nested rows, list and replay', async () => {
    const { id, version, actorId, notes, kmCents, ...publicRate } = rate
    const cmd = command('tarifa', { draft: publicRate })
    const result = await store.mutateActuaciones(ACTOR, cmd)
    assertNoPrivate(result); assert.equal(result.rate!.hourCents, rate.hourCents)
    assertNoPrivate(await store.mutateActuaciones(ACTOR, cmd))
    assertNoPrivate(await store.readActuaciones(ACTOR))
  })
  await check('replays of legacy full SA results re-project with current role, not stored authorization', async () => {
    role = 'SUPER_ADMIN'
    const cmd = command('guardar', { draft })
    const full = await store.mutateActuaciones(ACTOR, cmd)
    assert.equal(full.row!.pagadoNomina, true); assert.equal(full.row!.observaciones!.trim(), row.observaciones.trim())
    assert.equal(full.row!.kmHundredths, row.kmHundredths)
    assert.ok(full.row!.privateCost)
    const data = await store.readActuaciones(ACTOR)
    assert.equal(data.canManagePrivateData, true)
    const before = structuredClone(events)
    role = 'ADMIN'
    assertNoPrivate(await store.mutateActuaciones(ACTOR, cmd))
    assert.deepEqual(events, before)
    // A pre-patch cached delivery can contain arbitrary broader nested fields.
    const legacy = command('albaran', { selection: [{ id: row.id, version: 1 }] })
    events.push({ kind: 'request', key: `${ACTOR}:${legacy.requestId}`, version: 1, payload: {
      hash: createHash('sha256').update(JSON.stringify(legacy)).digest('hex'), action: 'albaran',
      result: { success: true, delivery: { ...delivery, lines: [{ ...row, unreviewedField: 'PRIVATE_FUTURE' }], unreviewedField: 'PRIVATE_FUTURE' }, unreviewedField: 'PRIVATE_FUTURE' },
    } })
    const count = events.length
    assertNoPrivate(await store.mutateActuaciones(ACTOR, legacy)); assert.equal(events.length, count)
    role = 'SUPER_ADMIN'
    const replay = await store.mutateActuaciones(ACTOR, legacy)
    assert.equal(replay.delivery!.lines[0].pagadoNomina, true)
    assert.equal(replay.delivery!.lines[0].rate.notes, rate.notes)
    assert.equal(replay.delivery!.lines[0].kmHundredths, row.kmHundredths)
    assert.deepEqual(replay.delivery!.lines[0].privateCost, row.privateCost)
    role = 'ADMIN'
  })
  await check('ACL/inactive user checks still run before cached replays; no access is granted by DTO code', async () => {
    aclAllowed = false
    await status(() => store.readActuaciones(ACTOR), 403)
    await status(() => store.mutateActuaciones(ACTOR, editCommand!), 403)
    aclAllowed = true; active = false
    await status(() => store.mutateActuaciones(ACTOR, editCommand!), 403)
    active = true
    assert.ok(transactions > 0); assert.ok(liveReads > 0); assert.ok(aclReads > 0); assert.equal(networkAttempts, 0)
  })
  await check('UI defaults fail-closed, gates private controls/details/notes and sends only public draft without flag', () => {
    const panel = readFileSync(resolve(ROOT, 'components/admin/DraxtonActuacionesPanel.tsx'), 'utf8')
    assert.ok(panel.includes('data?.canManagePrivateData === true'))
    for (const guard of ['{canManagePrivateData && <div', '{canManagePrivateData && draft.pagadoNomina', '{canManagePrivateData && <Field label="Observaciones"', '{canManagePrivateData && row.observaciones', '{canManagePrivateData && <Field label="Notas y justificación"', '{canManagePrivateData && rate.notes', 'draft: canManagePrivateData ? next : publicDraft', "...(canManagePrivateData ? { notes: rateForm.notes } : {})"]) assert.ok(panel.includes(guard), guard)
    const compile = ts.transpileModule(panel, { reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }, fileName: 'DraxtonActuacionesPanel.tsx' })
    assert.deepEqual(compile.diagnostics, [])
  })
  console.log(`OK privacidad Draxton: ${passed} grupos; red/DB/usuarios/sesiones reales: 0. ACL sintética, no prueba de PostgreSQL concurrente ni de navegador.`)
}

if (!process.argv.includes(CHILD)) {
  const child = spawnSync(process.execPath, [...process.execArgv, resolve(__dirname, 'test-draxton-actuaciones-privacy.ts'), CHILD], { cwd: ROOT, env: ENV, stdio: 'inherit', timeout: 120_000 })
  if (child.error) throw child.error
  if (child.signal || child.status === null) throw new Error('Privacy child did not finish normally')
  process.exitCode = child.status
} else run().catch(error => { console.error(error); process.exitCode = 1 })
