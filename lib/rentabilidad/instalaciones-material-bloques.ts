import type {
  BusinessBlocks, BusinessDocument, BusinessPeriod, BusinessInstallationMaterialSummary,
  BusinessDocumentInstallationMaterial,
} from './bloques';
import type { InstallationMaterialPilot, InstallationMaterialRow } from './instalaciones-material-core';
import { sourceHash } from './types';

export type InstallationMaterialBlocksInput = {
  pilot: InstallationMaterialPilot;
  /** Current material census, independent of the historical report sourceHash. */
  materialSourceHash: string;
  bookDateMax?: string | null;
};
const BLOCK = 'INSTALACIONES_PROYECTOS';
const POLICY = 'instalaciones-material-bloques-20261204-v1';
const NOT_ADDITIVE = 'Material analítico separado: knownMaterial/knownCostCents NO se suman a knownCost, cost ni a márgenes previos. No modifica ingresos, personal, MAYORISTA ni total económico.';
const MARGIN_BASIS = 'Margen exclusivamente TRAS MATERIAL SIN PERSONAL, no margen de empresa. Coste completo y margen del bloque null mientras quede cualquier documento fuera del piloto o material pendiente, incluidos proyectos.';
function sumCents(values: number[]): number {
  if (values.some(v => !Number.isSafeInteger(v))) throw Error('INSTALLATION_MATERIAL_BLOCKS_AMOUNT_INVALID');
  const total = values.reduce((sum, value) => sum + BigInt(value), BigInt(0));
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < -BigInt(Number.MAX_SAFE_INTEGER)) throw Error('INSTALLATION_MATERIAL_BLOCKS_AMOUNT_OVERFLOW');
  return Number(total);
}
const euro = (cents: number | null): number | null => cents === null ? null : cents / 100;
function moneyCents(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && cents / 100 === value ? cents : null;
}
function income(rows: BusinessDocument[]): number | null {
  if (!rows.length) return null; // Empty observed ledger is not a closed economic zero.
  const cents = rows.map(d => moneyCents(d.income));
  return cents.some(c => c === null) ? null : euro(sumCents(cents as number[]));
}
function matches(row: InstallationMaterialRow, doc: BusinessDocument | undefined): boolean {
  return !!doc && doc.block === BLOCK && doc.id === row.sale.saleId && doc.date === row.sale.date
    && doc.number === row.sale.number && moneyCents(doc.income) === row.revenueCents;
}
/** Pure STAGING/2026 attachment. No DB, persistence, new native links or legacy recalculation.
 * Annual top15 remains annual when attached to monthly/YTD metrics: it is never
 * re-ranked per month. allInstCount/allInstRevenue always describe that annual
 * eligible INST universe; pilotCount/pilotRevenue describe this attachment's period.
 * Native purchase IDs are excluded across ALL document blocks, not just the sale,
 * even if the native relation is invalid/pending: uncertainty never creates stock.
 */
export function applyInstallationMaterialOverlay(blocks: BusinessBlocks, input: InstallationMaterialBlocksInput): BusinessBlocks {
  if (!/^2026-(0[1-9]|1[0-2])$/.test(blocks.period) || blocks.source.environment !== 'STAGING'
    || blocks.source.database !== 'io_staging_finanzas' || blocks.source.readOnly !== true) return blocks;
  const original = input.pilot;
  if (original.scope.year !== 2026 || original.scope.limit !== 15 || original.scope.series !== 'INST'
    || original.scope.noMayorista !== true || original.scope.readOnly !== true) throw Error('INSTALLATION_MATERIAL_BLOCKS_SCOPE_INVALID');
  const docsById = new Map(blocks.documents.map(d => [d.id, d]));
  const nativePurchaseIds = new Set(blocks.documents.flatMap(d => d.purchaseDocuments.map(p => p.id)));
  const excludedBySale = new Map<string, string[]>();
  let changed = false;
  const pilot15 = original.pilot15.map(row => {
    const docMatches = matches(row, docsById.get(row.sale.saleId));
    const excluded = [...new Set(row.allocations.filter(a => nativePurchaseIds.has(a.purchaseId)).map(a => a.purchaseId))].sort();
    excludedBySale.set(row.sale.saleId, excluded);
    const warnings = [...row.warnings];
    if (!docMatches) warnings.push(`INSTALLATION_MATERIAL_BLOCK_DOCUMENT_MISMATCH:${row.sale.saleId}`);
    for (const id of excluded) warnings.push(`INSTALLATION_MATERIAL_NATIVE_PURCHASE_EXCLUDED:${id}`);
    const allocations = row.allocations.filter(a => docMatches && !nativePurchaseIds.has(a.purchaseId)).map(a => ({ ...a }));
    const removed = allocations.length !== row.allocations.length || !docMatches;
    changed ||= removed;
    if (!removed) return { ...row, allocations, warnings: [...new Set(warnings)] };
    const knownCostCents = sumCents(allocations.map(a => a.amountCents));
    return { ...row, allocations, knownCostCents, costCents: null, fullMaterialCostCents: null,
      marginAfterMaterialCents: null, marginAfterMaterialPct: null, materialComplete: false,
      coveragePct: null, coverageBasis: 'DESCONOCIDA' as const,
      status: allocations.length ? row.status : 'PENDIENTE' as const, costStatus: 'PENDIENTE' as const,
      label: 'PENDIENTE · compras nativas o documento no conciliado excluidos del overlay; coste material completo desconocido',
      warnings: [...new Set(warnings)] };
  });
  if (new Set(pilot15.map(r => r.sale.saleId)).size !== pilot15.length || pilot15.length > 15) throw Error('INSTALLATION_MATERIAL_BLOCKS_PILOT_INVALID');
  const knownCostCents = sumCents(pilot15.map(r => r.knownCostCents));
  const pendingCount = pilot15.filter(r => !r.materialComplete).length;
  const pilotComplete = pilot15.length > 0 && pendingCount === 0;
  // Include both history/analytical proof and current native intersections. The
  // store's census hash alone intentionally need not change on a decision append.
  const materialSourceHash = sourceHash({ policy: POLICY, materialCensusHash: input.materialSourceHash,
    analyticalHash: original.references.analyticalHash,
    nativePurchaseIds: [...nativePurchaseIds].sort(),
    documents: blocks.documents.filter(d => d.block === BLOCK).map(d => ({ id: d.id, date: d.date, number: d.number, income: d.income })).sort((a, b) => a.id.localeCompare(b.id)),
    overlay: pilot15.map(r => ({ id: r.sale.saleId, allocations: r.allocations, complete: r.materialComplete, warnings: r.warnings })) });
  const pilot: InstallationMaterialPilot = { ...original, pilot15,
    totals: { ...original.totals, knownCostCents,
      fullMaterialCostCents: pilotComplete ? knownCostCents : null, costCents: pilotComplete ? knownCostCents : null,
      marginAfterMaterialCents: pilotComplete ? sumCents([original.totals.pilotRevenueCents, -knownCostCents]) : null,
      pendingCount, completeCount: pilot15.length - pendingCount,
      coveragePct: pilotComplete ? 100 : changed ? null : original.totals.coveragePct },
    references: { ...original.references, analyticalHash: changed
      ? sourceHash({ coreAnalyticalHash: original.references.analyticalHash, materialSourceHash }) : original.references.analyticalHash },
    recommendations: [...original.recommendations,
      ...pilot15.filter(r => r.warnings.some(w => /BLOCK_DOCUMENT_MISMATCH|NATIVE_PURCHASE_EXCLUDED/.test(w))).map(r => ({
        saleId: r.sale.saleId, code: 'REVISAR_INTERSECCION_NATIVA', message: 'Compra ya referenciada por el libro o documento no conciliado: no se suma coste material; revisar evidencia nativa.' }))],
    notes: [...new Set([...original.notes, NOT_ADDITIVE, MARGIN_BASIS])] };
  const rowsById = new Map(pilot15.map(r => [r.sale.saleId, r]));
  function summary(period: string, docs: BusinessDocument[]): BusinessInstallationMaterialSummary {
    const blockDocs = docs.filter(d => d.block === BLOCK);
    const rows = blockDocs.map(d => rowsById.get(d.id)).filter((r): r is InstallationMaterialRow => !!r && matches(r, docsById.get(r.sale.saleId)));
    const complete = blockDocs.length > 0 && rows.length === blockDocs.length && rows.every(r => r.materialComplete);
    const known = sumCents(rows.map(r => r.knownCostCents));
    const blockIncome = income(blockDocs);
    const blockIncomeCents = moneyCents(blockIncome);
    const fullMaterialCost = complete ? known : null;
    const warnings = [...new Set(rows.flatMap(r => r.warnings))];
    if (blockDocs.length !== rows.length) warnings.push('INSTALLATION_MATERIAL_BLOCK_HAS_OUTSIDE_PILOT_DOCUMENTS');
    return { scope: pilot.scope, period, blockDocumentCount: blockDocs.length, blockIncome,
      allInstCount: pilot.totals.allInstCount, allInstRevenue: euro(pilot.totals.allInstRevenueCents)!,
      pilotCount: rows.length, pilotRevenue: euro(sumCents(rows.map(r => r.revenueCents)))!,
      outsidePilotCount: pilot.totals.outsidePilotCount, outsidePilotDocumentCount: blockDocs.length - rows.length,
      pilotSaleIds: rows.map(r => r.sale.saleId), knownMaterial: euro(known)!, fullMaterialCost: euro(fullMaterialCost),
      coverage: complete ? 100 : null, marginAfterMaterial: complete && blockIncomeCents !== null
        ? euro(sumCents([blockIncomeCents, -known])) : null,
      materialComplete: complete, pendingCount: rows.filter(r => !r.materialComplete).length,
      completeCount: rows.filter(r => r.materialComplete).length, materialSourceHash,
      additiveToKnownCost: false, companyMargin: null, warnings: [...warnings, NOT_ADDITIVE, MARGIN_BASIS] };
  }
  const documents = blocks.documents.map(doc => {
    const row = rowsById.get(doc.id);
    if (!row || !matches(row, doc)) return doc;
    const installationMaterial: BusinessDocumentInstallationMaterial = { ...row,
      knownMaterial: euro(row.knownCostCents)!, fullMaterialCost: euro(row.fullMaterialCostCents),
      coverage: row.coveragePct, marginAfterMaterial: euro(row.marginAfterMaterialCents), materialSourceHash,
      additiveToKnownCost: false, excludedNativePurchaseIds: excludedBySale.get(doc.id) ?? [] };
    return { ...doc, installationMaterial };
  });
  function attach(period: BusinessPeriod, key: string): BusinessPeriod {
    const ids = new Set(period.blocks.find(b => b.id === BLOCK)?.documents ?? []);
    const material = summary(key, blocks.documents.filter(d => ids.has(d.id)));
    return { ...period, blocks: period.blocks.map(b => b.id === BLOCK ? { ...b, installationMaterial: material } : b) };
  }
  const months = blocks.months.map(m => attach(m, m.month ?? blocks.period));
  const selected = months.find(m => m.month === blocks.selected.month) ?? attach(blocks.selected, blocks.period);
  return { ...blocks, documents, months, selected, ytd: attach(blocks.ytd, `2026-YTD-${blocks.period.slice(5)}`),
    installationMaterial: { ...summary('2026', blocks.documents.filter(d => d.date.startsWith('2026-'))),
      pilot, bookDateMax: input.bookDateMax ?? null },
    source: { ...blocks.source, materialSourceHash } };
}
