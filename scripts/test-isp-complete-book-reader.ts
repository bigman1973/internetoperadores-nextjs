import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  readIspCompleteBook, completeBookCalendarPeriods, completeBookDecimal, completeBookDocumentKey,
  ISP_OBSERVED_BOOK_NORMALIZERS,
  type CompleteBookClient, type CompleteBookContract, type CompleteBookInvoice, type CompleteBookLine,
  type CompleteBookManifest, type CompleteBookNormalizers, type CompleteBookPage, type CompleteBookPlan,
  type CompleteBookSourceRevision, type CompleteBookTransport, type CompleteBookCheckpoint,
} from '../lib/area1/isp-complete-book-reader';

// Canonical fixture-only DTOs; NOT an invented API upstream schema/accreditation.
const asOf = '2027-02-15';
const client: CompleteBookClient = { id: '14', remoteId: '700', code: '000014', state: 'ACTIVE' };
const contract: CompleteBookContract = { id: '84', code: 'C-0009', clientRemoteId: '700', state: 'ACTIVE', validFrom: '2026-01-01', validThrough: null, openEnd: true };
const line = (patch: Partial<CompleteBookLine> = {}): CompleteBookLine => ({ lineId: 'L-1', contractId: '84', contractCode: 'C-0009', quantity: '3', unitPrice: '0.1', discountKind: 'NONE', ...patch });
const invoice = (number = 'F26/1', date = '2026-12-01', patch: Partial<CompleteBookInvoice> = {}): CompleteBookInvoice => ({
  number, date, documentType: 'Factura Ventas', series: 'F', client: { namespace: 'REMOTE', id: '700', code: '000014' },
  state: 'ISSUED', baseNet: '0.3', lines: [line()], detailExhaustive: true, ...patch,
});
const evidence = Object.fromEntries(['clientIdentity', 'clientLifecycle', 'contractIdentity', 'contractLifecycle', 'invoiceIdentity', 'invoiceState', 'invoiceClient', 'lineContract', 'money', 'detail'].map(k => [k, `OFFLINE_FIXTURE_${k}`]));
const normalizers: CompleteBookNormalizers = {
  version: 'SYNTHETIC_ONLY_V1', evidence,
  client: row => ({ value: row.value as CompleteBookClient }),
  contract: row => ({ value: row.value as CompleteBookContract }),
  invoice: row => ({ value: row.value as CompleteBookInvoice }),
};
const revision = (date = asOf): CompleteBookSourceRevision => ({ revision: 'OFFLINE_R1', evidence: 'OFFLINE_CENSUS_ONLY', freshness: { asOfDate: date, state: 'FRESH', evidence: 'OFFLINE_FRESHNESS_ONLY' } });
const page = (values: readonly unknown[] = [], patch: Partial<CompleteBookPage> = {}): CompleteBookPage => ({ records: values.map(value => ({ value })), receivedRecords: values.length, http: 200, envelope: values.length ? 'ARRAY' : 'TERMINAL_MESSAGE', truncated: false, ...patch });
type Fixtures = { clients: CompleteBookClient[]; contracts: CompleteBookContract[]; periods: Record<string, CompleteBookInvoice[][]> };
const defaults = (): Fixtures => ({ clients: [client], contracts: [contract], periods: { '2026-12': [[invoice()]], '2027-01': [[invoice('F27/1', '2027-01-01')]] } });
function setup(f: Fixtures = defaults(), overrides: Partial<CompleteBookPlan> = {}) {
  const plan: CompleteBookPlan = { periods: Object.keys(f.periods), asOf, ...overrides };
  const calls: Array<{ operation: string; page: number; period?: string }> = [];
  const transport: CompleteBookTransport = { async readBookPage(operation, request) {
    calls.push({ operation, page: request.pagina, ...(request.periodo ? { period: request.periodo } : {}) });
    if (operation !== 'facturas_avanzadas') {
      assert.deepEqual(request, { pagina: request.pagina });
      return page(request.pagina === (plan.pageBase ?? 0) ? operation === 'clientes' ? f.clients : f.contracts : []);
    }
    assert.equal(request.campos, 'billed-match-v2'); assert.equal(request.mostrar, 25);
    return page(f.periods[request.periodo!]?.[request.pagina - (plan.pageBase ?? 0)] ?? []);
  } };
  const manifest: CompleteBookManifest = { ...revision(), clients: f.clients.map(c => c.id), contracts: f.contracts.map(c => c.id),
    periods: plan.periods.map(period => ({ ...revision(), period, documentKeys: [...new Set((f.periods[period] ?? []).flat().map(completeBookDocumentKey))], series: [...new Set((f.periods[period] ?? []).flat().map(i => i.series!))], allSeries: true })) };
  return { plan, transport, normalizers, manifest, calls };
}
const has = (r: Awaited<ReturnType<typeof readIspCompleteBook>>, code: string) => r.missing.some(i => i.code === code);

test('explicit calendar months cross 2026/2027, Madrid date is caller-owned, no rolling days', () => {
  assert.deepEqual(completeBookCalendarPeriods('2027-02-15'), ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
  assert.deepEqual(completeBookCalendarPeriods('2027-01-31', 2), ['2026-12', '2027-01']);
  assert.throws(() => completeBookCalendarPeriods('2027-02-29'), /BOOK_CALENDAR_INVALID/);
  assert.throws(() => completeBookCalendarPeriods('2027-01-01', 0), /BOOK_CALENDAR_INVALID/);
  assert.equal(completeBookDecimal('0000.3000'), '0.3'); assert.equal(completeBookDecimal('-0.000'), '0');
  for (const v of [0.1, 3, '0,3', '1e-3', null, '1.000.00']) assert.equal(completeBookDecimal(v), null);
});

test('multiple pages, periods, all series and exact negative credit amounts, ID != code', async () => {
  const f = defaults();
  f.periods['2026-12'].push([invoice('INST26/1', '2026-12-02', { series: 'INST' })]);
  f.periods['2027-01'].push([invoice('R27/1', '2027-01-02', { series: 'R', documentType: 'Factura Rectificativa Ventas', baseNet: '-0.3', lines: [line({ quantity: '-3' })] })]);
  const o = setup(f), r = await readIspCompleteBook(o);
  assert.equal(r.complete, true); assert.equal(r.state, 'COMPLETE_KNOWN_BOOK');
  assert.deepEqual(r.missing, []); assert.equal(r.invoices.length, 4);
  assert.deepEqual(r.invoices.map(i => i.incomeNetDecimalExact), ['0.3', '0.3', '0.3', '-0.3']);
  assert.deepEqual(r.invoices.map(i => i.incomeNetCents), ['30', '30', '30', '-30']);
  assert.deepEqual(r.clients, [client]); assert.deepEqual(r.activeContracts, [contract]);
  assert.equal(r.scopes.length, 4); assert.equal(r.pagesThisRun, 10);
  assert.deepEqual(o.calls.filter(c => c.period).map(c => [c.period, c.page]), [['2026-12', 0], ['2026-12', 1], ['2026-12', 2], ['2027-01', 0], ['2027-01', 1], ['2027-01', 2]]);
  assert.equal(r.snapshotAtomic, false); assert.equal(r.dailyConnected, false); assert.equal(r.productionReady, false);
  assert.equal(r.ispWrites, 0); assert.equal(r.databaseWrites, 0);
});

test('quantity, amount and percent discounts conserve full precision and round cents once', async () => {
  const f = defaults();
  f.periods['2026-12'] = [[invoice('F26/P', '2026-12-01', { baseNet: '0.299999', lines: [line({ discountKind: 'AMOUNT', discountAmount: '0.000001' })] }),
    invoice('F26/D', '2026-12-02', { baseNet: '0.225', lines: [line({ discountKind: 'PERCENT', discountPercent: '25' })] })]];
  const r = await readIspCompleteBook(setup(f));
  assert.equal(r.complete, true); assert.deepEqual(r.invoices.slice(0, 2).map(i => [i.incomeNetDecimalExact, i.incomeNetCents]), [['0.299999', '30'], ['0.225', '23']]);
  assert.equal(r.invoices[0].invoice.lines![0].discountAmount, '0.000001');
});

test('interrupt/read failure resumes exact uncommitted page without multiplying income', async () => {
  const f = defaults(); f.periods['2026-12'].push([invoice('INST26/2', '2026-12-03', { series: 'INST' })]);
  const o = setup(f), base = o.transport; let broken = false;
  const transport: CompleteBookTransport = { readBookPage: async (operation, request) => {
    if (!broken && operation === 'facturas_avanzadas' && request.periodo === '2026-12' && request.pagina === 1) { broken = true; throw new Error('PRIVATE_TOKEN_DO_NOT_RETURN'); }
    return base.readBookPage(operation, request);
  } };
  const saved: CompleteBookCheckpoint[] = [];
  const partial = await readIspCompleteBook({ ...o, transport, checkpoint: async state => { saved.push(state); } });
  assert.equal(partial.failure, 'BOOK_READ_OR_CHECKPOINT_FAILED'); assert.equal(partial.complete, false);
  assert.equal(partial.checkpoint.scopes[2].nextPage, 1); assert.equal(partial.invoices.length, 1);
  assert.ok(!JSON.stringify(partial).includes('PRIVATE_TOKEN')); assert.equal(saved.at(-1)!.scopes[2].nextPage, 1);
  o.calls.length = 0;
  const resumed = await readIspCompleteBook({ ...o, resume: JSON.parse(JSON.stringify(partial.checkpoint)) });
  assert.equal(resumed.complete, true); assert.equal(resumed.invoices.length, 3);
  assert.deepEqual(o.calls[0], { operation: 'facturas_avanzadas', period: '2026-12', page: 1 });
  assert.equal(resumed.invoices.filter(i => i.key === partial.invoices[0].key).length, 1);
});

test('bounded execution checkpoints are deep copies; changed plan/revision rejects resume', async () => {
  const o = setup();
  const r = await readIspCompleteBook({ ...o, maxPagesThisRun: 1, checkpoint: async cp => { (cp.clients as CompleteBookClient[]).length = 0; } });
  assert.equal(r.clients.length, 1); assert.equal(r.state, 'PROVISIONAL'); assert.equal(r.failure, 'BOOK_PAGE_BUDGET_EXHAUSTED');
  const resumed = await readIspCompleteBook({ ...o, resume: r.checkpoint }); assert.equal(resumed.complete, true);
  await assert.rejects(readIspCompleteBook({ ...o, plan: { ...o.plan, asOf: '2027-02-16' }, resume: r.checkpoint }), /BOOK_CHECKPOINT_INVALID/);
  await assert.rejects(readIspCompleteBook({ ...o, manifest: { ...o.manifest, revision: 'OFFLINE_R2' }, resume: r.checkpoint }), /BOOK_CHECKPOINT_INVALID/);
  const corrupted = JSON.parse(JSON.stringify(r.checkpoint)); corrupted.scopes[0].nextPage = 7;
  await assert.rejects(readIspCompleteBook({ ...o, resume: corrupted }), /BOOK_CHECKPOINT_CURSOR_INVALID/);
});

test('terminal/empty is traversal only: no manifest means provisional, missing never fabricated zero', async () => {
  const o = setup(), r = await readIspCompleteBook({ ...o, manifest: undefined });
  assert.equal(r.state, 'PROVISIONAL'); assert.equal(r.complete, false); assert.ok(r.scopes.every(s => s.terminalObserved));
  assert.ok(has(r, 'BOOK_MANIFEST_OR_CENSUS_MISSING')); assert.equal(r.invoices[0].incomeNetDecimalExact, '0.3');
  const empty = setup({ clients: [], contracts: [], periods: { '2027-01': [] } });
  const unproven = await readIspCompleteBook({ ...empty, manifest: undefined });
  assert.equal(unproven.complete, false); assert.deepEqual(unproven.invoices, []);
  const proved = await readIspCompleteBook(empty); assert.equal(proved.complete, true); assert.deepEqual(proved.invoices, []);
  const missing = await readIspCompleteBook({ ...empty, manifest: { ...empty.manifest, clients: ['MISSING_CLIENT'] } });
  assert.equal(missing.complete, false); assert.ok(missing.missing.some(i => i.code === 'BOOK_MANIFEST_ID_MISSING' && i.key === 'MISSING_CLIENT'));
});

test('known monthly all-series manifest and freshness are separate from source terminal', async () => {
  const o = setup(), absent = completeBookDocumentKey(invoice('OTHER/1', '2027-01-10', { series: 'OTHER' }));
  const manifest = { ...o.manifest, periods: o.manifest.periods.map(p => p.period === '2027-01' ? { ...p, documentKeys: [...p.documentKeys, absent], series: [...p.series, 'OTHER'] } : p) };
  const r = await readIspCompleteBook({ ...o, manifest }); assert.equal(r.complete, false);
  assert.ok(r.missing.some(i => i.key === absent && i.code === 'BOOK_MANIFEST_ID_MISSING'));
  const stale = await readIspCompleteBook({ ...o, manifest: { ...o.manifest, periods: o.manifest.periods.map(p => ({ ...p, freshness: { ...p.freshness, state: 'STALE' } })) } });
  assert.ok(has(stale, 'BOOK_PERIOD_FRESHNESS_UNVERIFIED')); assert.equal(stale.complete, false);
  const wrongDate = await readIspCompleteBook({ ...o, manifest: { ...o.manifest, freshness: { ...o.manifest.freshness, asOfDate: '2027-02-14' } } });
  assert.ok(has(wrongDate, 'BOOK_CENSUS_FRESHNESS_UNVERIFIED'));
});

test('client ISP_ID and REMOTE namespaces explicit; ID-as-code and local PK never guessed', async () => {
  const f = defaults(); f.periods['2026-12'][0][0] = invoice('F26/1', '2026-12-01', { client: { namespace: 'ISP_ID', id: '14', code: '000014' } });
  assert.equal((await readIspCompleteBook(setup(f))).complete, true);
  for (const ref of [{ namespace: 'REMOTE' as const, id: '700', code: '700' }, { namespace: 'ISP_ID' as const, id: '700', code: '000014' }, { namespace: 'ISP_ID' as const, id: 'LOCAL_PK_999', code: '000014' }]) {
    f.periods['2026-12'][0][0] = invoice('F26/1', '2026-12-01', { client: ref });
    const r = await readIspCompleteBook(setup(f)); assert.equal(r.invoices[0].incomeNetDecimalExact, null); assert.ok(has(r, 'BOOK_DOCUMENT_CLIENT_ID_CODE_UNRESOLVED'));
  }
  f.periods['2026-12'][0][0] = invoice('F26/1', '2026-12-01', { lines: [line({ contractCode: '84' })] });
  const r = await readIspCompleteBook(setup(f)); assert.ok(has(r, 'BOOK_LINE_CONTRACT_ID_CODE_UNRESOLVED')); assert.equal(r.invoices[0].incomeNetDecimalExact, null);
});

test('discharged contracts never enter the current census; historical validity remains explicit', async () => {
  const f = defaults(); f.contracts = [{ ...contract, state: 'INACTIVE', openEnd: false, validThrough: '2026-12-31' }];
  const r = await readIspCompleteBook(setup(f)); assert.deepEqual(r.activeContracts, []);
  assert.equal(r.contracts[0].state, 'INACTIVE'); assert.equal(r.invoices[0].incomeNetDecimalExact, '0.3');
  assert.equal(r.invoices[1].incomeNetDecimalExact, null); assert.ok(has(r, 'BOOK_LINE_OUTSIDE_CONTRACT_VALIDITY'));
  f.contracts = [{ ...contract, state: 'CANCELLED', openEnd: false, validThrough: '2026-12-31' }];
  const cancelled = await readIspCompleteBook(setup(f)); assert.deepEqual(cancelled.activeContracts, []); assert.equal(cancelled.contracts[0].state, 'CANCELLED');
});

test('current census means no discharge date, independently of start, contract state or client state; no mutation', async () => {
  for (const state of ['ACTIVE', 'INACTIVE', 'CANCELLED', 'UNKNOWN'] as const) {
    const f = defaults();
    f.contracts = [{ ...contract, state, validFrom: '2027-03-01' }];
    f.clients = [{ ...client, state: 'INACTIVE' }];
    const before = JSON.stringify(f), r = await readIspCompleteBook(setup(f));
    assert.deepEqual(r.activeContracts, f.contracts);
    assert.equal(r.contracts[0].state, state); assert.equal(r.clients[0].state, 'INACTIVE');
    assert.equal(JSON.stringify(f), before);
    assert.ok(r.invoices.every(i => i.incomeNetDecimalExact === null));
    assert.ok(has(r, 'BOOK_LINE_OUTSIDE_CONTRACT_VALIDITY'));
  }
});

test('ACTIVE contracts with a discharge date at or after asOf are not current; historical invoices stay valid', async () => {
  for (const validThrough of [asOf, '2027-03-01']) {
    const f = defaults(); f.contracts = [{ ...contract, openEnd: false, validThrough }];
    const r = await readIspCompleteBook(setup(f));
    assert.equal(r.complete, true); assert.deepEqual(r.missing, []);
    assert.deepEqual(r.activeContracts, []); assert.deepEqual(r.contracts, f.contracts);
    assert.equal(r.contracts[0].state, 'ACTIVE');
    assert.deepEqual(r.invoices.map(i => i.reasons), [[], []]);
    assert.deepEqual(r.invoices.map(i => i.incomeNetDecimalExact), ['0.3', '0.3']);
    assert.deepEqual(r.invoices.map(i => i.incomeNetCents), ['30', '30']);
  }
});

test('cancelled/draft/duplicate/unsafe/unknown documents and duplicate source identities never income', async () => {
  const f = defaults(); f.periods['2026-12'] = [[...(['CANCELLED', 'DRAFT', 'DUPLICATE', 'UNSAFE', 'UNKNOWN'] as const).map((state, i) => invoice(`F26/${i + 1}`, '2026-12-01', { state }))]];
  const r = await readIspCompleteBook(setup(f));
  assert.ok(r.invoices.slice(0, 5).every(i => i.incomeNetDecimalExact === null && i.incomeNetCents === null));
  assert.ok(has(r, 'BOOK_DOCUMENT_STATE_UNSAFE')); assert.equal(r.complete, false);
  f.periods['2026-12'] = [[invoice()], [invoice('F26/1', '2026-12-01', { baseNet: '0.6', lines: [line({ quantity: '6' })] })]];
  const duplicates = await readIspCompleteBook(setup(f)); assert.ok(has(duplicates, 'BOOK_DOCUMENT_DUPLICATE'));
  assert.ok(duplicates.invoices.slice(0, 2).every(i => i.incomeNetDecimalExact === null));
  // Different identity, equal price/text/net: neither may collapse into the other.
  f.periods['2026-12'] = [[invoice(), invoice('F26/2')]]; const equalMoney = await readIspCompleteBook(setup(f));
  assert.equal(equalMoney.complete, true); assert.equal(equalMoney.invoices.length, 3);
});

test('missing details, quantities, discount meaning and precision never produce accepted zero', async () => {
  const patches: Partial<CompleteBookInvoice>[] = [
    { lines: null, detailExhaustive: false }, { baseNet: null }, { lines: [line({ quantity: null })] },
    { lines: [line({ discountKind: 'UNKNOWN' })] }, { lines: [line({ discountKind: 'AMOUNT', discountAmount: null })] },
    { baseNet: '0.30', lines: [line({ quantity: '3.00001' })] }, { lines: [line(), line()] },
    { lines: [line({ unitPrice: 0.1 as unknown as string })] },
  ];
  for (const patch of patches) {
    const f = defaults(); f.periods['2026-12'] = [[invoice('F26/1', '2026-12-01', patch)]];
    const r = await readIspCompleteBook(setup(f)); assert.equal(r.complete, false);
    assert.ok(r.invoices.find(i => i.invoice.number === 'F26/1' && i.invoice.date === '2026-12-01')?.incomeNetDecimalExact == null);
    assert.ok(r.missing.length > 0);
  }
});

test('emission after supplied Madrid asOfDate is blocked and never incorporated', async () => {
  const f = defaults(); f.periods = { '2027-02': [[invoice('F27/9', '2027-02-16')]] };
  const r = await readIspCompleteBook(setup(f)); assert.ok(has(r, 'BOOK_DOCUMENT_AFTER_AS_OF')); assert.equal(r.invoices[0].incomeNetDecimalExact, null);
});

test('default observed adapters explicitly block unaccredited states/series/vigencies; generic totals not net', async () => {
  const plan = { periods: ['2026-12'], asOf: '2026-12-31' };
  const transport: CompleteBookTransport = { readBookPage: async (op, p) => {
    const records = p.pagina ? [] : op === 'clientes' ? [{ id: '14', clienteid: '700', codigo: '000014', activo: 1 }] : op === 'contratos_todos' ?
      [{ id: '84', clienteid: '700', numero_contrato: 'C-0009', estado: 'active' }] :
      [{ id: '700', factura: 'F26/1', fecha: '2026-12-01', base_imponible: '0.3', estado: 'paid', serie: 'F',
        lineas_facturas: [{ id_contrato: '84', contrato: 'C-0009', cantidad: '3', precio: '0.1', total: '99', importe_remesar: '99' }] }];
    return { records, envelope: records.length ? 'ARRAY' : 'TERMINAL_MESSAGE', truncated: false };
  } };
  const r = await readIspCompleteBook({ plan, transport }); assert.equal(r.state, 'BLOCKED'); assert.equal(r.complete, false);
  assert.deepEqual(r.activeContracts, []); assert.equal(r.invoices[0].incomeNetDecimalExact, null);
  assert.equal(r.invoices[0].invoice.series, null); assert.equal(r.invoices[0].invoice.state, 'UNKNOWN');
  assert.equal(r.invoices[0].invoice.lines![0].explicitNet, undefined); assert.ok(has(r, 'CONTRACT_LIFECYCLE_UNACCREDITED'));
  assert.ok(has(r, 'DOCUMENT_STATE_UNACCREDITED')); assert.ok(has(r, 'BOOK_EVIDENCE_MONEY_MISSING'));
  const normalization = ISP_OBSERVED_BOOK_NORMALIZERS.invoice({ factura: 'F26/1', fecha: '2026-12-01', total: '99' }, '2026-12');
  assert.equal(normalization.value!.baseNet, null); assert.equal(normalization.value!.lines, null);
});

test('invalid/truncated pages, finite limits, unsafe normalizers/accessors and duplicate identities cannot certify', async () => {
  const o = setup(); let calls = 0;
  const r = await readIspCompleteBook({ ...o, transport: { readBookPage: async () => { calls++; return page([client], { truncated: true }); } } });
  assert.equal(calls, 1); assert.equal(r.failure, 'BOOK_PAGE_INVALID'); assert.equal(r.checkpoint.scopes[0].nextPage, 0);
  const limited = await readIspCompleteBook({ ...o, plan: { ...o.plan, maxPage: 0 } }); assert.equal(limited.failure, 'BOOK_FINITE_PAGE_LIMIT');
  let invoked = false;
  const raw = Object.defineProperty({}, 'value', { get() { invoked = true; return client; } });
  const accessor = await readIspCompleteBook({ ...o, transport: { readBookPage: async (_op, p) => ({ records: p.pagina ? [] : [raw], envelope: 'ARRAY' }) } });
  assert.equal(invoked, false); assert.equal(accessor.complete, false); assert.ok(has(accessor, 'BOOK_NORMALIZATION_FAILED'));
  const f = defaults(); f.clients.push({ ...client, remoteId: 'OTHER', code: 'OTHER' });
  // Explicit duplicate census is invalid before reading (do not silently first-win).
  await assert.rejects(readIspCompleteBook(setup(f)), /BOOK_MANIFEST_INVALID/);
  const unsealed = setup(f); const duplicate = await readIspCompleteBook({ ...unsealed, manifest: undefined });
  assert.ok(has(duplicate, 'BOOK_CLIENT_ID_DUPLICATE')); assert.equal(duplicate.invoices[0].incomeNetDecimalExact, null);
});

test('reader source has no runtime transport import, publisher, persistence or activation', () => {
  const source = fs.readFileSync('lib/area1/isp-complete-book-reader.ts', 'utf8');
  assert.ok(source.includes("import type { IspBookPage }"));
  for (const forbidden of [/\bprocess\.env\b/, /\bfetch\s*\(/, /\bcreateIspAdvancedClient\s*\(/, /\bsetInterval\s*\(/, /from ['"].*(?:prisma|daily-observability|daily-runtime|isp-write)/]) assert.ok(!forbidden.test(source), String(forbidden));
});

test('stable prepared CRM DTO: revision/capture identity, explicit timestamps, exact client/month net', async () => {
  const f = defaults(); f.periods['2027-01'].push([invoice('R27/1', '2027-01-02', { series: 'R', documentType: 'Factura Rectificativa Ventas', baseNet: '-0.1', lines: [line({ quantity: '-1' })] })]);
  const o = setup(f), r = await readIspCompleteBook({ ...o, preparedAt: '2027-02-15T11:00:00+01:00' });
  assert.equal(r.preparedAt, '2027-02-15T11:00:00+01:00'); assert.equal(r.asOfDate, asOf);
  assert.deepEqual(r.clientPeriods.map(p => [p.ispClienteId, p.ispClienteRemoteId, p.ispClienteCodigo, p.period, p.identidadVerificada, p.coverage, p.baseNeta, p.documentoCount]),
    [['14', '700', '000014', '2026-12', true, 'COMPLETA', '0.3', 1], ['14', '700', '000014', '2027-01', true, 'COMPLETA', '0.2', 2]]);
  assert.ok(r.clientPeriods.every(p => /^[a-f0-9]{64}$/.test(p.manifestIdentity!) && p.captureIdentity === r.checkpoint.configKey));
  const resumed = await readIspCompleteBook({ ...o, resume: r.checkpoint, preparedAt: '2027-02-15T12:00:00+01:00' });
  assert.equal(resumed.pagesThisRun, 0); assert.deepEqual(resumed.clientPeriods, r.clientPeriods);
  const partial = await readIspCompleteBook({ ...o, maxPagesThisRun: 2 });
  assert.ok(partial.clientPeriods.every(p => p.coverage === 'PARCIAL' && p.baseNeta === null && p.documentoCount === null));
  const absent = await readIspCompleteBook({ ...o, manifest: undefined });
  assert.ok(absent.clientPeriods.every(p => p.coverage === 'NO_VERIFICABLE' && p.baseNeta === null && p.manifestIdentity === null));
  assert.equal(absent.preparedAt, null);
  await assert.rejects(readIspCompleteBook({ ...o, preparedAt: 'NOT_A_TIMESTAMP' }), /BOOK_PREPARED_AT_INVALID/);
});

test('normalizer blocker revokes document revenue even when normalized amounts are computable', async () => {
  const o = setup(), adapter: CompleteBookNormalizers = { ...normalizers, invoice: row => ({ value: row.value as CompleteBookInvoice, blockers: ['SYNTHETIC_AUTHORITY_UNACCREDITED'] }) };
  const r = await readIspCompleteBook({ ...o, normalizers: adapter });
  assert.equal(r.complete, false); assert.ok(r.invoices.every(i => i.incomeNetDecimalExact === null));
  assert.ok(r.clientPeriods.every(p => p.coverage === 'NO_VERIFICABLE' && p.baseNeta === null));
});
