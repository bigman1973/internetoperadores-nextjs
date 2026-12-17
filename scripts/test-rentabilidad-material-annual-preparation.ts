import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

/** SYNTHETIC_OFFLINE_ONLY: pinned legacy oracle, no DB/network/env changes/files
 * outside this test. Real material source/core/overlay, base reader, memoization,
 * compaction, hashes and seals; only connection/public projection/rules are doubles.
 * Run: node --import tsx --test scripts/test-rentabilidad-material-annual-preparation.ts
 */
const root = resolve(__dirname, '..'), baseline = '81ca866727260a472d96b1f698ec364878028d4a';
const native = createRequire(resolve(root, 'package.json'));
const readerFile = 'lib/rentabilidad/bloques-reader.ts', detailFile = 'lib/rentabilidad/detail-cache-store.ts';
const frozen = (file: string) => execFileSync('git', ['show', `${baseline}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
const oldReader = frozen(readerFile), oldDetail = frozen(detailFile);
const newReader = readFileSync(resolve(root, readerFile), 'utf8'), newDetail = readFileSync(resolve(root, detailFile), 'utf8');
const copy = <T>(value: T): T => structuredClone(value);
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); Object.values(value).forEach(freeze);
  }
  return value;
}
function compile(text: string, file: string, imports: Record<string, any>, date: unknown = Date, env: Record<string, string> = {}): any {
  const output = ts.transpileModule(text, { fileName: file, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  assert.equal(output.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} as any };
  // Native realm is essential: canonical hashing rejects foreign prototypes.
  vm.compileFunction(output.outputText, ['module', 'exports', 'require', 'process', 'Date'], { filename: file })(
    module, module.exports, (id: string) => {
      assert(Object.hasOwn(imports, id), `FORBIDDEN_IMPORT:${id}`); return imports[id];
    }, { env }, date);
  return module.exports;
}
const pure = (name: string) => native(`./lib/rentabilidad/${name}.ts`);
const types = pure('types'), blocks = pure('bloques'), presentation = pure('presentation');
const estimation = pure('instalaciones-estimacion'), fast = pure('fast-summary'), stage = pure('detail-cache-stage');
const detail = pure('detail-cache');
const coreFile = 'lib/rentabilidad/instalaciones-material-core.ts';
const core = compile(frozen(coreFile), coreFile, { './types': types, './instalaciones-estimacion': estimation,
  '../area4/policy': { configuredArea4OwnerId: () => 3 } });
const mayoristaFile = 'lib/rentabilidad/mayorista.ts';
const mayorista = compile(frozen(mayoristaFile), mayoristaFile, { zod: native('zod'), './types': types,
  '../area4/policy': { configuredArea4OwnerId: () => 3 } });
const mayoristaStoreFile = 'lib/rentabilidad/mayorista-store.ts';
const mayoristaStore = compile(frozen(mayoristaStoreFile), mayoristaStoreFile, {
  'node:crypto': native('node:crypto'), zod: native('zod'), './types': types, './mayorista': mayorista });
const materialFile = 'lib/rentabilidad/instalaciones-material-store.ts';
const materialText = frozen(materialFile);
// These optimized modules are shared, unchanged financial authorities, not a
// rewritten expected result. Fail if the scope drifts while the oracle runs.
// Only the exact integration is restored; behavior has dedicated differential
// oracles: test-rentabilidad-detail-package-normalization.ts and
// test-rentabilidad-detail-normalization.ts. All other bytes remain frozen.
function restoreNativePackageValidation(source: string): string {
  const importLine = "import { normalizeAndValidateDetailPackage } from './detail-package-normalization';\n";
  const declaration = 'export function validatePreparedDetailCacheYear(raw: unknown): PreparedDetailCacheYear {\n';
  const integration = declaration
    + '  return normalizeAndValidateDetailPackage(raw, { validateNormalizedRow: validateNormalizedDetailCacheRow,\n'
    + '    sourceHash, nativeValidate: validatePreparedDetailCacheYearNative });\n'
    + '}\n'
    + '/** Custom JSON semantics and malformed package shapes keep the original boundary. */\n'
    + 'function validatePreparedDetailCacheYearNative(raw: unknown): PreparedDetailCacheYear {\n';
  assert.equal(source.split(importLine).length - 1, 1, 'DETAIL_PACKAGE_NORMALIZATION_IMPORT_OCCURRENCES');
  assert.equal(source.split(integration).length - 1, 1, 'DETAIL_PACKAGE_NORMALIZATION_WRAPPER_OCCURRENCES');
  return source.replace(importLine, '').replace(integration, declaration);
}
assert.equal(typeof pure('detail-package-normalization').normalizeAndValidateDetailPackage, 'function');
assert.equal(detail.validateNormalizedDetailCacheRow, undefined, 'Normalized row callback must remain private');
assert.equal(detail.validatePreparedDetailCacheYearNative, undefined, 'Native fallback must remain private');
assert.match(readFileSync(resolve(root, 'lib/rentabilidad/detail-package-normalization.ts'), 'utf8'),
  /normalizedRows\.map\(validation\.validateNormalizedRow\)/);
for (const file of [coreFile, materialFile, 'lib/rentabilidad/detail-cache.ts', 'lib/rentabilidad/types.ts',
  'lib/rentabilidad/instalaciones-material-bloques.ts', 'lib/rentabilidad/fast-summary.ts']) {
  const source = readFileSync(resolve(root, file), 'utf8');
  assert.equal(file === 'lib/rentabilidad/detail-cache.ts' ? restoreNativePackageValidation(source) : source,
    frozen(file), `UNAUTHORIZED_ORACLE_DRIFT:${file}`);
}
const reportText = frozen('lib/rentabilidad/report.ts');
const applyModeText = reportText.slice(reportText.indexOf('export function applyReportMode('), reportText.indexOf('async function operationalSources('));
// Frozen helpers and mode fragment execute the exact real/contracted conversion.
const engineText = frozen('lib/rentabilidad/engine.ts');
const moneyText = engineText.slice(engineText.indexOf('export function money('), engineText.indexOf('export function cents('));
const totalsText = reportText.slice(reportText.indexOf('const rawField='), reportText.indexOf('function payrollCost('));
const report = compile(moneyText + totalsText + applyModeText, 'apply-mode-fragment.ts', {});
const timestamp = '2026-12-15T08:00:00.000Z';
class FixedDate extends Date { constructor(value?: any) { super(value === undefined ? timestamp : value); } }
const principal = { actorId: 3, principalId: 3, isImpersonating: false, globalReadOnly: false };
const head = { revision: '40', id: '00000000-0000-4000-8000-000000000001', version: 2, hash: 'a'.repeat(64) };
const periods = (year = '2026') => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
type Fixture = { sales: any[]; purchases: any[]; decisions: any[]; links: any[]; documents: any[]; costs: any[]; snapshots: any[] };
const line = (id: number, amount = '200.00') => JSON.stringify([{ descripcion: `Switch industrial ${id}`,
  referencia: `SYN-${id}-EXACT`, cantidad: '1', importe: amount }]);
function fixture(): Fixture {
  const sales = Array.from({ length: 18 }, (_, i) => ({ nativeId: i + 1, saleId: `factura:${i + 1}`,
    number: `INST26/${i + 1}`, series: 'INST', date: `2026-${String(i % 12 + 1).padStart(2, '0')}-05`,
    baseText: i === 0 ? '200.00' : (400 - i).toFixed(2), idCliente: 100, clientName: 'Cliente sintético',
    issuedId: `e${i + 1}`, rawLines: i === 0 ? line(1) : null, concept: 'Instalación', identityConflict: false }));
  sales.push({ ...sales[0], nativeId: 99, saleId: 'factura:99', issuedId: 'e99', number: 'DRAX26/99', series: 'DRAX', rawLines: null });
  const purchases = [{ id: 'p1', provider: 'Proveedor sintético', number: 'REC/1', date: '2026-01-01', baseText: '60.00',
    rawLines: line(1, '60.00'), state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null,
    identityConflict: false, externalDuplicate: false, materialLabel: true, imputed: false,
    confirmingEvidence: false, hasCopies: false, ocrInternal: null, ocrCompleted: true, dateProvenance: 'DOCUMENTO' }];
  // Highest revenue keeps this AUTO row in top15, with genuinely disjoint stock.
  sales[0].baseText = '500.00'; sales[0].rawLines = line(1, '500.00');
  return { sales, purchases, decisions: [], links: [], documents: [], costs: [], snapshots: [] };
}
type Trace = { sql: string; args: unknown[] };
// The ONLY additive physical query: native human documents in the documented
// STAGING namespace. Empty evidence must preserve every legacy figure/hash.
// Pin the complete projection, namespace, PK order and 500-row page bound;
// offset 0 is the only permitted page because this offline oracle returns [].
const humanMaterialSql = `SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,concepto AS concept,
      estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS "copyOfId",
      conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",updated_at::text AS "sourceVersion",
      (nullif(archivo_url,'') IS NOT NULL AND nullif(onedrive_item_id,'') IS NOT NULL AND nullif(onedrive_drive_id,'') IS NOT NULL) AS "hasPdf",
      lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"
      FROM facturas_recibidas WHERE coalesce(archivo_onedrive,'') LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/%'
      ORDER BY id LIMIT 500 OFFSET 0`;
const isHumanMaterialSql = (sql: string) => sql.includes("FROM facturas_recibidas WHERE coalesce(archivo_onedrive,'') LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/%'");
function legacyPhysical(h: { physical: Trace[] }): Trace[] {
  return h.physical.filter(trace => {
    if (!isHumanMaterialSql(trace.sql)) return true;
    assert.equal(trace.sql, humanMaterialSql, 'EXACT_BOUNDED_HUMAN_MATERIAL_SELECT');
    assert.deepEqual(trace.args, []);
    return false;
  });
}
function harness(legacy: boolean, input = fixture(), environment: 'STAGING' | 'PRODUCTION' = 'STAGING') {
  const counts = { source: 0, pilot: 0, overlay: 0, factory: 0, base: 0, transactions: 0, humanRead: 0, humanProject: 0 };
  const physical: Trace[] = [], writes: string[] = [];
  const state: any = { input, active: false, readonly: false, identity: true, owner: true, installed: true,
    year: '2026', missing: null, badPhoto: null, revisionMonth: null, sourceError: null, pilotError: null, overlayError: null, blockPatch: null };
  const queryRefs: unknown[] = [];
  const material = compile(materialText, materialFile, { 'node:crypto': native('node:crypto'), zod: native('zod'), './types': types,
    './mayorista-store': mayoristaStore, './mayorista': mayorista, './instalaciones-estimacion': estimation,
    '../finanzas/invoice-quality': native('./lib/finanzas/invoice-quality.ts'), './instalaciones-material-core': core });
  const materialSource = material.readInstallationMaterialSource;
  material.readInstallationMaterialSource = async (query: any, ...args: any[]) => {
    counts.source++; assert(state.active && state.readonly); queryRefs.push(query);
    if (state.sourceError) throw state.sourceError;
    return freeze(await materialSource(query, ...args));
  };
  const overlay = pure('instalaciones-material-bloques');
  // Execute the candidate's real financial functions with closed pure imports;
  // never load invoice-store, invoice-graph, Prisma or a connection here.
  const financialFile = 'lib/rentabilidad/invoice-financial-material.ts';
  const financial = compile(readFileSync(resolve(root, financialFile), 'utf8'), financialFile, {
    './invoice-helpers': pure('invoice-helpers'), './reconciliation': pure('reconciliation'), './types': types,
  });
  const humanRead = financial.readHumanInvoiceMaterial, humanProject = financial.projectHumanInvoiceMaterial;
  financial.readHumanInvoiceMaterial = async (query: any, year: string) => {
    counts.humanRead++; assert(state.active && state.readonly); queryRefs.push(query);
    assert.equal(year, state.year);
    const invoices = await humanRead(query, year);
    assert.deepEqual(invoices, [], 'EMPTY_HUMAN_EVIDENCE');
    return freeze(invoices);
  };
  financial.projectHumanInvoiceMaterial = (report: any, invoices: any[]) => {
    counts.humanProject++; assert(state.active && state.readonly); assert.deepEqual(invoices, []);
    const before = JSON.stringify(report), projected = humanProject(report, invoices);
    assert.equal(projected, report, 'EMPTY_HUMAN_PROJECTION_IS_IDENTITY');
    assert.equal(JSON.stringify(report), before, 'EMPTY_HUMAN_PROJECTION_DOES_NOT_MUTATE');
    return projected;
  };
  const blockReader = compile(legacy ? oldReader : newReader, readerFile, {
    './meeting-reader': pure('meeting-reader'), './bloques': blocks, './bloques-public-year': pure('bloques-public-year'),
    './pr18-invoice-policy': pure('pr18-invoice-policy'), './native-sales-cursor': pure('native-sales-cursor'),
    './instalaciones-estimacion-store': { readInstallationRules: async () => [] }, './instalaciones-estimacion': estimation,
    './instalaciones-material-core': { ...core, buildInstallationMaterialPilot: (value: any) => {
      counts.pilot++; if (state.pilotError) throw state.pilotError;
      assert.equal(value.year, 2026); assert.equal(value.limit, 15); return freeze(core.buildInstallationMaterialPilot(value));
    } }, './instalaciones-material-store': material, './instalaciones-material-bloques': {
      applyInstallationMaterialOverlay: (b: any, value: any) => {
        counts.overlay++; if (state.overlayError) throw state.overlayError;
        return overlay.applyInstallationMaterialOverlay(freeze(b), value);
      } }, './red-componentes-store': { readRedComponentesProjection: async (_q: any, r: any) => r },
    './mayorista-store': mayoristaStore, './meeting-report': pure('meeting-report'),
    './invoice-financial-material': financial, './types': types,
  });
  const source = blockReader.readBusinessBlocksSource;
  blockReader.readBusinessBlocksSource = async (query: any, r: any, ...args: any[]) => {
    counts.base++; assert(state.active && state.readonly); queryRefs.push(query);
    const result = await source(query, r, ...args);
    // Vary native evidence/documents per attachment, even though source/pilot
    // must stay annual. This proves no first-month overlay result is reused.
    if (r.period.endsWith('-02')) result.documents[0].purchaseDocuments.push({ id: 'p1', number: 'REC/1', sourceHref: '/native', status: 'PENDIENTE' });
    if (r.period.endsWith('-03')) result.documents[0].number = 'INST26/MISMATCH';
    if (state.blockPatch) Object.assign(result, copy(state.blockPatch));
    return freeze(result);
  };
  if (!legacy) {
    const factory = blockReader.createBusinessBlocksMaterialAnnualOverlay;
    blockReader.createBusinessBlocksMaterialAnnualOverlay = (...args: any[]) => { counts.factory++; return factory(...args); };
  }
  const page = (sql: string, rows: any[]) => copy(rows.slice(Number(sql.match(/OFFSET (\d+)$/)?.[1] ?? 0),
    Number(sql.match(/OFFSET (\d+)$/)?.[1] ?? 0) + Number(sql.match(/LIMIT (\d+)/)?.[1] ?? 500)));
  const tx = {
    async $executeRawUnsafe(sql: string) {
      assert(state.active); assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert(!state.readonly);
      state.readonly = true; writes.push(sql); return 0;
    },
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      assert(state.active && state.readonly); blockReader.assertBusinessBlocksSelect(sql);
      assert.doesNotMatch(sql, /\b(?:nominas|empleados|sesiones)\b/i);
      physical.push({ sql, args: copy(args) });
      const f = state.input as Fixture;
      if (isHumanMaterialSql(sql)) {
        assert(!legacy); assert.equal(environment, 'STAGING');
        assert.equal(sql, humanMaterialSql, 'EXACT_BOUNDED_HUMAN_MATERIAL_SELECT');
        assert.deepEqual(args, []); return [];
      }
      if (sql.includes('current_database()')) {
        assert.deepEqual(args, []);
        if (sql.includes('transaction_isolation')) return [{ db: state.identity ? environment === 'STAGING' ? 'io_staging_finanzas' : 'railway' : 'wrong',
          usr: environment === 'STAGING' ? 'io_staging_finanzas' : 'postgres', ro: 'on', isolation: 'repeatable read', replication: 'origin' }];
        return [{ db: state.identity ? 'io_staging_finanzas' : 'wrong', usuario: 'io_staging_finanzas', readonly: 'on' }];
      }
      if (sql.includes('FROM usuarios_admin')) { assert.deepEqual(args, [3]); return state.owner ? [{ id: 3 }] : []; }
      if (sql.includes('count(t.oid)')) return [{ count: sql.includes('c.relname=ANY') ? stage.GET_DEPENDENCIES.length : 1 }];
      if (sql.includes('to_regclass')) return [{ installed: state.installed }];
      if (sql.includes('row_to_json')) { assert.deepEqual(args, []); assert(stage.GET_DEPENDENCIES.some((name: string) => sql.includes(`public."${name}"`))); return [{ rows: '1', fingerprint: 'b'.repeat(32) }]; }
      if (sql.includes('UNION ALL') && sql.includes('ORDER BY period LIMIT 12')) {
        assert.deepEqual(args, [...periods(state.year), fast.GET_GRAPH]);
        return periods(state.year).map((period: string) => ({ period, ...head, revision: state.revisionMonth === period ? '41' : '40' }));
      }
      if (sql === stage.FAST_HEAD_SQL || sql === 'SELECT production_head LIMIT 1') {
        assert.deepEqual(args, environment === 'STAGING' ? [args[0], fast.GET_GRAPH] : [fast.PRODUCTION_GET_GRAPH]);
        return state.missing === args[0] ? [] : [{ ...head, revision: state.revisionMonth === args[0] ? '41' : '40' }];
      }
      if (sql.startsWith('SELECT id,month,kind')) {
        const period = args[0]; assert.deepEqual(args, [period]);
        return [{ id: head.id, month: period, kind: 'PROYECCION', version: 2, sourceHash: head.hash, createdAt: timestamp,
          payload: { period, mode: 'real', generatedAt: timestamp, summary: { month: { income: 1.00000000003, cost: null, margin: null, pending: true } },
            products: [], clients: [], monthly: state.badPhoto === period ? [] : periods(period.slice(0, 4)).map(month => ({ month, products: [] })),
            controls: { sourceHash: head.hash }, notices: ['Aviso exacto'], serviceDevengo: null } }];
      }
      if (sql.includes('FROM rentabilidad_versiones')) {
        if (sql.includes('stable_key=ANY')) { assert.deepEqual(args, [f.sales.map(s => `mayorista:${s.saleId}`)]); return []; }
        assert.deepEqual(args, []);
        if (sql.includes("kind IN ('cost','externalCost')")) return page(sql, f.costs);
        assert.match(sql, /left\(stable_key,14\)='inst-material:'/); return page(sql, f.decisions);
      }
      if (sql.includes('FROM facturas f LEFT JOIN facturas_emitidas')) {
        if (sql.startsWith('SELECT f.id AS "nativeId"')) {
          assert.deepEqual(args, ['2026-01-01', '2027-01-01']); return page(sql, f.sales);
        }
        assert.deepEqual(args, [`${state.year}-01-01`, `${Number(state.year) + 1}-01-01`]);
        return page(sql, f.sales.map(s => ({ native_id: s.nativeId, isp_gestion_id: s.nativeId + 100, number: s.number, series: s.series,
          date: s.date, client_name: s.clientName, id_cliente: s.idCliente, base: s.baseText, total: s.baseText,
          issued_id: s.issuedId, state: 'EMITIDA', identity_conflict: s.identityConflict })));
      }
      if (sql.includes('FROM facturas_recibidas fr WHERE')) { assert.deepEqual(args, ['2025-09-01', '2027-01-01', [...new Set(f.decisions.flatMap(d => (d.payload?.allocations ?? []).map((a: any) => a.purchaseId)))]]); return page(sql, f.purchases); }
      if (sql.includes('FROM vinculaciones_facturas')) { assert.deepEqual(args, []); return page(sql, f.links); }
      if (sql.includes('FROM documentos_coste_operadora')) { assert.deepEqual(args, []); return page(sql, f.documents); }
      if (sql.includes('FROM imputaciones_coste_cliente') || sql.includes('FROM repartos_coste_cliente')) { assert.deepEqual(args, []); return []; }
      if (sql.includes('FROM rentabilidad_snapshots s ORDER BY s.kind')) { assert.deepEqual(args, []); return page(sql, f.snapshots); }
      if (sql.startsWith('SELECT count(id)::int')) { assert.deepEqual(args, [`${state.year}-01`, `${Number(state.year) + 1}-01`]); return [{ count: 0, invoice_fk_count: 0 }]; }
      const emptyAnnual = ['FROM facturas_emitidas e WHERE', 'FROM componentes_venta_servicio', 'FROM proveedores_venta_referencia',
        'FROM rentabilidad_lineas', 'FROM rentabilidad_snapshots s WHERE'];
      if (emptyAnnual.some(name => sql.includes(name))) {
        const dates = sql.includes('FROM rentabilidad_lineas') || sql.includes('FROM rentabilidad_snapshots') ? [`${state.year}-01`, `${Number(state.year) + 1}-01`] : [`${state.year}-01-01`, `${Number(state.year) + 1}-01-01`];
        assert.deepEqual(args, dates); return [];
      }
      if (sql.includes('FROM facturas_recibidas WHERE fecha')) { assert.deepEqual(args, [`${state.year}-01-01`, `${Number(state.year) + 1}-01-01`]); return []; }
      if (['FROM contratos_draxton ORDER BY id', 'FROM empresas_grupo_draxton', 'FROM contratos_proveedor_draxton ORDER BY id'].some(name => sql.includes(name))) {
        assert.deepEqual(args, []); return [];
      }
      assert.fail(`UNREVIEWED_SELECT:${sql}`);
    },
  };
  const prisma = { async $transaction(fn: any, options: any) {
    counts.transactions++; assert(!state.active); assert.deepEqual(options, { isolationLevel: 'RepeatableRead', timeout: 900_000, maxWait: 15_000 });
    state.active = true; state.readonly = false;
    // Frozen RR fixture per invocation; subsequent independent calls see changes.
    const original = state.input; state.input = freeze(copy(original));
    try { return await fn(tx); } finally { state.active = false; state.input = original; }
  } };
  const production = { FAST_PRODUCTION_HEAD_SQL: 'SELECT production_head LIMIT 1', productionFastSummaryInstalled: async () => true,
    readProductionFastSourcePin: async () => ({ historicalSourcePin: 'b'.repeat(64), installationsSourceHash: 'c'.repeat(64), sourcePin: 'd'.repeat(64) }),
    readDetailProductionPublication: async () => ({ payload: { snapshots: [], batch: {} } }) };
  const storeImports = { './bloques': blocks, './bloques-reader': blockReader, './detail-cache-stage': stage, './fast-summary': fast,
    './types': types, './detail-cache': detail, '../prisma': { prisma }, './presentation': presentation, './report': report,
    './detail-cache-production': production, './production-bloques-reader': { readBusinessBlocksSource: async (_q: any, r: any) => blocks.buildBusinessBlocks({
      report: r, sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [], source: { environment: 'PRODUCTION', database: 'railway', readOnly: true,
        bookCount: 0, bookDateMax: null, relationshipCount: 0 } }) }, './business-blocks-public-dto': pure('business-blocks-public-dto') };
  // Lexically injected private synthetic config: no real environment read or
  // modification, no guard removed/replaced in the oracle or candidate.
  const env = environment === 'STAGING' ? {
    DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
    FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
    RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3',
  } : {
    DATABASE_URL: 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway',
    FINANCE_STAGING_SANDBOX: '0', VERCEL_ENV: 'production', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
    RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3',
  };
  const api = compile(legacy ? oldDetail : newDetail, detailFile, storeImports, FixedDate, env);
  return { api, reader: blockReader, material, state, counts, physical, writes, queryRefs,
    run: (year = '2026', p: any = principal, mode: any = 'real') => { state.year = year; return api.prepareDetailCacheYear(year, p, mode); },
    withQuery: async (operation: (query: any) => Promise<any>) => {
      assert(!state.active); state.active = true; state.readonly = true;
      const query = fast.memoizeSnapshotQueries((sql: string, args: any[] = []) => tx.$queryRawUnsafe(sql, ...args));
      try { return await operation(query); } finally { state.active = false; }
    } };
}
async function outcome(fn: () => Promise<any>) {
  try { return { value: await fn() }; } catch (error) {
    const e = error as any; return { error: { name: e.name, message: e.message, code: e.code, status: e.status } };
  }
}

test('frozen HEAD81: annual 12× full JSON/seals/hash parity; source/pilot 1 versus 12; physical SQL/args/order unchanged', async () => {
  const f = freeze(fixture()), old = harness(true, f), current = harness(false, f);
  const expected = await old.run(), actual = await current.run();
  assert.deepEqual(actual, expected); assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  assert.equal(actual.rows.length, 12); assert.equal(current.counts.source, 1); assert.equal(current.counts.pilot, 1);
  assert.equal(old.counts.source, 12); assert.equal(old.counts.pilot, 12); assert.equal(current.counts.overlay, 12);
  assert.equal(current.counts.factory, 1); assert.equal(current.counts.transactions, 1);
  assert(current.queryRefs.every(q => q === current.queryRefs[0]));
  assert.deepEqual(legacyPhysical(current), old.physical); assert.deepEqual(current.writes, ['SET TRANSACTION READ ONLY']);
  assert.equal(current.counts.base, 12); assert.equal(current.counts.humanRead, 12);
  assert.equal(current.counts.humanProject, 24); assert.equal(old.counts.humanRead, 0);
  assert.equal(current.physical.filter(t => isHumanMaterialSql(t.sql)).length, 1,
    'Each of 12 base calls reads human evidence once; the same RR query memoizes its single empty page');
  assert.equal(new Set(current.physical.map(t => JSON.stringify(t))).size, current.physical.length,
    'Fixture has unique monthly heads; memoized annual queries execute once');
  const first = actual.rows[0].report.businessBlocks, second = actual.rows[1].report.businessBlocks, third = actual.rows[2].report.businessBlocks;
  const row = (b: any) => b.documents.find((d: any) => d.id === 'factura:1').installationMaterial;
  assert.equal(row(first).knownMaterial, 60); assert.equal(row(second).knownMaterial, 0);
  assert.deepEqual(row(second).excludedNativePurchaseIds, ['p1']);
  assert.equal(third.documents.find((d: any) => d.id === 'factura:1').installationMaterial, undefined);
  assert.notEqual(first.source.materialSourceHash, second.source.materialSourceHash);
  assert.notEqual(second.source.materialSourceHash, third.source.materialSourceHash);
  assert.equal(first.source.sourceHash, head.hash); assert.equal(first.installationMaterial.pilot.scope.limit, 15);
  assert.equal(first.installationMaterial.pilot.scope.year, 2026);
  console.log(JSON.stringify({ ok: true, baseline, annualSource: [old.counts.source, current.counts.source],
    annualPilot: [old.counts.pilot, current.counts.pilot], overlays: current.counts.overlay,
    physicalQueries: current.physical.length, humanReads: current.counts.humanRead,
    humanPhysicalQueries: current.physical.filter(t => isHumanMaterialSql(t.sql)).length,
    physicalWrites: 0, parity: 'exact twelve-row JSON, reports, metadata, hashes, pins and seals' }));
});

test('independent annual invocations observe changed sources, no global/query-keyed financial cache', async () => {
  const f = fixture(), current = harness(false, f), old = harness(true, f);
  const first = await current.run(); assert.deepEqual(first, await old.run());
  f.purchases[0].imputed = true;
  const second = await current.run(); assert.deepEqual(second, await old.run());
  assert.equal(current.counts.source, 2); assert.equal(current.counts.pilot, 2); assert.equal(current.counts.factory, 2);
  assert.notEqual(second.rows[0].reportHash, first.rows[0].reportHash);
  assert.notEqual(second.rows[0].report.businessBlocks.source.materialSourceHash, first.rows[0].report.businessBlocks.source.materialSourceHash);
  assert.deepEqual(legacyPhysical(current), old.physical);
  assert.equal(current.counts.humanRead, 24); assert.equal(current.counts.humanProject, 48);
  assert.equal(current.physical.filter(t => isHumanMaterialSql(t.sql)).length, 2,
    'Independent RR invocations each execute their own bounded human page');
});

test('manual history/coverage metadata and stale fingerprints remain exact for every monthly/native intersection', async () => {
  const f = fixture(), probe = harness(false, f);
  const material = await probe.withQuery(q => probe.material.readInstallationMaterialSource(q));
  const sale = material.sales.find((s: any) => s.saleId === 'factura:1'), purchase = material.purchases[0];
  const payload = { schema: core.INSTALLATION_MATERIAL_SCHEMA, saleId: sale.saleId,
    allocations: [{ purchaseId: purchase.id, purchaseLineKey: null, saleLineKey: null, quantity: null, amountCents: 2000 }],
    materialComplete: true, reason: 'Revisión documental sintética', actorId: 3, actorLabel: 'Víctor', recordedAt: timestamp,
    saleFingerprint: core.saleFingerprint(sale), purchaseFingerprints: { [purchase.id]: core.purchaseFingerprint(purchase) },
    sourceHash: material.sourceHash, previewHash: 'c'.repeat(64),
    saleCostCoverage: { coveredBaseCents: 25000, evidence: 'Evidencia documental sintética', scope: 'ALL_COSTS_OF_SALE_SLICE' } };
  f.decisions = [{ key: `inst-material:${sale.saleId}`, version: 2, hash: types.sourceHash(payload), actorId: 3, recordedAt: timestamp, payload }];
  for (const stale of [false, true]) {
    if (stale) f.sales[0].baseText = '501.00';
    const old = harness(true, f), current = harness(false, f);
    const expected = await old.run(), actual = await current.run();
    assert.deepEqual(actual, expected); assert.equal(JSON.stringify(actual), JSON.stringify(expected));
    const row = actual.rows[0].report.businessBlocks.documents.find((d: any) => d.id === sale.saleId).installationMaterial;
    assert.equal(row.history.version, 2); assert.equal(row.history.hash, f.decisions[0].hash);
    assert.equal(row.history.stale, stale); assert.equal(row.knownMaterial, stale ? 0 : 20);
    assert.equal(row.materialComplete, !stale); assert.equal(row.fullMaterialCost, stale ? null : 20);
    assert.equal(current.counts.source, 1); assert.equal(current.counts.pilot, 1); assert.deepEqual(legacyPhysical(current), old.physical);
  }
});

test('STAGING annual year outside 2026 preserves the twelve-row legacy package, no material preparation', async () => {
  const f = fixture(); f.sales.forEach(s => { s.date = s.date.replace('2026', '2025'); });
  const old = harness(true, f), current = harness(false, f);
  assert.deepEqual(await current.run('2025'), await old.run('2025'));
  assert.equal(current.counts.factory, 0); assert.equal(current.counts.source, 0); assert.equal(current.counts.pilot, 0);
  assert.deepEqual(legacyPhysical(current), old.physical);
  assert.equal(current.counts.humanRead, 12); assert.equal(current.counts.humanProject, 24);
  assert.equal(current.physical.filter(t => isHumanMaterialSql(t.sql)).length, 1);
});

test('successful public monthly calls keep source/pilot per invocation even with the very same memoized query', async () => {
  const old = harness(true), current = harness(false);
  const b = blocks.buildBusinessBlocks({ report: { period: '2026-01', mode: 'real', monthly: periods().map(month => ({ month, products: [] })) },
    sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [], source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true,
      bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  const run = (h: ReturnType<typeof harness>) => h.withQuery(async q => [
    await h.reader.readBusinessBlocksMaterialOverlay(q, b), await h.reader.readBusinessBlocksMaterialOverlay(q, b),
  ]);
  assert.deepEqual(await run(current), await run(old));
  assert.equal(current.counts.source, 2); assert.equal(current.counts.pilot, 2); assert.equal(current.counts.overlay, 2);
  assert.equal(current.queryRefs[0], current.queryRefs[1]); assert.deepEqual(legacyPhysical(current), old.physical);
  assert.equal(current.counts.humanRead, 0); assert.equal(current.counts.humanProject, 0);
});

test('public monthly wrapper still prepares independently per call and propagates identical failures', async () => {
  const old = harness(true), current = harness(false);
  const b = blocks.buildBusinessBlocks({ report: { period: '2026-01', mode: 'real', monthly: periods().map(month => ({ month, products: [] })) },
    sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [], source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true,
      bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  // A private query double supplies already guarded source failures, no connection.
  for (const h of [old, current]) { h.state.active = true; h.state.readonly = true; h.state.sourceError = new types.RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404); }
  const q = async () => [];
  assert.deepEqual(await outcome(() => current.reader.readBusinessBlocksMaterialOverlay(q, b)),
    await outcome(() => old.reader.readBusinessBlocksMaterialOverlay(q, b)));
  for (const h of [old, current]) {
    await outcome(() => h.reader.readBusinessBlocksMaterialOverlay(q, b)); assert.equal(h.counts.source, 2);
    const other = { ...b, period: '2025-01' }; assert.equal(await h.reader.readBusinessBlocksMaterialOverlay(q, other), other);
  }
});

test('factory never accepts raw prepared material; non2026/Production/unsafe blocks are untouched before source SQL', async () => {
  const current = harness(false), q = async () => { assert.fail('SOURCE_SQL_FORBIDDEN'); return []; };
  const attach = current.reader.createBusinessBlocksMaterialAnnualOverlay(q, { pilot: 'UNTRUSTED' });
  for (const patch of [{ period: '2025-01' }, { period: '2026-13' }, { period: '2026-01', source: { environment: 'PRODUCTION' } },
    { period: '2026-01', source: { environment: 'STAGING', database: 'railway', readOnly: true } },
    { period: '2026-01', source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: false } }]) {
    assert.equal(await attach(patch), patch);
  }
  assert.equal(current.counts.source, 0); assert.equal(current.counts.pilot, 0);
});

test('Production annual and STAGING contracted mode never construct or consume material preparation', async () => {
  for (const env of ['STAGING', 'PRODUCTION'] as const) {
    const old = harness(true, fixture(), env), current = harness(false, fixture(), env);
    const mode = env === 'STAGING' ? 'contratado' : 'real';
    const expected = await outcome(() => old.run('2026', principal, mode)), actual = await outcome(() => current.run('2026', principal, mode));
    assert.deepEqual(actual, expected); assert('value' in actual, JSON.stringify(actual));
    assert.equal(current.counts.factory, 0); assert.equal(current.counts.source, 0); assert.equal(current.counts.pilot, 0);
    assert.deepEqual(current.physical, old.physical);
    assert.equal(current.counts.humanRead, 0); assert.equal(current.counts.humanProject, 0);
  }
});

test('identity, ACL, installation, head/photo/revision, source/pilot/overlay errors retain legacy messages/status and fail closed', async () => {
  const patches = [{ identity: false }, { owner: false }, { installed: false }, { missing: '2026-01' }, { missing: '2026-06' },
    { badPhoto: '2026-01' }, { badPhoto: '2026-07' }, { revisionMonth: '2026-12' },
    { sourceError: new types.RentabilidadError('INSTALLATION_MATERIAL_HISTORY_QUARANTINED', 409) },
    { pilotError: new types.RentabilidadError('INSTALLATION_MATERIAL_DUPLICATE_PURCHASE', 409) },
    { overlayError: Error('INSTALLATION_MATERIAL_BLOCKS_SCOPE_INVALID') }];
  for (const patch of patches) {
    const old = harness(true), current = harness(false); Object.assign(old.state, patch); Object.assign(current.state, patch);
    const expected = await outcome(() => old.run()), actual = await outcome(() => current.run());
    assert('error' in expected); assert.deepEqual(actual, expected); assert.deepEqual(legacyPhysical(current), old.physical);
  }
  for (const p of [{ ...principal, actorId: 4 }, { ...principal, principalId: 4 }, { ...principal, isImpersonating: true }]) {
    assert.deepEqual(await outcome(() => harness(false).run('2026', p)), await outcome(() => harness(true).run('2026', p)));
  }
  for (const [year, mode] of [['invalid', 'real'], ['2026', 'invalid']]) {
    const current = harness(false), old = harness(true);
    assert.deepEqual(await outcome(() => current.run(year, principal, mode)), await outcome(() => old.run(year, principal, mode)));
    assert.equal(current.counts.transactions, 0);
  }
});

test('real material identity/history/census guard failures match frozen legacy, not manufactured prepared objects', async () => {
  const badFixtures = [fixture(), fixture(), fixture()];
  badFixtures[0].decisions = [{ key: 'inst-material:factura:1', version: 1, hash: 'a'.repeat(64), actorId: 3, recordedAt: timestamp, payload: {} }];
  badFixtures[1].sales.push(copy(badFixtures[1].sales[0]));
  badFixtures[2].purchases.push(copy(badFixtures[2].purchases[0]));
  for (const f of badFixtures) {
    const old = harness(true, f), current = harness(false, f);
    const expected = await outcome(() => old.run()); assert('error' in expected);
    assert.deepEqual(await outcome(() => current.run()), expected); assert.deepEqual(legacyPhysical(current), old.physical);
  }
  for (const identity of [[], [{ db: 'railway', usuario: 'postgres', readonly: 'on' }],
    [{ db: 'io_staging_finanzas', usuario: 'wrong', readonly: 'on' }],
    [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'off' }],
    [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }, {}]]) {
    const old = harness(true), current = harness(false);
    const b = { period: '2026-01', source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true } };
    const q = async (sql: string, args: unknown[] = []) => {
      assert.equal(sql, "SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1");
      assert.deepEqual(args, []); return identity;
    };
    for (const h of [old, current]) { h.state.active = true; h.state.readonly = true; }
    const expected = await outcome(() => old.reader.readBusinessBlocksMaterialOverlay(q, b)); assert('error' in expected);
    assert.deepEqual(await outcome(() => current.reader.createBusinessBlocksMaterialAnnualOverlay(q)(b)), expected);
    assert.equal(current.counts.pilot, 0); assert.equal(current.counts.overlay, 0);
  }
});

test('readers and publisher fences/budgets unchanged; transport has its own differential oracle', () => {
  const publisher = 'export async function publishDetailCacheYear';
  const oldPublisher = oldDetail.slice(oldDetail.indexOf(publisher));
  const newPublisher = newDetail.slice(newDetail.indexOf(publisher));
  const transaction = 'return db.$transaction(async tx=>{';
  const normalizeBatchStage = (text: string) => text
    .replace(/sourcePins\(tx,p\.environment,p\.environment==='STAGING'\)/g, 'sourcePins(tx,p.environment)')
    .replace("const publicationHeadsMap=p.environment==='STAGING'?await publicationHeads(tx,p.environment,p.rows.map(r=>r.period)):null;\n    for(const r of p.rows) {\n      const h=publicationHeadsMap?publicationHeadsMap.get(r.period):await head(tx,p.environment,r.period);",
      'for(const r of p.rows) {\n      const h=await head(tx,p.environment,r.period);');
  const publicationBoundary = 'for(const [index,r] of publicationRows.entries())';
  const publicationComments = '    // A durable worker checkpoint and this bounded slice commit together. All\n    // twelve heads/pins above remain fenced; readers never serve a partial year.\n';
  assert.ok(newPublisher.includes(publicationBoundary)); assert.ok(newPublisher.includes(publicationComments));
  assert.equal(normalizeBatchStage(newPublisher.slice(newPublisher.indexOf(transaction), newPublisher.indexOf(publicationBoundary)).replace(publicationComments, '')),
    oldPublisher.slice(oldPublisher.indexOf(transaction), oldPublisher.indexOf('for(const r of p.rows) {\n      await tx.$executeRawUnsafe')));
  const budget = "},{isolationLevel:'ReadCommitted',timeout:p.environment==='STAGING'?60_000:120_000,maxWait:15_000});";
  assert.ok(oldPublisher.includes(budget)); assert.ok(newPublisher.includes(budget));
  assert.match(newPublisher, /const validated=validateDetailCacheRow\(r\)/);
  assert.match(newPublisher, /stored\[0\]\.hash===r\.reportHash&&sourceHash\(stored\[0\]\.metadata\)===prepared\.metadataHash/);
  assert.match(newPublisher, /if\(exact\)proven=prepared\.validated/);
  assert.match(newPublisher, /const old=proven\?\?validateDetailCacheRow\(stored\[0\]\?\.payload\)/);
  const prepare = 'export async function prepareDetailCacheYear';
  assert.equal(newDetail.slice(0, newDetail.indexOf('async function publicationHeads(')), oldDetail.slice(0, oldDetail.indexOf('async function sourcePins(')));
  assert.equal(newDetail.slice(newDetail.indexOf('function pin('), newDetail.indexOf(prepare)), oldDetail.slice(oldDetail.indexOf('function pin('), oldDetail.indexOf(prepare)));
  const preparationBaseline=execFileSync('git',['show',`768e503a04652d91bbcade17be5eefd16a36679a:${detailFile}`],{cwd:root,encoding:'utf8'});
  assert.equal(newDetail.slice(newDetail.indexOf(prepare), newDetail.indexOf('/** Native owner-3-only')), preparationBaseline.slice(preparationBaseline.indexOf(prepare), preparationBaseline.indexOf('/** Native owner-3-only')));
  const wrapper = '/** Shared exact GET overlay';
  // Restore ONLY the reviewed human-financial integration. Each exact fragment
  // must occur once; all other reader bytes, SQL, guards and budgets stay pinned.
  const normalizeHumanFinancialIntegration = (source: string): string => {
    const intentional: [string, string][] = [
      ["import { readHumanInvoiceMaterial, projectHumanInvoiceMaterial } from './invoice-financial-material';\n"
        + "import { sourceHash } from './types';\n", ''],
      [`  // New panel documents need not exist in any old snapshot. Read their exact
  // validated native evidence inside this same guarded staging snapshot BEFORE
  // calculating blocks; reconciliation must still consume a sealed native pool.
  const humanInvoices = await readHumanInvoiceMaterial(query, period.slice(0, 4));
  report = projectHumanInvoiceMaterial(report, humanInvoices);
  const materialReport = projectHumanInvoiceMaterial(enrichedReport, humanInvoices);
  const neededPurchases = [...new Set([...links.map(l => l.purchaseId), ...sourceIds(materialReport), ...humanInvoices.map(row => String(row.id))])];`,
      '  const neededPurchases = [...new Set([...links.map(l => l.purchaseId), ...sourceIds(enrichedReport)])];'],
      ['  const zoomInvoiceCostsByMonth = await readZoomInvoiceMonthCosts(query, period.slice(0, 4), sales, humanInvoices);',
        '  const zoomInvoiceCostsByMonth = await readZoomInvoiceMonthCosts(query, period.slice(0, 4), sales);'],
      ['  const input: BusinessBlocksInput = { report: materialReport, sales, purchases, links, overrides, contractsByMonth, draxtonIds: ggcc.map(c => c.id), draxtonMetricsByMonth,',
        '  const input: BusinessBlocksInput = { report: enrichedReport, sales, purchases, links, overrides, contractsByMonth, draxtonIds: ggcc.map(c => c.id), draxtonMetricsByMonth,'],
      [`      sourceHash: humanInvoices.length ? sourceHash({ native: year?.source_hash ?? report.controls?.sourceHash ?? report.snapshot?.sourceHash ?? null,
        invoices: humanInvoices.flatMap(row => row.materialLines.map((line: any) => ({ key: line.key, hash: line.sourceHash, month: line.month }))).sort((a, b) => a.key.localeCompare(b.key)) })
        : year?.source_hash ?? report.controls?.sourceHash ?? report.snapshot?.sourceHash,`,
      '      sourceHash: year?.source_hash ?? report.controls?.sourceHash ?? report.snapshot?.sourceHash,'],
    ];
    return intentional.reduce((text, [integration, original], index) => {
      assert.equal(text.split(integration).length - 1, 1, `HUMAN_FINANCIAL_INTEGRATION_OCCURRENCES:${index}`);
      return text.replace(integration, original);
    }, source);
  };
  assert.equal(normalizeHumanFinancialIntegration(newReader.slice(0, newReader.indexOf(wrapper))), oldReader.slice(0, oldReader.indexOf(wrapper)));
  assert.doesNotMatch(newReader.slice(newReader.indexOf(wrapper)), /WeakMap|globalThis|process\.env|new Map|SET TRANSACTION|SELECT|\.set\(/);
  assert.match(newDetail, /isolationLevel:'RepeatableRead',timeout:900_000,maxWait:15_000/);
});
