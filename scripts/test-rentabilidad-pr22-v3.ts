import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NETWORK_COMPONENTS,
  allocateRedComponent,
  applyRedComponentesToReport,
  canonicalRedComponentesConfig,
  defaultRedComponentesConfig,
  effectiveRedComponentesConfig,
  redComponentesConfigSchema,
  redComponentesTariff,
  redProductForTariff,
  RED_PRODUCT_ADJUSTMENT_SCHEMA,
} from '../lib/rentabilidad/red-componentes';
import type {
  NetworkComponent,
  RedComponentCost,
  RedComponentesConfig,
  RedComponentesProjection,
  RedComponentesReference,
  RedComponentesRow,
} from '../lib/rentabilidad/red-componentes';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

// FIXTURE_FINANCIERO_SOLO_TEST: importes e identidades artificiales para assertions.
// No son datos observados ni un análisis de rentabilidad. Sin DB, usuarios, sesiones,
// HTTP, variables de entorno ni corpus privado. v3 existe SOLO en esta batería;
// no se modifica defaultRedComponentesConfig ni se guarda ninguna configuración.
const HISTORICAL_TARIFFS = [
  'APHOTSPOT', 'EXTENSIONIP', 'FIREWALLVIRTUALIZADO', 'INTERCONEXIONDEOPERADORXOC',
  'IPFIJA', 'MANTENIMIENTOSERVIDORDATA', 'PBX', 'PERDIU1', 'PERDIU2', 'PERDIU6',
  'PINGUIDEDICADA4', 'PLATAFORMATVONLINE', 'POOLIP24', 'ROUTERCONEXIONADOCONVPSCLOUD',
  'SERVICIOHOTSPOT', 'SERVICIOSIOBACKUP', 'SERVICIOSVARIOS', 'SERVICIOSVPNMACROLAN',
  'SERVIDORAPPBBDD', 'SERVIDORRDS', 'SERVIDORVIRTUAL', 'TERMINALIPDECT',
  'TRENCALOS12', 'TRENCALOS24', 'TRENCALOS30', 'TRENCALOS80',
  'VOLAHOTSPOTBASICO', 'VOLIBRI10', 'VOLIBRICOMUNITATS', 'WIFI4EU',
].sort();
const V3_ROWS: RedComponentesRow[] = [
  { tariff: 'VOLIBRI20', group: 'Acceso radio residencial', category: 'INTERNET',
    inOwnNetwork: true, review: false, templus: true, xoc: true, cogent: true, ripe: true,
    mb: 20, ips: 0, templusWeight: 1, xocCircuits: 1 },
  { tariff: 'POOLIP29', group: 'Direccionamiento IP', category: 'INTERNET',
    inOwnNetwork: true, review: false, templus: true, xoc: false, cogent: false, ripe: true,
    mb: null, ips: 8, templusWeight: 0.2, xocCircuits: null },
  { tariff: 'PACKHOSTINGBASICOCLIENTES', group: 'Servidores y hosting', category: 'HOSTING',
    inOwnNetwork: true, review: true, templus: true, xoc: false, cogent: false, ripe: false,
    mb: null, ips: null, templusWeight: 1, xocCircuits: null },
];
const NEW_LABELS = ['VOLIBRI 20', 'POOL IP /29', 'PACK HOSTING BASICO -CLIENTES-'];
function v2(): RedComponentesConfig {
  const original = defaultRedComponentesConfig();
  return canonicalRedComponentesConfig({ ...original, rows: original.rows.map(row =>
    row.tariff === 'INTERCONEXIONDEOPERADORXOC' ? { ...row, ips: 0 } : row) });
}
function v3(effectiveFrom = '2026-01'): RedComponentesConfig {
  const previous = v2();
  return canonicalRedComponentesConfig({ ...previous, effectiveFrom, rows: [...previous.rows, ...V3_ROWS] });
}
function references(): RedComponentesReference[] {
  return [defaultRedComponentesConfig(), v2(), v3()].map((config, index) =>
    ({ kind: 'network_components_config', version: index + 1, config }));
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const cents = (amount: number): number => Math.round(amount * 100);
const sumCents = (rows: Array<{ amount: number }>): number => rows.reduce((sum, row) => sum + cents(row.amount), 0);
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-8, `Paridad raw: ${a} / ${b}`);
const red = (report: Report): Row => report.products.find(row => row.product === 'Red propia')!;
const projection = (report: Report): RedComponentesProjection => red(report).redComponentes;
const contractByKey = (report: Report, key: string): Row => report.contracts.find((row: Row) => row.contractCode === key)!;
const cost = (provider: string, amount = 100.01): RedComponentCost =>
  ({ source: `FIXTURE_FINANCIERO_SOLO_TEST:${provider}`, sourceId: `fixture-${provider}`, provider, amount, status: 'REAL', payer: 'IO' });
function contract(key: string, tariff: string, extra: Row = {}): Row {
  return { key, contractCode: key, clientCode: 'fixture-only', clientName: 'Fixture financiero solo test',
    tariff, product: 'Red propia', active: true, startDate: '2026-01-01',
    income: 100, rawIncome: 100, incomeIT: 0, incomeOneOff: 0, incomeRecurring: 100,
    contractedIncome: 7, rawContractedIncome: 7, contractedIncomePending: false, forecastIncome: 8, rawForecastIncome: 8,
    cost: 0, rawCost: 0, estimatedCost: 0, rawEstimatedCost: 0, margin: 100,
    costSources: [], ...extra };
}
const POOL_CENTS: Record<NetworkComponent, number> = { TEMPLUS: 10001, XOC: 10003, COGENT: 20003, RIPE: 15015 };
function financialFixture(period = '2026-11'): Report {
  const sources = NETWORK_COMPONENTS.map(component => ({
    ...cost(component, POOL_CENTS[component] / 100), status: ['XOC', 'RIPE'].includes(component) ? 'ESTIMADO' : 'REAL',
    // Mes fuente/base histórico: no es el mes de actividad del contrato.
    sourceDate: '2026-01-31', historicalMonth: '2026-01', month: period,
  }));
  const legacy = cost('DE-CIX', 7.01);
  const rows = [
    contract('a', 'PERDIU 1', { cost: 7.01, rawCost: 7.01, margin: 92.99, costSources: [legacy] }),
    contract('b', 'TRENCALOS 12'),
    // Bajas actuales con ventanas históricas inclusivas: H ene–mar, P ene–sep, V feb–sep.
    contract('h', NEW_LABELS[2], { active: false, endDate: '2026-03-31' }),
    contract('p', NEW_LABELS[1], { active: false, endDate: '2026-09-30' }),
    contract('v', NEW_LABELS[0], { active: false, startDate: '2026-02-01', endDate: '2026-09-30', speedMbps: 9999 }),
    contract('i', 'INTERCONEXIÓN DE OPERADOR XOC'),
    ...[7.7567, 11.08, 12.19, 7.755, 11.08].map((rawIncome, index) => contract(`d${index}`, 'TERMINAL IP DECT.', {
      rawIncome, income: Math.round(rawIncome * 100) / 100, incomeRecurring: Math.round(rawIncome * 100) / 100,
      pendingCost: true, pending: true,
    })),
  ];
  const product: Row = { product: 'Red propia', contracts: rows.length, income: 649.86, rawIncome: 649.8617,
    incomeIT: 0, incomeOneOff: 0, incomeRecurring: 649.86,
    contractedIncome: 77, rawContractedIncome: 77, forecastIncome: 88, rawForecastIncome: 88,
    cost: 307.05, rawCost: 307.05, estimatedCost: 250.18, rawEstimatedCost: 250.18,
    unallocatedCost: 300.04, unallocatedEstimatedCost: 250.18, margin: 342.81, marginPct: null,
    sources: [...sources, legacy] };
  return { period, mode: 'real', contracts: rows, products: [product],
    clients: [{ clientCode: 'fixture-only', income: 649.86, rawIncome: 649.8617, cost: 7.01, rawCost: 7.01,
      estimatedCost: 0, rawEstimatedCost: 0, margin: 642.85, contracts: rows }],
    monthly: [{ month: '2025-12', products: [{ ...product }] }, { month: period, products: [{ ...product }] }],
    summary: { month: { income: 649.86, cost: 307.05 }, ytd: { income: 649.86 } },
    businessBlocks: { blocks: ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA'].map(id => ({ id, fixtureOnly: true })) },
    businessBlockMonthlyCosts: [{ fixtureOnly: true }], consolidated: { fixtureOnly: true }, personal: { fixtureOnly: true },
    nativeInstallationDocuments: [{ fixtureOnly: true }], invoiceSources: [{ fixtureOnly: true }],
    controls: { sourceHash: 'FIXTURE_FINANCIERO_SOLO_TEST' },
    comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [] };
}

// Expectativas independientes: reparto por mayor resto de los céntimos de arriba,
// escritas como enteros; no se usa el propio allocator para construir el esperado.
type ExpectedPools = Record<NetworkComponent, Record<string, number>>;
const EXPECTED: Record<string, ExpectedPools> = {
  january: {
    TEMPLUS: { a: 3126, b: 3125, h: 3125, p: 625 }, XOC: { a: 5002, b: 5001 },
    COGENT: { a: 1539, b: 18464 }, RIPE: { b: 1668, p: 13347 },
  },
  februaryMarch: {
    TEMPLUS: { a: 2381, b: 2381, h: 2381, p: 477, v: 2381 }, XOC: { a: 3335, b: 3334, v: 3334 },
    COGENT: { a: 606, b: 7274, v: 12123 }, RIPE: { b: 1668, p: 13347 },
  },
  aprilSeptember: {
    TEMPLUS: { a: 3126, b: 3125, p: 625, v: 3125 }, XOC: { a: 3335, b: 3334, v: 3334 },
    COGENT: { a: 606, b: 7274, v: 12123 }, RIPE: { b: 1668, p: 13347 },
  },
  octoberNovember: {
    TEMPLUS: { a: 5001, b: 5000 }, XOC: { a: 5002, b: 5001 },
    COGENT: { a: 1539, b: 18464 }, RIPE: { b: 15015 },
  },
};

for (const expected of V3_ROWS) {
  test(`v3 fila canónica exacta: ${expected.tariff}`, () => {
    const config = freeze(v3());
    const label = NEW_LABELS[V3_ROWS.indexOf(expected)];
    assert.deepEqual(redComponentesTariff(config, label), expected);
    assert.equal(config.rows.filter(row => row.tariff === expected.tariff).length, 1);
    assert.deepEqual(canonicalRedComponentesConfig({ ...config, rows: [...config.rows].reverse() }), config);
  });
}
test('v3 añade exactamente tres filas y conserva completas las 30 filas v2; defaults siguen históricos', () => {
  const original = freeze(defaultRedComponentesConfig()), previous = freeze(v2()), approved = freeze(v3());
  assert.equal(original.rows.length, 30); assert.equal(previous.rows.length, 30); assert.equal(approved.rows.length, 33);
  assert.deepEqual(previous.rows.map(row => row.tariff).sort(), HISTORICAL_TARIFFS);
  assert.deepEqual(approved.rows.filter(row => !V3_ROWS.some(added => added.tariff === row.tariff)), previous.rows);
  for (const row of original.rows) assert.deepEqual(redComponentesTariff(previous, row.tariff),
    row.tariff === 'INTERCONEXIONDEOPERADORXOC' ? { ...row, ips: 0 } : row);
  for (const tariff of ['SERVIDOR VIRTUAL', 'SERVIDOR RDS', 'RDS', 'SERVIDOR APP BBDD', 'APP BBDD']) {
    assert.equal(redComponentesTariff(approved, tariff)?.templusWeight, 5);
  }
  assert.equal(redComponentesTariff(approved, 'INTERCONEXIÓN DE OPERADOR XOC')?.ips, 0);
  assert.equal(redComponentesTariff(original, 'INTERCONEXIÓN DE OPERADOR XOC')?.ips, null);
  assert.deepEqual(defaultRedComponentesConfig(), original);
});
test('normalización exacta v3 no permite duplicados, columnas extra, fuzzy ni valores no finitos', () => {
  const config = v3();
  for (const tariff of [' volibri-20 ', 'POOL IP /29', 'PÁCK HOSTING BÁSICO -CLIENTES-']) {
    const existing = redComponentesTariff(config, tariff)!;
    assert.ok(existing);
    assert.equal(redComponentesConfigSchema.safeParse({ ...config, rows: [...config.rows, { ...existing, tariff }] }).success, false);
  }
  for (const tariff of ['VOLIBRI 200', 'POOL IP /290', 'PACK HOSTING BASICO -CLIENTES- PLUS']) assert.equal(redComponentesTariff(config, tariff), null);
  for (const change of [{ unknown: true }, { mb: NaN }, { ips: Infinity }, { xocCircuits: -1 }, { templusWeight: '1' }]) {
    assert.equal(redComponentesConfigSchema.safeParse({ ...config, rows: [{ ...V3_ROWS[0], ...change }] }).success, false);
  }
});
test('v0 sin referencias y v1/v2 no autorizan tarifas nuevas: todos los pools afectados siguen fail-closed', () => {
  const policies = [effectiveRedComponentesConfig([], '2026-01'), defaultRedComponentesConfig(), v2()];
  for (const policy of policies) for (const tariff of NEW_LABELS) {
    assert.equal(redComponentesTariff(policy, tariff), null);
    for (const component of NETWORK_COMPONENTS) {
      assert.deepEqual(allocateRedComponent(cost(component), [contract('b', 'TRENCALOS 12'), contract('unknown', tariff)], policy), []);
    }
  }
  const candidates = [contract('b', 'TRENCALOS 12'), contract('i', 'INTERCONEXIÓN DE OPERADOR XOC')];
  assert.deepEqual(allocateRedComponent(cost('RIPE'), candidates, defaultRedComponentesConfig()), []);
  assert.deepEqual(allocateRedComponent(cost('RIPE'), candidates, v2()), [{ key: 'b', amount: 100.01 }]);
});
test('antes de vigencia v3 se selecciona v2 desconocido; desde enero v3, sin cambiar el fallback', () => {
  const previous = v2(), approved = v3();
  const history = freeze([
    { kind: 'network_components_config', version: 2, config: { ...previous, effectiveFrom: '2025-01' } },
    { kind: 'network_components_config', version: 3, config: approved },
  ]);
  assert.equal(redComponentesTariff(effectiveRedComponentesConfig(history, '2025-12'), 'VOLIBRI 20'), null);
  assert.deepEqual(effectiveRedComponentesConfig(history, '2026-01'), approved);
  assert.throws(() => applyRedComponentesToReport(financialFixture('2025-12'), approved), /aún no vigente/);
  assert.equal(redComponentesTariff(effectiveRedComponentesConfig([history[1]], '2025-12'), 'VOLIBRI 20'), null);
});

for (let month = 1; month <= 11; month++) {
  const period = `2026-${String(month).padStart(2, '0')}`;
  test(`v3 ${period}: actividad H ene–mar/P ene–sep/V feb–sep, cuatro pools exactos y residual cero`, () => {
    const input = freeze(financialFixture(period)), before = JSON.stringify(input);
    const policy = effectiveRedComponentesConfig(freeze(references()), period);
    const actual = applyRedComponentesToReport(input, policy), p = projection(actual);
    const expected = EXPECTED[month === 1 ? 'january' : month <= 3 ? 'februaryMarch' : month <= 9 ? 'aprilSeptember' : 'octoberNovember'];
    assert.equal(p.sourceParts.length, 4);
    for (const component of NETWORK_COMPONENTS) {
      const part = p.sourceParts.find(row => row.component === component)!;
      const allocations = Object.fromEntries(part.allocations.map(row => [row.key, cents(row.amount)]));
      assert.deepEqual(allocations, expected[component], `${period} ${component}`);
      assert.equal(sumCents(part.allocations), POOL_CENTS[component]);
      assert.equal(cents(part.amount), POOL_CENTS[component]);
      assert.equal(cents(part.allocated), POOL_CENTS[component]);
      assert.equal(part.unallocated, 0);
      assert.equal(cents(part.amount) - cents(part.allocated) - cents(part.unallocated), 0);
      assert.equal(part.status, ['XOC', 'RIPE'].includes(component) ? 'ESTIMADO' : 'REAL');
      assert.equal(part.real, part.status === 'REAL' ? part.amount : 0);
      assert.equal(part.estimated, part.status === 'REAL' ? 0 : part.amount);
    }
    assert.equal(p.unallocatedReal, 0); assert.equal(p.unallocatedEstimated, 0);
    assert.equal(red(actual).unallocatedCost, 0); assert.equal(red(actual).unallocatedEstimatedCost, 0);
    assert.equal(cents(p.allocatedReal), 30004); assert.equal(cents(p.allocatedEstimated), 25018);
    assert.equal(cents(actual.contracts.reduce((sum: number, row: Row) => sum + row.cost, 0)), 30705);
    assert.equal(cents(actual.contracts.reduce((sum: number, row: Row) => sum + row.estimatedCost, 0)), 25018);
    assert.equal(cents(actual.clients[0].cost), 30705); assert.equal(cents(actual.clients[0].estimatedCost), 25018);
    assert.equal(red(actual).cost, red(input).cost); assert.equal(red(actual).estimatedCost, red(input).estimatedCost);
    for (const key of ['summary', 'businessBlocks', 'businessBlockMonthlyCosts', 'consolidated', 'personal', 'nativeInstallationDocuments', 'invoiceSources']) assert.strictEqual(actual[key], input[key]);
    assert.strictEqual(red(actual).sources, red(input).sources);
    assert.deepEqual(contractByKey(actual, 'a').costSources.filter((source: Row) => source.provider === 'DE-CIX'), contractByKey(input, 'a').costSources);
    for (const row of actual.contracts) assert.strictEqual(actual.clients[0].contracts.find((nested: Row) => nested.contractCode === row.contractCode), row);
    assert.deepEqual(applyRedComponentesToReport(actual, policy), actual);
    assert.equal(JSON.stringify(input), before);
  });
}
test('RIPE: interconexión=0, VOLIBRI20=0, POOL/29=8; ceros no bloquean ni reciben céntimos', () => {
  const config = freeze(v3());
  assert.equal(redComponentesTariff(config, 'INTERCONEXIONDEOPERADORXOC')?.ips, 0);
  assert.equal(redComponentesTariff(config, 'VOLIBRI 20')?.ips, 0);
  assert.equal(redComponentesTariff(config, 'POOL IP /29')?.ips, 8);
  const rows = [contract('ip', 'IP FIJA'), contract('p', NEW_LABELS[1]), contract('i', 'INTERCONEXIONDEOPERADORXOC'), contract('v', NEW_LABELS[0])];
  assert.deepEqual(allocateRedComponent(cost('RIPE', 150.15), rows, config), [{ key: 'ip', amount: 16.68 }, { key: 'p', amount: 133.47 }]);
  assert.deepEqual(allocateRedComponent(cost('RIPE', 150.15), rows.slice(2), config), []);
});
test('VOLIBRI20 usa Mb20 y XOC1 analítico por contrato, nunca velocidad observada ni ingreso', () => {
  const config = freeze(v3());
  const rows = [contract('b', 'TRENCALOS 12', { income: 999999, speedMbps: 1 }),
    contract('v', 'VOLIBRI 20', { income: 0, speedMbps: 9999 })];
  assert.equal(redComponentesTariff(config, 'VOLIBRI 20')?.mb, 20);
  assert.equal(redComponentesTariff(config, 'VOLIBRI 20')?.xocCircuits, 1);
  assert.deepEqual(allocateRedComponent(cost('Cogent', 32), rows, config), [{ key: 'b', amount: 12 }, { key: 'v', amount: 20 }]);
  assert.deepEqual(allocateRedComponent(cost('XOC', 2), rows, config), [{ key: 'b', amount: 1 }, { key: 'v', amount: 1 }]);
  const part = projection(applyRedComponentesToReport(freeze(financialFixture('2026-02')), config)).sourceParts.find(row => row.component === 'XOC')!;
  assert.equal(part.weightBasis, 'xocCircuits');
  assert.match(part.networkRule, /circuitos-analiticos-por-contrato-no-observados/);
});
test('hosting básico: solo Templus, HOSTING/REVISAR y Red propia intacta, sin trasladarlo a Cloud 101', () => {
  const config = freeze(v3()), input = financialFixture('2026-02');
  const cloud = { product: 'Cloud 101', income: 23, cost: 2, sources: [] };
  input.products.push(cloud);
  const actual = applyRedComponentesToReport(freeze(input), config), hosting = contractByKey(actual, 'h');
  const policy = redComponentesTariff(config, hosting.tariff)!;
  assert.equal(policy.review, true); assert.equal(policy.category, 'HOSTING'); assert.equal(policy.inOwnNetwork, true);
  assert.equal(hosting.product, 'Red propia'); assert.equal(redProductForTariff('Red propia', hosting.tariff), 'Red propia');
  assert.equal(hosting.productAdjustment, undefined);
  assert.deepEqual(hosting.costSources.map((source: Row) => source.component), ['TEMPLUS']);
  assert.equal(cents(hosting.cost), 2381); assert.equal(hosting.estimatedCost, 0);
  assert.strictEqual(actual.products.find(row => row.product === 'Cloud 101'), cloud);
  const noCloud = applyRedComponentesToReport(freeze(financialFixture('2026-02')), config);
  assert.equal(noCloud.products.some(row => row.product === 'Cloud 101'), false);
  // mb/ips/xoc=null son parámetros no aplicables: no bloquean otros componentes.
  const rows = [contract('b', 'TRENCALOS 12'), contract('h', NEW_LABELS[2]), contract('p', NEW_LABELS[1])];
  for (const component of ['XOC', 'COGENT'] as const) assert.deepEqual(allocateRedComponent(cost(component), rows, config), [{ key: 'b', amount: 100.01 }]);
});
test('DECT v3 conserva paridad raw/agregada, no usa cuotas, no entra en pools y es idempotente', () => {
  const input = freeze(financialFixture()), before = JSON.stringify(input), config = freeze(v3());
  const actual = applyRedComponentesToReport(input, config);
  const uc = actual.products.find(row => row.product === 'Comunicaciones unificadas')!;
  const adjustment = red(actual).productAdjustments.find((row: Row) => row.schema === RED_PRODUCT_ADJUSTMENT_SCHEMA);
  near(input.contracts.filter((row: Row) => row.contractCode.startsWith('d')).reduce((sum: number, row: Row) => sum + row.income, 0), 49.87);
  assert.equal(uc.income, 49.86); near(uc.rawIncome, 49.8617);
  assert.equal(red(actual).income, 600); near(red(actual).rawIncome, 600);
  assert.equal(adjustment.billedIncome, 49.86); near(adjustment.rawBilledIncome, 49.8617);
  assert.equal(adjustment.contractedIncome, 35); assert.equal(adjustment.forecastIncome, 40); assert.equal(adjustment.contracts, 5);
  assert.equal(uc.cost, null); assert.equal(uc.margin, null); assert.equal(uc.pendingCost, true);
  assert.equal(actual.products.reduce((sum, row) => sum + row.income, 0), red(input).income);
  near(actual.products.reduce((sum, row) => sum + row.rawIncome, 0), red(input).rawIncome);
  assert.equal(actual.controls.productAdjustments.length, 1);
  assert.deepEqual(adjustment.incomeDeltas.map((row: Row) => row.amount), [-49.86, 49.86]);
  assert.doesNotMatch(JSON.stringify(adjustment), /fixture-only|contractCode|clientName|costSources/);
  assert.ok(projection(actual).sourceParts.every(part => part.allocations.every(row => !row.key.startsWith('d'))));
  assert.deepEqual(applyRedComponentesToReport(actual, config), actual);
  // DTO público sin lista plana: mismos totales y un único ajuste de las listas anidadas.
  const nested = { ...input }; delete nested.contracts;
  const nestedActual = applyRedComponentesToReport(freeze(nested), config);
  assert.equal(nestedActual.contracts, undefined); assert.deepEqual(nestedActual.products, actual.products);
  assert.deepEqual(nestedActual.clients, actual.clients);
  assert.deepEqual(applyRedComponentesToReport(nestedActual, config), nestedActual);
  assert.equal(JSON.stringify(input), before);
});
test('mes base: period del DTO manda, no historicalMonth/sourceDate ni otro mes; DECT no reescribe meses vecinos', () => {
  const input = financialFixture('2026-11'); input.month = '2026-02';
  const original = freeze(input), actual = applyRedComponentesToReport(original, freeze(v3()));
  assert.deepEqual(Object.fromEntries(projection(actual).sourceParts.find(row => row.component === 'TEMPLUS')!.allocations.map(row => [row.key, cents(row.amount)])), EXPECTED.octoberNovember.TEMPLUS);
  for (const key of ['h', 'p', 'v']) assert.equal(contractByKey(actual, key).costSources.length, 0);
  assert.strictEqual(actual.monthly[0], original.monthly[0]);
  assert.equal(actual.monthly[0].products[0].income, 649.86);
  assert.equal(actual.monthly[1].products.find((row: Row) => row.product === 'Red propia').income, 600);
  assert.equal(actual.monthly[1].products.find((row: Row) => row.product === 'Comunicaciones unificadas').income, 49.86);
  assert.strictEqual(red(actual).sources, red(original).sources);
});
test('vigencia append-only en memoria: nuevo registro v3 gana desde enero sin reescribir v1/v2 ni aplicar futuros', () => {
  const previous = freeze(references().slice(0, 2)), before = JSON.stringify(previous);
  const approved = freeze(references()[2]), appended = freeze([...previous, approved]);
  for (const month of ['2026-01', '2026-09', '2026-11']) {
    assert.deepEqual(effectiveRedComponentesConfig(previous, month), v2());
    assert.deepEqual(effectiveRedComponentesConfig(appended, month), v3());
    assert.deepEqual(effectiveRedComponentesConfig([...appended].reverse(), month), v3());
  }
  const futureConfig = canonicalRedComponentesConfig({ ...v3('2027-01'), rows: v3().rows.map(row => row.tariff === 'VOLIBRI20' ? { ...row, mb: 40 } : row) });
  const future = { kind: 'network_components_config', version: 4, config: futureConfig };
  assert.deepEqual(effectiveRedComponentesConfig([...appended, future], '2026-11'), v3());
  assert.deepEqual(effectiveRedComponentesConfig([...appended, future], '2027-01'), futureConfig);
  const wrapped = appended.map(({ version, ...payload }) => ({ kind: 'reference', version, payload }));
  assert.deepEqual(effectiveRedComponentesConfig(wrapped, '2026-11'), v3());
  assert.strictEqual(appended[0], previous[0]); assert.strictEqual(appended[1], previous[1]);
  assert.equal(JSON.stringify(previous), before);
  assert.equal(redComponentesTariff(previous[0].config as RedComponentesConfig, 'INTERCONEXIONDEOPERADORXOC')?.ips, null);
  assert.equal(redComponentesTariff(previous[1].config as RedComponentesConfig, 'VOLIBRI 20'), null);
  assert.deepEqual(defaultRedComponentesConfig().rows.map(row => row.tariff).sort(), HISTORICAL_TARIFFS);
});
test('vigencia ambigua o política inválida falla cerrada; mayor fecha efectiva prima sobre número de versión', () => {
  const history = freeze(references());
  const sameVersionConflict = { kind: 'network_components_config', version: 3, config: { ...v3(), rows: v3().rows.map(row => row.tariff === 'VOLIBRI20' ? { ...row, mb: 40 } : row) } };
  assert.throws(() => effectiveRedComponentesConfig([...history, sameVersionConflict], '2026-11'), /contradictorias/);
  assert.throws(() => effectiveRedComponentesConfig([...history, { kind: 'network_components_config', version: 4, config: { ...v3('2027-01'), schema: 'INVALID' } }], '2026-11'));
  assert.throws(() => effectiveRedComponentesConfig(history, '2026-13'), /Mes inválido/);
  const later = { kind: 'network_components_config', version: 4, config: v3('2026-06') };
  const retrospective = { kind: 'network_components_config', version: 5, config: v3('2026-02') };
  assert.deepEqual(effectiveRedComponentesConfig([...history, later, retrospective], '2026-05'), retrospective.config);
  assert.deepEqual(effectiveRedComponentesConfig([...history, later, retrospective], '2026-06'), later.config);
});
test('céntimos, abonos y orden estable con las tres filas nuevas; tarifas todavía desconocidas no se adivinan', () => {
  const config = freeze(v3());
  const rows = freeze([contract('h', NEW_LABELS[2]), contract('p', NEW_LABELS[1]), contract('v', NEW_LABELS[0]), contract('b', 'TRENCALOS 12')]);
  for (const component of NETWORK_COMPONENTS) {
    for (const [amount, expectedCents] of [[0, 0], [0.01, 1], [1.005, 101], [100.01, 10001]] as const) {
      const positive = allocateRedComponent(cost(component, amount), rows, config);
      const negative = allocateRedComponent(cost(component, -amount), rows, config);
      assert.equal(sumCents(positive), expectedCents); assert.equal(sumCents(negative), expectedCents === 0 ? 0 : -expectedCents);
      assert.deepEqual(positive, allocateRedComponent(cost(component, amount), [...rows].reverse(), config));
      assert.deepEqual(negative, positive.map(row => ({ ...row, amount: row.amount === 0 ? 0 : -row.amount })));
    }
    assert.deepEqual(allocateRedComponent(cost(component), [...rows, contract('u', 'VOLIBRI 200')], config), []);
    assert.equal(sumCents(allocateRedComponent(cost(component), [...rows, contract('u', 'VOLIBRI 200', { active: false })], config)), 10001);
  }
});
