import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import {
  MAYORISTA_SCHEMA, MAYORISTA_MANUAL_LABEL, assertMayoristaOwner, mayoristaSaveSchema, mayoristaManualCostSchema,
  mayoristaSaleIdSchema, mayoristaDateSchema, mayoristaStableKey, mayoristaBaseCents, isAutomaticMayorista,
  mayoristaInvoiceFingerprint, validateMayoristaInvoice, assertMayoristaHead, sameMayoristaState, parseMayoristaQuery,
  type MayoristaOverride, type MayoristaInvoice,
} from './mayorista';
export type { MayoristaOverride } from './mayorista';

/** No connection/client/Prisma import before strict runtime and explicit owner proof. */
export function assertMayoristaRuntime(env: Record<string, string | undefined> = process.env): void {
  let isolated = false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    isolated = ['postgres:', 'postgresql:'].includes(url.protocol) && url.pathname === '/io_staging_finanzas' && decodeURIComponent(url.username) === 'io_staging_finanzas';
  } catch { /* no credentials or environment values in errors */ }
  if (!isolated || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.FINANCE_STAGING_SANDBOX !== '1' || env.RENTABILIDAD_ENABLED !== '1' || env.IO_PRODUCTION_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
}
async function database(actorId: number, write: boolean) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  if (write && process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  return (await import('../prisma')).prisma;
}
async function isolatedActor(tx: any, actorId: number, write: boolean) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  if (write && process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  const rows = await tx.$queryRawUnsafe('SELECT current_database() AS db,current_user AS usuario LIMIT 1');
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usuario !== 'io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  const actors = await tx.$queryRawUnsafe(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write ? ' FOR SHARE' : ''}`, actorId);
  if (actors.length !== 1 || actors[0].id !== actorId) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
}
const payloadSchema = z.object({
  schema: z.literal(MAYORISTA_SCHEMA), saleId: mayoristaSaleIdSchema, mode: z.enum(['AUTO', 'ON', 'OFF']),
  manualCost: mayoristaManualCostSchema.nullable(), reason: z.string().trim().min(1).max(2000),
  actorId: z.number().int().positive(), actorLabel: z.literal('Víctor'), label: z.literal(MAYORISTA_MANUAL_LABEL),
  recordedAt: z.string().datetime(), invoiceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
type VersionRow = { key: string; version: number; hash: string; actorId: number; recordedAt: Date | string; payload: unknown };
function decodeVersion(row: VersionRow): MayoristaOverride {
  const result = payloadSchema.safeParse(row.payload);
  if (!result.success || !Number.isSafeInteger(row.version) || row.version < 1 || !/^[a-f0-9]{64}$/.test(row.hash) || sourceHash(row.payload) !== row.hash) throw new RentabilidadError('MAYORISTA_HISTORY_QUARANTINED', 409);
  const p = result.data;
  if (row.key !== mayoristaStableKey(p.saleId) || p.actorId !== row.actorId || new Date(row.recordedAt).toISOString() !== p.recordedAt || p.mode === 'OFF' && p.manualCost !== null) throw new RentabilidadError('MAYORISTA_HISTORY_QUARANTINED', 409);
  return { saleId: p.saleId, mode: p.mode, manualCost: p.manualCost as MayoristaOverride['manualCost'], reason: p.reason,
    version: row.version, hash: row.hash, recordedAt: p.recordedAt, actorId: row.actorId, actorLabel: 'Víctor', label: MAYORISTA_MANUAL_LABEL, invoiceFingerprint: p.invoiceFingerprint };
}
/** Supplied transaction only. SELECT-only adapter compatible with readBusinessBlocksSource.
 * No runtime env/session/owner lookup, users, client imports, writes or connection creation.
 * The caller proves staging and READ ONLY; inputs are always bound as SQL parameters. */
export async function readMayoristaOverrides(tx: any, saleIds: string[]): Promise<MayoristaOverride[]> {
  const ids = [...new Set(saleIds.map(id => mayoristaSaleIdSchema.parse(id)))];
  const result: MayoristaOverride[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const keys = ids.slice(offset, offset + 100).map(mayoristaStableKey);
    const rows: VersionRow[] = await tx.$queryRawUnsafe(`SELECT DISTINCT ON (stable_key) stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=ANY($1::text[]) ORDER BY stable_key,version DESC LIMIT 100`, keys);
    result.push(...rows.map(decodeVersion));
  }
  return result;
}

// Number/series/year are not identity: independent native PKs may legitimately repeat them.
// A documentary fallback needs the exact invoice date and an unequivocal nonempty customer.
const identityNif = (field: string) => `regexp_replace(upper(coalesce(${field},'')),'[^A-Z0-9]','','g')`;
const identityName = (field: string) => `btrim(regexp_replace(upper(coalesce(${field},'')),'[[:space:]]+',' ','g'))`;
const sameInvoiceCustomer = (leftNif: string, leftName: string, rightNif: string, rightName: string) => {
  const a = identityNif(leftNif), b = identityNif(rightNif), name = identityName(leftName), otherName = identityName(rightName);
  return `((${a}<>'' AND ${b}<>'' AND ${a}=${b}) OR ((${a}='' OR ${b}='') AND ${name}<>'' AND ${name}=${otherName}))`;
};
const nativeMirrorIdentity = (issued: string) => `(${issued}.id_externo=f.isp_gestion_id::text
  OR (${issued}.num_factura=f.numero_documento AND coalesce(${issued}.serie,'')=f.serie_factura AND ${issued}.fecha::date=f.fecha
    AND ${sameInvoiceCustomer(`${issued}.cif`, `${issued}.cliente`, 'f.nif_cif', 'f.nombre_completo')}))`;
const nativeMirrorConflict = (issued: string) => `(${issued}.num_factura<>f.numero_documento OR ${issued}.fecha::date<>f.fecha OR ${issued}.base::numeric<>f.base
  OR (${issued}.serie IS NOT NULL AND ${issued}.serie<>f.serie_factura)
  OR NOT ${sameInvoiceCustomer(`${issued}.cif`, `${issued}.cliente`, 'f.nif_cif', 'f.nombre_completo')})`;

// Native facturas are canonical; only unlinked, non-mirrored emitidas add another sale.
// Source identity conflicts are exposed as quarantine, never silently resolved or written back.
const NATIVE_CENSUS = `WITH census AS (
  SELECT 'factura:'||f.id::text AS "saleId",f.numero_documento AS number,f.serie_factura AS series,
    f.fecha::text AS date,f.base::text AS "baseText",f.id_cliente AS "idCliente",f.nombre_completo AS "clientName",
    f.id AS "nativeId",e.id AS "issuedId",
    ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')})
    OR EXISTS (SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL
      AND ${nativeMirrorIdentity('m')} AND ${nativeMirrorConflict('m')})) AS "identityConflict"
  FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id
  UNION ALL
  SELECT 'emitida:'||e.id,e.num_factura,coalesce(e.serie,''),e.fecha::date::text,e.base::text,NULL::integer,e.cliente,NULL::integer,e.id,
    (upper(coalesce(e.origen_sistema,''))='ISPGESTION'
      OR EXISTS (SELECT 1 FROM facturas_emitidas d WHERE d.id<>e.id AND (
        (nullif(e.id_externo,'') IS NOT NULL AND d.id_externo=e.id_externo)
        OR (d.num_factura=e.num_factura AND coalesce(d.serie,'')=coalesce(e.serie,'') AND d.fecha::date=e.fecha::date
          AND ${sameInvoiceCustomer('d.cif', 'd.cliente', 'e.cif', 'e.cliente')}))))
  FROM facturas_emitidas e WHERE e.factura_isp_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM facturas f WHERE ${nativeMirrorIdentity('e')})
)`;
function projectInvoice(row: any): MayoristaInvoice {
  const baseCents = mayoristaBaseCents(row.baseText), validDate = mayoristaDateSchema.safeParse(row.date).success;
  const identityConflict = row.identityConflict !== false;
  const quarantineReason = identityConflict ? 'IDENTITY_CONFLICT' : baseCents === null ? 'BASE_UNKNOWN' : !validDate ? 'INVALID_DATE' : null;
  return { saleId: mayoristaSaleIdSchema.parse(row.saleId), number: String(row.number), series: String(row.series), date: String(row.date), baseCents,
    idCliente: row.idCliente ?? null, clientName: String(row.clientName), nativeId: row.nativeId ?? null, issuedId: row.issuedId ?? null,
    identityConflict, editable: quarantineReason === null, quarantineReason, automaticMayorista: isAutomaticMayorista(row.idCliente ?? null) };
}
const INVOICE_FIELDS = '"saleId",number,series,date,"baseText","idCliente","clientName","nativeId","issuedId","identityConflict"';
async function readInvoice(tx: any, saleId: string): Promise<MayoristaInvoice> {
  const rows = await tx.$queryRawUnsafe(`${NATIVE_CENSUS} SELECT ${INVOICE_FIELDS} FROM census WHERE "saleId"=$1 LIMIT 2`, saleId);
  if (!rows.length) throw new RentabilidadError('MAYORISTA_INVOICE_NOT_FOUND', 404);
  if (rows.length !== 1) throw new RentabilidadError('MAYORISTA_IDENTITY_QUARANTINED', 409);
  return projectInvoice(rows[0]);
}
async function readOnly<T>(actorId: number, operation: (tx: any) => Promise<T>): Promise<T> {
  const db = await database(actorId, false);
  return db.$transaction(async tx => {
    const { Prisma } = await import('@prisma/client');
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await isolatedActor(tx, actorId, false);
    return operation(tx);
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 });
}
export async function getMayoristaInvoice(saleId: string, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId); mayoristaSaleIdSchema.parse(saleId);
  return readOnly(actorId, async tx => {
    const invoice = await readInvoice(tx, saleId);
    const rows: VersionRow[] = await tx.$queryRawUnsafe(`SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 51`, mayoristaStableKey(saleId));
    const history = rows.slice(0, 50).map(decodeVersion);
    return { invoice, current: history[0] ?? null, history, hasMore: rows.length > 50 };
  });
}
export async function getMayoristaCatalog(params: URLSearchParams, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  const query = parseMayoristaQuery(params);
  if ('saleId' in query) return getMayoristaInvoice(query.saleId, actorId);
  const page = Number(query.page), limit = Number(query.limit), offset = page * limit;
  // Escape LIKE metacharacters; the full filter is parameterized, including digit searches.
  const term = `%${query.q.replace(/[\\%_]/g, c => `\\${c}`)}%`;
  return readOnly(actorId, async tx => {
    const rows = await tx.$queryRawUnsafe(`${NATIVE_CENSUS} SELECT ${INVOICE_FIELDS} FROM census
      WHERE date >= $1 AND date < $2 AND (number ILIKE $3 OR "clientName" ILIKE $3 OR "idCliente"::text ILIKE $3 OR "nativeId"::text ILIKE $3 OR "saleId" ILIKE $3)
      ORDER BY date DESC,"saleId" ASC LIMIT $4 OFFSET $5`, `${query.year}-01-01`, `${Number(query.year) + 1}-01-01`, term, limit + 1, offset);
    return { invoices: rows.slice(0, limit).map(projectInvoice), year: Number(query.year), q: query.q, page, limit, hasMore: rows.length > limit };
  });
}
export async function saveMayoristaOverride(raw: unknown, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  const input = mayoristaSaveSchema.parse(raw), db = await database(actorId, true);
  try {
    return await db.$transaction(async tx => {
      await isolatedActor(tx, actorId, true);
      const { Prisma } = await import('@prisma/client');
      // Shared writer lock, including absent head: first concurrent saves cannot both succeed.
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'rentabilidad:writer:v1'},0))::text AS locked LIMIT 1`);
      const invoice = await readInvoice(tx, input.saleId), current = (await readMayoristaOverrides(tx, [input.saleId]))[0] ?? null;
      assertMayoristaHead(input, current);
      const recordedAt = new Date().toISOString();
      validateMayoristaInvoice(input, invoice, recordedAt.slice(0, 10));
      if (sameMayoristaState(input, current, invoice)) return { saved: true, inserted: 0, unchanged: true, current };
      const version = (current?.version ?? 0) + 1;
      const payload = { schema: MAYORISTA_SCHEMA, saleId: input.saleId, mode: input.mode, manualCost: input.manualCost, reason: input.reason,
        actorId, actorLabel: 'Víctor', label: MAYORISTA_MANUAL_LABEL, recordedAt, invoiceFingerprint: mayoristaInvoiceFingerprint(invoice) };
      const hash = sourceHash(payload), key = mayoristaStableKey(input.saleId);
      // Existing ledger only; no updates/deletes, triggers, migrations or invoice mutations.
      // Existing created_at is timestamp(3) without TZ; keep the server's UTC wall time.
      await tx.$executeRaw(Prisma.sql`INSERT INTO rentabilidad_versiones (id,kind,stable_key,version,source_hash,payload,actor_id,created_at) VALUES (${randomUUID()},${'reference'},${key},${version},${hash},${JSON.stringify(payload)}::jsonb,${actorId},${recordedAt}::timestamp)`);
      return { saved: true, inserted: 1, unchanged: false, current: decodeVersion({ key, version, hash, actorId, recordedAt, payload }) };
    }, { isolationLevel: 'Serializable', timeout: 60_000, maxWait: 15_000 });
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    const conflictCodes = ['P2034', 'P2002', '40001', '23505', '40P01'];
    const triggerConflict = (error as any)?.meta?.code === '23514' && String((error as any)?.meta?.message ?? '').includes('RENTABILIDAD_VERSION_CONFLICT');
    if (triggerConflict || conflictCodes.includes((error as any)?.code) || conflictCodes.includes((error as any)?.meta?.code)) throw new RentabilidadError('MAYORISTA_VERSION_CONFLICT', 409);
    throw new RentabilidadError('MAYORISTA_SAVE_UNAVAILABLE', 503);
  }
}
