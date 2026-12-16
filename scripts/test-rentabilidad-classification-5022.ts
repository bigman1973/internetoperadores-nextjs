import assert from 'node:assert/strict';
import test from 'node:test';
import {
  POLICY_5022,
  resolveClassification5022,
} from '../lib/rentabilidad/classification-5022';
import type {
  Classification5022Component,
  Classification5022Decision,
  Classification5022Input,
} from '../lib/rentabilidad/classification-5022';

// FIXTURES_SINTETICOS_SOLO_TEST. No prueban importes antes/después ni cobertura
// financiera. Sin DB, ISP, HTTP, usuarios, sesiones, corpus privado o lecturas IO.
const SYNTHETIC_MATCH: Classification5022Input = Object.freeze({
  contractCode: '5022', month: '2026-11',
});

function assertNoChange(decision: Classification5022Decision): void {
  assert.notEqual(decision.status, 'APPLY');
  assert.equal('targetProduct' in decision, false);
  assert.deepEqual(decision.excludedComponents, []);
  assert.deepEqual(decision.labels, []);
  assert.equal(decision.scope, 'STAGING_ONLY_NO_PUBLICATION');
  assert.ok(decision.reason.length > 0);
}

function assertDeepFrozen(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    assert.equal(Object.isFrozen(value), true);
    for (const child of Object.values(value)) assertDeepFrozen(child);
  }
}

test('sintético: registro contiene sólo el código y el mes autorizados', () => {
  assert.equal(POLICY_5022.itemId, 3);
  assert.deepEqual(POLICY_5022.contractCodes, ['5022']);
  assert.deepEqual(POLICY_5022.authorizedMonths, ['2026-11']);
  assert.equal(POLICY_5022.client, 'Hotel Mont Romies');
  assert.equal(POLICY_5022.tariff, 'TRENCALOS');
  assert.equal(POLICY_5022.identityBasis, 'EXACT_ISP_CONTRACT_CODE');
  assert.equal(POLICY_5022.annualWindow, null);
});

test('sintético: 5022 noviembre resuelve exclusivamente Telefónica, nunca DECT/CU', () => {
  const decision = resolveClassification5022(SYNTHETIC_MATCH);
  assert.equal(decision.status, 'APPLY');
  assert.equal(decision.targetProduct, 'Telefónica');
  assert.equal(decision.ruleId, POLICY_5022.ruleId);
  assert.equal(decision.scope, 'STAGING_ONLY_NO_PUBLICATION');
  assert.equal(POLICY_5022.adjustmentKind, 'BETWEEN_ANALYTIC_PRODUCTS');
  assert.ok(decision.reason.includes('5022'));
  assert.ok(decision.reason.includes('Telefónica'));
  assert.ok(!decision.labels.some(label => /DECT|COMUNICACIONES_UNIFICADAS/.test(label)));
});

test('sintético: excluye los cuatro componentes completos, no sólo Templus', () => {
  const decision = resolveClassification5022(SYNTHETIC_MATCH);
  const allComponents: readonly Classification5022Component[] = ['COGENT', 'RIPE', 'TEMPLUS', 'XOC'];
  assert.deepEqual(POLICY_5022.excludedComponents, allComponents);
  assert.deepEqual(decision.excludedComponents, allComponents);
  assert.equal(new Set(decision.excludedComponents).size, 4);
});

test('sintético: no asigna coste Telefónica ni consume el coste/documentos conocidos', () => {
  assert.equal(POLICY_5022.documentarySources, 'PRESERVE_ORIGINAL');
  assert.equal(POLICY_5022.knownCost, 'KEEP_SEPARATE_UNTIL_EXACT_SOURCE_CONSUMPTION');
  assert.equal(POLICY_5022.telefonicaCost, 'DO_NOT_INFER_OR_SYNTHESIZE');
  assert.ok(resolveClassification5022(SYNTHETIC_MATCH).labels.includes(
    'COSTE_CONOCIDO_SEPARADO_HASTA_CONSUMO_EXACTO',
  ));
});

test('sintético: no modifica ISP, identidad, cuota ni aliases globales', () => {
  assert.equal(POLICY_5022.mutateISP, false);
  assert.equal(POLICY_5022.mutateIdentity, false);
  assert.equal(POLICY_5022.mutateContractedIncome, false);
  assert.equal(POLICY_5022.globalTariffAlias, false);
});

test('sintético: vecinos y el otro contrato del hotel 5025 quedan sin decisión', () => {
  for (const contractCode of ['5021', '5023', '5025', '2509', '2975', '4922']) {
    const decision = resolveClassification5022({ contractCode, month: '2026-11' });
    assert.equal(decision.status, 'NO_MATCH');
    assertNoChange(decision);
  }
});

test('sintético: censo artificial 0..6000 tiene un único miembro exacto', () => {
  const applied: string[] = [];
  for (let code = 0; code <= 6000; code += 1) {
    const contractCode = String(code);
    const decision = resolveClassification5022({ contractCode, month: '2026-11' });
    if (decision.status === 'APPLY') applied.push(contractCode);
    else assertNoChange(decision);
  }
  assert.deepEqual(applied, ['5022']);
});

test('sintético: no normaliza IDs ni usa nombre, tarifa, prefijo o alias', () => {
  for (const contractCode of [
    '', ' 5022', '5022 ', '05022', '5022.0', '+5022', '5022\n', '5022/1',
    'ISP:5022', '50220', '15022', 'Hotel Mont Romies', 'HOTEL MONT ROMIES, S.L.',
    'TRENCALOS', 'TRENCALOS 30', 'TRENCALOS30', 'TERMINAL IP DECT.', 'Telefónica',
    '５０２２', '5e3', '*', 'unknown',
  ]) {
    const decision = resolveClassification5022({ contractCode, month: '2026-11' });
    assert.equal(decision.status, 'NO_MATCH', contractCode);
    assertNoChange(decision);
  }
});

test('sintético: todos los meses de 2026 salvo noviembre son no-op', () => {
  for (let number = 1; number <= 12; number += 1) {
    const month = `2026-${String(number).padStart(2, '0')}`;
    const decision = resolveClassification5022({ contractCode: '5022', month });
    if (month === '2026-11') assert.equal(decision.status, 'APPLY');
    else {
      assert.equal(decision.status, 'OUTSIDE_AUTHORIZED_MONTH');
      assertNoChange(decision);
    }
  }
});

test('sintético: meses de otros años válidos no activan vigencia retroactiva o futura', () => {
  for (const month of ['0001-01', '2025-11', '2027-11', '2027-01', '9999-12']) {
    const decision = resolveClassification5022({ contractCode: '5022', month });
    assert.equal(decision.status, 'OUTSIDE_AUTHORIZED_MONTH', month);
    assertNoChange(decision);
  }
});

test('sintético: formatos y meses inválidos fallan cerrados', () => {
  for (const month of [
    '', '2026', '2026-1', '26-11', '2026-00', '2026-13', '0000-11', '10000-11',
    ' 2026-11', '2026-11 ', '2026-11\n', '2026-11\r', '2026-11-01', '2026/11',
    '2026-1e', '２０２６-１１', '2026–11', '-026-11', 'NaN', 'unknown',
  ]) {
    const decision = resolveClassification5022({ contractCode: '5022', month });
    assert.equal(decision.status, 'INVALID_MONTH', JSON.stringify(month));
    assertNoChange(decision);
  }
});

test('sintético: entradas desconocidas en runtime no se convierten en IDs/meses', () => {
  for (const month of [null, undefined, 202611, true, {}, ['2026-11']]) {
    const decision = resolveClassification5022({ contractCode: '5022', month } as unknown as Classification5022Input);
    assert.equal(decision.status, 'INVALID_MONTH');
    assertNoChange(decision);
  }
  for (const contractCode of [null, undefined, 5022, {}, ['5022']]) {
    const decision = resolveClassification5022({ contractCode, month: '2026-11' } as unknown as Classification5022Input);
    assert.equal(decision.status, 'NO_MATCH');
    assertNoChange(decision);
  }
  for (const input of [null, undefined, {}]) {
    assertNoChange(resolveClassification5022(input as unknown as Classification5022Input));
  }
});

test('sintético: ventana anual extra no autorizada se ignora, no activa enero', () => {
  const input = Object.freeze({
    contractCode: '5022', month: '2026-01',
    annualWindow: Object.freeze({ start: '2026-01', end: '2026-12' }),
  });
  const decision = resolveClassification5022(input);
  assert.equal(decision.status, 'OUTSIDE_AUTHORIZED_MONTH');
  assertNoChange(decision);
});

test('sintético: contrato ajeno TRENCALOS o DECT permanece fuera de la regla', () => {
  for (const tariff of ['TRENCALOS', 'TRENCALOS 30', 'TERMINAL IP DECT.']) {
    const input = Object.freeze({ ...SYNTHETIC_MATCH, contractCode: '5025', tariff, client: POLICY_5022.client });
    assertNoChange(resolveClassification5022(input));
  }
});

test('sintético: conserva campos desconocidos y referencias documentales sin leerlos', () => {
  const documentarySource = Object.freeze({ source: 'SYNTHETIC_SOURCE_ONLY', component: 'COGENT' });
  const input = Object.freeze({
    ...SYNTHETIC_MATCH,
    provider: 'SYNTHETIC_NATIVE_PROVIDER', product: 'Red propia',
    contractedIncome: null, knownCost: null, cost: null, contractedCost: null,
    costSources: Object.freeze([documentarySource]),
    billedIncome: Object.freeze({ normalized: Object.freeze({ productId: 'Red propia' }) }),
    businessBlocks: Object.freeze(['SYNTHETIC_UNCHANGED_BLOCK']),
  });
  const before = structuredClone(input);
  assert.equal(resolveClassification5022(input).targetProduct, 'Telefónica');
  assert.deepEqual(input, before);
  assert.equal(input.costSources[0], documentarySource);
  assert.equal(input.knownCost, null);
  assert.equal(input.contractedIncome, null);
  assert.equal(input.billedIncome.normalized.productId, 'Red propia');
});

test('sintético: el resolver no consulta propiedades financieras o de identidad adicionales', () => {
  const input = {
    ...SYNTHETIC_MATCH,
    get price(): never { throw new Error('No leer precio'); },
    get knownCost(): never { throw new Error('No leer coste'); },
    get provider(): never { throw new Error('No leer proveedor'); },
    get tariff(): never { throw new Error('No clasificar por tarifa'); },
    get clientName(): never { throw new Error('No clasificar por cliente'); },
    get billedIncome(): never { throw new Error('No consumir factura'); },
    get costSources(): never { throw new Error('No consumir fuentes'); },
  };
  assert.equal(resolveClassification5022(input).status, 'APPLY');
});

test('sintético: registro y resultados completos están congelados', () => {
  assertDeepFrozen(POLICY_5022);
  for (const input of [
    SYNTHETIC_MATCH,
    { contractCode: '5025', month: '2026-11' },
    { contractCode: '5022', month: '2026-10' },
    { contractCode: '5022', month: 'invalid' },
  ]) assertDeepFrozen(resolveClassification5022(input));
});

test('sintético: intentos de mutación no contaminan llamadas siguientes', () => {
  const before = structuredClone(POLICY_5022);
  const decision = resolveClassification5022(SYNTHETIC_MATCH);
  assert.throws(() => (POLICY_5022.contractCodes as unknown as string[]).push('5025'), TypeError);
  assert.throws(() => (decision.excludedComponents as string[]).pop(), TypeError);
  assert.throws(() => (decision.labels as string[]).push('SYNTHETIC_MUTATION'), TypeError);
  assert.equal(Reflect.set(decision, 'targetProduct', 'Comunicaciones unificadas'), false);
  assert.equal(Reflect.set(POLICY_5022, 'annualWindow', {}), false);
  assert.deepEqual(POLICY_5022, before);
  assert.deepEqual(resolveClassification5022(SYNTHETIC_MATCH), decision);
});

test('sintético: resultados deterministas, sin estado acumulado ni doble instrucción', () => {
  const first = resolveClassification5022(SYNTHETIC_MATCH);
  for (let iteration = 0; iteration < 20; iteration += 1) {
    assertNoChange(resolveClassification5022({ contractCode: '5025', month: '2026-11' }));
    assert.deepEqual(resolveClassification5022(SYNTHETIC_MATCH), first);
  }
  assert.equal(new Set(first.labels).size, first.labels.length);
});

test('sintético: salida estructural contiene sólo decisión, sin precios, enlaces ni totales', () => {
  const decision = resolveClassification5022(SYNTHETIC_MATCH);
  assert.deepEqual(Object.keys(decision).sort(), [
    'excludedComponents', 'labels', 'reason', 'ruleId', 'scope', 'status', 'targetProduct',
  ]);
  for (const key of [
    'income', 'cost', 'knownCost', 'estimatedCost', 'contractedCost', 'contractedIncome',
    'margin', 'price', 'amount', 'financialEvidence', 'invoice', 'sourceLocator',
    'url', 'link', 'summary', 'businessBlocks', 'annualTotals',
  ]) assert.equal(key in decision, false, key);
  assert.ok(!/https?:\/\//.test(JSON.stringify(decision)));
  assert.ok(!/https?:\/\//.test(JSON.stringify(POLICY_5022)));
});
