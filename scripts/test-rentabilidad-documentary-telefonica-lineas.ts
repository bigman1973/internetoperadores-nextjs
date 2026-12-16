import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlan } from '../lib/rentabilidad/documentary-telefonica-lineas';
import type { DocumentaryTelefonicaLineasPlan } from '../lib/rentabilidad/documentary-telefonica-lineas';
import { CARRIER_DECLARATION_HASH } from '../lib/rentabilidad/documentary-carrier-lookup';
import type { CarrierLookupEvidence, CarrierPhoneLookup } from '../lib/rentabilidad/documentary-carrier-lookup';
import { TELEFONICA_REAL_LINES } from '../lib/rentabilidad/documentary-carrier-declarations';
import { projectDocumentaryReport, restoreDocumentaryProjection } from '../lib/rentabilidad/documentary-projection';

// FIXTURES EXCLUSIVAMENTE SINTÉTICOS. Los mapeos teléfono/contrato son datos de test,
// no evidencia ISP real ni afirmación de existencia de facturas o clientes.
// Sólo los teléfonos/importes y las identidades de retiro son literales de la política.
// Sin acceso a datos privados, DB, HTTP, browser, secretos, automatización ni producción.
type Row = Record<string, any>;
const MONTH = '2026-11', PRODUCT = 'Telefónica';
const ESPANA = 'Telefónica de España', MOVILES = 'Telefónica Móviles', SA = 'Telefónica Móviles España, S.A.';
const PREFIX = 'declaracion:Victor:20261216:telefonica-lineas:2026-11:';
const OPTS = { enabled: true, environment: 'STAGING' } as const;
const PAIR = ['973280500', '973500477'];
const OWNER = '9020';
const native = (provider: string, id: string | undefined, amount: number, source?: string): Row => ({
  provider, source: source ?? `estimacion:${MONTH}:factura:${id}:linea:0`, ...(id ? { sourceId: id } : {}),
  payer: 'IO', amount, status: 'ESTIMADO', description: 'SYNTHETIC_ONLY: exact native source fixture',
});
function nativeSources(): Row[] {
  return [
    native(ESPANA, '7f1190af-718a-452f-a487-c2633c4d3874', 168.05),
    native(ESPANA, '8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9', 24.4),
    native(ESPANA, undefined, 175.1, 'estimacion:2026-11:telefonica de espana:referencia'),
    native(SA, '3a4c0b36-74be-438b-a183-a6a840ba33cb', 21),
    native(MOVILES, undefined, 685.04, 'estimacion:2026-11:telefonica moviles:referencia'),
  ];
}
const syntheticCode = (phone: string, ordinal: number) => PAIR.includes(phone) ? '5022'
  : phone === '690309730' ? '6099' : String(8000 + ordinal);
function financial(extra: Row = {}): Row {
  return { income: 100, rawIncome: 100, incomePending: false, cost: 0, rawCost: 0, knownCost: 0,
    estimatedCost: 0, rawEstimatedCost: 0, personalCost: 17.35, personal: 17.35, personalPending: false,
    allocatedPersonalCents: '1735', margin: 100, provisionalMargin: 100, afterPersonal: 82.65,
    afterPersonalProvisional: 82.65, pendingCost: false, ...extra };
}
function fixture(all5022 = false): { report: Row; evidence: CarrierLookupEvidence } {
  const sources = nativeSources();
  const codes = new Set(TELEFONICA_REAL_LINES.map(line => all5022 ? '5022' : syntheticCode(line.phone, line.ordinal)));
  const contracts: Row[] = [...codes].map(code => financial({
    contractCode: code, codigoContratoIsp: code, clientCode: code === '5022' ? '2509' : `TEST_CLIENT_${code}`,
    product: PRODUCT, active: true, costSources: [], operatorLineId: 'SYNTHETIC_NOT_A_PHONE',
    tariff: 'SYNTHETIC_ONLY', name: 'SYNTHETIC_NAME_NEVER_MATCHED',
  }));
  contracts.push(financial({ contractCode: OWNER, clientCode: 'TEST_NATIVE_OWNER', product: PRODUCT,
    estimatedCost: 1073.59, rawEstimatedCost: 1073.59, costSources: structuredClone(sources) }));
  contracts.push(financial({ contractCode: '9100', clientCode: 'TEST_NETWORK', product: 'Red propia', cost: 9, rawCost: 9,
    knownCost: 9, costSources: [{ source: 'SYNTHETIC_UNRELATED_RED', provider: 'TEST_NETWORK_PROVIDER', payer: 'IO', status: 'REAL', amount: 9 }] }));
  const clients = contracts.map(k => financial({ clientCode: k.clientCode, contracts: [structuredClone(k)],
    cost: k.cost, rawCost: k.rawCost, estimatedCost: k.estimatedCost, rawEstimatedCost: k.rawEstimatedCost }));
  const report: Row = { period: MONTH, mode: 'real', contracts, clients,
    products: [financial({ product: PRODUCT, estimatedCost: 1073.59, rawEstimatedCost: 1073.59, sources }),
      financial({ product: 'Red propia', cost: 9, rawCost: 9, knownCost: 9,
        sources: structuredClone(contracts.find(k => k.contractCode === '9100')!.costSources) }),
      financial({ product: 'Servicios IT', cost: 11, rawCost: 11, sources: [] }),
      financial({ product: 'Draxton telecomunicaciones', cost: 13, rawCost: 13, sources: [] })],
    summary: { month: financial({ cost: 1082.59, rawCost: 1082.59, estimatedCost: 1073.59 }),
      ioTelecom: financial({ cost: 1082.59, rawCost: 1082.59, estimatedCost: 1073.59 }) },
    sentinel: { label: 'SYNTHETIC_ONLY_UNTOUCHED', private: null },
  };
  const evidence: CarrierLookupEvidence = { schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: MONTH,
    declarationHash: CARRIER_DECLARATION_HASH, readOnly: true, provenance: 'ISP_EXPORT',
    capturedAt: '2026-12-16T17:00:00.000Z', complete: true,
    lookups: TELEFONICA_REAL_LINES.map(line => ({ phone: line.phone, field: 'telefono_contrato', status: 'MATCHED',
      matches: [{ contractCode: all5022 ? '5022' : syntheticCode(line.phone, line.ordinal), telefonoContrato: line.phone }],
      locator: `SYNTHETIC_ONLY_TEST_EXPORT:telefono_contrato:${line.phone}` })),
  };
  return { report, evidence };
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
}
function mutateContract(report: Row, code: string, fn: (row: Row) => void): void {
  for (const k of report.contracts) if (k.contractCode === code) fn(k);
  for (const c of report.clients) for (const k of c.contracts) if (k.contractCode === code) fn(k);
}
function replaceLookup(evidence: CarrierLookupEvidence, phone: string, changes: Partial<CarrierPhoneLookup>): void {
  evidence.lookups = evidence.lookups.map(row => row.phone === phone ? { ...row, ...changes } : row);
}
function blocked(plan: DocumentaryTelefonicaLineasPlan, reason: string): void {
  assert.deepEqual(plan.pools, []);
  assert.ok(plan.blockingPending.some(p => p.includes(reason)), plan.blockingPending.join('\n'));
  assert.ok(plan.pending.some(p => p.includes(reason)));
}
function valid(report: Row, evidence: CarrierLookupEvidence): DocumentaryTelefonicaLineasPlan {
  const before = structuredClone(report), beforeEvidence = structuredClone(evidence);
  const plan = buildPlan(freeze(report), freeze(evidence));
  assert.deepEqual(report, before); assert.deepEqual(evidence, beforeEvidence);
  assert.deepEqual(plan.blockingPending, []); assert.equal(plan.lookupComplete, true);
  assert.equal(plan.pools.length, 122);
  return plan;
}
const sum = (values: number[]) => values.reduce((n, v) => n + BigInt(v), BigInt(0));
const poolFor = (plan: DocumentaryTelefonicaLineasPlan, phone: string) => plan.pools.find(p => p.source === `${PREFIX}${phone}`)!;

test('puro: 121 líneas literales / 259213c; T 27/89005c y M 94/170208c; 5 retiros exactos', () => {
  const { report, evidence } = fixture(), plan = valid(report, evidence);
  assert.equal(plan.id, 'telefonica-lineas'); assert.equal(plan.month, MONTH);
  assert.deepEqual(plan.pending, []); assert.deepEqual(plan.unknownLines, []);
  assert.equal(sum(plan.pools.map(p => p.amountCents)), BigInt(259213));
  assert.equal(plan.pools.filter(p => p.provider === ESPANA).length, 27);
  assert.equal(plan.pools.filter(p => p.provider === MOVILES).length, 94);
  assert.equal(sum(plan.pools.filter(p => p.provider === ESPANA).map(p => p.amountCents)), BigInt(89005));
  assert.equal(sum(plan.pools.filter(p => p.provider === MOVILES).map(p => p.amountCents)), BigInt(170208));
  assert.equal(new Set(plan.pools.map(p => p.source)).size, 122);
  const firstT = plan.pools.find(p => p.provider === ESPANA)!, firstM = plan.pools.find(p => p.provider === MOVILES)!;
  assert.deepEqual(firstT.replaceSourceKeys, nativeSources().filter(s => s.provider === ESPANA).map(s => s.source));
  assert.deepEqual(firstM.replaceSourceKeys, nativeSources().filter(s => s.provider === MOVILES).map(s => s.source));
  assert.deepEqual(plan.pools.flatMap(p => p.replaceSourceKeys).sort(), nativeSources().map(s => s.source).sort());
  const retirement = plan.pools.find(p => p.provider === SA)!;
  assert.equal(retirement.amountCents, 0); assert.deepEqual(retirement.allocations, []);
  assert.deepEqual(retirement.replaceSourceKeys, [nativeSources()[3].source]);
  for (const p of plan.pools) {
    assert.equal(p.status, 'REAL'); assert.equal(p.sourceMonth, MONTH);
    assert.equal(sum(p.allocations.map(a => a.amountCents)), BigInt(p.amountCents));
    for (const field of ['sourceId', 'invoiceNumber', 'replaceContractEstimates', 'reserveFromSource', 'replaceProviderOnContractCodes'])
      assert.equal(field in p, false);
  }
  const snapshot = buildPlan(report, evidence);
  plan.pools[0].allocations[0].amountCents = 0;
  plan.pools[0].replaceSourceKeys.push('SYNTHETIC_LOCAL_MUTATION');
  assert.deepEqual(buildPlan(report, evidence), snapshot);
});

test('decimales originales subcéntimo: BigInt redondea cada literal, nunca reescribe descripción ni inventa invoice ID', () => {
  const { report, evidence } = fixture(), plan = valid(report, evidence);
  for (const line of TELEFONICA_REAL_LINES) {
    const p = poolFor(plan, line.phone);
    assert.equal(p.amountCents, line.amountCents);
    assert.ok(p.description.includes(`importe original ${line.decimal} EUR`));
    assert.ok(p.source.endsWith(`:${line.phone}`));
    assert.ok(p.description.includes('Sin factura exacta ni invoice ID'));
  }
  for (const [phone, decimal, cents] of [
    ['650625925', '8.6667', 867], ['660651732', '55.432', 5543], ['621235446', '20.3273', 2033],
    ['669553452', '19.4025', 1940], ['669048942', '38.3175', 3832], ['696664609', '66.8784', 6688],
    ['616100802', '22.669', 2267],
  ] as const) {
    assert.equal(poolFor(plan, phone).amountCents, cents); assert.ok(poolFor(plan, phone).description.includes(decimal));
  }
});

test('5022: dos teléfonos T distintos suman 6172; móvil 690309730 independiente sin inferir nombre', () => {
  const { report, evidence } = fixture(), plan = valid(report, evidence);
  assert.deepEqual(PAIR.map(phone => poolFor(plan, phone).allocations), [
    [{ contractCode: '5022', amountCents: 3086 }], [{ contractCode: '5022', amountCents: 3086 }],
  ]);
  assert.deepEqual(poolFor(plan, '690309730').allocations, [{ contractCode: '6099', amountCents: 1600 }]);
  const output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(output.contracts.find((k: Row) => k.contractCode === '5022').cost, 61.72);
  assert.equal(output.contracts.find((k: Row) => k.contractCode === '6099').cost, 16);
  assert.equal(output.contracts.find((k: Row) => k.contractCode === '5022').costSources.length, 2);
});

test('fixture sintético todos -> 5022: producto Tele obligatorio, sin límite falso de 6172 fuera del par', () => {
  const { report, evidence } = fixture(true), plan = valid(report, evidence);
  assert.equal(sum(plan.pools.flatMap(p => p.allocations).filter(a => a.contractCode === '5022').map(a => a.amountCents)), BigInt(259213));
  const output = projectDocumentaryReport(report, [plan], OPTS);
  const k = output.contracts.find((r: Row) => r.contractCode === '5022');
  assert.equal(k.product, PRODUCT); assert.equal(k.cost, 2592.13); assert.equal(k.costSources.length, 121);
});

test('sin lookup / UNAVAILABLE / complete=false / filas faltantes: nunca pools ni falso NOT_FOUND', () => {
  const { report } = fixture();
  blocked(buildPlan(report), 'LOOKUP_REQUIRED');
  for (const variant of ['incomplete', 'missing', 'unavailable', 'all-unavailable']) {
    const f = fixture();
    if (variant === 'incomplete') f.evidence.complete = false;
    if (variant === 'missing') f.evidence.lookups = f.evidence.lookups.slice(1);
    if (variant === 'unavailable') replaceLookup(f.evidence, '973280500', { status: 'UNAVAILABLE', matches: [] });
    if (variant === 'all-unavailable') f.evidence.lookups = f.evidence.lookups.map(row => ({ ...row, status: 'UNAVAILABLE', matches: [] }));
    const p = buildPlan(f.report, f.evidence);
    blocked(p, 'LOOKUP_REQUIRED'); assert.equal(p.lookupComplete, false);
    assert.deepEqual(p.unknownLines.map(l => l.phone), TELEFONICA_REAL_LINES.map(l => l.phone));
    assert.ok(p.unknownLines.every(l => l.reason === 'LOOKUP_UNAVAILABLE_NOT_SEARCHED' && l.candidates.length === 0));
    assert.deepEqual(p.informationalPending, []);
  }
  // Política deliberadamente cerrada: la confirmación previa del par se mantiene en
  // el fallback padre, no se presenta aquí como MATCHED ISP ni habilita el total.
  const missingPair = fixture(); missingPair.evidence.lookups = missingPair.evidence.lookups.filter(r => r.phone !== PAIR[1]);
  blocked(buildPlan(missingPair.report, missingPair.evidence), 'LOOKUP_REQUIRED');
});

test('lookup pendiente: 121 declaraciones visibles por 259213c, sin coste aplicado ni falso resultado ISP', () => {
  const { report } = fixture(), plan = buildPlan(report);
  assert.equal(plan.unknownLines.length, 121);
  assert.equal(sum(plan.unknownLines.map(l => l.amountCents)), BigInt(259213));
  assert.equal(plan.lookupComplete, false);
  assert.deepEqual(plan.pools, []);
  assert.ok(plan.unknownLines.every(l => l.reason === 'LOOKUP_UNAVAILABLE_NOT_SEARCHED'));
});

test('cabecera/hash/field/phone único/match teléfono exacto y status cardinalidad inválidos bloquean', () => {
  const mutations: Array<(e: CarrierLookupEvidence) => void> = [
    e => { e.declarationHash = 'SYNTHETIC_BAD_HASH'; },
    e => { (e as any).month = '2026-12'; },
    e => { (e as any).schema = 'SYNTHETIC_BAD_SCHEMA'; },
    e => { (e as any).readOnly = false; },
    e => { (e as any).provenance = 'SYNTHETIC_UNTRUSTED'; },
    e => { e.capturedAt = 'invalid'; },
    e => { e.lookups = [...e.lookups, e.lookups[0]]; },
    e => { (e.lookups[0] as any).field = 'operatorLineId'; },
    e => { e.lookups[0].matches = [{ contractCode: '5022', telefonoContrato: '973280500' }]; },
    e => { e.lookups[0].matches = []; },
    e => { e.lookups[0].matches = [{ contractCode: '5022', telefonoContrato: e.lookups[0].phone },
      { contractCode: '6099', telefonoContrato: e.lookups[0].phone }]; },
    e => { (e.lookups[0] as any).status = 'NOT_FOUND'; },
    e => { (e.lookups[0] as any).status = 'AMBIGUOUS'; },
    e => { e.lookups[0].matches = [{ contractCode: ' 5022', telefonoContrato: e.lookups[0].phone }]; },
  ];
  for (const mutate of mutations) { const { report, evidence } = fixture(); mutate(evidence); blocked(buildPlan(report, evidence), 'LOOKUP_REQUIRED'); }
});

test('NOT_FOUND/AMBIGUOUS exhaustivos: presupuesto desconocido íntegro a estructura; lista y motivos informativos', () => {
  const { report, evidence } = fixture();
  replaceLookup(evidence, PAIR[0], { status: 'NOT_FOUND', matches: [] });
  replaceLookup(evidence, '690309730', { status: 'AMBIGUOUS', matches: [
    { contractCode: '5022', telefonoContrato: '690309730' }, { contractCode: '6099', telefonoContrato: '690309730' },
  ] });
  const plan = valid(report, evidence);
  assert.equal(plan.unknownLines.length, 2); assert.deepEqual(plan.blockingPending, []);
  assert.equal(plan.informationalPending.length, 2); assert.deepEqual(plan.pending, plan.informationalPending);
  assert.deepEqual(plan.unknownLines.map(l => ({ phone: l.phone, reason: l.reason, candidates: l.candidates })), [
    { phone: PAIR[0], reason: 'NOT_FOUND', candidates: [] },
    { phone: '690309730', reason: 'AMBIGUOUS', candidates: ['5022', '6099'] },
  ]);
  assert.equal(sum(plan.unknownLines.map(l => l.amountCents)), BigInt(4686));
  for (const line of plan.unknownLines) {
    assert.equal(line.structureLabel, 'Telefónica sin identificar');
    assert.deepEqual(poolFor(plan, line.phone).allocations, [{ structureLabel: line.structureLabel, amountCents: line.amountCents }]);
  }
  const projected = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(projected.controls.documentaryStructure.monthly[MONTH].amountCents, '4686');
  assert.equal(projected.controls.documentaryAttribution.groupCostDeltaCents, '151854');
  assert.equal(projected.controls.documentaryAttribution.pools.reduce((n: bigint, p: Row) => n + BigInt(p.nativeBudgetCents), BigInt(0)), BigInt(107359));
});

test('todos NOT_FOUND: no coste a clientes ni estimaciones residuales; total 259213c explícito en estructura', () => {
  const { report, evidence } = fixture();
  evidence.lookups = evidence.lookups.map(row => ({ ...row, status: 'NOT_FOUND', matches: [] }));
  const plan = valid(report, evidence), output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(plan.unknownLines.length, 121); assert.equal(sum(plan.unknownLines.map(l => l.amountCents)), BigInt(259213));
  assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '259213');
  assert.equal(output.products[0].estimatedCost, 0); assert.equal(output.products[0].cost, 0);
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
});

test('MATCHED sin contrato o cliente nativo: estructura, nunca usar nombre/operador ni inventar vínculo', () => {
  for (const variant of ['absent', 'missing-client']) {
    const { report, evidence } = fixture();
    if (variant === 'absent') replaceLookup(evidence, PAIR[0], { matches: [{ contractCode: '999999', telefonoContrato: PAIR[0] }] });
    else mutateContract(report, '5022', row => { row.clientCode = ''; });
    // Un clientCode vacío contradiciendo el padre es un censo inválido: bloquear,
    // no confundirlo con NOT_FOUND. Un censo top-only sin cliente es desconocido.
    if (variant === 'missing-client') { delete report.clients; }
    const plan = valid(report, evidence);
    assert.equal(poolFor(plan, PAIR[0]).allocations[0].structureLabel, 'Telefónica sin identificar');
    assert.equal(plan.unknownLines[0].reason, variant === 'absent' ? 'NATIVE_CONTRACT_ABSENT' : 'NATIVE_CLIENT_UNPROVEN');
  }
});

test('matched fuera de Tele / Draxton / IT: NATIVE_PRODUCT_CONFLICT, estructura y ningún traslado', () => {
  for (const product of ['Red propia', 'Servicios IT', 'Draxton telecomunicaciones', 'Draxton plazas']) {
    const { report, evidence } = fixture();
    mutateContract(report, '5022', k => { k.product = product; });
    if (!report.products.some((p: Row) => p.product === product)) report.products.push(financial({ product, sources: [] }));
    const before = structuredClone(report), plan = valid(report, evidence), output = projectDocumentaryReport(report, [plan], OPTS);
    assert.equal(plan.unknownLines.length, 2);
    assert.ok(plan.unknownLines.every(l => l.reason === 'NATIVE_PRODUCT_CONFLICT'));
    assert.deepEqual(output.contracts.find((k: Row) => k.contractCode === '5022'), before.contracts.find((k: Row) => k.contractCode === '5022'));
    assert.deepEqual(output.clients.find((c: Row) => c.clientCode === '2509'), before.clients.find((c: Row) => c.clientCode === '2509'));
    assert.deepEqual(output.products.find((p: Row) => p.product === product), before.products.find((p: Row) => p.product === product));
    assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '6172');
  }
});

test('fuentes nativas: source/provider/id/payer/amount/status/product drift y duplicados => ningún retiro parcial', () => {
  for (let i = 0; i < 5; i += 1) {
    const mutations: Array<(r: Row) => void> = [
      r => { r.products[0].sources.splice(i, 1); },
      r => { r.products[0].sources[i].source += ':DRIFT'; },
      r => { r.products[0].sources[i].provider = 'SYNTHETIC_WRONG_PROVIDER'; },
      r => { r.products[0].sources[i].sourceId = 'SYNTHETIC_WRONG_ID'; },
      r => { r.products[0].sources[i].payer = 'Vola'; },
      r => { r.products[0].sources[i].amount += 0.01; },
      r => { r.products[0].sources[i].status = 'REAL'; },
      r => { r.products[1].sources.push(r.products[0].sources.splice(i, 1)[0]); },
      r => { r.products[0].sources.push(structuredClone(r.products[0].sources[i])); },
      r => { r.products[0].sources[i].sourceMonth = '2026-10'; },
      r => { r.products[0].sources[i].amount = null; },
      r => { r.products[0].sources[i].amount = '1'; },
      r => { r.products[0].sources[i].amount = 0.001; },
    ];
    for (const mutate of mutations) {
      const { report, evidence } = fixture(); mutate(report);
      const before = structuredClone(report), plan = buildPlan(freeze(report), evidence);
      blocked(plan, 'TELEFONICA_LINEAS_PENDING'); assert.deepEqual(report, before); assert.equal(plan.lookupComplete, true);
    }
  }
  const absentId = fixture(); delete absentId.report.products[0].sources[0].sourceId;
  blocked(buildPlan(absentId.report, absentId.evidence), 'NATIVE_SOURCE_IDENTITY_DRIFT');
});

test('colocaciones: provider/sourceId/payer/amount/state/product drift, parcial o duplicado bloquean', () => {
  for (let i = 0; i < 5; i += 1) {
    const mutations: Array<(k: Row) => void> = [
      k => { k.costSources.splice(i, 1); },
      k => { k.costSources[i].provider = 'SYNTHETIC_WRONG_PROVIDER'; },
      k => { k.costSources[i].sourceId = 'SYNTHETIC_WRONG_ID'; },
      k => { k.costSources[i].payer = 'Vola'; },
      k => { k.costSources[i].amount -= 0.01; },
      k => { k.costSources[i].status = 'REAL'; },
      k => { k.product = 'Servicios IT'; },
      k => { k.costSources.push(structuredClone(k.costSources[i])); },
      k => { k.costSources[i].amount = 0.001; },
      k => { k.costSources[i].amount = -1; },
      k => { k.costSources[i].source = 'SYNTHETIC_ORPHAN_SOURCE'; },
    ];
    for (const mutate of mutations) {
      const { report, evidence } = fixture(); mutateContract(report, OWNER, mutate);
      blocked(buildPlan(report, evidence), 'TELEFONICA_LINEAS_PENDING');
    }
  }
});

test('fuentes nativas repartidas entre contratos: sumas exactas y retiro de cada placement una vez', () => {
  const { report, evidence } = fixture();
  const halves = nativeSources().map(s => ({ ...s, amount: Number(BigInt(Math.floor(s.amount * 100 / 2))) / 100 }));
  const rest = nativeSources().map((s, i) => ({ ...s, amount: Number(BigInt(Math.round(s.amount * 100)) - BigInt(Math.round(halves[i].amount * 100))) / 100 }));
  const aTotal = Number(sum(halves.map(s => Math.round(s.amount * 100)))) / 100;
  const bTotal = Number(sum(rest.map(s => Math.round(s.amount * 100)))) / 100;
  mutateContract(report, OWNER, k => Object.assign(k, { costSources: structuredClone(halves), estimatedCost: aTotal, rawEstimatedCost: aTotal }));
  mutateContract(report, '5022', k => Object.assign(k, { costSources: structuredClone(rest), estimatedCost: bTotal, rawEstimatedCost: bTotal }));
  const plan = valid(report, evidence), output = projectDocumentaryReport(report, [plan], OPTS);
  for (const k of output.contracts) assert.ok(k.costSources.every((s: Row) => !nativeSources().some(n => n.source === s.source)));
  assert.equal(output.contracts.find((k: Row) => k.contractCode === '5022').estimatedCost, 0);
  assert.equal(output.contracts.find((k: Row) => k.contractCode === '5022').cost, 61.72);
});

test('preserva fuentes no intencionadas REAL/EST y otros proveedores/productos; no wildcard ni coste doble', () => {
  const { report, evidence } = fixture();
  const unrelated = { source: 'SYNTHETIC_UNINTENDED_TELE_SOURCE', provider: ESPANA, status: 'REAL', payer: 'IO', amount: 2.23 };
  const estimate = { ...unrelated, source: 'SYNTHETIC_UNINTENDED_EST', status: 'ESTIMADO', amount: 4.56 };
  report.products[0].sources.push(unrelated, estimate);
  Object.assign(report.products[0], { cost: 2.23, rawCost: 2.23, knownCost: 2.23, estimatedCost: 1078.15, rawEstimatedCost: 1078.15 });
  mutateContract(report, OWNER, k => {
    k.costSources.push(structuredClone(unrelated), structuredClone(estimate));
    Object.assign(k, { cost: 2.23, rawCost: 2.23, knownCost: 2.23, estimatedCost: 1078.15, rawEstimatedCost: 1078.15 });
  });
  // Same source key under a different provider at product level is not a claim.
  const collision = { ...nativeSources()[0], provider: 'SYNTHETIC_UNRELATED_PROVIDER', amount: 7 };
  report.products[1].sources.push(collision);
  const before = structuredClone(report), plan = valid(report, evidence), output = projectDocumentaryReport(report, [plan], OPTS);
  assert.deepEqual(output.products[1], before.products[1]);
  assert.deepEqual(output.contracts.find((k: Row) => k.contractCode === '9100'), before.contracts.find((k: Row) => k.contractCode === '9100'));
  assert.deepEqual(output.contracts.find((k: Row) => k.contractCode === OWNER).costSources, [unrelated, estimate]);
  assert.ok(output.products[0].sources.some((s: Row) => JSON.stringify(s) === JSON.stringify(unrelated)));
  assert.ok(output.products[0].sources.some((s: Row) => JSON.stringify(s) === JSON.stringify(estimate)));
  assert.equal(output.products[0].cost, 2594.36); assert.equal(output.products[0].estimatedCost, 4.56);
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
});

test('JSON restore + rebuild + idempotencia: misma política y fuentes exactas, sin mutar ingreso/personal', () => {
  const { report, evidence } = fixture(), before = structuredClone(report), plan = valid(report, evidence);
  const projected = projectDocumentaryReport(report, [plan], OPTS), json = JSON.parse(JSON.stringify(projected));
  assert.deepEqual(restoreDocumentaryProjection(json), before);
  assert.deepEqual(buildPlan(json, evidence), plan);
  assert.deepEqual(projectDocumentaryReport(json, [buildPlan(json, evidence)], OPTS), json);
  assert.deepEqual(projectDocumentaryReport(restoreDocumentaryProjection(json), [plan], OPTS), projected);
  assert.deepEqual(report, before); assert.deepEqual(projected.sentinel, before.sentinel);
  for (const key of ['contracts', 'clients', 'products']) for (let i = 0; i < before[key].length; i += 1) {
    for (const field of ['income', 'rawIncome', 'incomePending', 'personal', 'personalCost', 'personalPending', 'allocatedPersonalCents'])
      assert.deepEqual(projected[key][i][field], before[key][i][field]);
  }
  assert.equal(projected.products[0].cost, 2592.13); assert.equal(projected.products[0].estimatedCost, 0);
  assert.equal(projected.controls.documentaryAttribution.groupCostDeltaCents, '151854');
  const nativeBudget = projected.controls.documentaryAttribution.pools.reduce((n: bigint, p: Row) => n + BigInt(p.nativeBudgetCents), BigInt(0));
  assert.equal(nativeBudget, BigInt(107359));
  const drift = JSON.parse(JSON.stringify(projected)); drift.products[0].cost += 1;
  blocked(buildPlan(drift, evidence), 'DOCUMENTARY_PROJECTION_DRIFT');
});

test('declaración ya presente sin base propia: bloquear colisión en producto, contrato, estructura y old5022', () => {
  for (const variant of ['product', 'contract', 'structure', 'old-5022', 'projected-without-base']) {
    const { report, evidence } = fixture();
    const source = { source: `${PREFIX}${PAIR[0]}`, provider: ESPANA, amount: 30.86, status: 'REAL', documentary: true };
    if (variant === 'product') report.products[0].sources.push(source);
    if (variant === 'contract') mutateContract(report, '5022', k => { k.costSources.push(structuredClone(source)); });
    if (variant === 'structure') report.controls = { documentaryStructure: { lines: [source] } };
    if (variant === 'old-5022') report.products[0].sources.push({ ...source, source: 'declaracion:Victor:20261216:telefonica-5022:2026-11', amount: 61.72 });
    if (variant === 'projected-without-base') {
      const p = projectDocumentaryReport(report, [buildPlan(report, evidence)], OPTS); delete p.documentaryProjectionBase;
      blocked(buildPlan(p, evidence), 'DOCUMENT_ALREADY_PRESENT_UNOWNED');
    } else blocked(buildPlan(report, evidence), 'DOCUMENT_ALREADY_PRESENT_UNOWNED');
  }
});

test('mes ajeno NOOP sin inspeccionar fuentes/lookup/censo; mes inválido o contradictorio falla', () => {
  for (const period of ['2026-01', '2026-10', '2026-12', '2027-11']) {
    const report = { period, get clients(): never { throw Error('SYNTHETIC_NO_READ_OUTSIDE_NOVEMBER'); } };
    const plan = buildPlan(report);
    assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []);
    assert.deepEqual(plan.blockingPending, []); assert.equal(plan.lookupComplete, false); assert.match(plan.notes.join(' '), /NOOP/);
  }
  for (const period of ['', '2026-1', '2026-13', '2026-11\n', ' 2026-11', null, 202611])
    assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan({ period: MONTH, month: '2026-12' }), /INVALID_MONTH/);
  assert.throws(() => buildPlan(null as any), /INVALID_REPORT/);
});

test('base/censo/producto inválidos: bloqueo financiero y sin cambio de executor', () => {
  const mutations: Array<(r: Row) => void> = [
    r => { r.mode = 'contratado'; }, r => { r.contractedBasis = true; },
    r => { r.controls = { runtimePresentation: {} }; }, r => { r.controls = { annualServices: {} }; },
    r => { r.annualServicesProjectionBase = {}; },
    r => { r.products.push(structuredClone(r.products[0])); },
    r => { r.products[0].product = 'Red propia'; },
    r => { r.contracts[0].product = 'SYNTHETIC_MIRROR_DRIFT'; },
    r => { r.contracts.push(structuredClone(r.contracts[0])); },
    r => { r.clients.push(structuredClone(r.clients[0])); },
    r => { r.contracts[0].codigoContratoIsp = 'OTHER'; },
    r => { r.contracts[0].rawEstimatedCost = null; r.clients[0].contracts[0].rawEstimatedCost = null; },
    r => { r.products[0].rawEstimatedCost = null; },
  ];
  for (const mutate of mutations) { const { report, evidence } = fixture(); mutate(report); blocked(buildPlan(report, evidence), 'TELEFONICA_LINEAS_PENDING'); }
});

// Nueva autoridad exclusivamente opt-in. El censo sigue siendo sintético; el mapa
// literal de Lorena no se presenta como una búsqueda ISP realizada en estos tests.
const MAP_OPTIONS = { carrierContractMap: true } as const;
function mapContract(code: string, clientCode: string, clientName: string, product = PRODUCT, active = true): Row {
  return financial({ contractCode: code, codigoContratoIsp: code, clientCode, clientName, product, active,
    costSources: [], tariff: code === '5022' ? 'T-FIBRA 300 SL 2024' : 'T-INFINITO 2024', name: 'SYNTHETIC_NOT_AUTHORITY' });
}
function mapFixture(): Row {
  const { report } = fixture();
  report.contracts = report.contracts.filter((k: Row) => [OWNER, '9100'].includes(k.contractCode));
  report.contracts.push(
    mapContract('5022', '2509', 'HOTEL MONT ROMIES, S.L.'),
    mapContract('5025', '2509', 'HOTEL MONT ROMIES, S.L.'),
    mapContract('5807', 'TEST_SORT', 'AJUNTAMENT DE SORT'),
  );
  rebuildMapClients(report);
  return report;
}
function rebuildMapClients(report: Row): void {
  const clients = new Map<string, Row>();
  for (const contract of report.contracts) {
    let client = clients.get(contract.clientCode);
    if (!client) {
      client = financial({ clientCode: contract.clientCode,
        ...(typeof contract.clientName === 'string' ? { clientName: contract.clientName } : {}), contracts: [] });
      clients.set(contract.clientCode, client);
    }
    client.contracts.push(structuredClone(contract));
  }
  report.clients = [...clients.values()];
}
function mapPlan(report: Row, evidence?: CarrierLookupEvidence): DocumentaryTelefonicaLineasPlan {
  const before = structuredClone(report), beforeEvidence = evidence === undefined ? undefined : structuredClone(evidence);
  const plan = buildPlan(freeze(report), evidence === undefined ? undefined : freeze(evidence), MAP_OPTIONS);
  assert.deepEqual(report, before); assert.deepEqual(evidence, beforeEvidence);
  assert.deepEqual(plan.blockingPending, []); assert.equal(plan.pools.length, 122);
  assert.ok(plan.pendingLines); assert.ok(plan.matchedLines); assert.ok(plan.documentaryProvenance);
  return plan;
}

test('opt-in: 121 declaraciones y total 259213c con las cinco retiradas exactas; mapa no es ISP completo', () => {
  const report = mapFixture(), plan = mapPlan(report);
  assert.equal(plan.lookupComplete, false);
  assert.equal(sum(plan.pools.map(pool => pool.amountCents)), BigInt(259213));
  assert.equal(plan.pools.filter(pool => pool.provider === ESPANA).length, 27);
  assert.equal(plan.pools.filter(pool => pool.provider === MOVILES).length, 94);
  assert.equal(sum(plan.pools.filter(pool => pool.provider === ESPANA).map(pool => pool.amountCents)), BigInt(89005));
  assert.equal(sum(plan.pools.filter(pool => pool.provider === MOVILES).map(pool => pool.amountCents)), BigInt(170208));
  assert.deepEqual(plan.pools.flatMap(pool => pool.replaceSourceKeys).sort(), nativeSources().map(source => source.source).sort());
  assert.equal(new Set(plan.pools.map(pool => pool.source)).size, 122);
  assert.equal(plan.pendingLines!.length + plan.matchedLines!.length + plan.cancelledLines!.length, 121);
  assert.deepEqual(plan.unknownLines, plan.pendingLines);
  assert.deepEqual(plan.pending, plan.informationalPending);
  assert.ok(plan.documentaryProvenance!.length > 0);
  for (const pool of plan.pools) {
    assert.equal(sum(pool.allocations.map(allocation => allocation.amountCents)), BigInt(pool.amountCents));
    assert.ok(pool.description.includes('Sin factura exacta ni invoice ID') || pool.amountCents === 0);
    assert.equal('replaceContractEstimates' in pool, false);
    assert.ok(pool.allocations.every(allocation => !('structureLabel' in allocation)
      || plan.cancelledLines!.some(line => line.structureLabel === allocation.structureLabel && pool.source.endsWith(`:${line.phone}`))));
  }
  assert.ok(plan.unknownLines.every(line => line.reason !== 'NOT_FOUND'));
  assert.ok(plan.matchedLines!.every(line => line.provenance && line.candidates.length > 0));
});

test('opt-in Mont Romies: dos fibras a 5022/6172c, móvil 690309730 a 5025/1600c una sola vez', () => {
  const report = mapFixture(), plan = mapPlan(report);
  assert.deepEqual(PAIR.map(phone => poolFor(plan, phone).allocations), [
    [{ contractCode: '5022', amountCents: 3086 }], [{ contractCode: '5022', amountCents: 3086 }],
  ]);
  assert.deepEqual(poolFor(plan, '690309730').allocations, [{ contractCode: '5025', amountCents: 1600 }]);
  const output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5022').cost, 61.72);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5025').cost, 16);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5022').costSources.length, 2);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5025').costSources.length, 1);
  assert.equal(output.products[0].cost, 2547.13);
  assert.equal(output.products[0].estimatedCost, 0);
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
  assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '4500');
});

test('opt-in faltante pendiente / Fonseca validado / baja reclamable: destinos separados y total conservado', () => {
  const report = mapFixture();
  report.contracts.push(
    mapContract('5033', 'TEST_FONSECA', 'FONSECA & SATORRA, LDA.'),
    mapContract('5855', 'TEST_FONSECA', 'FONSECA & SATORRA, LDA.'),
    mapContract('4864', 'TEST_SVENDBORG', 'SVENDBORG PV VI SLU', PRODUCT, false),
  );
  rebuildMapClients(report);
  const plan = mapPlan(report), phones = ['973443349'];
  for (const phone of phones) {
    const line = plan.pendingLines!.find(candidate => candidate.phone === phone);
    assert.ok(line, `${phone} debe estar pendiente`);
    assert.ok(['PENDING', 'CANCELLED'].includes(line.status));
    assert.notEqual(line.reason, 'NOT_FOUND'); assert.ok(line.provenance);
    assert.equal('structureLabel' in line, false);
    assert.deepEqual(poolFor(plan, phone).allocations, [{ pendingLabel: line.pendingLabel,
      pendingProduct: PRODUCT, amountCents: line.amountCents }]);
    assert.equal(line.pendingLabel, `Telefónica pendiente verificar — ${phone} — ${line.reason}`);
    assert.equal('contractCode' in poolFor(plan, phone).allocations[0], false);
  }
  assert.equal(plan.pendingLines!.some(line => ['669811576', '690359527'].includes(line.phone)), false);
  assert.equal(plan.cancelledLines!.find(line => line.phone === '669811576')!.contractCode, '4864');
  assert.deepEqual(poolFor(plan, '690359527').allocations, [{ contractCode: '5855', amountCents: 1850 }]);
  const output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '4500');
  assert.equal(output.products[0].cost, 2547.13);
  assert.equal(output.products[0].estimatedCost, 0);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '4864').cost, 0);
  // La validación explícita mueve sólo 690359527 a 5855; la otra línea
  // 696664609 conserva sus 6688c en 5033 sin duplicar ni retirar su coste.
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5033').cost, 66.88);
  assert.ok(output.contracts.find((contract: Row) => contract.contractCode === '5033').costSources.every((source: Row) => source.source !== `${PREFIX}690359527`));
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === '5855').cost, 18.5);
});

test('opt-in conserva otro producto nativo: coste a Red propia, sin reclasificar a Tele ni tocar IT/Draxton', () => {
  const report = mapFixture();
  mutateContract(report, '5807', contract => { contract.product = 'Red propia'; });
  const before = structuredClone(report), plan = mapPlan(report);
  assert.deepEqual(poolFor(plan, '973133288').allocations, [{ contractCode: '5807', amountCents: 5565 }]);
  const output = projectDocumentaryReport(report, [plan], OPTS);
  const contract = output.contracts.find((row: Row) => row.contractCode === '5807');
  assert.equal(contract.product, 'Red propia'); assert.equal(contract.cost, 55.65);
  assert.equal(output.products.find((product: Row) => product.product === 'Red propia').cost, 64.65);
  assert.equal(output.products[0].cost, 2491.48);
  for (const product of ['Servicios IT', 'Draxton telecomunicaciones']) {
    assert.deepEqual(output.products.find((row: Row) => row.product === product), before.products.find((row: Row) => row.product === product));
  }
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
});

test('opt-in activos/clientes correctos y productos protegidos: nunca asignar línea a identidad inadmisible', () => {
  for (const product of ['Servicios IT', 'Draxton telecomunicaciones', 'Draxton plazas']) {
    const report = mapFixture();
    if (!report.products.some((row: Row) => row.product === product)) report.products.push(financial({ product, sources: [] }));
    mutateContract(report, '5807', contract => { contract.product = product; });
    const before = structuredClone(report), plan = mapPlan(report);
    assert.equal(poolFor(plan, '973133288').allocations[0].pendingProduct, PRODUCT);
    assert.equal('structureLabel' in poolFor(plan, '973133288').allocations[0], false);
    const output = projectDocumentaryReport(report, [plan], OPTS);
    assert.deepEqual(output.contracts.find((contract: Row) => contract.contractCode === '5807'), before.contracts.find((contract: Row) => contract.contractCode === '5807'));
    assert.deepEqual(output.products.find((row: Row) => row.product === product), before.products.find((row: Row) => row.product === product));
  }
  for (const variant of ['inactive', 'wrong-client', 'missing-client']) {
    const report = mapFixture();
    mutateContract(report, '5807', contract => {
      if (variant === 'inactive') contract.active = false;
      if (variant === 'wrong-client') contract.clientName = 'SYNTHETIC_DIFFERENT_CLIENT';
      if (variant === 'missing-client') contract.clientCode = '';
    });
    if (variant === 'missing-client') delete report.clients;
    const plan = mapPlan(report);
    assert.equal(poolFor(plan, '973133288').allocations[0].pendingProduct, PRODUCT, variant);
    assert.equal('contractCode' in poolFor(plan, '973133288').allocations[0], false);
  }
});

test('opt-in JSON replay / restore: identidad financiera y pendientes, sin duplicar ni mutar ingreso/personal', () => {
  const report = mapFixture(), before = structuredClone(report), plan = mapPlan(report);
  const output = projectDocumentaryReport(report, [plan], OPTS), json = JSON.parse(JSON.stringify(output));
  assert.deepEqual(restoreDocumentaryProjection(json), before);
  assert.deepEqual(buildPlan(json, undefined, MAP_OPTIONS), plan);
  assert.deepEqual(projectDocumentaryReport(json, [buildPlan(json, undefined, MAP_OPTIONS)], OPTS), json);
  assert.deepEqual(projectDocumentaryReport(restoreDocumentaryProjection(json), [plan], OPTS), output);
  assert.deepEqual(report, before);
  for (const key of ['contracts', 'clients', 'products']) for (let index = 0; index < before[key].length; index += 1) {
    for (const field of ['income', 'rawIncome', 'incomePending', 'personal', 'personalCost', 'personalPending', 'allocatedPersonalCents']) {
      assert.deepEqual(output[key][index][field], before[key][index][field]);
    }
  }
  const drift = JSON.parse(JSON.stringify(output)); drift.products[0].cost += 1;
  blocked(buildPlan(drift, undefined, MAP_OPTIONS), 'DOCUMENTARY_PROJECTION_DRIFT');
});

test('opt-in source drift en cualquiera de las cinco fuentes bloquea TODO incluso con mapa y pendientes', () => {
  for (let index = 0; index < 5; index += 1) {
    const mutations: Array<(report: Row) => void> = [
      report => { report.products[0].sources.splice(index, 1); },
      report => { report.products[0].sources[index].amount += 0.01; },
      report => { report.products[0].sources[index].provider += ':DRIFT'; },
      report => { report.products[0].sources[index].sourceId = 'SYNTHETIC_DRIFT'; },
      report => { report.products[0].sources[index].status = 'REAL'; },
      report => { report.products[0].sources[index].payer = 'Vola'; },
      report => { report.products[0].sources.push(structuredClone(report.products[0].sources[index])); },
      report => { mutateContract(report, OWNER, contract => { contract.costSources[index].amount -= 0.01; }); },
    ];
    for (const mutate of mutations) {
      const report = mapFixture(); mutate(report);
      const before = structuredClone(report), plan = buildPlan(freeze(report), undefined, MAP_OPTIONS);
      blocked(plan, 'TELEFONICA_LINEAS_PENDING'); assert.deepEqual(report, before);
      assert.equal(plan.lookupComplete, false);
    }
  }
});

test('opt-in lookupComplete sólo con evidencia ISP válida real completa; mapa, filas faltantes y errores no lo acreditan', () => {
  const report = mapFixture();
  assert.equal(mapPlan(report).lookupComplete, false);
  const incomplete = fixture().evidence; incomplete.complete = false;
  incomplete.lookups = incomplete.lookups.map(row => ({ ...row, status: 'UNAVAILABLE', matches: [] }));
  const partial = fixture().evidence; partial.lookups = partial.lookups.slice(1);
  const invalid = fixture().evidence; invalid.declarationHash = 'SYNTHETIC_BAD_HASH';
  for (const evidence of [incomplete, partial, invalid]) {
    const plan = mapPlan(mapFixture(), evidence);
    assert.equal(plan.lookupComplete, false);
    assert.ok(plan.unknownLines.every(line => line.reason !== 'NOT_FOUND'));
  }
  const complete = fixture().evidence;
  complete.lookups = complete.lookups.map(row => ({ ...row, status: 'NOT_FOUND', matches: [] }));
  assert.equal(mapPlan(mapFixture(), complete).lookupComplete, true);
});

test('ausencia de options: comportamiento legado idéntico, sin nuevos campos ni autoridad Lorena implícita', () => {
  const { report, evidence } = fixture();
  assert.deepEqual(buildPlan(report, evidence), buildPlan(report, evidence, undefined));
  const legacy = buildPlan(report, evidence);
  for (const field of ['pendingLines', 'matchedLines', 'cancelledLines', 'documentaryProvenance']) assert.equal(field in legacy, false);
  assert.deepEqual(legacy.pending, []);
  assert.deepEqual(poolFor(legacy, '690309730').allocations, [{ contractCode: '6099', amountCents: 1600 }]);
  blocked(buildPlan(mapFixture()), 'LOOKUP_REQUIRED');
  replaceLookup(evidence, PAIR[0], { status: 'NOT_FOUND', matches: [] });
  assert.deepEqual(poolFor(buildPlan(report, evidence), PAIR[0]).allocations,
    [{ structureLabel: 'Telefónica sin identificar', amountCents: 3086 }]);
});

test('opt-in sin destinatarios: 254713c pendientes y 4500c reclamables, clientes 0; no obliga contratos para cuadrar', () => {
  const report = mapFixture();
  report.contracts = report.contracts.filter((contract: Row) => [OWNER, '9100'].includes(contract.contractCode));
  rebuildMapClients(report);
  const before = structuredClone(report), plan = mapPlan(report);
  assert.equal(plan.pendingLines!.length, 118); assert.deepEqual(plan.matchedLines, []);
  assert.equal(sum(plan.pendingLines!.map(line => line.amountCents)), BigInt(254713));
  assert.equal(plan.cancelledLines!.length, 3);
  assert.equal(sum(plan.cancelledLines!.map(line => line.amountCents)), BigInt(4500));
  assert.equal(plan.lookupComplete, false); assert.deepEqual(plan.blockingPending, []);
  const output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(output.products[0].cost, 2547.13); assert.equal(output.products[0].estimatedCost, 0);
  assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '4500');
  assert.equal(output.controls.documentaryAttribution.pendingRecipientCents, '254713');
  assert.equal(output.controls.documentaryAttribution.pendingLines.length, 118);
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
  assert.equal(sum(output.controls.documentaryAttribution.pools.map((pool: Row) => Number(pool.nativeBudgetCents))), BigInt(107359));
  assert.ok(output.controls.documentaryAttribution.pools.every((pool: Row) => pool.clientAssignedCents === '0'));
  assert.equal(sum(output.controls.documentaryAttribution.pools.map((pool: Row) => Number(pool.structureCents))), BigInt(4500));
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === OWNER).cost, 0);
  assert.equal(output.contracts.find((contract: Row) => contract.contractCode === OWNER).estimatedCost, 0);
  assert.deepEqual(output.contracts.find((contract: Row) => contract.contractCode === '9100'), before.contracts.find((contract: Row) => contract.contractCode === '9100'));
  assert.deepEqual(restoreDocumentaryProjection(JSON.parse(JSON.stringify(output))), before);
});

test('opt-in bajas Movistar: tres reclamables por 4500c, sin cliente, sin fecha inventada ni reactivación', () => {
  const report = mapFixture(), before = structuredClone(report), plan = mapPlan(report);
  assert.deepEqual(plan.cancelledLines!.map(line => [line.phone, line.contractCode, line.cancellationDate, line.amountCents]), [
    ['669811576', '4864', '2026-10-31', 1600],
    ['649053436', '4865', '2026-10-31', 1600],
    ['693487894', '5276', null, 1300],
  ]);
  for (const line of plan.cancelledLines!) {
    assert.match(line.structureLabel, /línea de baja – reclamar a Movistar/);
    assert.deepEqual(poolFor(plan, line.phone).allocations, [{ structureLabel: line.structureLabel, amountCents: line.amountCents }]);
    assert.equal(plan.pendingLines!.some(pending => pending.phone === line.phone), false);
  }
  const output = projectDocumentaryReport(report, [plan], OPTS);
  assert.equal(output.controls.documentaryStructure.lines.filter((line: Row) => line.label.includes('reclamar a Movistar')).length, 3);
  assert.equal(output.controls.documentaryStructure.monthly[MONTH].amountCents, '4500');
  assert.equal(output.products[0].cost, 2547.13);
  assert.equal(output.controls.documentaryAttribution.groupCostDeltaCents, '151854');
  assert.deepEqual(output.contracts.map((contract: Row) => contract.contractCode), before.contracts.map((contract: Row) => contract.contractCode));
  assert.deepEqual(restoreDocumentaryProjection(JSON.parse(JSON.stringify(output))), before);
});

test('opt-in ISP completo manda sobre bajas: MATCHED activo, NOT_FOUND y AMBIGUOUS nunca fuerzan reclamación', () => {
  for (const status of ['MATCHED', 'NOT_FOUND', 'AMBIGUOUS'] as const) {
    const report = mapFixture();
    report.contracts.push(mapContract('5855', 'TEST_FONSECA', 'FONSECA & SATORRA, LDA.'));
    rebuildMapClients(report);
    const evidence = fixture().evidence;
    evidence.lookups = evidence.lookups.map(row => ({ ...row, status: 'NOT_FOUND', matches: [] }));
    replaceLookup(evidence, '669811576', { status, matches: status === 'NOT_FOUND' ? [] : status === 'MATCHED'
      ? [{ contractCode: '5855', telefonoContrato: '669811576' }]
      : [{ contractCode: '5855', telefonoContrato: '669811576' }, { contractCode: '5025', telefonoContrato: '669811576' }] });
    const plan = mapPlan(report, evidence);
    assert.equal(plan.cancelledLines!.length, 0);
    if (status === 'MATCHED') assert.deepEqual(poolFor(plan, '669811576').allocations, [{ contractCode: '5855', amountCents: 1600 }]);
    else {
      assert.equal(poolFor(plan, '669811576').allocations[0].pendingProduct, PRODUCT);
      assert.equal(plan.pendingLines!.find(line => line.phone === '669811576')!.reason, `ISP_${status}`);
    }
    assert.equal(projectDocumentaryReport(report, [plan], OPTS).controls.documentaryStructure.monthly[MONTH].amountCents, '0');
  }
});

test('opt-in evidencia ISP inválida no convierte las tres bajas documentales en reclamación', () => {
  const evidence = fixture().evidence;
  evidence.declarationHash = 'SYNTHETIC_BAD_HASH';
  const plan = mapPlan(mapFixture(), evidence);
  assert.deepEqual(plan.cancelledLines, []);
  for (const phone of ['669811576', '649053436', '693487894']) {
    assert.equal(poolFor(plan, phone).allocations[0].pendingProduct, PRODUCT);
    assert.equal(plan.pendingLines!.find(line => line.phone === phone)!.reason, 'ISP_EVIDENCE_INVALID');
  }
});
