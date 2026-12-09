import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAnnualServices, type AnnualServiceSource } from '../lib/rentabilidad/annual-services';
import { ANNUAL_SERVICES_PROJECTION_VERSION, DACAST_LEGACY_INVOICE_ID, projectAnnualServicesReport, restoreAnnualServicesProjection, type AnnualServicesProjectionSource } from '../lib/rentabilidad/annual-services-projection';

type Row = Record<string, any>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const cents = (n: number) => Math.round(n * 100);
const invoice = DACAST_LEGACY_INVOICE_ID;
const source: AnnualServiceSource = {
  sourceHash: 'a'.repeat(64), selectedMonth: '2026-11', asOfDate: '2026-12-09', nativeCustomerId: 681,
  nativeInvoice: { id: invoice, number: '231001', date: '2026-10-08', amount: 1980 },
  declaredInvoice: { number: '231328', date: '2026-10-26', amount: 1980, currency: 'USD', periodStart: '2026-10-26', periodEnd: '2027-10-26' },
  bankCharge: { id: '13c60ed8-4044-4dee-bc25-c1b96b541a7d', operationDate: '2026-10-28', valueDate: '2026-10-27', amount: -1834.58, merchant: 'Dacast', cardLast4: '6440' },
  costConfirmation: { amount: 1834.58, serviceAmount: 1781.15, commissionAmount: 53.43, currency: 'EUR', month: '2026-10', confirmedBy: 'VICTOR', confirmedAt: '2026-12-09T23:22:20+01:00' },
  lines: [{ contractCode: '4922', invoiceNumber: 'CLL26/1740', month: '2026-10', amount: 2000, currency: 'EUR', role: 'LICENSE', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
    { contractCode: '4923', invoiceNumber: 'CLL26/1740', month: '2026-10', amount: 100, currency: 'EUR', role: 'SUPPORT', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' },
    { contractCode: '4923', invoiceNumber: 'CLL26/1934', month: '2026-11', amount: 100, currency: 'EUR', role: 'SUPPORT', source: 'NATIVE_HEADER_DECLARATION_MAP', state: 'DECLARADO' }], headerCandidates: [],
};
const dto = buildAnnualServices(source);
const current: AnnualServicesProjectionSource = { environment: 'STAGING', sourceHash: source.sourceHash };
const project = (r: Row, ctx = current) => projectAnnualServicesReport(r, dto, ctx);
const legacy = (amount = 165) => [0, 1, 2, 3].map(n => ({ source: `factura:${invoice}:linea:${n}`, sourceId: invoice, amount: n ? 0 : amount, status: 'ESTIMADO', provider: 'Dacast Inc' }));
const templus = (amount: number, month: string) => ({ source: 'AUTO_LAST_KNOWN_EXTERNAL', amount, status: 'ESTIMADO', provider: 'Templus (housing)', component: 'TEMPLUS', networkRule: `TEMPLUS:${month}` });
function metric(income: number, cost: number, estimated = 0): Row {
  return { income, rawIncome: income, cost, rawCost: cost, estimatedCost: estimated, rawEstimatedCost: estimated,
    knownCost: cost, margin: income - cost - estimated, marginPct: 1, provisionalMargin: income - cost - estimated, provisionalMarginPct: 1,
    incomeRecurring: income, incomeOneOff: 0, incomeIT: 0, pending: true, costPending: true,
    afterPersonal: income - cost - estimated - 10, afterPersonalCents: String(Math.round((income - cost - estimated - 10) * 100)),
    afterPersonalMarginPct: 1, personal: 10, personalPool: 10, contractedIncome: 166.67, rawContractedIncome: 2000 / 12, forecastIncome: 166.67,
    rawForecastIncome: 2000 / 12, contractedCost: null, contractedCostPending: true };
}
function fixture(): Row {
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const month = `2026-${String(i + 1).padStart(2, '0')}`, housing = (600 + i * 9) / 100;
    const contract = { ...metric(166.67, 0, 165 + housing), contractCode: '4922', clientCode: '1', clientCif: 'P2507000D', product: 'Dacast',
      rawIncome: 2000 / 12, costSources: [...legacy(), templus(housing, month)], hasCost: true, incomePending: false, pendingCost: true,
      reconciliationBase: { values: { unrelated: 'old' }, absent: [] }, unrelated: 'kept' };
    const support = { ...metric(100, 0, housing), contractCode: '4923', clientCode: '1', clientCif: 'P2507000D', product: 'Red propia', costSources: [templus(housing, month)] };
    const product = { ...metric(166.67, 0, 165), product: 'Dacast', contracts: 1, rawIncome: 2000 / 12, sources: legacy(), oneOffCost: 0, costRecurring: 0, marginRecurring: 1.67, forecastMargin: 1.67 };
    const client = { ...metric(266.67, 0, 165 + housing * 2), clientCode: '1', contracts: [contract, support] };
    const total = metric(10000, 1000 + 165, 0); total.estimatedCost = total.rawEstimatedCost = 165; total.knownCost = 1000;
    return { month, clients: [client], products: [product, { ...metric(100, 0, housing), product: 'Red propia', sources: [templus(housing, month)] }], consolidated: clone(total), total };
  });
  const november = monthly[10], global = november.total;
  const ytd = metric(110000, 12815); ytd.knownCost = 11000; ytd.estimatedCost = ytd.rawEstimatedCost = 1815;
  const blocks = monthly.map(m => ({ month: m.month, total: clone(m.total), blocks: [{ id: 'IO_TELECOM', ...clone(m.total) }, { id: 'OTHER', ...metric(0, 0) }] }));
  return { mode: 'real', period: '2026-11', controls: { sourceHash: 'sealed-synthetic', untouched: true }, clients: clone(november.clients), products: clone(november.products),
    contracts: clone(november.clients.flatMap(c => c.contracts)), monthly: monthly.map(({ total, ...m }) => m),
    summary: { month: clone(global), consolidated: clone(global), ioTelecom: clone(global), ytd: clone(ytd), consolidatedYtd: clone(ytd), consolidatedAnnual: clone(ytd), december: clone(monthly[11].total) },
    consolidated: { month: clone(global), ioTelecom: clone(global), ytd: clone(ytd), annual: clone(ytd), byMonth: Object.fromEntries(monthly.map(m => [m.month, clone(m.total)])) },
    businessBlocks: { months: blocks, selected: clone(blocks[10]), ytd: { closedThrough: '2026-11', total: clone(ytd), blocks: [{ id: 'IO_TELECOM', ...clone(ytd) }] } },
    serviceDevengo: { untouched: 'not license scope' }, references: { income: 1980, currency: null }, ledger: { income: 110000, headers: ['CLL26/1740'] } };
}
function target(r: Row): Row { return r.clients[0].contracts.find((k: Row) => k.contractCode === '4922'); }
function monthTarget(r: Row, month: string): Row { return target(r.monthly.find((m: Row) => m.month === month)); }
function product(r: Row): Row { return r.products.find((p: Row) => p.product === 'Dacast'); }

// All synthetic numbers below are test data, not substitutes for native evidence.
test('12 meses sintéticos: sustituye 1980 estimados por 1834.58 REAL una vez; YTD enero–noviembre sin diciembre', () => {
  const before = fixture(), r = project(before), all = r.controls.annualServicesFinancial.months;
  assert.equal(all.reduce((n: number, m: Row) => n + Number(m.real) + Number(m.estimated), 0), -14542);
  assert.equal(r.controls.annualServicesFinancial.ytdCostDeltaCents, '1958');
  assert.equal(cents(r.summary.ytd.cost) - cents(before.summary.ytd.cost), 1958);
  assert.equal(cents(r.summary.ytd.estimatedCost) - cents(before.summary.ytd.estimatedCost), -181500);
  assert.equal(cents(r.summary.ytd.knownCost) - cents(before.summary.ytd.knownCost), 183458);
  for (const m of r.monthly) {
    const k = target(m), expected = m.month === '2026-10' ? 2000 : 0;
    assert.equal(k.income, expected); assert.equal(k.rawIncome, expected); assert.equal(k.incomeRecurring, 0); assert.equal(k.incomeOneOff, expected);
    assert.equal(k.cost, m.month === '2026-10' ? 1834.58 : 0);
    assert.equal(k.costSources.filter((s: Row) => s.source.startsWith(`factura:${invoice}`)).length, 0);
    assert.equal(k.costSources.filter((s: Row) => s.status === 'REAL').length, m.month === '2026-10' ? 1 : 0);
  }
  assert.equal(r.controls.annualServicesFinancial.version, ANNUAL_SERVICES_PROJECTION_VERSION);
});

test('atribución octubre +1833.33; noviembre 0; preserva libro, cabeceras e ingresos businessBlocks', () => {
  const before = fixture(), r = project(before), october = r.monthly[9];
  assert.equal(cents(target(october).income) - cents(target(before.monthly[9]).income), 183333);
  assert.equal(target(r).income, 0); assert.equal(product(r).income, 0); assert.equal(product(october).income, 2000);
  assert.equal(product(october).oneOffCost, 1834.58); assert.equal(product(october).costRecurring, 0);
  assert.deepEqual(r.ledger, before.ledger); assert.deepEqual(r.references, before.references);
  for (let i = 0; i < 12; i++) {
    assert.equal(r.businessBlocks.months[i].total.income, before.businessBlocks.months[i].total.income);
    assert.equal(r.businessBlocks.months[i].blocks[0].income, before.businessBlocks.months[i].blocks[0].income);
  }
  for (const key of Object.keys(r.summary)) assert.equal(r.summary[key].income, before.summary[key].income);
});

test('Templus por mes y producto original, soporte real, contratado/forecast/devengo y reconciliationBase intactos', () => {
  const before = fixture(), r = project(before);
  for (let i = 0; i < 12; i++) {
    const a = before.monthly[i], b = r.monthly[i], k = target(b), old = target(a);
    assert.deepEqual(k.costSources.filter((s: Row) => s.component === 'TEMPLUS'), old.costSources.filter((s: Row) => s.component === 'TEMPLUS'));
    assert.equal(k.estimatedCost, old.costSources.find((s: Row) => s.component === 'TEMPLUS').amount);
    assert.deepEqual(b.clients[0].contracts[1], a.clients[0].contracts[1]);
    assert.deepEqual(b.products[1], a.products[1]);
    for (const field of ['rawContractedIncome', 'contractedIncome', 'forecastIncome', 'rawForecastIncome', 'contractedCost', 'reconciliationBase']) assert.deepEqual(k[field], old[field]);
  }
  assert.deepEqual(r.serviceDevengo, before.serviceDevengo);
});

test('propagación todos los espejos de coste IO/TOTAL, meses y summary, incluidos márgenes y cent strings', () => {
  const before = fixture(), r = project(before);
  for (let i = 0; i < 12; i++) {
    const delta = i === 9 ? 166958 : -16500;
    const next = r.monthly[i], old = before.monthly[i];
    for (const [a, b] of [[next.consolidated, old.consolidated], [r.consolidated.byMonth[next.month], before.consolidated.byMonth[next.month]], [r.businessBlocks.months[i].total, before.businessBlocks.months[i].total], [r.businessBlocks.months[i].blocks[0], before.businessBlocks.months[i].blocks[0]]]) {
      assert.equal(cents(a.cost) - cents(b.cost), delta);
      assert.equal(cents(a.margin) - cents(b.margin), -delta);
      assert.equal(BigInt(a.afterPersonalCents) - BigInt(b.afterPersonalCents), BigInt(-delta));
      assert.equal(a.personal, b.personal);
    }
  }
  for (const [a, b] of [[r.summary.month, before.summary.month], [r.summary.ioTelecom, before.summary.ioTelecom], [r.consolidated.month, before.consolidated.month], [r.businessBlocks.selected.total, before.businessBlocks.selected.total]]) assert.equal(cents(a.cost) - cents(b.cost), -16500);
  for (const [a, b] of [[r.summary.consolidatedAnnual, before.summary.consolidatedAnnual], [r.consolidated.annual, before.consolidated.annual], [r.businessBlocks.ytd.total, before.businessBlocks.ytd.total]]) assert.equal(cents(a.cost) - cents(b.cost), 1958);
  assert.equal(cents(r.summary.december.cost) - cents(before.summary.december.cost), -16500);
});

test('idempotencia twice y JSON roundtrip; restauración exacta; cambio de source no acumula; no muta entradas', () => {
  const before = fixture(), text = JSON.stringify(before), dtoText = JSON.stringify(dto), r = project(before), first = JSON.stringify(r);
  assert.equal(JSON.stringify(before), text); assert.equal(JSON.stringify(dto), dtoText);
  assert.equal(JSON.stringify(project(r)), first); assert.equal(JSON.stringify(project(clone(r))), first);
  assert.deepEqual(restoreAnnualServicesProjection(clone(r)), before);
  assert.deepEqual(projectAnnualServicesReport(clone(r), null, current), before);
  const changed = buildAnnualServices({ ...source, sourceHash: 'b'.repeat(64) });
  const refreshed = projectAnnualServicesReport(clone(r), changed, { ...current, sourceHash: changed.controls.sourceHash });
  assert.equal(refreshed.summary.ytd.cost, r.summary.ytd.cost); assert.equal(target(refreshed).estimatedCost, target(r).estimatedCost);
  assert.equal(refreshed.controls.annualServicesFinancial.sourceHash, 'b'.repeat(64));
  assert.deepEqual(restoreAnnualServicesProjection(refreshed), before);
});

test('gates puros Production, referencia, otro año; confirmación ausente no añade finanzas', () => {
  const r = fixture();
  assert.equal(project(r, { ...current, environment: 'PRODUCTION' }), r);
  const reference = { ...r, mode: 'reference' }, other = { ...r, period: '2027-11' };
  assert.equal(project(reference), reference); assert.equal(project(other), other);
  assert.equal(projectAnnualServicesReport(r, buildAnnualServices({ ...source, costConfirmation: undefined }), current), r);
  assert.throws(() => project(r, { ...current, sourceHash: 'b'.repeat(64) }), /SOURCE_NOT_CURRENT/);
});

test('nulos explícitos se conservan en agregados; desconocido no se transforma en coste 0', () => {
  const r = fixture(); r.clients[0].income = r.clients[0].rawIncome = r.clients[0].cost = r.clients[0].rawCost = r.clients[0].margin = r.clients[0].marginPct = null;
  r.summary.december.margin = r.summary.december.afterPersonal = r.summary.december.afterPersonalCents = null;
  const projected = project(r);
  for (const key of ['income', 'rawIncome', 'cost', 'rawCost', 'margin', 'marginPct']) assert.equal(projected.clients[0][key], null);
  assert.equal(projected.clients[0].estimatedCost, 13.8);
  assert.equal(projected.summary.december.margin, null); assert.equal(projected.summary.december.afterPersonalCents, null);
  const unknown = fixture(); product(unknown.monthly[9]).estimatedCost = null;
  assert.throws(() => project(unknown), /SOURCE_BUDGET_MISMATCH/);
});

test('fuentes adicionales no se borran ni cambian; solo invoice exacta sustituida', () => {
  const r = fixture(), extra = { source: 'factura:other:linea:0', sourceId: 'other', amount: 12.34, status: 'ESTIMADO', provider: 'Other' };
  for (const view of [r, ...r.monthly]) { product(view).sources.push(clone(extra)); product(view).estimatedCost += 12.34; product(view).rawEstimatedCost += 12.34; target(view).costSources.push(clone(extra)); target(view).estimatedCost += 12.34; target(view).rawEstimatedCost += 12.34; }
  r.contracts = clone(r.clients[0].contracts);
  const out = project(r);
  assert.deepEqual(product(out).sources, [extra]); assert.equal(product(out).estimatedCost, 12.34);
  assert.deepEqual(target(out).costSources.at(-1), extra);
});

test('importes mensuales documentados variables, no regla hardcoded de 165 ni 1980/12', () => {
  const r = fixture();
  for (const [i, m] of r.monthly.entries()) {
    const amount = 100 + i;
    product(m).sources[0].amount = amount; product(m).estimatedCost = product(m).rawEstimatedCost = amount;
    target(m).costSources[0].amount = amount; target(m).estimatedCost = target(m).rawEstimatedCost = amount + target(m).costSources[4].amount;
  }
  r.products = clone(r.monthly[10].products); r.clients = clone(r.monthly[10].clients); r.contracts = clone(r.clients[0].contracts);
  const out = project(r);
  assert.equal(out.controls.annualServicesFinancial.months[0].estimated, '-10000');
  assert.equal(out.controls.annualServicesFinancial.months[11].estimated, '-11100');
});

test('semántica desconocida, doble fuente, atribución ajena o censo duplicado abortan todo sin mutación', () => {
  const mutators = [
    (r: Row) => { product(r).sources[0].status = 'PENDIENTE'; },
    (r: Row) => { product(r).sources.push({ ...product(r).sources[0], source: `factura:${invoice}:linea:4` }); },
    (r: Row) => { product(r).sources.push(clone(product(r).sources[0])); },
    (r: Row) => { r.clients[0].contracts[1].costSources.push(clone(target(r).costSources[0])); },
    (r: Row) => { r.clients[0].contracts.push(clone(target(r))); },
    (r: Row) => { target(r).clientCif = 'OTHER'; },
    (r: Row) => { delete product(r.monthly[9]).sources; },
  ];
  for (const mutate of mutators) { const r = fixture(); mutate(r); const text = JSON.stringify(r); assert.throws(() => project(r), /ANNUAL_PROJECTION_/); assert.equal(JSON.stringify(r), text); }
});

test('hook acepta own-month sellados, no duplica entidades ni muta informes suministrados; mismatch aborta', () => {
  const r = fixture(), full = fixture();
  const own = full.monthly.map((m: Row) => ({ ...m, mode: 'real', period: m.month }));
  for (const m of r.monthly) { delete m.clients; delete product(m).sources; }
  const original = clone(r), supplied = clone(own), ctx = { ...current, monthlyReports: own };
  const out = project(r, ctx);
  assert.deepEqual(r, original); assert.deepEqual(own, supplied);
  for (const m of out.monthly) assert.equal(m.clients, undefined);
  assert.equal(out.monthly[10].clients, undefined); // selected detail already lives at root
  assert.equal(product(out.monthly[9]).cost, 1834.58);
  assert.equal(out.controls.annualServicesFinancial.months[9].licenseIncomeCents,'200000');
  assert.deepEqual(restoreAnnualServicesProjection(out), r);
  assert.equal(JSON.stringify(project(clone(out), ctx)), JSON.stringify(out));
  const bad = clone(own); product(bad[9]).estimatedCost = 164;
  assert.throws(() => project(r, { ...current, monthlyReports: bad }), /MONTH_BASE_MISMATCH:2026-10/);
});

test('bases mensuales cambiadas recalculan desde inversas; superficies omitidas y proyección sin inversa fallan cerrado', () => {
  const r = fixture(), first = project(r), changed = restoreAnnualServicesProjection(first);
  for (const view of [changed, changed.monthly[10]]) {
    product(view).sources[0].amount = 160; product(view).estimatedCost = product(view).rawEstimatedCost = 160;
    target(view).costSources[0].amount = 160; target(view).estimatedCost = target(view).rawEstimatedCost = 166.9;
  }
  changed.contracts = clone(changed.clients[0].contracts);
  const out = project(changed);
  assert.equal(out.controls.annualServicesFinancial.months[10].estimated, '-16000');
  assert.equal(target(out).estimatedCost, 6.9);
  const missing = fixture(); delete missing.consolidated.byMonth['2026-10'];
  assert.throws(() => project(missing), /FINANCIAL_MONTH_SURFACES_MISSING:2026-10/);
  const duplicate = fixture(); product(duplicate).sources.push({ source: 'annual-service:dacast:4922:2026-10', sourceId: null, amount: 1834.58, status: 'REAL' });
  assert.throws(() => project(duplicate), /PREVIOUS_PROJECTION_UNRESTORABLE/);
});

const stagingPath = process.env.RENTABILIDAD_PR25_PRIVATE_CORPUS;
const annualPath = process.env.RENTABILIDAD_PR23_ACCEPTED_ANNUAL;
const staging = stagingPath?JSON.parse(readFileSync(stagingPath, 'utf8')):null;
const annual = annualPath?JSON.parse(readFileSync(annualPath, 'utf8')):null;

test('corpus STAGING real: detecta bloqueo mensual exacto, no publica proyección parcial ni extrapola 165', {skip:!staging}, () => {
  const text = JSON.stringify(staging);
  // No own-month source means even a zero-looking embedded census is unproven.
  assert.throws(() => project(staging), /ANNUAL_PROJECTION_MONTH_BASE_MISSING:2026-01/);
  assert.equal(JSON.stringify(staging), text);
});

test('corpus STAGING real noviembre: actualiza 4922, conserva 4923/Templus y nulos; corte seleccionado autocontenido', {skip:!staging}, () => {
  // This is an explicitly isolated monthly unit fixture, NOT an annual result.
  // Historical sources absent from the original corpus are never fabricated.
  const one = clone(staging); one.monthly = one.monthly.filter((m: Row) => m.month === one.period);
  one.businessBlocks.months = one.businessBlocks.months.filter((m: Row) => m.month === one.period);
  one.businessBlocks.ytd = { ...clone(one.businessBlocks.selected), closedThrough: null };
  one.summary.ytd = one.summary.consolidatedYtd = one.summary.consolidatedAnnual = {};
  one.consolidated.ytd = one.consolidated.annual = {}; one.consolidated.byMonth = { '2026-11': one.consolidated.byMonth['2026-11'] };
  const before = clone(one), r = project(one), oldClient = before.clients.find((c: Row) => c.clientCode === '1'), client = r.clients.find((c: Row) => c.clientCode === '1');
  const k = client.contracts.find((k: Row) => k.contractCode === '4922'), support = client.contracts.find((k: Row) => k.contractCode === '4923');
  assert.equal(k.income, 0); assert.equal(k.cost, 0); assert.equal(k.estimatedCost, 7.28); assert.equal(k.margin, -7.28);
  assert.equal(k.rawContractedIncome, 2000 / 12); assert.equal(client.income, null); assert.equal(client.cost, null);
  assert.equal(cents(client.estimatedCost) - cents(oldClient.estimatedCost), -16500);
  assert.deepEqual(support, oldClient.contracts.find((k: Row) => k.contractCode === '4923'));
  assert.deepEqual(k.costSources, oldClient.contracts.find((k: Row) => k.contractCode === '4922').costSources.filter((s: Row) => s.component === 'TEMPLUS'));
  assert.equal(cents(r.summary.month.cost) - cents(before.summary.month.cost), -16500);
  assert.equal(r.summary.month.income, before.summary.month.income);
});

test('corpus anual DTO offline: resuelve cada source/detail por ownmonth sin usar Production como base STAGING', {skip:!annual}, () => {
  const client = annual.clients.find((c: Row) => c.clientCode === '1');
  const k = client.contracts.find((k: Row) => k.contractCode === '4922'), support = client.contracts.find((k: Row) => k.contractCode === '4923');
  const index = k.monthly.findIndex((m: any[]) => m[0] === '2026-11');
  const assigned = k.details[index][1].map(([sourceIndex, amount]: [number, number]) => ({ ...annual.evidence.sources[sourceIndex], amount }));
  assert.equal(assigned.find((s: Row) => s.sourceId === `factura:${invoice}:linea:0`).amount, 165);
  assert.equal(assigned.find((s: Row) => s.component === 'TEMPLUS').amount, 7.42);
  assert.equal(support.monthly[index][3], 7.42);
  assert.equal(annual.through, '2026-11'); assert(!annual.months.includes('2026-12'));
  // Different 7.42 vs staging 7.28 is precisely why cross-environment copying is forbidden.
  assert.equal(projectAnnualServicesReport(annual, dto, { ...current, environment: 'PRODUCTION' }), annual);
});

test('censo selectivo: presentación ausente usa raw por céntimos, sin tolerar nulo explícito ni discrepancia real', () => {
  const r = fixture(), own = r.monthly.map((m: Row) => ({ ...clone(m), mode: 'real', period: m.month }));
  for (const m of r.monthly) {
    delete m.clients;
    const p = product(m); delete p.sources;
    for (const field of ['income', 'cost', 'estimatedCost']) delete p[field];
  }
  const ctx = { ...current, monthlyReports: own }, out = project(r, ctx);
  assert.equal(product(out.monthly[9]).income, 2000);
  assert(out.monthly.every((m:Row)=>!Object.hasOwn(m,'clients')));
  assert.deepEqual(restoreAnnualServicesProjection(out), r);
  const bad = clone(r); product(bad.monthly[9]).income = null;
  assert.throws(() => project(bad, ctx), /MONTH_BASE_MISMATCH:2026-10/);
  const different = clone(r); product(different.monthly[9]).rawEstimatedCost = 164.99;
  assert.throws(() => project(different, ctx), /MONTH_BASE_MISMATCH:2026-10/);
  const missing = clone(r); missing.monthly[9].products = [];
  assert.throws(() => project(missing, ctx), /MONTH_BASE_MISMATCH:2026-10/);
  const missingRaw = clone(r); delete product(missingRaw.monthly[9]).rawIncome;
  assert.throws(() => project(missingRaw, ctx), /MONTH_BASE_MISMATCH:2026-10/);
  const selectedMismatch = clone(r); product(selectedMismatch.monthly[10]).rawEstimatedCost = 164;
  assert.throws(() => project(selectedMismatch, ctx), /MONTH_BASE_MISMATCH:2026-11/);
});

test('own-month sin 4922 sólo admite Dacast vacío acreditado; no fabrica contratos y no pierde octubre', () => {
  const r = fixture(), own = r.monthly.map((m: Row) => ({ ...clone(m), mode: 'real', period: m.month }));
  const jan = own[0];
  jan.clients[0].contracts = jan.clients[0].contracts.filter((k: Row) => k.contractCode !== '4922');
  Object.assign(product(jan), metric(0, 0), { sources: [] });
  for (const m of r.monthly) { delete m.clients; delete product(m).sources; }
  r.monthly[0].products = r.monthly[0].products.filter((p: Row) => p.product !== 'Dacast');
  const ctx = { ...current, monthlyReports: own }, out = project(r, ctx);
  assert.equal(out.controls.annualServicesFinancial.months[0].state, 'OWN_MONTH_EMPTY_NO_CONTRACT');
  assert.equal(out.controls.annualServicesFinancial.months[0].contractCode, null);
  assert.equal(out.monthly[0].clients, undefined);
  assert.equal(product(out.monthly[9]).cost, 1834.58);
  assert.deepEqual(restoreAnnualServicesProjection(out), r);
  const active = clone(own); product(active[0]).income = product(active[0]).rawIncome = 1;
  assert.throws(() => project(r, { ...ctx, monthlyReports: active }), /MONTH_BASE_MISMATCH:2026-01/);
  const sourced = clone(own); product(sourced[0]).sources = legacy(0);
  assert.throws(() => project(r, { ...ctx, monthlyReports: sourced }), /MONTH_BASE_MISMATCH:2026-01/);
  const nullAmount = clone(own); product(nullAmount[0]).cost = null;
  assert.throws(() => project(r, { ...ctx, monthlyReports: nullAmount }), /MONTH_BASE_MISMATCH:2026-01/);
  const missingOwn = own.slice(1);
  assert.throws(() => project(r, { ...ctx, monthlyReports: missingOwn }), /MONTH_BASE_MISSING:2026-01/);
  const rootContradiction = clone(own); rootContradiction[0].contracts = [clone(target(fixture()))];
  assert.throws(() => project(r, { ...ctx, monthlyReports: rootContradiction }), /CONTRACT_CENSUS_MISSING:2026-01/);
});

test('censo futuro ausente con own-month activo falla cerrado, incluso después del corte YTD', () => {
  const r = fixture(), own = r.monthly.map((m: Row) => ({ ...clone(m), mode: 'real', period: m.month }));
  for (const m of r.monthly) { delete m.clients; delete product(m).sources; }
  r.monthly[11].products = [];
  const original = JSON.stringify(r);
  assert.throws(() => project(r, { ...current, monthlyReports: own }), /MONTH_BASE_MISMATCH:2026-12/);
  assert.equal(JSON.stringify(r), original);
});

test('rev37 STAGING RO: proyecta doce informes completos, verifica fuentes propias, ingresos y reversibilidad', {skip:!process.env.RENTABILIDAD_PR25_ANNUAL_TWELVE_CORPUS}, () => {
  const inputPath = process.env.RENTABILIDAD_PR25_ANNUAL_TWELVE_CORPUS!;
  const outputPath = process.env.RENTABILIDAD_PR25_ANNUAL_VERIFY_OUT;
  const inputText = readFileSync(inputPath, 'utf8');
  const sealed = JSON.parse(inputText), realDto = buildAnnualServices(sealed.source);
  const reports: Row[] = sealed.reports, digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const originalHash = digest(reports), sourceHash = digest(sealed.source), dtoHash = digest(realDto);
  const ctx: AnnualServicesProjectionSource = { environment: 'STAGING', sourceHash: realDto.controls.sourceHash, monthlyReports: reports };
  const results: Row[] = [];
  assert.equal(sealed.environment, 'STAGING'); assert.equal(String(sealed.revision), '37');
  assert.equal(reports.length, 12); assert.equal(new Set(reports.map(r => r.period)).size, 12);
  const contract = (view: Row, code: string) => view.clients?.flatMap((c: Row) => c.contracts ?? []).find((k: Row) => String(k.contractCode) === code);
  const ownMonth = new Map(reports.map(r => [r.period, r]));
  const globals = (r: Row) => [r.summary, r.consolidated, r.businessBlocks].map(value => {
    const visit = (v: any): any => Array.isArray(v) ? v.map(visit) : !v || typeof v !== 'object' ? v : Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'annualServicesProjectionBase').map(([k, c]) => [k, k.toLowerCase().includes('income') ? c : visit(c)]).filter(([k, c]) => k.toLowerCase().includes('income') || c && typeof c === 'object'));
    return visit(value);
  });
  const projectedOwn=new Map(reports.map(before=>[before.period,projectAnnualServicesReport(before,realDto,ctx)]));
  for (const before of reports) {
    try {
      const out = projectedOwn.get(before.period)!, controls = out.controls.annualServicesFinancial;
      assert.equal(controls.months.length, 12);
      assert.deepEqual(globals(out), globals(before));
      assert.equal(out.summary.month.income, before.summary.month.income);
      assert.equal(out.businessBlocks.selected.total.income, before.businessBlocks.selected.total.income);
      assert.equal(out.businessBlocks.ytd.total.income, before.businessBlocks.ytd.total.income);
      const monthResults: Row[] = [];
      for (const m of out.monthly) {
        const original = before.monthly.find((old: Row) => old.month === m.month), own = ownMonth.get(m.month)!;
        const view = m.month === out.period ? out : projectedOwn.get(m.month)!, p = product(m.month===out.period?out:m), k = contract(view, '4922'), oldK = contract(own, '4922');
        assert.equal(Object.hasOwn(m,'clients'),Object.hasOwn(original,'clients'));
        assert.equal(Object.hasOwn(m,'contracts'),Object.hasOwn(original,'contracts'));
        const oldP = product(own), oldSources = oldP.sources.filter((s: Row) => s.sourceId === invoice);
        const removed = oldSources.reduce((total: number, s: Row) => total + cents(s.amount), 0);
        const real = m.month === '2026-10' ? 183458 : 0, delta = real - removed;
        const c = controls.months.find((c: Row) => c.month === m.month);
        assert.equal(c.real, String(real)); assert.equal(c.estimated, String(-removed));
        assert.equal(k.income, m.month === '2026-10' ? 2000 : 0);
        assert.equal(k.rawIncome, k.income); assert.equal(k.incomeRecurring, 0); assert.equal(k.incomeOneOff, k.income);
        assert.equal(p.income, k.income); assert.equal(cents(k.cost) - cents(oldK.cost), real);
        assert.equal(cents(k.estimatedCost) - cents(oldK.estimatedCost), 0 - removed);
        assert.equal(cents(p.estimatedCost) - cents(oldP.estimatedCost), 0 - removed);
        assert.equal(p.sources.some((s: Row) => s.sourceId === invoice), false);
        const realSources = p.sources.filter((s: Row) => s.source === 'annual-service:dacast:4922:2026-10');
        const contractRealSources = k.costSources.filter((s: Row) => s.source === 'annual-service:dacast:4922:2026-10');
        assert.equal(realSources.length, real ? 1 : 0);
        assert.deepEqual(contractRealSources, realSources);
        if (real) {
          assert.equal(realSources[0].status, 'REAL'); assert.equal(cents(realSources[0].amount), 183458);
          assert.equal(cents(realSources[0].serviceAmount), 178115); assert.equal(cents(realSources[0].commissionAmount), 5343);
          assert.equal(realSources[0].commissionIncluded, true);
        }
        assert.deepEqual(k.costSources.filter((s: Row) => s.component === 'TEMPLUS'), oldK.costSources.filter((s: Row) => s.component === 'TEMPLUS'));
        const support=contract(view,'4923'),oldSupport=contract(own,'4923');
        assert.deepEqual(support.costSources,oldSupport.costSources);
        if(['2026-10','2026-11','2026-12'].includes(m.month)){assert.equal(support.income,100);assert.equal(support.rawIncome,100);}
        else assert.deepEqual(support,oldSupport);
        for (const field of ['contractedIncome', 'rawContractedIncome', 'forecastIncome', 'rawForecastIncome', 'contractedCost', 'reconciliationBase']) assert.deepEqual(k[field], oldK[field]);
        for (const field of ['serviceDevengo', 'imputaciones']) assert.deepEqual(m[field], original[field]);
        const block = out.businessBlocks.months.find((b: Row) => b.month === m.month), oldBlock = before.businessBlocks.months.find((b: Row) => b.month === m.month);
        for (const [a, b] of [[m.consolidated, original.consolidated], [out.consolidated.byMonth[m.month], before.consolidated.byMonth[m.month]], [block.total, oldBlock.total], [block.blocks.find((b: Row) => b.id === 'IO_TELECOM'), oldBlock.blocks.find((b: Row) => b.id === 'IO_TELECOM')]]) {
          assert.equal(cents(a.cost) - cents(b.cost), delta); assert.equal(a.income, b.income);
          if (typeof a.margin === 'number' && typeof b.margin === 'number') assert.equal(cents(a.margin) - cents(b.margin), 0 - delta);
          if (typeof a.knownCost === 'number' && typeof b.knownCost === 'number') assert.equal(cents(a.knownCost) - cents(b.knownCost), real);
          if (typeof a.estimatedCost === 'number' && typeof b.estimatedCost === 'number') assert.equal(cents(a.estimatedCost) - cents(b.estimatedCost), 0 - removed);
        }
        monthResults.push({ month: m.month, state: c.state, removedSourceKeys: oldSources.map((s: Row) => s.source), removedEstimatedCents: removed,
          realCostCents: real, costDeltaCents: delta, licenseIncomeCents: cents(k.income), supportIncomeCents: cents(contract(view, '4923').income),
          templusSources: k.costSources.filter((s: Row) => s.component === 'TEMPLUS'), ledgerIncomeBefore: original.consolidated.income, ledgerIncomeAfter: m.consolidated.income });
      }
      assert.equal(monthResults.reduce((n, m) => n + m.realCostCents, 0), 183458);
      assert.equal(monthResults.reduce((n, m) => n + m.licenseIncomeCents, 0), 200000);
      assert.deepEqual(restoreAnnualServicesProjection(out), before);
      const repeated = projectAnnualServicesReport(out, realDto, ctx);
      assert.equal(digest(repeated), digest(out));
      assert.equal(digest(projectAnnualServicesReport(clone(out), realDto, ctx)), digest(out));
      const selectedDelta = monthResults.find(m => m.month === out.period)!.costDeltaCents;
      const ytdDelta = monthResults.filter(m => controls.closedThrough && m.month <= controls.closedThrough).reduce((n, m) => n + m.costDeltaCents, 0);
      assert.equal(cents(out.summary.month.cost) - cents(before.summary.month.cost), selectedDelta);
      assert.equal(cents(out.summary.ytd.cost) - cents(before.summary.ytd.cost), ytdDelta);
      assert.equal(controls.ytdCostDeltaCents, String(ytdDelta));
      const inputBytes=Buffer.byteLength(JSON.stringify(before)),outputBytes=Buffer.byteLength(JSON.stringify(out));
      assert(outputBytes<inputBytes*1.5,'ANNUAL_DTO_MUST_NOT_AMPLIFY_MONTHLY_CENSUS');
      results.push({ month: before.period, state: 'PASS', monthlyCount: monthResults.length, selectedCostDeltaCents: selectedDelta,
        ytdCostDeltaCents: ytdDelta, closedThrough: controls.closedThrough, incomeTotalBefore: before.businessBlocks.selected.total.income,
        incomeTotalAfter: out.businessBlocks.selected.total.income, ytdIncomeTotalBefore: before.businessBlocks.ytd.total.income,
        ytdIncomeTotalAfter: out.businessBlocks.ytd.total.income, inputBytes,outputBytes,noNewMonthlyCensus:true,exactRestore: true, idempotent: true, jsonRoundtripIdempotent: true, months: monthResults });
    } catch (error) {
      results.push({ month: before.period, state: 'BLOCKED', blockedMonth: (error as { month?: string })?.month ?? null,
        cause: error instanceof Error ? error.message : String(error) });
    }
  }
  const unchanged = originalHash === digest(reports) && sourceHash === digest(sealed.source) && dtoHash === digest(realDto);
  const passed = results.filter(r => r.state === 'PASS').length;
  if(outputPath)writeFileSync(outputPath, JSON.stringify({ state: passed === 12 && unchanged ? 'PASS' : 'BLOCKED', environment: sealed.environment, revision: sealed.revision,
    inputPath, inputFileSha256: createHash('sha256').update(inputText).digest('hex'), sourceHash: ctx.sourceHash,
    counts: { requestedReports: 12, passedReports: passed, blockedReports: 12 - passed, verifiedMonthlyViews: passed * 12 },
    noInputMutation: unchanged, noHttp: true, noDatabase: true, productionUsedAsProjectionBase: false, results }, null, 2) + '\n',{flag:'wx',mode:0o600});
  assert.equal(unchanged, true);
  assert.equal(passed, 12, JSON.stringify(results.filter(r => r.state !== 'PASS')));
});
