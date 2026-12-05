import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildBusinessBlocks } from '../lib/rentabilidad/bloques';
import { businessBlocksProductionConfigured, businessBlocksStageConfigured, readBusinessBlocksSource, readRentabilidadBusinessBlocks, readProductionBusinessBlocksFromTransaction, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';
import { toBusinessBlocksPublicDTO } from '../lib/rentabilidad/business-blocks-public-dto';
import { sourceHash } from '../lib/rentabilidad/types';

// Entirely offline: synthetic DSNs/identities, supplied SELECT mocks, no database.
const env = { VERCEL_ENV: 'production', RENTABILIDAD_PRODUCTION_READ_ONLY: '1', RENTABILIDAD_ENABLED: '1', DATABASE_URL: 'postgresql://postgres:NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/railway' };
const period = '2026-11';
const report = (month = period) => ({ period: month, mode: 'real', monthly: [{ month, products: [] }], readOnly: true });
const carrier = () => {
  const value = {
    schema: 'io-business-blocks-public-year-20261205-v1', year: 2026, preparedAt: '2026-12-05T12:00:00.000Z',
    source: { environment: 'PRODUCTION', database: 'railway', snapshotId: '00000000-0000-4000-8000-000000000001', snapshotMonth: '2026-11', snapshotVersion: 1, sourceHash: 'a'.repeat(64) },
    monthly: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, products: [
      { product: 'Red propia', rawIncome: 1000 + i, rawCost: 400 + i, rawEstimatedCost: 0, pending: false, pendingCost: false, costPending: false, status: 'ESTIMADO', knownIncome: null, knownCost: null, hasCost: true, incomeOneOff: 0, sources: [] },
      { product: 'Draxton telecomunicaciones', rawIncome: 100, rawCost: 10 + i, rawEstimatedCost: 0, pending: false, pendingCost: false, costPending: false, status: 'ESTIMADO', knownIncome: null, knownCost: null, hasCost: true, incomeOneOff: 0, sources: [] },
    ] })),
    monthlyCosts: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2026-${String(i + 1).padStart(2, '0')}`, { cost: 200 + i, knownCost: 0, complete: true, includesInternetDraxton: false, includesCommercialCommission: true, includesSharedPersonalPool: false, state: 'ESTIMADO', sourceHash: 'b'.repeat(64) }])),
    projectReferences: [], scopeContracts: [{ contractCode: 'i1', product: 'Red propia', description: 'Internet', tariff: '' }, { contractCode: 'd1', product: 'Draxton telecomunicaciones', description: 'Internet', tariff: '' }],
  };
  return { ...value, fingerprint: sourceHash(value) };
};
function sourceQuery(calls: string[]) {
  return async (sql: string) => {
    calls.push(sql); assertBusinessBlocksSelect(sql);
    assert.doesNotMatch(sql, /empleados|nominas|usuarios_admin|datos_ocr_raw|SELECT\s+\*/i);
    if (sql.includes('current_database()')) return [{ db: 'railway', usuario: 'postgres', readonly: 'on' }];
    if (sql.includes('AS annual_monthly')) assert.fail('Production must not find its annual matrix in historical/Stage snapshots');
    if (sql.startsWith('SELECT f.id AS native_id')) return Array.from({ length: 12 }, (_, i) => ({ native_id: i + 1, isp_gestion_id: i + 1, number: `CLL26/${i + 1}`, series: 'CLL', date: `2026-${String(i + 1).padStart(2, '0')}-15`, client_name: 'SYNTHETIC_PRIVATE_CUSTOMER', base: '1100.00', total: '1331.00', state: 'EMITIDA', identity_conflict: false }));
    if (sql.includes("v.kind='contract'")) return [{ contractCode: 'i1', product: 'Red propia', description: 'Internet', active: true, startDate: '2026-01-01', endDate: null }, { contractCode: 'd1', product: 'Draxton telecomunicaciones', description: 'Internet', active: true, startDate: '2026-01-01', endDate: null }];
    // Deliberately poisonous OLD aggregate: it can never replace the carrier.
    if (sql.startsWith('SELECT DISTINCT ON (s.month)')) return [{ month: period, id: 'OLD-SNAPSHOT', version: 1, contracts: [], comparison_products: [], monthly_contract_cost: { cost: 999999 }, draxton: { cost: 999999, income: 100 } }];
    return [];
  };
}

test('Production exige todas las banderas y DSN exactos, sin cambiar guarda Stage', () => {
  assert.equal(businessBlocksProductionConfigured(env), true);
  assert.equal(businessBlocksStageConfigured(env), false);
  for (const patch of [{ VERCEL_ENV: 'preview' }, { RENTABILIDAD_PRODUCTION_READ_ONLY: undefined }, { RENTABILIDAD_PRODUCTION_READ_ONLY: 'true' }, { RENTABILIDAD_ENABLED: undefined }, { FINANCE_STAGING_SANDBOX: '1' }, { DATABASE_URL: 'postgresql://postgres@localhost:34880/railway' }, { DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:5432/railway' }, { DATABASE_URL: 'postgresql://other@yamanote.proxy.rlwy.net:34880/railway' }, { DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' }, { DATABASE_URL: 'https://postgres@yamanote.proxy.rlwy.net:34880/railway' }, { DATABASE_URL: 'bad' }]) assert.equal(businessBlocksProductionConfigured({ ...env, ...patch }), false);
});
test('fuera de los dos destinos, dispatcher retorna null sin importar Prisma', async () => {
  const keys = [...Object.keys(env), 'FINANCE_STAGING_SANDBOX'];
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try {
    delete process.env.RENTABILIDAD_PRODUCTION_READ_ONLY; delete process.env.FINANCE_STAGING_SANDBOX;
    assert.equal(await readRentabilidadBusinessBlocks(report()), null);
  } finally { for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});
test('identidad SQL y RO abortan antes de carrier/imports y cualquier fuente', async () => {
  for (const identity of [{ db: 'railway', usuario: 'postgres', readonly: 'off' }, { db: 'io_staging_finanzas', usuario: 'postgres', readonly: 'on' }, { db: 'railway', usuario: 'root', readonly: 'on' }]) {
    const calls: string[] = [];
    await assert.rejects(() => readBusinessBlocksSource(async sql => { calls.push(sql); return [identity]; }, report(), { environment: 'PRODUCTION', publicYear: {} }), /PRODUCTION_REQUIRED/);
    assert.equal(calls.length, 1); assert.match(calls[0], /current_database/);
    const txCalls: string[] = [];
    await assert.rejects(() => readProductionBusinessBlocksFromTransaction({ $queryRawUnsafe: async (sql: string) => { txCalls.push(sql); return [identity]; }, $queryRaw: async () => assert.fail('envelope before identity') }, report()), /PRODUCTION_REQUIRED/);
    assert.equal(txCalls.length, 1);
  }
});
test('carrier inválido falla cerrado antes de leer las fuentes', async () => {
  let count = 0;
  await assert.rejects(() => readBusinessBlocksSource(async () => { count++; return [{ db: 'railway', usuario: 'postgres', readonly: 'on' }]; }, report(), { environment: 'PRODUCTION', publicYear: { ...carrier(), monthly: [] } }));
  assert.equal(count, 1);
});
test('Production consume doce costes/matriz comunes para enero/agosto/noviembre y no el coste viejo', async () => {
  const results = [];
  for (const month of ['2026-01', '2026-08', '2026-11', '2026-12']) {
    const calls: string[] = [];
    const blocks = await readBusinessBlocksSource(sourceQuery(calls), report(month), { environment: 'PRODUCTION', publicYear: carrier() });
    results.push(blocks);
    assert.equal(blocks.source.environment, 'PRODUCTION'); assert.equal(blocks.source.database, 'railway');
    assert.equal(blocks.source.sourceHash, 'a'.repeat(64));
    assert.doesNotMatch(JSON.stringify(blocks.notes), /STAGING|Libro staging/i);
    for (const [i, row] of blocks.months.entries()) {
      assert.equal(row.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!.cost, 210 + i * 2);
      assert.equal(row.total.personal, 8587.6);
    }
    assert.equal(calls[0].includes('current_database()'), true);
  }
  for (const blocks of results.slice(1)) assert.deepEqual(blocks.months, results[0].months);
});
test('DTO allowlist elimina documentos incluso en subgrupos y no cambia importes/YTD', () => {
  const result = buildBusinessBlocks({ report: { period, mode: 'real', monthly: [{ month: period, products: [{ product: 'Red propia', income: 100, cost: 20, estimatedCost: 0 }] }] },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [{ id: 'factura:1', nativeId: 1, issuedId: null, number: 'PRIVATE_NUMBER', series: 'INST', date: `${period}-10`, clientName: 'PRIVATE_CUSTOMER', base: '100', total: '121', idCliente: null }], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [], source: { environment: 'PRODUCTION', database: 'railway', readOnly: true, bookCount: 1, bookDateMax: `${period}-10`, relationshipCount: 0 } });
  for (const entry of [result, result.source, result.selected, result.selected.total, ...result.selected.blocks, ...(result.selected.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationSubgroups ?? [])] as any[]) Object.assign(entry, { employeeId: 'PRIVATE_PERSON', payroll: 'PRIVATE_PAYROLL', materialPilot: 'PRIVATE_MATERIAL', proposals: 'PRIVATE_PROPOSAL' });
  const dto = toBusinessBlocksPublicDTO(result), serialized = JSON.stringify(dto);
  assert.doesNotMatch(serialized, /"(?:documents|purchaseDocuments|sourceHref|clientName|idCliente|overrideVersions|employeeId|payroll|materialPilot|proposals)"\s*:|factura:1|PRIVATE_/);
  assert.deepEqual(dto.selected.total.income, result.selected.total.income);
  assert.deepEqual(dto.ytd.total.margin, result.ytd.total.margin);
  assert.deepEqual(dto.selected.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationSubgroups?.map(s => s.income), result.selected.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationSubgroups?.map(s => s.income));
  assert.equal(dto.source.readOnly, true);
});
test('attachment GET y TX permanecen RO y no importan helpers privados/material o writer Mayorista', () => {
  const reader = readFileSync('lib/rentabilidad/bloques-reader.ts', 'utf8');
  assert.match(reader, /SET TRANSACTION READ ONLY/); assert.match(reader, /TransactionIsolationLevel.RepeatableRead/);
  assert.match(reader, /readProductionAnalyticalEnvelope\(tx\)/);
  assert.doesNotMatch(reader, /import\(['"]\.\/(?:private-read|production-source-read|mayorista-store|instalaciones-material)/);
  const reportSource = readFileSync('lib/rentabilidad/report.ts', 'utf8');
  assert.match(reportSource, /readOnly=assertRentabilidadReadConfiguration\(\)==='production-read-only'/);
  assert.match(reportSource, /businessBlocks:toBusinessBlocksPublicDTO\(businessBlocks\)/);
  assert.match(reportSource, /Cinco bloques pendientes de publicación/);
  const rebuild = reportSource.slice(reportSource.indexOf('export async function rebuildRentabilidadReport'), reportSource.indexOf('export async function attachRentabilidadBusinessBlocks'));
  assert.doesNotMatch(rebuild, /readRentabilidadBusinessBlocks|toBusinessBlocksPublicDTO/);
});

function envelopeTransaction(batch: Record<string, unknown>, calls: string[]) {
  const q = sourceQuery(calls);
  return {
    $queryRawUnsafe: (sql: string) => q(sql),
    $queryRaw: async (statement: any) => {
      const sql = statement.sql ?? statement.text ?? String(statement); calls.push(sql);
      assertBusinessBlocksSelect(sql);
      if (sql.includes('to_regclass')) return [{ available: true }];
      assert.match(sql, /FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1/);
      return [{ id: '00000000-0000-4000-8000-000000000002', version: 2, manifestHash: 'c'.repeat(64), createdAt: '2026-12-05T12:00:00.000Z',
        payload: { schema: 'io-rentabilidad-production-release-20261203-v1', references: [], snapshots: [], batch } }];
    },
  };
}
test('último envelope legado sin carrier retorna null tras identidad, sin fuentes operativas', async () => {
  const calls: string[] = [];
  assert.equal(await readProductionBusinessBlocksFromTransaction(envelopeTransaction({}, calls), report()), null);
  assert.equal(calls.length, 3); assert.match(calls[0], /current_database/);
  assert.ok(!calls.some(sql => /FROM facturas\b/.test(sql)));
});
test('último envelope con carrier válido se valida, inválido no vuelve a legado ni lee fuentes', async () => {
  const calls: string[] = [];
  const blocks = await readProductionBusinessBlocksFromTransaction(envelopeTransaction({ businessBlocksPublicYear: carrier() }, calls), report());
  assert.equal(blocks?.source.environment, 'PRODUCTION');
  assert.match(calls[0], /current_database/); assert.match(calls[1], /to_regclass/);
  const invalidCalls: string[] = [];
  await assert.rejects(() => readProductionBusinessBlocksFromTransaction(envelopeTransaction({ businessBlocksPublicYear: { ...carrier(), fingerprint: 'f'.repeat(64) } }, invalidCalls), report()), /HASH_MISMATCH/);
  assert.equal(invalidCalls.length, 4); assert.ok(!invalidCalls.some(sql => /FROM facturas\b/.test(sql)));
});
