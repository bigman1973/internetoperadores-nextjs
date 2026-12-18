import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import * as material from '../lib/rentabilidad/invoice-financial-material';
import * as reconciliation from '../lib/rentabilidad/reconciliation';
import * as reportProjection from '../lib/rentabilidad/reconciliation-report';
import * as blocks from '../lib/rentabilidad/bloques';
import * as fast from '../lib/rentabilidad/fast-summary';
import * as detail from '../lib/rentabilidad/detail-cache';
import * as runtime from '../lib/rentabilidad/runtime-presentation';
import * as types from '../lib/rentabilidad/types';
import * as meeting from '../lib/rentabilidad/meeting-reader';
import { placeReconciliationZoom } from '../lib/rentabilidad/reconciliation-zoom';
import { parseInvoiceForm, invoicePayloadHash } from '../lib/rentabilidad/invoice-helpers';
import type { readBusinessBlocksSource } from '../lib/rentabilidad/bloques-reader';
import type { StructureReport } from '../lib/rentabilidad/structure-report';

/** SYNTHETIC_OFFLINE_ONLY. Closed imports/SELECT adapters. No real database,
 * users, Graph, network, environment changes, commits or production execution.
 * node --import tsx --test scripts/test-rentabilidad-invoice-financial-integration.ts */
type Row = Record<string, any>;
const root = resolve(__dirname, '..'), native = createRequire(resolve(root, 'package.json'));
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const month = '2026-11', timestamp = '2026-12-17T09:00:00.000Z', hash = 'a'.repeat(64);
const copy = <T>(row: T): T => JSON.parse(JSON.stringify(row));
function load(file: string, imports: Row): any {
  const module = { exports: {} as Row };
  const code = ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.compileFunction(code, ['module', 'exports', 'require', 'process', 'Buffer', 'URL', 'structuredClone', 'console'], { filename: file })(module, module.exports,
    (id: string) => { assert(Object.hasOwn(imports, id), `FORBIDDEN_IMPORT:${id}`); return imports[id]; }, { env: {} }, Buffer, URL, structuredClone, console);
  return module.exports;
}
const pure = (name: string) => native(`./lib/rentabilidad/${name}.ts`);
function document(provider = 'Cloud 101', id = 'SYNTH-NEW', value = '80.00', date = '2026-12-03'): Row {
  const extraction = { humanVerified: true, currency: 'EUR', total: value, lines: [{ description: 'Servicio humano sintético', netAmount: value, reference: `ref-${id}` }] };
  return { id, provider, number: `SYNTH/${id}`, date, base: value, concept: 'Servicio', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA',
    copyOfId: null, identityConflict: false, externalDuplicate: false, sourceVersion: timestamp, hasPdf: true,
    lineasDetalle: JSON.stringify([{ descripcion: extraction.lines[0].description, importe: value, reference: extraction.lines[0].reference, mesServicio: month, moneda: 'EUR' }]),
    datosOcrRaw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: month, currency: 'EUR', humanVerified: true, netOnly: true, extraction }) };
}
function source(provider: string, value: number, patch: Row = {}): Row { return { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider, amount: value, status: 'ESTIMADO', payer: 'IO', ...patch }; }
function product(name: string, sources: Row[]): Row {
  const real = sources.filter(s => s.status === 'REAL').reduce((sum, s) => sum + s.amount, 0), estimate = sources.filter(s => s.status !== 'REAL').reduce((sum, s) => sum + s.amount, 0);
  return { product: name, income: 500, rawIncome: 500, cost: real, rawCost: real, knownCost: real, estimatedCost: estimate, rawEstimatedCost: estimate, sources: copy(sources), pending: estimate !== 0, hasCost: true };
}
function fixture(provider = 'Cloud 101') {
  const own = product(provider, [source(provider, 100)]), other = product('Red propia', [source('Templus (housing)', 36.38, { component: 'TEMPLUS' })]);
  const contract = { ...copy(own), contractCode: 'OWN', clientCode: 'OWN', costSources: copy(own.sources) };
  const controls: { structure?: StructureReport } = {};
  return { period: month, mode: 'real', generatedAt: timestamp, products: [own, other], clients: [{ clientCode: 'OWN', income: 500, cost: 0, estimatedCost: 100, contracts: [contract] }],
    monthly: periods.map(m => ({ month: m, products: m === month ? copy([own, other]) : [product(provider, []), product('Red propia', [])] })),
    controls, snapshot: { id: '00000000-0000-4000-8000-000000000001', version: 1, sourceHash: hash }, imputaciones: { personalCents: '1000' } };
}
function reader(): { readBusinessBlocksSource: typeof readBusinessBlocksSource } {
  return load('lib/rentabilidad/bloques-reader.ts', { './meeting-reader': meeting, './bloques': blocks, './bloques-public-year': pure('bloques-public-year'),
    './pr18-invoice-policy': pure('pr18-invoice-policy'), './native-sales-cursor': pure('native-sales-cursor'), './instalaciones-estimacion-store': { readInstallationRules: async () => [] },
    './instalaciones-estimacion': pure('instalaciones-estimacion'), './instalaciones-material-core': {}, './invoice-financial-material': material, './types': types,
    './red-componentes-store': { readRedComponentesProjection: async (_q: any, r: any) => r }, './mayorista-store': { readMayoristaOverrides: async () => [] }, './meeting-report': pure('meeting-report') });
}
async function materialReport(base: ReturnType<typeof fixture>, documents: Row[]) {
  const projections: ReturnType<typeof fixture>[] = [];
  const sqls: string[] = [];
  const q = async (sql: string, args: any[] = []) => {
    const statement = sql.trim(); assert.match(statement, /^SELECT\b/); assert.match(statement, /LIMIT\s+\d+/); assert.doesNotMatch(statement, /;|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i); sqls.push(sql);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.includes('AS "hasPdf"')) return copy(documents);
    if (sql.includes('FROM facturas_recibidas WHERE id=ANY')) return documents.filter(row => args[0].includes(row.id)).map(row => ({ ...row, copy_of_id: row.copyOfId, identity_conflict: row.identityConflict, external_duplicate: row.externalDuplicate }));
    if (sql.includes('FROM facturas f LEFT JOIN')) return [{ native_id: 900, number: 'SYNTH26/1', series: 'F26', date: '2026-11-01', client_name: 'Sintético', base: '1000.00', total: '1000.00', issued_id: null, identity_conflict: false }];
    if (sql.includes('SELECT count(id)::int')) return [{ count: 0, invoice_fk_count: 0 }];
    return [];
  };
  const businessBlocks = await reader().readBusinessBlocksSource(q, base, [], 'on', undefined, (r: ReturnType<typeof fixture>) => { projections.push(r); });
  assert.equal(projections.length, 1); const projected = projections[0];
  assert(projected); return { report: { ...projected, businessBlocks }, sqls };
}
function response(documents: Row[], provider: any, assigned: boolean, target = 'OWN'): any {
  const contract = { contractCode: target, clientCode: target, clientName: 'Sintético', provider: documents[0].provider, product: target === 'RED' ? 'Red propia' : documents[0].provider,
    tariff: '', description: '', startDate: null, endDate: null, activeMonths: [month], sales: [] };
  const lines = documents.flatMap(row => reconciliation.reconciliationInvoiceLines(row, provider));
  const history = assigned ? lines.map(line => ({ id: 'SYNTH-H', kind: 'rule', key: reconciliation.reconciliationRuleKey(line.signature!), version: 1, hash,
    actorId: 3, createdAt: timestamp, reason: 'SYNTH', payload: { key: reconciliation.reconciliationRuleKey(line.signature!), provider, signature: line.signature, target: { kind: 'contract', contractCode: target }, active: true, effectiveFrom: month, effectiveTo: null } })) : [];
  return reconciliation.buildReconciliationResponse({ provider, year: '2026' }, lines, [contract], history as any, true);
}
function total(report: Row) { return report.businessBlocks.selected.total.cost; }
function contract(report: Row) { return report.clients[0].contracts[0]; }

test('actual multipart -> actual native finalizer double -> native material -> reconciliation -> sealed DETAIL/SUMMARY/runtime', async () => {
  const form = new FormData(), extraction = { humanVerified: true, currency: 'EUR', total: '80.00', lines: [{ description: 'Servicio humano sintético', netAmount: '80.00', reference: 'ref-SYNTH-NEW' }] };
  for (const [key, value] of Object.entries({ providerKey: 'CLOUD_101', serviceMonth: month, invoiceNumber: 'SYNTH/FINAL', invoiceDate: '2026-12-03', netAmount: '80.00', reason: 'Revisión sintética', requestId: '00000000-0000-4000-8000-000000000099', expectedVersion: '0', sourceCurrency: 'EUR', extraction: JSON.stringify(extraction) })) form.set(key, value);
  form.set('file', new Blob(['%PDF-1.7\nSYNTHETIC PDF ONLY\n%%EOF'], { type: 'application/pdf' }), 'synthetic.pdf');
  const input = await parseInvoiceForm(form), payloadHash = invoicePayloadHash(3, input); let created: Row | null = null;
  const receipt = { id: '00000000-0000-4000-8000-000000000098', state: 'GRAPH_STORED', payload_hash: payloadHash, invoice_id: null,
    item_id: 'SYNTH-ITEM', drive_id: 'SYNTH-DRIVE', authenticated_web_url: 'https://synthetic.sharepoint.com/synthetic.pdf' };
  const duplicateQueries: string[] = [];
  const tx = { $queryRawUnsafe: async (sql: string) => {
    if (sql.includes('file_hash FROM rentabilidad_invoice_receipts') || sql.includes('SELECT id,proveedor FROM facturas_recibidas WHERE upper') || sql.includes('SELECT id FROM facturas_recibidas WHERE datos_ocr_raw')) {
      assert.equal(created, null); assert.match(sql, /LIMIT \d+/); duplicateQueries.push(sql); return [];
    }
    if (sql.includes('FROM rentabilidad_invoice_receipts')) return [receipt];
    if (sql.includes('FROM pg_trigger')) return [{ count: 2 }];
    if (sql.includes('FROM rentabilidad_get_revisions')) return [{ revision: '40' }];
    return [];
  }, $executeRawUnsafe: async () => 1, facturaRecibida: { create: async ({ data }: Row) => { created = data; return data; } } };
  const intake = load('lib/rentabilidad/invoice-store.ts', { 'node:crypto': native('node:crypto'), './invoice-helpers': pure('invoice-helpers'), './invoice-types': pure('invoice-types'),
    './invoice-monthly-cost-adapter': load('lib/rentabilidad/invoice-monthly-cost-adapter.ts', {
      './monthly-cost-rules': load('lib/rentabilidad/monthly-cost-rules.ts', {}),
    }),
    './invoice-permissions': { assertInvoiceRuntime: () => {}, assertInvoiceProviderAuthority: async () => {}, invoiceLiveAccess: async () => ({}) },
    './invoice-graph': { uploadInvoiceToStaging: () => { throw Error('FORBIDDEN_GRAPH'); } }, '../prisma': { prisma: { $transaction: (fn: any) => fn(tx) } } });
  const completed = await intake.nativeInvoiceSagaStore.finalize(3, input, payloadHash, receipt);
  assert.equal(duplicateQueries.length, 3);
  assert(duplicateQueries.some(sql => sql.includes('file_hash FROM rentabilidad_invoice_receipts')));
  assert(duplicateQueries.some(sql => sql.includes('WHERE upper(btrim(num_factura))')));
  assert(duplicateQueries.some(sql => sql.includes('datos_ocr_raw::text LIKE')));
  assert.equal(completed.status, 'PENDIENTE_PUBLICACION'); assert(created);
  const d: Row = created as Row;
  const row = { ...document(), id: d.id, provider: d.proveedor, number: d.numFactura, date: d.fecha.toISOString().slice(0, 10), base: String(d.base), state: d.estado,
    quality: d.calidad, nature: d.naturalezaDocumento, lineasDetalle: d.lineasDetalle, datosOcrRaw: d.datosOcrRaw };
  assert.equal(row.date, '2026-12-03');
  const base = fixture(), before = JSON.stringify(base), materialized = (await materialReport(base, [row])).report;
  assert.equal(JSON.stringify(base), before); assert.equal(materialized.products[0].cost, 80); assert.equal(materialized.products[0].estimatedCost, 0);
  const rec = response([row], 'CLOUD_101', true); assert.equal(rec.lines[0].month, month); assert.equal(rec.lines[0].invoiceDate, row.date); assert.equal(rec.lines[0].assignment?.origin, 'rule');
  const reconciled = reportProjection.projectReconciliationReport(materialized, [rec]);
  assert.equal(contract(reconciled).cost, 80); assert.equal(contract(reconciled).estimatedCost, 0); assert.equal(total(reconciled), total(materialized));
  assert.equal(reconciled.products[1].estimatedCost, 36.38); // exact other supplier remains untouched
  assert.equal(reportProjection.projectReconciliationReport(reconciled, [rec]), reconciled);
  assert.deepEqual(reportProjection.projectReconciliationReport(copy(reconciled), [rec]), copy(reconciled));
  const head = { revision: '40', id: base.snapshot.id, version: 1, hash };
  const sealed = detail.sealDetailReport(materialized, { environment: 'STAGING', mode: 'real', period: month, head, sourcePin: hash, preparedAt: timestamp });
  const durable = detail.detailCacheReport(detail.validateDetailCacheRow(copy(sealed)));
  const summary = fast.prepareFastSummary(durable.businessBlocks as any, base.snapshot as any, '40', timestamp);
  const next = reportProjection.projectReconciliationReport(durable, [rec]);
  const finalSummary = reportProjection.projectReconciliationFastSummary(summary, durable, next);
  const presentation = runtime.sealRuntimePresentation(next, finalSummary, { revision: '40', sourceHash: hash, heads: [{ period: month, id: head.id, version: 1, hash, detailHash: sealed.reportHash, summaryHash: summary.projectionHash }] });
  assert.equal(runtime.validateRuntimePresentation(copy(presentation)).summary.selected.total.cost, total(materialized));
  assert.equal((presentation.report.clients as Row[])[0].contracts[0].cost, 80);
  assert.doesNotMatch(JSON.stringify(presentation), /datosOcrRaw|STAGING_FINANZAS_NO_CONTABILIZAR|SYNTH-DRIVE|SYNTH-ITEM/);
});

for (const [provider, key] of [['Cloud 101', 'CLOUD_101'], ['Google Workspace', 'GOOGLE_WORKSPACE'], ['Acens', 'ACENS']] as const) {
  for (const assigned of [true, false]) test(`${provider}: new source and multiple docs change exact group cost once; assigned=${assigned}`, async () => {
    const base = fixture(provider), row = document(provider), another = document(provider, 'SYNTH-SECOND', '20.00');
    const empty = (await materialReport(base, [])).report, first = (await materialReport(base, [row])).report, two = (await materialReport(base, [row, another])).report;
    assert.equal(total(first), total(empty)! - 20); assert.equal(total(two), total(empty));
    const rec = response([row, another], key, assigned), final = reportProjection.projectReconciliationReport(two, [rec]);
    assert.equal(total(final), total(two)); assert.equal(final.products[0].cost, assigned ? 100 : 0);
    assert.equal(contract(final).cost, assigned ? 100 : 0);
    assert(final.controls.structure);
    assert.equal(final.controls.structure.monthly[month].groupCostReconciliation.differenceCents, '0');
    assert.equal(final.controls.structure.monthly[month].amountCents, assigned ? '0' : '10000');
    assert.deepEqual(material.projectHumanInvoiceMaterial(material.projectHumanInvoiceMaterial(base, material.validatedHumanMaterialInvoices([row, another])), material.validatedHumanMaterialInvoices([row, another])), material.projectHumanInvoiceMaterial(base, material.validatedHumanMaterialInvoices([row, another])));
    const changed = document(provider, 'SYNTH-NEW', '90.00'), changedReport = (await materialReport(base, [changed])).report;
    assert.equal(total(changedReport), total(first)! + 10); assert.notEqual(changedReport.businessBlocks.source.sourceHash, first.businessBlocks.source.sourceHash);
    assert.equal(first.monthly.find((m: Row) => m.month === '2026-12').products[0].cost, 0);
  });
}

test('missing PDF and malformed/incomplete metadata never prove a native pool; no fake REAL unmatched exception', async () => {
  const row = document(), metadata = JSON.parse(row.datosOcrRaw);
  const invalid = [{ hasPdf: false }, { datosOcrRaw: '{bad' }, { lineasDetalle: '{bad' }, { datosOcrRaw: JSON.stringify({ ...metadata, humanVerified: 'true' }) },
    { datosOcrRaw: JSON.stringify({ ...metadata, netOnly: 1 }) }, { datosOcrRaw: JSON.stringify({ ...metadata, extraction: null }) }, { base: '81.00' },
    { copyOfId: 'COPY' }, { identityConflict: true }, { externalDuplicate: true }, { state: 'RECHAZADA' }, { quality: 'REVISAR_LECTURA' }];
  for (const patch of invalid) assert.deepEqual(material.validatedHumanMaterialInvoices([{ ...row, ...patch }]), []);
  const unchanged = (await materialReport(fixture(), [{ ...row, hasPdf: false }])).report;
  assert.equal(unchanged.products[0].estimatedCost, 100);
  assert.throws(() => reportProjection.projectReconciliationReport(fixture(), [response([row], 'CLOUD_101', true)]), /RECONCILIATION_SOURCE_POOL_UNPROVEN/);
  assert.throws(() => material.validatedHumanMaterialInvoices([row, copy(row)]), /DUPLICATE_DOCUMENT/);
  assert.throws(() => material.validatedHumanMaterialInvoices([row, { ...row, id: 'OTHER-ID' }]), /DUPLICATE_DOCUMENT/);
  const outside = document('Cloud 101', 'NEXT-YEAR', '80.00', '2027-01-02');
  assert.equal((await material.readHumanInvoiceMaterial(async () => [outside], '2026'))[0].serviceMonth, month);
});

test('source/provider/component/payer isolation and original product destinations survive material projection', async () => {
  const row = document('Google Workspace'), base = fixture('Google Workspace');
  const other = source('Templus (housing)', 36.38, { component: 'TEMPLUS' }), otherId = source('Acens', 7.07, { source: `factura:${row.id}:linea:0`, sourceId: row.id, status: 'REAL' });
  base.products[0].sources.push(other, otherId); Object.assign(base.products[0], { cost: 7.07, rawCost: 7.07, estimatedCost: 136.38, rawEstimatedCost: 136.38 });
  base.clients[0].contracts[0].costSources.push(other, otherId); Object.assign(contract(base), { cost: 7.07, rawCost: 7.07, estimatedCost: 136.38, rawEstimatedCost: 136.38 });
  const next = material.projectHumanInvoiceMaterial(base, material.validatedHumanMaterialInvoices([row]));
  assert.equal(next.products[0].cost, 87.07); assert.equal(next.products[0].estimatedCost, 36.38); assert(next.products[0].sources.some((s: Row) => s.provider === 'Acens' && s.amount === 7.07));
  assert.equal(contract(next).cost, 7.07); assert.equal(contract(next).estimatedCost, 36.38);
  const red = { ...product('Red propia', [other]), contractCode: 'RED', clientCode: 'RED', costSources: [other] }; next.clients.push({ clientCode: 'RED', income: 500, cost: 0, estimatedCost: 36.38, contracts: [red] });
  const projected = reportProjection.projectReconciliationReport(next, [response([row], 'GOOGLE_WORKSPACE', true, 'RED')]);
  assert.equal(projected.products[1].cost, 80); assert.equal(projected.products[0].cost, 7.07); assert.equal(projected.clients[1].contracts[0].cost, 80);
  assert.equal(projected.clients[1].contracts[0].estimatedCost, 36.38); assert.equal(projected.clients[1].contracts[0].costSources.find((s: Row) => s.reconciliation).provider, 'Google Workspace');
  assert.deepEqual(material.projectHumanInvoiceMaterial({ ...base, mode: 'contratado' }, material.validatedHumanMaterialInvoices([row])), { ...base, mode: 'contratado' });
});

test('unintegrated provider keys, Dacast legacy and van do not receive fabricated REAL coverage from material', () => {
  for (const provider of ['Dacast', 'Furgoneta', 'Cogent', 'Sheetgo', 'Nominalia']) assert.deepEqual(material.validatedHumanMaterialInvoices([document(provider)]), []);
  const sourceText = readFileSync(resolve(root, 'lib/rentabilidad/reconciliation-report.ts'), 'utf8');
  assert.match(sourceText, /if \(!matched\.length && !isManual && assigned\.some\(active\)\) throw/);
  const annual = readFileSync(resolve(root, 'lib/rentabilidad/annual-services-projection.ts'), 'utf8'); assert.match(annual, /f1f5324b-5624-469c-8b44-bcc6567766a1/);
});

test('Zoom audited native document retains service November/fiscal December and exact sale placement once', async () => {
  const row = document('Zoom'), metadata = JSON.parse(row.datosOcrRaw), lines = JSON.parse(row.lineasDetalle);
  metadata.extraction.lines[0].reference = 'Cliente sintético exacto'; lines[0].reference = 'Cliente sintético exacto';
  row.datosOcrRaw = JSON.stringify(metadata); row.lineasDetalle = JSON.stringify(lines);
  const human = material.validatedHumanMaterialInvoices([row]); assert.equal(human.length, 1);
  const sale: blocks.NativeSale = { id: 'factura:901', nativeId: 901, issuedId: null, number: 'ZOOM26/SYNTH', series: 'ZOOM', date: '2026-11-04', clientName: 'Cliente sintético exacto', idCliente: null, clientCode: 'OWN', base: '150.00', total: '150.00' };
  const costs = await meeting.readZoomInvoiceMonthCosts(async () => [], '2026', [sale], human);
  assert.equal(costs[month].cost, 80); assert.equal(costs['2026-12'].cost, null);
  assert.equal(costs[month].customerAllocations[0].purchases.length, 1);
  const raw = reconciliation.reconciliationInvoiceLines(row, 'ZOOM'), placed = placeReconciliationZoom(raw, [row], [sale], [], '2026');
  assert.equal(placed[0].month, month); assert.equal(placed[0].invoiceDate, '2026-12-03');
  assert.equal(placed[0].sale?.id, sale.id); assert.equal(placed[0].assignment?.target.kind, 'native_sale');
  const base = fixture('Zoom'); base.products[0] = { ...product('Zoom', []), cost: 80, rawCost: 80, knownCost: 80, sources: costs[month].sources, customerInvoices: costs[month].customerAllocations };
  const rec = reconciliation.buildReconciliationResponse({ provider: 'ZOOM', year: '2026' }, placed, [], [], true, [sale]);
  rec.nativeSales = [{ ...reconciliation.reconciliationNativeSaleEvidence(sale), clientName: sale.clientName, amountCents: types.moneyToCents(sale.base) }];
  assert.equal(rec.nativeSales[0].clientName, 'Cliente sintético exacto'); assert.equal(rec.nativeSales[0].amountCents, '15000');
  const projected = reportProjection.projectReconciliationReport(base, [rec]);
  assert.equal(projected.products[0].cost, 80); assert.equal(projected.products[0].sources.length, 1);
  assert.equal(projected.products[0].customerInvoices[0].purchases.length, 1);
});
