import { z } from 'zod';
import type { DataState } from './types';
import type { DerivedPublicationStatus } from './derived-publication-status';
import type { DurableRuntimePackageMetadata } from './durable-runtime-read';

const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const RECONCILIATION_SCHEMA = 'PR25_RECONCILIATION_V1' as const;
export const PROVIDERS = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const;
export type ReconciliationProvider = typeof PROVIDERS[number];
export type ReconciliationRecipient = { clientCodes: string[]; contractCode: string; provenanceContractCodes: string[]; groupKey?: string; groupName?: string };
export type ReconciliationSharedTarget = { kind: 'shared'; recipients: ReconciliationRecipient[] };
export type ReconciliationShare = ReconciliationRecipient & { logicalKey: string; amountCents: string; residualCents: string };
export type ReconciliationTarget = { kind: 'contract'; contractCode: string } | { kind: 'native_sale'; saleId: string } | { kind: 'internal' } | { kind: 'no_sale' } | ReconciliationSharedTarget;
export type ReconciliationNativeSale = { id: string; number: string; month: string; clientCode: string; clientName?: string; sourceHash?: string };
export type ReconciliationSignature = { provider: ReconciliationProvider; reference: string | null; domain: string | null };
export type ReconciliationAssignment = { lineKey: string; sourceHash: string; sourceVersion: string; amountCents: string; target: ReconciliationTarget; origin: 'manual' | 'rule'; ruleKey?: string; version: number; hash: string | null; stale?: boolean };
export type ReconciliationAllocationStatus = 'CLIENT_ASSIGNED' | 'STRUCTURE_ASSIGNED' | 'STRUCTURE_PENDING';
export type ReconciliationLine = {
  key: string; provider: ReconciliationProvider; amountCents: string | null; invoiceDate: string; month: string;
  originalMonth?: string; sale?: ReconciliationNativeSale | null;
  placement?: 'PR18' | 'MANUAL_NATIVE_SALE' | 'INVOICE_MONTH';
  nonAdditive?: boolean;
  invoice: { table: 'facturas_recibidas' | 'manual_google' | 'test_context'; id: string; number: string | null; detailOrigin: 'native' | 'ocr' | 'header' | 'manual'; index: number | null };
  description: string; reference: string | null; domain: string | null; state: DataState;
  nativeState: string; reasons: string[]; sourceHash: string; sourceVersion: string;
  assignable: boolean; signature: ReconciliationSignature | null; assignment: ReconciliationAssignment | null;
  allocationStatus?: ReconciliationAllocationStatus;
  /** Non-additive attribution metadata; the original line remains the budget identity. */
  shares?: ReconciliationShare[];
  testContext?: { schema: 'PR25_PANEL_CONTEXT_V1'; declaredBy: 'Víctor'; authorizedAt: string; sourceLineKeys: string[] };
};
export type ReconciliationContract = {
  contractCode: string; clientCode: string; clientName: string; provider: string | null; product: string;
  tariff: string; description: string; startDate: string | null; endDate: string | null;
  activeMonths: string[]; sales: Array<{ month: string; amountCents: string }>;
};
export type ReconciliationAlert = {
  key: string; type: 'SALE_WITHOUT_COST' | 'COST_WITHOUT_SALE' | 'PRICE_BELOW_COST' | 'GOOGLE_INVOICE_GAP' | 'SOURCE_REVIEW' | 'CLIENT_NEGATIVE_MARGIN';
  provider: ReconciliationProvider; month: string; lineKey?: string; contractCode?: string;
  clientCode?: string;
  basis?: 'real' | 'provisional'; pending?: boolean;
  amountCents: string | null; message: string; state: 'open' | 'resolved'; reason: string | null; version: number; hash: string | null;
};
export type ReconciliationRule = { key: string; signature: ReconciliationSignature; target: ReconciliationTarget; effectiveFrom: string; effectiveTo: string | null; active: boolean; nativeClient?: { clientCode: string; clientName: string } };
export type ReconciliationHistory = { id: string; kind: 'assignment' | 'rule' | 'alert' | 'manual_google'; key: string; version: number; hash: string; actorId: number; createdAt: string; reason: string; payload: Record<string, unknown> };
export type ReconciliationResponse = {
  schema: typeof RECONCILIATION_SCHEMA; provider: ReconciliationProvider; month: string | null; year: string; months: string[];
  lines: ReconciliationLine[]; contracts: ReconciliationContract[]; rules: Array<ReconciliationRule & { version: number; hash: string }>;
  nativeSales?: Array<ReconciliationNativeSale & {clientName:string;amountCents:string|null}>;
  alerts: ReconciliationAlert[]; history: ReconciliationHistory[];
  googleCoverage: Array<{ month: string; invoiceIds: string[]; state: 'observed' | 'missing'; explanation: string }>;
  totals: { observedCents: string; assignedCents: string; residualCents: string; unknownLines: number; structureCents?: string; structurePendingCents?: string };
  persistenceAvailable: boolean; notes: string[];
  logicalDestinations?: Array<ReconciliationRecipient & { logicalKey: string; amountCents: string; lineKeys: string[]; nonAdditive: true }>;
  groups?: Array<{ key: string; name: string; clientCodes: string[] }>;
  testContextHash?: string;
  /** Native sealed Production bases, never staging or a final runtime as input. */
  productionSource?: { environment: 'PRODUCTION'; revision: string; publication: { id: string; version: number; hash: string }; bases: Array<{ period: string; reportHash: string }> };
  /** GET-only transport metadata. Never a financial input or a current-source relabel. */
  publicationStatus?: DerivedPublicationStatus;
  runtimePackage?: DurableRuntimePackageMetadata;
};
const text = z.string().trim().min(1).max(240);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine(v => { const d = new Date(`${v}T00:00:00Z`); return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === v; });
const recipientSchema = z.object({clientCodes:z.array(text).min(1).max(200),contractCode:text,provenanceContractCodes:z.array(text).max(200),groupKey:text.optional(),groupName:text.optional()}).strict();
const recipientsSchema = z.array(recipientSchema).min(1).max(200).superRefine((recipients,ctx)=>{
  const clients=new Set<string>(),groups=new Set<string>(),contracts=new Set<string>();
  const invalid=(message:string)=>ctx.addIssue({code:z.ZodIssueCode.custom,message});
  for(const r of recipients){
    if(!r.groupKey&&(r.clientCodes.length!==1||r.groupName!==undefined))invalid('RECONCILIATION_EXPLICIT_GROUP_REQUIRED');
    if(r.groupKey){if(groups.has(r.groupKey))invalid('RECONCILIATION_DUPLICATE_GROUP');groups.add(r.groupKey);}
    for(const code of r.clientCodes){if(clients.has(code))invalid('RECONCILIATION_DUPLICATE_CLIENT');clients.add(code);}
    if(new Set(r.provenanceContractCodes).size!==r.provenanceContractCodes.length)invalid('RECONCILIATION_DUPLICATE_PROVENANCE');
    for(const code of new Set([r.contractCode,...r.provenanceContractCodes])){if(contracts.has(code))invalid('RECONCILIATION_DUPLICATE_CONTRACT');contracts.add(code);}
  }
});
export const targetSchema = z.discriminatedUnion('kind', [z.object({kind:z.literal('contract'),contractCode:text}).strict(), z.object({kind:z.literal('native_sale'),saleId:text}).strict(), z.object({kind:z.literal('internal')}).strict(), z.object({kind:z.literal('no_sale')}).strict(),z.object({kind:z.literal('shared'),recipients:recipientsSchema}).strict()]);
/** Browser-safe preview only. Server validates source budget, actor and candidates;
 * no preview amount, residue or recipient weight is accepted by a mutation. */
export function reconciliationSharedShares(amountCents: string, value: ReconciliationSharedTarget): ReconciliationShare[] {
  if (amountCents.length > 1000 || !/^-?\d+$/.test(amountCents)) throw new Error('RECONCILIATION_AMOUNT_INVALID');
  const parsed = targetSchema.parse(value) as ReconciliationSharedTarget;
  if (parsed.kind !== 'shared') throw new Error('RECONCILIATION_SHARED_REQUIRED');
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const key = (r: ReconciliationRecipient) => r.groupKey === undefined ? `client:${r.clientCodes[0]}` : `group:${r.groupKey}`;
  const recipients = parsed.recipients.map(r => ({ ...r, clientCodes: [...r.clientCodes].sort(compare), provenanceContractCodes: [...r.provenanceContractCodes].sort(compare) })).sort((a,b)=>compare(key(a),key(b)));
  const amount = BigInt(amountCents), divisor = BigInt(recipients.length), quotient = amount / divisor, remainder = amount % divisor;
  const step = remainder < BigInt(0) ? -BigInt(1) : BigInt(1), count = Number(remainder < BigInt(0) ? -remainder : remainder);
  return recipients.map((r,index) => ({ ...r, logicalKey: key(r), amountCents: (quotient + (index < count ? step : BigInt(0))).toString(), residualCents: (index < count ? step : BigInt(0)).toString() }));
}
const signatureSchema = z.object({provider:z.enum(PROVIDERS),reference:text.nullable(),domain:text.nullable()}).strict().refine(v => !!(v.reference || v.domain));
const mutation = { provider: z.enum(PROVIDERS), requestId: z.string().uuid(), expectedVersion: z.number().int().min(0), expectedHash: hash.nullable(), reason: z.string().trim().min(3).max(1000) };
export const reconciliationMutationSchema = z.discriminatedUnion('action', [
  z.object({...mutation,action:z.literal('assign'),month:monthSchema,lineKey:text,sourceHash:hash,sourceVersion:text,target:targetSchema,saleId:text.optional()}).strict(),
  z.object({...mutation,action:z.literal('rule'),key:text,signature:signatureSchema,target:targetSchema,effectiveFrom:monthSchema,effectiveTo:monthSchema.nullable(),active:z.boolean()}).strict(),
  z.object({...mutation,action:z.literal('resolve'),month:monthSchema,alertKey:text}).strict(),
  z.object({...mutation,action:z.literal('reopen'),month:monthSchema,alertKey:text}).strict(),
  z.object({...mutation,action:z.literal('manual_google'),invoiceNumber:text,invoiceDate:date,amount:z.string().regex(/^-?\d{1,10}(?:\.\d{1,2})?$/),documentReference:text,lines:z.array(z.object({description:z.string().trim().min(1).max(2000),amount:z.string().regex(/^-?\d{1,10}(?:\.\d{1,2})?$/),reference:text.nullable(),domain:text.nullable()}).strict()).min(1).max(200),confirmed:z.literal(true)}).strict(),
]);
export type ReconciliationMutation = z.infer<typeof reconciliationMutationSchema>;
/** Same authorized POST, explicitly requested; no decision/event is synthesized. */
export const reconciliationRefreshSchema = z.object({ action: z.literal('refresh'), year: z.literal('2026'), requestId: z.string().uuid(), reason: z.string().trim().min(3).max(1000) }).strict();
export const reconciliationCommandSchema = z.union([reconciliationMutationSchema, reconciliationRefreshSchema]);
export type ReconciliationPresentation = { complete: boolean; revision?: string; sourceHash?: string; error?: string };
/** ok/decisionSaved confirm the event COMMIT only. READY requires presentation.complete. */
export type ReconciliationMutationResult = { ok: true; decisionSaved: true; idempotent: boolean; key: string; version: number; hash: string; requiresRecalculation: boolean; presentation: ReconciliationPresentation };
export type ReconciliationRefreshResult = { ok: true; action: 'refresh'; decisionSaved: false; requestId: string; presentation: ReconciliationPresentation };
export type ReconciliationCommandResult = ReconciliationMutationResult | ReconciliationRefreshResult;
export const reconciliationQuerySchema = z.object({provider:z.enum(PROVIDERS),month:monthSchema.optional(),year:z.string().regex(/^20\d{2}$/).optional()}).strict().refine(v => Boolean(v.month) !== Boolean(v.year), {message:'MONTH_OR_YEAR_REQUIRED'});
export type ReconciliationQuery = z.infer<typeof reconciliationQuerySchema>;

/** Caller supplies existing exact source pools, never a new amount to add to totals. */
export type ReconciliationOverlayPool = { key: string; month: string; provider: ReconciliationProvider; amountCents: string; proportional: Array<{contractCode:string;amountCents:string}> };
export type ReconciliationOverlayInput = { pools: ReconciliationOverlayPool[]; assignments: Array<{poolKey:string;lineKey:string;amountCents:string;target:ReconciliationTarget;state:DataState;stale?:boolean}> };
export type ReconciliationOverlayResult = {
  contracts: Array<{contractCode:string;realCents:string;proportionalResidualCents:string;costCents:string;pending:boolean}>;
  pools: Array<{key:string;coveredCents:string;residualCents:string;internalCents:string;noSaleCents:string;unallocatedCents:string}>;
  totalCents: string; structureCents: string; fingerprint: string;
};
