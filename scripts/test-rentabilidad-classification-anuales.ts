import assert from 'node:assert/strict';
import {
  CLASSIFICATION_ANUALES_POLICY,
  buildAnnualYearView,
  classifyNominaliaPurchaseLine,
  resolveClassificationAnuales,
  type AnnualContractCode,
  type NominaliaPurchaseLineEvidence,
} from '../lib/rentabilidad/classification-anuales';

// All fixtures and assertions here are SYNTHETIC. They are not financial before/after receipts.
const tests: { name: string; run: () => void }[] = [];
function test(name: string, run: () => void): void { tests.push({ name, run }); }
function record(code: AnnualContractCode) {
  const found = CLASSIFICATION_ANUALES_POLICY.records.find(r => r.contractCode === code);
  assert.ok(found);
  return found;
}
function syntheticPurchase(extra: Partial<NominaliaPurchaseLineEvidence> = {}): NominaliaPurchaseLineEvidence {
  return {
    sourceKey: 'factura:synthetic-nominalia:linea:2', documentId: 'synthetic-nominalia', lineIndex: 2,
    sourceHash: 'a'.repeat(64), invoiceNumber: 'SYNTHETIC-ONLY', invoiceDate: '2026-11-15',
    amountCents: 1200, currency: 'EUR', state: 'PENDIENTE', ...extra,
  };
}
function domainResult(domain: string, purchaseLine?: NominaliaPurchaseLineEvidence) {
  return classifyNominaliaPurchaseLine({ recordKind: 'PURCHASE_LINE', provider: 'Nominalia', domains: [domain], purchaseLine });
}
function assertDeepFrozen(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    assert.equal(Object.isFrozen(value), true);
    Object.values(value).forEach(assertDeepFrozen);
  }
}

test('Registro: cinco códigos exactos, ocho dominios y versión acotada', () => {
  assert.equal(CLASSIFICATION_ANUALES_POLICY.itemId, 7);
  assert.equal(CLASSIFICATION_ANUALES_POLICY.version, 'CLASSIFICATION_ANUALES_7_20261216_V1');
  assert.deepEqual(CLASSIFICATION_ANUALES_POLICY.records.map(r => r.contractCode), ['4922', '2975', '5225', '4066', '4067']);
  assert.equal(new Set(CLASSIFICATION_ANUALES_POLICY.records.map(r => r.id)).size, 5);
  assert.deepEqual(CLASSIFICATION_ANUALES_POLICY.ownDomains, [
    'internetoperadores.com', 'internetoperadores.es', 'vola.global', 'excomcloud.es', 'traspas.com', 'traspas.es', 'traspas.cat',
  ]);
  assert.equal(CLASSIFICATION_ANUALES_POLICY.workerDomain, 'joelbenet.com');
});

test('Todos los códigos autorizados resuelven sólo contexto no aditivo en noviembre', () => {
  for (const r of CLASSIFICATION_ANUALES_POLICY.records) {
    const result = resolveClassificationAnuales({ contractCode: r.contractCode, month: '2026-11' });
    assert.equal(result.eligible, true);
    assert.equal(result.scope, 'annual_registry_non_additive');
    assert.equal(result.activation, 'AUTHORIZED_RUNTIME_MONTH');
    assert.equal(result.targetProduct, r.product);
    assert.deepEqual(result.excludedComponents, []);
    assert.equal(result.record, r);
    assert.ok(result.labels.length > 0 && result.reason.length > 0);
  }
});

test('No miembros y variantes de ID nunca se convierten en alias global', () => {
  for (const contractCode of ['4923', '5111', '2976', '5224', '4068', 'Dacast', 'Panda', 'Acens', '04922', '4922 ', ' 4922', '4922.0', '', 'constructor', '__proto__']) {
    const result = resolveClassificationAnuales({ contractCode, month: '2026-11' });
    assert.equal(result.eligible, false, contractCode);
    assert.equal(result.scope, 'out_of_scope');
    assert.equal(result.record, null);
    assert.equal('targetProduct' in result, false);
    assert.deepEqual(result.excludedComponents, []);
  }
});

test('Meses inválidos rechazados sin fabricar contexto anual', () => {
  for (const month of ['2026-00', '2026-13', '2026-1', '26-11', '2026-11-01', '2026-11 ', ' 2026-11', '2026-11\n', '2026-11\r', '0000-11', '', '2026/11']) {
    assert.equal(resolveClassificationAnuales({ contractCode: '4922', month }).eligible, false, month);
  }
});

test('Dacast: sólo noviembre autorizado o ventana explícita octubre 2026–octubre 2027', () => {
  for (const month of ['2026-10', '2026-12', '2027-01', '2027-10']) {
    const result = resolveClassificationAnuales({ contractCode: '4922', month });
    assert.equal(result.eligible, true, month);
    assert.equal(result.activation, 'EXPLICIT_ANNUAL_WINDOW');
  }
  for (const month of ['2025-11', '2026-01', '2026-09', '2027-11', '2028-10']) {
    assert.equal(resolveClassificationAnuales({ contractCode: '4922', month }).eligible, false, month);
  }
});

test('Panda: ventana explícita julio 2026–julio 2027 sin retroactividad por alta ISP', () => {
  for (const month of ['2026-07', '2026-08', '2026-12', '2027-01', '2027-07']) {
    assert.equal(resolveClassificationAnuales({ contractCode: '5225', month }).eligible, true, month);
  }
  for (const month of ['2025-07', '2026-06', '2027-08', '2028-07']) {
    assert.equal(resolveClassificationAnuales({ contractCode: '5225', month }).eligible, false, month);
  }
});

test('Sheetgo y Wildix sin ventana no activan otros meses válidos', () => {
  for (const contractCode of ['2975', '4066', '4067']) {
    for (const month of ['0001-01', '2025-11', '2026-01', '2026-07', '2026-10', '2026-12', '2027-11', '9999-12']) {
      assert.equal(resolveClassificationAnuales({ contractCode, month }).eligible, false, `${contractCode}/${month}`);
    }
  }
});

test('Dacast: coste confirmado y 231001 no pagada separados de 231328', () => {
  const r = record('4922');
  assert.equal(r.annualCost?.amountCents, 183458);
  assert.equal(r.annualCost?.state, 'CONFIRMED_DECLARATION');
  assert.equal(r.annualCost?.nativeInvoiceCertified, false);
  assert.equal(r.annualSale, null);
  assert.equal(r.documentDeclaration?.number, '231328');
  assert.equal(r.documentDeclaration?.originalCurrency, 'USD');
  assert.equal(r.nativeDocumentObservations[0].number, '231001');
  assert.equal(r.nativeDocumentObservations[0].date, '2026-10-08');
  assert.equal(r.nativeDocumentObservations[0].state, 'PENDIENTE');
  assert.equal(r.nativeDocumentObservations[0].financialTreatment, 'EXCLUDED_NOT_PAID');
  assert.equal(r.nativeDocumentObservations[0].originalCurrency, null);
  assert.deepEqual(r.excludedDocumentNumbers, ['231001']);
  assert.equal(r.exactPurchaseReference, null);
  assert.equal(r.bankDeclarations.length, 0);
  assert.deepEqual(r.window, { start: '2026-10-26', end: '2027-10-26', boundary: 'DECLARED_DATES_NO_DEVENGO' });
});

test('Sheetgo: declaración vigente EUR y original USD aceptados, no antigua parada', () => {
  const r = record('2975');
  assert.equal(r.annualCost?.amountCents, 41404);
  assert.equal(r.annualCost?.currency, 'EUR');
  assert.equal(r.annualCost?.state, 'ACCEPTED_DECLARATION');
  assert.equal(r.annualSale?.amountCents, 90890);
  assert.equal(r.documentDeclaration?.number, '72299D68-0006');
  assert.equal(r.documentDeclaration?.originalAmountCents, 47242);
  assert.equal(r.documentDeclaration?.originalCurrency, 'USD');
  assert.equal(r.documentDeclaration?.listAmountCents, 94485);
  assert.equal(r.documentDeclaration?.distributionDiscountPercent, 50);
  assert.equal(r.documentDeclaration?.precisionPolicy, 'PRESERVE_ORIGINAL_DOCUMENT_NO_RECALCULATION');
  // The original document is retained, not replaced by a computed rounded half-list.
  assert.equal(r.documentDeclaration?.originalAmountCents, 47242);
  assert.equal(r.documentDeclaration?.date, null);
  assert.equal(r.window, null);
});

test('Sheetgo: factura nativa del 13/07 y declaración bancaria del 09/07 independientes', () => {
  const r = record('2975');
  const native = r.nativeDocumentObservations[0];
  const bank = r.bankDeclarations[0];
  assert.equal(native.documentId, '6580952b-c711-48f4-adc3-bf2886850207');
  assert.equal(native.date, '2026-07-13');
  assert.equal(native.originalAmountCents, 47242);
  assert.equal(native.originalCurrency, null);
  assert.equal(native.state, 'PENDIENTE_REVISION');
  assert.equal(native.financialTreatment, 'PRESERVE_NATIVE_DOCUMENT');
  assert.equal(bank.operationDate, '2026-07-09');
  assert.equal(bank.merchant, 'SHEETGO.COM');
  assert.equal(bank.bank, 'Caixa Guissona');
  assert.equal(bank.cardLast4, '4108');
  assert.equal(bank.vat, 'NO_VAT_DECLARED');
  assert.equal(bank.amountCents, 41404);
  assert.equal(bank.matchCreated, false);
  assert.equal(bank.provenance, 'ACCEPTED_BANK_DECLARATION');
  assert.equal('invoiceId' in bank, false);
  assert.equal('invoiceId' in r.documentDeclaration!, false);
});

test('Compra Sheetgo exacta referenciada, sin sustituir el original ni su fecha', () => {
  const ref = record('2975').exactPurchaseReference!;
  assert.equal(ref.sourceKey, 'factura:6580952b-c711-48f4-adc3-bf2886850207:linea:0');
  assert.equal(ref.originalAmountCents, 47242);
  assert.equal(ref.originalCurrency, null);
  assert.equal(ref.invoiceDate, '2026-07-13');
  assert.equal(ref.currentPlacement, 'LEGACY_PRODUCT_ESTIMATE');
  assert.equal(ref.consumption, 'PARENT_EXACT_NATIVE_SOURCE_ONCE_ONLY');
  assert.equal(ref.provenance, 'AUDITED_OUTPUT_ONLY_REFERENCE');
});

test('Panda: cantidad 28 separada de los totales y nombre nativo Acens conservado', () => {
  const r = record('5225');
  assert.equal(r.quantity, 28);
  assert.equal(r.amountsAreTotals, true);
  assert.equal(r.annualCost?.amountCents, 100464);
  assert.equal(r.annualSale?.amountCents, 125580);
  assert.equal(r.product, 'Panda AntiRansomware');
  assert.equal(r.nativeProduct, 'Acens');
  assert.equal(r.nativeDescription, 'PANDA ADAPTATIVE DEFENSE 360 ANUAL');
  assert.deepEqual(r.window, { start: '2026-07-21', end: '2027-07-20', boundary: 'DECLARED_DATES_NO_DEVENGO' });
  assert.equal(r.documentDeclaration?.number, 'TSOLAUTO/1942200');
  assert.equal(r.documentDeclaration?.date, null);
});

test('Panda: una identidad exacta pendiente ya existente en estructura, sin nuevos totales', () => {
  const r = record('5225');
  const ref = r.exactPurchaseReference!;
  assert.equal(ref.sourceKey, 'factura:26284fff-b453-49ff-956b-2f6bb29f62e1:linea:0');
  assert.equal(ref.documentId, '26284fff-b453-49ff-956b-2f6bb29f62e1');
  assert.equal(ref.lineIndex, 0);
  assert.equal(ref.invoiceNumber, 'TSOLAUTO/1942200');
  assert.equal(ref.invoiceDate, '2026-07-21');
  assert.equal(ref.state, 'PENDIENTE');
  assert.equal(ref.currentPlacement, 'GROUP_STRUCTURE');
  assert.equal(ref.originalAmountCents, 100464);
  assert.equal(ref.consumption, 'PARENT_EXACT_NATIVE_SOURCE_ONCE_ONLY');
  assert.equal('sourceHash' in ref, false); // The output-only receipt is not a native hashed engine input.
  assert.equal('newCostTotal' in r, false);
  assert.equal('monthlyCost' in r, false);
});

test('Wildix: coste/venta anual desconocidos, sin 354,07 × 12 ni fuente duplicada', () => {
  for (const code of ['4066', '4067'] as const) {
    const r = record(code);
    assert.equal(r.annualCost, null);
    assert.equal(r.annualSale, null);
    assert.equal(r.quantity, null);
    assert.equal(r.documentDeclaration, null);
    assert.equal(r.exactPurchaseReference, null);
    assert.equal(r.window, null);
    assert.equal(r.nativeDocumentObservations.length, 0);
    assert.ok(r.labels.includes('conservar ingreso facturado'));
  }
});

test('Vista 2026: cinco declaraciones una vez, sin sumas/mes de venta/facturas fabricadas', () => {
  const view = buildAnnualYearView({ year: 2026 });
  assert.equal(view.scope, 'annual_registry_non_additive');
  assert.equal(view.records.length, 5);
  assert.equal(new Set(view.records.map(r => r.id)).size, 5);
  assert.equal(view.activeWindows.length, 2);
  for (const r of view.records) {
    for (const forbidden of ['saleMonth', 'saleInvoice', 'billedIncome', 'monthlySale', 'monthlyCost', 'margin', 'invoiceUrl', 'documentUrl']) {
      assert.equal(forbidden in r, false, `${r.contractCode}/${forbidden}`);
    }
  }
  assert.equal('totals' in view, false);
  assert.equal('financialTotals' in view, false);
});

test('Vista 2027: ventanas referenciales sin renovar ni sumar importes de 2026', () => {
  const view = buildAnnualYearView({ year: 2027 });
  assert.equal(view.records.length, 0);
  assert.deepEqual(view.activeWindows.map(r => r.contractCode), ['4922', '5225']);
  for (const window of view.activeWindows) {
    assert.equal('annualCost' in window, false);
    assert.equal('annualSale' in window, false);
  }
  for (const year of [2025, 2028]) {
    assert.equal(buildAnnualYearView({ year }).records.length, 0);
    assert.equal(buildAnnualYearView({ year }).activeWindows.length, 0);
  }
});

test('Años inválidos y llamada repetida no generan expansión mensual', () => {
  for (const year of [0, -1, 10000, 2026.5, NaN, Infinity]) {
    assert.throws(() => buildAnnualYearView({ year }), /CLASSIFICATION_ANUALES_YEAR_INVALID/);
  }
  for (let i = 0; i < 12; i++) {
    assert.deepEqual(buildAnnualYearView({ year: 2026 }), buildAnnualYearView({ year: 2026 }));
    assert.equal(buildAnnualYearView({ year: 2026 }).records.length, 5);
  }
});

test('Siete dominios propios exactos a estructura, sin precio inventado si falta compra', () => {
  for (const domain of CLASSIFICATION_ANUALES_POLICY.ownDomains) {
    const result = domainResult(domain);
    assert.equal(result.authorizedDomain, domain);
    assert.equal(result.scope, 'group_structure');
    assert.equal(result.status, 'PENDING_EXACT_PURCHASE_LINE');
    assert.equal(result.purchaseReference, null);
    assert.deepEqual(result.labels, ['estructura grupo']);
    assert.equal('amountCents' in result, false);
  }
});

test('Normalización sólo mayúsculas, espacio exterior y un punto final', () => {
  for (const domain of [...CLASSIFICATION_ANUALES_POLICY.ownDomains, CLASSIFICATION_ANUALES_POLICY.workerDomain]) {
    assert.equal(domainResult(` ${domain.toUpperCase()}. `).authorizedDomain, domain);
  }
});

test('Subdominios, wildcard, URLs y coincidencias parciales quedan fuera', () => {
  for (const domain of ['traspas.net', 'sub.traspas.com', '*.traspas.com', 'traspas.com.evil', 'notraspas.com',
    'https://traspas.com', 'Renovación traspas.com', 'traspas.com..', 'traspas .com', 'www.joelbenet.com',
    'ilercosta.com', 'ilermediacion.com', 'joelbenet.es', '', 'constructor', '__proto__']) {
    const result = domainResult(domain, syntheticPurchase());
    assert.equal(result.scope, 'out_of_scope', domain);
    assert.equal(result.status, 'NOT_AUTHORIZED');
    assert.equal(result.authorizedDomain, null);
    assert.equal(result.purchaseReference, null);
  }
});

test('joelbenet.com es compra a cuenta Joel en estructura, no contrato 5111 EXCATRANS', () => {
  const result = domainResult('joelbenet.com', syntheticPurchase());
  assert.equal(result.scope, 'worker_account');
  assert.deepEqual(result.labels, ['estructura', 'a cuenta Joel']);
  assert.equal(result.status, 'CLASSIFIED_PURCHASE_REFERENCE');
  for (const forbidden of ['contractCode', 'workerId', 'assignment', 'newContract', 'targetProduct']) {
    assert.equal(forbidden in result, false, forbidden);
  }
  const contractResult = classifyNominaliaPurchaseLine({
    recordKind: 'ISP_CONTRACT', provider: 'Nominalia', domains: ['joelbenet.com'], purchaseLine: syntheticPurchase(),
  });
  assert.equal(contractResult.scope, 'out_of_scope');
  assert.equal(contractResult.status, 'NOT_PURCHASE_LINE');
  assert.equal(contractResult.purchaseReference, null);
  assert.equal(resolveClassificationAnuales({ contractCode: '5111', month: '2026-11' }).eligible, false);
});

test('Proveedor exacto Nominalia: sin alias arbitrario ni afectación a otros proveedores', () => {
  for (const provider of ['Acens', 'Nominalia extra', 'Nominalia Internet SL', 'Wildix', 'Sheetgo', '']) {
    assert.equal(classifyNominaliaPurchaseLine({ recordKind: 'PURCHASE_LINE', provider, domains: ['traspas.com'] }).status, 'NOT_AUTHORIZED', provider);
  }
  assert.equal(classifyNominaliaPurchaseLine({ recordKind: 'PURCHASE_LINE', provider: ' NOMINALIA ', domains: ['traspas.com'] }).scope, 'group_structure');
});

test('Línea multidominio, duplicada o vacía: ambigua sin reparto', () => {
  for (const domains of [[], ['traspas.com', 'traspas.es'], ['traspas.com', 'traspas.com'], ['traspas.com', 'otro.com']]) {
    const result = classifyNominaliaPurchaseLine({ recordKind: 'PURCHASE_LINE', provider: 'Nominalia', domains, purchaseLine: syntheticPurchase() });
    assert.equal(result.status, 'AMBIGUOUS_DOMAINS');
    assert.equal(result.scope, 'out_of_scope');
    assert.equal(result.purchaseReference, null);
  }
});

test('Referencia exacta completa conserva identidad, fecha, estado y signo del abono', () => {
  for (const amountCents of [1200, 0, -1200]) {
    const line = syntheticPurchase({ amountCents });
    const result = domainResult('vola.global', line);
    assert.equal(result.status, 'CLASSIFIED_PURCHASE_REFERENCE');
    assert.deepEqual(result.purchaseReference, line);
    assert.notEqual(result.purchaseReference, line);
    assert.equal(result.purchaseReference?.amountCents, amountCents);
    assert.equal(result.purchaseReference?.state, 'PENDIENTE');
    assert.equal(result.purchaseReference?.invoiceDate, '2026-11-15');
  }
});

test('Inputs insuficientes o incoherentes de compra mantienen unknown y no consumen', () => {
  const bad: Partial<NominaliaPurchaseLineEvidence>[] = [
    { sourceKey: 'factura:otra:linea:2' }, { sourceKey: 'AUTO_LAST_KNOWN_EXTERNAL' },
    { documentId: '' }, { lineIndex: -1 }, { lineIndex: 2.5 }, { sourceHash: '' },
    { sourceHash: 'z'.repeat(64) }, { sourceHash: `${'a'.repeat(64)}\n` }, { invoiceNumber: '' }, { invoiceDate: '2026-02-30' },
    { invoiceDate: '2026-13-01' }, { invoiceDate: '2026-7-09' }, { amountCents: 1.5 },
    { amountCents: NaN }, { amountCents: Number.MAX_SAFE_INTEGER + 1 }, { state: '' },
    { currency: null as unknown as 'EUR' },
  ];
  for (const extra of bad) {
    const result = domainResult('traspas.com', syntheticPurchase(extra));
    assert.equal(result.status, 'PENDING_EXACT_PURCHASE_LINE', JSON.stringify(extra));
    assert.equal(result.purchaseReference, null);
    assert.equal(result.scope, 'group_structure');
  }
});

test('Fechas nativas de compra válidas incluidas bisiestas, sin corregirlas', () => {
  for (const invoiceDate of ['2024-02-29', '2026-07-09', '2026-07-13', '2027-12-31']) {
    assert.equal(domainResult('traspas.com', syntheticPurchase({ invoiceDate })).purchaseReference?.invoiceDate, invoiceDate);
  }
  assert.equal(domainResult('traspas.com', syntheticPurchase({ invoiceDate: '2026-02-29' })).purchaseReference, null);
});

test('Entradas anuales/compra/report comercial sintético se conservan byte a byte', () => {
  const annualInput = { contractCode: '5225', month: '2026-11' };
  const domainInput = { recordKind: 'PURCHASE_LINE' as const, provider: 'Nominalia', domains: ['JOELBENET.COM.'], purchaseLine: syntheticPurchase() };
  const billedReport = {
    contracts: [
      { contractCode: '5111', client: 'EXCATRANS BENET, SL', billedIncome: { net: 1.46 } },
      { contractCode: '4066', billedIncome: { sourceLocator: 'SYNTHETIC:CLL26/1932:3', net: 181.5289 } },
      { contractCode: '4067', billedIncome: { sourceLocator: 'SYNTHETIC:CLL26/1932:4', net: 396.44 } },
    ],
  };
  const before = JSON.stringify({ annualInput, domainInput, billedReport });
  resolveClassificationAnuales(annualInput);
  const result = classifyNominaliaPurchaseLine(domainInput);
  buildAnnualYearView({ year: 2026 });
  assert.equal(JSON.stringify({ annualInput, domainInput, billedReport }), before);
  assert.equal(Object.isFrozen(domainInput.purchaseLine), false);
  assert.equal(Object.isFrozen(domainInput.domains), false);
  assertDeepFrozen(result);
});

test('Política y resultados profundamente inmutables e idempotentes', () => {
  assertDeepFrozen(CLASSIFICATION_ANUALES_POLICY);
  const policyBefore = JSON.stringify(CLASSIFICATION_ANUALES_POLICY);
  const one = resolveClassificationAnuales({ contractCode: '2975', month: '2026-11' });
  const two = resolveClassificationAnuales({ contractCode: '2975', month: '2026-11' });
  assert.deepEqual(one, two);
  assertDeepFrozen(one);
  assertDeepFrozen(buildAnnualYearView({ year: 2026 }));
  assertDeepFrozen(resolveClassificationAnuales({ contractCode: '4923', month: '2026-11' }));
  assert.equal(Reflect.set(record('2975').annualCost!, 'amountCents', 1), false);
  assert.equal(Reflect.set(one.labels, '0', 'changed'), false);
  assert.equal(Reflect.set(CLASSIFICATION_ANUALES_POLICY.records, '0', null), false);
  assert.equal(JSON.stringify(CLASSIFICATION_ANUALES_POLICY), policyBefore);
});

test('Controles explícitos sin I/O, nuevos totales, FX, link ni evidencia financiera ficticia', () => {
  const controls = CLASSIFICATION_ANUALES_POLICY.controls;
  assert.equal(controls.additive, false);
  assert.equal(controls.financialEvidence, false);
  for (const key of ['noMonthlySpread', 'preserveBilledIncome', 'noDocumentOverwrite', 'noBankMatch',
    'noFxInference', 'noQuantityMultiplication', 'noGlobalProductAlias', 'noFinancialMutation'] as const) {
    assert.equal(controls[key], true, key);
  }
  const purchase = domainResult('joelbenet.com', syntheticPurchase());
  assert.equal(purchase.noFinancialMutation, true);
  assert.equal(purchase.preserveBilledIncome, true);
  assert.equal('bankMatch' in purchase, false);
  assert.equal('invoiceUrl' in purchase, false);
  assert.equal('total' in purchase, false);
});

let passed = 0;
for (const entry of tests) {
  try {
    entry.run();
    passed++;
    console.log(`PASS [SYNTHETIC] ${entry.name}`);
  } catch (error) {
    console.error(`FAIL [SYNTHETIC] ${entry.name}`);
    throw error;
  }
}
console.log(`${passed}/${tests.length} PASS — syntheticOnly=true financialEvidence=false; sin integración ni antes/después financiero.`);
