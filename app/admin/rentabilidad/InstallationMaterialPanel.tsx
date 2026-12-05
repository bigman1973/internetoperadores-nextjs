'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { InstallationMaterialPilot, InstallationMaterialRow, InstallationDecision, MaterialAllocation, MaterialLine, ParsedMaterialLines, MaterialCandidate } from '@/lib/rentabilidad/instalaciones-material-core';
import type { getInstallationMaterialPilot, getInstallationMaterialDetail, previewInstallationMaterial } from '@/lib/rentabilidad/instalaciones-material-store';
import type { InstallationMaterialIspDTO, InstallationMaterialIspInvoice } from '@/lib/rentabilidad/instalaciones-material-isp';
import { buildInstallationMaterialProposals, installationMaterialProposalAllocation, type InstallationMaterialProposals, type InstallationMaterialProposal } from '@/lib/rentabilidad/instalaciones-material-propuestas';
import type { SaleCostCoverage } from '@/lib/rentabilidad/instalaciones-estimacion';

type PilotDTO = Awaited<ReturnType<typeof getInstallationMaterialPilot>>;
type DetailDTO = Awaited<ReturnType<typeof getInstallationMaterialDetail>>;
type PreviewDTO = Awaited<ReturnType<typeof previewInstallationMaterial>>;
type PurchaseDTO = DetailDTO['allPurchasesSearch']['purchases'][number];
export interface MaterialAllocationForm { purchaseId: string; purchaseLineKey: string | null; saleLineKey: string | null; amount: string; quantity: string; }
export interface InstallationMaterialForm { allocations: MaterialAllocationForm[]; materialComplete: boolean; reason: string; coveredSaleBase?: string; saleCoverageEvidence?: string; }
export interface MaterialPlanPayload { action: 'INSTALACIONES_MATERIAL_SIMULAR'; saleId: string; allocations: MaterialAllocation[]; materialComplete: boolean; reason: string; expectedVersion: number; expectedHash: string | null; saleCostCoverage?: SaleCostCoverage; }
export interface InstallationPreview { payload: MaterialPlanPayload; result: PreviewDTO; }
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const hashValid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const nullableCents = (v: unknown): v is number | null => v === null || integer(v);
const nullablePercent = (v: unknown): v is number | null => v === null || typeof v === 'number' && Number.isFinite(v);
function validSourceDate(v: unknown): v is string { return typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v; }
export function isInstallationSaleId(v: unknown): v is string { return typeof v === 'string' && /^factura:[1-9]\d{0,9}$/.test(v) && Number(v.slice(8)) <= 2147483647; }
/** Decimal BASE exacto: sin parseFloat, exponentes, miles ni redondeos. */
export function installationDecimalCents(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d+(?:[.,]\d{1,2})?$/.test(v) || v.length > 24) return null;
  const [whole, fraction = ''] = v.split(/[.,]/), cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  return cents > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(cents);
}
export function installationQuantity(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{1,18}(?:[.,]\d{1,12})?$/.test(v)) return null;
  const [whole, fraction = ''] = v.split(/[.,]/), tail = fraction.replace(/0+$/, '');
  if (BigInt(whole) === BigInt(0) && !tail) return null;
  return `${BigInt(whole)}${tail ? `.${tail}` : ''}`;
}
function centsText(v: number): string { const n = BigInt(v), a = n < BigInt(0) ? -n : n; return `${n < BigInt(0) ? '-' : ''}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, '0')}`; }
export function installationMoney(v: unknown): string { return integer(v) ? `${centsText(v).replace('.', ',')} €` : 'Pendiente'; }
export function installationPercent(v: unknown): string { return typeof v === 'number' && Number.isFinite(v) ? `${v.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %` : 'Pendiente'; }
/** Porcentaje de BASE de compra. NUNCA cobertura de instalación. */
export function installationAssignedPct(amountCents: number | null, baseCents: number | null): number | null {
  if (!integer(amountCents) || amountCents < 0 || !integer(baseCents) || baseCents <= 0) return null;
  return Number(BigInt(amountCents) * BigInt(10000) / BigInt(baseCents)) / 100;
}
export function installationPurchaseHref(id: string): string { return `/admin/finanzas/facturas/${encodeURIComponent(id)}`; }
function readAllocation(v: unknown): MaterialAllocation {
  const identifier = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/.test(s);
  if (!record(v) || !identifier(v.purchaseId) || !(v.purchaseLineKey === null || identifier(v.purchaseLineKey)) || !(v.saleLineKey === null || identifier(v.saleLineKey)) || !integer(v.amountCents) || v.amountCents <= 0 || !(v.quantity === null || typeof v.quantity === 'string' && installationQuantity(v.quantity) !== null)) throw new Error('Asignación no verificable. Recarga antes de continuar.');
  return { purchaseId: v.purchaseId, purchaseLineKey: v.purchaseLineKey as string | null, saleLineKey: v.saleLineKey as string | null, amountCents: v.amountCents, quantity: v.quantity as string | null };
}
export function installationFormFromCurrent(current: InstallationDecision | null): InstallationMaterialForm {
  return { allocations: (current?.allocations ?? []).map(a => ({ purchaseId: a.purchaseId, purchaseLineKey: a.purchaseLineKey, saleLineKey: a.saleLineKey, amount: centsText(a.amountCents), quantity: a.quantity ?? '' })), materialComplete: current?.materialComplete ?? false, reason: '', ...(current?.saleCostCoverage ? { coveredSaleBase:centsText(current.saleCostCoverage.coveredBaseCents), saleCoverageEvidence:current.saleCostCoverage.evidence } : {}) };
}
export function installationCanDeclareComplete(form: InstallationMaterialForm): boolean {
  return form.allocations.some(row => {
    const cents = installationDecimalCents(row.amount);
    if (cents === null || cents <= 0 || row.quantity !== '' && (row.purchaseLineKey === null || installationQuantity(row.quantity) === null)) return false;
    try { readAllocation({ purchaseId: row.purchaseId, purchaseLineKey: row.purchaseLineKey, saleLineKey: row.saleLineKey, amountCents: cents, quantity: row.quantity === '' ? null : installationQuantity(row.quantity) }); return true; }
    catch { return false; }
  });
}
export function prepareInstallationSimulation(saleId: string, current: InstallationDecision | null, form: InstallationMaterialForm): MaterialPlanPayload {
  if (!isInstallationSaleId(saleId)) throw new Error('Selecciona una instalación nativa válida.');
  if (current && (current.saleId !== saleId || !integer(current.version) || current.version < 1 || current.version > 2147483646 || !hashValid(current.hash))) throw new Error('Versión o hash inválido. Recarga la instalación.');
  if (typeof form.materialComplete !== 'boolean') throw new Error('Confirma explícitamente la completitud del material.');
  if (typeof form.reason !== 'string' || !form.reason.trim() || form.reason.trim().length > 2000) throw new Error('Motivo obligatorio (máximo 2000 caracteres).');
  if (!Array.isArray(form.allocations) || form.allocations.length > 50) throw new Error('Plan de asignaciones inválido (máximo 50).');
  const seen = new Set<string>();
  const allocations = form.allocations.map(row => {
    const amountCents = installationDecimalCents(row.amount);
    if (amountCents === null || amountCents <= 0) throw new Error('Importe BASE sin IVA inválido: positivo y exacto, hasta dos decimales, sin miles.');
    const quantity = row.quantity === '' ? null : installationQuantity(row.quantity);
    if (row.quantity !== '' && quantity === null) throw new Error('Cantidad inválida: decimal positivo con hasta 12 decimales.');
    if (quantity !== null && row.purchaseLineKey === null) throw new Error('La cantidad requiere un ítem de compra; para compra entera deja la cantidad vacía.');
    const allocation = readAllocation({ purchaseId: row.purchaseId, purchaseLineKey: row.purchaseLineKey, saleLineKey: row.saleLineKey, amountCents, quantity });
    const key = JSON.stringify([allocation.purchaseId, allocation.purchaseLineKey, allocation.saleLineKey]);
    if (seen.has(key)) throw new Error('Asignación duplicada: combina el importe o selecciona otra línea.');
    seen.add(key); return allocation;
  });
  if (form.materialComplete && !allocations.length) throw new Error('Material completo requiere al menos una asignación positiva válida. Un plan vacío sólo puede quedar pendiente.');
  let saleCostCoverage:SaleCostCoverage|undefined;
  if (form.coveredSaleBase || form.saleCoverageEvidence) {
    const coveredBaseCents=installationDecimalCents(form.coveredSaleBase), evidence=form.saleCoverageEvidence?.trim() ?? '';
    if (!coveredBaseCents || evidence.length<10 || evidence.length>2000 || !allocations.length) throw new Error('Cobertura de venta: indica BASE positiva acreditada, compras y evidencia de todos los costes de esa parte (mínimo 10 caracteres).');
    saleCostCoverage={coveredBaseCents,evidence,scope:'ALL_COSTS_OF_SALE_SLICE'};
  }
  return { action: 'INSTALACIONES_MATERIAL_SIMULAR', saleId, allocations, materialComplete: form.materialComplete, reason: form.reason.trim(), expectedVersion: current?.version ?? 0, expectedHash: current?.hash ?? null, ...(saleCostCoverage ? {saleCostCoverage} : {}) };
}
function readLines(v: unknown): ParsedMaterialLines {
  if (!record(v) || !Array.isArray(v.lines) || !['KNOWN', 'UNKNOWN'].includes(String(v.status)) || !strings(v.issues) || !nullableCents(v.baseCents) || !nullableCents(v.detailCents) || typeof v.reconciled !== 'boolean') throw new Error('Detalle de material no verificable. Recarga.');
  const lines = v.lines.map((l): MaterialLine => {
    if (!record(l) || typeof l.key !== 'string' || !integer(l.index) || !(l.description === null || typeof l.description === 'string') || !(l.reference === null || typeof l.reference === 'string') || !(l.quantity === null || typeof l.quantity === 'string') || !nullableCents(l.amountCents) || !nullableCents(l.unitPriceCents) || !['MATERIAL', 'SERVICE', 'UNKNOWN'].includes(String(l.kind)) || !strings(l.issues)) throw new Error('Línea no verificable. Recarga.');
    return { key: l.key, index: l.index, description: l.description as string | null, reference: l.reference as string | null, specificReference: l.specificReference === true, quantity: l.quantity as string | null, unitPriceCents: l.unitPriceCents, amountCents: l.amountCents, kind: l.kind as MaterialLine['kind'], issues: [...l.issues] };
  });
  return { lines, status: v.status as ParsedMaterialLines['status'], issues: [...v.issues], reconciled: v.reconciled, baseCents: v.baseCents, detailCents: v.detailCents };
}
function readDecision(v: unknown, saleId: string): InstallationDecision {
  if (!record(v) || v.saleId !== saleId || !integer(v.version) || v.version < 1 || !hashValid(v.hash) || !integer(v.actorId) || typeof v.recordedAt !== 'string' || typeof v.reason !== 'string' || typeof v.materialComplete !== 'boolean' || !Array.isArray(v.allocations) || !hashValid(v.saleFingerprint) || !record(v.purchaseFingerprints) || !Object.values(v.purchaseFingerprints).every(hashValid)) throw new Error('Historial o versión no verificables. Recarga.');
  if (v.saleCostCoverage !== undefined && (!record(v.saleCostCoverage) || !integer(v.saleCostCoverage.coveredBaseCents) || v.saleCostCoverage.coveredBaseCents<=0 || v.saleCostCoverage.scope!=='ALL_COSTS_OF_SALE_SLICE' || typeof v.saleCostCoverage.evidence!=='string' || v.saleCostCoverage.evidence.trim().length<10 || v.saleCostCoverage.evidence.length>2000)) throw new Error('Evidencia de cobertura de venta no verificable.');
  return { saleId, allocations: v.allocations.map(readAllocation), materialComplete: v.materialComplete, reason: v.reason, version: v.version, hash: v.hash, actorId: v.actorId, recordedAt: v.recordedAt, saleFingerprint: v.saleFingerprint, purchaseFingerprints: Object.fromEntries(Object.entries(v.purchaseFingerprints).map(([k, h]) => [k, h as string])), ...(v.saleCostCoverage ? {saleCostCoverage:v.saleCostCoverage as SaleCostCoverage} : {}) };
}
export function readInstallationPilot(v: unknown): PilotDTO {
  if (!record(v) || v.schema !== 'instalaciones-material-20261204-v1' || !record(v.scope) || v.scope.year !== 2026 || v.scope.limit !== 15 || v.scope.series !== 'INST' || v.scope.noMayorista !== true || v.scope.marginBasis !== 'TRAS_MATERIAL_SIN_PERSONAL' || v.scope.companyMargin !== null || !Array.isArray(v.pilot15) || v.pilot15.length > 15 || !record(v.totals) || !hashValid(v.sourceHash) || !record(v.references) || !strings(v.notes)) throw new Error('Piloto no verificable o fuera de alcance. Recarga.');
  const rows = v.pilot15.map((r: unknown) => {
    if (!record(r) || !record(r.sale) || !isInstallationSaleId(r.sale.saleId) || typeof r.sale.number !== 'string' || typeof r.sale.date !== 'string' || typeof r.sale.clientName !== 'string' || r.sale.identityConflict !== false || [1969, 1851, 1967].includes(Number(r.sale.idCliente)) || !integer(r.revenueCents) || r.revenueCents <= 0 || !integer(r.knownCostCents) || !nullableCents(r.costCents) || !nullableCents(r.fullMaterialCostCents) || !nullableCents(r.marginAfterMaterialCents) || !(r.coveragePct === null || typeof r.coveragePct === 'number' && r.coveragePct >= 0 && r.coveragePct <= 100) || typeof r.materialComplete !== 'boolean' || !Array.isArray(r.allocations) || !Array.isArray(r.candidates)) throw new Error('Instalación no verificable.');
    if (!validSourceDate(r.sale.date) || !r.sale.date.startsWith('2026-') || !(typeof r.sale.series === 'string' && /^INST(?:26|2026)?$/.test(r.sale.series) || /^INST(?:26|2026)\//.test(r.sale.number)) || !nullablePercent(r.marginAfterMaterialPct)) throw new Error('Instalación fuera del alcance INST 2026.');
    if (!r.materialComplete && (r.costCents !== null || r.fullMaterialCostCents !== null || r.marginAfterMaterialCents !== null || r.marginAfterMaterialPct !== null)) throw new Error('Material pendiente: no admite coste completo o margen inventado.');
    return { ...r, lines: readLines(r.lines), allocations: r.allocations.map(readAllocation) } as InstallationMaterialRow;
  });
  for (const key of ['pilotRevenueCents', 'knownCostCents', 'pilotCount', 'outsidePilotCount', 'pendingCount', 'completeCount']) if (!integer(v.totals[key])) throw new Error('Resumen del piloto no verificable.');
  for (const key of ['costCents', 'fullMaterialCostCents', 'marginAfterMaterialCents']) if (!nullableCents(v.totals[key])) throw new Error('Resumen del piloto no verificable.');
  if (integer(v.totals.pendingCount) && v.totals.pendingCount > 0 && (v.totals.costCents !== null || v.totals.fullMaterialCostCents !== null || v.totals.marginAfterMaterialCents !== null)) throw new Error('Piloto pendiente: coste completo y margen deben ser null.');
  if (!nullablePercent(v.totals.coveragePct) || typeof v.totals.coveragePct === 'number' && (v.totals.coveragePct < 0 || v.totals.coveragePct > 100)) throw new Error('Cobertura del piloto no verificable.');
  for (let i = 1; i < rows.length; i++) if (rows[i].revenueCents > rows[i - 1].revenueCents) throw new Error('Ranking del piloto fuera de orden de mayor importe.');
  if (v.totals.pilotCount !== rows.length || new Set(rows.map(r => r.sale.saleId)).size !== rows.length) throw new Error('Alcance del piloto no verificable.');
  return { ...v, pilot15: rows } as PilotDTO;
}
export function readInstallationDetail(v: unknown, saleId: string): DetailDTO {
  if (!record(v) || !record(v.sale) || v.sale.saleId !== saleId || !Array.isArray(v.candidates) || !Array.isArray(v.history) || v.history.length > 50 || !Object.prototype.hasOwnProperty.call(v, 'current') || !record(v.allPurchasesSearch) || !Array.isArray(v.allPurchasesSearch.purchases) || v.allPurchasesSearch.purchases.length > 50 || !integer(v.allPurchasesSearch.page) || v.allPurchasesSearch.page < 0 || v.allPurchasesSearch.limit !== 50 || typeof v.allPurchasesSearch.hasMore !== 'boolean' || typeof v.hasMoreHistory !== 'boolean' || !hashValid(v.sourceHash)) throw new Error('Detalle o catálogo no verificable. Recarga.');
  const purchases = v.allPurchasesSearch.purchases.map((p: unknown) => {
    if (!record(p) || typeof p.id !== 'string' || typeof p.provider !== 'string' || typeof p.date !== 'string' || !nullableCents(p.baseCents) || !integer(p.reservedCents) || !strings(p.blockedReasons) || typeof p.state !== 'string' || typeof p.quality !== 'string' || !hashValid(p.fingerprint)) throw new Error('Compra no verificable. Recarga.');
    if (p.proposalReservations !== undefined && (!Array.isArray(p.proposalReservations) || p.proposalReservations.some(r => !record(r) || !isInstallationSaleId(r.saleId) || !(r.purchaseLineKey === null || typeof r.purchaseLineKey === 'string') || !integer(r.amountCents) || r.amountCents <= 0 || !(r.quantity === null || typeof r.quantity === 'string' && installationQuantity(r.quantity) !== null)))) throw new Error('Reservas globales de compra no verificables. Recarga.');
    return { ...p, lines: readLines(p.lines) } as PurchaseDTO;
  });
  for (const c of v.candidates) if (!record(c) || c.saleId !== saleId || typeof c.purchaseId !== 'string' || typeof c.score !== 'number' || !strings(c.evidence) || !strings(c.missingEvidence) || !strings(c.blockedReasons)) throw new Error('Evidencia candidata no verificable.');
  return { ...v, lines: readLines(v.lines), current: v.current === null ? null : readDecision(v.current, saleId), history: v.history.map(h => readDecision(h, saleId)), allPurchasesSearch: { ...v.allPurchasesSearch, purchases } } as unknown as DetailDTO;
}
export class InstallationMaterialRequestError extends Error {
  constructor(public status: number) { super(status === 403 ? 'Permiso denegado (403). Sólo el owner activo, Víctor, autorizado por el servidor puede revisar y guardar. No se ha confirmado ningún guardado.' : status === 409 ? 'Conflicto de versión o fuentes (409). Recargar es obligatorio: revisa y simula de nuevo. No se reintentará automáticamente.' : `Solicitud no confirmada (${status}). Recarga antes de continuar.`); }
}
async function jsonRequest(url: string, init: RequestInit, request: typeof fetch): Promise<unknown> {
  const response = await request(url, { ...init, credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new InstallationMaterialRequestError(response.status);
  return response.json();
}
export async function fetchInstallationPilot(year: string, request: typeof fetch = fetch): Promise<PilotDTO> {
  if (year !== '2026') throw new Error('Este piloto sólo está disponible para el año 2026; no se amplía a otros años o trimestres.');
  return readInstallationPilot(await jsonRequest(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'instalaciones-material', year })}`, { method: 'GET' }, request));
}
function ispKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}
/** Strict allowlist: never retain a response envelope/client/raw/extra property. */
export function readInstallationMaterialIsp(value: unknown): InstallationMaterialIspDTO {
  const invalid = () => new Error('Lectura ISP no verificable. No se ha aplicado material ni coste; no se reintentará automáticamente.');
  const text = (v: unknown, max: number): v is string | null => v === null || typeof v === 'string' && v.length <= max && !/[<>\x00-\x1f\x7f]/.test(v);
  const decimal = (v: unknown): v is string | null => v === null || typeof v === 'string' && v.length <= 20 && /^-?(?:0|[1-9]\d{0,11})(?:[.,]\d{1,6})?$/.test(v);
  if (!ispKeys(value, ['schema', 'scope', 'status', 'costStatus', 'costCents', 'invoices', 'counters'])
    || value.schema !== 'instalaciones-material-isp-20261205-v1' || value.costStatus !== 'PENDING' || value.costCents !== null
    || !ispKeys(value.scope, ['year', 'limit', 'series', 'noMayorista', 'readOnly', 'concurrency', 'retries'])
    || value.scope.year !== 2026 || value.scope.limit !== 15 || value.scope.series !== 'INST' || value.scope.noMayorista !== true
    || value.scope.readOnly !== true || value.scope.concurrency !== 2 || value.scope.retries !== 0
    || !Array.isArray(value.invoices) || value.invoices.length !== 15
    || !ispKeys(value.counters, ['expected', 'attempted', 'succeeded', 'failed', 'lines', 'pendingCost'])) throw invalid();
  const invoices = value.invoices.map((row: unknown): InstallationMaterialIspInvoice => {
    if (!ispKeys(row, ['saleId', 'number', 'date', 'baseCents', 'status', 'detailState', 'lines', 'costStatus', 'costCents', 'errorCode'])
      || !isInstallationSaleId(row.saleId) || typeof row.number !== 'string' || !/^INST26\/[1-9]\d{0,11}$/.test(row.number)
      || !validSourceDate(row.date) || !row.date.startsWith('2026-') || !integer(row.baseCents) || row.baseCents <= 0
      || row.costStatus !== 'PENDING' || row.costCents !== null || !Array.isArray(row.lines) || row.lines.length > 1000) throw invalid();
    if (row.status === 'ERROR') {
      if (row.detailState !== null || row.lines.length !== 0 || !['ISP_READ_FAILED', 'ISP_RESPONSE_INVALID', 'ISP_IDENTITY_MISMATCH', 'ISP_LINES_INVALID'].includes(String(row.errorCode))) throw invalid();
    } else if (row.status !== 'READ' || row.errorCode !== null || !['ABSENT', 'NULL', 'EMPTY', 'PRESENT'].includes(String(row.detailState))
      || (row.detailState === 'PRESENT') !== (row.lines.length > 0)) throw invalid();
    const lines = row.lines.map((line: unknown) => {
      if (!ispKeys(line, ['description', 'reference', 'quantityText', 'unitPriceText', 'importeRemesarText', 'priceCostText', 'priceCostBasis', 'source'])
        || !text(line.description, 1000) || !text(line.reference, 120) || !decimal(line.quantityText) || !decimal(line.unitPriceText)
        || !decimal(line.importeRemesarText) || !decimal(line.priceCostText) || line.priceCostBasis !== 'UNKNOWN' || line.source !== 'ISP') throw invalid();
      return { description: line.description, reference: line.reference, quantityText: line.quantityText, unitPriceText: line.unitPriceText,
        importeRemesarText: line.importeRemesarText, priceCostText: line.priceCostText, priceCostBasis: 'UNKNOWN' as const, source: 'ISP' as const };
    });
    return { saleId: row.saleId, number: row.number, date: row.date, baseCents: row.baseCents, status: row.status as InstallationMaterialIspInvoice['status'],
      detailState: row.detailState as InstallationMaterialIspInvoice['detailState'], lines, costStatus: 'PENDING', costCents: null,
      errorCode: row.errorCode as InstallationMaterialIspInvoice['errorCode'] };
  });
  if (new Set(invoices.map(row => row.saleId)).size !== 15 || new Set(invoices.map(row => row.number)).size !== 15) throw invalid();
  const succeeded = invoices.filter(row => row.status === 'READ').length, lineCount = invoices.reduce((sum, row) => sum + row.lines.length, 0);
  const status = succeeded === 15 ? 'COMPLETE' : succeeded === 0 ? 'FAILED' : 'PARTIAL';
  if (value.status !== status || value.counters.expected !== 15 || value.counters.attempted !== 15 || value.counters.succeeded !== succeeded
    || value.counters.failed !== 15 - succeeded || value.counters.lines !== lineCount || value.counters.pendingCost !== 15) throw invalid();
  return { schema: 'instalaciones-material-isp-20261205-v1', scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true, concurrency: 2, retries: 0 },
    status, costStatus: 'PENDING', costCents: null, invoices, counters: { expected: 15, attempted: 15, succeeded, failed: 15 - succeeded, lines: lineCount, pendingCost: 15 } };
}
export async function fetchInstallationMaterialIsp(year: string, request: typeof fetch = fetch): Promise<InstallationMaterialIspDTO> {
  if (year !== '2026') throw new Error('La lectura ISP sólo está disponible para las 15 INST de 2026.');
  return readInstallationMaterialIsp(await jsonRequest(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'instalaciones-material-isp', year })}`, { method: 'GET' }, request));
}
export async function fetchInstallationDetail(year: string, saleId: string, q = '', page = 0, request: typeof fetch = fetch): Promise<DetailDTO> {
  if (year !== '2026' || !isInstallationSaleId(saleId) || q.trim().length > 120 || !integer(page) || page < 0 || page > 99999) throw new Error('Búsqueda, año o instalación no válidos.');
  return readInstallationDetail(await jsonRequest(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'instalaciones-material', year, saleId, q: q.trim(), page: String(page) })}`, { method: 'GET' }, request), saleId);
}
function planKey(plan: { saleId: string; allocations: MaterialAllocation[]; materialComplete: boolean; reason: string; saleCostCoverage?: SaleCostCoverage }): string {
  return JSON.stringify({ saleId: plan.saleId, allocations: plan.allocations.map(a => readAllocation(a)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), materialComplete: plan.materialComplete, reason: plan.reason, ...(plan.saleCostCoverage ? {saleCostCoverage:{coveredBaseCents:plan.saleCostCoverage.coveredBaseCents,evidence:plan.saleCostCoverage.evidence,scope:plan.saleCostCoverage.scope}} : {}) });
}
export async function simulateInstallationMaterial(payload: MaterialPlanPayload, request: typeof fetch = fetch): Promise<InstallationPreview> {
  const raw = await jsonRequest('/api/admin/rentabilidad/rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, request);
  if (!record(raw) || !hashValid(raw.previewHash) || !hashValid(raw.sourceHash) || !record(raw.plan) || !Array.isArray(raw.plan.allocations) || !record(raw.summary) || raw.summary.valid !== true || !integer(raw.summary.knownCostCents) || raw.summary.materialComplete !== payload.materialComplete || !Array.isArray(raw.summary.purchaseUsage) || raw.expectedVersion !== payload.expectedVersion || raw.expectedHash !== payload.expectedHash || planKey(raw.plan as PreviewDTO['plan']) !== planKey(payload)) throw new Error('Simulación no verificable: no se permite guardar. Recarga y revisa.');
  for (const usage of raw.summary.purchaseUsage) if (!record(usage) || typeof usage.purchaseId !== 'string' || !integer(usage.amountCents) || !integer(usage.reservedCents) || typeof usage.usagePct !== 'number' || !Number.isFinite(usage.usagePct) || usage.usagePct < 0 || usage.usagePct > 100) throw new Error('El uso global de compra no es verificable o supera el 100%.');
  return { payload, result: raw as unknown as PreviewDTO };
}
export function prepareInstallationSave(preview: InstallationPreview | null, currentPayload: MaterialPlanPayload) {
  if (!preview || JSON.stringify(preview.payload) !== JSON.stringify(currentPayload) || !hashValid(preview.result.sourceHash) || !hashValid(preview.result.previewHash)) throw new Error('Simula de nuevo el mismo plan antes de confirmar; cualquier cambio invalida la previsualización.');
  return { ...currentPayload, action: 'INSTALACIONES_MATERIAL_GUARDAR' as const, expectedSourceHash: preview.result.sourceHash, previewHash: preview.result.previewHash };
}
export async function saveInstallationMaterial(preview: InstallationPreview | null, payload: MaterialPlanPayload, request: typeof fetch = fetch): Promise<void> {
  const body = prepareInstallationSave(preview, payload);
  const result = await jsonRequest('/api/admin/rentabilidad/rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, request);
  if (!record(result) || result.ok !== true || result.requiresReload !== true) throw new Error('Respuesta de guardado no verificable. Recarga: no se confirma el resultado ni se reintenta.');
}
const fieldStyle = { display: 'block', width: '100%', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box', marginTop: 4 } as const;
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,220px),1fr))', gap: 12 } as const;
export function InstallationProposalView({ data, selectedSaleId, disabled, onSelect }: {
  data: InstallationMaterialProposals; selectedSaleId: string | null; disabled: boolean;
  onSelect: (proposal: InstallationMaterialProposal) => void;
}) {
  return <div className="note" aria-label="Propuestas de cruce de material" style={{ marginTop: 16 }}>
    <h3>Propuestas de líneas · sin confirmar</h3>
    <p>Catálogo parcial: {data.catalogueCount} compras ya leídas en esta revisión. Busca y pagina las recibidas para ampliar el cruce; no acredita el inventario completo. También faltan líneas de ventas fuera de las 15. Confianza heurística, no probabilidad ni vínculo inequívoco global.</p>
    <p>Escenario conservador: sólo pares sin alternativas ni inventario compartido en lo cargado. Importe de coste exclusivamente desde BASE de compra reconciliada, proporcional a unidades. Precio de venta, importe_remesar y precio_costo de base desconocida nunca se convierten en coste.</p>
    <div className="tablewrap" style={{ overflowX: 'auto', maxWidth: '100%' }} tabIndex={0} role="region" aria-label="Escenario propuesto por instalación"><table><thead><tr><th>Instalación</th><th>Ingreso BASE</th><th>Coste propuesto parcial</th><th>% líneas materiales cubiertas</th><th>Margen propuesto TRAS MATERIAL</th></tr></thead><tbody>{data.rows.map(row => <tr key={row.saleId}><td>{row.number}<div className="small">{row.candidates.length} pares · {row.materialLineCount} líneas materiales · {row.unknownLineCount} sin clasificar</div></td><td>{installationMoney(row.revenueCents)}</td><td>{installationMoney(row.proposedCostCents)}<div className="small">No confirmado · {row.status}</div></td><td>{installationPercent(row.coveragePct)}</td><td>{installationMoney(row.proposedMarginAfterMaterialCents)}<div className="small">Sólo escenario completo, no margen final</div></td></tr>)}</tbody></table></div>
    <p className="small">Cobertura técnica = media de la fracción de cantidad cubierta en cada línea material, con igual peso por línea. No suma unidades heterogéneas, no es cobertura por valor fiscal ni coste/ingreso. Líneas desconocidas o cantidades ausentes: pendiente. Un subtotal parcial no permite calcular margen completo. Ninguna cifra de esta propuesta cambia el coste confirmado ni el resumen financiero.</p>
    {data.rows.map(row => <details key={row.saleId} open={row.saleId === selectedSaleId}><summary>{row.number} · {row.candidates.length} propuestas revisables</summary>
      {row.warnings.length > 0 && <p>{row.warnings.join(' · ')}</p>}
      {!row.candidates.length && <p>Sin correspondencias acreditables en las compras cargadas. No significa coste cero; amplía el catálogo mediante búsqueda nativa.</p>}
      {row.candidates.map(c => <article key={c.id} style={{ marginTop: 12 }}><strong>Venta ISP línea {c.saleLineIndex + 1}: {c.saleDescription || 'Pendiente'}</strong><div><a href={installationPurchaseHref(c.purchaseId)}>Compra {c.purchaseId}</a> · {c.purchaseDescription || 'Descripción pendiente'} · Ref. {c.purchaseReference || 'Pendiente'}</div><p className="small">Confianza {c.confidence} · score {c.score} (no probabilidad) · Compra anterior {c.daysBeforeSale ?? 'Pendiente'} días · Cantidad compra {c.purchaseQuantity ?? 'Pendiente'} · BASE ítem {installationMoney(c.purchaseLineCents)} · Cantidad propuesta {c.quantity ?? 'Pendiente'} · Coste propuesto {installationMoney(c.amountCents)}{c.partial ? ' · Cobertura parcial' : ''}{c.includedInScenario ? ' · Incluida en escenario sin confirmar' : ' · No incluida en escenario'}</p><p className="small">Evidencia: {c.evidence.join(' · ')}<br />Falta/revisar: {c.missingEvidence.join(' · ') || 'Sin carencias declaradas'}<br />Bloqueos: {c.blockedReasons.join(' · ') || 'Sin bloqueos en lo cargado'}</p><button type="button" className="btn small" aria-label={`Seleccionar propuesta ${c.id}`} disabled={disabled || row.saleId !== selectedSaleId || !c.selectable} onClick={() => onSelect(c)}>Seleccionar propuesta en plan manual</button></article>)}
    </details>)}
    <p className="small">Seleccionar sólo añade un borrador al plan de la instalación abierta. Las líneas ISP no se guardan como líneas nativas: se conserva ítem de compra y cantidad, sin inventar saleLineKey. Motivo obligatorio → Simular sin guardar → Confirmar y guardar nativos. Nunca marca material completo ni cierra el trabajo.</p>
  </div>;
}
export function InstallationIspLines({ data }: { data: InstallationMaterialIspDTO }) {
  return <div aria-label="Líneas técnicas ISP" style={{ marginTop: 16 }}>
    <h3>Lectura ISP · {data.counters.succeeded}/15 facturas leídas · {data.counters.failed} fallos · {data.counters.lines} líneas</h3>
    <p className="note">Sólo evidencia técnica de venta. precio e importe_remesar son valores literales de origen, sin semántica fiscal acreditada: no son BASE ni coste. No se suman ni se multiplican. Coste material pendiente en las 15 instalaciones; no modifica el ranking, no marca AUTO y no aprueba vínculos propuestos.</p>
    {data.invoices.map(invoice => <details key={invoice.saleId} style={{ marginTop: 12 }}>
      <summary>{invoice.number} · {invoice.date} · {invoice.status === 'ERROR' ? `Fallo: ${invoice.errorCode}` : `${invoice.lines.length} líneas · ${invoice.detailState}`} · Coste pendiente</summary>
      {invoice.status === 'ERROR' ? <p role="alert">No se ha podido leer esta factura: {invoice.errorCode}. Sin reintentos automáticos; no equivale a detalle vacío ni coste cero.</p> : <>
        {!invoice.lines.length && <p>Detalle {invoice.detailState}: no hay líneas disponibles en esta respuesta. Material y coste pendientes.</p>}
        <ul className="clean small">{invoice.lines.map((line, index) => <li key={index} style={{ marginTop: 8 }}>
          <strong>{line.description ?? 'Descripción pendiente'}</strong> · Referencia {line.reference ?? 'Pendiente'} · Cantidad {line.quantityText ?? 'Pendiente'}
          {' · '}Precio (valor literal de origen) {line.unitPriceText ?? 'Pendiente'} · importe_remesar (valor literal de origen) {line.importeRemesarText ?? 'Pendiente'}
          {' · '}precio_costo {line.priceCostText === null ? 'pendiente' : `${line.priceCostText} (base UNKNOWN; coste pendiente)`} · Fuente ISP
        </li>)}</ul>
      </>}
    </details>)}
  </div>;
}
export function InstallationSaleLines({ lines }: { lines: ParsedMaterialLines }) {
  const real = lines.lines.filter(l => l.description?.trim().toLocaleLowerCase('es') !== 'factura ventas');
  return <div aria-label="Líneas reales de venta"><h3>Detalle de la instalación</h3>{(!real.length || lines.status === 'UNKNOWN') && <p className="note">Falta detalle de material. No se inventan líneas desde «Factura Ventas» ni cantidades o referencias desde el total de la factura. La selección manual sigue disponible; no se proponen vínculos por proveedor y fecha.</p>}{real.length > 0 && <ul className="clean small">{real.map(line => <li key={line.key} style={{ marginBottom: 8 }}><strong>{line.description || 'Descripción pendiente'}</strong> · Ref. {line.reference || 'Pendiente'} · Cantidad {line.quantity ?? 'Pendiente'} · BASE {installationMoney(line.amountCents)} · {line.kind}{line.issues.length > 0 && <div>Revisión de calidad: {line.issues.join(' · ')}</div>}</li>)}</ul>}</div>;
}
export function InstallationHistory({ history, hasMore }: { history: InstallationDecision[]; hasMore: boolean }) {
  return <details style={{ marginTop: 16 }}><summary>Historial conservado · últimas {history.length} versiones (máximo 50)</summary>{!history.length && <p>Sin decisiones manuales anteriores. AUTO no escribe historial.</p>}<ul className="clean small">{history.map(item => <li key={`${item.version}:${item.hash}`} style={{ marginTop: 12 }}><strong>v{item.version} · actor #{item.actorId} · {item.recordedAt}</strong><div>Motivo: {item.reason}</div><div>Completitud explícita: {item.materialComplete ? 'Víctor confirma todo el material vinculado' : 'Material pendiente'}</div><div>BASE de venta cubierta para reemplazar estimación: {item.saleCostCoverage ? installationMoney(item.saleCostCoverage.coveredBaseCents) : 'Pendiente; no inferida del material'}</div>{item.saleCostCoverage&&<div>Evidencia de todos los costes de esa parte: {item.saleCostCoverage.evidence}</div>}{!item.allocations.length ? <p>Plan vacío: sin asignaciones. Conserva versiones anteriores y sustituye AUTO.</p> : <ul>{item.allocations.map((a, i) => <li key={i}><a href={installationPurchaseHref(a.purchaseId)}>Compra {a.purchaseId}</a> · {a.purchaseLineKey ? `Ítem ${a.purchaseLineKey}` : 'Compra entera'} · {a.saleLineKey ? `Línea venta ${a.saleLineKey}` : 'Sin línea venta'} · BASE {installationMoney(a.amountCents)} · Cantidad {a.quantity ?? 'No indicada'}</li>)}</ul>}</li>)}</ul>{hasMore && <p className="small">Hay versiones anteriores a estas 50. El historial no se elimina.</p>}</details>;
}
export function InstallationPilotRanking({ pilot, onSelect, disabled }: { pilot: InstallationMaterialPilot; onSelect: (saleId: string) => void; disabled: boolean }) {
  return <><div className="note" aria-label="Resumen del piloto"><h3>Piloto · 15 instalaciones de mayor importe</h3><p>{pilot.totals.pilotCount} instalaciones · Ingreso piloto {installationMoney(pilot.totals.pilotRevenueCents)} · Material vinculado conocido {pilot.pilot15.some(r => r.allocations.length || r.materialComplete) ? installationMoney(pilot.totals.knownCostCents) : 'Pendiente'} · Cobertura {installationPercent(pilot.totals.coveragePct)}</p><p>Coste material completo: {installationMoney(pilot.totals.fullMaterialCostCents)} · Margen TRAS MATERIAL: {installationMoney(pilot.totals.marginAfterMaterialCents)} · {pilot.totals.pendingCount} pendientes.</p><p><strong>No es el total del bloque.</strong> Fuera del piloto: {pilot.totals.outsidePilotCount} INST. El resto de instalaciones y los proyectos Draxton siguen pendientes. Mano de obra, personal y margen final de empresa no están calculados aquí.</p></div><div className="tablewrap" tabIndex={0} role="region" aria-label="Ranking piloto · desplazamiento horizontal disponible" style={{ maxWidth: '100%', overflowX: 'auto', marginTop: 12 }}><table aria-label="15 instalaciones INST de mayor importe sin Mayorista"><thead><tr><th>Instalación / fecha</th><th>Ingreso BASE</th><th>Coste material vinculado</th><th>% material cubierto</th><th>Margen TRAS MATERIAL</th><th>Revisión</th></tr></thead><tbody>{pilot.pilot15.slice(0, 15).map((row, index) => <tr key={row.sale.saleId}><td style={{ whiteSpace: 'normal', minWidth: 150 }}>{index + 1}. {row.sale.number}<div className="small">{row.sale.clientName} · {row.sale.date}</div><div className="small muted">{row.label}</div></td><td>{installationMoney(row.revenueCents)}</td><td>{row.allocations.length || row.materialComplete ? installationMoney(row.knownCostCents) : 'Pendiente'}<div className="small">{row.materialComplete ? 'Completo' : 'Coste completo pendiente'}</div></td><td>{installationPercent(row.coveragePct)}{row.coverageBasis === 'DECLARADO_MANUAL' && <div className="small">Declarado por Víctor</div>}</td><td>{installationMoney(row.marginAfterMaterialCents)}<div className="small">{installationPercent(row.marginAfterMaterialPct)} · no margen final</div></td><td><button type="button" className="btn small" disabled={disabled} aria-label={`Revisar instalación ${row.sale.number}`} onClick={() => onSelect(row.sale.saleId)}>Revisar material</button></td></tr>)}</tbody></table></div>{!pilot.pilot15.length && <p>Sin instalaciones elegibles para este piloto; no acredita ausencia de negocio.</p>}<p className="small">Sólo INST positivas de 2026, sin Mayorista. Cobertura = cantidades documentadas ponderadas por valor de líneas, o declaración explícita de Víctor; nunca coste/ingreso. AUTO_INEQUIVOCO es una propuesta analítica sin escrituras. Un plan manual sustituye AUTO en esta venta, nunca se suma.</p></>;
}
function PurchaseCard({ purchase, candidates, disabled, onAdd }: { purchase: PurchaseDTO; candidates: MaterialCandidate[]; disabled: boolean; onAdd: (purchase: PurchaseDTO, line: MaterialLine | null) => void }) {
  const blocked = purchase.blockedReasons.length > 0 || purchase.reservedCents > 0 || purchase.baseCents === null || !['VALIDADA', 'CONTABILIZADA'].includes(purchase.state) || purchase.quality !== 'VALIDA';
  return <article className="note" style={{ minWidth: 0, marginBottom: 12 }} aria-label={`Compra ${purchase.id}`}><h4>{purchase.provider} · {purchase.number || 'Número pendiente'}</h4><p className="small">{purchase.date} · BASE sin IVA {installationMoney(purchase.baseCents)} · Estado {purchase.state} · Calidad/OCR {purchase.quality} · Reservado {installationMoney(purchase.reservedCents)}</p><a href={installationPurchaseHref(purchase.id)}>Abrir factura de compra</a>{blocked && <p role="note"><strong>Bloqueada o reservada:</strong> {purchase.blockedReasons.join(' · ') || 'Reserva o calidad pendiente'}. No se puede añadir desde este catálogo.</p>}<p className="small">Detalle {purchase.lines.status} · {purchase.lines.reconciled ? 'BASE reconciliada' : 'BASE no reconciliada'}{purchase.lines.issues.length > 0 && ` · ${purchase.lines.issues.join(' · ')}`}</p>{candidates.map((c, i) => <p className="small" key={i}><strong>{c.level} · score heurístico {c.score}, no probabilidad</strong><br />Evidencia: {c.evidence.join(' · ') || 'Pendiente'}<br />Falta: {c.missingEvidence.join(' · ') || 'Sin carencias declaradas'}{c.blockedReasons.length > 0 && <><br />Bloqueos: {c.blockedReasons.join(' · ')}</>}</p>)}<button type="button" className="btn small" disabled={disabled || blocked} onClick={() => onAdd(purchase, null)}>Añadir compra entera o parcial</button><ul className="clean small">{purchase.lines.lines.map(line => <li key={line.key} style={{ marginTop: 10 }}><strong>{line.description || 'Descripción pendiente'}</strong> · Ref. {line.reference || 'Pendiente'} · Cantidad {line.quantity ?? 'Pendiente'} · BASE {installationMoney(line.amountCents)}{line.issues.length > 0 && <div>Calidad: {line.issues.join(' · ')}</div>}<div><button className="btn small" type="button" disabled={disabled || blocked || line.amountCents === null || line.issues.length > 0} onClick={() => onAdd(purchase, line)}>Añadir ítem de compra</button></div></li>)}</ul></article>;
}
/** Inline, no modal/focus trap. Reads never POST; explicit simulation then confirmation. */
export default function InstallationMaterialPanel({ year, onClose, onSaved }: { year: string; onClose: () => void; onSaved?: () => void }) {
  const [pilot, setPilot] = useState<PilotDTO | null>(null), [detail, setDetail] = useState<DetailDTO | null>(null);
  const [form, setForm] = useState<InstallationMaterialForm>(() => installationFormFromCurrent(null));
  const [query, setQuery] = useState(''), [purchases, setPurchases] = useState<Record<string, PurchaseDTO>>({});
  const [loading, setLoading] = useState(false), [searching, setSearching] = useState(false), [busy, setBusy] = useState(false), [blocked, setBlocked] = useState(false), [saved, setSaved] = useState(false);
  const [pilotStale, setPilotStale] = useState(false);
  const [error, setError] = useState(''), [pilotError, setPilotError] = useState(''), [preview, setPreview] = useState<InstallationPreview | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null), alive = useRef(true), serial = useRef(0), pilotSerial = useRef(0), revision = useRef(0);
  const [isp, setIsp] = useState<InstallationMaterialIspDTO | null>(null), [ispLoading, setIspLoading] = useState(false), [ispError, setIspError] = useState('');
  const ispBusy = useRef(false), ispSerial = useRef(0);
  const busyRef = useRef(false), blockedRef = useRef(false), savedRef = useRef(false), previewRef = useRef<InstallationPreview | null>(null);
  const formRef = useRef(form); formRef.current = form;
  function invalidate() { revision.current++; previewRef.current = null; setPreview(null); }
  function change(next: InstallationMaterialForm) { if (busyRef.current || blockedRef.current || savedRef.current) return; invalidate(); const checked = { ...next, materialComplete: next.materialComplete && installationCanDeclareComplete(next) }; formRef.current = checked; setForm(checked); setError(''); }
  async function loadIsp() {
    if (ispBusy.current || busyRef.current || year !== '2026') return;
    const token = ++ispSerial.current;
    ispBusy.current = true; setIspLoading(true); setIspError(''); setIsp(null);
    try { const next = await fetchInstallationMaterialIsp(year); if (alive.current && token === ispSerial.current) setIsp(next); }
    catch { if (alive.current && token === ispSerial.current) setIspError('No se pudo completar la lectura ISP. Comprueba permisos y censo del piloto. No se ha aplicado material ni coste; sin reintentos automáticos.'); }
    finally { ispBusy.current = false; if (alive.current && token === ispSerial.current) setIspLoading(false); }
  }
  async function loadPilot() {
    if (busyRef.current) return;
    const token = ++pilotSerial.current; ++serial.current; invalidate(); setDetail(null); setPilot(null); setLoading(true); setPilotError(''); setError(''); setSaved(false); savedRef.current = false;
    try { const next = await fetchInstallationPilot(year); if (alive.current && token === pilotSerial.current) { setPilot(next); setPilotStale(false); } }
    catch (cause) { if (alive.current && token === pilotSerial.current) setPilotError(cause instanceof Error ? cause.message : 'No se pudo leer el piloto.'); }
    finally { if (alive.current && token === pilotSerial.current) setLoading(false); }
  }
  async function loadDetail(saleId: string) {
    if (busyRef.current) return;
    const token = ++serial.current; invalidate(); setLoading(true); setDetail(null); setError(''); setQuery(''); setBlocked(false); blockedRef.current = false; setSaved(false); savedRef.current = false; setPurchases({});
    try { const next = await fetchInstallationDetail(year, saleId); if (!alive.current || token !== serial.current) return; setDetail(next); setForm(installationFormFromCurrent(next.current)); setPurchases(Object.fromEntries(next.allPurchasesSearch.purchases.map(p => [p.id, p]))); }
    catch (cause) { if (alive.current && token === serial.current) { setError(cause instanceof Error ? cause.message : 'No se pudo leer el detalle.'); setBlocked(true); blockedRef.current = true; } }
    finally { if (alive.current && token === serial.current) setLoading(false); }
  }
  async function search(page = 0) {
    if (!detail || busyRef.current || blockedRef.current || savedRef.current) return;
    const token = ++serial.current; invalidate(); setSearching(true); setError('');
    try {
      const next = await fetchInstallationDetail(year, detail.sale.saleId, query, page);
      if (!alive.current || token !== serial.current) return;
      if (next.sourceHash !== detail.sourceHash || next.current?.version !== detail.current?.version || next.current?.hash !== detail.current?.hash) { setBlocked(true); blockedRef.current = true; throw new Error('Las fuentes o la versión han cambiado. Recargar es obligatorio antes de simular.'); }
      setDetail(next); setPurchases(old => ({ ...old, ...Object.fromEntries(next.allPurchasesSearch.purchases.map(p => [p.id, p])) }));
    } catch (cause) { if (alive.current && token === serial.current) { setError(cause instanceof Error ? cause.message : 'Error de búsqueda.'); if (cause instanceof InstallationMaterialRequestError && [403, 409].includes(cause.status)) { setBlocked(true); blockedRef.current = true; } } }
    finally { if (alive.current && token === serial.current) setSearching(false); }
  }
  useEffect(() => {
    alive.current = true; heading.current?.focus(); void loadPilot();
    setIsp(null); setIspError(''); setIspLoading(false);
    return () => { alive.current = false; serial.current++; pilotSerial.current++; ispSerial.current++; revision.current++; previewRef.current = null; };
    // Reading the catalog cannot create a decision or session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);
  function add(p: PurchaseDTO, line: MaterialLine | null) {
    change({ ...form, allocations: [...form.allocations, { purchaseId: p.id, purchaseLineKey: line?.key ?? null, saleLineKey: null, amount: '', quantity: '' }] });
  }
  function selectProposal(c: InstallationMaterialProposal) {
    const currentForm = formRef.current;
    if (!detail || disabled || busyRef.current || blockedRef.current || savedRef.current || c.saleId !== detail.sale.saleId || currentForm.allocations.length >= 50) return;
    try {
      const a = installationMaterialProposalAllocation(c);
      if (currentForm.allocations.some(r => r.purchaseId === a.purchaseId && r.purchaseLineKey === a.purchaseLineKey)) throw new Error('Ese ítem ya está en el plan. Revisa su cantidad e importe; no se duplica.');
      change({ ...currentForm, materialComplete: false, allocations: [...currentForm.allocations, { purchaseId: a.purchaseId,
        purchaseLineKey: a.purchaseLineKey, saleLineKey: null, amount: centsText(a.amountCents), quantity: a.quantity ?? '' }],
        reason: currentForm.reason || `Revisar propuesta ISP línea ${c.saleLineIndex + 1}: ${c.saleDescription ?? 'material'}; selección manual pendiente de confirmar.` });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Propuesta no seleccionable.'); }
  }
  function changeRow(index: number, delta: Partial<MaterialAllocationForm>) { change({ ...form, allocations: form.allocations.map((row, i) => i === index ? { ...row, ...delta } : row) }); }
  async function simulate(event: FormEvent) {
    event.preventDefault(); if (!detail || busyRef.current || blockedRef.current || savedRef.current || loading || searching) return;
    invalidate(); setError(''); const token = revision.current;
    let payload: MaterialPlanPayload;
    try { payload = prepareInstallationSimulation(detail.sale.saleId, detail.current, form); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Revisa los campos.'); return; }
    busyRef.current = true; setBusy(true);
    try { const result = await simulateInstallationMaterial(payload); if (alive.current && token === revision.current) { previewRef.current = result; setPreview(result); } }
    catch (cause) { if (alive.current) { setError(cause instanceof Error ? cause.message : 'Simulación no confirmada.'); setBlocked(true); blockedRef.current = true; } }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  }
  async function confirm() {
    const proof = previewRef.current;
    if (!proof || !detail || busyRef.current || blockedRef.current || savedRef.current || loading || searching) return;
    busyRef.current = true; setBusy(true); setError('');
    try { const payload = prepareInstallationSimulation(detail.sale.saleId, detail.current, form); await saveInstallationMaterial(proof, payload); if (alive.current) { savedRef.current = true; setSaved(true); setPilotStale(true); invalidate(); onSaved?.(); } }
    catch (cause) { if (alive.current) { invalidate(); setBlocked(true); blockedRef.current = true; setError(cause instanceof Error ? cause.message : 'Guardado no confirmado. Recarga; no se reintenta.'); } }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  }
  const disabled = busy || loading || blocked || saved || searching;
  const selected = pilot?.pilot15.find(r => r.sale.saleId === detail?.sale.saleId);
  const maxPilotDate = pilot?.pilot15.map(r => r.sale.date).sort().at(-1);
  // bookDateMax is the native-sales source date, only when explicitly exposed by GET.
  const sourceDateValue: unknown = record(pilot) ? (pilot as Record<string, unknown>).bookDateMax : null;
  const sourceBookDate = validSourceDate(sourceDateValue) ? sourceDateValue : null;
  const outsideCandidates = detail?.candidates.filter(c => !detail.allPurchasesSearch.purchases.some(p => p.id === c.purchaseId)) ?? [];
  const proposals = isp && pilot && detail && !pilotStale && detail.sourceHash === pilot.sourceHash ? buildInstallationMaterialProposals({
    invoices: isp.invoices, sales: pilot.pilot15.map(row => row.sale), purchases: Object.values(purchases),
  }) : null;
  return <section className="panel" aria-label="Material de instalaciones" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
    <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}><h2 tabIndex={-1} ref={heading}>Material de instalaciones · revisión de Víctor</h2><button type="button" className="btn small" disabled={busy} onClick={onClose}>Cerrar revisión de material</button></div>
    <p className="help">Sólo STAGING · piloto anual 2026, máximo 15 INST de mayor importe sin Mayorista. No cambia de alcance al abrir un trimestre. El servidor verifica owner SUPER_ADMIN; este panel no crea sesiones ni concede permisos. Abrir, seleccionar y buscar sólo lee.</p>
    <p className="note">Margen TRAS MATERIAL exclusivamente, BASE sin IVA; no es margen final ni incluye mano de obra/personal. Fuera del piloto y proyectos Draxton siguen pendientes. Falta detalle de material de venta cuando sólo existe «Factura Ventas»: nunca se deduce material desde ese concepto.</p>
    {loading && <p role="status">Leyendo fuentes…</p>}{pilotError && <p className="note" role="alert">{pilotError}</p>}
    {pilotStale && <p className="note" role="status">El ranking y los márgenes visibles están obsoletos tras el guardado. Recargar una instalación no actualiza estas cifras: usa «Recargar piloto» o «Recargar bloques» explícitamente.</p>}
    <button type="button" className="btn small" disabled={busy || loading || searching} onClick={() => void loadPilot()}>Recargar piloto</button>
    {pilot && <><p className="small">Fecha máxima de fuente visible ({sourceBookDate ? 'libro nativo de ventas' : 'ventas del piloto'}): <strong>{sourceBookDate || maxPilotDate || 'Pendiente'}</strong>. {sourceBookDate ? 'No es una fecha de cierre fiscal ni confirma que las compras estén completas.' : 'La fecha máxima del censo completo de compras y ventas no está informada en esta lectura.'}</p><InstallationPilotRanking pilot={pilot} onSelect={saleId => void loadDetail(saleId)} disabled={busy || loading || searching} /></>}
    <div className="note" style={{ marginTop: 16 }}>
      <button type="button" className="btn small" disabled={busy || ispLoading || year !== '2026'} onClick={() => void loadIsp()}>Leer líneas de ISP (15)</button>
      <p className="small">Sólo al pulsar: 15 lecturas RO cerradas, concurrencia 2, sin reintentos, exportaciones ni sesiones ISP. No se ejecuta al abrir o recargar el piloto ni al simular o guardar. Vínculos y costes manuales siguen independientes.</p>
      {ispLoading && <p role="status">Leyendo las 15 facturas en ISP…</p>}
      {ispError && <p role="alert">{ispError}</p>}
      {isp && <InstallationIspLines data={isp} />}
    </div>
    {isp && !detail && <p className="note">Abre «Revisar material» para cruzar estas líneas con las compras recibidas ya leídas, sin otra lectura ISP.</p>}
    {isp && detail && !proposals && <p className="note">Fuentes cambiadas o ranking obsoleto: recarga piloto e instalación antes de revisar propuestas. Ningún coste propuesto se aplica.</p>}
    {proposals && <InstallationProposalView data={proposals} selectedSaleId={detail?.sale.saleId ?? null} disabled={disabled || form.allocations.length >= 50} onSelect={selectProposal} />}
    {error && <p className="note" role="alert">{error}</p>}
    {detail && <><div className="note" style={{ marginTop: 16 }}><h3>{detail.sale.number} · {detail.sale.clientName}</h3><p>{detail.sale.date} · {detail.sale.saleId} · BASE {installationMoney(detail.sale.baseCents)} · Versión {detail.current?.version ?? 0}</p>{selected && <p>Coste material completo {installationMoney(selected.fullMaterialCostCents)} · Cobertura {installationPercent(selected.coveragePct)} · Margen TRAS MATERIAL {installationMoney(selected.marginAfterMaterialCents)} (no margen final).</p>}<p className="small">AUTO_INEQUIVOCO es overlay analítico sin guardar. Manual sustituye AUTO en esta venta; nunca lo suma. Coincidencias de proveedor y fecha no prueban material.</p></div>
      <InstallationSaleLines lines={detail.lines} />
      {saved ? <div className="note" role="status"><strong>Versión guardada. El informe visible sigue sin recargar.</strong><p>Se ha avisado al panel padre. No se aplican costes optimistas: recarga explícitamente para ver nuevas cifras.</p><button className="btn primary" type="button" onClick={() => window.location.reload()}>Recargar bloques</button></div> : <>
        <form aria-label="Buscar compras recibidas" onSubmit={event => { event.preventDefault(); void search(0); }} className="row" style={{ alignItems: 'end', flexWrap: 'wrap', margin: '16px 0' }}><label style={{ flex: '1 1 220px', minWidth: 0 }}>Buscar recibidas · cualquier proveedor<input className="search" style={fieldStyle} aria-label="Buscar proveedor referencia descripción o número" type="search" maxLength={120} value={query} disabled={disabled} placeholder="Proveedor, ref., descripción o número…" onChange={event => { invalidate(); setQuery(event.target.value); }} /></label><button className="btn small" type="submit" disabled={disabled}>Buscar compras</button></form>
        <p className="small">Catálogo general de recibidas, 50 por página; no limitado a Amazon. Los bloqueos de OCR/calidad, copias y reservas se muestran, no se omiten. El importe introducido es BASE sin IVA; cantidad opcional sólo para ítem.</p>
        {detail.allPurchasesSearch.purchases.map(p => <PurchaseCard key={p.id} purchase={p} candidates={detail.candidates.filter(c => c.purchaseId === p.id)} disabled={disabled || form.allocations.length >= 50} onAdd={add} />)}
        {!detail.allPurchasesSearch.purchases.length && <p>No hay compras en esta página. Prueba otro proveedor, referencia, descripción o número.</p>}
        <div className="row" style={{ flexWrap: 'wrap' }}><button className="btn small" type="button" disabled={disabled || detail.allPurchasesSearch.page === 0} onClick={() => void search(detail.allPurchasesSearch.page - 1)}>Anterior compras</button><span className="small">Página {detail.allPurchasesSearch.page + 1} · máximo 50 compras</span><button className="btn small" type="button" disabled={disabled || !detail.allPurchasesSearch.hasMore} onClick={() => void search(detail.allPurchasesSearch.page + 1)}>Siguiente compras</button></div>
        {outsideCandidates.length > 0 && <details><summary>Evidencias candidatas fuera de esta página · {outsideCandidates.length}</summary><ul>{outsideCandidates.map((c, i) => <li key={i}><a href={installationPurchaseHref(c.purchaseId)}>Compra {c.purchaseId}</a> · {c.level} · score heurístico {c.score}, no probabilidad. Evidencia: {c.evidence.join(' · ')}. Falta: {c.missingEvidence.join(' · ')}. Bloqueos: {c.blockedReasons.join(' · ') || 'No informados'}. Consulta su detalle en el catálogo antes de asignar.</li>)}</ul></details>}
        <form aria-label="Simular plan completo de material" onSubmit={event => void simulate(event)} style={{ marginTop: 20 }}><fieldset disabled={disabled} style={{ border: 0, padding: 0, minWidth: 0 }}><legend>Plan manual completo · reemplaza todas las asignaciones de esta instalación</legend><p className="small">Añade varias compras y varias líneas. El porcentaje asignado de una compra no es el porcentaje de cobertura de la instalación. El servidor verifica el máximo global de 100% entre instalaciones y otras reservas.</p>
          {form.allocations.map((row, index) => { const p = purchases[row.purchaseId], line = p?.lines.lines.find(l => l.key === row.purchaseLineKey), amount = installationDecimalCents(row.amount); const sum = form.allocations.filter(a => a.purchaseId === row.purchaseId).map(a => installationDecimalCents(a.amount)); const safeSum = sum.every(integer) ? sum.reduce<bigint>((total, value) => total + BigInt(value!), BigInt(0)) : null; const total = safeSum !== null && safeSum <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(safeSum) : null;
            return <article className="note" key={index} style={{ marginTop: 12, minWidth: 0 }}><h4>Asignación {index + 1} · {p?.provider || row.purchaseId}</h4><a href={installationPurchaseHref(row.purchaseId)}>Abrir factura de compra</a><div style={gridStyle}><label>Origen compra<select className="f" style={fieldStyle} aria-label={`Origen compra ${index + 1}`} value={row.purchaseLineKey ?? ''} onChange={event => changeRow(index, { purchaseLineKey: event.target.value || null, quantity: '' })}><option value="">Compra entera o parcial por importe</option>{p?.lines.lines.map(l => <option key={l.key} value={l.key}>{l.description || l.reference || l.key} · {installationMoney(l.amountCents)}</option>)}{row.purchaseLineKey && !line && <option value={row.purchaseLineKey}>Ítem guardado {row.purchaseLineKey} · detalle fuera de página</option>}</select></label><label>Línea de venta (opcional)<select className="f" style={fieldStyle} aria-label={`Línea venta ${index + 1}`} value={row.saleLineKey ?? ''} onChange={event => changeRow(index, { saleLineKey: event.target.value || null })}><option value="">Instalación sin línea documentada</option>{detail.lines.lines.filter(l => l.description?.toLocaleLowerCase('es') !== 'factura ventas').map(l => <option key={l.key} value={l.key}>{l.description || l.reference || l.key}</option>)}{row.saleLineKey && !detail.lines.lines.some(l => l.key === row.saleLineKey) && <option value={row.saleLineKey}>Línea guardada · requiere revisión</option>}</select></label><label>Importe BASE sin IVA (€)<input className="search" style={fieldStyle} aria-label={`Importe BASE ${index + 1}`} type="text" inputMode="decimal" maxLength={24} value={row.amount} placeholder="0,00" onChange={event => changeRow(index, { amount: event.target.value })} /></label><label>Cantidad opcional · unidades, no %<input className="search" style={fieldStyle} aria-label={`Cantidad ${index + 1}`} type="text" inputMode="decimal" maxLength={32} value={row.quantity} disabled={!row.purchaseLineKey} onChange={event => changeRow(index, { quantity: event.target.value })} /></label></div><p className="small">Esta línea: {installationPercent(installationAssignedPct(amount, p?.baseCents ?? null))} de la compra{row.purchaseLineKey && ` · ${installationPercent(installationAssignedPct(amount, line?.amountCents ?? null))} del ítem`}. Total del plan en esta compra: {installationPercent(installationAssignedPct(total, p?.baseCents ?? null))}. {p ? `Reserva externa ${installationMoney(p.reservedCents)}.` : 'BASE y reservas pendientes en esta página.'} No es cobertura de material de la instalación; uso global definitivo en la simulación.</p><button type="button" className="btn small" onClick={() => change({ ...form, allocations: form.allocations.filter((_, i) => i !== index) })}>Quitar asignación {index + 1}</button></article>; })}
          {!form.allocations.length && <p className="note">Plan vacío []: desmarca todo el material manual de esta venta y sustituye AUTO. No elimina el historial. Debes simular y confirmar para guardarlo.</p>}
          <button className="btn small" type="button" onClick={() => change({ ...form, allocations: [], materialComplete: false, coveredSaleBase: '', saleCoverageEvidence: '' })}>Desmarcar todas las asignaciones</button>
          <label className="row" style={{ alignItems: 'start', flexWrap: 'nowrap', marginTop: 16 }}><input type="checkbox" aria-label="Víctor confirma material completo" checked={form.materialComplete && installationCanDeclareComplete(form)} disabled={!installationCanDeclareComplete(form)} onChange={event => change({ ...form, materialComplete: event.target.checked })} /><span>Víctor confirma que todo el material de esta instalación está vinculado</span></label><p className="small">Declaración explícita, no deducida del 100% de una compra. Requiere al menos una asignación positiva válida; un plan vacío queda pendiente. Sin confirmación, coste completo y margen quedan pendientes aunque existan fragmentos vinculados.</p>
          <fieldset style={{marginTop:16}}><legend>Sustitución de estimación · parte de venta acreditada</legend><p className="small">Opcional y distinto de material completo. Víctor acredita que las compras de este plan cubren TODOS los costes de esta parte de la venta. El resto de BASE conserva estimación vigente; para reemplazo total indica la BASE completa. No uses el porcentaje o importe de compra como cobertura de venta. Si no hay evidencia, deja vacío: coste/margen consolidable de esta instalación queda pendiente.</p><label>BASE de venta cubierta sin IVA<input className="f" aria-label="BASE de venta cubierta" inputMode="decimal" value={form.coveredSaleBase??''} onChange={e=>change({...form,coveredSaleBase:e.target.value})}/></label><label>Evidencia de la parte de venta cubierta<textarea className="search" style={fieldStyle} aria-label="Evidencia cobertura venta" maxLength={2000} value={form.saleCoverageEvidence??''} onChange={e=>change({...form,saleCoverageEvidence:e.target.value})}/></label><p className="small">Detalla líneas/unidades o hito y su BASE de venta documentada, así como la acreditación de todos los costes de esa parte. Guardar no inventa líneas ISP ni corrige los FK históricos Stage/Production.</p></fieldset>
          <label>Motivo obligatorio<textarea className="search" style={fieldStyle} aria-label="Motivo material" rows={3} maxLength={2000} value={form.reason} onChange={event => change({ ...form, reason: event.target.value })} /></label><button type="submit" className="btn" style={{ marginTop: 12 }}>{busy ? 'Procesando…' : 'Simular sin guardar'}</button>
        </fieldset></form>
        {preview&&<div className="note" aria-label="Cobertura venta simulada"><h4>Parte de venta a sustituir · todavía sin guardar</h4><p>BASE de venta cubierta: {preview.payload.saleCostCoverage ? installationMoney(preview.payload.saleCostCoverage.coveredBaseCents) : 'Pendiente: no se deduce del importe de compra ni de material completo'}</p>{preview.payload.saleCostCoverage&&<><p>Evidencia de todos los costes de esa parte: {preview.payload.saleCostCoverage.evidence}</p><p>BASE restante estimable: {installationMoney(detail.sale.baseCents-preview.payload.saleCostCoverage.coveredBaseCents)}; sólo con margen vigente guardado. No se añade otra estimación a la parte manual.</p></>}</div>}
        {preview && <div className="note" role="region" aria-label="Confirmar plan simulado" style={{ marginTop: 16 }}><h3>Simulación · todavía no guardada</h3><p>Plan completo: {preview.payload.allocations.length} asignaciones · BASE material vinculada {installationMoney(preview.result.summary.knownCostCents)} · {preview.payload.materialComplete ? 'Víctor declara material completo' : 'Material pendiente: no hay margen completo'}</p><p>Coste material completo: {preview.payload.materialComplete ? installationMoney(preview.result.summary.knownCostCents) : 'Pendiente'} · Margen TRAS MATERIAL: {preview.payload.materialComplete ? installationMoney(detail.sale.baseCents - preview.result.summary.knownCostCents) : 'Pendiente'} (no margen final).</p><p>Motivo: {preview.payload.reason} · Versión esperada {preview.payload.expectedVersion}</p><ul className="small">{preview.payload.allocations.map((a, i) => <li key={i}>{a.purchaseId} · {a.purchaseLineKey || 'Compra entera/parcial'} → {a.saleLineKey || 'Instalación'} · BASE {installationMoney(a.amountCents)} · Cantidad {a.quantity ?? 'No indicada'}</li>)}</ul><h4>Uso global validado por el servidor · no cobertura de instalación</h4><ul className="small">{preview.result.summary.purchaseUsage.map(p => <li key={p.purchaseId}>{p.purchaseId} · Asignado global {installationMoney(p.amountCents)} · Reservas {installationMoney(p.reservedCents)} · {installationPercent(p.usagePct)} de la compra</li>)}</ul><p className="small">Guardar conserva exactamente el plan simulado con sus pruebas de fuentes y versión. Actor y fecha los fija el servidor. Cualquier edición invalida esta confirmación.</p><div className="row" style={{ flexWrap: 'wrap' }}><button type="button" className="btn primary" disabled={disabled} onClick={() => void confirm()}>Confirmar y guardar plan simulado</button><button type="button" className="btn" disabled={busy} onClick={invalidate}>Volver a editar material</button></div></div>}
      </>}
      <button className="btn small" type="button" style={{ marginTop: 16 }} disabled={busy || loading || searching} onClick={() => void loadDetail(detail.sale.saleId)}>Recargar instalación e historial</button>
      <InstallationHistory history={detail.history} hasMore={detail.hasMoreHistory} />
    </>}
  </section>;
}
