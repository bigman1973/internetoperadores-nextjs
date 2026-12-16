import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  IP_AIRE_CLASSIFICATION_POLICY,
  resolveIpAireClassification,
  type IpAireClassificationInput,
  type IpAireClassificationResolution,
  type IpAireNetworkComponent,
} from '../lib/rentabilidad/classification-ip-aire';

// SYNTHETIC policy fixtures. No financial before/after or receipt evidence.
const AUTHORIZED_CODES = [
  '2844', '3538', '4591', '4633', '4634', '4900', '4916',
  '2937', '3180', '4078', '4685', '4313', '5251', '5532',
  '4412', '5550', '3926', '4559', '4706', '899',
];
const COMPONENTS: IpAireNetworkComponent[] = ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'];
const resolve = (contractCode: string, month = '2026-11') =>
  resolveIpAireClassification({ contractCode, month });

function assertNoEffect(result: IpAireClassificationResolution): void {
  assert.equal(result.applies, false);
  assert.equal(Object.hasOwn(result, 'targetProduct'), false);
  assert.equal(Object.hasOwn(result, 'networkEligibility'), false);
  assert.equal(Object.hasOwn(result, 'costPolicy'), false);
  assert.deepEqual(result.excludedComponents, []);
  assert.deepEqual(result.labels, []);
}

function assertDeepFrozen(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    assert.equal(Object.isFrozen(value), true);
    for (const child of Object.values(value)) assertDeepFrozen(child);
  }
}

test('SYNTHETIC: registro cerrado de veinte códigos exactos, sin duplicados y con Tiresa 899', () => {
  assert.deepEqual(IP_AIRE_CLASSIFICATION_POLICY.contractCodes, AUTHORIZED_CODES);
  assert.equal(new Set(IP_AIRE_CLASSIFICATION_POLICY.contractCodes).size, 20);
  assert.equal(IP_AIRE_CLASSIFICATION_POLICY.matching, 'EXACT_CONTRACT_CODE');
  assert.equal(IP_AIRE_CLASSIFICATION_POLICY.globalTariffAlias, false);
  assert.equal(IP_AIRE_CLASSIFICATION_POLICY.scope.itemId, 2);
  assert.equal(IP_AIRE_CLASSIFICATION_POLICY.scope.kind, 'MONTHLY_ONLY');
  assert.equal(IP_AIRE_CLASSIFICATION_POLICY.scope.authorizedMonth, '2026-11');
  assert.equal(resolve('899').targetProduct, 'Aire Networks');
});

test('SYNTHETIC: cada autorizado resuelve Aire y queda fuera de TODOS los componentes de red', () => {
  for (const code of AUTHORIZED_CODES) {
    const result = resolve(code);
    assert.equal(result.applies, true, code);
    assert.equal(result.targetProduct, 'Aire Networks', code);
    assert.equal(result.reason, 'AUTHORIZED_EXACT_CONTRACT_CODE', code);
    assert.deepEqual(result.excludedComponents, COMPONENTS, code);
    assert.deepEqual(result.networkEligibility, {
      inOwnNetwork: false, templus: false, xoc: false, cogent: false, ripe: false,
    });
    assert.deepEqual(result.labels, ['IP fijas Aire', 'Reclasificación analítica autorizada']);
  }
});

test('SYNTHETIC: ningún otro código entero entre 0 y 6000 se reclasifica', () => {
  const expected = new Set(AUTHORIZED_CODES);
  for (let code = 0; code <= 6000; code += 1) {
    const result = resolve(String(code));
    if (expected.has(String(code))) assert.equal(result.applies, true);
    else {
      assertNoEffect(result);
      assert.equal(result.reason, 'CONTRACT_NOT_ALLOWLISTED');
    }
  }
});

test('SYNTHETIC: sin alias por formato, tarifa, cliente, nombre, precio ni ID interno', () => {
  for (const code of [
    '', ' ', '0899', '+899', '899.0', '899 ', ' 899', '899\n',
    '899\u0000', 'TIRESA', 'TIRESA, S.L.', '40', 'IP FIJA', 'IPFIJA',
    'Red propia', '13.29', '8990', '-899', '899/1', '999999999',
  ]) {
    assertNoEffect(resolve(code));
    assert.equal(resolve(code).reason, 'CONTRACT_NOT_ALLOWLISTED');
  }
  const unrelatedIp = Object.freeze({
    contractCode: '900', month: '2026-11', tariff: 'IP FIJA',
    product: 'Red propia', client: 'TIRESA, S.L.', clientCode: '40',
    income: 13.29, internalContractId: '899',
  });
  assertNoEffect(resolveIpAireClassification(unrelatedIp));
  const authorizedUnknownMetadata = Object.freeze({
    contractCode: '899', month: '2026-11', tariff: 'UNKNOWN', provider: null,
  });
  assert.equal(resolveIpAireClassification(authorizedUnknownMetadata).targetProduct, 'Aire Networks');
});

test('SYNTHETIC: ningún mes distinto de noviembre activa historia ni acumulado anual', () => {
  for (const year of ['2000', '2025', '2026', '2027', '2099']) {
    for (let month = 1; month <= 12; month += 1) {
      const period = `${year}-${String(month).padStart(2, '0')}`;
      for (const code of AUTHORIZED_CODES) {
        const result = resolve(code, period);
        if (period === '2026-11') assert.equal(result.applies, true);
        else {
          assertNoEffect(result);
          assert.equal(result.reason, 'OUTSIDE_AUTHORIZED_MONTH');
        }
      }
    }
  }
});

test('SYNTHETIC: meses inválidos y entradas desconocidas fallan cerrados sin fabricar registros', () => {
  for (const month of [
    '', '2026', '2026-1', '2026-00', '2026-13', '2026-11-01',
    ' 2026-11', '2026-11 ', '2026-11\n', '2026/11', '2100-11',
    '2026-01..2026-12', '*', '2026-annual',
  ]) {
    const result = resolve('899', month);
    assertNoEffect(result);
    assert.equal(result.reason, 'INVALID_MONTH');
  }
  const unknownInputs: unknown[] = [
    null, undefined, false, 899, [], {}, { month: '2026-11' },
    { contractCode: 899, month: '2026-11' },
    { contractCode: '899', month: 202611 },
    { contractCode: null, month: '2026-11' },
    { contractCode: '899', month: null },
    { codigoContratoIsp: '899', month: '2026-11' },
  ];
  for (const input of unknownInputs) {
    const result = resolveIpAireClassification(input as IpAireClassificationInput);
    assertNoEffect(result);
    assert.equal(result.reason, 'INVALID_INPUT');
  }
});

test('SYNTHETIC: cobertura pendiente sin coste proveedor y prohibidos reparto por ventas y enlace de precios', () => {
  for (const code of AUTHORIZED_CODES) {
    const result = resolve(code);
    assert.deepEqual(result.costPolicy, {
      preserveDocumentedSources: true,
      allowRevenueAllocation: false,
      allowTariffPriceLink: false,
      missingProviderCost: 'PENDING',
      missingProviderCostMargin: null,
    });
    for (const key of [
      'cost', 'rawCost', 'estimatedCost', 'income', 'rawIncome',
      'unitPrice', 'providerCost', 'invoiceId', 'financialEvidence',
      'marginPct', 'knownCost', 'validatedZero',
    ]) assert.equal(Object.hasOwn(result, key), false, key);
  }
});

test('SYNTHETIC: entradas y metadatos nativos inmutables, salida determinista y sin mutación compartida', () => {
  const input = Object.freeze({
    contractCode: '899', month: '2026-11', product: 'Red propia', provider: 'IO',
    billedIncome: Object.freeze({ normalized: Object.freeze({ productId: 'Red propia' }) }),
  });
  const beforeInput = JSON.stringify(input);
  const beforePolicy = JSON.stringify(IP_AIRE_CLASSIFICATION_POLICY);
  const active = resolveIpAireClassification(input);
  const inactive = resolve('900');
  assertDeepFrozen(IP_AIRE_CLASSIFICATION_POLICY);
  assertDeepFrozen(active);
  assertDeepFrozen(inactive);
  assert.equal(Reflect.set(active, 'targetProduct', 'Red propia'), false);
  assert.equal(Reflect.set(active.excludedComponents, '0', 'UNKNOWN'), false);
  assert.equal(Reflect.set(IP_AIRE_CLASSIFICATION_POLICY.contractCodes, '0', '900'), false);
  assert.equal(Reflect.set(active.costPolicy!, 'missingProviderCost', 'REAL'), false);
  assert.equal(Reflect.set(inactive.labels, '0', 'Aire'), false);
  assert.equal(JSON.stringify(input), beforeInput);
  assert.equal(JSON.stringify(IP_AIRE_CLASSIFICATION_POLICY), beforePolicy);
  assert.deepEqual(resolveIpAireClassification(input), active);
  assertNoEffect(resolve('900'));
});

test('SYNTHETIC: ejemplo estructural de filtrado mantiene las demás IP para cada componente', () => {
  const ownNetworkIp = Object.freeze({ contractCode: '900', month: '2026-11', tariff: 'IP FIJA' });
  const authorized = AUTHORIZED_CODES.map(contractCode =>
    Object.freeze({ contractCode, month: '2026-11', tariff: 'IP FIJA' }));
  const candidates = Object.freeze([...authorized, ownNetworkIp]);
  const before = JSON.stringify(candidates);
  for (const component of COMPONENTS) {
    const eligible = candidates.filter(candidate =>
      !resolveIpAireClassification(candidate).excludedComponents.includes(component));
    assert.deepEqual(eligible, [ownNetworkIp]);
  }
  assert.equal(JSON.stringify(candidates), before);
  assert.equal(candidates.length, 21);
  const otherMonth = candidates.map(candidate => ({ ...candidate, month: '2026-10' }));
  for (const component of COMPONENTS) {
    assert.equal(otherMonth.filter(candidate =>
      !resolveIpAireClassification(candidate).excludedComponents.includes(component)).length, 21);
  }
});

test('SYNTHETIC: módulo autónomo sin imports, IO, entorno, motor ni aritmética económica', () => {
  const source = readFileSync(new URL('../lib/rentabilidad/classification-ip-aire.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.doesNotMatch(source, /^\s*(?:import\s|export\s+.*?\sfrom\s)/m);
  assert.doesNotMatch(source, /\b(?:require|fetch|readFileSync|writeFileSync|execSync)\s*\(/);
  assert.doesNotMatch(source, /\b(?:process|globalThis|window|document)\s*\./);
  assert.doesNotMatch(source, /\b(?:prisma|reconciliation|allocateRedComponent|canonicalRedTariff)\s*\./);
  assert.doesNotMatch(source, /\b(?:income|rawIncome|unitPrice|costCents|annualCost|estimatedCost)\b/);
});
