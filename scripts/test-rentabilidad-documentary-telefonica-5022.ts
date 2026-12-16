import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateTelefonica5022Cents, buildPlan } from '../lib/rentabilidad/documentary-telefonica-5022';
import type { DocumentaryPlan } from '../lib/rentabilidad/documentary-telefonica-5022';

// FIXTURES SINTÉTICOS: no prueban existencia de factura ni vínculo de un pool real.
// Sin IO, DB, HTTP, credenciales, executor, proyección ni datos privados.
// CAMBIO AUTORIZADO Víctor 16/12/2026 17:30: los antiguos bloqueos por pool
// mayor/parcial, proveedor distinto, AUTO o fuente REAL ya no autorizan borrar
// fuentes globales. Se exige la cuota EST exacta de 5022; REAL no se reemplaza.
// Los casos antiguos se mantienen como escenarios actualizados, sin skip/delete.
const MONTH = '2026-11';
const PROVIDER = 'Telefónica de España';
const DOCUMENT = 'declaracion:Victor:20261216:telefonica-5022:2026-11';
const KEY = 'estimacion:2026-11:synthetic:5022';
const source = (extra: Record<string, any> = {}) => ({
  source: KEY, provider: PROVIDER, amount: 61.72, status: 'ESTIMADO',
  directContract: '5022', directClient: '2509', allocation: 'REVENUE', ...extra,
});
function fixture(extraSource: Record<string, any> = {}): Record<string, any> {
  const s = source(extraSource);
  return { period: MONTH, mode: 'real', products: [{ product: 'Telefónica', sources: [{ ...s }] }],
    clients: [{ clientCode: '2509', contracts: [
      { contractCode: '5022', clientCode: '2509', product: 'Telefónica', active: true,
        income: 236.32, rawIncome: 236.3223, contractedIncome: 999,
        cost: s.status === 'REAL' ? s.amount : 0, estimatedCost: s.status === 'ESTIMADO' ? s.amount : 0,
        costSources: [{ ...s }] },
      { contractCode: '5025', clientCode: '2509', product: 'Telefónica', active: true,
        income: 22.11, cost: 0, estimatedCost: 0, costSources: [] },
    ] }], untouched: { cost: null, vat: null, sources: ['SYNTHETIC_UNRELATED_DOCUMENT'] } };
}
function blocked(plan: DocumentaryPlan, reason?: string): void {
  assert.deepEqual(plan.pools, []);
  assert.ok(plan.pending.length > 0);
  if (reason) assert.ok(plan.pending.some(p => p.includes(reason)), plan.pending.join('\n'));
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
}
const target = (r: Record<string, any>) => r.clients[0].contracts[0];
const replacement = (s: Record<string, any>, product = 'Telefónica') => ({
  contractCode: '5022', source: s.source, provider: s.provider,
  ...(s.sourceId == null ? {} : { sourceId: s.sourceId }), product,
});
function validPlan(input: Record<string, any>): DocumentaryPlan {
  const before = structuredClone(input), plan = buildPlan(freeze(input));
  assert.deepEqual(input, before);
  assert.deepEqual(plan.pending, []);
  assert.equal(plan.pools.length, 1);
  assert.equal(plan.pools[0].amountCents, 6172);
  assert.equal(plan.pools[0].status, 'REAL');
  assert.deepEqual(plan.pools[0].replaceSourceKeys, []);
  assert.deepEqual(plan.pools[0].allocations, [{ contractCode: '5022', amountCents: 6172 }]);
  return plan;
}

test('puro: declaración de 6172 céntimos reemplaza sólo la cuota EST de 5022; no inventa factura', () => {
  const input = freeze(fixture()), before = structuredClone(input);
  const plan = validPlan(input), pool = plan.pools[0];
  assert.equal(plan.id, 'telefonica-5022'); assert.equal(plan.month, MONTH);
  assert.equal(pool.provider, PROVIDER); assert.equal(pool.source, DOCUMENT); assert.equal(pool.sourceMonth, MONTH);
  assert.deepEqual(pool.replaceContractEstimates, [replacement(source())]);
  assert.equal('sourceId' in pool, false); assert.equal('invoiceNumber' in pool, false);
  assert.equal('replaceProviderOnContractCodes' in pool, false);
  assert.match(pool.description, /Declaración documentada de Víctor/);
  for (const term of ['973280500', '973500477', '30,86', 'RELACIÓN TOTAL_CONVERGENTES+LINEAS/CONSUMOS2026', '17:30'])
    assert.ok(plan.notes.join('\n').includes(term));
  const snapshot = buildPlan(input);
  pool.allocations[0].amountCents = -1; pool.replaceSourceKeys.push('MUTATION_LOCAL');
  pool.replaceContractEstimates![0].product = 'MUTATION_LOCAL';
  assert.deepEqual(buildPlan(input), snapshot); assert.deepEqual(input, before);
});

test('documentos: dos líneas exactas de 3086 sustituyen sólo sus cuotas EST, sin usar número como contrato', () => {
  const input = fixture();
  input.products[0].sources = ['973500477', '973280500'].map((line, i) => source({
    source: `estimacion:${MONTH}:synthetic:fibra:${i}`, amount: 30.86,
    directContract: null, directLineId: line,
  }));
  target(input).costSources = input.products[0].sources.map((s: any) => ({ ...s }));
  const plan = validPlan(input);
  assert.deepEqual(plan.pools[0].replaceContractEstimates, input.products[0].sources.map((s: any) => replacement(s)));
});

test('documentos: fuente REAL exacta no se reemplaza; autorización nueva sólo permite ESTIMADO', () => {
  const key = 'factura:SYNTHETIC_ONLY:linea:0';
  const plan = buildPlan(fixture({ source: key, status: 'REAL', sourceDate: '2026-11-19', sourceId: 'SYNTHETIC_ONLY' }));
  blocked(plan, 'UNEXPECTED_REAL_COST_5022');
});

test('declaración incluida como coste único en producto y 5022 produce no-op; conflicto bloquea', () => {
  const input = fixture();
  const included = { source: DOCUMENT, amount: 61.72, provider: PROVIDER, status: 'REAL' };
  input.products[0].sources = [{ ...included }];
  Object.assign(target(input), { cost: 61.72, estimatedCost: 0, costSources: [{ ...included }] });
  const before = structuredClone(input), plan = buildPlan(freeze(input));
  assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []);
  assert.match(plan.notes.join(' '), /NO_OP/); assert.deepEqual(input, before);
  for (const variant of ['wrongAmount', 'missingContract', 'duplicate', 'elsewhere', 'extraEstimate', 'extraReal', 'wrongTotal', 'estimatedTotal', 'sourceId']) {
    const r = structuredClone(before);
    if (variant === 'wrongAmount') r.products[0].sources[0].amount = 61.71;
    if (variant === 'missingContract') target(r).costSources = [];
    if (variant === 'duplicate') r.products[0].sources.push({ ...included });
    if (variant === 'elsewhere') r.clients[0].contracts[1].costSources.push({ ...included });
    if (variant === 'extraEstimate') target(r).costSources.push(source({ amount: 0 }));
    if (variant === 'extraReal') target(r).costSources.push({ ...included, source: 'factura:OTHER', amount: 0 });
    if (variant === 'wrongTotal') target(r).cost = 62;
    if (variant === 'estimatedTotal') target(r).estimatedCost = 0.01;
    if (variant === 'sourceId') r.products[0].sources[0].sourceId = 'ONLY_IN_PRODUCT';
    blocked(buildPlan(r), 'EXISTING_DECLARATION');
  }
  const misplaced = fixture(); misplaced.products.push({ product: 'Otro', sources: [{ ...included }] });
  blocked(buildPlan(misplaced), 'EXISTING_DECLARATION');
  const otherContract = fixture(); otherContract.clients[0].contracts[1].costSources.push({ ...included });
  blocked(buildPlan(otherContract), 'EXISTING_DECLARATION');
});

test('pool mayor: nueva autorización retira sólo cuota exacta de 5022, nunca todo el pool', () => {
  const input = fixture({ source: 'estimacion:2026-11:telefonica de espana:referencia',
    amount: 175.1, directContract: null, directClient: null });
  Object.assign(target(input), { estimatedCost: 12.5, costSources: [source({
    source: input.products[0].sources[0].source, amount: 12.5, directContract: null, directClient: null,
  })] });
  input.clients[0].contracts[1].costSources = [source({ source: input.products[0].sources[0].source,
    amount: 162.6, directContract: null, directClient: null })];
  const plan = validPlan(input);
  assert.deepEqual(plan.pools[0].replaceContractEstimates, [replacement(input.products[0].sources[0])]);
  assert.match(plan.notes.join('\n'), /budgetCents=17510/); assert.match(plan.notes.join('\n'), /shareEUR=12.5/);
  assert.equal(plan.pools.some(p => p.replaceProviderOnContractCodes?.length), false);
});

test('no acepta igualdad de importe sin identidad de cuota, ni nombre/tarifa/alias', () => {
  for (const directContract of ['5025', ' 5022', '5022 ', '05022', 5022, '*'])
    blocked(buildPlan(fixture({ directContract, directClient: null, description: 'Hotel Mont Romies TRENCALOS 973280500' })));
  for (const directContract of [undefined, null]) validPlan(fixture({ directContract, directClient: null }));
  for (const provider of ['Telefónica', 'Telefonica de Espana', 'Telefónica Móviles', 'Telefónica Soluciones']) {
    const input = fixture(); input.products[0].sources[0].provider = provider;
    blocked(buildPlan(input), 'EXACT_PRODUCT_SOURCE_ABSENT');
  }
  blocked(buildPlan(fixture({ provider: '*' })), 'METADATA');
  const priceOnly = fixture(); target(priceOnly).costSources = [];
  blocked(buildPlan(priceOnly), 'CONTRACT_ESTIMATED_TOTAL_MISMATCH');
});

test('fuentes parciales: nueva autorización sustituye cualquier cuota EST conocida, con signo; duplicados/ambiguos bloquean', () => {
  for (const amount of [0, 30.86, 61.71, 61.73, -61.72, 168.05]) validPlan(fixture({ amount }));
  const input = fixture(); input.products[0].sources.push(source());
  blocked(buildPlan(input), 'EXACT_PRODUCT_SOURCE_DUPLICATE');
  const lines = fixture(); lines.products[0].sources = [source({ amount: 30.86, directLineId: '973280500' })];
  target(lines).costSources = lines.products[0].sources.map((s: any) => ({ ...s }));
  blocked(buildPlan(lines), 'CONTRACT_ESTIMATED_TOTAL_MISMATCH');
  target(lines).estimatedCost = 30.86; validPlan(lines);
});

test('metadatos: AUTO exacto y MB/componentes ahora válidos; mes ajeno, comodines/conflictos bloquean', () => {
  validPlan(fixture({ source: 'AUTO_LAST_KNOWN_EXTERNAL' }));
  validPlan(fixture({ component: 'XOC', allocation: 'MB' }));
  for (const extra of [
    { source: '*' }, { source: 'estimacion:2026-10:synthetic:5022' },
    { source: 'factura:SYNTHETIC:linea:0', sourceDate: '2026-10-19' },
    { source: 'estimacion:2026-11:*' }, { status: 'PENDIENTE' },
    { commonCost: true }, { operatorLineIdConflict: true }, { directClient: 'OTHER' },
    { sourceId: '*' }, { sourceId: '' }, { source: ' AUTO_LAST_KNOWN_EXTERNAL' },
  ]) blocked(buildPlan(fixture(extra)));
  const component = fixture(); component.products[0].sources[0].component = 'COGENT';
  blocked(buildPlan(component), 'METADATA_CONFLICT');
});

test('no borra otras fuentes: identidad proveedor/source/sourceId, no colisión por source global', () => {
  const input = fixture();
  input.products.push({ product: 'Red propia', sources: [source({ provider: 'Other', amount: 1 })] });
  validPlan(input);
  const collision = fixture();
  collision.clients[0].contracts[1].costSources = [source({ provider: 'Other', amount: 1 })];
  validPlan(collision);
  const okay = fixture();
  okay.products[0].sources.push(source({ source: 'estimacion:2026-11:other', amount: -0.01, directContract: '5025' }));
  okay.clients[0].contracts[1].costSources.push(source({ amount: 0.5 }));
  const plan = validPlan(okay); assert.deepEqual(plan.pools[0].replaceContractEstimates, [replacement(source())]);
  const dupe = fixture(); dupe.products.push({ product: 'Red propia', sources: [source()] });
  blocked(buildPlan(dupe), 'EXACT_PRODUCT_SOURCE_DUPLICATE');
});

test('contrato/censo exactos y clasificación obligatorios; no cambia ISP/cuota/fechas', () => {
  for (const code of ['5025', ' 5022', '05022', 5022]) {
    const input = fixture(); target(input).contractCode = code;
    if (typeof code === 'number' || code === ' 5022') assert.throws(() => buildPlan(input), /INVALID_CENSUS/);
    else if (code === '5025') assert.throws(() => buildPlan(input), /DUPLICATE_NESTED_CONTRACT/);
    else blocked(buildPlan(input), 'EXACT_CENSUS');
  }
  const wrongClient = fixture(); target(wrongClient).clientCode = 'OTHER';
  assert.throws(() => buildPlan(wrongClient), /CONTRACT_IDENTITY/);
  const native = fixture(); target(native).product = 'Red propia'; blocked(buildPlan(native), 'CLASSIFICATION_5022');
  const duplicate = fixture(); duplicate.clients[0].contracts.push({ ...target(duplicate) });
  assert.throws(() => buildPlan(duplicate), /DUPLICATE_NESTED_CONTRACT/);
  const mirrors = fixture(); mirrors.contracts = [{ ...target(mirrors), income: 1 }];
  assert.throws(() => buildPlan(mirrors), /CONFLICTING_CENSUS/);
  const costMirror = fixture(); costMirror.contracts = [{ ...target(costMirror), costSources: [] }];
  assert.throws(() => buildPlan(costMirror), /CONFLICTING_CENSUS/);
  const okayMirror = fixture(); okayMirror.contracts = [{ ...target(okayMirror) }];
  assert.deepEqual(buildPlan(okayMirror).pending, []);
  const noProduct = fixture(); noProduct.products = []; blocked(buildPlan(noProduct), 'UNIQUE_TELEFONICA');
  const dupeProduct = fixture(); dupeProduct.products.push({ product: 'Telefónica', sources: [] });
  blocked(buildPlan(dupeProduct), 'UNIQUE_TELEFONICA');
  const otherClient = fixture(); otherClient.clients[0].clientCode = 'OTHER'; target(otherClient).clientCode = 'OTHER';
  otherClient.clients[0].contracts[1].clientCode = 'OTHER'; blocked(buildPlan(otherClient), 'EXACT_CENSUS');
});

test('ingreso vigente positivo: sin fallback a cuota contratada/forecast ni ceros inventados', () => {
  for (const income of [0, -1, null, undefined, NaN, Infinity, '236.32']) {
    const input = fixture(); target(input).rawIncome = income;
    assert.throws(() => buildPlan(input), /AMOUNT|POSITIVE_CURRENT_INCOME/);
  }
  for (const extra of [{ active: false }, { active: null }, { incomePending: true }]) {
    const input = fixture(); Object.assign(target(input), extra);
    assert.throws(() => buildPlan(input), /CURRENT_INCOME_UNPROVEN/);
  }
  for (const amount of [NaN, Infinity, null, '61.72', 61.725, 1e20])
    assert.throws(() => buildPlan(fixture({ amount })), /AMOUNT|SOURCE_CENTS|UNSAFE_AMOUNT/);
});

test('mes distinto es no-op; mes inválido falla; no se extiende la declaración al año', () => {
  for (const period of ['2026-01', '2026-10', '2026-12', '2027-11']) {
    const input = { period, get clients(): never { throw new Error('No inspeccionar otro mes'); } };
    const plan = buildPlan(input); assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []);
    assert.match(plan.notes.join(' '), /NO_OP/);
  }
  for (const period of ['', '2026-1', '2026-13', '2026-11\n', ' 2026-11', '0000-11', null, 202611])
    assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan(null as any), /INVALID_MONTH/);
  blocked(buildPlan({ ...fixture(), mode: 'contratado' }), 'REQUIRES_REAL_REPORT');
});

test('zeroestimatednative: 5022 Telefónica y AUTO DE-CIX cero producen nuevo REAL 6172', () => {
  const input = fixture({ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'DE-CIX (peering)', amount: 0,
    directContract: null, directClient: null, allocation: undefined });
  input.products[0].sources = [source({ amount: 1073.59, directContract: null, directClient: null })];
  input.products.push({ product: 'Red propia', sources: [{ ...target(input).costSources[0] }] });
  Object.assign(target(input), { rawCost: 0, rawEstimatedCost: 0 });
  const plan = validPlan(input);
  assert.deepEqual(plan.pools[0].replaceContractEstimates, [replacement(target(input).costSources[0], 'Red propia')]);
  assert.equal(plan.pools[0].amountCents - target(input).estimatedCost * 100, 6172);
  assert.match(plan.notes.join('\n'), /budgetCents=0/);
  const noSource = fixture({ amount: 0 }); target(noSource).costSources = [];
  assert.deepEqual(validPlan(noSource).pools[0].replaceContractEstimates, []);
});

test('3 EST sources parciales XOC/DE-CIX/Telefónica: reemplazos exactos, preserva otros contratos y REAL', () => {
  const input = fixture();
  const shares = [
    source({ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'XOC (circuitos)', component: 'XOC', allocation: 'MB', amount: 6.59, directContract: null, directClient: null }),
    source({ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: 'DE-CIX (peering)', amount: -0.01, directContract: null, directClient: null }),
    source({ sourceId: 'SYNTHETIC_TEL_ID', amount: 10, directContract: null, directClient: null }),
  ];
  Object.assign(target(input), { cost: 0, estimatedCost: 16.58, costSources: shares.map(s => ({ ...s })) });
  input.products = [{ product: 'Telefónica', sources: [source({ ...shares[2], amount: 168.05 }),
    source({ source: 'factura:UNRELATED_REAL', status: 'REAL', amount: 2592.13 })] },
  { product: 'Red propia', sources: [source({ ...shares[0], amount: 737.78 }), source({ ...shares[1], amount: -5 }),
    source({ source: 'factura:NETWORK_REAL', provider: 'Cogent', status: 'REAL', amount: 750 })] }];
  input.clients[0].contracts[1].costSources = [source({ ...shares[2], amount: 158.05 })];
  input.clients.push({ clientCode: 'OTHER_CLIENT', contracts: [{ contractCode: '6000', clientCode: 'OTHER_CLIENT',
    product: 'Red propia', active: true, income: 50, costSources: [source({ ...shares[0], amount: 731.19 })] }] });
  const plan = validPlan(input), replacements = plan.pools[0].replaceContractEstimates!;
  assert.equal(replacements.length, 3);
  assert.deepEqual(replacements, [replacement(shares[1], 'Red propia'), replacement(shares[0], 'Red propia'), replacement(shares[2])]);
  assert.equal(plan.pools[0].amountCents, 6172); assert.notEqual(plan.pools[0].amountCents, 259213);
  assert.equal(plan.pools[0].amountCents - 1658, 4514);
  assert.ok(replacements.every(r => r.contractCode === '5022'));
  assert.match(plan.notes.join('\n'), /shareEUR=-0.01/);
});

test('cuota fraccional exacta con signo: no redondea ni consume un pool numérico mayor ajeno', () => {
  for (const sign of [1, -1]) {
    const input = fixture();
    Object.assign(target(input), { rawEstimatedCost: sign * 0.015, estimatedCost: sign * 0.02,
      costSources: [source({ amount: sign * 0.015 })] });
    input.products[0].sources[0].amount = sign * 10;
    input.products.push({ product: 'Otros', sources: [source({ source: 'estimacion:2026-11:LARGEST', amount: 99999 })] });
    const plan = validPlan(input);
    assert.deepEqual(plan.pools[0].replaceContractEstimates, [replacement(source())]);
    assert.match(plan.notes.join('\n'), new RegExp(`shareEUR=${sign < 0 ? '-' : ''}0\\.015`));
  }
});

test('unexpected REAL cost 5022: importe distinto, igual, oculto o compensado siempre bloquea', () => {
  for (const amount of [0.01, 61.72, 62, -1]) {
    const input = fixture(); target(input).cost = amount; blocked(buildPlan(input), 'UNEXPECTED_REAL_COST');
  }
  const contradictory = fixture(); Object.assign(target(contradictory), { rawCost: 0, cost: 1 });
  blocked(buildPlan(contradictory), 'UNEXPECTED_REAL_COST');
  const hidden = fixture(); target(hidden).costSources.push(source({ status: 'REAL', amount: 1 }));
  blocked(buildPlan(hidden), 'UNEXPECTED_REAL_COST');
  const offset = fixture(); target(offset).costSources.push(source({ status: 'REAL', amount: 1 }), source({ status: 'REAL', amount: -1 }));
  blocked(buildPlan(offset), 'UNEXPECTED_REAL_COST');
  const zeroReal = fixture(); target(zeroReal).costSources.push(source({ status: 'REAL', amount: 0 }));
  assert.equal(validPlan(zeroReal).pools[0].replaceContractEstimates!.length, 1);
});

test('sourceabsent/dupe/conflict: identidad exacta incluye sourceId y status EST en producto', () => {
  const absent = fixture(); absent.products[0].sources = []; blocked(buildPlan(absent), 'SOURCE_ABSENT');
  const dupe = fixture(); target(dupe).costSources.push(source({ amount: 0 })); blocked(buildPlan(dupe), 'DUPLICATE_CONTRACT');
  const realBudget = fixture(); realBudget.products[0].sources[0].status = 'REAL'; blocked(buildPlan(realBudget), 'METADATA_CONFLICT');
  for (const field of ['provider', 'source', 'sourceId']) {
    const input = fixture(); input.products[0].sources[0][field] = 'DIFFERENT'; blocked(buildPlan(input), 'SOURCE_ABSENT');
  }
  const ids = fixture({ sourceId: 'EXACT' }); ids.products[0].sources.push(source({ sourceId: 'OTHER', amount: 1000 }));
  assert.deepEqual(validPlan(ids).pools[0].replaceContractEstimates, [replacement(source({ sourceId: 'EXACT' }))]);
  for (const amount of [-61.72, 61.71, 0]) {
    const input = fixture(); input.products[0].sources[0].amount = amount; blocked(buildPlan(input), 'SIGNED_BUDGET');
  }
});

test('partialunknownfail: totales EST no cubiertos exactamente y totales ausentes bloquean', () => {
  for (const estimatedCost of [0, 61.71, 61.73, -61.72]) {
    const input = fixture(); target(input).estimatedCost = estimatedCost; blocked(buildPlan(input), 'TOTAL_MISMATCH');
  }
  const partial = fixture(); target(partial).costSources[0].amount = 30.86; blocked(buildPlan(partial), 'TOTAL_MISMATCH');
  const missing = fixture(); delete target(missing).estimatedCost; blocked(buildPlan(missing), 'TOTALS_UNPROVEN');
  const missingReal = fixture(); delete target(missingReal).cost; blocked(buildPlan(missingReal), 'TOTALS_UNPROVEN');
  const unknown = fixture(); target(unknown).costSources[0].status = 'UNKNOWN'; blocked(buildPlan(unknown), 'STATUS_UNPROVEN');
  const rawMismatch = fixture(); target(rawMismatch).rawEstimatedCost = 61.71; blocked(buildPlan(rawMismatch), 'TOTAL_MISMATCH');
});

test('no259213applied: presupuesto global aparcado no autoriza sustitución ni reparto entre clientes', () => {
  const input = fixture({ amount: 2592.13, directContract: null, directClient: null });
  Object.assign(target(input), { estimatedCost: 0, costSources: [] });
  input.clients[0].contracts[1].costSources.push(source({ amount: 2592.13 }));
  const plan = validPlan(input);
  assert.deepEqual(plan.pools[0].replaceContractEstimates, []); assert.equal(plan.pools[0].amountCents, 6172);
  assert.deepEqual(plan.pools[0].replaceSourceKeys, []); assert.match(plan.notes.join('\n'), /global aparcado/);
});

test('largest remainder: céntimo y empate por código determinista, sin mutar pesos', () => {
  const weights = freeze([{ contractCode: '3', income: 1 }, { contractCode: '1', income: 1 }, { contractCode: '2', income: 1 }]);
  assert.deepEqual(allocateTelefonica5022Cents(6172, weights), [
    { contractCode: '1', amountCents: 2058 }, { contractCode: '2', amountCents: 2057 }, { contractCode: '3', amountCents: 2057 },
  ]);
  assert.deepEqual(allocateTelefonica5022Cents(1, weights), [
    { contractCode: '1', amountCents: 1 }, { contractCode: '2', amountCents: 0 }, { contractCode: '3', amountCents: 0 },
  ]);
  assert.deepEqual(allocateTelefonica5022Cents(-1, weights), [
    { contractCode: '1', amountCents: -1 }, { contractCode: '2', amountCents: 0 }, { contractCode: '3', amountCents: 0 },
  ]);
});

test('largest remainder: positivos reales, decimales y negativos conservan cada céntimo', () => {
  const weights = [{ contractCode: '5022', income: 236.3223 }, { contractCode: '5025', income: 22.11 },
    { contractCode: '8', income: 0 }, { contractCode: '9', income: -0.01 }];
  for (const amount of [-6172, -1, 0, 1, 6172, 107359, Number.MAX_SAFE_INTEGER]) {
    const allocations = allocateTelefonica5022Cents(amount, weights);
    assert.equal(allocations.reduce((s, a) => s + BigInt(a.amountCents), BigInt(0)), BigInt(amount));
    assert.deepEqual(allocations.map(a => a.contractCode), ['5022', '5025']);
    assert.deepEqual(allocateTelefonica5022Cents(amount, [...weights].reverse()), allocations);
  }
  assert.deepEqual(allocateTelefonica5022Cents(3, [{ contractCode: '1', income: 1e-7 }, { contractCode: '2', income: 2e-7 }]),
    [{ contractCode: '1', amountCents: 1 }, { contractCode: '2', amountCents: 2 }]);
});

test('largest remainder: censo duplicado, montos inseguros y ausencia de peso positivo fallan', () => {
  for (const amount of [NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => allocateTelefonica5022Cents(amount, [{ contractCode: '1', income: 1 }]), /UNSAFE_AMOUNT/);
  assert.throws(() => allocateTelefonica5022Cents(1, []), /NO_POSITIVE_CURRENT_INCOME/);
  assert.throws(() => allocateTelefonica5022Cents(1, [{ contractCode: '1', income: -1 }]), /NO_POSITIVE_CURRENT_INCOME/);
  assert.throws(() => allocateTelefonica5022Cents(1, [{ contractCode: '1', income: 1 }, { contractCode: '1', income: 2 }]), /INVALID_CENSUS/);
});
