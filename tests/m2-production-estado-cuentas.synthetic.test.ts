import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { test } from 'node:test'
import vm from 'node:vm'
import { serialize } from 'node:v8'
import ts from 'typescript'
import * as balanceChain from '../lib/finanzas/bank-balance-chain'
import * as orderByBalance from '../lib/finanzas/bank-order-by-balance'

/**
 * Local/offline only. No Next, auth or Prisma production module is loaded.
 * Run: pnpm exec tsx --test tests/m2-estado-cuentas.synthetic.test.ts
 * git show is the sole, read-only Git operation: BASE is not a rewritten route.
 * Both routes receive identical, isolated fixtures and the same real pure cores.
 */
const ROOT = path.resolve(__dirname, '..')
const ROUTE = 'app/api/admin/finanzas/estado-cuentas/route.ts'
const BASE_REF = 'ba477695cfab985a9e171e57f59e4dd031f99cca'
const SOURCES = {
  BASE: execFileSync('git', ['show', `${BASE_REF}:${ROUTE}`], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024,
  }),
  candidato: readFileSync(path.join(ROOT, ROUTE), 'utf8'),
}
const PRIVATE_CACHE = 'private, no-store'
const SYNTHETIC_SESSION = { user: { id: 'synthetic-admin', userType: 'admin', role: 'CONTABILIDAD' } }
const AUTH_OPTIONS = Object.freeze({})
const d = (value: string) => new Date(value)
const day = (value: string) => d(`${value}T00:00:00.000Z`)

type Account = {
  id: string; banco: string; alias: string | null; activa: boolean
  saldoActual?: number | null; fechaSaldo?: Date | null; fechaCorteExtracto?: Date | null
  _count: { movimientos: number }
}
type Movement = { cuentaId: string; fechaOperacion: Date; importe: number; saldo?: number | null }
type Importation = {
  id: string; nombreArchivo: string; movImportados: number; movDuplicados: number
  fechaPrimerMov?: Date | null; fechaUltimoMov?: Date | null; createdAt: Date
  cuenta: { banco: string }; archivoUrl: string
}
type Fixture = { cuentas: Account[]; movimientos: Movement[]; importaciones: Importation[] }
type Reader = 'cuentaBancaria' | 'importacionExtracto' | 'movimientoBancario'
type Options = { fixture?: Fixture; session?: unknown; deniedStatus?: number; failReader?: Reader }
type DbCall = { reader: Reader; args: unknown }

function fixture(): Fixture {
  return {
    // Reader order: banco asc. Counts deliberately need not equal selected rows.
    cuentas: [
      { id: 'a-vacia', banco: 'A Sintético', alias: null, activa: true, saldoActual: null, fechaSaldo: new Date(NaN), fechaCorteExtracto: null, _count: { movimientos: 0 } },
      { id: 'b-unica', banco: 'B Sintético', alias: '', activa: true, saldoActual: 0, fechaSaldo: new Date(0), fechaCorteExtracto: day('2026-01-02'), _count: { movimientos: 7 } },
      { id: 'c-nulo', banco: 'C Sintético', alias: 'Sin saldo', activa: true, saldoActual: undefined, fechaSaldo: undefined, fechaCorteExtracto: day('2026-01-03'), _count: { movimientos: 2 } },
      { id: 'd-hueco', banco: 'D Sintético', alias: 'Hueco', activa: true, saldoActual: 500, fechaSaldo: d('2026-01-04T02:00:00+02:00'), fechaCorteExtracto: undefined, _count: { movimientos: 2 } },
      { id: 'e-ambiguo', banco: 'E Sintético', alias: 'Ambiguo', activa: true, saldoActual: 100, fechaSaldo: day('2026-01-05'), fechaCorteExtracto: day('2026-01-05'), _count: { movimientos: 4 } },
      { id: 'f-inactiva-vacia', banco: 'F Sintético', alias: null, activa: false, saldoActual: null, fechaSaldo: null, fechaCorteExtracto: new Date(NaN), _count: { movimientos: 0 } },
      { id: 'g-inactiva', banco: 'G Sintético', alias: 'Inactiva', activa: false, saldoActual: -10, fechaSaldo: day('2026-01-01'), fechaCorteExtracto: null, _count: { movimientos: 1 } },
    ],
    // Reader order: cuentaId/fechaOperacion/createdAt asc; same-day rows are
    // deliberately in reader order, NOT in the order deduced from balance.
    movimientos: [
      { cuentaId: 'b-unica', fechaOperacion: day('2026-01-02'), importe: 50, saldo: 120 },
      { cuentaId: 'b-unica', fechaOperacion: day('2026-01-02'), importe: -30, saldo: 70 },
      { cuentaId: 'c-nulo', fechaOperacion: day('2026-01-01'), importe: 0, saldo: 0 },
      { cuentaId: 'c-nulo', fechaOperacion: day('2026-01-03'), importe: 5, saldo: null },
      { cuentaId: 'd-hueco', fechaOperacion: day('2026-01-01'), importe: 10, saldo: 110 },
      { cuentaId: 'd-hueco', fechaOperacion: day('2026-01-04'), importe: 5, saldo: 500 },
      { cuentaId: 'e-ambiguo', fechaOperacion: day('2026-01-05'), importe: 10, saldo: 110 },
      { cuentaId: 'e-ambiguo', fechaOperacion: day('2026-01-05'), importe: -10, saldo: 100 },
      { cuentaId: 'e-ambiguo', fechaOperacion: day('2026-01-05'), importe: -10, saldo: 90 },
      { cuentaId: 'e-ambiguo', fechaOperacion: day('2026-01-05'), importe: 10, saldo: 100 },
      { cuentaId: 'g-inactiva', fechaOperacion: day('2026-01-01'), importe: -10, saldo: -10 },
    ],
    importaciones: [
      { id: 'h-reciente', nombreArchivo: 'extracto-sintetico.csv', movImportados: 11, movDuplicados: 3, fechaPrimerMov: d('2026-01-01T01:00:00+01:00'), fechaUltimoMov: day('2026-01-05'), createdAt: d('2026-01-10T15:30:00.123Z'), cuenta: { banco: 'B Sintético' }, archivoUrl: 'synthetic://never-expose/recent' },
      { id: 'h-anterior', nombreArchivo: 'vacio-sintetico.csv', movImportados: 0, movDuplicados: 0, fechaPrimerMov: null, fechaUltimoMov: undefined, createdAt: day('2026-01-09'), cuenta: { banco: 'F Sintético' }, archivoUrl: 'synthetic://never-expose/empty' },
      { id: 'h-invalidas', nombreArchivo: 'fechas-sinteticas.csv', movImportados: 1, movDuplicados: 2, fechaPrimerMov: new Date(NaN), fechaUltimoMov: null, createdAt: new Date(NaN), cuenta: { banco: 'C Sintético' }, archivoUrl: 'synthetic://never-expose/invalid' },
    ],
  }
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child)
    Object.freeze(value)
  }
  return value
}

// Normalizes cross-VM query objects without depending on their prototypes.
function jsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function compile(source: string, filename: string): string {
  return ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
}

// Prisma selection is respected, including nested selects. In particular the
// synthetic archivoUrl is present in storage but absent from the read result.
function project(row: Record<string, any>, select: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {}
  for (const [key, selection] of Object.entries(select)) {
    assert.ok(Object.hasOwn(row, key), `Fixture lacks selected field ${key}`)
    result[key] = selection === true ? row[key] : project(row[key], selection.select)
  }
  return result
}

const COMPILED = Object.fromEntries(Object.entries(SOURCES).map(([name, source]) => [name, compile(source, `${name}/${ROUTE}`)]))

async function invoke(version: keyof typeof SOURCES, options: Options = {}) {
  const data = freezeDeep(structuredClone(options.fixture ?? fixture()))
  // Distinct Invalid Dates compare unequal in Node; a V8 snapshot retains
  // their NaN timestamp and undefined fields while still detecting mutations.
  const before = serialize(data)
  const session = freezeDeep(structuredClone(Object.hasOwn(options, 'session') ? options.session : SYNTHETIC_SESSION))
  const dbCalls: DbCall[] = []
  const authCalls: unknown[][] = []
  const guardCalls: unknown[][] = []
  const reader = (name: Reader, rows: Record<string, any>[]) => ({
    findMany: async (args: Record<string, any>) => {
      dbCalls.push({ reader: name, args: jsonValue(args) })
      if (options.failReader === name) throw new Error('SYNTHETIC_DB_FAILURE_DO_NOT_EXPOSE')
      return freezeDeep(rows.map(row => project(row, args.select)))
    },
  })
  const mocks: Record<string, unknown> = {
    'next/server': {
      NextResponse: {
        json: (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), {
          ...init, headers: { 'content-type': 'application/json', ...init.headers },
        }),
      },
    },
    'next-auth': { getServerSession: async (...args: unknown[]) => { authCalls.push(args); return session } },
    '@/lib/auth': { authOptions: AUTH_OPTIONS },
    '@/lib/api-admin-area-read': {
      checkAdminAreaRead: async (...args: unknown[]) => {
        guardCalls.push(args)
        return options.deniedStatus === undefined ? null : { status: options.deniedStatus }
      },
    },
    '@/lib/prisma': {
      prisma: {
        cuentaBancaria: reader('cuentaBancaria', data.cuentas),
        importacionExtracto: reader('importacionExtracto', data.importaciones),
        movimientoBancario: reader('movimientoBancario', data.movimientos),
      },
    },
    '@/lib/finanzas/bank-balance-chain': balanceChain,
    '@/lib/finanzas/bank-order-by-balance': orderByBalance,
  }
  const module = { exports: {} as { GET?: () => Promise<Response> } }
  vm.runInNewContext(COMPILED[version], {
    module, exports: module.exports,
    // Host Date is necessary for instanceof Date on the synthetic fixtures.
    Date, Response,
    require: (id: string) => {
      assert.ok(Object.hasOwn(mocks, id), `Forbidden runtime import: ${id}`)
      return mocks[id]
    },
    // No process, fetch, real require, DB client, environment or secrets.
  }, { filename: `${version}/${ROUTE}`, timeout: 2000 })
  assert.equal(typeof module.exports.GET, 'function')
  const response = await module.exports.GET!()
  assert.ok(response instanceof Response)
  const text = await response.text()
  const body = JSON.parse(text)
  assert.equal(response.headers.get('cache-control'), PRIVATE_CACHE)
  assert.deepEqual(serialize(data), before, `${version} must not mutate its fixture`)
  assert.equal(authCalls.length, 1)
  assert.equal(authCalls[0].length, 1)
  assert.equal(authCalls[0][0], AUTH_OPTIONS)
  if (guardCalls.length) {
    assert.equal(guardCalls.length, 1)
    assert.equal(guardCalls[0][0], 'admin.finanzas.importar')
    assert.deepEqual(jsonValue(guardCalls[0][1]), ['CONTABILIDAD'])
    assert.equal(guardCalls[0][2], session)
  }
  return {
    status: response.status, headers: Object.fromEntries(response.headers.entries()),
    text, body, dbCalls, guardCalls: jsonValue(guardCalls),
  }
}

async function compare(options: Options = {}) {
  const base = await invoke('BASE', options)
  const candidate = await invoke('candidato', options)
  // ALL JSON fields, nulls, arrays, dates and array order, not a subset.
  assert.deepEqual(candidate.body, base.body)
  assert.equal(candidate.text, base.text)
  assert.equal(candidate.status, base.status)
  assert.deepEqual(candidate.headers, base.headers)
  assert.deepEqual(candidate.dbCalls, base.dbCalls)
  assert.deepEqual(candidate.guardCalls, base.guardCalls)
  return candidate
}

const ACCOUNT_SELECT = {
  id: true, banco: true, alias: true, activa: true, saldoActual: true,
  fechaSaldo: true, fechaCorteExtracto: true, _count: { select: { movimientos: true } },
}
const HISTORY_SELECT = {
  id: true, nombreArchivo: true, movImportados: true, movDuplicados: true,
  fechaPrimerMov: true, fechaUltimoMov: true, createdAt: true,
  cuenta: { select: { banco: true } },
}
function expectedCalls(data: Fixture, withMovements = true): DbCall[] {
  const calls: DbCall[] = [
    { reader: 'cuentaBancaria', args: { select: ACCOUNT_SELECT, orderBy: { banco: 'asc' } } },
    { reader: 'importacionExtracto', args: { orderBy: { createdAt: 'desc' }, take: 20, select: HISTORY_SELECT } },
  ]
  if (withMovements) calls.push({ reader: 'movimientoBancario', args: {
    where: { cuentaId: { in: data.cuentas.map(account => account.id) } },
    select: { cuentaId: true, fechaOperacion: true, importe: true, saldo: true },
    orderBy: [{ cuentaId: 'asc' }, { fechaOperacion: 'asc' }, { createdAt: 'asc' }],
  } })
  return calls
}

const EXPECTED_HISTORY = [
  { id: 'h-reciente', archivo: 'extracto-sintetico.csv', banco: 'B Sintético', totalMovimientos: 11, duplicados: 3, fechaPrimerMov: '2026-01-01T00:00:00.000Z', fechaUltimoMov: '2026-01-05T00:00:00.000Z', fechaImportacion: '2026-01-10T15:30:00.123Z', archivoUrl: null },
  { id: 'h-anterior', archivo: 'vacio-sintetico.csv', banco: 'F Sintético', totalMovimientos: 0, duplicados: 0, fechaPrimerMov: null, fechaUltimoMov: null, fechaImportacion: '2026-01-09T00:00:00.000Z', archivoUrl: null },
  { id: 'h-invalidas', archivo: 'fechas-sinteticas.csv', banco: 'C Sintético', totalMovimientos: 1, duplicados: 2, fechaPrimerMov: null, fechaUltimoMov: null, fechaImportacion: null, archivoUrl: null },
]

function assertSchema(body: any) {
  assert.deepEqual(Object.keys(body).sort(), ['estadoCuentas', 'historial'])
  const accountKeys = ['id', 'banco', 'alias', 'activa', 'saldoActual', 'fechaSaldo', 'fechaCorteExtracto', 'primerMovimiento', 'ultimoMovimiento', 'totalMovimientos', 'continuidadSaldo', 'avisosSaldo', 'cobertura'].sort()
  const coverageKeys = ['cierre', 'ultimoExtracto', 'ultimoSaldoConocido', 'continuidadSaldo', 'puedeActualizarSaldo', 'avisosSaldo', 'fuenteCierre'].sort()
  for (const account of body.estadoCuentas) {
    assert.deepEqual(Object.keys(account).sort(), accountKeys)
    assert.deepEqual(Object.keys(account.cobertura).sort(), coverageKeys)
    assert.deepEqual(account.cobertura.avisosSaldo, account.avisosSaldo)
    assert.equal(account.cobertura.continuidadSaldo, account.continuidadSaldo)
    assert.equal(account.cobertura.cierre, account.fechaCorteExtracto)
    assert.equal(account.cobertura.ultimoExtracto, account.fechaCorteExtracto)
    assert.equal(account.cobertura.puedeActualizarSaldo, false, 'No synthetic bridge may be invented')
    for (const warning of account.avisosSaldo) {
      assert.equal(typeof warning.codigo, 'string')
      assert.equal(typeof warning.mensaje, 'string')
      assert.ok(Object.hasOwn(warning, 'fecha'))
      if (warning.fecha !== null) assert.equal(new Date(warning.fecha).toISOString(), warning.fecha)
    }
  }
  assert.ok(!JSON.stringify(body).includes('synthetic://'), 'Never expose stored extract URL')
}

test('M2: BASE/candidato preservan TODO el JSON y las consultas con casos B3 deterministas', async () => {
  const result = await compare()
  assert.equal(result.status, 200)
  assert.deepEqual(result.dbCalls, expectedCalls(fixture()))
  assertSchema(result.body)
  assert.deepEqual(result.body.historial, EXPECTED_HISTORY)
  const accounts = result.body.estadoCuentas
  assert.deepEqual(accounts.map((a: any) => a.id), [
    'a-vacia', 'b-unica', 'c-nulo', 'd-hueco', 'e-ambiguo', 'f-inactiva-vacia', 'g-inactiva',
  ])
  const byId = Object.fromEntries(accounts.map((a: any) => [a.id, a])) as Record<string, any>
  assert.deepEqual(accounts.map((a: any) => a.continuidadSaldo), ['SIN_SALDO', 'OK', 'SIN_SALDO', 'HUECO', 'ORDEN_AMBIGUO', 'SIN_SALDO', 'OK'])
  assert.deepEqual(accounts.map((a: any) => a.cobertura.ultimoSaldoConocido), [null, 120, null, 500, null, null, -10])
  assert.deepEqual(accounts.map((a: any) => a.saldoActual), [null, 0, null, 500, 100, null, -10])
  assert.deepEqual(accounts.map((a: any) => a.totalMovimientos), [0, 7, 2, 2, 4, 0, 1])
  assert.equal(byId['b-unica'].alias, '')
  assert.equal(byId['a-vacia'].alias, null)
  assert.equal(byId['a-vacia'].fechaSaldo, null)
  assert.equal(byId['b-unica'].fechaSaldo, '1970-01-01T00:00:00.000Z')
  assert.equal(byId['d-hueco'].fechaSaldo, '2026-01-04T00:00:00.000Z')
  assert.equal(byId['a-vacia'].primerMovimiento, null)
  assert.equal(byId['a-vacia'].ultimoMovimiento, null)
  assert.equal(byId['b-unica'].primerMovimiento, '2026-01-02T00:00:00.000Z')
  assert.equal(byId['b-unica'].ultimoMovimiento, '2026-01-02T00:00:00.000Z')
  assert.equal(byId['c-nulo'].primerMovimiento, '2026-01-01T00:00:00.000Z')
  assert.equal(byId['c-nulo'].ultimoMovimiento, '2026-01-03T00:00:00.000Z')
  assert.equal(byId['b-unica'].cobertura.fuenteCierre, 'EXTRACTO_IMPORTADO')
  assert.equal(byId['a-vacia'].cobertura.fuenteCierre, 'SIN_EXTRACTO_CUBIERTO')
  // Invalid truthy Date is serialized to null, without changing the legacy source rule.
  assert.equal(byId['f-inactiva-vacia'].fechaCorteExtracto, null)
  assert.equal(byId['f-inactiva-vacia'].cobertura.fuenteCierre, 'EXTRACTO_IMPORTADO')
  assert.deepEqual(byId['a-vacia'].avisosSaldo, [{ codigo: 'COBERTURA_NO_VERIFICADA', mensaje: 'No hay movimientos fechados para verificar la cobertura del extracto.', fecha: null }])
  assert.deepEqual(byId['c-nulo'].avisosSaldo.map((a: any) => a.codigo), ['SALDO_AUSENTE', 'COBERTURA_NO_VERIFICADA'])
  assert.deepEqual(byId['e-ambiguo'].avisosSaldo.map((a: any) => a.codigo), ['COBERTURA_NO_VERIFICADA', 'ORDEN_MISMO_DIA_AMBIGUO'])
  assert.deepEqual(byId['d-hueco'].avisosSaldo.find((a: any) => a.codigo === 'HUECO_SALDO'), {
    codigo: 'HUECO_SALDO', mensaje: 'El saldo observado no encadena exactamente con el saldo anterior y el importe del movimiento.',
    fecha: '2026-01-04T00:00:00.000Z', esperado: 115, observado: 500, diferencia: 385,
  })
})

test('M2: sin cuentas no se leen movimientos, pero se conserva el historial', async () => {
  const data = fixture()
  data.cuentas = []
  const result = await compare({ fixture: data })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { estadoCuentas: [], historial: EXPECTED_HISTORY })
  assert.deepEqual(result.dbCalls, expectedCalls(data, false))
})

test('M2: cuentas sin movimientos e historial vacío conservan estado, nulls y orden legacy', async () => {
  const data = fixture()
  data.movimientos = []
  data.importaciones = []
  data.cuentas.forEach(account => { account._count.movimientos = 0 })
  const result = await compare({ fixture: data })
  assert.equal(result.status, 200)
  assert.deepEqual(result.dbCalls, expectedCalls(data))
  assertSchema(result.body)
  assert.deepEqual(result.body.historial, [])
  assert.equal(result.body.estadoCuentas.length, data.cuentas.length)
  // The existing comparator returns -1 for two accounts lacking movements;
  // preserve its behavior rather than silently 'repairing' a separate issue.
  assert.deepEqual(result.body.estadoCuentas.map((a: any) => a.id), [
    'e-ambiguo', 'd-hueco', 'c-nulo', 'b-unica', 'a-vacia', 'g-inactiva', 'f-inactiva-vacia',
  ])
  for (const account of result.body.estadoCuentas) {
    assert.equal(account.totalMovimientos, 0)
    assert.equal(account.primerMovimiento, null)
    assert.equal(account.ultimoMovimiento, null)
    assert.equal(account.continuidadSaldo, 'SIN_SALDO')
    assert.equal(account.cobertura.ultimoSaldoConocido, null)
  }
})

const AUTH_CASES: { name: string; options: Options; status: number; guardCount: number }[] = [
  { name: 'sesión nula', options: { session: null }, status: 401, guardCount: 0 },
  { name: 'sesión sin usuario', options: { session: {} }, status: 401, guardCount: 0 },
  { name: 'usuario no admin', options: { session: { user: { id: 'synthetic-user', userType: 'cliente' } } }, status: 401, guardCount: 0 },
  { name: 'guard deniega 401', options: { deniedStatus: 401 }, status: 401, guardCount: 1 },
  { name: 'guard deniega 403', options: { deniedStatus: 403 }, status: 403, guardCount: 1 },
  { name: 'otro status del guard se traduce a 403', options: { deniedStatus: 500 }, status: 403, guardCount: 1 },
]
for (const scenario of AUTH_CASES) {
  test(`M2: ${scenario.name}, respuesta privada y CERO lecturas de DB`, async () => {
    const result = await compare(scenario.options)
    assert.equal(result.status, scenario.status)
    assert.deepEqual(result.body, { error: scenario.status === 401 ? 'No autorizado' : 'Sin permiso de lectura' })
    assert.deepEqual(result.dbCalls, [])
    assert.equal(result.guardCalls.length, scenario.guardCount)
  })
}

for (const failReader of ['cuentaBancaria', 'importacionExtracto', 'movimientoBancario'] as const) {
  test(`M2: fallo sintético de ${failReader} devuelve 500 sin filtrar detalles`, async () => {
    const result = await compare({ failReader })
    assert.equal(result.status, 500)
    assert.deepEqual(result.body, { error: 'No se pudo obtener el estado de cuentas' })
    assert.ok(!result.text.includes('SYNTHETIC_DB_FAILURE'))
    assert.deepEqual(result.dbCalls, expectedCalls(fixture(), failReader === 'movimientoBancario'))
    assert.equal(result.guardCalls.length, 1)
  })
}

// Extract the ACTUAL grouping statements with the TS AST, not a hand-written
// substitute. The same extraction also checks the rest of the route unchanged.
function grouping(source: string) {
  const file = ts.createSourceFile(ROUTE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  let found: { start: number; end: number; code: string } | undefined
  const visit = (node: ts.Node) => {
    if (ts.isBlock(node)) {
      node.statements.forEach((statement, index) => {
        if (!ts.isForOfStatement(statement) || statement.expression.getText(file) !== 'movimientos') return
        const previous = node.statements[index - 1]
        assert.ok(previous && ts.isVariableStatement(previous))
        assert.ok(previous.declarationList.declarations.some(declaration => declaration.name.getText(file) === 'movimientosPorCuenta'))
        assert.equal(found, undefined, 'Exactly one grouping loop expected')
        const start = previous.getStart(file)
        found = { start, end: statement.end, code: source.slice(start, statement.end) }
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  assert.ok(found, 'Grouping loop must exist')
  return found
}

test('M2: no se alteran filtros, guards, selects, orden ni serialización fuera de la agrupación', () => {
  const strip = (source: string) => {
    const block = grouping(source)
    return source.slice(0, block.start) + '/* grouping under test */' + source.slice(block.end)
  }
  assert.equal(strip(SOURCES.candidato), strip(SOURCES.BASE))
})

type Work = { gets: number; sets: number; copied: number; pushed: number }
function groupingRunner(source: string) {
  const code = compile(`module.exports = function agrupar(movimientos: any[]) {\n${grouping(source).code}\nreturn movimientosPorCuenta\n}`, 'grouping.ts')
  return (rows: Movement[]) => {
    const work: Work = { gets: 0, sets: 0, copied: 0, pushed: 0 }
    const proxies = new WeakMap<any[], any[]>()
    class CountingMap extends Map<string, any[]> {
      get(key: string) {
        work.gets++
        const value = super.get(key)
        if (!value) return value
        let proxy = proxies.get(value)
        if (!proxy) {
          proxy = new Proxy(value, {
            get(target, property, receiver) {
              if (property === Symbol.iterator) return function* () {
                for (const item of target) { work.copied++; yield item }
              }
              if (property === 'push') return (...items: any[]) => {
                work.pushed += items.length
                return Array.prototype.push.apply(target, items)
              }
              return Reflect.get(target, property, receiver)
            },
          })
          proxies.set(value, proxy)
        }
        return proxy
      }
      set(key: string, value: any[]) { work.sets++; return super.set(key, value) }
    }
    const module = { exports: undefined as unknown as (rows: Movement[]) => Map<string, Movement[]> }
    vm.runInNewContext(code, { module, Map: CountingMap }, { filename: 'grouping.js', timeout: 2000 })
    const start = performance.now()
    const groups = module.exports(rows)
    const elapsedMs = performance.now() - start
    // Map.entries exposes stored arrays, not get() proxies: verification does
    // not count as grouping work. Normalize VM arrays before strict equality.
    const entries = Array.from(groups.entries(), ([key, items]) => [key, Array.from(items)] as const)
    return { work, elapsedMs, entries }
  }
}

test('M2: microbench del bucle real; O(n²) copias BASE frente a push lineal, sin umbral temporal', t => {
  const base = groupingRunner(SOURCES.BASE)
  const candidate = groupingRunner(SOURCES.candidato)
  const sizes = [64, 128, 256]
  for (const n of sizes) {
    const rows = freezeDeep(Array.from({ length: n }, (_, index): Movement => ({
      cuentaId: 'synthetic-bench', fechaOperacion: day('2026-01-01'), importe: index, saldo: index,
    })))
    let baseMs = 0
    let candidateMs = 0
    const repetitions = 5
    for (let round = 0; round < repetitions; round++) {
      const old = base(rows)
      const next = candidate(rows)
      assert.deepEqual(old.entries, [['synthetic-bench', Array.from(rows)]])
      assert.deepEqual(next.entries, old.entries, 'Grouping must preserve row identity and order')
      assert.deepEqual(old.work, { gets: n, sets: n, copied: n * (n - 1) / 2, pushed: 0 })
      assert.deepEqual(next.work, { gets: n, sets: 1, copied: 0, pushed: n - 1 })
      old.entries[0][1].forEach((row, i) => assert.equal(row, rows[i]))
      next.entries[0][1].forEach((row, i) => assert.equal(row, rows[i]))
      baseMs += old.elapsedMs
      candidateMs += next.elapsedMs
    }
    t.diagnostic(JSON.stringify({ n, repetitions, baselineCopiedRows: n * (n - 1) / 2, candidateCopiedRows: 0, candidatePushes: n - 1, baseMs, candidateMs, timing: 'diagnostic only; no wallclock threshold' }))
  }
  // Interleaved keys prove that the optimization is per-account, not just a
  // single-array special case; no reordering or input mutation is permitted.
  const mixed = freezeDeep(Array.from({ length: 24 }, (_, index): Movement => ({
    cuentaId: `synthetic-${index % 3}`, fechaOperacion: day('2026-01-01'), importe: index, saldo: null,
  })))
  const old = base(mixed)
  const next = candidate(mixed)
  assert.deepEqual(next.entries, old.entries)
  assert.deepEqual(next.work, { gets: mixed.length, sets: 3, copied: 0, pushed: mixed.length - 3 })
  for (const [id, rows] of next.entries) assert.deepEqual(rows, mixed.filter(row => row.cuentaId === id))
})
