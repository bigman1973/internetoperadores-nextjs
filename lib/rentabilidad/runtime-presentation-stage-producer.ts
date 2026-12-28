import { assertBusinessBlocksSelect } from './bloques-reader';
import { sourceHash } from './types';
import { readPublishedDetailReports } from './detail-cache-store';
import { FAST_SCOPE, FAST_SUMMARY_SCHEMA, validateFastSummary, type FastSummary } from './fast-summary';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { readRuntimeSource } from './runtime-presentation-store';
import { sealRuntimePresentation, type RuntimeSource, type RuntimePresentation } from './runtime-presentation';
import { assertDerivedTransaction, derivedDatabase } from './derived-publication-jobs';
import type { DetailPrincipal } from './detail-cache';
import { readPr25PanelContext, type Pr25PanelContext } from './pr25-panel-context';
import { readAnnualServiceSource, type DacastAnnualServiceSource } from './annual-services-store';
import { buildAnnualServices, readAnnualServiceReport } from './annual-services';
import { attachDacastInvoiceEvidence, projectAnnualServicesReport } from './annual-services-projection';
import { projectReconciliationReport, projectReconciliationFastSummary } from './reconciliation-report';
import { projectBilledIncomeReport } from './billed-income-projection';
import { readRedComponentesVersions, networkReferences } from './red-componentes-store';
import { effectiveRedComponentesConfig } from './red-componentes';
import { decorateRedCostPresentation, redPresentationRuleHash } from './red-cost-presentation';
import type { ReconciliationResponse } from './reconciliation-types';
import { projectStagingClassifications } from './staging-classification';
import { projectStagingDocumentaryReports } from './staging-documentary';
import { m2DashboardStagingEnabled } from '../m2/dashboard-summary-access';

export const STAGE_RUNTIME_PERIODS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
export type StageRuntimeInputs = { context: Pr25PanelContext | null; annual: DacastAnnualServiceSource | null;
  red: any[]; responses: ReconciliationResponse[]; summaries: FastSummary[] };
/** Pure composition of existing financial projectors. No private filesystem paths,
 * source graph duplication, source writes, provider clients or interactive auth. */
export function projectStageRuntimePresentations(bases: any[], inputs: StageRuntimeInputs, source: RuntimeSource): RuntimePresentation[] {
  if (bases.length !== 12 || bases.some((r, i) => r.period !== STAGE_RUNTIME_PERIODS[i]) || inputs.summaries.length !== 12) throw Error('RUNTIME_PRESENTATION_COVERAGE_REQUIRED');
  const classified = bases.map(base => {
    if (!inputs.red.length) return base;
    const native = { ...base, monthly: (base.monthly ?? []).map((m: any) => m.month === base.period ? { ...m, products: base.products } : m) };
    return projectStagingClassifications(native, effectiveRedComponentesConfig(networkReferences(inputs.red), base.period));
  });
  const income = classified.map(base => {
    const composed = { ...base, monthly: (base.monthly ?? []).map((m: any) => {
      const own = classified.find(r => r.period === m.month);
      return own ? { ...m, products: own.products, clients: own.clients, serviceDevengo: own.serviceDevengo } : m;
    }) };
    const projected: any = projectBilledIncomeReport(projectReconciliationReport(composed, inputs.responses), inputs.context?.income ?? null);
    return { ...projected, monthly: (projected.monthly ?? []).map((m: any) => {
      const original = (base.monthly ?? []).find((b: any) => b.month === m.month), next = { ...m };
      for (const key of ['clients', 'contracts']) if (!Object.hasOwn(original ?? {}, key)) delete next[key];
      return next;
    }) };
  });
  const documentary = projectStagingDocumentaryReports(income, { carrierLines: true, carrierContractMap: true });
  const final = documentary.map(report => {
    let result = report;
    if (inputs.annual) {
      const contracts = (report.clients ?? []).flatMap((c: any) => c.contracts ?? []);
      const templus = Object.fromEntries(['4922', '4923'].map(code => {
        const contract = contracts.find((k: any) => String(k.contractCode) === code);
        const values = (contract?.costSources ?? []).filter((s: any) => s.component === 'TEMPLUS').map((s: any) => s.amount);
        return [code, values.length && values.every((v: any) => typeof v === 'number' && Number.isFinite(v)) ? values.reduce((a: number, b: number) => a + b, 0) : null];
      }));
      const dto = buildAnnualServices({ ...inputs.annual, selectedMonth: report.period, templus });
      if (inputs.annual.dacastInvoiceEvidence) attachDacastInvoiceEvidence(dto, inputs.annual.dacastInvoiceEvidence);
      const projected = projectAnnualServicesReport(report, dto, { environment: 'STAGING', sourceHash: dto.controls.sourceHash, monthlyReports: documentary,
        ...(inputs.annual.dacastInvoiceEvidence ? { dacastInvoiceEvidence: inputs.annual.dacastInvoiceEvidence } : {}) });
      dto.controls.financialProjectionApplied = projected.controls?.annualServicesFinancial?.version === 'PR25_DACAST_FINANCIAL_V1';
      if (dto.controls.financialProjectionApplied) dto.notes[0] = 'Proyección financiera staging aplicada: licencia y coste en octubre, sin mensualizar. Esta tarjeta anual no se suma de nuevo a los bloques.';
      result = readAnnualServiceReport(projected, dto);
    }
    if (!inputs.red.length) return result;
    const config = effectiveRedComponentesConfig(networkReferences(inputs.red), report.period);
    const version = Math.max(0, ...inputs.red.filter(v => redPresentationRuleHash(v.payload.config) === redPresentationRuleHash(config)).map(v => v.version));
    return decorateRedCostPresentation(result, config, version);
  });
  return final.map(report => {
    const summary = inputs.summaries.find(s => s.period === report.period);
    if (!summary || summary.revision !== source.revision) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
    const through = Object.hasOwn(summary.ytd, 'closedThrough') ? summary.ytd.closedThrough : summary.period;
    // Closing delta is pinned to exactly the selected sealed closing month, never
    // December or the currently displayed month when closedThrough differs.
    const closedBase = bases.find(r => r.period === through), closedNext = final.find(r => r.period === through);
    if (!closedBase || !closedNext) throw Error('RUNTIME_PRESENTATION_CLOSING_REQUIRED');
    return sealRuntimePresentation(report, projectReconciliationFastSummary(summary, closedBase, closedNext), source);
  });
}
export async function prepareStageRuntimePresentations(principal: DetailPrincipal): Promise<RuntimePresentation[]> {
  const db = await derivedDatabase(principal);
  const snapshot = async (extra: boolean) => db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const config = await assertDerivedTransaction(tx, principal, true);
    if (config.environment !== 'STAGING') throw Error('DERIVED_ENVIRONMENT_REQUIRED');
    const q = (sql: string, args: unknown[] = []) => { assertBusinessBlocksSelect(sql); return tx.$queryRawUnsafe<any[]>(sql, ...args); };
    const source = await readRuntimeSource(q);
    if (!extra) return { source, inputs: null };
    const context = await readPr25PanelContext(q, '2026');
    const annual = await readAnnualServiceSource(q, '2026-11', new Date().toISOString().slice(0, 10));
    const red = await readRedComponentesVersions(q);
    const stored = await q(`SELECT period,payload,projection_hash AS hash FROM public.rentabilidad_public_month_summaries
      WHERE scope_hash=$1 AND revision=$2::bigint AND engine=$3 AND schema_version=$4 ORDER BY period LIMIT 12`,
      [FAST_SCOPE, source.revision, BUSINESS_BLOCKS_ENGINE, FAST_SUMMARY_SCHEMA]);
    if (stored.length !== 12) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
    const summaries = stored.map((row, i) => {
      const summary = validateFastSummary(row.payload), head = source.heads[i];
      if (row.period !== STAGE_RUNTIME_PERIODS[i] || summary.period !== row.period || summary.revision !== source.revision
        || summary.projectionHash !== row.hash || row.hash !== head.summaryHash || summary.snapshot.id !== head.id
        || summary.snapshot.version !== head.version || summary.snapshot.sourceHash !== head.hash) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
      return summary;
    });
    return { source, inputs: { context, annual, red, summaries } };
  }, { isolationLevel: 'RepeatableRead', timeout: 45_000, maxWait: 5_000 });
  const before = await snapshot(true);
  if (!before.inputs) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
  const bases = await readPublishedDetailReports([...STAGE_RUNTIME_PERIODS], before.source.revision);
  const { getReconciliation } = await import('./reconciliation-store');
  // Existing read-only services, no session fabrication or provider network.
  const responses: ReconciliationResponse[] = [];
  const providers = ['ZOOM', 'CLOUD_101', 'ACENS', 'GOOGLE_WORKSPACE'] as const;
  for (let i = 0; i < providers.length; i += 4) {
    const settled = await Promise.allSettled(providers.slice(i, i + 4).map(provider =>
      getReconciliation({ provider, year: '2026' }, principal.actorId)));
    for (const response of settled) {
      if (response.status === 'rejected') throw response.reason;
      responses.push(response.value);
    }
  }
  if (before.inputs.context && responses.some(r => r.testContextHash !== sourceHash(before.inputs!.context))) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
  const rows = projectStageRuntimePresentations(bases, { ...before.inputs, responses }, before.source);
  const after = await snapshot(false);
  if (sourceHash(after.source) !== sourceHash(before.source)) throw Error('RUNTIME_PRESENTATION_SOURCE_CHANGED');
  return rows;
}

/** Publisher-owned hook: await only AFTER publishRuntimePresentations has resolved its final
 * transaction. Preparation, beforeInsert/fence callbacks and per-month inserts must NOT call it.
 * The publisher lives outside this module; no publication success is claimed by this helper. */
export async function afterFinalCommitStageRuntimePresentation() {
  if (!m2DashboardStagingEnabled()) return null;
  try {
    const { notifyM2DashboardImport } = await import('../m2/dashboard-summary-import');
    return await notifyM2DashboardImport('rentabilidad-durable-publication');
  } catch {
    console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_IMPORT_FAILED' }));
    return { state: 'error' as const, code: 'M2_IMPORT_FAILED' as const };
  }
}
