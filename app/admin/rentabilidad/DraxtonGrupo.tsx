'use client';
import { useEffect, useRef, useState } from 'react';
import { Note, eur } from '@/components/io-ui/kit';
import PlazasPendientes from '@/app/admin/clientes/ggcc/draxton/PlazasPendientes';
import type { DraxtonPlazasDTO } from '@/lib/rentabilidad/draxton-plazas';

type CommissionDTO = { declaration: { companyProvider: 'EmpresaConsultora'; declaredIdentity: 'JosepVerdura'; declaredAt: '2026-12-02'; actor: 'Víctor'; relation: 'DECLARED_BY_VICTOR' } | null; month: string; aggregates: { commissionContratada: number | null; actual: number | null; coverage: string; additionalCost: number }; rows: { contractCode: string | null; companyProvider: string; providerIdentity: string; commissionContratada: number | null; actual: number | null; coverage: string; additionalCost: number }[]; availability: { josepIdentityRelation: string }; };
const euroCents = (n: number | null | undefined) => n == null ? 'Pendiente de fuente' : eur(n / 100);
const percent = (n: number | null | undefined) => n == null ? '—' : `${n.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`;

export default function DraxtonGrupo({ month }: { month: string }) {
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
  return <section className="view" aria-label="Draxton grupo">
    <div className="panel"><div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><div><h2>Draxton (grupo)</h2><p className="help">Externalización separada de telecomunicaciones IO. El Internet de Draxton continúa en telecomunicaciones.</p></div><div className="seg" role="group" aria-label="Escenario Draxton"><button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Margen actual</button><button type="button" aria-pressed={full} onClick={() => setFull(true)}>Margen con plantilla completa</button></div></div>
      <p className="small muted">{full ? 'ESTIMADO: incorpora las plazas pendientes vigentes sin asignar empleados.' : 'Situación actual del módulo: ingreso contractual y proyección GGCC; no es el coste REAL documentado de Rentabilidad.'}</p>
      {error && <Note tone="bad">{error}</Note>}
      {!plan && !error && <p className="small muted" aria-live="polite">Consultando la fuente del mes…</p>}
      {selected && <div className="kpis" style={{ marginTop: 12 }}><div className="kpi"><div className="eyebrow">Ingreso contractual</div><div className="v">{euroCents(selected.incomeCents)}</div></div><div className="kpi"><div className="eyebrow">Coste {full ? 'con plazas · estimado' : 'del módulo · proyección'}</div><div className="v">{euroCents(selected.costCents)}</div></div><div className="kpi"><div className="eyebrow">Margen {full ? 'con plantilla completa' : 'actual del módulo'}</div><div className="v">{euroCents(selected.marginCents)}</div></div><div className="kpi"><div className="eyebrow">Margen %</div><div className="v">{percent(selected.marginPct)}</div></div></div>}
      {plan && <p className="small muted" style={{ marginTop: 10 }}>Plazas pendientes: {euroCents(plan.rentabilidadForecast.extraCostCents)} adicionales. No entran en la bolsa de personal para clientes ni en los costes reales.</p>}
    </div>
    {commission && <div className="panel"><h2>Comisión comercial</h2><p className="help">Subtotal de consultoría; reclasificación únicamente, nunca un coste adicional. Verificación por contrato y documento, no por coincidencia de importe.</p><div className="row" style={{ gap: 18, flexWrap: 'wrap' }}><span>Contratada: <b>{eur(commission.aggregates.commissionContratada)}</b></span><span>REAL acreditada una vez: <b>{commission.aggregates.actual == null ? 'Pendiente de vínculo documental' : eur(commission.aggregates.actual)}</b></span><span className="pill mod">Coste añadido: 0 €</span></div><p className="small muted" style={{ marginTop: 10 }}>{commission.declaration ? `declarada por ${commission.declaration.actor} ${commission.declaration.declaredAt.slice(8, 10)}/${commission.declaration.declaredAt.slice(5, 7)}` : 'La relación fiscal entre «Empresa Consultora» y Josep Verdura no está acreditada en las fuentes disponibles.'}</p><div style={{ overflowX: 'auto' }}><table><thead><tr><th>Contrato</th><th>Proveedor</th><th>Identidad</th><th>Comisión contratada</th><th>REAL acreditada</th><th>Cobertura</th></tr></thead><tbody>{commission.rows.map((r, i) => <tr key={`${r.contractCode}-${i}`}><td>{r.contractCode ?? 'Sin código'}</td><td>{r.companyProvider}</td><td>{r.providerIdentity === 'VERIFIED' ? 'Fiscal verificada' : 'Pendiente'}</td><td>{eur(r.commissionContratada)}</td><td>{r.actual == null ? 'Pendiente' : eur(r.actual)}</td><td>{r.coverage}</td></tr>)}</tbody></table></div></div>}
    <PlazasPendientes key={month} initialMonth={month} compact />
  </section>;
}
