import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { configuredArea4OwnerId, evaluateArea4Capability } from '../area4/policy';
import { canonicalImputacionesConfig, effectiveImputacionesVersion, imputacionesChanges, imputacionesConfigSchema, IMPUTACIONES_PRIVATE_KEY, IMPUTACIONES_PRIVATE_KIND, type ImputacionesConfig, type ImputacionesVersion } from './imputaciones';
import { safeChangeFields } from './imputaciones-store';
import { assertPrivateSelect } from './private-read';
import { canonicalRentabilidadSources, prepareRentabilidadSourcesFromTransaction } from './production-source-read';
import { calculateReport } from './report';
import { assertPublicAnalyticalPayload, PRODUCTION_ANALYTICAL_SCHEMA, readProductionAnalyticalEnvelope, validateProductionAnalyticalPayload, type ProductionAnalyticalSnapshot } from './production-publication-read';
import { DRAXTON_BILLING_KEY, validateDraxtonBillingSupplement, type DraxtonBillingSupplement } from './draxton-facturacion-suplemento';
import { moneyToCents, RentabilidadError, sourceHash } from './types';

/** Not an HTTP writer, schema installer, secret loader or generic SQL executor.
 * The caller supplies its already authorised Prisma client. Only the two additive
 * tables below are writable. Existing staging writers/triggers/readonly stay intact.
 * FromTransaction apply requires the caller to commit/rollback the whole transaction;
 * do not catch an error and commit a partial publication (e.g. an Actuaciones batch).
 * Prepared packages are PRIVATE in-memory/offline artifacts; never log their graph.
 */
export const NATIVE_PRODUCTION_PUBLICATION_SCOPE = 'rentabilidad-20261203' as const;
export const NATIVE_PRODUCTION_MANIFEST_SCHEMA = 'io-rentabilidad-production-native-manifest-20261203-v1' as const;
const BATCH_KEY = 'rentabilidad-actuaciones-20261203';
const MONTHS = ['2026-10', '2026-11'] as const;
const TARGET = { host: 'yamanote.proxy.rlwy.net', port: 34880, database: 'railway', user: 'postgres' } as const;
type Env = Record<string, string | undefined>;
export type NativePublicationTx = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
export type NativePublicationDatabase = Pick<PrismaClient, '$transaction'>;
type ReadTx = Pick<NativePublicationTx, '$queryRaw'>;
type Envelope = ReturnType<typeof validateProductionAnalyticalPayload>;
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const principalSchema = z.object({ actorId: z.literal(3), principalId: z.literal(3), isImpersonating: z.literal(false), globalReadOnly: z.boolean() }).strict();
export type NativePublicationPrincipal = z.infer<typeof principalSchema>;
const approvalSchema = z.object({ scope: z.literal(NATIVE_PRODUCTION_PUBLICATION_SCOPE), actorId: z.literal(3), manifestHash: hashSchema }).strict();
export type NativePublicationApproval = z.infer<typeof approvalSchema>;
const headSchema = z.object({ id: z.string().min(1), version: z.number().int().positive(), sourceHash: hashSchema }).strict();
type Head = z.infer<typeof headSchema>;
const headsSchema = z.object({ publication: headSchema.nullable(), config: headSchema.nullable(), snapshots: z.object({ '2026-10': headSchema.nullable(), '2026-11': headSchema.nullable() }).strict(), analyticalHash: hashSchema }).strict();
const configPayloadSchema = z.object({ config: imputacionesConfigSchema, changes: z.array(z.string()).max(2000) }).strict();
type ConfigPayload = z.infer<typeof configPayloadSchema>;
const manifestSchema = z.object({
  schema: z.literal(NATIVE_PRODUCTION_MANIFEST_SCHEMA), scope: z.literal(NATIVE_PRODUCTION_PUBLICATION_SCOPE), actorId: z.literal(3),
  target: z.object({ host: z.literal(TARGET.host), port: z.literal(TARGET.port), database: z.literal(TARGET.database), user: z.literal(TARGET.user) }).strict(),
  operation: z.enum(['PUBLISH', 'ROLLBACK']), months: z.tuple([z.literal('2026-10'), z.literal('2026-11')]), expectedHeads: headsSchema,
  sourceFingerprint: hashSchema, configPayloadHash: hashSchema, publicPayloadHash: hashSchema, previousPayloadHash: hashSchema,
  previousConfigPayloadHash: hashSchema.nullable(), restoresManifestHash: hashSchema.nullable(),
  rollbackConfigPolicy: z.enum(['RESTORE_PREVIOUS', 'NEUTRAL_APPROVED_WHEN_PREVIOUS_NONE']).nullable(),
}).strict();
export type NativeProductionPublicationManifest = z.infer<typeof manifestSchema>;
export type PreparedNativeProductionPublication = {
  manifest: NativeProductionPublicationManifest; manifestHash: string; configPayload: ConfigPayload; payload: Envelope;
  previousPayload: Envelope; previousConfigPayload: ConfigPayload | null;
};
export type NativeProductionPublicationReceipt = {
  scope: typeof NATIVE_PRODUCTION_PUBLICATION_SCOPE; operation: 'PUBLISH' | 'ROLLBACK'; manifestHash: string;
  publication: { id: string; version: number }; config: Head; writes: 0 | 2; replayed: boolean;
};
type ConfigRow = { id: string; version: number; sourceHash: string; payload: unknown; actorId: number; createdAt: Date | string };
const fail = (code: string, status = 409): never => { throw new RentabilidadError(code, status); };
const json = <T>(v: T): T => canonicalRentabilidadSources(v);
const iso = (v: Date | string) => v instanceof Date ? v.toISOString() : z.string().datetime({ offset: true }).parse(v);

/** Exact URL plus runtime database/user proof, without exposing any credential.
 * FINANCE_DEPLOYMENT_READ_ONLY / IO_PRODUCTION_READ_ONLY are never toggled here.
 * Readonly prepare is allowed while globally locked; apply/rollback is not.
 */
export function assertNativeProductionPublicationEnvironment(env: Env = process.env, write = false, globalReadOnly = false): void {
  let valid = false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    valid = ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === TARGET.host && url.port === String(TARGET.port) && url.pathname === '/railway' && url.username === 'postgres';
  } catch { /* Never propagate a DSN. */ }
  if (!valid || env.VERCEL_ENV !== 'production' || env.RENTABILIDAD_ENABLED !== '1' || env.RENTABILIDAD_PRODUCTION_READ_ONLY !== '1' || env.FINANCE_EXTERNAL_ACTIONS_DISABLED !== '1' || env.FINANCE_STAGING_SANDBOX === '1') fail('RENTABILIDAD_NATIVE_PRODUCTION_REQUIRED', 403);
  if (write && (globalReadOnly || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1')) fail('RENTABILIDAD_READ_ONLY', 403);
}
async function assertContext(tx: ReadTx, principal: NativePublicationPrincipal, write: boolean, env: Env) {
  principalSchema.parse(principal);
  assertNativeProductionPublicationEnvironment(env, write, principal.globalReadOnly);
  const identity = await tx.$queryRaw<Array<{ db: string; usuario: string }>>(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`);
  if (identity.length !== 1 || identity[0].db !== TARGET.database || identity[0].usuario !== TARGET.user) fail('RENTABILIDAD_NATIVE_IDENTITY_REQUIRED', 403);
  const state = await tx.$queryRaw<Array<{ readonly: string; isolation: string }>>(Prisma.sql`SELECT current_setting('transaction_read_only') AS readonly,current_setting('transaction_isolation') AS isolation LIMIT 1`);
  if (state.length !== 1 || state[0].readonly !== (write ? 'off' : 'on') || state[0].isolation !== (write ? 'serializable' : 'repeatable read')) fail('RENTABILIDAD_NATIVE_TRANSACTION_REQUIRED', 403);
  const actors = await tx.$queryRaw<Array<{ id: number; activo: boolean; rol: string }>>(Prisma.sql`SELECT id,activo,rol::text AS rol FROM usuarios_admin WHERE id=${3} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 ${write ? Prisma.sql`FOR SHARE` : Prisma.empty}`);
  if (actors.length !== 1 || actors[0].id !== 3 || actors[0].activo !== true || actors[0].rol !== 'SUPER_ADMIN') fail('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  // Existing owner policy, not the legacy role argument, resolves live V/E/C.
  // No permission registration, upsert, new profile or global Prisma connection.
  const ownerId = configuredArea4OwnerId(env);
  if (ownerId !== 3 || !(['lectura', 'escritura', 'confirmar'] as const).every(capability => evaluateArea4Capability({ principal: actors[0], grants: [], codigoArea: 'admin.rentabilidad', capability, ownerId, isImpersonating: false }))) fail('RENTABILIDAD_NATIVE_ACL_REQUIRED', 403);
}
function selectOnly(tx: ReadTx): ReadTx {
  return { $queryRaw: ((sql: Prisma.Sql) => {
    if (!sql || !Array.isArray(sql.strings)) fail('RENTABILIDAD_PRIVATE_SELECT_ONLY', 403);
    assertPrivateSelect(sql.strings.join('?'));
    return tx.$queryRaw(sql);
  }) as ReadTx['$queryRaw'] };
}
function configPayload(raw: unknown): ConfigPayload {
  const parsed = configPayloadSchema.parse(raw), config = canonicalImputacionesConfig(parsed.config);
  if (config.people.some(p => p.monthlyCostCents !== null)) fail('RENTABILIDAD_NATIVE_CONFIG_MANUAL_COST_FORBIDDEN');
  if (safeChangeFields(parsed.changes).length !== parsed.changes.length) fail('RENTABILIDAD_NATIVE_CONFIG_CHANGES_INVALID');
  return { config, changes: parsed.changes };
}
function approvedConfig(raw: ImputacionesConfig): ImputacionesConfig {
  const config = configPayload({ config: raw, changes: [] }).config;
  if (config.people.length !== 10 || config.effectiveFrom < '2026-01' || config.effectiveFrom > '2026-10' || config.revenueWeight !== 50 || config.contractsWeight !== 50 || !config.scope.telecomIO || !config.scope.internetDraxton) fail('RENTABILIDAD_NATIVE_APPROVED_CONFIG_REQUIRED');
  return config;
}
function approvedBundle(bundle: DraxtonBillingSupplement): void {
  if (!bundle.enabled || bundle.projects.length !== 1 || bundle.projects[0].costPieces.length !== 0 || bundle.projects[0].costComplete || bundle.projects[0].lineEvidenceStatus !== 'PENDING' || bundle.invoices.some(i => !i.headerAllocation || i.lines)) fail('RENTABILIDAD_NATIVE_APPROVED_BUNDLE_REQUIRED');
  const sum = (field: 'base' | 'vat') => bundle.invoices.reduce((s, i) => s + BigInt(moneyToCents(i[field])), BigInt(0));
  if (sum('base') !== BigInt(3152553) || sum('vat') !== BigInt(622064)) fail('RENTABILIDAD_NATIVE_APPROVED_BUNDLE_REQUIRED');
}
function twoSnapshots(raw: Envelope): Envelope {
  const envelope = validateProductionAnalyticalPayload(json(raw));
  if (envelope.snapshots.length !== 2 || !MONTHS.every(m => envelope.snapshots.some(s => s.month === m)) || envelope.references.length !== 1) fail('RENTABILIDAD_NATIVE_EXACT_SCOPE_REQUIRED');
  return envelope;
}
function semanticHash(month: string, payload: Record<string, unknown>): string {
  const { generatedAt: ignored, runs: ignoredRuns, snapshots: ignoredSnapshots, ...semantic } = payload;
  return sourceHash({ month, kind: 'PROYECCION', semantic });
}
/** Fingerprint includes the explicit config and all native sources (including
 * resolved private costs), but excludes volatile report generation timestamps.
 * It is a hash only: none of these costs is placed in a public manifest/payload.
 */
export function nativeProductionSourceFingerprint(graph: unknown): string {
  function semantic(v: any): any {
    if (Array.isArray(v)) return v.map(semantic);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'generatedAt').map(([k, value]) => [k, semantic(value)]));
    return v;
  }
  return sourceHash(semantic(json(graph)));
}
async function readConfigs(tx: ReadTx): Promise<ConfigRow[]> {
  const available = await tx.$queryRaw<Array<{ available: boolean }>>(Prisma.sql`SELECT to_regclass('public.rentabilidad_versiones_privadas') IS NOT NULL AS available LIMIT 1`);
  if (!available[0]?.available) return [];
  const rows = await tx.$queryRaw<ConfigRow[]>(Prisma.sql`SELECT id,version,source_hash AS "sourceHash",payload,actor_id AS "actorId",created_at AS "createdAt" FROM public.rentabilidad_versiones_privadas WHERE kind=${IMPUTACIONES_PRIVATE_KIND} AND stable_key=${IMPUTACIONES_PRIVATE_KEY} ORDER BY version DESC,id DESC LIMIT 501`);
  if (rows.length > 500) fail('RENTABILIDAD_NATIVE_CONFIG_HISTORY_PENDING');
  for (const row of rows) {
    headSchema.parse({ id: row.id, version: row.version, sourceHash: row.sourceHash });
    if (sourceHash(json(row.payload)) !== row.sourceHash) fail('RENTABILIDAD_NATIVE_CONFIG_HASH_MISMATCH');
    canonicalImputacionesConfig((row.payload as ConfigPayload).config);
  }
  return rows;
}
async function readState(tx: ReadTx) {
  const publication = await readProductionAnalyticalEnvelope(tx), configs = await readConfigs(tx);
  const snapshots = Object.fromEntries(await Promise.all(MONTHS.map(async month => {
    const rows = await tx.$queryRaw<Array<ProductionAnalyticalSnapshot & { createdAt: Date | string }>>(Prisma.sql`SELECT id,month,kind,version,source_hash AS "sourceHash",payload,created_at AS "createdAt" FROM public.rentabilidad_snapshots WHERE month=${month} AND kind='PROYECCION' ORDER BY version DESC,created_at DESC,id DESC LIMIT 1`);
    return [month, rows[0] ? { ...rows[0], createdAt: iso(rows[0].createdAt) } : null];
  }))) as Record<typeof MONTHS[number], ProductionAnalyticalSnapshot | null>;
  const analytical: unknown[] = [];
  for (let offset = 0; offset <= 100000; offset += 500) {
    const rows = await tx.$queryRaw<Array<{ kind: string; key: string; version: number; sourceHash: string }>>(Prisma.sql`SELECT kind,stable_key AS key,version,source_hash AS "sourceHash" FROM (SELECT DISTINCT ON(kind,stable_key) kind,stable_key,version,source_hash FROM public.rentabilidad_versiones WHERE kind IN ('contract','product','tariffRule','costRule','externalCost','cost','reference','exception','decision') ORDER BY kind,stable_key,version DESC) latest ORDER BY kind,stable_key LIMIT 500 OFFSET ${offset}`);
    analytical.push(...rows);
    if (analytical.length > 100000) fail('RENTABILIDAD_SOURCE_COVERAGE_PENDING');
    if (rows.length < 500) break;
  }
  const head = (row: { id: string; version: number; sourceHash: string } | null): Head | null => row ? { id: row.id, version: row.version, sourceHash: row.sourceHash } : null;
  const heads = headsSchema.parse({ publication: publication ? { id: publication.id, version: publication.version, sourceHash: sourceHash({ schema: publication.schema, references: publication.references, snapshots: publication.snapshots, batch: publication.batch }) } : null, config: head(configs[0] ?? null), snapshots: Object.fromEntries(MONTHS.map(m => [m, head(snapshots[m])])), analyticalHash: sourceHash(json(analytical)) });
  return { publication, configs, snapshots, heads };
}
type State = Awaited<ReturnType<typeof readState>>;
function previousConfig(state: State, next: ImputacionesConfig): ConfigPayload | null {
  const versions: ImputacionesVersion[] = state.configs.map(r => ({ id: r.id, version: r.version, actorId: r.actorId, createdAt: iso(r.createdAt), config: canonicalImputacionesConfig((r.payload as ConfigPayload).config), changes: [] }));
  const old = MONTHS.map(m => effectiveImputacionesVersion(versions, m));
  if (old.every(v => !v)) {
    if (versions.length) fail('RENTABILIDAD_NATIVE_PREVIOUS_CONFIG_PENDING');
    return null;
  }
  if (!old[0] || !old[1] || sourceHash(old[0].config) !== sourceHash(old[1].config)) fail('RENTABILIDAD_NATIVE_MULTIPLE_PREVIOUS_CONFIGS_UNSUPPORTED');
  // The current private reader prioritises effectiveFrom. Different effective
  // dates cannot guarantee both publication and exact compensation with one row.
  if (old[0].config.effectiveFrom !== next.effectiveFrom) fail('RENTABILIDAD_NATIVE_ROLLBACK_CONFIG_PRECEDENCE_UNSUPPORTED');
  return configPayload({ config: old[0].config, changes: safeChangeFields((state.configs.find(r => r.id === old[0]!.id)!.payload as ConfigPayload).changes) });
}
async function graphWithBundle(tx: ReadTx, config: ImputacionesConfig, bundle: DraxtonBillingSupplement) {
  const census = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM public.empleados ORDER BY id LIMIT 11`);
  if (census.length !== 10 || new Set(census.map(p => p.id)).size !== 10 || config.people.length !== 10 || config.people.some(p => !census.some(s => s.id === p.employeeId))) fail('IMPUTACIONES_CENSUS_CHANGED');
  const prepared = json(await prepareRentabilidadSourcesFromTransaction(selectOnly(tx), '2026-11', config));
  const fiscal = await tx.$queryRaw<Array<{ id: number; invoiceNumber: string; date: Date | string; base: string; vat: string; total: string; invoiceId: string | number | null; externalId: string | number | null }>>(Prisma.sql`SELECT id,num_factura AS "invoiceNumber",fecha AS date,base::text AS base,importe_iva::text AS vat,total::text AS total,factura_isp_id AS "invoiceId",id_externo AS "externalId" FROM public.facturas_emitidas WHERE num_factura IN (${Prisma.join([...bundle.invoices.map(i => i.invoiceNumber), 'DRAX26/96'])}) ORDER BY num_factura,id LIMIT 30`);
  if (fiscal.length !== 13) fail('RENTABILIDAD_NATIVE_FISCAL_SET_MISMATCH');
  for (const expected of [...bundle.invoices, ...bundle.projects]) {
    const found = fiscal.filter(h => h.invoiceNumber === expected.invoiceNumber);
    if (found.length !== 1 || iso(found[0].date).slice(0, 10) !== expected.date || (['base', 'vat', 'total'] as const).some(k => moneyToCents(found[0][k]) !== moneyToCents(expected[k]))) fail('RENTABILIDAD_NATIVE_FISCAL_HEAD_MISMATCH');
    if ('invoiceId' in expected && ![found[0].invoiceId, found[0].externalId].map(String).includes(expected.invoiceId)) fail('RENTABILIDAD_NATIVE_FISCAL_ID_MISMATCH');
  }
  const identity = (v: string) => /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : v;
  for (const invoice of bundle.invoices) {
    if (!invoice.headerAllocation || invoice.lines) fail('RENTABILIDAD_NATIVE_HEADER_ALLOCATION_REQUIRED');
    const a = invoice.headerAllocation;
    const matches = prepared.inputs.contracts.filter((c: any) => String(c.contractCode ?? c.codigoContratoIsp ?? '') === a.contractCode);
    if (matches.length !== 1 || identity(String(matches[0].clientCode ?? matches[0].codigoCliente ?? matches[0].clienteId ?? '')) !== identity(a.clientCode)) fail('RENTABILIDAD_NATIVE_CONTRACT_MAPPING_MISMATCH');
  }
  prepared.inputs.references = [...(prepared.inputs.references ?? []).filter((r: any) => r.key !== DRAXTON_BILLING_KEY), bundle];
  return { prepared, fingerprint: nativeProductionSourceFingerprint({ ...prepared, fiscal: json(fiscal), approvedConfig: config }) };
}
function capturePrevious(state: State, originalReferences: unknown[], bundle: DraxtonBillingSupplement): Envelope {
  const snapshots = MONTHS.map(m => state.publication?.snapshots.find(s => s.month === m) ?? state.snapshots[m]);
  if (snapshots.some(s => !s)) fail('RENTABILIDAD_NATIVE_PREVIOUS_SNAPSHOTS_REQUIRED');
  const previousReferences = originalReferences.filter((r: any) => r?.key === DRAXTON_BILLING_KEY);
  if (previousReferences.length > 1) fail('RENTABILIDAD_NATIVE_PREVIOUS_REFERENCE_AMBIGUOUS');
  // Explicit disabled overlay prevents the source reader falling back to an
  // older staging/legacy reference after rollback when none existed before.
  return twoSnapshots({ schema: PRODUCTION_ANALYTICAL_SCHEMA, references: previousReferences.length ? previousReferences.map(validateDraxtonBillingSupplement) : [{ ...bundle, enabled: false }], snapshots: snapshots as ProductionAnalyticalSnapshot[], batch: { key: BATCH_KEY, operation: 'PREVIOUS_CAPTURE', referencesPolicy: previousReferences.length ? 'EXACT_PREVIOUS' : 'EXPLICIT_DISABLED' } });
}
function seal(operation: 'PUBLISH' | 'ROLLBACK', state: State, fingerprint: string, config: ConfigPayload, payload: Envelope, previous: Envelope, previousCfg: ConfigPayload | null, restores: string | null = null, policy: NativeProductionPublicationManifest['rollbackConfigPolicy'] = null): PreparedNativeProductionPublication {
  const manifest = manifestSchema.parse({ schema: NATIVE_PRODUCTION_MANIFEST_SCHEMA, scope: NATIVE_PRODUCTION_PUBLICATION_SCOPE, actorId: 3, target: TARGET, operation, months: [...MONTHS], expectedHeads: state.heads, sourceFingerprint: fingerprint, configPayloadHash: sourceHash(config), publicPayloadHash: sourceHash(payload), previousPayloadHash: sourceHash(previous), previousConfigPayloadHash: previousCfg ? sourceHash(previousCfg) : null, restoresManifestHash: restores, rollbackConfigPolicy: policy });
  assertPublicAnalyticalPayload(manifest);
  return validatePreparedNativeProductionPublication({ manifest, manifestHash: sourceHash(manifest), configPayload: config, payload, previousPayload: previous, previousConfigPayload: previousCfg });
}
/** Validates all sealed private/public commitments. An approval is independently
 * supplied by the caller, never inferred from the package's own manifestHash. */
export function validatePreparedNativeProductionPublication(raw: PreparedNativeProductionPublication): PreparedNativeProductionPublication {
  const shape = z.object({ manifest: manifestSchema, manifestHash: hashSchema, configPayload: z.unknown(), payload: z.unknown(), previousPayload: z.unknown(), previousConfigPayload: z.unknown().nullable() }).strict().parse(raw);
  const manifest = shape.manifest, cfg = configPayload(shape.configPayload), payload = twoSnapshots(shape.payload as Envelope), previous = twoSnapshots(shape.previousPayload as Envelope), oldCfg = shape.previousConfigPayload === null ? null : configPayload(shape.previousConfigPayload);
  assertPublicAnalyticalPayload(manifest);
  if (shape.manifestHash !== sourceHash(manifest) || manifest.configPayloadHash !== sourceHash(cfg) || manifest.publicPayloadHash !== sourceHash(payload) || manifest.previousPayloadHash !== sourceHash(previous) || manifest.previousConfigPayloadHash !== (oldCfg ? sourceHash(oldCfg) : null)) fail('RENTABILIDAD_NATIVE_MANIFEST_HASH_MISMATCH');
  if (payload.batch.key !== BATCH_KEY || payload.batch.operation !== manifest.operation || payload.batch.configVersion !== (manifest.expectedHeads.config?.version ?? 0) + 1 || payload.batch.configPayloadHash !== manifest.configPayloadHash) fail('RENTABILIDAD_NATIVE_BATCH_MISMATCH');
  if (manifest.operation === 'PUBLISH') {
    approvedConfig(cfg.config);
    approvedBundle(payload.references[0]);
    if (!payload.references[0].enabled || manifest.restoresManifestHash !== null || manifest.rollbackConfigPolicy !== null) fail('RENTABILIDAD_NATIVE_EXACT_SCOPE_REQUIRED');
    if (oldCfg && oldCfg.config.effectiveFrom !== cfg.config.effectiveFrom) fail('RENTABILIDAD_NATIVE_ROLLBACK_CONFIG_PRECEDENCE_UNSUPPORTED');
  } else {
    const policy = oldCfg ? 'RESTORE_PREVIOUS' : 'NEUTRAL_APPROVED_WHEN_PREVIOUS_NONE';
    if (!manifest.restoresManifestHash || manifest.rollbackConfigPolicy !== policy || payload.batch.restoresManifestHash !== manifest.restoresManifestHash || payload.batch.configPolicy !== policy || sourceHash(payload.snapshots) !== sourceHash(previous.snapshots) || sourceHash(payload.references) !== sourceHash(previous.references) || (oldCfg && sourceHash(cfg.config) !== sourceHash(oldCfg.config))) fail('RENTABILIDAD_NATIVE_ROLLBACK_EXACT_PREVIOUS_REQUIRED');
    if (!oldCfg) approvedConfig(cfg.config);
  }
  return json({ manifest, manifestHash: shape.manifestHash, configPayload: cfg, payload, previousPayload: previous, previousConfigPayload: oldCfg });
}
function approve(raw: PreparedNativeProductionPublication, approval: NativePublicationApproval): PreparedNativeProductionPublication {
  const prepared = validatePreparedNativeProductionPublication(raw), approved = approvalSchema.parse(approval);
  if (approved.manifestHash !== prepared.manifestHash) fail('RENTABILIDAD_NATIVE_APPROVAL_REQUIRED', 403);
  return prepared;
}

export async function prepareNativeProductionPublicationFromTransaction(tx: ReadTx, principal: NativePublicationPrincipal, config: ImputacionesConfig, bundleProduction: DraxtonBillingSupplement, env: Env = process.env): Promise<PreparedNativeProductionPublication> {
  await assertContext(tx, principal, false, env);
  const cfg = approvedConfig(config), bundle = validateDraxtonBillingSupplement(bundleProduction);
  approvedBundle(bundle);
  const state = await readState(selectOnly(tx));
  // Retain the original reference overlay before installing the approved bundle.
  const native = json(await prepareRentabilidadSourcesFromTransaction(selectOnly(tx), '2026-11', cfg));
  const previous = capturePrevious(state, native.inputs.references ?? [], bundle), previousCfg = previousConfig(state, cfg);
  const { prepared, fingerprint } = await graphWithBundle(tx, cfg, bundle);
  const privatePayload = configPayload({ config: cfg, changes: imputacionesChanges(previousCfg?.config ?? null, cfg) });
  const now = new Date().toISOString();
  const snapshots = MONTHS.map(month => {
    const payload = json(calculateReport(prepared.inputs, month, 'real', prepared.extra));
    assertPublicAnalyticalPayload(payload);
    const again = json(calculateReport(prepared.inputs, month, 'real', prepared.extra));
    if (semanticHash(month, payload) !== semanticHash(month, again)) fail('RENTABILIDAD_NATIVE_ENGINE_NONDETERMINISTIC');
    return { id: randomUUID(), month, kind: 'PROYECCION' as const, version: Math.max(state.snapshots[month]?.version ?? 0, state.publication?.snapshots.find(s => s.month === month)?.version ?? 0) + 1, sourceHash: semanticHash(month, payload), payload, createdAt: now };
  });
  const payload = twoSnapshots({ schema: PRODUCTION_ANALYTICAL_SCHEMA, references: [bundle], snapshots, batch: { key: BATCH_KEY, operation: 'PUBLISH', nativeEngine: true, source: 'PRODUCTION_READONLY', noOperationalWrites: true, configVersion: (state.heads.config?.version ?? 0) + 1, configPayloadHash: sourceHash(privatePayload) } });
  return seal('PUBLISH', state, fingerprint, privatePayload, payload, previous, previousCfg);
}
export async function prepareNativeProductionPublication(db: NativePublicationDatabase, principal: NativePublicationPrincipal, config: ImputacionesConfig, bundleProduction: DraxtonBillingSupplement, env: Env = process.env): Promise<PreparedNativeProductionPublication> {
  principalSchema.parse(principal); assertNativeProductionPublicationEnvironment(env);
  return db.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    return prepareNativeProductionPublicationFromTransaction(tx, principal, config, bundleProduction, env);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 90000, maxWait: 15000 });
}

/** Compensation restores exact public previous snapshots/reference overlay.
 * When no config existed, retaining the same approved config is a deliberately
 * neutral NEW version: append-only cannot restore absence/GET-pending. This is
 * explicit in the hash-approved rollback manifest and receipt, never hidden.
 */
export async function prepareNativeProductionRollbackFromTransaction(tx: ReadTx, original: PreparedNativeProductionPublication, originalApproval: NativePublicationApproval, principal: NativePublicationPrincipal, env: Env = process.env): Promise<PreparedNativeProductionPublication> {
  const prior = approve(original, originalApproval);
  if (prior.manifest.operation !== 'PUBLISH') fail('RENTABILIDAD_NATIVE_ROLLBACK_PUBLICATION_REQUIRED');
  await assertContext(tx, principal, false, env);
  const state = await readState(selectOnly(tx));
  if (state.publication?.manifestHash !== prior.manifestHash || state.heads.publication?.sourceHash !== prior.manifest.publicPayloadHash || state.heads.config?.sourceHash !== prior.manifest.configPayloadHash) fail('RENTABILIDAD_NATIVE_HEAD_CHANGED');
  const config = prior.previousConfigPayload?.config ?? prior.configPayload.config;
  const policy = prior.previousConfigPayload ? 'RESTORE_PREVIOUS' : 'NEUTRAL_APPROVED_WHEN_PREVIOUS_NONE';
  const privatePayload = configPayload({ config, changes: imputacionesChanges(prior.configPayload.config, config) });
  const { fingerprint } = await graphWithBundle(tx, config, prior.previousPayload.references[0]);
  const payload = twoSnapshots({ ...prior.previousPayload, batch: { key: BATCH_KEY, operation: 'ROLLBACK', nativeEngine: true, source: 'PRODUCTION_READONLY', noOperationalWrites: true, restoresManifestHash: prior.manifestHash, configPolicy: policy, configVersion: (state.heads.config?.version ?? 0) + 1, configPayloadHash: sourceHash(privatePayload), ...(prior.previousConfigPayload ? {} : { configNote: 'No previous config: exact approved config retained in a new neutral version; absence cannot be restored append-only.' }) } });
  return seal('ROLLBACK', state, fingerprint, privatePayload, payload, prior.previousPayload, prior.previousConfigPayload, prior.manifestHash, policy);
}
export async function prepareNativeProductionRollback(db: NativePublicationDatabase, original: PreparedNativeProductionPublication, originalApproval: NativePublicationApproval, principal: NativePublicationPrincipal, env: Env = process.env): Promise<PreparedNativeProductionPublication> {
  principalSchema.parse(principal); assertNativeProductionPublicationEnvironment(env);
  return db.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    return prepareNativeProductionRollbackFromTransaction(tx, original, originalApproval, principal, env);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 90000, maxWait: 15000 });
}
async function schemaReady(tx: ReadTx) {
  const rows = await tx.$queryRaw<Array<{ available: boolean }>>(Prisma.sql`SELECT to_regclass('public.rentabilidad_publicaciones_analiticas') IS NOT NULL AND to_regclass('public.rentabilidad_versiones_privadas') IS NOT NULL AS available LIMIT 1`);
  if (rows.length !== 1 || !rows[0].available) fail('RENTABILIDAD_NATIVE_ADDITIVE_SCHEMA_PENDING');
}
async function replay(tx: ReadTx, prepared: PreparedNativeProductionPublication): Promise<NativeProductionPublicationReceipt | null> {
  const rows = await tx.$queryRaw<Array<{ id: string; version: number; payload: unknown; actorId: number }>>(Prisma.sql`SELECT id,version,payload,actor_id AS "actorId" FROM public.rentabilidad_publicaciones_analiticas WHERE manifest_hash=${prepared.manifestHash} ORDER BY version DESC,id DESC LIMIT 2`);
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.actorId !== 3 || sourceHash(twoSnapshots(row.payload as Envelope)) !== prepared.manifest.publicPayloadHash || row.version !== (prepared.manifest.expectedHeads.publication?.version ?? 0) + 1) fail('RENTABILIDAD_NATIVE_REPLAY_CONFLICT');
  const cfg = await tx.$queryRaw<Array<Head & { payload: unknown; actorId: number }>>(Prisma.sql`SELECT id,version,source_hash AS "sourceHash",payload,actor_id AS "actorId" FROM public.rentabilidad_versiones_privadas WHERE kind=${IMPUTACIONES_PRIVATE_KIND} AND stable_key=${IMPUTACIONES_PRIVATE_KEY} AND version=${Number(prepared.payload.batch.configVersion)} LIMIT 2`);
  if (cfg.length !== 1 || cfg[0].actorId !== 3 || cfg[0].sourceHash !== prepared.manifest.configPayloadHash || sourceHash(configPayload(cfg[0].payload)) !== prepared.manifest.configPayloadHash) fail('RENTABILIDAD_NATIVE_REPLAY_CONFLICT');
  return { scope: NATIVE_PRODUCTION_PUBLICATION_SCOPE, operation: prepared.manifest.operation, manifestHash: prepared.manifestHash, publication: { id: z.string().uuid().parse(row.id), version: row.version }, config: { id: cfg[0].id, version: cfg[0].version, sourceHash: cfg[0].sourceHash }, writes: 0, replayed: true };
}
export async function applyNativeProductionPublicationFromTransaction(tx: NativePublicationTx, raw: PreparedNativeProductionPublication, approval: NativePublicationApproval, principal: NativePublicationPrincipal, env: Env = process.env): Promise<NativeProductionPublicationReceipt> {
  // Copy and validate before await: mutation of the caller's private artifact must
  // not change what is inserted after the independently approved commitment.
  const prepared = approve(raw, approval);
  await assertContext(tx, principal, true, env);
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'rentabilidad:writer:v1'},0))::text AS locked LIMIT 1`);
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${'rentabilidad:publicacion:20261203'}))::text AS locked LIMIT 1`);
  await schemaReady(tx);
  const receipt = await replay(tx, prepared);
  if (receipt) return receipt;
  const state = await readState(selectOnly(tx));
  if (sourceHash(state.heads) !== sourceHash(prepared.manifest.expectedHeads)) fail('RENTABILIDAD_NATIVE_HEAD_CHANGED');
  const { prepared: graph, fingerprint } = await graphWithBundle(tx, prepared.configPayload.config, prepared.payload.references[0]);
  if (fingerprint !== prepared.manifest.sourceFingerprint) fail('RENTABILIDAD_NATIVE_SOURCE_CHANGED');
  if (prepared.manifest.operation === 'PUBLISH') for (const snapshot of prepared.payload.snapshots) {
    const report = json(calculateReport(graph.inputs, snapshot.month, 'real', graph.extra));
    assertPublicAnalyticalPayload(report);
    if (semanticHash(snapshot.month, report) !== snapshot.sourceHash) fail('RENTABILIDAD_NATIVE_RECALCULATION_CHANGED');
  }
  if (prepared.manifest.operation === 'ROLLBACK' && state.publication?.manifestHash !== prepared.manifest.restoresManifestHash) fail('RENTABILIDAD_NATIVE_HEAD_CHANGED');
  // Recheck actor, environment/global lock and ACL immediately before both inserts.
  await assertContext(tx, principal, true, env);
  const cfgId = randomUUID(), publicationId = randomUUID(), version = (state.heads.publication?.version ?? 0) + 1, cfgVersion = (state.heads.config?.version ?? 0) + 1;
  const cfgInserted = await tx.$executeRaw(Prisma.sql`INSERT INTO public.rentabilidad_versiones_privadas (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES (${cfgId},${IMPUTACIONES_PRIVATE_KIND},${IMPUTACIONES_PRIVATE_KEY},${cfgVersion},${prepared.manifest.configPayloadHash},${JSON.stringify(prepared.configPayload)}::jsonb,${3})`);
  if (cfgInserted !== 1) fail('RENTABILIDAD_NATIVE_INSERT_FAILED');
  const published = await tx.$executeRaw(Prisma.sql`INSERT INTO public.rentabilidad_publicaciones_analiticas (id,version,manifest_hash,payload,actor_id) VALUES (${publicationId}::uuid,${version},${prepared.manifestHash},${JSON.stringify(prepared.payload)}::jsonb,${3})`);
  if (published !== 1) fail('RENTABILIDAD_NATIVE_INSERT_FAILED');
  return { scope: NATIVE_PRODUCTION_PUBLICATION_SCOPE, operation: prepared.manifest.operation, manifestHash: prepared.manifestHash, publication: { id: publicationId, version }, config: { id: cfgId, version: cfgVersion, sourceHash: prepared.manifest.configPayloadHash }, writes: 2, replayed: false };
}
export async function applyNativeProductionPublication(db: NativePublicationDatabase, prepared: PreparedNativeProductionPublication, approval: NativePublicationApproval, principal: NativePublicationPrincipal, env: Env = process.env): Promise<NativeProductionPublicationReceipt> {
  approve(prepared, approval); principalSchema.parse(principal); assertNativeProductionPublicationEnvironment(env, true, principal.globalReadOnly);
  try {
    return await db.$transaction(tx => applyNativeProductionPublicationFromTransaction(tx, prepared, approval, principal, env), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 90000, maxWait: 15000 });
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    if ((error as { code?: string })?.code === 'P2034') fail('RENTABILIDAD_NATIVE_HEAD_CHANGED');
    // No raw SQL error, private payload, actor labels or credential in receipts.
    fail('RENTABILIDAD_NATIVE_PUBLICATION_UNAVAILABLE', 503);
  }
}
