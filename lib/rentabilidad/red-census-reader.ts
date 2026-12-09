import { redCensusFlags, redCensusTermination, redCensusCutoff, summarizeRedCensus, redCensusNotice, VICTOR_RED_CENSUS_DECISION, type RedCensusFlags } from './red-census-decision';

const code = (r: any) => String(r.contractCode ?? r.codigoContratoIsp ?? r.codigo ?? '');
const red = (r: any) => r.product === 'Red propia';
const real = (r: any) => Number(r.rawCost ?? r.cost ?? 0);
const estimated = (r: any) => Number(r.rawEstimatedCost ?? r.estimatedCost ?? 0);
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Pure final public reader, AFTER existing allocation. No engine, DB, cache or ISP.
 * Product pools/income and every surviving contract stay unchanged; excluded
 * assignments become the existing product's NoContrato/unallocated balance. */
export function readRedCensusReport<T extends Record<string, any>>(report: T): T {
  const month = String(report.period ?? '');
  if (!redCensusCutoff(month) || !['real', 'contratado'].includes(report.mode)
    || report.controls?.redCensus?.decision === VICTOR_RED_CENSUS_DECISION.version
      && report.controls.redCensus.cutoff === redCensusCutoff(month)) return report;
  const all = [...(report.clients ?? []).flatMap((c: any) => c.contracts ?? []), ...(report.contracts ?? [])];
  const rows = new Map<string, any>();
  for (const r of all) if (red(r) && code(r) && !r.sinContrato) rows.set(code(r), r);
  if (!rows.size) return report;
  const removed = [...rows.values()].filter(r => redCensusTermination(code(r), month));
  const removedCodes = new Set(removed.map(code));
  const deltaReal = money(removed.reduce((s, r) => s + real(r), 0));
  const deltaEstimated = money(removed.reduce((s, r) => s + estimated(r), 0));
  const decorate = (r: any) => !red(r) || r.sinContrato ? r : { ...r, ...redCensusFlags(code(r), month, r.rawIncome ?? r.income) };
  const keep = (r: any) => !red(r) || !removedCodes.has(code(r));
  const clients = (report.clients ?? []).map((c: any) => {
    const old = c.contracts ?? [], exclusions = old.filter((r: any) => red(r) && removedCodes.has(code(r)));
    if (!old.some(red)) return c;
    const next: any = { ...c, contracts: old.filter(keep).map(decorate) };
    // Preserve other-product rows verbatim; subtract only excluded Red aggregates.
    for (const field of ['cost', 'rawCost', 'estimatedCost', 'rawEstimatedCost', 'income', 'rawIncome', 'contractedIncome', 'forecastIncome']) {
      if (exclusions.length && typeof c[field] === 'number') next[field] = c[field] - exclusions.reduce((s: number, r: any) => s + Number(r[field] ?? 0), 0);
    }
    return next;
  });
  const active = [...rows.values()].filter(keep).filter(r => r.tieneRedpropia !== false && r.redCostBasis !== 'NO_MATRIX').map(decorate);
  const summary = summarizeRedCensus(active as RedCensusFlags[], month, removed.length);
  const componentBalance = (p: any) => {
    if (!removed.length || !p.redComponentes?.sourceParts) return {};
    let movedReal = 0, movedEstimated = 0;
    const sourceParts = p.redComponentes.sourceParts.map((s: any) => {
      const moved = money((s.allocations ?? []).filter((a: any) => removedCodes.has(String(a.key))).reduce((n: number, a: any) => n + a.amount, 0));
      if (s.status === 'REAL') movedReal += moved; else movedEstimated += moved;
      return (s.allocations ?? []).some((a: any) => removedCodes.has(String(a.key))) ? { ...s, allocations: s.allocations.filter((a: any) => !removedCodes.has(String(a.key))),
        allocated: money(s.allocated - moved), unallocated: money(s.unallocated + moved) } : s;
    });
    return { redComponentes: { ...p.redComponentes, sourceParts,
      allocatedReal: money(p.redComponentes.allocatedReal - movedReal), allocatedEstimated: money(p.redComponentes.allocatedEstimated - movedEstimated),
      unallocatedReal: money(p.redComponentes.unallocatedReal + movedReal), unallocatedEstimated: money(p.redComponentes.unallocatedEstimated + movedEstimated) } };
  };
  const products = (report.products ?? []).map((p: any) => !red(p) ? p : {
    // `contracts` is the legacy transport row census (annual validator); the
    // explicit active census excludes matrix-outside rows and NoContrato.
    ...p, ...componentBalance(p), contracts: [...rows.values()].filter(keep).length, redCensusActive: active.length,
    ...(removed.length ? { unallocatedCost: money(Number(p.unallocatedCost ?? 0) + deltaReal),
      unallocatedEstimatedCost: money(Number(p.unallocatedEstimatedCost ?? 0) + deltaEstimated) } : {}),
  });
  const transfer = removed.map(r => ({ code: code(r), date: redCensusTermination(code(r), month)!.date,
    reason: redCensusTermination(code(r), month)!.reason, source: VICTOR_RED_CENSUS_DECISION.source,
    sourceSha256: VICTOR_RED_CENSUS_DECISION.sourceSha256, real: real(r), estimated: estimated(r),
    components: (r.costSources ?? []).map((s: any) => ({ component: s.component ?? null, source: s.source ?? null,
      sourceId: s.sourceId ?? null, amount: s.amount ?? null, status: s.status ?? null })) }));
  return { ...report, products, clients,
    ...(Array.isArray(report.contracts) ? { contracts: report.contracts.filter(keep).map(decorate) } : {}),
    controls: { ...(report.controls ?? {}), redCensus: { ...summary, transferredToNoContrato: { real: deltaReal, estimated: deltaEstimated, rows: transfer } } },
    notices: [...(report.notices ?? []), redCensusNotice(summary)] };
}

/** Dataset reader shares the same cutoff/flags, after allocation and before any
 * scope, simulation, export or approval. Synthetic NoContrato never counts. */
export function readRedCensusDataset<T extends { grupos: { nombre: string }[]; contratos: any[]; meta: any }>(ds: T, month: string): T {
  if (!redCensusCutoff(month) || ds.meta?.redCensus?.decision === VICTOR_RED_CENSUS_DECISION.version
    && ds.meta.redCensus.cutoff === redCensusCutoff(month)) return ds;
  const isRed = (r: any) => ds.grupos[r.grupo]?.nombre === 'Red propia';
  const removed = ds.contratos.filter(r => isRed(r) && !r.sinContrato && redCensusTermination(String(r.codigo), month));
  const removedKeys = new Set(removed.map(r => r.clave));
  const total = money(removed.reduce((s, r) => s + r.coste, 0)), est = money(removed.reduce((s, r) => s + r.costeEstimado, 0));
  const parts: Record<string, { real: number; estimado: number }> = {};
  for (const r of removed) for (const [name, p] of Object.entries(r.componentesRed ?? {}) as [string, any][]) {
    const v = parts[name] ?? { real: 0, estimado: 0 };
    parts[name] = { real: money(v.real + p.real), estimado: money(v.estimado + p.estimado) };
  }
  const contracts = ds.contratos.filter(r => !isRed(r) || !removedKeys.has(r.clave)).map(r => {
    if (!isRed(r)) return r;
    if (r.sinContrato) {
      if (r.clave !== 'sc:red-propia:sin-repartir' || !removed.length) return r;
      const components = { ...(r.componentesRed ?? {}) };
      for (const [name, p] of Object.entries(parts)) components[name] = { real: money((components[name]?.real ?? 0) + p.real), estimado: money((components[name]?.estimado ?? 0) + p.estimado) };
      return { ...r, coste: money(r.coste + total), costeEstimado: money(r.costeEstimado + est), componentesRed: components };
    }
    return { ...r, ...redCensusFlags(String(r.codigo), month, r.ingreso) };
  });
  if (removed.length && !contracts.some(r => isRed(r) && r.clave === 'sc:red-propia:sin-repartir')) throw Error('RED_CENSUS_EXISTING_NOCONTRATO_REQUIRED');
  const active = contracts.filter(r => isRed(r) && !r.sinContrato && r.tieneRedpropia !== false);
  const summary = summarizeRedCensus(active, month, removed.length);
  return { ...ds, contratos: contracts, meta: { ...ds.meta, redCensus: summary,
    avisos: [...(ds.meta.avisos ?? []), redCensusNotice(summary)],
    excluidos: [...(ds.meta.excluidos ?? []), ...(removed.length ? [{ producto: 'Red propia', contratos: removed.length,
      ingreso: money(removed.reduce((s, r) => s + r.ingreso, 0)), motivo: VICTOR_RED_CENSUS_DECISION.reason,
      fuente: VICTOR_RED_CENSUS_DECISION.source, fuenteSha256: VICTOR_RED_CENSUS_DECISION.sourceSha256,
      corte: summary.cutoff, decision: summary.decision, bajas: removed.map(r => ({ codigo: r.codigo,
        fecha: redCensusTermination(String(r.codigo), month)!.date, motivo: 'Baja acreditada' })) }] : [])] } };
}
