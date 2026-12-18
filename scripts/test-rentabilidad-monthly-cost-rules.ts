import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  MONTHLY_COST_MONTHS_2026, MonthlyCostRulesError, defineMonthlyCostRules, evaluateMonthlyCostMonth,
  type MonthlyCostRule, type MonthlyCostScope, type MonthlyCostDocument, type MonthlyCostMaterial,
  type MonthlyCostLine, type MonthlyCostInput, type CostServiceMonth2026,
} from '../lib/rentabilidad/monthly-cost-rules';

/** OFFLINE SYNTHETIC DATA ONLY; no real identities, IO acquisition or runtime imports.
 * From repo (one command, all twelve months + edge cases; no build/network/DB):
 * PATH=/home/ubuntu/.nvm/versions/node/v22.23.4/bin:$PATH node --import tsx --test scripts/test-rentabilidad-monthly-cost-rules.ts
 */
const scope: MonthlyCostScope = { provider: 'SYNTH-PROVIDER-A', source: 'SYNTH-CONTRACT-A', component: 'SYNTH-LICENCES', currency: 'EUR' };
function rule(overrides: Partial<MonthlyCostRule> = {}): MonthlyCostRule {
  return { ...scope, ruleId: 'SYNTH-RULE-A', version: 'v1', reference: 'SYNTH-CONTRACT-REFERENCE-v1',
    effectiveFrom: '2026-01', effectiveThrough: '2026-12', coveredLineIds: ['SYNTH-LINE-A'],
    contractAmountCents: 12345, assignment: { kind: 'CLIENTS', clientIds: ['SYNTH-CLIENT-A'] }, ...overrides };
}
function document(serviceMonth = '2026-01', overrides: Partial<MonthlyCostDocument> = {}): MonthlyCostDocument {
  return { ...scope, id: `SYNTH-SOURCE-${serviceMonth}`, documentId: `SYNTH-DOCUMENT-${serviceMonth}`,
    serviceMonth, status: 'VALIDADA', amountCents: 10001, ...overrides };
}
function material(serviceMonth = '2026-01', overrides: Partial<MonthlyCostMaterial> = {}): MonthlyCostMaterial {
  return { ...scope, id: `SYNTH-MATERIAL-${serviceMonth}`, serviceMonth, expectedDocumentsCovered: true,
    documents: [document(serviceMonth)], ...overrides };
}
function line(overrides: Partial<MonthlyCostLine> = {}): MonthlyCostLine {
  return { ...scope, lineId: 'SYNTH-LINE-A', serviceMonth: '2026-01', amountCents: 777, ...overrides };
}
function input(overrides: Partial<MonthlyCostInput> = {}): MonthlyCostInput {
  return { scope, serviceMonth: '2026-01', rules: [rule()], ...overrides };
}
const evaluate = (overrides: Partial<MonthlyCostInput> = {}) => evaluateMonthlyCostMonth(input(overrides));
const errorCode = (code: string) => (error: unknown) => error instanceof MonthlyCostRulesError && error.code === code;

for (const serviceMonth of MONTHLY_COST_MONTHS_2026) {
  test(`${serviceMonth}: misma API; falta factura estima y avisa, REAL sustituye sin duplicar`, () => {
    const previous = evaluate({ serviceMonth });
    assert.equal(previous.basis, 'ESTIMADO');
    assert.equal(previous.amountCents, '12345');
    assert.equal(previous.sourceKind, 'CONTRACT_RULE');
    assert.equal(previous.notice, `Falta factura: ${scope.provider} · ${serviceMonth}`);
    assert.equal(previous.action, 'ADJUNTAR_FACTURA');
    assert.equal(previous.selectedRule?.version, 'v1');
    assert.equal(previous.decemberOpen, serviceMonth === '2026-12');
    const actual = evaluate({ serviceMonth, materials: [material(serviceMonth)] });
    assert.equal(actual.basis, 'REAL');
    assert.equal(actual.amountCents, '10001'); // NOT 12345 + 10001
    assert.equal(actual.sourceKind, 'INVOICE');
    assert.equal(actual.sourceServiceMonth, serviceMonth);
    assert.deepEqual(actual.sourceIds, [`SYNTH-MATERIAL-${serviceMonth}`, `SYNTH-SOURCE-${serviceMonth}`]);
    assert.deepEqual(actual.documentIds, [`SYNTH-DOCUMENT-${serviceMonth}`]);
    assert.equal(actual.notice, null);
    assert.equal(actual.action, null);
    assert.equal(actual.decemberOpen, serviceMonth === '2026-12');
    assert.equal(previous.amountCents, '12345'); // no mutation of previous result
  });
}

test('límites de meses/rangos 2026 inclusivos y diciembre siempre abierto', () => {
  for (const serviceMonth of ['2025-12', '2027-01', '2026-00', '2026-13', '2026-1']) {
    assert.throws(() => evaluate({ serviceMonth: serviceMonth as CostServiceMonth2026 }), errorCode('OUTSIDE_2026'));
  }
  for (const effectiveFrom of ['2025-12', '2027-01']) {
    assert.throws(() => defineMonthlyCostRules([rule({ effectiveFrom: effectiveFrom as CostServiceMonth2026 })]), errorCode('INVALID_RULE'));
  }
  assert.throws(() => defineMonthlyCostRules([rule({ effectiveFrom: '2026-11', effectiveThrough: '2026-01' })]), errorCode('INVALID_RULE'));
  for (const serviceMonth of MONTHLY_COST_MONTHS_2026) {
    const result = evaluate({ serviceMonth, rules: [rule({ effectiveFrom: '2026-03', effectiveThrough: '2026-10' })] });
    assert.equal(result.error?.code ?? null, serviceMonth >= '2026-03' && serviceMonth <= '2026-10' ? null : 'NO_RULE');
  }
});

test('última cuota REAL válida anterior; nunca mes futuro ni ESTIMADO como cuota', () => {
  const materials = [
    material('2026-01', { documents: [document('2026-01', { amountCents: 111 })] }),
    material('2026-03', { documents: [document('2026-03', { amountCents: 333 })] }),
    material('2026-04', { documents: [document('2026-04', { status: 'ESTIMADO', amountCents: 444 })] }),
    material('2026-06', { documents: [document('2026-06', { amountCents: 666 })] }),
  ];
  for (const ordered of [materials, [...materials].reverse()]) {
    const r = evaluate({ serviceMonth: '2026-05', materials: ordered });
    assert.equal(r.basis, 'ESTIMADO'); assert.equal(r.amountCents, '333');
    assert.equal(r.sourceKind, 'LAST_VALID_INVOICE'); assert.equal(r.sourceServiceMonth, '2026-03');
    assert.deepEqual(r.documentIds, ['SYNTH-DOCUMENT-2026-03']);
  }
  assert.equal(evaluate({ serviceMonth: '2026-02', materials }).amountCents, '111');
});

test('noviembre no se trasplanta a enero–octubre ni se publica REAL en diciembre', () => {
  // Issue date deliberately conflicts: only explicit serviceMonth is meaningful.
  const issuedDecember = { ...material('2026-11'), invoiceDate: '2026-12-01' };
  for (const serviceMonth of MONTHLY_COST_MONTHS_2026) {
    const r = evaluate({ serviceMonth, materials: [issuedDecember] });
    assert.equal(r.basis, serviceMonth === '2026-11' ? 'REAL' : 'ESTIMADO');
    assert.equal(r.amountCents, serviceMonth < '2026-11' ? '12345' : '10001');
    assert.equal(r.sourceServiceMonth, serviceMonth < '2026-11' ? null : '2026-11');
  }
});

test('cuota anterior de 2025 puede estimar enero sin cambiar su periodo de origen', () => {
  const r = evaluate({ materials: [material('2025-12')] });
  assert.equal(r.basis, 'ESTIMADO'); assert.equal(r.amountCents, '10001');
  assert.equal(r.sourceServiceMonth, '2025-12');
});

for (const wrong of [
  { provider: 'SYNTH-PROVIDER-B' }, { source: 'SYNTH-CONTRACT-B' },
  { component: 'SYNTH-SUPPORT' }, { currency: 'USD' },
]) {
  test(`aislamiento exacto por ${Object.keys(wrong)[0]}: regla, factura y cuota anterior`, () => {
    const foreignMaterial = (serviceMonth: string) => material(serviceMonth, {
      ...wrong, documents: [document(serviceMonth, { ...wrong, amountCents: 99999 })],
    });
    const r = evaluate({ serviceMonth: '2026-02', materials: [foreignMaterial('2026-01'), foreignMaterial('2026-02')],
      lines: [line({ ...wrong, serviceMonth: '2026-02', lineId: 'SYNTH-FOREIGN-LINE' })] });
    assert.equal(r.amountCents, '12345'); assert.equal(r.sourceKind, 'CONTRACT_RULE');
    assert.deepEqual(r.pendingLineAmounts, []); assert.deepEqual(r.pendingDocumentAmounts, []);
    const noRule = evaluate({ rules: [rule(wrong)] });
    assert.equal(noRule.error?.code, 'NO_RULE'); assert.equal(noRule.amountCents, null);
  });
}

test('REAL necesita completitud explícita, identidad documental y cantidades conocidas', () => {
  const variants: Partial<MonthlyCostMaterial>[] = [
    { expectedDocumentsCovered: false }, { expectedDocumentsCovered: undefined }, { documents: [] },
    { documents: [document('2026-01', { documentId: null })] },
    { documents: [document('2026-01', { amountCents: null })] },
    { documents: [document('2026-02')] },
    { documents: [document('2026-01', { source: 'SYNTH-CONTRACT-B' })] },
    { documents: [document('2026-01', { currency: 'USD' })] },
  ];
  for (const variant of variants) {
    const r = evaluate({ materials: [material('2026-01', variant)] });
    assert.equal(r.basis, 'ESTIMADO'); assert.equal(r.amountCents, '12345');
    assert.equal(r.documentIds.length, 0); assert.equal(r.action, 'ADJUNTAR_FACTURA');
  }
});

test('split documental completo suma exacta; mezcla validado/pendiente no es REAL', () => {
  const documents = [document('2026-01', { amountCents: 701 }),
    document('2026-01', { id: 'SYNTH-SOURCE-SPLIT', documentId: 'SYNTH-DOCUMENT-SPLIT', amountCents: 302 })];
  const r = evaluate({ materials: [material('2026-01', { documents })] });
  assert.equal(r.basis, 'REAL'); assert.equal(r.amountCents, '1003'); assert.equal(r.documentIds.length, 2);
  const mixed = evaluate({ materials: [material('2026-01', { documents: [documents[0], { ...documents[1], status: 'PENDIENTE' }] })] });
  assert.equal(mixed.basis, 'ESTIMADO'); assert.equal(mixed.amountCents, '12345');
  assert.deepEqual(mixed.pendingDocumentAmounts.map(d => d.amountCents), ['701', '302']);
});

test('split entre componente/fuente/proveedor/mes distintos nunca financia el ámbito', () => {
  for (const wrong of [{ component: 'SYNTH-SUPPORT' }, { source: 'SYNTH-CONTRACT-B' },
    { provider: 'SYNTH-PROVIDER-B' }, { serviceMonth: '2026-02' }, { currency: 'USD' }]) {
    const mixed = material('2026-01', { documents: [document(), document('2026-01', {
      id: 'SYNTH-OTHER-SOURCE', documentId: 'SYNTH-OTHER-DOCUMENT', amountCents: 99, ...wrong,
    })] });
    assert.equal(evaluate({ materials: [mixed] }).basis, 'ESTIMADO');
  }
});

for (const status of ['ANULADA', 'RECHAZADA', 'PENDIENTE', 'ESTIMADO'] as const) {
  test(`${status}: no es REAL ni última cuota real`, () => {
    const invalid = material('2026-01', { documents: [document('2026-01', { status, amountCents: 88888 })] });
    assert.equal(evaluate({ materials: [invalid] }).amountCents, '12345');
    const next = evaluate({ serviceMonth: '2026-02', materials: [invalid] });
    assert.equal(next.sourceKind, 'CONTRACT_RULE'); assert.equal(next.basis, 'ESTIMADO');
  });
}

test('crédito conserva el signo; cero REAL es conocido, no ausencia de dato', () => {
  for (const amountCents of [-765, '-900719925474099312345', 0, '0']) {
    const r = evaluate({ materials: [material('2026-01', { documents: [document('2026-01', { amountCents })] })] });
    assert.equal(r.basis, 'REAL'); assert.equal(r.amountCents, String(amountCents));
  }
  const mixed = evaluate({ materials: [material('2026-01', { documents: [document('2026-01', { amountCents: 500 }),
    document('2026-01', { id: 'SYNTH-CREDIT', documentId: 'SYNTH-CREDIT-DOCUMENT', amountCents: -101 })] })] });
  assert.equal(mixed.amountCents, '399');
  const priorCredit = evaluate({ serviceMonth: '2026-02', materials: [material('2026-01', { documents: [document('2026-01', { amountCents: -10 })] })] });
  assert.equal(priorCredit.basis, 'ESTIMADO'); assert.equal(priorCredit.amountCents, '-10');
});

test('SIN_DATO es null, contrato cero y cuota cero son estimaciones conocidas', () => {
  const r = evaluate({ rules: [rule({ contractAmountCents: null })], lines: [line({ amountCents: null })] });
  assert.equal(r.basis, 'SIN_DATO'); assert.equal(r.amountCents, null);
  assert.equal(r.pendingLineAmounts[0].amountCents, null);
  assert.equal(evaluate({ rules: [rule({ contractAmountCents: 0 })] }).amountCents, '0');
  const prior = evaluate({ serviceMonth: '2026-02', materials: [material('2026-01', { documents: [document('2026-01', { amountCents: 0 })] })] });
  assert.equal(prior.sourceKind, 'LAST_VALID_INVOICE'); assert.equal(prior.amountCents, '0');
});

test('líneas de billing no fabrican documentos ni completitud aunque sus cantidades sean conocidas', () => {
  const r = evaluate({ rules: [rule({ contractAmountCents: null })], lines: [line()] });
  assert.equal(r.basis, 'SIN_DATO'); assert.equal(r.amountCents, null);
  assert.deepEqual(r.sourceIds, []); assert.deepEqual(r.documentIds, []);
  assert.equal(r.pendingLineAmounts[0].amountCents, '777');
  assert.equal(r.pendingLineAmounts[0].reason, 'DOCUMENTS_PENDING');
});

test('línea nueva conserva coste y aviso exacto; jamás autocliente/Estructura', () => {
  for (const known of [null, 0, 551, '-23', '900719925474099312345']) {
    const r = evaluate({ lines: [line({ lineId: 'SYNTH-NEW-LINE', amountCents: known })] });
    assert.deepEqual(r.pendingLineAmounts, [{ lineId: 'SYNTH-NEW-LINE', amountCents: known === null ? null : String(known),
      reason: 'NEW_LINE', notice: 'Nueva línea: revisar asignación', assignment: null }]);
    assert.deepEqual(r.lineAssignments, []);
    assert.ok(r.notices.includes('Nueva línea: revisar asignación'));
    assert.equal(r.amountCents, '12345'); // known pending line is not added a second time
  }
  const withReal = evaluate({ materials: [material()], lines: [line({ lineId: 'SYNTH-NEW-LINE', amountCents: 123 })] });
  assert.equal(withReal.basis, 'REAL'); assert.equal(withReal.pendingLineAmounts[0].amountCents, '123');
  assert.deepEqual(withReal.lineAssignments, []);
});

test('sin regla el coste de línea conocido sigue pendiente, no se atribuye', () => {
  const r = evaluate({ rules: [], lines: [line()], materials: [material()] });
  assert.equal(r.error?.code, 'NO_RULE'); assert.equal(r.selectedRule, null);
  assert.equal(r.basis, 'SIN_DATO'); assert.equal(r.amountCents, null);
  assert.equal(r.pendingLineAmounts[0].amountCents, '777');
  assert.equal(r.pendingLineAmounts[0].notice, 'Nueva línea: revisar asignación');
  assert.deepEqual(r.lineAssignments, []);
});

test('Estructura LFGD sólo explícita sin cliente, y nunca para nueva identidad', () => {
  const structureRule = rule({ assignment: { kind: 'STRUCTURE_LFGD', explicitNoClient: true } });
  const r = evaluate({ rules: [structureRule], lines: [line(), line({ lineId: 'SYNTH-NEW-LINE', amountCents: 88 })] });
  assert.deepEqual(r.lineAssignments, [{ lineId: 'SYNTH-LINE-A', assignment: { kind: 'STRUCTURE_LFGD', explicitNoClient: true } }]);
  assert.equal(r.pendingLineAmounts[1].assignment, null);
  const unresolved = evaluate({ rules: [rule({ assignment: undefined })], lines: [line()] });
  assert.equal(unresolved.pendingLineAmounts[0].reason, 'ASSIGNMENT_PENDING');
  assert.equal(unresolved.pendingLineAmounts[0].amountCents, '777');
  assert.deepEqual(unresolved.lineAssignments, []);
  assert.throws(() => defineMonthlyCostRules([rule({ assignment: { kind: 'STRUCTURE_LFGD', explicitNoClient: false } as never })]), errorCode('INVALID_ASSIGNMENT'));
  assert.throws(() => defineMonthlyCostRules([rule({ assignment: { kind: 'STRUCTURE_LFGD', explicitNoClient: true, clientIds: ['SYNTH-CLIENT-A'] } as never })]), errorCode('INVALID_ASSIGNMENT'));
});

test('clientes compartidos son conjunto explícito; no se inventa reparto financiero', () => {
  const r = evaluate({ rules: [rule({ assignment: { kind: 'CLIENTS', clientIds: ['SYNTH-CLIENT-A', 'SYNTH-CLIENT-B'] } })], lines: [line()] });
  assert.deepEqual(r.lineAssignments[0].assignment, { kind: 'CLIENTS', clientIds: ['SYNTH-CLIENT-A', 'SYNTH-CLIENT-B'] });
  assert.equal('allocations' in r, false);
  assert.throws(() => defineMonthlyCostRules([rule({ assignment: { kind: 'CLIENTS', clientIds: [] } })]), errorCode('INVALID_ASSIGNMENT'));
});

test('versiones efectivas se eligen por mes inclusivo sin last-wins', () => {
  const v1 = rule({ effectiveThrough: '2026-06' });
  const v2 = rule({ version: 'v2', reference: 'SYNTH-CONTRACT-REFERENCE-v2', effectiveFrom: '2026-07', contractAmountCents: 23456 });
  for (const rules of [[v1, v2], [v2, v1]]) {
    for (const serviceMonth of MONTHLY_COST_MONTHS_2026) {
      const r = evaluate({ serviceMonth, rules });
      assert.equal(r.error, null); assert.equal(r.selectedRule?.version, serviceMonth <= '2026-06' ? 'v1' : 'v2');
      assert.equal(r.amountCents, serviceMonth <= '2026-06' ? '12345' : '23456');
    }
  }
  for (const rules of [[rule(), v2], [v2, rule()]]) {
    const r = evaluate({ serviceMonth: '2026-07', rules, materials: [material('2026-07')], lines: [line({ serviceMonth: '2026-07' })] });
    assert.equal(r.error?.code, 'AMBIGUOUS_RULE'); assert.equal(r.selectedRule, null);
    assert.equal(r.amountCents, null); assert.equal(r.basis, 'SIN_DATO');
    assert.deepEqual(r.error?.candidates, ['SYNTH-RULE-A@v1', 'SYNTH-RULE-A@v2']);
    assert.deepEqual(r.lineAssignments, []);
  }
  assert.throws(() => defineMonthlyCostRules([rule(), rule({ contractAmountCents: 42 })]), errorCode('DUPLICATE_RULE_VERSION'));
});

test('regla selecciona origen por proveedor y mes; nunca hereda cuota de fuente anterior', () => {
  const queryScope = { provider: scope.provider, component: scope.component, currency: scope.currency };
  const first = rule({ effectiveThrough: '2026-06' });
  const second = rule({ version: 'v2', source: 'SYNTH-CONTRACT-B', effectiveFrom: '2026-07',
    contractAmountCents: 20002, reference: 'SYNTH-CONTRACT-REFERENCE-v2' });
  const prior = material('2026-06');
  for (const rules of [[first, second], [second, first]]) {
    for (const serviceMonth of MONTHLY_COST_MONTHS_2026) {
      const r = evaluate({ serviceMonth, scope: queryScope, rules, materials: [prior] });
      assert.equal(r.error, null);
      assert.equal(r.scope.source, serviceMonth <= '2026-06' ? scope.source : 'SYNTH-CONTRACT-B');
      assert.equal(r.amountCents, serviceMonth < '2026-06' ? '12345' : serviceMonth === '2026-06' ? '10001' : '20002');
      assert.equal(r.sourceKind, serviceMonth === '2026-06' ? 'INVOICE' : 'CONTRACT_RULE');
    }
  }
  const overlapping = evaluate({ scope: queryScope, serviceMonth: '2026-07', rules: [rule(), second] });
  assert.equal(overlapping.error?.code, 'AMBIGUOUS_RULE');
  assert.equal(overlapping.selectedRule, null); assert.equal(overlapping.amountCents, null);
});

test('REAL actual reemplaza la estimación de última cuota; incompletos nunca ascienden', () => {
  const prior = material('2026-01', { documents: [document('2026-01', { amountCents: 100 })] });
  const incomplete = material('2026-02', { expectedDocumentsCovered: false,
    documents: [document('2026-02', { amountCents: 900 })] });
  const estimated = evaluate({ serviceMonth: '2026-02', materials: [prior, incomplete] });
  assert.equal(estimated.basis, 'ESTIMADO'); assert.equal(estimated.amountCents, '100');
  assert.equal(estimated.pendingDocumentAmounts[0].amountCents, '900');
  const actual = evaluate({ serviceMonth: '2026-02', materials: [prior, { ...incomplete, expectedDocumentsCovered: true }] });
  assert.equal(actual.basis, 'REAL'); assert.equal(actual.amountCents, '900');
  assert.deepEqual(actual.pendingDocumentAmounts, []);
  const march = evaluate({ serviceMonth: '2026-03', materials: [prior, incomplete] });
  assert.equal(march.sourceServiceMonth, '2026-01'); assert.equal(march.amountCents, '100');
  const marchComplete = evaluate({ serviceMonth: '2026-03', materials: [prior, { ...incomplete, expectedDocumentsCovered: true }] });
  assert.equal(marchComplete.sourceServiceMonth, '2026-02'); assert.equal(marchComplete.amountCents, '900');
});

test('material mensual ambiguo no elige último ni suma duplicados', () => {
  const first = material(), second = material('2026-01', { id: 'SYNTH-OTHER-MATERIAL',
    documents: [document('2026-01', { id: 'SYNTH-OTHER-SOURCE', documentId: 'SYNTH-OTHER-DOCUMENT' })] });
  for (const materials of [[first, second], [second, first]]) {
    for (const serviceMonth of ['2026-01', '2026-02'] as const) {
      const r = evaluate({ materials, serviceMonth });
      assert.equal(r.error?.code, 'AMBIGUOUS_MATERIAL');
      assert.equal(r.basis, 'SIN_DATO'); assert.equal(r.amountCents, null);
      assert.equal(r.selectedRule?.version, 'v1');
    }
  }
});

test('duplicado documental/identidad de línea se rechaza sin duplicar importes', () => {
  assert.throws(() => evaluate({ materials: [material('2026-01', { documents: [document(), document()] })] }), errorCode('DUPLICATE_DOCUMENT'));
  assert.throws(() => evaluate({ materials: [material('2026-01', { documents: [document(), document('2026-01', { id: 'SYNTH-OTHER-SOURCE' })] })] }), errorCode('DUPLICATE_DOCUMENT'));
  assert.throws(() => evaluate({ lines: [line(), line()] }), errorCode('DUPLICATE_LINE'));
});

test('céntimos: string arbitrariamente grande y suma exacta, sin floats ni redondeos', () => {
  const huge = '90071992547409931234567890';
  const r = evaluate({ materials: [material('2026-01', { documents: [document('2026-01', { amountCents: huge }),
    document('2026-01', { id: 'SYNTH-ONE', documentId: 'SYNTH-ONE-DOCUMENT', amountCents: 1 })] })] });
  assert.equal(r.amountCents, '90071992547409931234567891');
  assert.equal(evaluate({ rules: [rule({ contractAmountCents: Number.MAX_SAFE_INTEGER })] }).amountCents, String(Number.MAX_SAFE_INTEGER));
  for (const invalid of [1.01, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '1.01', '1e3', '+3', '01', '', undefined] as never[]) {
    assert.throws(() => evaluate({ rules: [rule({ contractAmountCents: invalid })] }), errorCode('INVALID_INTEGER_CENTS'));
    assert.throws(() => evaluate({ materials: [material('2026-01', { documents: [document('2026-01', { amountCents: invalid })] })] }), errorCode('INVALID_INTEGER_CENTS'));
    assert.throws(() => evaluate({ lines: [line({ amountCents: invalid })] }), errorCode('INVALID_INTEGER_CENTS'));
  }
});

test('reglas/resultados detached y frozen: ninguna mutación por referencias compartidas', () => {
  const mutable = rule() as { -readonly [K in keyof MonthlyCostRule]: MonthlyCostRule[K] };
  const sourceRules = [mutable];
  const frozen = defineMonthlyCostRules(sourceRules);
  const before = evaluate({ rules: frozen, lines: [line()] });
  mutable.version = 'tampered'; mutable.contractAmountCents = 1;
  (mutable.coveredLineIds as string[]).push('SYNTH-INJECTED-LINE');
  (mutable.assignment as { kind: 'CLIENTS'; clientIds: string[] }).clientIds.push('SYNTH-INJECTED-CLIENT');
  sourceRules.push(rule({ version: 'v3' }));
  assert.equal(frozen.length, 1); assert.equal(frozen[0].version, 'v1');
  assert.equal(before.selectedRule?.version, 'v1'); assert.equal(before.amountCents, '12345');
  assert.deepEqual(before.selectedRule?.coveredLineIds, ['SYNTH-LINE-A']);
  assert.ok(Object.isFrozen(frozen)); assert.ok(Object.isFrozen(frozen[0]));
  assert.ok(Object.isFrozen(frozen[0].assignment)); assert.ok(Object.isFrozen(before));
  assert.ok(Object.isFrozen(before.selectedRule?.coveredLineIds));
  assert.ok(Object.isFrozen(before.pendingLineAmounts));
  assert.notEqual(before.selectedRule, frozen[0]);
  assert.deepEqual(evaluate({ rules: frozen, lines: [line()] }), before);
});

test('getters no se ejecutan; DTOs cíclicos o instancias no se admiten', () => {
  let reads = 0;
  const accessorRule = Object.defineProperty(rule(), 'version', { get() { reads++; return 'v1'; }, enumerable: true });
  assert.throws(() => defineMonthlyCostRules([accessorRule]), errorCode('PLAIN_DATA_REQUIRED'));
  const accessorDoc = Object.defineProperty(document(), 'amountCents', { get() { reads++; return 10001; }, enumerable: true });
  assert.throws(() => evaluate({ materials: [material('2026-01', { documents: [accessorDoc] })] }), errorCode('PLAIN_DATA_REQUIRED'));
  const top = Object.defineProperty(input(), 'serviceMonth', { get() { reads++; return '2026-01'; }, enumerable: true });
  assert.throws(() => evaluateMonthlyCostMonth(top), errorCode('PLAIN_DATA_REQUIRED'));
  assert.equal(reads, 0);
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  assert.throws(() => evaluateMonthlyCostMonth(cyclic as never), errorCode('CYCLIC_INPUT'));
  assert.throws(() => evaluateMonthlyCostMonth(new Date() as never), errorCode('PLAIN_DATA_REQUIRED'));
});

test('sólo nuevo módulo puro: sin imports ni acceso a motores/runtime/configuración', () => {
  const text = readFileSync(new URL('../lib/rentabilidad/monthly-cost-rules.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /^\s*import\s/m);
  assert.doesNotMatch(text, /\b(?:process|fetch|require|setTimeout|setInterval)\s*[.(]/);
});
