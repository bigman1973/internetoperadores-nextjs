'use client';
import { useMemo, useState } from 'react';
import { FilterTable, Note, eur, monthLabel, pct, type TCol } from '@/components/io-ui/kit';
import { cleanExcelText } from './view-model';
import type { PublicServiceDevengo, PublicServiceLeg, PublicServiceProduct } from '@/lib/rentabilidad/report';
import MayoristaEditor, { isMayoristaSaleId } from './MayoristaEditor';
import InstallationMaterialPanel from './InstallationMaterialPanel';
import CompactBusinessSummary, { type CompactSummaryRow } from './CompactBusinessSummary';
import { summaryValue, summaryMetricClass, summaryZeroMetric } from './summary-format';

/** DTO exclusivamente agregado/público. Nunca recibe ni consulta personas o nóminas. */
export interface BusinessBlockMetric {
  id?: string | null;
  label?: string | null;
  income?: number | null;
  cost?: number | null;
  knownCost?: number | null;
  estimatedCost?: number | null;
  margin?: number | null;
  marginPct?: number | null;
  personal?: number | null;
  afterPersonal?: number | null;
  weightPct?: number | null;
  status?: string | null;
  notes?: string[] | string | null;
  reconciliationPending?: boolean | null;
  analyticalIncome?: number | null;
  observedIncome?: number | null;
  costStatus?: 'ESTIMADO' | 'MANUAL' | 'DOCUMENTAL' | 'PENDIENTE';
  costLabel?: string;
  provisional?: boolean;
  incomeCoverageComplete?: boolean;
  costCoverageComplete?: boolean;
  afterPersonalMarginPct?: number | null;
  marginIncome?: number | null;
  excludedMarginIncome?: number | null;
  excludedMarginBlocks?: { id: string; label: string; income: number | null }[];
  personalEstimated?: boolean;
  installationSubgroups?: BusinessBlockMetric[];
  weightInBlockPct?: number | null;
  summaryCostPart?: boolean;
}
export interface BusinessBlockPeriod {
  month?: string | null;
  periodState?: { state: string; asOf: string; reasonCode: string; reason: string; evidence: string };
  closedThrough?: string; excludedOpenMonths?: string[];
  blocks?: BusinessBlockMetric[] | null;
  unclassified?: BusinessBlockMetric | null;
  total?: BusinessBlockMetric | null;
  reconciliation?: { baseIncome?: number | null; knownBaseIncome?: number | null; incomeIncompleteCount?: number | null; analyticalPartitionIncome?: number | null; analyticalDifference?: number | null; observedLedgerIncome?: number | null; excludedLedgerIncome?: number | null; productionIoIncludingIT?: number | null; seriesReplacementIncome?: number | null; matchedLedgerIncome?: number | null; unresolvedLedgerIncome?: number | null; overlapReserveIncome?: number | null; unresolvedSubsetIncome?: number | null; unresolvedSubsetCost?: number | null; unrepresentedOneOffIncome?: number | null; displayedBlocksIncome?: number | null; totalBasis?: string | null; provisionalBaseIncome?: number | null; provisionalPartitionIncome?: number | null; ledgerBasisIncome?: number | null; analyticalReferenceIncome?: number | null; ledgerToAnalyticalDifference?: number | null; additiveIncomeDifference?: number | null; fiscalReconciled?: boolean | null; overlap?: string | null } | null;
}
export interface BusinessBlockDocument {
  id?: string | null;
  number?: string | null;
  date?: string | null;
  clientName?: string | null;
  block?: string | null;
  subgroup?: string | null;
  installationSubgroupId?: string | null;
  income?: number | null;
  cost?: number | null;
  margin?: number | null;
  status?: string | null;
  knownCost?: number | null;
  purchaseDocuments?: { id?: string | null; number?: string | null; sourceHref?: string | null; status?: string | null }[] | null;
  sourceHref?: string | null;
  notes?: string[] | string | null;
  reconciliationPending?: boolean | null;
  costStatus?: BusinessBlockMetric['costStatus'];
  costLabel?: string;
  provisional?: boolean;
}
export interface BusinessBlocksReport {
  engine?: string | null;
  period?: string | null;
  months?: BusinessBlockPeriod[] | null;
  ytd?: BusinessBlockPeriod | null;
  selected?: BusinessBlockPeriod | null;
  documents?: BusinessBlockDocument[] | null;
  notes?: string[] | string | null;
  source?: Record<string, unknown> | null;
}
export const BUSINESS_BLOCKS = [
  { id: 'io_telecom', label: 'IO telecom', help: 'Telecomunicaciones IO; Internet Draxton no pertenece a este bloque.' },
  { id: 'draxton_recurrente', label: 'Draxton recurrente', help: 'Incluye Internet Draxton. Los proyectos se presentan en Instalaciones y proyectos.' },
  { id: 'instalaciones_proyectos', label: 'Instalaciones y proyectos', help: 'Instalaciones Draxton: proyectos y facturas no recurrentes de las sociedades del grupo, incluido Atxondo. Instalaciones resto de clientes: las demás. Los dos subgrupos suman el bloque, no son ingresos adicionales.' },
  { id: 'it_fuera_draxton', label: 'IT fuera de Draxton', help: 'Servicios IT ajenos a Draxton.' },
  { id: 'mayorista', label: 'MAYORISTA', help: 'Mismo selector de Facturación: idCliente 1969, 1851 y 1967, cualquier serie; decisión AUTO/ON/OFF por factura. No se clasifica por nombres. Coste ESTIMADO del 92% BASE hasta coste MANUAL (Víctor) con evidencia de IPS Norte, Arrow y V-Valley.' },
] as const;
export type BusinessBlockId = (typeof BUSINESS_BLOCKS)[number]['id'];
export interface BusinessDocumentFilters { block?: string; client?: string; invoice?: string; subgroup?: string; scope?: 'month' | 'ytd'; }
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const list = <T,>(value: T[] | null | undefined): T[] => Array.isArray(value) ? value.filter(item => item != null && typeof item === 'object') : [];
const normalized = (value: unknown) => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const noteTexts = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const MARGIN_EXCLUSION_LABEL = 'excluido del margen: coste pendiente';
const PERSONAL_ESTIMATE_NOTE = 'Personal agregado ESTIMADO 8.587,60 €/mes, regla 50/50 sobre facturación y contratos vigentes del ámbito IO/Internet Draxton.';
const PRUDENT_MARGIN_NOTE = 'El margen usa sólo la base de ingreso incluida en margen; el ingreso con coste pendiente permanece visible y queda excluido del margen. Es una estimación incompleta, no beneficio definitivo ni cierre fiscal.';
const prudentPeriod = (period?: BusinessBlockPeriod | null) => period?.reconciliation?.totalBasis === 'INVOICE_LEDGER_PROVISIONAL';
function publicNotes(value: unknown, prudent = false): string[] {
  return noteTexts(value).map(note => {
    if (!prudent) return note;
    if (/margen sobre costes disponibles|límite superior/i.test(note)) return PRUDENT_MARGIN_NOTE;
    const labels: Record<string, string> = { marginIncome: 'base de ingreso usada en margen', excludedMarginIncome: 'ingreso excluido del margen', excludedMarginBlocks: 'bloques excluidos del margen', personalEstimated: 'personal agregado estimado', IO_TELECOM: 'IO telecom', DRAXTON_RECURRENTE: 'Draxton recurrente', INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos', IT_EXTERNO: 'IT fuera de Draxton', SIN_CLASIFICAR: 'Sin clasificar' };
    return note.replace(/\b(?:marginIncome|excludedMarginIncome|excludedMarginBlocks|personalEstimated|IO_TELECOM|DRAXTON_RECURRENTE|INSTALACIONES_PROYECTOS|IT_EXTERNO|SIN_CLASIFICAR)\b/g, code => labels[code]);
  });
}
const aliases: Record<BusinessBlockId, string[]> = {
  io_telecom: ['iotelecom', 'telecomio'],
  draxton_recurrente: ['draxtonrecurrente', 'draxtonrecurring', 'draxtonrecurrent', 'draxtonrec'],
  instalaciones_proyectos: ['instalacionesyproyectos', 'instalacionesproyectos', 'installationsprojects', 'projectsinstallations', 'proyectosinstalaciones', 'instalaciones'],
  it_fuera_draxton: ['itfueradedraxton', 'itfueradraxton', 'itexternal', 'itexterno', 'externalit', 'itnondraxton', 'itnodraxton', 'itotros'],
  mayorista: ['mayorista', 'wholesale'],
};
/** Sólo resuelve identificadores del DTO: no infiere el negocio de facturas/clientes. */
export function businessBlockId(value: unknown): BusinessBlockId | 'unclassified' | null {
  const key = normalized(value);
  if (['sinclasificar', 'unclassified', 'residual'].includes(key)) return 'unclassified';
  return BUSINESS_BLOCKS.find(block => aliases[block.id].includes(key))?.id ?? null;
}
export function selectedBusinessPeriod(report: BusinessBlocksReport, period: string): BusinessBlockPeriod | null {
  if (report.selected?.month === period) return report.selected;
  return list(report.months).find(row => row.month === period) ?? null;
}
function metricFor(period: BusinessBlockPeriod | null | undefined, id: BusinessBlockId): BusinessBlockMetric | null {
  return list(period?.blocks).find(row => businessBlockId(row.id) === id || businessBlockId(row.label) === id) ?? null;
}
const INSTALLATION_SUBGROUPS = [
  { id: 'INSTALACIONES_DRAXTON', label: 'Instalaciones Draxton' },
  { id: 'INSTALACIONES_RESTO', label: 'Instalaciones resto de clientes' },
] as const;
/** Identidades y etiquetas cerradas: no interpreta nombres de clientes en el navegador. */
export function installationSubgroupRows(metric?: BusinessBlockMetric | null) {
  return INSTALLATION_SUBGROUPS.flatMap(definition => {
    const value = list(metric?.installationSubgroups).find(item => item.id === definition.id);
    return value ? [{ label: definition.label, metric: value }] : [];
  });
}
function installationSubgroupLabel(id: unknown): string {
  return INSTALLATION_SUBGROUPS.find(item => item.id === id)?.label ?? '';
}
function hasEstimate(metric: BusinessBlockMetric | null | undefined) { return (finite(metric?.estimatedCost) ?? 0) !== 0 || /ESTIMAD|ESTIMAT|REFERENCE|REFERENCIA/i.test(text(metric?.status)); }
function isObserved(metric: BusinessBlockMetric | BusinessBlockDocument | null | undefined) { return (metric?.reconciliationPending === true && metric?.provisional !== true) || /OBSERVADO_NO_CONSOLIDABLE|OBSERVED|OBSERVADO/i.test(text(metric?.status)); }
/** Excepción local, nunca para total/residual ni después de personal o pesos. */
function mayoristaCostComplete(metric: BusinessBlockMetric | BusinessBlockDocument | null | undefined): boolean {
  if (!metric) return false;
  const id = 'block' in metric ? businessBlockId(metric.block) : text(metric.id) ? businessBlockId(metric.id) : businessBlockId((metric as BusinessBlockMetric).label);
  return id === 'mayorista' && ['ESTIMADO', 'MANUAL', 'DOCUMENTAL'].includes(text(metric.costStatus)) && finite(metric.cost) !== null && finite(metric.margin) !== null;
}
export function businessCostLabel(metric: BusinessBlockMetric | BusinessBlockDocument | null | undefined): string {
  const status = metric?.costStatus;
  if (!['ESTIMADO', 'MANUAL', 'DOCUMENTAL', 'PENDIENTE'].includes(text(status))) return 'Coste pendiente de acreditar';
  const label = text(metric?.costLabel), prefix = status === 'MANUAL' ? 'MANUAL (Víctor)' : text(status);
  return label === prefix || label.startsWith(`${prefix} `) ? label : `${prefix}${label ? ` · ${label}` : ''}`;
}
/** No reconstruye margen ni interpreta null/strings como cero. Un margen sin coste no es verificable. */
export function businessMetricValue(metric: BusinessBlockMetric | null | undefined, field: keyof BusinessBlockMetric): number | null {
  if (['margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct'].includes(field) && finite(metric?.cost) === null) return null;
  if (['margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct', 'weightPct'].includes(field) && isObserved(metric) && !(['margin', 'marginPct'].includes(field) && mayoristaCostComplete(metric))) return null;
  if (['afterPersonal', 'afterPersonalMarginPct'].includes(field) && (finite(metric?.margin) === null || finite(metric?.personal) === null)) return null;
  return finite(metric?.[field]);
}
export function businessMetricStatus(metric: BusinessBlockMetric | null | undefined, prudent = false): string {
  if (prudent && metric && finite(metric.cost) === null) return MARGIN_EXCLUSION_LABEL;
  if (metric?.provisional === true) return finite(metric.cost) === null ? 'ESTIMADO/provisional · coste pendiente' : 'ESTIMADO/provisional · cobertura parcial';
  if (isObserved(metric)) return 'Observado · conciliación pendiente';
  if (!metric || finite(metric.income) === null || finite(metric.cost) === null || finite(metric.margin) === null || /PEND|INCOMPLET|MISSING|UNKNOWN|SIN COSTE|OPEN|ABIERTO/i.test(text(metric.status))) return hasEstimate(metric) ? 'Estimado · incompleto' : 'Pendiente · incompleto';
  if (hasEstimate(metric)) return 'Estimado · incompleto';
  if (finite(metric.personal) === null || finite(metric.afterPersonal) === null) return 'Incompleto · personal pendiente';
  return /^(REAL|VERIFIED|COMPLETE|COMPLETO|CLOSED|CERRADO)$/i.test(text(metric.status)) ? 'Real · fuentes del informe' : 'Pendiente · estado de fuente';
}
export function businessMetricText(metric: BusinessBlockMetric | null | undefined, field: keyof BusinessBlockMetric): string {
  const value = businessMetricValue(metric, field);
  if (value === null && ['marginPct', 'afterPersonalMarginPct'].includes(field) && finite(metric?.income) === 0 && finite(metric?.cost) !== null) return '—';
  return value === null ? 'pendiente' : ['marginPct', 'afterPersonalMarginPct', 'weightPct'].includes(field) ? pct(value) : eur(value, 2);
}
/** PR20: sólo presentación del Resumen; los lectores y el Excel conservan los céntimos originales. */
export function businessSummaryMetricText(metric: BusinessBlockMetric | null | undefined, field: keyof BusinessBlockMetric, decimals = 0): string {
  if (metric?.summaryCostPart && field !== 'cost') return '—';
  const value = businessMetricValue(metric, field);
  if (value === null && ['marginPct', 'afterPersonalMarginPct'].includes(field) && finite(metric?.income) === 0 && finite(metric?.cost) !== null) return '—';
  return summaryValue(value, field, decimals);
}
function businessSummaryMetricClass(metric: BusinessBlockMetric | null | undefined, field: keyof BusinessBlockMetric) {
  return summaryMetricClass({ [field]: businessMetricValue(metric, field) }, field);
}
function MetricCell({ metric, field }: { metric?: BusinessBlockMetric | null; field: keyof BusinessBlockMetric }) {
  const incomplete = businessMetricStatus(metric) !== 'Real · fuentes del informe';
  return <>{businessMetricText(metric, field)}{field === 'personal' && metric?.personalEstimated === true && <div className="small"><span className="pill mod">Personal agregado ESTIMADO</span></div>}{field === 'income' && (isObserved(metric) || finite(metric?.observedIncome) !== null) && <div className="small muted">observado · partición provisional; cobertura pendiente</div>}{field === 'knownCost' && metric?.costCoverageComplete === false && <div className="small muted">conocido/parcial · no acredita coste completo ni cero real</div>}{businessMetricValue(metric, field) !== null && incomplete && ['cost', 'margin', 'marginPct', 'afterPersonal'].includes(field) && <div className="small muted">{metric?.provisional ? 'ESTIMADO/provisional · incompleto' : mayoristaCostComplete(metric) ? businessCostLabel(metric) : hasEstimate(metric) ? 'estimado · incompleto' : 'incompleto'}</div>}</>;
}
const metricColumns: { field: keyof BusinessBlockMetric; label: string }[] = [
  { field: 'income', label: 'Ingreso' }, { field: 'weightPct', label: 'Peso %' },
  { field: 'cost', label: 'Coste' }, { field: 'knownCost', label: 'Coste conocido' }, { field: 'estimatedCost', label: 'Estimado · no real' },
  { field: 'margin', label: 'Margen antes de personal' }, { field: 'marginPct', label: 'Margen %' },
  { field: 'personal', label: 'Personal agregado' }, { field: 'afterPersonal', label: 'Después de personal' },
];
function Notes({ value, prudent = false }: { value: unknown; prudent?: boolean }) { const notes = publicNotes(value, prudent); return notes.length ? <ul className="clean small">{notes.map((note, i) => <li key={i}>{note}</li>)}</ul> : null; }
/** Sólo etiquetas públicas de los cinco bloques/residual; nunca imprime códigos ni objetos libres. */
function marginExclusions(metric?: BusinessBlockMetric | null) {
  return list(metric?.excludedMarginBlocks).map(block => {
    const id = businessBlockId(block.id) ?? businessBlockId(block.label);
    return { label: id === 'unclassified' ? 'Sin clasificar' : BUSINESS_BLOCKS.find(item => item.id === id)?.label ?? 'Bloque con coste pendiente', income: finite(block.income) };
  });
}
function MarginScopeSummary({ period, label }: { period?: BusinessBlockPeriod | null; label: string }) {
  if (!prudentPeriod(period)) return null;
  const total = period?.total, exclusions = marginExclusions(total);
  return <div className="note" role="note" aria-label={`Base del margen · ${label}`}>
    <strong>Margen consolidado prudente · ESTIMADO/provisional</strong>
    <dl className="small"><div><dt>Ingreso total · incluye ingresos con coste pendiente</dt><dd>{businessMetricText(total, 'income')}</dd></div><div><dt>Base de ingreso usada en margen</dt><dd>{businessMetricText(total, 'marginIncome')}</dd></div><div><dt>Ingreso total {MARGIN_EXCLUSION_LABEL}</dt><dd>{businessMetricText(total, 'excludedMarginIncome')}</dd></div></dl>
    {exclusions.length > 0 && <ul className="clean small">{exclusions.map((block, index) => <li key={index}><b>{block.label}</b> · {MARGIN_EXCLUSION_LABEL} · ingreso: {block.income === null ? 'pendiente' : eur(block.income, 2)}</li>)}</ul>}
    <p className="small">Margen % antes y después de personal: sobre la base de ingreso usada en margen, no sobre el ingreso total. Los ingresos excluidos y su peso siguen visibles; no aportan beneficio al consolidado. El coste pendiente no equivale a cero.</p>
    {(total?.personalEstimated === true || list(period?.blocks).some(metric => metric.personalEstimated === true)) && <p className="small">{PERSONAL_ESTIMATE_NOTE}</p>}
  </div>;
}
function MetricTable({ period, label, onBlock }: { period?: BusinessBlockPeriod | null; label: string; onBlock: (id: string) => void }) {
  const prudent = prudentPeriod(period);
  function row(label: string, metric: BusinessBlockMetric | null | undefined, id: string, total = false): CompactSummaryRow<BusinessBlockMetric> {
    const excluded = prudent && metric && finite(metric.cost) === null;
    return { id, label, metric, total, onSelect: total || installationSubgroupLabel(id) ? undefined : () => onBlock(id), detail: <>
      <p><span className={`pill ${businessMetricStatus(metric, prudent) === 'Real · fuentes del informe' ? 'ok' : 'mod'}`}>{businessMetricStatus(metric, prudent)}</span> · {businessCostLabel(metric)}</p>
      <dl className="small">{([
        { field: 'income', label: 'Facturación' }, { field: 'cost', label: 'Coste' },
        { field: 'margin', label: 'Margen' }, { field: 'marginPct', label: 'Margen %' },
        { field: 'afterPersonal', label: 'Después de personal' },
        { field: 'weightPct', label: 'Peso %' }, { field: 'knownCost', label: 'Coste conocido' },
        { field: 'estimatedCost', label: 'Estimado · no real' }, { field: 'personal', label: 'Personal agregado' },
        { field: 'marginIncome', label: 'Base de ingreso usada en margen' }, { field: 'excludedMarginIncome', label: 'Ingreso excluido del margen' },
        { field: 'afterPersonalMarginPct', label: 'Después de personal %' },
      ] as const).map(column => <div key={column.field}><dt>{column.label}</dt><dd>{businessSummaryMetricText(metric, column.field, 2)}{column.field === 'personal' && metric?.personalEstimated && ' · Personal agregado ESTIMADO'}</dd></div>)}</dl>
      {excluded && <p className="small">Ingreso {MARGIN_EXCLUSION_LABEL}: {businessMetricText(metric, 'income')}</p>}
      {finite(metric?.observedIncome) !== null && <p className="small muted">observado · partición provisional; cobertura pendiente</p>}
      {id === 'mayorista' && <p className="small muted">cobertura de ventas pendiente de acreditar. Un cero observado no acredita ausencia de negocio. Coste estimado al 92% BASE (margen 8%) hasta coste manual con evidencia. La conciliación sigue pendiente.</p>}
      {metric?.id && installationSubgroupLabel(metric.id) && <p className="small muted">Incluido en Instalaciones y proyectos{finite(metric.weightInBlockPct) !== null ? ` · ${pct(metric.weightInBlockPct!)} del bloque` : ''}</p>}
      <Notes value={metric?.notes} prudent={prudent} />
      {id === 'instalaciones_proyectos' && <p className="small muted">Instalaciones Draxton + Instalaciones resto de clientes = Instalaciones y proyectos. Sus ingresos y costes no se suman otra vez al consolidado. Peso % sobre el ingreso total del periodo; el peso dentro del bloque se indica en el detalle de cada subgrupo. Un coste o margen pendiente no se convierte en cero.</p>}
    </>, subgroups: id === 'instalaciones_proyectos' ? installationSubgroupRows(metric).map(subgroup => row(subgroup.label, subgroup.metric, subgroup.metric.id!)) : id === 'mayorista' ? ([
      ['MAYORISTA_CONOCIDO', 'Coste documentado / manual', 'knownCost'],
      ['MAYORISTA_ESTIMADO', 'Coste estimado (92 %)', 'estimatedCost'],
    ] as const).map(([partId, partLabel, field]) => ({
      id: partId, label: partLabel,
      metric: { id: metric?.id, label: partLabel, summaryCostPart: true, income: null, cost: finite(metric?.[field]), margin: null, marginPct: null, personal: null, afterPersonal: null, afterPersonalMarginPct: null },
      detail: <p className="small">{partLabel}: {summaryValue(finite(metric?.[field]), 'cost', 2)}. Incluido en Mayorista; no se suma otra vez ni se reparte entre proveedores sin evidencia.</p>,
    })) : undefined };
  }
  return <>
    <CompactBusinessSummary label={label} rows={BUSINESS_BLOCKS.map(block => row(block.label, metricFor(period, block.id), block.id))} value={businessSummaryMetricText} classForValue={businessSummaryMetricClass} zero={summaryZeroMetric} personalNote={false} />
    <CompactBusinessSummary label={`${label} · residual y total`} rows={[row('Sin clasificar', period?.unclassified, 'unclassified'), row('TOTAL · incluye residual', period?.total, 'TOTAL', true)]} value={businessSummaryMetricText} classForValue={businessSummaryMetricClass} zero={summaryZeroMetric} />
    <details className="fold"><summary>Detalles · base del margen y cobertura</summary><div className="foldbody">
      <MarginScopeSummary period={period} label={label} />
      <p className="small muted">Sin clasificar es un residual separado, no un sexto negocio. {prudent ? 'El ingreso total suma los cinco bloques y el residual sobre un único libro de emisiones, sin añadir otra vez el listado 299. El margen sólo incluye la base de ingreso con coste disponible; Instalaciones e IT con coste pendiente conservan ingreso y peso, pero quedan fuera del margen consolidado. MAYORISTA incluye su coste al 92 % una sola vez. El resultado es estimado e incompleto, no beneficio definitivo.' : 'El total del informe conserva la base analítica conocida y muestra el ajuste de subconjunto pendiente en el puente. Las filas con libro sin intersección acreditada no se suman automáticamente ni se descuentan de IO.'}</p>
    </div></details>
  </>;
}
/** Conserva el href exactamente; rechaza URLs externas, rutas ambiguas y caracteres de control. */
export function safeBusinessSourceHref(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  let decoded = value;
  for (let round = 0; round < 4; round++) {
    let next: string; try { next = decodeURIComponent(decoded); } catch { return null; }
    if (!/^\/(?!\/)/.test(next) || /[\\\u0000-\u001f\u007f]/.test(next) || /(?:^|\/)\.{1,2}(?:\/|[?#]|$)/.test(next)) return null;
    if (next === decoded || !/%[0-9a-f]{2}/i.test(next)) return value;
    decoded = next;
  }
  return null;
}
function blockLabel(value: unknown) {
  const id = businessBlockId(value); return id === 'unclassified' ? 'Sin clasificar' : BUSINESS_BLOCKS.find(block => block.id === id)?.label ?? (text(value) || 'Clasificación pendiente');
}
export function filteredBusinessDocuments(report: BusinessBlocksReport, period: string, filters: BusinessDocumentFilters = {}): BusinessBlockDocument[] {
  const year = period.slice(0, 4), client = text(filters.client).trim().toLocaleLowerCase('es'), invoice = text(filters.invoice).trim().toLocaleLowerCase('es');
  return list(report.documents).filter(document => {
    const month = text(document.date).slice(0, 7);
    const inScope = filters.scope === 'ytd' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month.startsWith(`${year}-`) && month <= period : month === period;
    return inScope && (!filters.block || businessBlockId(document.block) === filters.block) && (!filters.subgroup || (installationSubgroupLabel(filters.subgroup) ? document.installationSubgroupId === filters.subgroup : document.subgroup === filters.subgroup)) && (!client || text(document.clientName).toLocaleLowerCase('es').includes(client)) && (!invoice || text(document.number).toLocaleLowerCase('es').includes(invoice));
  });
}
export function businessEvolution(report: BusinessBlocksReport, period: string) {
  return Array.from({ length: 12 }, (_, index) => {
    const month = `2026-${String(index + 1).padStart(2, '0')}`;
    const entry = month <= period ? selectedBusinessPeriod(report, month) : null;
    return { month, entry, future: month > period };
  });
}
/** Lista cerrada de metadatos públicos: no JSON.stringify(source), no exportación de objetos arbitrarios. */
export function businessSourceEntries(report: BusinessBlocksReport): [string, string | number][] {
  const fields = [['label', 'Fuente'], ['name', 'Nombre de fuente'], ['basis', 'Base'], ['status', 'Estado de fuente'], ['coverage', 'Cobertura declarada'], ['periodBasis', 'Base de periodo'], ['notice', 'Aviso'], ['documents', 'Documentos declarados'], ['linkedDocuments', 'Enlaces declarados'], ['from', 'Cobertura desde'], ['to', 'Cobertura hasta'], ['firstDate', 'Primer documento'], ['lastDate', 'Último documento'], ['coverageFrom', 'Cobertura desde'], ['coverageTo', 'Cobertura hasta'], ['invoiceCount', 'Facturas observadas'], ['bookCount', 'Facturas del libro observadas'], ['bookDateMax', 'Libro cubierto hasta'], ['bookDateMin', 'Libro cubierto desde'], ['purchaseSalesLinks', 'Vínculos compras–ventas'], ['relationshipCount', 'Vínculos compras–ventas'], ['invalidRelationshipCount', 'Vínculos inválidos'], ['componentCount', 'Componentes acreditados'], ['bridgeStatus', 'Conciliación de series'], ['overlap299', 'Solapamiento con 299'], ['dualSourcesNotice', 'Dos fuentes: aviso']] as const;
  return fields.flatMap(([key, label]) => { const value = report.source?.[key]; return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? [[label, value] as [string, string | number]] : []; });
}
export function businessReconciliationPending(report: BusinessBlocksReport): boolean {
  return report.source?.reconciliationPending === true || report.source?.dualSources === true || report.source?.overlap299 === 'UNKNOWN' || report.selected?.reconciliation?.overlap === 'UNKNOWN' || list(report.documents).some(isObserved) || list(report.months).some(entry => list(entry.blocks).some(isObserved)) || list(report.selected?.blocks).some(isObserved) || list(report.ytd?.blocks).some(isObserved);
}
function SourceBridgeNotice({ report, selected }: { report: BusinessBlocksReport; selected?: BusinessBlockPeriod | null }) {
  if (prudentPeriod(selected)) return <div className="note" role="note" aria-label="Consolidado provisional de libro único" style={{ borderLeftColor: '#2563eb', background: 'color-mix(in srgb, #2563eb 10%, var(--surface))', marginBottom: 12 }}><strong>ESTIMADO/provisional · libro único de emisiones.</strong> Los ingresos proceden del libro actual de staging y cada venta entra una sola vez. El listado 299/devengo es contraste, no un segundo ingreso. La distribución sin detalle acreditado se identifica como estimada; el devengo de licencias conserva su propio panel y no se presume conciliado con emisión. Los costes de contratos Draxton y MAYORISTA se incorporan una sola vez. El margen antes y después de personal excluye los ingresos con coste pendiente; éstos conservan su ingreso y peso visibles, sin aportar beneficio al consolidado. El porcentaje usa la base de ingreso incluida en margen, no el ingreso total. Es un resultado estimado e incompleto, no beneficio definitivo ni cierre fiscal. Diciembre está en curso; un mes sin documentos observados no acredita un negocio cerrado a cero.</div>;
  return businessReconciliationPending(report) ? <div className="note" role="note" aria-label="Dos fuentes y conciliación pendiente" style={{ borderLeftColor: '#2563eb', background: 'color-mix(in srgb, #2563eb 10%, var(--surface))', marginBottom: 12 }}><strong>Dos fuentes · conciliación pendiente.</strong> Hay importes observados en una serie y la fuente 299/devengo; su solapamiento no está acreditado. Los documentos se conservan como evidencia, no se suman otra vez al total. La falta de FK no prueba inclusión, separación ni periodo: no se descuenta ninguna reserva de IO. El total prudente conserva la base analítica conocida y aplica únicamente reemplazos acreditados; Instalaciones y MAYORISTA sin intersección probada quedan como subconjunto pendiente explícito, con ajuste separado de ingreso y coste en el puente. ESTIMADO/provisional: los importes disponibles permanecen visibles; el margen sobre costes parciales es un límite superior incompleto, no beneficio definitivo ni cierre fiscal. Material pendiente no es coste real cero.</div> : null;
}
const bridgeFields = [{ field: 'baseIncome', label: 'Base 299/devengo · ya calculada' }, { field: 'knownBaseIncome', label: 'Subtotal conocido · incompleto, no total' }, { field: 'analyticalPartitionIncome', label: 'Partición analítica · misma base' }, { field: 'analyticalDifference', label: 'Diferencia de partición' }, { field: 'productionIoIncludingIT', label: 'Puente comparable IO · incluye IT externo; fuente STAGING, no lectura Production' }, { field: 'seriesReplacementIncome', label: 'Reemplazo AF/F26/HTSP · diferencia frente a productos' }, { field: 'provisionalBaseIncome', label: 'Base provisional · referencia STAGING del mismo mes + reemplazos' }, { field: 'displayedBlocksIncome', label: 'Suma de filas visibles · antes del ajuste pendiente, no total' }, { field: 'unresolvedSubsetIncome', label: 'Subconjunto pendiente · ingreso no adicional acreditado, ajuste en total' }, { field: 'unrepresentedOneOffIncome', label: 'Puntual canónico conservado · intersección INST pendiente' }, { field: 'unresolvedSubsetCost', label: 'Coste del subconjunto pendiente · no añadido a base conocida' }, { field: 'provisionalPartitionIncome', label: 'Total prudente provisional · tras ajuste pendiente' }, { field: 'matchedLedgerIncome', label: 'Ledger con identidad analítica acreditada · reemplazado' }, { field: 'overlapReserveIncome', label: 'Reserva descontada de IO · ninguna sin prueba' }, { field: 'unresolvedLedgerIncome', label: 'Ledger sin cobertura analítica acreditada · pendiente' }, { field: 'observedLedgerIncome', label: 'Libro observado · por fecha de factura' }, { field: 'excludedLedgerIncome', label: 'Libro diagnóstico · no añadido completo a base' }] as const;
const ledgerBridgeFields = [{ field: 'ledgerBasisIncome', label: 'Libro de emisiones · universo único de ingreso' }, { field: 'displayedBlocksIncome', label: 'Cinco bloques + residual · suma del ingreso' }, { field: 'additiveIncomeDifference', label: 'Diferencia de suma · debe ser cero' }, { field: 'analyticalReferenceIncome', label: '299/devengo · sólo contraste, no se suma' }, { field: 'ledgerToAnalyticalDifference', label: 'Diferencia emisión frente al contraste analítico' }] as const;
function visibleBridgeFields(entry?: BusinessBlockPeriod | null) { return entry?.reconciliation?.totalBasis === 'INVOICE_LEDGER_PROVISIONAL' ? ledgerBridgeFields : bridgeFields; }
function SourceBridge({ report, period }: { report: BusinessBlocksReport; period: string }) {
  const selected = selectedBusinessPeriod(report, period);
  if (prudentPeriod(selected)) return <div className="panel" aria-label="Base del consolidado publicable"><h2>Base del consolidado · ESTIMADO/provisional</h2><p className="help">Los cinco bloques y el residual suman el ingreso del libro de emisiones una vez. El contraste 299/devengo no se añade ni resta del total. La distribución estimada de IO e IT no acredita correspondencias factura a contrato. Los costes desconocidos no se estiman como cero: el ingreso del bloque con coste pendiente queda fuera del margen, no del ingreso total. El porcentaje antes y después de personal usa sólo la base de ingreso incluida en margen. El resultado sigue estimado e incompleto.</p><div className="tablewrap"><table aria-label="Base única de emisiones y contraste"><thead><tr><th>Base / cobertura</th><th className="n">Mes · {monthLabel(period)}</th><th className="n">Acumulado hasta {monthLabel(report.ytd?.closedThrough ?? period)}</th></tr></thead><tbody>{ledgerBridgeFields.map(({ field, label }) => <tr key={field}><th scope="row">{label}</th>{[selected, report.ytd].map((entry, index) => <td className="n" key={index}>{finite(entry?.reconciliation?.[field]) === null ? 'pendiente' : eur(entry!.reconciliation![field], 2)}</td>)}</tr>)}</tbody></table></div></div>;
  return selected?.reconciliation || report.ytd?.reconciliation ? <div className="panel" aria-label="Puente de fuentes sin doble suma"><h2>Puente de fuentes · ESTIMADO/provisional</h2><p className="help">La base y el libro no se presuponen disjuntos ni contenidos. El total es la suma de filas visibles menos el subconjunto pendiente, más el puntual canónico conservado; no se recorta IO para forzar una suma. El coste del subconjunto pendiente se muestra separado y no se añade sobre la base conocida. Una diferencia cero de partición no acredita conciliación fiscal ni ausencia de solapamiento. La referencia del lector es STAGING del mismo mes, no una consulta a Production.</p><div className="tablewrap"><table aria-label="Puente 299 y libro observado"><thead><tr><th>Base / cobertura</th><th className="n">Mes · {monthLabel(period)}</th><th className="n">Acumulado hasta {monthLabel(report.ytd?.closedThrough ?? period)}</th></tr></thead><tbody>{bridgeFields.map(({ field, label }) => <tr key={field}><th scope="row">{label}</th>{[selected, report.ytd].map((entry, index) => <td className="n" key={index}>{finite(entry?.reconciliation?.[field]) === null ? 'pendiente' : eur(entry!.reconciliation![field], 2)}</td>)}</tr>)}</tbody></table></div><p className="small muted">Conciliación fiscal: {selected?.reconciliation?.fiscalReconciled === true ? 'según informe' : 'pendiente'}. Solapamiento entre fuentes: {selected?.reconciliation?.overlap === 'VERIFIED_DISJOINT' ? 'separación verificada según informe' : 'desconocido'}.</p></div> : null;
}
function Coverage({ report, documents, prudent = false }: { report: BusinessBlocksReport; documents: BusinessBlockDocument[]; prudent?: boolean }) {
  const linked = documents.filter(document => safeBusinessSourceHref(document.sourceHref)).length, costKnown = documents.filter(document => finite(document.cost) !== null).length;
  return <div className="panel" aria-label="Cobertura de fuentes de los bloques">
    <h2>Fuente y cobertura</h2><p className="help">Cobertura de los documentos de la selección por fecha; no acredita que el libro completo esté cargado ni un cierre fiscal.</p>
    <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}><span className="pill">{documents.length} documentos en selección</span><span className="pill">{linked} con enlace de fuente seguro</span><span className="pill mod">{documents.length - linked} sin enlace verificable</span><span className="pill">{costKnown} con coste informado</span><span className="pill mod">{documents.length - costKnown} con coste pendiente</span></div>
    <dl className="small" style={{ marginTop: 12 }}>{businessSourceEntries(report).map(([label, value], index) => <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <Notes value={report.notes} prudent={prudent} />
    <details className="small" style={{ marginTop: 10 }}><summary>Detalle de fuente</summary><dl><dt>Motor</dt><dd>{text(report.engine) || 'pendiente'}</dd><dt>Periodo de fuente</dt><dd>{text(report.period) || 'pendiente'}</dd></dl></details>
  </div>;
}
export type BusinessWorkbookSheet = { name: string; rows: (string | number)[][]; moneyColumns?: number[]; percentColumns?: number[] };
const excelText = (value: unknown) => cleanExcelText(text(value));
const excelNumber = (value: unknown) => finite(value) ?? 'pendiente';
export function documentMargin(document: BusinessBlockDocument): number | null { return finite(document.cost) === null || isObserved(document) && !mayoristaCostComplete(document) ? null : finite(document.margin); }
function documentState(document: BusinessBlockDocument, prudent = false): string { return prudent && finite(document.cost) === null ? MARGIN_EXCLUSION_LABEL : isObserved(document) ? 'Observado · conciliación pendiente' : text(document.status) || 'pendiente'; }
function purchaseSources(document: BusinessBlockDocument) { return list(document.purchaseDocuments).map(purchase => ({ number: text(purchase.number) || text(purchase.id) || 'Documento de compra', href: safeBusinessSourceHref(purchase.sourceHref), status: text(purchase.status) || 'pendiente' })); }
/** Matrices públicas de columnas cerradas: no copias de filas, claves privadas ni fórmulas. */
export function businessBlocksWorkbookData(report: BusinessBlocksReport, period: string, filters: BusinessDocumentFilters = {}): BusinessWorkbookSheet[] {
  const prudent = prudentPeriod(selectedBusinessPeriod(report, period));
  const headers = ['Periodo', 'Bloque', ...metricColumns.map(column => column.label), 'Estado', 'Notas', 'Base analítica · partición provisional', 'Libro observado · evidencia de reemplazo', 'Estado / etiqueta de coste', 'Base de ingreso usada en margen', 'Ingreso excluido del margen: coste pendiente', 'Bloques excluidos del margen · ingreso', 'Personal agregado estimado', 'Base del porcentaje de margen'];
  const exclusionsText = (metric?: BusinessBlockMetric | null) => marginExclusions(metric).map(block => `${block.label} · ${MARGIN_EXCLUSION_LABEL} · ingreso: ${block.income === null ? 'pendiente' : eur(block.income, 2)}`).join('\n');
  function rowsFor(entry: BusinessBlockPeriod | null | undefined, month: string, blank = false) {
    const metrics = [...BUSINESS_BLOCKS.flatMap(block => [{ label: block.label, metric: metricFor(entry, block.id) }, ...(block.id === 'instalaciones_proyectos' ? installationSubgroupRows(metricFor(entry, block.id)) : [])]), { label: 'Sin clasificar', metric: entry?.unclassified }, { label: 'Total informe · incluye residual', metric: entry?.total }];
    return metrics.map(({ label, metric }) => [excelText(month), excelText(label), ...metricColumns.map(column => blank ? '' : businessMetricValue(metric, column.field) === null ? 'pendiente' : column.field === 'marginPct' || column.field === 'weightPct' ? businessMetricValue(metric, column.field)! / 100 : businessMetricValue(metric, column.field)!), blank ? '' : excelText(businessMetricStatus(metric, prudentPeriod(entry))), blank ? '' : excelText(publicNotes(metric?.notes, prudentPeriod(entry)).join(' · ')), blank ? '' : excelNumber(metric?.analyticalIncome), blank ? '' : excelNumber(metric?.observedIncome), blank ? '' : excelText(businessCostLabel(metric)), blank ? '' : excelNumber(metric?.marginIncome), blank ? '' : excelNumber(metric?.excludedMarginIncome), blank ? '' : excelText(exclusionsText(metric)), blank ? '' : metric?.personalEstimated === true ? 'ESTIMADO' : metric?.personalEstimated === false ? 'No estimado según informe' : 'pendiente', blank ? '' : prudentPeriod(entry) ? 'Base de ingreso usada en margen, no ingreso total' : 'Según informe · modo anterior']);
  }
  const documents = filteredBusinessDocuments(report, period, filters);
  const metadata: (string | number)[][] = [['Dato', 'Valor'], ['Periodo seleccionado', excelText(period)], ['Motor', excelText(report.engine) || 'pendiente'], ['Periodo de fuente', excelText(report.period) || 'pendiente'], ['Ámbito documental', filters.scope === 'ytd' ? 'Acumulado por fecha hasta el mes seleccionado' : 'Mes seleccionado por fecha'], ['Filtro bloque', excelText(filters.block ? blockLabel(filters.block) : 'Todos')], ['Filtro cliente', excelText(filters.client)], ['Filtro factura', excelText(filters.invoice)], ['Filtro subgrupo', excelText(filters.subgroup)], ['Documentos en selección', documents.length], ['Con enlace seguro', documents.filter(document => safeBusinessSourceHref(document.sourceHref)).length], ['Con coste informado', documents.filter(document => finite(document.cost) !== null).length], ...businessSourceEntries(report).map(([label, value]) => [excelText(label), typeof value === 'number' ? value : excelText(value)]), ...publicNotes(report.notes, prudent).map(note => ['Nota de informe', excelText(note)]), ['Criterio', 'Sin clasificar es residual; las estimaciones son incompletas, no reales. Ausencias no son cero. Sólo agregados; sin datos de empleados.']];
  for (const entry of [selectedBusinessPeriod(report, period), report.ytd]) if (entry?.periodState) metadata.push(['Estado público de periodo', excelText(entry.periodState.state)],['Corte',excelText(entry.periodState.asOf)],['Motivo',excelText(entry.periodState.reason)],['Evidencia',excelText(entry.periodState.evidence)],['Acumulado hasta',excelText(report.ytd?.closedThrough)],['Meses abiertos excluidos',excelText(report.ytd?.excludedOpenMonths?.join(', '))]);
  for (const [label, entry] of [['Mes', selectedBusinessPeriod(report, period)], ['Acumulado', report.ytd]] as const) if (prudentPeriod(entry)) {
    metadata.push([`${label} · Base de ingreso usada en margen`, excelNumber(entry?.total?.marginIncome)], [`${label} · Ingreso ${MARGIN_EXCLUSION_LABEL}`, excelNumber(entry?.total?.excludedMarginIncome)], [`${label} · Bloques excluidos del margen · ingreso`, excelText(exclusionsText(entry?.total))], [`${label} · Base del porcentaje de margen`, 'Base de ingreso usada en margen, no ingreso total']);
    if (entry?.total?.personalEstimated === true || list(entry?.blocks).some(metric => metric.personalEstimated === true)) metadata.push([`${label} · Personal agregado ESTIMADO`, PERSONAL_ESTIMATE_NOTE]);
  }
  for (const [label, entry] of [['Mes', selectedBusinessPeriod(report, period)], ['Acumulado', report.ytd]] as const) if (entry?.reconciliation) for (const { field, label: fieldLabel } of visibleBridgeFields(entry)) metadata.push([`${label} · ${fieldLabel}`, excelNumber(entry.reconciliation[field])]);
  if ([selectedBusinessPeriod(report, period), report.ytd].some(entry => installationSubgroupRows(metricFor(entry, 'instalaciones_proyectos')).length > 0)) metadata.push(['Subgrupos de instalaciones', 'Las dos filas de subgrupo desglosan Instalaciones y proyectos: no se suman de nuevo. Peso % sobre el ingreso total del periodo. Coste/margen pendiente nunca equivale a cero.']);
  if (prudent) metadata.push(['Universo único', `ESTIMADO/provisional: emisiones una vez; 299/devengo sólo contraste. ${PRUDENT_MARGIN_NOTE}`]);
  else if (businessReconciliationPending(report)) metadata.push(['Dos fuentes', 'ESTIMADO/provisional: total de particiones con reemplazo, no segunda suma del libro ni cierre fiscal.']);
  return [
    { name: 'Mensual', rows: [headers, ...businessEvolution(report, period).flatMap(({ month, entry }) => rowsFor(entry, month, !entry))], moneyColumns: [2, 4, 5, 6, 7, 9, 10, 13, 14, 16, 17], percentColumns: [3, 8] },
    { name: 'Acumulado', rows: [headers, ...rowsFor(report.ytd, `enero–${report.ytd?.closedThrough ?? period}`)], moneyColumns: [2, 4, 5, 6, 7, 9, 10, 13, 14, 16, 17], percentColumns: [3, 8] },
    { name: 'Documentos', rows: [['ID documento', 'Factura', 'Fecha', 'Cliente', 'Bloque', 'Subgrupo / proyecto', 'Ingreso', 'Coste', 'Margen', 'Estado', 'Enlace fuente', 'Notas', 'Coste conocido · incompleto', 'Compras: documentos y enlaces', 'Estado / etiqueta de coste', 'Subgrupo de instalaciones'], ...documents.map(document => [excelText(document.id), excelText(document.number), excelText(document.date), excelText(document.clientName), excelText(blockLabel(document.block)), excelText(document.subgroup), excelNumber(document.income), excelNumber(document.cost), documentMargin(document) ?? 'pendiente', excelText(documentState(document, prudent)), excelText(safeBusinessSourceHref(document.sourceHref)) || 'pendiente', excelText(publicNotes(document.notes, prudent).join(' · ')), excelNumber(document.knownCost), excelText(purchaseSources(document).map(purchase => `${purchase.number} · ${purchase.status} · ${purchase.href ?? 'Enlace pendiente'}`).join('\n')), excelText(businessCostLabel(document)), excelText(installationSubgroupLabel(document.installationSubgroupId))])], moneyColumns: [6, 7, 8, 12] },
    { name: 'Fuente y cobertura', rows: metadata },
  ];
}
export async function createBusinessBlocksWorkbook(report: BusinessBlocksReport, period: string, filters: BusinessDocumentFilters = {}) {
  const XLSX = await import('xlsx'); const book = XLSX.utils.book_new();
  for (const specification of businessBlocksWorkbookData(report, period, filters)) {
    const sheet = XLSX.utils.aoa_to_sheet(specification.rows);
    sheet['!cols'] = specification.rows[0].map((_, index) => ({ wch: Math.min(65, specification.rows.reduce((width, row) => Math.max(width, String(row[index] ?? '').length + 2), 16)) }));
    sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: specification.rows.length - 1, c: specification.rows[0].length - 1 } }) };
    for (let row = 1; row < specification.rows.length; row++) for (let column = 0; column < specification.rows[row].length; column++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell?.t === 'n') cell.z = specification.percentColumns?.includes(column) ? '0.00%' : specification.moneyColumns?.includes(column) ? '#,##0.00;[Red]-#,##0.00' : '#,##0';
    }
    XLSX.utils.book_append_sheet(book, sheet, specification.name);
  }
  return book;
}
/** Importación xlsx diferida al clic; descarga directa, sin servidor, endpoint o envío. */
export async function exportBusinessBlocks(report: BusinessBlocksReport, period: string, filters: BusinessDocumentFilters = {}) {
  const [XLSX, book] = await Promise.all([import('xlsx'), createBusinessBlocksWorkbook(report, period, filters)]);
  const safePeriod = /^2026-(0[1-9]|1[0-2])$/.test(period) ? period : 'periodo';
  XLSX.writeFile(book, `rentabilidad-cinco-bloques-${safePeriod}.xlsx`);
}

const DEVENGO_PRODUCTS = ['Zoom', 'Acens', 'Cloud 101', 'Google Workspace'] as const;
type DevengoProduct = (typeof DEVENGO_PRODUCTS)[number];
const devengoProduct = (value: unknown): value is DevengoProduct => DEVENGO_PRODUCTS.some(product => product === value);
/** Céntimos públicos exactos: no Number(cents)/100, ni coerción de null a cero. */
export function serviceMoneyCents(value: unknown): string {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return 'pendiente';
  const cents = BigInt(value), absolute = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? '−' : ''}${(absolute / BigInt(100)).toLocaleString('es-ES')},${(absolute % BigInt(100)).toString().padStart(2, '0')} €`;
}
/** El resumen viene en euros numéricos; adapta sólo céntimos seguros, con redondeo decimal. */
function serviceSummaryMoney(value: unknown): string {
  const amount = finite(value); if (amount === null) return 'pendiente';
  const [mantissa, exponent = '0'] = Math.abs(amount).toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  const divisor = scale > 2 ? BigInt(10) ** BigInt(scale - 2) : BigInt(1);
  const rounded = scale > 2 ? (digits + divisor / BigInt(2)) / divisor : digits * BigInt(10) ** BigInt(2 - scale);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) return 'pendiente';
  return serviceMoneyCents((amount < 0 ? -rounded : rounded).toString());
}
function serviceStateLabel(value: unknown, pending = false): string {
  if (value === 'CONFLICTO') return 'Conflicto · pendiente de resolver';
  if (value === 'ESTIMADO') return 'Estimado · incompleto, no real';
  if (value === 'REFERENCIA') return 'Referencia · no operativa';
  return value === 'REAL' && !pending ? 'Real · según fuente, no cierre' : 'Pendiente · falta acreditar';
}
const serviceNotes: Record<DevengoProduct, string> = {
  Zoom: 'Zoom: una licencia anual se devenga en sus 12 meses de servicio sólo con el periodo real acreditado; el original anual no es ingreso del mes. El coste Westelco requiere su propia evidencia. Factura, transferencia, cobro y pago son fechas independientes: sólo se muestran las aportadas por la fuente, sin inventarlas.',
  Acens: 'Acens: facturación mensual; corrige el criterio anual anterior de Panda. No se divide entre 12 ni se rellenan meses. Una vigencia o etiqueta anual no acredita el periodo de facturación mensual.',
  'Cloud 101': 'Cloud 101: ingreso y coste se devengan sólo en su propia ventana documental acreditada; la fecha de factura no sustituye el periodo de servicio.',
  'Google Workspace': 'Google Workspace: ingreso y coste requieren su propia ventana documental acreditada; no se infiere cobertura por importe, factura, transferencia o cobro.',
};
/** Sólo traducciones permitidas: nunca imprime reasons, notes o conceptos libres del DTO. */
const serviceReasons: Record<string, string> = {
  IMPORTE_INVALIDO: 'Importe inválido · pendiente de verificar', IMPORTE_PENDIENTE: 'Importe pendiente',
  NO_REDEVENGAR: 'Importe ya devengado · no se vuelve a repartir', TOTAL_FISCAL_PENDIENTE: 'Total documental pendiente',
  REFERENCIA_NO_OPERATIVA: 'Referencia no operativa', DOCUMENTO_PENDIENTE: 'Documento pendiente de validación',
  DOCUMENTO_CONFLICTIVO: 'Documento en conflicto', IDENTIDAD_DOCUMENTAL_CONFLICTIVA: 'Identidad documental en conflicto',
  PERIODO_DOCUMENTAL_CONFLICTIVO: 'Periodo documental en conflicto', FUENTE_SIN_DETALLE_RECONCILIADO: 'Fuente sin detalle conciliado',
  DETALLE_NO_CUADRA: 'Detalle e importe no conciliados', ABONO_SIN_VINCULO: 'Abono sin vínculo acreditado',
  ABONO_SIGNO_INCOMPATIBLE: 'Signo del abono incompatible', PERIODO_NO_ACREDITADO: 'Periodo pendiente de acreditar',
  FIN_INCLUSIVO_EXCLUSIVO_PENDIENTE: 'Inclusión del último día pendiente de acreditar',
  CICLOS_NO_RECONCILIADOS: 'Ciclos y periodo sin conciliar', PERIODO_INVALIDO: 'Periodo inválido · pendiente de revisar',
  ACENS_MENSUAL_COBERTURA_ANUAL_CANDIDATA: 'Acens mensual: cobertura anual candidata, no divisible entre 12',
};
function ServiceLegDetails({ leg, label, canonical }: { leg: PublicServiceLeg | null; label: string; canonical: boolean }) {
  const window = leg?.window;
  const monthlyAccredited = canonical && window?.validated === true && (leg?.state === 'REAL' || leg?.state === 'ESTIMADO');
  const reasons = Array.isArray(leg?.reasons) ? [...new Set(leg.reasons.map(reason => Object.prototype.hasOwnProperty.call(serviceReasons, reason) ? serviceReasons[reason] : 'Evidencia adicional pendiente de revisar'))] : [];
  return <div className="small" aria-label={`Pata de ${label.toLowerCase()}`}>
    <h4>{label} · <span className="pill mod">{serviceStateLabel(leg?.state, !monthlyAccredited || leg?.amountInMonthCents == null)}</span></h4>
    <dl><dt>Devengado en el mes · no sumable desde este detalle</dt><dd>{monthlyAccredited ? serviceMoneyCents(leg?.amountInMonthCents) : 'pendiente'}{!canonical && ' · candidata no sumable'}</dd>
      <dt>Original observado · no es importe del mes</dt><dd>{serviceMoneyCents(leg?.amountCents)}</dd>
      <dt>Ventana de servicio</dt><dd>{window ? <>{text(window.start) || 'pendiente'} → {text(window.end) || 'pendiente'} · {window.validated === true ? 'acreditada según fuente' : 'pendiente de acreditar'}</> : 'pendiente de acreditar'}</dd>
      <dt>Último día de ventana</dt><dd>{window?.endInclusive === true ? 'incluido según fuente' : window?.endInclusive === false ? 'excluido según fuente' : 'pendiente de acreditar'}</dd>
      <dt>Ciclos mensuales declarados</dt><dd>{typeof window?.cycleMonths === 'number' && Number.isSafeInteger(window.cycleMonths) && window.cycleMonths > 0 ? window.cycleMonths : 'pendiente'}</dd>
      <dt>Fecha de factura</dt><dd>{text(leg?.invoiceDate) || 'pendiente'}</dd>
      <dt>Fecha de transferencia</dt><dd>{text(leg?.transferDate) || 'pendiente'}</dd>
      <dt>Fecha de cobro</dt><dd>{text(leg?.collectionDate) || 'pendiente'}</dd>
      <dt>Fecha de pago</dt><dd>{text(leg?.paymentDate) || 'pendiente'}</dd>
    </dl>
    {reasons.length > 0 && <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    {leg && <details><summary>Referencia técnica de fuente</summary><dl><dt>sourceKey</dt><dd><code>{text(leg.sourceKey) || 'pendiente'}</code></dd></dl></details>}
  </div>;
}
/** Panel aditivo SOLO UI: exclusivamente DTO público, sin consulta, suma ni modificación del informe. */
export function ServiceDevengoPanel({ report, period }: { report: PublicServiceDevengo; period: string }) {
  const [product, setProduct] = useState('');
  const products = list(report.products).filter(item => devengoProduct(item.product));
  const operations = list(report.operations).filter(item => devengoProduct(item.product) && (!product || item.product === product));
  function knownAmount(item: PublicServiceProduct | undefined, side: 'income' | 'cost') {
    const value = side === 'income' ? item?.knownIncome : item?.knownCost;
    const pending = side === 'income' ? item?.incomePending !== false || item?.incomeState !== 'REAL' : item?.costPending !== false || item?.costState !== 'REAL';
    return <>{serviceSummaryMoney(value)}{serviceSummaryMoney(value) !== 'pendiente' && pending && <div className="small muted">subtotal conocido · incompleto; {side === 'income' ? 'ingreso' : 'coste'} completo pendiente</div>}</>;
  }
  return <section className="view" aria-label="Devengo de cuatro servicios">
    <div className="panel"><h2>Devengo de servicios · {monthLabel(period)}</h2>
      <p className="help">Zoom, Acens, Cloud 101 y Google Workspace. Lectura del DTO público del mes: ingreso y coste tienen periodos y estados independientes. No reconstruye márgenes, no altera el resumen de bloques ni los contratos.</p>
      <Note>Desconocido significa <b>pendiente</b>, no cero. El conocido devengado es un subtotal si falta cobertura. El <b>acumulado original observado</b> puede incluir documentos anuales, varios documentos y distintos ejercicios: <b>no es ingreso de 2026 ni ingreso del mes</b>, no se suma al devengo, a los bloques ni a ningún total.</Note>
      <div className="tablewrap"><table aria-label="Estados y devengo de cuatro servicios"><thead><tr><th>Servicio</th><th>Estado de ingreso</th><th>Estado de coste</th><th className="n">Ingreso conocido devengado · mes</th><th className="n">Coste conocido devengado · mes</th><th className="n">Original observado · ingreso acumulado documental, no sumable</th><th className="n">Original observado · coste acumulado documental, no sumable</th></tr></thead>
        <tbody>{DEVENGO_PRODUCTS.map(name => { const item = products.find(row => row.product === name); return <tr key={name} data-service-product={name}><th scope="row">{name}</th><td><span className="pill mod">{serviceStateLabel(item?.incomeState, item?.incomePending !== false || serviceSummaryMoney(item?.knownIncome) === 'pendiente')}</span></td><td><span className="pill mod">{serviceStateLabel(item?.costState, item?.costPending !== false || serviceSummaryMoney(item?.knownCost) === 'pendiente')}</span></td><td className="n">{knownAmount(item, 'income')}</td><td className="n">{knownAmount(item, 'cost')}</td><td className="n">{serviceSummaryMoney(item?.observedIncome)}</td><td className="n">{serviceSummaryMoney(item?.observedCost)}</td></tr>; })}</tbody>
      </table></div>
      <ul className="clean small">{DEVENGO_PRODUCTS.map(name => <li key={name}>{serviceNotes[name]}</li>)}</ul>
      <p className="small muted">Ubunet / Microsoft y Binefar continúan pendientes fuera de estos cuatro servicios. Este panel no acredita cierre ni cobertura completa.</p>
      <details className="small"><summary>Operaciones por producto · evidencia, no sumable</summary>
        <div className="row" style={{ marginTop: 12, marginBottom: 12 }}><label>Producto <select className="f" aria-label="Filtrar operaciones de devengo por producto" value={product} onChange={event => setProduct(devengoProduct(event.target.value) ? event.target.value : '')}><option value="">Los cuatro servicios</option>{DEVENGO_PRODUCTS.map(name => <option key={name} value={name}>{name}</option>)}</select></label><span>{operations.length} operaciones en selección</span></div>
        {operations.length === 0 && <p>Sin operaciones para esta selección; evidencia pendiente.</p>}
        {operations.map((operation, index) => <details key={index} data-service-operation={operation.product} style={{ marginBottom: 12 }}><summary>{operation.product} · operación {index + 1} · {operation.canonical === true ? 'canónica según fuente, no cierre' : 'candidata excluida, no sumable'}</summary>
          {operation.overlap && <p>{operation.overlap === 'VERIFIED_DISJOINT' ? 'Separación entre fuentes verificada según informe; no suma adicional.' : 'Solapamiento pendiente de conciliar; no se suma otra representación.'}</p>}
          {operation.excludedReason && <p>Candidata excluida del devengo canónico; no sumable.</p>}
          <div className="grid2"><ServiceLegDetails leg={operation.income} label="Ingreso" canonical={operation.canonical === true} /><ServiceLegDetails leg={operation.cost} label="Coste" canonical={operation.canonical === true} /></div>
        </details>)}
        <p className="muted">Fechas y ventanas se conservan exactamente como las proporciona la fuente. Una fecha financiera no acredita el periodo de servicio. No hay enlaces de origen si el DTO no los aporta.</p>
      </details>
    </div>
  </section>;
}

export default function BloquesNegocio({ report, period }: { report: BusinessBlocksReport; period: string }) {
  const [block, setBlock] = useState(''), [client, setClient] = useState(''), [invoice, setInvoice] = useState(''), [subgroup, setSubgroup] = useState(''), [scope, setScope] = useState<'month' | 'ytd'>('month');
  const [evolutionField, setEvolutionField] = useState<keyof BusinessBlockMetric>('margin'), [exporting, setExporting] = useState(false), [error, setError] = useState('');
  const [reviewSaleId, setReviewSaleId] = useState<string | null>(null), [blocksNeedReload, setBlocksNeedReload] = useState(false);
  const [materialReview, setMaterialReview] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(false);
  const selected = selectedBusinessPeriod(report, period);
  const prudent = prudentPeriod(selected);
  const filters = { block, client, invoice, subgroup, scope };
  const documents = useMemo(() => filteredBusinessDocuments(report, period, filters), [report, period, block, client, invoice, subgroup, scope]);
  const columns: TCol<BusinessBlockDocument>[] = [
    { key: 'number', label: 'Factura', render: document => text(document.number) || 'pendiente' },
    { key: 'date', label: 'Fecha' }, { key: 'clientName', label: 'Cliente' },
    { key: 'block', label: 'Bloque', render: document => blockLabel(document.block) }, { key: 'subgroup', label: 'Subgrupo / proyecto', render: document => <>{installationSubgroupLabel(document.installationSubgroupId)}{document.subgroup && <div className="small">{document.subgroup}</div>}</> },
    { key: 'income', label: 'Ingreso', n: true, value: document => finite(document.income), render: document => finite(document.income) === null ? 'pendiente' : eur(document.income, 2) },
    { key: 'cost', label: 'Coste', n: true, value: document => finite(document.cost), render: document => finite(document.cost) === null ? 'pendiente' : eur(document.cost, 2) },
    { key: 'knownCost', label: 'Coste conocido · incompleto', n: true, value: document => finite(document.knownCost), render: document => finite(document.knownCost) === null ? 'pendiente' : <>{eur(document.knownCost, 2)}<div className="small muted">no acredita coste completo</div></> },
    { key: 'margin', label: 'Margen', n: true, value: documentMargin, render: document => documentMargin(document) === null ? 'pendiente' : <>{eur(document.margin, 2)}{mayoristaCostComplete(document) && <div className="small muted">{businessCostLabel(document)}</div>}</> },
    { key: 'status', label: 'Estado / notas', render: document => <><span className="pill mod">{documentState(document, prudent)}</span>{prudent && finite(document.cost) === null && <div className="small">Ingreso {MARGIN_EXCLUSION_LABEL}: {finite(document.income) === null ? 'pendiente' : eur(document.income, 2)}</div>}<div className="small">{businessCostLabel(document)}</div><Notes value={document.notes} prudent={prudent} /></> },
    { key: 'sourceHref', label: 'Fuente', noSort: true, render: document => { const href = safeBusinessSourceHref(document.sourceHref); return <>{href ? <a className="lnk" href={href} aria-label={`Abrir fuente de ${text(document.number) || 'documento'}`}>Ver fuente</a> : <span className="small muted">Enlace pendiente</span>}{purchaseSources(document).map((purchase, index) => <div className="small" key={index}>{purchase.href ? <a className="lnk" href={purchase.href}>Compra {purchase.number}</a> : `Compra ${purchase.number} · enlace pendiente`}<div className="muted">{purchase.status}</div></div>)}</>; } },
    { key: 'reviewMayorista', label: 'Revisión MAYORISTA', noSort: true, render: document => isMayoristaSaleId(document.id) ? <button type="button" className="btn small" aria-label={`Revisar factura ${text(document.number)} como MAYORISTA`} onClick={() => setReviewSaleId(document.id!)}>Revisar factura</button> : <span className="small muted">ID nativo pendiente · usa el catálogo</span> },
  ];
  async function download() { setExporting(true); setError(''); try { await exportBusinessBlocks(report, period, filters); } catch { setError('No se pudo generar el Excel. No se ha enviado ni modificado ningún dato.'); } finally { setExporting(false); } }
  function chooseBlock(id: string) { setBlock(id); setSubgroup(''); setDocumentsOpen(true); }
  const evolution = businessEvolution(report, period);
  const evolutionRows = [...BUSINESS_BLOCKS.map(item => ({ id: item.id, label: item.label, metric: (entry: BusinessBlockPeriod) => metricFor(entry, item.id) })), { id: 'unclassified', label: 'Sin clasificar · residual', metric: (entry: BusinessBlockPeriod) => entry.unclassified }, { id: '', label: 'Total informe · incluye residual', metric: (entry: BusinessBlockPeriod) => entry.total }].filter(item => !block || item.id === block);
  return <section className="view" aria-label="Resumen de cinco bloques de negocio">
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><h2>Cinco bloques de negocio · {monthLabel(period)}</h2><span className="pill mod">Provisional · incluye estimaciones</span></div>
      <p className="help">Importes del informe. Pulsa un bloque para filtrar sus documentos; abre su detalle para ver cobertura y estimaciones.</p>
      {error && <div role="alert"><Note tone="bad">{error}</Note></div>}
      {selected?.periodState?.state === 'ABIERTO' && <p role="status"><strong>Mes ABIERTO</strong> · {selected.periodState.reason} Costes observados informativos; margen y resultado pendientes, no pérdida cerrada.</p>}
      {!selected && <Note>Sin datos para el mes seleccionado. Se mantiene pendiente; no se usan cifras de otro mes.</Note>}
      <MetricTable period={selected} label={`Cinco bloques · mes ${period}`} onBlock={chooseBlock} />
    </div>
    {blocksNeedReload && <div className="panel" role="status"><p>Se ha guardado una revisión. Los bloques visibles aún corresponden a la lectura anterior; recarga para actualizarlos.</p><button type="button" className="btn primary" onClick={() => window.location.reload()}>Recargar bloques</button></div>}
    {reviewSaleId !== null && <MayoristaEditor key={`${period}:${reviewSaleId}`} year={period.slice(0, 4)} initialSaleId={reviewSaleId || undefined} onClose={() => setReviewSaleId(null)} onSaved={() => setBlocksNeedReload(true)} />}
    {materialReview && <InstallationMaterialPanel key={`material:${period.slice(0, 4)}`} year={period.slice(0, 4)} onClose={() => setMaterialReview(false)} onSaved={() => setBlocksNeedReload(true)} />}
    <div className="panel"><h2>Acumulado · enero–{monthLabel(report.ytd?.closedThrough ?? period)}</h2><MetricTable period={report.ytd} label={`Cinco bloques · acumulado ${period}`} onBlock={chooseBlock} /></div>
    <details className="fold"><summary>Detalles · criterios, material y fuentes</summary><div className="foldbody">
      <div className="row" style={{ marginBottom: 12 }}><button type="button" className="btn small" onClick={() => setMaterialReview(true)}>Materiales INST · piloto 15</button><button type="button" className="btn small" onClick={() => setReviewSaleId('')}>Revisar Mayoristas · Víctor</button><button className="btn small" type="button" disabled={exporting} onClick={() => void download()}>{exporting ? 'Preparando Excel…' : 'Exportar cinco bloques a Excel'}</button></div>
      <Note>Coste o margen desconocido: <b>pendiente</b>, nunca cero ni margen del 100 %. Costes conocidos y estimados se muestran separados; las estimaciones siguen <b>incompletas, no reales</b>. Personal sólo agregado, separado del coste; el resultado después de personal procede del informe.</Note>
      <SourceBridgeNotice report={report} selected={selected} />
      {prudent ? <p className="small muted">MAYORISTA: misma selección que Facturación, sin clasificar por nombres. Coste ESTIMADO del 92% de la base (margen 8%) hasta coste real MANUAL (Víctor) con evidencia de IPS Norte, Arrow y V-Valley. Ingreso y coste se incluyen una sola vez. Pesos y resultado después de personal son provisionales; conciliación fiscal pendiente.</p> : <p className="small muted">MAYORISTA: mismo selector que Facturación, idCliente 1969, 1851 y 1967, cualquier serie; AUTO/ON/OFF por factura, nunca por nombres. Coste ESTIMADO del 92% BASE (margen 8%) hasta coste real MANUAL (Víctor) de IPS Norte, Arrow y V-Valley con importe BASE, fecha, evidencia y motivo. Se incluye una vez en el total provisional mediante partición/reemplazo. Pesos y resultado después de personal son provisionales; conciliación fiscal pendiente.</p>}
      <details className="small" style={{ marginBottom: 12 }}><summary>Qué incluye cada bloque</summary><ul>{BUSINESS_BLOCKS.map(item => <li key={item.id}><b>{item.label}:</b> {item.help}</li>)}</ul></details>
      <p className="small muted">Acumulado de los meses incluidos hasta el corte indicado; los meses abiertos se excluyen de ingreso, coste y personal, pero su libro sigue visible.</p>
      <Coverage report={report} documents={documents} prudent={prudent} />
      <SourceBridge report={report} period={period} />
    </div></details>
    <details className="fold" aria-label="Evolución de los bloques 2026"><summary>Detalles · evolución mensual</summary><div className="foldbody">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><h2>Evolución 2026 · doce meses</h2><select className="f" aria-label="Métrica de evolución" value={evolutionField} onChange={event => setEvolutionField(event.target.value as keyof BusinessBlockMetric)}>{metricColumns.map(column => <option key={column.field} value={column.field}>{column.label}</option>)}</select></div>
      <p className="help">{metricColumns.find(column => column.field === evolutionField)?.label} por bloque. Meses futuros o ausentes en blanco, no cero; el coste desconocido mantiene el margen pendiente. El filtro de bloque también se aplica aquí.</p>
      <div className="tablewrap"><table aria-label="Evolución mensual 2026 por bloque"><thead><tr><th>Bloque</th>{evolution.map(({ month }) => <th className="n" key={month}>{monthLabel(month)}{selectedBusinessPeriod(report, month)?.periodState?.state === 'ABIERTO' ? ' · ABIERTO' : ''}</th>)}</tr></thead><tbody>{evolutionRows.map(item => <tr key={item.id} className={item.id === '' ? 'tot' : undefined}><th scope="row">{item.label}</th>{evolution.map(({ month, entry, future }) => <td key={month} data-month={month} className="n" aria-label={!entry ? `${month}: ${future ? 'futuro, sin datos' : 'sin datos'}` : undefined}>{entry ? <MetricCell metric={item.metric(entry)} field={evolutionField} /> : ''}</td>)}</tr>)}</tbody></table></div>
    </div></details>
    <details className="fold" aria-label="Documentos por bloque de negocio" open={documentsOpen} onToggle={event => setDocumentsOpen(event.currentTarget.open)}><summary>Detalles · clientes, facturas y proyectos</summary><div className="foldbody"><h2>Clientes, facturas y proyectos</h2><p className="help">Documentos por fecha de la fuente: {scope === 'month' ? monthLabel(period) : `enero–${monthLabel(period)}`}. El enlace conserva la ruta original segura; si no existe, no se inventa. Proyectos Draxton Atxondo pertenece a Instalaciones y proyectos, no a recurrente.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        <select className="f" aria-label="Filtrar bloque de negocio" value={block} onChange={event => chooseBlock(event.target.value)}><option value="">Todos los bloques y residual</option>{BUSINESS_BLOCKS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}<option value="unclassified">Sin clasificar · residual</option></select>
        <select className="f" aria-label="Periodo de documentos" value={scope} onChange={event => setScope(event.target.value as 'month' | 'ytd')}><option value="month">Mes seleccionado</option><option value="ytd">Acumulado hasta el mes</option></select>
        <input className="search" type="search" aria-label="Filtrar cliente en documentos" placeholder="Cliente…" value={client} onChange={event => setClient(event.target.value)} />
        <input className="search" type="search" aria-label="Filtrar factura en documentos" placeholder="Factura…" value={invoice} onChange={event => setInvoice(event.target.value)} />
        <select className="f" aria-label="Filtrar subgrupo de proyectos" value={subgroup} onChange={event => { setSubgroup(event.target.value); if (event.target.value) setBlock('instalaciones_proyectos'); }}><option value="">Todos los subgrupos</option>{INSTALLATION_SUBGROUPS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}<option value="Proyectos Draxton Atxondo">Proyectos Draxton Atxondo</option></select>
        <button type="button" className="btn small" onClick={() => { setBlock(''); setClient(''); setInvoice(''); setSubgroup(''); }}>Limpiar filtros</button>
      </div>
      <FilterTable rows={documents} cols={columns} rowKey={document => `${text(document.id)}:${text(document.number)}:${text(document.date)}:${text(document.subgroup)}:${list(report.documents).indexOf(document)}`} ariaLabel="Documentos fuente de los cinco bloques" pageSize={25} empty="Sin documentos para esta selección; cobertura pendiente." count={`${documents.length} documentos · Excel: todas las filas filtradas, no sólo la página`} />
      <p className="small muted">El Excel contiene hojas Mensual, Acumulado, Documentos y Fuente y cobertura. Los filtros afectan a Documentos; Mensual y Acumulado conservan los cinco bloques y el residual completos.</p>
    </div></details>
  </section>;
}
