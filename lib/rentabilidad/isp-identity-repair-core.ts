/** Núcleo puro. No BD/red/sesión/ALS. Las fixtures de tests no son evidencia de producción. */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { normalizeIspInvoice } from '@/lib/finanzas/sync-jobs/providers/isp/isp-issued-invoice-provider';
import type { SyncSourceItem } from '@/lib/finanzas/sync-jobs/types';

export const IDENTITY_REPAIR_SCHEMA = 'isp-identity-repair-v1' as const;
export const INST140_TARGET = Object.freeze({
  facturaId: 91495, ispGestionId: 54712,
  facturaEmitidaId: 'b7f1037f-f43a-4756-a0a2-93b1bfa3b6f2',
  idCliente: 2022, codigoCliente: '000168', nombre: 'GRUP PICBER, S.L.',
});
export type IdentityRepairTarget = Readonly<{
  facturaId: number; ispGestionId: number; facturaEmitidaId: string;
  idCliente: number; codigoCliente: string; nombre: string;
}>;
export const FACTURA_REPAIR_SELECT = {
  id: true, ispGestionId: true, serieFactura: true, numeroDocumento: true, documento: true,
  fecha: true, idCliente: true, codigoCliente: true, nombreCompleto: true, nifCif: true,
  base: true, totalImpuesto: true, total: true, situacion: true, totalPendiente: true,
  ejercicio: true, remesaId: true, createdAt: true, updatedAt: true,
} as const satisfies Prisma.FacturaSelect;
export const EMITIDA_REPAIR_SELECT = {
  id: true, cliente: true, cif: true, numFactura: true, serie: true, fecha: true,
  fechaVencimiento: true, base: true, tipoIva: true, importeIva: true, tipoIrpf: true,
  importeIrpf: true, total: true, concepto: true, lineas: true, estado: true, imputacion: true,
  formaCobro: true, importeCobrado: true, fechaCobro: true, remesaRef: true,
  origenSistema: true, idExterno: true, facturaISPId: true, proyectoSingularId: true,
  createdAt: true, updatedAt: true,
} as const satisfies Prisma.FacturaEmitidaSelect;
export type RepairFactura = Prisma.FacturaGetPayload<{ select: typeof FACTURA_REPAIR_SELECT }>;
export type RepairEmitida = Prisma.FacturaEmitidaGetPayload<{ select: typeof EMITIDA_REPAIR_SELECT }>;
export type RepairState = Readonly<{ factura: RepairFactura; emitida: RepairEmitida }>;
/** Acreditada por el llamador servidor mediante lecturas RO reales. Estos metadatos
 * no autentican por sí mismos una fuente; no exponer este tipo como body HTTP. */
export type AccreditedIdentitySource = Readonly<{
  invoice: SyncSourceItem;
  evidence: Readonly<{ reference: string; retrievedAt: string }>;
}>;
export class IdentityRepairError extends Error {
  readonly status = 409;
  constructor(readonly code: string) { super(code); this.name = 'IdentityRepairError'; }
}
export function repairFail(code: string): never { throw new IdentityRepairError(code); }
function nonempty(v: unknown): v is string { return typeof v === 'string' && v.trim().length > 0; }
export function canonicalRepairValue(v: unknown): any {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v instanceof Date && Number.isFinite(v.getTime())) return v.toISOString();
  if (Array.isArray(v)) return v.map(canonicalRepairValue);
  if (v && typeof v === 'object') {
    // Decimal de Prisma; no redondeo ni conversión a Float al hacer CAS.
    if (typeof (v as any).toFixed === 'function' && typeof (v as any).toString === 'function') return String(v);
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonicalRepairValue((v as any)[k])]));
  }
  return repairFail('IDENTITY_REPAIR_INVALID_HASH_INPUT');
}
export function repairHash(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalRepairValue(v))).digest('hex');
}
export function stateHash(state: RepairState): string { return repairHash(state); }
function content(state: RepairState) {
  const { updatedAt: _f, ...factura } = state.factura;
  const { updatedAt: _e, ...emitida } = state.emitida;
  return { factura, emitida };
}
export function contentHash(state: RepairState): string { return repairHash(content(state)); }
export function validateAccreditedSource(raw: AccreditedIdentitySource, target: IdentityRepairTarget) {
  const invoice = normalizeIspInvoice(raw.invoice), e = raw.evidence;
  if (!Number.isSafeInteger(target.facturaId) || target.facturaId < 1
    || !Number.isSafeInteger(target.ispGestionId) || target.ispGestionId < 1
    || !nonempty(target.facturaEmitidaId) || !nonempty(target.nombre)
    || !Number.isSafeInteger(target.idCliente) || target.idCliente < 1 || !nonempty(target.codigoCliente)) repairFail('IDENTITY_REPAIR_TARGET_INVALID');
  if (invoice.nombreCompleto !== target.nombre || !nonempty(invoice.nifCif) || invoice.ispGestionId !== target.ispGestionId
    || invoice.idCliente !== target.idCliente || invoice.codigoCliente !== target.codigoCliente) repairFail('IDENTITY_REPAIR_SOURCE_IDENTITY_MISMATCH');
  if (!e || !nonempty(e.reference)
    || typeof e.retrievedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(e.retrievedAt)
    || !Number.isFinite(Date.parse(e.retrievedAt))) repairFail('IDENTITY_REPAIR_EVIDENCE_REQUIRED');
  // Copy only known fields. No payment/status/bank fields enter this module's evidence.
  const accredited = { invoice: invoice.source, customer: { idCliente: invoice.idCliente, codigo: invoice.codigoCliente, nombre: invoice.nombreCompleto, nifCif: invoice.nifCif! },
    evidence: { reference: e.reference, retrievedAt: e.retrievedAt } };
  return { invoice, customer: accredited.customer, evidence: accredited.evidence, sourceHash: repairHash(accredited) };
}
export type IdentityRepairPlan = ReturnType<typeof planIdentityRepair>;
/** Reusable for an explicitly authorised pair only; never expands by operation/customer. */
export function planIdentityRepair(target: IdentityRepairTarget, raw: AccreditedIdentitySource, before: RepairState) {
  const source = validateAccreditedSource(raw, target), f = before.factura, fi = before.emitida, i = source.invoice;
  if (!f || !fi || f.id !== target.facturaId || f.ispGestionId !== target.ispGestionId
    || fi.id !== target.facturaEmitidaId || fi.origenSistema !== 'ISPGestion'
    || fi.idExterno !== String(target.ispGestionId) || (fi.facturaISPId !== null && fi.facturaISPId !== target.facturaId)) repairFail('IDENTITY_REPAIR_LOCAL_IDENTITY_MISMATCH');
  // The eight non-customer fiscal fields must already agree EXACTLY between
  // the two representations and source. Null concepto cannot silently become ''.
  const base = Number(f.base), iva = Number(f.totalImpuesto), total = Number(f.total);
  const tipoIva = base === 0 ? 0 : Number(((iva / base) * 100).toFixed(8));
  if (![base, iva, total, tipoIva].every(Number.isFinite)
    || f.serieFactura !== i.serieFactura || f.numeroDocumento !== i.numeroDocumento
    || f.documento !== i.documento || f.fecha.getTime() !== i.fecha.getTime()
    || base !== i.baseCents / 100 || iva !== i.ivaCents / 100 || total !== i.totalCents / 100
    || fi.numFactura !== f.numeroDocumento || fi.serie !== f.serieFactura || fi.fecha.getTime() !== f.fecha.getTime()
    || fi.base !== base || fi.tipoIva !== tipoIva || fi.importeIva !== iva || fi.total !== total
    || fi.concepto !== String(f.documento || '')) repairFail('IDENTITY_REPAIR_NON_IDENTITY_DRIFT');
  // Customer ID/code are source identity, NOT invoice identifiers or CRM links.
  // The full locked preimage is CAS-approved before these four fields can change.
  const facturaData = { idCliente: source.customer.idCliente, codigoCliente: source.customer.codigo,
    nombreCompleto: source.customer.nombre, nifCif: source.customer.nifCif } satisfies Prisma.FacturaUpdateInput;
  const emitidaData = {
    cliente: source.customer.nombre, cif: source.customer.nifCif,
    numFactura: fi.numFactura, serie: fi.serie, fecha: fi.fecha,
    base: fi.base, tipoIva: fi.tipoIva, importeIva: fi.importeIva, total: fi.total, concepto: fi.concepto,
  } satisfies Prisma.FacturaEmitidaUpdateInput;
  const facturaChanged = f.idCliente !== facturaData.idCliente || f.codigoCliente !== facturaData.codigoCliente
    || f.nombreCompleto !== facturaData.nombreCompleto || f.nifCif !== facturaData.nifCif;
  const emitidaChanged = fi.cliente !== emitidaData.cliente || fi.cif !== emitidaData.cif;
  const expectedAfter: RepairState = { factura: { ...f, ...facturaData }, emitida: { ...fi, ...emitidaData } };
  return { target, beforeHash: stateHash(before), sourceHash: source.sourceHash, evidence: source.evidence,
    sourceInvoiceHash: i.sourceHash, customer: source.customer, facturaData, emitidaData,
    facturaChanged, emitidaChanged, changed: facturaChanged || emitidaChanged,
    expectedAfterContentHash: contentHash(expectedAfter) };
}
export function assertRepairAfter(plan: IdentityRepairPlan, after: RepairState): void {
  if (contentHash(after) !== plan.expectedAfterContentHash) repairFail('IDENTITY_REPAIR_POSTCONDITION_FAILED');
}
export function repairAuditId(expectedHash: string, sourceHash: string, target: IdentityRepairTarget, motivo = 'ISP manda'): string {
  if (!/^[a-f0-9]{64}$/.test(expectedHash)) repairFail('IDENTITY_REPAIR_EXPECTED_HASH_REQUIRED');
  return `ispid_${repairHash({ schema: IDENTITY_REPAIR_SCHEMA, expectedHash, sourceHash, target, motivo })}`;
}
export function assertRepairCas(expectedHash: string, state: RepairState): void {
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || stateHash(state) !== expectedHash) repairFail('IDENTITY_REPAIR_CAS_CONFLICT');
}
