import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {
  SUPPORT_DOWNLOAD_MANIFEST as files, parseSupportDownloadCheck, runSupportDownloadCheck,
  type SupportDownloadFetcher,
} from '../lib/soporte-remoto/check'
import { executeSupportDownloadMonitor, type SupportDownloadEmail } from '../lib/soporte-remoto/store'
import { executeSupportDownloadOperatorTest, type SupportOperatorTestDependencies } from '../lib/soporte-remoto/operator-test'
import {
  SUPPORT_OPERATOR_TEST_CONFIRMATION as CONFIRM, SUPPORT_OPERATOR_TEST_FILENAME as FILENAME,
  SUPPORT_OPERATOR_TEST_SCENARIO as SCENARIO, parseSupportDownloadReceipt, parseSupportOperatorTestCheck,
  parseSupportOperatorTestMailReceipt, supportOperatorTestCheckId as checkId,
  supportOperatorTestMailReservationId as reserveId, supportOperatorTestMailResultId as resultId,
  type SupportOperatorTestCheck,
} from '../lib/soporte-remoto/operator-test-receipt'
import {
  readSupportDownloadStatus, supportDownloadStatusFromReceipts, type SupportReadQuery,
} from '../lib/soporte-remoto/status'
import { runSupportDownloadOperatorTestCli } from '../scripts/run-soporte-remoto-staging-operator-test'

// Toda ejecución de este archivo es inyectada: no .env, DB, fetch global, Graph, teclado ni CLI real.
const NOW = new Date('2026-12-28T11:00:00.000Z')
const DAY = '2026-12-28'
const RUN = '00000000-0000-4000-8000-000000000001'
const RUN2 = '00000000-0000-4000-8000-000000000002'
const RUN3 = '00000000-0000-4000-8000-000000000003'
const ENV = {
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas@fixture.invalid/io_staging_finanzas',
  SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION: 'Basic c3ludGhldGljOnN5bnRoZXRpYw==',
}
const RAW = 'RAW_SECRET:postgresql://fixture.invalid/private'
function response(status: number, size: string | null) {
  return { status, headers: { get: (name: string) => name === 'content-length' ? size : null } as Headers,
    get body() { return assert.fail('sin cuerpos') },
    text() { return assert.fail('sin texto') }, arrayBuffer() { return assert.fail('sin descarga') } }
}
const goodFetch: SupportDownloadFetcher = async url => {
  const item = files.find(file => url.endsWith('/' + file.filename))
  assert.ok(item, 'URL canónica')
  return response(200, String(item.bytes))
}
function fixture() {
  const rows: any[] = [], creates: any[] = [], queries: SupportReadQuery[] = [], sql: string[] = [], events: string[] = []
  const behavior = { failCheck: false, failReservation: false, failResult: false, duplicateResult: false,
    database: 'io_staging_finanzas', user: 'io_staging_finanzas', identities: 0, wrongIdentityAt: 0,
    afterIdentity: undefined as undefined | (() => void), disconnectFailure: false, disconnects: 0,
    failMailRead: false, hangMailRead: false }
  let liveSequence = 0
  const db: any = {
    async $disconnect() { behavior.disconnects++; if (behavior.disconnectFailure) throw new Error(RAW) },
    async $queryRawUnsafe(query: string) {
      assert.equal(query, 'SELECT current_database() AS db, current_user AS usuario LIMIT 1')
      sql.push(query); events.push('identity'); behavior.identities++
      const dbName = behavior.wrongIdentityAt === behavior.identities ? 'production' : behavior.database
      behavior.afterIdentity?.()
      return [{ db: dbName, usuario: behavior.user }]
    },
    async $transaction(work: (tx: any) => Promise<unknown>, options: unknown) {
      assert.deepEqual(options, { maxWait: 2_000, timeout: 6_500 }); return work(db)
    },
    syncLog: {
      async create(args: any) {
        assert.deepEqual(args.select, { id: true }); creates.push(structuredClone(args)); events.push('create:' + args.data.tipo)
        assert.ok(behavior.identities >= 2)
        const receipt = JSON.parse(args.data.mensaje)
        if ((args.data.tipo === 'check' && behavior.failCheck) || (receipt.phase === 'RESERVATION' && behavior.failReservation)
          || (receipt.phase === 'RESULT' && behavior.failResult)) throw Object.assign(new Error(RAW), { code: 'P1001' })
        if (receipt.phase === 'RESULT' && behavior.duplicateResult) throw Object.assign(new Error(RAW), { code: 'P2002' })
        const id = args.data.id ?? `live-${String(++liveSequence).padStart(5, '0')}`
        if (rows.some(row => row.id === id)) throw Object.assign(new Error(RAW), { code: 'P2002' })
        rows.push({ ...structuredClone(args.data), id }); return { id }
      },
      async update(args: any) {
        assert.ok(args.where.id === `m18-mail-staging-${DAY}`, 'Sólo LIVE conserva su update existente')
        const row = rows.find(row => row.id === args.where.id); assert.ok(row)
        Object.assign(row, structuredClone(args.data)); return { id: row.id }
      },
      async findMany(query: SupportReadQuery) {
        assert.deepEqual(query.where, { fuente: 'm18-soporte-remoto', tipo: query.where.tipo })
        assert.deepEqual(query.orderBy, [{ ejecutadoAt: 'desc' }, { id: 'desc' }]); assert.equal(query.take, 1)
        assert.deepEqual(query.select, { id: true, estado: true, mensaje: true, ejecutadoAt: true })
        queries.push(structuredClone(query))
        if (query.where.tipo === 'mail' && behavior.failMailRead) throw new Error(RAW)
        if (query.where.tipo === 'mail' && behavior.hangMailRead) return new Promise(() => {})
        return rows.filter(row => row.fuente === query.where.fuente && row.tipo === query.where.tipo)
          .sort((a, b) => b.ejecutadoAt.getTime() - a.ejecutadoAt.getTime() || b.id.localeCompare(a.id))
          .slice(0, 1).map(({ id, estado, mensaje, ejecutadoAt }) => ({ id, estado, mensaje, ejecutadoAt }))
      },
    },
  }
  return { db, rows, creates, queries, sql, events, behavior }
}
function deps(f: ReturnType<typeof fixture>, extra: SupportOperatorTestDependencies = {}): SupportOperatorTestDependencies {
  return { env: ENV, now: NOW, runId: RUN, loadDb: async () => { f.events.push('load'); return f.db },
    fetcher: goodFetch, sendEmail: async () => ({ success: true, status: 202 }), ...extra }
}
function receipt(f: ReturnType<typeof fixture>): SupportOperatorTestCheck {
  return JSON.parse(f.rows.find(row => row.tipo === 'check').mensaje)
}
async function sample() {
  const f = fixture(); await executeSupportDownloadOperatorTest(CONFIRM, deps(f)); return { f, check: receipt(f) }
}

// Si el CLI se hubiera ejecutado al importar, aquí se habría intentado leer process.env/TTY/Prisma.
test('TEST: importación CLI sin efectos y confirmación exacta, no seleccionable por opciones/env', async () => {
  for (const confirmation of ['', 'yes', CONFIRM + '\n', CONFIRM.toLowerCase()]) {
    const f = fixture()
    const result = await executeSupportDownloadOperatorTest(confirmation, deps(f))
    assert.equal(result.errorCode, 'CONFIRMATION_REQUIRED'); assert.deepEqual(f.events, [])
  }
  for (const runId of ['', '../arbitrary', RUN.toUpperCase().replace('4', '3'), 'not-a-uuid']) {
    const f = fixture(); const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { runId }))
    assert.equal(result.errorCode, 'INVALID_RUN_ID'); assert.deepEqual(f.events, [])
  }
})

test('TEST: 1 archivo literal simulado + exactamente 5 HEAD reales mediante seam vigente, sin cuerpos', async () => {
  const f = fixture(), calls: { url: string; init: RequestInit }[] = []
  f.db.syncLog.update = () => assert.fail('TEST es exclusivamente CREATE')
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const pending = executeSupportDownloadOperatorTest(CONFIRM, deps(f, { fetcher: async (url, init) => {
    assert.ok(f.behavior.identities >= 1); calls.push({ url, init }); await gate; return goodFetch(url, init)
  } }))
  // Esperar a que arranquen los 5 HEAD, sin reloj/servidor real.
  for (let i = 0; i < 30 && calls.length < 5; i++) await Promise.resolve()
  assert.equal(calls.length, 5)
  assert.deepEqual(calls.map(call => call.url), files.filter(file => file.filename !== FILENAME)
    .map(file => `https://staging.internetoperadores.com/descargas/soporte-remoto/${file.filename}`))
  for (const call of calls) {
    assert.equal(call.init.method, 'HEAD'); assert.equal(call.init.cache, 'no-store'); assert.equal(call.init.redirect, 'manual')
    assert.deepEqual(call.init.headers, { Authorization: ENV.SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION })
    assert.ok(call.init.signal instanceof AbortSignal)
  }
  release(); const result = await pending
  assert.equal(result.mode, 'TEST'); assert.equal(result.ok, false); assert.equal(result.scenarioPassed, true)
  assert.equal(result.checkId, checkId(DAY, RUN)); assert.equal(result.runId, RUN)
  const row = f.rows.find(row => row.tipo === 'check'), check = receipt(f)
  assert.equal(row.registros, 5); assert.equal(row.estado, 'FAILED')
  assert.equal(check.schemaVersion, 2); assert.equal(check.mode, 'TEST'); assert.equal(check.scenario, SCENARIO)
  assert.equal(check.realHeadCount, 5); assert.equal(check.syntheticCount, 1)
  assert.equal(check.results.filter(item => item.provenance === 'HEAD').length, 5)
  assert.deepEqual(check.results.find(item => item.filename === FILENAME), {
    ...files.find(file => file.filename === FILENAME), httpStatus: 404, observedBytes: null, code: 'HTTP_STATUS', provenance: 'SYNTHETIC_404',
  })
  assert.deepEqual(parseSupportOperatorTestCheck(check), check)
  assert.deepEqual(parseSupportDownloadReceipt(JSON.stringify(check)), check)
  assert.equal(parseSupportDownloadCheck(check), null)
  assert.equal(f.rows.length, 3)
})

test('TEST parser: no downgrade LIVE, no pérdida de etiquetas/extras, procedencia y contadores causales estrictos', async () => {
  const { check } = await sample()
  const mutate = (edit: (row: any) => void) => { const row = structuredClone(check); edit(row); return row }
  const invalid = [null, {}, mutate(row => { row.schemaVersion = 1 }), mutate(row => { row.mode = 'LIVE' }),
    mutate(row => { delete row.mode }), mutate(row => { row.scenario = 'OTHER' }), mutate(row => { row.filename = files[1].filename }),
    mutate(row => { row.runId = RAW }), mutate(row => { row.realHeadCount = 6 }), mutate(row => { row.syntheticCount = 0 }),
    mutate(row => { row.scenarioPassed = false }), mutate(row => { row.ok = true }), mutate(row => { row.extra = 'TEST' }),
    mutate(row => { row.results[1].extra = 'TEST' }), mutate(row => { delete row.results[1].provenance }),
    mutate(row => { row.results[0].provenance = 'HEAD' }), mutate(row => { row.results[1].provenance = 'SYNTHETIC_404' }),
    mutate(row => { row.results[0].httpStatus = 500 }), mutate(row => { row.results[0].observedBytes = 1 }),
    mutate(row => { row.results[1].observedBytes++ }), mutate(row => { row.results[1].sha256 = '0'.repeat(64) }),
    mutate(row => { row.results.pop() }), mutate(row => { row.results[1] = row.results[0] }),
    mutate(row => { row.day = '2026-02-30' }), mutate(row => { row.completedAt = '2020-01-01T00:00:00.000Z' }),
  ]
  for (const value of invalid) {
    assert.equal(parseSupportOperatorTestCheck(value), null)
    assert.equal(parseSupportDownloadReceipt(value), null)
    assert.equal(parseSupportDownloadCheck(value), null)
  }
  const live = await runSupportDownloadCheck(goodFetch, NOW, ENV)
  assert.deepEqual(parseSupportDownloadReceipt(live), live)
  for (const key of ['mode', 'scenario', 'runId', 'filename', 'realHeadCount', 'syntheticCount', 'scenarioPassed', 'unknownTEST']) {
    assert.equal(parseSupportDownloadCheck({ ...live, [key]: 'TEST' }), null, key)
  }
  assert.equal(parseSupportDownloadCheck({ ...live, results: live.results.map(item => ({ ...item, provenance: 'HEAD' })) }), null)
})

test('TEST: fallo/red/timeout/tamaño en los otros HEAD se conserva; no afirma éxito de simulacro', async () => {
  for (const code of ['HTTP_STATUS', 'NETWORK_ERROR', 'TIMEOUT', 'SIZE_MISMATCH', 'INVALID_SIZE'] as const) {
    const f = fixture(); const messages: SupportDownloadEmail[] = []; let calls = 0
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, {
      fetcher: async (url, init) => {
        calls++
        if (url.endsWith(files[1].filename)) {
          if (code === 'NETWORK_ERROR' || code === 'TIMEOUT') throw Object.assign(new Error(RAW), { name: code === 'TIMEOUT' ? 'AbortError' : 'Error' })
          return code === 'HTTP_STATUS' ? response(503, null) : response(200, code === 'INVALID_SIZE' ? null : '1')
        }
        return goodFetch(url, init)
      }, sendEmail: async message => { messages.push(message); return { success: true, status: 202 } },
    }))
    assert.equal(calls, 5); assert.equal(result.scenarioPassed, false); assert.equal(result.ok, false)
    const check = receipt(f); assert.equal(check.results[1].code, code); assert.ok(parseSupportOperatorTestCheck(check))
    assert.equal(check.results.filter(item => item.code === 'OK').length, 4)
    assert.match(messages[0].subject, /REVISAR HEAD reales/); assert.match(messages[0].text, /NO superado/)
    assert.doesNotMatch(messages[0].text, /Escenario TEST completado/)
    const status = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => f.db })
    assert.equal(status.light, 'red'); assert.equal(status.processedRows, 5); assert.match(status.detail, /1 de 5 HEAD reales con fallo/)
    assert.match(status.detail, new RegExp(code)); assert.doesNotMatch(JSON.stringify([f.rows, messages, result, status]), /RAW_SECRET|private/)
  }
})

test('TEST: timeout de los cinco HEAD no cuelga ni transforma el sintético en timeout', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(); let calls = 0
  const pending = executeSupportDownloadOperatorTest(CONFIRM, deps(f, { fetcher: async () => { calls++; return new Promise(() => {}) } }))
  for (let i = 0; i < 30 && calls < 5; i++) await Promise.resolve()
  // Vaciar también la carrera Promise del 404 ya resuelto antes de avanzar el reloj artificial.
  for (let i = 0; i < 20; i++) await Promise.resolve()
  assert.equal(calls, 5); context.mock.timers.tick(8_000)
  const result = await pending
  assert.equal(result.scenarioPassed, false)
  assert.equal(receipt(f).results.filter(item => item.code === 'TIMEOUT').length, 5)
  assert.equal(receipt(f).results[0].httpStatus, 404)
})

test('TEST correo: SAT fijo, etiquetas, 1 simulado + 5 reales, reserva previa y resultado CREATE relacionado', async () => {
  const f = fixture(); let sends = 0
  const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail: async message => {
    sends++; const reservation = f.rows.find(row => row.id === reserveId(DAY))
    assert.equal(reservation.estado, 'UNCERTAIN'); assert.equal(JSON.parse(reservation.mensaje).phase, 'RESERVATION')
    assert.equal(f.rows.filter(row => row.tipo === 'check').length, 1)
    assert.equal(f.rows.find(row => row.id === resultId(DAY, RUN)), undefined)
    assert.equal(message.from, 'sat@internetoperadores.com'); assert.equal(message.to, 'sat@internetoperadores.com')
    assert.match(message.subject, /^\[STAGING\]\[TEST\]/)
    assert.match(message.text, /404 simulado.*sin petición de red/); assert.match(message.text, /cinco peticiones HEAD reales/)
    assert.match(message.text, /no acredita su entrega/); assert.match(message.text, /no verificado por HEAD/)
    assert.match(message.html, /SIMULADO/)
    assert.equal((message.text.match(/HEAD REAL;/g) ?? []).length, 5)
    assert.equal((message.text.match(/SIMULADO;/g) ?? []).length, 1)
    return { success: true, status: 202 }
  } }))
  assert.equal(sends, 1); assert.equal(result.mailStatus, 'SENT')
  const reservation = f.rows.find(row => row.id === reserveId(DAY)), final = f.rows.find(row => row.id === resultId(DAY, RUN))
  assert.equal(reservation.estado, 'UNCERTAIN', 'la reserva nunca se actualiza')
  assert.equal(final.estado, 'SENT'); assert.equal(final.ejecutadoAt.getTime(), NOW.getTime())
  for (const row of [reservation, final]) {
    const mail = parseSupportOperatorTestMailReceipt(row.mensaje, row.id)!
    assert.ok(mail); assert.equal(mail.runId, RUN); assert.equal(mail.checkId, checkId(DAY, RUN)); assert.equal(mail.reservationId, reserveId(DAY))
  }
  assert.equal(f.creates.length, 3)
  assert.equal(f.sql.length, 5, 'preflight + check + reserva + preenvío + resultado')
})

test('TEST mail parser/status: IDs literales con día/runId, etiquetas y fecha; rechaza IDs arbitrarios o LIVE', async () => {
  const { f } = await sample()
  const checkRow = f.rows.find(row => row.tipo === 'check'), final = f.rows.find(row => row.id === resultId(DAY, RUN))
  const mail = JSON.parse(final.mensaje)
  const status = supportDownloadStatusFromReceipts(checkRow, final, NOW)
  assert.match(status.detail, /Correo TEST \[STAGING\]\[TEST\] 2026-12-28: SENT/)
  assert.match(status.detail, /entrega no confirmada/)
  for (const id of ['arbitrary', `m18-mail-staging-${DAY}`, resultId(DAY, RUN2), reserveId(DAY), resultId('2026-12-29', RUN), final.id + '-x']) {
    assert.equal(parseSupportOperatorTestMailReceipt(mail, id), null)
    assert.match(supportDownloadStatusFromReceipts(checkRow, { ...final, id }, NOW).detail, /Correo: recibo no válido/)
  }
  for (const mutation of [
    { ...mail, schemaVersion: 1 }, { ...mail, mode: 'LIVE' }, { ...mail, runId: RUN2 }, { ...mail, checkId: checkId(DAY, RUN2) },
    { ...mail, reservationId: `m18-mail-staging-${DAY}` }, { ...mail, extra: 'TEST' }, { ...mail, acceptedHttpStatus: 204 },
    { ...mail, phase: 'RESERVATION' }, { ...mail, day: '2026-02-30' }, { ...mail, state: 'FAILED' }, { ...mail, at: 'bad' },
  ]) {
    assert.equal(parseSupportOperatorTestMailReceipt(mutation, final.id), null)
    assert.match(supportDownloadStatusFromReceipts(checkRow, { ...final, mensaje: JSON.stringify(mutation) }, NOW).detail, /Correo: recibo no válido/)
  }
  for (const row of [{ ...final, ejecutadoAt: 'bad' }, { ...final, estado: 'FAILED' }, { ...final, ejecutadoAt: new Date(NOW.getTime() + 1) }]) {
    assert.match(supportDownloadStatusFromReceipts(checkRow, row, NOW).detail, /Correo: recibo no válido/)
  }
  const liveImpostor = { schemaVersion: 1, environment: 'staging', kind: 'mail', day: DAY, checkId: 'live',
    state: 'SENT', acceptedHttpStatus: 202, at: NOW.toISOString(), mode: 'TEST' }
  assert.match(supportDownloadStatusFromReceipts(checkRow,
    { ...final, id: `m18-mail-staging-${DAY}`, mensaje: JSON.stringify(liveImpostor) }, NOW).detail, /Correo: recibo no válido/)
})

test('TEST config exacta bloquea antes de load/SQL/HEAD/mail, sin modificar el entorno global', async () => {
  for (const override of [
    { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'fix/m18-prueba-monitor-staging' },
    { FINANCE_STAGING_SANDBOX: undefined }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' },
    { DATABASE_URL: RAW }, { DATABASE_URL: 'postgresql://postgres@fixture.invalid/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas@fixture.invalid/production' },
    { SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION: undefined }, { SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION: 'Basic bad\r\nINJECTED' },
  ]) {
    const f = fixture(); let calls = 0
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { env: { ...ENV, ...override },
      fetcher: async () => { calls++; throw new Error(RAW) }, sendEmail: async () => { calls++; throw new Error(RAW) } }))
    assert.equal(result.errorCode, 'CONFIG_BLOCKED'); assert.equal(calls, 0); assert.deepEqual(f.events, [])
    assert.doesNotMatch(JSON.stringify(result), /RAW_SECRET|private/)
  }
})

test('TEST identidad real y snapshot de configuración actual: bloqueo antes HEAD y antes de cada escritura', async () => {
  for (const field of ['database', 'user'] as const) {
    const f = fixture(); f.behavior[field] = 'production'; let calls = 0
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { fetcher: async () => { calls++; throw new Error(RAW) } }))
    assert.equal(result.errorCode, 'DB_UNAVAILABLE'); assert.equal(calls, 0); assert.equal(f.creates.length, 0)
  }
  for (const wrongIdentityAt of [2, 3, 4, 5]) {
    const f = fixture(); f.behavior.wrongIdentityAt = wrongIdentityAt; let sends = 0
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail: async () => { sends++; return { success: true, status: 202 } } }))
    if (wrongIdentityAt <= 3) { assert.equal(sends, 0); assert.equal(result.errorCode, wrongIdentityAt === 2 ? 'PERSISTENCE_FAILED' : 'MAIL_PERSISTENCE_FAILED') }
    if (wrongIdentityAt === 4) { assert.equal(sends, 0); assert.equal(result.mailStatus, 'UNCERTAIN') }
    if (wrongIdentityAt === 5) { assert.equal(sends, 1); assert.equal(result.mailStatus, 'UNCERTAIN'); assert.equal(result.errorCode, 'MAIL_PERSISTENCE_FAILED') }
  }
  for (const patch of [{ DATABASE_URL: ENV.DATABASE_URL.replace('fixture.invalid', 'changed.invalid') },
    { VERCEL_ENV: 'production' }, { SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION: 'Basic Y2hhbmdlZA==' }]) {
    const f = fixture(), env = { ...ENV }; let calls = 0
    f.behavior.afterIdentity = () => Object.assign(env, patch)
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { env, fetcher: async () => { calls++; throw new Error(RAW) } }))
    assert.equal(result.errorCode, 'DB_UNAVAILABLE'); assert.equal(calls, 0); assert.equal(f.creates.length, 0)
  }
})

test('TEST: cambios de config tras check o reserva bloquean el correo y preservan fallo/reserva', async () => {
  for (const atIdentity of [3, 4]) {
    const f = fixture(), env = { ...ENV }; let sends = 0
    f.behavior.afterIdentity = () => { if (f.behavior.identities === atIdentity) env.VERCEL_ENV = 'production' }
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { env,
      sendEmail: async () => { sends++; return { success: true, status: 202 } } }))
    assert.equal(sends, 0); assert.equal(result.errorCode, 'MAIL_PERSISTENCE_FAILED')
    assert.equal(f.rows.filter(row => row.tipo === 'check').length, 1)
    assert.equal(f.rows.some(row => row.id === reserveId(DAY)), atIdentity === 4)
  }
})

test('TEST: fallos DB antes check/reserva impiden correo; P1001 no es deduplicación', async () => {
  for (const failure of ['failCheck', 'failReservation'] as const) {
    const f = fixture(); f.behavior[failure] = true; let sends = 0
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail: async () => { sends++; return { success: true, status: 202 } } }))
    assert.equal(sends, 0); assert.equal(result.mailStatus, 'NOT_NEEDED')
    assert.equal(result.errorCode, failure === 'failCheck' ? 'PERSISTENCE_FAILED' : 'MAIL_PERSISTENCE_FAILED')
    assert.doesNotMatch(JSON.stringify([f.rows, result]), /RAW_SECRET|private/)
  }
})

test('TEST concurrencia/replay: una reserva diaria distinta de LIVE; P2002 impide segundo envío', async () => {
  const f = fixture(); let sends = 0
  const extra = { sendEmail: async () => { sends++; return { success: true, status: 202 } } }
  const results = await Promise.all([executeSupportDownloadOperatorTest(CONFIRM, deps(f, extra)),
    executeSupportDownloadOperatorTest(CONFIRM, deps(f, { ...extra, runId: RUN2 }))])
  assert.equal(sends, 1); assert.equal(results.filter(row => row.mailStatus === 'SENT').length, 1)
  assert.equal(results.filter(row => row.mailStatus === 'DEDUPLICATED').length, 1)
  const replay = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { ...extra, runId: RUN3 }))
  assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
  assert.equal(f.rows.filter(row => row.tipo === 'check').length, 3)
  assert.equal(f.rows.filter(row => row.tipo === 'mail').length, 2)
  const sameRun = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, extra))
  assert.equal(sameRun.errorCode, 'PERSISTENCE_FAILED'); assert.equal(sends, 1)
  assert.equal(f.rows.filter(row => row.tipo === 'check').length, 3, 'runId no se sobrescribe')
  const next = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { ...extra, now: new Date('2026-12-28T23:30:00Z') }))
  assert.equal(next.day, '2026-12-29'); assert.equal(next.mailStatus, 'SENT'); assert.equal(sends, 2)
})

test('TEST y LIVE no consumen la reserva ni el contrato de correo del otro', async () => {
  for (const order of ['TEST_FIRST', 'LIVE_FIRST']) {
    const f = fixture(); const messages: SupportDownloadEmail[] = []
    const sendEmail = async (message: SupportDownloadEmail) => { messages.push(message); return { success: true, status: 202 } }
    const live = () => executeSupportDownloadMonitor(deps(f, { fetcher: async () => response(500, null), sendEmail }))
    const manual = () => executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail }))
    const outcomes = order === 'TEST_FIRST' ? [await manual(), await live()] : [await live(), await manual()]
    assert.ok(outcomes.every(row => row.mailStatus === 'SENT')); assert.equal(messages.length, 2)
    assert.ok(f.rows.some(row => row.id === `m18-mail-staging-${DAY}`)); assert.ok(f.rows.some(row => row.id === reserveId(DAY)))
    const liveCheck = f.rows.filter(row => row.tipo === 'check').find(row => JSON.parse(row.mensaje).schemaVersion === 1)
    assert.equal(liveCheck.registros, 6); assert.ok(parseSupportDownloadCheck(liveCheck.mensaje))
    assert.match(messages.find(message => !message.subject.includes('[TEST]'))!.text, /seis peticiones HEAD/)
    assert.match(messages.find(message => message.subject.includes('[TEST]'))!.text, /cinco peticiones HEAD reales/)
  }
})

test('TEST: FAILED/UNCERTAIN se agregan append-only y ningún resultado provoca reenvío ciego', async () => {
  for (const [reply, state] of [
    [{ success: false, status: 403 }, 'FAILED'], [{ success: false, status: null, uncertain: false }, 'FAILED'],
    [{ success: false, status: 503 }, 'UNCERTAIN'], [{ success: false, status: 408 }, 'UNCERTAIN'],
    [{ success: true, status: null }, 'UNCERTAIN'], [null, 'UNCERTAIN'],
  ] as const) {
    const f = fixture(); let sends = 0
    const sendEmail = async () => { sends++; if (!reply) throw new Error(RAW); return reply }
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail }))
    assert.equal(result.mailStatus, state); assert.equal(f.rows.find(row => row.id === reserveId(DAY)).estado, 'UNCERTAIN')
    assert.equal(f.rows.find(row => row.id === resultId(DAY, RUN)).estado, state)
    const replay = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail, runId: RUN2 }))
    assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
    const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => f.db })
    assert.equal(projected.light, 'red'); assert.match(projected.detail, new RegExp(`Correo TEST \\[STAGING\\]\\[TEST\\] ${DAY}: ${state}`))
  }
})

test('TEST: proveedor acepta pero falla CREATE final (incluido P2002): reserva UNCERTAIN intacta, no reenvía', async () => {
  for (const flag of ['failResult', 'duplicateResult'] as const) {
    const f = fixture(); f.behavior[flag] = true; let sends = 0
    const sendEmail = async () => { sends++; return { success: true, status: 202 } }
    const result = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail }))
    assert.equal(result.mailStatus, 'UNCERTAIN'); assert.equal(result.errorCode, 'MAIL_PERSISTENCE_FAILED')
    assert.equal(f.rows.filter(row => row.tipo === 'mail').length, 1)
    assert.equal(f.rows.find(row => row.id === reserveId(DAY)).estado, 'UNCERTAIN')
    const replay = await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { sendEmail, runId: RUN2 }))
    assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
    const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => f.db })
    assert.equal(projected.result, 'TEST: fallo simulado'); assert.match(projected.detail, /UNCERTAIN/)
  }
})

test('TEST lector sólo SELECT: rojo persistente, 5 filas, no afirma 6 HEAD y caída correo no tapa fallo', async () => {
  const { f } = await sample()
  const writes = f.creates.length, checkRow = f.rows.find(row => row.tipo === 'check')
  f.db.syncLog.create = () => assert.fail('lector no escribe'); f.db.syncLog.update = () => assert.fail('lector no actualiza')
  for (const hours of [0, 31, 60, 500]) {
    const projected = await readSupportDownloadStatus(new Date(NOW.getTime() + hours * 3_600_000), { env: ENV, loadDb: async () => f.db })
    assert.equal(projected.result, 'TEST: fallo simulado'); assert.equal(projected.light, 'red'); assert.equal(projected.processedRows, 5)
    assert.match(projected.detail, /1 resultado 404 simulado.*5 HEAD reales/)
    assert.doesNotMatch(projected.detail, /Seis HEAD 200 recientes|Se han realizado seis peticiones HEAD/)
  }
  for (const flag of ['failMailRead', 'hangMailRead'] as const) {
    f.behavior[flag] = true
    const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => f.db, timeoutMs: 5 })
    assert.equal(projected.light, 'red'); assert.match(projected.detail, /No se pudo consultar el recibo de correo/)
    f.behavior[flag] = false
  }
  for (const row of [{ ...checkRow, id: 'arbitrary' }, { ...checkRow, estado: 'OK' },
    { ...checkRow, ejecutadoAt: new Date(NOW.getTime() + 1) }]) {
    assert.equal(supportDownloadStatusFromReceipts(row, null, NOW).light, 'amber')
  }
  assert.equal(f.creates.length, writes)
  assert.ok(f.sql.every(query => query.startsWith('SELECT ')))
  assert.ok(f.queries.every(query => query.take === 1 && !('estado' in query.where)))
})

test('TEST → LIVE: sólo nuevo LIVE con los 6 HEAD reales correctos recupera verde, no correo ni antigüedad', async () => {
  const f = fixture()
  await executeSupportDownloadMonitor(deps(f))
  assert.equal((await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => f.db })).light, 'green')
  const later = new Date(NOW.getTime() + 1_000)
  await executeSupportDownloadOperatorTest(CONFIRM, deps(f, { now: later }))
  assert.equal((await readSupportDownloadStatus(later, { env: ENV, loadDb: async () => f.db })).result, 'TEST: fallo simulado')
  const liveFailed = new Date(NOW.getTime() + 2_000)
  await executeSupportDownloadMonitor(deps(f, { now: liveFailed, fetcher: async () => response(503, null) }))
  assert.equal((await readSupportDownloadStatus(liveFailed, { env: ENV, loadDb: async () => f.db })).light, 'red')
  const newest = new Date(NOW.getTime() + 3_000); let calls = 0
  const result = await executeSupportDownloadMonitor(deps(f, { now: newest, fetcher: async (url, init) => { calls++; return goodFetch(url, init) } }))
  assert.equal(calls, 6); assert.equal(result.ok, true); assert.equal(result.mailStatus, 'NOT_NEEDED')
  const projected = await readSupportDownloadStatus(newest, { env: ENV, loadDb: async () => f.db })
  assert.equal(projected.light, 'green'); assert.equal(projected.processedRows, 6); assert.equal(projected.result, 'Correcto')
  assert.equal(f.rows.filter(row => row.tipo === 'check').length, 4, 'historial de fallo TEST intacto')
})

test('TEST CLI: guarda y confirmación manual previas a Prisma; salida cerrada y cleanup en todos los caminos', async () => {
  for (const patch of [{ env: { ...ENV, VERCEL_ENV: 'production' } }, { args: ['--test'] },
    { interactive: false }, { confirm: async () => 'yes' }, { confirm: async () => { throw new Error(RAW) } }]) {
    let loads = 0; const logs: string[] = []
    const exit = await runSupportDownloadOperatorTestCli({ env: ENV, args: [], interactive: true, confirm: async () => CONFIRM,
      print: line => logs.push(line), loadDb: async () => { loads++; throw new Error(RAW) }, ...patch })
    assert.equal(exit, 1); assert.equal(loads, 0); assert.doesNotMatch(logs.join('\n'), /RAW_SECRET|private/)
  }
  for (const which of ['success', 'realHeadFailure', 'dbFailure', 'resultFailure', 'cleanupFailure', 'mailUncertain'] as const) {
    const f = fixture(); const logs: string[] = []; let confirmed = false
    if (which === 'dbFailure') f.behavior.database = 'production'
    if (which === 'resultFailure') f.behavior.failResult = true
    if (which === 'cleanupFailure') f.behavior.disconnectFailure = true
    const exit = await runSupportDownloadOperatorTestCli({ ...deps(f), args: [], interactive: true,
      confirm: async challenge => { assert.equal(challenge, CONFIRM); confirmed = true; return CONFIRM },
      loadDb: async () => { assert.ok(confirmed); return f.db }, print: line => logs.push(line),
      fetcher: which === 'realHeadFailure' ? async () => response(503, null) : goodFetch,
      sendEmail: async () => { if (which === 'mailUncertain') throw new Error(RAW); return { success: true, status: 202 } },
    })
    assert.equal(exit, which === 'success' ? 0 : which === 'realHeadFailure' || which === 'mailUncertain' ? 2 : 1, which)
    assert.equal(f.behavior.disconnects, 1, which)
    assert.doesNotMatch(logs.join('\n'), /RAW_SECRET|private|postgresql|c3ludGhldGlj/)
    if (which === 'success') assert.deepEqual(JSON.parse(logs[0]), {
      mode: 'TEST', scenario: SCENARIO, ok: false, scenarioPassed: true, processedRows: 5, mailStatus: 'SENT',
    })
    if (which === 'realHeadFailure') assert.equal(JSON.parse(logs[0]).scenarioPassed, false)
  }
})

test('TEST CLI: carga tardía tras deadline se desconecta y no inicia SQL/HEAD/correo', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture(), logs: string[] = []; let loaded = false, release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let markStarted!: () => void
  const started = new Promise<void>(resolve => { markStarted = resolve })
  const pending = runSupportDownloadOperatorTestCli({ ...deps(f), args: [], interactive: true,
    confirm: async () => CONFIRM, print: line => logs.push(line),
    loadDb: async () => { loaded = true; markStarted(); await gate; return f.db },
  })
  await started
  assert.ok(loaded)
  context.mock.timers.tick(8_000)
  assert.equal(await pending, 1)
  assert.equal(f.behavior.disconnects, 0)
  release()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(f.behavior.disconnects, 1); assert.equal(f.behavior.identities, 0)
  assert.equal(f.creates.length, 0); assert.doesNotMatch(logs.join('\n'), /RAW_SECRET|private/)
})

test('TEST transporte Graph real en VM: observador sólo recibe códigos, cero raw; sin observador conserva LIVE', async () => {
  const source = readFileSync(new URL('../lib/email.ts', import.meta.url), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  for (const failure of ['tokenHttp', 'tokenNetwork', 'mailHttp', 'mailNetwork', 'success'] as const) {
    for (const redacted of [true, false]) {
      const logs: string[] = [], codes: string[] = [], calls: string[] = []
      const module = { exports: {} as { sendCrmEmail: (options: any, onFailure?: (code: string) => void) => Promise<any> } }
      vm.runInNewContext(output, {
        module, exports: module.exports, URLSearchParams, Buffer, Date, Error,
        process: { env: { AZURE_TENANT_ID: 'synthetic', AZURE_CLIENT_ID: 'synthetic', AZURE_CLIENT_SECRET: 'synthetic' } },
        console: { error: (...parts: unknown[]) => logs.push(parts.join(' ')) },
        require(name: string) { assert.equal(name, 'node:fs/promises'); return { readFile: () => assert.fail('sin adjuntos') } },
        fetch: async (url: string) => {
          calls.push(url)
          if (url.includes('/oauth2/')) {
            if (failure === 'tokenNetwork') throw new Error(RAW)
            return { ok: failure !== 'tokenHttp', status: failure === 'tokenHttp' ? 401 : 200,
              text: async () => RAW, json: async () => ({ access_token: 'synthetic', expires_in: 3_600 }) }
          }
          assert.equal(url, 'https://graph.microsoft.com/v1.0/users/sat%40internetoperadores.com/sendMail')
          if (failure === 'mailNetwork') throw new Error(RAW)
          return { status: failure === 'mailHttp' ? 403 : 202, text: async () => JSON.stringify({ error: { message: RAW } }) }
        },
      }, { timeout: 1_000 })
      const result = await module.exports.sendCrmEmail({ to: 'sat@internetoperadores.com', from: 'sat@internetoperadores.com',
        subject: '[STAGING][TEST] synthetic', html: 'synthetic' }, redacted ? code => codes.push(code) : undefined)
      assert.equal(result.success, failure === 'success')
      assert.equal(calls.length, failure.startsWith('token') ? 1 : 2)
      if (redacted) {
        assert.deepEqual(logs, [])
        assert.deepEqual(codes, failure === 'success' ? [] : [failure === 'mailHttp' ? 'HTTP_REJECTED' : 'TRANSPORT_FAILED'])
      } else if (failure !== 'success') assert.match(logs.join('\n'), /RAW_SECRET/, 'contrato histórico no modificado')
    }
  }
})

test('TEST alcance: sin nuevo endpoint, modo request/env, scheduler, UPDATE ni cambio de LIVE', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const operator = read('lib/soporte-remoto/operator-test.ts'), cli = read('scripts/run-soporte-remoto-staging-operator-test.ts')
  for (const path of ['lib/soporte-remoto/boundary.ts', 'app/api/cron/soporte-remoto-check/route.ts', 'proxy.js']) {
    assert.doesNotMatch(read(path), /executeSupportDownloadOperatorTest|operator-test|STAGE1_FIXED_404/)
  }
  assert.doesNotMatch(operator, /syncLog\.update|\.text\(|\.arrayBuffer\(|method: 'GET'/)
  assert.match(cli, /await client\?\.\$disconnect\(\)/)
  assert.match(operator, /sendCrmEmail\(message, \(\) => \{\}\)/)
  assert.doesNotMatch(cli, /(?:import|require)\(['"]dotenv|from ['"]dotenv|process\.env\[[^]*?=/)
  assert.match(cli, /resolve\(process\.argv\[1\]\) === fileURLToPath\(import\.meta\.url\)/)
})
