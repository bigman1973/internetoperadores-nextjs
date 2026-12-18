'use client';
import { useEffect, useRef, useState } from 'react';
import { Note, eur } from '@/components/io-ui/kit';
import DraxtonFinancialCostPanel from './DraxtonFinancialCostPanel';
import PlazasPendientes from '@/app/admin/clientes/ggcc/draxton/PlazasPendientes';
import type { DraxtonPlazasDTO } from '@/lib/rentabilidad/draxton-plazas';
import { committeeState, committeeStateLabel, committeeBasisLabel, technicalBasis, technicalGaps, committeeGap, DRAXTON_SCOPE_TEXT, commissionIdentityLabel, commissionCoverageLabel, commissionHasInvoice, draxtonBillingNotice, type CommitteeMetric, type DraxtonProjects, type DraxtonBillingSource } from './committee-presentation';

type CommissionDTO = { declaration: { companyProvider: 'EmpresaConsultora'; declaredIdentity: 'JosepVerdura'; declaredAt: '2026-12-02'; actor: 'Víctor'; relation: 'DECLARED_BY_VICTOR' } | null; month: string; aggregates: { commissionContratada: number | null; actual: number | null; coverage: string; additionalCost: number }; rows: { contractCode: string | null; companyProvider: string; providerIdentity: string; commissionContratada: number | null; actual: number | null; coverage: string; additionalCost: number }[]; availability: { josepIdentityRelation: string }; };
const euroCents = (n: number | null | undefined) => n == null ? 'Pendiente de fuente' : eur(n / 100);
const money = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? 'Pendiente' : eur(n, 2);
const percent = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? 'Pendiente' : `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;
function monthlyValue(metric: CommitteeMetric, field: 'cost' | 'margin' | 'marginPct', fallback: 'knownCost' | 'provisionalMargin' | 'provisionalMarginPct', billingPending: boolean) {
  if (billingPending && field !== 'cost') return 'Pendiente · mes abierto';
  const value = metric[field], partial = metric[fallback], format = field === 'marginPct' ? percent : money;
  return value != null ? format(value) : partial != null ? <>{format(partial)}<div className="small muted">Provisional · sobre costes conocidos</div></> : 'Pendiente';
}

export default function DraxtonGrupo({ month, consolidated, groupMetric, projects, billingSource }: { month: string; consolidated?: CommitteeMetric | null; groupMetric?: CommitteeMetric | null; projects?: DraxtonProjects | null; billingSource?: DraxtonBillingSource | null }) {
  const [plan, setPlan] = useState<DraxtonPlazasDTO | null>(null);
  const [commission, setCommission] = useState<CommissionDTO | null>(null);
  const [full, setFull] = useState(false), [error, setError] = useState(''), [denied, setDenied] = useState(false);
  const [revision, setRevision] = useState(0); const sequence = useRef(0);
  useEffect(() => { const refresh = () => setRevision(n => n + 1); window.addEventListener('draxton-plazas-updated', refresh); return () => window.removeEventListener('draxton-plazas-updated', refresh); }, []);
  useEffect(() => {
    const controller = new AbortController(), seq = ++sequence.current;
    setPlan(null); setCommission(null); setError(''); setDenied(false);
    async function load() {
      try {
        const responses = await Promise.all(['plazas', 'draxton-comision'].map(path => fetch(`/api/admin/rentabilidad/${path}?month=${encodeURIComponent(month)}`, { cache: 'no-store', signal: controller.signal })));
        if (controller.signal.aborted || seq !== sequence.current) return;
        if (responses.some(r => [401, 403, 404].includes(r.status))) { setDenied(true); return; }
        if (responses.some(r => !r.ok)) { setError('No se pudieron verificar las fuentes de Draxton. No se muestra un margen supuesto.'); return; }
        const [plazas, comision] = await Promise.all(responses.map(r => r.json()));
        if (controller.signal.aborted || seq !== sequence.current) return;
        setPlan(plazas); setCommission(comision);
      } catch { if (!controller.signal.aborted && seq === sequence.current) setError('No se pudieron consultar las fuentes. No se han guardado cambios.'); }
    }
    void load(); return () => controller.abort();
  }, [month, revision]);
  if (denied) return <Note>Esta configuración de Draxton sólo está disponible para superadmin en staging, fuera de «Actuar como».</Note>;
  const selected = plan ? (full ? plan.group.fullStaff : plan.group.current) : null;
  const billingPending = consolidated?.billingPending === true || groupMetric?.billingPending === true;
  const commercialCommission = groupMetric?.commercialCommission;
  const commissionAmountKnown = commercialCommission?.amount != null && Number.isFinite(commercialCommission.amount);
  const monthlyProjects = projects?.month === month ? projects : null;
  const billingNotice = draxtonBillingNotice(month, billingSource);
  return <section className="view" aria-label="Draxton grupo">
    <div className="panel">
      <h2>Draxton (grupo)</h2><p className="help">{DRAXTON_SCOPE_TEXT}</p>
      {billingPending && <Note><b>Mes abierto: falta facturación de Draxton.</b> El ingreso cargado y los costes conocidos son una carga parcial. El margen consolidado y el resultado después de personal permanecen pendientes, no son pérdidas del mes.</Note>}
      {groupMetric && <>
        <h3>Resultado mensual canónico · recurrente</h3>
        <p className="help">Facturado del mes y coste del grupo según el informe mensual. No es la proyección contractual; los proyectos se muestran aparte.</p>
        <div className="kpis" aria-label="Métricas mensuales Draxton">
          <div className="kpi"><div className="eyebrow">Facturado Draxton</div><div className="v">{money(groupMetric.income)}</div>{billingPending && <div className="s">Carga parcial</div>}</div>
          <div className="kpi"><div className="eyebrow">{billingPending ? 'Coste conocido Draxton' : 'Coste Draxton'}</div><div className="v">{billingPending ? money(groupMetric.knownCost ?? groupMetric.cost) : monthlyValue(groupMetric, 'cost', 'knownCost', false)}</div></div>
          <div className="kpi"><div className="eyebrow">Margen después de comisión comercial</div><div className="v">{monthlyValue(groupMetric, 'margin', 'provisionalMargin', billingPending)}</div><div className="s">Margen recurrente · antes de la bolsa de personal</div></div>
          <div className="kpi"><div className="eyebrow">Margen % recurrente</div><div className="v">{monthlyValue(groupMetric, 'marginPct', 'provisionalMarginPct', billingPending)}</div></div>
        </div>
        {billingNotice && <p className="small" role="note" aria-label="Fuente de facturación Draxton">{billingNotice}</p>}
        {billingNotice && <details className="small"><summary>Detalle técnico</summary><div>Mes de cabeceras: {billingSource!.month}</div><div>Base de periodo: <code>{billingSource!.periodBasis}</code></div><div>Detalle de líneas: <code>{billingSource!.detailStatus}</code></div><div>Libro general activado: No</div></details>}
        {commercialCommission?.includedOnce && commissionAmountKnown && commercialCommission.additionalCost === 0 && <p className="small muted" role="note">El coste de Draxton ya incluye {money(commercialCommission.amount)} de comisión comercial contratada, descontada una sola vez. Coste adicional: 0 €. Referencia estimada; sin factura vinculada.</p>}
        {commercialCommission && (!commercialCommission.includedOnce || !commissionAmountKnown) && <p className="small muted" role="note">Comisión comercial contratada: {money(commercialCommission.amount)}. {commercialCommission.includedOnce ? 'Incluida una sola vez según el informe; importe pendiente de fuente.' : 'Inclusión en el coste pendiente de acreditar.'} Referencia estimada; sin factura vinculada.</p>}
        {commercialCommission && <details className="small"><summary>Detalle técnico</summary><div>Estado de la comisión: <code>{commercialCommission.state}</code></div><div>Incluida una vez: {commercialCommission.includedOnce ? 'Sí' : 'No'}</div><div>Coste adicional de origen: {commercialCommission.additionalCost}</div></details>}
        <DraxtonFinancialCostPanel cost={groupMetric.draxtonFinancialCost} month={month} />
      </>}
      {consolidated && <div className="small" aria-label="Estado del consolidado en Draxton"><b>Estado del consolidado:</b> <span className={`pill ${committeeState(consolidated) === 'REAL' && !billingPending ? 'ok' : 'mod'}`}>{committeeStateLabel(consolidated)}</span><p className="muted">{committeeBasisLabel(consolidated)}</p>{technicalGaps(consolidated).length > 0 && <div><b>Falta por cubrir:</b><ul>{[...new Set(technicalGaps(consolidated).map(committeeGap))].map(gap => <li key={gap}>{gap}</li>)}</ul></div>}<details><summary>Detalle técnico</summary><div>Estado: <code>{consolidated.state ?? 'PENDIENTE'}</code></div><div>Fuente:</div><ul>{technicalBasis(consolidated).map((code, i) => <li key={i}><code>{code}</code></li>)}</ul><div>Brechas:</div><ul>{technicalGaps(consolidated).map((code, i) => <li key={i}><code>{code}</code></li>)}</ul></details></div>}
      {groupMetric && <p className="small" aria-label="Estado mensual Draxton"><b>Estado mensual Draxton:</b> {committeeStateLabel(groupMetric)} · Bolsa de personal: {groupMetric.personalPool == null ? 'Pendiente' : eur(groupMetric.personalPool, 2)}</p>}
    </div>
    {monthlyProjects && <div className="panel" aria-label="Proyectos Draxton separados">
      <h2>Proyectos</h2><p className="help">Proyectos de Draxton se muestran aparte y no entran en margen recurrente ni bolsa. No se integran en cuotas ni en el objetivo de margen recurrente.</p>
      <div className="kpis" aria-label="Métricas de proyectos Draxton">
        <div className="kpi"><div className="eyebrow">Ingreso de proyectos · base sin IVA</div><div className="v">{money(monthlyProjects.income)}</div></div>
        <div className="kpi"><div className="eyebrow">Coste de proyectos</div><div className="v">{money(monthlyProjects.cost)}</div></div>
        <div className="kpi"><div className="eyebrow">Margen de proyectos después de coste</div><div className="v">{money(monthlyProjects.margin)}</div></div>
        <div className="kpi"><div className="eyebrow">Margen % de proyectos</div><div className="v">{percent(monthlyProjects.marginPct)}</div></div>
      </div>
      <p className="small muted">{monthlyProjects.state === 'REAL' ? 'Real · fuentes de proyectos del mes' : 'Pendiente: falta completar la evidencia o el coste de proyectos.'} El coste de equipos sólo se muestra cuando viene acreditado en el informe; si falta, coste y margen permanecen pendientes, no son cero.</p>
      <div className="tablewrap"><table aria-label="Proyectos de Draxton"><thead><tr><th>Proyecto</th><th>Fecha</th><th className="n">Base sin IVA</th><th className="n">IVA</th><th className="n">Total factura</th><th className="n">Coste acreditado</th><th>Evidencia / estado</th></tr></thead><tbody>{monthlyProjects.rows.map((r, i) => <tr key={`${r.invoiceNumber}-${i}`}><td>{r.title}<div className="small muted">Factura {r.invoiceNumber}</div></td><td>{r.date}</td><td className="n">{money(r.base)}</td><td className="n">{money(r.vat)}</td><td className="n">{money(r.total)}</td><td className="n">{money(r.cost)}<div className="small muted">{r.costState === 'REAL' ? 'Coste real documentado' : 'Coste pendiente de acreditar'}</div></td><td style={{ whiteSpace: 'normal', minWidth: 200 }}><div className="small">{ /DECLARED_BY_VICTOR|declarad[ao].*V[ií]ctor|V[ií]ctor/i.test(r.classificationEvidence) ? 'Clasificación de proyecto declarada por Víctor.' : 'Clasificación de proyecto según el informe.'} {r.lineEvidenceStatus === 'PENDING' ? 'Líneas de factura pendientes de verificar; la clasificación no acredita su contenido. Vínculo al pedido pendiente de conciliación.' : 'Líneas de factura verificadas.'}</div><details className="small"><summary>Detalle técnico</summary><div>Factura: <code>{r.invoiceNumber}</code></div><div>Evidencia de clasificación: <code>{r.classificationEvidence}</code></div><div>Evidencia de líneas: <code>{r.lineEvidenceStatus}</code></div><div>Estado del coste: <code>{r.costState}</code></div><div>Fuente del coste: <code>{r.costSource ?? 'Pendiente de fuente'}</code></div></details></td></tr>)}</tbody></table></div>
      <details className="small"><summary>Detalle técnico</summary><div>Mes de proyectos: {monthlyProjects.month}</div><div>Estado: <code>{monthlyProjects.state}</code></div><div>Excluidos del recurrente: {monthlyProjects.excludedFromRecurring ? 'Sí' : 'No'}</div></details>
    </div>}
    <div className="panel"><div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><div><h2>Proyección del módulo de externalización</h2><p className="help">Ingreso contractual y proyección GGCC de externalización, separados del consolidado mensual que incluye Internet Draxton. No sustituye el ingreso canónico ni incorpora la bolsa de personal de clientes.</p></div><div className="seg" role="group" aria-label="Escenario Draxton"><button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Margen actual</button><button type="button" aria-pressed={full} onClick={() => setFull(true)}>Margen con plantilla completa</button></div></div>
      <p className="small muted">{full ? 'ESTIMADO: incorpora las plazas pendientes vigentes sin asignar empleados.' : 'Situación actual del módulo: ingreso contractual y proyección GGCC; no es el coste REAL documentado de Rentabilidad.'}</p>
      {error && <Note tone="bad">{error}</Note>}
      {!plan && !error && <p className="small muted" aria-live="polite">Consultando la fuente del mes…</p>}
      {selected && <div className="kpis" style={{ marginTop: 12 }}><div className="kpi"><div className="eyebrow">Ingreso contractual</div><div className="v">{euroCents(selected.incomeCents)}</div></div><div className="kpi"><div className="eyebrow">Coste {full ? 'con plazas · estimado' : 'del módulo · proyección'}</div><div className="v">{euroCents(selected.costCents)}</div></div><div className="kpi"><div className="eyebrow">Margen {full ? 'con plantilla completa' : 'actual del módulo'}</div><div className="v">{billingPending ? 'Pendiente · mes abierto' : euroCents(selected.marginCents)}</div></div><div className="kpi"><div className="eyebrow">Margen %</div><div className="v">{billingPending ? 'Pendiente · mes abierto' : percent(selected.marginPct)}</div></div></div>}
      {selected && <details className="small"><summary>Detalle técnico</summary><div>Fuente de la proyección: <code>{selected.sourceBasis}</code></div></details>}
      {plan && <p className="small muted" style={{ marginTop: 10 }}>Plazas pendientes: {euroCents(plan.rentabilidadForecast.extraCostCents)} adicionales. No entran en la bolsa de personal para clientes ni en los costes reales.</p>}
    </div>
    {commission && <div className="panel">
      <h2>Comisión comercial</h2><p className="help">Subtotal de consultoría; reclasificación únicamente, nunca un coste adicional. Verificación por contrato y documento, no por coincidencia de importe.</p>
      <div className="row" style={{ gap: 18, flexWrap: 'wrap' }}><span>Contratada: <b>{money(commission.aggregates.commissionContratada)}</b></span><span>Con factura vinculada e incluida una vez: <b>{commissionHasInvoice(commission.aggregates) ? money(commission.aggregates.actual) : 'Sin factura vinculada'}</b></span>{Number.isFinite(commission.aggregates.additionalCost) && <span className="pill mod">Coste añadido: {eur(commission.aggregates.additionalCost)}</span>}</div>
      <p className="small muted" style={{ marginTop: 10 }}>La declaración de identidad no acredita identidad fiscal ni cobertura documental. La cobertura permanece «Sin factura vinculada» hasta acreditar el vínculo real.</p>
      <div style={{ overflowX: 'auto' }}><table aria-label="Comisión comercial por contrato"><thead><tr><th>Contrato</th><th>Proveedor</th><th>Identidad</th><th>Comisión contratada</th><th>Con factura vinculada</th><th>Cobertura</th></tr></thead><tbody>{commission.rows.map((r, i) => <tr key={`${r.contractCode}-${i}`}><td>Contrato {i + 1}<details className="small"><summary>Detalle técnico</summary><div>Código: <code>{r.contractCode ?? 'Sin código'}</code></div></details></td><td>{r.companyProvider}</td><td>{commissionIdentityLabel(commission.declaration)}</td><td>{money(r.commissionContratada)}</td><td>{commissionHasInvoice(r) ? money(r.actual) : 'Pendiente'}</td><td>{commissionCoverageLabel(r)}<details className="small"><summary>Detalle técnico</summary><div>Identidad en fuente: <code>{r.providerIdentity}</code></div><div>Cobertura: <code>{r.coverage}</code></div></details></td></tr>)}</tbody></table></div>
      <details className="small"><summary>Detalle técnico</summary><div>Relación declarada: <code>{commission.declaration?.relation ?? 'Sin declaración'}</code></div><div>Disponibilidad de identidad: <code>{commission.availability.josepIdentityRelation}</code></div><div>Cobertura agregada: <code>{commission.aggregates.coverage}</code></div><div>Coste adicional de origen: {commission.aggregates.additionalCost}</div></details>
    </div>}
    <PlazasPendientes key={month} initialMonth={month} compact />
  </section>;
}
