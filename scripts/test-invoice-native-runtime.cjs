'use strict';
// Offline only. No environment secrets, Prisma connection, HTTP or provider module.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const ts = require('typescript');
const repo = process.argv[2];
if (!repo) throw Error('Pass the existing local repository path');
const base = 'd55a92ab7c0cb23d63e844b33b74786e472f6e41';
const show = f => cp.execFileSync('git', ['-C', repo, 'show', `${base}:${f}`], { encoding: 'utf8', env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' } });
const source = fs.readFileSync(path.join(__dirname, '../lib/rentabilidad/invoice-native-runtime.ts'), 'utf8');
const stagingStore = show('lib/rentabilidad/store.ts');
const configSource = stagingStore.slice(stagingStore.indexOf('export function assertRentabilidadConfiguration'), stagingStore.indexOf('export type RentabilidadReadMode'));
const prod = { VERCEL_ENV: 'production', FINANCE_MODEL_PRODUCTION_ENABLED: '1', FINANCE_AUTOMATIC_LINKS_DISABLED: '1', DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3', SHAREPOINT_SITE_ID: 'site', SHAREPOINT_DRIVE_ID: 'drive' };
const stage = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@localhost:5432/io_staging_finanzas', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3' };
let checks = 0;
const env = { ...prod };
const reset = e => { for (const k of Object.keys(env)) delete env[k]; Object.assign(env, e); };
const session = { value: { user: { id: '3', userType: 'admin' } } };
const nativeConstants = show('lib/rentabilidad/fast-summary.ts');
const graph = n => { const m = nativeConstants.match(new RegExp(`export const ${n} = '([^']+)'`)); assert(m); return m[1]; };
const modules = {};
function load(code, imports = {}) {
  const out = ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
  assert.equal((out.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const exports = {};
  vm.runInNewContext(out.outputText, { exports, process: { env }, URL, Request, Error, console, RentabilidadError: Error,
    require: n => { if (!(n in imports)) throw Error(`Unapproved dependency: ${n}`); return imports[n]; } }, { timeout: 1000 });
  return exports;
}
modules.finance = load(show('lib/finanzas/finance-environment.ts'));
modules.runtime = load(show('lib/finanzas/finance-runtime-safety.ts'), {
  '@/lib/prisma': { prisma: new Proxy({}, { get() { throw Error('REAL_PRISMA_FORBIDDEN'); } }) },
  '@/lib/finanzas/staging-safety': { assertFinanceStagingIsolated() { throw Error('DETACHED_IDENTITY_FORBIDDEN'); } },
  '@/lib/finanzas/finance-environment': modules.finance,
});
modules.store = load(configSource);
const m = load(source, {
  '../finanzas/finance-environment': modules.finance,
  '../finanzas/finance-runtime-safety': modules.runtime,
  './store': modules.store,
  '../area4/policy': { configuredArea4OwnerId() { return Number(env.AREA4_OWNER_USER_ID) || null; } },
  './fast-summary': { GET_GRAPH: graph('GET_GRAPH'), PRODUCTION_GET_GRAPH: graph('PRODUCTION_GET_GRAPH') },
  'next-auth': { async getServerSession() { return session.value; } }, '../auth': { authOptions: {} },
});
async function check(name, fn) { await fn(); checks++; console.log(`PASS ${name}`); }
const throws = (fn, code) => assert.throws(fn, e => e.code === code);
const rejects = (fn, code) => assert.rejects(fn, e => e.code === code);
let actor = { id: 3, role: 'SUPER_ADMIN' }, grant = false, identity = { db: 'railway', usr: 'postgres', replication: 'origin' }, calls = [];
const tx = {
  async $queryRaw() { return [{ db: identity.db, usuario: identity.usr }]; },
  async $queryRawUnsafe(sql, ...args) {
    calls.push([sql, args]);
    assert.match(sql, /LIMIT 1/);
    if (sql.includes('current_database')) return [identity];
    if (sql.includes('pg_advisory')) return [{ locked: '' }];
    if (sql.includes('usuarios_admin')) return actor ? [actor] : [];
    if (sql.includes('invoice_grants')) return [{ allowed: grant }];
    throw Error('Unexpected SQL');
  },
};
const cfg = { siteId: 'site', driveId: 'drive', folderItemId: 'folder', folderPath: 'Synthetic/Incoming', annulledFolderItemId: 'archive', annulledFolderPath: 'Synthetic/Annulled' };
const metadata = () => ({
  site: { id: 'site', webUrl: 'https://synthetic.sharepoint.com/sites/test' },
  drive: { id: 'drive', webUrl: 'https://synthetic.sharepoint.com/sites/test/Documents', parentReference: { siteId: 'site' } },
  folder: { id: 'folder', name: 'Incoming', folder: {}, webUrl: 'https://synthetic.sharepoint.com/sites/test/Documents/Synthetic/Incoming', parentReference: { driveId: 'drive' } },
  annulledFolder: { id: 'archive', name: 'Annulled', folder: {}, webUrl: 'https://synthetic.sharepoint.com/sites/test/Documents/Synthetic/Annulled', parentReference: { driveId: 'drive' } },
});
(async () => {
  await check('Production uses native namespace and graph', () => { const c = m.invoiceNativeRuntime(); assert.equal(c.environment, 'PRODUCTION'); assert.equal(c.graph, graph('PRODUCTION_GET_GRAPH')); assert.equal(c.revisionTable, 'public.rentabilidad_production_fast_revisions'); });
  await check('Staging original guards retained', () => { reset(stage); assert.equal(m.invoiceNativeRuntime().environment, 'STAGING'); env.VERCEL_GIT_COMMIT_REF = 'main'; throws(() => m.invoiceNativeRuntime(), 'INVOICE_STAGING_REQUIRED'); reset(prod); });
  await check('Sandbox cannot fall through to Production', () => throws(() => m.invoiceNativeRuntime(false, { ...prod, FINANCE_STAGING_SANDBOX: '1' }), 'INVOICE_NATIVE_RUNTIME_REQUIRED'));
  for (const key of ['FINANCE_MODEL_PRODUCTION_ENABLED', 'FINANCE_AUTOMATIC_LINKS_DISABLED', 'FINANCE_EXTERNAL_ACTIONS_DISABLED', 'RENTABILIDAD_ENABLED']) await check(`Missing ${key} denied`, () => throws(() => m.invoiceNativeRuntime(false, { ...prod, [key]: '' }), 'INVOICE_NATIVE_RUNTIME_REQUIRED'));
  await check('Wrong native DB host denied', () => throws(() => m.invoiceNativeRuntime(false, { ...prod, DATABASE_URL: 'postgresql://postgres:synthetic@example.invalid:34880/railway' }), 'INVOICE_NATIVE_RUNTIME_REQUIRED'));
  for (const key of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) await check(`${key} preserves read-only`, () => throws(() => m.invoiceNativeRuntime(true, { ...prod, [key]: '1' }), 'INVOICE_READ_ONLY'));
  await check('Native live identity and original owner ACL', async () => { const a = await m.invoiceNativeLiveAccess(tx, 3, true); assert.equal(a.canManagePermissions, true); assert(calls.some(c => c[0].includes('FOR SHARE'))); });
  await check('Origin replication required', async () => { identity.replication = 'replica'; await rejects(() => m.invoiceNativeLiveAccess(tx, 3), 'INVOICE_NATIVE_IDENTITY_REQUIRED'); identity.replication = 'origin'; });
  await check('Native runtime guard checks transaction DB', async () => { identity.db = 'other'; await assert.rejects(() => m.assertInvoiceNativeIdentity(tx), /FINANCE_RUNTIME_DATABASE_MISMATCH/); identity.db = 'railway'; });
  await check('Staging live identity remains accepted', async () => { reset(stage); identity = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin' }; assert.equal((await m.assertInvoiceNativeIdentity(tx)).environment, 'STAGING'); reset(prod); identity = { db: 'railway', usr: 'postgres', replication: 'origin' }; });
  await check('Inactive actor denied', async () => { actor = null; await rejects(() => m.invoiceNativeLiveAccess(tx, 3), 'INVOICE_ACCESS_DENIED'); actor = { id: 4, role: 'ADMIN' }; });
  await check('Non-superadmin needs latest exact grant', async () => { await rejects(() => m.invoiceNativeLiveAccess(tx, 4), 'INVOICE_ACCESS_DENIED'); grant = true; const a = await m.invoiceNativeLiveAccess(tx, 4); assert(a.canUpload); assert(!a.canManagePermissions); grant = false; actor = { id: 3, role: 'SUPER_ADMIN' }; });
  await check('Owner configuration remains mandatory', async () => { env.AREA4_OWNER_USER_ID = '4'; assert.equal((await m.invoiceNativeLiveAccess(tx, 3)).canManagePermissions, false); reset(prod); });
  await check('Session actor is live checked', async () => { assert.equal((await m.requireInvoiceNativeAccess(tx, new Request('https://synthetic.invalid/api'))).actorId, 3); });
  await check('Impersonation session denied', async () => { session.value.impersonation = {}; await rejects(() => m.requireInvoiceNativeAccess(tx, new Request('https://synthetic.invalid/api')), 'INVOICE_IMPERSONATION_FORBIDDEN'); delete session.value.impersonation; });
  await check('Spoofed actor header denied', () => rejects(() => m.requireInvoiceNativeAccess(tx, new Request('https://synthetic.invalid/api', { headers: { 'x-io-actor-id': '3' } })), 'INVOICE_IMPERSONATION_FORBIDDEN'));
  await check('Every Production write blocked before authority or SQL', () => throws(() => m.invoiceNativeRuntime(true), 'INVOICE_NATIVE_SCHEMA_AND_FINANCIAL_PORT_REQUIRED'));
  await check('Mutation same-origin required in unchanged staging', async () => { reset(stage); await rejects(() => m.requireInvoiceNativeAccess(tx, new Request('https://synthetic.invalid/api'), true), 'INVOICE_ORIGIN_REQUIRED'); reset(prod); });
  await check('Configured synthetic destination verifies without I/O', () => { assert.equal(m.verifyInvoiceProductionDestination(cfg, metadata()).folderItemId, 'folder'); });
  await check('Unconfigured pins denied', () => throws(() => m.verifyInvoiceProductionDestination(cfg, metadata(), { ...prod, SHAREPOINT_DRIVE_ID: '' }), 'INVOICE_PRODUCTION_DESTINATION_REQUIRED'));
  await check('Conflicting drive alias denied', () => throws(() => m.verifyInvoiceProductionDestination(cfg, metadata(), { ...prod, DRIVE_ID: 'other' }), 'INVOICE_PRODUCTION_DESTINATION_REQUIRED'));
  await check('Stage path cannot be promoted', () => throws(() => m.verifyInvoiceProductionDestination({ ...cfg, folderPath: 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas' }, metadata()), 'INVOICE_PRODUCTION_DESTINATION_REQUIRED'));
  await check('Traversal and encoded paths denied', () => { for (const p of ['../Incoming', 'Synthetic/%2e%2e/Incoming', '/Incoming', 'Synthetic//Incoming']) throws(() => m.verifyInvoiceProductionDestination({ ...cfg, folderPath: p }, metadata()), 'INVOICE_PRODUCTION_DESTINATION_REQUIRED'); });
  await check('Wrong folder identity denied', () => { const md = metadata(); md.folder.id = 'other'; throws(() => m.verifyInvoiceProductionDestination(cfg, md), 'INVOICE_PRODUCTION_DESTINATION_INVALID'); });
  await check('Wrong Graph host denied', () => { const md = metadata(); md.folder.webUrl = 'https://evil.invalid/Incoming'; throws(() => m.verifyInvoiceProductionDestination(cfg, md), 'INVOICE_PRODUCTION_DESTINATION_INVALID'); });
  await check('Annulment destination separately verified', () => { const md = metadata(); md.annulledFolder.parentReference.driveId = 'other'; throws(() => m.verifyInvoiceProductionDestination(cfg, md), 'INVOICE_PRODUCTION_DESTINATION_INVALID'); });
  await check('No Production mutation or REAL claim', () => { throws(() => m.assertInvoiceNativeMutationPort(), 'INVOICE_NATIVE_SCHEMA_AND_FINANCIAL_PORT_REQUIRED'); assert.equal(m.invoiceNativeFinancialState().publicationCompleted, false); assert.equal(m.invoiceNativeFinancialState().status, 'PENDIENTE_PUBLICACION'); });
  console.log(`RESULT ${checks} passed; no DB/network/provider; synthetic environment only; no full typecheck/build.`);
})().catch(e => { console.error(e); process.exitCode = 1; });
