/** Presentación exclusivamente: no calcula costes, cobertura documental ni identidades. */
export type CommitteeMetric = {
  income?: number | null; cost?: number | null; knownCost?: number | null;
  margin?: number | null; marginPct?: number | null;
  provisionalMargin?: number | null; provisionalMarginPct?: number | null;
  personalPool?: number | null; afterPersonal?: number | null; afterPersonalMarginPct?: number | null;
  afterPersonalProvisional?: number | null; afterPersonalProvisionalMarginPct?: number | null;
  gaps?: string[]; state?: 'REAL' | 'ESTIMADO' | 'PENDIENTE'; sourceBasis?: string | string[];
  billingPending?: boolean; billingMessage?: string | null;
  commercialCommission?: { amount: number | null; includedOnce: boolean; state: 'ESTIMADO' | 'PENDIENTE'; additionalCost: 0 };
  draxtonFinancialCost?: import('@/lib/rentabilidad/draxton-financial-cost-reader').DraxtonFinancialCost;
};
export type DraxtonBillingSource = {
  month: string; documents: number; source: 'Libro ISP · cabeceras verificadas'; generalBookEnabled: false;
  detailStatus: 'PENDING'; periodBasis: 'MONTHLY_QUOTAS_DECLARED_BY_VICTOR'; notice: string;
};
/** El aviso no convierte cabeceras en líneas ni altera el flag de facturación del informe. */
export function draxtonBillingNotice(month: string, source: DraxtonBillingSource | null | undefined): string | null {
  if (month !== '2026-11' || source?.month !== month || !Number.isSafeInteger(source.documents) || source.documents <= 0
    || source.source !== 'Libro ISP · cabeceras verificadas' || source.generalBookEnabled !== false
    || source.detailStatus !== 'PENDING' || source.periodBasis !== 'MONTHLY_QUOTAS_DECLARED_BY_VICTOR'
    || typeof source.notice !== 'string' || !source.notice.trim()) return null;
  return `${source.documents} facturas · ${source.source}. ${source.notice} Asignación mensual de cabeceras por declaración, no líneas fiscales verificadas. Referencia desactivable; no activa el libro completo de ISP como fuente general ni acredita cierre fiscal.`;
}
export type DraxtonProjects = {
  month: string; income: number; cost: number | null; margin: number | null; marginPct: number | null;
  state: 'REAL' | 'PENDIENTE'; excludedFromRecurring: true;
  rows: { invoiceNumber: string; date: string; title: string; base: number; vat: number; total: number;
    cost: number | null; costState: 'REAL' | 'PENDIENTE'; classificationEvidence: string;
    lineEvidenceStatus: 'VERIFIED' | 'PENDING'; costSource?: string }[];
};
export const committeeState = (metric: CommitteeMetric | null | undefined) => metric?.billingPending === true ? 'PENDIENTE' : metric?.state === 'REAL' || metric?.state === 'ESTIMADO' ? metric.state : 'PENDIENTE';
export const technicalBasis = (metric: CommitteeMetric | null | undefined): string[] => typeof metric?.sourceBasis === 'string' ? [metric.sourceBasis] : Array.isArray(metric?.sourceBasis) ? metric.sourceBasis.filter(s => typeof s === 'string') : [];
export const technicalGaps = (metric: CommitteeMetric | null | undefined): string[] => Array.isArray(metric?.gaps) ? metric.gaps.filter(g => typeof g === 'string') : [];
const products = new Set(['Red propia', 'Telefónica', 'Draxton telecomunicaciones', 'Aire Networks', 'Comisiones Aire', 'Cablemóvil/Xfera', 'Comisiones Xfera', 'Hotspot', 'Wildix', 'Wildix Borges', 'Google Workspace', 'Cloud 101', 'Acens', 'Starlink', 'Adamo', 'Dacast', 'Dominios', 'Zoom', 'Sheetgo', 'Servicios IO sin coste de proveedor', 'Servicios IT', 'Otros', 'SaaS']);
function pendingProduct(gap: string): string | null {
  const hit = gap.match(/^(?:PRODUCT_COST_PENDING|COSTE_PENDIENTE|COST_PENDING|PENDING_COST):(.+)$/);
  return hit && products.has(hit[1]) ? hit[1] : null;
}
const productName = (product: string) => product === 'Servicios IT' ? 'servicios IT ajenos a Draxton' : product === 'Draxton telecomunicaciones' ? 'Internet Draxton' : product;
const join = (labels: string[]) => labels.length < 2 ? labels[0] : `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`;
export function committeeStateLabel(metric: CommitteeMetric | null | undefined): string {
  if (metric?.billingPending === true) return 'Mes abierto: falta facturación de Draxton';
  const state = committeeState(metric);
  if (state === 'REAL') return 'Real · fuentes del mes';
  if (state === 'ESTIMADO') return 'Estimado';
  const missing = [...new Set(technicalGaps(metric).map(pendingProduct).filter((p): p is string => p !== null))].sort((a, b) => a.localeCompare(b, 'es')).map(productName);
  return missing.length ? `Pendiente: faltan costes de ${join(missing)}` : 'Pendiente: faltan datos';
}
export function committeeGap(gap: string): string {
  const product = pendingProduct(gap);
  if (product === 'Servicios IT') return 'Coste de los servicios IT ajenos a Draxton pendiente de cobertura.';
  if (product) return `Coste pendiente · ${productName(product)}.`;
  if (gap === 'DRAXTON_BILLING_MISSING') return 'Mes abierto: falta facturación de Draxton.';
  if (gap.startsWith('PRODUCT_INCOME_PENDING:')) return 'Falta acreditar el ingreso mensual de un producto.';
  if (gap === 'DRAXTON_EXTERNAL_COST_PENDING') return 'Falta cubrir el coste mensual de la externalización Draxton.';
  if (/NON_DRAXTON|SCOPE_UNKNOWN|AMBITO/i.test(gap)) return 'Hay servicios IT ajenos a Draxton o sin ámbito acreditado. Se conservan en IO/total; su coste no se da por cero.';
  if (/INCOME_RECONCILIATION/i.test(gap)) return 'Falta conciliar el ingreso de servicios IT con su ámbito.';
  if (/PERSONAL|AREA5|POOL/i.test(gap)) return 'Falta una fuente de coste de personal o dedicación calculable.';
  return 'Hay una brecha de cobertura pendiente de revisión; consulte el detalle técnico.';
}
export function committeeBasisLabel(metric: CommitteeMetric | null | undefined): string {
  const basis = technicalBasis(metric);
  if (!basis.length) return 'Fuente pendiente';
  const labels: string[] = [];
  if (basis.some(s => /REPORT_CANONICAL|CURRENT_299|FUENTE_ACTUAL_299/.test(s))) labels.push('Informe mensual · ingreso canónico');
  if (basis.some(s => /DRAXTON_EXTERNAL|COST_IT:|GGCC/.test(s))) labels.push('Costes mensuales Draxton');
  if (basis.some(s => /INTERNET_DRAXTON|DRAXTON_INTERNET/.test(s))) labels.push('Internet Draxton incluido una vez');
  if (basis.some(s => /PERSONAL_POOL|ESTIMATED_AREA5/.test(s))) labels.push('Bolsa agregada de personal');
  if (basis.some(s => /GUARDIA_REF/.test(s))) labels.push('Guardias de referencia · estimadas');
  return labels.length ? labels.join(' · ') : 'Fuentes del informe mensual; consulte el detalle técnico';
}
export const DRAXTON_SCOPE_TEXT = 'Draxton (grupo) incluye la externalización IT e Internet Draxton. Internet Draxton participa en el reparto de personal junto con telecom IO; la externalización queda fuera de esa bolsa.';
export type CommissionDeclaration = { companyProvider: string; declaredIdentity: string; declaredAt: string; actor: string; relation: string } | null;
export function commissionIdentityLabel(declaration: CommissionDeclaration): string {
  return declaration?.companyProvider === 'EmpresaConsultora' && declaration.declaredIdentity === 'JosepVerdura' && declaration.declaredAt === '2026-12-02' && declaration.actor === 'Víctor' && declaration.relation === 'DECLARED_BY_VICTOR'
    ? 'Josep Verdura (declarada por Víctor 02/12)' : 'Identidad pendiente de acreditar';
}
export const commissionHasInvoice = (row: { coverage: string; actual: number | null }) => row.coverage === 'EXACTLY_ONCE' && typeof row.actual === 'number' && Number.isFinite(row.actual);
export const commissionCoverageLabel = (row: { coverage: string; actual: number | null }) => commissionHasInvoice(row) ? 'Factura vinculada · incluida una vez' : 'Sin factura vinculada';
