import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

// Only the existing offline harness is reused. All SQL/Prisma/Graph remain its closed mocks.
const root = process.cwd()
const route = 'lib/rentabilidad/invoice-store.ts'
const baseline = execFileSync('git', ['show', `ee500be39d6a247a3e06162bae21ea7281bcac05:${route}`], { encoding: 'utf8' })
const candidate = readFileSync(resolve(root, route), 'utf8')
const local = createRequire(pathToFileURL(resolve(root, 'scripts/test-rentabilidad-invoice-matrix.ts')))
const plain = (v: any) => JSON.parse(JSON.stringify(v))
type Counts = { provider: number; month: number }
function loadHarness(source: string) {
  const harnessPath = resolve(root, 'scripts/test-rentabilidad-invoice-matrix.ts')
  const harness = readFileSync(harnessPath, 'utf8').replaceAll('import.meta.url', JSON.stringify(pathToFileURL(harnessPath).href))
  const instrumented = source
    .replace('export function invoiceProviderKey(value:string):InvoiceProviderKey|null {', 'export function invoiceProviderKey(value:string):InvoiceProviderKey|null { globalThis.__m2InvoiceCounts.provider++;')
    .replace("export function nativeInvoiceServiceMonth(d:Pick<NativeInvoiceDocument,'id'|'datos_ocr_raw'|'lineas_detalle'>):string|null {", "export function nativeInvoiceServiceMonth(d:Pick<NativeInvoiceDocument,'id'|'datos_ocr_raw'|'lineas_detalle'>):string|null { globalThis.__m2InvoiceCounts.month++;")
  const mod = { exports: {} as any }
  const code = ts.transpileModule(harness, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
  vm.compileFunction(code, ['module', 'exports', 'require', 'process', 'console'], { filename: harnessPath })(mod, mod.exports, (name: string) => {
    if (name === 'node:fs') return { ...local(name), readFileSync: (path: any, ...args: any[]) => String(path).endsWith(route) ? instrumented : (readFileSync as any)(path, ...args) }
    return local(name)
  }, process, console)
  return mod.exports as { matrixProbe: (patch?: any) => any }
}
const oldHarness = loadHarness(baseline)
const newHarness = loadHarness(candidate)
const extraction = { humanVerified: true, currency: 'EUR', total: '100.25', lines: [{ description: 'Servicio sintético', netAmount: '100.25' }] }
const doc = (patch: any = {}) => ({ id: 'native-1', proveedor: 'Cloud 101, S.L.', num_factura: 'SYN/1', date: '2026-10-02', base: '100.25', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', lineas_detalle: null, datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-10', humanVerified: true, netOnly: true, currency: 'EUR', extraction }), archivo_url: 'https://tenant.sharepoint.com/synthetic.pdf', ...patch })
const period = (patch: any = {}) => ({ provider_key: 'CLOUD_101', service_month: '2026-10', version: 1, currency: 'EUR', net_cents: '10025', human_verified: true, extraction, revision: '40', id: 'panel-1', num_factura: 'SYN/P1', date: '2026-11-02', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', authenticated_web_url: 'https://tenant.sharepoint.com/synthetic.pdf', ...patch })
async function run(harness: typeof oldHarness, patch: any, year = 2026) {
  const counts: Counts = { provider: 0, month: 0 }
  ;(globalThis as any).__m2InvoiceCounts = counts
  const p = harness.matrixProbe(plain(patch))
  let value: any, error: any
  try { value = plain(await p.service.getInvoiceMatrix(year, 3)) } catch (e: any) { error = { code: e.code, message: e.message, status: e.status } }
  finally { delete (globalThis as any).__m2InvoiceCounts }
  return { value, error, queries: plain(p.queries), transactions: plain(p.transactions), executes: plain(p.executes), counts }
}
async function equivalent(patch: any, year = 2026) {
  const old = await run(oldHarness, patch, year), current = await run(newHarness, patch, year)
  assert.deepEqual(current.value, old.value, 'DTO completo, incluido orden, historia, nulls, costes y permisos')
  assert.deepEqual(current.error, old.error, 'Mismo error cerrado')
  assert.deepEqual(current.queries, old.queries, 'Mismo SQL literal, parámetros y orden')
  assert.deepEqual(current.transactions, old.transactions, 'Mismas opciones de snapshot')
  assert.deepEqual(current.executes, old.executes, 'Mismo SET READ ONLY, sin escrituras')
  return { old, current }
}

test('M2 correctivo invoices: matriz vacía y permisos conservados', async () => { await equivalent({}) })
test('M2 correctivo invoices: documentos intercalados, periodos múltiples e histórico rechazado', async () => {
  await equivalent({ published: true, periods: [period(), period({ id: 'p2', version: 2 }), period({ id: 'p-old', service_month: '2025-12' }), period({ id: 'p-rejected', estado: 'RECHAZADA' })], documents: [doc({ id: 'z', proveedor: 'Acens' }), doc({ id: 'a' }), doc({ id: 'b', estado: 'RECHAZADA' }), doc({ id: 'c', proveedor: 'desconocido' }), doc({ id: 'd', date: '2024-12-01' })] })
})
test('M2 correctivo invoices: fallback fecha sólo visual; regla exactamente longitud 12', async () => {
  for (const due_months of [Array.from({ length: 12 }, (_, i) => i + 1), [10], Array(12).fill(10)]) {
    const { current } = await equivalent({ published: true, requirements: [{ provider_key: 'CLOUD_101', due_months }], documents: [doc({ datos_ocr_raw: null })] })
    const cell = current.value.rows.find((r: any) => r.providerKey === 'CLOUD_101' && r.serviceMonth === '2026-10')
    assert(cell.status !== 'REAL'); assert(cell.invoices.every((d: any) => !d.imputable))
  }
})
test('M2 correctivo invoices: metadata, líneas, declaraciones, malformed y meses conflictivos', async () => {
  const documents = [doc({ id: 'metadata', date: '2027-01-01' }), doc({ id: 'lines', datos_ocr_raw: '{broken', lineas_detalle: '[{"mesServicio":"2025-12"}]' }), doc({ id: 'mixed', datos_ocr_raw: 'null', lineas_detalle: '[{"mesServicio":"2026-09"},{"mesServicio":"2026-10"}]' }), doc({ id: 'array', datos_ocr_raw: '[]' }), doc({ id: 'f1f5324b-5624-469c-8b44-bcc6567766a1', proveedor: 'RIPE', datos_ocr_raw: null }), doc({ id: 'badMonth', datos_ocr_raw: '{"serviceMonth":"2026-13"}' })]
  await equivalent({ published: true, documents })
})
test('M2 correctivo invoices: requisitos first-match y documentos iguales por id no se fusionan', async () => {
  await equivalent({ requirements: [{ provider_key: 'CLOUD_101', due_months: [10], estimated_cents: '1234' }, { provider_key: 'CLOUD_101', due_months: Array(12).fill(1), estimated_cents: '9999' }], documents: [doc({ id: 'repeat', datos_ocr_raw: null }), doc({ id: 'repeat', datos_ocr_raw: '{"serviceMonth":"2026-09"}' })] })
})
test('M2 correctivo invoices: binding DACAST, VOLA y anulaciones sin cambios', async () => {
  await equivalent({ published: true, periods: [period({ provider_key: 'DACAST', id: 'dacast', annulment_state: 'COMPLETE', annulment_reason: 'Sintético', annulment_actor_id: 3 })], financialSources: [{ period: '2026-10', invoice_id: 'dacast', source_kind: 'ANNUAL_DACAST' }], documents: [doc({ id: 'vola', proveedor: 'RIPE', carpeta_origen: 'Facturas/VOLA/2026/10' }), doc({ id: 'old-dacast', proveedor: 'DACAST', num_factura: '231001' })] })
})
test('M2 correctivo invoices: cuota del año previo y fuente futura mantienen el histórico completo', async () => {
  await equivalent({ published: true, periods: [period({ id: 'previous', service_month: '2025-12' }), period({ id: 'future', service_month: '2026-11', net_cents: '99999' })] })
})
test('M2 correctivo invoices: 501 documentos conservan paginación, DTO y traza exactos', async () => {
  await equivalent({ published: true, documents: Array.from({ length: 501 }, (_, i) => doc({ id: `doc-${String(i).padStart(4, '0')}` })) })
})
test('M2 correctivo invoices: límites 2401 periodos y 10000 nativos fallan idénticos', async () => {
  await equivalent({ periods: Array.from({ length: 2401 }, (_, i) => period({ id: `p-${i}`, version: i + 1 })) })
  await equivalent({ documents: Array.from({ length: 10000 }, (_, i) => doc({ id: `n-${String(i).padStart(5, '0')}` })) })
})
test('M2 correctivo invoices: rechazo por año, identidad, ACL y configuración antes de fuentes', async () => {
  for (const year of [1999, 2100, 2026.5, NaN]) await equivalent({}, year)
  for (const patch of [{ denied: true }, { identity: { db: 'other', usr: 'other', replication: 'origin' } }, { env: { VERCEL_ENV: 'production' } }]) await equivalent(patch)
})
test('M2 correctivo invoices: ninguna memoria de autoridad o documentos entre llamadas', async () => {
  const first = await equivalent({ published: true, documents: [doc()] })
  const revoked = await equivalent({ denied: true })
  const changed = await equivalent({ published: false, documents: [doc({ id: 'changed', datos_ocr_raw: null })] })
  assert(first.current.value); assert(revoked.current.error); assert(changed.current.value)
  assert.notDeepEqual(first.current.value, changed.current.value)
})
test('M2 correctivo invoices: coste causal de normalización y mes, no benchmark de latencia real', async () => {
  const { old, current } = await equivalent({ documents: Array.from({ length: 80 }, (_, i) => doc({ id: `cost-${i}`, datos_ocr_raw: null })) })
  assert(current.counts.provider < old.counts.provider / 10, `${current.counts.provider} vs ${old.counts.provider}`)
  assert(current.counts.month < old.counts.month / 10, `${current.counts.month} vs ${old.counts.month}`)
  assert(current.counts.month <= 80)
})
