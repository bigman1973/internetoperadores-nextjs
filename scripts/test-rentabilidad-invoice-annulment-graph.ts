import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import * as helpers from '../lib/rentabilidad/invoice-helpers';
import * as types from '../lib/rentabilidad/invoice-types';
import type { AnnulmentGraphInput, AnnulmentGraphAdapter } from '../lib/rentabilidad/invoice-annulment-graph';

type Row = Record<string, any>;
const SITE = 'tenant.sharepoint.com,site-guid,web-guid', DRIVE = 'pinned-drive', ITEM = 'receipt-item';
const LIBRARY = 'https://tenant.sharepoint.com/sites/Finance/Documents';
const SOURCE = 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/GOOGLE_WORKSPACE/2026/10/invoice.pdf';
const PARENT = SOURCE.slice(0, SOURCE.lastIndexOf('/'));
const TARGET = `${PARENT}/_anuladas/invoice.pdf`;
const base: AnnulmentGraphInput = { driveId: DRIVE, itemId: ITEM, sourcePath: SOURCE, targetPath: TARGET, sourceWebUrl: `${LIBRARY}/${SOURCE}`, fileHash: 'a'.repeat(64), annulmentId: '11111111-1111-4111-8111-111111111111' };
const clone = <T>(x: T): T => structuredClone(x);
function probe(options: Row = {}) {
  const env: Row = { NODE_ENV: 'production', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', SHAREPOINT_SITE_ID: SITE, SHAREPOINT_DRIVE_ID: DRIVE, MICROSOFT_GRAPH_TENANT_ID: 'synthetic', MICROSOFT_GRAPH_CLIENT_ID: 'synthetic', MICROSOFT_GRAPH_CLIENT_SECRET: 'synthetic', ...options.env };
  const calls: Row[] = [], authorities: string[] = [];
  let markerCalls = 0, successfulMarkers = 0, markerPersisted = false;
  let boundaryCount = 0, lastFetchBoundary = 0, financeCount = 0, lastFetchFinance = 0, moved = !!options.moved;
  const pathItems = new Map<string, Row>();
  const root = { id: 'library-root', name: 'Documents', folder: {}, parentReference: { driveId: DRIVE } };
  const p = PARENT.split('/'); let parentId = root.id;
  const ref = (id: string, path: string) => ({ driveId: DRIVE, id, path: `/drives/${DRIVE}/root:${path ? `/${path}` : ''}` });
  for (let i = 0; i < p.length; i++) {
    const path = p.slice(0, i + 1).join('/'), id = `folder-${i}`;
    pathItems.set(path, { id, name: p[i], folder: {}, parentReference: ref(parentId, p.slice(0, i).join('/')), webUrl: `${LIBRARY}/${path}` }); parentId = id;
  }
  const targetFolder = { id: 'annulled-folder', name: '_anuladas', folder: {}, parentReference: ref(parentId, PARENT), webUrl: `${LIBRARY}/${PARENT}/_anuladas` };
  if (!options.missingFolder || moved) pathItems.set(`${PARENT}/_anuladas`, targetFolder);
  const receipt = () => ({ id: ITEM, name: 'invoice.pdf', file: { hashes: options.noHash ? {} : { sha256Hash: 'a'.repeat(64) } }, size: 42, eTag: '"receipt-v1"', parentReference: ref(moved ? targetFolder.id : parentId, moved ? `${PARENT}/_anuladas` : PARENT), webUrl: `${LIBRARY}/${moved ? TARGET : SOURCE}` });
  const response = (body: any, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const mockFetch = async (value: any, init: RequestInit = {}) => {
    assert(boundaryCount > lastFetchBoundary, 'Live annul authority must be freshly revalidated before EVERY fetch, including B1');
    assert(financeCount > lastFetchFinance, 'Finance runtime must be freshly checked before EVERY fetch, including B1');
    lastFetchBoundary = boundaryCount;
    lastFetchFinance = financeCount;
    const url = new URL(String(value)), method = init.method ?? 'GET';
    const call: Row = { url: url.href, path: decodeURIComponent(url.pathname), method, init }; calls.push(call);
    assert.equal(init.redirect, 'error');
    assert(!/\/(?:content|copy|delta|search)(?:\b|\/)/.test(call.path));
    assert(!call.path.includes('2. Contabilidad')); assert(!['DELETE', 'PUT'].includes(method));
    if (options.revokeAfter === calls.length) options.revoked = true;
    if (options.driftAfter === calls.length) env.SHAREPOINT_DRIVE_ID = 'drifted';
    if (url.hostname === 'login.microsoftonline.com') {
      assert.equal(method, 'POST'); return response({ access_token: 'fake-token', expires_in: 3600 });
    }
    assert.equal(url.origin, 'https://graph.microsoft.com');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fake-token');
    let body: any;
    const route = call.path.slice('/v1.0'.length);
    if (route === `/sites/${SITE}`) body = { id: SITE, webUrl: 'https://tenant.sharepoint.com/sites/Finance' };
    else if (route === `/sites/${SITE}/drives/${DRIVE}`) body = { id: DRIVE, webUrl: LIBRARY, parentReference: { siteId: SITE } };
    else if (route === `/drives/${DRIVE}/root`) body = clone(root);
    else if (method === 'POST' && route === `/drives/${DRIVE}/items/${parentId}/children`) {
      assert.deepEqual(JSON.parse(String(init.body)), { name: '_anuladas', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' });
      if (options.folderConflict) return response({}, 409);
      pathItems.set(`${PARENT}/_anuladas`, targetFolder); body = clone(targetFolder);
    } else if (method === 'PATCH' && route === `/drives/${DRIVE}/items/${ITEM}`) {
      assert.equal(markerPersisted, true, 'Durable marker must already exist before PATCH');
      assert.equal(successfulMarkers, 1, 'Only one successful marker may authorize PATCH');
      assert.equal(new Headers(init.headers).get('if-match'), '"receipt-v1"');
      assert.deepEqual(JSON.parse(String(init.body)), { parentReference: { id: targetFolder.id }, '@microsoft.graph.conflictBehavior': 'fail' });
      if (options.patchConflict) return response({}, options.patchConflict);
      moved = true;
      if (options.lostPatch) throw Error('synthetic lost response');
      body = receipt();
      if (options.revokeAfterPatch) options.revoked = true;
      if (options.malformedPatch) body.id = 'wrong-receipt';
    } else if (method === 'GET' && route === `/drives/${DRIVE}/items/${ITEM}`) body = receipt();
    else if (method === 'GET' && route === `/drives/${DRIVE}/items/${targetFolder.id}`) body = pathItems.has(`${PARENT}/_anuladas`) ? clone(targetFolder) : undefined;
    else if (method === 'GET' && route.startsWith(`/drives/${DRIVE}/root:/`)) {
      const path = route.slice(`/drives/${DRIVE}/root:/`.length);
      if (path === SOURCE) body = moved ? undefined : receipt();
      else if (path === TARGET) body = moved ? receipt() : options.collision ? { ...receipt(), id: 'other-item', parentReference: ref(targetFolder.id, `${PARENT}/_anuladas`), webUrl: `${LIBRARY}/${TARGET}` } : undefined;
      else body = clone(pathItems.get(path));
    } else throw Error(`UNEXPECTED_MOCK_ROUTE ${method} ${route}`);
    if (options.mutate) body = options.mutate(body, call, calls);
    if (options.redirectAt && options.redirectAt(call)) return response({}, 302);
    if (options.redirectedAt && options.redirectedAt(call)) { const r = response(body); Object.defineProperty(r, 'redirected', { value: true }); return r; }
    return response(body, body === undefined ? 404 : 200);
  };
  const load = (file: string, requireFn: (name: string) => any) => {
    const mod = { exports: {} as any };
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    vm.runInNewContext(code, { exports: mod.exports, module: mod, require: requireFn, process: { env }, fetch: mockFetch, URL, URLSearchParams, Response, Headers, Date, Set, Map }, { filename: file, timeout: 5000 });
    return mod.exports;
  };
  const graph = load('lib/finanzas/microsoft-graph.ts', name => { throw Error(`UNEXPECTED_B1_IMPORT ${name}`); });
  const mod = load('lib/rentabilidad/invoice-annulment-graph.ts', name => {
    if (name === './invoice-helpers') return helpers;
    if (name === './invoice-types') return types;
    if (name === '../finanzas/microsoft-graph') return graph;
    if (name === '../finanzas/finance-runtime-safety') return { assertFinanceRuntimeReady: async () => { financeCount++; if (options.financeDenied) throw Error('FINANCE_RUNTIME_NOT_APPROVED'); } };
    if (name === './invoice-permissions') return {
      assertInvoiceRuntime: (write: boolean) => { assert.equal(write, true); if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.RENTABILIDAD_ENABLED !== '1' || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1') throw new helpers.InvoiceIntakeError('INVOICE_STAGING_REQUIRED'); },
      assertInvoiceProviderAuthority: async (operation: string) => { assert.equal(operation, 'annul'); authorities.push(operation); boundaryCount++; if (options.revoked || options.scope === 'root' || options.scope === 'upload' || options.scope === 'none') throw new helpers.InvoiceIntakeError('INVOICE_ENDPOINT_REQUIRED', 403); return 3; },
    };
    throw Error(`UNEXPECTED_ADAPTER_IMPORT ${name}`);
  });
  assert.equal(calls.length, 0, 'Import is inert');
  const adapter: AnnulmentGraphAdapter = mod.annulInvoiceInStaging;
  const beforeMove = async () => {
    markerCalls++;
    assert.equal(calls.filter(c => c.method === 'PATCH').length, 0);
    assert.equal(calls.at(-1)?.path, `/v1.0/drives/${DRIVE}/root:/${SOURCE}`, 'Callback follows latest sourceProof');
    assert.equal(calls.at(-2)?.path, `/v1.0/drives/${DRIVE}/items/${ITEM}`);
    assert(calls.some(c => c.path === `/v1.0/drives/${DRIVE}/items/annulled-folder`), 'Fresh target ancestry checked before callback');
    if (options.markerFailure) throw new Error('synthetic durable marker failure');
    assert.equal(markerPersisted, false, 'A persisted marker cannot authorize another PATCH');
    successfulMarkers++;
    markerPersisted = true;
    if (options.revokeAfterMarker) options.revoked = true;
  };
  const run: AnnulmentGraphAdapter = (input, recoverOnly, callback = beforeMove) => adapter(input, recoverOnly, callback);
  return { run, adapter, beforeMove, calls, authorities, env, moved: () => moved, markerCalls: () => markerCalls, markerPersisted: () => markerPersisted };
}
async function main() {
  let checks = 0;
  const test = async (name: string, fn: () => any) => { await fn(); checks++; console.log('OK', name); };
  const reject = async (patch: Row = {}, input: Row = {}, recover = false) => {
    const p = probe(patch); await assert.rejects(() => p.run({ ...base, ...input }, recover));
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0); assert.equal(p.markerCalls(), 0); return p;
  };
  await test('move exact same item, no rename/overwrite/content, ETag required', async () => {
    const p = probe(); const e = await p.run(base, false);
    assert.deepEqual(JSON.parse(JSON.stringify(e)), { driveId: DRIVE, itemId: ITEM, authenticatedWebUrl: `${LIBRARY}/${TARGET}` });
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1); assert.equal(p.calls.filter(c => c.method === 'POST').length, 1);
    assert.equal(p.markerCalls(), 1); assert.equal(p.markerPersisted(), true);
  });
  await test('only missing _anuladas is created under exact proven parent', async () => { const p = probe({ missingFolder: true }); await p.run(base, false); assert.equal(p.calls.filter(c => c.method === 'POST' && c.url.includes('graph.microsoft.com')).length, 1); });
  await test('stable itemID recovery accepts absent hash but never name/size alone', async () => { for (const noHash of [false, true]) { const p = probe({ moved: true, noHash }); const e = await p.run(base, true); assert.equal(e.itemId, ITEM); assert.equal(p.markerCalls(), 0); assert(p.calls.every(c => c.method === 'GET' || c.url.includes('login.microsoftonline.com'))); } });
  await test('uncertain original remains review, no retry PATCH or folder creation', async () => { for (const missingFolder of [false, true]) { const p = await reject({ missingFolder }, {}, true); assert.equal(p.calls.filter(c => c.method === 'POST' && c.url.includes('graph.microsoft.com')).length, 0); } });
  await test('namespace, escapes, hierarchy and renamed target fail before fetch', async () => {
    for (const sourcePath of [SOURCE.replace('STAGING_FINANZAS_NO_CONTABILIZAR', 'Production'), SOURCE.replace('/Facturas/', '/other/'), SOURCE.replace('/GOOGLE_WORKSPACE/', '/UNKNOWN/'), SOURCE.replace('/2026/', '/1999/'), SOURCE.replace('/10/', '/13/'), SOURCE.replace('invoice.pdf', '../invoice.pdf'), SOURCE.replace('invoice.pdf', '%2e%2e.pdf'), SOURCE.replace('invoice.pdf', '%252f.pdf'), SOURCE.replace('invoice.pdf', 'a\\b.pdf'), SOURCE.replace('invoice.pdf', 'invoice.pdf/'), `/${SOURCE}`, SOURCE.replace('/10/', '//10/'), SOURCE.replace('invoice.pdf', 'invoice.txt')]) { const p = await reject({}, { sourcePath }); assert.equal(p.calls.length, 0); }
    for (const targetPath of [TARGET.replace('_anuladas', 'other'), TARGET.replace('invoice.pdf', 'renamed.pdf'), TARGET.replace('_anuladas', '_anuladas/..'), `/${TARGET}`, TARGET.replace('_anuladas', '%5fanuladas'), TARGET.replace('/10/', '/11/')]) { const p = await reject({}, { targetPath }); assert.equal(p.calls.length, 0); }
  });
  await test('missing/conflicting pins and receipt drive fail before discovery', async () => { for (const env of [{ SHAREPOINT_SITE_ID: '' }, { SHAREPOINT_DRIVE_ID: '', DRIVE_ID: '' }, { DRIVE_ID: 'other' }]) { const p = await reject({ env }); assert.equal(p.calls.length, 0); } const p = await reject({}, { driveId: 'another-drive' }); assert.equal(p.calls.length, 0); });
  await test('B1 DRIVE_ID alias works without discovery', async () => { const p = probe({ env: { SHAREPOINT_DRIVE_ID: '', DRIVE_ID: DRIVE } }); await p.run(base, false); assert(!p.calls.some(c => c.url.includes('search='))); });
  await test('input ID/hash/annulmentId invalid reject before fetch', async () => { for (const input of [{ itemId: '../receipt' }, { itemId: '%2f' }, { fileHash: 'badhash' }, { annulmentId: 'bad' }]) { const p = await reject({}, input); assert.equal(p.calls.length, 0); } });
  await test('runtime, finance approval, root/upload/no scopes fail closed', async () => { for (const options of [{ env: { NODE_ENV: 'development' } }, { env: { VERCEL_ENV: 'production' } }, { env: { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' } }, { env: { FINANCE_DEPLOYMENT_READ_ONLY: '1' } }, { env: { IO_PRODUCTION_READ_ONLY: '1' } }, { financeDenied: true }, { scope: 'root' }, { scope: 'upload' }, { scope: 'none' }]) { const p = await reject(options); assert.equal(p.calls.length, 0); } });
  await test('site ID/web host, library identity and membership mismatch rejected', async () => {
    for (const mutate of [
      (b: Row, c: Row) => c.path.includes('/sites/') && !c.path.includes('/drives/') ? { ...b, id: 'wrong-site' } : b,
      (b: Row, c: Row) => c.path.includes('/sites/') && !c.path.includes('/drives/') ? { ...b, webUrl: 'https://evil.sharepoint.com/sites/Finance' } : b,
      (b: Row, c: Row) => c.path.includes('/sites/') && c.path.includes('/drives/') ? { ...b, id: 'wrong-drive' } : b,
      (b: Row, c: Row) => c.path.includes('/sites/') && c.path.includes('/drives/') ? { ...b, parentReference: { siteId: 'wrong-site' } } : b,
      (b: Row, c: Row) => c.path.includes('/sites/') && c.path.includes('/drives/') ? { ...b, webUrl: 'https://tenant.sharepoint.com/sites/Other/Documents' } : b,
    ]) await reject({ mutate });
  });
  await test('sourceWebUrl has exact library, namespace and no capability/escape', async () => { for (const sourceWebUrl of [`${base.sourceWebUrl}?token=secret`, `${base.sourceWebUrl}#fragment`, base.sourceWebUrl.replace('https:', 'http:'), base.sourceWebUrl.replace('tenant.', 'evil.'), base.sourceWebUrl.replace('/Documents/', '/Other/'), base.sourceWebUrl.replace('invoice.pdf', '%2f.pdf'), base.sourceWebUrl.replace('invoice.pdf', '%252e.pdf'), base.sourceWebUrl.replace('invoice.pdf', '../invoice.pdf'), base.sourceWebUrl.replace('tenant.', 'user:pass@tenant.'), base.sourceWebUrl.replace('.com/', '.com:8443/')]) await reject({}, { sourceWebUrl }); });
  await test('wrong source item/drive/parent/path/name/hash/file/ETag all reject', async () => {
    const changes = [{ id: 'other' }, { name: 'other.pdf' }, { folder: {}, file: undefined }, { file: undefined }, { file: { hashes: { sha256Hash: 'b'.repeat(64) } } }, { eTag: undefined }, { eTag: '*' }, { eTag: '\r\nmalicious' }];
    for (const change of changes) await reject({ mutate: (b: Row) => b?.id === ITEM ? { ...b, ...change } : b });
    for (const parent of [{ driveId: 'other' }, { id: 'other' }, { path: `/drives/${DRIVE}/root:/other` }]) await reject({ mutate: (b: Row) => b?.id === ITEM ? { ...b, parentReference: { ...b.parentReference, ...parent } } : b });
    await reject({}, { itemId: 'other-receipt' });
    await reject({ mutate: (b: Row, c: Row) => b?.id === ITEM && c.path.includes('/root:/') ? { ...b, eTag: 'different' } : b });
  });
  await test('every ancestor exact folder ID, parent ID, drive, path and URL', async () => {
    for (const id of ['folder-0', 'folder-1', 'folder-2', 'folder-3', 'folder-4', 'annulled-folder']) for (const change of [{ folder: undefined }, { name: 'wrong' }, { parentReference: { driveId: DRIVE, id: 'wrong', path: '' } }, { webUrl: `${LIBRARY}/other` }]) await reject({ mutate: (b: Row) => b?.id === id ? { ...b, ...change } : b });
    await reject({ mutate: (b: Row) => b?.id === 'folder-2' ? { ...b, id: 'folder-1' } : b });
    await reject({ mutate: (b: Row) => b?.id === 'library-root' ? { ...b, parentReference: { driveId: 'wrong' } } : b });
  });
  await test('collision and recovery lookalike never accepted by name/size', async () => {
    await reject({ collision: true });
    await reject({ moved: true, mutate: (b: Row, c: Row) => b?.id === ITEM && c.path.includes('/root:/') ? { ...b, id: 'lookalike' } : b }, {}, true);
    await reject({ moved: true, mutate: (b: Row) => b?.id === ITEM ? { ...b, file: { hashes: { sha256Hash: 'b'.repeat(64) } } } : b }, {}, true);
    await reject({ moved: true, mutate: (b: Row) => b?.id === ITEM ? { ...b, parentReference: { ...b.parentReference, id: 'other' } } : b }, {}, true);
  });
  await test('redirect status or followed redirect fails without mutation', async () => { for (const key of ['redirectAt', 'redirectedAt']) await reject({ [key]: (c: Row) => c.path.endsWith(`/drives/${DRIVE}/root`) }); });
  await test('revoked live ACL and changed pins halt before next fetch', async () => { for (const revokeAfter of [1, 4, 9, 16]) { const p = await reject({ revokeAfter }); assert.equal(p.calls.length, revokeAfter); } const p = await reject({ driftAfter: 4 }); assert.equal(p.calls.length, 4); });
  await test('folder POST conflict does not retry/create hierarchy or PATCH', async () => { const p = await reject({ missingFolder: true, folderConflict: true }); assert.equal(p.calls.filter(c => c.method === 'POST' && c.url.includes('graph.microsoft.com')).length, 1); });
  await test('changed ancestry just before PATCH rejected', async () => { const p = await reject({ mutate: (b: Row, _c: Row, calls: Row[]) => b?.id === 'folder-3' && calls.length > 20 ? { ...b, id: 'new-parent' } : b }); assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0); });
  await test('PATCH conflict/response lost/malformed response never repeated', async () => { for (const options of [{ patchConflict: 409 }, { patchConflict: 412 }, { lostPatch: true }, { malformedPatch: true }]) { const p = probe(options); await assert.rejects(() => p.run(base, false), (e: any) => e instanceof helpers.InvoiceIntakeError && e.recoverable); assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1); } });
  await test('ACL lost after successful PATCH preserves updated GraphEvidence', async () => { const p = probe({ revokeAfterPatch: true }); await assert.rejects(() => p.run(base, false), (e: any) => e.recoverable && e.graphEvidence?.itemId === ITEM && e.graphEvidence?.authenticatedWebUrl === `${LIBRARY}/${TARGET}`); assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1); });
  await test('fresh move without callback fails closed before PATCH', async () => {
    const p = probe(); await assert.rejects(() => p.adapter(base, false), (e: unknown) => e instanceof helpers.InvoiceIntakeError && e.code === 'INVOICE_ANNULMENT_MOVE_CALLBACK_REQUIRED');
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0); assert.equal(p.markerCalls(), 0);
  });
  await test('preflight pins/authority/lookup failure leaves marker false and permits first PATCH on retry', async () => {
    for (const failure of ['pins', 'authority', 'lookup']) {
      const options: Row = failure === 'authority' ? { revoked: true } : failure === 'lookup' ? { redirectAt: (c: Row) => c.path.endsWith(`/drives/${DRIVE}/root`) } : {};
      const p = probe(options); if (failure === 'pins') p.env.SHAREPOINT_SITE_ID = '';
      await assert.rejects(() => p.run(base, false)); assert.equal(p.markerPersisted(), false); assert.equal(p.markerCalls(), 0);
      assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0);
      p.env.SHAREPOINT_SITE_ID = SITE; options.revoked = false; options.redirectAt = undefined;
      const e = await p.run(base, p.markerPersisted()); assert.equal(e.itemId, ITEM);
      assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1); assert.equal(p.markerCalls(), 1);
    }
  });
  await test('persisted marker and lost PATCH response allow GET recovery only, never a second PATCH', async () => {
    const p = probe({ lostPatch: true }); await assert.rejects(() => p.run(base, false));
    assert.equal(p.markerPersisted(), true); assert.equal(p.moved(), true); const beforeRetry = p.calls.length;
    const e = await p.run(base, p.markerPersisted()); assert.equal(e.itemId, ITEM);
    assert(p.calls.slice(beforeRetry).every(c => c.method === 'GET')); assert.equal(p.markerCalls(), 1);
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1);
  });
  await test('durable marker failure blocks PATCH and a later successful marker permits first PATCH', async () => {
    const options: Row = { markerFailure: true }; const p = probe(options); await assert.rejects(() => p.run(base, false), /synthetic durable marker failure/);
    assert.equal(p.markerPersisted(), false); assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0);
    options.markerFailure = false;
    await p.run(base, p.markerPersisted()); assert.equal(p.markerCalls(), 2);
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 1);
  });
  await test('marker false and exact already-moved item checkpoint without callback or mutation', async () => {
    const p = probe({ moved: true }); const e = await p.adapter(base, false);
    assert.equal(e.itemId, ITEM); assert.equal(p.markerPersisted(), false); assert.equal(p.markerCalls(), 0);
    assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0); assert.equal(p.calls.filter(c => c.method === 'POST' && c.url.includes('graph.microsoft.com')).length, 0);
    const again = await p.adapter(base, false); assert.equal(again.itemId, ITEM); assert.equal(p.markerCalls(), 0);
  });
  await test('authority revoked after marker persists blocks PATCH and recovery remains GET-only', async () => {
    const options: Row = { revokeAfterMarker: true }; const p = probe(options); await assert.rejects(() => p.run(base, false));
    assert.equal(p.markerPersisted(), true); assert.equal(p.calls.filter(c => c.method === 'PATCH').length, 0);
    options.revoked = false; const beforeRetry = p.calls.length;
    await assert.rejects(() => p.run(base, p.markerPersisted()), (e: unknown) => e instanceof helpers.InvoiceIntakeError && e.code === 'INVOICE_ANNULMENT_GRAPH_UNCERTAIN_REVIEW');
    assert(p.calls.slice(beforeRetry).every(c => c.method === 'GET')); assert.equal(p.markerCalls(), 1);
  });
  await test('real permission scope: invoice root cannot confer annul authority', async () => {
    const local = createRequire(import.meta.url), mod = { exports: {} as any };
    const source = readFileSync('lib/rentabilidad/invoice-permissions.ts', 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    const requireFn = (name: string) => {
      if (name === 'node:async_hooks' || name === 'zod') return local(name);
      if (name === 'next/server') return { NextResponse: { json: () => { throw Error('NO_RESPONSE_ALLOWED'); } } };
      if (name === './store') return { assertRentabilidadConfiguration: () => {} };
      if (name === './invoice-helpers') return helpers;
      if (name === '../area4/policy') return { configuredArea4OwnerId: () => 3 };
      throw Error(`NO_SESSION_DB_OR_EXTERNAL_IMPORT ${name}`);
    };
    vm.runInNewContext(code, { exports: mod.exports, module: mod, require: requireFn, process: { env: { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1' } }, URL }, { timeout: 5000 });
    const permissions = mod.exports;
    const denied = (e: any) => e instanceof helpers.InvoiceIntakeError && e.code === 'INVOICE_ENDPOINT_REQUIRED';
    await assert.rejects(() => permissions.assertInvoiceProviderAuthority('annul'), denied);
    const req = new Request('https://stage.test/api/admin/rentabilidad/invoices', { method: 'POST', headers: { origin: 'https://stage.test' } });
    await assert.rejects(() => permissions.withInvoiceEndpoint(req, { actorId: 3, canUpload: true, canManagePermissions: false }, () => permissions.assertInvoiceProviderAuthority('annul')), denied);
  });
  console.log(`PASS ${checks} offline Graph assertion groups; real Graph=0; real DB=0; real network=0; production writes=0`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
