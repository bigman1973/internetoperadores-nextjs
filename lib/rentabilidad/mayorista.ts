import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import { configuredArea4OwnerId } from '../area4/policy';

export const MAYORISTA_SCHEMA = 'mayorista-invoice-20261204-v1' as const;
export const MAYORISTA_MANUAL_LABEL = 'MANUAL (Víctor)' as const;
export const MAYORISTA_CUSTOMERS = { 1969: 'V_VALLEY', 1851: 'ARROW', 1967: 'IPS_NORTE' } as const;
export type MayoristaOverride = {
  saleId: string;
  mode: 'AUTO' | 'ON' | 'OFF';
  manualCost: { supplier: 'IPS_NORTE' | 'ARROW' | 'V_VALLEY'; amountCents: number; date: string; evidence: string } | null;
  reason: string;
  version: number;
  hash: string;
  recordedAt: string;
  actorId: number;
  actorLabel: 'Víctor';
  label?: typeof MAYORISTA_MANUAL_LABEL;
  invoiceFingerprint?: string;
};
export const mayoristaDateSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'INVALID_DATE');
export const mayoristaSaleIdSchema = z.union([
  z.string().regex(/^factura:[1-9]\d{0,9}$/).refine(value => Number(value.slice(8)) <= 2_147_483_647),
  z.string().regex(/^emitida:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
]);
export const mayoristaManualCostSchema = z.object({
  supplier: z.enum(['IPS_NORTE', 'ARROW', 'V_VALLEY']),
  amountCents: z.number().int().safe(),
  date: mayoristaDateSchema,
  evidence: z.string().trim().min(1).max(4000),
}).strict();
export const mayoristaSaveSchema = z.object({
  action: z.literal('MAYORISTA_GUARDAR'),
  saleId: mayoristaSaleIdSchema,
  mode: z.enum(['AUTO', 'ON', 'OFF']),
  manualCost: mayoristaManualCostSchema.nullable(),
  reason: z.string().trim().min(1).max(2000),
  expectedVersion: z.number().int().min(0).max(2_147_483_646),
  expectedHash: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
}).strict().superRefine((row, ctx) => {
  if ((row.expectedVersion === 0) !== (row.expectedHash === null)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'EXPECTED_HEAD_REQUIRED' });
  if (row.mode === 'OFF' && row.manualCost) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'MANUAL_COST_WITH_OFF' });
});
export type MayoristaSaveInput = z.infer<typeof mayoristaSaveSchema>;
export type MayoristaInvoice = {
  saleId: string; number: string; series: string; date: string; baseCents: number | null;
  idCliente: number | null; clientName: string; nativeId: number | null; issuedId: string | null;
  identityConflict: boolean; editable: boolean; quarantineReason: string | null; automaticMayorista: boolean;
};
export const mayoristaQuerySchema = z.union([
  z.object({ view: z.literal('mayorista'), saleId: mayoristaSaleIdSchema }).strict(),
  z.object({ view: z.literal('mayorista'), year: z.string().regex(/^20\d{2}$/), q: z.string().trim().max(120).default(''),
    page: z.string().regex(/^(?:0|[1-9]\d{0,7})$/).default('0'), limit: z.string().regex(/^(?:[1-9]|[1-9]\d|100)$/).default('50') }).strict(),
]);
export type MayoristaQuery = { view: 'mayorista'; saleId: string }
  | { view: 'mayorista'; year: string; q: string; page: string; limit: string };
export function parseMayoristaQuery(params: URLSearchParams): MayoristaQuery {
  if ([...params.keys()].some(key => params.getAll(key).length !== 1)) throw new RentabilidadError('DUPLICATED_PARAMETER');
  // Zod en proyectos sin strictNullChecks infiere propiedades opcionales; el esquema
  // sigue exigiendo estas claves en runtime y aplica sus defaults antes del retorno.
  return mayoristaQuerySchema.parse(Object.fromEntries(params)) as MayoristaQuery;
}
/** Native owner resolution: explicit ID, otherwise the existing single legacy actor ID. Never a display name or system actor. */
export function assertMayoristaOwner(actorId: number, env: Record<string, string | undefined> = process.env): void {
  const owner = configuredArea4OwnerId(env);
  if (owner === null || !Number.isSafeInteger(actorId) || actorId <= 0 || actorId !== owner) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
}
export function assertMayoristaSession(auth: { userId: number; session: any }): void {
  if (!auth.session?.user || auth.session.user.userType !== 'admin' || auth.session.impersonation || Number(auth.session.user.id) !== auth.userId) throw new RentabilidadError('MAYORISTA_NATIVE_SESSION_REQUIRED', 403);
  assertMayoristaOwner(auth.userId);
}
export function mayoristaStableKey(saleId: string): string { return `mayorista:${mayoristaSaleIdSchema.parse(saleId)}`; }
export function isAutomaticMayorista(idCliente: number | null): boolean { return idCliente !== null && Object.prototype.hasOwnProperty.call(MAYORISTA_CUSTOMERS, idCliente); }
/** Exact BASE only; no IVA/total fallback, float multiplication or silent rounding. */
export function mayoristaBaseCents(value: unknown): number | null {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const negative = value.startsWith('-'), [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const cents = (BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))) * BigInt(negative ? -1 : 1);
  return cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < BigInt(-Number.MAX_SAFE_INTEGER) ? null : Number(cents);
}
export function mayoristaInvoiceFingerprint(invoice: MayoristaInvoice): string {
  return sourceHash({ saleId: invoice.saleId, number: invoice.number, series: invoice.series, date: invoice.date, baseCents: invoice.baseCents, idCliente: invoice.idCliente, nativeId: invoice.nativeId, issuedId: invoice.issuedId });
}
export function validateMayoristaInvoice(input: MayoristaSaveInput, invoice: MayoristaInvoice, today: string): void {
  mayoristaDateSchema.parse(today);
  if (input.saleId !== invoice.saleId || invoice.identityConflict || !invoice.editable) throw new RentabilidadError('MAYORISTA_IDENTITY_QUARANTINED', 409);
  if (invoice.baseCents === null || !Number.isSafeInteger(invoice.baseCents)) throw new RentabilidadError('MAYORISTA_BASE_UNKNOWN', 409);
  if (input.manualCost) {
    if (input.manualCost.date > today) throw new RentabilidadError('MAYORISTA_REAL_DATE_REQUIRED');
    if (input.manualCost.amountCents !== 0 && Math.sign(input.manualCost.amountCents) !== Math.sign(invoice.baseCents)) throw new RentabilidadError('MAYORISTA_COST_SIGN_INCOMPATIBLE');
  }
}
export function assertMayoristaHead(input: MayoristaSaveInput, current: MayoristaOverride | null): void {
  if (input.expectedVersion !== (current?.version ?? 0) || input.expectedHash !== (current?.hash ?? null)) throw new RentabilidadError('MAYORISTA_VERSION_CONFLICT', 409);
}
export function sameMayoristaState(input: MayoristaSaveInput, current: MayoristaOverride | null, invoice: MayoristaInvoice): boolean {
  return current !== null && current.invoiceFingerprint === mayoristaInvoiceFingerprint(invoice)
    && sourceHash({ mode: input.mode, manualCost: input.manualCost, reason: input.reason }) === sourceHash({ mode: current.mode, manualCost: current.manualCost, reason: current.reason });
}
/** Signed integer half-away-from-zero rounding; estimated 92% BASE, never a confirmed purchase requirement. */
export function resolveMayoristaCost(baseCents: number, idCliente: number | null, override: MayoristaOverride | null = null) {
  if (!Number.isSafeInteger(baseCents)) throw new RentabilidadError('MAYORISTA_BASE_UNKNOWN', 409);
  const active = override?.mode === 'ON' || override?.mode !== 'OFF' && isAutomaticMayorista(idCliente);
  if (!active) return { active: false, costCents: null, marginCents: null, status: null, label: null };
  const manual = override?.manualCost;
  if (manual && manual.amountCents !== 0 && Math.sign(manual.amountCents) !== Math.sign(baseCents)) throw new RentabilidadError('MAYORISTA_COST_SIGN_INCOMPATIBLE');
  const absolute = BigInt(Math.abs(baseCents));
  const costCents = manual?.amountCents ?? Number((absolute * BigInt(92) + BigInt(50)) / BigInt(100)) * Math.sign(baseCents);
  const marginCents = baseCents - costCents;
  if (!Number.isSafeInteger(marginCents)) throw new RentabilidadError('MAYORISTA_AMOUNT_OVERFLOW');
  return { active: true, costCents, marginCents, status: manual ? 'REAL' as const : 'ESTIMADO' as const, label: manual ? MAYORISTA_MANUAL_LABEL : 'ESTIMADO (92% BASE)' };
}
