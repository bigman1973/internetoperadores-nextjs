import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateTelefonica5022Cents, buildPlan } from '../lib/rentabilidad/documentary-telefonica-5022';
import type { DocumentaryPlan } from '../lib/rentabilidad/documentary-telefonica-5022';

// FIXTURES SINTÉTICOS: no prueban existencia de factura ni vínculo de un pool real.
// Sin IO, DB, HTTP, credenciales, executor, proyección ni datos privados.
const MONTH = '2026-11';
const PROVIDER = 'Telefónica de España';
const DOCUMENT = 'declaracion:Victor:20261216:telefonica-5022:2026-11';
const KEY = 'estimacion:2026-11:synthetic:5022';
const source = (extra: Record<string, any> = {}) => ({
  source: KEY, provider: PROVIDER, amount: 61.72, status: 'ESTIMADO',
  directContract: '5022', directClient: '2509', allocation: 'REVENUE', ...extra,
});
function fixture(extraSource: Record<string, any> = {}): Record<string, any> {
  return { period: MONTH, mode: 'real', products: [{ product: 'Telefónica', sources: [source(extraSource)] }],
    clients: [{ clientCode: '2509', contracts: [
      { contractCode: '5022', clientCode: '2509', product: 'Telefónica', active: true,
        income: 236.32, rawIncome: 236.3223, contractedIncome: 999, costSources: [] },
      { contractCode: '5025', clientCode: '2509', product: 'Telefónica', active: true,
        income: 22.11, costSources: [] },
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

test('puro: declaración de 6172 céntimos reemplaza sólo la clave acotada; no inventa factura', () => {
  const input = freeze(fixture()), before = structuredClone(input);
  const plan = buildPlan(input);
  assert.deepEqual(input, before);
  assert.deepEqual(plan.pending, []);
  assert.equal(plan.id, 'telefonica-5022');
  assert.equal(plan.month, MONTH);
  assert.equal(plan.pools.length, 1);
  const pool = plan.pools[0];
  assert.equal(pool.amountCents, 6172);
  assert.equal(pool.status, 'REAL');
  assert.equal(pool.provider, PROVIDER);
  assert.equal(pool.source, DOCUMENT);
  assert.equal(pool.sourceMonth, MONTH);
  assert.deepEqual(pool.allocations, [{ contractCode: '5022', amountCents: 6172 }]);
  assert.deepEqual(pool.replaceSourceKeys, [KEY]);
  assert.equal('sourceId' in pool, false);
  assert.equal('invoiceNumber' in pool, false);
  assert.equal('replaceProviderOnContractCodes' in pool, false);
  assert.match(pool.description, /Declaración documentada de Víctor/);
  for (const term of ['973280500', '973500477', '30,86', 'RELACIÓN TOTAL_CONVERGENTES+LINEAS/CONSUMOS2026'])
    assert.ok(plan.notes.join('\n').includes(term));
  const snapshot = buildPlan(input);
  pool.allocations[0].amountCents = -1;
  pool.replaceSourceKeys.push('MUTATION_LOCAL');
  assert.deepEqual(buildPlan(input), snapshot);
  assert.deepEqual(input, before);
});

test('documentos: dos líneas exactas de 3086 sustituyen juntas, sin usar número como contrato', () => {
  const input = fixture();
  input.products[0].sources = ['973500477', '973280500'].map((line, i) => source({
    source: `estimacion:${MONTH}:synthetic:fibra:${i}`, amount: 30.86,
    directContract: null, directLineId: line,
  }));
  const plan = buildPlan(input);
  assert.deepEqual(plan.pending, []);
  assert.deepEqual(plan.pools[0].replaceSourceKeys, [
    `estimacion:${MONTH}:synthetic:fibra:0`, `estimacion:${MONTH}:synthetic:fibra:1`,
  ]);
  assert.deepEqual(plan.pools[0].allocations, [{ contractCode: '5022', amountCents: 6172 }]);
});

test('documentos: fuente REAL exacta se reemplaza, nunca se suma otra copia', () => {
  const key = 'factura:SYNTHETIC_ONLY:linea:0';
  const plan = buildPlan(fixture({ source: key, status: 'REAL', sourceDate: '2026-11-19', sourceId: 'SYNTHETIC_ONLY' }));
  assert.deepEqual(plan.pending, []);
  assert.deepEqual(plan.pools[0].replaceSourceKeys, [key]);
  assert.equal('sourceId' in plan.pools[0], false);
  assert.equal('invoiceNumber' in plan.pools[0], false);
});

test('declaración incluida en producto y 5022 produce no-op; conflicto bloquea', () => {
  const input = fixture();
  const included = { source: DOCUMENT, amount: 61.72, provider: PROVIDER, status: 'REAL' };
  input.products[0].sources = [{ ...included }];
  target(input).costSources = [{ ...included }];
  const before = structuredClone(input);
  const plan = buildPlan(freeze(input));
  assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []);
  assert.match(plan.notes.join(' '), /NO_OP/);
  assert.deepEqual(input, before);
  for (const variant of ['wrongAmount', 'missingContract', 'duplicate', 'elsewhere']) {
    const r = structuredClone(before);
    if (variant === 'wrongAmount') r.products[0].sources[0].amount = 61.71;
    if (variant === 'missingContract') target(r).costSources = [];
    if (variant === 'duplicate') r.products[0].sources.push({ ...included });
    if (variant === 'elsewhere') r.clients[0].contracts[1].costSources.push({ ...included });
    blocked(buildPlan(r), 'EXISTING_DECLARATION');
  }
  const misplaced = fixture();
  misplaced.products.push({ product: 'Otro', sources: [{ ...included }] });
  blocked(buildPlan(misplaced), 'EXISTING_DECLARATION');
  const otherContract = fixture();
  otherContract.clients[0].contracts[1].costSources.push({ ...included });
  blocked(buildPlan(otherContract), 'EXISTING_DECLARATION');
});

test('pool mayor sin alcance exacto queda pendiente con identidad concreta, sin partirlo', () => {
  const input = fixture({ source: 'estimacion:2026-11:telefonica de espana:referencia',
    amount: 175.1, directContract: null, directClient: null });
  const plan = buildPlan(input);
  blocked(plan, 'EXACT_SOURCE_SCOPE_UNPROVEN');
  assert.match(plan.notes.join('\n'), /amountCents=17510/);
  assert.match(plan.notes.join('\n'), /estimacion:2026-11:telefonica de espana:referencia/);
  assert.equal(plan.pools.some(p => p.replaceProviderOnContractCodes?.length), false);
});

test('no acepta la igualdad de importe sin vínculo exacto, ni nombre/tarifa/alias', () => {
  for (const directContract of [undefined, null, '5025', ' 5022', '5022 ', '05022', 5022, '*']) {
    const input = fixture({ directContract, directClient: null, description: 'Hotel Mont Romies TRENCALOS 973280500' });
    blocked(buildPlan(input));
  }
  for (const provider of ['Telefónica', 'Telefonica de Espana', 'Telefónica Móviles', 'Telefónica Soluciones', '*'])
    blocked(buildPlan(fixture({ provider })), 'EXACT_SOURCE_SCOPE_UNPROVEN');
});

test('fuentes parciales, duplicadas o ambiguas no se completan inventando saldo', () => {
  for (const amount of [0, 30.86, 61.71, 61.73, -61.72, 168.05]) blocked(buildPlan(fixture({ amount })));
  const input = fixture();
  input.products[0].sources.push(source());
  blocked(buildPlan(input));
  const lines = fixture();
  lines.products[0].sources = [source({ amount: 30.86, directLineId: '973280500' })];
  blocked(buildPlan(lines));
});

test('metadatos incompatibles, mes fuente ajeno y comodines bloquean sustitución', () => {
  for (const extra of [
    { source: 'AUTO_LAST_KNOWN_EXTERNAL' }, { source: '*' },
    { source: 'estimacion:2026-10:synthetic:5022' },
    { source: 'factura:SYNTHETIC:linea:0', sourceDate: '2026-10-19' },
    { source: 'estimacion:2026-11:*' }, { status: 'PENDIENTE' },
    { component: 'COGENT' }, { commonCost: true }, { operatorLineIdConflict: true },
    { allocation: 'MB' }, { directClient: 'OTHER' },
  ]) blocked(buildPlan(fixture(extra)));
});

test('no borra otras fuentes ni permite colisión por clave/proveedor/componente', () => {
  const input = fixture();
  input.products.push({ product: 'Red propia', sources: [{ source: KEY, provider: 'Other', amount: 1 }] });
  blocked(buildPlan(input), 'SOURCE_KEY_COLLISION');
  const collision = fixture();
  collision.clients[0].contracts[1].costSources = [{ source: KEY, provider: 'Other', amount: 1, status: 'ESTIMADO' }];
  blocked(buildPlan(collision), 'CONTRACT_SOURCE_COLLISION');
  const okay = fixture();
  okay.products[0].sources.push(source({ source: 'estimacion:2026-11:other', amount: -0.01, directContract: '5025' }));
  okay.clients[0].contracts[1].costSources.push({ source: KEY, provider: PROVIDER, amount: 0.5, status: 'ESTIMADO' });
  const before = structuredClone(okay), plan = buildPlan(okay);
  assert.deepEqual(plan.pending, []);
  assert.deepEqual(plan.pools[0].replaceSourceKeys, [KEY]);
  assert.deepEqual(okay, before);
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
  const native = fixture(); target(native).product = 'Red propia';
  blocked(buildPlan(native), 'CLASSIFICATION_5022');
  const duplicate = fixture(); duplicate.clients[0].contracts.push({ ...target(duplicate) });
  assert.throws(() => buildPlan(duplicate), /DUPLICATE_NESTED_CONTRACT/);
  const mirrors = fixture(); mirrors.contracts = [{ ...target(mirrors), income: 1 }];
  assert.throws(() => buildPlan(mirrors), /CONFLICTING_CENSUS/);
  const okayMirror = fixture(); okayMirror.contracts = [{ ...target(okayMirror) }];
  assert.deepEqual(buildPlan(okayMirror).pending, []);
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
    assert.throws(() => buildPlan(fixture({ amount })), /AMOUNT|SOURCE_CENTS/);
});

test('mes distinto es no-op; mes inválido falla; no se extiende la declaración al año', () => {
  for (const period of ['2026-01', '2026-10', '2026-12', '2027-11']) {
    const input = { period, get clients(): never { throw new Error('No inspeccionar otro mes'); } };
    const plan = buildPlan(input);
    assert.deepEqual(plan.pools, []); assert.deepEqual(plan.pending, []);
    assert.match(plan.notes.join(' '), /NO_OP/);
  }
  for (const period of ['', '2026-1', '2026-13', '2026-11\n', ' 2026-11', '0000-11', null, 202611])
    assert.throws(() => buildPlan({ period }), /INVALID_MONTH/);
  assert.throws(() => buildPlan(null as any), /INVALID_MONTH/);
  blocked(buildPlan({ ...fixture(), mode: 'contratado' }), 'REQUIRES_REAL_REPORT');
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
