'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MayoristaInvoice, MayoristaOverride, MayoristaSaveInput } from '@/lib/rentabilidad/mayorista';

type Supplier = NonNullable<MayoristaSaveInput['manualCost']>['supplier'];
type Mode = MayoristaSaveInput['mode'];
export interface MayoristaForm {
  mode: string; manual: boolean; supplier: string; amount: string; date: string; evidence: string; reason: string;
}
export interface MayoristaDetail { invoice: MayoristaInvoice; current: MayoristaOverride | null; history: MayoristaOverride[]; hasMore: boolean; }
const suppliers: Record<Supplier, string> = { IPS_NORTE: 'IPS Norte', ARROW: 'Arrow', V_VALLEY: 'V-Valley' };
const initialForm = (): MayoristaForm => ({ mode: 'AUTO', manual: false, supplier: '', amount: '', date: '', evidence: '', reason: '' });
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown) => typeof value === 'string' ? value : '';
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const hashPattern = /^[a-f0-9]{64}$/;
const modeValid = (value: unknown): value is Mode => value === 'AUTO' || value === 'ON' || value === 'OFF';
const supplierValid = (value: unknown): value is Supplier => typeof value === 'string' && Object.prototype.hasOwnProperty.call(suppliers, value);

export function isMayoristaSaleId(value: unknown): value is string {
  return typeof value === 'string' && (/^factura:[1-9]\d{0,9}$/.test(value) && Number(value.slice(8)) <= 2_147_483_647 || /^emitida:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value));
}
/** Decimal estricto a céntimos enteros; no parseFloat, multiplicación flotante ni redondeo silencioso. */
export function mayoristaDecimalCents(value: unknown): number | null {
  if (typeof value !== 'string' || !/^-?\d+(?:[.,]\d{1,2})?$/.test(value)) return null;
  const negative = value.startsWith('-'), [whole, fraction = ''] = value.replace(/^-/, '').split(/[.,]/);
  const cents = (BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))) * BigInt(negative ? -1 : 1);
  return cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < BigInt(-Number.MAX_SAFE_INTEGER) ? null : Number(cents);
}
function decimalCents(value: number): string {
  const cents = BigInt(value), absolute = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? '-' : ''}${absolute / BigInt(100)}.${(absolute % BigInt(100)).toString().padStart(2, '0')}`;
}
export function mayoristaMoney(value: unknown): string {
  return integer(value) ? `${decimalCents(value).replace('.', ',')} €` : 'pendiente';
}
export function isMayoristaDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
/** Lista cerrada: descarta objetos extra del servidor en lugar de copiarlos al estado público. */
export function readMayoristaInvoice(value: unknown): MayoristaInvoice {
  if (!isRecord(value) || !isMayoristaSaleId(value.saleId) || typeof value.number !== 'string' || typeof value.series !== 'string' || !isMayoristaDate(value.date) || value.baseCents !== null && !integer(value.baseCents) || value.idCliente !== null && !integer(value.idCliente)) throw new Error('Factura no verificable. Recarga su lectura; no se permite guardar.');
  return { saleId: value.saleId, number: value.number, series: value.series, date: value.date, baseCents: value.baseCents as number | null, idCliente: value.idCliente as number | null,
    clientName: string(value.clientName), nativeId: integer(value.nativeId) ? value.nativeId : null, issuedId: typeof value.issuedId === 'string' ? value.issuedId : null,
    identityConflict: value.identityConflict !== false, editable: value.editable === true && value.identityConflict === false, quarantineReason: typeof value.quarantineReason === 'string' ? value.quarantineReason : null,
    automaticMayorista: value.automaticMayorista === true || [1969, 1851, 1967].includes(value.idCliente as number),
  };
}
function readOverride(value: unknown, saleId: string): MayoristaOverride {
  if (!isRecord(value) || value.saleId !== saleId || !modeValid(value.mode) || !integer(value.version) || value.version < 1 || value.version > 2_147_483_646 || typeof value.hash !== 'string' || !hashPattern.test(value.hash) || typeof value.reason !== 'string' || value.actorLabel !== 'Víctor' || !integer(value.actorId) || typeof value.recordedAt !== 'string') throw new Error('Versión o hash no verificable. Recarga antes de guardar.');
  let manualCost: MayoristaOverride['manualCost'] = null;
  if (value.manualCost !== null) {
    const cost = value.manualCost;
    if (!isRecord(cost) || !supplierValid(cost.supplier) || !integer(cost.amountCents) || !isMayoristaDate(cost.date) || typeof cost.evidence !== 'string' || !cost.evidence.trim() || value.mode === 'OFF') throw new Error('Coste manual no verificable. Recarga antes de guardar.');
    manualCost = { supplier: cost.supplier, amountCents: cost.amountCents, date: cost.date, evidence: cost.evidence };
  }
  return { saleId, mode: value.mode, manualCost, reason: value.reason, version: value.version, hash: value.hash, recordedAt: value.recordedAt, actorId: value.actorId, actorLabel: 'Víctor' };
}
export function readMayoristaDetail(value: unknown, saleId: string): MayoristaDetail {
  if (!isRecord(value)) throw new Error('No se pudo verificar la lectura.');
  const invoice = readMayoristaInvoice(value.invoice);
  if (invoice.saleId !== saleId || !Array.isArray(value.history) || !Object.prototype.hasOwnProperty.call(value, 'current')) throw new Error('La factura o su historial no coincide. Recarga antes de guardar.');
  return { invoice, current: value.current === null ? null : readOverride(value.current, saleId), history: value.history.map(row => readOverride(row, saleId)), hasMore: value.hasMore === true };
}
export function mayoristaFormFromDetail(detail: MayoristaDetail): MayoristaForm {
  const current = detail.current, cost = current?.manualCost;
  return { mode: current?.mode ?? 'AUTO', manual: cost != null, supplier: cost?.supplier ?? '', amount: cost != null ? decimalCents(cost.amountCents) : '', date: cost?.date ?? '', evidence: cost?.evidence ?? '', reason: current?.reason ?? '' };
}
/** Payload estricto: ni actor, ni fecha de registro, ni objetos personales; los fija y autoriza el servidor. */
export function prepareMayoristaSave(detail: MayoristaDetail, form: MayoristaForm, today = new Date().toISOString().slice(0, 10)): MayoristaSaveInput {
  const invoice = detail.invoice, head = detail.current;
  if (!isMayoristaSaleId(invoice.saleId) || invoice.identityConflict || !invoice.editable || !integer(invoice.baseCents)) throw new Error('Factura en cuarentena o BASE pendiente. No se permite guardar.');
  if (head && (!integer(head.version) || head.version < 1 || head.version > 2_147_483_646 || !hashPattern.test(head.hash) || head.saleId !== invoice.saleId)) throw new Error('Versión o hash inválido. Recarga la factura.');
  if (!modeValid(form.mode)) throw new Error('Selecciona AUTO, ON u OFF.');
  if (!form.reason.trim() || form.reason.trim().length > 2000) throw new Error('Indica un motivo (máximo 2000 caracteres).');
  let manualCost: MayoristaSaveInput['manualCost'] = null;
  if (form.manual) {
    if (form.mode === 'OFF') throw new Error('OFF no admite coste manual: desactiva la casilla de coste manual.');
    if (!supplierValid(form.supplier)) throw new Error('Selecciona IPS Norte, Arrow o V-Valley.');
    const amountCents = mayoristaDecimalCents(form.amount);
    if (amountCents === null) throw new Error('Importe BASE inválido: decimal exacto con hasta dos decimales, sin separadores de miles.');
    if (!isMayoristaDate(form.date) || form.date > today) throw new Error('Indica una fecha real válida, no futura.');
    if (amountCents !== 0 && Math.sign(amountCents) !== Math.sign(invoice.baseCents)) throw new Error('El signo del coste debe coincidir con la BASE de la factura.');
    if (!form.evidence.trim() || form.evidence.trim().length > 4000) throw new Error('Indica la evidencia del coste real (máximo 4000 caracteres).');
    manualCost = { supplier: form.supplier, amountCents, date: form.date, evidence: form.evidence.trim() };
  }
  return { action: 'MAYORISTA_GUARDAR', saleId: invoice.saleId, mode: form.mode, manualCost, reason: form.reason.trim(), expectedVersion: head?.version ?? 0, expectedHash: head?.hash ?? null };
}
function requestError(status: number): Error {
  return new Error(status === 403 ? 'Permiso denegado (403). Sólo el owner activo, Víctor, puede revisar y guardar MAYORISTA. No se ha guardado ningún cambio.' : status === 409 ? 'Conflicto de versión o factura (409). Recarga la factura y revisa de nuevo los datos; no se reintentará el guardado automáticamente.' : `No se pudo completar la solicitud (${status}). No se ha confirmado ningún cambio.`);
}
export async function fetchMayoristaDetail(saleId: string, request: typeof fetch = fetch, signal?: AbortSignal): Promise<MayoristaDetail> {
  if (!isMayoristaSaleId(saleId)) throw new Error('Identificador nativo inválido. Selecciona una factura del catálogo.');
  const response = await request(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'mayorista', saleId })}`, { method: 'GET', cache: 'no-store', signal });
  if (!response.ok) throw requestError(response.status);
  return readMayoristaDetail(await response.json(), saleId);
}
export async function fetchMayoristaCatalog(year: string, query: string, page: number, request: typeof fetch = fetch, signal?: AbortSignal): Promise<{ invoices: MayoristaInvoice[]; hasMore: boolean; page: number }> {
  if (!/^20\d{2}$/.test(year) || !integer(page) || page < 0 || query.trim().length > 120) throw new Error('Búsqueda o página no válida.');
  const response = await request(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'mayorista', year, q: query.trim(), page: String(page) })}`, { method: 'GET', cache: 'no-store', signal });
  if (!response.ok) throw requestError(response.status);
  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.invoices) || typeof data.hasMore !== 'boolean' || !integer(data.page) || data.page < 0) throw new Error('Catálogo no verificable. Vuelve a buscar.');
  return { invoices: data.invoices.map(readMayoristaInvoice), hasMore: data.hasMore, page: data.page };
}
export async function saveMayorista(payload: MayoristaSaveInput, request: typeof fetch = fetch): Promise<void> {
  const response = await request('/api/admin/rentabilidad/rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) throw requestError(response.status);
}

/** Panel inline: sin modal que atrape foco, sin crear sesión y sin writes al seleccionar/cargar. */
export default function MayoristaEditor({ year, initialSaleId, onClose, onSaved }: { year: string; initialSaleId?: string; onClose: () => void; onSaved?: () => void }) {
  const [query, setQuery] = useState(''), [catalog, setCatalog] = useState<MayoristaInvoice[]>([]), [page, setPage] = useState(0), [hasMore, setHasMore] = useState(false);
  const [detail, setDetail] = useState<MayoristaDetail | null>(null), [form, setForm] = useState<MayoristaForm>(initialForm);
  const [loading, setLoading] = useState(false), [searching, setSearching] = useState(false), [saving, setSaving] = useState(false), [blocked, setBlocked] = useState(false);
  const [error, setError] = useState(''), [catalogError, setCatalogError] = useState(''), [saved, setSaved] = useState(false), [prepared, setPrepared] = useState<MayoristaSaveInput | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null), serial = useRef(0), catalogSerial = useRef(0), alive = useRef(true), savingRef = useRef(false);
  async function load(saleId: string) {
    const token = ++serial.current; setLoading(true); setDetail(null); setPrepared(null); setError(''); setSaved(false); setBlocked(false);
    try {
      const result = await fetchMayoristaDetail(saleId);
      if (!alive.current || token !== serial.current) return;
      setDetail(result); setForm(mayoristaFormFromDetail(result));
    } catch (cause) { if (alive.current && token === serial.current) { setError(cause instanceof Error ? cause.message : 'Error de lectura. No se permite guardar.'); setBlocked(true); } }
    finally { if (alive.current && token === serial.current) setLoading(false); }
  }
  async function search(nextPage = 0) {
    const token = ++catalogSerial.current; setSearching(true); setCatalogError(''); setPrepared(null); setCatalog([]); setHasMore(false);
    try { const result = await fetchMayoristaCatalog(year, query, nextPage); if (alive.current && token === catalogSerial.current) { setCatalog(result.invoices); setPage(result.page); setHasMore(result.hasMore); } }
    catch (cause) { if (alive.current && token === catalogSerial.current) { setCatalog([]); setHasMore(false); setCatalogError(cause instanceof Error ? cause.message : 'Error de catálogo.'); } }
    finally { if (alive.current && token === catalogSerial.current) setSearching(false); }
  }
  useEffect(() => {
    alive.current = true; heading.current?.focus();
    if (initialSaleId) void load(initialSaleId);
    void search(0);
    return () => { alive.current = false; serial.current++; catalogSerial.current++; };
    // Sólo abrir factura/catálogo: ninguna lectura genera POST.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSaleId, year]);
  function change<K extends keyof MayoristaForm>(key: K, value: MayoristaForm[K]) { setForm(current => ({ ...current, [key]: value })); setPrepared(null); setError(''); }
  function review(event: FormEvent) {
    event.preventDefault(); setPrepared(null); setError('');
    if (!detail || blocked || loading || saved || savingRef.current) return;
    try { setPrepared(prepareMayoristaSave(detail, form)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Revisa los campos.'); }
  }
  async function confirm() {
    if (!prepared || !detail || blocked || loading || saved || savingRef.current) return;
    savingRef.current = true; setSaving(true); setError('');
    try { await saveMayorista(prepared); if (alive.current) { setSaved(true); setPrepared(null); onSaved?.(); } }
    catch (cause) { if (alive.current) { setPrepared(null); setBlocked(true); setError(cause instanceof Error ? cause.message : 'Fallo de guardado. Recarga la factura antes de volver a intentarlo.'); } }
    finally { savingRef.current = false; if (alive.current) setSaving(false); }
  }
  const disabled = loading || saving || blocked || saved, invoice = detail?.invoice;
  const canEdit = invoice?.editable === true && invoice.identityConflict !== true && integer(invoice.baseCents);
  const fieldStyle = { display: 'block', width: '100%', minWidth: 0, marginTop: 4 } as const;
  return <section className="panel" aria-label="Editor de MAYORISTA" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <div className="row" style={{ justifyContent: 'space-between' }}><h2 tabIndex={-1} ref={heading}>Revisar Mayoristas · Víctor</h2><button type="button" className="btn small" disabled={saving} onClick={onClose}>Cerrar revisión</button></div>
    <p className="help">Sólo STAGING. La autorización la verifica el servidor para el owner activo; este panel no concede permisos ni crea sesiones. Seleccionar o buscar sólo lee, nunca guarda.</p>
    <p className="small">AUTO usa idCliente 1969, 1851 y 1967, como Facturación, en cualquier serie. ON incluye la factura y OFF la excluye de MAYORISTA. No se identifica por nombres. Sin coste manual: ESTIMADO, 92% BASE (margen 8%); no es compra acreditada ni cierre.</p>
    <form onSubmit={event => { event.preventDefault(); void search(0); }} className="row" aria-label="Buscar catálogo anual de facturas" style={{ alignItems: 'end', marginBottom: 12 }}>
      <label style={{ flex: '1 1 180px', minWidth: 0 }}>Catálogo anual {year} · cualquier factura, no sólo INST<input className="search" aria-label="Buscar factura en catálogo anual" type="search" maxLength={120} value={query} disabled={saving} onChange={event => setQuery(event.target.value)} style={fieldStyle} placeholder="Número, cliente o ID nativo…" /></label>
      <button className="btn small" type="submit" disabled={searching || saving}>{searching ? 'Buscando…' : 'Buscar en catálogo'}</button>
    </form>
    {catalogError && <p className="note" role="alert">{catalogError}</p>}
    <div className="tablewrap" style={{ maxHeight: 280 }}><table aria-label="Catálogo anual de facturas para MAYORISTA"><thead><tr><th>Factura / ID nativo</th><th>Fecha / serie</th><th>Cliente · idCliente</th><th>BASE sin IVA</th><th>Revisión</th></tr></thead><tbody>{catalog.map(item => <tr key={item.saleId}><td>{item.number}<div className="small muted">{item.saleId}</div></td><td>{item.date}<div className="small muted">{item.series || 'sin serie'}</div></td><td>{item.clientName || 'pendiente'}<div className="small muted">{item.idCliente ?? 'pendiente'}</div></td><td>{mayoristaMoney(item.baseCents)}</td><td><button type="button" className="btn small" disabled={saving || loading} aria-label={`Revisar factura ${item.number}`} onClick={() => void load(item.saleId)}>Revisar factura</button></td></tr>)}</tbody></table></div>
    {!searching && catalog.length === 0 && !catalogError && <p className="small muted">Sin facturas en esta página; no acredita ausencia de negocio ni libro completo.</p>}
    <div className="row" style={{ marginTop: 8, marginBottom: 16 }}><button type="button" className="btn small" disabled={page === 0 || searching || saving} onClick={() => void search(page - 1)}>Anterior</button><span className="small">Página {page + 1}</span><button type="button" className="btn small" disabled={!hasMore || searching || saving} onClick={() => void search(page + 1)}>Siguiente</button></div>
    {loading && <p role="status">Leyendo factura e historial…</p>}
    {error && <p className="note" role="alert">{error}</p>}
    {detail && invoice && <>
      <div className="note" aria-label="Factura seleccionada"><strong>{invoice.number} · {invoice.saleId}</strong><p>{invoice.date} · Serie {invoice.series || 'sin serie'} · {invoice.clientName || 'Cliente pendiente'} · idCliente {invoice.idCliente ?? 'pendiente'}</p><p>BASE sin IVA: <b>{mayoristaMoney(invoice.baseCents)}</b> · Versión actual {detail.current?.version ?? 0}</p><p className="small">Conciliación pendiente: esta revisión no añade importes a 299/devengo ni duplica personal o totales.</p></div>
      {!canEdit && <p className="note" role="alert">Factura en cuarentena o BASE pendiente: no se permite guardar. {invoice.quarantineReason}</p>}
      {saved ? <div role="status" className="note"><strong>Versión guardada. El informe visible todavía no se ha recargado.</strong><p>Recarga los bloques para ver el cálculo actualizado; se conserva el historial.</p><button type="button" className="btn primary" onClick={() => window.location.reload()}>Recargar bloques</button></div> : <form onSubmit={review} aria-label="Preparar revisión MAYORISTA">
        <fieldset disabled={disabled || !canEdit} style={{ border: 0, padding: 0, minWidth: 0 }}><legend className="small">Decisión y coste por factura · guardado manual de Víctor</legend>
          <label style={fieldStyle}>Modo MAYORISTA<select className="f" aria-label="Modo MAYORISTA" value={form.mode} onChange={event => change('mode', event.target.value)} style={fieldStyle}><option value="AUTO">AUTO · selector de Facturación</option><option value="ON">ON · incluir factura</option><option value="OFF">OFF · excluir factura</option></select></label>
          <label className="row" style={{ marginTop: 12 }}><input type="checkbox" aria-label="Usar coste manual real" checked={form.manual} onChange={event => change('manual', event.target.checked)} />Usar coste manual real · MANUAL (Víctor)</label>
          <p className="small muted">Desactivar envía manualCost=null: restaura el coste ESTIMADO 92% BASE si la factura sigue en MAYORISTA. No borra el historial. Un coste manual de 0,00 € sí se conserva.</p>
          {form.manual && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,220px),1fr))', gap: 12 }}>
            <label>Proveedor del coste real<select className="f" aria-label="Proveedor del coste real" value={form.supplier} onChange={event => change('supplier', event.target.value)} style={fieldStyle}><option value="">Selecciona proveedor</option>{Object.entries(suppliers).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            <label>Importe BASE sin IVA (€)<input className="search" aria-label="Importe BASE del coste manual" inputMode="decimal" type="text" maxLength={20} value={form.amount} onChange={event => change('amount', event.target.value)} style={fieldStyle} placeholder="0,00" /></label>
            <label>Fecha del coste real<input className="search" aria-label="Fecha del coste real" type="date" value={form.date} onChange={event => change('date', event.target.value)} style={fieldStyle} /></label>
            <label>Evidencia del coste real<textarea className="search" aria-label="Evidencia del coste real" maxLength={4000} rows={3} value={form.evidence} onChange={event => change('evidence', event.target.value)} style={fieldStyle} /></label>
          </div>}
          <label style={{ ...fieldStyle, marginTop: 12 }}>Motivo de la revisión<textarea className="search" aria-label="Motivo de la revisión MAYORISTA" maxLength={2000} rows={3} value={form.reason} onChange={event => change('reason', event.target.value)} style={fieldStyle} /></label>
          <button type="submit" className="btn" style={{ marginTop: 12 }}>Revisar resumen antes de guardar</button>
        </fieldset>
      </form>}
      {prepared && <div className="note" role="region" aria-label="Confirmar revisión MAYORISTA" style={{ marginTop: 12 }}><h3>Confirma expresamente esta nueva versión</h3><dl><dt>Factura / BASE sin IVA</dt><dd>{invoice.number} · {prepared.saleId} · {mayoristaMoney(invoice.baseCents)}</dd><dt>Modo</dt><dd>{prepared.mode}</dd><dt>Coste</dt><dd>{prepared.manualCost ? <>MANUAL (Víctor) · {mayoristaMoney(prepared.manualCost.amountCents)} BASE sin IVA · {suppliers[prepared.manualCost.supplier]} · {prepared.manualCost.date}</> : prepared.mode === 'OFF' || prepared.mode === 'AUTO' && !invoice.automaticMayorista ? 'Sin coste manual · factura fuera de MAYORISTA' : 'ESTIMADO · 92% BASE (margen 8%), sin coste real acreditado'}</dd>{prepared.manualCost && <><dt>Evidencia</dt><dd>{prepared.manualCost.evidence}</dd></>}<dt>Motivo</dt><dd>{prepared.reason}</dd><dt>Control de versión</dt><dd>Versión esperada {prepared.expectedVersion} · {prepared.expectedHash ? 'hash de lectura verificado' : 'sin versión anterior'}</dd></dl><p className="small">Actor y fecha de registro los fija el servidor para el owner activo, Víctor. Conciliación global pendiente.</p><div className="row"><button className="btn primary" type="button" disabled={saving || blocked} onClick={() => void confirm()}>{saving ? 'Guardando…' : 'Confirmar y guardar nueva versión'}</button><button type="button" className="btn" disabled={saving} onClick={() => setPrepared(null)}>Volver a editar</button></div></div>}
      <button type="button" className="btn small" style={{ marginTop: 12 }} disabled={loading || saving} onClick={() => void load(invoice.saleId)}>Recargar factura e historial</button>
      <details style={{ marginTop: 12 }}><summary>Historial conservado · {detail.history.length} versiones en esta lectura</summary>{detail.history.length === 0 && <p>Sin versiones manuales anteriores.</p>}<ul className="clean small">{detail.history.map(item => <li key={`${item.version}:${item.hash}`} style={{ marginBottom: 12 }}><strong>v{item.version} · {item.mode} · {item.actorLabel}</strong><div>{item.recordedAt}</div><div>{item.manualCost ? `MANUAL (Víctor) · ${mayoristaMoney(item.manualCost.amountCents)} BASE · ${suppliers[item.manualCost.supplier]} · ${item.manualCost.date}` : 'Sin coste manual; estimación según modo y selector'}</div>{item.manualCost && <div>Evidencia: {item.manualCost.evidence}</div>}<div>Motivo: {item.reason}</div></li>)}</ul>{detail.hasMore && <p className="small muted">Hay más historial; esta lectura no es el historial completo.</p>}</details>
    </>}
  </section>;
}
