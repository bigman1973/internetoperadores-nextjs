import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import * as crypto from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import type { AnnulmentDependencies, AnnulmentRow, AnnulmentStore } from '../lib/rentabilidad/invoice-annulment-store';
import type { ReconciliationLine, ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';
import type { InvoiceMatrixResponse } from '../lib/rentabilidad/invoice-types';

/** SYNTHETIC_OFFLINE_ONLY. Only this test file is changed. No native imports at
 * runtime, real DB, network, Graph, users/sessions, environment changes or builds.
 * Run: PATH=/home/ubuntu/.nvm/versions/node/v22.23.4/bin:$PATH node --import tsx --test scripts/test-rentabilidad-invoice-annulment-financial.ts
 * Fixtures model a completed replacement reception; reserve/checkpoint/finalize
 * execute the actual store, and its SQL mutations feed fresh native readers.
 * This is not PostgreSQL, trigger, publication or Graph certification. */
type Row = Record<string, unknown>;
type Query = (sql: string, args?: unknown[]) => Promise<Row[]>;
type State = 'VALIDADA' | 'PENDIENTE_REVISION' | 'RECHAZADA';
interface Document extends Row {
  id: string; provider: string; number: string; date: string; base: string;
  state: State; quality: string; nature: string; sourceVersion: string;
  hasPdf: boolean; copyOfId: null; identityConflict: false; externalDuplicate: false;
  lineasDetalle: string; datosOcrRaw: string; storagePath: string; webUrl: string;
}
interface Product extends Row {
  product: string; income: number; rawIncome: number; cost: number; rawCost: number;
  estimatedCost: number; rawEstimatedCost: number; knownCost: number; sources: Source[];
}
interface Source extends Row { source: string; provider: string; amount: number; status: string; sourceId?: string }
interface Report extends Row { period: string; mode: string; products: Product[]; monthly: Array<{ month: string; products: Product[] }> }
interface NativeExports extends Row {
  createInvoiceAnnulmentStore?: (deps: AnnulmentDependencies) => AnnulmentStore;
  readHumanInvoiceMaterial?: (query: Query, year: string) => Promise<Row[]>;
  validatedHumanMaterialInvoices?: (rows: Document[]) => Row[];
  projectHumanInvoiceMaterial?: (report: Report, invoices: Row[]) => Report;
  reconciliationInvoiceLines?: (invoice: Document, provider: 'CLOUD_101') => ReconciliationLine[];
  buildReconciliationResponse?: (query: { provider: 'CLOUD_101'; year: string }, lines: ReconciliationLine[], contracts: [], history: [], available: boolean) => ReconciliationResponse;
  projectReconciliationReport?: (report: Report, responses: ReconciliationResponse[]) => Report;
  getInvoiceMatrix?: (year: number, actorId: number) => Promise<InvoiceMatrixResponse>;
  validatedDacastInvoiceBinding?: (evidence: { original: Document; candidates: Document[] }) => Row | null;
  invoiceFieldsSchema?: z.ZodType<unknown>;
}
const root = resolve(__dirname, '..');
const receiptId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const newId = '33333333-3333-4333-8333-333333333333';
const oldId = '44444444-4444-4444-8444-444444444444';
const legacyId = 'f1f5324b-5624-469c-8b44-bcc6567766a1';
const month = '2026-11';
const actorId = 7;
const str = (value: unknown): string => z.string().parse(value);
const nullable = (value: unknown): string | null => z.string().nullable().parse(value);
const num = (value: unknown): number => z.number().parse(value);
const clone = <T>(value: T): T => structuredClone(value);
const forbidden = (): never => { throw Error('FORBIDDEN_NATIVE_IO'); };
const permissions = {
  assertInvoiceRuntime: forbidden, assertInvoiceProviderAuthority: forbidden,
  assertInvoiceIdentity: forbidden, invoiceLiveAccess: forbidden,
};
const allowedPure = new Set([
  'lib/rentabilidad/invoice-types.ts', 'lib/rentabilidad/invoice-helpers.ts',
  'lib/rentabilidad/types.ts', 'lib/rentabilidad/engine.ts',
  'lib/rentabilidad/invoice-monthly-cost-adapter.ts', 'lib/rentabilidad/monthly-cost-rules.ts',
  'lib/rentabilidad/devengo-servicios.ts', 'lib/rentabilidad/zoom-devengo.ts',
  'lib/rentabilidad/red-componentes.ts', 'lib/rentabilidad/reconciliation.ts',
  'lib/rentabilidad/reconciliation-types.ts', 'lib/rentabilidad/reconciliation-destinations.ts',
  'lib/rentabilidad/invoice-financial-material.ts', 'lib/rentabilidad/reconciliation-report.ts',
  'lib/rentabilidad/structure-report.ts', 'lib/rentabilidad/annual-services-projection.ts',
  'lib/rentabilidad/billed-income-projection.ts', 'lib/rentabilidad/billed-line-income.ts',
]);
const modules = new Map<string, NativeExports>();
const rejectedImports: string[] = [];
function load(file: string, overrides: Readonly<Record<string, unknown>> = {}): NativeExports {
  const module: { exports: NativeExports } = { exports: {} };
  const code = ts.transpileModule(readFileSync(resolve(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const requireClosed = (id: string): unknown => {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    if (id === 'node:crypto') return crypto;
    if (id === 'zod') return { z };
    const target = resolve(root, dirname(file), `${id}.ts`).slice(root.length + 1);
    if (id.startsWith('.') && allowedPure.has(target)) {
      const cached = modules.get(target);
      if (cached) return cached;
      const result = load(target); modules.set(target, result); return result;
    }
    rejectedImports.push(id); throw Error(`FORBIDDEN_IMPORT:${id}`);
  };
  vm.compileFunction(code, ['module', 'exports', 'require', 'process', 'Buffer', 'URL', 'structuredClone'], { filename: file })(
    module, module.exports, requireClosed, Object.freeze({ env: Object.freeze({}) }), Buffer, URL, structuredClone,
  );
  return module.exports;
}
const material = load('lib/rentabilidad/invoice-financial-material.ts');
const reconciliation = load('lib/rentabilidad/reconciliation.ts');
const projection = load('lib/rentabilidad/reconciliation-report.ts');
const annual = load('lib/rentabilidad/annual-services-projection.ts');
const helpers = load('lib/rentabilidad/invoice-helpers.ts');
const annulment = load('lib/rentabilidad/invoice-annulment-store.ts', { './invoice-permissions': permissions });

function validateSql(sql: string, args: unknown[], readOnly: boolean): string {
  const text = sql.trim().replace(/\s+/g, ' ');
  assert.doesNotMatch(text, /;|--|\/\*|\b(?:DELETE|TRUNCATE|CREATE|ALTER|DROP|COPY|CALL|GRANT|REVOKE)\b/i);
  assert.doesNotMatch(text, /\b(?:usuarios|users|sessions|sesiones|nominas|payroll)\b/i);
  const placeholders = [...text.matchAll(/\$(\d+)/g)].map(match => Number(match[1]));
  const highest = Math.max(0, ...placeholders);
  assert.equal(args.length, highest, `SQL_ARGUMENT_COUNT:${text}`);
  for (let i = 1; i <= highest; i++) assert(placeholders.includes(i), `SQL_PLACEHOLDER_GAP:${i}`);
  if (readOnly) assert.match(text, /^SELECT\b/);
  else assert.match(text, /^(SELECT|INSERT INTO public\.rentabilidad_invoice_(annulments|annulment_audit)|UPDATE public\.(facturas_recibidas|rentabilidad_invoice_annulments))\b/);
  if (text.startsWith('SELECT')) {
    assert.match(text, /\bLIMIT \d+\b/); assert.doesNotMatch(text, /\bSELECT\s+\*/i);
    if (readOnly) assert.doesNotMatch(text, /\b(?:INSERT|UPDATE|FOR UPDATE|pg_advisory_xact_lock)\b/i);
  } else assert.match(text, /\bRETURNING\b/);
  return text;
}
function document(id: string, value: string, state: State = 'VALIDADA', provider = 'Cloud 101', serviceMonth = month, number = `SYNTH-${id}`): Document {
  const extraction = { humanVerified: true, currency: 'EUR', total: value, lines: [{ description: 'Servicio sintético', netAmount: value, reference: `ref-${id}` }] };
  const storagePath = `STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/${provider === 'Dacast' ? 'DACAST' : 'CLOUD_101'}/${serviceMonth.slice(0, 4)}/${serviceMonth.slice(5)}/synthetic_${id}.pdf`;
  return { id, provider, number, date: provider === 'Dacast' ? (number === '231001' ? '2026-10-08' : '2026-10-26') : '2026-12-03',
    base: value, state, quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', sourceVersion: `v1-${id}`, hasPdf: true,
    copyOfId: null, identityConflict: false, externalDuplicate: false, storagePath,
    webUrl: `https://synthetic.sharepoint.com/sites/finanzas/Documentos/${storagePath}`,
    lineasDetalle: JSON.stringify([{ descripcion: 'Servicio sintético', importe: value, reference: `ref-${id}`, mesServicio: serviceMonth, moneda: 'EUR' }]),
    datosOcrRaw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth, currency: 'EUR', humanVerified: true, netOnly: true, extraction }) };
}
function fixture(): Report {
  const product = (name: string, estimate: number): Product => ({ product: name, income: 500, rawIncome: 500, cost: 0, rawCost: 0,
    knownCost: 0, estimatedCost: estimate, rawEstimatedCost: estimate,
    sources: estimate ? [{ source: 'AUTO_LAST_KNOWN_EXTERNAL', provider: name, payer: 'IO', amount: estimate, status: 'ESTIMADO' }] : [] });
  const own = product('Cloud 101', 100), other = product('Red propia', 36.38);
  return { period: month, mode: 'real', products: [own, other], clients: [], contracts: [], controls: {},
    monthly: Array.from({ length: 12 }, (_, i) => { const m = `2026-${String(i + 1).padStart(2, '0')}`;
      return { month: m, products: m === month ? clone([own, other]) : [product('Cloud 101', 0), product('Red propia', 0)] }; }) };
}
class SqlMemory {
  row: AnnulmentRow | null = null;
  readonly current: Document;
  readonly original: Document;
  readonly calls: Array<{ sql: string; args: unknown[] }> = [];
  readonly actions: string[] = [];
  newUpdates = 0;
  oldUpdates = 0;
  runtimeChecks = 0;
  accessChecks = 0;
  identityChecks = 0;
  readonly serviceMonth: string;
  readonly providerKey: 'CLOUD_101' | 'DACAST';
  constructor(readonly previousState: State, dacast = false) {
    this.providerKey = dacast ? 'DACAST' : 'CLOUD_101'; this.serviceMonth = dacast ? '2026-10' : month;
    this.current = document(newId, dacast ? '1781.15' : '80.00', 'VALIDADA', dacast ? 'Dacast' : 'Cloud 101', this.serviceMonth, dacast ? '231328' : 'SYNTH-NEW');
    this.original = document(dacast ? legacyId : oldId, dacast ? '9999.00' : '70.00', 'RECHAZADA', dacast ? 'Dacast' : 'Cloud 101', this.serviceMonth, dacast ? '231001' : 'SYNTH-ORIGINAL');
  }
  source(): Row { return { receiptId, receiptState: 'COMPLETE', receiptInvoiceId: this.current.id, invoiceId: this.current.id,
    replacementInvoiceId: this.original.id, periodVersion: 4, providerKey: this.providerKey, serviceMonth: this.serviceMonth,
    driveId: 'SYNTH-DRIVE', itemId: 'SYNTH-ITEM', webUrl: this.current.webUrl, storagePath: this.current.storagePath,
    fileHash: 'b'.repeat(64), invoiceState: this.current.state, sourceVersion: this.current.sourceVersion }; }
  saved(): AnnulmentRow { assert(this.row); return clone(this.row); }
  readonly query: Query = async (sql, args = []) => {
    const text = validateSql(sql, args, false); this.calls.push({ sql: text, args: clone(args) });
    if (text === 'SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked LIMIT 1') {
      assert.match(str(args[0]), /^rentabilidad:/); return [{ locked: '' }];
    }
    if (text.includes('FROM pg_trigger')) {
      assert.match(text, /tgenabled='A'/); assert.match(text, /\(tgtype & 16\)=16/);
      assert.match(text, /rentabilidad_fast_get_revision/); assert.match(text, /rentabilidad_derived_revision/); return [{ count: 2 }];
    }
    if (text.startsWith('SELECT') && text.includes('FROM public.rentabilidad_invoice_annulments')) {
      assert.match(text, /LIMIT 1 FOR UPDATE$/);
      if (text.includes('request_id=$1')) return this.row?.requestId === args[0] ? [this.saved()] : [];
      if (text.includes('receipt_id=$1')) return this.row && this.row.receiptId === args[0] ? [{ id: this.row.id }] : [];
      assert.match(text, /WHERE id=\$1::uuid AND actor_id=\$2/);
      return this.row && this.row.id === args[0] && this.row.actorId === args[1] ? [this.saved()] : [];
    }
    if (text.includes('FROM public.rentabilidad_invoice_receipts r')) {
      assert.match(text, /JOIN public\.rentabilidad_invoice_periods p ON p.receipt_id=r.id/);
      assert.match(text, /JOIN public\.facturas_recibidas f ON f.id=p.invoice_id/);
      assert.match(text, /WHERE r.id=\$1::uuid LIMIT 1 FOR UPDATE OF r,p,f$/);
      assert.equal(args[0], receiptId); return [this.source()];
    }
    if (text.includes('FROM public.rentabilidad_invoice_periods')) {
      assert.equal(text, 'SELECT version,invoice_id AS "invoiceId",receipt_id::text AS "receiptId" FROM public.rentabilidad_invoice_periods WHERE provider_key=$1 AND service_month=$2 ORDER BY version DESC LIMIT 1 FOR UPDATE');
      assert.deepEqual(args, [this.providerKey, this.serviceMonth]); return [{ version: 4, invoiceId: this.current.id, receiptId }];
    }
    if (text.includes('FROM public.rentabilidad_invoice_audit')) {
      assert.match(text, /action='REPLACED' AND detail->>'oldInvoiceId'=\$2 AND detail->>'newInvoiceId'=\$3 ORDER BY created_at DESC LIMIT 2$/);
      assert.deepEqual(args, [receiptId, this.original.id, this.current.id]);
      return [{ detail: { oldInvoiceId: this.original.id, newInvoiceId: this.current.id, before: this.previousState, after: 'RECHAZADA' } }];
    }
    if (text.startsWith('SELECT') && text.includes('FROM public.facturas_recibidas')) {
      assert.equal(text, 'SELECT id,estado::text AS state,updated_at::text AS version FROM public.facturas_recibidas WHERE id=$1 LIMIT 1 FOR UPDATE');
      assert.equal(args[0], this.original.id); return [{ id: this.original.id, state: this.original.state, version: this.original.sourceVersion }];
    }
    if (text.startsWith('INSERT INTO public.rentabilidad_invoice_annulments(')) {
      assert.equal(this.row, null); assert.match(text, /substituted_invoice_id,substituted_previous_state,substituted_source_version\)/);
      this.row = { id: str(args[0]), receiptId: str(args[1]), requestId: str(args[2]), actorId: num(args[3]), reason: str(args[4]), requestHash: str(args[5]), state: 'MOVE_PENDING',
        moveAttempted: false, invoiceId: str(args[6]), replacementInvoiceId: nullable(args[7]), sourceVersion: str(args[8]), sourceInvoiceState: str(args[9]), sourcePeriodVersion: num(args[10]),
        sourceProviderKey: z.enum(['CLOUD_101', 'DACAST']).parse(args[11]), sourceServiceMonth: str(args[12]), sourceContextHash: str(args[13]),
        originalDriveId: str(args[14]), originalItemId: str(args[15]), originalPath: str(args[16]), annulledPath: str(args[17]), sourceWebUrl: str(args[18]), sourceFileHash: str(args[19]),
        substitutedInvoiceId: nullable(args[20]), substitutedPreviousState: nullable(args[21]), substitutedSourceVersion: nullable(args[22]),
        graphMoveId: null, graphTargetPath: null, graphTargetName: null, graphWebUrl: null };
      assert.equal(this.saved().substitutedPreviousState, this.previousState); return [this.saved()];
    }
    if (text.startsWith('INSERT INTO public.rentabilidad_invoice_annulment_audit(')) {
      assert.equal(args[0], this.saved().id); assert.equal(args[1], actorId);
      const detail = z.object({ reason: z.string(), requestId: z.string() }).parse(JSON.parse(str(args[3])));
      assert.equal(detail.requestId, requestId); assert.equal(detail.reason, this.saved().reason);
      this.actions.push(str(args[2])); return [{ id: `audit-${this.actions.length}` }];
    }
    if (text.startsWith('UPDATE public.rentabilidad_invoice_annulments SET state=$1')) {
      assert.match(text, /WHERE id=\$6::uuid AND state='MOVE_PENDING' RETURNING/);
      assert.equal(args[5], this.saved().id); assert.equal(this.saved().state, 'MOVE_PENDING');
      this.row = { ...this.saved(), state: z.enum(['MOVED', 'REVIEW_REQUIRED']).parse(args[0]), graphMoveId: str(args[1]), graphTargetPath: str(args[2]), graphTargetName: str(args[3]), graphWebUrl: str(args[4]) };
      return [this.saved()];
    }
    if (text.startsWith("UPDATE public.facturas_recibidas SET estado='RECHAZADA'")) {
      assert.match(text, /WHERE id=\$1 AND updated_at::text=\$2 AND estado::text=\$5 RETURNING id$/);
      assert.deepEqual([args[0], args[1], args[4]], [this.current.id, this.current.sourceVersion, this.current.state]);
      this.current.state = 'RECHAZADA'; this.current.sourceVersion = 'annulled-v2';
      this.current.webUrl = str(args[2]); this.current.storagePath = str(args[3]); this.newUpdates++;
      return [{ id: this.current.id }];
    }
    if (text.startsWith('UPDATE public.facturas_recibidas SET estado=$1')) {
      assert.match(text, /SET estado=\$1::"EstadoFactura",updated_at=clock_timestamp\(\) WHERE id=\$2 AND estado='RECHAZADA' AND updated_at::text=\$3 RETURNING id$/);
      assert.deepEqual(args, [this.previousState, this.original.id, this.original.sourceVersion]);
      assert.equal(this.original.state, 'RECHAZADA'); this.original.state = z.enum(['VALIDADA', 'PENDIENTE_REVISION', 'RECHAZADA']).parse(args[0]);
      this.original.sourceVersion = 'restored-v2'; this.oldUpdates++; return [{ id: this.original.id }];
    }
    if (text.startsWith("UPDATE public.rentabilidad_invoice_annulments SET state='COMPLETE'")) {
      assert.match(text, /WHERE id=\$1::uuid AND state='MOVED' RETURNING/);
      assert.equal(args[0], this.saved().id); assert.equal(this.saved().state, 'MOVED'); this.row = { ...this.saved(), state: 'COMPLETE' }; return [this.saved()];
    }
    throw Error(`UNIMPLEMENTED_SQL:${text}`);
  };
  store(): AnnulmentStore {
    assert(annulment.createInvoiceAnnulmentStore);
    return annulment.createInvoiceAnnulmentStore({ runtime: () => { this.runtimeChecks++; },
      authority: async operation => { assert.equal(operation, 'annul'); return actorId; },
      access: async (_query, actor) => { assert.equal(actor, actorId); this.accessChecks++; },
      identity: async () => { this.identityChecks++; },
      transaction: async fn => {
        const saved = { row: clone(this.row), current: clone(this.current), original: clone(this.original), newUpdates: this.newUpdates, oldUpdates: this.oldUpdates, actions: [...this.actions] };
        try { return await fn(this.query); } catch (error) {
          this.row = saved.row; Object.assign(this.current, saved.current); Object.assign(this.original, saved.original);
          this.newUpdates = saved.newUpdates; this.oldUpdates = saved.oldUpdates; this.actions.splice(0, this.actions.length, ...saved.actions); throw error;
        }
      } });
  }
}
async function annul(memory: SqlMemory): Promise<{ store: AnnulmentStore; reserved: AnnulmentRow }> {
  const store = memory.store();
  const reservation = await store.reserve(actorId, { receiptId, requestId, reason: 'Anulación sintética financiera', expectedVersion: memory.current.sourceVersion });
  assert.equal(reservation.fresh, true); assert.equal(reservation.row.state, 'MOVE_PENDING');
  // A literal checkpoint fixture, not an adapter call or a request to Graph.
  const dto = reservation.move;
  const moved = await store.checkpoint(actorId, reservation.row, { driveId: dto.driveId, itemId: dto.itemId,
    authenticatedWebUrl: dto.sourceWebUrl.replace(dto.sourcePath, dto.targetPath) });
  assert.equal(moved.state, 'MOVED');
  assert.equal(memory.current.state, 'VALIDADA'); assert.equal(memory.original.state, 'RECHAZADA');
  const response = await store.finalize(actorId, reservation.row);
  assert.equal(response.status, 'ANULADA'); assert.equal(response.audit.state, 'COMPLETE');
  assert.equal(response.restoredInvoiceId, memory.original.id); assert.equal(response.pendingPublication, true);
  assert.equal(memory.current.state, 'RECHAZADA'); assert.match(memory.current.storagePath, /\/_anuladas\//);
  assert.deepEqual(memory.actions, ['RESERVED', 'MOVED', 'FINALIZED']);
  assert.equal(memory.runtimeChecks, 3); assert.equal(memory.accessChecks, 2); assert.equal(memory.identityChecks, 1);
  return { store, reserved: reservation.row };
}
async function financial(documents: Document[]): Promise<{ native: Row[]; report: Report; response: ReconciliationResponse; sqls: string[]; nativeTotalCents: bigint; reconciledTotalCents: bigint; differenceCents: string }> {
  assert(material.readHumanInvoiceMaterial); assert(material.projectHumanInvoiceMaterial);
  assert(reconciliation.reconciliationInvoiceLines); assert(reconciliation.buildReconciliationResponse);
  assert(projection.projectReconciliationReport);
  const sqls: string[] = [];
  const query: Query = async (sql, args = []) => {
    const text = validateSql(sql, args, true); sqls.push(text);
    assert.match(text, /FROM facturas_recibidas WHERE coalesce\(archivo_onedrive,''\) LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR\/Facturas\/%' ORDER BY id LIMIT 500 OFFSET \d+$/);
    assert.match(text, /estado::text AS state/); assert.match(text, /AS "hasPdf"/);
    const offset = Number(text.match(/OFFSET (\d+)$/)?.[1]);
    return clone(documents.slice(offset, offset + 500));
  };
  const native = await material.readHumanInvoiceMaterial(query, '2026');
  const base = fixture(), untouched = clone(base);
  const report = material.projectHumanInvoiceMaterial(base, native); assert.deepEqual(base, untouched);
  const raw = documents.filter(row => row.provider === 'Cloud 101').flatMap(row => {
    assert(reconciliation.reconciliationInvoiceLines); return reconciliation.reconciliationInvoiceLines(row, 'CLOUD_101');
  });
  const response = reconciliation.buildReconciliationResponse({ provider: 'CLOUD_101', year: '2026' }, raw, [], [], true);
  // Reconciliation allocates the sealed native budget; it must not add a second cost.
  const reconciled = projection.projectReconciliationReport(report, [response]);
  const cost = (r: Report) => r.products.reduce((sum, p) => sum + Math.round((p.rawCost + p.rawEstimatedCost) * 100), 0);
  const controls = z.object({ structure: z.object({ monthly: z.record(z.object({ amountCents: z.string(),
    groupCostReconciliation: z.object({ differenceCents: z.string() }) })) }) }).parse(reconciled.controls);
  const structure = controls.structure.monthly[month]; assert(structure);
  const nativeTotalCents = BigInt(cost(report)), reconciledTotalCents = BigInt(cost(reconciled)) + BigInt(structure.amountCents);
  assert.deepEqual(material.projectHumanInvoiceMaterial(report, native), report);
  assert.deepEqual(report.products[1], base.products[1]);
  return { native, report, response, sqls, nativeTotalCents, reconciledTotalCents,
    differenceCents: structure.groupCostReconciliation.differenceCents };
}
async function matrix(memory: SqlMemory, extra: Document[] = []): Promise<InvoiceMatrixResponse> {
  const reads: string[] = [];
  const query: Query = async (sql, args = []) => {
    const text = validateSql(sql, args, true); reads.push(text);
    if (text.startsWith('SELECT DISTINCT ON(provider_key)')) return [];
    if (text.includes('FROM rentabilidad_invoice_periods p JOIN facturas_recibidas f')) {
      assert.deepEqual(args, ['2025-01', '2026-12']);
      return [{ provider_key: memory.providerKey, service_month: memory.serviceMonth, version: 4, currency: 'EUR', net_cents: String(Math.round(Number(memory.current.base) * 100)), human_verified: true,
        extraction: z.object({ extraction: z.unknown() }).parse(JSON.parse(memory.current.datosOcrRaw)).extraction,
        revision: '40', id: memory.current.id, num_factura: memory.current.number, date: memory.current.date,
        estado: memory.current.state, calidad: memory.current.quality, copia_de_id: null, conflicto_identidad: false, duplicado_externo: false,
        naturaleza_documento: 'FACTURA_RECIBIDA', authenticated_web_url: memory.current.webUrl, receipt_id: receiptId,
        annulment_state: memory.row?.state ?? null }];
    }
    if (text.includes('FROM facturas_recibidas f WHERE')) {
      assert.deepEqual(args, ['2025-01-01', '2027-01-01', 0]);
      return [memory.original, ...extra].map(d => ({ id: d.id, proveedor: d.provider, num_factura: d.number, date: d.date, base: d.base,
        estado: d.state, calidad: d.quality, copia_de_id: null, conflicto_identidad: false, duplicado_externo: false,
        naturaleza_documento: d.nature, lineas_detalle: d.lineasDetalle, datos_ocr_raw: d.datosOcrRaw, archivo_url: d.webUrl }));
    }
    if (text.startsWith('SELECT v.revision::text')) return [{ revision: '40' }];
    if (text.startsWith('SELECT id::text FROM rentabilidad_derived.publication_jobs')) return [{ id: 'SYNTH-PUBLICATION' }];
    if (text.startsWith('SELECT DISTINCT d.period')) return [{ period: memory.serviceMonth, invoice_id: memory.current.id, source_kind: memory.providerKey === 'DACAST' ? 'ANNUAL_DACAST' : 'DETAIL' },
      { period: memory.serviceMonth, invoice_id: memory.original.id, source_kind: memory.providerKey === 'DACAST' ? 'ANNUAL_DACAST' : 'DETAIL' }];
    throw Error(`UNIMPLEMENTED_MATRIX_SQL:${text}`);
  };
  const tx = { $executeRawUnsafe: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); return 0; },
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) => query(sql, args) };
  const reader = load('lib/rentabilidad/invoice-store.ts', { './invoice-permissions': { ...permissions, assertInvoiceRuntime: () => undefined,
    invoiceLiveAccess: async (_query: unknown, actor: number) => { assert.equal(actor, actorId); return { canUpload: true, canManagePermissions: false }; } },
    './invoice-graph': { uploadInvoiceToStaging: forbidden }, '../prisma': { prisma: { $transaction: async <T>(fn: (transaction: typeof tx) => Promise<T>, options: Row): Promise<T> => {
      assert.equal(options.isolationLevel, 'RepeatableRead'); return fn(tx);
    } } } });
  assert(reader.getInvoiceMatrix); const result = await reader.getInvoiceMatrix(2026, actorId);
  assert.equal(reads.length, 6); return result;
}
function cell(result: InvoiceMatrixResponse, providerKey: 'CLOUD_101' | 'DACAST', serviceMonth: string) {
  const row = result.rows.find(r => r.providerKey === providerKey && r.serviceMonth === serviceMonth); assert(row); return row;
}

test('VALIDADA nueva antes -> RECHAZADA después; original VALIDADA restaurada una sola vez sin doble coste', async () => {
  const memory = new SqlMemory('VALIDADA');
  const before = await financial([memory.current, memory.original]);
  assert.deepEqual(before.native.map(row => row.id), [memory.current.id]);
  assert.equal(before.report.products[0].cost, 80); assert.equal(before.report.products[0].estimatedCost, 0);
  assert.equal(before.response.lines.find(line => line.invoice.id === newId)?.state, 'REAL');
  const oldBefore = before.response.lines.find(line => line.invoice.id === oldId); assert(oldBefore); assert.equal(oldBefore.state, 'PENDIENTE'); assert.equal(oldBefore.assignable, false);
  const beforeCell = cell(await matrix(memory), 'CLOUD_101', month);
  assert.equal(beforeCell.status, 'REAL'); assert.equal(beforeCell.invoices.find(i => i.id === newId)?.imputable, true);
  assert.equal(beforeCell.invoices.find(i => i.id === oldId)?.imputable, false);
  const { store, reserved } = await annul(memory);
  const after = await financial([memory.current, memory.original]);
  assert.deepEqual(after.native.map(row => row.id), [memory.original.id]);
  assert.equal(after.report.products[0].cost, 70); assert.equal(after.report.products[0].estimatedCost, 0);
  assert.equal(after.report.products[0].sources.length, 1); assert.equal(after.report.products[0].sources[0].sourceId, oldId);
  assert.equal(after.report.products[0].cost - before.report.products[0].cost, -10);
  const rejected = after.response.lines.find(line => line.invoice.id === newId); assert(rejected); assert.equal(rejected.state, 'PENDIENTE'); assert.equal(rejected.assignable, false);
  assert.equal(after.response.lines.find(line => line.invoice.id === oldId)?.state, 'REAL');
  const afterCell = cell(await matrix(memory), 'CLOUD_101', month);
  assert.equal(afterCell.invoices.find(i => i.id === newId)?.imputable, false);
  assert.equal(afterCell.invoices.find(i => i.id === newId)?.receiptState, 'ANULADA');
  assert.equal(afterCell.invoices.find(i => i.id === oldId)?.imputable, true);
  const updates = [memory.newUpdates, memory.oldUpdates], actionCount = memory.actions.length;
  const replay = await store.finalize(actorId, reserved); assert.deepEqual(replay.audit.actions, ['IDEMPOTENT']);
  assert.deepEqual([memory.newUpdates, memory.oldUpdates], [1, 1]); assert.deepEqual(updates, [1, 1]); assert.equal(memory.actions.length, actionCount);
  assert.deepEqual((await financial([memory.current, memory.original])).report, after.report);
});

test('original PENDIENTE_REVISION restaurada no acredita material ni REAL en lectura nativa', async () => {
  const memory = new SqlMemory('PENDIENTE_REVISION'); await annul(memory);
  assert.equal(memory.original.state, 'PENDIENTE_REVISION'); assert.equal(memory.oldUpdates, 1);
  const result = await financial([memory.current, memory.original]); assert.deepEqual(result.native, []);
  assert.equal(result.report.products[0].cost, 0); assert.equal(result.report.products[0].estimatedCost, 100);
  assert(result.response.lines.every(line => line.state !== 'REAL'));
  const reference = result.response.lines.find(line => line.invoice.id === oldId); assert(reference);
  assert.equal(reference.amountCents, '7000'); assert.equal(reference.nonAdditive, true);
  assert.equal(result.response.totals.observedCents, '0');
  const row = cell(await matrix(memory), 'CLOUD_101', month); assert.notEqual(row.status, 'REAL'); assert(row.invoices.every(i => !i.imputable));
});

test('REGRESIÓN REAL: RECHAZADA no debe sumar observados ni Estructura antes/después de anular', async () => {
  // The native reader selects both rows and only filters the provider before
  // calling reconciliationInvoiceLines. Do not silently prefilter in this test.
  const readerSource = readFileSync(resolve(root, 'lib/rentabilidad/reconciliation-store.ts'), 'utf8');
  assert.match(readerSource, /const rows=invoices\.filter\(i=>reconciliationProvider\(i.provider\)===q.provider\)/);
  const observations: Array<{ phase: string; expectedObservedCents: string; actualObservedCents: string;
    nativeTotalCents: string; reconciledTotalCents: string; excessCents: string; differenceCents: string }> = [];
  const capture = async (phase: string, memory: SqlMemory, expectedObservedCents: string): Promise<void> => {
    const value = await financial([memory.current, memory.original]);
    observations.push({ phase, expectedObservedCents, actualObservedCents: value.response.totals.observedCents,
      nativeTotalCents: String(value.nativeTotalCents), reconciledTotalCents: String(value.reconciledTotalCents),
      excessCents: String(value.reconciledTotalCents - value.nativeTotalCents), differenceCents: value.differenceCents });
  };
  const valid = new SqlMemory('VALIDADA'); await capture('antes', valid, '8000');
  await annul(valid); await capture('después-original-VALIDADA', valid, '7000');
  const pending = new SqlMemory('PENDIENTE_REVISION'); await annul(pending);
  // The pending human receipt keeps its 7000-cent reference, tested separately,
  // but the intact native estimate is the sole expense until validation.
  await capture('después-original-PENDIENTE_REVISION', pending, '0');
  console.log('ANNULMENT_FINANCIAL_REGRESSION=' + JSON.stringify(observations));
  const failures = observations.filter(row => row.actualObservedCents !== row.expectedObservedCents
    || row.nativeTotalCents !== row.reconciledTotalCents || row.differenceCents !== '0');
  assert.deepEqual(failures, [], 'Rejected or reference-only human invoices must not add a second expense in reconciliation observed/structure totals');
});

test('Dacast 231001 permanece RECHAZADA e intacta, nunca imputable incluso con metadatos válidos', async () => {
  const memory = new SqlMemory('RECHAZADA', true), untouched = clone(memory.original);
  assert(annual.validatedDacastInvoiceBinding); assert(material.validatedHumanMaterialInvoices);
  const candidate = { ...memory.current, pdfItemId: 'SYNTH-ITEM', pdfDriveId: 'SYNTH-DRIVE', authenticatedWebUrl: memory.current.webUrl };
  assert(annual.validatedDacastInvoiceBinding({ original: memory.original, candidates: [candidate] }));
  const before = cell(await matrix(memory), 'DACAST', '2026-10');
  assert.equal(before.invoices.find(i => i.number === '231001')?.imputable, false);
  await annul(memory); assert.equal(memory.oldUpdates, 0); assert.deepEqual(memory.original, untouched);
  assert.equal(annual.validatedDacastInvoiceBinding({ original: memory.original, candidates: [{ ...candidate, state: 'RECHAZADA' }] }), null);
  assert.deepEqual(material.validatedHumanMaterialInvoices([memory.current, memory.original]), []);
  const after = cell(await matrix(memory), 'DACAST', '2026-10'); assert.notEqual(after.status, 'REAL'); assert(after.invoices.every(i => !i.imputable));
  // Adversarial valid-state legacy row exercises the explicit number exclusion,
  // not merely the general RECHAZADA filter. It remains a native-document fixture.
  const adversarial = { ...untouched, state: 'VALIDADA' } satisfies Document;
  const hostile = cell(await matrix(memory, [adversarial]), 'DACAST', '2026-10');
  assert(hostile.invoices.filter(i => i.number === '231001').every(i => !i.imputable));
  assert(helpers.invoiceFieldsSchema);
  const input = { providerKey: 'DACAST', serviceMonth: '2026-10', invoiceNumber: '231001', invoiceDate: '2026-10-08', netAmount: '1781.15', reason: 'Ensayo sintético', requestId, expectedVersion: 0 };
  const parsed = helpers.invoiceFieldsSchema.safeParse(input); assert.equal(parsed.success, false);
  if (!parsed.success) assert(parsed.error.issues.some(issue => issue.message === 'DACAST_231001_NON_IMPUTABLE'));
});

test('loaders y SQL cierran imports/operaciones inesperadas; red real=0, DB real=0, Graph real=0', () => {
  const source = readFileSync(__filename, 'utf8');
  const parsed = ts.createSourceFile(__filename, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) violations.push(ts.SyntaxKind[node.kind]);
    ts.forEachChild(node, visit);
  };
  visit(parsed); assert.deepEqual(violations, [], 'No any or type assertions in the new test');
  assert.deepEqual(rejectedImports, []);
  assert.throws(() => load('lib/rentabilidad/invoice-annulment-store.ts'), /FORBIDDEN_IMPORT:\.\/invoice-permissions/);
  assert.deepEqual(rejectedImports, ['./invoice-permissions']);
  assert.throws(() => validateSql('SELECT id FROM facturas_recibidas LIMIT 1; DELETE FROM facturas_recibidas', [], true));
  assert.throws(() => validateSql('SELECT * FROM facturas_recibidas LIMIT 1', [], true));
  assert.throws(() => validateSql('SELECT id FROM facturas_recibidas WHERE id=$2 LIMIT 1', ['x'], true));
  assert.throws(() => validateSql('UPDATE public.facturas_recibidas SET estado=$1 RETURNING id', ['RECHAZADA'], true));
  assert.throws(() => validateSql('SELECT id FROM users LIMIT 1', [], true));
  console.log('SYNTHETIC_OFFLINE_ONLY: realNetworkRequests=0 realDatabaseRequests=0 realGraphRequests=0; native SQL is validated and emulated, not executed on PostgreSQL.');
});
