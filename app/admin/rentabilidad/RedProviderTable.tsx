'use client';
import { Fragment, useId, useMemo, useState } from 'react';
import { ContractPercent, contractMoney } from './ContractTable';
import { buildRedProviderTable, type RedProviderCode, type RedProviderInput, type RedProviderRow } from './red-provider-table';

const money = (value: number | null) => <span className="contract-money">{contractMoney(value)}</span>;
function State({ row }: { row: RedProviderRow }) {
  return <><span className={`pill ${row.state === 'PUBLICADO' && !row.estimated ? 'ok' : 'mod'}`}>
    {row.state === 'SIN_DATOS' ? 'Sin datos / no aplicable' : row.state === 'PENDIENTE' ? 'Pendiente · cobertura incompleta' : 'Publicado'}
  </span>{row.estimated && <div className="small muted">Incluye ESTIMADO · provisional</div>}</>;
}
/** Read-only published DTOs. No requests, allocation, canonical changes or personnel. */
export default function RedProviderTable(props: RedProviderInput) {
  const model = useMemo(() => buildRedProviderTable(props), [props.report, props.reports, props.model, props.mode]);
  const [open, setOpen] = useState<RedProviderCode | null>(null);
  const id = useId();
  const toggle = (code: RedProviderCode) => setOpen(current => current === code ? null : code);
  return <section className="panel" aria-label="Red propia por proveedor" data-red-providers={model.annual ? 'annual' : 'monthly'}>
    <h2>Red propia · proveedores{model.annual ? ` · Año ${model.period}` : ''}</h2>
    <p className="help" role="note"><strong>No sumar filas.</strong> Un contrato que usa XOC y Cogent aparece en ambas filas; su ingreso y su coste total se repiten.
      {model.duplicateXocCogent > 0 && <> {model.duplicateXocCogent} contratos únicos figuran en XOC y Cogent.</>}
      {' '}El margen € es ingreso menos coste total de Red propia del contrato, con todos sus componentes. El margen % usa ese ingreso, nunca el coste del proveedor como base.</p>
    <p className="small muted">«Usa» procede de la matriz/flags publicados o de asignaciones de componentes, incluso con importe cero o pendiente.
      {' '}El coste del componente ya está dentro del coste total; no se suma de nuevo. Sin importe: — / pendiente, no cero.
      {model.annual && <> Importes sumados desde cada mes publicado; contratos y clientes únicos por proveedor, sin dividirlos entre meses. Tarifa y cuota conservan su mes; no hay cuota anual inferida.</>}
    </p>
    {model.unknownUsageContracts > 0 && <p className="small" role="note">{model.unknownUsageContracts} contratos tienen cobertura de uso incompleta. El censo incluye sólo usos acreditados; las ausencias no se interpretan como «no usa».</p>}
    <div className="tablewrap contract-table-wrap"><table aria-label="Proveedores de Red propia"><thead><tr>
      <th scope="col">Proveedor · usa</th><th scope="col" className="n">Contratos únicos</th><th scope="col" className="n">Clientes únicos</th>
      <th scope="col" className="n">Ingreso contratos</th><th scope="col" className="n">Coste total Red propia contratos</th>
      <th scope="col" className="n">Coste sólo componente proveedor</th><th scope="col" className="n">Margen €</th><th scope="col" className="n">Margen %</th><th scope="col">Estado</th>
    </tr></thead><tbody>{model.rows.map(row => {
      const expanded = open === row.code, detailId = `${id}-${row.code}`;
      return <Fragment key={row.code}><tr onClick={() => toggle(row.code)} style={{ cursor: 'pointer' }}>
        <th scope="row"><button type="button" className="link" aria-label={`Ver contratos que usan ${row.name}`} aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
          onClick={event => { event.stopPropagation(); toggle(row.code); }}>{expanded ? '▾' : '▸'} {row.name}</button></th>
        <td className="n">{row.contractCount ?? '—'}</td><td className="n">{row.clientCount ?? '—'}</td>
        <td className="n">{money(row.income)}</td><td className="n">{money(row.totalCost)}</td><td className="n">{money(row.componentCost)}</td>
        <td className="n">{money(row.margin)}</td><td className="n"><ContractPercent value={row.marginPct} /></td><td><State row={row} /></td>
      </tr>{expanded && <tr className="sub"><td colSpan={9}><div id={detailId}>
        <h3>{row.name} · contratos que lo usan</h3><p className="small">Ordenados por margen % ascendente; porcentajes sin dato al final. Ingreso cero: porcentaje —. Costes puente o sin contrato quedan fuera de estas cifras.</p>
        {row.contracts.length ? <div className="tablewrap" style={{ maxHeight: 360, overflowY: 'auto' }} tabIndex={0} role="region" aria-label={`Lista desplazable de contratos de ${row.name}`}><table aria-label={`Contratos que usan ${row.name}`}><thead><tr>
          <th scope="col">Contrato</th><th scope="col">Cliente</th><th scope="col">Tarifa / mes</th><th scope="col" className="n">Cuota mensual publicada</th>
          <th scope="col" className="n">Ingreso</th><th scope="col" className="n">Coste total Red propia</th><th scope="col" className="n">Coste componente {row.name}</th>
          <th scope="col" className="n">Margen €</th><th scope="col" className="n" aria-sort="ascending">Margen %</th><th scope="col">Estado</th>
        </tr></thead><tbody>{row.contracts.map(k => <tr key={k.key}>
          <th scope="row">{k.contractCode}</th><td>{k.clientName}<div className="small muted">{k.clientCode}</div></td>
          <td>{k.terms.map(t => <div key={t.month}>{model.annual && <span className="small muted">{t.month} · </span>}{t.tariff ?? '—'}</div>)}</td>
          <td className="n">{k.terms.map(t => <div key={t.month}>{model.annual && <span className="small muted">{t.month} · </span>}{money(t.quota)}</div>)}</td>
          <td className="n">{money(k.income)}</td><td className="n">{money(k.totalCost)}</td><td className="n">{money(k.componentCost)}</td>
          <td className="n">{money(k.margin)}</td><td className="n"><ContractPercent value={k.marginPct} /></td>
          <td>{k.pending ? 'Pendiente · cobertura incompleta' : 'Publicado'}{k.estimated && <div className="small muted">Incluye ESTIMADO</div>}{k.income === 0 && <div className="small muted">Sin ingreso en el período</div>}</td>
        </tr>)}</tbody></table></div> : <p className="small">Sin evidencia pública de contratos que usan {row.name}. No se inventa un componente ni un coste cero.</p>}
      </div></td></tr>}</Fragment>;
    })}</tbody></table></div>
    {model.residuals.length > 0 && <details className="fold"><summary>Costes puente / sin contrato · fuera de las cifras por proveedor</summary><div className="foldbody">
      <p className="small">Saldo de fuentes de Red propia menos asignaciones publicadas en todos los productos, incluidos puentes a otros productos. No se reparte ni se añade a contratos. Sin referencia o importe acreditado: pendiente.</p>
      <div className="tablewrap"><table aria-label="Costes de Red propia fuera de contratos"><thead><tr><th scope="col">Mes</th><th scope="col">Proveedor</th><th scope="col" className="n">Saldo sin contrato</th><th scope="col">Estado</th></tr></thead><tbody>{model.residuals.map(r => <tr key={r.key}>
        <th scope="row">{r.month}</th><td>{r.provider}</td><td className="n">{money(r.amount)}</td><td>{r.amount === null ? 'Pendiente · no cero' : r.status}</td>
      </tr>)}</tbody></table></div>
    </div></details>}
  </section>;
}
