import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import ts from 'typescript';
import { renderToStaticMarkup } from 'react-dom/server';
import * as policy from '../lib/area4/policy';
import * as store from '../lib/rentabilidad/store';
import * as core from '../lib/rentabilidad/reconciliation';
import * as types from '../lib/rentabilidad/types';
import * as dto from '../lib/rentabilidad/reconciliation-types';
import { projectReconciliationReport, RECONCILIATION_REPORT_VERSION } from '../lib/rentabilidad/reconciliation-report';
import { computeBilledLineIncome, type BilledLineIncomeInput } from '../lib/rentabilidad/billed-line-income';
import { projectBilledIncomeReport, restoreBilledIncomeProjection, type BilledIncomeProjectionCensus } from '../lib/rentabilidad/billed-income-projection';
import { validatePr25PanelContext } from '../lib/rentabilidad/pr25-panel-context';

// No dotenv, process.env mutations, fetch, DB connections or real assignments.
// Environment and principals below are closed doubles, never application sessions.
const local = createRequire(import.meta.url);
const env = { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@offline.invalid/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', AREA4_OWNER_USER_ID: '3' };
type Row = Record<string, any>;
const copy = <T>(value: T): T => structuredClone(value);
function load(file: string, requireFn: (name: string) => any, e: Row = env, source?: string) {
  const mod = { exports: {} as any };
  const code = ts.transpileModule(source ?? readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: requireFn, process: { env: e }, URL, Buffer, Request, Response, Headers, Date, console: { log() { throw Error('NO_LOGS'); }, error() { throw Error('NO_LOGS'); } } });
  return mod.exports;
}
function authProbe(patch: Row = {}) {
  const principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [], ...patch.principal };
  const session = patch.noSession ? null : { user: { id: String(principal.id), userType: 'admin', rol: 'SUPER_ADMIN' }, ...(patch.acting ? { impersonation: { synthetic: true } } : {}) };
  let reads = 0, sessionReads = 0;
  const database = { usuarioAdmin: { findUnique: async ({ where, select }: Row) => { reads++; assert.equal(where.id, principal.id); assert.deepEqual(Object.keys(select).sort(), ['activo', 'id', 'rol', 'roles']); return principal; } } };
  const mocks: Row = { 'next-auth': { getServerSession: async () => { sessionReads++; return session; } }, 'next/server': { NextResponse: { json: (body: any, options: any) => ({ body, ...options }) } }, 'next/navigation': { redirect: () => { throw Error('REDIRECT'); } }, '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { prisma: database }, '@/lib/area4/policy': policy, './store': { assertRentabilidadConfiguration: () => store.assertRentabilidadConfiguration({ ...env, ...patch.env }) } };
  // Reuse the actual live-area4 principal resolver; no cached session role grants.
  const live = load('lib/area4/live-admin.ts', name => { if (name === './policy') return policy; if (name === './section-registry') return {}; if (name in mocks) return mocks[name]; throw Error(`UNEXPECTED_LIVE:${name}`); });
  const auth = load('lib/rentabilidad/auth.ts', name => { if (name === '@/lib/area4/live-admin') return live; if (name in mocks) return mocks[name]; throw Error(`UNEXPECTED_AUTH:${name}`); }, { ...env, ...patch.env });
  return { auth, principal, session, counts: () => ({ reads, sessionReads }) };
}
test('Víctor 3 activo y owner real, sin Actuar como: permiso específico sin writer general', async () => {
  const p = authProbe(), a = await p.auth.requireRentabilidadAdmin();
  assert(!('error' in a)); assert.equal(a.userId, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(p.auth.reconciliationWriteAccess(a))), { canWrite: true, reason: null });
  assert.deepEqual(p.counts(), { reads: 1, sessionReads: 1 });
  assert(!Object.keys(env).some(k => /WRITE|WRITER/.test(k)));
});
test('identidad viva vence caché de rol; impersonación e inactivo nunca llegan a permiso de escritura', async () => {
  for (const patch of [{ acting: true }, { principal: { activo: false } }, { principal: { rol: 'GERENTE', roles: ['SUPER_ADMIN'] } }]) {
    const p = authProbe(patch), a = await p.auth.requireRentabilidadAdmin(); assert.equal(a.error.status, 403); assert.equal(a.error.headers['Cache-Control'], 'private, no-store');
  }
  assert.equal((await authProbe({ noSession: true }).auth.requireRentabilidadAdmin()).error.status, 401);
});
test('owner configurado ausente/ajeno, otro SUPER_ADMIN y deployment read-only: causas distintas de publicación', async () => {
  for (const patch of [{ env: { AREA4_OWNER_USER_ID: '' } }, { env: { AREA4_OWNER_USER_ID: '7' } }, { principal: { id: 7 } }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }]) {
    const p = authProbe(patch), a = await p.auth.requireRentabilidadAdmin(); assert(!('error' in a));
    const access = p.auth.reconciliationWriteAccess(a); assert.equal(access.canWrite, false); assert.match(access.reason, /Solo lectura/); assert(!/pendiente/i.test(access.reason));
  }
});
test('staging nativo falla cerrado antes de sesión/Prisma; no nuevos flags', async () => {
  for (const e of [{ VERCEL_ENV: 'production' }, { DATABASE_URL: 'postgres://other@offline.invalid/other' }, { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { RENTABILIDAD_ENABLED: '0' }]) {
    const p = authProbe({ env: e }); assert.equal((await p.auth.requireRentabilidadAdmin()).error.status, 404); assert.deepEqual(p.counts(), { reads: 0, sessionReads: 0 });
  }
});
function routeProbe(patch: Row = {}) {
  const p = authProbe(patch); let bodies = 0, services = 0;
  const reply = (body: any, status = 200) => ({ body, status, headers: { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' } });
  const route = load('app/api/admin/rentabilidad/reconciliation/route.ts', name => {
    if (name === 'next/server') return {};
    if (name === '@/lib/rentabilidad/auth') return p.auth;
    if (name === '@/lib/rentabilidad/types') return types;
    if (name === '@/lib/rentabilidad/reconciliation-types') return dto;
    if (name === '@/lib/rentabilidad/reconciliation-store') return { assertReconciliationRuntime: () => { const e = { ...env, ...patch.env }; store.assertRentabilidadConfiguration(e); if (e.VERCEL_ENV !== 'preview' || e.VERCEL_GIT_COMMIT_REF !== 'staging' || e.RENTABILIDAD_ENABLED !== '1') throw new types.RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404); }, getReconciliation: async () => { services++; return {}; }, mutateReconciliation: async (raw: any, actor: number) => { assert.equal(actor, 3); core.validateReconciliationMutation(raw); services++; return { ok: true }; } };
    if (name === '../_shared') return { reply, failure: (e: any) => reply({ code: e.code }, e.status ?? 400), readJson: async (req: Request) => { bodies++; assert.equal(req.headers.get('origin'), new URL(req.url).origin); return req.json(); } };
    throw Error(`UNEXPECTED_ROUTE:${name}`);
  });
  const req = (headers: Row = {}) => { const r = new Request('https://offline.invalid/api/admin/rentabilidad/reconciliation', { method: 'POST', headers: { origin: 'https://offline.invalid', 'content-type': 'application/json', ...headers }, body: JSON.stringify(assignment) }); Object.defineProperty(r, 'nextUrl', { value: new URL(r.url) }); return r; };
  return { route, req, counts: () => ({ bodies, services }) };
}
const assignment = { action: 'assign', provider: 'CLOUD_101', month: '2026-11', requestId: '00000000-0000-4000-8000-000000000001', expectedVersion: 0, expectedHash: null, reason: 'Revisión sintética offline', lineKey: 'factura:synthetic:linea:0', sourceHash: 'a'.repeat(64), sourceVersion: 'v1', target: { kind: 'contract', contractCode: '4744' } };
test('POST comando nativo owner 3 permitido; otros e impersonation headers no leen cuerpo ni servicio', async () => {
  const p = routeProbe(); assert.equal((await p.route.POST(p.req())).status, 200); assert.deepEqual(p.counts(), { bodies: 1, services: 1 });
  for (const patch of [{ principal: { id: 7 } }, { acting: true }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }, { env: { AREA4_OWNER_USER_ID: '' } }]) { const q = routeProbe(patch); assert.equal((await q.route.POST(q.req())).status, 403); assert.deepEqual(q.counts(), { bodies: 0, services: 0 }); }
  for (const h of ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id']) { const q = routeProbe(); assert.equal((await q.route.POST(q.req({ [h]: '3' }))).status, 403); assert.deepEqual(q.counts(), { bodies: 0, services: 0 }); }
});
test('SSR canWrite usa gate compartido y causa separada de publicationPending', async () => {
  for (const patch of [{}, { principal: { id: 7 } }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }]) {
    const p = authProbe(patch);
    const page = load('app/admin/rentabilidad/conciliacion/page.tsx', name => { if (name === '@/lib/rentabilidad/auth') return { ...p.auth, requireRentabilidadPage: p.auth.requireRentabilidadAdmin }; if (name === 'next/navigation') return { notFound() { throw Error('NOT_FOUND'); } }; if (name === '../ReconciliationPanel') return { default: ({ canWrite }: Row) => local('react').createElement('div', { 'data-can-write': String(canWrite) }) }; if (name === 'react/jsx-runtime') return local(name); throw Error(`UNEXPECTED_PAGE:${name}`); }, { ...env, ...patch.env });
    const html = renderToStaticMarkup(await page.default({ searchParams: Promise.resolve({ month: '2026-11' }) }));
    const allowed = !Object.keys(patch).length; assert.match(html, new RegExp(`data-can-write="${allowed}"`)); if (!allowed) { assert.match(html, /Solo lectura/); assert.match(html, /independiente del estado de publicación/); }
  }
});
// Reuse the tracked, closed SQL/Prisma probe instead of duplicating its native
// publication fence/query fixtures. Register no legacy tests in this VM. The
// native probe now already uses synthetic owner 3 and the exact TEXT-safe SQL snapshot.
function backendProbe(patch: Row = {}) {
  let source = readFileSync('scripts/test-rentabilidad-pr25-reconciliation-api.ts', 'utf8');
  source = source.replaceAll('import.meta.url', JSON.stringify(import.meta.url));
  source += '\nexport { backendProbe };\n';
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  const mod = { exports: {} as any };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, (name: string) => name === 'node:test' ? (() => {}) : local(name));
  const harness = mod.exports;
  return harness.backendProbe(patch);
}
test('store owner 3: evento normal amount/version/hash una vez; replay gated; no writer general', async () => {
  const p = backendProbe({ derivedInstalled: true }); const line = core.reconciliationInvoiceLines({ id: 'synthetic', provider: 'DATOS101', number: 'SYN/1', date: '2026-11-04', base: '60', concept: 'Backup', state: 'PENDIENTE_REVISION', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', sourceVersion: 'v1', lineasDetalle: [{ descripcion: 'Backup', importeNeto: '60', referencia: 'RDS4744' }] }, 'CLOUD_101')[0];
  const input = { ...assignment, sourceHash: line.sourceHash }; const result = await p.service.mutateReconciliation(input, 3);
  assert.equal(result.version, 1); assert.equal(p.writes.length, 1); assert.equal(p.history[0].actorId, 3); assert.equal(p.history[0].payload.amountCents, '6000');
  assert.equal((await p.service.mutateReconciliation(input, 3)).idempotent, true); assert.equal(p.writes.length, 1);
  await assert.rejects(() => p.service.mutateReconciliation(input, 7), (e: any) => e.code === 'RECONCILIATION_WRITE_FORBIDDEN');
  assert.equal(p.writes.length, 1); assert.deepEqual(p.transactions.slice(0, 2).map((t: Row) => [t.readOnly, t.isolation]), [[false, 'read committed'], [true, 'repeatable read']]);
  assert.deepEqual(p.locks.slice(0, 5), ["SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0))::text AS locked LIMIT 1", "SELECT pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0))::text AS locked LIMIT 1", 'rentabilidad:pr25:panel-context', 'rentabilidad:writer:v1', 'rentabilidad:derived-jobs:STAGING']);
});
test('store niega owner ajeno/rol revocado y publication pending antes de INSERT sin relajar runtime', async () => {
  for (const patch of [{ actorDenied: true }, { derivedInstalled: true, pending: true }, { env: { AREA4_OWNER_USER_ID: '7' } }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }, { env: { VERCEL_ENV: 'production' } }]) { const p = backendProbe(patch); await assert.rejects(() => p.service.mutateReconciliation(assignment, 3)); assert.equal(p.writes.length, 0); }
  const p = backendProbe({ derivedInstalled: true, pending: true }); const view = await p.service.getReconciliation({ provider: 'CLOUD_101', month: '2026-11' }, 3); assert.equal(view.publicationStatus.pending, true); assert.equal(view.totals.observedCents, '6000'); assert.equal(p.writes.length, 0);
});
// Small synthetic DTO follows the existing source-isolation fixture contract.
const month = '2026-11', generic = 'AUTO_LAST_KNOWN_EXTERNAL';
const sourceRow = (provider: string, amount: number, component: string) => ({ source: generic, provider, amount, component, status: 'ESTIMADO' });
const metric = (income: number, estimate = 0): Row => ({ income, rawIncome: income, knownIncome: income, cost: 0, rawCost: 0, knownCost: 0, estimatedCost: estimate, rawEstimatedCost: estimate });
test('Google no sustituye D101/Red/Xfera/otro proveedor aunque compartan AUTO_LAST_KNOWN_EXTERNAL', () => {
  const sources = [sourceRow('Google Workspace', 100, 'GOOGLE'), sourceRow('Cloud 101', 20, 'D101'), sourceRow('Templus (housing)', 36.38, 'TEMPLUS'), sourceRow('Xfera', 4.04, 'XFERA'), sourceRow('Other Google resell', 5.05, 'OTHER')];
  const contract = { ...metric(500, 165.47), contractCode: 'OWN', clientCode: 'OWN', product: 'Google Workspace', costSources: copy(sources) };
  const base: Row = { period: month, mode: 'real', products: [{ ...metric(500, 165.47), product: 'Google Workspace', sources: copy(sources) }], clients: [{ ...metric(500, 165.47), clientCode: 'OWN', contracts: [contract] }], monthly: [], controls: {}, imputaciones: { personalCents: '1000' } };
  const hash = 'a'.repeat(64), key = 'manual:SYNTHETIC:linea:0';
  const line: dto.ReconciliationLine = { key, provider: 'GOOGLE_WORKSPACE', amountCents: '8000', month, invoiceDate: `${month}-01`, invoice: { table: 'manual_google', id: 'SYNTHETIC', number: 'SYNTHETIC', detailOrigin: 'manual', index: 0 }, description: 'Synthetic Google', reference: null, domain: null, state: 'REAL', nativeState: 'PANEL_DOCUMENT_CONFIRMED', reasons: [], sourceHash: hash, sourceVersion: 'v1', assignable: true, signature: null, assignment: { lineKey: key, sourceHash: hash, sourceVersion: 'v1', amountCents: '8000', target: { kind: 'contract', contractCode: 'OWN' }, origin: 'manual', version: 1, hash } };
  const response = core.buildReconciliationResponse({ provider: 'GOOGLE_WORKSPACE', month }, [line], [{ contractCode: 'OWN', clientCode: 'OWN', clientName: 'Synthetic', provider: 'Google Workspace', product: 'Google Workspace', tariff: 'Synthetic', description: 'Synthetic', startDate: null, endDate: null, activeMonths: [month], sales: [] }], [], true);
  response.lines = [line]; const before = JSON.stringify(base), next = projectReconciliationReport(base, [response]);
  const k = next.clients[0].contracts[0]; assert.equal(k.cost, 80); assert.equal(k.estimatedCost, 65.47); assert.deepEqual(k.costSources.filter((s: Row) => !s.reconciliation), sources.slice(1)); assert.deepEqual(next.imputaciones, base.imputaciones); assert.equal(JSON.stringify(base), before); assert.deepEqual(projectReconciliationReport(next, []), base);
  assert.equal(RECONCILIATION_REPORT_VERSION, 'PR25_LFGD_STRUCTURE_V5_SOURCE_ISOLATION');
});
test('cotejo local candidate 2ae2d0b4 es V4; staging conserva V5 sin copiar adapter Production', () => {
  const candidate = execFileSync('git', ['show', '2ae2d0b4:lib/rentabilidad/reconciliation-report.ts'], { encoding: 'utf8' });
  assert.match(candidate, /PR25_LFGD_STRUCTURE_V4/); assert(!candidate.includes('V5_SOURCE_ISOLATION'));
  const current = readFileSync('lib/rentabilidad/reconciliation-report.ts', 'utf8'); assert.match(current, /sameSourceIdentity/); assert.match(current, /sourceProviderMatches\(s, first.provider\)/);
});
test('fuente por año admite solo serviceMonth humano acreditado, sin cast de JSON malformado ni proveedor libre', () => {
  const current = readFileSync('lib/rentabilidad/reconciliation-store.ts', 'utf8');
  const sql = current.match(/const invoices=await pages\(query,`([\s\S]*?)`,\[/)![1];
  assert.match(sql, /FROM facturas_recibidas WHERE \(fecha>=\$1::date AND fecha<\$2::date\n      OR coalesce\(archivo_onedrive,''\) LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR\/Facturas\/%'\)/);
  assert.match(sql, /lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"/);
  assert(!/jsonb_typeof\(datos_ocr_raw\)|datos_ocr_raw\s*(?:->|::)/.test(sql), 'datos_ocr_raw es TEXT: no operadores JSONB ni casts que fallen con JSON malformado');
  // Fase 1 adds only the exact native Zoom alias; the provider fence still guards both date/path branches.
  assert(sql.includes("AND (lower(proveedor) ~ '(west[[:space:]]*telco|westelco|datos[[:space:]]*101|cloud[[:space:]]*101|acens|telef[oó]nica[[:space:]]+soluciones|google)' OR btrim(lower(proveedor))='zoom')"));
  const invoice = { id: 'service-month-synthetic', provider: 'DATOS101', number: 'SYN/DATE', date: '2025-12-04', base: '60', concept: 'Synthetic service', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', sourceVersion: 'v1', lineasDetalle: [{ descripcion: 'Synthetic service', importeNeto: '60' }] };
  const metadata = { source: 'HUMAN_PANEL_METADATA_NOT_OCR', humanVerified: true, netOnly: true, currency: 'EUR', serviceMonth: '2026-11' };
  const lineFor = (datosOcrRaw: any) => core.reconciliationInvoiceLines({ ...invoice, datosOcrRaw }, 'CLOUD_101')[0];
  for (const raw of [metadata, JSON.stringify(metadata)]) {
    const line = lineFor(raw); assert.equal(line.month, '2026-11'); assert.equal(line.invoiceDate, '2025-12-04'); assert.equal(line.amountCents, '6000');
    const view = core.buildReconciliationResponse({ provider: 'CLOUD_101', month: '2026-11' }, [line], [], [], true);
    assert.equal(view.lines.length, 1); assert.equal(view.totals.observedCents, '6000');
    assert(!JSON.stringify(view).includes('datosOcrRaw')); assert(!JSON.stringify(view).includes('HUMAN_PANEL_METADATA_NOT_OCR'));
  }
  // Undefined is not JSON: the sourceHash fence correctly rejects it. Missing
  // fields must be represented by omission, as JSON from the native TEXT column.
  const without = (field: keyof typeof metadata) => Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== field));
  const invalid = [null, '{malformed', [], '[]', { ...metadata, source: 'ORDINARY_OCR' }, { ...metadata, humanVerified: false }, { ...metadata, humanVerified: 'true' }, without('humanVerified'), { ...metadata, netOnly: false }, { ...metadata, netOnly: 'true' }, without('netOnly'), { ...metadata, currency: 'USD' }, without('currency'), { ...metadata, serviceMonth: '2026-00' }, { ...metadata, serviceMonth: '2026-13' }, { ...metadata, serviceMonth: '2026-1' }, { ...metadata, serviceMonth: ' 2026-11' }, { ...metadata, serviceMonth: null }];
  for (const raw of invalid) {
    for (const encoded of [raw, typeof raw === 'string' ? raw : JSON.stringify(raw)]) {
      const line = lineFor(encoded); assert.equal(line.month, '2025-12', `Metadatos no acreditados no trasladan el mes: ${JSON.stringify(encoded)}`); assert.equal(line.invoiceDate, '2025-12-04'); assert.equal(line.amountCents, '6000');
    }
  }
  for (const field of ['humanVerified', 'netOnly', 'currency'] as const) {
    assert.throws(() => lineFor({ ...metadata, [field]: undefined }), (e: any) => e.code === 'INVALID_JSON', 'La barrera de JSON inválido sigue estricta; no se relaja producción');
  }
});
test('regresiones quantity 3981=364.50 y 5758=63.72; cinco coberturas incompletas conservan previo', () => {
  // Codes are regression labels, not real source assignments. Follows the tracked
  // safe-income and contract-coverage fixtures; explicit evidence is not inferred.
  const blocked = ['5475', '5474', '5445', '1725', '4308'], codes = ['3981', '5758', ...blocked];
  const contracts = codes.map((contractCode, i) => ({ ...metric(i === 0 ? 8.1 : 10.62), contractCode, clientCode: '1', product: 'Synthetic product' }));
  const base: Row = { mode: 'real', period: month, clients: [{ ...metric(1000), clientCode: '1', contracts }], contracts: copy(contracts), products: [{ ...metric(1000), product: 'Synthetic product' }], monthly: [], controls: {}, ledger: { income: 1000 }, personal: [{ synthetic: true }] };
  const lines: BilledLineIncomeInput[] = codes.map((contractCode, i) => ({ invoiceId: 'SYNTHETIC', lineId: contractCode, contractCode, invoiceDate: `${month}-03`, quantity: i === 0 ? '45' : '12', unitPrice: i === 0 ? '8.10' : '5.31', explicitNet: i === 0 ? '364.50' : '63.72', discountKind: 'NONE', netAuthority: 'ISP_DOCUMENT_NET', matchConfidence: 'SEGURO', contractReferenceKeys: [`SYNTHETIC:${contractCode}:fee`] }));
  assert.equal(computeBilledLineIncome(lines[0]).netCents, '36450'); assert.equal(computeBilledLineIncome(lines[1]).netCents, '6372');
  const census: BilledIncomeProjectionCensus = { month, complete: true, matchingPolicy: 'SAFE_ONLY_V2', sourceHash: 'a'.repeat(64), invoices: [{ invoiceId: 'SYNTHETIC', clientCode: 'ISP000001', baseNet: null, detailExhaustive: false, lines }], contractCoverage: codes.map(contractCode => ({ contractCode, complete: !blocked.includes(contractCode), expectedReferenceKeys: [`SYNTHETIC:${contractCode}:fee`, ...(blocked.includes(contractCode) ? [`SYNTHETIC:${contractCode}:credit`] : [])], coveredReferenceKeys: [`SYNTHETIC:${contractCode}:fee`] })) };
  const before = JSON.stringify(base), next = projectBilledIncomeReport(base, census);
  assert.equal(next.clients[0].contracts[0].income, 364.5); assert.equal(next.clients[0].contracts[1].income, 63.72);
  for (const code of blocked) assert.deepEqual(next.clients[0].contracts.find((k: Row) => k.contractCode === code), contracts.find(k => k.contractCode === code));
  assert.equal(next.controls.billedIncome.blockedContractCount, 5); assert.deepEqual(next.ledger, base.ledger); assert.deepEqual(next.personal, base.personal); assert.equal(JSON.stringify(base), before); assert.deepEqual(restoreBilledIncomeProjection(next), base);
});
const privateRoot = '/home/ubuntu/rentabilidad-20261124/privado/';
const contextPath = `${privateRoot}20261210-pr25-panel-context-draft.json`, rehearsalPath = `${privateRoot}20261210-pr25-panel-simulation-integrated.json`;
test('fixture existente de Víctor validado STAGING: mismos DTO/base, Google107447 D101166358 Acens desconocido', t => {
  assert(existsSync(contextPath) && existsSync(rehearsalPath), 'Los fixtures locales existentes son obligatorios; este caso no se omite.');
  const context = validatePr25PanelContext(JSON.parse(readFileSync(contextPath, 'utf8'))), rehearsal = JSON.parse(readFileSync(rehearsalPath, 'utf8'));
  assert.equal(context.declaredBy, 'Víctor'); assert.equal(context.year, '2026'); assert.equal(rehearsal.environment, 'STAGING'); assert.equal(rehearsal.sourceWrites, 0); assert.equal(rehearsal.productionConnections, 0);
  for (const [provider, cents] of [['GOOGLE_WORKSPACE', '107447'], ['CLOUD_101', '166358']] as const) assert.equal(context.lines.filter(l => l.provider === provider).reduce((s, l) => s + BigInt(l.amountCents ?? '0'), BigInt(0)).toString(), cents);
  assert(context.lines.some(l => l.provider === 'ACENS' && l.amountCents === null));
  const base = projectReconciliationReport(rehearsal.reports.find((r: Row) => r.period === month), []), sealed = JSON.stringify(base);
  const responses: dto.ReconciliationResponse[] = rehearsal.responses;
  for (const line of context.lines) {
    const observed = responses.find(r => r.provider === line.provider)?.lines.find(l => l.key === line.key);
    assert(observed, 'La línea del fixture debe existir en el mismo DTO del ensayo');
    assert.equal(observed.amountCents, line.amountCents); assert.equal(observed.sourceHash, line.sourceHash); assert.equal(observed.sourceVersion, line.sourceVersion);
  }
  const before = projectReconciliationReport(base, []), after = projectReconciliationReport(base, responses);
  assert.equal(before.period, after.period); assert.equal(before.mode, after.mode); assert.equal(JSON.stringify(base), sealed);
  assert.deepEqual(projectReconciliationReport(after, []), base); assert.deepEqual(after.imputaciones, before.imputaciones);
  const amounts = (r: Row) => r.products.filter((p: Row) => ['Google Workspace', 'Cloud 101', 'Acens'].includes(p.product)).map((p: Row) => ({ product: p.product, income: p.income, cost: p.cost, estimatedCost: p.estimatedCost }));
  t.diagnostic(JSON.stringify({ baseHash: types.sourceHash(base), before: amounts(before), after: amounts(after), googleCents: '107447', d101Cents: '166358', acensKnownCents: context.lines.filter(l => l.provider === 'ACENS').reduce((s, l) => s + BigInt(l.amountCents ?? '0'), BigInt(0)).toString(), acensUnknown: true, sourceWrites: 0, financeInserts: 0 }));
});
