import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

// Synthetic functional equivalence only: no real runtime/auth, Prisma, Graph,
// crypto, network, Git, SQL connection, Stage engine, or financial publication.
// Candidate: the WHOLE actual module, evaluated with a closed require table.
// Baseline: the supplied ba477695cfab985a9e171e57f59e4dd031f99cca matrix literal
// (lib/rentabilidad/invoice-native-store.ts:135–155), with its original read glue.
// No Git command is needed, including when this test runs.
const sourcePath = resolve(__dirname, '../lib/rentabilidad/invoice-native-store.ts')
const providerKeys = Object.freeze([
  'GOOGLE_WORKSPACE', 'CLOUD_101', 'ACENS', 'DACAST', 'TELEFONICA', 'MOVISTAR',
  'XFERA', 'YOIGO', 'AIRE', 'WILDIX', 'STARLINK', 'NOMINALIA', 'SHEETGO', 'ZOOM',
  'COGENT', 'TEMPLUS', 'XOC', 'RIPE', 'DE_CIX', 'VAN',
] as const)
type ProviderKey = typeof providerKeys[number]
const providerLabels: Record<ProviderKey, string> = {
  GOOGLE_WORKSPACE: 'Google Workspace', CLOUD_101: 'Cloud 101', ACENS: 'Acens',
  DACAST: 'Dacast', TELEFONICA: 'Telefónica', MOVISTAR: 'Movistar', XFERA: 'Xfera',
  YOIGO: 'Yoigo', AIRE: 'Aire', WILDIX: 'Wildix', STARLINK: 'Starlink',
  NOMINALIA: 'Nominalia', SHEETGO: 'Sheetgo', ZOOM: 'Zoom', COGENT: 'Cogent',
  TEMPLUS: 'Templus', XOC: 'XOC', RIPE: 'RIPE', DE_CIX: 'DE-CIX', VAN: 'Furgoneta',
}
const schema = 'rentabilidad-invoice-intake-v1'
const transactionOptions = { isolationLevel: 'RepeatableRead', timeout: 15000 }
const accessSql = 'SELECT synthetic_invoice_access LIMIT 1'
const periodsSql = `SELECT p.provider_key,p.service_month,p.version,p.invoice_id,f.num_factura AS number,f.fecha::date::text AS date,r.id::text AS receipt_id,
    coalesce(a.graph_web_url,r.authenticated_web_url) AS web_url,a.state AS annulment_state
    FROM rentabilidad_intake_native.invoice_periods p JOIN public.facturas_recibidas f ON f.id=p.invoice_id
    JOIN rentabilidad_intake_native.invoice_receipts r ON r.id=p.receipt_id LEFT JOIN rentabilidad_intake_native.invoice_annulments a ON a.receipt_id=r.id
    WHERE p.service_month>=$1 AND p.service_month<=$2 ORDER BY p.provider_key,p.service_month,p.version DESC LIMIT 2401`

const baselineSource = `
import { InvoiceIntakeError } from './invoice-native-helpers';
import { INVOICE_SCHEMA, INVOICE_PROVIDER_KEYS, type InvoiceMatrixResponse } from './invoice-native-types';
import { assertInvoiceRuntime, invoiceLiveAccess, type InvoiceQuery } from './invoice-native-permissions';
async function database(){assertInvoiceRuntime();return (await import('../prisma')).prisma;}
const query=(tx:any):InvoiceQuery=>(s,a=[])=>tx.$queryRawUnsafe(s,...a);
const INVOICE_PROVIDER_LABELS={GOOGLE_WORKSPACE:'Google Workspace',CLOUD_101:'Cloud 101',ACENS:'Acens',DACAST:'Dacast',TELEFONICA:'Telefónica',MOVISTAR:'Movistar',XFERA:'Xfera',YOIGO:'Yoigo',AIRE:'Aire',WILDIX:'Wildix',STARLINK:'Starlink',NOMINALIA:'Nominalia',SHEETGO:'Sheetgo',ZOOM:'Zoom',COGENT:'Cogent',TEMPLUS:'Templus',XOC:'XOC',RIPE:'RIPE',DE_CIX:'DE-CIX',VAN:'Furgoneta'};
export async function getInvoiceMatrix(year:number,actorId:number):Promise<InvoiceMatrixResponse>{
 if(!Number.isInteger(year)||year<2000||year>2099)throw new InvoiceIntakeError('INVOICE_YEAR_INVALID');
 const db=await database();return db.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');const q=query(tx),access=await invoiceLiveAccess(q,actorId);
  const periods=await q(\`SELECT p.provider_key,p.service_month,p.version,p.invoice_id,f.num_factura AS number,f.fecha::date::text AS date,r.id::text AS receipt_id,
    coalesce(a.graph_web_url,r.authenticated_web_url) AS web_url,a.state AS annulment_state
    FROM rentabilidad_intake_native.invoice_periods p JOIN public.facturas_recibidas f ON f.id=p.invoice_id
    JOIN rentabilidad_intake_native.invoice_receipts r ON r.id=p.receipt_id LEFT JOIN rentabilidad_intake_native.invoice_annulments a ON a.receipt_id=r.id
    WHERE p.service_month>=$1 AND p.service_month<=$2 ORDER BY p.provider_key,p.service_month,p.version DESC LIMIT 2401\`,[\`\${year}-01\`,\`\${year}-12\`]);
  if(periods.length>2400)throw new InvoiceIntakeError('INVOICE_MATRIX_COVERAGE_REQUIRED',409);
  const rows:InvoiceMatrixResponse['rows']=[];
  for(const providerKey of INVOICE_PROVIDER_KEYS)for(let m=1;m<=12;m++){
   const serviceMonth=\`\${year}-\${String(m).padStart(2,'0')}\`,own=periods.filter(p=>p.provider_key===providerKey&&p.service_month===serviceMonth);
   rows.push({providerKey,providerLabel:INVOICE_PROVIDER_LABELS[providerKey],serviceMonth,status:own.length?'PENDIENTE_PUBLICACION':'ESTIMADO',version:own[0]?.version??0,
    estimatedAmountCents:null,estimateBasis:null,missing:!own.length,notice:own.length?'Recepción documental; consultar publicación financiera nativa':'Requisitos/cobertura pendientes',
    invoices:own.map(p=>({id:p.invoice_id,number:p.number,date:p.date,imputable:false,version:p.version,receiptId:p.receipt_id,authenticatedWebUrl:p.web_url,
      receiptState:p.annulment_state==='COMPLETE'?'ANULADA':p.annulment_state?'ANULACION_PENDIENTE':'ACTIVA'}))});
  }
  return {ok:true,schema:INVOICE_SCHEMA,year,canUpload:access.canUpload,canManagePermissions:access.canManagePermissions,rows};
 },{isolationLevel:'RepeatableRead',timeout:15000});
}
`
const sources = { baseline: baselineSource, candidate: readFileSync(sourcePath, 'utf8') }
type Version = keyof typeof sources
const compiled = Object.fromEntries(Object.entries(sources).map(([version, source]) => {
  const result = ts.transpileModule(source, {
    fileName: `${version}-invoice-native-store.ts`, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  })
  assert.deepEqual(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) ?? [], [],
    `${version}: source must transpile without syntax errors`)
  return [version, result.outputText]
})) as Record<Version, string>

interface Period {
  provider_key: string
  service_month: string
  invoice_id: string
  version?: number | null
  number?: string | null
  date?: string | null
  receipt_id?: string | null
  web_url?: string | null
  annulment_state?: string | null
}
interface Invoice {
  id: string
  number?: string | null
  date?: string | null
  imputable: boolean
  version?: number | null
  receiptId?: string | null
  authenticatedWebUrl?: string | null
  receiptState: string
}
interface Cell {
  providerKey: ProviderKey
  providerLabel: string
  serviceMonth: string
  status: string
  version: number
  estimatedAmountCents: null
  estimateBasis: null
  missing: boolean
  notice: string
  invoices: Invoice[]
}
interface Matrix {
  ok: boolean
  schema: string
  year: number
  canUpload: boolean
  canManagePermissions: boolean
  rows: Cell[]
}
type Failure = 'guard' | 'readonly' | 'access' | 'query'
interface State {
  rows: Period[]
  canUpload: boolean
  canManagePermissions: boolean
  failure?: Failure
}
interface Call { call: string; args: unknown[] }
type Query = (sql: string, args?: unknown[]) => Promise<any[]>

// structuredClone removes cross-VM prototypes, NOT undefined properties, nulls,
// duplicates, or array order. JSON serialization would weaken this comparison.
const copy = <T>(value: T): T => structuredClone(value)
class StubInvoiceIntakeError extends Error {
  constructor(public code: string, public status = 400, public recoverable = false,
    public receiptId?: string, public graphEvidence?: unknown) { super(code) }
}
function period(overrides: Partial<Period> = {}): Period {
  return {
    provider_key: 'DACAST', service_month: '2026-03', invoice_id: 'synthetic-invoice',
    version: 3, number: 'SYNTHETIC-3', date: '2026-03-17', receipt_id: 'synthetic-receipt',
    web_url: 'https://synthetic.invalid/document', annulment_state: null, ...overrides,
  }
}
function forbidden(label: string) {
  return (..._args: unknown[]): never => { throw new Error(`SYNTHETIC_FORBIDDEN: ${label}`) }
}
function closedModule(name: string, members: Record<string, unknown>) {
  return new Proxy(Object.freeze({ __esModule: true, ...members }), {
    get(target, key) {
      // Promise resolution probes then on dynamic imports; native modules are not thenable.
      if (key === 'then') return undefined
      if (!Object.hasOwn(target, key)) throw new Error(`SYNTHETIC_EXPORT_FORBIDDEN: ${name}.${String(key)}`)
      return Reflect.get(target, key)
    },
  })
}

function harness(version: Version, initial: Partial<State> = {}) {
  const state: State = { rows: [], canUpload: true, canManagePermissions: false, ...copy(initial) }
  const calls: Call[] = []
  const imports: string[] = []
  const failureError = new StubInvoiceIntakeError('SYNTHETIC_DEPENDENCY_FAILURE', 503)
  const record = (call: string, ...args: unknown[]) => calls.push({ call, args: copy(args) })
  let sequence = 0
  let active: { id: number; snapshot: State; readonly: boolean } | null = null

  const prisma = closedModule('synthetic prisma', {
    $transaction: async (callback: (tx: unknown) => Promise<unknown>, options: unknown) => {
      assert.equal(active, null, 'Each request must open its own snapshot')
      const context = { id: ++sequence, snapshot: copy(state), readonly: false }
      record('transaction', options, context.id)
      assert.deepEqual(copy(options), transactionOptions)
      active = context
      const tx = closedModule('synthetic transaction', {
        $executeRawUnsafe: async (sql: string, ...args: unknown[]) => {
          record('execute', sql, args, context.id)
          assert.equal(calls.at(-2)?.call, 'transaction', 'READ ONLY must be the FIRST transaction operation')
          assert.equal(sql, 'SET TRANSACTION READ ONLY')
          assert.deepEqual(args, [])
          assert.equal(context.readonly, false)
          if (context.snapshot.failure === 'readonly') throw failureError
          context.readonly = true
          return 0
        },
        $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
          record('query', sql, args, context.id)
          assert.equal(active, context, 'All reads must use this transaction')
          assert.equal(context.readonly, true, 'No query may precede READ ONLY')
          if (sql === accessSql) {
            assert.equal(args.length, 1)
            return [{ canUpload: context.snapshot.canUpload, canManagePermissions: context.snapshot.canManagePermissions }]
          }
          assert.equal(sql, periodsSql, 'Only the unchanged bounded native-period SELECT is allowed')
          assert.equal(args.length, 2)
          if (context.snapshot.failure === 'query') throw failureError
          // Freeze both container and rows: grouping must not sort or mutate DB data.
          return Object.freeze(context.snapshot.rows.map(row => Object.freeze(copy(row))))
        },
      })
      try {
        const result = await callback(tx)
        record('commit', context.id)
        return result
      } catch (error) {
        record('rollback', context.id)
        throw error
      } finally {
        active = null
      }
    },
  })
  const modules: Record<string, unknown> = {
    'node:crypto': closedModule('crypto stub', { randomUUID: forbidden('crypto') }),
    './invoice-native-helpers': closedModule('helpers stub', {
      InvoiceIntakeError: StubInvoiceIntakeError,
      exactInvoiceCents: forbidden('amount helper'), invoiceHumanCoverageValid: forbidden('coverage helper'),
      invoicePayloadHash: forbidden('hash helper'), invoiceStoragePath: forbidden('storage helper'),
    }),
    './invoice-native-types': closedModule('types stub', {
      INVOICE_SCHEMA: schema, INVOICE_PROVIDER_KEYS: Object.freeze([...providerKeys]),
    }),
    './invoice-native-permissions': closedModule('runtime/access stubs', {
      assertInvoiceRuntime: (...args: unknown[]) => {
        record('runtime', ...args)
        assert.deepEqual(args, [], 'Read path must not request a write runtime')
        if (state.failure === 'guard') throw failureError
      },
      invoiceLiveAccess: async (q: Query, ...args: unknown[]) => {
        assert(active, 'Synthetic access must run inside the transaction')
        record('live-access', ...args, active.id)
        assert.equal(active.readonly, true, 'READ ONLY also precedes the access stub')
        assert.equal(args.length, 1, 'Matrix forwards actorId without requesting an ACL write lock')
        if (active.snapshot.failure === 'access') throw failureError
        const flags = await q(accessSql, [args[0]])
        assert.equal(flags.length, 1)
        return { actorId: args[0], ...flags[0] }
      },
      assertInvoiceIdentity: forbidden('real identity'),
      assertInvoiceProviderAuthority: forbidden('write authority'),
    }),
    './invoice-native-graph': closedModule('Graph stub', { uploadInvoiceToNative: forbidden('Graph') }),
    './invoice-native-installation': closedModule('installation stub', {
      assertInvoiceNativeInstallation: forbidden('installation writes'),
    }),
    './invoice-native-usecases': closedModule('usecase stub', { withNativeInvoiceUsecase: forbidden('write usecase') }),
    '../prisma': closedModule('database import stub', { prisma }),
  }
  const exports: { getInvoiceMatrix?: (year: number, actorId: number) => Promise<Matrix> } = {}
  vm.runInNewContext(compiled[version], {
    exports,
    require: (name: string) => {
      imports.push(name)
      if (!Object.hasOwn(modules, name)) throw new Error(`SYNTHETIC_IMPORT_FORBIDDEN: ${name}`)
      if (name === '../prisma') record('database-import')
      else if (name === './invoice-native-usecases') forbidden('write usecase import')()
      return modules[name]
    },
    fetch: forbidden('network'),
    console: { log: forbidden('console'), warn: forbidden('console'), error: forbidden('console') },
  }, { filename: `synthetic-${version}:invoice-native-store.ts`, timeout: 10000 })
  assert.equal(typeof exports.getInvoiceMatrix, 'function')
  assert.deepEqual(calls, [], 'Module evaluation must not perform runtime/database work')
  assert(!imports.includes('../prisma'), 'Database import must stay lazy')
  assert.deepEqual(imports, version === 'candidate' ? [
    'node:crypto', './invoice-native-helpers', './invoice-native-types',
    './invoice-native-permissions', './invoice-native-graph', './invoice-native-installation',
  ] : ['./invoice-native-helpers', './invoice-native-types', './invoice-native-permissions'])
  return {
    state, calls, imports, failureError,
    get: (year: number, actorId = 7) => exports.getInvoiceMatrix!(year, actorId),
  }
}
type Harness = ReturnType<typeof harness>
const names = (h: Harness) => h.calls.map(entry => entry.call)
const successNames = ['runtime', 'database-import', 'transaction', 'execute', 'live-access', 'query', 'query', 'commit']
function expectedTrace(year = 2026, actorId = 7, snapshot = 1): Call[] {
  return [
    { call: 'runtime', args: [] },
    { call: 'database-import', args: [] },
    { call: 'transaction', args: [transactionOptions, snapshot] },
    { call: 'execute', args: ['SET TRANSACTION READ ONLY', [], snapshot] },
    { call: 'live-access', args: [actorId, snapshot] },
    { call: 'query', args: [accessSql, [actorId], snapshot] },
    { call: 'query', args: [periodsSql, [`${year}-01`, `${year}-12`], snapshot] },
    { call: 'commit', args: [snapshot] },
  ]
}
function assertNativeContract(dto: Matrix, year: number) {
  assert.deepEqual(Object.keys(dto), ['ok', 'schema', 'year', 'canUpload', 'canManagePermissions', 'rows'])
  assert.equal(dto.ok, true)
  assert.equal(dto.schema, schema)
  assert.equal(dto.year, year)
  assert.equal(dto.rows.length, 240, 'Native matrix remains 12 months, not the requirements 24-month projection')
  assert.deepEqual(dto.rows.map(row => [row.providerKey, row.serviceMonth]),
    providerKeys.flatMap(key => Array.from({ length: 12 }, (_, month) => [key, `${year}-${String(month + 1).padStart(2, '0')}`])))
  for (const row of dto.rows) {
    assert.deepEqual(Object.keys(row), [
      'providerKey', 'providerLabel', 'serviceMonth', 'status', 'version',
      'estimatedAmountCents', 'estimateBasis', 'missing', 'notice', 'invoices',
    ])
    assert.equal(row.providerLabel, providerLabels[row.providerKey])
    assert.equal(row.status, row.invoices.length ? 'PENDIENTE_PUBLICACION' : 'ESTIMADO')
    assert.equal(row.version, row.invoices[0]?.version ?? 0)
    assert.equal(row.estimatedAmountCents, null)
    assert.equal(row.estimateBasis, null)
    assert.equal(row.missing, row.invoices.length === 0)
    assert.equal(row.notice, row.invoices.length
      ? 'Recepción documental; consultar publicación financiera nativa' : 'Requisitos/cobertura pendientes')
    for (const invoice of row.invoices) {
      assert.deepEqual(Object.keys(invoice), [
        'id', 'number', 'date', 'imputable', 'version', 'receiptId', 'authenticatedWebUrl', 'receiptState',
      ])
      assert.equal(invoice.imputable, false, 'Document receipt/annulment must not become financial REAL')
    }
  }
}
async function compareOn(original: Harness, candidate: Harness, year = 2026, actorId = 7) {
  const before = copy(await original.get(year, actorId))
  const after = copy(await candidate.get(year, actorId))
  assert.deepEqual(after, before, 'FULL DTO: keys, undefined/null values, duplicate invoices, and array order')
  assert.deepEqual(candidate.calls, original.calls, 'Runtime/access/SQL+args/snapshot/commit trace must match')
  assertNativeContract(after, year)
  return after
}
async function compare(initial: Partial<State> = {}, year = 2026, actorId = 7) {
  const original = harness('baseline', initial), candidate = harness('candidate', initial)
  const dto = await compareOn(original, candidate, year, actorId)
  assert.deepEqual(candidate.calls, expectedTrace(year, actorId))
  assert.deepEqual(names(candidate), successNames)
  return { original, candidate, dto }
}
async function caught(h: Harness, ...input: [] | [year: unknown, actorId?: number]) {
  const year = input.length ? input[0] : 2026
  const actorId = input[1] ?? 7
  try {
    await h.get(year as number, actorId)
  } catch (error) {
    assert(error instanceof StubInvoiceIntakeError, 'Only the expected synthetic/native intake error may reject')
    return error
  }
  assert.fail('Expected rejection; a negative case must never be changed to success')
}
function errorSnapshot(error: StubInvoiceIntakeError) {
  return copy({
    name: error.name, message: error.message, code: error.code, status: error.status,
    recoverable: error.recoverable, receiptId: error.receiptId, graphEvidence: error.graphEvidence,
  })
}
function cell(dto: Matrix, key: ProviderKey, month: string) {
  const found = dto.rows.find(row => row.providerKey === key && row.serviceMonth === month)
  assert(found)
  return found
}

test('M2 native matrix: empty FULL DTO, all access flag combinations, provider/month order, READ ONLY first', async () => {
  for (const canUpload of [false, true]) for (const canManagePermissions of [false, true]) {
    const { dto } = await compare({ canUpload, canManagePermissions })
    assert.equal(dto.canUpload, canUpload)
    assert.equal(dto.canManagePermissions, canManagePermissions)
    assert(dto.rows.every(row => row.status === 'ESTIMADO' && row.invoices.length === 0))
  }
})

test('M2 native matrix: inclusive valid year bounds and exact actor/year bind arguments', async () => {
  for (const year of [2000, 2099]) {
    const { dto } = await compare({ rows: [period({ service_month: `${year}-12` })] }, year, 19)
    assert.equal(cell(dto, 'DACAST', `${year}-12`).invoices.length, 1)
  }
})

test('M2 native matrix: invalid years reject BEFORE runtime guard, lazy database import, or transaction', async () => {
  for (const year of [1999, 2100, 2026.5, NaN, Infinity, -Infinity, '2026', null, undefined, {}, [], true]) {
    const original = harness('baseline', { failure: 'guard' }), candidate = harness('candidate', { failure: 'guard' })
    const before = await caught(original, year), after = await caught(candidate, year)
    assert.deepEqual(errorSnapshot(after), errorSnapshot(before))
    assert.equal(after.code, 'INVOICE_YEAR_INVALID')
    assert.equal(after.status, 400)
    assert.notEqual(after, candidate.failureError, 'Validation wins over a failing runtime stub')
    assert.deepEqual(candidate.calls, [])
    assert.deepEqual(original.calls, [])
    assert(!candidate.imports.includes('../prisma'))
  }
})

test('M2 native matrix: duplicate/tied/unsorted versions, multicell isolation, null/undefined URLs, and annulment states', async () => {
  const duplicate = period({ version: 8, invoice_id: 'same-id', web_url: null, annulment_state: 'COMPLETE' })
  const rows = [
    duplicate,
    period({ provider_key: 'GOOGLE_WORKSPACE', service_month: '2026-01', invoice_id: 'google', web_url: undefined }),
    period({ version: 8, invoice_id: 'same-id', receipt_id: 'other-receipt', web_url: '', annulment_state: 'GRAPH_PENDING' }),
    period({ version: 2, invoice_id: 'older', web_url: 'https://synthetic.invalid/older', annulment_state: 'REVIEW_REQUIRED' }),
    copy(duplicate),
    period({ version: 11, invoice_id: 'later-in-input', annulment_state: '' }),
    period({ provider_key: 'DACAST', service_month: '2026-04', version: null, invoice_id: 'null-version', annulment_state: undefined }),
    period({ provider_key: 'CLOUD_101', service_month: '2026-03', version: undefined, invoice_id: 'undefined-fields', number: undefined, date: undefined, receipt_id: undefined, web_url: undefined }),
    period({ provider_key: 'VAN', service_month: '2026-12', invoice_id: 'van', number: null, date: null, receipt_id: null, annulment_state: 'FAILED' }),
    period({ provider_key: 'DE_CIX', service_month: '2026-01', invoice_id: 'decix', annulment_state: 'complete' }),
    period({ provider_key: 'UNKNOWN_PROVIDER', invoice_id: 'ignored-provider' }),
    period({ provider_key: 'Google Workspace', invoice_id: 'not-an-alias' }),
    ...['2025-12', '2027-01', '2026-00', '2026-13', '2026-3'].map(service_month => period({ service_month, invoice_id: 'ignored-month' })),
  ]
  const inputBefore = copy(rows)
  const { dto } = await compare({ rows })
  assert.deepEqual(rows, inputBefore, 'Fixtures must not be changed by either implementation')
  const dacast = cell(dto, 'DACAST', '2026-03')
  assert.equal(dacast.version, 8, 'Use the first row as returned; do not sort or take max(version)')
  assert.deepEqual(dacast.invoices.map(invoice => invoice.id), ['same-id', 'same-id', 'older', 'same-id', 'later-in-input'])
  assert.deepEqual(dacast.invoices.map(invoice => invoice.version), [8, 8, 2, 8, 11])
  assert.deepEqual(dacast.invoices.map(invoice => invoice.receiptState), ['ANULADA', 'ANULACION_PENDIENTE', 'ANULACION_PENDIENTE', 'ANULADA', 'ACTIVA'])
  assert.deepEqual(dacast.invoices.map(invoice => invoice.authenticatedWebUrl), [null, '', 'https://synthetic.invalid/older', null, 'https://synthetic.invalid/document'])
  assert.equal(cell(dto, 'DACAST', '2026-04').version, 0)
  assert.equal(cell(dto, 'DACAST', '2026-04').invoices[0].version, null)
  const undefinedInvoice = cell(dto, 'CLOUD_101', '2026-03').invoices[0]
  for (const key of ['number', 'date', 'version', 'receiptId', 'authenticatedWebUrl'] as const) {
    assert.equal(Object.hasOwn(undefinedInvoice, key), true, `Explicit undefined key must survive: ${key}`)
    assert.equal(undefinedInvoice[key], undefined)
  }
  assert.equal(cell(dto, 'GOOGLE_WORKSPACE', '2026-01').invoices[0].receiptState, 'ACTIVA')
  assert.equal(cell(dto, 'DE_CIX', '2026-01').invoices[0].receiptState, 'ANULACION_PENDIENTE')
  assert.deepEqual(cell(dto, 'VAN', '2026-12').invoices[0], {
    id: 'van', number: null, date: null, imputable: false, version: 3, receiptId: null,
    authenticatedWebUrl: 'https://synthetic.invalid/document', receiptState: 'ANULACION_PENDIENTE',
  })
  assert.equal(dto.rows.flatMap(row => row.invoices).length, 10)
})

test('M2 native matrix: exactly 2400 periods accepted across cells, preserving every duplicate and its order', async () => {
  const rows = Array.from({ length: 2400 }, (_, i) => period({
    provider_key: providerKeys[i % providerKeys.length],
    service_month: `2026-${String(Math.floor(i / providerKeys.length) % 12 + 1).padStart(2, '0')}`,
    invoice_id: `duplicate-${i % 7}`, receipt_id: `receipt-${i}`, version: 2400 - i,
    web_url: i % 3 === 0 ? null : i % 3 === 1 ? undefined : `https://synthetic.invalid/${i}`,
    annulment_state: i % 2 === 0 ? 'COMPLETE' : null,
  }))
  const { dto } = await compare({ rows })
  assert.equal(dto.rows.flatMap(row => row.invoices).length, 2400)
  for (const row of dto.rows) {
    assert.deepEqual(row.invoices.map(invoice => invoice.receiptId), rows
      .filter(input => input.provider_key === row.providerKey && input.service_month === row.serviceMonth)
      .map(input => input.receipt_id))
  }
})

test('M2 native matrix: 2401 periods reject with unchanged coverage code/status even if one period is outside visible cells', async () => {
  const rows = [
    ...Array.from({ length: 2400 }, (_, i) => period({ invoice_id: `synthetic-${i}` })),
    period({ provider_key: 'UNKNOWN_PROVIDER', service_month: '2027-01' }),
  ]
  const original = harness('baseline', { rows }), candidate = harness('candidate', { rows })
  const before = await caught(original), after = await caught(candidate)
  assert.deepEqual(errorSnapshot(after), errorSnapshot(before))
  assert.equal(after.code, 'INVOICE_MATRIX_COVERAGE_REQUIRED')
  assert.equal(after.status, 409)
  assert.equal(after.recoverable, false)
  assert.deepEqual(candidate.calls, original.calls)
  assert.deepEqual(candidate.calls, [...expectedTrace().slice(0, -1), { call: 'rollback', args: [1] }])
})

test('M2 native matrix: runtime, READ ONLY, synthetic access, and period-query failures propagate unchanged and stop later work', async () => {
  const expectedNames: Record<Failure, string[]> = {
    guard: ['runtime'],
    readonly: ['runtime', 'database-import', 'transaction', 'execute', 'rollback'],
    access: ['runtime', 'database-import', 'transaction', 'execute', 'live-access', 'rollback'],
    query: ['runtime', 'database-import', 'transaction', 'execute', 'live-access', 'query', 'query', 'rollback'],
  }
  for (const failure of ['guard', 'readonly', 'access', 'query'] as const) {
    const original = harness('baseline', { failure, rows: [period()] })
    const candidate = harness('candidate', { failure, rows: [period()] })
    const before = await caught(original), after = await caught(candidate)
    assert.equal(before, original.failureError)
    assert.equal(after, candidate.failureError, 'Do not swallow, wrap, or manufacture a successful matrix')
    assert.deepEqual(errorSnapshot(after), errorSnapshot(before))
    assert.deepEqual(candidate.calls, original.calls)
    assert.deepEqual(names(candidate), expectedNames[failure])
    assert(!names(candidate).includes('commit'))
    if (failure === 'guard') assert(!candidate.imports.includes('../prisma'))
  }
})

test('M2 native matrix: consecutive calls re-read flags and rows, including changed actor/year, without cross-request caching', async () => {
  const original = harness('baseline'), candidate = harness('candidate')
  const rounds = [
    { year: 2026, actorId: 7, rows: [period({ invoice_id: 'first' })], canUpload: true, canManagePermissions: false },
    { year: 2026, actorId: 9, rows: [period({ invoice_id: 'replacement', version: 7, annulment_state: 'COMPLETE' })], canUpload: false, canManagePermissions: true },
    { year: 2027, actorId: 9, rows: [period({ provider_key: 'VAN', service_month: '2027-12', invoice_id: 'next-year' })], canUpload: false, canManagePermissions: false },
    { year: 2026, actorId: 7, rows: [], canUpload: true, canManagePermissions: true },
  ]
  for (const [index, round] of rounds.entries()) {
    for (const h of [original, candidate]) Object.assign(h.state, copy({
      rows: round.rows, canUpload: round.canUpload, canManagePermissions: round.canManagePermissions,
    }))
    const dto = await compareOn(original, candidate, round.year, round.actorId)
    assert.equal(dto.canUpload, round.canUpload)
    assert.equal(dto.canManagePermissions, round.canManagePermissions)
    assert.deepEqual(dto.rows.flatMap(row => row.invoices).map(invoice => invoice.id), round.rows.map(row => row.invoice_id))
    assert.deepEqual(candidate.calls.slice(index * successNames.length), expectedTrace(round.year, round.actorId, index + 1))
    assert.equal(candidate.imports.filter(name => name === '../prisma').length, index + 1)
  }
})

test('M2 native matrix: a failed later access check cannot reuse an earlier successful DTO; following call can recover freshly', async () => {
  const original = harness('baseline', { rows: [period({ invoice_id: 'before-revocation' })] })
  const candidate = harness('candidate', { rows: [period({ invoice_id: 'before-revocation' })] })
  await compareOn(original, candidate)
  for (const h of [original, candidate]) h.state.failure = 'access'
  const before = await caught(original), after = await caught(candidate)
  assert.equal(after, candidate.failureError)
  assert.equal(before, original.failureError)
  assert.deepEqual(candidate.calls, original.calls)
  assert.deepEqual(names(candidate).slice(successNames.length), ['runtime', 'database-import', 'transaction', 'execute', 'live-access', 'rollback'])
  for (const h of [original, candidate]) Object.assign(h.state, {
    failure: undefined, rows: [period({ invoice_id: 'after-recovery', version: 9 })],
    canUpload: false, canManagePermissions: true,
  })
  const dto = await compareOn(original, candidate)
  assert.equal(dto.canUpload, false)
  assert.equal(dto.canManagePermissions, true)
  assert.equal(cell(dto, 'DACAST', '2026-03').invoices[0].id, 'after-recovery')
  assert.equal(cell(dto, 'DACAST', '2026-03').version, 9)
  assert.deepEqual(candidate.calls.slice(-successNames.length), expectedTrace(2026, 7, 3))
})
