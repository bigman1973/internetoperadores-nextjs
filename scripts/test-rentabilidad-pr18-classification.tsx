import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE, type BusinessBlocksInput, type NativeSale } from '../lib/rentabilidad/bloques';
import { PR18_DRAX24, PR18_INVOICE_POLICY, PR18_INVOICE_POLICY_HASH, pr18InvoiceDecisions, pr18ReviewedCrossMirrorSql, isPr18DraxtonITContract } from '../lib/rentabilidad/pr18-invoice-policy';
import { meetingExpectedInput } from './meeting-production-expectation';

// New fixtures only. No .env, credentials, source/cache writes, network, build or publication.
const money = (n: number) => Math.round(n * 100) / 100;
const tuple = (index: 0 | 1, patch: Partial<NativeSale> = {}): NativeSale => {
  const r = PR18_DRAX24[index];
  return { id: `factura:${r.nativeId}`, nativeId: r.nativeId, ispId: r.ispId, issuedId: null,
    number: 'DRAX26/24', series: 'DRAX', date: '2026-04-25', clientName: 'DRAXTON POWERTRAIN & CHASSIS, S.L.',
    idCliente: 1890, clientCode: '006004', base: r.base, total: r.total, ...patch };
};
const synthetic = (id: number, patch: Partial<NativeSale> = {}): NativeSale => ({ id: `factura:${id}`, nativeId: id, issuedId: null,
  number: `CLL26/${id}`, series: 'CLL', date: '2026-01-01', clientName: 'Cliente sintético', idCliente: 1, base: '1000', total: '1210', ...patch });
const contracts = () => [
  { product: 'Servicios IT', contractCode: '2585', income: 404.21, rawCost: 0, estimatedCost: 0, pendingCost: true, hasCost: false, businessIdentity: 'IT_EXTERNO' },
  { product: 'Servicios IT', contractCode: '3061', income: 538.95, rawCost: 0, estimatedCost: 0, pendingCost: true, hasCost: false, businessIdentity: 'IT_EXTERNO' },
  { product: 'Servicios IT', contractCode: '5125', income: 5166.67, rawCost: 0, estimatedCost: 0, pendingCost: true, hasCost: false, businessIdentity: 'IT_EXTERNO' },
];
function fixture(): BusinessBlocksInput {
  return { incomeBasis: 'INVOICE_LEDGER_PROVISIONAL',
    report: { period: '2026-04', mode: 'real', monthly: ['2026-01', '2026-02', '2026-04'].map(month => ({ month,
      products: [{ product: 'Servicios IT', income: month === '2026-04' ? 0 : 6109.83, cost: null }, { product: 'Draxton telecomunicaciones', income: 0, cost: null }, { product: 'Red propia', income: 1000, cost: 400, estimatedCost: 0 }],
      imputaciones: { totals: { poolCents: '1000' }, blockPools: { ioTelecomCents: '1000', draxtonGroupCents: '0' } } })) },
    sales: [synthetic(352, { ispId: 50775, number: 'DRAX26/4', series: 'DRAX', date: '2026-01-15', clientName: 'DRAXTON EUROPE & ASIA S.L.U.', idCliente: 1912, base: '5166.67', total: '6251.67' }),
      synthetic(727, { ispId: 51171, number: 'DRAX26/9', series: 'DRAX', date: '2026-02-15', clientName: 'DRAXTON EUROPE & ASIA S.L.U.', idCliente: 1912, base: '5166.67', total: '6251.67' }),
      synthetic(100), synthetic(468, { date: '2026-02-01' }), synthetic(999, { date: '2026-04-01' }), tuple(0), tuple(1)],
    purchases: [], links: [], contractsByMonth: { '2026-01': contracts(), '2026-02': contracts(), '2026-04': [] }, draxtonIds: [],
    source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true, bookCount: 7, bookDateMax: '2026-04-25', relationshipCount: 0 } };
}
const block = (period: ReturnType<typeof buildBusinessBlocks>['selected'], id: string) => period.blocks.find(b => b.id === id)!;
function invariant(result: ReturnType<typeof buildBusinessBlocks>) {
  for (const p of [...result.months, result.ytd]) {
    assert.equal(p.blocks.length, 5);
    assert.equal(money([...p.blocks, p.unclassified].reduce((s, b) => s + (b.income ?? 0), 0)), p.total.income);
    assert.equal(p.reconciliation.additiveIncomeDifference, 0);
    assert.equal(p.bridge!.income, 0);
    if (p.total.income !== null) assert.equal(money(p.reconciliation.observedLedgerIncome - p.reconciliation.excludedLedgerIncome), p.total.income);
  }
}

test('PR18 /24: dos cabeceras fuente, una exclusión auditable y una venta desglosada, cinco bloques', () => {
  const input = fixture(), before = JSON.stringify(input), r = buildBusinessBlocks(input), p = r.selected;
  invariant(r);
  assert.equal(r.engine, BUSINESS_BLOCKS_ENGINE); assert.match(r.engine, /v9-pr18/);
  assert.equal(JSON.stringify(input), before);
  assert.equal(p.total.income, 4164.07); assert.equal(p.unclassified.income, 0);
  assert.equal(p.reconciliation.observedLedgerIncome, 7191.14); assert.equal(p.reconciliation.excludedLedgerIncome, 3027.07);
  assert.equal(r.source.bookCount, 7); assert.equal(r.source.pr18!.excludedHeaderCount, 1);
  assert.equal(r.source.pr18!.policyHash, PR18_INVOICE_POLICY_HASH);
  assert.equal(p.reconciliation.invoicePolicy!.sourceHeaderCount, 3); assert.equal(p.reconciliation.invoicePolicy!.includedHeaderCount, 2);
  assert.equal(p.reconciliation.invoicePolicy!.excludedHeaderCount, 1);
  const excluded = r.documents.find(d => d.id === 'factura:6247')!, included = r.documents.find(d => d.id === 'factura:8057')!;
  assert.equal(excluded.income, 0); assert.equal(excluded.invoicePolicy!.sourceBase, 3027.07); assert.equal(excluded.total, 3662.75);
  assert.equal(excluded.invoicePolicy!.excludedIncome, 3027.07); assert.match(excluded.notes.join(' '), /no existe en ISP/);
  assert.equal(included.income, 3164.07); assert.equal(included.block, 'DRAXTON_RECURRENTE'); assert.equal(included.cost, null);
  assert.deepEqual(included.incomeComponents!.map(c => [c.income, c.recurring]), [[3027.07, true], [137, false]]);
  assert.equal(block(p, 'INSTALACIONES_PROYECTOS').income, 0);
  assert.equal(block(p, 'DRAXTON_RECURRENTE').income, 3164.07);
  assert.deepEqual(block(p, 'DRAXTON_RECURRENTE').draxtonTelecomSubgroups!.map(s => [s.income, s.recurring]), [[3027.07, true], [137, false]]);
  assert.equal(block(r.ytd, 'DRAXTON_RECURRENTE').draxtonTelecomSubgroups![1].income, 137);
  assert.equal(r.ytd.reconciliation.invoicePolicy!.excludedIncome, 3027.07);
  assert.notEqual(buildBusinessBlocks({ ...input, sales: input.sales.map(s => s.id === included.id ? { ...s, clientCode: 'OTHER' } : s) }).source.classificationHash, r.source.classificationHash);
});

test('5125 siempre Draxton sin GGCC: enero/febrero IT 943.16 y coste null, DRAX sumada una vez', () => {
  const r = buildBusinessBlocks(fixture());
  for (const p of r.months.slice(0, 2)) {
    assert.equal(block(p, 'IT_EXTERNO').income, 943.16); assert.equal(block(p, 'IT_EXTERNO').cost, null);
    assert.equal(block(p, 'DRAXTON_RECURRENTE').income, 5166.67); assert.equal(p.total.income, 6166.67);
    assert.equal(block(p, 'IO_TELECOM').income, 56.84);
    assert.deepEqual(p.reconciliation.it5125Repartition, { excludedExternalIncome: 5166.67, ioResidualIncrease: 5166.67, draxtonLedgerAddedIncome: 0, totalIncomeChange: 0 });
  }
  assert.equal(isPr18DraxtonITContract({ contractCode: '5125' }), true);
  assert.equal(isPr18DraxtonITContract({ contractCode: '51250' }), false);
  const input = fixture();
  for (const rows of Object.values(input.contractsByMonth)) for (const c of rows) if (c.contractCode === '5125') delete c.businessIdentity;
  assert.equal(block(buildBusinessBlocks(input).months[0], 'IT_EXTERNO').income, 943.16);
  invariant(r);
});

test('política exacta censo/PK/ISP/fecha/BASE/cliente/total; ningún conflicto general se levanta', () => {
  assert.equal(pr18InvoiceDecisions([tuple(0), tuple(1)]).size, 2);
  for (const patch of [{ nativeId: 8058 }, { ispId: 52326 }, { id: 'factura:other' }, { number: 'DRAX26/240' }, { series: 'CLL' },
    { date: '2026-04-26' }, { base: '3164.08' }, { base: '3164.070000000000000001' }, { total: '3828.53' }, { total: '3828.520000000000000001' }, { idCliente: 1912 }, { clientCode: '6004' },
    { clientName: 'Otra sociedad' }, { issuedId: 'unexpected-mirror' }, { state: 'BORRADOR' }]) {
    assert.equal(pr18InvoiceDecisions([tuple(0), tuple(1, patch)]).size, 0, JSON.stringify(patch));
  }
  assert.equal(pr18InvoiceDecisions([tuple(0), tuple(1, { base: '3164.0700', total: '3828.5200' })]).size, 2);
  assert.equal(pr18InvoiceDecisions([tuple(1)]).size, 0);
  assert.equal(pr18InvoiceDecisions([tuple(0), tuple(1), tuple(1, { id: 'factura:extra', nativeId: 9999, ispId: 99999 })]).size, 0);
  const conflict = pr18InvoiceDecisions([tuple(0, { identityConflict: true }), tuple(1, { identityConflict: true })]);
  assert.equal(conflict.get('factura:6247')!.includedIncome, 0);
  assert.equal(conflict.has('factura:8057'), false);
  const input = fixture(); input.sales = input.sales.map(s => s.nativeId === 8057 ? { ...s, identityConflict: true } : s);
  const result = buildBusinessBlocks(input);
  assert.equal(result.documents.find(d => d.id === 'factura:8057')!.block, 'SIN_CLASIFICAR');
  assert.match(result.documents.find(d => d.id === 'factura:8057')!.notes.join(' '), /Cuarentena/);
});

test('espejo FK ya canónico no se suma y duplicado de identidad falla cerrado', () => {
  const input = fixture(), included = tuple(1, { issuedId: PR18_DRAX24[1].issuedId });
  input.sales = input.sales.map(s => s.nativeId === 8057 ? included : s);
  input.sales.push({ ...included, id: `emitida:${included.issuedId}`, nativeId: null });
  const result = buildBusinessBlocks(input);
  assert.equal(result.selected.total.income, 4164.07); assert.equal(result.documents.filter(d => d.number === 'DRAX26/24').length, 2);
  invariant(result);
  assert.throws(() => buildBusinessBlocks({ ...input, sales: [...input.sales, tuple(0)] }), /DUPLICATE_SALE_ID/);
});

// SQL parser/boolean integration on synthetic VALUES only; opt-in local Unix PG,
// never a remote URL. BEGIN READ ONLY + SELECT (no tables created or persisted).
if (process.argv.includes('--local-pg') || process.env.PR18_TEST_LOCAL_PG === '1') test('SQL real PG local: excepción sólo cruce exacto /24, no FK ni terceros', () => {
  const n = (i: 0 | 1, base?: string) => {
    const r = PR18_DRAX24[i];
    return `(${r.nativeId},${r.ispId},'DRAX26/24','DRAX','2026-04-25'::date,1890,'006004','DRAXTON POWERTRAIN & CHASSIS, S.L.',${base ?? r.base}::numeric,${r.total}::numeric)`;
  };
  const m = (i: 0 | 1, id?: string, base?: string, fk = 'NULL::integer') => {
    const r = PR18_DRAX24[i];
    return `('${id ?? r.issuedId}','${r.ispId}',${fk},'DRAX26/24','DRAX','2026-04-25'::date,'DRAXTON POWERTRAIN & CHASSIS, S.L.',${base ?? r.base}::numeric,${r.total}::numeric)`;
  };
  const evaluate = (headers: string[], mirrors: string[]) => {
    const sql = `BEGIN READ ONLY; SELECT f.id,m.id,${pr18ReviewedCrossMirrorSql()} AS exempt FROM
      (VALUES ${headers.join(',')}) f(id,isp_gestion_id,numero_documento,serie_factura,fecha,id_cliente,codigo_cliente,nombre_completo,base,total)
      CROSS JOIN (VALUES ${mirrors.join(',')}) m(id,id_externo,factura_isp_id,num_factura,serie,fecha,cliente,base,total)
      WHERE EXISTS (SELECT 1 FROM (VALUES (1)) gate(x) LIMIT 1) LIMIT 50; ROLLBACK;`;
    // The policy's census subquery uses facturas: a CTE shadows it, never accesses live sources.
    const statement = sql.replace('SELECT f.id,m.id,', `WITH facturas(id,isp_gestion_id,numero_documento,serie_factura,fecha,id_cliente,codigo_cliente,nombre_completo,base,total) AS (VALUES ${headers.join(',')}) SELECT f.id,m.id,`);
    return execFileSync('sudo', ['-u', 'postgres', 'psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-P', 'pager=off', '-d', 'railway'], { input: statement, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  };
  assert.deepEqual(evaluate([n(0), n(1)], [m(0), m(1)]).map(l => l.split('|')[2]), ['f', 't', 't', 'f']);
  assert.ok(evaluate([n(0), n(1)], [m(1, 'third-party'), m(1, undefined, '3164.08'), m(1, undefined, undefined, '8057')]).every(l => l.endsWith('|f')));
  assert.ok(evaluate([n(0)], [m(1)]).every(l => l.endsWith('|f')));
  assert.ok(evaluate([n(0), n(1, '3164.08')], [m(1)]).every(l => l.endsWith('|f')));
});

if (process.argv.includes('--local-pg') || process.env.PR18_TEST_LOCAL_PG === '1') test('ambos lectores: SQL real sobre copia local /24 mantiene dos cabeceras, cero falso conflicto y código exacto', async () => {
  const stage = await import('../lib/rentabilidad/bloques-reader');
  const adapter = await import('../lib/rentabilidad/production-bloques-reader');
  for (const reader of [stage, adapter]) {
    let captured = '';
    const query = async (sql: string) => {
      reader.assertBusinessBlocksSelect(sql);
      if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
      if (sql.startsWith('SELECT f.id AS native_id')) { captured = sql; throw Error('PR18_SQL_CAPTURED'); }
      throw Error('PR18_UNEXPECTED_QUERY');
    };
    await assert.rejects(() => reader.readBusinessBlocksSource(query, fixture().report), /PR18_SQL_CAPTURED/);
    assert.ok(captured.includes('f.codigo_cliente AS client_code'));
    const sql = captured.replaceAll('$1::date', "'2026-01-01'::date").replaceAll('$2::date', "'2027-01-01'::date")
      .replace('ORDER BY f.id LIMIT 500', 'AND f.id IN (6247,8057) ORDER BY f.id LIMIT 2');
    reader.assertBusinessBlocksSelect(sql);
    const output = execFileSync('sudo', ['-u', 'postgres', 'psql', '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-P', 'pager=off', '-d', 'railway'], {
      input: `BEGIN READ ONLY; SELECT row_to_json(pr18) FROM (${sql}) pr18 LIMIT 2; ROLLBACK;`, encoding: 'utf8',
    });
    const rows = output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    assert.deepEqual(rows.map(r => [r.native_id, r.isp_gestion_id, r.client_code, r.identity_conflict]), [[6247, 52321, '006004', false], [8057, 52325, '006004', false]]);
  }
});

// Optional deterministic read-only replay. Old artifacts are evidence, never edited.
const evidencePath = resolve(__dirname, '../../privado/20261206-costes-clasificacion-analysis.json');
const baselinePath = resolve(__dirname, '../../privado/20261206-costes-pr17-public-baseline.json');
const capturePath = resolve(__dirname, '../../privado/20261206-meeting-production-input-ro.json');
const sourcesPath = resolve(__dirname, '../../privado/20261206-meeting-policy-sources-ro.json');
if ([evidencePath, baselinePath, capturePath, sourcesPath].every(existsSync)) test('replay financiero PR17: total abril -3027.07; enero/feb sin cambio total y residual IO +5166.67', () => {
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  const input = meetingExpectedInput(JSON.parse(readFileSync(capturePath, 'utf8')), JSON.parse(readFileSync(sourcesPath, 'utf8')));
  input.report.period = '2026-04';
  // Old sanitized capture predates ISP/clientCode. Enrich ONLY from the explicit
  // evidence tuple. SQL's known false cross-mirror conflict is separately tested.
  input.sales = input.sales.map(s => {
    const row = evidence.invoices.find((r: any) => r.id === s.nativeId);
    return row ? { ...s, ispId: row.isp_gestion_id, clientCode: row.client_code,
      ...([6247, 8057].includes(row.id) ? { identityConflict: false } : {}) } : s;
  });
  const before = JSON.stringify(input), result = buildBusinessBlocks(input);
  assert.equal(JSON.stringify(input), before);
  invariant(result);
  for (const month of ['2026-01', '2026-02']) {
    const p = result.months.find(m => m.month === month)!, old = baseline.find((r: any) => r.period === month).selected;
    assert.equal(p.total.income, old.total.income); assert.equal(block(p, 'IT_EXTERNO').income, 943.16); assert.equal(block(p, 'IT_EXTERNO').cost, null);
    assert.equal(block(p, 'DRAXTON_RECURRENTE').income, block(old, 'DRAXTON_RECURRENTE').income);
    assert.equal(block(p, 'IO_TELECOM').income, money(block(old, 'IO_TELECOM').income! + 5166.67));
  }
  const april = result.selected, old = baseline.find((r: any) => r.period === '2026-04').selected;
  assert.equal(april.total.income, money(old.total.income - 3027.07)); assert.equal(april.total.income, 116531.92);
  assert.equal(april.unclassified.income, 0); assert.equal(april.reconciliation.observedLedgerIncome, 119558.99);
  assert.equal(april.reconciliation.excludedLedgerIncome, 3027.07); assert.equal(april.reconciliation.invoicePolicy!.sourceHeaderCount, 371);
  assert.equal(april.reconciliation.invoicePolicy!.includedHeaderCount, 370); assert.equal(result.source.bookCount, 4316);
  assert.equal(block(april, 'DRAXTON_RECURRENTE').income, money(block(old, 'DRAXTON_RECURRENTE').income! + 3164.07));
  assert.equal(block(april, 'INSTALACIONES_PROYECTOS').income, block(old, 'INSTALACIONES_PROYECTOS').income);
  assert.equal(result.source.pr18!.policy, PR18_INVOICE_POLICY);
});
