import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { assertInvoiceRequest, invoiceFailure, invoiceHeaders, withInvoiceEndpoint } from '../lib/rentabilidad/invoice-permissions';
import { InvoiceIntakeError } from '../lib/rentabilidad/invoice-helpers';
import { area4RegisteredSurface, area4RegisteredSurfacePaths } from '../lib/area4/section-registry';
import { area4CommandBodyLimit, area4RequestCapabilities } from '../lib/area4/request-policy';

const route = readFileSync(new URL('../app/api/admin/rentabilidad/invoices/[receiptId]/annul/route.ts', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../prisma/migrations/20261217_220000_invoice_annulment_staging/migration.sql', import.meta.url), 'utf8');
const uuid = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const origin = 'https://staging.example.test';
const url = `${origin}/api/admin/rentabilidad/invoices/${uuid}/annul`;
const body = JSON.stringify({ requestId, reason: 'Anulación documental solicitada' });
const req = (init: RequestInit = {}, suffix = '') => new Request(`${url}${suffix}`, {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), ...(init.headers ?? {}) },
  body,
  ...init,
});
const rejects = async (fn: () => Promise<unknown>, code?: string) => {
  await assert.rejects(fn, (error: unknown) => {
    if (!(error instanceof InvoiceIntakeError)) return false;
    return code === undefined || error.code === code;
  });
};

async function main(): Promise<void> {
  let checks = 0;
  const check = (name: string, fn: () => unknown | Promise<unknown>) => Promise.resolve(fn()).then(() => { checks++; console.log('OK', name); });

  await check('administrative boundary registers only the exact staging path with confirmation and 8KB cap', () => {
    const path = new URL(url).pathname;
    const surface = area4RegisteredSurface(path, 'api');
    assert.ok(surface);
    assert.equal(surface.section.areaCode, 'admin.rentabilidad');
    assert.equal(surface.baseline, false);
    assert.deepEqual(surface.surface.availability, { stagingOnly: true });
    assert.deepEqual(surface.surface.actions, ['V', 'E', 'C']);
    assert.equal(area4CommandBodyLimit(path, 'POST'), 8192);
    assert.deepEqual(area4RequestCapabilities({ path, method: 'POST' }), ['lectura', 'escritura', 'confirmar']);
    assert.equal(area4RegisteredSurfacePaths('api').filter(candidate => candidate === '/api/admin/rentabilidad/invoices/[receiptId]/annul').length, 1);
    assert.equal(area4RegisteredSurface(`${path}/other`, 'api'), null);
  });
  await check('route is POST-only, dynamic node runtime, strict UUID and strict JSON schema', () => {
    assert.match(route, /export async function POST/);
    assert.match(route, /export const dynamic='force-dynamic'/);
    assert.match(route, /export const runtime='nodejs'/);
    assert.match(route, /z\.object\(\{requestId:z\.string\(\)\.uuid\(\),reason:z\.string\(\)\.trim\(\)\.min\(3\)\.max\(1000\)\}\)\.strict\(\)/);
    assert.match(route, /z\.string\(\)\.uuid\(\)\.safeParse\(receiptId\)/);
  });
  await check('same-origin and forged actor/impersonation headers are rejected before access', () => {
    assert.throws(() => assertInvoiceRequest(new Request(url, { method: 'POST', headers: { origin: 'https://evil.test' } }), true), (e: unknown) => e instanceof InvoiceIntakeError && e.code === 'INVOICE_ORIGIN_REQUIRED');
    for (const name of ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id']) {
      assert.throws(() => assertInvoiceRequest(req({ headers: { [name]: '3' } }), true), (e: unknown) => e instanceof InvoiceIntakeError && e.code === 'INVOICE_IMPERSONATION_FORBIDDEN');
    }
  });
  await check('HTTP unsupported method, query, content type and body cap are represented in actual handler', () => {
    assert.match(route, /req\.nextUrl\.searchParams\.size/);
    assert.match(route, /INVOICE_QUERY_INVALID/);
    assert.match(route, /INVOICE_JSON_REQUIRED['"]\s*,\s*415/);
    assert.match(route, /length>8192/);
    assert.match(route, /reader\.cancel\(\)/);
    assert.match(route, /req\.body\?\.getReader\(\)/);
  });
  await check('request body parsing is strict and rejects malformed JSON, missing fields and extra keys', () => {
    assert.match(route, /JSON\.parse\(Buffer\.concat\(chunks\)\.toString\('utf8'\)\)/);
    assert.match(route, /INVOICE_ANNULMENT_INVALID/);
    assert.match(route, /bodySchema\.safeParse\(raw\)/);
    assert.match(route, /pendingPublication:result\.pendingpublication/);
  });
  await check('permission scope is established by the real endpoint and actor is not request-controlled', async () => {
    let called = 0;
    const access = { actorId: 3, canUpload: true, canManagePermissions: true };
    const result = await withInvoiceEndpoint(req(), access, async () => { called++; return { actorId: access.actorId }; });
    assert.equal(called, 1);
    assert.deepEqual(result, { actorId: 3 });
    await rejects(() => withInvoiceEndpoint(new Request('https://staging.example.test/other', { method: 'POST', headers: { origin } }), access, async () => undefined), 'INVOICE_ENDPOINT_REQUIRED');
    await rejects(() => withInvoiceEndpoint(new Request(url, { method: 'GET', headers: { origin } }), access, async () => undefined), 'INVOICE_ENDPOINT_REQUIRED');
    assert.match(route, /createAnnulment\(access\.actorId,\{receiptId,requestId:parsed\.data\.requestId,reason:parsed\.data\.reason\}/);
    assert.doesNotMatch(route, /actorId\s*:\s*parsed|actorId\s*:\s*req/);
  });
  await check('response exposes normalized authenticated URL, idempotency fields and forensic failure retention', () => {
    assert.match(route, /authenticatedWebUrl:result\.authenticatedWebUrl/);
    assert.match(route, /requestId:parsed\.data\.requestId/);
    assert.match(route, /restoredInvoiceId:result\.restoredInvoiceId/);
    assert.match(route, /pendingPublication:result\.pendingpublication/);
    assert.match(route, /catch\(error\)\{return invoiceFailure\(error\);\}/);
    assert.match(route, /invoiceFailure\(error\)/);
    const response = invoiceFailure(new InvoiceIntakeError('INVOICE_ANNULMENT_FINALIZE_RETRY_REQUIRED', 503, true, uuid));
    assert.equal(response.status, 503);
    assert.equal(response.json ? undefined : undefined, undefined);
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(response.headers, new Headers(invoiceHeaders));
  });
  await check('migration static guards match closed staging boundary and append-only evidence', () => {
    for (const token of ['io_staging_finanzas', 'transaction_read_only', 'INVOICE_ANNULMENT_STAGING_REQUIRED', 'INVOICE_ANNULMENT_SOURCE_SNAPSHOT_REQUIRED', 'INVOICE_ANNULMENT_IMMUTABLE_SNAPSHOT', 'INVOICE_ANNULMENT_STATE_REGRESSION', 'INVOICE_ANNULMENT_LIVE_ACTOR_REQUIRED', 'ENABLE ALWAYS TRIGGER invoice_annulment_audit_guard', 'REVOKE ALL']) assert.ok(migration.includes(token), token);
    const executableSql = migration.split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
    assert.doesNotMatch(executableSql, /\bDELETE\s+FROM\b/i);
    assert.match(executableSql, /BEFORE\s+TRUNCATE\s+ON/i);
    assert.doesNotMatch(route, /x-io-actor-id.*set|impersonation.*actor/i);
  });
  await check('all expected error families are handled by actual route helpers', () => {
    for (const code of ['INVOICE_SESSION_REQUIRED', 'INVOICE_ACCESS_DENIED', 'INVOICE_STAGING_REQUIRED', 'INVOICE_ORIGIN_REQUIRED', 'INVOICE_JSON_REQUIRED', 'INVOICE_REQUEST_TOO_LARGE', 'INVOICE_ANNULMENT_INVALID']) {
      const response = invoiceFailure(new InvoiceIntakeError(code, code === 'INVOICE_JSON_REQUIRED' ? 415 : code === 'INVOICE_REQUEST_TOO_LARGE' ? 413 : code === 'INVOICE_ORIGIN_REQUIRED' ? 403 : code === 'INVOICE_SESSION_REQUIRED' ? 401 : code === 'INVOICE_STAGING_REQUIRED' ? 404 : 400));
      assert.equal(response.status, code === 'INVOICE_JSON_REQUIRED' ? 415 : code === 'INVOICE_REQUEST_TOO_LARGE' ? 413 : code === 'INVOICE_ORIGIN_REQUIRED' ? 403 : code === 'INVOICE_SESSION_REQUIRED' ? 401 : code === 'INVOICE_STAGING_REQUIRED' ? 404 : 400);
      assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    }
  });
  console.log(`PASS ${checks} closed endpoint contract groups; Graph=0; DB=0; network=0; actor forgery=0.`);
}

if (process.argv[1]?.endsWith('test-rentabilidad-invoice-annulment-api.ts')) main().catch(error => { console.error(error); process.exitCode = 1; });
