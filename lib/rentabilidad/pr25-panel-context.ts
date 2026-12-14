import { z } from 'zod';
import { PROVIDERS, targetSchema, type ReconciliationLine } from './reconciliation-types';
import { RentabilidadError, sourceHash } from './types';
import type { BilledInvoiceIncomeInput } from './billed-line-income';
import type { ContractIncomeCoverage } from './billed-contract-coverage';

export const PR25_PANEL_CONTEXT_SCHEMA = 'PR25_PANEL_CONTEXT_V1' as const;
const text = z.string().min(1).max(240), hash = z.string().regex(/^[a-f0-9]{64}$/), money = z.string().regex(/^-?\d{1,16}$/);
const pinSchema = z.object({ key: text, sourceHash: hash, sourceVersion: text, amountCents: money.nullable() }).strict();
const coverageSchema = z.array(z.object({ contractCode: text, complete: z.boolean(), expectedReferenceKeys: z.array(hash).max(5000), coveredReferenceKeys: z.array(hash).max(5000) }).strict()).max(5000);
const groupSchema = z.object({ key: text, name: text, clientCodes: z.array(text).min(1).max(50) }).strict();
const lineSchema = z.object({
  key: text, provider: z.enum(PROVIDERS), amountCents: money.nullable(), invoiceDate: z.string().regex(/^20\d{2}-\d{2}(?:-\d{2})?$/), month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  invoice: z.object({ table: z.enum(['facturas_recibidas', 'manual_google', 'test_context']), id: text, number: text.nullable(), detailOrigin: z.enum(['native', 'ocr', 'header', 'manual']), index: z.number().int().nonnegative().nullable() }).strict(),
  description: z.string().min(1).max(4000), reference: text.nullable(), domain: text.nullable(), state: z.enum(['REAL', 'ESTIMADO', 'PENDIENTE']), nativeState: text,
  reasons: z.array(text).max(30), sourceHash: hash, sourceVersion: text, assignable: z.boolean(),
  signature: z.object({ provider: z.enum(PROVIDERS), reference: text.nullable(), domain: text.nullable() }).strict().nullable(),
  assignment: z.object({ lineKey: text, sourceHash: hash, sourceVersion: text, amountCents: money, target: targetSchema, origin: z.enum(['manual', 'rule']), version: z.literal(0), hash: z.null() }).strict().nullable(),
  testContext: z.object({ schema: z.literal(PR25_PANEL_CONTEXT_SCHEMA), declaredBy: text, authorizedAt: text, sourceLineKeys: z.array(text).max(100) }).strict(),
}).strict();
export interface Pr25IncomeCensus {
  month: string; complete: boolean; sourceHash: string;
  matchingPolicy?: 'SAFE_ONLY_V2';
  contractCoverage?: readonly ContractIncomeCoverage[];
  invoices: Array<BilledInvoiceIncomeInput & { clientCode?: string; number?: string }>;
}
export interface Pr25PanelContext {
  schema: typeof PR25_PANEL_CONTEXT_SCHEMA; year: string; authorizedAt: string; declaredBy: string; executor: string;
  sourceManifest: Array<{ key: string; sourceHash: string; sourceVersion: string; amountCents: string | null }>;
  groups: Array<{ key: string; name: string; clientCodes: string[] }>;
  lines: ReconciliationLine[]; income: Pr25IncomeCensus | null;
}
export function validatePr25PanelContext(value: unknown): Pr25PanelContext {
  const v = z.object({ schema: z.literal(PR25_PANEL_CONTEXT_SCHEMA), year: z.string().regex(/^20\d{2}$/), authorizedAt: text, declaredBy: text, executor: text,
    sourceManifest: z.array(pinSchema).max(500), groups: z.array(groupSchema).max(30), lines: z.array(lineSchema).max(500), income: z.unknown().nullable(),
  }).strict().parse(value);
  if (new Set(v.lines.map(l => l.key)).size !== v.lines.length || new Set(v.groups.map(g => g.key)).size !== v.groups.length) throw new RentabilidadError('PR25_CONTEXT_DUPLICATE', 409);
  const members = v.groups.flatMap(g => g.clientCodes);
  if (new Set(members).size !== members.length) throw new RentabilidadError('PR25_CONTEXT_GROUP_OVERLAP', 409);
  for (const l of v.lines) {
    if (!l.month.startsWith(v.year + '-') || l.invoiceDate.slice(0, 7) !== l.month || l.testContext.declaredBy !== v.declaredBy || l.testContext.authorizedAt !== v.authorizedAt) throw new RentabilidadError('PR25_CONTEXT_SOURCE_INVALID', 409);
    if (l.assignment && (l.assignment.lineKey !== l.key || l.assignment.sourceHash !== l.sourceHash || l.assignment.sourceVersion !== l.sourceVersion || l.assignment.amountCents !== l.amountCents)) throw new RentabilidadError('PR25_CONTEXT_ASSIGNMENT_INVALID', 409);
  }
  if (v.income != null) {
    const i = v.income as Pr25IncomeCensus;
    if (!i || typeof i !== 'object' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(i.month) || !i.month.startsWith(v.year + '-') || typeof i.complete !== 'boolean' || !/^[a-f0-9]{64}$/.test(i.sourceHash) || !Array.isArray(i.invoices) || i.invoices.length > 1000 || Buffer.byteLength(JSON.stringify(i)) > 5_000_000) throw new RentabilidadError('PR25_CONTEXT_CENSUS_INVALID', 409);
    if (i.contractCoverage !== undefined && !coverageSchema.safeParse(i.contractCoverage).success) throw new RentabilidadError('PR25_CONTEXT_COVERAGE_INVALID', 409);
  }
  return v as unknown as Pr25PanelContext;
}
/** The caller has already passed the live SUPER_ADMIN gate. Every read still verifies
 * exact staging identity and READ ONLY. No actor/session is manufactured by a fixture. */
export async function readPr25PanelContext(query: (sql: string, args?: unknown[]) => Promise<any[]>, year: string, options?: { writerActorId: number }): Promise<Pr25PanelContext | null> {
  if (!/^20\d{2}$/.test(year)) throw new RentabilidadError('PR25_CONTEXT_YEAR_INVALID', 409);
  const id = await query("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro LIMIT 1");
  if (id.length !== 1 || id[0].db !== 'io_staging_finanzas' || id[0].usr !== 'io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  if (id[0].ro !== 'on') {
    if (id[0].ro !== 'off' || !options || !Number.isSafeInteger(options.writerActorId) || options.writerActorId <= 0) throw new RentabilidadError('PR25_CONTEXT_READ_ONLY_REQUIRED', 403);
    const actor = await query("SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1", [options.writerActorId]);
    if (actor.length !== 1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  }
  const table = await query("SELECT to_regclass('public.rentabilidad_pr25_panel_context') IS NOT NULL AS available LIMIT 1");
  if (!table[0]?.available) return null;
  const rows = await query('SELECT payload,source_hash AS hash FROM public.rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1', [year]);
  if (!rows.length) return null;
  if (rows.length !== 1 || sourceHash(rows[0].payload) !== rows[0].hash) throw new RentabilidadError('PR25_CONTEXT_HASH_CONFLICT', 409);
  const context = validatePr25PanelContext(rows[0].payload);
  if (context.year !== year) throw new RentabilidadError('PR25_CONTEXT_YEAR_INVALID', 409);
  return context;
}
/** An authorized test source may replace only the exact pinned native detail. If a
 * native document changes, no partial fixture is silently accepted. */
export function mergePr25PanelLines(native: ReconciliationLine[], context: Pr25PanelContext | null, provider: ReconciliationLine['provider']): ReconciliationLine[] {
  if (!context) return native;
  const own = context.lines.filter(l => l.provider === provider);
  if (!own.length) return native;
  const keys = new Set(own.flatMap(l => l.testContext?.sourceLineKeys ?? []));
  for (const key of keys) {
    const pin = context.sourceManifest.find(p => p.key === key), line = native.find(l => l.key === key);
    if (!pin || !line || pin.sourceHash !== line.sourceHash || pin.sourceVersion !== line.sourceVersion || pin.amountCents !== line.amountCents) throw new RentabilidadError('PR25_CONTEXT_NATIVE_SOURCE_CHANGED', 409);
  }
  const googleOverlap = provider === 'GOOGLE_WORKSPACE' && native.some(n => own.some(l => n.invoice.number && n.invoice.number === l.invoice.number));
  if (googleOverlap) throw new RentabilidadError('PR25_CONTEXT_GOOGLE_OVERLAP_REVIEW', 409);
  return [...native.filter(l => !keys.has(l.key)), ...own];
}
/** Production evidence is income-only; fixture/group/assignment roots are forbidden. */
export function validateProductionPr25PanelContext(value: unknown): Pr25PanelContext {
  const v = validatePr25PanelContext(value);
  if (v.sourceManifest.length || v.lines.length || v.groups.length) throw new RentabilidadError('PR25_PRODUCTION_CONTEXT_INCOME_ONLY_REQUIRED', 409);
  if (v.income !== null) {
    const i = v.income;
    if (i.matchingPolicy !== 'SAFE_ONLY_V2' || !Array.isArray(i.contractCoverage)
      || !coverageSchema.safeParse(i.contractCoverage).success) throw new RentabilidadError('PR25_PRODUCTION_CONTEXT_COVERAGE_REQUIRED', 409);
    if (new Set(i.contractCoverage.map(c => c.contractCode)).size !== i.contractCoverage.length) throw new RentabilidadError('PR25_CONTEXT_DUPLICATE', 409);
    const references = new Map<string, string>();
    for (const c of i.contractCoverage) {
      for (const keys of [c.expectedReferenceKeys, c.coveredReferenceKeys]) if (new Set(keys).size !== keys.length) throw new RentabilidadError('PR25_CONTEXT_COVERAGE_INVALID', 409);
      for (const key of c.expectedReferenceKeys) {
        if (references.has(key) && references.get(key) !== c.contractCode) throw new RentabilidadError('PR25_CONTEXT_COVERAGE_INVALID', 409);
        references.set(key, c.contractCode);
      }
      // Incomplete census stays blocking evidence; never upgraded to complete.
      if (c.complete && (!c.expectedReferenceKeys.length || c.expectedReferenceKeys.length !== c.coveredReferenceKeys.length
        || c.expectedReferenceKeys.some(k => !c.coveredReferenceKeys.includes(k)))) throw new RentabilidadError('PR25_CONTEXT_COVERAGE_INVALID', 409);
    }
    for (const invoice of i.invoices) {
      if (typeof invoice.invoiceId !== 'string' || !invoice.invoiceId || invoice.lines !== null && !Array.isArray(invoice.lines)
        || typeof invoice.clientCode !== 'string' || !invoice.clientCode.trim()) throw new RentabilidadError('PR25_CONTEXT_CENSUS_INVALID', 409);
      for (const line of invoice.lines ?? []) {
        if (line.invoiceId !== invoice.invoiceId || typeof line.lineId !== 'string' || !line.lineId
          || line.invoiceDate != null && line.invoiceDate.slice(0, 7) !== i.month
          || line.contractReferenceKeys !== undefined && !z.array(hash).max(5000).safeParse(line.contractReferenceKeys).success
          || [line.quantity, line.unitPrice, line.explicitNet, line.discountAmount, line.discountPercent].some(n => n != null && typeof n !== 'string')) throw new RentabilidadError('PR25_CONTEXT_CENSUS_INVALID', 409);
      }
    }
  }
  return v;
}
export async function readProductionPr25PanelContext(query: (sql: string, args?: unknown[]) => Promise<any[]>, year: string, options?: { writerActorId: number }): Promise<Pr25PanelContext | null> {
  if (!/^20\d{2}$/.test(year)) throw new RentabilidadError('PR25_CONTEXT_YEAR_INVALID', 409);
  const id = await query("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  const write = options !== undefined;
  if (id.length !== 1 || id[0].db !== 'railway' || id[0].usr !== 'postgres' || id[0].ro !== (write ? 'off' : 'on')
    || id[0].isolation !== (write ? 'read committed' : 'repeatable read') || id[0].replication !== 'origin'
    || write && options.writerActorId !== 3) throw new RentabilidadError('PR25_PRODUCTION_CONTEXT_IDENTITY_REQUIRED', 403);
  if (write) {
    const actors = await query("SELECT id FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE");
    if (actors.length !== 1 || actors[0].id !== 3) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
  }
  const rows = await query('SELECT payload,source_hash AS hash FROM public.rentabilidad_pr25_panel_context WHERE year=$1 ORDER BY version DESC LIMIT 1', [year]);
  if (!rows.length) return null;
  if (rows.length !== 1 || sourceHash(rows[0].payload) !== rows[0].hash) throw new RentabilidadError('PR25_CONTEXT_HASH_CONFLICT', 409);
  const context = validateProductionPr25PanelContext(rows[0].payload);
  if (context.year !== year) throw new RentabilidadError('PR25_CONTEXT_YEAR_INVALID', 409);
  return context;
}
