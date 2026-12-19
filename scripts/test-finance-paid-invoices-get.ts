import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { summarizeBankInvoicing } from '../lib/finanzas/bank-invoicing-core'
import type { BankInvoicingResult, InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import type { B7ReadDatabase, B7ReaderOptions } from '../lib/finanzas/bank-invoicing-db'
import type { PaidInvoiceCollectionEvidence } from '../lib/finanzas/paid-invoices-collection-db'
import * as reportModule from '../lib/finanzas/paid-invoices-report'
import * as httpModule from '../lib/finanzas/paid-invoices-http'
import * as xlsxModule from '../lib/finanzas/paid-invoices-xlsx'
import * as XLSX from 'xlsx'

// Adaptado del arnés VM existente scripts/test-conciliar-action-response.ts.
const path = resolve(__dirname, '../app/api/admin/finanzas/facturas-emitidas/route.ts')
const source = readFileSync(path, 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText
const base = 'informe=cobradas&desde=2026-10-01&hasta=2026-10-31'

class MockNextResponse extends Response {
  static json(value: unknown, init?: ResponseInit): MockNextResponse {
    return new MockNextResponse(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  }
}

function paid(invoiceId: string, cents = 100, cliente: string | null = 'Draxton'): InvoiceSettlement {
  return { invoiceId, cliente, numFactura: `F-${invoiceId}`, fechaISO: '2026-10-31', fechaVencimientoISO: null, facturaISPId: null,
    targetCents: cents, paidDocumentaryCents: cents, remainingCents: 0, cashCents: null, attributableCashDifferenceCents: null,
    paymentSources: ['B4_REMESA'], paymentState: 'COBRADA_CALCULADA', reasons: [] }
}
function fixture(): BankInvoicingResult {
  const invoices = [paid('a'), paid('b', -5), paid('c', 500, 'Draxton filial'), paid('null', 7, null)]
  return { invoices, summary: summarizeBankInvoicing(invoices, 999),
    bankCoverage: { status: 'PARTIAL', asOf: null, activeAccountCount: 2, accountsWithKnownCutoff: 1 },
    calculationBasis: 'B4_ACTIVE_APLICADA_NO_REVERTIDA_JUSTIFICADO_DOCUMENTO__B6_EXPLICITA__RECIBO_REMESA_B7_V1' }
}
interface Options {
  denied?: 401 | 403
  actorId?: string
  active?: boolean
  runtimeFailure?: 'before' | 'inside' | 'population'
  populationFailure?: boolean
  population?: BankInvoicingResult
  evidence?: PaidInvoiceCollectionEvidence[]
  evidenceFailure?: boolean
}
function harness(options: Options = {}) {
  const events: string[] = []
  const population = options.population ?? fixture()
  let runtimeInsideCalls = 0
  const tx = {
    $executeRawUnsafe: async (sql: string) => {
      assert.equal(sql, 'SET TRANSACTION READ ONLY', 'Ninguna escritura SQL permitida')
      assert.equal(events.at(-1), 'transaction')
      events.push('read-only'); return 0
    },
    $queryRawUnsafe: async (sql: string) => {
      assert.equal(sql, 'SELECT mock_read LIMIT 1'); events.push('source'); return []
    },
    usuarioAdmin: { findUnique: async (query: unknown) => {
      assert.equal(JSON.stringify(query), JSON.stringify({ where: { id: Number(options.actorId ?? '7') }, select: { activo: true } }))
      events.push('actor'); return options.active === false ? null : { activo: true }
    } },
  }
  const prisma = {
    $transaction: async (callback: (database: typeof tx) => Promise<unknown>, settings: unknown) => {
      assert.equal(JSON.stringify(settings), JSON.stringify({ isolationLevel: 'RepeatableRead', maxWait: 10_000, timeout: 60_000 }))
      events.push('transaction'); const result = await callback(tx); events.push('commit-read-only'); return result
    },
  }
  const session = { user: { id: options.actorId ?? '7', userType: 'admin', role: 'ADMIN' } }
  const imports: Record<string, unknown> = {
    '@/lib/finanzas/isp-production-diagnostic-http': { handleIspProductionDiagnostic: () => { throw new Error('DIAGNOSTIC_NOT_REQUESTED') } },
    'next/server': { NextResponse: MockNextResponse },
    'next-auth': { getServerSession: async () => { events.push('session'); return session } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/isp-origen-policy': { isIspMirror: () => { throw new Error('LEGACY_FORBIDDEN') } },
    '@/lib/api-admin-area-read': {
      checkAdminAreaRead: async (area: string, roles: unknown, existing: unknown) => {
        assert.equal(area, 'admin.finanzas.facturas_emitidas'); assert.equal(JSON.stringify(roles), '[]'); assert.equal(existing, session)
        events.push('acl')
        return options.denied ? MockNextResponse.json({ error: 'Acceso denegado' }, { status: options.denied }) : null
      },
      checkAdminAreaWrite: () => { throw new Error('WRITE_FORBIDDEN') },
    },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async (database?: unknown) => {
      if (database === undefined) {
        events.push('runtime-before')
        if (options.runtimeFailure === 'before') throw new Error('postgres://secret-host/token')
      } else {
        assert.equal(database, tx); runtimeInsideCalls++
        events.push(runtimeInsideCalls === 1 ? 'runtime-inside' : 'runtime-population')
        if (options.runtimeFailure === 'inside' || options.runtimeFailure === 'population' && runtimeInsideCalls === 2) throw new Error('STAGING_ISOLATION_REQUIRED secret-url')
      }
    } },
    '@/lib/finanzas/bank-invoicing-db': { readBankInvoicingPopulation: async (database: B7ReadDatabase, readerOptions: B7ReaderOptions) => {
      assert.equal(readerOptions.enabled, true)
      assert.equal(Object.keys(database).join(), '$queryRawUnsafe')
      events.push('population'); await readerOptions.assertIsolatedStaging()
      if (options.populationFailure) throw new Error('raw body postgres://user:password@host secret')
      await database.$queryRawUnsafe<unknown[]>('SELECT mock_read LIMIT 1')
      return population
    } },
    '@/lib/finanzas/bank-invoicing-core': { summarizeBankInvoicing },
    '@/lib/finanzas/paid-invoices-report': reportModule,
    '@/lib/finanzas/paid-invoices-http': httpModule,
    '@/lib/finanzas/paid-invoices-xlsx': xlsxModule,
    '@/lib/finanzas/paid-invoices-collection-db': { readPaidInvoiceCollectionEvidence: async (database: B7ReadDatabase) => {
      assert.equal(Object.keys(database).join(), '$queryRawUnsafe')
      events.push('collections')
      if (options.evidenceFailure) throw new Error('secret-source-error')
      return options.evidence ?? []
    } },
  }
  const exports: { GET?: (request: { url: string }) => Promise<Response> } = {}
  vm.runInNewContext(compiled, {
    exports, require: (name: string) => {
      if (!(name in imports)) throw new Error(`IMPORT_FORBIDDEN ${name}`)
      return imports[name]
    },
    URL, URLSearchParams, Uint8Array, Error, Number,
    console: { error: () => events.push('generic-log') },
    fetch: () => { throw new Error('NETWORK_FORBIDDEN') },
  }, { filename: path, timeout: 10_000 })
  if (typeof exports.GET !== 'function') throw new Error('Missing real GET')
  const GET = exports.GET
  return { events, population, get: (query = base) => GET({ url: `https://local.invalid/api/admin/finanzas/facturas-emitidas?${query}` }) }
}
function privateResponse(response: Response, status: number) {
  assert.equal(response.status, status)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
}

test('GET: ACL 401 y 403 antes de parser, runtime, snapshot o fuentes', async () => {
  for (const denied of [401, 403] as const) {
    const h = harness({ denied })
    privateResponse(await h.get('informe=secret&unknown=secret'), denied)
    assert.deepEqual(h.events, ['session', 'acl'])
  }
})

test('GET: parámetros inválidos 400 sin consultar runtime ni fuentes', async () => {
  for (const query of ['informe=', 'informe=pendientes', `${base}&desde=2026-10-01`, `${base}&q=secret`, `${base}&limit=0`, `${base}&cliente=A&cliente=B`, 'informe=cobradas&desde=2026-02-29&hasta=2026-10-31']) {
    const h = harness(); const response = await h.get(query)
    privateResponse(response, 400); assert.deepEqual(h.events, ['session', 'acl'])
    assert.doesNotMatch(await response.text(), /secret/)
  }
})

test('GET: actor ID entero positivo antes de runtime; actor inactivo 403 sin fuentes', async () => {
  for (const actorId of ['', '0', '-1', '1.5', 'NaN', '9007199254740992']) {
    const h = harness({ actorId }); privateResponse(await h.get(), 403)
    assert.deepEqual(h.events, ['session', 'acl'])
  }
  const h = harness({ active: false }); privateResponse(await h.get(), 403)
  assert.deepEqual(h.events, ['session', 'acl', 'runtime-before', 'transaction', 'read-only', 'runtime-inside', 'actor'])
})

test('GET: runtime staging rechazado fuera o dentro del snapshot nunca cae a legacy', async () => {
  for (const runtimeFailure of ['before', 'inside', 'population'] as const) {
    const h = harness({ runtimeFailure }); const response = await h.get()
    privateResponse(response, 500)
    assert.doesNotMatch(await response.text(), /secret|postgres|STAGING|password|host|token/)
    assert(!h.events.includes('source')); assert(!h.events.includes('commit-read-only'))
    if (runtimeFailure === 'before') assert(!h.events.includes('transaction'))
  }
})

test('GET: orden ACL → runtime → read only → runtime tx → actor vivo → B7 guardado', async () => {
  const h = harness(); const response = await h.get(`${base}&cliente=Draxton&page=2&limit=1`)
  privateResponse(response, 200)
  assert.deepEqual(h.events, ['session', 'acl', 'runtime-before', 'transaction', 'read-only', 'runtime-inside', 'actor', 'population', 'runtime-population', 'source', 'collections', 'commit-read-only'])
  const expectedReport = reportModule.buildPaidInvoicesReport(h.population, { fechaEmisionDesdeISO: '2026-10-01', fechaEmisionHastaISO: '2026-10-31', cliente: 'Draxton' }, [])
  const expected = httpModule.paidInvoicesJsonResponse(expectedReport, h.population, httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(`${base}&cliente=Draxton&page=2&limit=1`)))
  assert.deepEqual(await response.json(), expected)
  assert.equal(expected.summary.facturado.cents, 95); assert.equal(expected.total, 2); assert.equal(expected.items[0].targetCents, -5)
})

test('GET: XLSX attachment fijo, export completo equivalente a JSON summary, no página', async () => {
  const h = harness(); const response = await h.get(`${base}&cliente=Draxton&page=2&limit=1&formato=xlsx`)
  privateResponse(response, 200)
  assert.equal(response.headers.get('content-type'), xlsxModule.PAID_INVOICES_XLSX_CONTENT_TYPE)
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="facturas-cobradas-2026-10-01-2026-10-31.xlsx"')
  assert.doesNotMatch(response.headers.get('content-disposition')!, /Draxton/)
  const workbook = XLSX.read(Buffer.from(await response.arrayBuffer()), { type: 'buffer', cellNF: true })
  assert.equal(workbook.Sheets['Facturas cobradas']['!ref'], 'A1:P3')
  assert.equal(workbook.Sheets['Facturas cobradas'].A2.v, 'F-a'); assert.equal(workbook.Sheets['Facturas cobradas'].A3.v, 'F-b')
  assert.equal(workbook.Sheets.Resumen.B2.v, 0.95); assert.equal(workbook.Sheets.Resumen.B6.v, 'Sin dato')
})

test('GET: cliente literal sin heurísticas y null no es un cliente especial', async () => {
  for (const cliente of ['draxton', ' Draxton ', 'Verdura', 'null', '']) {
    const h = harness(); const response = await h.get(`${base}&cliente=${encodeURIComponent(cliente)}`)
    privateResponse(response, 200)
    const expectedReport = reportModule.buildPaidInvoicesReport(h.population, { fechaEmisionDesdeISO: '2026-10-01', fechaEmisionHastaISO: '2026-10-31', cliente }, [])
    assert.deepEqual(await response.json(), httpModule.paidInvoicesJsonResponse(expectedReport, h.population, httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(`${base}&cliente=${encodeURIComponent(cliente)}`))))
  }
})

test('GET: errores de fuentes son 500 genérico privado para JSON y XLSX', async () => {
  for (const formato of ['json', 'xlsx']) {
    const h = harness({ populationFailure: true }); const response = await h.get(`${base}&formato=${formato}`)
    privateResponse(response, 500)
    assert.deepEqual(await response.json(), { error: 'No se pudo generar el informe de facturas cobradas.' })
    assert(!h.events.includes('source')); assert(!h.events.includes('commit-read-only'))
  }
})

test('GET: overflow agregado, null y fechas emisión inclusivas equivalentes JSON/XLSX', async () => {
  const population = fixture()
  population.invoices = [paid('max-a', Number.MAX_SAFE_INTEGER), paid('max-b', Number.MAX_SAFE_INTEGER),
    { ...paid('before'), fechaISO: '2026-09-30' }, { ...paid('first'), fechaISO: '2026-10-01' },
    { ...paid('after'), fechaISO: '2026-11-01' }]
  const report = reportModule.buildPaidInvoicesReport(population, httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(base)).filters, [])
  const jsonHarness = harness({ population }); const response = await jsonHarness.get(`${base}&limit=1`)
  privateResponse(response, 200)
  assert.deepEqual(await response.json(), httpModule.paidInvoicesJsonResponse(report, population, httpModule.parsePaidInvoicesHttpQuery(new URLSearchParams(`${base}&limit=1`))))
  assert.equal(report.summary.facturado.cents, null); assert.equal(report.items.length, 3)
  const xlsxHarness = harness({ population }); const xlsx = await xlsxHarness.get(`${base}&limit=1&formato=xlsx`)
  privateResponse(xlsx, 200)
  const workbook = XLSX.read(Buffer.from(await xlsx.arrayBuffer()), { type: 'buffer' })
  assert.equal(workbook.Sheets['Facturas cobradas']['!ref'], 'A1:P4')
  assert.equal(workbook.Sheets['Facturas cobradas'].D2.v, '90071992547409.91')
  assert.equal(workbook.Sheets.Resumen.B2.v, 'Sin dato')
})

test('GET: rama histórica y POST/PUT byte-identical respecto al HEAD acordado', () => {
  const original = spawnSync('git', ['show', '7b621c3527f6b9a10e7d47ff9c54e08cf6433a23:app/api/admin/finanzas/facturas-emitidas/route.ts'], { encoding: 'utf8' })
  assert.equal(original.status, 0)
  assert.equal(source.slice(source.indexOf('    const pageRaw =')), original.stdout.slice(original.stdout.indexOf('    const pageRaw =')))
  const newBranch = source.slice(source.indexOf('async function paidInvoicesGet'), source.indexOf('// GET - Listar'))
  assert.doesNotMatch(newBranch, /\bany\b|\bas\b|facturaEmitida\.|fechaCobro|salario|comision|contains|insensitive/)
  assert.match(newBranch, /assertIsolatedStaging: \(\) => assertFinanceRuntimeReady\(tx\)/)
  assert.match(source, /if \(searchParams\.has\('informe'\)\) return paidInvoicesGet/)
})

test('GET: remesa histórica e ISP se consultan dentro del mismo snapshot y no suman dos veces', async () => {
  const input = fixture()
  input.invoices = [{ ...paid('recovered'), paymentState: 'PENDIENTE_COBRO', paidDocumentaryCents: 0, remainingCents: 100, paymentSources: [] }]
  const evidence: PaidInvoiceCollectionEvidence[] = [{ invoiceId: 'recovered', ispPaid: true, returned: false,
    remittancePaid: true, paymentDateISO: '2026-11-02', remittanceId: 'remesa-explicita', contractReferences: ['PC25-00599'], series: 'DRAX', concept: 'Guardias', draxton: true }]
  const h = harness({ population: input, evidence })
  const response = await h.get(`${base}&grupo=DRAXTON`)
  privateResponse(response, 200)
  const json = await response.json()
  assert.equal(json.total, 1); assert.equal(json.summary.facturado.cents, 100)
  assert.equal(json.items[0].remainingCents, 0)
  assert(json.items[0].paymentSources.includes('REMESA')); assert(json.items[0].paymentSources.includes('ISP'))
  assert(h.events.indexOf('collections') > h.events.indexOf('source'))
  assert(h.events.indexOf('collections') < h.events.indexOf('commit-read-only'))
})

test('GET: devolución prevalece sobre cobrada ISP y el fallo de fuentes nunca devuelve un informe parcial', async () => {
  const evidence: PaidInvoiceCollectionEvidence[] = [{ invoiceId: 'a', ispPaid: true, returned: true,
    remittancePaid: true, paymentDateISO: null, remittanceId: 'r', contractReferences: [], series: 'DRAX', concept: null }]
  const h = harness({ evidence }); const response = await h.get(base)
  privateResponse(response, 200)
  const json = await response.json()
  assert(!json.items.some((item: { invoiceId: string }) => item.invoiceId === 'a'))
  assert.equal(json.excluded.returned, 1)
  for (const formato of ['json', 'xlsx']) {
    const failed = harness({ evidenceFailure: true }); const error = await failed.get(`${base}&formato=${formato}`)
    privateResponse(error, 500); assert.doesNotMatch(await error.text(), /secret-source/)
    assert(!failed.events.includes('commit-read-only'))
  }
})
