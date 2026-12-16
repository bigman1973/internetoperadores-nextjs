import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildPlan } from '../lib/rentabilidad/documentary-aire-ip';
import { IP_AIRE_CLASSIFICATION_POLICY } from '../lib/rentabilidad/classification-ip-aire';

// Synthetic fixtures: do not claim supplier receipt evidence or realized margins.
const CODES = [...IP_AIRE_CLASSIFICATION_POLICY.contractCodes].sort();
const DECLARATION = 'DECLARACION_DOCUMENTADA_VICTOR:20261216:FA_2026_0098594:IP_ESTATICA';
const GLOBAL_ESTIMATE = 'estimacion:2026-11:aire networks:referencia';
const OTHER_INVOICE = 'factura:fa4911a9-c817-4292-b727-0894797e72f1:linea:0';
const sum = (plan: ReturnType<typeof buildPlan>) => plan.pools[0].allocations.reduce((s, a) => s + a.amountCents, 0);
function fixture(): Record<string, any> {
  return {
    period: '2026-11',
    contracts: CODES.map(contractCode => ({ contractCode, clientCode: 'client', product: 'Aire Networks', income: 10, rawIncome: 10, costSources: [] })),
    products: [{ product: 'Aire Networks', sources: [] }],
  };
}
function freeze(value: any): any {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function withExactDocument(): Record<string, any> {
  const r = fixture();
  r.nativeSourceData = { purchaseDescriptors: [{ id: 'ip-doc', provider: 'Aire Networks', number: 'FA 2026/0098594', lineDescriptors: [{ descripcion: 'IP estática', importeNeto: 172.39 }] }] };
  r.products[0].sources = [{ source: 'factura:ip-doc:linea:0', sourceId: 'ip-doc', provider: 'Aire Networks', amount: 172.39, status: 'REAL' }];
  return r;
}

test('SYNTHETIC: 17239c autoritativos, veinte códigos exactos y largest remainder por orden literal', () => {
  const p = buildPlan(fixture());
  assert.equal(p.id, 'aire-ip');
  assert.equal(p.month, '2026-11');
  assert.equal(p.pools.length, 1);
  const pool = p.pools[0];
  assert.equal(pool.amountCents, 17239);
  assert.equal(pool.status, 'REAL');
  assert.equal(pool.source, DECLARATION);
  assert.equal(pool.invoiceNumber, 'FA 2026/0098594');
  assert.equal(Object.hasOwn(pool, 'sourceId'), false);
  assert.equal(Object.hasOwn(pool, 'sourceMonth'), false);
  assert.equal(Object.hasOwn(pool, 'replaceProviderOnContractCodes'), false);
  assert.deepEqual(pool.replaceSourceKeys, []);
  assert.deepEqual(pool.allocations.map(a => a.contractCode), CODES);
  assert.equal(sum(p), 17239);
  assert.deepEqual(pool.allocations.map(a => a.amountCents), [...Array(19).fill(862), 861]);
  assert.match(pool.description, /declaración documentada de Víctor/);
});

test('SYNTHETIC: proporción de ingreso vigente raw, no contratado, facturado histórico ni tarifa', () => {
  const r = fixture();
  r.contracts.forEach((c: any) => { c.rawIncome = 0; c.income = 999; c.contractedIncome = 500; });
  r.contracts[0].rawIncome = 1;
  r.contracts[1].rawIncome = 2;
  const p = buildPlan(r);
  assert.equal(sum(p), 17239);
  assert.deepEqual(p.pools[0].allocations.slice(0, 2).map(a => a.amountCents), [5746, 11493]);
  assert.ok(p.pools[0].allocations.slice(2).every(a => a.amountCents === 0));
});

test('SYNTHETIC: conserva pesos subcéntimo y notación científica sin truncarlos a céntimos', () => {
  const r = fixture();
  r.contracts.forEach((c: any) => { c.rawIncome = 0; });
  r.contracts[0].rawIncome = 1e-8;
  r.contracts[1].rawIncome = 2e-8;
  assert.deepEqual(buildPlan(r).pools[0].allocations.slice(0, 2).map(a => a.amountCents), [5746, 11493]);
});

test('SYNTHETIC: negativos y cero pesan cero, no generan importes negativos ni gratuidad', () => {
  const r = fixture();
  r.contracts[0].rawIncome = -1000;
  r.contracts[1].rawIncome = 0;
  const p = buildPlan(r);
  assert.equal(sum(p), 17239);
  assert.equal(p.pools[0].allocations[0].amountCents, 0);
  assert.equal(p.pools[0].allocations[1].amountCents, 0);
  assert.ok(p.pools[0].allocations.every(a => Number.isInteger(a.amountCents) && a.amountCents >= 0));
  r.contracts.forEach((c: any) => { c.rawIncome = -1; });
  const none = buildPlan(r);
  assert.deepEqual(none.pools, []);
  assert.ok(none.pending.some(s => s.startsWith('POSITIVE_INCOME_REQUIRED')));
});

test('SYNTHETIC: ingreso desconocido/pending no usa fallback a precio o contratado', () => {
  for (const value of [null, undefined, NaN, Infinity, '10']) {
    const r = fixture();
    r.contracts[0].rawIncome = value;
    assert.deepEqual(buildPlan(r).pools, []);
  }
  const r = fixture();
  r.contracts[0].incomePending = true;
  assert.deepEqual(buildPlan(r).pools, []);
  delete r.contracts[0].incomePending;
  r.contracts.forEach((c: any) => { delete c.rawIncome; });
  assert.equal(sum(buildPlan(r)), 17239);
});

test('SYNTHETIC: otro mes es noop, entradas y meses contradictorios fallan cerrados', () => {
  for (const period of ['2026-10', '2026-12', '2027-11']) {
    const p = buildPlan({ period });
    assert.equal(p.month, period);
    assert.deepEqual(p.pools, []);
    assert.match(p.notes[0], /NOOP/);
  }
  for (const period of ['', '2026-13', '2026-11-01', ' 2026-11', '2026-11\n', '2026']) {
    assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  }
  assert.throws(() => buildPlan({ period: '2026-11', month: '2026-10' }), /CONTRADICTORY_MONTH/);
  assert.throws(() => buildPlan(null as any), /INVALID_REPORT/);
  const r = fixture(); delete r.period; r.month = '2026-11';
  assert.equal(sum(buildPlan(r)), 17239);
});

test('SYNTHETIC: censo completo exacto, sin fuzzy por nombre, código numérico o alias formateado', () => {
  for (const badCode of ['02844', '2844 ', 2844, 'TIRESA', 'IP FIJA']) {
    const r = fixture();
    r.contracts.find((c: any) => c.contractCode === '2844').contractCode = badCode;
    assert.deepEqual(buildPlan(r).pools, []);
  }
  const r = fixture();
  r.contracts.push({ contractCode: '9999', income: 1e6, tariff: 'IP FIJA' });
  assert.equal(sum(buildPlan(r)), 17239);
  assert.equal(buildPlan(r).pools[0].allocations.length, 20);
  r.contracts.push({ ...r.contracts[0] });
  assert.throws(() => buildPlan(r), /DUPLICATE_CONTRACT/);
});

test('SYNTHETIC: índices de contratos anidados y planos coinciden o fallan sin sumar dos veces', () => {
  const r = fixture();
  r.clients = [{ clientCode: 'client', contracts: structuredClone(r.contracts) }];
  assert.equal(sum(buildPlan(r)), 17239);
  const nested = structuredClone(r); delete nested.contracts;
  assert.deepEqual(buildPlan(nested), buildPlan(r));
  r.clients[0].contracts[0].rawIncome = 20;
  assert.throws(() => buildPlan(r), /CONTRADICTORY_CENSUS/);
  r.clients[0].contracts[0].clientCode = 'wrong';
  assert.throws(() => buildPlan(r), /CLIENT_MISMATCH/);
  const alias = fixture(); alias.contracts[0].codigoContratoIsp = 'wrong';
  assert.throws(() => buildPlan(alias), /CONFLICTING_CONTRACT_CODE/);
});

test('SYNTHETIC: inmutabilidad profunda, orden de entrada irrelevante y salida sin referencias compartidas', () => {
  const r = freeze(fixture()), before = JSON.stringify(r);
  const p = buildPlan(r);
  assert.deepEqual(buildPlan(r), p);
  const reversed = structuredClone(r); reversed.contracts.reverse();
  assert.deepEqual(buildPlan(reversed), p);
  p.pools[0].allocations[0].amountCents = 99999;
  p.pending.push('mutation');
  assert.equal(JSON.stringify(r), before);
  assert.equal(sum(buildPlan(r)), 17239);
  assert.ok(!buildPlan(r).pending.includes('mutation'));
});

test('SYNTHETIC: las cuatro extra quedan sin pool, cantidad de euros ni cero inventado', () => {
  const p = buildPlan(fixture());
  assert.equal(p.pools.length, 1);
  assert.ok(p.pending.some(s => s.startsWith('EXTRA_4_IP:') && s.includes('16–40')));
  assert.ok(p.pools[0].allocations.every(a => !Object.hasOwn(a, 'structureLabel')));
  assert.equal(p.pools[0].allocations.length, 20);
});

test('SYNTHETIC: el pool global estimado exige split concreto, preserva status y no elimina móvil', () => {
  const r = fixture();
  r.products[0].sources = [
    { source: OTHER_INVOICE, sourceId: 'fa4911a9-c817-4292-b727-0894797e72f1', provider: 'Aire Networks', status: 'REAL', amount: 184.03 },
    { source: GLOBAL_ESTIMATE, provider: 'Aire Networks', status: 'ESTIMADO', amount: 3027.83 },
  ];
  const before = JSON.stringify(r), p = buildPlan(r);
  assert.deepEqual(p.pools[0].replaceSourceKeys, []);
  assert.ok(p.pending.some(s => s.startsWith('SPLIT_REQUIRED') && s.includes(GLOBAL_ESTIMATE) && s.includes('302783c')));
  assert.ok(!p.pools[0].replaceSourceKeys.includes(OTHER_INVOICE));
  assert.equal(JSON.stringify(r), before);
  assert.equal(r.products[0].sources[1].status, 'ESTIMADO');
});

test('SYNTHETIC: no inventa documento a partir de otro número con mismo importe', () => {
  const r = withExactDocument();
  r.nativeSourceData.purchaseDescriptors[0].number = 'FA 2026/0101531';
  const p = buildPlan(r);
  assert.equal(p.pools[0].source, DECLARATION);
  assert.equal(p.pools[0].sourceId, undefined);
  assert.deepEqual(p.pools[0].replaceSourceKeys, []);
});

test('SYNTHETIC: total de factura móvil coincidente o descripción vaga no acredita línea IP', () => {
  for (const description of ['Servicios móviles', 'Servicios de telecomunicaciones', 'ip estatica', 'IP FIJA']) {
    const r = withExactDocument();
    r.nativeSourceData.purchaseDescriptors[0].lineDescriptors[0].descripcion = description;
    const p = buildPlan(r);
    assert.equal(p.pools[0].source, DECLARATION);
    assert.deepEqual(p.pools[0].replaceSourceKeys, []);
    assert.ok(p.pending.some(s => s.startsWith('DOCUMENT_LINE_REQUIRED')));
  }
});

test('SYNTHETIC: documento y línea IP exactos permiten reemplazo por identidad concreta', () => {
  const r = freeze(withExactDocument()), p = buildPlan(r);
  assert.equal(p.pools[0].source, 'factura:ip-doc:linea:0');
  assert.equal(p.pools[0].sourceId, 'ip-doc');
  assert.deepEqual(p.pools[0].replaceSourceKeys, ['factura:ip-doc:linea:0']);
  assert.equal(sum(p), 17239);
  assert.equal(p.pools[0].replaceProviderOnContractCodes, undefined);
  assert.ok(!p.pending.some(s => s.startsWith('SPLIT_REQUIRED')));
});

test('SYNTHETIC: evidencia estimada, importe desigual y duplicados documentales no se convierten en REAL de factura', () => {
  for (const mutate of [
    (r: any) => { r.products[0].sources[0].status = 'ESTIMADO'; },
    (r: any) => { r.products[0].sources[0].amount = 172.38; },
    (r: any) => { r.nativeSourceData.purchaseDescriptors[0].lineDescriptors[0].importeNeto = 172.38; },
    (r: any) => { r.nativeSourceData.purchaseDescriptors.push(structuredClone(r.nativeSourceData.purchaseDescriptors[0])); },
    (r: any) => { r.products[0].sources.push(structuredClone(r.products[0].sources[0])); },
  ]) {
    const r = withExactDocument(); mutate(r);
    const p = buildPlan(r);
    assert.equal(p.pools[0].source, DECLARATION);
    assert.equal(p.pools[0].sourceId, undefined);
    assert.deepEqual(p.pools[0].replaceSourceKeys, []);
    assert.ok(p.pending.some(s => /DOCUMENT_LINE_REQUIRED|AMBIGUOUS_DOCUMENT/.test(s)));
  }
});

test('SYNTHETIC: declaración previa permite reemplazo exacto, no suma repetida ni wildcard', () => {
  const r = fixture();
  r.products[0].sources = [{ source: DECLARATION, provider: 'Aire Networks', status: 'REAL', amount: 172.39 }];
  const p = buildPlan(r);
  assert.deepEqual(p.pools[0].replaceSourceKeys, [DECLARATION]);
  assert.equal(sum(p), 17239);
  r.products[0].sources[0].status = 'ESTIMADO';
  const collision = buildPlan(r);
  assert.deepEqual(collision.pools[0].replaceSourceKeys, []);
  assert.ok(collision.pending.some(s => s.startsWith('DECLARATION_COLLISION')));
});

test('SYNTHETIC: módulo puro, sin IO/credenciales/motor ni literales BigInt incompatibles con ES2017', () => {
  const source = readFileSync(new URL('../lib/rentabilidad/documentary-aire-ip.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b\d+n\b/);
  assert.doesNotMatch(source, /\b(?:require|fetch|readFileSync|writeFileSync|execSync)\s*\(/);
  assert.doesNotMatch(source, /\b(?:process|globalThis|window|document|prisma)\s*\./);
  assert.doesNotMatch(source, /from\s+['"].*(?:reconciliation|executor|projection|runtime)/);
});
