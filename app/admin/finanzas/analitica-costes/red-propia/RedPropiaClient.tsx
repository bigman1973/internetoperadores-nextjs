'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { IoShell, Wrap, Panel, Pill, monthLabel } from '@/components/io-ui/kit';

type ComponentKey = 'TEMPLUS' | 'XOC' | 'COGENT' | 'RIPE';
type NumericKey = 'mb' | 'ips' | 'templusWeight' | 'xocCircuits';
type FlagKey = 'templus' | 'xoc' | 'cogent' | 'ripe' | 'inOwnNetwork' | 'review';
type Row = {
  tariff: string; group: string; category: string; inOwnNetwork: boolean | null; review: boolean | null;
  templus: boolean | null; xoc: boolean | null; cogent: boolean | null; ripe: boolean | null;
  mb: number | null; ips: number | null; templusWeight: number | null; xocCircuits: number | null;
};
type Config = { schema: 'RED_COMPONENTES_PR22_V1'; effectiveFrom: string; rows: Row[] };
type Cents = string | number | null;
type Simulation = {
  tariffs: { tariff: string; contracts: number | null; incomeCents: Cents; costCents: Cents; marginCents: Cents;
    components: Record<ComponentKey, string | null>; beforeCostCents?: Cents; deltaCostCents?: Cents }[];
  components: { component: string; costCents: Cents; allocatedCents: Cents; unallocatedCents: Cents; realCents: Cents; estimatedCents: Cents; observed?: boolean }[];
  totals: { incomeCents: Cents; costCents: Cents; allocatedCents: Cents; unallocatedCents: Cents; marginCents: Cents };
  notes: string[]; sourceHash: string;
};
type History = { version: number; effectiveFrom: string; actorId: number | string; actorName?: string | null; assisted?: boolean; createdAt: string; changes: string[] };
type Data = { month: string; currentConfig: Config | null; headVersion: number; history: History[]; simulation?: Simulation; readOnly: boolean; environment?: 'PRODUCTION'; sourceStageVersion?: number | null };
type Fresh = { token: string; fingerprint: string; revision: number };
const endpoint = '/api/admin/rentabilidad/red-componentes';
const providers: { key: ComponentKey; field: FlagKey; name: string; short: string }[] = [
  { key: 'TEMPLUS', field: 'templus', name: 'Templus', short: 'T' },
  { key: 'XOC', field: 'xoc', name: 'XOC', short: 'X' },
  { key: 'COGENT', field: 'cogent', name: 'Cogent', short: 'C' },
  { key: 'RIPE', field: 'ripe', name: 'RIPE', short: 'R' },
];
const numeric: { key: NumericKey; label: string; integer?: boolean }[] = [
  { key: 'mb', label: 'Mb' }, { key: 'ips', label: 'IPs', integer: true },
  { key: 'templusWeight', label: 'Peso Templus' }, { key: 'xocCircuits', label: 'Circuitos XOC', integer: true },
];
const fieldStyle: CSSProperties = { border: '1px solid var(--line)', borderRadius: 4, background: 'var(--surface)', padding: '6px 8px', maxWidth: '100%' };
const monthValid = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const record = (value: any) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nullableNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const nullableFlag = (value: unknown): boolean | null => typeof value === 'boolean' ? value : null;
const applicable = (row: Row, field: NumericKey) => row[field === 'mb' ? 'cogent' : field === 'ips' ? 'ripe' : field === 'templusWeight' ? 'templus' : 'xoc'] !== false;

const tariffNames: Record<string, string> = Object.fromEntries([
  'PERDIU 1','PERDIU 2','PERDIU 6','VOLIBRI 10','VOLIBRI COMUNITATS',
  'TRENCALOS 12','TRENCALOS 24','TRENCALOS 30','TRENCALOS 80','PINGÜÍ DEDICADA 4',
  'INTERCONEXIÓN DE OPERADOR XOC','IP FIJA','POOL IP /24','SERVIDOR VIRTUAL','SERVIDOR RDS',
  'SERVIDOR APP BBDD','FIREWALL VIRTUALIZADO','ROUTER CONEXIONADO CON VPS CLOUD','SERVICIOS IO BACKUP',
  'SERVICIOS VPN / MACROLAN','MANTENIMIENTO SERVIDOR/DATA','PLATAFORMA TV ONLINE','PBX','EXTENSIÓN IP',
  'SERVICIO HOTSPOT','VOLA HOTSPOT BÁSICO','AP HOTSPOT','WIFI4EU','TERMINAL IP DECT.','SERVICIOS VARIOS',
  'PACK HOSTING BASICO -CLIENTES-','POOL IP /29','VOLIBRI 20',
].map(name => [name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, ''), name]));
const tariffKey = (name: string) => {
  const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ({ RDS: 'SERVIDORRDS', APPBBDD: 'SERVIDORAPPBBDD' } as Record<string,string>)[key] ?? key;
};
const tariffLabel = (name: string) => tariffNames[tariffKey(name)] ?? name;
const componentLabel = (key: string) => ({ TEMPLUS: 'Templus · centro de datos', XOC: 'Xarxa Oberta · circuitos', COGENT: 'Cogent · tránsito IP', RIPE: 'RIPE · direcciones IP' } as Record<string,string>)[key] ?? key;

/** Closed payload: unknown numbers stay null, never zero; extra server fields are not sent back. */
function readConfig(value: any): Config | null {
  if (!record(value) || value.schema !== 'RED_COMPONENTES_PR22_V1' || !monthValid(value.effectiveFrom) || !Array.isArray(value.rows)) return null;
  if (!value.rows.every((row: any) => record(row) && typeof row.tariff === 'string' && typeof row.group === 'string' && typeof row.category === 'string')) return null;
  return { schema: 'RED_COMPONENTES_PR22_V1', effectiveFrom: value.effectiveFrom, rows: value.rows.map((row: any): Row => ({
    tariff: row.tariff, group: row.group, category: row.category,
    inOwnNetwork: nullableFlag(row.inOwnNetwork), review: nullableFlag(row.review),
    templus: nullableFlag(row.templus), xoc: nullableFlag(row.xoc), cogent: nullableFlag(row.cogent), ripe: nullableFlag(row.ripe),
    mb: nullableNumber(row.mb), ips: nullableNumber(row.ips), templusWeight: nullableNumber(row.templusWeight), xocCircuits: nullableNumber(row.xocCircuits),
  })) };
}
function simulationValid(value: any): value is Simulation {
  return record(value) && Array.isArray(value.tariffs) && value.tariffs.every((row: any) => record(row) && typeof row.tariff === 'string' && record(row.components))
    && Array.isArray(value.components) && value.components.every((row: any) => record(row) && typeof row.component === 'string')
    && record(value.totals) && Array.isArray(value.notes) && value.notes.every((note: unknown) => typeof note === 'string') && typeof value.sourceHash === 'string';
}
function readData(value: any): Data {
  return { month: monthValid(value?.month) ? value.month : '', currentConfig: readConfig(value?.currentConfig),
    headVersion: Number.isSafeInteger(value?.headVersion) ? value.headVersion : 0,
    environment: value?.environment === 'PRODUCTION' ? 'PRODUCTION' : undefined,
    sourceStageVersion: value?.sourceStageVersion === 3 || value?.sourceStageVersion === 4 ? value.sourceStageVersion : null,
    history: Array.isArray(value?.history) ? value.history.filter((item: any) => record(item) && Number.isSafeInteger(item.version)
      && typeof item.effectiveFrom === 'string' && (typeof item.actorId === 'string' || typeof item.actorId === 'number')
      && typeof item.createdAt === 'string' && Array.isArray(item.changes) && item.changes.every((field: unknown) => typeof field === 'string'))
      .map((item: any) => ({ version: item.version, effectiveFrom: item.effectiveFrom, actorId: item.actorId,
        actorName: typeof item.actorName === 'string' ? item.actorName : null,
        assisted: item.execution?.method === 'ASSISTED_USER_INSTRUCTION', createdAt: item.createdAt, changes: item.changes })) : [],
    simulation: simulationValid(value?.simulation) ? value.simulation : undefined, readOnly: value?.readOnly !== false };
}
function cents(value: unknown): bigint | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  return typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value) : null;
}
/** Format integer cents exactly, including negative amounts below one euro. */
export function redComponentMoney(value: unknown): string {
  const n = cents(value); if (n === null) return 'Pendiente';
  const absolute = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? '−' : ''}${(absolute / BigInt(100)).toLocaleString('es-ES')},${(absolute % BigInt(100)).toString().padStart(2, '0')} €`;
}
function reconciliation(total: unknown, allocated: unknown, unallocated: unknown): string {
  const t = cents(total), a = cents(allocated), u = cents(unallocated);
  if (t === null || a === null || u === null) return 'Pendiente de conciliación';
  return t === a + u ? 'Cuadra' : `Descuadre: ${redComponentMoney((t - a - u).toString())}`;
}
function timestamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }) : 'Fecha pendiente';
}

export default function RedPropiaClient({ initialData }: { initialData: any }) {
  const [data, setData] = useState<Data>(() => readData(initialData));
  const [month, setMonth] = useState(() => monthValid(initialData?.month) ? initialData.month : '');
  const [draft, setDraft] = useState<Config | null>(() => readConfig(initialData?.currentConfig));
  const [simulation, setSimulation] = useState<Simulation | null>(() => simulationValid(initialData?.simulation) ? initialData.simulation : null);
  // SSR previews never carry an authorization token for saving.
  const [fresh, setFresh] = useState<Fresh | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pendingRecalculation, setPendingRecalculation] = useState<boolean | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [newTariff, setNewTariff] = useState('');
  const revision = useRef(0), busyRef = useRef(false);
  useEffect(() => () => { revision.current++; }, []);
  const locked = data.readOnly || !!busy;
  const valid = !!draft && monthValid(month) && monthValid(draft.effectiveFrom) && draft.rows.length > 0
    && draft.rows.every(row => numeric.every(field => row[field.key] === null || (row[field.key]! >= 0 && Number.isFinite(row[field.key])
      && (!field.integer || Number.isSafeInteger(row[field.key])))));
  const fingerprint = JSON.stringify({ month, config: draft });
  const canSave = !locked && valid && !!fresh && fresh.fingerprint === fingerprint && fresh.revision === revision.current;

  function invalidate() {
    revision.current++; setFresh(null); setConfirmed(false); setSimulation(null); setMessage(''); setError('');
    setPendingRecalculation(null);
  }
  function change(update: (config: Config) => Config) {
    if (data.readOnly || busyRef.current || !draft) return;
    invalidate(); setDraft(update(draft));
  }
  function rowChange(index: number, key: keyof Row, value: string | number | boolean | null) {
    change(config => ({ ...config, rows: config.rows.map((row, i) => i === index ? { ...row, [key]: value } : row) }));
  }
  const canAdd = !locked && !!draft && draft.rows.length < 200 && newTariff.trim().length > 0 && newTariff.trim().length <= 160
    && !!tariffKey(newTariff) && !draft.rows.some(row => tariffKey(row.tariff) === tariffKey(newTariff));
  function addTariff() {
    if (!canAdd) return;
    change(config => ({ ...config, rows: [...config.rows, { tariff: newTariff.trim(), group: 'Por revisar', category: 'INTERNET',
      inOwnNetwork: true, review: true, templus: false, xoc: false, cogent: false, ripe: false,
      mb: null, ips: null, templusWeight: null, xocCircuits: null }] }));
    setNewTariff('');
  }
  function blockAccess() {
    setData(current => ({ ...current, readOnly: true, currentConfig: null, history: [] }));
    setDraft(null); setFresh(null); setConfirmed(false); setSimulation(null); setNewTariff('');
  }
  async function getData(selectedMonth: string): Promise<Data> {
    const response = await fetch(`${endpoint}?${new URLSearchParams({ month: selectedMonth })}`, { method: 'GET', cache: 'no-store', credentials: 'same-origin' });
    if ([401, 403, 404].includes(response.status)) { blockAccess(); throw new Error('Acceso no disponible. El servidor requiere una sesión nativa autorizada.'); }
    if (!response.ok) throw new Error('No se ha podido leer la configuración. Vuelve a cargar el mes.');
    const next = readData(await response.json());
    if (next.month !== selectedMonth || !next.currentConfig) throw new Error('La configuración recibida no corresponde al mes seleccionado.');
    return next;
  }
  async function loadMonth(nextMonth: string) {
    if (busyRef.current) return;
    invalidate(); setMonth(nextMonth); setDraft(null);
    if (!monthValid(nextMonth)) return;
    const n = revision.current; busyRef.current = true; setBusy('Cargando');
    try {
      const next = await getData(nextMonth); if (n !== revision.current) return;
      setData(next); setDraft(next.currentConfig); setSimulation(next.simulation ?? null);
    } catch (cause) { if (n === revision.current) setError(cause instanceof Error ? cause.message : 'No se ha podido leer la configuración.'); }
    finally { if (n === revision.current) { busyRef.current = false; setBusy(''); } }
  }
  async function action(save: boolean) {
    if (!draft || data.readOnly || busyRef.current || !valid || (save && (!canSave || !confirmed))) return;
    if (save && fresh?.revision !== revision.current) return;
    const token = fresh?.token;
    const n = ++revision.current;
    busyRef.current = true; setBusy(save ? 'Guardando' : 'Simulando'); setError(''); setMessage(''); setFresh(null); setConfirmed(false);
    setPendingRecalculation(null);
    if (!save) setSimulation(null);
    try {
      const payload = save
        ? { action: 'GUARDAR', month, config: draft, simulationToken: token, confirmation: 'GUARDAR_RED_COMPONENTES' }
        : { action: 'SIMULAR', month, config: draft };
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (n !== revision.current) return;
      if ([401, 403, 404].includes(response.status)) { blockAccess(); throw new Error('Acceso no disponible. Sólo SUPER_ADMIN autorizado por el servidor puede editar.'); }
      if (!response.ok) throw new Error(response.status === 409
        ? 'Los datos o la configuración han cambiado. Vuelve a simular antes de guardar.'
        : save ? 'No se ha confirmado el guardado. Consulta el historial antes de repetir la operación.' : 'No se ha podido simular. No se ha guardado ninguna versión.');
      const result = await response.json(); if (n !== revision.current) return;
      if (save) {
        if (result.saved !== true || !Number.isSafeInteger(result.version) || !simulationValid(result.simulation)) throw new Error('Respuesta de guardado no verificable. Consulta el historial antes de repetir la operación.');
        setSimulation(result.simulation); setData(current => ({ ...current, headVersion: result.version }));
        const pending = result.pendingRecalculation !== false;
        setPendingRecalculation(pending);
        setMessage(typeof result.cacheMessage === 'string' && result.cacheMessage.trim() ? result.cacheMessage
          : pending ? 'Regla guardada; recalcule los meses afectados para actualizar las proyecciones publicadas'
          : 'Regla guardada; proyecciones mensuales actualizadas.');
        try {
          const next = await getData(month);
          if (n === revision.current) { setData(next); setDraft(next.currentConfig); setSimulation(next.simulation ?? result.simulation); }
        } catch { if (n === revision.current) setError('La versión se ha guardado, pero no se ha podido actualizar el historial. Recarga el mes para consultarlo.'); }
      } else {
        if (!simulationValid(result.simulation) || typeof result.simulationToken !== 'string' || !result.simulationToken) throw new Error('La simulación no incluye un token válido. Vuelve a simular.');
        setSimulation(result.simulation); setFresh({ token: result.simulationToken, fingerprint, revision: n });
      }
    } catch (cause) { if (n === revision.current) { setFresh(null); setConfirmed(false); setError(cause instanceof Error ? cause.message : 'No se ha podido completar la operación.'); } }
    finally { if (n === revision.current) { busyRef.current = false; setBusy(''); } }
  }
  function flag(row: Row, index: number, key: FlagKey, label: string) {
    return <label className="row" style={{ flexWrap: 'nowrap' }}>
      <input type="checkbox" aria-label={`${label} de ${row.tariff}`} checked={row[key] === true} disabled={locked} onChange={event => rowChange(index, key, event.target.checked)} />
      <span className="small">{row[key] === null ? 'Pendiente' : row[key] ? 'Sí' : 'No'}</span>
    </label>;
  }

  return <IoShell><Wrap as="main"><section className="view" aria-label="Red propia · costes por componente" aria-busy={!!busy} style={{ minWidth: 0, maxWidth: '100%' }}>
    <Panel>
      <div className="row" style={{ justifyContent: 'space-between', gap: 16 }}>
        <div style={{ minWidth: 0 }}><div className="eyebrow">Finanzas · Analítica de costes · {data.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SOLO STAGING'}</div>
          <h1 style={{ fontFamily: 'var(--f-display)', fontSize: 26, margin: '4px 0' }}>Red propia · costes por componente</h1>
          <p className="help">Matriz de reparto por tarifa. Simula antes de crear una versión con vigencia mensual.</p></div>
        <Pill tone="mod">{data.readOnly ? 'Sólo lectura' : 'Edición · SUPER_ADMIN'}</Pill>
      </div>
      <div className="row" style={{ marginTop: 12, gap: 16, alignItems: 'end' }}>
        <label className="small">Mes de consulta<br /><input type="month" aria-label="Mes de consulta" style={fieldStyle} value={month} disabled={!!busy} onChange={event => void loadMonth(event.target.value)} /></label>
        <button type="button" className="btn" disabled={!!busy || !monthValid(month)} onClick={() => void loadMonth(month)}>Recargar mes y fuentes</button>
        <span className="small muted">{data.environment === 'PRODUCTION' ? `${data.sourceStageVersion ? `v${data.sourceStageVersion} promovida · ` : ''}revisión Production ${data.headVersion}` : `Versión actual: v${data.headVersion}`} · Recargar descarta los cambios sin guardar.</span>
      </div>
      <p className="small muted">La autorización la valida el servidor. Esta pantalla no crea sesiones ni concede permisos.</p>
      {data.readOnly && <p className="note">Modo sólo lectura: no se permite editar, simular ni guardar versiones.</p>}
      {busy && <p role="status">{busy}…</p>}
      {error && <p role="alert" className="note">{error}</p>}
      {message && <p role="status" className="note">{message}</p>}
    </Panel>

    <Panel title="Matriz de componentes" help="T: Templus centro de datos · X: Xarxa Oberta (XOC) · C: Cogent tránsito IP · R: RIPE IPs. Las casillas indican Sí o No; Pendiente significa que el dato no está validado.">
      <div className="note" style={{ marginBottom: 14 }}>
        La facturación no cambia. REVISAR no cambia Cloud 101 sin validación explícita.
        Los importes de FACTURAS y las estimaciones proceden de la API del mes; un dato desconocido no es cero.
      </div>
      {!draft ? <p className="muted">{busy ? 'Cargando configuración mensual…' : 'Configuración no disponible. Recarga un mes válido.'}</p> : <>
        <label className="small">Vigente desde el mes<br /><input type="month" aria-label="Vigente desde el mes" style={fieldStyle} value={draft.effectiveFrom} disabled={locked} onChange={event => change(config => ({ ...config, effectiveFrom: event.target.value }))} /></label>
        <p className="small muted">No aplica: la tarifa no usa ese componente. Pendiente: sí lo usa, pero falta validar el consumo; no es cero. Los valores numéricos son los parámetros validados. XOC usa circuitos analíticos por contrato, no circuitos físicos observados. Cambiar cualquier campo o mes invalida la simulación.</p>
        <div className="row" style={{ marginBottom: 12 }}><input aria-label="Nombre de nueva tarifa" placeholder="Añadir tarifa histórica o nueva" maxLength={160} style={fieldStyle} disabled={locked} value={newTariff} onChange={event => setNewTariff(event.target.value)} />
          <button type="button" className="btn" aria-label="Añadir tarifa" disabled={!canAdd} onClick={addTariff}>Añadir tarifa</button></div>
        <p className="small muted">Las tarifas añadidas empiezan en REVISAR, sin componentes ni consumos validados. Configura sólo datos acreditados antes de simular.</p>
        <div className="tablewrap" role="region" aria-label="Matriz editable con desplazamiento horizontal" tabIndex={0} style={{ maxWidth: '100%', overflowX: 'auto' }}>
          <table aria-label="Matriz de costes de red propia" style={{ minWidth: 1450 }}>
            <thead><tr><th scope="col">Tarifa</th><th scope="col">Grupo</th><th scope="col">Categoría</th><th scope="col">¿Va en red propia?</th>
              {providers.map(provider => <th scope="col" key={provider.key} title={provider.name}>{provider.short} · {provider.name}</th>)}
              {numeric.map(field => <th scope="col" key={field.key}>{field.label}</th>)}<th scope="col">REVISAR</th></tr></thead>
            <tbody>{draft.rows.map((row, index) => <tr key={`${index}:${row.tariff}`}>
              <td><strong>{tariffLabel(row.tariff)}</strong>{row.review === true && <div><Pill tone="mod">REVISAR</Pill></div>}</td>
              <td><input aria-label={`Grupo de ${row.tariff}`} style={{ ...fieldStyle, width: 145 }} value={row.group} disabled={locked} onChange={event => rowChange(index, 'group', event.target.value)} /></td>
              <td><input aria-label={`Categoría de ${row.tariff}`} style={{ ...fieldStyle, width: 145 }} value={row.category} disabled={locked} onChange={event => rowChange(index, 'category', event.target.value)} /></td>
              <td>{flag(row, index, 'inOwnNetwork', 'Red propia')}</td>
              {providers.map(provider => <td key={provider.key}>{flag(row, index, provider.field, provider.name)}</td>)}
              {numeric.map(field => <td key={field.key}><input type="number" inputMode="decimal" min="0" step={field.integer ? '1' : 'any'} placeholder={applicable(row, field.key) ? 'Pendiente' : 'No aplica'} aria-label={`${field.label} de ${row.tariff}`} style={{ ...fieldStyle, width: 110 }} value={row[field.key] ?? ''} disabled={locked || !applicable(row, field.key)}
                onChange={event => rowChange(index, field.key, event.target.value === '' ? null : Number(event.target.value))} />{!applicable(row, field.key) ? <div className="small muted">No aplica</div> : row[field.key] === null && <div className="small muted">Pendiente</div>}</td>)}
              <td>{flag(row, index, 'review', 'REVISAR')}</td>
            </tr>)}{!draft.rows.length && <tr><td colSpan={13} className="empty">Sin tarifas configuradas para este mes.</td></tr>}</tbody>
          </table>
        </div>
        {!valid && <p role="alert" className="small">Revisa la vigencia y los valores: no negativos; IPs y circuitos XOC deben ser enteros.</p>}
        <div className="row" style={{ marginTop: 16 }}>
          <button type="button" className="btn primary" aria-label="Simular sin guardar" disabled={locked || !valid} onClick={() => void action(false)}>{busy === 'Simulando' ? 'Simulando…' : 'Simular sin guardar'}</button>
          <button type="button" className="btn" aria-label="Guardar versión" disabled={!canSave} onClick={() => setConfirmed(true)}>Guardar versión</button>
          <span className="small muted">{canSave ? 'Simulación vigente: revisa el resultado antes de confirmar.' : 'Guardar requiere una simulación nueva de estos mismos datos.'}</span>
        </div>
        {confirmed && canSave && <div role="region" aria-label="Confirmar guardado de red propia" className="note" style={{ marginTop: 14 }}>
          <p>Se guardará una nueva versión vigente desde {draft.effectiveFrom}. El servidor intentará preparar las proyecciones y comunicará si quedan cachés pendientes.</p>
          <div className="row"><button type="button" className="btn primary" aria-label="Confirmar y guardar nueva versión" disabled={!canSave} onClick={() => void action(true)}>Confirmar y guardar nueva versión</button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => setConfirmed(false)}>Volver a revisar</button></div>
        </div>}
      </>}
    </Panel>

    <Panel title={`Simulación del mes${monthValid(month) ? ` · ${monthLabel(month)}` : ''}`} help="Vista previa analítica; simular no guarda ni modifica la facturación o las proyecciones publicadas.">
      {!simulation ? <p className="muted">Sin simulación vigente. Simula la matriz para consultar el reparto y los costes sin repartir.</p> : <div aria-live="polite">
        <p><Pill tone={canSave || pendingRecalculation === false ? 'ok' : 'mod'}>{canSave ? 'Simulación vigente' : pendingRecalculation === false
          ? 'Versión guardada · proyecciones actualizadas' : pendingRecalculation === true ? 'Versión guardada · cachés pendientes' : 'Sólo vista previa · vuelve a simular para guardar'}</Pill></p>
        <div className="kpis" style={{ margin: '12px 0' }}>{([
          ['Ingresos', simulation.totals.incomeCents], ['Coste por componentes', simulation.totals.costCents], ['Repartido', simulation.totals.allocatedCents],
          ['Sin repartir', simulation.totals.unallocatedCents], ['Margen', simulation.totals.marginCents],
        ] as [string, Cents][]).map(([label, value]) => <div className="kpi" key={label}><div className="eyebrow">{label}</div><div className="v" style={{ color: (cents(value) ?? BigInt(0)) < BigInt(0) ? 'var(--bad)' : undefined }}>{redComponentMoney(value)}</div></div>)}</div>
        <h3>Controles de conciliación</h3>
        <p className="small">Coste = repartido + sin repartir: <strong>{reconciliation(simulation.totals.costCents, simulation.totals.allocatedCents, simulation.totals.unallocatedCents)}</strong>. El coste sin repartir se conserva; no se fuerza a cero.</p>
        <div className="tablewrap" role="region" aria-label="Conciliación con desplazamiento horizontal" tabIndex={0}><table aria-label="Costes por componente y conciliación" style={{ minWidth: 860 }}>
          <thead><tr><th>Componente</th><th className="n">Coste</th><th className="n">REAL · FACTURAS</th><th className="n">ESTIMADO</th><th className="n">Repartido</th><th className="n">Sin repartir</th><th>Control de reparto</th><th>Real + estimado</th></tr></thead>
          <tbody>{simulation.components.map((component, index) => <tr key={`${component.component}:${index}`}><td>{componentLabel(component.component)}</td>{component.observed === false
            ? <td colSpan={7} className="muted">Pendiente: sin fuente de coste en este mes; no acredita coste cero.</td>
            : <><td className="n">{redComponentMoney(component.costCents)}</td><td className="n">{redComponentMoney(component.realCents)}</td><td className="n">{redComponentMoney(component.estimatedCents)}</td><td className="n">{redComponentMoney(component.allocatedCents)}</td><td className="n">{redComponentMoney(component.unallocatedCents)}</td><td>{reconciliation(component.costCents, component.allocatedCents, component.unallocatedCents)}</td><td>{reconciliation(component.costCents, component.realCents, component.estimatedCents)}</td></>}</tr>)}
            {!simulation.components.length && <tr><td colSpan={8} className="empty">Sin costes por componente disponibles.</td></tr>}</tbody>
        </table></div>
        <p className="small muted">REAL corresponde a fuentes FACTURAS acreditadas por la API. ESTIMADO se muestra separado; sin fuente, Pendiente. Los controles no acreditan cierre fiscal.</p>
        <h3>Vista previa por tarifa</h3>
        <div className="tablewrap" role="region" aria-label="Tarifas con desplazamiento horizontal" tabIndex={0}><table aria-label="Vista previa de costes por tarifa" style={{ minWidth: 1160 }}>
          <thead><tr><th>Tarifa</th><th className="n">Contratos</th><th className="n">Ingresos</th><th className="n">Coste anterior</th><th className="n">Coste simulado</th><th className="n">Variación coste</th><th className="n">Margen</th>{providers.map(provider => <th className="n" key={provider.key}>{provider.name}</th>)}</tr></thead>
          <tbody>{simulation.tariffs.map((tariff, index) => <tr key={`${tariff.tariff}:${index}`}><td>{tariffLabel(tariff.tariff)}</td><td className="n">{nullableNumber(tariff.contracts)?.toLocaleString('es-ES') ?? 'Pendiente'}</td><td className="n">{redComponentMoney(tariff.incomeCents)}</td><td className="n">{redComponentMoney(tariff.beforeCostCents)}</td><td className="n">{redComponentMoney(tariff.costCents)}</td><td className="n">{redComponentMoney(tariff.deltaCostCents)}</td><td className="n" style={{ color: (cents(tariff.marginCents) ?? BigInt(0)) < BigInt(0) ? 'var(--bad)' : undefined }}>{redComponentMoney(tariff.marginCents)}</td>{providers.map(provider => <td className="n" key={provider.key}>{redComponentMoney(tariff.components[provider.key])}</td>)}</tr>)}
            {!simulation.tariffs.length && <tr><td colSpan={11} className="empty">Sin tarifas calculables en este mes.</td></tr>}</tbody>
        </table></div>
        {simulation.notes.length > 0 && <ul className="clean small" style={{ marginTop: 12 }}>{simulation.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        <p className="small muted" style={{ overflowWrap: 'anywhere' }}>Huella de fuentes: {simulation.sourceHash || 'Pendiente'}</p>
      </div>}
    </Panel>

    <Panel title="Historial de versiones" help="Autor, fecha de registro y campos modificados. Las versiones anteriores se conservan.">
      <div className="tablewrap" role="region" aria-label="Historial con desplazamiento horizontal" tabIndex={0}><table aria-label="Historial de versiones de red propia" style={{ minWidth: 680 }}>
        <thead><tr><th>Versión</th><th>Vigencia mensual</th><th>Autor</th><th>Fecha · Madrid</th><th>Campos modificados</th></tr></thead>
        <tbody>{data.history.map((item, index) => <tr key={`${item.version}:${index}`}><td>v{item.version}</td><td>{item.effectiveFrom}</td><td>{item.actorName || `Usuario ${item.actorId}`}{item.assisted && <div className="small muted">Ejecución asistida por Manus por instrucción del titular; sin sesión creada.</div>}</td><td><time dateTime={item.createdAt}>{timestamp(item.createdAt)}</time></td><td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{item.changes.join(' · ') || 'Sin campos detallados'}</td></tr>)}
          {!data.history.length && <tr><td colSpan={5} className="empty">Sin versiones guardadas en el historial de esta lectura.</td></tr>}
        </tbody></table></div>
      </Panel>
  </section></Wrap></IoShell>;
}
