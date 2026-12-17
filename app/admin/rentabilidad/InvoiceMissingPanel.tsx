'use client';

import { useEffect, useRef, useState } from 'react';
import type { InvoiceMatrixResponse, InvoiceMatrixRow, InvoicePermissionsResponse } from '@/lib/rentabilidad/invoice-types';

export const INVOICE_API = '/api/admin/rentabilidad/invoices';
export type InvoiceMissingRow = InvoiceMatrixRow;
export type InvoiceMissingResponse = InvoiceMatrixResponse;
type InvoiceReceipt = InvoiceMatrixRow['invoices'][number];
const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export function invoiceEstimateLabel(cents: string | null) {
  if (cents === null || !/^\d+$/.test(cents)) return 'Sin cuota conocida · revisar regla';
  const value = BigInt(cents);
  return `${(value / BigInt(100)).toLocaleString('es-ES')},${String(value % BigInt(100)).padStart(2, '0')} €`;
}
export function invoiceMissingMessage(row: InvoiceMissingRow) {
  return row.missing ? `Falta factura: ${row.providerLabel} · ${row.serviceMonth}` : row.notice;
}
/** Public UI only. A successful PDF upload is not a financial publication. */
export default function InvoiceMissingPanel({ period = '2026', compact = false, initialData }: { period?: string; compact?: boolean; initialData?: InvoiceMissingResponse }) {
  const [data, setData] = useState<InvoiceMissingResponse | null>(initialData ?? null);
  const [selected, setSelected] = useState<InvoiceMissingRow | null>(null);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(true), [replacement, setReplacement] = useState('');
  const [grantUser, setGrantUser] = useState(''), [grantReason, setGrantReason] = useState(''), [grantAllowed, setGrantAllowed] = useState(true);
  const [permissions, setPermissions] = useState<InvoicePermissionsResponse | null>(null);
  const lock = useRef(false), mounted = useRef(true);
  const retry = useRef<{ signature: string; requestId: string; operation?: 'annulment'; receiptId?: string; reason?: string } | null>(null);
  const operationController = useRef<AbortController | null>(null);
  const [annulment, setAnnulment] = useState<{ row: InvoiceMissingRow; invoice: InvoiceReceipt } | null>(null);
  const [annulmentReason, setAnnulmentReason] = useState(''), [annulmentConfirmed, setAnnulmentConfirmed] = useState(false);
  const [annulmentPdf, setAnnulmentPdf] = useState('');
  const year = /^20\d{2}/.test(period) ? period.slice(0, 4) : '2026';
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const selectedMonth = /^20\d{2}-\d{2}$/.test(period) ? period : null;
  async function load(signal?: AbortSignal) {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${INVOICE_API}?year=${encodeURIComponent(year)}`, { credentials: 'same-origin', cache: 'no-store', signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `No se pudo consultar la cobertura (${response.status}).`);
      if (result.schema !== 'rentabilidad-invoice-intake-v1' || !Array.isArray(result.rows) || String(result.year) !== year || typeof result.canUpload !== 'boolean') throw new Error('Respuesta de cobertura incompatible.');
      if (mounted.current && !signal?.aborted) setData(result);
    } catch (failure) { if (mounted.current && !signal?.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo consultar la cobertura.'); }
    finally { if (mounted.current && !signal?.aborted) setLoading(false); }
  }
  async function loadPermissions() {
    const response = await fetch(`${INVOICE_API}/permissions`, { credentials: 'same-origin', cache: 'no-store' });
    const result = await response.json();
    if (!response.ok || result.ok !== true || !Array.isArray(result.grants)) throw new Error(result.error ?? 'No se pudieron leer las autorizaciones.');
    if (mounted.current) setPermissions(result);
    return result as InvoicePermissionsResponse;
  }
  useEffect(() => {
    mounted.current = true; const controller = new AbortController();
    if (!initialData) void load(controller.signal);
    return () => { mounted.current = false; controller.abort(); operationController.current?.abort(); };
    // The coverage request never blocks the saved report or its tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);
  const rows = (data?.rows ?? []).filter(row => (!selectedMonth || row.serviceMonth === selectedMonth) && (!onlyMissing || row.missing || row.status === 'ESTIMADO' || row.status === 'PENDIENTE_PUBLICACION'));
  function choose(row: InvoiceMissingRow) {
    if (busy || lock.current || retry.current !== null) { setError('Hay una subida no confirmada o una anulación pendiente. Reintenta la misma operación y sus datos, o revisa la reserva; no inicies otra operación.'); return; }
    setSelected(row); setReplacement(''); setError('');
  }
  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected || annulment || !data?.canUpload || lock.current || retry.current?.operation === 'annulment') return;
    const form = new FormData(event.currentTarget), file = form.get('file');
    if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || file.size === 0 || file.size > 4 * 1024 * 1024) { setError('Adjunta un PDF de hasta 4 MB.'); return; }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      form.delete('confirmed');
      form.set('providerKey', selected.providerKey); form.set('serviceMonth', selected.serviceMonth);
      form.set('expectedVersion', String(selected.version));
      if (replacement) form.set('replacementInvoiceId', replacement);
      const lines = String(form.get('linesJson') ?? '').trim();
      if (!lines) form.delete('linesJson');
      else {
        const parsed: unknown = JSON.parse(lines);
        form.set('linesJson', JSON.stringify(Array.isArray(parsed) ? { humanVerified: true, currency: 'EUR', total: String(form.get('netAmount')), lines: parsed } : parsed));
      }
      for (const key of ['sourceCurrency', 'sourceNetAmount', 'exchangeRate', 'conversionReason']) if (!String(form.get(key) ?? '').trim()) form.delete(key);
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).map(n => n.toString(16).padStart(2, '0')).join('');
      const signature = JSON.stringify({ fileHash: hash, fields: Array.from(form.entries()).filter(([, value]) => typeof value === 'string').sort(([a], [b]) => a.localeCompare(b)) });
      if (retry.current && retry.current.signature !== signature) throw new Error('Hay una subida no confirmada con otros datos. Reintenta el mismo PDF y metadatos o recarga para revisar la reserva antes de iniciar otra operación.');
      retry.current ??= { signature, requestId: crypto.randomUUID() };
      form.set('requestId', retry.current.requestId);
      if (!mounted.current) return;
      const controller = new AbortController(); operationController.current = controller;
      const response = await fetch(INVOICE_API, { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      const result = await response.json();
      if (!response.ok || result.ok !== true) {
        // Only an explicit pre-reservation rejection permits changing the payload.
        // A transport failure or recoverable receipt retains the same requestId.
        if (response.status >= 400 && response.status < 500 && result.recoverable === false && !result.receiptId) retry.current = null;
        throw new Error(result.error ?? `Subida no confirmada (${response.status}). Reintenta con los mismos datos; no se generará otra petición.`);
      }
      if (!mounted.current) return;
      setNotice('Factura registrada y subida auditada. La presentación anterior sigue disponible; actualiza la publicación para incorporar la nueva fuente. REAL exige cobertura e importes verificados.');
      setSelected(null); setReplacement(''); retry.current = null; await load(operationController.current?.signal);
    } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'Subida no confirmada. Reintenta con los mismos datos.'); }
    finally { operationController.current = null; lock.current = false; if (mounted.current) setBusy(false); }
  }
  function startAnnulment(row: InvoiceMissingRow, invoice: InvoiceReceipt) {
    if (!data?.canUpload || !invoice.receiptId || invoice.receiptState !== 'ACTIVA' || busy || lock.current || retry.current) return;
    setSelected(null); setReplacement(''); setAnnulment({ row, invoice });
    setAnnulmentReason(''); setAnnulmentConfirmed(false); setError(''); setNotice(''); setAnnulmentPdf('');
  }
  async function annul(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!annulment || !data?.canUpload || lock.current || annulment.invoice.receiptState !== 'ACTIVA' || !annulment.invoice.receiptId) return;
    const receiptId = annulment.invoice.receiptId, reason = annulmentReason.trim();
    if (reason.length < 3 || reason.length > 1000 || !annulmentConfirmed) { setError('Escribe un motivo de 3 a 1000 caracteres y confirma la anulación.'); return; }
    const signature = JSON.stringify({ operation: 'annulment', receiptId, reason });
    if (retry.current && (retry.current.operation !== 'annulment' || retry.current.signature !== signature)) { setError('Hay una operación no confirmada. Reintenta la misma recepción con el mismo UUID y motivo; no inicies otra acción.'); return; }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    const controller = new AbortController(); operationController.current = controller;
    try {
      retry.current ??= { signature, requestId: crypto.randomUUID(), operation: 'annulment', receiptId, reason };
      const requestId = retry.current.requestId;
      const response = await fetch(`${INVOICE_API}/${encodeURIComponent(receiptId)}/annul`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, reason }),
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true || result.status !== 'ANULADA' || result.receiptId !== receiptId || result.requestId !== requestId || result.pendingPublication !== true || typeof result.authenticatedWebUrl !== 'string' || !/^https:\/\//i.test(result.authenticatedWebUrl)) throw new Error(result.error ?? 'Respuesta de anulación no confirmada o incompatible.');
      if (!mounted.current || controller.signal.aborted) return;
      setNotice(`Recepción ANULADA, sin borrado. El PDF se conserva en _anuladas.${result.restoredInvoiceId ? ` Se ha restaurado la factura sustituida ${result.restoredInvoiceId} a su estado anterior, no necesariamente imputable.` : ''} Los derivados siguen pendientes de publicación; no se certifica REAL automáticamente.`);
      setData(current => current ? { ...current, rows: current.rows.map(row => row.invoices.some(invoice => invoice.receiptId === receiptId) ? {
        ...row, status: 'PENDIENTE_PUBLICACION', notice: 'Anulación confirmada; cobertura pendiente de refrescar y derivados pendientes de publicación.',
        invoices: row.invoices.map(invoice => invoice.receiptId === receiptId ? { ...invoice, imputable: false, authenticatedWebUrl: result.authenticatedWebUrl, receiptState: 'ANULADA', annulmentReason: reason } : invoice),
      } : row) } : current);
      setAnnulmentPdf(result.authenticatedWebUrl); setAnnulment(null); setAnnulmentReason(''); setAnnulmentConfirmed(false);
      retry.current = null; await load(controller.signal);
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted) setError(`${failure instanceof Error ? failure.message : 'Anulación no confirmada.'} Operación recuperable o pendiente de revisión: reintenta esta recepción con el mismo UUID y motivo. No inicies otra operación ni asumas que ya está ANULADA.`);
    } finally { operationController.current = null; lock.current = false; if (mounted.current) setBusy(false); }
  }
  function receiptDetails(row: InvoiceMissingRow) {
    return row.invoices.length > 0 && <details className="small"><summary>Documentos y recepciones ({row.invoices.length})</summary><ul>{row.invoices.map(invoice => <li key={invoice.id}>
      <b>{invoice.number}</b> · {invoice.date} · {invoice.imputable ? 'imputable' : 'no imputable'}
      {invoice.authenticatedWebUrl && /^https:\/\//i.test(invoice.authenticatedWebUrl) && <> · <a href={invoice.authenticatedWebUrl} target="_blank" rel="noopener noreferrer">Ver PDF autenticado</a></>}
      {invoice.receiptId ? <><div>Recepción {invoice.receiptId} · {invoice.receiptState ?? 'Estado pendiente de revisión'}</div>
        {invoice.annulmentReason && <div>Motivo de anulación: {invoice.annulmentReason}</div>}
        {(invoice.annulmentActorId !== undefined || invoice.annulmentAt) && <div>{invoice.annulmentActorId !== undefined ? `Actor ${invoice.annulmentActorId}` : 'Fecha de anulación'}{invoice.annulmentAt ? ` · ${invoice.annulmentAt}` : ''}</div>}
        {invoice.receiptState === 'ANULADA' && <div>Sin borrado: PDF conservado en _anuladas; derivados pendientes de publicación.</div>}
        {invoice.receiptState === 'ANULACION_PENDIENTE' && <div>Anulación pendiente de revisión; no iniciar otra anulación para esta recepción.</div>}
        {data?.canUpload && invoice.receiptState === 'ACTIVA' && !busy && !lock.current && retry.current === null && <button type="button" className="btn small" onClick={() => startAnnulment(row, invoice)}>Anular recepción</button>}
      </> : <div>Documento nativo/legado sin recepción: no anulable desde este panel.</div>}
    </li>)}</ul></details>;
  }
  async function grant(event: React.FormEvent) {
    event.preventDefault(); if (!data?.canManagePermissions || lock.current || retry.current !== null || !/^\d+$/.test(grantUser)) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const current = await loadPermissions();
      const expectedVersion = current.grants.find(g => g.userId === Number(grantUser))?.version ?? 0;
      const response = await fetch(`${INVOICE_API}/permissions`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: Number(grantUser), allowed: grantAllowed, reason: grantReason, expectedVersion }) });
      const result = await response.json(); if (!response.ok || result.ok !== true) throw new Error(result.error ?? 'No se pudo guardar la autorización.');
      setNotice(grantAllowed ? 'Autorización registrada para el usuario existente.' : 'Autorización revocada. El servidor vuelve a comprobarla en cada operación.');
      setGrantUser(''); setGrantReason(''); await loadPermissions();
    } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'No se pudo guardar la autorización.'); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  return <section className="panel" aria-label="Facturas que faltan" style={{ margin: '16px 0' }}>
    <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <h2>Facturas que faltan</h2>
      {compact ? <a className="btn small" href={`/admin/rentabilidad/facturas-faltantes?year=${year}`}>Ver proveedor × mes</a> : <label><input type="checkbox" checked={onlyMissing} onChange={event => setOnlyMissing(event.target.checked)} /> Sólo pendientes</label>}
    </div>
    <p className="small muted">El mes se calcula como ESTIMADO con la última cuota conocida o la regla del contrato. Una factura que falta no bloquea Rentabilidad. Diciembre permanece abierto.</p>
    {loading && <p role="status" className="small">Consultando facturas; el informe sigue disponible…</p>}
    {error && <p role="alert" className="small" style={{ color: '#b91c1c' }}>{error}</p>}
    {notice && <p role="status" className="small">{notice}</p>}
    {annulmentPdf && <p className="small"><a href={annulmentPdf} target="_blank" rel="noopener noreferrer">Ver PDF conservado en _anuladas (autenticado)</a></p>}
    {!loading && data && rows.length === 0 && <p className="small">No hay avisos en este filtro.</p>}
    {compact ? <>{rows.slice(0, 6).map(row => <div key={`${row.providerKey}:${row.serviceMonth}`} className="row" style={{ justifyContent: 'space-between', padding: '8px 0', gap: 12 }}>
      <div><b>{invoiceMissingMessage(row)}</b><div className="small">{row.status} · {invoiceEstimateLabel(row.estimatedAmountCents)}{row.estimateBasis ? ` · ${row.estimateBasis}` : ''}</div>{receiptDetails(row)}</div>
      <button type="button" className="btn small" disabled={!data?.canUpload || busy || retry.current !== null} onClick={() => { if (annulment) { setError('Hay una anulación abierta. Confirma o cancela antes de adjuntar; si está pendiente, reintenta la misma operación o solicita revisión.'); return; } choose(row); }}>Adjuntar factura</button>
    </div>)}{rows.length > 6 && <a href={`/admin/rentabilidad/facturas-faltantes?year=${year}`}>Ver los {rows.length} avisos del filtro</a>}</> : <div style={{ overflowX: 'auto' }}><table className="tbl"><thead><tr><th>Proveedor</th>{months.map((month, i) => <th key={month}>{monthNames[i]}{i === 11 ? ' · abierto' : ''}</th>)}</tr></thead><tbody>
      {[...new Map((data?.rows ?? []).map(row => [row.providerKey, row.providerLabel])).entries()].map(([key, label]) => <tr key={key}><th>{label}</th>{months.map(month => {
        const row = rows.find(item => item.providerKey === key && item.serviceMonth === month);
        return <td key={month}>{row ? <><span className="small">{row.status}</span><div className="small" title={row.estimateBasis ?? undefined}>{invoiceEstimateLabel(row.estimatedAmountCents)}</div><div className="small">{invoiceMissingMessage(row)}</div>{receiptDetails(row)}{row.status !== 'NO_APLICA' && <button className="btn small" type="button" disabled={!data?.canUpload || busy || retry.current !== null} onClick={() => { if (annulment) { setError('Hay una anulación abierta. Confirma o cancela antes de adjuntar; si está pendiente, reintenta la misma operación o solicita revisión.'); return; } choose(row); }}>Adjuntar factura</button>}</> : '—'}</td>;
      })}</tr>)}
    </tbody></table></div>}
    {selected && <form onSubmit={upload} className="panel" aria-label="Adjuntar factura" style={{ marginTop: 16 }}>
      <h3>Adjuntar factura · {selected.providerLabel} · {selected.serviceMonth}</h3>
      {receiptDetails(selected)}
      <p className="small">Sólo el panel escribe en OneDrive, en el espacio aislado de staging por proveedor/año/mes. Confirma los datos de la factura, no los del movimiento bancario.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label>PDF, hasta 4 MB <input name="file" type="file" accept="application/pdf,.pdf" required /></label>
        <label>Nº factura <input name="invoiceNumber" required maxLength={120} defaultValue={selected.providerKey === 'DACAST' ? '231328' : ''} /></label>
        <label>Fecha de emisión <input name="invoiceDate" type="date" required /></label>
        <label>Base sin IVA, EUR <input name="netAmount" placeholder="1074.47" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" required /></label>
      </div>
      <label>Sustituir documento anterior <select value={replacement} onChange={event => setReplacement(event.target.value)}><option value="">No sustituir</option>{selected.invoices.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.number} · {invoice.date}{invoice.imputable ? '' : ' · no imputable'}</option>)}</select></label>
      {replacement && <p className="small">El anterior se conserva y queda anulado/no imputable sólo al confirmar la sustitución. No se borra.</p>}
      <label>Desglose verificado, JSON opcional <textarea name="linesJson" rows={3} placeholder={'[{"description":"Servicio","netAmount":"100.00","reference":"identidad exacta"}]'} /></label>
      <p className="small muted">Sin desglose completo y cuadrado, el PDF no certifica las líneas como REAL. El total del desglose debe coincidir con la base EUR.</p>
      <details><summary>Factura en USD: contravalor EUR acreditado</summary><label>Moneda original <select name="sourceCurrency"><option value="">EUR</option><option value="USD">USD</option></select></label><label>Base USD <input name="sourceNetAmount" inputMode="decimal" /></label><label>Cambio USD → EUR <input name="exchangeRate" inputMode="decimal" /></label><label>Justificación del contravalor <input name="conversionReason" maxLength={1000} /></label></details>
      <label>Motivo <textarea name="reason" minLength={3} maxLength={1000} required rows={2} /></label>
      <label><input type="checkbox" name="confirmed" value="true" required /> He comprobado proveedor, base y periodo de servicio {selected.serviceMonth}.</label>
      <div className="row"><button type="submit" className="btn" disabled={busy}>{busy ? 'Registrando factura…' : 'Guardar factura'}</button><button type="button" className="btn ghost" disabled={busy || retry.current !== null} onClick={() => { setSelected(null); setReplacement(''); }}>Cancelar</button></div>
    </form>}
    {annulment && !selected && <form onSubmit={annul} className="panel" aria-label="Anular recepción" style={{ marginTop: 16 }}>
      <h3>Anular recepción · {annulment.invoice.number} · {annulment.row.providerLabel} · {annulment.row.serviceMonth}</h3>
      <p className="small">La nueva recepción quedará ANULADA, sin borrar el PDF: se conservará en _anuladas. Si sustituyó otra factura, se restaura su estado anterior, no se fuerza a imputable (por ejemplo, 231001 puede seguir no imputable). Los derivados quedan pendientes de publicación; anular no certifica REAL.</p>
      {retry.current?.operation === 'annulment' && <p role="status" className="small">Anulación no confirmada: conserva UUID {retry.current.requestId} y el mismo motivo. Reintenta o solicita revisión de esta recepción; no canceles para iniciar otra operación.</p>}
      <label>Motivo de anulación <textarea name="annulmentReason" minLength={3} maxLength={1000} required rows={3} value={annulmentReason} readOnly={busy || retry.current?.operation === 'annulment'} onChange={event => setAnnulmentReason(event.target.value)} /></label>
      <label><input type="checkbox" required checked={annulmentConfirmed} disabled={busy} onChange={event => setAnnulmentConfirmed(event.target.checked)} /> He comprobado que esta recepción debe anularse; el PDF se conservará en _anuladas.</label>
      <div className="row"><button type="submit" className="btn" disabled={!data?.canUpload || busy || !annulmentConfirmed || annulmentReason.trim().length < 3 || annulmentReason.trim().length > 1000}>{busy ? 'Anulando recepción…' : retry.current?.operation === 'annulment' ? 'Reintentar la misma anulación' : 'Confirmar anulación'}</button><button type="button" className="btn ghost" disabled={busy || retry.current !== null} onClick={() => { if (lock.current || retry.current) return; setAnnulment(null); setAnnulmentReason(''); setAnnulmentConfirmed(false); }}>Cancelar</button></div>
    </form>}
    {!compact && data?.canManagePermissions && <details style={{ marginTop: 16 }}><summary>Autorizar o revocar carga de facturas</summary>
      <p className="small">Sólo usuarios existentes. No crea usuarios ni sesiones; motivo y versión quedan registrados.</p>
      <button className="btn small" type="button" disabled={busy || retry.current !== null} onClick={() => { void loadPermissions().catch(e => setError(e instanceof Error ? e.message : 'No se pudieron leer permisos.')); }}>Consultar autorizaciones</button>
      {permissions && <ul>{permissions.grants.map(g => <li key={g.userId}>Usuario {g.userId} · {g.allowed ? 'Autorizado' : 'Revocado'} · v{g.version} · actor {g.actorId} · {g.createdAt}</li>)}</ul>}
      <form onSubmit={grant} className="row" style={{ flexWrap: 'wrap', gap: 12 }}><label>ID usuario existente <input value={grantUser} onChange={event => setGrantUser(event.target.value)} inputMode="numeric" required /></label><label>Motivo <input value={grantReason} onChange={event => setGrantReason(event.target.value)} minLength={3} maxLength={1000} required /></label><label><input type="checkbox" checked={grantAllowed} onChange={event => setGrantAllowed(event.target.checked)} /> Autorizar (desmarcar para revocar)</label><button className="btn small" disabled={busy || retry.current !== null}>Guardar permiso</button></form>
    </details>}
    {!data?.canUpload && data && <p className="small muted">Tu permiso permite consultar. Adjuntar requiere SUPER_ADMIN o autorización de Víctor.</p>}
  </section>;
}
