import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { calculateReport, economicSourceHash, attachRentabilidadBusinessBlocks } from '../lib/rentabilidad/report';
import { INITIAL_COST_RULES } from '../lib/rentabilidad/defaults';
import { STAGING_SERVICES_DEVENGO_POLICY, serviceMoneyToCents } from '../lib/rentabilidad/devengo-servicios';
import type { ServicePeriodEvidence } from '../lib/rentabilidad/devengo-servicios';

// Fixtures SYNTH exclusivamente: no importaciones/rebuild/DB/ISP/red/env, no facturas reales ni datos personales.
const policy = STAGING_SERVICES_DEVENGO_POLICY;
const input = () => ({ contracts: [] as any[], lines: [] as any[], costs: [] as any[], rules: [] as any[], references: [], decisions: [] });
const extra = (fields: any = {}) => ({ stagingServicePolicy: policy, invoices: [], series: [], ...fields });
const product = (report: any, name: string) => report.products.find((p: any) => p.product === name);
const coverage = (report: any, name: string) => report.serviceDevengo.products.find((p: any) => p.product === name);
const period = (start = '2026-11-01', end = '2026-11-30', cycleMonths: 1 | 3 | 6 | 12 = 1): ServicePeriodEvidence => ({ start, end, endInclusive: true, validated: true, evidence: 'SYNTH-EXPLICIT-ORIGINAL-REVIEW', cycleMonths });
function contract(i: any, provider: string, code = 'SYNTH-CONTRACT', productName?: string) {
  i.contracts.push({ contractCode: code, clientCode: `SYNTH-CLIENT:${code}`, clientName: 'Cliente sintético', provider, ...(productName ? { product: productName } : {}), tariff: 'SYNTH servicio', price: '120', periodicityMonths: 1, active: true, startDate: '2026-01-01' });
}
function line(i: any, code = 'SYNTH-CONTRACT', fields: any = {}) {
  i.lines.push({ id: `SYNTH-LINE:${code}`, contractCode: code, month: '2026-11', date: '2026-11-05', baseAmount: '40.01', periodicityMonths: 1, concept: 'SYNTH cuota', ...fields });
}
const received = (fields: any = {}) => ({ id: 'SYNTH-RECEIPT', provider: 'Westelco', numFactura: 'SYNTH-R1', date: '2026-10-01', base: '120.01', estado: 'CONTABILIZADA', ...fields });
const head = (fields: any = {}) => ({ id: 'SYNTH-HEAD', serie: 'ZOOM', number: 'SYNTH-ZOOM26/1', date: '2026-10-20', base: '149.90', invoiceDetail: null, collectionDate: null, ...fields });

test('SYNTH legacy por defecto intacto, opt-in no concede REAL sin revisión explícita', () => {
  const i = input(); contract(i, 'Acens'); line(i, 'SYNTH-CONTRACT', { month: '2026-07', date: '2026-07-01', periodicityMonths: 12, baseAmount: '120', concept: 'Panda anual' });
  const invoices = [received({ provider: 'Acens', base: '120', lineasDetalle: [{ descripcion: 'Panda 1 year', importeNeto: '120' }] })];
  const old = calculateReport(i, '2026-11', 'real', { invoices });
  assert.equal(product(old, 'Acens').income, 10);
  assert.equal('serviceDevengo' in old, false);
  const same = calculateReport(i, '2026-11', 'real', { invoices, approvedPeriods: {}, validatedSourceKeys: [] });
  assert.deepEqual({ ...same, generatedAt: null }, { ...old, generatedAt: null });
  const modern = calculateReport(i, '2026-11', 'real', extra({ invoices }));
  assert.equal(product(modern, 'Acens').income, null);
  assert.equal(product(modern, 'Acens').cost, null);
  assert.equal(product(modern, 'Acens').rawIncome, null);
  assert.equal(modern.summary.month.margin, null);
  assert.equal(coverage(modern, 'Acens').observedIncome, 120);
  assert.equal(coverage(modern, 'Acens').knownLegacyIncome, 10);
});

test('SYNTH Acens etiquetas anuales julio no /12 noviembre ni ratios ni relleno mensual', () => {
  const i = input();
  for (const [code, amount, signed] of [['SYNTH-2386', '79.92', '841.20'], ['SYNTH-5225', '44.85', '2018.25']]) {
    contract(i, 'Acens', code); i.contracts.at(-1).price = signed;
    line(i, code, { baseAmount: amount, periodicityMonths: 12, month: '2026-07', date: '2026-07-01', concept: 'Panda anual' });
  }
  const before = JSON.stringify(i), r = calculateReport(i, '2026-11', 'real', extra());
  assert.equal(JSON.stringify(i), before);
  assert.equal(product(r, 'Acens').income, null);
  assert.equal(coverage(r, 'Acens').knownIncome, 0);
  assert.equal(coverage(r, 'Acens').observedIncome, 124.77);
  assert.equal(coverage(r, 'Acens').knownLegacyIncome, 10.4);
  assert(coverage(r, 'Acens').notes.some((n: string) => n.includes('conflictivos')));
  assert(r.contracts.every((c: any) => c.rawIncome === null && c.margin === null));
});

test('SYNTH Acens periodicidad1 sólo mes registrado y nunca repetición por contrato', () => {
  const i = input(); contract(i, 'Acens'); line(i, 'SYNTH-CONTRACT', { periodicityMonths: 1 });
  const r = calculateReport(i, '2026-11', 'real', extra());
  assert.equal(product(r, 'Acens').income, 40.01);
  assert.equal(r.monthly[11].products.find((p: any) => p.product === 'Acens').income, 0);
  assert.equal(product(r, 'Acens').cost, null);
  assert.equal(product(r, 'Acens').marginPct, null);
  assert.equal(r.clients[0].cost, null);
});

test('SYNTH recibida pendiente no REAL incluso con periodo/keys explícitos', () => {
  const i = input(); contract(i, 'Acens'); line(i);
  const key = 'factura:SYNTH-RECEIPT:linea:0';
  const r = calculateReport(i, '2026-11', 'real', extra({ invoices: [received({ provider: 'Acens', estado: 'PENDIENTE_REVISION' })], approvedPeriods: { [key]: period() }, validatedSourceKeys: [key] }));
  assert.equal(product(r, 'Acens').cost, null);
  assert.equal(product(r, 'Acens').rawCost, null);
  assert.equal(coverage(r, 'Acens').observedCost, 120.01);
  assert.equal(r.serviceDevengo.operations.find((o: any) => o.cost)?.cost.state, 'PENDIENTE');
  assert.equal(r.serviceDevengo.operations.find((o: any) => o.cost)?.cost.amountInMonthCents, null);
});

test('SYNTH UNALLOCATED validado permanece producto y jamás reparto REVENUE al cliente', () => {
  const i = input(); contract(i, 'Acens', 'SYNTH-A'); contract(i, 'Acens', 'SYNTH-B'); line(i, 'SYNTH-A'); line(i, 'SYNTH-B', { baseAmount: '800' });
  // SYNTH decisión explícita: este fixture sólo espera Acens, no una segunda familia TSOL sin factura.
  i.rules = INITIAL_COST_RULES.map(r => r.key === 'cost-initial:telefonica-soluciones' ? { ...r, active: false } : r);
  const key = 'factura:SYNTH-RECEIPT:linea:0';
  const r = calculateReport(i, '2026-11', 'real', extra({ invoices: [received({ provider: 'Acens' })], approvedPeriods: { [key]: period() }, validatedSourceKeys: [key] }));
  assert.equal(product(r, 'Acens').cost, 120.01);
  assert.equal(product(r, 'Acens').unallocatedCost, 120.01);
  assert(r.contracts.every((c: any) => c.cost === null && c.knownCost === 0 && c.costSources.length === 0));
  assert.equal(coverage(r, 'Acens').knownCost, 120.01);
});

test('SYNTH Zoom cabezas canónicas, periodo ausente NULL no 0 y candidato Otros excluido sin FK', () => {
  const i = input(); contract(i, '', 'SYNTH-5335'); line(i, 'SYNTH-5335', { concept: 'ZOOM PRO ANUAL', date: '2026-10-20', month: '2026-10', periodicityMonths: 12, baseAmount: '149.90' });
  const e = extra({ serviceIncomeInvoices: [head()], series: [{ serie: 'ZOOM', month: '2026-10', amount: '149.90', rows: 1 }] });
  const before = JSON.stringify({ i, e }), r = calculateReport(i, '2026-11', 'real', e);
  assert.equal(JSON.stringify({ i, e }), before);
  assert.equal(product(r, 'Zoom').income, null);
  assert.equal(product(r, 'Zoom').rawIncome, null);
  assert.equal(product(r, 'Otros').income, 0);
  assert.equal(r.summary.month.income, null);
  assert.equal(coverage(r, 'Zoom').observedIncome, 149.90);
  assert.equal(r.serviceDevengo.operations.filter((o: any) => o.canonical && o.income).length, 1);
  const candidate = r.serviceDevengo.operations.find((o: any) => !o.canonical);
  assert.equal(candidate.overlap, 'UNKNOWN'); assert.equal(candidate.income.amountCents, '14990');
  assert.equal(r.contracts[0].serviceIncomeExcluded, true);
  assert.equal(r.contracts[0].knownIncome, 0);
});

test('SYNTH Zoom anual fecha literal de cabecera no prueba ventana y detalle candidato no es OCR validado', () => {
  const e = extra({ serviceIncomeInvoices: [head({ concepto: 'Annual 2026-10-20 a 2027-10-19', invoiceDetail: JSON.stringify([{ descripcion: 'Annual 2026-10-20 a 2027-10-19', importeNeto: '149.90' }]) })] });
  const r = calculateReport(input(), '2026-11', 'real', e);
  assert.equal(product(r, 'Zoom').income, null);
  const leg = r.serviceDevengo.operations[0].income;
  assert.equal(leg.window.validated, false); assert.equal(leg.window.endInclusive, null);
  assert.equal(leg.amountInMonthCents, null);
  const header = calculateReport(input(), '2026-11', 'real', extra({ serviceIncomeInvoices: [head({ concepto: 'Annual 2026-10-20 a 2027-10-19' })] }));
  assert.equal(header.serviceDevengo.operations[0].income.window, null);
});

test('SYNTH Zoom detalle FK reconciliado único, 12 ciclos exactos y fechas financieras independientes', () => {
  const key = 'facturas:SYNTH-HEAD:linea:0';
  const h = head({ date: '2026-10-20T12:13:14Z', collectionDate: '2026-12-05T03:04:05Z', invoiceDetail: [{ descripcion: 'SYNTH annual', importeNeto: '149.90', privateText: 'SYNTH-NO-PUBLIC-DETAIL' }] });
  const e = extra({ serviceIncomeInvoices: [h], approvedPeriods: { [key]: period('2026-10-20', '2027-10-19', 12) }, validatedSourceKeys: [key] });
  const r = calculateReport(input(), '2026-11', 'real', e), leg = r.serviceDevengo.operations[0].income;
  assert.equal(leg.state, 'REAL'); assert.equal(leg.invoiceDate, h.date); assert.equal(leg.collectionDate, h.collectionDate); assert.equal(leg.transferDate, null);
  assert.equal(serviceMoneyToCents(String(product(r, 'Zoom').income)), leg.amountInMonthCents);
  assert.equal(coverage(r, 'Zoom').observedIncome, 149.90);
  assert.equal(r.serviceDevengo.operations.filter((o: any) => o.income).length, 1);
  assert.equal(JSON.stringify(r.serviceDevengo).includes('SYNTH-NO-PUBLIC-DETAIL'), false);
  const later = calculateReport(input(), '2026-11', 'real', { ...e, serviceIncomeInvoices: [{ ...h, collectionDate: '2029-01-01', transferDate: '2028-01-01' }] });
  assert.equal(product(later, 'Zoom').income, product(r, 'Zoom').income);
});

test('SYNTH céntimos exactos antes de DTO, total enorme no se presenta como cero', () => {
  const i = input(); contract(i, 'Acens'); line(i, 'SYNTH-CONTRACT', { baseAmount: '9007199254740993.99' });
  const r = calculateReport(i, '2026-11', 'real', extra());
  assert.equal(r.serviceDevengo.operations[0].income.amountCents, '900719925474099399');
  assert.equal(product(r, 'Acens').income, null);
  assert.equal(coverage(r, 'Acens').knownIncome, null);
  assert.equal(coverage(r, 'Acens').observedIncome, null);
  const fractional = input(); contract(fractional, 'Acens'); line(fractional, 'SYNTH-CONTRACT', { baseAmount: '1.005' });
  const f = calculateReport(fractional, '2026-11', 'real', extra());
  assert.equal(f.serviceDevengo.operations[0].income.amountCents, '101');
  assert.equal(product(f, 'Acens').income, 1.01);
});

test('SYNTH detalle no cuadrado y Annual sin fechas preservan observados, coste completo NULL', () => {
  const r = calculateReport(input(), '2026-11', 'real', extra({ invoices: [received({ lineasDetalle: [{ descripcion: 'SYNTH Annual 1 year', importeNeto: '99' }] })], serviceIncomeInvoices: [head({ invoiceDetail: [{ descripcion: 'SYNTH annual', importeNeto: '199.90' }] })] }));
  assert.equal(product(r, 'Zoom').cost, null);
  assert.equal(product(r, 'Zoom').income, null);
  assert.equal(coverage(r, 'Zoom').observedIncome, 149.90);
  assert(r.alerts.some((a: any) => a.type === 'DETALLE_NO_CUADRA'));
  assert.equal(r.serviceDevengo.operations.find((o: any) => o.income)?.income.state, 'CONFLICTO');
});

test('SYNTH Cloud101 y Google no /12 ciego; ventanas explícitas independientes de facturación', () => {
  for (const name of ['Cloud 101', 'Google Workspace']) {
    const i = input(); contract(i, name); line(i, 'SYNTH-CONTRACT', { baseAmount: '120.01', periodicityMonths: 12 });
    const pending = calculateReport(i, '2026-11', 'real', extra());
    assert.equal(product(pending, name).income, null); assert.equal(product(pending, name).cost, null);
    const key = 'linea:SYNTH-LINE:SYNTH-CONTRACT';
    const reviewed = calculateReport(i, '2026-11', 'real', extra({ approvedPeriods: { [key]: period('2026-11-01', '2027-10-31', 12) }, validatedSourceKeys: [key] }));
    assert.equal(product(reviewed, name).income, 10.01);
  }
});

test('SYNTH hash opt-in incluye policy/reglas efectivas/fuentes/periodo/validación; legacy ignora extras nuevos', () => {
  const i = input(), a = extra({ serviceIncomeInvoices: [head()] }), old = economicSourceHash(i, {});
  assert.equal(economicSourceHash(i, { serviceIncomeInvoices: [head()], approvedPeriods: { SYNTH: period() }, validatedSourceKeys: ['SYNTH'] }), old);
  const h = economicSourceHash(i, a); assert.notEqual(h, old);
  assert.notEqual(economicSourceHash(i, { ...a, stagingServicePolicy: { ...policy, annualAllocation: 'DAILY' } }), h);
  assert.notEqual(economicSourceHash(i, { ...a, approvedPeriods: { SYNTH: period() } }), h);
  assert.notEqual(economicSourceHash(i, { ...a, validatedSourceKeys: ['SYNTH'] }), h);
  assert.notEqual(economicSourceHash(i, { ...a, serviceIncomeInvoices: [head({ base: '149.91' })] }), h);
  assert.equal(economicSourceHash(i, { ...a, generatedAt: 'SYNTH', serviceIncomeInvoices: [{ ...head(), updatedAt: 'SYNTH' }] }), h);
  assert.equal(economicSourceHash(i, { ...a, validatedSourceKeys: ['SYNTH-B', 'SYNTH-A'] }), economicSourceHash(i, { ...a, validatedSourceKeys: ['SYNTH-A', 'SYNTH-B'] }));
  assert.throws(() => calculateReport(i, '2026-11', 'real', { ...a, stagingServicePolicy: { ...policy, environment: 'production' } }), /UNAPPROVED_SERVICE_POLICY/);
});

test('SYNTH custom reglas preservadas y Acens mensual forzado sólo opt-in', () => {
  const i = input(); i.rules = [{ key: 'SYNTH-CUSTOM', type: 'costRule', provider: 'Acens', product: 'Acens', period: 'YEAR', priority: 700, allocation: 'DIRECT', active: true }];
  const r = calculateReport(i, '2026-11', 'real', extra({ invoices: [received({ provider: 'Acens', base: '120', lineasDetalle: [{ descripcion: 'SYNTH mensual', importeNeto: '120' }] })] }));
  assert.deepEqual(r.rules, i.rules); assert.equal(r.serviceDevengo.policyId, policy.id);
  assert.equal(INITIAL_COST_RULES.find(r => r.key === 'cost-initial:panda-acens')?.period, 'ANUAL');
});

test('SYNTH contrato async: guard attachment fuera staging/sin meses devuelve sin lecturas ni escrituras', async () => {
  const r = { period: '2026-11', mode: 'real', monthly: [] };
  assert.deepEqual(await attachRentabilidadBusinessBlocks(r), r);
  const source = readFileSync(new URL('../lib/rentabilidad/report.ts', import.meta.url), 'utf8');
  assert.match(source, /assertImputacionesRuntime\(\);\s*const stagingServicePolicy=STAGING_SERVICES_DEVENGO_POLICY/);
  assert.match(source, /return attachRentabilidadBusinessBlocks\(compactReportPresentation/);
  assert.match(source, /return attachRentabilidadBusinessBlocks\(\{\.\.\.report,snapshot\}\)/);
  const get = source.slice(source.indexOf('export async function getRentabilidadReport'));
  assert.doesNotMatch(get, /saveSnapshot|ensureExceptions|appendRun|prepareRentabilidadSources/);
  for (const field of ['fr.estado', 'fr.calidad', 'fr.naturaleza_documento', 'fr.copia_de_id', 'fr.conflicto_identidad', 'fr.duplicado_externo', 'e.lineas AS "invoiceDetail"', 'e.factura_isp_id=f.id', 'e.fecha_cobro']) assert(source.includes(field));
});

// Paquete privado opcional: SHA antes de usar datos. Sólo id/fecha/base/estado y detalle
// existente; nunca imprime/copía originales, clientes, OCR completo ni datos personales.
const arg = process.argv.indexOf('--evidence-dir');
const evidenceDir = arg >= 0 ? resolve(process.argv[arg + 1]) : resolve(process.cwd(), '../plan-rentabilidad-20261203/privado');
const available = existsSync(resolve(evidenceDir, 'dataset-manifest.json'));
if (arg >= 0 && !available) throw Error('OFFLINE_EVIDENCE_NOT_FOUND');
test('REAL offline SHA: diez cabeceras Zoom 34552.13 una representación, noviembre NULL no /12', { skip: !available }, () => {
  const name = 'staging-issued-invoices-2026.json', bytes = readFileSync(resolve(evidenceDir, name));
  const manifest = JSON.parse(readFileSync(resolve(evidenceDir, 'dataset-manifest.json'), 'utf8'));
  const entry = manifest.datasets.find((d: any) => d.path.endsWith(`/${name}`));
  assert(entry); assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
  const rows = JSON.parse(bytes.toString('utf8')).records.filter((r: any) => r.serie_factura === 'ZOOM');
  assert.equal(rows.length, 10);
  const native = rows.map((r: any) => ({ id: r.id, serie: r.serie_factura, number: r.numero_documento, date: r.fecha_factura, base: r.base_isp, invoiceDetail: r.lineas, estado: r.estado, collectionDate: r.factura_emitida_id ? r.fecha_cobro : null, transferDate: null }));
  const r = calculateReport(input(), '2026-11', 'real', extra({ serviceIncomeInvoices: native }));
  assert.equal(coverage(r, 'Zoom').observedIncome, 34552.13);
  assert.equal(r.serviceDevengo.operations.filter((o: any) => o.canonical && o.income).length, 10);
  assert.equal(product(r, 'Zoom').income, null); assert.equal(product(r, 'Zoom').rawIncome, null);
  assert.equal(product(r, 'Zoom').cost, null); assert.equal(r.summary.month.margin, null);
  assert(r.serviceDevengo.operations.every((o: any) => !o.income || o.income.amountInMonthCents === null));
});
