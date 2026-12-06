import type { BusinessBlocks, BusinessBlocksInput, BusinessMetric } from './bloques';
import { MEETING_POLICY, OPEN_PERIODS, meetingInstallation } from './meeting-policy';
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const own = (r: any, k: string) => Object.hasOwn(r ?? {}, k);
const amount = (r: any, k: string): number | null => {
  const value = own(r,k) ? r[k] : null;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const sum = (v: (number|null)[]) => v.every(x => x === null) ? null : money(v.reduce<number>((s,n) => s + (n ?? 0),0));
const norm = (v: unknown) => String(v ?? '').toUpperCase().trim().replace(/\s+/g,' ');
function financial(metric: BusinessMetric, previous: any = {}) {
  return { ...previous, financialProjection:'NATIVE_INVOICE_LEDGER_ONCE', income: metric.income, rawIncome: metric.income, cost: metric.cost, rawCost: metric.cost,
    knownCost: metric.knownCost, estimatedCost: metric.estimatedCost, rawEstimatedCost: metric.estimatedCost,
    margin: metric.margin, marginPct: metric.marginPct, marginIncome: metric.marginIncome, excludedMarginIncome: metric.excludedMarginIncome,
    incomePending: metric.income === null, costPending: metric.cost === null, pending: metric.status === 'PENDIENTE', status: metric.status,
    personalPool: metric.personal, afterPersonal: metric.afterPersonal, afterPersonalMarginPct: metric.afterPersonalMarginPct,
    afterPersonalCents: metric.afterPersonal === null ? null : String(Math.round(metric.afterPersonal*100)),
    allocatedPersonalCents: metric.personal === null ? null : String(Math.round(metric.personal*100)),
    provisionalMargin: metric.margin, provisionalMarginPct: metric.marginPct,
    afterPersonalProvisional: metric.afterPersonal, afterPersonalProvisionalMarginPct: metric.afterPersonalMarginPct,
    sourceBasis: [MEETING_POLICY,'NATIVE_INVOICE_LEDGER_ONCE','KNOWN_ESTIMATED_COSTS_NOT_CLOSED'], state: metric.status === 'REAL' ? 'REAL' : metric.status === 'PENDIENTE' ? 'PENDIENTE' : 'ESTIMADO' };
}
/** Postread, versioned overlay. Original snapshot is never mutated. Native blocks are the sole
 * consolidated basis. Legacy product/contract breakdowns remain reference-only where invoice
 * identities cannot reconcile them; no product revenue weights or customer names allocate costs. */
export function projectMeetingReport(report: any, blocks: BusinessBlocks, input: Pick<BusinessBlocksInput,'sales'|'zoomInvoiceCostsByMonth'>): any {
  if (report.mode === 'contratado' || !input.zoomInvoiceCostsByMonth) return report;
  const result = structuredClone(report), period = String(report.period);
  const nativeZoom = input.sales.filter(s => s.series === 'ZOOM' && !s.identityConflict && !['ANULADA','BORRADOR'].includes(s.state ?? ''));
  const installationDocs = blocks.documents.filter(d => input.sales.some(s => s.id === d.id && !!meetingInstallation(s)));
  const projectZoom = (p: any, month: string) => {
    if (p.product !== 'Zoom') return p;
    const cost = input.zoomInvoiceCostsByMonth![month], sales = nativeZoom.filter(s => s.date.startsWith(month));
    const values = sales.map(s => s.base === null ? null : Number(s.base));
    const income = sales.length && values.every(v => v !== null && Number.isFinite(v)) ? sum(values) : null;
    const c = cost?.cost ?? null;
    return { ...p, income, rawIncome: income, incomeRecurring: 0, incomeOneOff: income, rawForecastIncome: null, forecastIncome: null,
      cost: c === null ? null : cost?.knownCost ?? null, rawCost: c === null ? null : cost?.knownCost ?? null, observedInvoiceCost:c, knownCost: cost?.knownCost ?? null,
      estimatedCost: c === null ? null : money(c - (cost?.knownCost ?? 0)), rawEstimatedCost: c === null ? null : money(c - (cost?.knownCost ?? 0)),
      margin: income === null || c === null ? null : money(income-c), marginPct: income === null || c === null || !income ? null : money(100*(income-c)/income),
      marginRecurring: null, costRecurring: 0, oneOffCost: c, pending: !cost?.complete || income === null, costPending: c === null,
      incomePending: income === null, status: c === null || income === null ? 'PENDIENTE' : cost?.complete ? 'REAL' : 'ESTIMADO',
      sources: cost?.sources ?? [], periodBasis: 'INVOICE_MONTH_ZOOM_VICTOR_20261206', allocationPending: true,
      notes: [...(p.notes ?? []), 'Venta y compra Zoom completas en su mes de factura. Licencia anual no mensualiza. Sin factura: cobertura desconocida, nunca media histórica ni coste cero certificado. Coste no asignado por cliente sin vínculo documental.'] };
  };
  result.monthly = (result.monthly ?? []).map((m: any) => {
    const b = blocks.months.find(p => p.month === m.month);
    return { ...m, products: (m.products ?? []).map((p: any) => projectZoom(p,m.month)), periodState: b?.periodState,
      consolidated: b ? financial(b.total,m.consolidated) : m.consolidated,
      draxtonGroup: b ? financial(b.blocks.find(v => v.id === 'DRAXTON_RECURRENTE')!,m.draxtonGroup) : m.draxtonGroup };
  });
  result.products = (result.products ?? []).map((p: any) => projectZoom(p,period));
  // If there was no legacy Zoom row, preserve native invoice business rather than silently drop it.
  for (const m of result.monthly) if (!m.products.some((p: any) => p.product === 'Zoom') && (input.zoomInvoiceCostsByMonth![m.month]?.cost !== null || nativeZoom.some(s => s.date.startsWith(m.month)))) m.products.push(projectZoom({ product:'Zoom',contracts:0 },m.month));
  if (!result.products.some((p: any) => p.product === 'Zoom') && (input.zoomInvoiceCostsByMonth![period]?.cost !== null || nativeZoom.some(s => s.date.startsWith(period)))) result.products.push(projectZoom({ product:'Zoom',contracts:0 },period));
  const selected = blocks.selected, d = selected.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!, io = selected.blocks.find(b => b.id === 'IO_TELECOM')!;
  const total = financial(selected.total,result.summary?.month), ytd = financial(blocks.ytd.total,result.summary?.ytd);
  const declaration = selected.periodState;
  if (declaration) Object.assign(total,{ periodState: declaration, billingPending:true, billingMessage:declaration.reason });
  result.summary = { ...result.summary, month: total, ytd: { ...ytd, closedThrough:blocks.ytd.closedThrough, excludedOpenMonths:blocks.ytd.excludedOpenMonths },
    consolidated: financial(selected.total,result.summary?.consolidated), ioTelecom: financial(io,result.summary?.ioTelecom),
    draxtonGroup: { ...financial(d,result.summary?.draxtonGroup), billingPending:!!declaration, billingMessage:declaration?.reason ?? null, periodState:declaration },
    consolidatedYtd: ytd, consolidatedAnnual: financial(blocks.ytd.total,result.summary?.consolidatedAnnual),
    notice: 'Consolidado nativo por fecha de factura, una vez. Desgloses analíticos legacy por contrato/producto son referencia no conciliada donde faltan vínculos; no son una segunda fuente de ingreso. Acumulado excluye diciembre abierto.' };
  const december = blocks.months.find(m => m.month?.endsWith('-12'));
  if (december?.periodState) result.summary.december = { ...financial(december.total,result.summary.december), periodState:december.periodState, status:'ABIERTO' };
  result.consolidated = { ...(result.consolidated ?? {}), engine:MEETING_POLICY, period, month:result.summary.consolidated,
    ytd:result.summary.consolidatedYtd, annual:result.summary.consolidatedAnnual, ioTelecom:result.summary.ioTelecom, draxtonGroup:result.summary.draxtonGroup,
    byMonth:Object.fromEntries(result.monthly.map((m: any) => [m.month,m.consolidated])), notes:[result.summary.notice] };
  result.periodState = declaration;
  result.nativeInstallationDocuments = installationDocs.map(d => ({ id:d.id,number:d.number,date:d.date,clientName:d.clientName,income:d.income,cost:d.cost,margin:d.margin,status:d.status,notes:d.notes }));
  // Never retain monthly-spread client/contract Zoom margins after replacing product costs. Exact
  // customer-name identity may disclose invoice income only; supplier allocation remains unknown.
  result.clients = (result.clients ?? []).map((c: any) => {
    let changed = false;
    const contracts = (c.contracts ?? []).map((r: any) => {
      if (r.product !== 'Zoom') return r;
      changed = true;
      return { ...r, legacyReferenceIncome:r.income, legacyReferenceCost:r.cost,
        income:null,rawIncome:null,cost:null,rawCost:null,estimatedCost:null,rawEstimatedCost:null,
        incomeRecurring:null,margin:null,marginPct:null,pending:true,pendingCost:true,incomePending:true,
        periodBasis:'INVOICE_MONTH_ZOOM_VICTOR_20261206',coverageReason:'ZOOM_CONTRACT_INVOICE_IDENTITY_NOT_RECONCILED' };
    });
    if (!changed) return c;
    return { ...c, contracts, knownIncome:sum(contracts.map((r: any) => amount(r,'income'))), knownCost:sum(contracts.map((r: any) => amount(r,'cost'))),
      income:null,rawIncome:null,cost:null,rawCost:null,estimatedCost:null,rawEstimatedCost:null,margin:null,marginPct:null,afterPersonalCents:null,
      pending:true,pendingCost:true,incomePending:true,coverageReason:'ZOOM_CONTRACT_INVOICE_IDENTITY_NOT_RECONCILED' };
  });
  result.contracts = result.contracts?.map((r: any) => r.product === 'Zoom' ? { ...r,income:null,rawIncome:null,cost:null,rawCost:null,estimatedCost:null,margin:null,marginPct:null,pending:true,pendingCost:true } : r);
  if (OPEN_PERIODS[period as keyof typeof OPEN_PERIODS]) {
    for (const metric of [result.summary.month,result.summary.consolidated,result.summary.draxtonGroup]) Object.assign(metric,{ margin:null,marginPct:null,afterPersonal:null,afterPersonalCents:null,afterPersonalMarginPct:null,provisionalMargin:null,provisionalMarginPct:null,afterPersonalProvisional:null,afterPersonalProvisionalMarginPct:null,pending:true,state:'PENDIENTE',billingPending:true,billingMessage:declaration?.reason });
  }
  result.meetingProjection = { policy:MEETING_POLICY, basis:'NATIVE_INVOICE_LEDGER_ONCE', sourceHash:blocks.source.sourceHash,
    legacyDimensions:'REFERENCE_NOT_INVOICE_RECONCILED', contractAllocation:'PENDING_UNLESS_NATIVE_DOCUMENT_IDENTITY', closedThrough:blocks.ytd.closedThrough, excludedOpenMonths:blocks.ytd.excludedOpenMonths };
  result.notices = [...new Set([...(result.notices ?? []),result.summary.notice,'Zoom: coste y venta en mes de factura; no se asignan compras a clientes por medias, importes o similitud de nombres. Desglose de contrato pendiente de identidad documental.'])];
  return result;
}
