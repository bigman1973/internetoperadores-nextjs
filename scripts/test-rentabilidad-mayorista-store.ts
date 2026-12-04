import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import Module from 'node:module';
import ts from 'typescript';
import net from 'node:net';
import tls from 'node:tls';

/** OFFLINE ONLY. No .env, PrismaClient, engine, DB, sessions, browser or users.
 * Production modules are transpiled with a closed import allowlist; native auth
 * and transport alone are doubles. The SQL double checks bound values and sink
 * allowlists. Concurrent conflicts model PostgreSQL Serializable aborts, not a
 * PostgreSQL lock/trigger integration test. No operational files are written. */
const root = resolve(__dirname, '..');
const env = {
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@fixture.invalid/io_staging_finanzas',
  VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
  RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3', IO_PRODUCTION_READ_ONLY: '0', FINANCE_DEPLOYMENT_READ_ONLY: '0',
};
const previousEnv = { ...process.env };
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, env, { NODE_ENV: 'test' });
let networkAttempts = 0;
const forbiddenNetwork = () => { networkAttempts++; throw Error('NETWORK_FORBIDDEN'); };
const oldFetch = globalThis.fetch, oldConnect = net.connect, oldCreate = net.createConnection, oldTls = tls.connect;
globalThis.fetch = forbiddenNetwork as any; net.connect = forbiddenNetwork as any; net.createConnection = forbiddenNetwork as any; tls.connect = forbiddenNetwork as any;
const clone = <T>(value: T): T => structuredClone(value);
const emittedId = '4b6ca3ad-3722-4b36-a770-7bb8f8cad006';
const baseInvoice = { saleId: 'factura:1', number: 'INST26/1', series: 'INST', date: '2026-11-01', baseText: '100.00', idCliente: 1969, clientName: 'Cliente sintético', nativeId: 1, issuedId: null, identityConflict: false };
type Row = { key: string; version: number; hash: string; actorId: number; recordedAt: string; payload: any };
let rows: Row[] = [], invoices: any[] = [clone(baseInvoice)], role = 'SUPER_ADMIN', active = true, userId = 3, impersonation: any = null;
let sourceFixture: { native: any[]; issued: any[] } | null = null;
/** Evaluate only the actual, reviewed boolean SQL expressions over synthetic rows.
 * No SQL engine/DB: this catches number-only regressions without pretending to certify PostgreSQL. */
function sourcePredicate(sql: string, marker: string) {
  const at = sql.indexOf(marker); assert.ok(at >= 0, `Missing predicate ${marker}`);
  const start = sql.indexOf('(', at); let depth = 0, quoted = false, end = start;
  for (; end < sql.length; end++) {
    const c = sql[end];
    if (c === "'") { if (quoted && sql[end + 1] === "'") { end++; continue; } quoted = !quoted; }
    if (!quoted && c === '(') depth++;
    if (!quoted && c === ')') { depth--; if (depth === 0) { end++; break; } }
  }
  assert.equal(depth, 0);
  const expression = sql.slice(start, end)
    .replace(/(\w+\.\w+)::date/g, 'date($1)').replace(/(\w+\.\w+)::numeric/g, 'Number($1)').replace(/::text/g, '')
    .replace(/\bIS NOT NULL\b/g, '!= null').replace(/\bIS NULL\b/g, '== null')
    .replace(/<>/g, '!=').replace(/(?<![<>=!])=(?!=)/g, '==')
    .replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||').replace(/\bNOT\b/g, '!');
  assert.ok(!/SELECT|EXISTS|extract\(/i.test(expression));
  const evaluate = new Function('f', 'e', 'm', 'd', 'coalesce', 'nullif', 'upper', 'btrim', 'regexp_replace', 'date', 'round', `return ${expression}`);
  return (scope: any) => !!evaluate(scope.f, scope.e, scope.m, scope.d,
    (a: any, b: any) => a ?? b, (a: any, b: any) => a === b ? null : a,
    (s: string) => s.toUpperCase(), (s: string) => s.trim(),
    (s: string, pattern: string, replacement: string, flags: string) => s.replace(pattern === '[[:space:]]+' ? /\s+/g : new RegExp(pattern, flags), replacement),
    (s: string) => s.slice(0, 10), (n: number, scale: number) => Math.round(n * 10 ** scale) / 10 ** scale);
}
function sourceCensus(sql: string, source: { native: any[]; issued: any[] }) {
  assert.ok(!/FROM facturas x|extract\(year/i.test(sql));
  const linkedConflict = sourcePredicate(sql, '(e.id IS NOT NULL AND '), mirrorIdentity = sourcePredicate(sql, '(m.id_externo=f.');
  const mirrorConflict = sourcePredicate(sql, '(m.num_factura<>'), nativeIdentity = sourcePredicate(sql, '(e.id_externo=f.');
  const issuedCollision = sourcePredicate(sql, 'd.id<>e.id AND (');
  const natives = source.native.map(f => {
    const e = source.issued.find(e => e.factura_isp_id === f.id);
    return { saleId: `factura:${f.id}`, number: f.numero_documento, series: f.serie_factura, date: f.fecha, baseText: f.base,
      idCliente: f.id_cliente, clientName: f.nombre_completo, nativeId: f.id, issuedId: e?.id ?? null,
      identityConflict: !!e && linkedConflict({ f, e }) || source.issued.some(m => m.factura_isp_id == null && mirrorIdentity({ f, m }) && mirrorConflict({ f, m })) };
  });
  const issued = source.issued.filter(e => e.factura_isp_id == null && !source.native.some(f => nativeIdentity({ f, e }))).map(e => ({
    saleId: `emitida:${e.id}`, number: e.num_factura, series: e.serie ?? '', date: e.fecha.slice(0, 10), baseText: e.base,
    idCliente: null, clientName: e.cliente, nativeId: null, issuedId: e.id,
    identityConflict: (e.origen_sistema ?? '').toUpperCase() === 'ISPGESTION' || source.issued.some(d => d.id !== e.id && issuedCollision({ d, e })),
  }));
  return [...natives, ...issued];
}
let runtimeDb = 'io_staging_finanzas', runtimeUser = 'io_staging_finanzas';
let clientLoads = 0, authCalls = 0, sourceWrites = 0, transactionCount = 0, failCode: string | null = null;
const traces: Array<{ sql: string; values: any[]; readonly: boolean }> = [];
const receipts: Array<{ isolation: string; readOnly: boolean; locked: boolean; inserted: number }> = [];
let busy = false;
const prisma = {
  async $transaction(callback: any, options: any) {
    transactionCount++;
    assert.ok(['Serializable', 'RepeatableRead'].includes(options.isolationLevel));
    // Snapshot acquired before waiting on an advisory lock can abort under SSI.
    // Explicitly return a transport serialization failure for overlapping writers.
    if (options.isolationLevel === 'Serializable' && busy) throw Object.assign(Error('synthetic SSI'), { code: 'P2034' });
    const writer = options.isolationLevel === 'Serializable';
    if (writer) busy = true;
    const working = clone(rows), receipt = { isolation: options.isolationLevel, readOnly: false, locked: false, inserted: 0 };
    receipts.push(receipt);
    const query = async (sql: string, ...values: any[]) => {
      assert.equal(typeof sql, 'string');
      assert.ok(!/;|\b(?:UPDATE|DELETE|ALTER|DROP|CREATE|COPY|TRUNCATE)\b/i.test(sql));
      assert.ok(!/SELECT\s+\*/i.test(sql));
      assert.match(sql, /\bLIMIT\s+(?:\d+|\$\d+)/i);
      traces.push({ sql, values: clone(values), readonly: receipt.readOnly });
      if (sql.startsWith('SELECT current_database()')) return [{ db: runtimeDb, usuario: runtimeUser }];
      if (sql.startsWith('SELECT id FROM usuarios_admin')) {
        assert.match(sql, /activo=true AND rol::text='SUPER_ADMIN'/);
        if (writer) assert.match(sql, /FOR SHARE$/);
        return active && role === 'SUPER_ADMIN' && values[0] === 3 ? [{ id: 3 }] : [];
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        assert.ok(writer); assert.equal(values[0], 'rentabilidad:writer:v1'); receipt.locked = true; return [{ locked: '' }];
      }
      if (sql.includes('FROM rentabilidad_versiones')) {
        const keys = Array.isArray(values[0]) ? values[0] : [values[0]];
        let selected = working.filter(r => keys.includes(r.key)).sort((a, b) => b.version - a.version);
        if (sql.includes('DISTINCT ON')) selected = [...new Map(selected.map(r => [r.key, selected.find(s => s.key === r.key)!])).values()];
        return clone(selected.slice(0, sql.includes('LIMIT 51') ? 51 : 100));
      }
      if (sql.startsWith('WITH census AS')) {
        assert.ok(sql.includes('UNION ALL') && sql.includes('factura_isp_id IS NULL') && sql.includes('NOT EXISTS'));
        assert.ok(!sql.includes('total_impuesto') && !sql.includes('f.total'));
        const census = sourceFixture ? sourceCensus(sql, sourceFixture) : invoices;
        if (sql.includes('WHERE "saleId"=$1')) return clone(census.filter(i => i.saleId === values[0]).slice(0, 2));
        assert.ok(sql.includes('ILIKE $3'));
        return clone(census.slice(Number(values[4]), Number(values[4]) + Number(values[3])));
      }
      throw Error('UNREVIEWED_SELECT');
    };
    const tx = {
      $queryRawUnsafe: query,
      $queryRaw: async (input: any) => query(input.text, ...input.values),
      async $executeRaw(input: any) {
        const sql = input.text;
        if (sql === 'SET TRANSACTION READ ONLY') { assert.equal(writer, false); receipt.readOnly = true; return 0; }
        if (!sql.startsWith('INSERT INTO rentabilidad_versiones ')) { sourceWrites++; throw Error('SOURCE_WRITE_FORBIDDEN'); }
        assert.ok(writer && receipt.locked && !receipt.readOnly);
        assert.ok(!/\b(?:UPDATE|DELETE)\b/.test(sql));
        const [id, kind, key, version, hash, json, actorId, recordedAt] = input.values;
        assert.equal(kind, 'reference'); assert.equal(actorId, 3); assert.equal(typeof id, 'string');
        assert.equal(version, Math.max(0, ...working.filter(r => r.key === key).map(r => r.version)) + 1);
        const payload = JSON.parse(json); assert.equal(payload.schema, 'mayorista-invoice-20261204-v1');
        assert.equal(payload.actorLabel, 'Víctor'); assert.equal(payload.label, 'MANUAL (Víctor)');
        if (failCode) throw failCode.startsWith('RAW:')
          ? Object.assign(Error('synthetic raw insert'), { code: 'P2010', meta: { code: failCode.slice(4), message: 'RENTABILIDAD_VERSION_CONFLICT' } })
          : Object.assign(Error('synthetic insert'), { code: failCode });
        receipt.inserted++; working.push({ key, version, hash, actorId, recordedAt, payload }); return 1;
      },
    };
    try { const result = await callback(tx); if (writer) rows = working; return result; }
    finally { if (writer) busy = false; }
  },
};
class ResponseDouble {
  static json(body: any, options: any = {}) { return { status: options.status ?? 200, headers: options.headers, async json() { return body; } }; }
}
const PrismaDouble = { sql(strings: TemplateStringsArray, ...values: any[]) { return { text: strings.map((s, i) => s + (i < values.length ? `$${i + 1}` : '')).join(''), values }; } };
const loaded = new Map<string, any>();
const allowed = new Set(['lib/area4/policy.ts', 'lib/area4/section-registry.ts', 'lib/impuestos/auth-permisos.ts', 'lib/rentabilidad/types.ts', 'lib/rentabilidad/mayorista.ts', 'lib/rentabilidad/mayorista-store.ts', 'lib/rentabilidad/isp-libro-personal-source.ts', 'lib/rentabilidad/isp-libro-personal.ts', 'app/api/admin/rentabilidad/route.ts', 'app/api/admin/rentabilidad/rules/route.ts', 'app/api/admin/rentabilidad/_shared.ts']);
function load(path: string): any {
  path = path.replaceAll('\\', '/');
  assert.ok(allowed.has(path), `No unreviewed module: ${path}`);
  if (loaded.has(path)) return loaded.get(path).exports;
  const filename = resolve(root, path), source = readFileSync(filename, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: filename }).outputText;
  const mod = new Module(filename, module) as any; mod.filename = filename;
  loaded.set(path, mod);
  mod.require = (id: string) => {
    if (id === 'zod') return require('zod');
    if (id === 'node:crypto') return require('node:crypto');
    if (id === 'next/server') return { NextResponse: ResponseDouble };
    if (id === '@prisma/client') return { Prisma: PrismaDouble };
    if (id === '../prisma') { clientLoads++; return { prisma }; }
    if (id === '@/lib/rentabilidad/auth') return { async requireRentabilidadAdmin() {
      authCalls++;
      if (userId <= 0) return { error: ResponseDouble.json({ error: 'auth' }, { status: 401 }) };
      if (impersonation || !active || role !== 'SUPER_ADMIN') return { error: ResponseDouble.json({ error: 'auth' }, { status: 403 }) };
      return { userId, session: { user: { id: String(userId), userType: 'admin' }, impersonation } };
    } };
    if (id === '@/lib/rentabilidad/report') return { getRentabilidadReport: async () => ({ normal: true }) };
    if (id === '@/lib/rentabilidad/status') return { rentabilidadAutomationStatus: () => ({}) };
    if (id === '@/lib/rentabilidad/store') return { saveRule: async () => ({ generic: true }) };
    const target = id.startsWith('@/') ? id.slice(2) : resolve(dirname(path), id).slice(root.length + 1);
    // Relative imports resolve from absolute repository paths, never the test cwd.
    const relative = id.startsWith('@/') ? target : resolve(root, dirname(path), id).slice(root.length + 1);
    return load(relative + '.ts');
  };
  mod._compile(code, filename);
  return mod.exports;
}
const store = load('lib/rentabilidad/mayorista-store.ts'), pure = load('lib/rentabilidad/mayorista.ts'), types = load('lib/rentabilidad/types.ts');
const rules = load('app/api/admin/rentabilidad/rules/route.ts'), getRoute = load('app/api/admin/rentabilidad/route.ts');
const baseInput = () => ({ action: 'MAYORISTA_GUARDAR', saleId: 'factura:1', mode: 'AUTO', manualCost: null, reason: 'Revisión sintética', expectedVersion: 0, expectedHash: null });
const request = (path: string, body?: any, headers: any = {}) => {
  const url = `https://staging.fixture.invalid${path}`;
  return new Request(url, body === undefined ? undefined : { method: 'POST', headers: { origin: 'https://staging.fixture.invalid', 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
};
const getRequest = (query: string) => { const req = request(`/api/admin/rentabilidad?${query}`) as any; req.nextUrl = new URL(req.url); return req; };
let passed = 0;
async function check(name: string, operation: () => any) { await operation(); passed++; console.log(`PASS ${name}`); }
const status = async (operation: () => Promise<any>, expected: number) => { const result = await operation(); assert.equal(result.status, expected); return result.json(); };
const rejected = (operation: () => Promise<any>, expected: number) => assert.rejects(operation, (e: any) => { assert.equal(e.status, expected); return true; });
async function run() {
  await check('prod/incorrect staging denied BEFORE client/auth/body; no eager Prisma', async () => {
    assert.equal(clientLoads, 0);
    for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { DATABASE_URL: 'postgresql://postgres@fixture.invalid/production' }, { FINANCE_STAGING_SANDBOX: '0' }, { RENTABILIDAD_ENABLED: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }]) {
      Object.assign(process.env, patch);
      const before = clientLoads, authBefore = authCalls;
      await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 404);
      await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput())), 404);
      await status(() => getRoute.GET(getRequest('view=mayorista&year=2026')), 404);
      assert.equal(clientLoads, before); assert.equal(authCalls, authBefore);
      Object.assign(process.env, env);
    }
  });
  await check('native owner resolution; no text Víctor, ambiguous legacy, system actor or other SA', async () => {
    const before = clientLoads;
    await rejected(() => store.saveMayoristaOverride(baseInput(), 4), 403);
    process.env.AREA4_OWNER_USER_ID = 'Víctor'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403);
    delete process.env.AREA4_OWNER_USER_ID; process.env.RENTABILIDAD_SYSTEM_ACTOR_ID = '3'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403);
    process.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '3,4'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403);
    process.env.IMPERSONATION_ALLOWED_ACTOR_IDS = '3'; pure.assertMayoristaOwner(3);
    process.env.AREA4_OWNER_USER_ID = '4'; assert.throws(() => pure.assertMayoristaOwner(3)); pure.assertMayoristaOwner(4);
    process.env.AREA4_OWNER_USER_ID = '3'; assert.equal(clientLoads, before);
  });
  await check('native route auth other roles, other SA, inactive and impersonation fail without insert', async () => {
    for (const denied of ['ADMIN', 'GERENTE', 'LECTOR']) { role = denied; await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput())), 403); }
    role = 'SUPER_ADMIN'; userId = 4; await status(() => getRoute.GET(getRequest('view=mayorista&year=2026')), 403);
    userId = 3; active = false; await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput())), 403);
    active = true; impersonation = { actorId: 3 }; await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput())), 403); impersonation = null;
    assert.equal(rows.length, 0);
    assert.throws(() => pure.assertMayoristaSession({ userId: 3, session: { user: { id: '3', userType: 'cliente', name: 'Víctor' } } }));
  });
  await check('same-origin JSON and declared/streamed 64KiB cap; strict schema/proveedor/date/BASE only', async () => {
    for (const [headers, expected] of [[{ origin: 'https://evil.invalid' }, 403], [{ 'content-type': 'text/plain' }, 415], [{ 'content-length': '65537' }, 413]] as const) await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput(), headers)), expected);
    await status(() => rules.POST(request('/api/admin/rentabilidad/rules', 'x'.repeat(65537))), 413);
    await status(() => rules.POST(request('/api/admin/rentabilidad/rules', '{')), 400);
    const manual = { supplier: 'ARROW', amountCents: 7500, date: '2026-11-02', evidence: 'Documento BASE sintético' };
    for (const bad of [{ actorLabel: 'Víctor' }, { cost: 12100 }, { expectedHash: 'f'.repeat(64) }, { manualCost: { ...manual, supplier: 'OTRO' } }, { manualCost: { ...manual, date: '2026-02-30' } }, { manualCost: { ...manual, total: 12100 } }, { manualCost: { ...manual, amountCents: 12.1 } }]) await status(() => rules.POST(request('/api/admin/rentabilidad/rules', { ...baseInput(), ...bad })), 400);
    assert.equal(rows.length, 0);
  });
  await check('fresh active SUPER_ADMIN owner and exact runtime DB checked inside transaction', async () => {
    active = false; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403); active = true;
    role = 'GERENTE'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403); role = 'SUPER_ADMIN';
    runtimeDb = 'production'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 404); runtimeDb = 'io_staging_finanzas';
    runtimeUser = 'postgres'; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 404); runtimeUser = 'io_staging_finanzas';
    process.env.FINANCE_DEPLOYMENT_READ_ONLY = '1'; const before = clientLoads; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 403); assert.equal(clientLoads, before); process.env.FINANCE_DEPLOYMENT_READ_ONLY = '0';
  });
  await check('unknown BASE/identity collision/quarantine/native mirror rejected, no source fallback', async () => {
    for (const change of [{ baseText: null, total: '121' }, { baseText: '100.001' }, { identityConflict: true }, { date: '2026-02-30' }]) { invoices = [{ ...baseInvoice, ...change }]; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 409); }
    invoices = [clone(baseInvoice), clone(baseInvoice)]; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 409);
    invoices = []; await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 404); invoices = [clone(baseInvoice)];
  });
  await check('INST26/1 duplicate number is not identity: native factura:357 remains editable and saves', async () => {
    const before = clone(rows);
    sourceFixture = { native: [
      { id: 357, isp_gestion_id: 900357, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-01-15', base: '-4170.00', id_cliente: 1969, nombre_completo: 'Mayorista sintético', nif_cif: 'B-12345678' },
      { id: 358, isp_gestion_id: 900358, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-11-02', base: '250.00', id_cliente: 100, nombre_completo: 'Otro cliente sintético', nif_cif: 'B87654321' },
    ], issued: [] };
    try {
      const detail = await store.getMayoristaInvoice('factura:357', 3);
      assert.equal(detail.invoice.editable, true); assert.equal(detail.invoice.identityConflict, false); assert.equal(detail.invoice.baseCents, -417000);
      assert.equal((await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3)).invoices.length, 2);
      const saved = await store.saveMayoristaOverride({ ...baseInput(), saleId: 'factura:357' }, 3);
      assert.equal(saved.inserted, 1); assert.equal(saved.current.saleId, 'factura:357');
      // An unlinked issued invoice with the same number but another date/customer is not a mirror either.
      sourceFixture.issued = [{ id: emittedId, factura_isp_id: null, id_externo: null, num_factura: 'INST26/1', serie: 'INST', fecha: '2026-10-03', base: '300.00', cliente: 'Tercer cliente', cif: 'B11111111' }];
      const catalog = await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3);
      assert.equal(catalog.invoices.length, 3); assert.ok(catalog.invoices.every((i: any) => i.editable));
    } finally { sourceFixture = null; rows = before; }
  });
  await check('canonical native mirror excluded once; only conflicting evidence quarantines native', async () => {
    const f = { id: 357, isp_gestion_id: 900357, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-01-15', base: '-4170.00', id_cliente: 1969, nombre_completo: 'Mayorista sintético', nif_cif: 'B-12345678' };
    const e = { id: emittedId, factura_isp_id: null, id_externo: '900357', num_factura: 'INST26/1', serie: 'INST', fecha: '2026-01-15T12:00:00', base: '-4170.00', cliente: 'Nombre alternativo fiscal', cif: 'b12345678' };
    sourceFixture = { native: [f], issued: [e] };
    try {
      for (const mirror of [e, { ...e, id_externo: null }, { ...e, id_externo: null, cif: null, cliente: '  MAYORISTA   SINTÉTICO ' }]) {
        sourceFixture.issued = [mirror];
        const catalog = await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3);
        assert.equal(catalog.invoices.length, 1); assert.equal(catalog.invoices[0].saleId, 'factura:357'); assert.equal(catalog.invoices[0].editable, true);
        sourceFixture.issued = [{ ...mirror, base: '-4000.00' }];
        assert.equal((await store.getMayoristaInvoice('factura:357', 3)).invoice.quarantineReason, 'IDENTITY_CONFLICT');
        await rejected(() => store.saveMayoristaOverride({ ...baseInput(), saleId: 'factura:357' }, 3), 409);
      }
      // A real FK still proves identity, even with conflicting customer or invoice data.
      sourceFixture.issued = [{ ...e, factura_isp_id: 357, id_externo: null, cif: 'B00000000' }];
      assert.equal((await store.getMayoristaInvoice('factura:357', 3)).invoice.editable, false);
      // Equal name never overrides two distinct, present tax IDs; exact date also remains mandatory.
      for (const change of [{ cif: 'B00000000', cliente: f.nombre_completo }, { fecha: '2026-02-15' }]) {
        sourceFixture.issued = [{ ...e, id_externo: null, ...change }];
        const catalog = await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3);
        assert.equal(catalog.invoices.length, 2); assert.ok(catalog.invoices.every((i: any) => i.editable));
      }
      sourceFixture.issued = [{ ...e, fecha: '2026-02-15' }];
      assert.equal((await store.getMayoristaInvoice('factura:357', 3)).invoice.editable, false); // external ID beats date mismatch
    } finally { sourceFixture = null; }
  });
  await check('unlinked issued pair collision requires exact date/customer or nonempty external ID', async () => {
    const e = { id: emittedId, factura_isp_id: null, id_externo: null, num_factura: 'INST26/1', serie: 'INST', fecha: '2026-11-01', base: '100.00', cliente: 'Cliente sintético', cif: 'B12345678' };
    const d = { ...e, id: '00000000-0000-0000-0000-000000000002' };
    sourceFixture = { native: [], issued: [e, d] };
    try {
      for (const change of [{ fecha: '2026-11-02' }, { cif: 'B87654321' }, { cif: null, cliente: 'Otro cliente' }]) {
        sourceFixture.issued = [e, { ...d, ...change }];
        const catalog = await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3);
        assert.equal(catalog.invoices.length, 2); assert.ok(catalog.invoices.every((i: any) => i.editable));
      }
      for (const pair of [[e, { ...d, cif: 'b-12345678' }], [{ ...e, cif: null }, { ...d, cif: null, cliente: ' CLIENTE   SINTÉTICO ' }], [{ ...e, id_externo: 'same' }, { ...d, id_externo: 'same', fecha: '2026-11-02' }]]) {
        sourceFixture.issued = pair;
        assert.ok((await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026'), 3)).invoices.every((i: any) => i.quarantineReason === 'IDENTITY_CONFLICT'));
      }
    } finally { sourceFixture = null; }
  });
  await check('automatic ids any series, signed 92% BASE estimate and 8% margin; real manual replaces estimate', () => {
    for (const id of [1969, 1851, 1967]) { assert.equal(pure.isAutomaticMayorista(id), true); assert.deepEqual(pure.resolveMayoristaCost(10000, id), { active: true, costCents: 9200, marginCents: 800, status: 'ESTIMADO', label: 'ESTIMADO (92% BASE)' }); }
    assert.equal(pure.resolveMayoristaCost(-10000, 1969).costCents, -9200);
    assert.equal(pure.resolveMayoristaCost(10000, 123).active, false);
    assert.equal(pure.resolveMayoristaCost(10000, null, { mode: 'ON', manualCost: null }).costCents, 9200);
    assert.equal(pure.resolveMayoristaCost(10000, 1969, { mode: 'OFF', manualCost: null }).active, false);
    const real = pure.resolveMayoristaCost(10000, 1969, { mode: 'AUTO', manualCost: { amountCents: 7500 } });
    assert.equal(real.costCents, 7500); assert.equal(real.marginCents, 2500); assert.equal(real.label, 'MANUAL (Víctor)');
    assert.equal(pure.mayoristaBaseCents('9007199254740991'), null); assert.equal(pure.mayoristaBaseCents('-100.20'), -10020);
  });
  let first: any;
  await check('first append version 1, canonical key/hash, server actor/date and POST contract', async () => {
    const reply = await status(() => rules.POST(request('/api/admin/rentabilidad/rules', baseInput())), 200);
    assert.equal(reply.ok, true); assert.equal(reply.requiresReload, true); assert.equal(reply.inserted, 1); first = reply.current;
    assert.equal(first.version, 1); assert.equal(first.actorId, 3); assert.equal(first.actorLabel, 'Víctor');
    assert.equal(rows[0].key, 'mayorista:factura:1'); assert.equal(types.sourceHash(rows[0].payload), first.hash);
    assert.ok(Date.parse(first.recordedAt) <= Date.now()); assert.equal(rows.length, 1);
  });
  await check('idempotent same state inserts zero; stale version/hash still conflicts including first head', async () => {
    const input = { ...baseInput(), expectedVersion: first.version, expectedHash: first.hash };
    const replay = await store.saveMayoristaOverride(input, 3); assert.equal(replay.inserted, 0); assert.equal(rows.length, 1);
    await rejected(() => store.saveMayoristaOverride(baseInput(), 3), 409);
    await rejected(() => store.saveMayoristaOverride({ ...input, expectedHash: 'f'.repeat(64) }, 3), 409);
  });
  await check('abono requires signed BASE cost and real past date; positive IVA/total never substituted', async () => {
    invoices = [{ ...baseInvoice, baseText: '-100.00' }];
    const manualCost = { supplier: 'ARROW', amountCents: 7500, date: '2026-11-02', evidence: 'Abono BASE' };
    const input = { ...baseInput(), manualCost, expectedVersion: first.version, expectedHash: first.hash };
    await rejected(() => store.saveMayoristaOverride(input, 3), 400);
    await rejected(() => store.saveMayoristaOverride({ ...input, manualCost: { ...manualCost, amountCents: -7500, date: '2099-01-01' } }, 3), 400);
    const result = await store.saveMayoristaOverride({ ...input, manualCost: { ...manualCost, amountCents: -7500 } }, 3);
    assert.equal(result.current.version, 2); assert.equal(result.current.manualCost.amountCents, -7500); assert.equal(result.current.actorId, 3);
    assert.equal(rows.length, 2); assert.equal(rows[0].hash, first.hash); invoices = [clone(baseInvoice)];
  });
  await check('readonly adapter accepts callback tx, literal LIMIT and no user/Prisma/writes', async () => {
    const loads = clientLoads;
    const values: any[] = [], sqls: string[] = [];
    const list = await store.readMayoristaOverrides({ async $queryRawUnsafe(sql: string, ...args: any[]) { sqls.push(sql); values.push(args); return clone([rows[1]]); } }, ['factura:1', 'factura:1']);
    assert.equal(list.length, 1); assert.equal(list[0].version, 2); assert.equal(clientLoads, loads);
    assert.equal(sqls.length, 1); assert.match(sqls[0], /^SELECT\b/); assert.match(sqls[0], /LIMIT 100$/);
    assert.ok(!/;|SELECT\s+\*|usuarios_admin|nominas|empleados/i.test(sqls[0])); assert.deepEqual(values[0], [['mayorista:factura:1']]);
    assert.deepEqual(await store.readMayoristaOverrides({}, []), []);
    await assert.rejects(() => store.readMayoristaOverrides({}, ['factura:1;DROP']));
    const corrupt = clone(rows[1]); corrupt.payload.reason = 'tamper';
    await rejected(() => store.readMayoristaOverrides({ $queryRawUnsafe: async () => [corrupt] }, ['factura:1']), 409);
  });
  await check('detail history bounded 50 with hasMore and catalog zero-based bounded/search prepared allowlist', async () => {
    const detail = await store.getMayoristaInvoice('factura:1', 3); assert.equal(detail.current.version, 2); assert.equal(detail.history.length, 2); assert.equal(detail.hasMore, false);
    assert.equal(detail.invoice.baseCents, 10000); assert.equal(detail.invoice.idCliente, 1969);
    const history = clone(rows);
    for (let i = 3; i <= 52; i++) rows.push({ ...clone(rows[1]), version: i });
    const long = await store.getMayoristaInvoice('factura:1', 3); assert.equal(long.history.length, 50); assert.equal(long.hasMore, true); rows = history;
    invoices = Array.from({ length: 103 }, (_, i) => ({ ...baseInvoice, saleId: `factura:${i + 1}`, nativeId: i + 1 }));
    const page = await status(() => getRoute.GET(getRequest('view=mayorista&year=2026&page=0&limit=100&q=1969')), 200);
    assert.equal(page.invoices.length, 100); assert.equal(page.hasMore, true); assert.equal(page.page, 0);
    assert.ok(!Object.keys(page.invoices[0]).some(k => /payload|salary|cost|total|impuesto/i.test(k)));
    const page2 = await store.getMayoristaCatalog(new URLSearchParams('view=mayorista&year=2026&page=1&limit=100&q=%25_'), 3);
    assert.equal(page2.invoices.length, 3); assert.equal(page2.hasMore, false);
    const last = traces.findLast(t => t.sql.startsWith('WITH census AS'))!; assert.equal(last.values[2], '%\\%\\_%'); assert.equal(last.values[4], 100);
    for (const query of ['view=mayorista&year=2026&limit=101', 'view=mayorista&year=2026&year=2025', 'view=mayorista&year=26', 'view=mayorista&year=2026&page=-1', 'view=mayorista&saleId=factura:1&q=x']) await status(() => getRoute.GET(getRequest(query)), 400);
    invoices = [clone(baseInvoice)];
  });
  await check('issued-only sale key supported without mirror identity alias', async () => {
    invoices = [{ ...baseInvoice, saleId: `emitida:${emittedId}`, nativeId: null, issuedId: emittedId, idCliente: null, series: 'OTRA' }];
    const saved = await store.saveMayoristaOverride({ ...baseInput(), saleId: `emitida:${emittedId}`, mode: 'ON' }, 3);
    assert.equal(saved.current.version, 1); assert.equal(rows.at(-1)!.key, `mayorista:emitida:${emittedId}`); invoices = [clone(baseInvoice)];
  });
  await check('concurrent FIRST saves only one success; serialization/unique mapped 409 and rollback', async () => {
    invoices = [{ ...baseInvoice, saleId: 'factura:88', nativeId: 88 }];
    const input = { ...baseInput(), saleId: 'factura:88' };
    const results = await Promise.allSettled([store.saveMayoristaOverride(input, 3), store.saveMayoristaOverride(input, 3)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const failed = results.find(r => r.status === 'rejected') as PromiseRejectedResult; assert.equal(failed.reason.status, 409);
    assert.equal(rows.filter(r => r.key === 'mayorista:factura:88').length, 1);
    for (const code of ['P2034', 'P2002', '40001', '23505', 'RAW:40001', 'RAW:23505', 'RAW:40P01', 'RAW:23514']) {
      failCode = code; invoices = [{ ...baseInvoice, saleId: 'factura:99', nativeId: 99 }];
      await rejected(() => store.saveMayoristaOverride({ ...baseInput(), saleId: 'factura:99' }, 3), 409);
    }
    failCode = null; assert.equal(rows.filter(r => r.key === 'mayorista:factura:99').length, 0); invoices = [clone(baseInvoice)];
  });
  await check('normal GET/generic rules stay available; no lateral methods, no source writes or network', async () => {
    const normal = await status(() => getRoute.GET(getRequest('month=2026-11')), 200); assert.equal(normal.normal, true);
    assert.deepEqual(Object.keys(rules).sort(), ['POST', 'dynamic']); assert.deepEqual(Object.keys(getRoute).sort(), ['GET', 'dynamic']);
    assert.equal(sourceWrites, 0); assert.equal(networkAttempts, 0);
    assert.ok(receipts.filter(r => r.isolation === 'RepeatableRead').every(r => r.readOnly && !r.inserted));
    assert.ok(receipts.filter(r => r.inserted).every(r => r.isolation === 'Serializable' && r.locked));
    assert.ok(transactionCount > 10);
  });
  console.log(`OK ${passed} MAYORISTA offline checks. No DB/network/users/build. Serializable conflicts are synthetic, not DB certification.`);
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  globalThis.fetch = oldFetch; net.connect = oldConnect; net.createConnection = oldCreate; tls.connect = oldTls;
  for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, previousEnv);
});
