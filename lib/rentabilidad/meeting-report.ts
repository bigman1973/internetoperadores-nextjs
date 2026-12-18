import type { BusinessBlocks, BusinessBlocksInput, BusinessMetric } from './bloques';
import { MEETING_POLICY, OPEN_PERIODS, meetingInstallation } from './meeting-policy';
import type { ZoomCustomerAllocation } from './pr18-zoom';
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const own = (r: any, k: string) => Object.hasOwn(r ?? {}, k);
const amount = (r: any, k: string): number | null => {
  const value = own(r,k) ? r[k] : null;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const sum = (v: (number|null)[]) => v.every(x => x === null) ? null : money(v.reduce<number>((s,n) => s + (n ?? 0),0));
const norm = (v: unknown) => String(v ?? '').toUpperCase().trim().replace(/\s+/g,' ');
const LEGACY_ZOOM_POLICY = 'INVOICE_MONTH_ZOOM_VICTOR_20261206';
const ZOOM_MATCH_NOTE = 'Compra Zoom casada con la venta por cliente final exacto o alias explícito autorizado. Coste íntegro en el mes de la venta, sin mensualizar ni dividir entre 12. Sin compra identificada, coste y margen pendientes; nunca coste cero ni margen inventado. Compras sin venta permanecen en su mes de compra con alerta.';
const ZOOM_CONTRACT_NOTE = 'Referencia legacy de contrato: el casado por cliente/factura no acredita una relación con este contrato. Ingreso, coste y margen de contrato pendientes de identidad documental; no repartir por cliente, pesos de ingreso ni similitud.';
const ZOOM_ALERT_INFO: Record<string, { type: string; title: string }> = {
  ZOOM_SALE_COST_PENDING: { type:'ZOOM_COSTE_VENTA_PENDIENTE', title:'Venta Zoom sin compra identificada: coste y margen pendientes.' },
  ZOOM_SALE_INCOME_PENDING: { type:'ZOOM_INGRESO_VENTA_PENDIENTE', title:'Venta Zoom sin ingreso válido: margen pendiente.' },
  ZOOM_SUPPLIER_COST_COVERAGE_UNKNOWN: { type:'ZOOM_COBERTURA_COSTE_DESCONOCIDA', title:'Sin factura Zoom observada en el mes: cobertura de coste desconocida, no cero certificado.' },
  ZOOM_PURCHASE_ACCOUNTING_REVIEW_PENDING: { type:'ZOOM_REVISION_CONTABLE_PENDIENTE', title:'Compra Zoom pendiente de revisión contable: el casado no convierte el coste estimado en real.' },
  ZOOM_SITGES_NO_SALE: { type:'ZOOM_COMPRA_SIN_VENTA', title:'Sitges: compra Zoom sin venta localizada; permanece íntegra en el mes de compra y sin margen.' },
  ZOOM_ROOMS_EXPANSION_NO_SALE: { type:'ZOOM_AMPLIACION_SIN_VENTA', title:'PSC Rooms: posible ampliación sin venta acreditada; permanece en el mes de compra y no se añade al casado por intuición.' },
  ZOOM_AMBIGUOUS_CUSTOMER: { type:'ZOOM_CLIENTE_AMBIGUO', title:'Compra Zoom con varios clientes candidatos: casado pendiente, sin asignación por similitud.' },
  ZOOM_CUSTOMER_NOT_IDENTIFIED: { type:'ZOOM_CLIENTE_NO_IDENTIFICADO', title:'Compra Zoom sin cliente final exacto o alias autorizado: casado pendiente.' },
  ZOOM_AMBIGUOUS_RENEWAL_SALES: { type:'ZOOM_RENOVACION_AMBIGUA', title:'Varias ventas o renovaciones Zoom del mismo cliente: no se elige por importe ni proximidad de fecha.' },
  ZOOM_NO_NATIVE_SALE: { type:'ZOOM_COMPRA_SIN_VENTA', title:'Compra Zoom sin venta nativa identificada: permanece en el mes de compra, sin margen.' },
  ZOOM_APPROVED_SALE_MISSING_OR_CHANGED: { type:'ZOOM_VENTA_AUTORIZADA_NO_CONCILIADA', title:'La venta Zoom del casado autorizado falta o ha cambiado: revisar identidad documental.' },
  ZOOM_INVALID_PURCHASE: { type:'ZOOM_COMPRA_NO_VALIDA', title:'Compra Zoom con identidad, estado o importe no válido: coste y margen no acreditados.' },
  ZOOM_SALES_NOT_PROVIDED: { type:'ZOOM_CENSO_VENTAS_PENDIENTE', title:'Censo nativo de ventas Zoom no proporcionado: casado por cliente pendiente.' },
};
function financial(metric: BusinessMetric, previous: any = {}) {
  return { ...previous, ...((metric as BusinessMetric & { draxtonFinancialCost?: unknown }).draxtonFinancialCost ? { draxtonFinancialCost: (metric as BusinessMetric & { draxtonFinancialCost?: unknown }).draxtonFinancialCost } : {}), financialProjection:'NATIVE_INVOICE_LEDGER_ONCE', income: metric.income, rawIncome: metric.income, cost: metric.cost, rawCost: metric.cost,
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
 * identities cannot reconcile them. Zoom customer/invoice matches never establish contract links. */
export function projectMeetingReport(report: any, blocks: BusinessBlocks, input: Pick<BusinessBlocksInput,'sales'|'zoomInvoiceCostsByMonth'>): any {
  if (report.mode === 'contratado' || !input.zoomInvoiceCostsByMonth) return report;
  const result = structuredClone(report), period = String(report.period);
  const nativeZoom = input.sales.filter(s => norm(s.series) === 'ZOOM' && s.nativeId != null && !s.identityConflict && !['ANULADA','BORRADOR','RECHAZADA','CANCELADA'].includes(s.state ?? ''));
  const installationDocs = blocks.documents.filter(d => input.sales.some(s => s.id === d.id && !!meetingInstallation(s)));
  const projectZoom = (p: any, month: string) => {
    if (p.product !== 'Zoom') return p;
    const cost = input.zoomInvoiceCostsByMonth![month], sales = nativeZoom.filter(s => s.date.startsWith(month));
    const values = sales.map(s => s.base === null || s.base === '' ? null : Number(s.base));
    const income = sales.length && values.every(v => v !== null && Number.isFinite(v)) ? sum(values) : null;
    const c = cost?.cost ?? null;
    const customerInvoices = cost?.customerAllocations ?? [];
    const hasCustomerAllocation = cost?.customerAllocations !== undefined;
    const covered = customerInvoices.filter(a => a.sale !== null && a.income !== null && a.cost !== null && a.margin !== null);
    // A covered sale cannot certify a neighbour with missing cost (Semiconductores/BME).
    // This is the matched invoice margin subtotal, NOT all revenue minus observed purchases.
    const margin = hasCustomerAllocation ? sum(covered.map(a => a.margin)) : income === null || c === null ? null : money(income-c);
    const marginIncome = hasCustomerAllocation ? sum(covered.map(a => a.income)) : margin === null ? null : income;
    const excludedMarginIncome = hasCustomerAllocation ? sum(customerInvoices.filter(a => a.sale !== null && !covered.includes(a)).map(a => a.income)) ?? (sales.length ? 0 : null) : margin === null ? income : 0;
    const allocationPending = !hasCustomerAllocation || customerInvoices.some(a => a.sale === null || a.income === null || a.cost === null);
    const costPending = c === null || customerInvoices.some(a => a.cost === null);
    const pending = !cost?.complete || income === null || allocationPending;
    return { ...p, income, rawIncome: income, incomeRecurring: 0, incomeOneOff: income, rawForecastIncome: null, forecastIncome: null,
      cost: c === null ? null : cost?.knownCost ?? null, rawCost: c === null ? null : cost?.knownCost ?? null, observedInvoiceCost:c, knownCost: cost?.knownCost ?? null,
      estimatedCost: c === null ? null : money(c - (cost?.knownCost ?? 0)), rawEstimatedCost: c === null ? null : money(c - (cost?.knownCost ?? 0)),
      margin, marginPct: margin === null || !marginIncome ? null : money(100*margin/marginIncome), marginIncome, excludedMarginIncome,
      provisionalMargin: margin, provisionalMarginPct: margin === null || !marginIncome ? null : money(100*margin/marginIncome),
      marginRecurring: null, costRecurring: 0, oneOffCost: c, pending, pendingCost: costPending, costPending,
      incomePending: income === null, status: costPending || income === null || allocationPending && hasCustomerAllocation ? 'PENDIENTE' : cost?.complete ? 'REAL' : 'ESTIMADO',
      sources: structuredClone(cost?.sources ?? []), customerInvoices: structuredClone(customerInvoices), alerts: structuredClone(cost?.alerts ?? []),
      periodBasis: cost?.policy ?? LEGACY_ZOOM_POLICY, allocationPending,
      notes: [hasCustomerAllocation ? ZOOM_MATCH_NOTE : 'Referencia legacy Zoom por mes de factura de compra, sin casado con la venta. Sin mensualizar. Cobertura y reparto por cliente/contrato no acreditados.',
        'El margen de producto es solo el subtotal de ventas con ingreso y coste identificados; excluye ventas sin coste y compras sin venta. No sustituye el consolidado nativo del motor.'] };
  };
  result.monthly = (result.monthly ?? []).map((m: any) => {
    const b = blocks.months.find(p => p.month === m.month);
    return { ...m, products: (m.products ?? []).map((p: any) => projectZoom(p,m.month)), periodState: b?.periodState,
      consolidated: b ? financial(b.total,m.consolidated) : m.consolidated,
      draxtonGroup: b ? financial(b.blocks.find(v => v.id === 'DRAXTON_RECURRENTE')!,m.draxtonGroup) : m.draxtonGroup };
  });
  result.products = (result.products ?? []).map((p: any) => projectZoom(p,period));
  // If there was no legacy Zoom row, preserve native invoice business rather than silently drop it.
  const hasZoom = (month: string) => input.zoomInvoiceCostsByMonth![month]?.cost != null || !!input.zoomInvoiceCostsByMonth![month]?.customerAllocations?.length || nativeZoom.some(s => s.date.startsWith(month));
  for (const m of result.monthly) if (!m.products.some((p: any) => p.product === 'Zoom') && hasZoom(m.month)) m.products.push(projectZoom({ product:'Zoom',contracts:0 },m.month));
  if (!result.products.some((p: any) => p.product === 'Zoom') && hasZoom(period)) result.products.push(projectZoom({ product:'Zoom',contracts:0 },period));
  // Match the report's selected-month alert scope. Preserve source codes on each readable alert.
  const selectedZoom = input.zoomInvoiceCostsByMonth[period], zoomAlerts: any[] = [];
  const pushZoomAlert = (code: string, allocation?: ZoomCustomerAllocation) => {
    const info = ZOOM_ALERT_INFO[code] ?? { type:'ZOOM_REVISION_PENDIENTE', title:'Revisión documental Zoom pendiente.' };
    const identity = allocation?.sale?.id ?? allocation?.purchases.map(p => p.sourceId).join(',') ?? 'month';
    zoomAlerts.push({ key:`meeting-zoom:${period}:${code}:${identity}`, type:info.type, code, month:period, product:'Zoom', provider:'West Telco',
      title:`${allocation?.customer ? `${allocation.customer}: ` : ''}${allocation?.sale ? `${allocation.sale.number}: ` : ''}${info.title}`,
      ...(allocation ? { customer:allocation.customer, sale:structuredClone(allocation.sale), sourceIds:allocation.purchases.map(p => p.sourceId) } : {}) });
  };
  const detailedCodes = new Set<string>();
  for (const allocation of selectedZoom?.customerAllocations ?? []) for (const code of allocation.alerts) { detailedCodes.add(code); pushZoomAlert(code,allocation); }
  for (const code of selectedZoom?.alerts ?? []) if (!detailedCodes.has(code)) pushZoomAlert(code);
  result.alerts = [...new Map([...(result.alerts ?? []),...zoomAlerts].map((a: any, i: number) => [a.key ?? `legacy:${i}`,a])).values()];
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
  // Customer/invoice matching does not establish a contract link. Legacy contracts stay reference-only.
  const projectZoomContract = (r: any, month: string) => r.product !== 'Zoom' ? r : {
    ...r, legacyReferenceIncome:r.legacyReferenceIncome ?? r.income, legacyReferenceCost:r.legacyReferenceCost ?? r.cost,
    income:null,rawIncome:null,cost:null,rawCost:null,estimatedCost:null,rawEstimatedCost:null,
    incomeRecurring:null,incomeOneOff:null,margin:null,marginPct:null,marginRecurring:null,
    provisionalMargin:null,provisionalMarginPct:null,afterPersonal:null,afterPersonalCents:null,afterPersonalMarginPct:null,
    pending:true,pendingCost:true,costPending:true,incomePending:true,
    periodBasis:input.zoomInvoiceCostsByMonth![month]?.policy ?? LEGACY_ZOOM_POLICY,coverageReason:'ZOOM_CONTRACT_INVOICE_IDENTITY_NOT_RECONCILED',
    referenceOnly:true, notes:[ZOOM_CONTRACT_NOTE] };
  const projectZoomClient = (c: any, month: string) => {
    if (!(c.contracts ?? []).some((r: any) => r.product === 'Zoom')) return c;
    const contracts = c.contracts.map((r: any) => projectZoomContract(r,month));
    return { ...c, contracts, knownIncome:sum(contracts.map((r: any) => amount(r,'income'))), knownCost:sum(contracts.map((r: any) => amount(r,'cost'))),
      income:null,rawIncome:null,cost:null,rawCost:null,estimatedCost:null,rawEstimatedCost:null,margin:null,marginPct:null,afterPersonalCents:null,
      provisionalMargin:null,provisionalMarginPct:null,afterPersonal:null,afterPersonalMarginPct:null,
      pending:true,pendingCost:true,costPending:true,incomePending:true,referenceOnly:true,
      coverageReason:'ZOOM_CONTRACT_INVOICE_IDENTITY_NOT_RECONCILED',notes:[ZOOM_CONTRACT_NOTE] };
  };
  result.clients = (result.clients ?? []).map((c: any) => projectZoomClient(c,period));
  result.contracts = result.contracts?.map((r: any) => projectZoomContract(r,period));
  for (const monthly of result.monthly) {
    if (monthly.contracts) monthly.contracts = monthly.contracts.map((r: any) => projectZoomContract(r,monthly.month));
    if (monthly.clients) monthly.clients = monthly.clients.map((c: any) => projectZoomClient(c,monthly.month));
  }
  if (OPEN_PERIODS[period as keyof typeof OPEN_PERIODS]) {
    for (const metric of [result.summary.month,result.summary.consolidated,result.summary.draxtonGroup]) Object.assign(metric,{ margin:null,marginPct:null,afterPersonal:null,afterPersonalCents:null,afterPersonalMarginPct:null,provisionalMargin:null,provisionalMarginPct:null,afterPersonalProvisional:null,afterPersonalProvisionalMarginPct:null,pending:true,state:'PENDIENTE',billingPending:true,billingMessage:declaration?.reason });
  }
  result.meetingProjection = { policy:MEETING_POLICY, basis:'NATIVE_INVOICE_LEDGER_ONCE', sourceHash:blocks.source.sourceHash,
    legacyDimensions:'REFERENCE_NOT_INVOICE_RECONCILED', contractAllocation:'PENDING_UNLESS_NATIVE_DOCUMENT_IDENTITY', closedThrough:blocks.ytd.closedThrough, excludedOpenMonths:blocks.ytd.excludedOpenMonths };
  const zoomNotice = input.zoomInvoiceCostsByMonth[period]?.customerAllocations !== undefined ? ZOOM_MATCH_NOTE : 'Zoom legacy: coste observado en mes de compra sin mensualizar; casado por cliente/venta no proporcionado.';
  result.notices = [...new Set([...(result.notices ?? []).filter((n: unknown) => n !== 'Zoom: coste y venta en mes de factura; no se asignan compras a clientes por medias, importes o similitud de nombres. Desglose de contrato pendiente de identidad documental.'),result.summary.notice,zoomNotice,ZOOM_CONTRACT_NOTE])];
  return result;
}
