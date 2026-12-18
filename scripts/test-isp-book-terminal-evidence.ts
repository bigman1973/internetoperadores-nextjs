import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { isIspObservedBookTerminal } from '../lib/area1/isp-book-terminal-evidence'

// Same local server-only shim as test-isp-libro-inspeccion.ts, without casts.
const originalLoad: unknown = Object.getOwnPropertyDescriptor(Module, '_load')?.value
if (typeof originalLoad !== 'function') throw new Error('MODULE_LOAD_UNAVAILABLE')
let api: typeof import('../lib/area1/isp-advanced-client')
try {
  Object.defineProperty(Module, '_load', { value: function (this: unknown, id: string, parent: unknown, isMain: boolean) {
    return id === 'server-only' ? {} : originalLoad.call(this, id, parent, isMain)
  } })
  api = require('../lib/area1/isp-advanced-client')
} finally {
  Object.defineProperty(Module, '_load', { value: originalLoad })
}

type Operation = Parameters<typeof isIspObservedBookTerminal>[0]
const shapes: { operation: Operation; characters: number; hidden: number }[] = [
  { operation: 'clientes', characters: 58, hidden: 2 },
  { operation: 'contratos_todos', characters: 65, hidden: 3 },
  { operation: 'facturas_avanzadas', characters: 68, hidden: 3 },
]
const flags = () => ({ emptyResult: true, sqlError: false, unknownColumn: false, querySyntax: false, projectionMention: false })
function evidence(characters = 68, hidden = 3): Record<string, unknown> {
  return { http: 200, contentType: 'HTML', jsonKind: 'INVALID', characters, topLevelKeys: [], authenticationError: false,
    jsonRecords: null, safeHtmlTags: ['b', 'b'], safeTextTokens: ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el',
      ...Array.from({ length: hidden }, () => '<hidden>')] }
}
const observed = (value: unknown, page = 4) => isIspObservedBookTerminal('facturas_avanzadas', page, value)

for (const { operation, characters, hidden } of shapes) {
  test(`firma ${operation}: histórica sin flags y captura con flags; páginas 1..200`, () => {
    for (const page of [1, 4, 45, 200]) {
      const value = evidence(characters, hidden)
      assert.equal(isIspObservedBookTerminal(operation, page, value), true)
      assert.equal(isIspObservedBookTerminal(operation, page, { ...value, errorFlags: flags() }), true)
      assert.equal(isIspObservedBookTerminal(operation, page, Object.freeze(value)), true)
    }
  })
  test(`firma ${operation}: tamaño y número de ocultos pertenecen a la operación`, () => {
    for (const other of shapes.filter(shape => shape.operation !== operation)) {
      assert.equal(isIspObservedBookTerminal(operation, 4, evidence(other.characters, other.hidden)), false)
    }
  })
}

test('objetos de datos con prototipo null también son válidos; no se muta la evidencia', () => {
  const value: Record<string, unknown> = Object.create(null)
  Object.assign(value, evidence())
  const safeFlags: Record<string, unknown> = Object.create(null)
  Object.assign(safeFlags, flags())
  value.errorFlags = Object.freeze(safeFlags)
  const before = JSON.stringify(value)
  assert.equal(observed(Object.freeze(value)), true)
  assert.equal(JSON.stringify(value), before)
})

const invalidFields: [string, unknown][] = [
  ['http', 201], ['http', 204], ['http', 401], ['http', 403], ['http', 500], ['http', 502], ['http', '200'],
  ['contentType', 'JSON'], ['contentType', 'TEXT'], ['contentType', 'text/html'],
  ['jsonKind', 'ARRAY'], ['jsonKind', 'OBJECT'], ['jsonKind', 'STRING'], ['jsonKind', 'NULL'],
  ['characters', 67], ['characters', 69], ['characters', '68'], ['characters', NaN],
  ['authenticationError', true], ['authenticationError', undefined], ['authenticationError', 0],
  ['topLevelKeys', ['error']], ['topLevelKeys', ['status']], ['topLevelKeys', {}],
  ['jsonRecords', 0], ['jsonRecords', 1], ['jsonRecords', []], ['jsonRecords', undefined],
  ['safeHtmlTags', ['b']], ['safeHtmlTags', ['b', 'b', 'br']], ['safeHtmlTags', ['strong', 'strong']],
  ['safeHtmlTags', ['B', 'B']], ['safeHtmlTags', ['b', 'script']], ['safeHtmlTags', {}],
  ['safeTextTokens', ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el', '<hidden>', '<hidden>']],
  ['safeTextTokens', ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el', '<hidden>', '<hidden>', '<hidden>', '<hidden>']],
  ['safeTextTokens', ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el', 'sql', '<hidden>', '<hidden>']],
  ['safeTextTokens', ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el', 'filtro', '<hidden>', '<hidden>']],
  ['safeTextTokens', ['no', 'han', 'se', 'encontrado', 'datos', 'para', 'el', '<hidden>', '<hidden>', '<hidden>']],
  ['safeTextTokens', {}], ['safeTextTokens', null], ['safeTextTokens', 'no se han encontrado datos para el'],
]
for (const [index, [key, value]] of invalidFields.entries()) {
  test(`rechaza campo incompatible ${index}: ${key}`, () => assert.equal(observed({ ...evidence(), [key]: value }), false))
}
for (const key of Object.keys(evidence())) {
  test(`rechaza ausencia del campo propio ${key}`, () => {
    const value = evidence()
    delete value[key]
    assert.equal(observed(value), false)
  })
}
for (const key of Object.keys(flags())) {
  test(`flags: rechaza ${key} cambiado o ausente`, () => {
    const changed: Record<string, unknown> = { ...flags(), [key]: key !== 'emptyResult' }
    assert.equal(observed({ ...evidence(), errorFlags: changed }), false)
    delete changed[key]
    assert.equal(observed({ ...evidence(), errorFlags: changed }), false)
  })
}
for (const value of [undefined, null, false, [], {}, { ...flags(), unexpected: false }]) {
  test(`flags presente exige objeto exacto: ${JSON.stringify(value)}`, () => {
    assert.equal(observed({ ...evidence(), errorFlags: value }), false)
  })
}
for (const page of [0, -1, 201, 999, 1.5, NaN, Infinity, -Infinity]) {
  test(`rechaza página ${page}`, () => assert.equal(observed(evidence(), page), false))
}
test('operación desconocida en runtime falla cerrada sin coerción', () => {
  for (const operation of ['efectos', 'toString', '__proto__', '', null, {}, 1]) {
    assert.equal(Reflect.apply(isIspObservedBookTerminal, undefined, [operation, 4, evidence()]), false)
  }
  assert.equal(Reflect.apply(isIspObservedBookTerminal, undefined, ['facturas_avanzadas', '4', evidence()]), false)
})
test('rechaza tipos ajenos, propiedades desconocidas, símbolos y herencia', () => {
  for (const value of [undefined, null, false, 68, 'HTML', [], new Date(), { ...evidence(), status: 200 },
    { ...evidence(), [Symbol('unknown')]: false }, Object.create(evidence()),
    Object.assign(Object.create({ unexpected: true }), evidence())]) assert.equal(observed(value), false)
  assert.equal(observed({ ...evidence(), errorFlags: Object.create(flags()) }), false)
})
test('no ejecuta getters en evidencia, flags o arrays, incluidos getters desconocidos', () => {
  let reads = 0
  const getter = { get() { reads++; throw new Error('GETTER_MUST_NOT_RUN') }, enumerable: true }
  for (const key of [...Object.keys(evidence()), 'errorFlags', 'unexpected']) {
    assert.equal(observed(Object.defineProperty(evidence(), key, getter)), false)
  }
  for (const key of [...Object.keys(flags()), 'unexpected']) {
    assert.equal(observed({ ...evidence(), errorFlags: Object.defineProperty(flags(), key, getter) }), false)
  }
  for (const key of ['safeHtmlTags', 'safeTextTokens', 'topLevelKeys']) {
    const base = evidence()
    const array = key === 'safeHtmlTags' ? ['b', 'b'] : key === 'topLevelKeys' ? []
      : ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el', '<hidden>', '<hidden>', '<hidden>']
    base[key] = Object.defineProperty(array, key === 'topLevelKeys' ? 'unexpected' : '0', getter)
    assert.equal(observed(base), false)
  }
  assert.equal(reads, 0)
})
test('arrays exactos: no huecos, propiedades extra, símbolos ni prototipos extraños', () => {
  const sparse = ['b', 'b']; delete sparse[0]
  const inherited = ['b', 'b']; Object.setPrototypeOf(inherited, Object.create(Array.prototype))
  const disguised = { 0: 'b', 1: 'b', length: 2 }
  const arrays = [sparse, inherited, disguised, Object.assign(['b', 'b'], { extra: false }),
    Object.assign(['b', 'b'], { [Symbol('extra')]: false })]
  for (const array of arrays) assert.equal(observed({ ...evidence(), safeHtmlTags: array }), false)
})
test('proxies no ejecutan traps y se rechazan en cualquier contenedor', () => {
  let calls = 0
  const traps = { getPrototypeOf() { calls++; throw new Error('NO_TRAP') }, ownKeys() { calls++; throw new Error('NO_TRAP') } }
  assert.equal(observed(new Proxy(evidence(), traps)), false)
  assert.equal(observed({ ...evidence(), errorFlags: new Proxy(flags(), traps) }), false)
  assert.equal(observed({ ...evidence(), safeHtmlTags: new Proxy(['b', 'b'], traps) }), false)
  const { proxy, revoke } = Proxy.revocable(evidence(), {})
  revoke()
  assert.equal(observed(proxy), false)
  assert.equal(calls, 0)
})

const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  DATABASE_URL: 'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas',
  ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', ISPGESTION_ADVANCED_USER: 'fixture', ISPGESTION_ADVANCED_PASSWORD: 'fixture',
  ISPGESTION_CF_ACCESS_CLIENT_ID: 'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET: 'fixture' }
// Opaque synthetic words produce the sanitizer's signature; no historical HTML is reconstructed.
function syntheticHtml(characters: number, hidden: number): string {
  const initial = `<b>No se han encontrado datos para el ${Array.from({ length: hidden }, () => 'x').join(' ')}</b>`
  const body = initial.replace('x', 'x'.repeat(1 + characters - initial.length))
  assert.equal(body.length, characters)
  return body
}
const pageFor = (operation: Operation, pagina: number): { pagina: number; periodo?: '2026-10' } => operation === 'facturas_avanzadas'
  ? { pagina, periodo: '2026-10' } : { pagina }
function mockedClient(body: string, status = 200, type = 'text/html', maxResponseBytes = 1024) {
  let calls = 0
  const mock: typeof fetch = async (input, init) => {
    calls++
    assert.equal(new URL(String(input)).origin, 'https://isp.internetpanel.net')
    assert.equal(init?.method, 'GET'); assert.equal(init?.body, undefined)
    assert.equal(init?.redirect, 'error'); assert.equal(init?.cache, 'no-store'); assert.equal(init?.credentials, 'omit')
    return new Response(body, { status, headers: { 'Content-Type': type } })
  }
  return { client: api.createIspAdvancedClient({ env, fetch: mock, maxRetries: 0, maxResponseBytes }), calls: () => calls }
}
for (const shape of shapes) {
  test(`transporte ${shape.operation}: firma sólo en libro, página positiva; diagnóstico sin certificación`, async () => {
    const mocked = mockedClient(syntheticHtml(shape.characters, shape.hidden))
    const result = await mocked.client.readBookPage(shape.operation, pageFor(shape.operation, 4))
    assert.equal(mocked.calls(), 1); assert.equal(result.envelope, 'TERMINAL_MESSAGE')
    assert.deepEqual(result.records, []); assert.equal(result.receivedRecords, 0); assert.equal(result.attempts, 1)
    assert.equal(result.coverage, 'DIAGNOSTIC_ONLY'); assert.equal(result.schema, 'UNVERIFIED')
    assert.equal(result.truncated, false)
    await assert.rejects(mocked.client.readBookPage(shape.operation, pageFor(shape.operation, 0)),
      { code: 'ISP_ADVANCED_RESPONSE_INVALID' })
    await assert.rejects(mocked.client.readComparisonPage(shape.operation, pageFor(shape.operation, 4)),
      { code: 'ISP_ADVANCED_RESPONSE_INVALID' })
  })
}
for (const [status, code] of [[401, 'ISP_ADVANCED_ACCESS_DENIED'], [403, 'ISP_ADVANCED_ACCESS_DENIED'],
  [400, 'ISP_ADVANCED_HTTP_ERROR'], [500, 'ISP_ADVANCED_HTTP_ERROR'], [502, 'ISP_ADVANCED_HTTP_ERROR']]) {
  test(`transporte HTTP ${status} no convierte un error en terminal`, async () => {
    if (typeof status !== 'number' || typeof code !== 'string') throw new Error('INVALID_FIXTURE')
    const mocked = mockedClient(syntheticHtml(68, 3), status)
    await assert.rejects(mocked.client.readBookPage('facturas_avanzadas', { pagina: 4, periodo: '2026-10' }), { code })
    assert.equal(mocked.calls(), 1)
  })
}
for (const [name, body, type] of [
  ['content-type JSON', syntheticHtml(68, 3), 'application/json'],
  ['content-type TEXT', syntheticHtml(68, 3), 'text/plain'],
  ['HTML autenticación', '<b>Authentication required</b>', 'text/html'],
  ['HTML SQL', '<b>No se han encontrado datos para el SQL syntax error</b>', 'text/html'],
  ['HTML tamaño distinto', syntheticHtml(69, 3), 'text/html'],
  ['HTML etiquetas distintas', syntheticHtml(68, 3).replaceAll('b>', 'p>'), 'text/html'],
  ['JSON con clave desconocida', '{"unexpected":[]}', 'application/json'],
]) {
  test(`transporte conserva RESPONSE_INVALID: ${name}`, async () => {
    const mocked = mockedClient(body, 200, type)
    await assert.rejects(mocked.client.readBookPage('facturas_avanzadas', { pagina: 4, periodo: '2026-10' }), error => {
      assert.ok(error instanceof api.IspAdvancedError); assert.equal(error.code, 'ISP_ADVANCED_RESPONSE_INVALID')
      assert.ok(error.responseEvidence); assert.equal(error.responseEvidence.http, 200)
      if (type === 'application/json' && name === 'content-type JSON') assert.equal(error.responseEvidence.contentType, 'JSON')
      return true
    })
    assert.equal(mocked.calls(), 1)
  })
}
test('transporte conserva REMOTE_ERROR y RESPONSE_TOO_LARGE; sin fallback', async () => {
  const remote = mockedClient('{"error":"SQL syntax error"}', 200, 'application/json')
  await assert.rejects(remote.client.readBookPage('facturas_avanzadas', { pagina: 4, periodo: '2026-10' }),
    { code: 'ISP_ADVANCED_REMOTE_ERROR' })
  const large = mockedClient(syntheticHtml(68, 3), 200, 'text/html', 67)
  await assert.rejects(large.client.readBookPage('facturas_avanzadas', { pagina: 4, periodo: '2026-10' }),
    { code: 'ISP_ADVANCED_RESPONSE_TOO_LARGE' })
  assert.equal(remote.calls(), 1); assert.equal(large.calls(), 1)
})
test('transporte mantiene la excepción de página >200 del preset pero no le extiende esta firma', async () => {
  const mocked = mockedClient(syntheticHtml(68, 3))
  await assert.rejects(mocked.client.readBookPage('facturas_avanzadas',
    { pagina: 201, periodo: '2026-10', campos: 'billed-match-v2', mostrar: 1 }), { code: 'ISP_ADVANCED_RESPONSE_INVALID' })
  assert.equal(mocked.calls(), 1)
})
