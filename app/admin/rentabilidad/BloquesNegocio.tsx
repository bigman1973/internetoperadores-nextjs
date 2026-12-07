'use client';
import { useState } from 'react';
import { Note, eur, monthLabel, pct } from '@/components/io-ui/kit';
import { cleanExcelText } from './view-model';
import CompactBusinessSummary, { type CompactSummaryRow } from './CompactBusinessSummary';
import { summaryValue, summaryMetricClass, summaryZeroMetric } from './summary-format';

/** Contrato mínimo de presentación. El servidor aplica su allowlist antes de SSR/GET.
 * No acepta ni usa documentos, clientes, facturas, propuestas ni fuentes privadas.
 * Todas las cifras económicas, incluidos total y YTD, proceden del motor. */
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
  closedThrough?: string;
  excludedOpenMonths?: string[];
  blocks?: BusinessBlockMetric[] | null;
  unclassified?: BusinessBlockMetric | null;
  total?: BusinessBlockMetric | null;
  reconciliation?: {
    totalBasis?: string | null;
    ledgerBasisIncome?: number | null;
    displayedBlocksIncome?: number | null;
    additiveIncomeDifference?: number | null;
    analyticalReferenceIncome?: number | null;
    ledgerToAnalyticalDifference?: number | null;
    fiscalReconciled?: boolean | null;
    overlap?: string | null;
  } | null;
}
export interface BusinessBlocksReport {
  engine?: string | null;
  period?: string | null;
  months?: BusinessBlockPeriod[] | null;
  ytd?: BusinessBlockPeriod | null;
  selected?: BusinessBlockPeriod | null;
  notes?: string[] | string | null;
  source?: Record<string, unknown> | null;
}
export const BUSINESS_BLOCKS = [
  { id: 'io_telecom', label: 'IO telecom', help: 'Telecomunicaciones IO; Internet Draxton no pertenece a este bloque.' },
  { id: 'draxton_recurrente', label: 'Draxton recurrente', help: 'Incluye Internet Draxton. Los proyectos se presentan en Instalaciones y proyectos.' },
  { id: 'instalaciones_proyectos', label: 'Instalaciones y proyectos', help: 'Instalaciones Draxton: proyectos y facturas no recurrentes de las sociedades del grupo, incluido Atxondo. Instalaciones resto de clientes: las demás. Los dos subgrupos suman el bloque, no son ingresos adicionales.' },
  { id: 'it_fuera_draxton', label: 'IT fuera de Draxton', help: 'Servicios IT ajenos a Draxton.' },
  { id: 'mayorista', label: 'MAYORISTA', help: 'Misma selección que Facturación, nunca por nombres. Coste ESTIMADO del 92% BASE hasta coste manual o documental acreditado; no se suma otra vez al coste.' },
] as const;
export type BusinessBlockId = (typeof BUSINESS_BLOCKS)[number]['id'];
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
/** Sólo resuelve identificadores del DTO: no clasifica negocio en el navegador. */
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
/** Identidades y etiquetas cerradas: ignora cualquier subgrupo ajeno al contrato. */
export function installationSubgroupRows(metric?: BusinessBlockMetric | null) {
  return INSTALLATION_SUBGROUPS.flatMap(definition => {
    const value = list(metric?.installationSubgroups).find(item => item.id === definition.id);
    return value ? [{ label: definition.label, metric: value }] : [];
  });
}
function hasEstimate(metric: BusinessBlockMetric | null | undefined) { return (finite(metric?.estimatedCost) ?? 0) !== 0 || /ESTIMAD|ESTIMAT|REFERENCE|REFERENCIA/i.test(text(metric?.status)); }
function isObserved(metric: BusinessBlockMetric | null | undefined) { return (metric?.reconciliationPending === true && metric?.provisional !== true) || /OBSERVADO_NO_CONSOLIDABLE|OBSERVED|OBSERVADO/i.test(text(metric?.status)); }
/** Excepción local heredada; nunca para total/residual, personal o pesos. */
function mayoristaCostComplete(metric: BusinessBlockMetric | null | undefined): boolean {
  if (!metric) return false;
  const id = text(metric.id) ? businessBlockId(metric.id) : businessBlockId(metric.label);
  return id === 'mayorista' && ['ESTIMADO', 'MANUAL', 'DOCUMENTAL'].includes(text(metric.costStatus)) && finite(metric.cost) !== null && finite(metric.margin) !== null;
}
export function businessCostLabel(metric: BusinessBlockMetric | null | undefined): string {
  const status = metric?.costStatus;
  if (!['ESTIMADO', 'MANUAL', 'DOCUMENTAL', 'PENDIENTE'].includes(text(status))) return 'Coste pendiente de acreditar';
  const label = text(metric?.costLabel), prefix = status === 'MANUAL' ? 'MANUAL (Víctor)' : text(status);
  return label === prefix || label.startsWith(`${prefix} `) ? label : `${prefix}${label ? ` · ${label}` : ''}`;
}
/** No reconstruye euros/margen ni convierte ausencias en cero. */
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
  return value === null ? 'pendiente' : ['marginPct', 'afterPersonalMarginPct', 'weightPct', 'weightInBlockPct'].includes(field) ? pct(value) : eur(value, 2);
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
function MetricTable({ period, label }: { period?: BusinessBlockPeriod | null; label: string }) {
  const prudent = prudentPeriod(period);
  function row(label: string, metric: BusinessBlockMetric | null | undefined, id: string, total = false): CompactSummaryRow<BusinessBlockMetric> {
    const excluded = prudent && metric && finite(metric.cost) === null;
    return { id, label, metric, total, detail: <>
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
      {(isObserved(metric) || finite(metric?.observedIncome) !== null) && <p className="small muted">observado · partición provisional; cobertura pendiente</p>}
      {id === 'mayorista' && <p className="small muted">cobertura de ventas pendiente de acreditar. Un cero observado no acredita ausencia de negocio. Coste estimado al 92% BASE (margen 8%) hasta coste acreditado. La conciliación sigue pendiente.</p>}
      {INSTALLATION_SUBGROUPS.some(subgroup => subgroup.id === id) && <p className="small muted">Incluido en Instalaciones y proyectos{finite(metric?.weightInBlockPct) !== null ? ` · ${businessMetricText(metric, 'weightInBlockPct')} del bloque` : ''}</p>}
      <Notes value={metric?.notes} prudent={prudent} />
      {id === 'instalaciones_proyectos' && installationSubgroupRows(metric).length > 0 && <p className="small muted">Instalaciones Draxton + Instalaciones resto de clientes = Instalaciones y proyectos. Sus ingresos y costes no se suman otra vez al consolidado. Peso % sobre el ingreso total del periodo; el peso dentro del bloque se indica en el detalle de cada subgrupo. Un coste o margen pendiente no se convierte en cero.</p>}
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
    <p className="small muted" style={{ marginTop: 10 }}>Sin clasificar es un residual separado, no un sexto negocio. {prudent ? 'El ingreso total suma los cinco bloques y el residual sobre un único libro de emisiones, sin añadir otra vez el contraste analítico. El margen sólo incluye la base de ingreso con coste disponible; Instalaciones e IT con coste pendiente conservan ingreso y peso, pero quedan fuera del margen consolidado. MAYORISTA incluye su coste al 92 % una sola vez. El resultado es estimado e incompleto, no beneficio definitivo.' : 'Se conserva el total proporcionado por el informe. Las filas pendientes no se suman automáticamente ni se reconstruye su margen en la pantalla.'}</p>
    </div></details>
  </>;
}
export function businessEvolution(report: BusinessBlocksReport, period: string) {
  return Array.from({ length: 12 }, (_, index) => {
    const month = `2026-${String(index + 1).padStart(2, '0')}`;
    const entry = month <= period ? selectedBusinessPeriod(report, month) : null;
    return { month, entry, future: month > period };
  });
}
/** Sólo metadatos agregados declarados. Nunca serializa source ni genera enlaces. */
export function businessSourceEntries(report: BusinessBlocksReport): [string, string | number][] {
  const fields = [['label', 'Fuente'], ['environment', 'Entorno de fuente declarado'], ['basis', 'Base'], ['status', 'Estado de fuente'], ['coverage', 'Cobertura declarada'], ['periodBasis', 'Base de periodo'], ['notice', 'Aviso'], ['coverageFrom', 'Cobertura desde'], ['coverageTo', 'Cobertura hasta'], ['invoiceCount', 'Facturas observadas'], ['bookCount', 'Facturas del libro observadas'], ['bookDateMax', 'Libro cubierto hasta'], ['bookDateMin', 'Libro cubierto desde'], ['bridgeStatus', 'Conciliación de fuentes'], ['overlap299', 'Solapamiento con contraste analítico']] as const;
  return fields.flatMap(([key, label]) => { const value = report.source?.[key]; return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? [[label, value] as [string, string | number]] : []; });
}
export function businessReconciliationPending(report: BusinessBlocksReport): boolean {
  return report.source?.reconciliationPending === true || report.source?.dualSources === true || report.source?.overlap299 === 'UNKNOWN' || report.selected?.reconciliation?.overlap === 'UNKNOWN' || list(report.months).some(entry => list(entry.blocks).some(isObserved)) || list(report.selected?.blocks).some(isObserved) || list(report.ytd?.blocks).some(isObserved);
}
function SourceBridgeNotice({ report, selected }: { report: BusinessBlocksReport; selected?: BusinessBlockPeriod | null }) {
  if (prudentPeriod(selected)) return <div className="note" role="note" aria-label="Consolidado provisional de libro único" style={{ borderLeftColor: '#2563eb', background: 'color-mix(in srgb, #2563eb 10%, var(--surface))', marginBottom: 12 }}><strong>ESTIMADO/provisional · libro único de emisiones.</strong> Los ingresos proceden de la fuente declarada en este informe y cada venta entra una sola vez. El contraste analítico no es un segundo ingreso. Los costes de contratos Draxton y MAYORISTA se incorporan una sola vez. {PRUDENT_MARGIN_NOTE} Un mes sin emisiones observadas no acredita un negocio cerrado a cero.</div>;
  return businessReconciliationPending(report) ? <div className="note" role="note" aria-label="Dos fuentes y conciliación pendiente" style={{ borderLeftColor: '#2563eb', background: 'color-mix(in srgb, #2563eb 10%, var(--surface))', marginBottom: 12 }}><strong>Dos fuentes · conciliación pendiente.</strong> El solapamiento no está acreditado. Se conserva el total del informe, sin sumar otra vez las fuentes observadas. Las cifras incompletas no acreditan beneficio definitivo ni cierre fiscal. Material pendiente no es coste real cero.</div> : null;
}
const ledgerBridgeFields = [
  { field: 'ledgerBasisIncome', label: 'Libro de emisiones · universo único de ingreso' },
  { field: 'displayedBlocksIncome', label: 'Cinco bloques + residual · suma del ingreso' },
  { field: 'additiveIncomeDifference', label: 'Diferencia de suma · debe ser cero' },
  { field: 'analyticalReferenceIncome', label: 'Contraste analítico · no se suma' },
  { field: 'ledgerToAnalyticalDifference', label: 'Diferencia emisión frente al contraste analítico' },
] as const;
function SourceBridge({ report, period }: { report: BusinessBlocksReport; period: string }) {
  const selected = selectedBusinessPeriod(report, period);
  if (!prudentPeriod(selected)) return null;
  return <div className="panel" aria-label="Base del consolidado publicable"><h2>Base del consolidado · ESTIMADO/provisional</h2><p className="help">Los cinco bloques y el residual suman el ingreso del libro de emisiones una vez. El contraste analítico no se añade ni resta del total. Los costes desconocidos no se estiman como cero: el ingreso con coste pendiente queda fuera del margen, no del ingreso total. El porcentaje antes y después de personal usa sólo la base de ingreso incluida en margen.</p><div className="tablewrap"><table aria-label="Base única de emisiones y contraste"><thead><tr><th>Base / cobertura</th><th className="n">Mes · {monthLabel(period)}</th><th className="n">Acumulado hasta {monthLabel(report.ytd?.closedThrough ?? period)}</th></tr></thead><tbody>{ledgerBridgeFields.map(({ field, label }) => <tr key={field}><th scope="row">{label}</th>{[selected, report.ytd].map((entry, index) => <td className="n" key={index}>{finite(entry?.reconciliation?.[field]) === null ? 'pendiente' : eur(entry!.reconciliation![field], 2)}</td>)}</tr>)}</tbody></table></div></div>;
}
function Coverage({ report, prudent = false }: { report: BusinessBlocksReport; prudent?: boolean }) {
  return <div className="panel" aria-label="Cobertura de fuentes de los bloques"><h2>Fuente y cobertura</h2><p className="help">Sólo metadatos agregados declarados por la fuente. La cobertura no acredita un libro completo ni cierre fiscal. No se envían ni exportan documentos individuales.</p>
    <dl className="small">{businessSourceEntries(report).map(([label, value], index) => <div key={`${label}-${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <Notes value={report.notes} prudent={prudent} />
    <details className="small"><summary>Detalle de fuente agregada</summary><dl><dt>Motor</dt><dd>{text(report.engine) || 'pendiente'}</dd><dt>Periodo de fuente</dt><dd>{text(report.period) || 'pendiente'}</dd></dl></details>
  </div>;
}
export type BusinessWorkbookSheet = { name: string; rows: (string | number)[][]; moneyColumns?: number[]; percentColumns?: number[] };
const excelText = (value: unknown) => cleanExcelText(text(value));
const excelNumber = (value: unknown) => finite(value) ?? 'pendiente';
/** Tres hojas cerradas de agregados, sin filas documentales, referencias privadas o fórmulas. */
export function businessBlocksWorkbookData(report: BusinessBlocksReport, period: string): BusinessWorkbookSheet[] {
  const prudent = prudentPeriod(selectedBusinessPeriod(report, period));
  const headers = ['Periodo', 'Bloque', ...metricColumns.map(column => column.label), 'Estado', 'Notas', 'Base analítica · partición provisional', 'Libro observado · evidencia de reemplazo', 'Estado / etiqueta de coste', 'Base de ingreso usada en margen', 'Ingreso excluido del margen: coste pendiente', 'Bloques excluidos del margen · ingreso', 'Personal agregado estimado', 'Base del porcentaje de margen', 'Peso dentro del bloque %'];
  const exclusionsText = (metric?: BusinessBlockMetric | null) => marginExclusions(metric).map(block => `${block.label} · ${MARGIN_EXCLUSION_LABEL} · ingreso: ${block.income === null ? 'pendiente' : eur(block.income, 2)}`).join('\n');
  function rowsFor(entry: BusinessBlockPeriod | null | undefined, month: string, blank = false) {
    const metrics = [...BUSINESS_BLOCKS.flatMap(block => [{ label: block.label, metric: metricFor(entry, block.id) }, ...(block.id === 'instalaciones_proyectos' ? installationSubgroupRows(metricFor(entry, block.id)) : [])]), { label: 'Sin clasificar', metric: entry?.unclassified }, { label: 'Total informe · incluye residual', metric: entry?.total }];
    return metrics.map(({ label, metric }) => [excelText(month), excelText(label), ...metricColumns.map(column => blank ? '' : businessMetricValue(metric, column.field) === null ? 'pendiente' : column.field === 'marginPct' || column.field === 'weightPct' ? businessMetricValue(metric, column.field)! / 100 : businessMetricValue(metric, column.field)!), blank ? '' : excelText(businessMetricStatus(metric, prudentPeriod(entry))), blank ? '' : excelText(publicNotes(metric?.notes, prudentPeriod(entry)).join(' · ')), blank ? '' : excelNumber(metric?.analyticalIncome), blank ? '' : excelNumber(metric?.observedIncome), blank ? '' : excelText(businessCostLabel(metric)), blank ? '' : excelNumber(metric?.marginIncome), blank ? '' : excelNumber(metric?.excludedMarginIncome), blank ? '' : excelText(exclusionsText(metric)), blank ? '' : metric?.personalEstimated === true ? 'ESTIMADO' : metric?.personalEstimated === false ? 'No estimado según informe' : 'pendiente', blank ? '' : prudentPeriod(entry) ? 'Base de ingreso usada en margen, no ingreso total' : 'Según informe', blank ? '' : finite(metric?.weightInBlockPct) === null ? '' : metric!.weightInBlockPct! / 100]);
  }
  const metadata: (string | number)[][] = [['Dato', 'Valor'], ['Periodo seleccionado', excelText(period)], ['Motor', excelText(report.engine) || 'pendiente'], ['Periodo de fuente', excelText(report.period) || 'pendiente'], ...businessSourceEntries(report).map(([label, value]) => [excelText(label), typeof value === 'number' ? value : excelText(value)]), ...publicNotes(report.notes, prudent).map(note => ['Nota de informe', excelText(note)]), ['Criterio', 'Sin clasificar es residual; las estimaciones son incompletas, no reales. Ausencias no son cero. Sólo agregados; sin documentos ni datos individuales de personas.']];
  for (const [label, entry] of [['Mes', selectedBusinessPeriod(report, period)], ['Acumulado', report.ytd]] as const) if (entry?.periodState) {
    const state = entry.periodState;
    metadata.push([`${label} · Estado público de periodo`, excelText(state.state)], [`${label} · Corte`, excelText(state.asOf)], [`${label} · Código de motivo`, excelText(state.reasonCode)], [`${label} · Motivo`, excelText(state.reason)], [`${label} · Evidencia`, excelText(state.evidence)]);
  }
  if (report.ytd?.closedThrough) metadata.push(['Acumulado hasta', excelText(report.ytd.closedThrough)]);
  if (report.ytd?.excludedOpenMonths?.length) metadata.push(['Meses abiertos excluidos', excelText(report.ytd.excludedOpenMonths.join(', '))]);
  for (const [label, entry] of [['Mes', selectedBusinessPeriod(report, period)], ['Acumulado', report.ytd]] as const) if (prudentPeriod(entry)) {
    metadata.push([`${label} · Base de ingreso usada en margen`, excelNumber(entry?.total?.marginIncome)], [`${label} · Ingreso ${MARGIN_EXCLUSION_LABEL}`, excelNumber(entry?.total?.excludedMarginIncome)], [`${label} · Bloques excluidos del margen · ingreso`, excelText(exclusionsText(entry?.total))], [`${label} · Base del porcentaje de margen`, 'Base de ingreso usada en margen, no ingreso total']);
    if (entry?.total?.personalEstimated === true || list(entry?.blocks).some(metric => metric.personalEstimated === true)) metadata.push([`${label} · Personal agregado ESTIMADO`, PERSONAL_ESTIMATE_NOTE]);
    for (const { field, label: fieldLabel } of ledgerBridgeFields) metadata.push([`${label} · ${fieldLabel}`, excelNumber(entry?.reconciliation?.[field])]);
  }
  if ([selectedBusinessPeriod(report, period), report.ytd].some(entry => installationSubgroupRows(metricFor(entry, 'instalaciones_proyectos')).length > 0)) metadata.push(['Subgrupos de instalaciones', 'Las dos filas de subgrupo desglosan Instalaciones y proyectos: no se suman de nuevo. Peso % sobre el ingreso total del periodo. Coste/margen pendiente nunca equivale a cero.']);
  if (prudent) metadata.push(['Universo único', `ESTIMADO/provisional: emisiones una vez; contraste analítico no sumable. ${PRUDENT_MARGIN_NOTE}`]);
  else if (businessReconciliationPending(report)) metadata.push(['Dos fuentes', 'ESTIMADO/provisional: conserva total del informe, sin segunda suma de fuentes ni cierre fiscal.']);
  return [
    { name: 'Mensual', rows: [headers, ...businessEvolution(report, period).flatMap(({ month, entry }) => rowsFor(entry, month, !entry))], moneyColumns: [2, 4, 5, 6, 7, 9, 10, 13, 14, 16, 17], percentColumns: [3, 8, 21] },
    { name: 'Acumulado', rows: [headers, ...rowsFor(report.ytd, `enero–${report.ytd?.closedThrough ?? period}`)], moneyColumns: [2, 4, 5, 6, 7, 9, 10, 13, 14, 16, 17], percentColumns: [3, 8, 21] },
    { name: 'Fuente y cobertura', rows: metadata },
  ];
}
export async function createBusinessBlocksWorkbook(report: BusinessBlocksReport, period: string) {
  const XLSX = await import('xlsx'); const book = XLSX.utils.book_new();
  for (const specification of businessBlocksWorkbookData(report, period)) {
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
/** Descarga local diferida al clic, sin endpoint ni envío de datos. */
export async function exportBusinessBlocks(report: BusinessBlocksReport, period: string) {
  const [XLSX, book] = await Promise.all([import('xlsx'), createBusinessBlocksWorkbook(report, period)]);
  const safePeriod = /^2026-(0[1-9]|1[0-2])$/.test(period) ? period : 'periodo';
  XLSX.writeFile(book, `rentabilidad-cinco-bloques-${safePeriod}.xlsx`);
}
export default function BloquesNegocio({ report, period }: { report: BusinessBlocksReport; period: string }) {
  const [evolutionField, setEvolutionField] = useState<keyof BusinessBlockMetric>('margin');
  const [exporting, setExporting] = useState(false), [error, setError] = useState('');
  const selected = selectedBusinessPeriod(report, period), prudent = prudentPeriod(selected);
  async function download() { setExporting(true); setError(''); try { await exportBusinessBlocks(report, period); } catch { setError('No se pudo generar el Excel. No se ha enviado ni modificado ningún dato.'); } finally { setExporting(false); } }
  const evolution = businessEvolution(report, period);
  const evolutionRows = [...BUSINESS_BLOCKS.flatMap(item => [
    { id: item.id, label: item.label, metric: (entry: BusinessBlockPeriod) => metricFor(entry, item.id) },
    ...(item.id === 'instalaciones_proyectos' ? INSTALLATION_SUBGROUPS.map(subgroup => ({ id: subgroup.id, label: subgroup.label, metric: (entry: BusinessBlockPeriod) => list(metricFor(entry, 'instalaciones_proyectos')?.installationSubgroups).find(metric => metric.id === subgroup.id) ?? null })) : []),
  ]), { id: 'unclassified', label: 'Sin clasificar · residual', metric: (entry: BusinessBlockPeriod) => entry.unclassified }, { id: '', label: 'Total informe · incluye residual', metric: (entry: BusinessBlockPeriod) => entry.total }];
  return <section className="view" aria-label="Resumen de cinco bloques de negocio">
    <div className="panel">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><div><h2>Cinco bloques de negocio · {monthLabel(period)}</h2><p className="help">El mes se selecciona en la cabecera. Importes agregados del informe, sin reconstruir márgenes ni sustituir datos ausentes por cero.</p></div><button className="btn small" type="button" disabled={exporting} onClick={() => void download()}>{exporting ? 'Preparando Excel…' : 'Exportar cinco bloques a Excel'}</button></div>
      {error && <div role="alert"><Note tone="bad">{error}</Note></div>}
      <span className="pill mod">Provisional · incluye estimaciones</span>
      {!selected && <Note>Sin datos para el mes seleccionado. Se mantiene pendiente; no se usan cifras de otro mes.</Note>}
      {selected?.periodState?.state === 'ABIERTO' && <p role="status"><strong>Mes ABIERTO</strong> · {selected.periodState.reason} · corte {selected.periodState.asOf} · Costes observados informativos; margen y resultado pendientes, no pérdida cerrada.</p>}
      <MetricTable period={selected} label={`Cinco bloques · mes ${period}`} />
    </div>
    <div className="panel"><h2>Acumulado · enero–{monthLabel(report.ytd?.closedThrough ?? period)}</h2><p className="help">Acumulado facilitado por el mismo informe hasta el corte indicado; los meses abiertos se excluyen de ingreso, coste y personal. No se recalcula ni se suman de nuevo los subgrupos.</p><MetricTable period={report.ytd} label={`Cinco bloques · acumulado ${report.ytd?.closedThrough ?? period}`} /></div>
    <details className="fold"><summary>Detalles · criterios y fuentes agregadas</summary><div className="foldbody">
      {selected?.periodState && selected.periodState.state !== 'ABIERTO' && <p role="status"><strong>{selected.periodState.state}</strong> · {selected.periodState.reason} · corte {selected.periodState.asOf}</p>}
      {report.ytd?.periodState && <p role="status"><strong>{report.ytd.periodState.state}</strong> · {report.ytd.periodState.reason} · corte {report.ytd.periodState.asOf}</p>}
      <Note>Coste o margen desconocido: <b>pendiente</b>, nunca cero ni margen del 100 %. Costes conocidos y estimados se muestran separados; las estimaciones siguen <b>incompletas, no reales</b>. Personal sólo agregado, separado del coste; el resultado después de personal procede del informe.</Note>
      <SourceBridgeNotice report={report} selected={selected} />
      <p className="small muted">MAYORISTA: misma selección que Facturación, sin clasificar por nombres. Coste ESTIMADO del 92% de la base (margen 8%) hasta coste manual o documental acreditado. Ingreso y coste se incluyen una sola vez. Pesos y resultado después de personal son provisionales; conciliación fiscal pendiente.</p>
      <details className="small" style={{ marginBottom: 12 }}><summary>Qué incluye cada bloque</summary><ul>{BUSINESS_BLOCKS.map(item => <li key={item.id}><b>{item.label}:</b> {item.help}</li>)}</ul></details>
      <p className="small muted">El Excel contiene únicamente Mensual, Acumulado y Fuente y cobertura; sin hoja Documentos ni enlaces a fuentes privadas.</p>
      <Coverage report={report} prudent={prudent} />
      <SourceBridge report={report} period={period} />
    </div></details>
    <details className="fold" aria-label="Evolución de los bloques 2026"><summary>Detalles · evolución mensual</summary><div className="foldbody">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><h2>Evolución 2026 · doce meses</h2><select className="f" aria-label="Métrica de evolución" value={evolutionField} onChange={event => setEvolutionField(event.target.value as keyof BusinessBlockMetric)}>{metricColumns.map(column => <option key={column.field} value={column.field}>{column.label}</option>)}</select></div>
      <p className="help">{metricColumns.find(column => column.field === evolutionField)?.label} por bloque y subgrupo. Meses futuros o ausentes en blanco, no cero; el coste desconocido mantiene el margen pendiente. Los subgrupos ya están incluidos en su bloque, no son sumandos adicionales.</p>
      <div className="tablewrap"><table aria-label="Evolución mensual 2026 por bloque"><thead><tr><th>Bloque</th>{evolution.map(({ month }) => <th className="n" key={month}>{monthLabel(month)}{selectedBusinessPeriod(report, month)?.periodState?.state === 'ABIERTO' ? ' · ABIERTO' : ''}</th>)}</tr></thead><tbody>{evolutionRows.map(item => <tr key={item.id} className={item.id === '' ? 'tot' : undefined}><th scope="row">{item.label}</th>{evolution.map(({ month, entry, future }) => <td key={month} data-month={month} className="n" aria-label={!entry ? `${month}: ${future ? 'futuro, sin datos' : 'sin datos'}` : undefined}>{entry ? <MetricCell metric={item.metric(entry)} field={evolutionField} /> : ''}</td>)}</tr>)}</tbody></table></div>
    </div></details>
  </section>;
}
