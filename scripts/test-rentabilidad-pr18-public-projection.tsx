import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBusinessBlocks, type BusinessBlocksInput, type NativeSale } from '../lib/rentabilidad/bloques';
import { toBusinessBlocksPublicDTO } from '../lib/rentabilidad/business-blocks-public-dto';
import { projectPublicSummary, validatePublicSummary, validatePublicSummaryPeriod } from '../lib/rentabilidad/fast-summary-projection';
import { prepareFastSummary, validateFastSummary } from '../lib/rentabilidad/fast-summary';
import { PR18_DRAX24, PR18_INVOICE_POLICY, PR18_INVOICE_POLICY_HASH } from '../lib/rentabilidad/pr18-invoice-policy';

// Synthetic, offline fixtures only: no DB, env changes, network, build or publication.
const PRIVATE = 'PROJECTION_PRIVATE_SENTINEL';
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const blockIds = ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA'];
const telecomKeys = ['contractCode', 'id', 'income', 'label', 'recurring'];
const policyKeys = ['excludedHeaderCount', 'excludedIncome', 'includedHeaderCount', 'policy', 'policyHash', 'reason', 'sourceHeaderCount'];
const repartitionKeys = ['draxtonLedgerAddedIncome', 'excludedExternalIncome', 'ioResidualIncrease', 'totalIncomeChange'];
const sourceKeys = ['excludedHeaderCount', 'excludedIncome', 'policy', 'policyHash'];
function fixture() {
  const headers: NativeSale[] = PR18_DRAX24.map(row => ({
    id: `factura:${row.nativeId}`, nativeId: row.nativeId, ispId: row.ispId, issuedId: null,
    number: 'DRAX26/24', series: 'DRAX', date: '2026-04-25', clientName: 'DRAXTON POWERTRAIN & CHASSIS, S.L.',
    idCliente: 1890, clientCode: '006004', base: row.base, total: row.total,
  }));
  const input: BusinessBlocksInput = {
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL',
    report: { period: '2026-04', mode: 'real', monthly: Array.from({ length: 12 }, (_, i) => ({
      month: `2026-${String(i + 1).padStart(2, '0')}`,
      products: [{ product: 'Red propia', income: 1000, cost: 400, estimatedCost: 0 },
        { product: 'Servicios IT', income: i === 0 ? 5166.67 : 0, cost: null }],
    })) },
    sales: [...headers,
      { id: 'factura:synthetic-jan', nativeId: 990001, issuedId: null, number: 'DRAX26/SYNTHETIC', series: 'DRAX',
        date: '2026-01-15', clientName: 'DRAXTON EUROPE & ASIA S.L.U.', idCliente: 1912, base: '5166.67', total: '6251.67' },
      { id: 'factura:synthetic-credit', nativeId: 990002, issuedId: null, number: 'INST26/SYNTHETIC-CREDIT', series: 'INST',
        date: '2026-11-01', clientName: 'Cliente sintético', idCliente: 1969, base: '-4170.00', total: '-5045.70' }],
    purchases: [], links: [], draxtonIds: [],
    contractsByMonth: { '2026-01': [{ product: 'Servicios IT', contractCode: '5125', income: 5166.67,
      rawCost: 0, estimatedCost: 0, pendingCost: true, hasCost: false, businessIdentity: 'IT_EXTERNO' }] },
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true,
      bookCount: 4, bookDateMax: '2026-11-01', relationshipCount: 0 },
  };
  return buildBusinessBlocks(input);
}
function assertKeys(row: object, expected: string[]) { assert.deepEqual(Object.keys(row).sort(), expected); }
function assertMetadataEqual(a: any, b: any) {
  assert.deepEqual(b.blocks.map((r: any) => r.id), blockIds);
  for (let i = 0; i < 5; i++) assert.deepEqual(b.blocks[i].draxtonTelecomSubgroups, a.blocks[i].draxtonTelecomSubgroups);
  assert.deepEqual(b.reconciliation.invoicePolicy, a.reconciliation.invoicePolicy);
  assert.deepEqual(b.reconciliation.it5125Repartition, a.reconciliation.it5125Repartition);
}

test('PR18 public detail and strict summary retain identical metadata in twelve months, selected and YTD', () => {
  const original = fixture(), before = JSON.stringify(original);
  const detail = toBusinessBlocksPublicDTO(original);
  for (const presentation of [false, true]) {
    const summary = projectPublicSummary(original, presentation);
    assert.deepEqual(summary.source!.pr18, detail.source.pr18);
    assertKeys(summary.source!.pr18, sourceKeys);
    assert.equal(summary.source!.pr18.policy, PR18_INVOICE_POLICY);
    assert.equal(summary.source!.pr18.policyHash, PR18_INVOICE_POLICY_HASH);
    assert.equal(summary.source!.pr18.excludedIncome, 3027.07);
    assertMetadataEqual(detail.selected, summary.selected);
    assertMetadataEqual(detail.ytd, summary.ytd);
    detail.months.forEach((row, i) => assertMetadataEqual(row, summary.months[i]));
    const telecom = summary.selected.blocks[1].draxtonTelecomSubgroups!;
    assert.deepEqual(telecom.map(r => [r.id, r.income, r.recurring, r.contractCode]), [
      ['DRAXTON_TELECOM_RECURRENTE', 3027.07, true, '5757'], ['DRAXTON_TELECOM_PUNTUAL', 137, false, '5757'],
    ]);
    telecom.forEach(row => assertKeys(row, telecomKeys));
    assertKeys(summary.selected.reconciliation.invoicePolicy!, policyKeys);
    assert.equal(summary.selected.reconciliation.invoicePolicy!.sourceHeaderCount, 2);
    assert.equal(summary.selected.reconciliation.invoicePolicy!.includedHeaderCount, 1);
    assert.equal(summary.selected.reconciliation.invoicePolicy!.excludedHeaderCount, 1);
    assertKeys(summary.months[0].reconciliation.it5125Repartition!, repartitionKeys);
    assert.deepEqual(summary.months[0].reconciliation.it5125Repartition, {
      excludedExternalIncome: 5166.67, ioResidualIncrease: 5166.67, draxtonLedgerAddedIncome: 0, totalIncomeChange: 0,
    });
    assert.deepEqual(projectPublicSummary(detail, presentation), summary);
    assert.deepEqual(validatePublicSummary(clone(summary)), summary);
  }
  assert.equal(JSON.stringify(original), before);
});

test('all new nested allowlists discard documents, excluded documents, decisions, sale IDs and arbitrary private fields', () => {
  const original: any = fixture();
  original.documents = [{ id: PRIVATE, customer: PRIVATE, employeeId: PRIVATE }];
  original.privateData = { password: PRIVATE };
  original.source.pr18.decisions = [{ saleId: PRIVATE, decision: { secret: PRIVATE } }];
  original.source.pr18.saleIds = [PRIVATE];
  original.source.pr18.privateData = PRIVATE;
  original.source.privateData = PRIVATE;
  for (const period of [...original.months, original.selected, original.ytd]) {
    for (const group of period.blocks[1].draxtonTelecomSubgroups ?? []) {
      group.documents = [PRIVATE]; group.saleIds = [PRIVATE]; group.clientName = PRIVATE;
      group.privateData = { employeeCosts: PRIVATE };
    }
    if (period.reconciliation.invoicePolicy) {
      period.reconciliation.invoicePolicy.excludedDocuments = [PRIVATE];
      period.reconciliation.invoicePolicy.decisions = [{ saleId: PRIVATE }];
      period.reconciliation.invoicePolicy.privateData = PRIVATE;
    }
    if (period.reconciliation.it5125Repartition) {
      period.reconciliation.it5125Repartition.documents = [PRIVATE];
      period.reconciliation.it5125Repartition.privateData = PRIVATE;
    }
  }
  const before = JSON.stringify(original);
  for (const dto of [toBusinessBlocksPublicDTO(original), projectPublicSummary(original), projectPublicSummary(original, true)]) {
    assert.doesNotMatch(JSON.stringify(dto), /PROJECTION_PRIVATE_SENTINEL|"documents"|excludedDocuments|"decisions"|saleIds|saleId|privateData|employeeCosts|clientName/);
  }
  assert.equal(JSON.stringify(original), before);
});

test('strict summary rejects private fields at every new nesting level instead of silently stripping them', () => {
  const base = projectPublicSummary(fixture());
  const attacks: ((row: any) => void)[] = [
    row => { row.source.privateData = PRIVATE; },
    row => { row.source.pr18.decisions = [{ saleId: PRIVATE }]; },
    row => { row.source.pr18.saleIds = [PRIVATE]; },
    row => { row.source.pr18.documents = [PRIVATE]; },
    row => { row.selected.reconciliation.invoicePolicy.excludedDocuments = [PRIVATE]; },
    row => { row.selected.reconciliation.invoicePolicy.decisions = []; },
    row => { row.months[0].reconciliation.it5125Repartition.documents = [PRIVATE]; },
    row => { row.ytd.reconciliation.it5125Repartition.employeeCosts = 123; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].documents = [PRIVATE]; },
    row => { row.ytd.blocks[1].draxtonTelecomSubgroups[1].saleId = PRIVATE; },
    row => { row.months[3].blocks[1].draxtonTelecomSubgroups[0].privateData = PRIVATE; },
  ];
  for (const attack of attacks) { const row: any = clone(base); attack(row); assert.throws(() => validatePublicSummary(row)); }
  const period: any = clone(base.selected);
  period.reconciliation.invoicePolicy.excludedDocuments = [];
  assert.throws(() => validatePublicSummaryPeriod(period));
});

test('signed negative amounts, zero non-addition invariants and null costs survive without coercion or arithmetic', () => {
  const original: any = fixture();
  for (const period of [...original.months, original.selected, original.ytd]) {
    for (const group of period.blocks[1].draxtonTelecomSubgroups ?? []) group.income = group.recurring ? -3027.07 : -137;
    if (period.reconciliation.invoicePolicy) period.reconciliation.invoicePolicy.excludedIncome = -3027.07;
    if (period.reconciliation.it5125Repartition) {
      period.reconciliation.it5125Repartition.excludedExternalIncome = -5166.67;
      period.reconciliation.it5125Repartition.ioResidualIncrease = -5166.67;
    }
  }
  original.source.pr18.excludedIncome = -3027.07;
  const before = JSON.stringify(original), detail = toBusinessBlocksPublicDTO(original), summary = projectPublicSummary(original);
  assert.equal(summary.source!.pr18.excludedIncome, -3027.07);
  assert.equal(detail.source.pr18!.excludedIncome, -3027.07);
  assert.equal(summary.selected.blocks[1].draxtonTelecomSubgroups![0].income, -3027.07);
  assert.equal(summary.selected.blocks[1].draxtonTelecomSubgroups![1].income, -137);
  assert.equal(summary.selected.reconciliation.invoicePolicy!.excludedIncome, -3027.07);
  assert.equal(summary.months[0].reconciliation.it5125Repartition!.excludedExternalIncome, -5166.67);
  assert.equal(summary.months[0].reconciliation.it5125Repartition!.ioResidualIncrease, -5166.67);
  assert.equal(summary.months[0].reconciliation.it5125Repartition!.draxtonLedgerAddedIncome, 0);
  assert.equal(summary.months[0].reconciliation.it5125Repartition!.totalIncomeChange, 0);
  assert.equal(summary.months[10].blocks[4].income, -4170);
  assert.equal(summary.months[10].blocks[4].cost, -3836.4);
  assert.equal(summary.selected.blocks[1].cost, null);
  assertMetadataEqual(detail.selected, summary.selected);
  assertMetadataEqual(detail.ytd, summary.ytd);
  detail.months.forEach((row, i) => assertMetadataEqual(row, summary.months[i]));
  assert.equal(JSON.stringify(original), before);
});

test('telecom IDs use their own strict schema and cannot become a sixth business or an installation subgroup', () => {
  const base = projectPublicSummary(fixture());
  const attacks: ((row: any) => void)[] = [
    row => { row.selected.blocks[0].id = 'DRAXTON_TELECOM_RECURRENTE'; },
    row => { row.selected.blocks.push(row.selected.blocks[1]); },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].id = 'DRAXTON_RECURRENTE'; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[1].id = 'INSTALACIONES_DRAXTON'; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].contractCode = '5125'; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].recurring = 'true'; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups.push(row.selected.blocks[1].draxtonTelecomSubgroups[0]); },
    row => { row.selected.blocks[1].installationSubgroups = [{ ...row.selected.blocks[1], id: 'DRAXTON_TELECOM_PUNTUAL', draxtonTelecomSubgroups: undefined }]; },
  ];
  for (const attack of attacks) { const row: any = clone(base); attack(row); assert.throws(() => validatePublicSummary(row)); }
});

test('metadata schema rejects malformed hashes/counts/non-finite numbers, nonzero additions and partial objects', () => {
  const base = projectPublicSummary(fixture());
  const attacks: ((row: any) => void)[] = [
    row => { row.source.pr18.policyHash = 'not-a-hash'; },
    row => { row.source.pr18.excludedHeaderCount = -1; },
    row => { row.source.pr18.excludedIncome = Number.POSITIVE_INFINITY; },
    row => { delete row.source.pr18.policy; },
    row => { row.selected.reconciliation.invoicePolicy.sourceHeaderCount = 1.5; },
    row => { row.selected.reconciliation.invoicePolicy.includedHeaderCount = -1; },
    row => { row.selected.reconciliation.invoicePolicy.excludedIncome = '3027.07'; },
    row => { row.selected.reconciliation.invoicePolicy.reason = null; },
    row => { row.months[0].reconciliation.it5125Repartition.ioResidualIncrease = Number.NaN; },
    row => { row.months[0].reconciliation.it5125Repartition.draxtonLedgerAddedIncome = 1; },
    row => { row.months[0].reconciliation.it5125Repartition.totalIncomeChange = -1; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].income = null; },
    row => { row.selected.blocks[1].draxtonTelecomSubgroups[0].income = Number.NaN; },
    row => { delete row.selected.blocks[1].draxtonTelecomSubgroups[0].label; },
  ];
  for (const attack of attacks) { const row: any = clone(base); attack(row); assert.throws(() => validatePublicSummary(row)); }
});

test('older engine fixtures and summaries remain valid with every PR18 field absent', () => {
  const original: any = clone(fixture());
  delete original.source.pr18;
  for (const period of [...original.months, original.selected, original.ytd]) {
    delete period.reconciliation.invoicePolicy;
    delete period.reconciliation.it5125Repartition;
    for (const block of period.blocks) delete block.draxtonTelecomSubgroups;
  }
  const detail = toBusinessBlocksPublicDTO(original), summary = projectPublicSummary(original);
  assert.doesNotMatch(JSON.stringify(detail), /"pr18"|"invoicePolicy"|"it5125Repartition"|"draxtonTelecomSubgroups"/);
  assert.equal(summary.source, undefined);
  assert.equal(summary.selected.reconciliation.invoicePolicy, undefined);
  assert.deepEqual(validatePublicSummary(clone(summary)), summary);
  assert.deepEqual(validatePublicSummaryPeriod(clone(summary.selected)), summary.selected);
  assert.deepEqual(projectPublicSummary(detail), summary);
});

test('fast-summary selected and YTD retain the same strict safe metadata as the detail projection', () => {
  const original = fixture(), detail = toBusinessBlocksPublicDTO(original);
  const transport = prepareFastSummary(original,
    { id: '00000000-0000-4000-8000-000000000001', version: 1, sourceHash: 'a'.repeat(64) },
    '1', '2026-12-06T17:00:00.000Z');
  assertMetadataEqual(detail.selected, transport.selected);
  assertMetadataEqual(detail.ytd, transport.ytd);
  assert.deepEqual(validateFastSummary(clone(transport)), transport);
  assert.doesNotMatch(JSON.stringify(transport), /"documents"|excludedDocuments|"decisions"|"saleId"|"saleIds"/);
});
