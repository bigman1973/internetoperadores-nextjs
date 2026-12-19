/** Preparation only: no route, cron, provider call, DDL or writer is installed here. */
import type { Prisma } from '@prisma/client';
import { financeEnvironment as getFinanceEnvironment } from '../finanzas/finance-environment';
import { assertFinanceRuntimeReady } from '../finanzas/finance-runtime-safety';
import { assertRentabilidadConfiguration } from './store';
import { configuredArea4OwnerId } from '../area4/policy';
import { GET_GRAPH, PRODUCTION_GET_GRAPH } from './fast-summary';

type Env = Record<string, string | undefined>;
export type InvoiceNativeDatabase = Pick<Prisma.TransactionClient, '$queryRaw' | '$queryRawUnsafe'>;
export class InvoiceNativePortError extends Error {
  constructor(public readonly code: string, public readonly status = 503) { super(code); }
}
const deny = (code: string, status = 503): never => { throw new InvoiceNativePortError(code, status); };

/** The alias uses d55's real financeEnvironment(input), not a fabricated API.
 * No env assignment and no caller-selected database/namespace is accepted. */
export function invoiceNativeRuntime(write = false, env: Env = process.env) {
  const mode = getFinanceEnvironment({ stagingSandbox: env.FINANCE_STAGING_SANDBOX,
    vercelEnvironment: env.VERCEL_ENV, productionEnabled: env.FINANCE_MODEL_PRODUCTION_ENABLED,
    automaticLinksDisabled: env.FINANCE_AUTOMATIC_LINKS_DISABLED, databaseUrl: env.DATABASE_URL });
  if (!mode) return deny('INVOICE_NATIVE_RUNTIME_REQUIRED', 404);
  if (mode === 'staging') {
    // Preserve the original d55 writer isolation AND every intake staging predicate.
    assertRentabilidadConfiguration(env);
    if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging') return deny('INVOICE_STAGING_REQUIRED', 404);
  }
  if (env.RENTABILIDAD_ENABLED !== '1' || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1') return deny('INVOICE_NATIVE_RUNTIME_REQUIRED', 404);
  if (write && (env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1')) return deny('INVOICE_READ_ONLY', 403);
  if (write && mode === 'production') return assertInvoiceNativeMutationPort();
  return mode === 'staging'
    ? { environment: 'STAGING' as const, graph: GET_GRAPH, revisionTable: 'public.rentabilidad_get_revisions' as const }
    : { environment: 'PRODUCTION' as const, graph: PRODUCTION_GET_GRAPH, revisionTable: 'public.rentabilidad_production_fast_revisions' as const };
}

/** Run inside the caller's transaction, never a detached identity connection. */
export async function assertInvoiceNativeIdentity(tx: InvoiceNativeDatabase) {
  const config = invoiceNativeRuntime();
  await assertFinanceRuntimeReady(tx);
  const rows = await tx.$queryRawUnsafe<Array<{ db: string; usr: string; replication: string }>>(
    "SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication LIMIT 1");
  const expectedDb = config.environment === 'PRODUCTION' ? 'railway' : 'io_staging_finanzas';
  const expectedUser = config.environment === 'PRODUCTION' ? 'postgres' : 'io_staging_finanzas';
  if (rows.length !== 1 || rows[0].db !== expectedDb || rows[0].usr !== expectedUser || rows[0].replication !== 'origin') return deny('INVOICE_NATIVE_IDENTITY_REQUIRED', 404);
  return config;
}

/** Live original invoice ACL. No cached session role, no new owner bypass.
 * The session itself is obtained below, never supplied by an HTTP actor field. */
export async function invoiceNativeLiveAccess(tx: InvoiceNativeDatabase, actorId: number, lock = false) {
  await assertInvoiceNativeIdentity(tx);
  if (!Number.isSafeInteger(actorId) || actorId <= 0) return deny('INVOICE_SESSION_REQUIRED', 401);
  if (lock) await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1', 'rentabilidad:invoice-acl:v1');
  const actors = await tx.$queryRawUnsafe<Array<{ id: number; role: string }>>(
    `SELECT id,rol::text AS role FROM usuarios_admin WHERE id=$1 AND activo=true LIMIT 1${lock ? ' FOR SHARE' : ''}`, actorId);
  if (actors.length !== 1) return deny('INVOICE_ACCESS_DENIED', 403);
  const superAdmin = actors[0].role === 'SUPER_ADMIN';
  const grants = superAdmin ? [] : await tx.$queryRawUnsafe<Array<{ allowed: boolean }>>(
    'SELECT allowed FROM rentabilidad_invoice_grants WHERE user_id=$1 ORDER BY version DESC LIMIT 1', actorId);
  if (!superAdmin && grants[0]?.allowed !== true) return deny('INVOICE_ACCESS_DENIED', 403);
  return { actorId, canUpload: true, canManagePermissions: superAdmin && actorId === 3 && configuredArea4OwnerId() === 3 };
}

export async function requireInvoiceNativeAccess(tx: InvoiceNativeDatabase, req: Request, write = false) {
  invoiceNativeRuntime(write);
  for (const header of ['x-io-acting-session', 'x-io-impersonation-context', 'x-io-actor-id', 'x-io-target-id', 'x-io-admin-id', 'x-io-effective-role', 'x-io-user-id']) {
    if (req.headers.has(header)) return deny('INVOICE_IMPERSONATION_FORBIDDEN', 403);
  }
  if (write && req.headers.get('origin') !== new URL(req.url).origin) return deny('INVOICE_ORIGIN_REQUIRED', 403);
  const [{ getServerSession }, { authOptions }] = await Promise.all([import('next-auth'), import('../auth')]);
  const session = await getServerSession(authOptions) as unknown as { user?: { id?: string; userType?: string }; impersonation?: unknown } | null;
  if (!session?.user || session.user.userType !== 'admin') return deny('INVOICE_SESSION_REQUIRED', 401);
  if (session.impersonation) return deny('INVOICE_IMPERSONATION_FORBIDDEN', 403);
  return invoiceNativeLiveAccess(tx, Number(session.user.id), write);
}

/** Supplied ONLY by a future reviewed server-side composition; no defaults,
 * no new enabling flags, no discovery, no stage destination promoted to Production. */
export interface InvoiceProductionDestination {
  siteId: string; driveId: string; folderItemId: string; folderPath: string;
  annulledFolderItemId: string; annulledFolderPath: string;
}
export interface InvoiceDestinationMetadata {
  site: { id: string; webUrl: string };
  drive: { id: string; webUrl: string; parentReference?: { siteId?: string } };
  folder: { id: string; name: string; webUrl: string; folder?: unknown; parentReference?: { driveId?: string } };
  annulledFolder: { id: string; name: string; webUrl: string; folder?: unknown; parentReference?: { driveId?: string } };
}
const cleanId = (s: string) => typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\/\\\x00-\x1f\x7f]/.test(s);
function configuredPath(path: string) {
  if (typeof path !== 'string' || !path || path !== path.trim() || path.length > 1000 || /[%\\?#\x00-\x1f\x7f]/.test(path)
    || /staging/i.test(path) || path.split('/').some(p => !p || p === '.' || p === '..' || p !== p.trim())) return deny('INVOICE_PRODUCTION_DESTINATION_REQUIRED');
  return path;
}
function sharepointUrl(text: string, host?: string) {
  let u: URL;
  try { u = new URL(text); } catch { return deny('INVOICE_PRODUCTION_DESTINATION_INVALID'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash || !u.hostname.endsWith('.sharepoint.com') || (host && u.hostname !== host)) return deny('INVOICE_PRODUCTION_DESTINATION_INVALID');
  return u;
}
/** Validates already-obtained metadata; deliberately performs ZERO Graph I/O.
 * A valid result is not a provider authority token and cannot enable a writer. */
export function verifyInvoiceProductionDestination(config: InvoiceProductionDestination, metadata: InvoiceDestinationMetadata, env: Env = process.env) {
  if (invoiceNativeRuntime(false, env).environment !== 'PRODUCTION') return deny('INVOICE_PRODUCTION_RUNTIME_REQUIRED');
  const primary = env.SHAREPOINT_DRIVE_ID?.trim(), alias = env.DRIVE_ID?.trim();
  if (!config || ![config.siteId, config.driveId, config.folderItemId, config.annulledFolderItemId].every(cleanId)
    || env.SHAREPOINT_SITE_ID?.trim() !== config.siteId || !(primary || alias) || (primary && alias && primary !== alias)
    || (primary || alias) !== config.driveId) return deny('INVOICE_PRODUCTION_DESTINATION_REQUIRED');
  const folderPath = configuredPath(config.folderPath), annulledFolderPath = configuredPath(config.annulledFolderPath);
  if (folderPath === annulledFolderPath || config.folderItemId === config.annulledFolderItemId) return deny('INVOICE_PRODUCTION_DESTINATION_INVALID');
  const site = sharepointUrl(metadata.site.webUrl), drive = sharepointUrl(metadata.drive.webUrl, site.hostname);
  const sitePath = decodeURIComponent(site.pathname).replace(/\/$/, ''), drivePath = decodeURIComponent(drive.pathname).replace(/\/$/, '');
  if (metadata.site.id !== config.siteId || metadata.drive.id !== config.driveId || (metadata.drive.parentReference?.siteId && metadata.drive.parentReference.siteId !== config.siteId)
    || !drivePath.startsWith(sitePath + '/')) return deny('INVOICE_PRODUCTION_DESTINATION_INVALID');
  for (const [item, path, id] of [[metadata.folder, folderPath, config.folderItemId], [metadata.annulledFolder, annulledFolderPath, config.annulledFolderItemId]] as const) {
    const url = sharepointUrl(item.webUrl, site.hostname);
    if (!item.folder || item.id !== id || item.name !== path.split('/').at(-1) || item.parentReference?.driveId !== config.driveId
      || decodeURIComponent(url.pathname) !== `${drivePath}/${path}`) return deny('INVOICE_PRODUCTION_DESTINATION_INVALID');
  }
  return Object.freeze({ ...config });
}

/** Mandatory semantic stop: d55's preparation accepts DetailPrincipal only;
 * neither a completed job nor a PDF receipt proves consumption of intake costs.
 * No Production schema has been prepared/applied by this minimal patch. */
export function assertInvoiceNativeMutationPort(): never {
  return deny('INVOICE_NATIVE_SCHEMA_AND_FINANCIAL_PORT_REQUIRED', 409);
}
export function invoiceNativeFinancialState(): { publicationCompleted: false; integration: 'BLOCKED_NATIVE_FINANCIAL_PORT'; status: 'PENDIENTE_PUBLICACION' } {
  return { publicationCompleted: false, integration: 'BLOCKED_NATIVE_FINANCIAL_PORT', status: 'PENDIENTE_PUBLICACION' };
}
