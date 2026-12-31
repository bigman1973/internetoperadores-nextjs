import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  SUPPORT_DOWNLOAD_MANIFEST as files, SUPPORT_HEAD_TIMEOUT_MS,
  parseSupportDownloadCheck, requireSupportDownloadConfig, runSupportDownloadCheck, supportMadridDay,
  type SupportDownloadCheck, type SupportDownloadFetcher,
} from '../lib/soporte-remoto/check'
import {
  executeSupportDownloadMonitor, type SupportDownloadEmail, type SupportMonitorDependencies,
} from '../lib/soporte-remoto/store'
import {
  readSupportDownloadStatus, supportDownloadStatusFromReceipts,
  type SupportLogReceipt, type SupportReadQuery,
} from '../lib/soporte-remoto/status'

// No .env, Prisma, DB real, red, Azure, credenciales ni correo real. Sólo inyección.
const NOW = new Date('2026-12-28T11:00:00.000Z')
const ENV = {
  VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  DATABASE_URL: 'postgresql://postgres@fixture.invalid/railway',
}
const SECRET = 'postgresql://RAW_SECRET@private/production'
function response(status: number, size: string | null, mime = 'application/octet-stream') {
  return {
    status,
    headers: { get(name: string) { return name === 'content-length' ? size : name === 'content-type' ? mime : null } } as Headers,
    get body() { return assert.fail('No se puede acceder al cuerpo') },
    async text() { assert.fail('No se puede leer HTML/texto') },
    async arrayBuffer() { assert.fail('No se puede descargar el instalador') },
  }
}
const goodFetch: SupportDownloadFetcher = async url => {
  const file = files.find(item => url.endsWith('/' + item.filename))!
  assert.ok(file)
  return response(200, String(file.bytes))
}
const failingFetch: SupportDownloadFetcher = async () => response(404, null)
const check = (fetcher = goodFetch, now = NOW) => runSupportDownloadCheck(fetcher, now, ENV)
const asRow = (receipt: SupportDownloadCheck, id = '00000000-0000-4000-a000-000000000001'): SupportLogReceipt => ({
  id, estado: receipt.ok ? 'OK' : 'FAILED', mensaje: JSON.stringify(receipt), ejecutadoAt: new Date(receipt.completedAt),
})

function fixtureDb() {
  const rows: any[] = [], queries: SupportReadQuery[] = [], sql: string[] = []
  const creates: any[] = [], updates: any[] = []
  let sequence = 0
  const behavior = { database: 'railway', user: 'postgres', failCheck: false, failMail: false, failUpdate: false, failMailRead: false, hangMailRead: false, failRead: false, identityCalls: 0, wrongAfterPreflight: false }
  const db: any = {
    async $queryRawUnsafe(query: string) {
      sql.push(query)
      assert.equal(query, 'SELECT current_database() AS db, current_user AS usuario LIMIT 1')
      behavior.identityCalls++
      return [{ db: behavior.wrongAfterPreflight && behavior.identityCalls > 1 ? 'production' : behavior.database, usuario: behavior.user }]
    },
    async $transaction(work: (tx: any) => Promise<unknown>, options: any) {
      assert.deepEqual(options, { maxWait: 2_000, timeout: 6_500 })
      return work(db)
    },
    syncLog: {
      async create(args: any) {
        assert.deepEqual(args.select, { id: true })
        assert.ok(behavior.identityCalls >= 2, 'identidad comprobada dentro de la transacción')
        creates.push(structuredClone(args))
        if ((args.data.tipo === 'check' && behavior.failCheck) || (args.data.tipo === 'mail' && behavior.failMail)) throw Object.assign(new Error(SECRET), { code: 'P1001' })
        const id = args.data.id ?? `00000000-0000-4000-a000-${String(++sequence).padStart(12, '0')}`
        if (rows.some(row => row.id === id)) throw Object.assign(new Error(SECRET), { code: 'P2002' })
        rows.push({ ...structuredClone(args.data), id })
        return { id }
      },
      async update(args: any) {
        updates.push(structuredClone(args))
        if (behavior.failUpdate) throw new Error(SECRET)
        const row = rows.find(row => row.id === args.where.id)
        assert.ok(row)
        assert.equal(row.tipo, 'mail', 'checks append-only: nunca actualizar')
        Object.assign(row, structuredClone(args.data))
        return { id: row.id }
      },
      async findMany(query: SupportReadQuery) {
        queries.push(structuredClone(query))
        assert.deepEqual(query.where, { fuente: 'm18-soporte-remoto', tipo: query.where.tipo })
        assert.deepEqual(query.orderBy, [{ ejecutadoAt: 'desc' }, { id: 'desc' }])
        assert.equal(query.take, 1)
        assert.deepEqual(query.select, { id: true, estado: true, mensaje: true, ejecutadoAt: true })
        if (behavior.failRead || (query.where.tipo === 'mail' && behavior.failMailRead)) throw new Error(SECRET)
        if (query.where.tipo === 'mail' && behavior.hangMailRead) return new Promise(() => {})
        return rows.filter(row => row.fuente === query.where.fuente && row.tipo === query.where.tipo)
          .sort((a, b) => b.ejecutadoAt.getTime() - a.ejecutadoAt.getTime() || b.id.localeCompare(a.id))
          .slice(0, 1).map(({ id, estado, mensaje, ejecutadoAt }) => ({ id, estado, mensaje, ejecutadoAt }))
      },
    },
  }
  return { db, rows, queries, sql, creates, updates, behavior }
}
function monitorDeps(fixture: ReturnType<typeof fixtureDb>, extra: Partial<SupportMonitorDependencies> = {}) {
  return {
    env: ENV, loadDb: async () => fixture.db, fetcher: goodFetch, now: NOW,
    sendEmail: async () => ({ success: true, status: 202 }), ...extra,
  }
}

test('HEAD: exactamente seis URLs fijas, independientes, HEAD/no-store/manual, sin leer cuerpo', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = []
  let release: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const pending = check(async (url, init) => { calls.push({ url, init }); await gate; return goodFetch(url, init) })
  await Promise.resolve()
  assert.equal(calls.length, 6, 'las seis se inician sin esperar a la primera')
  assert.deepEqual(calls.map(call => call.url), files.map(file => `https://www.internetoperadores.com/descargas/soporte-remoto/${file.filename}`))
  for (const { init } of calls) {
    assert.equal(init.method, 'HEAD'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'manual')
    assert.ok(init.signal instanceof AbortSignal)
    assert.equal(init.headers, undefined, 'sin Basic ni Bearer'); assert.equal(init.credentials, undefined)
  }
  release!()
  const result = await pending
  assert.equal(result.schemaVersion, 1); assert.equal(result.environment, 'production'); assert.equal(result.day, '2026-12-28')
  assert.equal(result.ok, true); assert.equal(result.results.length, 6)
  assert.ok(result.results.every(item => item.code === 'OK' && item.httpStatus === 200 && item.observedBytes === item.bytes))
  assert.deepEqual(parseSupportDownloadCheck(result), result)
})

test('Madrid: día civil correcto en invierno/verano y reloj de inicio/fin', async () => {
  assert.equal(supportMadridDay(new Date('2026-12-27T23:30:00Z')), '2026-12-28')
  assert.equal(supportMadridDay(new Date('2026-06-27T22:30:00Z')), '2026-06-28')
  const instants = [new Date('2026-12-27T23:59:59Z'), new Date('2026-12-28T00:00:01Z')]
  const result = await runSupportDownloadCheck(goodFetch, () => instants.shift()!, ENV)
  assert.equal(result.startedAt, '2026-12-27T23:59:59.000Z'); assert.equal(result.completedAt, '2026-12-28T00:00:01.000Z')
  assert.equal(result.day, '2026-12-28')
})

test('HTTP: redirección, parcial y todo estado distinto de 200 fallan; se revisan siempre las seis', async () => {
  for (const status of [204, 206, 301, 302, 307, 308, 401, 403, 404, 500, 503]) {
    let calls = 0
    const receipt = await check(async (url, init) => ++calls === 1 ? response(status, '10') : goodFetch(url, init))
    assert.equal(calls, 6); assert.equal(receipt.ok, false)
    assert.equal(receipt.results[0].code, 'HTTP_STATUS'); assert.equal(receipt.results[0].httpStatus, status)
    assert.equal(receipt.results[0].observedBytes, null)
    assert.equal(receipt.results.filter(item => item.code === 'OK').length, 5)
    assert.ok(parseSupportDownloadCheck(receipt))
  }
})

test('tamaños: decimal positivo seguro exacto; ausente, cero, negativos, formato ambiguo y overflow no acreditan éxito', async () => {
  for (const size of [null, '', '0', '-1', '+123', '1.5', '1e4', ' 123', '123 ', '123,123', '9007199254740992', SECRET]) {
    const receipt = await check(async () => response(200, size))
    assert.equal(receipt.ok, false); assert.ok(receipt.results.every(item => item.code === 'INVALID_SIZE'))
    assert.doesNotMatch(JSON.stringify(receipt), /RAW_SECRET|private|postgresql/)
    assert.ok(parseSupportDownloadCheck(receipt))
  }
  for (const size of [1, files[0].bytes - 1, files[0].bytes + 1]) {
    const receipt = await check(async () => response(200, String(size)))
    assert.equal(receipt.results[0].code, 'SIZE_MISMATCH'); assert.equal(receipt.results[0].observedBytes, size)
    assert.ok(parseSupportDownloadCheck(receipt))
  }
})

test('HTML/XHTML 200 nunca es instalador aunque el tamaño coincida; no se lee cuerpo', async () => {
  for (const mime of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml']) {
    const receipt = await check(async url => response(200, String(files.find(item => url.endsWith(item.filename))!.bytes), mime))
    assert.equal(receipt.ok, false); assert.ok(receipt.results.every(item => item.code === 'INVALID_SIZE'))
    assert.ok(parseSupportDownloadCheck(receipt))
  }
})

test('DNS/red/abort: códigos cerrados, sin secretos; las otras cinco descargas se comprueban', async () => {
  for (const [name, code] of [['Error', 'NETWORK_ERROR'], ['AbortError', 'TIMEOUT'], ['TimeoutError', 'TIMEOUT']]) {
    let calls = 0
    const receipt = await check(async (url, init) => {
      if (++calls === 1) throw Object.assign(new Error(`${SECRET}`), { name })
      return goodFetch(url, init)
    })
    assert.equal(calls, 6); assert.equal(receipt.results[0].code, code)
    assert.equal(receipt.results.filter(item => item.code === 'OK').length, 5)
    assert.doesNotMatch(JSON.stringify(receipt), /RAW_SECRET|private|postgresql/)
  }
})

test('timeout real de 8s aborta las seis incluso si el fetcher no resuelve ni atiende AbortSignal', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const signals: AbortSignal[] = []
  const pending = check(async (_url, init) => { signals.push(init.signal as AbortSignal); return new Promise(() => {}) })
  await Promise.resolve()
  assert.equal(signals.length, 6); assert.equal(SUPPORT_HEAD_TIMEOUT_MS, 8_000)
  context.mock.timers.tick(7_999)
  assert.ok(signals.every(signal => !signal.aborted))
  context.mock.timers.tick(1)
  const receipt = await pending
  assert.ok(signals.every(signal => signal.aborted)); assert.ok(receipt.results.every(item => item.code === 'TIMEOUT'))
  assert.equal(receipt.ok, false)
})

test('guardias: Preview, staging, rama, target, sandbox, readonly y DSN no producción bloquean antes de cualquier I/O', async () => {
  const invalid = [
    { VERCEL_ENV: 'preview' }, { VERCEL_ENV: 'staging' }, { VERCEL_GIT_COMMIT_REF: 'staging' },
    { VERCEL_GIT_COMMIT_REF: undefined }, { VERCEL_ENV: undefined }, { VERCEL_TARGET_ENV: 'preview' },
    { VERCEL_TARGET_ENV: 'custom-prod' }, { VERCEL_TARGET_ENV: '' }, { FINANCE_STAGING_SANDBOX: '1' },
    { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { DATABASE_URL: undefined },
    { DATABASE_URL: 'mysql://postgres@fixture.invalid/railway' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas@fixture.invalid/railway' },
    { DATABASE_URL: 'postgresql://postgres@fixture.invalid/postgres' },
    { DATABASE_URL: 'postgresql://postgres@/railway' }, { DATABASE_URL: SECRET },
  ]
  for (const override of invalid) {
    const env = { ...ENV, ...override }
    let io = 0
    const deps = { env, loadDb: async () => { io++; throw new Error('no') }, fetcher: async () => { io++; throw new Error('no') }, sendEmail: async () => { io++; throw new Error('no') } }
    assert.throws(() => requireSupportDownloadConfig(env), /^Error: M18_CONFIG_BLOCKED$/)
    await assert.rejects(runSupportDownloadCheck(deps.fetcher, NOW, env), /M18_CONFIG_BLOCKED/)
    const executed = await executeSupportDownloadMonitor(deps)
    assert.equal(executed.errorCode, 'CONFIG_BLOCKED')
    const projected = await readSupportDownloadStatus(NOW, deps)
    assert.equal(projected.light, 'amber'); assert.equal(io, 0)
  }
})

test('identidad DB real consultada y verificada antes de HEAD y dentro de cada escritura', async () => {
  for (const field of ['database', 'user'] as const) {
    const fixture = fixtureDb(); fixture.behavior[field] = 'production'
    let fetches = 0, sends = 0
    const result = await executeSupportDownloadMonitor(monitorDeps(fixture, {
      fetcher: async (url, init) => { fetches++; return goodFetch(url, init) }, sendEmail: async () => { sends++; return { success: true, status: 202 } },
    }))
    assert.equal(result.errorCode, 'DB_UNAVAILABLE'); assert.equal(fetches, 0); assert.equal(sends, 0); assert.equal(fixture.creates.length, 0)
  }
  const fixture = fixtureDb(); fixture.behavior.wrongAfterPreflight = true
  const result = await executeSupportDownloadMonitor(monitorDeps(fixture))
  assert.equal(result.errorCode, 'PERSISTENCE_FAILED'); assert.equal(fixture.rows.length, 0)
})

test('lector: identidad real equivocada bloquea antes de leer sync_logs, aunque el DSN parezca producción', async () => {
  const fixture = fixtureDb(); fixture.behavior.database = 'production'
  const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db })
  assert.equal(projected.light, 'amber'); assert.equal(projected.result, 'No se pudo consultar')
  assert.equal(fixture.sql.length, 1); assert.equal(fixture.queries.length, 0)
  assert.equal(fixture.creates.length, 0); assert.equal(fixture.updates.length, 0)
})

test('éxito sólo persiste check: cero envíos y cero reservas de correo diario', async () => {
  const fixture = fixtureDb(); let sends = 0
  const result = await executeSupportDownloadMonitor(monitorDeps(fixture, { sendEmail: async () => {
    sends++; return { success: true, status: 202 }
  } }))
  assert.equal(result.ok, true); assert.equal(result.mailStatus, 'NOT_NEEDED'); assert.equal(sends, 0)
  assert.equal(fixture.creates.filter(args => args.data.tipo === 'mail').length, 0)
  assert.equal(fixture.rows.filter(row => row.tipo === 'check').length, 1)
  assert.equal(fixture.rows.filter(row => row.tipo === 'mail').length, 0)
  assert.equal(fixture.updates.length, 0)
})

test('persistencia append-only y correo agregado SAT, reserva previa UNCERTAIN, 202 significa aceptación no entrega', async () => {
  const fixture = fixtureDb(); const messages: SupportDownloadEmail[] = []
  const result = await executeSupportDownloadMonitor(monitorDeps(fixture, { fetcher: failingFetch, sendEmail: async message => {
    const reservation = fixture.rows.find(row => row.tipo === 'mail')
    assert.equal(reservation.id, 'm18-mail-production-2026-12-28'); assert.equal(reservation.estado, 'UNCERTAIN')
    assert.equal(fixture.rows.filter(row => row.tipo === 'check').length, 1)
    messages.push(message); return { success: true, status: 202 }
  } }))
  assert.equal(result.ok, false); assert.equal(result.checkId, '00000000-0000-4000-a000-000000000001'); assert.equal(result.mailStatus, 'SENT')
  assert.equal(messages.length, 1); assert.equal(messages[0].to, 'sat@internetoperadores.com'); assert.equal(messages[0].from, 'sat@internetoperadores.com')
  assert.match(messages[0].subject, /^\[PRODUCCIÓN\]/)
  for (const file of files) { assert.ok(messages[0].text.includes(file.filename)); assert.ok(messages[0].html.includes(file.filename)) }
  assert.match(messages[0].text, /no acredita su entrega/)
  assert.equal(fixture.rows.length, 2); assert.equal(fixture.updates.length, 1)
  assert.ok(fixture.sql.length >= 4)
  const mail = JSON.parse(fixture.rows.find(row => row.tipo === 'mail').mensaje)
  assert.equal(mail.state, 'SENT'); assert.equal(mail.acceptedHttpStatus, 202)
  const status = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db })
  assert.equal(status.light, 'red'); assert.match(status.detail, /aceptado.*entrega no confirmada/)
  for (const value of [fixture.rows, messages, result, status]) {
  }
})

test('concurrencia y replay: checks nuevos por intento, una sola reserva y un máximo de un correo por día Madrid', async () => {
  const fixture = fixtureDb(); let sends = 0
  const deps = monitorDeps(fixture, { fetcher: failingFetch, sendEmail: async () => { sends++; return { success: true, status: 202 } } })
  const results = await Promise.all([executeSupportDownloadMonitor(deps), executeSupportDownloadMonitor(deps)])
  const replay = await executeSupportDownloadMonitor(deps)
  assert.equal(sends, 1); assert.equal(results.filter(result => result.mailStatus === 'SENT').length, 1)
  assert.equal(results.filter(result => result.mailStatus === 'DEDUPLICATED').length, 1)
  assert.equal(replay.mailStatus, 'DEDUPLICATED')
  assert.equal(fixture.rows.filter(row => row.tipo === 'check').length, 3)
  assert.equal(fixture.rows.filter(row => row.tipo === 'mail').length, 1)
  const nextDay = await executeSupportDownloadMonitor({ ...deps, now: new Date('2026-12-28T23:30:00Z') })
  assert.equal(nextDay.day, '2026-12-29'); assert.equal(nextDay.mailStatus, 'SENT'); assert.equal(sends, 2)
})

test('sólo P2002 deduplica: fallo check/reserva DB nunca envía y no expone errores raw', async () => {
  for (const which of ['failCheck', 'failMail'] as const) {
    const fixture = fixtureDb(); fixture.behavior[which] = true; let sends = 0
    const result = await executeSupportDownloadMonitor(monitorDeps(fixture, { fetcher: failingFetch, sendEmail: async () => { sends++; return { success: true, status: 202 } } }))
    assert.equal(sends, 0); assert.equal(result.mailStatus, 'NOT_NEEDED')
    assert.equal(result.errorCode, which === 'failCheck' ? 'PERSISTENCE_FAILED' : 'MAIL_PERSISTENCE_FAILED')
    assert.doesNotMatch(JSON.stringify(result), /RAW_SECRET|private|postgresql/)
    assert.equal(fixture.rows.filter(row => row.tipo === 'check').length, which === 'failCheck' ? 0 : 1)
  }
})

test('fallo o incertidumbre de correo se persiste separado; nunca hay reintento ciego', async () => {
  const cases = [
    { reply: { success: false, status: 403 }, state: 'FAILED' },
    { reply: { success: false, status: null, uncertain: false }, state: 'FAILED' },
    { reply: { success: false, status: 503, uncertain: true }, state: 'UNCERTAIN' },
    { reply: { success: false, status: 408 }, state: 'UNCERTAIN' },
    { reply: { success: true, status: null }, state: 'UNCERTAIN' },
    { reply: null, state: 'UNCERTAIN' },
  ]
  for (const { reply, state } of cases) {
    const fixture = fixtureDb(); let sends = 0
    const deps = monitorDeps(fixture, { fetcher: failingFetch, sendEmail: async () => { sends++; if (!reply) throw new Error(SECRET); return reply } })
    const result = await executeSupportDownloadMonitor(deps)
    assert.equal(result.ok, false, 'ok sólo acredita los HEAD persistidos; mailStatus es independiente')
    assert.equal(result.mailStatus, state); assert.equal(fixture.rows.find(row => row.tipo === 'mail').estado, state)
    const replay = await executeSupportDownloadMonitor(deps)
    assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
    assert.doesNotMatch(JSON.stringify(fixture.rows), /RAW_SECRET|private|postgresql/)
    const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db })
    assert.equal(projected.light, 'red'); assert.match(projected.detail, new RegExp(`Correo: ${state}`))
  }
})

test('proveedor acepta pero falla persistencia final: reserva queda UNCERTAIN y replay no duplica', async () => {
  const fixture = fixtureDb(); fixture.behavior.failUpdate = true; let sends = 0
  const deps = monitorDeps(fixture, { fetcher: failingFetch, sendEmail: async () => { sends++; return { success: true, status: 202 } } })
  const result = await executeSupportDownloadMonitor(deps)
  assert.equal(result.mailStatus, 'UNCERTAIN'); assert.equal(result.errorCode, 'MAIL_PERSISTENCE_FAILED')
  assert.equal(fixture.rows.find(row => row.tipo === 'mail').estado, 'UNCERTAIN')
  const replay = await executeSupportDownloadMonitor(deps)
  assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
})

test('OK→fallo el mismo día sí envía una vez; último intento sin filtrar éxitos y mail no tapa fallo', async () => {
  const fixture = fixtureDb(); let sends = 0
  const deps = monitorDeps(fixture, { sendEmail: async () => { sends++; return { success: true, status: 202 } } })
  const success = await executeSupportDownloadMonitor(deps)
  assert.equal(success.mailStatus, 'NOT_NEEDED'); assert.equal(sends, 0)
  const failed = await executeSupportDownloadMonitor({ ...deps, fetcher: failingFetch })
  assert.equal(failed.ok, false); assert.equal(failed.mailStatus, 'SENT'); assert.equal(sends, 1)
  const replay = await executeSupportDownloadMonitor({ ...deps, fetcher: failingFetch })
  assert.equal(replay.mailStatus, 'DEDUPLICATED'); assert.equal(sends, 1)
  const status = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db })
  assert.equal(status.id, 'support-downloads'); assert.equal(status.name, 'Descargas de soporte remoto'); assert.equal(status.href, '/soporte')
  assert.equal(status.light, 'red'); assert.equal(status.processedRows, 6); assert.match(status.evidence, /sync_logs/)
  assert.match(status.detail, /6 de 6 descargas con fallo/); assert.match(status.detail, /Correo: SENT/)
  assert.deepEqual(fixture.queries.map(query => query.where.tipo).sort(), ['check', 'mail'])
})

test('sin recibo ámbar; reciente verde; a 30h ámbar; más de 54h rojo, nunca verde obsoleto', async () => {
  const receipt = await check()
  assert.equal(supportDownloadStatusFromReceipts(null, null, NOW).light, 'amber')
  for (const [hours, light] of [[0, 'green'], [29.999, 'green'], [30, 'amber'], [30.001, 'amber'], [54, 'amber'], [54.001, 'red']] as const) {
    const projected = supportDownloadStatusFromReceipts(asRow(receipt), null, new Date(NOW.getTime() + hours * 3_600_000))
    assert.equal(projected.light, light, `${hours}h`)
  }
})

test('recibo inválido, futuro, otro manifiesto o check parcial es ámbar, no revela datos raw', async () => {
  const receipt = await check()
  const mutations: any[] = [
    null, {}, { ...receipt, schemaVersion: 2 }, { ...receipt, environment: 'staging' }, { ...receipt, mode: 'TEST' }, { ...receipt, unexpected: true },
    { ...receipt, results: receipt.results.map(item => ({ ...item, provenance: 'HEAD' })) },
    { ...receipt, day: '2020-01-01' }, { ...receipt, results: receipt.results.slice(0, 5) },
    { ...receipt, results: [...receipt.results.slice(0, 5), receipt.results[0]] },
    { ...receipt, ok: false }, { ...receipt, results: receipt.results.map(item => ({ ...item, sha256: '0'.repeat(64) })) },
    { ...receipt, results: receipt.results.map(item => ({ ...item, code: SECRET })) },
    { ...receipt, startedAt: 'bad' }, { ...receipt, completedAt: '2026-12-27T10:00:00.000Z' },
  ]
  for (const mutation of mutations) {
    assert.equal(parseSupportDownloadCheck(mutation), null)
    const projected = supportDownloadStatusFromReceipts({ ...asRow(receipt), mensaje: JSON.stringify(mutation) }, null, NOW)
    assert.equal(projected.light, 'amber'); assert.doesNotMatch(JSON.stringify(projected), /RAW_SECRET|private|postgresql/)
  }
  for (const row of [
    { ...asRow(receipt), mensaje: SECRET }, { ...asRow(receipt), estado: SECRET },
    { ...asRow(receipt), ejecutadoAt: 'bad' }, { ...asRow(receipt), ejecutadoAt: new Date(NOW.getTime() + 1000) },
  ]) assert.equal(supportDownloadStatusFromReceipts(row, null, NOW).light, 'amber')
  assert.equal(supportDownloadStatusFromReceipts(asRow(receipt), null, new Date(NOW.getTime() - 1)).light, 'amber')
})

test('fallo HEAD válido es rojo inmediato, incluso antiguo; no hereda recibo correo ni inventa verde', async () => {
  const receipt = await check(async () => response(500, null))
  for (const hours of [0, 31, 60]) {
    const status = supportDownloadStatusFromReceipts(asRow(receipt), null, new Date(NOW.getTime() + hours * 3_600_000))
    assert.equal(status.light, 'red'); assert.equal(status.result, 'Error')
  }
})

test('lector sólo SELECT: proyección no ejecuta HEAD/correo/escrituras y contiene errores y deadline', async () => {
  const fixture = fixtureDb(); fixture.rows.push({ ...asRow(await check()), fuente: 'm18-soporte-remoto', tipo: 'check' })
  let writes = 0
  fixture.db.syncLog.create = async () => { writes++; assert.fail('write') }
  fixture.db.syncLog.update = async () => { writes++; assert.fail('write') }
  const deps = { env: ENV, loadDb: async () => fixture.db, timeoutMs: 5 }
  assert.equal((await readSupportDownloadStatus(NOW, deps)).light, 'green')
  assert.equal(writes, 0)
  assert.equal(fixture.sql.length, 1, 'sólo SELECT identidad, aparte de findMany')
  fixture.behavior.failRead = true
  const unavailable = await readSupportDownloadStatus(NOW, deps)
  assert.equal(unavailable.light, 'amber'); assert.equal(unavailable.result, 'No se pudo consultar')
  assert.doesNotMatch(JSON.stringify(unavailable), /RAW_SECRET|private|postgresql/)
  const timed = await readSupportDownloadStatus(NOW, { ...deps, loadDb: async () => new Promise(() => {}) })
  assert.equal(timed.light, 'amber'); assert.equal(timed.result, 'No se pudo consultar')
})

test('caída/timeout sólo del correo no oculta un fallo HEAD rojo confirmado', async () => {
  const fixture = fixtureDb(); fixture.rows.push({ ...asRow(await check(async () => response(404, null))), fuente: 'm18-soporte-remoto', tipo: 'check' })
  for (const behavior of ['failMailRead', 'hangMailRead'] as const) {
    fixture.behavior[behavior] = true
    const projected = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db, timeoutMs: 5 })
    assert.equal(projected.light, 'red'); assert.match(projected.detail, /No se pudo consultar el recibo de correo/)
    fixture.behavior[behavior] = false
  }
})

test('cambios limitados: no cuerpos ni URLs configurables; Prisma y correo con imports diferidos', () => {
  const checker = readFileSync(new URL('../lib/soporte-remoto/check.ts', import.meta.url), 'utf8')
  const store = readFileSync(new URL('../lib/soporte-remoto/store.ts', import.meta.url), 'utf8')
  const reader = readFileSync(new URL('../lib/soporte-remoto/status.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(checker, /\.text\(|\.json\(|\.arrayBuffer\(|method: 'GET'/)
  assert.match(store, /await import\('\.\.\/email'\)/); assert.match(store, /await import\('\.\.\/prisma'\)/)
  assert.match(reader, /await import\('\.\.\/prisma'\)/)
  assert.doesNotMatch(reader, /runSupportDownloadCheck\(|executeSupportDownloadMonitor\(|sendCrmEmail\(/)
})

test('LIVE mail: namespace/UUID/día/fecha/keys/status exactos; aceptación 200/202 nunca entrega', async () => {
  const receipt = await check()
  const base = { schemaVersion: 1, environment: 'production', kind: 'mail', day: receipt.day,
    checkId: '9ae728e0-5412-46cf-9fc8-553f1856efa5', state: 'SENT', acceptedHttpStatus: 202, at: NOW.toISOString() }
  const row = (value: unknown, id = `m18-mail-production-${receipt.day}`, state = 'SENT'): SupportLogReceipt => ({
    id, estado: state, mensaje: JSON.stringify(value), ejecutadoAt: NOW,
  })
  for (const acceptedHttpStatus of [200, 202]) {
    const projected = supportDownloadStatusFromReceipts(asRow(receipt), row({ ...base, acceptedHttpStatus }), NOW)
    assert.equal(projected.light, 'green')
    assert.match(projected.detail, /SENT.*aceptado.*entrega no confirmada/)
  }
  for (const value of [
    null, {}, { ...base, environment: 'staging' }, { ...base, mode: 'TEST' }, { ...base, delivered: true },
    { ...base, extra: 'RAW_PRIVATE' }, { ...base, checkId: 'm18-check-staging-test-fake' },
    { ...base, checkId: 'private@example.invalid' }, { ...base, checkId: base.checkId + '\n' },
    { ...base, checkId: base.checkId.toUpperCase() }, { ...base, checkId: null },
    { ...base, day: '2026-02-29' }, { ...base, day: receipt.day + '\n' }, { ...base, day: '2026-12-29' },
    { ...base, at: '2026-12-28T11:00:00Z' }, { ...base, at: 'bad' }, { ...base, at: '2026-12-28T11:00:00.001Z' },
    ...[201, 204, 400, null, '202'].map(acceptedHttpStatus => ({ ...base, acceptedHttpStatus })),
    { ...base, state: 'FAILED' }, { ...base, state: 'UNCERTAIN' }, { ...base, state: 'DELIVERED' },
  ]) {
    const projected = supportDownloadStatusFromReceipts(asRow(receipt), row(value), NOW)
    assert.equal(projected.light, 'green', 'correo inválido no modifica los seis HEAD')
    assert.match(projected.detail, /Correo: recibo no válido/)
    assert.doesNotMatch(projected.detail, /RAW_PRIVATE|private@example/)
  }
  for (const id of [`m18-mail-staging-${receipt.day}`, `m18-mail-production-test-${receipt.day}`, `m18-mail-production-${receipt.day}-extra`]) {
    assert.match(supportDownloadStatusFromReceipts(asRow(receipt), row(base, id), NOW).detail, /Correo: recibo no válido/)
  }
  assert.match(supportDownloadStatusFromReceipts(asRow(receipt), row(base, undefined, 'FAILED'), NOW).detail, /Correo: recibo no válido/)
  assert.equal(supportDownloadStatusFromReceipts(null, row(base), NOW).light, 'amber')
  for (const state of ['FAILED', 'UNCERTAIN']) {
    const mail = row({ ...base, state, acceptedHttpStatus: null }, undefined, state)
    assert.match(supportDownloadStatusFromReceipts(asRow(receipt), mail, NOW).detail, new RegExp(`Correo: ${state}`))
    for (const ejecutadoAt of ['bad', new Date(NOW.getTime() + 1)]) {
      assert.match(supportDownloadStatusFromReceipts(asRow(receipt), { ...mail, ejecutadoAt }, NOW).detail, /Correo: recibo no válido/)
    }
  }
})

test('LIVE: checkId persistido malformado impide correo; namespace TEST nunca acredita verde', async () => {
  const fixture = fixtureDb()
  fixture.db.syncLog.create = async () => ({ id: 'm18-check-staging-test-malformed' })
  let sends = 0
  const result = await executeSupportDownloadMonitor(monitorDeps(fixture, {
    fetcher: failingFetch, sendEmail: async () => { sends++; return { success: true, status: 202 } },
  }))
  assert.equal(result.errorCode, 'PERSISTENCE_FAILED'); assert.equal(sends, 0)
  const receipt = await check()
  for (const id of ['bad', 'm18-check-staging-test-fake', '00000000-0000-4000-a000-000000000001\n']) {
    assert.equal(supportDownloadStatusFromReceipts(asRow(receipt, id), null, NOW).light, 'amber')
  }
})

test('M3 lector real: identidad/fuente antes de SELECT, cero red, correo, transacciones o escrituras', async context => {
  const fixture = fixtureDb()
  fixture.rows.push({ ...asRow(await check()), fuente: 'm18-soporte-remoto', tipo: 'check' })
  context.mock.method(globalThis, 'fetch', async () => assert.fail('lector M3 no llama red'))
  fixture.db.$transaction = async () => assert.fail('lector M3 no llama transacciones')
  fixture.db.syncLog.create = async () => assert.fail('lector M3 no reserva ni escribe')
  fixture.db.syncLog.update = async () => assert.fail('lector M3 no actualiza')
  const find = fixture.db.syncLog.findMany
  fixture.db.syncLog.findMany = async (query: SupportReadQuery) => {
    assert.equal(fixture.sql.length, 1, 'identidad antes de SELECT sync_logs')
    return find(query)
  }
  const status = await readSupportDownloadStatus(NOW, { env: ENV, loadDb: async () => fixture.db })
  assert.equal(status.light, 'green'); assert.equal(fixture.queries.length, 2)
  for (const query of fixture.queries) assert.deepEqual(Object.keys(query.where).sort(), ['fuente', 'tipo'])
})
