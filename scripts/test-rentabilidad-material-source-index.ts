import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Module, { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import ts from 'typescript';

/** OFFLINE ONLY. Run: node --import tsx --test scripts/test-rentabilidad-material-source-index.ts
 * Frozen pre-index readSource fragment; both versions use the actual reviewed
 * local core/quality/hash/override code and exactly the same synthetic SELECTs.
 * No real Prisma, DB, network, .env, global environment changes or writes.
 * Row positions, duplicate evidence, hash inputs and query order are asserted.
 * Timing is diagnostic only: the deterministic work-reduction assertion is not
 * a replacement for any staging time budget or the full native REAL battery.
 */
const root = resolve(__dirname, '..');
const storeFile = 'lib/rentabilidad/instalaciones-material-store.ts';
const native = createRequire(resolve(root, 'package.json'));
const clone = <T>(value: T): T => structuredClone(value);
const startMarker = '  const reservationRows =';
const endMarker = "    if (evidence.length) reasons.push('PURCHASE_RESERVED_OTHER_ROUTE'";
// Captured verbatim from the pre-change module, not reconstructed from indexes.
const legacyFragment = `  const reservationRows = [...links.map(r => ({ ...r, route: 'LINK' })), ...imputations.map(r => ({ ...r, route: 'CLIENT' })), ...splits.map(r => ({ ...r, route: 'SPLIT' })), ...documents.map(r => ({ ...r, route: 'SOURCE_DOCUMENT' }))];
  const purchases: MaterialPurchase[] = purchaseRows.map(p => {
    const reasons: string[] = [];
    const evidence: any[] = reservationRows.filter(r => r.purchaseId === p.id);
    if (p.imputed !== false) reasons.push('PURCHASE_ALREADY_IMPUTED');
    if (p.hasCopies !== false) reasons.push('PURCHASE_COPY_FAMILY');
    if (p.confirmingEvidence !== false) reasons.push('PURCHASE_CONFIRMING_EVIDENCE');
    const ownDocs = documents.filter(d => d.purchaseId === p.id);
    const aliases = new Set<string>([p.id, \`factura:\${p.id}\`, \`recibida:\${p.id}\`, ...ownDocs.map(d => d.sourceId)]);
    for (const d of ownDocs) {
      // Any document/source relation reserves the whole invoice; no invented remainder.
      evidence.push(...reservationRows.filter(r => r.sourceId === d.sourceId || documents.some(other => other.sourceId === d.sourceId && other.purchaseId === r.purchaseId)));
    }
    for (const c of costs) {
      const values = Object.values(c.aliases ?? {}).filter((v): v is string => typeof v === 'string');
      if (values.some(v => [...aliases].some(a => v === a || v.startsWith(\`\${a}:linea:\`)))) evidence.push(c);
    }
    for (const s of snapshotSources) {
      if ((s.sources ?? []).some((c: any) => [c.sourceId, c.source].some(v => typeof v === 'string' && [...aliases].some(a => v === a || v.startsWith(\`\${a}:linea:\`))))) evidence.push(s);
    }
`;
const source = readFileSync(resolve(root, storeFile), 'utf8');
const start = source.indexOf(startMarker), end = source.indexOf(endMarker);
assert.ok(start >= 0 && end > start, 'Reviewed readSource boundaries must remain present');
assert.equal(source.indexOf(startMarker, start + 1), -1);
assert.equal(source.indexOf(endMarker, end + 1), -1);
const legacySource = source.slice(0, start) + legacyFragment + source.slice(end);
const allowed = new Set([storeFile, 'lib/rentabilidad/instalaciones-material-core.ts',
  'lib/rentabilidad/types.ts', 'lib/rentabilidad/mayorista.ts', 'lib/rentabilidad/mayorista-store.ts',
  'lib/rentabilidad/instalaciones-estimacion.ts', 'lib/finanzas/invoice-quality.ts',
  'lib/area4/policy.ts', 'lib/area4/section-registry.ts', 'lib/impuestos/auth-permisos.ts']);
function loader(legacy: boolean, capture = true) {
  const cache = new Map<string, any>();
  const hashInputs: any[] = [], imports: string[] = [];
  function load(file: string): any {
    assert.ok(allowed.has(file), `Forbidden local import: ${file}`);
    if (cache.has(file)) return cache.get(file).exports;
    const filename = resolve(root, file);
    const text = file === storeFile ? legacy ? legacySource : source : readFileSync(filename, 'utf8');
    const output = ts.transpileModule(text, { fileName: filename, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
    assert.equal((output.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
    // Same JS realm as fixtures: sourceHash intentionally rejects foreign prototypes.
    const mod = new Module(filename, module) as any;
    mod.filename = filename; cache.set(file, mod);
    mod.require = (id: string) => {
      imports.push(id);
      if (id === 'node:crypto' || id === 'zod') return native(id);
      assert.ok(id.startsWith('.'), `Forbidden runtime dependency: ${id}`);
      return load(resolve(root, dirname(file), id).slice(root.length + 1) + '.ts');
    };
    mod._compile(output.outputText, filename);
    if (file === 'lib/rentabilidad/types.ts' && capture) {
      const hash = mod.exports.sourceHash;
      mod.exports.sourceHash = (value: unknown) => { hashInputs.push(clone(value)); return hash(value); };
    }
    return mod.exports;
  }
  return { load, hashInputs, imports, store: load(storeFile) };
}
const indexed = loader(false), legacy = loader(true);
const types = legacy.load('lib/rentabilidad/types.ts');
const pure = legacy.load('lib/rentabilidad/mayorista.ts');

type Fixture = { sales: any[]; purchases: any[]; decisions: any[]; overrides: any[];
  links: any[]; imputations: any[]; splits: any[]; documents: any[]; costs: any[]; snapshots: any[] };
const materialLines = JSON.stringify([{ descripcion: 'Switch físico sintético', referencia: 'SYN-ABC-123', cantidad: '2', precio: '50', importe: '100' }]);
const sale = { nativeId: 1, saleId: 'factura:1', number: 'INST26/1', series: 'INST', date: '2026-11-01', baseText: '1000.00',
  idCliente: 100, clientName: 'Cliente sintético', issuedId: null, rawLines: null, concept: 'Factura Ventas', identityConflict: false };
function purchase(id: string, patch: any = {}) {
  return { id, provider: 'Proveedor sintético', number: `SYN-${id}`, date: '2026-10-01', baseText: '100.00', rawLines: materialLines,
    state: 'CONTABILIZADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
    materialLabel: true, imputed: false, confirmingEvidence: false, hasCopies: false, ocrInternal: null, ocrCompleted: true, dateProvenance: 'DOCUMENTO', ...patch };
}
function fixture(ids = ['p1', 'p2', 'p3']): Fixture {
  return { sales: [clone(sale)], purchases: ids.map(id => purchase(id)), decisions: [], overrides: [], links: [], imputations: [], splits: [], documents: [], costs: [], snapshots: [] };
}
function document(id: string, purchaseId: any, sourceId: any, version = 1) {
  return { id, purchaseId, sourceId, rol: 'EVIDENCIA', version, sourceVersion: 1, sourceHash: 'synthetic', sourceState: 'REVISADO' };
}
function cost(key: string, aliases: any, version = 1) { return { kind: 'cost', key, version, hash: 'synthetic', aliases }; }
function snapshot(month: string, sources: any, version = 1) { return { kind: 'REAL', month, version, sources }; }
function sqlDouble(f: Fixture, identity = { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }) {
  const traces: { sql: string; args: unknown[] }[] = [];
  const query = async (sql: string, args: any[] = []) => {
    traces.push({ sql, args: clone(args) });
    assert.match(sql.trim(), /^SELECT\b/i); assert.match(sql, /\bLIMIT\s+\d+/i);
    assert.doesNotMatch(sql, /;|SELECT\s+\*|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i);
    const page = (rows: any[]) => {
      const offset = Number(sql.match(/OFFSET (\d+)$/)?.[1] ?? 0);
      const limit = Number(sql.match(/LIMIT (\d+)/)?.[1] ?? 500);
      return rows.slice(offset, offset + limit);
    };
    if (sql.startsWith('SELECT current_database()')) return [identity];
    if (sql.includes('FROM rentabilidad_versiones')) {
      if (sql.includes("kind IN ('cost','externalCost')")) return page(f.costs);
      if (sql.includes('stable_key=ANY')) return page(f.overrides.filter(o => args[0].includes(o.key)));
      assert.match(sql, /left\(stable_key,14\)='inst-material:'/); return page(f.decisions);
    }
    if (sql.includes('FROM facturas f LEFT JOIN facturas_emitidas')) {
      if (sql.includes('f.id=ANY')) return page(f.sales.filter(s => args[0].includes(s.nativeId)));
      assert.deepEqual(args, ['2026-01-01', '2027-01-01']);
      return page(f.sales.filter(s => s.date >= args[0] && s.date < args[1]));
    }
    if (sql.includes('FROM facturas_recibidas fr WHERE')) {
      assert.deepEqual(args.slice(0, 2), ['2025-09-01', '2027-01-01']);
      return page(f.purchases.filter(p => p.date >= args[0] && p.date < args[1] || args[2].includes(p.id)));
    }
    if (sql.includes('FROM vinculaciones_facturas')) return page(f.links);
    if (sql.includes('FROM imputaciones_coste_cliente')) return page(f.imputations);
    if (sql.includes('FROM repartos_coste_cliente')) return page(f.splits);
    if (sql.includes('FROM documentos_coste_operadora')) return page(f.documents);
    if (sql.includes('FROM rentabilidad_snapshots s')) return page(f.snapshots);
    throw Error(`Unreviewed SELECT: ${sql}`);
  };
  return { query, traces };
}
async function parity(f: Fixture) {
  const untouched = clone(f), a = sqlDouble(clone(f)), b = sqlDouble(clone(f));
  indexed.hashInputs.length = 0; legacy.hashInputs.length = 0;
  const before = await legacy.store.readInstallationMaterialSource(a.query);
  const after = await indexed.store.readInstallationMaterialSource(b.query);
  assert.deepEqual(after, before, 'Complete public source, census hash, reasons and metadata');
  assert.deepEqual(indexed.hashInputs, legacy.hashInputs, 'Exact evidence arrays, ordering, multiplicity and all hash inputs');
  assert.deepEqual(b.traces, a.traces, 'Same SELECTs, bound args, pagination and order');
  assert.deepEqual(f, untouched, 'Fixtures must not be mutated');
  assert.ok(![...indexed.imports, ...legacy.imports].some(id => /prisma|dotenv|https?|net|tls/.test(id)), 'No forbidden runtime imports');
  return { before, after, traces: b.traces, hashInputs: clone(indexed.hashInputs) };
}

test('empty census and unreserved material preserve every field and hash', async () => {
  const empty = fixture([]); empty.sales = []; await parity(empty);
  const result = await parity(fixture());
  assert.ok(result.after.purchases.every((p: any) => p.reservedCents === 0 && p.blockedReasons.length === 0));
});

test('indexes are discarded between reads: changed routes, aliases and snapshots are immediately visible', async () => {
  const f = fixture(['p1']);
  const initial = await parity(f);
  f.documents = [document('d1', 'p1', 'source-1')];
  f.costs = [cost('c1', { source: 'source-1:linea:0' })];
  f.snapshots = [snapshot('2024-01', [{ sourceId: 'recibida:p1:linea:0', source: null, status: 'REAL' }])];
  const reserved = await parity(f);
  assert.notEqual(reserved.after.sourceHash, initial.after.sourceHash);
  assert.equal(reserved.after.purchases[0].reservedCents, 10000);
  f.documents = []; f.costs = []; f.snapshots = [];
  const restored = await parity(f);
  assert.deepEqual(restored.after, initial.after);
});

test('shared sources, duplicate document IDs and OR matches preserve repeated ordered evidence', async () => {
  const f = fixture();
  f.links = [{ id: 'same', purchaseId: 'p1', saleId: 'outside-year', percentage: '1' },
    { id: 'same', purchaseId: 'p2', saleId: 'outside-pilot', percentage: '2' }];
  f.links.push(clone(f.links[0]));
  f.imputations = [{ id: 'same', purchaseId: 'p2', amount: '1', updated: '2024-01-01' }];
  f.splits = [{ id: 'same', purchaseId: 'foreign', sourceId: 'shared', version: 1, cents: '1', hash: 'synthetic' }];
  f.documents = [document('duplicate-id', 'p1', 'shared'), document('duplicate-id', 'p2', 'shared'),
    document('duplicate-id', 'p1', 'shared', 2), document('duplicate-id', 'p3', 'unrelated')];
  f.documents.push(clone(f.documents[0]));
  const result = await parity(f);
  const evidence = result.hashInputs.find(v => Array.isArray(v) && v[0]?.route === 'LINK');
  const own = [...f.links.map(r => ({ ...r, route: 'LINK' })), ...f.imputations.map(r => ({ ...r, route: 'CLIENT' })),
    ...f.splits.map(r => ({ ...r, route: 'SPLIT' })), ...f.documents.map(r => ({ ...r, route: 'SOURCE_DOCUMENT' }))];
  const initial = own.filter(r => r.purchaseId === 'p1');
  const expansion = own.filter(r => r.sourceId === 'shared' || ['p1', 'p2'].includes(r.purchaseId));
  assert.deepEqual(evidence, [...initial, ...expansion, ...expansion, ...expansion]);
  assert.ok(evidence.length > new Set(evidence.map((r: any) => JSON.stringify(r))).size, 'Duplicate evidence is required, not deduplicated');
});

test('aliases preserve strict equality, every line prefix, overlapping delimiters and original row order', async () => {
  const f = fixture(['a', 'a:linea:b', 'prefix', 'case', 'empty']);
  f.documents = [document('d1', 'a', 'src:linea:nested'), document('d2', 'prefix', ''), document('d3', 'case', 'Mixed')];
  f.costs = [cost('same-key', { first: 'src:linea:nested:linea:0', second: 'a', third: 'factura:a:linea:1' }),
    cost('same-key', { source: 'a:linea:b:linea:2' }, 2), cost('boundary', { source: 'a:linea:linea:0' }),
    cost('empty-source', { source: ':linea:0' }), cost('exact', { source: 'recibida:a' }),
    cost('must-not-match', { source: 'a:lineage:0', another: 'a-extra:linea:0' }),
    cost('case-sensitive', { source: 'mixed:linea:0' }), cost('ignored-types', { source: null, n: 42, b: false, object: { source: 'empty' } }),
    cost('null-aliases', null)];
  f.costs.push(clone(f.costs[0]));
  f.snapshots = [snapshot('2023-01', [{ sourceId: 'factura:a:linea:0', source: 'a:linea:b', status: 'REAL' },
    { sourceId: 'src:linea:nested:linea:0', source: null, status: 'REAL' }]),
    snapshot('2023-01', [{ sourceId: null, source: ':linea:tail', status: 'REAL' }], 2),
    snapshot('2024-01', [{ sourceId: 'Mixed', source: 'recibida:a:linea:1', status: 'REAL' }]), snapshot('2024-02', null)];
  f.snapshots.push(clone(f.snapshots[0]));
  const result = await parity(f);
  assert.equal(result.after.purchases.find((p: any) => p.id === 'empty').reservedCents, 0);
  const evidence = result.hashInputs.find(v => Array.isArray(v) && v.some(r => r?.key === 'same-key'));
  assert.deepEqual(evidence.filter((r: any) => r.kind === 'cost').map((r: any) => r.key),
    ['same-key', 'same-key', 'boundary', 'exact', 'same-key']);
  assert.equal(evidence.filter((r: any) => r.month === '2023-01' && r.version === 1).length, 2);
});

test('nullable and non-string source aliases preserve the original interpolation semantics', async () => {
  const f = fixture(['null-owner', 'number-owner', 'bool-owner', 'none']);
  f.documents = [document('d1', 'null-owner', null), document('d2', 'number-owner', 17), document('d3', 'bool-owner', false),
    document('d4', 'outside', null)];
  f.splits = [{ id: 's-null', purchaseId: 'outside', sourceId: null, version: 1, cents: '1', hash: 'synthetic' }];
  f.costs = [cost('null-prefix', { source: 'null:linea:0' }), cost('number-prefix', { source: '17:linea:0' }),
    cost('bool-prefix', { source: 'false:linea:0' }), cost('not-coerced-exact', { source: '17' })];
  f.snapshots = [snapshot('2024-01', [{ sourceId: null, source: 'false:linea:1', status: 'REAL' }])];
  const result = await parity(f);
  assert.equal(result.after.purchases.find((p: any) => p.id === 'none').reservedCents, 0);
});

test('OCR/import/copy/quality/date/native guards retain all reasons and fingerprints', async () => {
  const patches = [{ imputed: true }, { hasCopies: true }, { confirmingEvidence: true }, { state: 'PENDIENTE_REVISION' },
    { quality: 'COPIA' }, { nature: 'OTRA' }, { copyOfId: 'copy' }, { identityConflict: true }, { externalDuplicate: true },
    { ocrInternal: '{malformed' }, { ocrCompleted: false }, { dateProvenance: 'NOMBRE_ARCHIVO' }, { dateProvenance: 'SIN_CONFIRMAR' },
    { baseText: 'unknown' }, { baseText: '0.00' }, { rawLines: '{malformed' }, { materialLabel: false },
    { rawLines: JSON.stringify([{ descripcion: 'Servicio recurrente', importe: '100' }]) },
    { rawLines: null, ocrInternal: JSON.stringify({ lineas: JSON.parse(materialLines), error: true }) },
    { rawLines: null, ocrInternal: JSON.stringify({ lineas: JSON.parse(materialLines), private: 'must-not-return' }) },
    { ocrInternal: JSON.stringify({ lineas: [{ descripcion: 'Switch físico', importe: '99' }] }) }];
  const f = fixture([]); f.purchases = patches.map((p, i) => purchase(`guard-${i}`, p));
  const result = await parity(f);
  assert.ok(result.after.purchases.slice(0, 19).every((p: any) => p.blockedReasons.length > 0));
  assert.ok(!JSON.stringify(result.after).includes('must-not-return'));
});

test('outside-year heads, outside-lookback purchases and mayorista exclusions preserve metadata', async () => {
  const f = fixture(['p1', 'old']); f.purchases[1].date = '2024-10-01';
  f.sales.push({ ...sale, nativeId: 999, saleId: 'factura:999', date: '2024-11-01' });
  f.sales[0].idCliente = 1969;
  const recordedAt = '2026-12-04T20:00:00.000Z';
  const payload = { schema: 'instalaciones-material-20261204-v1', saleId: 'factura:999',
    allocations: [{ purchaseId: 'old', purchaseLineKey: null, saleLineKey: null, amountCents: 1, quantity: null }],
    materialComplete: false, reason: 'Solo sintético', saleFingerprint: 'a'.repeat(64), purchaseFingerprints: { old: 'b'.repeat(64) },
    sourceHash: 'c'.repeat(64), previewHash: 'd'.repeat(64), actorId: 3, actorLabel: 'Víctor', recordedAt };
  f.decisions = [{ key: 'inst-material:factura:999', version: 1, hash: types.sourceHash(payload), actorId: 3, recordedAt, payload }];
  const override = { schema: pure.MAYORISTA_SCHEMA, saleId: 'factura:1', mode: 'OFF', manualCost: null,
    reason: 'Clasificación sintética', actorId: 3, actorLabel: 'Víctor', label: pure.MAYORISTA_MANUAL_LABEL,
    recordedAt, invoiceFingerprint: 'e'.repeat(64) };
  f.overrides = [{ key: pure.mayoristaStableKey(override.saleId), version: 1, hash: types.sourceHash(override), actorId: 3, recordedAt, payload: override }];
  const result = await parity(f);
  assert.deepEqual(result.after.excludedSaleIds, []); assert.equal(result.after.allSales.length, 2);
  assert.equal(result.after.sales.length, 1); assert.equal(result.after.purchases.length, 2);
  assert.equal(result.after.bookDateMax, sale.date); assert.equal(result.after.latestVersions[0].saleId, 'factura:999');
  assert.ok(result.traces.some(t => t.sql.includes('WHERE f.id=ANY')));
});

test('all relevant tables crossing the 500-row boundary preserve pagination and duplicate positions', async () => {
  const f = fixture(Array.from({ length: 501 }, (_, i) => `p${i}`));
  f.links = f.purchases.map((p, i) => ({ id: `l${i}`, purchaseId: p.id, saleId: 'outside', percentage: '1' }));
  f.documents = f.purchases.map((p, i) => document(`d${i}`, p.id, `source-${i}`));
  f.costs = f.purchases.map((p, i) => cost(`c${i}`, { source: `${p.id}:linea:0` }));
  f.snapshots = f.purchases.map((p, i) => snapshot(`synthetic-${i}`, [{ sourceId: `source-${i}:linea:0`, source: null, status: 'REAL' }]));
  const result = await parity(f);
  assert.equal(result.after.purchases.length, 501);
  assert.equal(result.traces.filter(t => /OFFSET 500$/.test(t.sql)).length, 5);
});

test('40 deterministic mixed fixtures preserve exact legacy hash inputs', async () => {
  let state = 0x39a82959;
  const next = (n: number) => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state % n; };
  for (let iteration = 0; iteration < 40; iteration++) {
    const f = fixture(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    const owners = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'outside'];
    const sources = ['s1', 's2', 's3:linea:x', 's4', '', null];
    for (let i = 0; i < 24; i++) {
      const owner = owners[next(owners.length)], sourceId = sources[next(sources.length)];
      f.documents.push(document(`repeat-${next(4)}`, owner, sourceId, 1 + next(3)));
      f.links.push({ id: `repeat-${next(4)}`, purchaseId: owners[next(owners.length)], saleId: 'outside', percentage: String(next(100)) });
      f.splits.push({ id: `repeat-${next(4)}`, purchaseId: owners[next(owners.length)], sourceId: sources[next(sources.length)], version: 1, cents: '1', hash: 'synthetic' });
      const value = next(2) ? `${owner}:linea:${next(3)}:linea:${next(3)}` : sourceId;
      f.costs.push(cost(`repeat-${next(4)}`, { source: value, 'document.purchaseId': owners[next(owners.length)], ignored: next(5) }));
      f.snapshots.push(snapshot(`2024-${next(12) + 1}`, [{ sourceId: value, source: `${sources[next(sources.length)]}:linea:0`, status: 'REAL' }]));
    }
    await parity(f);
  }
});

test('identity/read-only and duplicate purchase/sale quarantine remain enforced', async () => {
  for (const store of [legacy.store, indexed.store]) {
    for (const identity of [{ db: 'wrong', usuario: 'io_staging_finanzas', readonly: 'on' },
      { db: 'io_staging_finanzas', usuario: 'wrong', readonly: 'on' }, { db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'off' }]) {
      const double = sqlDouble(fixture(), identity);
      await assert.rejects(() => store.readInstallationMaterialSource(double.query), (e: any) => e.code === 'RENTABILIDAD_STAGING_REQUIRED' && e.status === 404);
      assert.equal(double.traces.length, 1, 'Reject before source SELECTs');
    }
    for (const duplicateSale of [false, true]) {
      const f = fixture();
      if (duplicateSale) f.sales.push(clone(f.sales[0])); else f.purchases.push(clone(f.purchases[0]));
      await assert.rejects(() => store.readInstallationMaterialSource(sqlDouble(f).query), (e: any) =>
        e.code === `INSTALLATION_MATERIAL_${duplicateSale ? 'SALE' : 'PURCHASE'}_IDENTITY_QUARANTINED` && e.status === 409);
    }
  }
});

test('unrelated alias census has deterministic O(rows), not O(purchases * rows), reads', async t => {
  const pCount = 180, rowCount = 600;
  const run = async (old: boolean) => {
    const loaded = loader(old, false), f = fixture(Array.from({ length: pCount }, (_, i) => `p${i}`));
    let costReads = 0, snapshotReads = 0;
    for (let i = 0; i < rowCount; i++) {
      const c = cost(`c${i}`, {}), aliases = { source: `unrelated-${i}:linea:0` };
      Object.defineProperty(c, 'aliases', { enumerable: true, get: () => { costReads++; return aliases; } }); f.costs.push(c);
      const s = snapshot(`synthetic-${i}`, []), sources = [{ sourceId: `unrelated-${i}:linea:0`, source: null, status: 'REAL' }];
      Object.defineProperty(s, 'sources', { enumerable: true, get: () => { snapshotReads++; return sources; } }); f.snapshots.push(s);
    }
    const started = performance.now();
    const output = await loaded.store.readInstallationMaterialSource(sqlDouble(f).query);
    return { output, costReads, snapshotReads, ms: performance.now() - started };
  };
  const before = await run(true), after = await run(false);
  assert.deepEqual(after.output, before.output);
  assert.equal(before.costReads, (pCount + 1) * rowCount);
  assert.equal(before.snapshotReads, (pCount + 1) * rowCount);
  assert.equal(after.costReads, 2 * rowCount);
  assert.equal(after.snapshotReads, 2 * rowCount);
  t.diagnostic(`Synthetic only: legacy ${before.ms.toFixed(1)} ms / indexed ${after.ms.toFixed(1)} ms; aliases and snapshot-source reads ${before.costReads + before.snapshotReads} -> ${after.costReads + after.snapshotReads}. No native REAL/staging timing claim.`);
});
