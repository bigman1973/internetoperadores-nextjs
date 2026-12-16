import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStagingDocumentaryPlans, projectStagingDocumentaryReports } from '../lib/rentabilidad/staging-documentary';
import { projectDocumentaryReport, restoreDocumentaryProjection } from '../lib/rentabilidad/documentary-projection';
import { AIRE_PBX_MOVED_CODES, AIRE_PBX_NATIVE_GROUPS } from '../lib/rentabilidad/documentary-aire-pbx';
import { IP_AIRE_CLASSIFICATION_POLICY } from '../lib/rentabilidad/classification-ip-aire';
import { TELEFONICA_REAL_LINES, XFERA_FIBRE_LINES, YOIGO_REAL_GROUPS } from '../lib/rentabilidad/documentary-carrier-declarations';
import { CARRIER_DECLARATION_HASH, type CarrierLookupEvidence } from '../lib/rentabilidad/documentary-carrier-lookup';
type Row = Record<string, any>;
const euro = (n: number) => n / 100;
const cents = (n: number) => Math.round(n * 100);
const metric = (cost = 10000) => ({ income: 20000, rawIncome: 20000, marginIncome: 20000, cost, rawCost: cost, knownCost: cost, estimatedCost: 0, rawEstimatedCost: 0, margin: 20000 - cost, marginPct: 50, personal: 7, personalPool: 7, allocatedPersonalCents: '700', afterPersonal: 19993 - cost, afterPersonalCents: String(1999300 - cents(cost)), afterPersonalMarginPct: 49, provisionalMargin: 20000 - cost, financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE' });
const PROVIDER = 'NOMINALIA INTERNET, S.L.';
const VOLA = 'Xfera, Yoigo y Xtra pagados por Vola';
const ids = ['7f5e3601-6ee0-4e74-abfb-38cd4d4bb740', '46a5f203-4899-4bb3-8b9d-77913847ae1b', '7e291c56-18ab-4949-94cd-a47a6db74c10', 'd2f32d73-e212-4e9e-8eb9-d0f7a1f7530b'];
const domainClients: Record<string, string> = { '2376': '44', '2556': '10100', '3927': '10', '4343': '24', '4817': '10107', '4924': '24', '4925': '25', '5111': '2506', '5141': '44', '5275': '8', '5313': '22', '5781': '115', '5830': 'VALL COMPANYS' };
function report(month: string): Row {
  const ks: Row[] = [];
  const add = (code: string, product: string, extra: Row = {}) => {
    const existing = ks.find(k => k.contractCode === code); if (existing) return existing;
    const k = { contractCode: code, clientCode: `C${code}`, product, provider: product, active: true, income: 10, rawIncome: 10, contractedIncome: 10, rawContractedIncome: 10, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, margin: 10, personalCost: 1, pendingCost: false, pendingProvider: false, costSources: [], ...extra }; ks.push(k); return k;
  };
  for (const [tariff, codes] of Object.entries(AIRE_PBX_NATIVE_GROUPS)) for (const code of codes) add(code, 'Aire Networks', { tariff });
  for (const code of AIRE_PBX_MOVED_CODES) add(code, 'Aire Networks', { provider: 'Cablemóvil', tariff: code === '2755' ? 'CACATUA EMPRESA (Cablemóvil)' : 'CACATUA (Cablemóvil)' });
  for (const code of IP_AIRE_CLASSIFICATION_POLICY.contractCodes) add(code, 'Aire Networks', { tariff: 'IP FIJA' });
  add('7001', 'Aire Networks', { tariff: 'CANARIO 15' });
  add('7002', 'Aire Networks', { tariff: 'AN-FIBRA 300' });
  add('5754', 'Aire Networks', { clientCode: '68', tariff: 'AN-DATA PRO 500GB' });
  add('5218', 'Aire Networks', { clientCode: '68', tariff: 'SERVICIOS VARIOS' });
  add('5220', 'Aire Networks', { clientCode: '68', tariff: 'SERVICIOS VARIOS' });
  for (const code of ['2038', '2815', '3208', '3862', '1025', '7000']) add(code, 'Cablemóvil/Xfera', { provider: 'Cablemóvil' });
  for (const [code, clientCode] of [['5497', '2587'], ['5499', '2587'], ['5881', '2587'], ['5363', '13']]) add(code, 'Cablemóvil/Xfera', { provider: 'Cablemóvil', clientCode, accountLabel: 'a cuenta', income: 0, rawIncome: 0, contractedIncome: 0, rawContractedIncome: 0 });
  add('5022', 'Telefónica', { clientCode: '2509', provider: 'IO' });
  for (const [code, clientCode] of Object.entries(domainClients)) add(code, 'Dominios', { clientCode, provider: 'Nominalia', description: code === '5111' ? 'JOELBENET.COM' : `domain-${code}`, ...(code === '5830' ? { income: 0, rawIncome: 0 } : {}) });
  const ps = ['Aire Networks', 'Cablemóvil/Xfera', 'Telefónica', 'Dominios', 'Red propia'].map(product => ({ product, ...metric(0), income: 100, rawIncome: 100, sources: [] as Row[] }));
  const install = (product: string, source: Row, shares: Array<[string, number]>) => {
    const p = ps.find(p => p.product === product)!; p.sources.push(source);
    const field = source.status === 'REAL' ? 'cost' : 'estimatedCost', raw = source.status === 'REAL' ? 'rawCost' : 'rawEstimatedCost';
    p[field] += source.amount; p[raw] += source.amount;
    if (field === 'cost') p.knownCost += source.amount;
    for (const [code, amount] of shares) { const k = ks.find(k => k.contractCode === code)!; k[field] += euro(amount); k[raw] += euro(amount); k.costSources.push({ ...source, amount: euro(amount) }); }
  };
  const src = (source: string, provider: string, amount: number, status = 'REAL', extra: Row = {}) => ({ source, provider, amount: euro(amount), status, ...extra });
  if (month === '2026-11') {
    install('Aire Networks', src('factura:fa4911a9-c817-4292-b727-0894797e72f1:linea:0', 'Aire Networks', 18403, 'REAL', { sourceId: 'fa4911a9-c817-4292-b727-0894797e72f1' }), [['3997', 18403]]);
    install('Aire Networks', src('estimacion:2026-11:aire networks:referencia', 'Aire Networks', 302783, 'ESTIMADO'), [['3997', 302783]]);
    for (const [id, total] of [['10aa06e0-9d97-455c-883e-7e946e150b06', 40653], ['990b8736-ffd5-45e7-84a7-d9e10bb8f01f', 8088]] as Array<[string, number]>) install('Cablemóvil/Xfera', src(`factura:${id}:linea:0`, 'XFERA MÓVILES, S.A.U.', total, 'REAL', { sourceId: id }), [['389', 100], ['7000', total - 100]]);
    install('Cablemóvil/Xfera', src('estimacion:2026-11:xfera:referencia', 'Xfera', 178800, 'ESTIMADO'), [['389', 200], ['7000', 178600]]);
    install('Cablemóvil/Xfera', src('AUTO_LAST_KNOWN_EXTERNAL', VOLA, 29300, 'ESTIMADO', { payer: 'Vola' }), [['389', 3216], ['7000', 26084]]);
    install('Red propia', src('AUTO_LAST_KNOWN_EXTERNAL', 'RIPE', 500, 'ESTIMADO'), [['7000', 500]]);
    for (const [id, date] of [['8004e3ab-a8c6-4eb5-8eab-cc4f3f51c985', '2026-09-11'], ['13fbecac-93ff-42cf-8656-39e7f46c0ba0', '2026-09-16']]) install('Dominios', src(`estimacion:2026-11:factura:${id}:linea:0`, PROVIDER, 3895, 'ESTIMADO', { sourceId: id, sourceDate: date }), [['2376', 3000], ['5830', 895]]);
    for (const [key, amount] of [['fixed-1', 16805], ['fixed-2', 2440], ['fixed-3', 17510]] as Array<[string, number]>) install('Telefónica', src(`estimacion:2026-11:${key}`, 'Telefónica de España', amount, 'ESTIMADO'), [['5022', amount]]);
  }
  for (const [m, id, date, amount] of [['2026-03', ids[0], '2026-03-18', 290], ['2026-05', ids[1], '2026-05-06', 3895], ['2026-05', ids[2], '2026-05-25', 8630], ['2026-07', ids[3], '2026-07-22', 9045]] as Array<[string, string, string, number]>) if (month === m) install('Dominios', src(`factura:${id}:linea:0`, PROVIDER, amount, 'REAL', { sourceId: id, sourceDate: date }), [['2376', amount - 100], ['5830', 100]]);
  const clients = [...new Set(ks.map(k => k.clientCode))].map(clientCode => {
    const list = ks.filter(k => k.clientCode === clientCode);
    return { clientCode, income: sum(list.map(k => k.income)), rawIncome: sum(list.map(k => k.rawIncome)), cost: sum(list.map(k => k.cost)), rawCost: sum(list.map(k => k.rawCost)), estimatedCost: sum(list.map(k => k.estimatedCost)), rawEstimatedCost: sum(list.map(k => k.rawEstimatedCost)), contracts: list, personalCost: 9 };
  });
  const period = () => ({ month, blocks: [{ id: 'IO_TELECOM', ...metric() }, { id: 'DRAXTON', ...metric() }], total: metric() });
  return { period: month, mode: 'real', products: ps, clients, contracts: structuredClone(ks), serviceDevengo: { policyId: 'native-service', products: [{ product: 'Dominios', ...metric() }], operations: [{ product: 'Dominios', native: true }] }, externalCosts: [{ key: 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11', month, product: 'Cablemóvil/Xfera', provider: VOLA, payer: 'Vola', source: 'AUTO_LAST_KNOWN_EXTERNAL', amount: 293, status: 'ESTIMADO' }], controls: { structure: { scope: 'four-providers', lines: [{ provider: 'RIPE', amountCents: '500' }] }, reconciliation: { own: month }, billedIncome: { own: month } }, summary: Object.fromEntries(['month', 'ioTelecom', 'consolidated', 'ytd', 'consolidatedYtd', 'consolidatedAnnual', 'december'].map(k => [k, metric()])), consolidated: { month: metric(), ioTelecom: metric(), ytd: metric(), annual: metric(), byMonth: {} }, businessBlocks: { months: [period()], selected: period(), ytd: { ...period(), closedThrough: month } }, monthly: [] };
}
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
function year(): Row[] {
  const rs = Array.from({ length: 12 }, (_, i) => report(`2026-${String(i + 1).padStart(2, '0')}`));
  for (const r of rs) {
    r.monthly = rs.map(other => ({ month: other.period, products: structuredClone(other.products), clients: structuredClone(other.clients), contracts: structuredClone(other.contracts), consolidated: metric(), serviceDevengo: structuredClone(other.serviceDevengo) }));
    r.consolidated.byMonth = Object.fromEntries(rs.map(o => [o.period, metric()]));
    r.businessBlocks.months = rs.map(o => structuredClone(o.businessBlocks.selected));
  }
  return rs;
}
const plan = (r: Row, id: string) => buildStagingDocumentaryPlans(r).find(p => p.id === id)!;
const opts = { enabled: true, environment: 'STAGING' } as const;

test('five adapted plans: new Aire and 5022 declarations close former financial blocks; 1025 remains visible', () => {
  const r = report('2026-11'), plans = buildStagingDocumentaryPlans(r);
  assert.equal(plans.length, 5);
  assert.equal(plans.find(p => p.id === 'aire-real')!.blockingPending.length, 0);
  assert.equal(plans.find(p => p.id === 'aire-real')!.pending.length, 0);
  assert.equal(plans.find(p => p.id === 'telefonica-5022')!.pools.length, 1);
  assert.equal(plans.find(p => p.id === 'telefonica-5022')!.blockingPending.length, 0);
  assert.ok(plans.find(p => p.id === 'aire-pbx')!.pools.length > 0);
  assert.equal(plans.find(p => p.id === 'xfera-familia')!.pools[0].status, 'REAL');
  assert.ok(plans.find(p => p.id === 'xfera-familia')!.informationalPending.some(s => s.startsWith('CACATUA_1025_PENDING:')));
});
test('Vola reservation withdraws old whole attribution, keeps residual 13360 EST, joint 3948 included once', () => {
  const b = report('2026-11'), p = plan(b, 'xfera-familia'), r = projectDocumentaryReport(b, [p], opts);
  const product = r.products.find((p: Row) => p.product === 'Cablemóvil/Xfera');
  const residual = product.sources.filter((s: Row) => s.provider === VOLA && s.source === 'AUTO_LAST_KNOWN_EXTERNAL');
  assert.equal(residual.length, 1); assert.equal(residual[0].amount, 133.6); assert.equal(residual[0].status, 'ESTIMADO');
  const joint = r.contracts.filter((k: Row) => ['2038', '2815', '3208', '3862'].includes(k.contractCode)).flatMap((k: Row) => k.costSources.filter((s: Row) => s.provider === VOLA));
  assert.equal(sum(joint.map((s: Row) => cents(s.amount))), 3948);
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '5497').cost, 33.05);
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '5881').cost, 16.47);
  assert.equal(r.controls.documentaryStructure.monthly['2026-11'].amountCents, '5783');
  assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents, '0');
  assert.equal(r.controls.documentaryAttribution.pools[0].financialChangeCents, '0');
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '389').costSources.filter((s: Row) => s.provider === VOLA).length, 0);
  assert.deepEqual(restoreDocumentaryProjection(r), b);
});
test('Nominalia May reserves declared partial REAL amounts, replays 2650 and 5710 over all prior recipients', () => {
  const b = report('2026-05'), p = plan(b, 'nominalia-domains');
  assert.equal(p.pending.length, 0); assert.equal(p.pools.length, 2);
  const r = projectDocumentaryReport(b, [p], opts), product = r.products.find((p: Row) => p.product === 'Dominios');
  assert.deepEqual(product.sources.map((s: Row) => cents(s.amount)), [2650, 5710]);
  assert.ok(product.sources.every((s: Row) => s.status === 'REAL'));
  assert.ok(p.pools.every(pool => pool.sourceId === undefined && pool.reserveFromSource![0].sourceId));
  assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents, '0');
  assert.equal(r.controls.documentaryStructure.monthly['2026-05'].amountCents, '4165');
  const zeroIncome = r.contracts.find((k: Row) => k.contractCode === '5830');
  assert.ok(zeroIncome.cost > 0); assert.equal(zeroIncome.income, 0);
  assert.equal(sum(r.contracts.filter((k: Row) => k.product === 'Dominios').map((k: Row) => cents(k.cost))), 8360);
  assert.deepEqual(restoreDocumentaryProjection(r), b);
});
test('November signed reversion cancels exactly -3895 twice; Joel is new REAL 1675, never linked to 5111', () => {
  const b = report('2026-11'), p = plan(b, 'nominalia-domains'), r = projectDocumentaryReport(b, [p], opts);
  assert.deepEqual(p.pools.map(p => p.amountCents), [-3895, -3895, 1675]);
  assert.equal(p.pools[2].status, 'REAL'); assert.equal(p.pools[2].sourceId, undefined);
  assert.equal(r.products.find((p: Row) => p.product === 'Dominios').estimatedCost, 0);
  assert.equal(r.controls.documentaryAttribution.groupCostDeltaCents, '-6115');
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '5111').clientCode, '2506');
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '5830').estimatedCost, 0);
  assert.equal(projectDocumentaryReport(r, [p], opts), r);
  assert.deepEqual(restoreDocumentaryProjection(r), b);
});
test('twelve own months: products/clients/contracts/devengo mirrors use own month, not November', () => {
  const bs = year(), before = structuredClone(bs), rs = projectStagingDocumentaryReports(bs);
  assert.deepEqual(bs, before);
  for (let i = 0; i < 12; i++) {
    const r = rs[i];
    assert.equal(r.period, bs[i].period); assert.deepEqual(restoreDocumentaryProjection(r), bs[i]);
    for (const m of r.monthly) {
      const owner = rs.find(o => o.period === m.month)!;
      assert.deepEqual(m.products, owner.products); assert.deepEqual(m.clients, owner.clients); assert.deepEqual(m.contracts, owner.contracts);
      assert.deepEqual(m.serviceDevengo, owner.serviceDevengo);
    }
    assert.deepEqual(r.controls.structure, bs[i].controls.structure);
    assert.deepEqual(r.businessBlocks.selected.blocks[1], bs[i].businessBlocks.selected.blocks[1]);
    assert.equal(r.controls.documentaryStructure.monthly['2026-01'].amountCents, '0');
    assert.equal(r.controls.documentaryStructure.monthly['2026-05'].amountCents, '4165');
    assert.equal(r.controls.stagingDocumentary.acceptanceComplete, true);
    assert.equal(r.controls.stagingDocumentary.informationalReviewOutstanding, true);
  }
  assert.equal(rs[0].summary.month.cost, bs[0].summary.month.cost);
  assert.equal(cents(rs[10].summary.month.cost), cents(bs[10].summary.month.cost) - 34113);
  assert.equal(rs[0].summary.ytd.cost, bs[0].summary.ytd.cost);
  assert.equal(cents(rs[11].summary.ytd.cost), cents(bs[11].summary.ytd.cost) - 34113);
  assert.equal(rs[11].consolidated.byMonth['2026-01'].cost, bs[11].consolidated.byMonth['2026-01'].cost);
  assert.equal(cents(rs[0].consolidated.byMonth['2026-11'].cost), cents(bs[0].consolidated.byMonth['2026-11'].cost) - 34113);
});
test('all income, personnel, reconciliation and four-provider controls are intact', () => {
  const bs = year(), rs = projectStagingDocumentaryReports(bs);
  const snapshot = (r: Row): any => {
    const visit = (v: any): any => {
      if (Array.isArray(v)) return v.map(visit);
      if (!v || typeof v !== 'object') return undefined;
      return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'documentaryProjectionBase' && k !== 'monthly' && k !== 'controls').flatMap(([k, v]) => {
        if (/^(income|rawIncome|contractedIncome|rawContractedIncome|incomeIT|incomeOneOff|incomeRecurring|personal|personalCost|personalPool|allocatedPersonalCents)$/.test(k)) return [[k, v]];
        if (v && typeof v === 'object' && ['clients', 'contracts', 'products', 'summary', 'consolidated', 'byMonth', 'businessBlocks', 'blocks', 'selected', 'ytd', 'month', 'annual', 'months', 'total'].includes(k)) return [[k, visit(v)]];
        return [];
      }));
    }; return visit(r);
  };
  for (let i = 0; i < 12; i++) { assert.deepEqual(snapshot(rs[i]), snapshot(bs[i])); assert.deepEqual(rs[i].controls.reconciliation, bs[i].controls.reconciliation); assert.deepEqual(rs[i].controls.billedIncome, bs[i].controls.billedIncome); }
});
test('batch replay after JSON and reversed input order is financially idempotent', () => {
  const bs = year(), first = projectStagingDocumentaryReports(bs), second = projectStagingDocumentaryReports(JSON.parse(JSON.stringify(first)));
  assert.deepEqual(second, first);
  const reversed = projectStagingDocumentaryReports([...bs].reverse());
  assert.deepEqual(reversed, [...first].reverse());
});
test('Aire whole-source replacement and Telefonica exact contract shares do not apply later supplier total', () => {
  const r = report('2026-11'), plans = buildStagingDocumentaryPlans(r);
  assert.equal(plans.find(p => p.id === 'telefonica-5022')!.pools.length, 1);
  assert.equal(plans.find(p => p.id === 'telefonica-5022')!.pools[0].replaceContractEstimates!.length, 3);
  assert.ok(plans.find(p => p.id === 'aire-real')!.pools.length > 0);
  const rs = projectStagingDocumentaryReports(year()), november = rs[10];
  assert.equal(november.products.find((p: Row) => p.product === 'Telefónica').estimatedCost, 0);
  assert.equal(november.contracts.find((k: Row) => k.contractCode === '5022').cost, 61.72);
  assert.equal(november.products.find((p: Row) => p.product === 'Aire Networks').estimatedCost, 0);
  assert.equal(november.products.find((p: Row) => p.product === 'Aire Networks').sources.some((s: Row) => s.source === 'estimacion:2026-11:aire networks:referencia'), false);
  assert.equal(november.controls.stagingDocumentary.deferredTelefonicaTotal.applied, false);
});
test('generic AUTO for RIPE and other providers is never consumed with Vola', () => {
  const b = report('2026-11'), r = projectDocumentaryReport(b, buildStagingDocumentaryPlans(b), opts);
  assert.deepEqual(r.products.find((p: Row) => p.product === 'Red propia'), b.products.find((p: Row) => p.product === 'Red propia'));
  assert.ok(r.contracts.find((k: Row) => k.contractCode === '7000').costSources.some((s: Row) => s.provider === 'RIPE' && s.amount === 5));
  assert.equal(r.contracts.find((k: Row) => k.contractCode === '389').costSources.some((s: Row) => /xfera|Vola/i.test(s.provider)), false);
});
test('missing native identity fails only affected Vola plans, no invented sourceId', () => {
  const r = report('2026-11'); r.externalCosts = [];
  const ps = buildStagingDocumentaryPlans(r);
  assert.equal(ps.find(p => p.id === 'xfera-familia')!.pools.length, 0);
  assert.ok(ps.find(p => p.id === 'aire-pbx')!.pools.length > 0);
  assert.ok(ps.find(p => p.id === 'xfera-familia')!.pending.some(s => s.startsWith('VOLA_EXACT_IDENTITY_REQUIRED:')));
});
test('unknown native real Aire source cannot be duplicated by full declared replacement', () => {
  const r = report('2026-11'), p = r.products.find((p: Row) => p.product === 'Aire Networks');
  p.sources = [{ provider: 'Aire Networks', source: 'factura:actual-ip-id:linea:0', sourceId: 'actual-ip-id', amount: 172.39, status: 'REAL' }];
  r.nativeSourceData = { purchaseDescriptors: [{ id: 'actual-ip-id', provider: 'Aire Networks', number: 'FA 2026/0098594', lineDescriptors: [{ descripcion: 'IP estática', importeNeto: 172.39 }] }] };
  const aire = plan(r, 'aire-real');
  assert.equal(aire.pools.length, 0); assert.ok(aire.blockingPending.length > 0);
});
test('reject incomplete year, duplicate month, annual/runtime/contracted layers', () => {
  assert.throws(() => projectStagingDocumentaryReports([report('2026-11')]), /TWELVE_OWN_MONTHS/);
  assert.throws(() => projectStagingDocumentaryReports(Array.from({ length: 12 }, () => report('2026-11'))), /TWELVE_OWN_MONTHS/);
  for (const patch of [{ mode: 'contratado' }, { controls: { annualServices: {} } }, { controls: { runtimePresentation: {} } }]) { const bs = year(); Object.assign(bs[0], patch); assert.throws(() => projectStagingDocumentaryReports(bs), /OWN_MONTH_BEFORE_ANNUAL_REQUIRED/); }
});

test('Joel unknown extra Nominalia source blocks only new Joel purchase, not exact signed reversals', () => {
  const r = report('2026-11');
  r.products.find((p: Row) => p.product === 'Dominios').sources.push({ source: 'native:nominalia:unknown-scope', provider: PROVIDER, status: 'REAL', amount: 100 });
  const p = plan(r, 'nominalia-domains');
  assert.deepEqual(p.pools.map(p => p.amountCents), [-3895, -3895]);
  assert.ok(p.blockingPending.some(s => s.startsWith('JOEL_NON_DUPLICATION_UNPROVEN:')));
});
test('financial closure preserves accepted 1025 review and fails on altered monthly mirror', () => {
  const rs = projectStagingDocumentaryReports(year()), r = rs[0];
  const pending = r.controls.stagingDocumentary.pendingByMonth['2026-11'];
  assert.ok(pending.some((p: Row) => p.message.startsWith('CACATUA_1025_PENDING:') && p.blocksFinancialPool === false));
  assert.equal(pending.some((p: Row) => p.blocksFinancialPool), false);
  assert.equal(r.controls.stagingDocumentary.acceptanceComplete, true);
  const m = r.monthly.find((m: Row) => m.month === '2026-05'); m.products.find((p: Row) => p.product === 'Dominios').cost++;
  assert.throws(() => restoreDocumentaryProjection(r), /DOCUMENTARY_PROJECTION_DRIFT/);
});

/** Synthetic carrier integration fixtures: never real ISP lookup evidence. */
function carrierYear(): Row[] {
  const rs = year(), nov = rs[10];
  for (const k of [...nov.clients.flatMap((c: Row) => c.contracts), ...nov.contracts]) {
    if (k.contractCode === '7000') k.tariff = 'CM- 30';
  }
  const specs = [
    { from: 'fixed-1', source: 'estimacion:2026-11:factura:7f1190af-718a-452f-a487-c2633c4d3874:linea:0', sourceId: '7f1190af-718a-452f-a487-c2633c4d3874' },
    { from: 'fixed-2', source: 'estimacion:2026-11:factura:8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9:linea:0', sourceId: '8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9' },
    { from: 'fixed-3', source: 'estimacion:2026-11:telefonica de espana:referencia' },
  ];
  const product = nov.products.find((p: Row) => p.product === 'Telefónica');
  for (const source of [product.sources, ...nov.clients.flatMap((c: Row) => c.contracts.map((k: Row) => k.costSources)), ...nov.contracts.map((k: Row) => k.costSources)]) {
    for (const s of source) {
      const spec = specs.find(spec => s.source === `estimacion:2026-11:${spec.from}`);
      if (spec) Object.assign(s, spec.sourceId ? { source: spec.source, sourceId: spec.sourceId, payer: 'IO' } : { source: spec.source, payer: 'IO' });
      if (s.provider === 'Xfera' || s.provider === 'XFERA MÓVILES, S.A.U.') s.payer = 'IO';
    }
  }
  for (const s of nov.products.flatMap((p: Row) => p.sources)) if (s.provider === 'Xfera' || s.provider === 'XFERA MÓVILES, S.A.U.') s.payer = 'IO';
  const additions = [
    { source: 'estimacion:2026-11:factura:3a4c0b36-74be-438b-a183-a6a840ba33cb:linea:0', sourceId: '3a4c0b36-74be-438b-a183-a6a840ba33cb', provider: 'Telefónica Móviles España, S.A.', amount: 21, status: 'ESTIMADO', payer: 'IO' },
    { source: 'estimacion:2026-11:telefonica moviles:referencia', provider: 'Telefónica Móviles', amount: 685.04, status: 'ESTIMADO', payer: 'IO' },
  ];
  product.sources.push(...structuredClone(additions));
  for (const field of ['estimatedCost', 'rawEstimatedCost']) product[field] += 706.04;
  for (const k of [...nov.clients.flatMap((c: Row) => c.contracts), ...nov.contracts].filter((k: Row) => k.contractCode === '5022')) {
    k.costSources.push(...structuredClone(additions)); k.estimatedCost += 706.04; k.rawEstimatedCost += 706.04;
  }
  for (const r of rs) {
    r.monthly = rs.map(other => ({ month: other.period, products: structuredClone(other.products), clients: structuredClone(other.clients), contracts: structuredClone(other.contracts), consolidated: metric(), serviceDevengo: structuredClone(other.serviceDevengo) }));
  }
  return rs;
}
function syntheticLookup(): CarrierLookupEvidence {
  const phones = [...new Set([...TELEFONICA_REAL_LINES.map(l => l.phone), ...XFERA_FIBRE_LINES.filter(l => l.declaredCode.includes('?')).map(l => l.phone), ...YOIGO_REAL_GROUPS.flatMap(g => [...g.phones])])];
  return { schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: '2026-11', declarationHash: CARRIER_DECLARATION_HASH, readOnly: true, provenance: 'ISP_EXPORT', capturedAt: '2026-12-16T17:00:00Z', complete: true,
    lookups: phones.map(phone => ({ phone, field: 'telefono_contrato', status: 'MATCHED', matches: [{ contractCode: TELEFONICA_REAL_LINES.some(l => l.phone === phone) ? '5022' : '7000', telefonoContrato: phone }], locator: 'synthetic-integration-test:' + phone })) };
}
test('carrier policy supersedes family, cedes Xfera claims once and preserves PBX 18403', () => {
  const rs = carrierYear(), plans = buildStagingDocumentaryPlans(rs[10], { carrierLines: true, carrierLookup: syntheticLookup() });
  const xfera = plans.find(p => p.id === 'xfera-lineas')!, tele = plans.find(p => p.id === 'telefonica-lineas')!;
  assert.equal(xfera.blockingPending.length, 0); assert.equal(tele.blockingPending.length, 0);
  assert.equal(plans.some(p => p.id === 'xfera-familia' || p.id === 'telefonica-5022'), false);
  assert.equal(plans.length, 5);
  const pbx = plans.find(p => p.id === 'aire-pbx')!;
  assert.equal(pbx.pools.length, 1); assert.equal(pbx.pools[0].amountCents, 18403);
  assert.equal(sum(xfera.pools.map(p => p.amountCents)), 329877); assert.equal(sum(tele.pools.map(p => p.amountCents)), 259213);
  const projected = projectStagingDocumentaryReports(rs, { carrierLines: true, carrierLookup: syntheticLookup() });
  assert.equal(projected[10].controls.stagingDocumentary.deferredTelefonicaTotal.applied, true);
  assert.equal(projected[10].controls.stagingDocumentary.acceptanceComplete, true);
  assert.equal(projected[10].products.find((p: Row) => p.product === 'Telefónica').estimatedCost, 0);
  assert.deepEqual(projected[10].products.find((p: Row) => p.product === 'Red propia'), rs[10].products.find((p: Row) => p.product === 'Red propia'));
  assert.deepEqual(restoreDocumentaryProjection(projected[10]), rs[10]);
  assert.deepEqual(projectStagingDocumentaryReports(JSON.parse(JSON.stringify(projected)), { carrierLines: true, carrierLookup: syntheticLookup() }), projected);
});
test('unavailable lookup does not pretend to close Telefonica or erase the approved 5022', () => {
  const rs = carrierYear(), plans = buildStagingDocumentaryPlans(rs[10], { carrierLines: true });
  assert.equal(plans.find(p => p.id === 'telefonica-lineas')!.pools.length, 0);
  assert.ok(plans.find(p => p.id === 'telefonica-lineas')!.blockingPending.length > 0);
  assert.ok(plans.some(p => p.id === 'telefonica-5022'));
  const projected = projectStagingDocumentaryReports(rs, { carrierLines: true });
  assert.equal(projected[10].controls.stagingDocumentary.deferredTelefonicaTotal.authorized, true);
  assert.equal(projected[10].controls.stagingDocumentary.deferredTelefonicaTotal.applied, false);
  assert.equal(projected[10].controls.stagingDocumentary.acceptanceComplete, false);
  assert.equal(projected[10].contracts.find((k: Row) => k.contractCode === '5022').cost, 61.72);
});

test('Lorena map opt-in applies total Telefonica once with explicit unassigned costs, never false ISP coverage', () => {
  const rs = carrierYear(), options = { carrierLines: true, carrierContractMap: true } as const;
  // Documentary attribution requires native client identity, unlike the old
  // synthetic ISP-only fixture. Preserve both native mirrors and provider IO.
  for (const k of [...rs[10].clients.flatMap((c: Row) => c.contracts), ...rs[10].contracts]) {
    if (k.contractCode === '5022') Object.assign(k, { clientName: 'HOTEL MONT ROMIES, S.L.', tariff: 'TRENCALOS 30' });
  }
  rs[10].clients.find((c: Row) => c.clientCode === '2509').clientName = 'HOTEL MONT ROMIES, S.L.';
  const plans = buildStagingDocumentaryPlans(rs[10], options), tele = plans.find(p => p.id === 'telefonica-lineas')!;
  assert.equal(tele.blockingPending.length, 0); assert.equal(sum(tele.pools.map(p => p.amountCents)), 259213);
  assert(!plans.some(p => p.id === 'telefonica-5022'));
  assert(tele.pools.flatMap(p => p.allocations).some(a => a.pendingLabel && a.pendingProduct === 'Telefónica'));
  const reclaim = tele.pools.flatMap(p => p.allocations).filter(a => a.structureLabel);
  assert.equal(reclaim.length, 3); assert.equal(sum(reclaim.map(a => a.amountCents)), 4500);
  assert(reclaim.every(a => a.structureLabel?.startsWith('línea de baja – reclamar a Movistar')));
  const projected = projectStagingDocumentaryReports(rs, options), nov = projected[10];
  assert.equal(nov.controls.stagingDocumentary.carrierLineAttribution.appliedTelefonica, true);
  assert.equal(nov.controls.stagingDocumentary.carrierLineAttribution.ispExportClaimed, false);
  assert.equal(nov.controls.stagingDocumentary.carrierLineAttribution.financialCostComplete, true);
  assert.equal(nov.controls.stagingDocumentary.carrierLineAttribution.recipientAssignmentComplete, false);
  assert.equal(nov.controls.stagingDocumentary.acceptanceComplete, false);
  assert.equal(nov.controls.stagingDocumentary.carrierLineAttribution.reclaimMovistarCents, '4500');
  assert.equal(nov.products.find((p: Row) => p.product === 'Telefónica').estimatedCost, 0);
  assert(nov.controls.documentaryAttribution.pendingLines.length > 0);
  const teleStructure = nov.controls.documentaryStructure.lines.filter((l: Row) => l.source.startsWith('declaracion:Victor:20261216:telefonica-lineas:'));
  assert.equal(teleStructure.length, 3);
  assert(teleStructure.every((l: Row) => l.label.startsWith('línea de baja – reclamar a Movistar')));
  assert.equal(sum(teleStructure.map((l: Row) => Number(l.amountCents))), 4500);
  assert.equal(nov.contracts.find((k: Row) => k.contractCode === '5022').cost, 61.72);
  assert.deepEqual(restoreDocumentaryProjection(nov), rs[10]);
});
test('Lorena map pending costs have sealed own-month and annual mirrors without duplicate group cost', () => {
  const options = { carrierLines: true, carrierContractMap: true } as const, bs = carrierYear();
  const rs = projectStagingDocumentaryReports(bs, options), nov = rs[10];
  const pending = nov.controls.documentaryAttribution.pendingLines;
  assert(pending.every((l: Row) => l.month === '2026-11'));
  for (const r of rs) {
    assert.deepEqual(r.controls.documentaryAttribution.pendingLines, pending);
    assert.deepEqual(restoreDocumentaryProjection(r), bs.find(b => b.period === r.period));
    assert.deepEqual(r.controls.reconciliation, bs.find(b => b.period === r.period)!.controls.reconciliation);
    assert.deepEqual(r.controls.billedIncome, bs.find(b => b.period === r.period)!.controls.billedIncome);
  }
  assert.deepEqual(projectStagingDocumentaryReports(JSON.parse(JSON.stringify(rs)), options), rs);
  const corrupt = JSON.parse(JSON.stringify(nov)); corrupt.controls.documentaryAttribution.pendingLines[0].amountCents = '0';
  assert.throws(() => restoreDocumentaryProjection(corrupt), /PROJECTION_DRIFT/);
});
