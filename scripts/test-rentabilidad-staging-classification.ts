import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { stagingClassificationPolicies, projectStagingClassifications } from '../lib/rentabilidad/staging-classification';
import { CLASSIFICATION_ANUALES_POLICY } from '../lib/rentabilidad/classification-anuales';
import { RED_COMPONENTES_SCHEMA, type RedComponentesConfig } from '../lib/rentabilidad/red-componentes';
import { contractPresentation } from '../app/admin/rentabilidad/contract-selection';

const config: RedComponentesConfig = { schema: RED_COMPONENTES_SCHEMA, effectiveFrom: '2026-01', rows: [] };
const base = { period: '2026-11', mode: 'real', products: [], clients: [], monthly: [], controls: {} };

test('integración: una sola política por identidad exacta, sin aliases de producto/tarifa', () => {
  const rules = stagingClassificationPolicies(base);
  assert.equal(new Set(rules.map(r => r.contractCode)).size, rules.length);
  assert.equal(rules.filter(r => r.targetProduct === 'Aire Networks').length, 56);
  assert.equal(rules.filter(r => r.targetProduct === 'Telefónica').length, 1);
  assert.deepEqual(rules.filter(r => r.excludeFromMonth).map(r => r.contractCode), ['5398', '5399', '5354', '5457', '5429']);
  assert.equal(rules.find(r => r.contractCode === '4745'), undefined);
  assert.deepEqual(rules.find(r => r.contractCode === '4744')?.excludeComponents, ['TEMPLUS']);
  assert.equal(rules.find(r => r.contractCode === '1025')?.targetProduct, undefined);
});

test('integración: otros meses conservan el mismo objeto y no extrapolan noviembre', () => {
  for (const period of ['2026-01', '2026-10', '2026-12', '2027-01']) {
    const report = { ...base, period };
    assert.deepEqual(stagingClassificationPolicies(report), []);
    assert.equal(projectStagingClassifications(report, config), report);
  }
});

test('integración: cinco bajas con facturación positiva nunca desaparecen', () => {
  for (const contractCode of ['5398', '5399', '5354', '5457', '5429']) {
    assert.throws(() => stagingClassificationPolicies({ ...base, clients: [{ contracts: [{ contractCode, rawIncome: 1, income: 1 }] }] }), /BAJA_BILLED_CONFLICT/);
  }
});

test('integración: Sheetgo conserva original USD y contravalor de banco, sin vínculo', () => {
  const record = CLASSIFICATION_ANUALES_POLICY.records.find(r => r.contractCode === '2975')!;
  assert.equal(record.documentDeclaration?.originalCurrency, 'USD');
  assert.equal(record.documentDeclaration?.originalAmountCents, 47242);
  assert.equal(record.annualCost?.amountCents, 41404);
  assert.equal(record.bankDeclarations[0].amountCents, 41404);
  assert.equal(record.bankDeclarations[0].matchCreated, false);
  assert.equal(record.nativeDocumentObservations[0].date, '2026-07-13');
  assert.equal(record.bankDeclarations[0].operationDate, '2026-07-09');
});

test('presentación a cuenta: conserva dato nativo y muestra cero sólo si redondea a cero', () => {
  const row = { product: 'Red propia', income: 0, rawIncome: 0.0015, cost: 5.24, rawCost: 5.24, estimatedCost: 0, rawEstimatedCost: 0,
    margin: -5.24, marginPct: 100000, redCostBasis: 'ALLOCATED', accountIncomeDeclaration: { displayIncome: 0 }, accountCostBasis: { status: 'EXISTING_SOURCE_SUBTOTAL_NOT_PROOF_OF_PAYMENT' } };
  const original = JSON.stringify(row), result = contractPresentation(row, 'real');
  assert.equal(result.income, 0); assert.equal(result.displayedCost, 5.24); assert.equal(result.marginPct, null); assert.equal(result.noIncome, true);
  assert.equal(JSON.stringify(row), original);
  assert.equal(contractPresentation({ ...row, income: 10, rawIncome: 10 }, 'real').income, 10);
});

test('presentación familia: cero sin fuente documental sigue pendiente, nunca margen 100 %', () => {
  const result = contractPresentation({ product: 'Cablemóvil', income: 0, rawIncome: 0, cost: 0, rawCost: 0, estimatedCost: 0, margin: 0,
    accountIncomeDeclaration: { displayIncome: 0 }, accountCostBasis: { status: 'PENDING_NO_DOCUMENTARY_SOURCE' } }, 'real');
  assert.equal(result.displayedCost, null); assert.equal(result.marginPct, null); assert.equal(result.costBasis, 'PENDING');
});

test('wire: las preimágenes de clasificación se eliminan; la UI anual no hace nuevas sumas', () => {
  const compact = fs.readFileSync('lib/rentabilidad/runtime-presentation.ts', 'utf8');
  assert.match(compact, /'classificationProjectionBase'/);
  const ui = fs.readFileSync('app/admin/rentabilidad/AnnualRegistryPanel.tsx', 'utf8');
  assert.match(ui, /no se suma a los meses, productos ni bloques/);
  assert.doesNotMatch(ui, /\.reduce\(|\*\s*12|\*\s*28|\.push\(/);
  assert.match(ui, /472,42 USD/); assert.match(ui, /09\/07\/2026/);
});

test('wire anual: el censo de cliente deduplica el código de contrato entre productos', () => {
  const ui = fs.readFileSync('app/admin/rentabilidad/PublishedPeriodDetails.tsx', 'utf8');
  assert.match(ui, /contractCount: new Set\(contracts\.map\(k => k\.contractCode\)\)\.size/);
  assert.match(ui, /rowKey=\{row => `\$\{row\.product\}\/\$\{row\.contractCode\}`\}/);
});
