import { z } from 'zod';
import { RentabilidadError, monthSchema } from './types';

export const INSTALLATION_ESTIMATE_KEY = 'installation-estimates:config:v1';
export const INSTALLATION_GROUPS = ['INSTALACIONES_DRAXTON', 'INSTALACIONES_RESTO'] as const;
const margin = z.number().finite().min(0).max(100).refine(v => /^\d+(?:\.\d{1,2})?$/.test(String(v)), 'MARGIN_PRECISION');
export const installationMarginsSchema = z.object({ INSTALACIONES_DRAXTON: margin.nullable(), INSTALACIONES_RESTO: margin.nullable() }).strict();
export type InstallationMargins = z.infer<typeof installationMarginsSchema>;
export const pendingInstallationMargins = (): InstallationMargins => ({ INSTALACIONES_DRAXTON: null, INSTALACIONES_RESTO: null });
/** Authorized proposal, NOT an active/default version. Activation requires native simulation + owner save. */
export const VICTOR_INSTALLATION_PROPOSAL = { effectiveFrom: '2026-01', installationMargins: { INSTALACIONES_DRAXTON: 8, INSTALACIONES_RESTO: 8 }, provenance: 'Víctor · 06/12/2026 01:58 CET · Production · margen 8 %, coste 92 %, ambos subgrupos desde enero 2026' } as const;
export const installationRuleSchema = z.object({ effectiveFrom: monthSchema, installationMargins: installationMarginsSchema, provenance: z.string().min(1).max(500) }).strict();
export type InstallationRuleVersion = z.infer<typeof installationRuleSchema> & { version: number; actorId: number; createdAt: string };
export function effectiveInstallationRule(rows: readonly InstallationRuleVersion[], month: string): InstallationRuleVersion | null {
  monthSchema.parse(month);
  return rows.filter(r => r.effectiveFrom <= month).slice().sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.version-a.version || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}
/** A sale BASE slice, not a fraction of a purchase and not a declaration of material completeness.
 * Owner explicitly attests ALL costs of this slice are represented by this replacement plan.
 * Source fingerprint, allocation graph and CAS remain mandatory in the material store. */
export const saleCostCoverageSchema = z.object({ coveredBaseCents: z.number().int().safe().positive(), evidence: z.string().trim().min(10).max(2000), scope: z.literal('ALL_COSTS_OF_SALE_SLICE') }).strict();
export type SaleCostCoverage = z.infer<typeof saleCostCoverageSchema>;
export function validateSaleCostCoverage(raw: unknown, saleBaseCents: number, allocationCount: number): SaleCostCoverage {
  const p = saleCostCoverageSchema.safeParse(raw);
  if (!p.success || !Number.isSafeInteger(saleBaseCents) || saleBaseCents <= 0 || p.data.coveredBaseCents > saleBaseCents || allocationCount <= 0) throw new RentabilidadError('INSTALLATION_ESTIMATE_SALE_COVERAGE_INVALID',409);
  return p.data;
}
export function installationEstimateCost(input: { baseCents: number | null; marginPct: number | null; manualCostCents?: number; manualAllocationCount?: number; coverage?: SaleCostCoverage | null; blocked?: boolean }) {
  const pending = (reason: string) => ({ costCents: null, estimatedCostCents: null, manualCostCents: input.manualCostCents ?? 0, remainingBaseCents: null, costStatus: 'PENDIENTE' as const, label: `PENDIENTE · ${reason}` });
  if (input.blocked) return pending('asignaciones o fuentes no acreditadas; revisar antes de estimar');
  if (input.baseCents === null || !Number.isSafeInteger(input.baseCents) || input.baseCents <= 0) return pending('BASE positiva de venta no acreditada; abonos requieren evidencia propia');
  const count = input.manualAllocationCount ?? 0, manual = input.manualCostCents ?? 0;
  if (!Number.isSafeInteger(manual) || manual < 0 || !Number.isSafeInteger(count) || count < 0 || manual > 0 && count === 0) return pending('coste manual inválido');
  let covered = 0;
  if (count > 0) {
    try { covered = validateSaleCostCoverage(input.coverage, input.baseCents, count).coveredBaseCents; }
    catch { return pending('MANUAL (Víctor) parcial sin BASE de venta cubierta acreditada; no se infiere de coste/ingreso ni de material completo'); }
  } else if (input.coverage) return pending('cobertura sin compras asignadas');
  const remaining = input.baseCents-covered;
  if (remaining === 0) return { costCents: manual, estimatedCostCents: 0, manualCostCents: manual, remainingBaseCents: 0, costStatus: 'MANUAL' as const, label: 'MANUAL (Víctor)' };
  if (input.marginPct === null || !margin.safeParse(input.marginPct).success) return pending('margen sin versión guardada vigente');
  const bp = BigInt(Math.round(input.marginPct*100));
  const estimated = Number((BigInt(remaining)*(BigInt(10000)-bp)+BigInt(5000))/BigInt(10000));
  if (!Number.isSafeInteger(estimated+manual)) return pending('importe fuera de rango');
  return { costCents: estimated+manual, estimatedCostCents: estimated, manualCostCents: manual, remainingBaseCents: remaining, costStatus: 'ESTIMADO' as const,
    label: `${count ? 'MANUAL (Víctor) + ' : ''}ESTIMADO (margen ${input.marginPct} %)` };
}
