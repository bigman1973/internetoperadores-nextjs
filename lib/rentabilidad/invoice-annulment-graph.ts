/** Inert on import. Only the annul endpoint may move an existing staging PDF.
 * No content access, deletion, rename, copying or production-library traversal.
 */
import { InvoiceIntakeError, type GraphEvidence } from './invoice-helpers';
import { assertInvoiceProviderAuthority, assertInvoiceRuntime } from './invoice-permissions';
import { INVOICE_PROVIDER_KEYS } from './invoice-types';

export type AnnulmentGraphInput = {
  driveId: string; itemId: string; sourcePath: string; targetPath: string;
  sourceWebUrl: string; fileHash: string; annulmentId: string;
};
export type AnnulmentGraphAdapter = (input: AnnulmentGraphInput, recoverOnly: boolean, beforeMove?: () => Promise<void>) => Promise<GraphEvidence>;
export type GraphMoveDTO = AnnulmentGraphInput;
export type GraphAdapter = AnnulmentGraphAdapter;
export type { GraphEvidence } from './invoice-helpers';
const BASE = 'https://graph.microsoft.com/v1.0';
const fail = (code: string, status = 409): never => { throw new InvoiceIntakeError(code, status); };
const component = (value: string): string => {
  if (typeof value !== 'string' || !value || value.trim() !== value || /[\/\\%?#\x00-\x20\x7f]/.test(value) || value === '.' || value === '..') fail('INVOICE_ANNULMENT_GRAPH_COMPONENT');
  return encodeURIComponent(value);
};
function pins() {
  const site = process.env.SHAREPOINT_SITE_ID?.trim();
  const primary = process.env.SHAREPOINT_DRIVE_ID?.trim(), alias = process.env.DRIVE_ID?.trim();
  if (!site || !(primary || alias) || (primary && alias && primary !== alias)) fail('INVOICE_B1_PINS_REQUIRED', 503);
  component(site); component(primary || alias!);
  return { site: site!, drive: (primary || alias)! };
}
async function boundary(expected?: ReturnType<typeof pins>) {
  assertInvoiceRuntime(true);
  if (process.env.NODE_ENV !== 'production') fail('INVOICE_PROVIDER_RUNTIME_REQUIRED', 503);
  await assertInvoiceProviderAuthority('annul');
  const { assertFinanceRuntimeReady } = await import('../finanzas/finance-runtime-safety');
  await assertFinanceRuntimeReady();
  const current = pins();
  if (expected && (expected.site !== current.site || expected.drive !== current.drive)) fail('INVOICE_B1_PINS_CHANGED', 503);
}
function paths(input: AnnulmentGraphInput) {
  component(input.driveId); component(input.itemId);
  if (typeof input.annulmentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.annulmentId)
    || typeof input.fileHash !== 'string' || !/^[0-9a-f]{64}$/.test(input.fileHash)) fail('INVOICE_ANNULMENT_GRAPH_INPUT');
  const p = typeof input.sourcePath === 'string' ? input.sourcePath.split('/') : [];
  if (p.length !== 6 || p[0] !== 'STAGING_FINANZAS_NO_CONTABILIZAR' || p[1] !== 'Facturas'
    || !INVOICE_PROVIDER_KEYS.includes(p[2] as typeof INVOICE_PROVIDER_KEYS[number])
    || !/^20\d{2}$/.test(p[3]) || !/^(0[1-9]|1[0-2])$/.test(p[4])
    || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$/.test(p[5]) || p[5].includes('..')) fail('INVOICE_ANNULMENT_GRAPH_NAMESPACE');
  p.forEach(component);
  const parent = p.slice(0, -1).join('/'), targetFolder = `${parent}/_anuladas`, name = p[5];
  if (input.targetPath !== `${targetFolder}/${name}`) fail('INVOICE_ANNULMENT_GRAPH_NAMESPACE');
  return { folders: p.slice(0, -1), parent, targetFolder, name };
}
/** Decode URL path once only; encoded separators, double escapes and traversal fail closed. */
function webUrl(value: unknown): URL {
  if (typeof value !== 'string') return fail('INVOICE_ANNULMENT_GRAPH_WEB_URL');
  if (/[\\\x00-\x20\x7f]/.test(value)) fail('INVOICE_ANNULMENT_GRAPH_WEB_URL');
  let u: URL;
  try { u = new URL(value); } catch { return fail('INVOICE_ANNULMENT_GRAPH_WEB_URL'); }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash
    || !/^[a-z0-9-]+\.sharepoint\.com$/i.test(u.hostname) || /%(?:2f|5c|25|00)/i.test(value)
    || value.split('/').some(s => s === '.' || s === '..' || /%2e/i.test(s))) fail('INVOICE_ANNULMENT_GRAPH_WEB_URL');
  try { if (decodeURIComponent(u.pathname).includes('\\')) fail('INVOICE_ANNULMENT_GRAPH_WEB_URL'); } catch { fail('INVOICE_ANNULMENT_GRAPH_WEB_URL'); }
  return u;
}

export const annulInvoiceInStaging: AnnulmentGraphAdapter = async (input, recoverOnly, beforeMove) => {
  await boundary();
  const config = pins(), layout = paths(input);
  if (typeof recoverOnly !== 'boolean' || input.driveId !== config.drive) fail('INVOICE_ANNULMENT_GRAPH_DRIVE');
  // Pins are mandatory before B1 helpers, so neither helper can discover a library.
  const { findSharePointSite, getSiteDrive, getAccessToken } = await import('../finanzas/microsoft-graph');
  await boundary(config); const token = await getAccessToken();
  // Warm token first: the pinned B1 site helper has a single metadata fetch.
  await boundary(config); const site = await findSharePointSite();
  await boundary(config); const driveId = await getSiteDrive(site.siteId);
  if (site.siteId !== config.site || driveId !== config.drive) fail('INVOICE_ANNULMENT_GRAPH_DRIVE');
  const request = async (path: string, init: RequestInit = {}) => {
    await boundary(config);
    const url = new URL(BASE + path);
    if (!path.startsWith('/') || path.startsWith('//') || url.origin !== 'https://graph.microsoft.com'
      || !url.pathname.startsWith('/v1.0/') || url.search || url.hash || url.username || url.password) fail('INVOICE_ANNULMENT_GRAPH_URL');
    const response = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, redirect: 'error' });
    if (response.redirected || (response.status >= 300 && response.status < 400)) fail('INVOICE_ANNULMENT_GRAPH_REDIRECT', 502);
    return response;
  };
  const json = async (path: string, missing = false) => {
    const response = await request(path);
    if (missing && response.status === 404) return null;
    if (!response.ok) fail('INVOICE_ANNULMENT_GRAPH_LOOKUP', 502);
    return response.json();
  };
  const driveRoute = `/drives/${component(driveId)}`;
  const at = (path: string) => json(`${driveRoute}/root:/${path.split('/').map(component).join('/')}`, true);
  const byId = (id: string) => json(`${driveRoute}/items/${component(id)}`);
  const siteItem = await json(`/sites/${component(config.site)}`);
  if (siteItem?.id !== config.site) fail('INVOICE_ANNULMENT_GRAPH_SITE');
  const siteUrl = webUrl(siteItem.webUrl);
  if (config.site.includes(',') && config.site.split(',')[0].toLowerCase() !== siteUrl.hostname) fail('INVOICE_ANNULMENT_GRAPH_SITE');
  const drive = await json(`/sites/${component(config.site)}/drives/${component(driveId)}`);
  if (drive?.id !== driveId || (drive.parentReference?.siteId && drive.parentReference.siteId !== config.site)) fail('INVOICE_ANNULMENT_GRAPH_DRIVE');
  const libraryUrl = webUrl(drive.webUrl), sitePath = decodeURIComponent(siteUrl.pathname).replace(/\/$/, '');
  if (libraryUrl.origin !== siteUrl.origin || !decodeURIComponent(libraryUrl.pathname).startsWith(`${sitePath}/`)) fail('INVOICE_ANNULMENT_GRAPH_SITE');
  const expectedWebUrl = (value: unknown, path: string) => {
    const u = webUrl(value);
    if (u.origin !== libraryUrl.origin || decodeURIComponent(u.pathname) !== `${decodeURIComponent(libraryUrl.pathname).replace(/\/$/, '')}/${path}`) fail('INVOICE_ANNULMENT_GRAPH_WEB_URL');
    return String(value);
  };
  expectedWebUrl(input.sourceWebUrl, input.sourcePath);
  const parentPath = (path: string) => `${driveRoute}/root:${path ? `/${path}` : ''}`;
  const parentProof = (item: any, parentId: string, path: string) => {
    if (item?.parentReference?.driveId !== driveId || item.parentReference.id !== parentId
      || item.parentReference.path !== parentPath(path)
      || (item.parentReference.siteId && item.parentReference.siteId !== config.site)) fail('INVOICE_ANNULMENT_GRAPH_PARENT');
  };
  const folderProof = (item: any, name: string, parentId: string, path: string) => {
    if (!item?.folder || item.file || typeof item.id !== 'string' || !item.id || item.name !== name) fail('INVOICE_ANNULMENT_GRAPH_FOLDER');
    component(item.id); parentProof(item, parentId, path);
    expectedWebUrl(item.webUrl, path ? `${path}/${name}` : name);
    return item.id as string;
  };
  const root = await json(`${driveRoute}/root`);
  if (!root?.folder || root.file || typeof root.id !== 'string' || !root.id || root.parentReference?.driveId !== driveId) fail('INVOICE_ANNULMENT_GRAPH_ROOT');
  component(root.id);
  const seen = new Set([root.id]); let parentId = root.id;
  const ancestorIds: string[] = [];
  for (let i = 0; i < layout.folders.length; i++) {
    const partial = layout.folders.slice(0, i + 1).join('/');
    const folder = await at(partial);
    const id = folderProof(folder, layout.folders[i], parentId, layout.folders.slice(0, i).join('/'));
    if (seen.has(id)) fail('INVOICE_ANNULMENT_GRAPH_ANCESTRY');
    seen.add(id); ancestorIds.push(id); parentId = id;
  }
  const fileProof = (item: any, folderId: string, folderPath: string): GraphEvidence => {
    if (!item?.file || item.folder || item.id !== input.itemId || item.name !== layout.name) fail('INVOICE_ANNULMENT_GRAPH_ITEM');
    parentProof(item, folderId, folderPath);
    const hash = item.file.hashes?.sha256Hash;
    if (hash !== undefined && hash !== null && (typeof hash !== 'string' || hash.toLowerCase() !== input.fileHash)) fail('INVOICE_ANNULMENT_GRAPH_HASH');
    return { driveId, itemId: input.itemId, authenticatedWebUrl: expectedWebUrl(item.webUrl, `${folderPath}/${layout.name}`) };
  };
  const sourceProof = async () => {
    const idItem = await byId(input.itemId), pathItem = await at(input.sourcePath);
    fileProof(idItem, parentId, layout.parent); fileProof(pathItem, parentId, layout.parent);
    if (typeof idItem.eTag !== 'string' || !idItem.eTag.trim() || /[\r\n]/.test(idItem.eTag) || idItem.eTag === '*'
      || pathItem.eTag !== idItem.eTag) fail('INVOICE_ANNULMENT_GRAPH_ETAG');
    return idItem;
  };
  let targetFolder = await at(layout.targetFolder);
  let targetId: string | undefined;
  if (targetFolder) {
    targetId = folderProof(targetFolder, '_anuladas', parentId, layout.parent);
    if (seen.has(targetId)) fail('INVOICE_ANNULMENT_GRAPH_ANCESTRY');
  }
  const current = await byId(input.itemId), source = await at(input.sourcePath), target = await at(input.targetPath);
  if (target) {
    if (!targetId || source) fail('INVOICE_ANNULMENT_GRAPH_COLLISION_REVIEW');
    // Recovery requires immutable item ID plus exact library, ancestry and paths;
    // a same-name/same-size replacement is never considered proof.
    const evidence = fileProof(current, targetId, layout.targetFolder);
    fileProof(target, targetId, layout.targetFolder);
    return evidence;
  }
  if (recoverOnly) throw new InvoiceIntakeError('INVOICE_ANNULMENT_GRAPH_UNCERTAIN_REVIEW', 409, true, input.annulmentId);
  fileProof(current, parentId, layout.parent); fileProof(source, parentId, layout.parent);
  await sourceProof(); // Require the immutable source and ETag before creating anything.
  if (!targetId) {
    const response = await request(`${driveRoute}/items/${component(parentId)}/children`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '_anuladas', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
    });
    if (!response.ok) fail('INVOICE_ANNULMENT_GRAPH_FOLDER_CONFLICT');
    targetFolder = await response.json(); targetId = folderProof(targetFolder, '_anuladas', parentId, layout.parent);
    if (seen.has(targetId)) fail('INVOICE_ANNULMENT_GRAPH_ANCESTRY');
  }
  // Fresh ancestry and collision checks immediately before the sole mutation.
  const rootAgain = await json(`${driveRoute}/root`);
  if (!rootAgain?.folder || rootAgain.id !== root.id || rootAgain.parentReference?.driveId !== driveId) fail('INVOICE_ANNULMENT_GRAPH_ROOT');
  for (let i = 0; i < layout.folders.length; i++) {
    const folder = await at(layout.folders.slice(0, i + 1).join('/'));
    if (folderProof(folder, layout.folders[i], i ? ancestorIds[i - 1] : root.id, layout.folders.slice(0, i).join('/')) !== ancestorIds[i]) fail('INVOICE_ANNULMENT_GRAPH_PARENT');
  }
  const targetAgain = await at(layout.targetFolder), targetById = await byId(targetId);
  if (folderProof(targetAgain, '_anuladas', parentId, layout.parent) !== targetId
    || folderProof(targetById, '_anuladas', parentId, layout.parent) !== targetId) fail('INVOICE_ANNULMENT_GRAPH_PARENT');
  if (await at(input.targetPath)) fail('INVOICE_ANNULMENT_GRAPH_COLLISION_REVIEW');
  const latest = await sourceProof();
  if (typeof beforeMove !== 'function') fail('INVOICE_ANNULMENT_MOVE_CALLBACK_REQUIRED');
  await beforeMove(); // Commit the monotonic ledger marker before even requesting PATCH.
  let evidence: GraphEvidence | undefined;
  try {
    const response = await request(`${driveRoute}/items/${component(input.itemId)}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': latest.eTag },
      body: JSON.stringify({ parentReference: { id: targetId }, '@microsoft.graph.conflictBehavior': 'fail' }),
    });
    if (!response.ok) throw new InvoiceIntakeError('INVOICE_ANNULMENT_GRAPH_UNCERTAIN_REVIEW', response.status === 409 || response.status === 412 ? 409 : 502, true, input.annulmentId);
    evidence = fileProof(await response.json(), targetId, layout.targetFolder);
    const moved = await byId(input.itemId), movedAt = await at(input.targetPath);
    fileProof(moved, targetId, layout.targetFolder); fileProof(movedAt, targetId, layout.targetFolder);
    if (await at(input.sourcePath)) fail('INVOICE_ANNULMENT_GRAPH_COLLISION_REVIEW');
    return fileProof(moved, targetId, layout.targetFolder);
  } catch (error) {
    throw new InvoiceIntakeError('INVOICE_ANNULMENT_GRAPH_UNCERTAIN_REVIEW', error instanceof InvoiceIntakeError ? error.status : 502, true, input.annulmentId, evidence);
  }
};

export const moveInvoiceToAnnulledStaging: AnnulmentGraphAdapter = annulInvoiceInStaging;
