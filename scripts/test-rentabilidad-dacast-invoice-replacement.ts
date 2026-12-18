import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as annual from '../lib/rentabilidad/annual-services';
import * as projection from '../lib/rentabilidad/annual-services-projection';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { invoiceFieldsSchema, InvoiceIntakeError, type ValidatedInvoice } from '../lib/rentabilidad/invoice-helpers';
import { loadInvoiceStore, matrixProbe } from './test-rentabilidad-invoice-matrix';
import type * as AnnualStore from '../lib/rentabilidad/annual-services-store';

type Row = Record<string, any>;
const clone = <T>(value: T): T => structuredClone(value);
const oldId = projection.DACAST_LEGACY_INVOICE_ID;
const bankId = '13c60ed8-4044-4dee-bc25-c1b96b541a7d';
const root = resolve(import.meta.dirname, '..');
const compile = (text: string) => ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const oldInvoice = () => ({ id: oldId, proveedor: 'Dacast', numFactura: '231001', fecha: new Date('2026-10-08T00:00:00Z'), base: 1980,
  estado: 'PENDIENTE_REVISION', updatedAt: 'synthetic-original-v1', archivoUrl: 'https://tenant.sharepoint.com/old.pdf', oneDriveItemId: 'synthetic-old-item' });
const extraction = () => ({ humanVerified: true as const, currency: 'EUR' as const, total: '1781.15', lines: [{ description: 'Licencia anual Dacast sintética', netAmount: '1781.15' }] });
function inputFor(patch: Row = {}): ValidatedInvoice {
  const bytes = Buffer.from('%PDF-1.7\nSynthetic offline fixture, not a real invoice\n%%EOF');
  return { providerKey: 'DACAST', serviceMonth: '2026-10', invoiceNumber: '231328', invoiceDate: '2026-10-26', netAmount: '1781.15',
    reason: 'Sustitución explícita sintética offline, original no pagada', requestId: randomUUID(), expectedVersion: 0, sourceCurrency: 'EUR',
    replacementInvoiceId: oldId, extraction: extraction(), bytes, fileHash: createHash('sha256').update(bytes).digest('hex'), ...patch };
}
/** Reuse only the existing closed native SQL/ORM harness; do NOT import/run its
 * main or any of its battery. Actual native saga/store is loaded by its allowlist. */
function nativeProbe(): any {
  const text = readFileSync(resolve(root, 'scripts/test-rentabilidad-invoice-intake.ts'), 'utf8');
  const start = text.indexOf('function nativeProbe('), end = text.indexOf('\nasync function backendTests(', start);
  assert(start >= 0 && end > start);
  const mod = { exports: {} as any };
  vm.runInNewContext(compile(`type Row = Record<string, any>;\nexport ${text.slice(start, end)}`), {
    module: mod, exports: mod.exports, assert, clone, randomUUID, loadInvoiceStore, InvoiceIntakeError, Date, JSON,
  }, { timeout: 5000, filename: 'dacast-native-harness.cjs' });
  return mod.exports.nativeProbe({ invoices: [oldInvoice()] });
}
const storeText = readFileSync(resolve(root, 'lib/rentabilidad/annual-services-store.ts'), 'utf8');
function annualStore(): typeof AnnualStore {
  const mod = { exports: {} as typeof AnnualStore };
  const modules: Row = { './types': { RentabilidadError, sourceHash: (value: unknown) => sourceHash(clone(value)) }, './annual-services': annual,
    './annual-services-projection': projection, './bloques-reader': { businessBlocksStageConfigured: () => false } };
  vm.runInNewContext(compile(storeText), { module: mod, exports: mod.exports, Date, URL, structuredClone,
    require(name: string) { assert(Object.hasOwn(modules, name), `NO_REAL_IMPORT:${name}`); return modules[name]; },
    fetch() { assert.fail('NO_NETWORK'); } }, { timeout: 5000 });
  return mod.exports;
}
const headers = [{ id: 'synthetic-sale-october', number: 'CLL26/1740', date: '2026-10-01', client_code: '000001', id_cliente: 681, base: '2100' }];
function nativeRow(f: Row): Row {
  return { id: f.id, provider: f.proveedor, number: f.numFactura, date: f.fecha.toISOString().slice(0, 10), base: String(f.base), state: f.estado,
    quality: f.calidad ?? null, nature: f.naturalezaDocumento ?? null, copyOfId: f.copiaDeId ?? null, identityConflict: f.conflictoIdentidad ?? false,
    externalDuplicate: f.duplicadoExterno ?? false, lineasDetalle: f.lineasDetalle ?? null, datosOcrRaw: f.datosOcrRaw ?? null,
    authenticatedWebUrl: f.archivoUrl ?? null, pdfItemId: f.oneDriveItemId ?? null, pdfDriveId: f.oneDriveDriveId ?? null };
}
async function readSource(original: Row, candidates: Row[] = [], identity: Row = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read' }) {
  const calls: { sql: string; args: unknown[] }[] = [];
  const query = async (sql: string, args: unknown[] = []): Promise<Row[]> => {
    calls.push({ sql, args });
    assert.match(sql, /^SELECT\b/); assert.match(sql, /\bLIMIT \d+$/);
    assert.doesNotMatch(sql, /;|SELECT\s+\*|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|COPY|CALL)\b/i);
    if (sql.startsWith('SELECT current_database()')) return [identity];
    if (sql.includes('FROM facturas WHERE')) return clone(headers);
    if (sql.includes('FROM facturas_recibidas WHERE id::text=')) { assert.deepEqual(clone(args), [oldId, '231001', '2026-10-08']); return [Object.fromEntries(['id', 'number', 'date', 'base', 'state'].map(k => [k, original[k]]))]; }
    if (sql.includes('FROM facturas_recibidas WHERE num_factura=')) { assert.deepEqual(clone(args), ['231328', '2026-10-26']); assert.doesNotMatch(sql, /datos_ocr_raw\s*(?:::|->)/); return clone(candidates); }
    if (sql.includes('FROM movimientos_bancarios WHERE')) { assert.deepEqual(clone(args), [bankId, '2026-10-27']); return [{ id: bankId, operation_date: '2026-10-28', value_date: '2026-10-27', amount: '-1834.58', tercero: 'Dacast', conciliado: false, invoice_id: oldId, duplicate_id: null }]; }
    assert.fail(`UNKNOWN_SQL:${sql}`);
  };
  const source = await annualStore().readAnnualServiceSource(query, '2026-10', '2026-12-17');
  assert(source); return { source: clone(source), calls };
}
const legacy = () => [0, 1, 2, 3].map(n => ({ source: `factura:${oldId}:linea:${n}`, sourceId: oldId, amount: n ? 0 : 165, status: 'ESTIMADO', provider: 'Dacast' }));
function metric(income: number, cost: number, estimatedCost: number): Row {
  return { income, rawIncome: income, incomeRecurring: income, incomeOneOff: 0, cost, rawCost: cost, knownCost: cost,
    estimatedCost, rawEstimatedCost: estimatedCost, margin: income - cost - estimatedCost };
}
function report(): Row {
  const license = { ...metric(166.67, 0, 165), contractCode: '4922', clientCode: '1', clientCif: 'P2507000D', product: 'Dacast', costSources: legacy() };
  const support = { ...metric(100, 0, 0), contractCode: '4923', clientCode: '1', clientCif: 'P2507000D', product: 'Red propia', costSources: [] };
  const clients = [{ ...metric(266.67, 0, 165), clientCode: '1', contracts: [license, support] }];
  const products = [{ ...metric(166.67, 0, 165), product: 'Dacast', sources: legacy(), oneOffCost: 0, costRecurring: 0 }, { ...metric(100, 0, 0), product: 'Red propia', sources: [] }];
  const total = { ...metric(2100, 165, 165), knownCost: 0 }, block = { month: '2026-10', total: clone(total), blocks: [{ id: 'IO_TELECOM', ...clone(total) }] };
  return { mode: 'real', period: '2026-10', controls: { untouched: true }, clients, products, contracts: clone(clients[0].contracts),
    monthly: [{ month: '2026-10', clients: clone(clients), products: clone(products), consolidated: clone(total) }],
    summary: { month: clone(total) }, consolidated: { month: clone(total), byMonth: { '2026-10': clone(total) } },
    businessBlocks: { months: [block], selected: clone(block), ytd: { closedThrough: null, total: {}, blocks: [] } }, ledger: { income: 2100 } };
}
function projected(source: AnnualStore.DacastAnnualServiceSource, base = report()) {
  const dto = annual.buildAnnualServices(source);
  if (source.dacastInvoiceEvidence) projection.attachDacastInvoiceEvidence(dto, source.dacastInvoiceEvidence);
  const context = { environment: 'STAGING' as const, sourceHash: dto.controls.sourceHash,
    ...(source.dacastInvoiceEvidence ? { dacastInvoiceEvidence: source.dacastInvoiceEvidence } : {}) };
  return { dto, context, out: projection.projectAnnualServicesReport(base, dto, context) };
}
const planSource = (out: Row): Row => out.products[0].sources.find((s: Row) => s.source === 'annual-service:dacast:4922:2026-10');
async function replaced() {
  const probe = nativeProbe(), input = inputFor();
  const { bytes, fileHash, ...fields } = input; assert(invoiceFieldsSchema.safeParse(fields).success);
  const result = await probe.service.createInvoice(3, input);
  const state = probe.state(), old = state.invoices.find((f: Row) => f.id === oldId), next = state.invoices.find((f: Row) => f.id === result.invoiceId);
  return { probe, input, result, state, old, next };
}

test('nuevo flujo nativo explicit replacement: conserva original RECHAZADA, PDF humano 231328 validado+octubre; idempotente', async () => {
  const { probe, input, result, state, old, next } = await replaced();
  assert.equal(state.invoices.length, 2); assert.equal(old.estado, 'RECHAZADA');
  for (const [key, value] of Object.entries(oldInvoice())) if (!['estado', 'updatedAt'].includes(key)) assert.deepEqual(old[key], value);
  assert.equal(next.estado, 'VALIDADA'); assert.equal(next.calidad, 'VALIDA'); assert.equal(next.ocrCompletado, false);
  assert.equal(next.fecha.toISOString().slice(0, 10), '2026-10-26');
  const metadata = JSON.parse(next.datosOcrRaw); assert.equal(metadata.source, 'HUMAN_PANEL_METADATA_NOT_OCR'); assert.equal(metadata.serviceMonth, '2026-10'); assert.equal(metadata.humanVerified, true);
  assert.equal(state.periods[0].replacement_invoice_id, oldId); assert.equal(result.status, 'PENDIENTE_PUBLICACION');
  assert.equal(state.audit.filter((a: Row) => a.action === 'REPLACED').length, 1);
  assert.equal((await probe.service.createInvoice(3, input)).idempotent, true); assert.equal(probe.graphCalls.length, 1); assert.equal(probe.state().invoices.length, 2);
});

test('binding 231328 al MISMO plan: una sola fuente 1834.58, comisión incluida, fecha nueva, banco/confirmación intactos', async () => {
  const { old, next } = await replaced(), { source, calls } = await readSource(nativeRow(old), [nativeRow(next)]);
  assert.equal(calls.length, 5); assert.equal(source.nativeInvoice?.status, 'REFERENCIA');
  const base = report(), before = clone(base), { dto, context, out } = projected(source, base), s = planSource(out);
  assert.equal(s.invoiceId, next.id); assert.equal(s.invoiceDate, '2026-10-26'); assert.equal(s.serviceMonth, '2026-10');
  assert.equal(s.sourceId, bankId); assert.equal(s.sourceDate, '2026-10-28'); assert.equal(s.amount, 1834.58);
  assert.equal(s.serviceAmount, 1781.15); assert.equal(s.commissionAmount, 53.43); assert.equal(s.commissionIncluded, true);
  assert.equal(s.invoiceBinding.invoiceNetAmount, '1781.15'); assert.equal(s.invoiceBinding.evidenceOnly, true);
  assert.equal(out.products[0].sources.length, 1); assert.equal(out.clients[0].contracts[0].costSources.length, 1);
  assert.deepEqual(out.clients[0].contracts[0].costSources, out.products[0].sources);
  for (const cost of [out.products[0].cost, out.clients[0].contracts[0].cost, out.summary.month.cost, out.consolidated.month.cost, out.businessBlocks.selected.total.cost]) assert.equal(cost, 1834.58);
  assert.equal(out.products[0].estimatedCost, 0); assert.equal(out.controls.annualServicesFinancial.months[0].real, '183458');
  assert.equal(dto.contracts[0].costAmount, 1834.58); assert.deepEqual(dto.costConfirmation, source.costConfirmation);
  assert.equal(dto.charges[0].invoiceId, null); assert.equal(dto.charges[0].reconciled, false);
  assert.equal(dto.invoices.find(i => i.id === oldId)?.status, 'REFERENCIA'); assert.equal((dto.invoices.find(i => i.id === oldId) as any).nativeState, 'RECHAZADA');
  assert.equal(dto.invoices.find(i => i.id === next.id)?.status, 'REAL'); assert(dto.invoices.some(i => i.source === 'USER_DECLARATION' && i.currency === 'USD'));
  assert.deepEqual(base, before); assert.deepEqual(out.ledger, before.ledger); assert.deepEqual(projection.restoreAnnualServicesProjection(out), before);
  assert.deepEqual(projection.projectAnnualServicesReport(clone(out), dto, context), out);
  const legacySource = { ...source }; delete legacySource.dacastInvoiceEvidence;
  const without = projected(legacySource, before).out;
  assert.equal(without.summary.month.cost, out.summary.month.cost); assert.equal(planSource(without).invoiceId, null);
  assert.deepEqual(projection.projectAnnualServicesReport(clone(out), annual.buildAnnualServices(legacySource), { environment: 'STAGING', sourceHash: legacySource.sourceHash }), without);
});

test('sin native coverage/PDF/periodo/alias exacto: nunca binding REAL documental ni doble coste', async () => {
  const { old, next } = await replaced(), row = nativeRow(next);
  const changes: Row[] = [ { datosOcrRaw: null }, { datosOcrRaw: '{broken' }, { datosOcrRaw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-10' }) },
    { datosOcrRaw: JSON.stringify({ ...JSON.parse(row.datosOcrRaw), serviceMonth: '2026-11' }) },
    { datosOcrRaw: JSON.stringify({ ...JSON.parse(row.datosOcrRaw), extraction: { ...extraction(), total: '1834.58' } }) },
    { lineasDetalle: null }, { lineasDetalle: JSON.stringify([{ descripcion: 'wrong', importe: '1781.15', mesServicio: '2026-10', moneda: 'EUR' }]) },
    { pdfItemId: null }, { pdfDriveId: '' }, { authenticatedWebUrl: null }, { authenticatedWebUrl: 'https://evil.test/file.pdf' }, { authenticatedWebUrl: 'https://tenant.sharepoint.com/file.pdf?token=x' },
    { state: 'RECHAZADA' }, { quality: 'REVISAR_LECTURA' }, { copyOfId: oldId }, { identityConflict: true }, { externalDuplicate: true }, { nature: 'OTRO' },
    { date: '2026-10-08' }, { provider: 'Otro proveedor Dacast' }, { number: '231001' } ];
  for (const patch of changes) {
    const { source } = await readSource(nativeRow(old), [{ ...row, ...patch }]), { dto, out } = projected(source);
    assert.equal(planSource(out).invoiceId, null, JSON.stringify(patch)); assert.equal(out.summary.month.cost, 1834.58);
    assert(!dto.invoices.some(i => i.id === next.id && i.status === 'REAL'));
  }
  const duplicates = await readSource(nativeRow(old), [row, { ...row, id: randomUUID() }]); assert.equal(planSource(projected(duplicates.source).out).invoiceId, null);
  const saturated = await readSource(nativeRow(old), Array.from({ length: 20 }, () => row)); assert.equal(planSource(projected(saturated.source).out).invoiceId, null);
  for (const label of ['Dacast', 'Dacast Inc.', 'Dacast, Inc. And Ltd']) assert.equal(projection.aliasDacast(label), true);
  for (const label of ['Dacast reseller', 'not Dacast', 'Dacastx', null]) assert.equal(projection.aliasDacast(label), false);
});

test('neto humano válido no arbitrario: sólo servicio1781.15 o total1834.58 con comisión53.43 explícita', async () => {
  const { old, next } = await replaced(), row = nativeRow(next);
  const withLines = (base: string, lines: { description: string; netAmount: string }[]) => ({ ...row, base,
    datosOcrRaw: JSON.stringify({ ...JSON.parse(row.datosOcrRaw), extraction: { humanVerified: true, currency: 'EUR', total: base, lines } }),
    lineasDetalle: JSON.stringify(lines.map(l => ({ descripcion: l.description, importe: l.netAmount, mesServicio: '2026-10', moneda: 'EUR' }))) });
  for (const [base, lines] of [
    ['1781.14', [{ description: 'Servicio', netAmount: '1781.14' }]],
    ['1834.58', [{ description: 'Total sin desglose de comisión', netAmount: '1834.58' }]],
    ['1834.58', [{ description: 'Servicio', netAmount: '1781.15' }, { description: 'Otro concepto', netAmount: '53.43' }]],
  ] as [string, { description: string; netAmount: string }[]][]) {
    const { source } = await readSource(nativeRow(old), [withLines(base, lines)]), { out } = projected(source);
    assert.equal(planSource(out).invoiceId, null); assert.equal(out.summary.month.cost, 1834.58);
  }
  const { source } = await readSource(nativeRow(old), [withLines('1834.58', [
    { description: 'Servicio anual Dacast', netAmount: '1781.15' }, { description: 'Comisión de servicio', netAmount: '53.43' },
  ])]), { out } = projected(source), s = planSource(out);
  assert.equal(s.invoiceId, next.id); assert.equal(s.invoiceBinding.invoiceNetBasis, 'CONFIRMED_SERVICE_AND_EXPLICIT_COMMISSION');
  assert.equal(s.amount, 1834.58); assert.equal(out.summary.month.cost, 1834.58); assert.equal(out.products[0].sources.length, 1);
});

test('sin rechazo explícito no consulta replacement; legacy exacto conserva hash, DTO y guards', async () => {
  const old = nativeRow(oldInvoice()), { source, calls } = await readSource(old);
  assert.equal(calls.length, 4); assert.equal(source.dacastInvoiceEvidence, undefined);
  assert.deepEqual(source.nativeInvoice, { id: oldId, number: '231001', date: '2026-10-08', amount: 1980, status: 'PENDIENTE' });
  const charges = [{ id: bankId, operation_date: '2026-10-28', value_date: '2026-10-27', amount: '-1834.58', tercero: 'Dacast', conciliado: false, invoice_id: oldId, duplicate_id: null }];
  assert.equal(source.sourceHash, sourceHash({ headers, invoices: [Object.fromEntries(['id', 'number', 'date', 'base'].map(k => [k, old[k]]))], charges, costConfirmation: source.costConfirmation, policy: 'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD' }));
  const { dto, out } = projected(source); assert.equal(dto.invoices.length, 2); assert.equal(planSource(out).invoiceId, null);
  assert.deepEqual(planSource(out).replacesSources, [0, 1, 2, 3].map(n => `factura:${oldId}:linea:${n}`));
  const bad = report(); bad.products[0].sources[0].source = `factura:${oldId}:linea:4`; assert.throws(() => projected(source, bad), /SOURCE_SEMANTIC_UNKNOWN/);
  const original = report(); assert.equal(projection.projectAnnualServicesReport(original, dto, { environment: 'PRODUCTION', sourceHash: source.sourceHash }), original);
  for (const patch of [{ db: 'production' }, { usr: 'other' }, { ro: 'off' }, { isolation: 'read committed' }]) await assert.rejects(() => readSource(old, [], { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read', ...patch }), /RENTABILIDAD_STAGING_REQUIRED/);
  assert.equal(await annualStore().readAnnualServiceSource(async () => assert.fail('INVALID_MONTH_NO_SQL'), '2027-10', '2026-12-17'), null);
  const noCoverage = nativeProbe(); await assert.rejects(() => noCoverage.service.createInvoice(3, inputFor({ extraction: undefined })), (e: any) => e.code === 'INVOICE_REPLACEMENT_HUMAN_COVERAGE_REQUIRED'); assert.equal(noCoverage.graphCalls.length, 0); assert.equal(noCoverage.state().invoices[0].estado, 'PENDIENTE_REVISION');
});

test('matriz nativa: cobertura+publicación obligatorias; Dacast pendiente del binding anual por invoiceId, no sourceId bancario', async () => {
  const { state, next, old } = await replaced(), p = state.periods[0];
  const period = { provider_key: 'DACAST', service_month: p.service_month, version: p.version, currency: 'EUR', net_cents: p.net_cents, human_verified: p.human_verified, extraction: p.extraction, revision: p.revision,
    id: next.id, num_factura: next.numFactura, date: '2026-10-26', estado: next.estado, calidad: next.calidad, copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', authenticated_web_url: next.archivoUrl };
  const document = { id: oldId, proveedor: old.proveedor, num_factura: '231001', date: '2026-10-08', base: '1980', estado: 'RECHAZADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', lineas_detalle: null, datos_ocr_raw: null, archivo_url: old.archivoUrl };
  const options = { requirements: [{ provider_key: 'DACAST', due_months: [10], estimated_cents: '183458', estimate_basis: 'SYNTHETIC_ANNUAL_PLAN' }], periods: [period], documents: [document], revision: String(state.revision) };
  assert.equal((await matrixProbe(options).cell('DACAST')).status, 'PENDIENTE_PUBLICACION');
  const real = await matrixProbe({ ...options, published: true }).cell('DACAST'); assert.equal(real.status, 'ESTIMADO'); assert.match(real.notice, /integración documental pendiente/); assert.equal(real.invoices.length, 2);
  assert.equal(real.invoices.find(i => i.id === oldId)?.imputable, false); assert.equal(real.invoices.find(i => i.id === next.id)?.imputable, true); assert.equal(real.invoices.find(i => i.id === next.id)?.date, '2026-10-26');
  assert.equal((await matrixProbe({ ...options, published: true, periods: [{ ...period, human_verified: false, extraction: null }] }).cell('DACAST')).status, 'ESTIMADO');
});

test('productor durable pasa la evidencia anual al proyector y al runtime; coste único confirmado', async () => {
  const {old,next}=await replaced(),{source}=await readSource(nativeRow(old),[nativeRow(next)]);
  const file=readFileSync(resolve(root,'lib/rentabilidad/runtime-presentation-stage-producer.ts'),'utf8'),mod={exports:{} as any};
  const periods=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`),seals:Row[]=[];
  const modules:Row={
    './bloques-reader':{},'./types':{sourceHash},'./detail-cache-store':{},'./fast-summary':{},'./bloques':{},'./runtime-presentation-store':{},
    './runtime-presentation':{sealRuntimePresentation:(r:Row,s:Row,origin:Row)=>{seals.push({r,s,origin});return {report:r};}},
    './derived-publication-jobs':{},'./pr25-panel-context':{},'./annual-services-store':{},'./annual-services':annual,
    './annual-services-projection':projection,'./reconciliation-report':{projectReconciliationReport:(r:Row)=>r,projectReconciliationFastSummary:(s:Row)=>s},
    './billed-income-projection':{projectBilledIncomeReport:(r:Row)=>r},'./red-componentes-store':{},'./red-componentes':{},'./red-cost-presentation':{},
    './staging-classification':{},'./staging-documentary':{projectStagingDocumentaryReports:(r:Row[])=>r}
  };
  vm.runInNewContext(compile(file),{module:mod,exports:mod.exports,Date,URL,structuredClone,require(name:string){assert(Object.hasOwn(modules,name),`NO_EXTERNAL_PRODUCER_IMPORT:${name}`);return modules[name];}},{timeout:5000});
  const native=periods.map(period=>{const r=report();r.period=period;r.monthly[0].month=period;r.businessBlocks.months[0].month=period;r.businessBlocks.selected=clone(r.businessBlocks.months[0]);return r;});
  const bases=native.map(r=>({...clone(r),monthly:native.map(m=>clone(m.monthly[0])),businessBlocks:{...clone(r.businessBlocks),months:native.map(m=>clone(m.businessBlocks.selected))},
    consolidated:{...clone(r.consolidated),byMonth:Object.fromEntries(native.map(m=>[m.period,clone(m.consolidated.month)]))}}));
  const inputs={context:null,annual:source,red:[],responses:[],summaries:periods.map(period=>({period,revision:'50',ytd:{closedThrough:period}}))};
  const output=mod.exports.projectStageRuntimePresentations(bases,inputs,{revision:'50'});
  assert.equal(output.length,12);assert.equal(seals.length,12);
  const october=output[9].report,s=planSource(october);
  assert.equal(s.invoiceId,next.id);assert.equal(s.sourceId,bankId);assert.equal(s.amount,1834.58);
  assert.equal(s.invoiceBinding.confirmedCostUnchanged,true);assert.equal(s.invoiceBinding.bankReconciliationUnchanged,true);
  assert.equal(october.products[0].sources.length,1);assert.equal(october.products[0].cost,1834.58);
});
