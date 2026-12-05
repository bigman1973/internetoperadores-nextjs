import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Module from 'node:module';
import ts from 'typescript';
import net from 'node:net';
import tls from 'node:tls';

/** OFFLINE ONLY: closed transpiler importer, synthetic SQL and native transport doubles.
 * No .env/client/engine/DB/network/session/users/build. SSI is modelled, not certified. */
const root = resolve(__dirname, '..'), previousEnv = { ...process.env };
const env = { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/io_staging_finanzas',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', RENTABILIDAD_ENABLED: '1',
  AREA4_OWNER_USER_ID: '3', IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0' };
for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, env, { NODE_ENV: 'test' });
let networkAttempts = 0;
const forbidden = () => { networkAttempts++; throw Error('NETWORK_FORBIDDEN'); };
const originals = { fetch: globalThis.fetch, connect: net.connect, create: net.createConnection, tls: tls.connect };
globalThis.fetch = forbidden as any; net.connect = forbidden as any; net.createConnection = forbidden as any; tls.connect = forbidden as any;
const clone = <T>(v: T): T => structuredClone(v);
const saleFixture = { nativeId: 1, saleId: 'factura:1', number: 'INST26/1', series: 'INST', date: '2026-11-01', baseText: '1000.00',
  idCliente: 100, clientName: 'Cliente sintético', issuedId: null, rawLines: null, concept: 'Factura Ventas', identityConflict: false };
const purchaseFixture = { id: 'purchase-1', provider: 'Proveedor sintético', number: 'SYN-1', date: '2026-10-01', baseText: '100.00',
  rawLines: JSON.stringify([{ descripcion: 'Switch físico', referencia: 'SYN-ABC-123', cantidad: '2', precio: '50', importe: '100' }]),
  state: 'CONTABILIZADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
  materialLabel: true, imputed: false, confirmingEvidence: false, hasCopies: false, ocrInternal: null, ocrCompleted: true };
type Row = { key: string; version: number; hash: string; actorId: number; recordedAt: string; payload: any };
let rows: Row[] = [], sales: any[] = [clone(saleFixture)], purchases: any[] = [clone(purchaseFixture)];
let links: any[] = [], imputations: any[] = [], splits: any[] = [], documents: any[] = [], costs: any[] = [], overrides: any[] = [], snapshots: any[] = [];
let role = 'SUPER_ADMIN', active = true, runtimeDb = 'io_staging_finanzas', runtimeUser = 'io_staging_finanzas';
let loads = 0, busy = false, failCode: string | null = null;
const traces: { sql: string; args: any[] }[] = [], receipts: { writer: boolean; readOnly: boolean; lock: boolean; inserts: number }[] = [];
const Prisma = { sql(strings: TemplateStringsArray, ...values: any[]) { return { text: strings.map((s, i) => s + (i < values.length ? `$${i + 1}` : '')).join(''), values }; } };
function pageOf(sql: string, data: any[]) {
  const offset = Number(sql.match(/OFFSET (\d+)$/)?.[1] ?? 0), limit = Number(sql.match(/LIMIT (\d+)/)?.[1] ?? 500);
  return clone(data.slice(offset, offset + limit));
}
const prisma = {
  async $transaction(callback: any, options: any) {
    const writer = options.isolationLevel === 'Serializable'; assert.ok(writer || options.isolationLevel === 'RepeatableRead');
    if (writer && busy) throw Object.assign(Error('SSI fixture'), { code: 'P2034' });
    if (writer) busy = true;
    const working = clone(rows), receipt = { writer, readOnly: false, lock: false, inserts: 0 }; receipts.push(receipt);
    const query = async (sql: string, ...args: any[]) => {
      assert.ok(!/;|\b(?:UPDATE|DELETE|ALTER|DROP|CREATE|COPY|TRUNCATE)\b/i.test(sql));
      assert.ok(!/SELECT\s+\*/i.test(sql)); assert.match(sql, /\bLIMIT\s+\d+/i); traces.push({ sql, args: clone(args) });
      if (sql.startsWith('SELECT current_database()')) return [{ db: runtimeDb, usuario: runtimeUser, readonly: receipt.readOnly ? 'on' : 'off' }];
      if (sql.startsWith('SELECT id FROM usuarios_admin')) { assert.match(sql, /activo=true AND rol::text='SUPER_ADMIN'/); if (writer) assert.match(sql, /FOR SHARE$/); return active && role === 'SUPER_ADMIN' && args[0] === 3 ? [{ id: 3 }] : []; }
      if (sql.includes('pg_advisory_xact_lock')) { assert.ok(writer); assert.equal(args[0], 'rentabilidad:writer:v1'); receipt.lock = true; return [{ locked: '' }]; }
      if (sql.includes('FROM rentabilidad_versiones')) {
        if (sql.includes("kind IN ('cost','externalCost')")) return pageOf(sql, costs);
        if (sql.includes('stable_key=ANY')) return clone(overrides);
        let selected = working.filter(r => args[0] ? r.key === args[0] : r.key.startsWith('inst-material:')).sort((a, b) => a.key.localeCompare(b.key) || b.version - a.version);
        if (sql.includes('DISTINCT ON')) selected = selected.filter((r, i) => !i || selected[i - 1].key !== r.key);
        return pageOf(sql, selected);
      }
      if (sql.includes('FROM facturas f LEFT JOIN facturas_emitidas')) {
        assert.ok(sql.includes('e.lineas') && sql.includes('e.concepto') && sql.includes('e.factura_isp_id=f.id'));
        assert.ok(!/f\.numero_documento\s*=\s*\w+\.numero_documento/.test(sql));
        if (sql.includes('f.id=ANY')) return pageOf(sql, sales.filter(s => args[0].includes(s.nativeId)));
        assert.deepEqual(args, ['2026-01-01', '2027-01-01']);
        return pageOf(sql, sales.filter(s => s.date >= args[0] && s.date < args[1]));
      }
      if (sql.includes('FROM facturas_recibidas fr WHERE')) { assert.deepEqual(args.slice(0, 2), ['2025-09-01', '2027-01-01']); return pageOf(sql, purchases); }
      if (sql.startsWith('SELECT id FROM facturas_recibidas WHERE')) {
        assert.ok(sql.includes('ILIKE $3') && sql.includes('lineas_detalle') && !sql.includes('ocr'));
        return clone(purchases.slice(Number(args[3]), Number(args[3]) + 51).map(p => ({ id: p.id })));
      }
      if (sql.includes('FROM vinculaciones_facturas')) return pageOf(sql, links);
      if (sql.includes('FROM imputaciones_coste_cliente')) return pageOf(sql, imputations);
      if (sql.includes('FROM repartos_coste_cliente')) return pageOf(sql, splits);
      if (sql.includes('FROM documentos_coste_operadora')) return pageOf(sql, documents);
      if (sql.includes('FROM rentabilidad_snapshots s')) return pageOf(sql, snapshots);
      throw Error(`UNREVIEWED_SELECT ${sql}`);
    };
    const tx = { $queryRawUnsafe: query, $queryRaw: (s: any) => query(s.text, ...s.values), async $executeRaw(s: any) {
      if (s.text === 'SET TRANSACTION READ ONLY') { assert.equal(writer, false); receipt.readOnly = true; return 0; }
      assert.match(s.text, /^INSERT INTO rentabilidad_versiones /); assert.ok(writer && receipt.lock && !receipt.readOnly);
      const [id, kind, key, version, hash, json, actorId, recordedAt] = s.values;
      assert.equal(typeof id, 'string'); assert.equal(kind, 'reference'); assert.equal(actorId, 3); assert.match(key, /^inst-material:factura:/);
      assert.equal(version, Math.max(0, ...working.filter(r => r.key === key).map(r => r.version)) + 1);
      const payload = JSON.parse(json); assert.equal(payload.actorLabel, 'Víctor'); assert.equal(payload.schema, 'instalaciones-material-20261204-v1');
      if (failCode) throw Object.assign(Error('synthetic failure'), failCode.startsWith('RAW:') ? { code: 'P2010', meta: { code: failCode.slice(4), message: 'RENTABILIDAD_VERSION_CONFLICT' } } : { code: failCode });
      working.push({ key, version, hash, actorId, recordedAt, payload }); receipt.inserts++; return 1;
    } };
    try { const result = await callback(tx); if (writer) rows = working; return result; }
    finally { if (writer) busy = false; }
  },
};
const allowed = new Set(['lib/area4/policy.ts', 'lib/area4/section-registry.ts', 'lib/impuestos/auth-permisos.ts',
  'lib/finanzas/invoice-quality.ts',
  'lib/rentabilidad/types.ts', 'lib/rentabilidad/mayorista.ts', 'lib/rentabilidad/mayorista-store.ts',
  'lib/rentabilidad/instalaciones-estimacion.ts',
  'lib/rentabilidad/instalaciones-material-core.ts', 'lib/rentabilidad/instalaciones-material-store.ts']);
const cache = new Map<string, any>();
function load(path: string): any {
  assert.ok(allowed.has(path), `Unreviewed module ${path}`); if (cache.has(path)) return cache.get(path).exports;
  const filename = resolve(root, path), code = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true }, fileName: filename,
  }).outputText;
  const mod = new Module(filename, module) as any; cache.set(path, mod); mod.filename = filename;
  mod.require = (id: string) => {
    if (id === 'node:crypto' || id === 'zod') return require(id);
    if (id === '@prisma/client') return { Prisma };
    if (id === '../prisma') { loads++; return { prisma }; }
    assert.ok(id.startsWith('.'), `Import forbidden ${id}`);
    return load(resolve(root, dirname(path), id).slice(root.length + 1) + '.ts');
  };
  mod._compile(code, filename); return mod.exports;
}
const store = load('lib/rentabilidad/instalaciones-material-store.ts'), core = load('lib/rentabilidad/instalaciones-material-core.ts');
const pure = load('lib/rentabilidad/mayorista.ts'), types = load('lib/rentabilidad/types.ts');
function mayoristaOverrideFixture(mode: 'AUTO' | 'ON' | 'OFF', sale = sales[0]): Row {
  const payload = { schema: pure.MAYORISTA_SCHEMA, saleId: sale.saleId, mode, manualCost: null,
    reason: 'Clasificación sintética existente', actorId: 3, actorLabel: 'Víctor', label: pure.MAYORISTA_MANUAL_LABEL,
    recordedAt: '2026-12-04T20:00:00.000Z', invoiceFingerprint: pure.mayoristaInvoiceFingerprint({ ...sale, baseCents: pure.mayoristaBaseCents(sale.baseText) }) };
  return { key: pure.mayoristaStableKey(sale.saleId), version: 1, hash: types.sourceHash(payload), actorId: 3, recordedAt: payload.recordedAt, payload };
}
const baseInput = (saleId = 'factura:1') => ({ action: 'INSTALACIONES_MATERIAL_SIMULAR', saleId,
  allocations: [{ purchaseId: 'purchase-1', purchaseLineKey: null, saleLineKey: null, amountCents: 6000, quantity: null }],
  materialComplete: false, reason: 'Prueba sintética', expectedVersion: 0, expectedHash: null });
async function preview(input: any = baseInput()) { return store.previewInstallationMaterial({ ...input, action: 'INSTALACIONES_MATERIAL_SIMULAR' }, 3); }
async function save(input: any = baseInput()) { const p = await preview(input); return store.saveInstallationMaterial({ ...input, action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: p.sourceHash, previewHash: p.previewHash }, 3); }
const rejected = (operation: () => any, expected = 409) => assert.rejects(operation, (e: any) => { assert.equal(e.status, expected, e.stack); return true; });
let passed = 0;
async function check(name: string, operation: () => any) { await operation(); passed++; console.log(`PASS ${name}`); }
function reset() { rows = []; sales = [clone(saleFixture)]; purchases = [clone(purchaseFixture)]; links = []; imputations = []; splits = []; documents = []; costs = []; overrides = []; snapshots = []; }
async function run() {
  await check('sale BASE coverage persists independently from material completeness and is CAS-bound', async () => {
    reset();
    const saleCostCoverage={coveredBaseCents:40000,evidence:'Línea venta 1, base documentada de la parte cubierta con todos sus costes',scope:'ALL_COSTS_OF_SALE_SLICE'};
    const input={...baseInput(),saleCostCoverage};
    const p=await preview(input);assert.deepEqual(p.plan.saleCostCoverage,saleCostCoverage);assert.equal(p.plan.materialComplete,false);
    await rejected(()=>store.saveInstallationMaterial({...input,saleCostCoverage:{...saleCostCoverage,coveredBaseCents:50000},action:'INSTALACIONES_MATERIAL_GUARDAR',expectedSourceHash:p.sourceHash,previewHash:p.previewHash},3));
    assert.equal(rows.length,0);
    const saved=await store.saveInstallationMaterial({...input,action:'INSTALACIONES_MATERIAL_GUARDAR',expectedSourceHash:p.sourceHash,previewHash:p.previewHash},3);
    assert.deepEqual(saved.current.saleCostCoverage,saleCostCoverage);assert.equal(saved.current.materialComplete,false);
    const detail=await store.getInstallationMaterialDetail('factura:1',3);assert.deepEqual(detail.current.saleCostCoverage,saleCostCoverage);assert.deepEqual(detail.history[0].saleCostCoverage,saleCostCoverage);
    reset();await rejected(()=>preview({...baseInput(),saleCostCoverage:{...saleCostCoverage,coveredBaseCents:100001}}));
    await rejected(()=>preview({...baseInput(),allocations:[],saleCostCoverage}));reset();
  });
  await check('runtime and owner BEFORE Prisma; native session helper rejects impersonation', async () => {
    const beforeLoads=loads;
    for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { DATABASE_URL: 'postgresql://postgres@fixture.invalid/production' }, { FINANCE_STAGING_SANDBOX: '0' }, { RENTABILIDAD_ENABLED: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }]) {
      Object.assign(process.env, patch); await rejected(() => preview(), 404); Object.assign(process.env, env);
    }
    await rejected(() => store.previewInstallationMaterial(baseInput(), 4), 403); assert.equal(loads, beforeLoads);
    for (const session of [{ user: { id: '3', userType: 'cliente' } }, { user: { id: '4', userType: 'admin' } }, { user: { id: '3', userType: 'admin' }, impersonation: { actorId: 3 } }]) assert.throws(() => pure.assertMayoristaSession({ userId: 3, session }));
  });
  await check('strict schema, mandatory simulation proof, cents and exact decimal limits', async () => {
    const before = loads;
    for (const patch of [{ actorId: 3 }, { reason: '' }, { reason: 'x'.repeat(2001) }, { expectedHash: 'f'.repeat(64) }, { action: 'OTHER' },
      { allocations: Array(51).fill(baseInput().allocations[0]) }, { allocations: [{ ...baseInput().allocations[0], amountCents: 1.2 }] },
      { allocations: [{ ...baseInput().allocations[0], quantity: '0.00' }] }, { allocations: [{ ...baseInput().allocations[0], extra: 1 }] }, { saleId: 'emitida:00000000-0000-0000-0000-000000000001' }]) await assert.rejects(() => store.previewInstallationMaterial({ ...baseInput(), ...patch }, 3));
    await assert.rejects(() => store.saveInstallationMaterial({ ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR' }, 3)); assert.equal(loads, before);
  });
  await check('fresh active SA owner and exact database/user inside transaction', async () => {
    active = false; await rejected(() => preview(), 403); active = true;
    for (const denied of ['ADMIN', 'GERENTE', 'LECTOR']) { role = denied; await rejected(() => preview(), 403); } role = 'SUPER_ADMIN';
    runtimeDb = 'production'; await rejected(() => preview(), 404); runtimeDb = 'io_staging_finanzas';
    runtimeUser = 'postgres'; await rejected(() => preview(), 404); runtimeUser = 'io_staging_finanzas';
    process.env.FINANCE_DEPLOYMENT_READ_ONLY = '1'; const before = loads;
    await rejected(() => store.saveInstallationMaterial({ ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: 'f'.repeat(64), previewHash: 'f'.repeat(64) }, 3), 403);
    assert.equal(loads, before); process.env.FINANCE_DEPLOYMENT_READ_ONLY = '0';
  });
  await check('RO adapter proves role/read-only before census; literal pagination and no private sources', async () => {
    let calls = 0; await rejected(() => store.readInstallationMaterialSource(async () => { calls++; return [{ db: 'production', usuario: 'postgres', readonly: 'off' }]; }), 404); assert.equal(calls, 1);
    const p = await store.getInstallationMaterialPilot(2026, 3); assert.equal(p.pilot15.length, 1); assert.equal(p.pilot15[0].lines.status, 'UNKNOWN');
    assert.equal(p.pilot15[0].costCents, null); assert.match(p.sourceHash, /^[a-f0-9]{64}$/);
    assert.ok(receipts.filter(r => !r.writer).every(r => r.readOnly && r.inserts === 0));
    assert.ok(traces.every(t => !/nominas|empleados|personal_cost/i.test(t.sql)));
    await assert.rejects(() => store.getInstallationMaterialPilot(2025, 3));
  });
  await check('first append then idempotence ZERO INSERT and stale head checked BEFORE idempotence', async () => {
    const p = await preview(); assert.equal(p.summary.knownCostCents, 6000); assert.equal(rows.length, 0);
    const first = await save(); assert.equal(first.inserted, 1); assert.equal(first.current.version, 1); assert.equal(first.requiresReload, true);
    assert.equal(types.sourceHash(rows[0].payload), rows[0].hash); assert.equal(first.current.actorId, 3); assert.ok(Date.parse(first.current.recordedAt) <= Date.now());
    const input = { ...baseInput(), expectedVersion: first.current.version, expectedHash: first.current.hash };
    const same = await save(input); assert.equal(same.inserted, 0); assert.equal(same.unchanged, true); assert.equal(rows.length, 1);
    await rejected(() => store.saveInstallationMaterial({ ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: p.sourceHash, previewHash: p.previewHash }, 3));
    const unmark = await save({ ...input, allocations: [], reason: 'Desmarcar material' }); assert.equal(unmark.current.version, 2); assert.deepEqual(unmark.current.allocations, []); assert.equal(rows.length, 2);
  });
  await check('source/hash change and preview tampering conflict without insert; stale material is pending', async () => {
    reset(); const p = await preview(), request = { ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: p.sourceHash, previewHash: p.previewHash };
    purchases[0].rawLines = JSON.stringify([{ descripcion: 'Switch físico revisado', importe: '100' }]);
    await rejected(() => store.saveInstallationMaterial(request, 3)); assert.equal(rows.length, 0); purchases = [clone(purchaseFixture)];
    await rejected(() => store.saveInstallationMaterial({ ...request, previewHash: '0'.repeat(64) }, 3));
    await save(); purchases[0].state = 'PENDIENTE_REVISION';
    const pilot = await store.getInstallationMaterialPilot(2026, 3); assert.equal(pilot.pilot15[0].knownCostCents, 0); assert.equal(pilot.pilot15[0].status, 'PENDIENTE');
  });
  await check('current top15 only: nonpositive, foreign year, mayorista ON and identity quarantine rejected', async () => {
    reset();
    for (const patch of [{ baseText: '0.00' }, { baseText: '-10.00' }, { date: '2025-12-01' }, { identityConflict: true }, { idCliente: 1969 }, { series: 'OTRA', number: 'OTRA/1' }]) { sales = [{ ...saleFixture, ...patch }]; await rejected(() => preview()); }
    sales = Array.from({ length: 16 }, (_, i) => ({ ...saleFixture, saleId: `factura:${i + 1}`, nativeId: i + 1, baseText: `${1000 - i}.00` }));
    await rejected(() => preview(baseInput('factura:16'))); reset();
    // Repeated number with distinct native PK is valid, not a quarantine.
    sales.push({ ...saleFixture, saleId: 'factura:2', nativeId: 2 }); assert.equal((await store.getInstallationMaterialPilot(2026, 3)).pilot15.length, 2);
    reset();
  });
  await check('resolved mayorista OFF overrides selector1969/1851/1967; original identity/fingerprint unchanged', async () => {
    for (const idCliente of [1969, 1851, 1967]) {
      reset(); sales[0].idCliente = idCliente; overrides = [mayoristaOverrideFixture('OFF')];
      const before = JSON.stringify({ sales, overrides });
      const source = await prisma.$transaction(async (tx: any) => {
        await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
        return store.readInstallationMaterialSource((sql: string, args: unknown[] = []) => tx.$queryRawUnsafe(sql, ...args));
      }, { isolationLevel: 'RepeatableRead' });
      assert.equal(source.mayoristaExclusionsResolved, true); assert.deepEqual(source.excludedSaleIds, []);
      assert.equal(source.sales[0].idCliente, idCliente); assert.equal(source.allSales[0].idCliente, idCliente);
      const pilot = await store.getInstallationMaterialPilot(2026, 3), row = pilot.pilot15[0];
      assert.equal(pilot.pilot15.length, 1); assert.equal(row.sale.idCliente, idCliente); assert.equal(row.sale.nativeId, 1);
      assert.equal(row.saleFingerprint, core.saleFingerprint(source.sales[0]));
      assert.equal(pilot.references.sales[0].fingerprint, row.saleFingerprint); assert.deepEqual(pilot.scope.excludedSaleIds, []);
      assert.equal(row.costCents, null); assert.equal(row.marginAfterMaterialCents, null);
      assert.equal((await preview()).summary.knownCostCents, 6000);
      assert.equal(JSON.stringify({ sales, overrides }), before); assert.equal(rows.length, 0);
    }
    reset();
  });
  await check('mayorista AUTO/default selector1969/1851/1967 excludes; AUTO other client stays eligible', async () => {
    for (const idCliente of [1969, 1851, 1967]) for (const mode of [null, 'AUTO'] as const) {
      reset(); sales[0].idCliente = idCliente; overrides = mode ? [mayoristaOverrideFixture(mode)] : [];
      const pilot = await store.getInstallationMaterialPilot(2026, 3);
      assert.equal(pilot.pilot15.length, 0); assert.equal(pilot.totals.allInstCount, 0);
      assert.deepEqual(pilot.scope.excludedSaleIds, ['factura:1']);
      await assert.rejects(() => preview(), (e: any) => e.status === 409 && e.code === 'INSTALLATION_MATERIAL_OUTSIDE_CURRENT_PILOT');
    }
    reset(); overrides = [mayoristaOverrideFixture('AUTO')];
    assert.equal((await store.getInstallationMaterialPilot(2026, 3)).pilot15.length, 1); reset();
  });
  await check('explicit mayorista ON excludes nonselector and reclassified manual material stays outside pilot', async () => {
    reset(); await save(); const before = JSON.stringify(rows), beforeOverride = await store.getInstallationMaterialPilot(2026, 3);
    overrides = [mayoristaOverrideFixture('ON')];
    const pilot = await store.getInstallationMaterialPilot(2026, 3);
    assert.equal(sales[0].idCliente, 100); assert.equal(pilot.pilot15.length, 0); assert.equal(pilot.totals.allInstCount, 0);
    assert.deepEqual(pilot.scope.excludedSaleIds, ['factura:1']); assert.notEqual(pilot.sourceHash, beforeOverride.sourceHash);
    assert.deepEqual(pilot.references.sales, beforeOverride.references.sales);
    await assert.rejects(() => preview({ ...baseInput(), expectedVersion: rows[0].version, expectedHash: rows[0].hash }),
      (e: any) => e.status === 409 && e.code === 'INSTALLATION_MATERIAL_OUTSIDE_CURRENT_PILOT');
    assert.equal(JSON.stringify(rows), before); reset();
  });
  await check('OFF preserves manual source proof; original customer change still makes material stale and identity conflict stays quarantined', async () => {
    reset(); sales[0].idCliente = 1969; overrides = [mayoristaOverrideFixture('OFF')]; await save();
    const pilot = await store.getInstallationMaterialPilot(2026, 3), row = pilot.pilot15[0];
    assert.equal(row.sale.idCliente, 1969); assert.equal(row.status, 'MANUAL'); assert.equal(row.history.stale, false);
    assert.equal(row.saleFingerprint, rows[0].payload.saleFingerprint); assert.equal(row.knownCostCents, 6000);
    sales[0].idCliente = 100;
    const stale = (await store.getInstallationMaterialPilot(2026, 3)).pilot15[0];
    assert.equal(stale.history.stale, true); assert.equal(stale.knownCostCents, 0); assert.equal(stale.costCents, null);
    sales[0].identityConflict = true; assert.equal((await store.getInstallationMaterialPilot(2026, 3)).pilot15.length, 0); reset();
  });
  await check('pilot GET exposes source bookDateMax including outside top15/excluded rows, null on empty census', async () => {
    reset(); sales.push({ ...saleFixture, saleId: 'factura:2', nativeId: 2, idCliente: 1969, date: '2026-12-03' });
    let pilot = await store.getInstallationMaterialPilot(2026, 3);
    assert.equal(pilot.pilot15.length, 1); assert.equal(pilot.bookDateMax, '2026-12-03');
    sales = Array.from({ length: 16 }, (_, i) => ({ ...saleFixture, saleId: `factura:${i + 1}`, nativeId: i + 1,
      baseText: `${1000 - i}.00`, date: i === 15 ? '2026-12-02' : saleFixture.date }));
    pilot = await store.getInstallationMaterialPilot(2026, 3);
    assert.equal(pilot.pilot15.length, 15); assert.equal(pilot.bookDateMax, '2026-12-02');
    sales = []; pilot = await store.getInstallationMaterialPilot(2026, 3);
    assert.equal(pilot.bookDateMax, null); assert.equal(pilot.pilot15.length, 0); reset();
  });
  await check('empty complete rejects exact409 code; empty false replacement keeps full cost and margin NULL', async () => {
    reset(); const empty = { ...baseInput(), allocations: [], materialComplete: true };
    await assert.rejects(() => preview(empty), (e: any) => e.status === 409 && e.code === 'INSTALLATION_MATERIAL_COMPLETE_REQUIRES_LINKED_MATERIAL');
    assert.equal(rows.length, 0); assert.equal((await preview({ ...empty, materialComplete: false })).summary.knownCostCents, 0);
    await save({ ...empty, materialComplete: false }); const pilot = await store.getInstallationMaterialPilot(2026, 3), row = pilot.pilot15[0];
    assert.equal(row.knownCostCents, 0); assert.equal(row.materialComplete, false); assert.equal(row.costCents, null);
    assert.equal(row.fullMaterialCostCents, null); assert.equal(row.marginAfterMaterialCents, null); assert.equal(row.costStatus, 'PENDIENTE');
    assert.equal(pilot.totals.fullMaterialCostCents, null); assert.equal(pilot.totals.marginAfterMaterialCents, null); reset();
  });
  await check('pending purchases retained with state/blockers but never used as cost; C9 alone insufficient', async () => {
    reset();
    for (const patch of [{ state: 'PENDIENTE_REVISION' }, { quality: 'COPIA' }, { copyOfId: 'copy' }, { confirmingEvidence: true }, { hasCopies: true }, { externalDuplicate: true }, { rawLines: null }, { rawLines: '[{"descripcion":"Servicio recurrente","importe":"100"}]' }, { materialLabel: false }]) {
      purchases = [{ ...purchaseFixture, ...patch }]; const detail = await store.getInstallationMaterialDetail('factura:1', 3);
      assert.equal(detail.allPurchasesSearch.purchases.length, 1); assert.ok(detail.allPurchasesSearch.purchases[0].blockedReasons.length); await rejected(() => preview());
    }
    reset();
  });
  await check('OCR fallback only when native absent/completed, exact lexemes and semantic conflicts blocked', async () => {
    reset();
    const native = JSON.parse(purchaseFixture.rawLines);
    purchases[0].rawLines = null; purchases[0].ocrInternal = JSON.stringify({ lineas: native, email: 'never-return@example.invalid', private: 'must-not-return' });
    const p = await preview(); assert.equal(p.summary.knownCostCents, 6000);
    let detail = await store.getInstallationMaterialDetail('factura:1', 3);
    assert.ok(!JSON.stringify(detail).includes('never-return') && !JSON.stringify(detail).includes('must-not-return'));
    purchases[0].rawLines = purchaseFixture.rawLines;
    purchases[0].ocrInternal = JSON.stringify({ lineas: native.map((l: any) => ({ ...l, clienteMatch: { score: 0.99 } })) });
    await preview();
    purchases[0].ocrInternal = JSON.stringify({ lineas: [{ ...native[0], importe: '99' }] }); await rejected(() => preview());
    purchases[0].rawLines = null; purchases[0].ocrInternal = JSON.stringify({ lineas: native, error: true }); await rejected(() => preview());
    purchases[0].ocrInternal = JSON.stringify({ lineas: native }); purchases[0].ocrCompleted = false; await rejected(() => preview());
    purchases[0].ocrCompleted = true; purchases[0].rawLines = '{malformed'; await rejected(() => preview());
    purchases[0].rawLines = null; purchases[0].ocrInternal = JSON.stringify({ lineas: native, concepto: 'ERROR_OCR: documento incompleto' }); await rejected(() => preview());
    purchases[0].ocrInternal = JSON.stringify({ lineas: native }); purchases[0].dateProvenance = 'NOMBRE_ARCHIVO'; await rejected(() => preview());
    reset();
  });
  await check('global native links/client/splits/document source aliases reserve complete invoice', async () => {
    reset();
    for (const route of ['links', 'client', 'split', 'document', 'imputed', 'cost', 'snapshot']) {
      if (route === 'links') links = [{ id: 'l', purchaseId: 'purchase-1', saleId: 'outside-year', percentage: '1' }];
      if (route === 'client') imputations = [{ id: 'i', purchaseId: 'purchase-1', amount: '1', updated: '2024-01-01' }];
      if (route === 'split') splits = [{ id: 's', purchaseId: 'purchase-1', sourceId: 'source-1', version: 1, cents: '1', hash: 'x' }];
      if (route === 'document') documents = [{ id: 'd', purchaseId: 'purchase-1', sourceId: 'source-1', rol: 'EVIDENCIA', version: 'x', sourceVersion: 1, sourceHash: 'x', sourceState: 'REVISADO' }];
      if (route === 'imputed') purchases[0].imputed = true;
      if (route === 'cost') costs = [{ key: 'outside-2023', version: 1, hash: 'x', aliases: { source: 'factura:purchase-1:linea:0' } }];
      if (route === 'snapshot') snapshots = [{ kind: 'REAL', month: '2023-01', version: 1, sources: [{ sourceId: 'purchase-1', status: 'REAL' }] }];
      await rejected(() => preview()); reset();
    }
  });
  await check('global material reservation outside pilot/year prevents oversubscription', async () => {
    reset(); const first = await save();
    const other = clone(rows[0]); other.key = 'inst-material:factura:999'; other.payload.saleId = 'factura:999'; other.payload.allocations[0].amountCents = 7000; other.hash = types.sourceHash(other.payload); rows = [other];
    await rejected(() => preview()); assert.equal(rows.length, 1);
    // Changing another material head after preview invalidates its proof even when total still fits.
    rows = []; const p = await preview(); other.payload.allocations[0].amountCents = 1000; other.hash = types.sourceHash(other.payload); rows = [other];
    await rejected(() => store.saveInstallationMaterial({ ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: p.sourceHash, previewHash: p.previewHash }, 3));
    reset();
  });
  await check('historical sale with line-key and outside-lookback purchase is read for global caps, never a pilot sale', async () => {
    reset(); await save(); const other = clone(rows[0]);
    const historicSale = { ...saleFixture, saleId: 'factura:999', nativeId: 999, date: '2024-11-01', rawLines: purchaseFixture.rawLines };
    sales.push(historicSale); purchases[0].date = '2024-10-01';
    other.key = 'inst-material:factura:999'; other.payload.saleId = 'factura:999'; other.payload.allocations[0].amountCents = 3000;
    other.payload.allocations[0].saleLineKey = core.parseMaterialLines(historicSale.rawLines).lines[0].key;
    other.hash = types.sourceHash(other.payload); rows = [other];
    const p = await preview(); assert.equal(p.summary.knownCostCents, 6000);
    const pilot = await store.getInstallationMaterialPilot(2026, 3); assert.equal(pilot.pilot15.length, 1); assert.equal(pilot.pilot15[0].sale.saleId, 'factura:1');
    assert.ok(traces.some(t => t.sql.includes('WHERE f.id=ANY') && t.args[0].includes(999)));
    assert.ok(traces.some(t => t.sql.includes('FROM facturas_recibidas fr WHERE') && t.args[2].includes('purchase-1')));
    reset();
  });
  await check('detail/search bounded50 escaped parameterized allowlist, history50 preserved', async () => {
    reset(); await save(); const pristine = clone(rows);
    for (let i = 2; i <= 52; i++) rows.push({ ...clone(pristine[0]), version: i });
    purchases = Array.from({ length: 53 }, (_, i) => ({ ...purchaseFixture, id: `purchase-${i + 1}` }));
    const detail = await store.getInstallationMaterialDetail('factura:1', 3, { q: '%_\\', page: 0 });
    assert.equal(detail.history.length, 50); assert.equal(detail.hasMoreHistory, true); assert.equal(detail.allPurchasesSearch.purchases.length, 50); assert.equal(detail.allPurchasesSearch.hasMore, true);
    assert.ok(!('rawLines' in detail.allPurchasesSearch.purchases[0])); assert.ok(!JSON.stringify(detail).includes('datos_ocr_raw'));
    const search = traces.findLast(t => t.sql.startsWith('SELECT id FROM facturas_recibidas WHERE'))!; assert.equal(search.args[2], '%\\%\\_\\\\%');
    reset();
  });
  await check('malformed sidecar hash/schema/key/actor/timestamp/version quarantined 409', async () => {
    reset(); await save(); const good = clone(rows[0]);
    for (const change of [(r: any) => r.payload.reason = 'tamper', (r: any) => { r.payload.schema = 'other'; r.hash = types.sourceHash(r.payload); },
      (r: any) => r.key = 'inst-material:factura:2', (r: any) => r.actorId = 4, (r: any) => r.recordedAt = 'bad', (r: any) => r.version = 0,
      (r: any) => { r.payload.purchaseFingerprints = {}; r.hash = types.sourceHash(r.payload); }]) {
      rows = [clone(good)]; change(rows[0]); await rejected(() => store.getInstallationMaterialPilot(2026, 3));
    }
    reset();
  });
  await check('latest sidecar census paginates literal500 and corruption beyond first page never ignored', async () => {
    reset(); await save(); const good = clone(rows[0]);
    rows = Array.from({ length: 501 }, (_, i) => {
      const row = clone(good), id = i + 1000;
      row.key = `inst-material:factura:${id}`; row.payload.saleId = `factura:${id}`;
      row.payload.allocations = []; row.payload.materialComplete = false; row.payload.purchaseFingerprints = {};
      row.hash = types.sourceHash(row.payload); return row;
    });
    const heads = await store.readInstallationMaterialDecisions({ async $queryRawUnsafe(sql: string) {
      assert.match(sql, /^SELECT DISTINCT ON/); assert.match(sql, /LIMIT 500 OFFSET \d+$/);
      return pageOf(sql, rows);
    } });
    assert.equal(heads.length, 501);
    rows[500].payload.reason = 'tampered after page500';
    await rejected(() => store.readInstallationMaterialDecisions({ $queryRawUnsafe: async (sql: string) => pageOf(sql, rows) }));
    reset();
  });
  await check('concurrent FIRST save one winner; Serializable/unique/deadlock map409 NO retry', async () => {
    reset(); const p = await preview(), request = { ...baseInput(), action: 'INSTALACIONES_MATERIAL_GUARDAR', expectedSourceHash: p.sourceHash, previewHash: p.previewHash };
    const results = await Promise.allSettled([store.saveInstallationMaterial(request, 3), store.saveInstallationMaterial(request, 3)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason.status, 409); assert.equal(rows.length, 1);
    for (const code of ['P2034', 'P2002', '40001', '23505', '40P01', 'RAW:40001', 'RAW:23505', 'RAW:23514']) { reset(); failCode = code; await rejected(() => save()); assert.equal(rows.length, 0); } failCode = null;
  });
  await check('only reference INSERT, no migrations/source mutations/network, correct RO and writer lock', async () => {
    assert.equal(networkAttempts, 0); assert.ok(receipts.filter(r => r.inserts).every(r => r.writer && r.lock && !r.readOnly));
    const source = readFileSync(resolve(root, 'lib/rentabilidad/instalaciones-material-store.ts'), 'utf8');
    assert.equal((source.match(/INSERT INTO /g) ?? []).length, 1); assert.ok(!/\b(?:UPDATE|DELETE|ALTER|CREATE|TRUNCATE)\s+(?:TABLE|facturas|rentabilidad)/.test(source));
    assert.ok(!/fetch\(|axios|PrismaClient|(?:dotenv|readFileSync)\(|process\.env\.[A-Z_]+\s*=(?!=)/.test(source));
  });
  console.log(`OK ${passed} INSTALLATION MATERIAL STORE offline checks. No DB/network/users/build. SSI is synthetic, not PostgreSQL certification.`);
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  globalThis.fetch = originals.fetch; net.connect = originals.connect; net.createConnection = originals.create; tls.connect = originals.tls;
  for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, previousEnv);
});
