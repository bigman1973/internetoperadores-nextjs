import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { summarizeBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import type { BankInvoicingResult, InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import type { B7ReadDatabase, B7ReaderOptions } from '../lib/finanzas/bank-invoicing-db'
import type { PaidInvoiceCollectionEvidence } from '../lib/finanzas/paid-invoices-collection-db'
import * as reportModule from '../lib/finanzas/paid-invoices-report'
import * as httpModule from '../lib/finanzas/paid-invoices-http'

// Patrón RO: scripts/test-finance-paid-invoices-get.ts. No importa la ruta real,
// Prisma, Next/Auth ni XLSX: todos los imports de la ruta pasan por require mock.
const repository = resolve(__dirname, '..')
const routePath = 'app/api/admin/finanzas/facturas-emitidas/route.ts'
const baseline = spawnSync('git', ['show', `ba477695cfab985a9e171e57f59e4dd031f99cca:${routePath}`], {
  cwd: repository, encoding: 'utf8', maxBuffer: 1024 * 1024,
})
assert.equal(baseline.status, 0, `No se pudo leer baseline mediante git show: ${baseline.stderr}`)
const sources = {
  baseline: baseline.stdout,
  candidate: readFileSync(resolve(repository, routePath), 'utf8'),
}
const compiled = Object.fromEntries(Object.entries(sources).map(([version, source]) => [version,
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText,
])) as Record<keyof typeof sources, string>
const base = 'informe=cobradas&desde=2026-10-01&hasta=2026-10-31'
const xlsxImport = '@/lib/finanzas/paid-invoices-xlsx'
const xlsxContentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
// Bytes deliberadamente sintéticos, no un workbook real ni una prueba de rendimiento.
const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x80, 0x0d, 0x0a, 0x42])
const transactionOptions = { isolationLevel: 'RepeatableRead', maxWait: 10_000, timeout: 60_000 }

class MockNextResponse extends Response {
  static json(value: unknown, init?: ResponseInit): MockNextResponse {
    const headers = new Headers(init?.headers)
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    return new MockNextResponse(JSON.stringify(value), { ...init, headers })
  }
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
function paid(invoiceId: string, cents = 100, cliente: string | null = 'Draxton'): InvoiceSettlement {
  return {
    invoiceId, cliente, numFactura: `F-${invoiceId}`, fechaISO: '2026-10-31',
    fechaVencimientoISO: null, facturaISPId: null, targetCents: cents,
    paidDocumentaryCents: cents, remainingCents: 0, cashCents: null,
    attributableCashDifferenceCents: null, paymentSources: ['B4_REMESA'],
    paymentState: 'COBRADA_CALCULADA', reasons: [],
  }
}
function fixture(): BankInvoicingResult {
  const invoices = [paid('a'), paid('b', -5), paid('c', 500, 'Draxton filial'), paid('null', 7, null)]
  return {
    invoices, summary: summarizeBankInvoicing(invoices, 999),
    bankCoverage: { status: 'PARTIAL', asOf: null, activeAccountCount: 2, accountsWithKnownCutoff: 1 },
    calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1',
  }
}
interface Options {
  denied?: 401 | 403
  actorId?: string
  active?: boolean
  failure?: 'before' | 'inside' | 'population-guard' | 'population' | 'evidence' | 'xlsx'
  evidence?: PaidInvoiceCollectionEvidence[]
}
interface Call { call: string; args: unknown[] }

function harness(version: keyof typeof sources, options: Options = {}) {
  const calls: Call[] = []
  const imports: string[] = []
  const timeline: string[] = []
  const record = (call: string, ...args: unknown[]) => {
    calls.push({ call, args: plain(args) })
    timeline.push(call)
  }
  const population = fixture()
  const evidence = options.evidence ?? []
  const session = { user: { id: options.actorId ?? '7', userType: 'admin', role: 'ADMIN' } }
  const authOptions = { synthetic: true }
  const legacyRows = population.invoices.map(invoice => ({
    id: invoice.invoiceId, cliente: invoice.cliente, numFactura: invoice.numFactura,
    fecha: '2026-10-31T00:00:00.000Z', serie: 'DRAX', estado: 'EMITIDA',
    total: String(invoice.targetCents! / 100), importeCobrado: '0', concepto: 'Sintético',
  }))
  let insideCalls = 0
  let reportMode = false
  const tx = {
    $executeRawUnsafe: async (sql: string, ...args: unknown[]) => {
      record('execute', sql, args)
      assert.equal(sql, 'SET TRANSACTION READ ONLY')
      assert.deepEqual(args, [])
      assert.equal(calls.at(-2)?.call, 'transaction')
      return 0
    },
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
      record('query', sql, args)
      assert.equal(sql, 'SELECT mock_read LIMIT 1')
      assert.deepEqual(args, [])
      return []
    },
    usuarioAdmin: { findUnique: async (query: unknown) => {
      record('actor', query)
      assert.deepEqual(plain(query), { where: { id: Number(options.actorId ?? '7') }, select: { activo: true } })
      return { activo: options.active !== false }
    } },
    facturaEmitida: { findMany: async (query: unknown) => {
      record('legacy-rows', query)
      assert.equal(reportMode, false, 'El informe no debe acceder al delegate histórico')
      return legacyRows
    } },
  }
  const prisma = {
    $transaction: async (callback: (database: typeof tx) => Promise<unknown>, settings: unknown) => {
      record('transaction', settings)
      assert.deepEqual(plain(settings), transactionOptions)
      try {
        const result = await callback(tx)
        record('commit')
        return result
      } catch (error) {
        record('rollback')
        throw error
      }
    },
  }
  const modules: Record<string, unknown> = {
    '@/lib/finanzas/isp-production-diagnostic-http': { handleIspProductionDiagnostic: async () => { record('diagnostic'); return MockNextResponse.json({ diagnostic: 'unchanged' }, { status: 503 }) } },
    'next/server': { NextResponse: MockNextResponse },
    'next-auth': { getServerSession: async (received: unknown) => {
      assert.equal(received, authOptions)
      record('session', received)
      return session
    } },
    '@/lib/auth': { authOptions },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/isp-origen-policy': { isIspMirror: () => { throw new Error('LEGACY_FORBIDDEN') } },
    '@/lib/api-admin-area-read': {
      checkAdminAreaRead: async (area: string, roles: unknown, existing: unknown) => {
        record('acl', area, roles, existing)
        assert.equal(area, 'admin.finanzas.facturas_emitidas')
        assert.deepEqual(plain(roles), [])
        assert.equal(existing, session)
        return options.denied ? MockNextResponse.json({ error: 'Acceso denegado' }, { status: options.denied }) : null
      },
      checkAdminAreaWrite: () => { throw new Error('WRITE_FORBIDDEN') },
    },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async (database?: unknown) => {
      if (database === undefined) {
        record('runtime-before')
        if (options.failure === 'before') throw new Error('postgres://secret-host/token')
      } else {
        assert.equal(database, tx)
        insideCalls++
        record(insideCalls === 1 ? 'runtime-inside' : 'runtime-population', { sameTransaction: database === tx })
        if (options.failure === 'inside' || options.failure === 'population-guard' && insideCalls === 2) {
          throw new Error('STAGING_ISOLATION_REQUIRED secret-url')
        }
      }
    } },
    '@/lib/finanzas/bank-invoicing-db': { readBankInvoicingPopulation: async (database: B7ReadDatabase, readerOptions: B7ReaderOptions) => {
      record('population', { enabled: readerOptions.enabled, databaseKeys: Object.keys(database) })
      assert.equal(readerOptions.enabled, true)
      if (reportMode) assert.deepEqual(Object.keys(database), ['$queryRawUnsafe'])
      else assert.equal(database, tx)
      assert.equal(typeof readerOptions.assertIsolatedStaging, 'function')
      await readerOptions.assertIsolatedStaging()
      if (options.failure === 'population') throw new Error('postgres://user:password@host secret')
      await database.$queryRawUnsafe<unknown[]>('SELECT mock_read LIMIT 1')
      return population
    } },
    '@/lib/finanzas/bank-invoicing-core': { summarizeBankInvoicing },
    '@/lib/finanzas/paid-invoices-report': {
      buildPaidInvoicesReport: (...args: Parameters<typeof reportModule.buildPaidInvoicesReport>) => {
        record('report', ...args)
        return reportModule.buildPaidInvoicesReport(...args)
      },
    },
    '@/lib/finanzas/paid-invoices-http': {
      ...httpModule,
      parsePaidInvoicesHttpQuery: (params: URLSearchParams) => {
        record('parse', [...params.entries()])
        return httpModule.parsePaidInvoicesHttpQuery(params)
      },
      paidInvoicesJsonResponse: (...args: Parameters<typeof httpModule.paidInvoicesJsonResponse>) => {
        record('json', ...args)
        return httpModule.paidInvoicesJsonResponse(...args)
      },
    },
    [xlsxImport]: {
      writePaidInvoicesXlsx: (report: reportModule.PaidInvoicesReport) => {
        record('xlsx-write', report)
        if (options.failure === 'xlsx') throw new Error('secret-xlsx')
        return Buffer.from(xlsxBytes)
      },
      paidInvoicesXlsxFilename: (report: reportModule.PaidInvoicesReport) => {
        record('xlsx-filename', report)
        return `facturas-cobradas-${report.filters.fechaEmisionDesdeISO}-${report.filters.fechaEmisionHastaISO}.xlsx`
      },
      PAID_INVOICES_XLSX_CONTENT_TYPE: xlsxContentType,
    },
    '@/lib/finanzas/paid-invoices-collection-db': { readPaidInvoiceCollectionEvidence: async (database: B7ReadDatabase) => {
      record('evidence', { databaseKeys: Object.keys(database) })
      assert.deepEqual(Object.keys(database), ['$queryRawUnsafe'])
      if (options.failure === 'evidence') throw new Error('secret-source-error')
      return evidence
    } },
  }
  const exports: { GET?: (request: { url: string }) => Promise<Response> } = {}
  vm.runInNewContext(compiled[version], {
    exports,
    require: (name: string) => {
      imports.push(name)
      timeline.push(`import:${name}`)
      if (!Object.hasOwn(modules, name)) throw new Error(`IMPORT_FORBIDDEN ${name}`)
      return modules[name]
    },
    URL, URLSearchParams, Uint8Array, Error, Number,
    console: { error: (...args: unknown[]) => record('log', ...args) },
    fetch: () => { throw new Error('NETWORK_FORBIDDEN') },
  }, { filename: `${version}:${routePath}`, timeout: 10_000 })
  assert.equal(typeof exports.GET, 'function')
  const GET = exports.GET!
  return {
    calls, imports, timeline, population, evidence,
    get: (query: string) => {
      reportMode = new URLSearchParams(query).has('informe')
      return GET({ url: `https://local.invalid/api/admin/finanzas/facturas-emitidas?${query}` })
    },
  }
}

async function snapshot(response: Response) {
  return {
    status: response.status, statusText: response.statusText,
    headers: [...response.headers.entries()], bytes: Buffer.from(await response.arrayBuffer()),
  }
}
async function compare(query: string, options: Options = {}, status = 200, candidateXlsxImports = 0) {
  const original = harness('baseline', options)
  const candidate = harness('candidate', options)
  assert.equal(original.imports.filter(name => name === xlsxImport).length, 1, 'Baseline: import eager al evaluar módulo')
  assert.equal(candidate.imports.filter(name => name === xlsxImport).length, 0, 'Candidato: no import XLSX al evaluar módulo')
  const before = await snapshot(await original.get(query))
  const after = await snapshot(await candidate.get(query))
  assert.deepEqual(after, before, 'Status, payload COMPLETO/bytes y TODAS las cabeceras deben coincidir')
  assert.equal(after.status, status)
  assert.equal(new Headers(after.headers).get('cache-control'), 'private, no-store')
  assert.deepEqual(candidate.calls, original.calls, 'SQL+args, opciones, guardas y entradas del informe sin cambios')
  assert.deepEqual(candidate.imports.filter(name => name !== xlsxImport), original.imports.filter(name => name !== xlsxImport))
  assert.equal(original.imports.filter(name => name === xlsxImport).length, 1)
  assert.equal(candidate.imports.filter(name => name === xlsxImport).length, candidateXlsxImports)
  assert(original.timeline.indexOf(`import:${xlsxImport}`) < original.timeline.indexOf('session'))
  if (candidateXlsxImports) {
    const index = candidate.timeline.indexOf(`import:${xlsxImport}`)
    for (const event of ['session', 'acl', 'transaction', 'actor', 'commit']) {
      assert(candidate.timeline.indexOf(event) >= 0 && candidate.timeline.indexOf(event) < index, `Import XLSX después de ${event}`)
    }
    assert.equal(candidate.timeline[index - 1], 'commit', 'Import dinámico sólo después de finalizar el snapshot autorizado')
    assert.equal(candidate.timeline[index + 1], 'xlsx-write')
  }
  return { original, candidate, response: after, json: () => JSON.parse(after.bytes.toString('utf8')) }
}
const callNames = (h: ReturnType<typeof harness>) => h.calls.map(entry => entry.call)
const reportSuccessCalls = ['session', 'acl', 'parse', 'runtime-before', 'transaction', 'execute',
  'runtime-inside', 'actor', 'population', 'runtime-population', 'query', 'evidence', 'report', 'commit']

test('M2: GET JSON histórico completo mantiene payload, SQL+args, transacción y guardas; XLSX eager 1 → 0', async () => {
  const result = await compare('page=2&limit=1&cliente=Draxton&serie=DRAX&desde=2026-10-01&hasta=2026-10-31')
  assert.deepEqual(callNames(result.candidate), ['session', 'acl', 'runtime-before', 'transaction', 'actor', 'population', 'query', 'legacy-rows', 'commit'])
  assert.equal(result.json().total, 4)
  assert.equal(result.json().facturas.length, 1)
  assert.equal(result.json().facturas[0].id, 'b')
  assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'transaction')?.args, [transactionOptions])
  assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'query')?.args, ['SELECT mock_read LIMIT 1', []])
  assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'legacy-rows')?.args, [{
    where: { cliente: { contains: 'Draxton', mode: 'insensitive' }, serie: 'DRAX',
      fecha: { gte: '2026-10-01T00:00:00.000Z', lt: '2026-11-01T00:00:00.000Z' } }, orderBy: { fecha: 'desc' },
  }])
})

test('M2: informe JSON completo, filtros y página sin import XLSX', async () => {
  for (const query of [base, `${base}&formato=json&cliente=Draxton&page=2&limit=1`]) {
    const result = await compare(query)
    assert.deepEqual(callNames(result.candidate), [...reportSuccessCalls, 'json'])
    const parsed = httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(query))
    const expectedReport = reportModule.buildPaidInvoicesReport(result.candidate.population, parsed.filters, [])
    assert.deepEqual(result.json(), plain(httpModule.paidInvoicesJsonResponse(expectedReport, result.candidate.population, parsed)))
    assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'execute')?.args, ['SET TRANSACTION READ ONLY', []])
    assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'transaction')?.args, [transactionOptions])
  }
})

test('M2: XLSX mock tiene EXACTAMENTE los mismos bytes/cabeceras; import 1 tras ACL y commit', async () => {
  const query = `${base}&cliente=Draxton&page=2&limit=1&formato=xlsx`
  const result = await compare(query, {}, 200, 1)
  assert.deepEqual(result.response.bytes, xlsxBytes)
  assert.deepEqual(result.response.headers, [
    ['cache-control', 'private, no-store'],
    ['content-disposition', 'attachment; filename="facturas-cobradas-2026-10-01-2026-10-31.xlsx"'],
    ['content-type', xlsxContentType],
  ])
  assert.deepEqual(callNames(result.candidate), [...reportSuccessCalls, 'xlsx-write', 'xlsx-filename'])
  const parsed = httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(query))
  const expected = plain(reportModule.buildPaidInvoicesReport(result.candidate.population, parsed.filters, []))
  assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'xlsx-write')?.args, [expected])
  assert.deepEqual(result.candidate.calls.find(entry => entry.call === 'xlsx-filename')?.args, [expected])
  assert.equal(expected.items.length, 2, 'Exportación completa, no la página de una factura')
})

test('M2: denied 401/403 prevalece sobre parser, runtime y XLSX; cero imports candidato', async () => {
  for (const denied of [401, 403] as const) {
    for (const query of ['', 'informe=secret&unknown=secret&formato=xlsx', `${base}&formato=xlsx`]) {
      const result = await compare(query, { denied }, denied)
      assert.deepEqual(result.json(), { error: 'Acceso denegado' })
      assert.deepEqual(callNames(result.candidate), ['session', 'acl'])
    }
  }
})

test('M2: invalid 400 y actor inválido 403 no importan XLSX ni abren transacción', async () => {
  for (const query of ['informe=', `${base}&formato=csv`, `${base}&q=secret&formato=xlsx`,
    `${base}&desde=2026-10-01&formato=xlsx`, `${base}&limit=0&formato=xlsx`,
    'informe=cobradas&desde=2026-02-29&hasta=2026-10-31&formato=xlsx']) {
    const result = await compare(query, {}, 400)
    assert.deepEqual(result.json(), { error: 'Parámetros del informe no válidos.' })
    assert.deepEqual(callNames(result.candidate), ['session', 'acl', 'parse'])
  }
  for (const actorId of ['', '0', '-1', '1.5', 'NaN', '9007199254740992']) {
    const result = await compare(`${base}&formato=xlsx`, { actorId }, 403)
    assert.deepEqual(result.json(), { error: 'Usuario no activo.' })
    assert.deepEqual(callNames(result.candidate), ['session', 'acl', 'parse'])
  }
})

test('M2: actor inactivo 403 conserva snapshot/guardas y no importa XLSX', async () => {
  for (const query of ['', base, `${base}&formato=xlsx`]) {
    const result = await compare(query, { active: false }, 403)
    assert.deepEqual(result.json(), { error: 'Usuario no activo.' })
    const expected = query ? ['session', 'acl', 'parse', 'runtime-before', 'transaction', 'execute', 'runtime-inside', 'actor', 'rollback']
      : ['session', 'acl', 'runtime-before', 'transaction', 'actor', 'rollback']
    assert.deepEqual(callNames(result.candidate), expected)
  }
})

test('M2: errores 500 completos y privados, SQL/guardas equivalentes, sin import XLSX antes del éxito', async () => {
  for (const failure of ['before', 'inside', 'population-guard', 'population', 'evidence'] as const) {
    for (const formato of ['json', 'xlsx']) {
      const result = await compare(`${base}&formato=${formato}`, { failure }, 500)
      assert.deepEqual(result.json(), { error: 'No se pudo generar el informe de facturas cobradas.' })
      assert.doesNotMatch(result.response.bytes.toString('utf8'), /secret|postgres|STAGING|password|host|token/)
      assert(!callNames(result.candidate).includes('commit'))
      assert(!callNames(result.candidate).includes('xlsx-write'))
      assert(!callNames(result.candidate).includes('legacy-rows'))
      if (failure === 'before') assert(!callNames(result.candidate).includes('transaction'))
      else assert.equal(callNames(result.candidate).at(-1), 'rollback')
    }
  }
  const historical = await compare('', { failure: 'before' }, 500)
  assert.deepEqual(historical.json(), { error: 'No se pudo comprobar la facturación desde el banco. Los importes desconocidos no se sustituyen por cero.' })
  assert.deepEqual(callNames(historical.candidate), ['session', 'acl', 'runtime-before', 'log'])
  const writer = await compare(`${base}&formato=xlsx`, { failure: 'xlsx' }, 500, 1)
  assert.deepEqual(writer.json(), { error: 'No se pudo generar el informe de facturas cobradas.' })
  assert.deepEqual(callNames(writer.candidate), [...reportSuccessCalls, 'xlsx-write'])
})

test('M2: evidencia completa idéntica en JSON y entrada del XLSX mock, sin alterar fuentes/guardas', async () => {
  const evidence: PaidInvoiceCollectionEvidence[] = [{
    invoiceId: 'a', ispPaid: true, returned: false, remittancePaid: true,
    paymentDateISO: '2026-11-02', remittanceId: 'remesa-explicita',
    contractReferences: ['PC25-00599'], series: 'DRAX', concept: 'Guardias', draxton: true,
  }]
  const json = await compare(`${base}&grupo=DRAXTON&formato=json`, { evidence })
  const xlsx = await compare(`${base}&grupo=DRAXTON&formato=xlsx`, { evidence }, 200, 1)
  const parsed = httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(`${base}&grupo=DRAXTON`))
  const expected = reportModule.buildPaidInvoicesReport(json.candidate.population, parsed.filters, evidence)
  assert.deepEqual(json.json(), plain(httpModule.paidInvoicesJsonResponse(expected, json.candidate.population, parsed)))
  assert.deepEqual(xlsx.candidate.calls.find(entry => entry.call === 'xlsx-write')?.args, [plain(expected)])
  assert.equal(json.json().total, 1)
  assert.deepEqual(json.json().items[0].paymentSources, ['B4_REMESA', 'ISP', 'REMESA'])
  assert.deepEqual(callNames(json.candidate), [...reportSuccessCalls, 'json'])
})

test('M2 Main: diagnóstico ISP existente se delega sin abrir lectores financieros ni XLSX', async () => {
  const original=harness('baseline'), candidate=harness('candidate');
  const before=await snapshot(await original.get('diagnostico=1'));
  const after=await snapshot(await candidate.get('diagnostico=1'));
  assert.deepEqual(after,before);
  assert.deepEqual(callNames(candidate),['diagnostic']);
  assert.equal(candidate.imports.filter(name=>name===xlsxImport).length,0);
})
