import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale, type NativePurchase } from '../lib/rentabilidad/bloques';
import { readBusinessBlocksSource, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';
import { mayoristaInvoiceFingerprint } from '../lib/rentabilidad/mayorista';

// SYNTHETIC ONLY: no DB, secrets, API, HTTP, users, payroll or snapshot persistence.
const p = (product: string, income: number | null, cost: number | null = 0, extra: any = {}) => ({ product, income, cost, estimatedCost: 0, pending: false, incomeOneOff: 0, ...extra });
const sale = (id: number, extra: Partial<NativeSale> = {}): NativeSale => ({ id: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `INST26/${id}`, series: 'INST', date: '2026-11-05', clientName: 'Cliente sintético', idCliente: null, total: '121.00', base: '100.00', ...extra });
const purchase = (extra: Partial<NativePurchase> = {}): NativePurchase => ({ id: 'p1', provider: 'Arrow ECS S.A.U.', number: 'SYNTH-PURCHASE', base: '90.00', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', ...extra });
const fixture = (extra: Partial<BusinessBlocksInput> = {}): BusinessBlocksInput => ({
  report: { period: '2026-11', mode: 'real', monthly: [{ month: '2026-11', products: [p('Red propia', 1000, 400), p('Servicios IT', 60, null), p('Draxton telecomunicaciones', 50, 25)], imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } } }] },
  sales: [], purchases: [], links: [], draxtonIds: ['ggcc1'], contractsByMonth: { '2026-11': [{ product: 'Servicios IT', contractCode: 'd1', ggccId: 'ggcc1', income: 40 }, { product: 'Servicios IT', contractCode: '2585', income: 20, cost: null, pendingCost: true }] },
  draxtonMetricsByMonth: { '2026-11': { income: 90, cost: 70, knownCost: 70, state: 'ESTIMADO', commercialCommission: { includedOnce: true, amount: 15, additionalCost: 0 } } },
  source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 1, bookDateMax: '2026-11-05', relationshipCount: 0 }, ...extra,
});
const b = (r: ReturnType<typeof buildBusinessBlocks>, id: string) => r.selected.blocks.find(b => b.id === id)!;
const cents = (n: number | null) => Math.round((n ?? 0) * 100);
const assertPartition = (r: ReturnType<typeof buildBusinessBlocks>) => {
  for (const period of [r.selected, r.ytd]) {
    assert.equal(cents(period.total.income), [...period.blocks, period.unclassified].reduce((sum, b) => sum + cents(b.income), 0)
      - cents(period.reconciliation.unresolvedSubsetIncome ?? 0) + cents(period.reconciliation.unrepresentedOneOffIncome ?? 0));
    assert.equal(period.reconciliation.overlapReserveIncome, 0);
    assert.equal(period.total.provisional, true);
    assert.equal(period.total.personal, 10.01);
  }
};

test('referencia IO Production se reconstruye por puente, no literal; IT externo separado una vez', () => {
  const input = fixture();
  input.report.monthly[0].products = [p('Red propia', 26670.94, 17970.16), p('Servicios IT', 425.48, null)];
  input.contractsByMonth['2026-11'] = [{ product: 'Servicios IT', contractCode: '2585', income: 425.48, cost: null }];
  input.draxtonMetricsByMonth = {};
  input.sales = [sale(1, { series: 'F260005889', number: 'F260005889', base: '14.63' }), sale(2, { series: 'F2602985964', number: 'F2602985964/1', base: '633.57' }), sale(3, { series: 'HTSP', number: 'HTSP26/1', base: '1495.00' })];
  const before = JSON.stringify(input), r = buildBusinessBlocks(input);
  assert.equal(r.selected.reconciliation.productionIoIncludingIT, 29239.62);
  assert.equal(b(r, 'IO_TELECOM').income, 28814.14); assert.equal(b(r, 'IT_EXTERNO').income, 425.48);
  assert.equal(r.selected.reconciliation.seriesReplacementIncome, 2143.2);
  assert.equal(r.selected.reconciliation.analyticalDifference, 0); assert.equal(r.selected.total.income, 29239.62);
  assert.equal(r.documents.length, 0); assert.equal(JSON.stringify(input), before); assertPartition(r);
  input.report.monthly[0].products.push(p('Comisiones Xfera', 648.2), p('Hotspot', 1495));
  const represented = buildBusinessBlocks(input);
  assert.equal(represented.selected.reconciliation.seriesReplacementIncome, 0);
  assert.equal(represented.selected.total.income, r.selected.total.income);
});

test('una factura INST reemplaza su línea 299 por FK, y MAYORISTA no se suma a su representación', () => {
  for (const idCliente of [null, 1969, 1851, 1967]) {
    const input = fixture({ sales: [sale(1, { idCliente })], analyticalSalesByMonth: { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] } });
    const r = buildBusinessBlocks(input);
    assert.equal(b(r, 'IO_TELECOM').income, 900); assert.equal(r.selected.total.income, 1110);
    assert.equal(r.selected.reconciliation.matchedLedgerIncome, 100);
    assert.equal(b(r, idCliente ? 'MAYORISTA' : 'INSTALACIONES_PROYECTOS').income, 100);
    assertPartition(r);
  }
});

test('sin FK no se inventa inclusión ni separación: IO intacto y subconjunto pendiente firmado fuera de suma', () => {
  for (const base of ['100.00', '-100.00']) {
    const r = buildBusinessBlocks(fixture({ sales: [sale(1, { series: 'CLL', number: 'CLL26/1', idCliente: 1969, base })] }));
    assert.equal(r.selected.reconciliation.overlapReserveIncome, 0);
    assert.equal(r.selected.reconciliation.unresolvedLedgerIncome, Number(base));
    assert.equal(r.selected.reconciliation.unresolvedSubsetIncome, Number(base));
    assert.equal(r.selected.reconciliation.unresolvedSubsetCost, Number(base) * .92);
    assert.equal(b(r, 'IO_TELECOM').income, 1000); assert.equal(r.selected.total.income, 1110);
    assert.equal(r.selected.total.cost, 470);
    assert.equal(b(r, 'MAYORISTA').cost, Number(base) * .92); assertPartition(r);
  }
});

test('material pendiente nunca es coste real cero y no vacía total ni beneficio provisional', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1)] }));
  assert.equal(b(r, 'INSTALACIONES_PROYECTOS').cost, null); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').margin, null);
  assert.equal(b(r, 'INSTALACIONES_PROYECTOS').costStatus, 'PENDIENTE');
  assert.equal(b(r, 'INSTALACIONES_PROYECTOS').costCoverageComplete, false);
  assert.equal(r.selected.total.income, 1110); assert.equal(r.selected.total.cost, 470); assert.equal(r.selected.total.margin, 640);
  assert.equal(r.selected.total.afterPersonal, 629.99); assert.equal(r.selected.total.status, 'ESTIMADO');
  assert.match(r.selected.total.notes.join(' '), /límite superior incompleto/); assertPartition(r);
});

test('Draxton reutiliza coste completo del mes aunque personal pendiente; comisión contractual una vez', () => {
  const input = fixture(); input.draxtonMetricsByMonth!['2026-11'].state = 'PENDIENTE';
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').cost, 70); assert.equal(b(r, 'DRAXTON_RECURRENTE').margin, 20);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').estimatedCost, 70); assert.equal(r.selected.total.cost, 470);
  input.draxtonMetricsByMonth!['2026-11'].cost = null;
  assert.equal(b(buildBusinessBlocks(input), 'DRAXTON_RECURRENTE').cost, 70);
});

test('sin agregado válido o agosto cero se usa proveedor GGCC vigente del mes como parcial, no otro mes', () => {
  const input = fixture({ draxtonMetricsByMonth: { '2026-11': { income: 90, cost: 0, knownCost: 0 } }, draxtonSupplierCostsByMonth: { '2026-11': { amount: 30, knownAmount: 30 } } });
  const r = buildBusinessBlocks(input); assert.equal(b(r, 'DRAXTON_RECURRENTE').cost, 55);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').costCoverageComplete, false); assert.equal(b(r, 'DRAXTON_RECURRENTE').status, 'ESTIMADO');
  input.draxtonSupplierCostsByMonth = { '2026-11': { amount: null, knownAmount: 0 } };
  assert.equal(b(buildBusinessBlocks(input), 'DRAXTON_RECURRENTE').cost, null);
});

test('coste de compra canónica retirado de IO y reemplazado por 92%, no fragmento más estimación', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })], purchases: [purchase()], links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] });
  input.analyticalSalesByMonth = { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] };
  input.report.monthly[0].products[0] = p('Red propia', 1000, 400, { sources: [{ sourceId: 'p1', status: 'REAL', amount: 400 }] });
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').cost, 310); assert.equal(b(r, 'MAYORISTA').cost, 92);
  assert.equal(r.selected.total.cost, 472); assert.equal(r.selected.total.estimatedCost! + r.selected.total.knownCost!, 472);
  assert.equal(r.documents[0].knownCost, 90); assertPartition(r);
});

test('devengo incompleto conserva referencia del mismo mes; no transforma desconocido en cero real', () => {
  const input = fixture(); input.report.monthly[0].products.push(p('Zoom', null, null, { rawIncome: null, rawCost: null, pending: true, knownIncome: 3 }));
  input.comparisonProductsByMonth = { '2026-11': [p('Zoom', 12, 7)] };
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.reconciliation.baseIncome, null); assert.equal(r.selected.reconciliation.knownBaseIncome, 1113);
  assert.equal(b(r, 'IO_TELECOM').income, 1012); assert.equal(b(r, 'IO_TELECOM').cost, 407);
  assert.equal(r.selected.total.income, 1122); assert.equal(r.selected.total.cost, 477); assertPartition(r);
  input.comparisonProductsByMonth = {};
  const partial = buildBusinessBlocks(input); assert.equal(b(partial, 'IO_TELECOM').income, 1003);
  assert.equal(b(partial, 'IO_TELECOM').incomeCoverageComplete, false);
});

test('manual Mayorista sustituye 92%, conserva etiqueta y no añade fragmento conocido al total', () => {
  const invoice = sale(1, { idCliente: 1969 });
  const invoiceFingerprint = mayoristaInvoiceFingerprint({ saleId: invoice.id, number: invoice.number, series: invoice.series, date: invoice.date,
    baseCents: 10000, idCliente: 1969, nativeId: 1, issuedId: 'e1', clientName: invoice.clientName,
    identityConflict: false, editable: true, quarantineReason: null, automaticMayorista: true });
  const input = fixture({ sales: [invoice], purchases: [purchase()], links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }],
    overrides: [{ saleId: invoice.id, mode: 'AUTO', manualCost: { supplier: 'ARROW', amountCents: 8500, date: '2026-11-05', evidence: 'SYNTHETIC-PURCHASE' },
      reason: 'Confirmación sintética', version: 1, hash: 'a'.repeat(64), recordedAt: '2026-12-04T10:00:00Z', actorId: 1, actorLabel: 'Víctor', invoiceFingerprint }] });
  input.analyticalSalesByMonth = { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] };
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'MAYORISTA').cost, 85); assert.equal(b(r, 'MAYORISTA').costStatus, 'MANUAL');
  assert.equal(b(r, 'MAYORISTA').costLabel, 'MANUAL (Víctor)'); assert.equal(b(r, 'MAYORISTA').margin, 15);
  assert.equal(r.selected.total.cost, 555); assert.equal(r.selected.total.knownCost! + r.selected.total.estimatedCost!, 555);
  assert.equal(b(r, 'MAYORISTA').afterPersonal, 15); assertPartition(r);
});

test('porción de compra compartida entre productos se retira de IO sólo una vez', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })], purchases: [purchase()], links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] });
  input.analyticalSalesByMonth = { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: false }] };
  input.report.monthly[0].products[0] = p('Red propia', 1000, 40, { sources: [{ sourceId: 'p1', status: 'REAL', amount: 40 }] });
  input.report.monthly[0].products.push(p('Aire Networks', 10, 50, { sources: [{ sourceId: 'p1', status: 'REAL', amount: 50 }] }));
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').cost, 0); assert.equal(b(r, 'MAYORISTA').cost, 92);
  assert.equal(r.selected.total.cost, 162); assert.equal(r.selected.total.knownCost! + r.selected.total.estimatedCost!, 162);
  assertPartition(r);
});

test('compra vinculada sin intersección de ingreso no retira coste de IO ni lo añade dos veces', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })], purchases: [purchase()], links: [{ id: 'l1', purchaseId: 'p1', issuedId: 'e1', percentage: 100 }] });
  input.report.monthly[0].products[0] = p('Red propia', 1000, 90, { sources: [{ sourceId: 'p1', status: 'REAL', amount: 90 }] });
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').income, 1000); assert.equal(b(r, 'IO_TELECOM').cost, 90);
  assert.equal(b(r, 'MAYORISTA').cost, 92); assert.equal(r.selected.total.cost, 160);
  assert.equal(r.selected.reconciliation.unresolvedSubsetCost, 92); assertPartition(r);
});

test('mayorista anual grande sin FK no genera telecom negativo y deja ajuste auditable', () => {
  const r = buildBusinessBlocks(fixture({ sales: [sale(1, { idCliente: 1969, base: '196992.98' }), sale(2, { base: '1950.00' })] }));
  assert.equal(b(r, 'IO_TELECOM').income, 1000);
  assert.equal(r.selected.reconciliation.unresolvedSubsetIncome, 198942.98);
  assert.equal(r.selected.total.income, 1110); assertPartition(r);
});

test('FK parcial conserva sólo intersección acreditada; saldo del documento no se inventa adicional', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969 })], analyticalSalesByMonth: { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 40, oneOff: false }] } });
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').income, 960); assert.equal(b(r, 'MAYORISTA').income, 100);
  assert.equal(r.selected.reconciliation.matchedLedgerIncome, 40);
  assert.equal(r.selected.reconciliation.unresolvedSubsetIncome, 60);
  assert.equal(r.selected.total.income, 1110); assert.equal(r.selected.total.cost, 470); assertPartition(r);
});

test('IT con FK pero sin contrato sólo reemplaza residual acreditado, no lo descuenta dos veces', () => {
  const input = fixture({ sales: [sale(1, { idCliente: 1969, base: '10.00' })], analyticalSalesByMonth: { '2026-11': [{ saleId: 'factura:1', product: 'Servicios IT', income: 10, oneOff: false }] } });
  input.report.monthly[0].products[1].income = 70;
  const r = buildBusinessBlocks(input);
  assert.equal(r.selected.unclassified.income, 0); assert.equal(r.selected.total.income, 1120);
  assert.equal(r.selected.reconciliation.unresolvedSubsetIncome, 0); assertPartition(r);
});

test('reparto personal agregado de referencia sólo si bolsa vigente idéntica, sin tocar empleado', () => {
  const input = fixture({ comparisonPersonalByMonth: { '2026-11': { poolCents: '1001', ioTelecomCents: '801', draxtonGroupCents: '200' } } });
  input.report.monthly[0].imputaciones.blockPools = { ioTelecomCents: null, draxtonGroupCents: null };
  input.report.payroll = { employeeId: 'PRIVATE_SYNTH', hourlyCost: 999 };
  const r = buildBusinessBlocks(input); assert.equal(b(r, 'IO_TELECOM').personal, 8.01); assert.equal(r.selected.total.personal, 10.01);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE_SYNTH|hourlyCost|employeeId/);
  input.comparisonPersonalByMonth!['2026-11'].poolCents = '1002';
  const wrongPool = buildBusinessBlocks(input); assert.equal(b(wrongPool, 'IO_TELECOM').personal, null); assert.equal(wrongPool.selected.total.personal, 10.01);
});

test('Atxondo puntual+ledger no duplica ingreso ni mete el proyecto en recurrente', () => {
  const input = fixture({ sales: [sale(1, { series: 'DRAX', number: 'DRAX26/96', base: '100.00', projectEvidence: true })] });
  input.report.monthly[0].products[0].incomeOneOff = 100;
  input.analyticalSalesByMonth = { '2026-11': [{ saleId: 'factura:1', product: 'Red propia', income: 100, oneOff: true }] };
  const r = buildBusinessBlocks(input);
  assert.equal(b(r, 'IO_TELECOM').income, 900); assert.equal(b(r, 'INSTALACIONES_PROYECTOS').income, 100);
  assert.equal(b(r, 'DRAXTON_RECURRENTE').income, 90); assert.equal(r.selected.total.income, 1110); assertPartition(r);
});

test('lector consulta columnas mínimas y respeta vigencia proveedor; OCR sólo hints aprobados, nunca crudo ni personal/usuarios', async () => {
  const input = fixture(), queries: string[] = [];
  const r = await readBusinessBlocksSource(async sql => {
    queries.push(sql); assertBusinessBlocksSelect(sql);
    assert.doesNotMatch(sql, /FROM (nominas|personal_contratos|usuarios)|SELECT\s+\*/i);
    if (/datos_ocr/i.test(sql)) {
      assert.match(sql, /AS customer_hints/);
      assert.match(sql, /WHERE lower\(regexp_replace\(field.key,'\[ _-\]\+','','g'\)\) IN \('cliente','client','customer','clientefinal','referencia','reference'\)/);
      assert.match(sql, /jsonb_typeof\(field.value\)='string'.*LIMIT 100/);
      assert.match(sql, /CASE WHEN datos_ocr_raw IS JSON OBJECT THEN CASE WHEN jsonb_typeof\(datos_ocr_raw::jsonb->'lineas'\)='array'/);
      assert.match(sql, /FROM facturas_recibidas[\s\S]*'west telco','westelco','west telco europe','west telco europa s l'/);
      // Every OCR mention must be exactly the guarded line-array projection, never raw SELECT/alias.
      const closed = sql.replace(/datos_ocr_raw IS JSON OBJECT|datos_ocr_raw::jsonb->'lineas'/g, 'APPROVED_LINE_HINT');
      assert.doesNotMatch(closed, /datos_ocr/i);
      assert.doesNotMatch(sql, /(?:SELECT|,)\s*(?:\w+\.)?datos_ocr_raw\s*(?:,|AS|FROM)|datos_ocr_raw\s*->>/i);
    }
    // Lexical balance catches malformed nested aggregate projections without a SQL server.
    let depth = 0, quoted = false;
    for (let i = 0; i < sql.length; i++) {
      if (sql[i] === "'") { if (quoted && sql[i + 1] === "'") { i++; continue; } quoted = !quoted; }
      if (!quoted && sql[i] === '(') depth++;
      if (!quoted && sql[i] === ')') { depth--; assert.ok(depth >= 0); }
    }
    assert.equal(depth, 0); assert.equal(quoted, false);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.includes('FROM contratos_draxton')) return [{ id: 'ggcc1', type: 'Externalización', state: 'Activo', start: '2026-01-01', finish: null }];
    if (sql.includes('FROM contratos_proveedor_draxton')) return [
      { id: 'provider1', contract_id: 'ggcc1', amount: '30.00', state: 'Activo', start: '2026-01-01' },
      { id: 'provider2', contract_id: 'ggcc1', amount: '999.00', state: 'Activo', start: '2026-12-01' },
    ];
    return [];
  }, { ...input.report, contracts: input.contractsByMonth['2026-11'] });
  assert.equal(b(r, 'DRAXTON_RECURRENTE').cost, 55);
  assert.ok(queries.some(q => q.includes('comparison_products'))); assert.ok(queries.some(q => q.includes('l.factura_isp_id AS native_id')));
  assert.ok(queries.some(q => q.includes('AS customer_hints')), 'El lector Zoom conserva sólo identidad cliente aprobada');
});

test('candidata pública excluye overlay/piloto material sin alterar el motor financiero', () => {
  const engine = readFileSync('lib/rentabilidad/bloques.ts', 'utf8');
  assert.doesNotMatch(engine, /29239\.62|29\.239,62|5450|5[.]450/);
  assert.doesNotMatch(engine, /import[^\n]*instalaciones-material/);
  const reader = readFileSync('lib/rentabilidad/bloques-reader.ts', 'utf8');
  assert.doesNotMatch(reader, /import\(['"]\.\/instalaciones-material/);
  assert.doesNotMatch(reader, /readInstallationMaterialSource|buildInstallationMaterialPilot|applyInstallationMaterialOverlay/);
  const dto = readFileSync('lib/rentabilidad/business-blocks-public-dto.ts', 'utf8');
  assert.doesNotMatch(dto, /installationMaterial\s*:|documents\s*:|clientName\s*:/);
});
