import type { ReactNode } from 'react';
import { eur } from '@/components/io-ui/kit';
import { numeric, type Mode, type Row } from './view-model';
import { contractPresentation, costProvider, costSources, type RedCostBasis } from './contract-selection';
import { PROPORTIONAL_COST_LABEL } from './product-cost-attribution';
import { summaryMoney } from './summary-format';
import { ReconciliationSourceNote, reconciliationCents } from './ReconciliationDetails';
import BilledIncomeNote from './BilledIncomeNote';
import './contract-table.css';

export type ContractSort = { k: string; dir: 'asc' | 'desc' };
export const clientMoney = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : summaryMoney(value);
export const contractMoney = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : summaryMoney(value, 2);
/** Presentation only: an unresolved zero with no known cost is not an accredited zero. */
export const displayedContractCost = (cost: number | null, contracts: Row[], mode: Mode) => mode === 'real' && contracts.length
  && cost === 0 && contracts.some(k => contractPresentation(k, mode).displayedCost === null) ? null : cost;
export const contractPercentTone = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? 'na' : value < 0 ? 'bad' : value <= 25 ? 'low' : 'good';
export function ContractPercent({ value }: { value: number | null | undefined }) {
  const valid = value != null && Number.isFinite(value);
  return <span className={`m ${contractPercentTone(value)}`}>{valid ? `${value.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace(/^-/, '−')} %` : '—'}</span>;
}
export function ContractCost({ value, basis = null, client = false }: { value: number | null; basis?: RedCostBasis | null; client?: boolean }) {
  return basis === 'NO_MATRIX' ? <span className="contract-no-matrix">sin matriz</span> : <><span className="contract-money">{client ? clientMoney(value) : contractMoney(value)}</span>{basis === 'PENDING' && <span className="contract-pending">coste pendiente</span>}</>;
}
export function ContractRedCostNote({ note }: { note: string | null }) {
  return note ? <span className="contract-red-cost-note">{note}</span> : null;
}
export function ContractIncomeNote({ noIncome }: { noIncome: boolean }) {
  return noIncome ? <span className="contract-pending">sin ingreso en el mes</span> : null;
}
export function PartialMarginNote({ missingMatrix, pendingCosts = 0, incomePending = 0 }: { missingMatrix: number; pendingCosts?: number; incomePending?: number }) {
  return <>{missingMatrix > 0 && <span className="contract-pending">parcial: {missingMatrix} contratos sin matriz</span>}{pendingCosts > 0 && <span className="contract-pending">parcial: {pendingCosts} contratos con coste pendiente</span>}{incomePending > 0 && <span className="contract-pending">parcial: {incomePending} contratos con ingreso pendiente · ingreso conocido, no total definitivo</span>}</>;
}

/** Only sorts existing canonical metrics. Missing metrics remain last in either direction. */
export function sortContractRows<T>(rows: readonly T[], sort: ContractSort, value: (row: T) => number | string | null | undefined): T[] {
  return rows.slice().sort((a, b) => {
    const av = value(a), bv = value(b);
    const missing = (v: typeof av) => v == null || typeof v === 'number' && !Number.isFinite(v);
    if (missing(av)) return missing(bv) ? 0 : 1;
    if (missing(bv)) return -1;
    const comparison = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'es');
    return sort.dir === 'asc' ? comparison : -comparison;
  });
}
export function sortedContracts<T>(rows: readonly T[], mode: Mode, sort: ContractSort, contract: (row: T) => Row, hideMargin: (row: Row) => boolean = () => false): T[] {
  return sortContractRows(rows, sort, row => {
    const k = contract(row), t = contractPresentation(k, mode);
    if (sort.k === 'name') return String(k.contractCode ?? '');
    if (sort.k === 'm' || sort.k === 'mp') return hideMargin(k) ? null : sort.k === 'm' ? t.margin : t.marginPct;
    return sort.k === 'c' ? t.displayedCost : t.income;
  });
}
export function ContractSortHeader({ sort, field, children, onSort, numeric: n = false, disabled = false }: { sort: ContractSort; field: string; children: ReactNode; onSort: (field: string) => void; numeric?: boolean; disabled?: boolean }) {
  const active = !disabled && sort.k === field;
  return <th scope="col" className={n ? 'n' : undefined} aria-sort={active ? sort.dir === 'asc' ? 'ascending' : 'descending' : 'none'}>
    <button type="button" className="contract-sort" disabled={disabled} onClick={() => onSort(field)} aria-label={`Ordenar clientes y contratos por ${children}`}>{children}{active && <span aria-hidden="true">{sort.dir === 'asc' ? ' ▴' : ' ▾'}</span>}</button>
  </th>;
}
export function ContractColumns() {
  return <colgroup><col className="contract-col-name" /><col className="contract-col-tariff" /><col className="contract-col-mb" /><col className="contract-col-money" /><col className="contract-col-money" /><col className="contract-col-money" /><col className="contract-col-percent" /></colgroup>;
}
export function ContractTable({ label, children }: { label: string; children: ReactNode }) {
  return <div className="tablewrap contract-table-wrap"><table className="contract-table" aria-label={label}><ContractColumns />{children}</table></div>;
}

export function ContractSourceList({ contract, provider = '' }: { contract: Row; provider?: string }) {
  const sources = costSources(contract, provider);
  return sources.length ? <ul className="clean small contract-source-list">{sources.map((s, i) => <li key={`${s.source ?? 'legacy'}-${i}`}>
    <b>{s.component ? String(s.component) : costProvider(s)}</b>{s.component && costProvider(s) !== s.component ? ` · ${costProvider(s)}` : ''}: {typeof s.amountCents === 'string' ? reconciliationCents(s.amountCents) : eur(numeric(s.amount), 2)} · {String(s.status ?? 'estado pendiente')}
    {s.method && <div className="muted">{String(s.method)}{s.method === 'peso en ingreso del producto' ? ` · ${PROPORTIONAL_COST_LABEL}` : s.method === 'Mb contratados' ? ' · coste repartido por Mb, no coste individual documentado' : String(s.method).startsWith('red componentes ') ? ' · reparto analítico del componente, no coste individual documentado' : ''}</div>}
    <div className="muted">{String(s.description ?? s.source ?? 'Fuente legacy sin localizador')}</div>
    {s.source && s.description && <div className="muted">Fuente: <code>{String(s.source)}</code></div>}
    <ReconciliationSourceNote row={s} contractCode={String(contract.contractCode ?? '')} />
  </li>)}</ul> : <span className="small muted">Sin fuentes de coste disponibles</span>;
}
const COMPONENTS = [{ code: 'TEMPLUS', short: 'T', name: 'Templus' }, { code: 'XOC', short: 'X', name: 'XOC' }, { code: 'COGENT', short: 'C', name: 'Cogent' }, { code: 'RIPE', short: 'R', name: 'RIPE' }];
export function ContractInfo({ label, children, contracts = [], provider = '', real = false }: { label: string; children?: ReactNode; contracts?: Row[]; provider?: string; real?: boolean }) {
  const sources = real ? contracts.flatMap(k => costSources(k, provider)) : [];
  const components = COMPONENTS.filter(c => sources.some(s => s.component === c.code));
  return <details className="contract-info"><summary aria-label={label} title={label}><span aria-hidden="true">i</span>{components.length > 0 && <span className="contract-components" aria-label="Componentes de coste">{components.map(c => <abbr key={c.code} title={`${c.short} · ${c.name}`}>{c.short}</abbr>)}</span>}</summary><div className="contract-info-body">{children}{real && contracts.map((k, i) => <div key={i}>{contracts.length > 1 && <div>Contrato: <code>{String(k.contractCode ?? 'sin nº')}</code></div>}<ContractSourceList contract={k} provider={provider} /></div>)}</div></details>;
}
export function ContractIdentity({ contract: k, real, provider = '', children }: { contract: Row; real: boolean; provider?: string; children?: ReactNode }) {
  const code = String(k.contractCode ?? 'sin nº');
  return <><span>{/^AUTO/i.test(code) ? 'Contrato' : `Nº ${code}`}</span>{k.redCensusPending === true && <span className="contract-pending">por verificar en ISP</span>}<ContractInfo label={`Información del contrato ${code}`} contracts={[k]} real={real} provider={provider}>
    <div>Código: <code>{code}</code></div><div>Producto: {String(k.product ?? 'sin dato')}</div><div>Proveedor contrato: {String(k.provider ?? 'sin dato')}</div>
    {real && k.classificationAdjustment && <div>Ajuste analítico: {String(k.classificationAdjustment.sourceProduct)} → {String(k.classificationAdjustment.targetProduct)}. Fuentes originales conservadas.</div>}
    {real && k.classificationCostBasis?.status === 'PENDING_DOCUMENTARY_PROVIDER_MATCH' && <div>Coste del proveedor de destino pendiente de vínculo documental. El coste conocido conserva su proveedor original.</div>}
    {k.redCensusNoIncome === true && <div>sin ingreso en el mes</div>}
    {k.redCensusDecision && <div>Decisión de censo: {String(k.redCensusDecision)}</div>}
    <div>Cuota mensual: {eur(k.contractedIncomePending ? null : numeric(k.rawContractedIncome ?? k.contractedIncome), 2)}</div>{children}
  </ContractInfo>{real && (k.accountLabel === 'a cuenta' || k.accountLabel === 'familia') && <span className="contract-pending">{k.accountLabel} · sin cobro declarado</span>}{real && <><ReconciliationSourceNote row={k} contractCode={code} /><BilledIncomeNote row={k} /></>}</>;
}
export function ProvisionalCost({ estimated }: { estimated: boolean }) {
  return estimated ? <span className="contract-provisional" title="Incluye coste estimado; no acredita cierre">Provisional</span> : null;
}
