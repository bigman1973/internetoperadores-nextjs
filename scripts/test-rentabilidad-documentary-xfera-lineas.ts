import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlan, allocateByMobileCurrentIncome, XFERA_MOBILE_TARIFFS } from '../lib/rentabilidad/documentary-xfera-lineas';
import { XFERA_FIBRE_LINES, YOIGO_REAL_GROUPS } from '../lib/rentabilidad/documentary-carrier-declarations';
import { CARRIER_DECLARATION_HASH, type CarrierLookupEvidence, type CarrierPhoneLookup } from '../lib/rentabilidad/documentary-carrier-lookup';
import { projectDocumentaryReport, restoreDocumentaryProjection } from '../lib/rentabilidad/documentary-projection';
import { buildPlan as buildPbx, AIRE_PBX_MOVED_CODES, AIRE_PBX_NATIVE_GROUPS } from '../lib/rentabilidad/documentary-aire-pbx';

/** ALL fixtures/evidence below are SYNTHETIC, NOT live ISP evidence or readonly captures.
 * No file/DB/network/browser access. The literal declaration is the production module's
 * reviewed input; matches and native report rows here exist solely to exercise policy.
 */
type Row = Record<string, any>;
const PRODUCT = 'Cablemóvil/Xfera';
const VOLA = 'Xfera, Yoigo y Xtra pagados por Vola';
const VOLA_KEY = 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11';
const PBX_ID = 'fa4911a9-c817-4292-b727-0894797e72f1';
const PBX_SOURCE = `factura:${PBX_ID}:linea:0`;
const EST = 'estimacion:2026-11:xfera:referencia';
const MOBILE_SOURCE = 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0';
const YOIGO_SOURCE = 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0';
const OLD = [
  { source: EST, provider: 'Xfera', payer: 'IO', status: 'ESTIMADO', amount: 1788 },
  { source: MOBILE_SOURCE, sourceId: '10aa06e0-9d97-455c-883e-7e946e150b06', provider: 'XFERA MÓVILES, S.A.U.', payer: 'IO', status: 'REAL', amount: 406.53 },
  { source: YOIGO_SOURCE, sourceId: '990b8736-ffd5-45e7-84a7-d9e10bb8f01f', provider: 'XFERA MÓVILES, S.A.U.', payer: 'IO', status: 'REAL', amount: 80.88 },
  { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: VOLA, payer: 'Vola', status: 'ESTIMADO', amount: 293 },
];
const UNKNOWN_FIBRES = XFERA_FIBRE_LINES.filter(l => l.declaredCode.includes('?'));
const PHONE_CODES = new Map(UNKNOWN_FIBRES.map((l, i) => [l.phone, String(8000 + i)]));
const YOIGO_CODES = new Map(YOIGO_REAL_GROUPS.flatMap((g, i) => g.phones.map(p => [p, String(8100 + i)] as const)));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function freeze(v: any): any { if (v !== null && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; }
function native(code: string, extras: Row = {}): Row {
  return { contractCode: code, codigoContratoIsp: code, clientCode: ({ '5363': '13', '5497': '2587', '5499': '2587', '5881': '2587' } as Row)[code] ?? `synthetic-client-${code}`,
    product: PRODUCT, provider: 'Cablemóvil', tariff: 'CM- FIBRA 300', active: true,
    income: 10, rawIncome: 10, incomePending: false, contractedIncome: 20, rawContractedIncome: 20, contractedIncomePending: false,
    cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, costSources: [], ...extras };
}
function fixture(): Row {
  const byCode = new Map<string, Row>();
  for (const line of XFERA_FIBRE_LINES) if (!line.declaredCode.includes('?') && !['5368', '5407', '5971'].includes(line.declaredCode)) byCode.set(line.declaredCode, native(line.declaredCode));
  for (const code of PHONE_CODES.values()) byCode.set(code, native(code));
  for (const code of new Set(YOIGO_CODES.values())) byCode.set(code, native(code));
  for (const [i, code] of ['2038', '2815', '3208', '3862'].entries()) byCode.set(code, native(code, {
    tariff: i === 2 ? 'CACATUA + BONO 100MIN MOVIL EUROPA' : 'CACATUA (Cablemóvil)',
    income: i === 0 ? 0 : 1000, rawIncome: i === 0 ? 0.0003000000000010772 : 1000,
    contractedIncome: [0.0003, 13.7603, 23.11, 13.7603][i], rawContractedIncome: [0.0003, 13.7603, 23.11, 13.7603][i],
  }));
  XFERA_MOBILE_TARIFFS.forEach((tariff, i) => byCode.set(String(8200 + i), native(String(8200 + i), { tariff, rawIncome: i === 0 ? 0.0003 : i + 1, income: i === 0 ? 0 : i + 1, rawContractedIncome: 999999, contractedIncome: 999999 })));
  for (const code of ['5497', '5499', '5881', '5363']) Object.assign(byCode.get(code)!, { income: 0, rawIncome: 0, rawContractedIncome: 0, contractedIncome: 0, accountLabel: 'a cuenta' });
  for (const code of AIRE_PBX_MOVED_CODES) byCode.set(code, native(code, { tariff: code === '2755' ? 'CACATUA EMPRESA (Cablemóvil)' : 'CACATUA (Cablemóvil)' }));
  for (let i = 9000; byCode.size < 191; i++) byCode.set(String(i), native(String(i), { tariff: 'NOT A MOBILE SYNTHETIC' }));
  const contracts = [...byCode.values()];
  assert.equal(contracts.length, 191);
  // All four sources have all 191 old placements, including explicit zero-cost rows.
  // The exact integer residual on the first row ensures full source conservation.
  for (const s of OLD) {
    const total = Number((s.amount * 100).toFixed(0)), base = Math.floor(total / contracts.length), left = total % contracts.length;
    contracts.forEach((c, i) => {
      const amount = (base + (i < left ? 1 : 0)) / 100;
      c.costSources.push({ ...s, amount });
      const field = s.status === 'REAL' ? 'cost' : 'estimatedCost';
      c[field] = Number((c[field] + amount).toFixed(2)); c[`raw${field[0].toUpperCase()}${field.slice(1)}`] = c[field];
    });
  }
  const unrelated = [
    { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'RIPE', payer: 'IO', status: 'ESTIMADO', amount: 12.34 },
    { source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'Other provider synthetic', payer: 'Vola', status: 'ESTIMADO', amount: 8.76 },
  ];
  return { syntheticFixture: true, period: '2026-11', mode: 'real', contracts,
    products: [{ product: PRODUCT, income: 1910, rawIncome: 1910, cost: 487.41, rawCost: 487.41, estimatedCost: 2081, rawEstimatedCost: 2081, sources: clone(OLD) },
      { product: 'Red', income: 0, rawIncome: 0, cost: 0, rawCost: 0, estimatedCost: 21.1, rawEstimatedCost: 21.1, sources: unrelated }],
    externalCosts: [{ key: VOLA_KEY, month: '2026-11', product: PRODUCT, ...clone(OLD[3]) }],
    summary: { month: { cost: 2589.51, knownCost: 487.41, estimatedCost: 2102.1, margin: -679.51 } },
  };
}
function matched(phone: string, code: string): CarrierPhoneLookup {
  return { phone, field: 'telefono_contrato', status: 'MATCHED', matches: [{ contractCode: code, telefonoContrato: phone }], locator: 'SYNTHETIC TEST ONLY — exact phone' };
}
function evidence(): CarrierLookupEvidence {
  return { schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: '2026-11', declarationHash: CARRIER_DECLARATION_HASH,
    readOnly: true, provenance: 'ISP_EXPORT', capturedAt: '2026-12-16T17:00:00Z', complete: true,
    lookups: [...PHONE_CODES, ...YOIGO_CODES].map(([phone, code]) => matched(phone, code)) };
}
const opts = { enabled: true as const, environment: 'STAGING' as const };
const sum = (ns: number[]): number => ns.reduce((a, b) => a + b, 0);
const get = (r: Row, code: string): Row => r.contracts.find((c: Row) => c.contractCode === code)!;
const linePool = (plan: ReturnType<typeof buildPlan>, code: string) => plan.pools.find(p => p.key === `declaracion:victor:2026-11:xfera:fibra:${XFERA_FIBRE_LINES.find(l => l.declaredCode === code)!.phone}`)!;
function clientsOf(contracts: Row[]): Row[] {
  const clients = new Map<string, Row>();
  for (const row of contracts) {
    if (!clients.has(row.clientCode)) clients.set(row.clientCode, { clientCode: row.clientCode, contracts: [], income: 0, rawIncome: 0, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0 });
    const client = clients.get(row.clientCode)!;
    client.contracts.push(clone(row));
    for (const field of ['income', 'rawIncome', 'cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost']) client[field] += row[field];
  }
  return [...clients.values()];
}
function withoutContract(r: Row, code: string): void {
  const removed = get(r, code), receiver = r.contracts.find((c: Row) => c.contractCode !== code)!;
  for (const s of removed.costSources) {
    const native = receiver.costSources.find((x: Row) => x.source === s.source && x.provider === s.provider)!;
    native.amount = Number((native.amount + s.amount).toFixed(2));
    const field = s.status === 'REAL' ? 'cost' : 'estimatedCost';
    receiver[field] = Number((receiver[field] + s.amount).toFixed(2)); receiver[`raw${field[0].toUpperCase()}${field.slice(1)}`] = receiver[field];
  }
  r.contracts = r.contracts.filter((c: Row) => c.contractCode !== code);
}

test('SYNTHETIC: puro, determinista, presupuesto 329877 y cuatro fuentes una sola vez', () => {
  const r = freeze(fixture()), e = freeze(evidence()), before = JSON.stringify(r), plan = buildPlan(r, e);
  assert.deepEqual(plan.blockingPending, []); assert.equal(plan.pools.length, 114);
  assert.equal(JSON.stringify(r), before); assert.deepEqual(buildPlan(r, e), plan);
  assert.equal(sum(plan.pools.map(p => p.amountCents)), 329877);
  assert.equal(sum(plan.pools.slice(0, 108).map(p => p.amountCents)), 259288);
  const claims = plan.pools.flatMap(p => p.replaceSourceKeys.map(source => ({ source, provider: p.provider })));
  assert.equal(claims.length, 4);
  for (const old of OLD) assert.equal(claims.filter(c => c.source === old.source && c.provider === old.provider).length, 1);
  assert.deepEqual(plan.pools[0].replaceSourceKeys, [EST]);
  assert(plan.pools.every(p => p.status === 'REAL' && p.sourceId === undefined && p.invoiceNumber === undefined && p.reserveFromSource === undefined && p.replayResidual === undefined && p.removeContractSources === undefined));
  assert(plan.pools.every(p => sum(p.allocations.map(a => a.amountCents)) === p.amountCents));
  assert.equal(plan.unknownLines.length, 1); assert.equal(plan.lookupComplete, false);
  assert.equal(plan.unknownLines[0].declaredCode, '5971');
});

test('familia siempre estructura 5783; a cuenta coste directo y cero ingresos; sin alta 5000', () => {
  const r = fixture(); r.contracts.push(native('5368'), native('5407'));
  const plan = buildPlan(r, evidence()); assert.deepEqual(plan.blockingPending, []);
  assert.deepEqual(linePool(plan, '5368').allocations, [{ structureLabel: 'familia', amountCents: 3305 }]);
  assert.deepEqual(linePool(plan, '5407').allocations, [{ structureLabel: 'familia', amountCents: 2478 }]);
  assert.equal(sum(plan.pools.flatMap(p => p.allocations).filter(a => a.structureLabel === 'familia').map(a => a.amountCents)), 5783);
  for (const [code, cents] of [['5497', 3305], ['5499', 2727], ['5881', 1647], ['5363', 2478]] as const) {
    assert.deepEqual(linePool(plan, code).allocations, [{ contractCode: code, amountCents: cents }]);
    assert.equal(get(r, code).rawIncome, 0);
  }
  const projected = projectDocumentaryReport(r, [plan], opts);
  assert.equal(get(projected, '5881').rawCost, 16.47); assert.equal(get(projected, '5881').rawIncome, 0);
  assert(!plan.pools.some(p => p.amountCents === 6647 || p.amountCents === 5000));
});

test('5971 ausente nunca se crea; código conocido prevalece sobre phone/name/operatorLineId', () => {
  const r = fixture(), e = evidence();
  const known = XFERA_FIBRE_LINES[0];
  e.lookups = [...e.lookups, matched(known.phone, '8000')];
  get(r, known.declaredCode).operatorLineId = 'wrong-line-id';
  const plan = buildPlan(r, e), projected = projectDocumentaryReport(r, [plan], opts);
  assert.deepEqual(linePool(plan, known.declaredCode).allocations, [{ contractCode: known.declaredCode, amountCents: known.amountCents }]);
  assert.equal(get(projected, '5971'), undefined); assert.equal(projected.contracts.length, r.contracts.length);
  assert(linePool(plan, '5971').allocations[0].structureLabel!.includes('NATIVE_CONTRACT_ABSENT'));
});

test('los cuatro códigos dudosos requieren phone MATCHED exacto, único y contrato nativo', () => {
  for (const status of ['NOT_FOUND', 'AMBIGUOUS', 'UNAVAILABLE'] as const) {
    const r = fixture(), e = evidence();
    e.complete = status !== 'UNAVAILABLE';
    e.lookups = UNKNOWN_FIBRES.map(l => ({ phone: l.phone, field: 'telefono_contrato', status,
      locator: 'SYNTHETIC TEST ONLY', matches: status === 'AMBIGUOUS' ? [{ contractCode: '8000', telefonoContrato: l.phone }, { contractCode: '8001', telefonoContrato: l.phone }] : [] }));
    const plan = buildPlan(r, e);
    assert.deepEqual(plan.blockingPending, []); assert.equal(plan.lookupComplete, false);
    for (const line of UNKNOWN_FIBRES) {
      const u = plan.unknownLines.find(u => u.phone === line.phone)!;
      assert.equal(u.reason, `LOOKUP_${status}`); assert.equal(u.amountCents, line.amountCents);
      assert.equal(plan.pools.find(p => p.key.endsWith(line.phone))!.allocations[0].contractCode, undefined);
    }
  }
});

test('sin lookup y UNAVAILABLE son fallback informativo distinto, no un falso NOT_FOUND', () => {
  const r = fixture(), absent = buildPlan(r);
  assert.deepEqual(absent.blockingPending, []); assert.equal(absent.lookupComplete, false);
  assert(absent.unknownLines.some(u => u.reason === 'LOOKUP_ABSENT'));
  const e = evidence(); e.complete = false; e.lookups = e.lookups.map(l => ({ ...l, status: 'UNAVAILABLE', matches: [] }));
  const unavailable = buildPlan(r, e);
  assert.deepEqual(unavailable.blockingPending, []);
  assert(unavailable.unknownLines.filter(u => u.declaredCode !== '5971').every(u => u.reason === 'LOOKUP_UNAVAILABLE'));
  assert(unavailable.informationalPending.some(p => p.startsWith('LOOKUP_UNAVAILABLE:')));
  assert.equal(sum(unavailable.pools.map(p => p.amountCents)), 329877);
  assert.equal(unavailable.unknownLines.length, 15);
  assert.equal(sum(unavailable.pools.flatMap(p => p.allocations).filter(a => a.structureLabel).map(a => a.amountCents)), 42230);
  assert.equal(sum(unavailable.pools.flatMap(p => p.allocations).filter(a => a.contractCode).map(a => a.amountCents)), 287647);
  const projected = projectDocumentaryReport(r, [unavailable], opts);
  assert.equal(projected.controls.documentaryStructure.monthly['2026-11'].pending, true);
});

test('evidencia inválida/duplicada/phone inexacto/mes/hash no relaja guardas', () => {
  for (const mutate of [
    (e: any) => { e.declarationHash = 'fake'; }, (e: any) => { e.month = '2026-12'; },
    (e: any) => { e.readOnly = false; }, (e: any) => { e.lookups.push(clone(e.lookups[0])); },
    (e: any) => { e.lookups[0].matches[0].telefonoContrato = '999999999'; },
    (e: any) => { e.lookups[0].matches.push({ contractCode: '9999', telefonoContrato: e.lookups[0].phone }); },
    (e: any) => { e.complete = false; },
  ]) {
    const e = evidence(); mutate(e); const plan = buildPlan(fixture(), e);
    assert(plan.blockingPending.length > 0); assert.deepEqual(plan.pools, []); assert.equal(plan.lookupComplete, false);
  }
});

test('lookup MATCHED con código nativo ausente, producto/proveedor erróneo o protegido va a estructura', () => {
  for (const extras of [{ product: 'Aire Networks', provider: 'Cablemóvil' }, { provider: 'Wrong provider' },
    { product: 'Draxton Telecom', provider: 'Cablemóvil' }, { product: 'Servicios IT', provider: 'Cablemóvil' }, { active: false }, { operatorLineIdConflict: true }]) {
    const r = fixture(), e = evidence(), code = '99991';
    r.contracts.push(native(code, extras));
    e.lookups = e.lookups.map(l => l.phone === UNKNOWN_FIBRES[0].phone ? matched(l.phone, code) : l);
    const plan = buildPlan(r, e); assert.deepEqual(plan.blockingPending, []);
    assert(plan.unknownLines.some(u => u.phone === UNKNOWN_FIBRES[0].phone && u.reason.startsWith('NATIVE_') || u.phone === UNKNOWN_FIBRES[0].phone && u.reason === 'PROTECTED_NATIVE_PRODUCT'));
    assert(!plan.pools.flatMap(p => p.allocations).some(a => a.contractCode === code));
  }
  const e = evidence(); e.lookups = e.lookups.map(l => l.phone === UNKNOWN_FIBRES[0].phone ? matched(l.phone, '99999') : l);
  assert(buildPlan(fixture(), e).unknownLines.some(u => u.reason === 'NATIVE_CONTRACT_ABSENT' && u.phone === UNKNOWN_FIBRES[0].phone));
});

test('fibra conocida con producto/proveedor erróneo estructura, nunca mueve o reclasifica', () => {
  for (const extras of [{ product: 'Telefónica' }, { provider: 'Xfera' }]) {
    const r = fixture(); r.contracts.push(native('5971', extras));
    const plan = buildPlan(r, evidence()); assert.deepEqual(plan.blockingPending, []);
    assert(linePool(plan, '5971').allocations[0].structureLabel!.includes('NATIVE_PRODUCT_OR_PROVIDER_MISMATCH'));
    const projected = projectDocumentaryReport(r, [plan], opts);
    assert.deepEqual(get(projected, '5971'), get(r, '5971'));
  }
});

test('Yoigo por cada teléfono, agrega múltiples teléfonos del mismo contrato sin nombres', () => {
  const r = fixture(), e = evidence();
  r.contracts.forEach((c: Row) => { c.clientName = 'Lleragent Claveria Vall Companys Yoigo IO'; c.operatorLineId = '973829553'; });
  const plan = buildPlan(r, e);
  assert.deepEqual(plan.blockingPending, []);
  YOIGO_REAL_GROUPS.forEach((g, i) => {
    const p = plan.pools.find(p => p.key === `declaracion:victor:2026-11:xfera:yoigo:${g.phones[0]}`)!;
    assert.deepEqual(p.allocations, [{ contractCode: String(8100 + i), amountCents: g.amountCents }]);
    assert.equal(p.provider, i === 3 ? OLD[2].provider : VOLA);
  });
  const incomplete = evidence(); incomplete.lookups = incomplete.lookups.filter(l => l.phone !== YOIGO_REAL_GROUPS[0].phones[1]);
  const partial = buildPlan(r, incomplete), p = partial.pools.find(p => p.key.endsWith(YOIGO_REAL_GROUPS[0].phones[0]))!;
  assert.equal(p.allocations.find(a => a.contractCode)?.amountCents, 3000);
  assert.equal(p.allocations.find(a => a.structureLabel)?.amountCents, 3000);
  assert.equal(partial.unknownLines.find(u => u.phone === YOIGO_REAL_GROUPS[0].phones[1])?.reason, 'LOOKUP_ABSENT');
});

test('Yoigo igualdad por phone, residual estable, no igualdad por contrato ni ingreso', () => {
  const r = fixture(), e = evidence(), g = YOIGO_REAL_GROUPS[3];
  g.phones.forEach((phone, i) => { const code = String(8300 + i); r.contracts.push(native(code, { income: 10000 * i, rawIncome: 10000 * i })); e.lookups = e.lookups.map(l => l.phone === phone ? matched(phone, code) : l); });
  const plan = buildPlan(r, e), p = plan.pools.find(p => p.key.endsWith(g.phones[0]))!;
  assert.deepEqual(p.allocations.map(a => a.amountCents), [1618, 1618, 1618, 1617, 1617]);
  assert.equal(sum(p.allocations.map(a => a.amountCents)), 8088);
});

test('Yoigo MATCHED a Telefónica permite coste y preserva producto/proveedor nativos', () => {
  const r = fixture(); r.contracts.push(native('8400', { product: 'Telefónica', provider: 'Telefónica de España' }));
  r.products.push({ product: 'Telefónica', income: 10, rawIncome: 10, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] });
  const e = evidence(), phone = YOIGO_REAL_GROUPS[1].phones[0]; e.lookups = e.lookups.map(l => l.phone === phone ? matched(phone, '8400') : l);
  const plan = buildPlan(r, e); assert.deepEqual(plan.blockingPending, []);
  const projected = projectDocumentaryReport(r, [plan], opts), row = get(projected, '8400');
  assert.equal(row.product, 'Telefónica'); assert.equal(row.provider, 'Telefónica de España'); assert.equal(row.rawCost, 36);
  assert(plan.notes.some(n => n.startsWith('YOIGO_NATIVE_PRODUCT_PRESERVED:')));
});

test('Yoigo no identifica por nombres/operatorLineId, protege Draxton/IT', () => {
  for (const product of ['Draxton Telecom', 'Servicios IT', 'Aire Networks']) {
    const r = fixture(); r.contracts.push(native('8400', { product }));
    const e = evidence(), phone = YOIGO_REAL_GROUPS[1].phones[0]; e.lookups = e.lookups.map(l => l.phone === phone ? matched(phone, '8400') : l);
    const plan = buildPlan(r, e); assert.deepEqual(plan.blockingPending, []);
    assert(plan.unknownLines.some(u => u.phone === phone));
    assert(!plan.pools.flatMap(p => p.allocations).some(a => a.contractCode === '8400'));
    assert.deepEqual(get(projectDocumentaryReport(r, [plan], opts), '8400'), get(r, '8400'));
  }
});

test('lookupComplete sólo si todos identificados; 5971 nativo exacto completa la propuesta', () => {
  const r = fixture(); r.contracts.push(native('5971'));
  const plan = buildPlan(r, evidence());
  assert.deepEqual(plan.blockingPending, []); assert.deepEqual(plan.unknownLines, []); assert.deepEqual(plan.informationalPending, []); assert.equal(plan.lookupComplete, true);
});

test('móviles tarifas literales Cable: no CACATUA/fibra/CANARIO ni variantes fuzzy', () => {
  const r = fixture();
  ['CANARIO 100', 'CM- 25 TTB ', 'CM- FIBRA 300 + 200Gb TTB', 'CACATUA (Cablemóvil)'].forEach((tariff, i) => r.contracts.push(native(String(8500 + i), { tariff, rawIncome: 999999 })));
  // Native alias Cablemóvil/Xfera is present for reviewed CM mobile tariffs.
  get(r, '8201').provider = PRODUCT;
  const plan = buildPlan(r, evidence()), p = plan.pools.find(p => p.key.endsWith(':moviles'))!;
  assert.deepEqual(plan.blockingPending, []); assert.equal(p.allocations.length, XFERA_MOBILE_TARIFFS.length);
  assert(p.allocations.every(a => XFERA_MOBILE_TARIFFS.includes(get(r, a.contractCode!).tariff)));
  assert(p.allocations.some(a => a.contractCode === '8200'));
});

test('móvil usa rawIncome exacto actual, nunca contractedIncome/billed/forecast/redondeado', () => {
  const r = fixture(), p = buildPlan(r, evidence()).pools.find(p => p.key.endsWith(':moviles'))!;
  const mobile = r.contracts.filter((c: Row) => XFERA_MOBILE_TARIFFS.includes(c.tariff));
  assert.deepEqual(p.allocations, allocateByMobileCurrentIncome(40653, mobile));
  for (const row of mobile) { row.contractedIncome = 0.001; row.rawContractedIncome = 0.001; row.forecastIncome = 0.001; row.billedIncome = 0.001; row.income = 999999; }
  assert.deepEqual(buildPlan(r, evidence()).pools.find(p => p.key.endsWith(':moviles'))!.allocations, p.allocations);
  assert.notEqual(p.allocations[0].amountCents, p.allocations[1].amountCents);
});

test('largest remainder BigInt: subcent/exponent/negativos/MAX_SAFE_INTEGER y orden estable', () => {
  const weighted = [native('30', { rawIncome: 0.0003 }), native('10', { rawIncome: 13.7603 }), native('20', { rawIncome: 1e-7 })];
  for (const amount of [Number.MAX_SAFE_INTEGER, -40653, -2, -1, 0, 1, 2, 40653]) {
    const p = allocateByMobileCurrentIncome(amount, freeze(clone(weighted)));
    assert.equal(p.reduce((n, a) => n + BigInt(a.amountCents), BigInt(0)), BigInt(amount));
    assert.deepEqual(p, allocateByMobileCurrentIncome(amount, [...weighted].reverse()));
  }
  const equal = ['30', '10', '20'].map(c => native(c, { rawIncome: 1e-300 }));
  assert.deepEqual(allocateByMobileCurrentIncome(2, equal), [{ contractCode: '10', amountCents: 1 }, { contractCode: '20', amountCents: 1 }, { contractCode: '30', amountCents: 0 }]);
  const exclusions = [native('1', { rawIncome: 0 }), native('2', { rawIncome: null }), native('3', { rawIncome: -1 }), native('4', { active: false }), native('5', { incomePending: true }), native('6', { rawIncome: 0.001 })];
  assert.deepEqual(allocateByMobileCurrentIncome(7, exclusions), [{ contractCode: '6', amountCents: 7 }]);
  const fallback = native('1'); delete fallback.rawIncome; fallback.income = 0.001;
  assert.deepEqual(allocateByMobileCurrentIncome(7, [fallback]), [{ contractCode: '1', amountCents: 7 }]);
  for (const amount of [Infinity, NaN, 0.1, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => allocateByMobileCurrentIncome(amount, weighted));
  assert.throws(() => allocateByMobileCurrentIncome(1, [native('1', { rawIncome: NaN })]));
  assert.throws(() => allocateByMobileCurrentIncome(1, [weighted[0], clone(weighted[0])]));
  assert.throws(() => allocateByMobileCurrentIncome(1, [native('1', { rawIncome: null, income: 99999 })]));
});

test('fijos política previa rawContractedIncome, 2038 subcent positivo no se excluye', () => {
  const r = fixture(), p = buildPlan(r, evidence()).pools.find(p => p.key.endsWith(':fijos'))!;
  assert.equal(sum(p.allocations.map(a => a.amountCents)), 3948);
  assert.deepEqual(p.allocations.map(a => a.contractCode), ['2038', '2815', '3208', '3862']);
  const same = clone(r); ['2038', '2815', '3208', '3862'].forEach(code => { get(same, code).income = 999999; get(same, code).rawIncome = 999999; });
  assert.deepEqual(buildPlan(same, evidence()).pools.find(p => p.key.endsWith(':fijos'))!.allocations, p.allocations);
  assert.equal(p.allocations[0].amountCents, 0); // recipient retained, not falsely absent/unknown.
  // If the other weights become subcent too, 2038 receives its proper positive share.
  ['2815', '3208', '3862'].forEach(code => { get(r, code).rawContractedIncome = 0.0003; });
  assert.deepEqual(buildPlan(r, evidence()).pools.find(p => p.key.endsWith(':fijos'))!.allocations.map(a => a.amountCents), [987, 987, 987, 987]);
});

test('grupo fijo incompleto o sin pesos positivos bloquea entero, sin inferir subconjunto', () => {
  const r = fixture(); withoutContract(r, '2038');
  let plan = buildPlan(r, evidence()); assert(plan.blockingPending.some(p => p.includes('FIXED_FULL_JOINT_CENSUS_REQUIRED'))); assert.deepEqual(plan.pools, []);
  const zero = fixture(); ['2038', '2815', '3208', '3862'].forEach(code => { get(zero, code).rawContractedIncome = 0; });
  plan = buildPlan(zero, evidence()); assert(plan.blockingPending.length > 0); assert.deepEqual(plan.pools, []);
});

test('finanzas: missing/duplicados/IDs/payer/status/product/money/colocación incompleta bloquean incluso UNAVAILABLE', () => {
  const bad: Array<(r: Row) => void> = [
    r => { r.products[0].sources.shift(); }, r => { r.products[0].sources.push(clone(r.products[0].sources[0])); },
    r => { r.products[1].sources.push(clone(r.products[0].sources[0])); },
    r => { r.products[0].sources[0].sourceId = 'fabricated'; }, r => { r.products[0].sources[1].sourceId = 'wrongUUID'; },
    r => { r.products[0].sources[0].payer = 'Vola'; }, r => { r.products[0].sources[0].provider = 'Wrong Xfera'; },
    r => { r.products[0].sources[0].status = 'REAL'; }, r => { r.products[0].sources[0].amount = 1788.001; },
    r => { r.products[0].sources[0].amount = 1788.01; }, r => { r.products[0].product = 'Telefónica'; },
    r => { r.contracts[0].costSources[0].amount = 0; }, r => { r.contracts[0].costSources[0].amount = 9.001; },
    r => { r.contracts[0].costSources.push(clone(r.contracts[0].costSources[0])); },
    r => { r.contracts[0].costSources[0].payer = 'Vola'; }, r => { r.contracts[0].costSources[1].sourceId = 'fake'; },
    r => { r.contracts[0].product = 'Telefónica'; }, r => { r.contracts[0].costSources[0].provider = 'Wrong provider'; },
    r => { r.products[0].rawCost = null; }, r => { r.contracts[0].rawEstimatedCost = null; },
    r => { r.externalCosts[0].key += ' '; }, r => { r.externalCosts[0].amount = 292.99; },
    r => { r.externalCosts[0].month = '2026-12'; }, r => { r.externalCosts[0].payer = 'IO'; },
    r => { r.externalCosts.push(clone(r.externalCosts[0])); },
    r => { r.contracts.push(clone(r.contracts[0])); }, r => { r.contracts[0].codigoContratoIsp = '99999'; },
    r => { delete r.products; }, r => { delete r.contracts; },
  ];
  const unavailable = evidence(); unavailable.complete = false; unavailable.lookups = unavailable.lookups.map(l => ({ ...l, status: 'UNAVAILABLE', matches: [] }));
  bad.forEach((mutate, i) => {
    const r = fixture(); mutate(r); const p = buildPlan(r, unavailable);
    assert(p.blockingPending.length > 0, `guard ${i}`); assert.deepEqual(p.pools, [], `guard ${i}`); assert.equal(p.lookupComplete, false);
  });
});

test('censo espejo exacto permitido, contradictorio/duplicado bloquea', () => {
  const r = fixture(); r.clients = clientsOf(r.contracts);
  assert.deepEqual(buildPlan(r, evidence()).blockingPending, []);
  r.clients[0].contracts[0].rawIncome += 1;
  assert(buildPlan(r, evidence()).blockingPending.some(p => p.includes('CONTRADICTORY_CENSUS')));
});

test('191 colocaciones completas, 36 antiguas movidas a Aire se retiran enteras; unrelated RIPE/AUTO intactos', () => {
  const r = fixture(); r.products.push({ product: 'Aire Networks', income: 0, rawIncome: 0, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] });
  AIRE_PBX_MOVED_CODES.forEach(code => { get(r, code).product = 'Aire Networks'; });
  const plan = buildPlan(r, evidence()); assert.deepEqual(plan.blockingPending, []);
  const projected = projectDocumentaryReport(r, [plan], opts);
  for (const code of AIRE_PBX_MOVED_CODES) {
    assert.equal(get(projected, code).rawCost, 0); assert.equal(get(projected, code).rawEstimatedCost, 0);
    assert.deepEqual(get(projected, code).costSources, []); assert.equal(get(projected, code).product, 'Aire Networks');
  }
  assert.deepEqual(projected.products.find((p: Row) => p.product === 'Red'), r.products.find((p: Row) => p.product === 'Red'));
  assert(projected.contracts.every((c: Row) => c.costSources.every((s: Row) => !OLD.some(old => s.provider === old.provider && s.source === old.source))));
  assert(projected.controls.documentaryAttribution.pools.some((p: Row) => p.nativeBudgetCents === '178800'));
  assert.equal(projected.controls.documentaryAttribution.pools.filter((p: Row) => p.nativeBudgetCents !== '0').length, 4);
  assert.equal(projected.controls.documentaryAttribution.groupCostDeltaCents, '73036');
});

test('retiro fuente financiera exacta incluye viejos contratos Yoigo/Xfera sin cambiar sus proveedores', () => {
  const r = fixture();
  get(r, '9000').provider = 'Yoigo ';
  get(r, '9001').provider = 'Xfera Móviles';
  const plan = buildPlan(r, evidence()); assert.deepEqual(plan.blockingPending, []);
  const projected = projectDocumentaryReport(r, [plan], opts);
  assert.equal(get(projected, '9000').provider, 'Yoigo '); assert.equal(get(projected, '9001').provider, 'Xfera Móviles');
  assert.deepEqual(get(projected, '9000').costSources, []); assert.deepEqual(get(projected, '9001').costSources, []);
});

test('JSON restore/idempotencia de plan y ejecución, ingresos y productos sin reclasificar', () => {
  const r = freeze(fixture()), plan = buildPlan(r, evidence()), p = projectDocumentaryReport(r, [plan], opts), roundtrip = clone(p);
  assert.deepEqual(restoreDocumentaryProjection(roundtrip), r);
  assert.deepEqual(buildPlan(roundtrip, evidence()), plan);
  assert.deepEqual(projectDocumentaryReport(roundtrip, [plan], opts), roundtrip);
  assert.deepEqual(projectDocumentaryReport(restoreDocumentaryProjection(roundtrip), [plan], opts), p);
  for (const row of p.contracts) {
    const original = get(r, row.contractCode); assert.equal(row.rawIncome, original.rawIncome); assert.equal(row.income, original.income);
    assert.equal(row.product, original.product); assert.equal(row.provider, original.provider); assert.equal(row.tariff, original.tariff);
  }
});

test('PBX independiente con cesión explícita: sólo 18403c, factura nativa no comparte las cuatro fuentes', () => {
  const r = fixture();
  const aire: Row[] = [];
  for (const [tariff, codes] of Object.entries(AIRE_PBX_NATIVE_GROUPS)) codes.forEach(code => aire.push(native(code, { product: 'Aire Networks', provider: 'Aire Networks', tariff, income: 1, rawIncome: 1 })));
  r.contracts.push(...aire);
  r.clients = clientsOf(r.contracts);
  const pbxSource = { source: PBX_SOURCE, sourceId: PBX_ID, provider: 'Aire Networks', payer: 'IO', status: 'REAL', amount: 184.03 };
  // The PBX old source is wholly on one native Aire row, independent of the Xfera four.
  const old = r.contracts.find((c: Row) => c.product === 'Aire Networks')!;
  old.cost = 184.03; old.rawCost = 184.03; old.costSources.push(pbxSource);
  const mirror = r.clients.find((c: Row) => c.clientCode === old.clientCode)!.contracts[0]; Object.assign(mirror, clone(old));
  r.products.push({ product: 'Aire Networks', income: aire.length, rawIncome: aire.length, cost: 184.03, rawCost: 184.03, estimatedCost: 0, rawEstimatedCost: 0, sources: [pbxSource] });
  const xfera = buildPlan(r, evidence()); assert.deepEqual(xfera.blockingPending, []);
  const pbx = buildPbx(r, { xferaReleaseOwner: 'xfera-lineas' });
  assert.deepEqual(pbx.pending, []); assert.equal(pbx.pools.length, 1); assert.equal(pbx.pools[0].amountCents, 18403);
  assert.deepEqual(pbx.pools[0].replaceSourceKeys, [PBX_SOURCE]);
  const combined = projectDocumentaryReport(r, [xfera, pbx], opts);
  const moved = get(combined, AIRE_PBX_MOVED_CODES[0]);
  assert.equal(moved.product, PRODUCT); // This module attaches costs, it does not classify.
  assert(moved.costSources.every((s: Row) => s.source === PBX_SOURCE));
  assert.equal(combined.controls.documentaryAttribution.pools.filter((p: Row) => p.nativeBudgetCents !== '0').length, 5);
  assert.deepEqual(restoreDocumentaryProjection(clone(combined)), r);
});

test('sólo noviembre; meses válidos noop y meses contradictorios/inválidos fallan', () => {
  for (const period of ['2026-10', '2026-12', '2025-11']) assert.deepEqual(buildPlan({ period }).pools, []);
  for (const period of ['', '2026-13', '2026-1', undefined]) assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan({ ...fixture(), month: '2026-12' }), /CONTRADICTORY_MONTH/);
});

// New policy fixtures remain SYNTHETIC; the names/codes model the reviewed native
// identities, not live ISP captures. Opt-in never fabricates phone evidence.
const mapOptions = { carrierContractMap: true as const };
function mapFixture(): Row {
  const r = fixture();
  const put = (code: string, extra: Row): void => {
    const existing = get(r, code);
    if (existing) Object.assign(existing, extra); else r.contracts.push(native(code, extra));
  };
  put('5756', { clientCode: 'fonseca-native', clientName: 'FONSECA & SATORRA, LDA.' });
  put('3641', { clientCode: '25', clientName: 'LLERAGENT INVERSIONES, S.L.', tariff: 'CONVERGENTE F.O. YOIGO' });
  put('2800', { clientCode: '95', clientName: 'CLAVERIA ALCALA BINEFAR SL', tariff: 'CONVERGENTE F.O. MASMOVIL' });
  put('4588', { clientCode: '37', clientName: 'BAR TOFOL SL', tariff: 'CONVERGENTE F.O. MASMOVIL' });
  put('3923', { clientCode: '108', clientName: 'SIC24 SL', tariff: 'CONVERGENTE F.O. YOIGO', operatorLineId: '722446773' });
  // More than one active Vall contract prevents name-only contract selection.
  put('8600', { clientCode: 'vall-native', clientName: 'VALL COMPANYS', tariff: 'CONVERGENTE F.O. YOIGO', operatorLineId: '973093609', clientGroupCode: '7' });
  put('8601', { clientCode: 'vall-native', clientName: 'VALL COMPANYS', tariff: 'CONVERGENTE F.O. MASMOVIL', clientGroupCode: '7' });
  return r;
}
function mapEvidence(): CarrierLookupEvidence {
  return { ...evidence(), lookups: [
    matched('977090118', '5756'), matched('973829553', '3641'), matched('974096460', '2800'),
    matched('877651091', '4588'), matched('973093609', '8600'), matched('722446773', '3923'),
  ] };
}
const phonePool = (plan: ReturnType<typeof buildPlan>, phone: string) => plan.pools.find(p => p.key.endsWith(`:${phone}`))!;
const yoigoPools = (plan: ReturnType<typeof buildPlan>) => plan.pools.filter(p => p.key.includes(':yoigo:'));

test('OPT-IN: tres bajas reclamables con teléfono/contrato/fecha; jamás cliente ni contrato creado', () => {
  const r = mapFixture(), plan = buildPlan(r, undefined, mapOptions);
  assert.deepEqual(plan.blockingPending, []);
  assert.equal(plan.cancelledLines!.length, 3);
  const expected = [
    ['973094024', '5367', '2026-09-30', 2066],
    ['973092245', '5883', '2026-10-31', 1619],
    ['973098783', '5489', '2026-07-31', 2148],
  ] as const;
  for (const [phone, contractCode, cancellationDate, amountCents] of expected) {
    const line = plan.cancelledLines!.find(l => l.phone === phone)!;
    assert.equal(line.contractCode, contractCode); assert.equal(line.cancellationDate, cancellationDate);
    assert.equal(line.amountCents, amountCents); assert(line.provenance.includes('Contratos 2026'));
    assert(line.structureLabel.startsWith('coste de línea dada de baja – reclamar a Xfera'));
    assert(line.structureLabel.includes(phone) && line.structureLabel.includes(contractCode) && line.structureLabel.includes(cancellationDate));
    assert.deepEqual(phonePool(plan, phone).allocations, [{ structureLabel: line.structureLabel, amountCents }]);
    assert(!plan.pools.flatMap(p => p.allocations).some(a => a.contractCode === contractCode));
  }
  assert.equal(sum(plan.cancelledLines!.map(l => l.amountCents)), 5833);
  const projected = projectDocumentaryReport(r, [plan], opts);
  assert.equal(projected.contracts.length, r.contracts.length);
  for (const [, code] of expected) assert.equal(get(projected, code), undefined);
  assert(plan.notes.some(n => n.includes('5833c')));
});

test('OPT-IN: cuatro grupos Yoigo canónicos completos, nunca diez teléfonos ni estructura', () => {
  const plan = buildPlan(mapFixture(), undefined, mapOptions);
  assert.deepEqual(plan.blockingPending, []); assert.equal(plan.pools.length, 114);
  const pools = yoigoPools(plan);
  assert.equal(pools.length, 4);
  assert.deepEqual(pools.map(p => [p.key.split(':').at(-1), p.amountCents]), [
    ['973829553', 6000], ['974096460', 3600], ['973093609', 8300], ['877651091', 8088],
  ]);
  assert.deepEqual(pools[0].allocations, [{ contractCode: '3641', amountCents: 6000 }]);
  assert.deepEqual(pools[1].allocations, [{ contractCode: '2800', amountCents: 3600 }]);
  assert.deepEqual(pools[3].allocations, [{ contractCode: '4588', amountCents: 8088 }]);
  assert(pools.every(p => p.allocations.every(a => !a.structureLabel)));
  assert.equal(sum(pools.map(p => p.amountCents)), 25988);
  for (const phone of ['629188662', '722446773', '633869500', '633559039', '633423566', '622566792']) {
    assert(!pools.some(p => p.key.endsWith(phone)));
    assert(!plan.pendingLines!.some(l => l.phone === phone));
  }
});

test('OPT-IN: Fonseca 5756 nativo directo; 5971 sin hoja/censo pendiente en producto sin falso ISP', () => {
  const r = mapFixture(), plan = buildPlan(r, undefined, mapOptions);
  assert.deepEqual(phonePool(plan, '977090118').allocations, [{ contractCode: '5756', amountCents: 2148 }]);
  const a = phonePool(plan, '973094703').allocations[0];
  assert.equal(a.contractCode, undefined); assert.equal(a.structureLabel, undefined);
  assert.equal(a.pendingProduct, PRODUCT); assert.equal(a.amountCents, 2478);
  assert(a.pendingLabel?.startsWith('pendiente verificar'));
  const pending = plan.pendingLines!.find(l => l.phone === '973094703')!;
  assert.equal(pending.declaredCode, '5971'); assert.equal(pending.pendingProduct, PRODUCT);
  assert(!pending.reason.includes('ISP_NOT_FOUND')); assert(!pending.provenance.startsWith('ISP'));
  assert.deepEqual(plan.unknownLines, []); assert.equal(plan.lookupComplete, false);
  const p = projectDocumentaryReport(r, [plan], opts);
  assert.equal(get(p, '5971'), undefined); assert.equal(get(p, '5756').rawCost, 21.48);
  assert(!p.controls.documentaryStructure.lines.some((l: Row) => l.source.endsWith('973094703')));
  const cable = p.products.find((product: Row) => product.product === PRODUCT);
  assert(cable.sources.some((s: Row) => s.source.endsWith('973094703') && s.amount === 24.78));
});

test('OPT-IN: 83 compartidos quedan enteros pendientes si Vall ambiguo o SIC24 sólo operatorLineId', () => {
  const r = mapFixture();
  const plan = buildPlan(r, undefined, mapOptions), pool = phonePool(plan, '973093609');
  assert.deepEqual(plan.blockingPending, []); assert.equal(pool.allocations.length, 1);
  assert.equal(pool.allocations[0].amountCents, 8300); assert.equal(pool.allocations[0].pendingProduct, PRODUCT);
  assert.equal(pool.allocations[0].contractCode, undefined); assert.equal(pool.allocations[0].structureLabel, undefined);
  assert.equal(plan.pendingLines!.find(l => l.phone === '973093609')!.amountCents, 8300);
  assert(!plan.pools.flatMap(p => p.allocations).some(a => a.contractCode === '3923' || a.contractCode === '8600' || a.contractCode === '8601'));
  assert.equal(get(r, '3923').operatorLineId, '722446773');
  assert(plan.notes.every(n => !n.startsWith('YOIGO_SHARED_TWO_KNOWN_CLIENTS')));
});

test('OPT-IN: 83 sólo 4150+4150 con los dos clientes inequívocos activos y evidencia exacta original', () => {
  const r = freeze(mapFixture()), e = freeze(mapEvidence()), before = JSON.stringify(r);
  const plan = buildPlan(r, e, mapOptions);
  assert.deepEqual(plan.blockingPending, []); assert.equal(JSON.stringify(r), before);
  assert.deepEqual(phonePool(plan, '973093609').allocations, [
    { contractCode: '8600', amountCents: 4150 }, { contractCode: '3923', amountCents: 4150 },
  ]);
  assert(!plan.pendingLines!.some(l => l.phone === '973093609'));
  assert(plan.notes.some(n => n.startsWith('YOIGO_SHARED_TWO_KNOWN_CLIENTS')));
  assert.equal(plan.cancelledLines!.length, 3); assert.equal(plan.pendingLines!.length, 1);
});

test('OPT-IN: reparto compartido falla cerrado con contrato inactivo, identidad errónea o sólo un match', () => {
  for (const mutate of [
    (r: Row, _e: CarrierLookupEvidence) => { get(r, '3923').active = false; },
    (r: Row, _e: CarrierLookupEvidence) => { get(r, '8600').active = false; },
    (r: Row, _e: CarrierLookupEvidence) => { get(r, '3923').clientCode = 'not-108'; },
    (r: Row, _e: CarrierLookupEvidence) => { get(r, '8600').clientName = 'Unrelated native client'; },
    (_r: Row, e: CarrierLookupEvidence) => { e.lookups = e.lookups.filter(l => l.phone !== '722446773'); },
    (_r: Row, e: CarrierLookupEvidence) => { e.lookups = e.lookups.map(l => l.phone === '722446773' ? matched(l.phone, '8600') : l); },
  ]) {
    const r = mapFixture(), e = mapEvidence(); mutate(r, e);
    const plan = buildPlan(r, e, mapOptions); assert.deepEqual(plan.blockingPending, []);
    const a = phonePool(plan, '973093609').allocations;
    assert.equal(a.length, 1); assert.equal(a[0].amountCents, 8300); assert.equal(a[0].pendingProduct, PRODUCT);
    assert.equal(a[0].contractCode, undefined); assert.equal(a[0].structureLabel, undefined);
  }
});

test('OPT-IN: Yoigo no resuelto pendiente conocido en Cablemóvil; nativo Telefónica preservado si MATCHED', () => {
  const r = mapFixture(), e = mapEvidence();
  Object.assign(get(r, '3641'), { product: 'Telefónica', provider: 'Telefónica de España' });
  r.products.push({ product: 'Telefónica', income: 10, rawIncome: 10, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] });
  e.lookups = e.lookups.filter(l => l.phone !== '974096460');
  const plan = buildPlan(r, e, mapOptions); assert.deepEqual(plan.blockingPending, []);
  assert.deepEqual(phonePool(plan, '973829553').allocations, [{ contractCode: '3641', amountCents: 6000 }]);
  assert.equal(phonePool(plan, '974096460').allocations[0].pendingProduct, PRODUCT);
  assert(yoigoPools(plan).every(p => p.allocations.every(a => !a.structureLabel)));
  const p = projectDocumentaryReport(r, [plan], opts);
  assert.equal(get(p, '3641').rawCost, 60); assert.equal(get(p, '3641').product, 'Telefónica');
  assert.equal(get(p, '3641').provider, 'Telefónica de España');
  assert(p.products.find((product: Row) => product.product === PRODUCT).sources.some((s: Row) => s.source.endsWith('974096460') && s.amount === 36));
});

test('OPT-IN: 329877c, cuatro fuentes enteras únicas, familia/a cuenta/alta y RIPE sin cambios', () => {
  const r = mapFixture(); r.products.push({ product: 'Aire Networks', income: 0, rawIncome: 0, cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, sources: [] });
  AIRE_PBX_MOVED_CODES.forEach(code => { get(r, code).product = 'Aire Networks'; });
  const plan = buildPlan(r, undefined, mapOptions); assert.deepEqual(plan.blockingPending, []);
  assert.equal(sum(plan.pools.map(p => p.amountCents)), 329877);
  assert(plan.pools.every(p => sum(p.allocations.map(a => a.amountCents)) === p.amountCents));
  const claims = plan.pools.flatMap(p => p.replaceSourceKeys.map(source => ({ source, provider: p.provider })));
  assert.equal(claims.length, 4);
  for (const old of OLD) assert.equal(claims.filter(c => c.source === old.source && c.provider === old.provider).length, 1);
  assert.equal(sum(plan.pools.flatMap(p => p.allocations).filter(a => a.structureLabel === 'familia').map(a => a.amountCents)), 5783);
  for (const [code, amountCents] of [['5497', 3305], ['5499', 2727], ['5881', 1647], ['5363', 2478]] as const) {
    assert.deepEqual(linePool(plan, code).allocations, [{ contractCode: code, amountCents }]); assert.equal(get(r, code).rawIncome, 0);
  }
  const p = projectDocumentaryReport(r, [plan], opts);
  assert.equal(p.controls.documentaryAttribution.groupCostDeltaCents, '73036');
  assert.equal(sum(p.controls.documentaryStructure.lines.map((l: Row) => Number(l.amountCents))), 11616);
  assert.equal(get(p, '5881').rawCost, 16.47);
  assert(p.contracts.every((c: Row) => c.costSources.every((s: Row) => !OLD.some(old => old.provider === s.provider && old.source === s.source))));
  assert.equal(p.controls.documentaryAttribution.pools.filter((pool: Row) => pool.nativeBudgetCents !== '0').length, 4);
  for (const code of AIRE_PBX_MOVED_CODES) { assert.deepEqual(get(p, code).costSources, []); assert.equal(get(p, code).rawCost, 0); }
  assert.deepEqual(p.products.find((product: Row) => product.product === 'Red'), r.products.find((product: Row) => product.product === 'Red'));
});

test('OPT-IN: idempotencia JSON/proyección, datos nativos intactos y ruta sin options idéntica', () => {
  const r = freeze(mapFixture()), e = freeze(mapEvidence()), plan = buildPlan(r, e, mapOptions);
  assert.deepEqual(buildPlan(r, e, mapOptions), plan);
  const p = projectDocumentaryReport(r, [plan], opts), roundtrip = clone(p);
  assert.deepEqual(restoreDocumentaryProjection(roundtrip), r);
  assert.deepEqual(buildPlan(roundtrip, e, mapOptions), plan);
  assert.deepEqual(projectDocumentaryReport(roundtrip, [plan], opts), roundtrip);
  for (const row of p.contracts) {
    const original = get(r, row.contractCode);
    for (const field of ['income', 'rawIncome', 'product', 'provider', 'tariff', 'active']) assert.equal(row[field], original[field]);
  }
  const legacy = buildPlan(fixture(), evidence());
  assert.deepEqual(legacy, buildPlan(fixture(), evidence(), undefined));
  assert(!Object.hasOwn(legacy, 'cancelledLines')); assert(!Object.hasOwn(legacy, 'pendingLines'));
  assert(!legacy.pools.flatMap(p => p.allocations).some(a => a.pendingLabel || a.pendingProduct));
  assert.equal(legacy.unknownLines.length, 1);
});

test('OPT-IN: guardas financieras y evidencia inválida siguen atómicas, sin doble fuente ni listas parciales', () => {
  for (const mutate of [
    (r: Row) => { r.products[0].sources.push(clone(r.products[0].sources[0])); },
    (r: Row) => { r.contracts[0].costSources[0].amount = 0; },
    (r: Row) => { r.externalCosts[0].payer = 'IO'; },
  ]) {
    const r = mapFixture(); mutate(r);
    const plan = buildPlan(r, undefined, mapOptions);
    assert(plan.blockingPending.length > 0); assert.deepEqual(plan.pools, []);
    assert.deepEqual(plan.cancelledLines, []); assert.deepEqual(plan.pendingLines, []);
  }
  const bad = mapEvidence(); bad.declarationHash = 'invalid';
  const plan = buildPlan(mapFixture(), bad, mapOptions);
  assert(plan.blockingPending.length > 0); assert.deepEqual(plan.pools, []);
});
