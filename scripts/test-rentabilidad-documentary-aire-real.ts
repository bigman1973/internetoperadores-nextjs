import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { buildPlan, AIRE_REAL_DECLARATION as D, AIRE_REAL_TARIFFS } from '../lib/rentabilidad/documentary-aire-real';
import { IP_AIRE_CLASSIFICATION_POLICY } from '../lib/rentabilidad/classification-ip-aire';
import { projectDocumentaryReport, restoreDocumentaryProjection } from '../lib/rentabilidad/documentary-projection';
import type { DocumentaryPlan } from '../lib/rentabilidad/documentary-projection';

type Row = Record<string, any>;
const IP = [...IP_AIRE_CLASSIFICATION_POLICY.contractCodes].sort();
const PBX = 'factura:fa4911a9-c817-4292-b727-0894797e72f1:linea:0';
const PBX_ID = 'fa4911a9-c817-4292-b727-0894797e72f1';
const OTHER = 'factura:other:linea:0';
const OLD_IP = 'DECLARACION_DOCUMENTADA_VICTOR:20261216:FA_2026_0098594:IP_ESTATICA';
const options = { enabled: true, environment: 'STAGING', basis: 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL' } as const;
const pool = (p: DocumentaryPlan, suffix: string) => p.pools.find(v => v.key.endsWith(`:${suffix}`))!;
const total = (p: DocumentaryPlan) => p.pools.reduce((n, v) => n + v.amountCents, 0);
const sum = (as: DocumentaryPlan['pools'][number]['allocations']) => as.reduce((n, a) => n + a.amountCents, 0);
function freeze<T>(v: T): T {
  if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); }
  return v;
}
function contract(code: string, tariff: string, income = 10): Row {
  return { contractCode: code, product: D.provider, provider: D.provider, clientCode: 'aire-client', tariff,
    income, rawIncome: income, cost: 0, rawCost: 0, knownCost: 0, estimatedCost: 0, rawEstimatedCost: 0,
    costSources: [], pendingCost: false, margin: income };
}
function fixture(): Row {
  const contracts = [
    ...IP.map(c => contract(c, 'IP FIJA')),
    contract('canario-ignored-placeholder', 'NOT USED'),
    contract('6001', 'CANARIO 15', 1), contract('6002', 'CANARIO 40', 2), contract('6003', 'CANARIO 25', 0),
    contract('6101', 'AN- FIBRA 300', 1), contract('6102', 'AN-FIBRA 600', 2), contract('6103', 'AN-FIBRA 300', 0),
    contract('5754', 'AN-DATA PRO 500GB'), contract('5218', 'SERVICIOS VARIOS'), contract('5220', 'SERVICIOS VARIOS'),
  ].filter(c => c.contractCode !== 'canario-ignored-placeholder');
  const estimate = { source: D.estimateSource, provider: D.provider, status: 'ESTIMADO', amount: 3027.83 };
  const pbx = { source: PBX, sourceId: PBX_ID, provider: D.provider, status: 'REAL', amount: 184.03 };
  const target = contracts.find(c => c.contractCode === '899')!;
  target.costSources = [structuredClone(estimate), structuredClone(pbx)];
  Object.assign(target, { estimatedCost: 3027.83, rawEstimatedCost: 3027.83, cost: 184.03, rawCost: 184.03, knownCost: 184.03 });
  const other = { ...contract('1025', 'CACATUA (Cablemóvil)', 13.76), product: 'Cablemóvil/Xfera', provider: 'Cablemóvil',
    clientCode: 'other-client', cost: -5, rawCost: -5, knownCost: -5, estimatedCost: 10, rawEstimatedCost: 10,
    costSources: [{ source: OTHER, sourceId: 'other', provider: 'Other', status: 'REAL', amount: -5 },
      { source: 'estimacion:other', provider: 'Other', status: 'ESTIMADO', amount: 10 }] };
  const consolidated = { cost: 3216.86, rawCost: 3216.86, knownCost: 179.03, estimatedCost: 3037.83, rawEstimatedCost: 3037.83, margin: 1000 };
  return {
    period: D.month, mode: 'real', contracts: [...contracts, other],
    products: [
      { product: D.provider, income: 1000, rawIncome: 1000, cost: 184.03, rawCost: 184.03, knownCost: 184.03,
        estimatedCost: 3027.83, rawEstimatedCost: 3027.83, sources: [estimate, pbx] },
      { product: 'Cablemóvil/Xfera', income: 13.76, rawIncome: 13.76, cost: -5, rawCost: -5, knownCost: -5,
        estimatedCost: 10, rawEstimatedCost: 10, sources: structuredClone(other.costSources) },
    ], summary: { consolidated: structuredClone(consolidated), month: structuredClone(consolidated) },
    businessBlocks: { months: [{ month: '2026-10', total: structuredClone(consolidated), blocks: [] },
      { month: D.month, total: structuredClone(consolidated), blocks: [] }] }, controls: {},
  };
}
function ok(r = fixture()): DocumentaryPlan { const p = buildPlan(r); assert.deepEqual(p.pending, []); assert.equal(total(p), 305368); return p; }
function pending(r: Row, pattern: RegExp): void { const p = buildPlan(r); assert.deepEqual(p.pools, []); assert.ok(p.pending.some(v => pattern.test(v)), JSON.stringify(p.pending)); }
function addReal(r: Row, number: string, amount: number, description = 'Servicios móviles', id = 'real-mobile'): void {
  r.products[0].sources.push({ source: `factura:${id}:linea:0`, sourceId: id, invoiceNumber: number,
    provider: D.provider, status: 'REAL', amount, description, sourceMonth: D.month });
  r.products[0].cost = Math.round((r.products[0].cost + amount) * 100) / 100;
  r.products[0].rawCost = r.products[0].cost;
}

test('SYNTHETIC: total 305368c, cinco facturas/seis pools, todos REAL y reemplazo sólo primero', () => {
  const p = ok(); assert.equal(p.id, 'aire-real'); assert.equal(p.month, D.month); assert.equal(p.pools.length, 6);
  assert.deepEqual(p.pools.map(v => v.amountCents), [17239, 214989, 25670, 6370, 25000, 16100]);
  assert.deepEqual(pool(p, 'ip').replaceSourceKeys, [D.estimateSource]);
  assert.ok(p.pools.slice(1).every(v => v.replaceSourceKeys.length === 0));
  assert.equal(new Set(p.pools.map(v => v.source)).size, 6);
  assert.equal(new Set(p.pools.map(v => v.invoiceNumber)).size, 5);
  for (const v of p.pools) {
    assert.equal(v.status, 'REAL'); assert.equal(v.sourceMonth, D.month); assert.equal(sum(v.allocations), v.amountCents);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'sourceId'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'invoiceId'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'reserveFromSource'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(v, 'replaceProviderOnContractCodes'), false);
  }
  assert.match(p.notes.join('\n'), /2585c.*no conservación/);
});

test('SYNTHETIC: IP exactamente 20, 14366c clientes + 2873c estructura; cuatro IP no extra', () => {
  const v = pool(ok(), 'ip'); const client = v.allocations.filter(a => a.contractCode);
  assert.deepEqual(client.map(a => a.contractCode), IP); assert.equal(sum(client), 14366);
  assert.deepEqual(v.allocations.filter(a => a.structureLabel), [{ structureLabel: 'IP sin asignar', amountCents: 2873 }]);
  assert.deepEqual(client.map(a => a.amountCents), [...Array(6).fill(719), ...Array(14).fill(718)]);
  const r = fixture(); r.contracts.push(contract('9999', 'IP FIJA', 1e9));
  assert.deepEqual(pool(ok(r), 'ip').allocations, v.allocations);
});

test('SYNTHETIC: móvil Canario 214989c y AN-FIBRA 32040c en facturas separadas, proporción 1:2', () => {
  const p = ok(); assert.deepEqual(pool(p, 'mobile').allocations.map(a => a.amountCents), [71663, 143326, 0]);
  assert.deepEqual(pool(p, 'ftth').allocations.map(a => a.amountCents), [8557, 17113, 0]);
  assert.deepEqual(pool(p, 'ion').allocations.map(a => a.amountCents), [2123, 4247, 0]);
  assert.match(pool(p, 'mobile').description, /real repartido/);
  assert.deepEqual(pool(p, 'ftth').allocations.map(a => a.contractCode), pool(p, 'ion').allocations.map(a => a.contractCode));
  assert.equal(pool(p, 'ftth').invoiceNumber, '2026T1-133315'); assert.equal(pool(p, 'ion').invoiceNumber, 'FA 2026/0093707');
  assert.equal(pool(p, 'ftth').amountCents + pool(p, 'ion').amountCents, 32040);
});

test('SYNTHETIC: Som SAT sólo 5754, circuito sólo 5218 y 5220 cero existente', () => {
  const p = ok(); assert.deepEqual(pool(p, 'sat').allocations, [{ contractCode: '5754', amountCents: 25000 }]);
  assert.deepEqual(pool(p, 'circuit').allocations, [{ contractCode: '5218', amountCents: 16100 }, { contractCode: '5220', amountCents: 0 }]);
  const r = fixture(); r.contracts = r.contracts.filter((c: Row) => c.contractCode !== '5220');
  assert.deepEqual(pool(ok(r), 'circuit').allocations, [{ contractCode: '5218', amountCents: 16100 }]);
  for (const c of ['5754', '5218']) { const missing = fixture(); missing.contracts = missing.contracts.filter((k: Row) => k.contractCode !== c); pending(missing, /SOM_CENSUS_REQUIRED/); }
});

test('SYNTHETIC: rawIncome manda; income sólo si raw ausente, nunca contractedIncome', () => {
  const r = fixture(); r.contracts.forEach((c: Row) => { c.income = 999; c.contractedIncome = 9999; });
  assert.deepEqual(pool(ok(r), 'mobile').allocations.map(a => a.amountCents), [71663, 143326, 0]);
  const s = fixture(); s.contracts.forEach((c: Row) => { delete c.rawIncome; }); assert.deepEqual(ok(s), ok());
});

test('SYNTHETIC: pesos subcéntimo conocidos no se truncan; largest remainder determinista', () => {
  const r = fixture(); r.contracts.filter((c: Row) => IP.includes(c.contractCode)).forEach((c: Row) => { c.rawIncome = 0; });
  r.contracts.find((c: Row) => c.contractCode === IP[0]).rawIncome = 1e-8;
  r.contracts.find((c: Row) => c.contractCode === IP[1]).rawIncome = 2e-8;
  assert.deepEqual(pool(ok(r), 'ip').allocations.slice(0, 2).map(a => a.amountCents), [4789, 9577]);
  r.contracts.find((c: Row) => c.contractCode === '6001').rawIncome = 0.0001;
  r.contracts.find((c: Row) => c.contractCode === '6002').rawIncome = 0.0002;
  assert.deepEqual(pool(ok(r), 'mobile').allocations.map(a => a.amountCents), [71663, 143326, 0]);
  const reversed = structuredClone(r); reversed.contracts.reverse(); reversed.products.reverse(); assert.deepEqual(ok(reversed), ok(r));
});

test('SYNTHETIC: desconocido bloquea todo el reemplazo; cero/negativo conocido pesa cero', () => {
  for (const code of [IP[0], '6001', '6101']) for (const value of [undefined, null, NaN, Infinity, '10']) {
    const r = fixture(); r.contracts.find((c: Row) => c.contractCode === code).rawIncome = value; pending(r, /INCOME_REQUIRED/);
  }
  const r = fixture(); r.contracts.find((c: Row) => c.contractCode === '6001').incomePending = true; pending(r, /INCOME_REQUIRED/);
  const negative = fixture(); negative.contracts.find((c: Row) => c.contractCode === '6001').rawIncome = -100;
  assert.deepEqual(pool(ok(negative), 'mobile').allocations.map(a => a.amountCents), [0, 214989, 0]);
  const none = fixture(); none.contracts.filter((c: Row) => IP.includes(c.contractCode)).forEach((c: Row) => { c.rawIncome = 0; }); pending(none, /POSITIVE_INCOME_REQUIRED/);
});

test('SYNTHETIC: ausencia de censo y tarifas no exactas, sin fuzzy ni fallback global', () => {
  for (const group of ['IP FIJA', 'CANARIO', 'AN-']) {
    const r = fixture(); r.contracts = r.contracts.filter((c: Row) => !c.tariff.startsWith(group)); pending(r, /CENSUS_REQUIRED/);
  }
  const r = fixture(); r.contracts.push(contract('9998', 'Canario 15', 1e9), contract('9997', 'AN FIBRA 300', 1e9));
  assert.deepEqual(ok(r).pools.map(v => v.allocations), ok().pools.map(v => v.allocations));
  assert.ok(AIRE_REAL_TARIFFS.fibre.includes('AN- FIBRA 300'));
});

test('SYNTHETIC: otros meses no-op; forma y mes contradictorio rechazados', () => {
  for (const month of ['2026-10', '2026-12', '2027-11']) { const p = buildPlan({ month }); assert.deepEqual(p.pools, []); assert.deepEqual(p.pending, []); assert.match(p.notes[0], /NOOP/); }
  for (const period of ['', '2026-13', '2026-11-01', ' 2026-11']) assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan({ period: D.month, month: '2026-12' }), /INVALID_MONTH/);
  assert.throws(() => buildPlan(null as any), /INVALID_REPORT/);
  const r = fixture(); delete r.period; r.month = D.month; assert.equal(total(ok(r)), 305368);
});

test('SYNTHETIC: faltante/duplicado/incorrecto pool estimado nativo queda pending, sin suma nueva', () => {
  const missing = fixture(); missing.products[0].sources.shift(); pending(missing, /NATIVE_SOURCE_REQUIRED/);
  const duplicate = fixture(); duplicate.products[0].sources.push(structuredClone(duplicate.products[0].sources[0])); pending(duplicate, /NATIVE_SOURCE_REQUIRED/);
  for (const update of [{ amount: 3027.82 }, { provider: 'Other' }, { status: 'REAL' }, { sourceId: 'invented' }]) {
    const r = fixture(); Object.assign(r.products[0].sources[0], update); pending(r, /NATIVE_SOURCE_IDENTITY_MISMATCH/);
  }
});

test('SYNTHETIC: identidad REAL previa exacta se retira UNA VEZ además del estimado', () => {
  const r = fixture(); addReal(r, 'FA 2026/0098594', 2322.28);
  const p = ok(r); assert.deepEqual(p.pools[0].replaceSourceKeys, [D.estimateSource, 'factura:real-mobile:linea:0']);
  assert.ok(p.pools.slice(1).every(v => v.replaceSourceKeys.length === 0));
  const out = projectDocumentaryReport(r, [p], options);
  assert.equal(out.products[0].sources.filter((s: Row) => s.source === 'factura:real-mobile:linea:0').length, 0);
  assert.equal(out.controls.documentaryAttribution.groupCostDeltaCents, String(2585 - 232228));
});

test('SYNTHETIC: fuente REAL por descriptors, números exactos y scope; nunca selección por importe', () => {
  const r = fixture(); addReal(r, 'FA 2026/0093707', 63.7, 'ION', 'ion-id');
  delete r.products[0].sources[2].invoiceNumber;
  r.nativeSourceData = { purchaseDescriptors: [{ id: 'ion-id', provider: D.provider, number: 'FA 2026/0093707' }] };
  assert.ok(ok(r).pools[0].replaceSourceKeys.includes('factura:ion-id:linea:0'));
  const equal = fixture(); addReal(equal, 'UNA FACTURA AJENA', 2322.28);
  assert.deepEqual(ok(equal).pools[0].replaceSourceKeys, [D.estimateSource]);
  const out = projectDocumentaryReport(equal, [ok(equal)], options);
  assert.ok(out.products[0].sources.some((s: Row) => s.invoiceNumber === 'UNA FACTURA AJENA'));
});

test('SYNTHETIC: colisiones REAL previas y atribuciones huérfanas no duplican presupuesto', () => {
  for (const update of [{ amount: 2322.27 }, { status: 'ESTIMADO' }, { source: 'unproven' }, { sourceId: undefined }]) {
    const r = fixture(); addReal(r, 'FA 2026/0098594', 2322.28); Object.assign(r.products[0].sources[2], update); pending(r, /PREEXISTING_REAL/);
  }
  const dup = fixture(); addReal(dup, 'FA 2026/0098594', 2322.28); dup.products[0].sources.push(structuredClone(dup.products[0].sources[2])); pending(dup, /AMBIGUOUS_REAL_SOURCE/);
  const previous = fixture(); const source = pool(ok(), 'ip').source;
  previous.products[0].sources.push({ source, provider: D.provider, status: 'REAL', amount: 172.39 }); pending(previous, /PREEXISTING_REAL_COLLISION/);
  const orphan = fixture(); orphan.contracts[0].costSources.push({ source, provider: D.provider, status: 'REAL', amount: 1 }); pending(orphan, /ORPHAN_REAL_COLLISION/);
});

test('SYNTHETIC: antigua declaración IP exacta admite sustitución; otro alcance queda pending', () => {
  const r = fixture(); r.products[0].sources.push({ source: OLD_IP, provider: D.provider, status: 'REAL', invoiceNumber: 'FA 2026/0098594', amount: 172.39 });
  assert.deepEqual(ok(r).pools[0].replaceSourceKeys, [D.estimateSource, OLD_IP]);
  r.products[0].sources[2].amount = 172.4; pending(r, /PREEXISTING_IP_IDENTITY_MISMATCH/);
});

test('SYNTHETIC: todos los reales de facturas exactas se retiran desde el primer pool; PBX excluido', () => {
  const r = fixture();
  for (const [number, amount, id] of [
    ['FA 2026/0098594', 2322.28, 'mobile'], ['2026T1-133315', 256.7, 'ftth'],
    ['FA 2026/0093707', 63.7, 'ion'], ['FA 2026/0093559', 250, 'sat'], ['FA 2026/0093786', 161, 'circuit'],
  ] as const) addReal(r, number, amount, 'Factura exacta', id);
  const p = ok(r);
  assert.equal(p.pools[0].replaceSourceKeys.length, 6);
  assert.ok(p.pools.slice(1).every(v => v.replaceSourceKeys.length === 0));
  assert.ok(!p.pools[0].replaceSourceKeys.includes(PBX));
  const out = projectDocumentaryReport(r, [p], options);
  assert.equal(out.controls.documentaryAttribution.groupCostDeltaCents, String(D.groupDeltaCents - D.replacementCents));
});

test('SYNTHETIC: IP REAL aislada necesita alcance literal, no basta importe 17239c coincidente', () => {
  const r = fixture(); addReal(r, 'FA 2026/0098594', 172.39, 'IP estática', 'ip-only');
  assert.ok(ok(r).pools[0].replaceSourceKeys.includes('factura:ip-only:linea:0'));
  r.products[0].sources[2].description = 'Servicios de telecomunicaciones'; pending(r, /PREEXISTING_REAL_SCOPE_MISMATCH/);
});

test('SYNTHETIC: base anual/contractual/documentary previa se rechaza y duplicación de placement bloquea', () => {
  for (const update of [{ mode: 'contracted' }, { contractedBasis: true }, { documentaryProjectionBase: {} },
    { controls: { annualServices: {} } }, { annualServicesProjectionBase: {} }]) {
    const r = fixture(); Object.assign(r, update); pending(r, /OWN_MONTH_BEFORE_ANNUAL_REQUIRED/);
  }
  const duplicate = fixture(); const c = duplicate.contracts.find((v: Row) => v.contractCode === '899');
  c.costSources.push(structuredClone(c.costSources[0])); pending(duplicate, /PLACEMENT_IDENTITY_MISMATCH/);
});

test('SYNTHETIC: PBX nunca se duplica ni se retira; 1025 informativo y abonos ajenos intactos', () => {
  const r = fixture(), before = structuredClone(r); const p = ok(r);
  assert.ok(p.pools.every(v => v.invoiceNumber !== 'FA 2026/0101531' && !v.replaceSourceKeys.includes(PBX)));
  assert.ok(p.pools.every(v => v.allocations.every(a => a.contractCode !== '1025')));
  const out = projectDocumentaryReport(r, [p], options);
  assert.deepEqual(out.products[1], before.products[1]);
  assert.deepEqual(out.contracts.find((c: Row) => c.contractCode === '1025'), before.contracts.find((c: Row) => c.contractCode === '1025'));
  assert.deepEqual(out.products[0].sources.find((s: Row) => s.source === PBX), before.products[0].sources.find((s: Row) => s.source === PBX));
  assert.equal(out.products[0].sources.filter((s: Row) => s.source === PBX).length, 1);
});

test('SYNTHETIC: proyector retira todo estimado y atribuciones exactas sin residual; delta +2585', () => {
  const r = freeze(fixture()), before = JSON.stringify(r), p = ok(r); const out = projectDocumentaryReport(r, [p], options);
  assert.equal(JSON.stringify(r), before); assert.equal(out.products[0].estimatedCost, 0);
  assert.equal(out.products[0].cost, (D.pbxCents + D.replacementCents - D.ipStructureCents) / 100);
  assert.equal(out.products[0].sources.some((s: Row) => s.source === D.estimateSource), false);
  assert.ok(out.contracts.every((c: Row) => c.costSources.every((s: Row) => s.source !== D.estimateSource)));
  assert.equal(out.controls.documentaryAttribution.groupCostDeltaCents, '2585');
  assert.equal(out.controls.documentaryAttribution.groupKnownDeltaCents, '305368');
  assert.equal(out.controls.documentaryStructure.monthly[D.month].amountCents, '2873');
  assert.equal(out.controls.documentaryAttribution.pools.reduce((n: number, v: Row) => n + Number(v.financialChangeCents), 0), 2585);
  assert.ok(out.controls.documentaryAttribution.pools.some((v: Row) => v.financialConservation === false));
  assert.deepEqual(out.businessBlocks.months[0], r.businessBlocks.months[0]);
  assert.deepEqual(restoreDocumentaryProjection(out), r);
  assert.strictEqual(projectDocumentaryReport(out, [p], options), out);
  assert.equal(out.contracts.find((c: Row) => c.contractCode === '5220').costSources.find((s: Row) => s.documentaryPoolKey?.endsWith(':circuit')).amount, 0);
});

test('SYNTHETIC: mirrors exactos funcionan sin duplicación; contradictorios/duplicados pending', () => {
  const r = fixture(); r.clients = [{ clientCode: 'aire-client', contracts: structuredClone(r.contracts.filter((c: Row) => c.clientCode === 'aire-client')) },
    { clientCode: 'other-client', contracts: structuredClone(r.contracts.filter((c: Row) => c.clientCode === 'other-client')) }];
  assert.deepEqual(ok(r), ok()); const out = projectDocumentaryReport(r, [ok(r)], options);
  assert.deepEqual(out.clients[0].contracts, out.contracts.filter((c: Row) => c.clientCode === 'aire-client'));
  r.clients[0].contracts[0].rawIncome = 20; pending(r, /CONTRADICTORY_CENSUS/);
  const dup = fixture(); dup.contracts.push(structuredClone(dup.contracts[0])); pending(dup, /DUPLICATE_CONTRACT/);
});

test('SYNTHETIC: pureza, entradas inmutables y sin IO/BigInt literal incompatible ES2017', () => {
  const r = freeze(fixture()), before = JSON.stringify(r), p = ok(r); p.pools[0].allocations[0].amountCents = 999; p.notes.push('mutated');
  assert.equal(JSON.stringify(r), before); assert.ok(!ok(r).notes.includes('mutated'));
  const source = readFileSync(new URL('../lib/rentabilidad/documentary-aire-real.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b\d+n\b/); assert.doesNotMatch(source, /\b(?:require|fetch|readFileSync|writeFileSync|execSync)\s*\(/);
  assert.doesNotMatch(source, /\b(?:process|globalThis|window|document|prisma)\s*\./);
  assert.doesNotMatch(source, /import\s+(?!type\b).*from\s+['"].*(?:executor|projection|runtime)/);
});

test('OWN NATIVE: captura clasificada/conciliada/billed antes annual produce los seis pools sin pending', () => {
  const path = '/home/ubuntu/rentabilidad-20261124/privado/20261216-documentary-close-native-november.json';
  if (!existsSync(path)) return; // Portable synthetic suite; capture stays outside repo.
  const r = JSON.parse(readFileSync(path, 'utf8')); const before = JSON.stringify(r); const p = ok(r);
  assert.equal(JSON.stringify(r), before);
  assert.equal(pool(p, 'mobile').allocations.length, 507); assert.equal(pool(p, 'ftth').allocations.length, 13);
  assert.equal(pool(p, 'ip').allocations.filter(a => a.contractCode).length, 20);
  assert.deepEqual(p.pools[0].replaceSourceKeys, [D.estimateSource]);
  console.log('OWN_NATIVE_AIRE_REAL', JSON.stringify({ pools: p.pools.map(v => ({ key: v.key, invoiceNumber: v.invoiceNumber, amountCents: v.amountCents, recipients: v.allocations.length })), pending: p.pending, censusNote: p.notes[p.notes.length - 1] }));
});
