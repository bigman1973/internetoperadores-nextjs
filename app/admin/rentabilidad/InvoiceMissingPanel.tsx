'use client';

import { useEffect, useRef, useState } from 'react';
import type { InvoiceMatrixResponse, InvoiceMatrixRow, InvoicePermissionsResponse } from '@/lib/rentabilidad/invoice-types';

export const INVOICE_API = '/api/admin/rentabilidad/invoices';
export type InvoiceMissingRow = InvoiceMatrixRow;
export type InvoiceMissingResponse = InvoiceMatrixResponse;
type InvoiceReceipt = InvoiceMatrixRow['invoices'][number];
type InvoiceDestinationView = { site: { name: string; webUrl: string }; library: { name: string; webUrl: string }; folderPath: string; folderExists: boolean };
const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export function invoiceEstimateLabel(cents: string | null) {
  if (cents === null || !/^\d+$/.test(cents)) return 'Sin cuota conocida · revisar regla';
  const value = BigInt(cents);
  return `${(value / BigInt(100)).toLocaleString('es-ES')},${String(value % BigInt(100)).padStart(2, '0')} €`;
}
export function invoiceMissingMessage(row: InvoiceMissingRow) {
  if (row.missing) return `Falta factura: ${row.providerLabel} · ${row.serviceMonth}`;
  if (row.invoices.some(invoice => invoice.receiptState === 'ANULACION_PENDIENTE')) return 'Anulación pendiente de revisión. Reintenta la misma anulación o solicita ayuda.';
  if (row.notice.startsWith('Anulación confirmada')) return 'Factura anulada. Actualiza el informe para revisar los importes.';
  if (row.status === 'PENDIENTE_PUBLICACION') return 'Factura recibida. Actualiza el informe para incorporar sus datos.';
  if (row.status === 'ESTIMADO') return row.notice.includes('integración documental') ? 'Factura recibida. Revisa que sus datos estén incorporados al informe.' : 'Factura recibida. Comprueba el importe y el mes del servicio.';
  return row.status === 'REAL' ? 'Factura verificada e incorporada al informe.' : 'No se espera factura este mes.';
}
export function invoiceStatusLabel(status: InvoiceMissingRow['status']) {
  return ({ NO_APLICA: 'No corresponde', ESTIMADO: 'Importe orientativo', PENDIENTE_PUBLICACION: 'Pendiente de actualizar', REAL: 'Verificado' })[status] ?? 'Revisar factura';
}
export function invoiceBasisLabel(basis: string | null) {
  if (!basis) return '';
  if (basis === 'ULTIMA_CUOTA_CONOCIDA_SERVICIO_ANTERIOR' || basis === 'LAST_KNOWN') return 'Última cuota conocida';
  if (basis.startsWith('DECLARACION_USUARIO_6650_EUR_ANUAL_DESDE_AGOSTO')) return 'Cuota anual indicada: 6.650,00 €; repartida por meses desde agosto';
  return 'Importe previsto según el contrato';
}
export function invoiceAmountLabel(cents: string | null) {
  return cents === null || !/^\d+$/.test(cents) ? 'Importe no disponible' : invoiceEstimateLabel(cents);
}
export function invoiceErrorLabel(message: string) {
  if (/INVOICE_[A-Z_]*(?:DUPLICATE|DUPLICATED)/.test(message)) return 'La factura puede estar duplicada. Revisa los documentos antes de adjuntarla otra vez.';
  if (/INVOICE_[A-Z_]*VERSION_[A-Z_]*/.test(message)) return 'Los datos han cambiado. Revisa la factura actual antes de continuar.';
  if (/[A-Z][A-Z0-9]*_[A-Z0-9_]+|\b(?:UUID|JSON|Graph|staging|REAL|CAS|SQL|OCR)\b|[→×]|\b(?:derivados|metadatos|imputable)\b/.test(message)) return 'No se ha confirmado la operación. Reintenta con la misma factura y los mismos datos, o solicita ayuda; no inicies otra operación.';
  return message;
}
function invoiceMonthLabel(month: string) {
  const index = Number(month.slice(5, 7)) - 1;
  return monthNames[index] ? `${monthNames[index]} ${month.slice(0, 4)}` : 'Mes pendiente de revisar';
}
function invoiceTone(row: InvoiceMissingRow) {
  return row.status === 'REAL' ? 'green' : row.status === 'NO_APLICA' ? 'neutral' : row.missing ? 'red' : 'amber';
}
function invoiceDestinationUrl(value: unknown) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.sharepoint.com') && !url.port && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
export function invoiceDestinationPathLabel(path: string) {
  return path.replace(/^STAGING_FINANZAS_NO_CONTABILIZAR\//, 'Espacio de pruebas sin contabilizar / ').replace(/\{proveedor\}/g, 'proveedor').replace(/\{año_servicio\}/g, 'año del servicio').replace(/\{mes_servicio\}/g, 'mes del servicio').replace(/\//g, ' / ').replace(/ +/g, ' ');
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
  const [destination, setDestination] = useState<InvoiceDestinationView | null>(null);
  const [destinationLoading, setDestinationLoading] = useState(false), [destinationError, setDestinationError] = useState('');
  const destinationController = useRef<AbortController | null>(null);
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
  async function checkDestination() {
    if (destinationController.current) return;
    const controller = new AbortController(); destinationController.current = controller;
    setDestinationLoading(true); setDestinationError('');
    try {
      const response = await fetch(`${INVOICE_API}/destination`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
      const result = await response.json();
      if (!response.ok || result.ok !== true || result.stagingOnly !== true || typeof result.site?.name !== 'string' || typeof result.library?.name !== 'string' || !invoiceDestinationUrl(result.site?.webUrl) || !invoiceDestinationUrl(result.library?.webUrl) || new URL(result.site.webUrl).hostname !== new URL(result.library.webUrl).hostname || typeof result.folderPath !== 'string' || !/^STAGING_FINANZAS_NO_CONTABILIZAR\/Facturas(?:\/|$)/.test(result.folderPath) || typeof result.folderExists !== 'boolean') throw new Error('Destino no confirmado');
      if (mounted.current && !controller.signal.aborted) setDestination(result);
    } catch {
      if (mounted.current && !controller.signal.aborted) setDestinationError('No se pudo comprobar la carpeta. Reintenta.');
    } finally {
      destinationController.current = null;
      if (mounted.current && !controller.signal.aborted) setDestinationLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true; const controller = new AbortController();
    if (!initialData) void load(controller.signal);
    return () => { mounted.current = false; controller.abort(); operationController.current?.abort(); destinationController.current?.abort(); };
    // The coverage request never blocks the saved report or its tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year]);
  const periodRows = (data?.rows ?? []).filter(row => !selectedMonth || row.serviceMonth === selectedMonth);
  const rows = periodRows.filter(row => !onlyMissing || row.missing || row.status === 'ESTIMADO' || row.status === 'PENDIENTE_PUBLICACION');
  const indicators = [
    { label: 'Facturas que faltan', count: periodRows.filter(row => row.missing).length, tone: 'red' },
    { label: 'Importes por revisar', count: periodRows.filter(row => !row.missing && row.status === 'ESTIMADO').length, tone: 'amber' },
    { label: 'Pendientes de actualizar', count: periodRows.filter(row => row.status === 'PENDIENTE_PUBLICACION').length, tone: 'amber' },
    { label: 'Meses verificados', count: periodRows.filter(row => row.status === 'REAL').length, tone: 'green' },
  ];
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
      setNotice('Factura guardada. Actualiza el informe para incorporar sus datos; el importe sólo será verificado tras comprobar el desglose y el mes del servicio.');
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
      setNotice(`Factura anulada; el PDF se conserva.${result.restoredInvoiceId ? ' La factura sustituida vuelve a su estado anterior; puede seguir sin contar en el coste.' : ''} Actualiza el informe; la anulación no verifica importes.`);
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
    return row.invoices.length > 0 && <><div className="small">{row.notice.includes('Coste conocido pendiente:') || row.notice.includes('Nueva línea:') ? row.notice : null}</div><details className="small"><summary>Ver facturas y documentos ({row.invoices.length})</summary><ul>{row.invoices.map(invoice => <li key={invoice.id}>
      <b>{invoice.number}</b> · {invoice.date} · {invoice.imputable ? 'Cuenta en el coste' : 'No cuenta en el coste'}
      {invoice.authenticatedWebUrl && /^https:\/\//i.test(invoice.authenticatedWebUrl) && <> · <a href={invoice.authenticatedWebUrl} target="_blank" rel="noopener noreferrer">Ver PDF autenticado</a></>}
      {invoice.receiptId ? <><div>{invoice.receiptState === 'ACTIVA' ? 'Factura activa' : invoice.receiptState === 'ANULADA' ? 'Factura anulada' : 'Estado pendiente de revisión'}</div>
        {invoice.annulmentReason && <div>Motivo de anulación: {invoice.annulmentReason}</div>}
        {(invoice.annulmentActorId !== undefined || invoice.annulmentAt) && <div>Anulación registrada{invoice.annulmentAt ? ` · ${invoice.annulmentAt}` : ''}</div>}
        {invoice.receiptState === 'ANULADA' && <div>El PDF se conserva. Actualiza el informe para revisar el coste.</div>}
        {invoice.receiptState === 'ANULACION_PENDIENTE' && <div>Anulación pendiente de revisión. Reintenta la misma anulación o solicita ayuda; no inicies otra.</div>}
        {data?.canUpload && invoice.receiptState === 'ACTIVA' && !busy && !lock.current && retry.current === null && <button type="button" className="btn small" onClick={() => startAnnulment(row, invoice)}>Anular factura</button>}
      </> : <div>Documento anterior: no se puede anular desde aquí. Solicita su revisión.</div>}
    </li>)}</ul></details></>;
  }
  async function grant(event: React.FormEvent) {
    event.preventDefault(); if (!data?.canManagePermissions || lock.current || retry.current !== null || !/^\d+$/.test(grantUser)) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const current = await loadPermissions();
      const expectedVersion = current.grants.find(g => g.userId === Number(grantUser))?.version ?? 0;
      const response = await fetch(`${INVOICE_API}/permissions`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: Number(grantUser), allowed: grantAllowed, reason: grantReason, expectedVersion }) });
      const result = await response.json(); if (!response.ok || result.ok !== true) throw new Error(result.error ?? 'No se pudo guardar la autorización.');
      setNotice(grantAllowed ? 'Autorización guardada para el usuario existente.' : 'Autorización revocada. Se comprobará el permiso antes de cada operación.');
      setGrantUser(''); setGrantReason(''); await loadPermissions();
    } catch (failure) { if (mounted.current) setError(failure instanceof Error ? failure.message : 'No se pudo guardar la autorización.'); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  return <section className="panel invoice-missing" aria-label="Facturas que faltan" style={{ margin: '16px 0', color: '#2D2A26', fontFamily: "'IO Roboto', Roboto, sans-serif", minWidth: 0 }}>
    <style>{`
      .invoice-missing .invoice-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0}
      .invoice-missing .invoice-kpis div{border:1px solid #d6d3d1;border-left:4px solid #FF5300;border-radius:6px;padding:10px;min-width:0}
      .invoice-missing .invoice-kpis dt{font-size:13px}.invoice-missing .invoice-kpis dd{font-size:24px;font-weight:700;margin:4px 0 0}
      .invoice-missing .invoice-status{display:inline-block;padding:3px 7px;border-radius:4px;font-weight:600}
      .invoice-missing [data-tone=green]{color:#166534;background:#f0fdf4}.invoice-missing [data-tone=amber]{color:#92400e;background:#fffbeb}
      .invoice-missing [data-tone=red]{color:#991b1b;background:#fef2f2}.invoice-missing [data-tone=neutral]{color:#2D2A26;background:#f5f5f4}
      .invoice-missing .invoice-amount{font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums;margin:5px 0}
      .invoice-missing .invoice-table-scroll{max-width:100%;overflow-x:auto;overscroll-behavior-inline:contain}
      .invoice-missing .invoice-table{width:100%;border-collapse:collapse}.invoice-missing .invoice-table caption{text-align:left;margin:6px 0 10px;font-size:13px}
      .invoice-missing .invoice-table th,.invoice-missing .invoice-table td{vertical-align:top;padding:10px;border-bottom:1px solid #d6d3d1;text-align:left}
      .invoice-missing .invoice-matrix td{min-width:155px}.invoice-missing .invoice-matrix th:first-child{position:sticky;left:0;z-index:1;background:white;min-width:140px}
      .invoice-missing details{margin:8px 0}.invoice-missing summary{cursor:pointer;padding:8px 0}.invoice-missing li{margin-bottom:12px;overflow-wrap:anywhere}
      .invoice-missing .btn{min-height:44px;white-space:normal;color:#2D2A26}.invoice-missing .btn.primary{background:#FF5300;border-color:#FF5300;color:#2D2A26;font-weight:700}
      .invoice-missing form label{display:flex;flex-direction:column;gap:6px;margin:10px 0;min-width:0;max-width:100%}
      .invoice-missing form .invoice-check{display:block}.invoice-missing input,.invoice-missing select,.invoice-missing textarea{max-width:100%;min-width:0;box-sizing:border-box;font:inherit}
      .invoice-missing input:not([type=checkbox]),.invoice-missing select,.invoice-missing textarea{min-height:44px;padding:8px;border:1px solid #a8a29e;border-radius:4px}
      .invoice-missing .invoice-warning{padding:10px;border-left:4px solid #FF5300;border-radius:4px;overflow-wrap:anywhere}
      .invoice-missing :is(button,a,input,select,textarea,summary,[tabindex]):focus-visible{outline:2px solid #FF5300;outline-offset:3px}
      @media(max-width:700px){.invoice-missing .invoice-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.invoice-missing .invoice-table th,.invoice-missing .invoice-table td{padding:8px}.invoice-missing .invoice-compact{min-width:510px}.invoice-missing form .row{flex-wrap:wrap}.invoice-missing form .row>label{flex:1 1 180px}.invoice-missing h3{overflow-wrap:anywhere}}
    `}</style>
    <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <h2>Facturas que faltan</h2>
      {compact ? <a className="btn small" href={`/admin/rentabilidad/facturas-faltantes?year=${year}`}>Ver todos los proveedores y meses</a> : <label><input type="checkbox" checked={onlyMissing} onChange={event => setOnlyMissing(event.target.checked)} /> Destacar pendientes</label>}
    </div>
    <p>Comprueba qué facturas faltan y adjunta el PDF del proveedor y mes indicados. Los importes orientativos siguen visibles; una factura pendiente no bloquea el informe.</p>
    {data && <dl className="invoice-kpis" aria-label="Estado de las facturas del periodo">{indicators.map(indicator => <div key={indicator.label} data-tone={indicator.count > 0 ? indicator.tone : 'neutral'}><dt>{indicator.label}</dt><dd>{indicator.count}</dd></div>)}</dl>}
    <p className="small muted">{selectedMonth ? `Mes del servicio: ${invoiceMonthLabel(selectedMonth)}.` : `Año del servicio: ${year}.`} Los importes son sin IVA y se basan en la última cuota conocida o el contrato. Diciembre permanece abierto.</p>
    {loading && <p role="status" className="small">Consultando facturas; el informe sigue disponible…</p>}
    {error && <p role="alert" className="small invoice-warning" data-tone="red">{invoiceErrorLabel(error)}</p>}
    {notice && <p role="status" className="small invoice-warning" data-tone="amber">{notice}</p>}
    {annulmentPdf && <p className="small"><a href={annulmentPdf} target="_blank" rel="noopener noreferrer">Ver PDF de la factura anulada</a></p>}
    {!loading && data && rows.length === 0 && <p className="small">No hay facturas pendientes en este periodo. Los importes conocidos siguen disponibles en la tabla.</p>}
    {compact ? <><div className="invoice-table-scroll" role="region" aria-label="Facturas pendientes por proveedor y mes" tabIndex={0}><table className="invoice-table invoice-compact"><caption>Facturas pendientes. Desplaza la tabla para ver todas las columnas.</caption><thead><tr><th scope="col">Proveedor y mes</th><th scope="col">Importe orientativo</th><th scope="col">Qué hacer</th></tr></thead><tbody>{rows.slice(0, 6).map(row => <tr key={`${row.providerKey}:${row.serviceMonth}`}>
      <th scope="row">{row.providerLabel}<div className="small">{invoiceMonthLabel(row.serviceMonth)}</div></th>
      <td><span className="small invoice-status" data-tone={invoiceTone(row)}>{invoiceStatusLabel(row.status)}</span><div className="invoice-amount">{invoiceAmountLabel(row.estimatedAmountCents)}</div>{row.estimateBasis && <div className="small">{invoiceBasisLabel(row.estimateBasis)}</div>}</td>
      <td><div className="small">{invoiceMissingMessage(row)}</div>{receiptDetails(row)}<button type="button" className="btn small" aria-label={`Adjuntar el PDF · ${row.providerLabel}, ${invoiceMonthLabel(row.serviceMonth)}`} disabled={!data?.canUpload || busy || retry.current !== null} onClick={() => { if (annulment) { setError('Hay una anulación abierta. Confirma o cancela antes de adjuntar; si está pendiente, reintenta la misma operación o solicita revisión.'); return; } choose(row); }}>Adjuntar factura</button></td>
    </tr>)}</tbody></table></div>{rows.length > 6 && <a href={`/admin/rentabilidad/facturas-faltantes?year=${year}`}>Ver los {rows.length} avisos del filtro</a>}</> : <div className="invoice-table-scroll" role="region" aria-label="Facturas por proveedor y mes" tabIndex={0}><table className="invoice-table invoice-matrix"><caption>Importes orientativos por proveedor y mes. Desplaza la tabla para ver el año completo; abre el detalle para consultar los documentos.</caption><thead><tr><th>Proveedor</th>{months.map((month, i) => <th key={month}>{monthNames[i]}{i === 11 ? ' · abierto' : ''}</th>)}</tr></thead><tbody>
      {[...new Map((data?.rows ?? []).map(row => [row.providerKey, row.providerLabel])).entries()].map(([key, label]) => <tr key={key}><th>{label}</th>{months.map(month => {
        const row = periodRows.find(item => item.providerKey === key && item.serviceMonth === month);
        const needsAction = row && rows.includes(row);
        return <td key={month}>{row ? <><span className="small invoice-status" data-tone={invoiceTone(row)}>{invoiceStatusLabel(row.status)}</span><div className="invoice-amount">{invoiceAmountLabel(row.estimatedAmountCents)}</div>{row.estimateBasis && <div className="small">{invoiceBasisLabel(row.estimateBasis)}</div>}{receiptDetails(row)}{needsAction && <><div className="small">{invoiceMissingMessage(row)}</div>{row.status !== 'NO_APLICA' && <button className="btn small" type="button" aria-label={`Adjuntar el PDF · ${row.providerLabel}, ${invoiceMonthLabel(month)}`} disabled={!data?.canUpload || busy || retry.current !== null} onClick={() => { if (annulment) { setError('Hay una anulación abierta. Confirma o cancela antes de adjuntar; si está pendiente, reintenta la misma operación o solicita revisión.'); return; } choose(row); }}>Adjuntar factura</button>}</>}</> : 'Sin datos'}</td>;
      })}</tr>)}
    </tbody></table></div>}
    <details><summary>Dónde se guardan las facturas</summary>
      <p className="small">Los documentos se guardan en el espacio de pruebas, sin contabilizarlos. Comprobar la carpeta no crea carpetas ni sube archivos.</p>
      <button className="btn small" type="button" disabled={destinationLoading} onClick={() => { void checkDestination(); }}>{destinationLoading ? 'Comprobando carpeta…' : 'Comprobar carpeta'}</button>
      {destinationError && <p role="alert" className="small invoice-warning" data-tone="red">{destinationError}</p>}
      {destination && <div aria-label="Carpeta de las facturas"><p className="small">Sitio: <a href={destination.site.webUrl} target="_blank" rel="noopener noreferrer">{destination.site.name}</a></p><p className="small">Biblioteca: <a href={destination.library.webUrl} target="_blank" rel="noopener noreferrer">{destination.library.name}</a></p><p className="small" style={{ overflowWrap: 'anywhere' }}>Ruta: {invoiceDestinationPathLabel(destination.folderPath)}</p><p role="status" className="small" data-tone={destination.folderExists ? 'green' : 'amber'}>{destination.folderExists ? 'Carpeta disponible para adjuntar facturas.' : 'La carpeta se creará al adjuntar la primera factura'}</p></div>}
    </details>
    {selected && <form onSubmit={upload} className="panel" aria-label="Adjuntar factura" style={{ marginTop: 16 }}>
      <h3>Adjuntar factura · {selected.providerLabel} · {invoiceMonthLabel(selected.serviceMonth)}</h3>
      <p className="invoice-amount">Importe orientativo: {invoiceAmountLabel(selected.estimatedAmountCents)}</p>
      {receiptDetails(selected)}
      <p className="small">El PDF se guarda en el espacio de pruebas, sin contabilizarlo. Comprueba los datos de la factura, no los del movimiento bancario.</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <label>PDF, hasta 4 MB <input name="file" type="file" accept="application/pdf,.pdf" required /></label>
        <label>Nº factura <input name="invoiceNumber" required maxLength={120} defaultValue={selected.providerKey === 'DACAST' ? '231328' : ''} /></label>
        <label>Fecha de emisión <input name="invoiceDate" type="date" required /></label>
        <label>Importe sin IVA en euros <input name="netAmount" placeholder="Ejemplo: 1074.47" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" required /><span className="small">Usa un punto para los decimales, sin separador de miles.</span></label>
      </div>
      <label>Sustituir documento anterior <select value={replacement} onChange={event => setReplacement(event.target.value)}><option value="">No sustituir</option>{selected.invoices.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.number} · {invoice.date}{invoice.imputable ? '' : ' · no cuenta en el coste'}</option>)}</select></label>
      {replacement && <p className="small invoice-warning" data-tone="amber">Al confirmar, la factura anterior deja de contar en el coste, pero se conserva. No se borra.</p>}
      <details><summary>Añadir desglose comprobado (opcional)</summary><label>Desglose de la factura <textarea name="linesJson" rows={3} /></label><p className="small">Pega el desglose preparado para esta factura. Si no lo tienes, deja el campo vacío y solicita su revisión. Su suma debe coincidir con el importe sin IVA en euros; adjuntar sólo el PDF no verifica sus líneas.</p></details>
      <details><summary>Factura en dólares: indicar el importe en euros</summary><label>Moneda original <select name="sourceCurrency"><option value="">Euros</option><option value="USD">Dólares estadounidenses</option></select></label><label>Importe sin IVA en dólares <input name="sourceNetAmount" inputMode="decimal" /></label><label>Tipo de cambio de dólares a euros <input name="exchangeRate" inputMode="decimal" /></label><label>Justificación del importe en euros <input name="conversionReason" maxLength={1000} /></label><p className="small">Usa un punto para los decimales y acredita el cambio aplicado. No se convierte automáticamente.</p></details>
      <label>Motivo <textarea name="reason" minLength={3} maxLength={1000} required rows={2} /></label>
      <label className="invoice-check"><input type="checkbox" name="confirmed" value="true" required /> He comprobado el proveedor, el importe sin IVA y el mes del servicio: {invoiceMonthLabel(selected.serviceMonth)}.</label>
      <div className="row"><button type="submit" className="btn primary" disabled={busy}>{busy ? 'Registrando factura…' : 'Guardar factura'}</button><button type="button" className="btn ghost" disabled={busy || retry.current !== null} onClick={() => { setSelected(null); setReplacement(''); }}>Cancelar</button></div>
    </form>}
    {annulment && !selected && <form onSubmit={annul} className="panel" aria-label="Anular factura" style={{ marginTop: 16 }}>
      <h3>Anular factura · {annulment.invoice.number} · {annulment.row.providerLabel} · {invoiceMonthLabel(annulment.row.serviceMonth)}</h3>
      <p className="invoice-amount">Importe orientativo del mes: {invoiceAmountLabel(annulment.row.estimatedAmountCents)}</p>
      <p className="small invoice-warning" data-tone="amber">La factura se anula sin borrar el PDF. Si sustituyó otra, esa factura vuelve a su estado anterior y puede seguir sin contar en el coste. Después, actualiza el informe; anular no verifica importes.</p>
      {retry.current?.operation === 'annulment' && <p role="status" className="small invoice-warning" data-tone="amber">Anulación no confirmada. Reintenta esta misma factura con el mismo motivo o solicita ayuda; no canceles para iniciar otra operación.</p>}
      <label>Motivo de anulación <textarea name="annulmentReason" minLength={3} maxLength={1000} required rows={3} value={annulmentReason} readOnly={busy || retry.current?.operation === 'annulment'} onChange={event => setAnnulmentReason(event.target.value)} /></label>
      <label className="invoice-check"><input type="checkbox" required checked={annulmentConfirmed} disabled={busy} onChange={event => setAnnulmentConfirmed(event.target.checked)} /> He comprobado que esta factura debe anularse; el PDF se conservará.</label>
      <div className="row"><button type="submit" className="btn primary" disabled={!data?.canUpload || busy || !annulmentConfirmed || annulmentReason.trim().length < 3 || annulmentReason.trim().length > 1000}>{busy ? 'Anulando factura…' : retry.current?.operation === 'annulment' ? 'Reintentar la misma anulación' : 'Confirmar anulación'}</button><button type="button" className="btn ghost" disabled={busy || retry.current !== null} onClick={() => { if (lock.current || retry.current) return; setAnnulment(null); setAnnulmentReason(''); setAnnulmentConfirmed(false); }}>Cancelar</button></div>
    </form>}
    {!compact && data?.canManagePermissions && <details style={{ marginTop: 16 }}><summary>Autorizar o revocar carga de facturas</summary>
      <p className="small">Sólo usuarios existentes. No crea usuarios ni sesiones; el motivo y los cambios quedan registrados.</p>
      <button className="btn small" type="button" disabled={busy || retry.current !== null} onClick={() => { void loadPermissions().catch(e => setError(e instanceof Error ? e.message : 'No se pudieron leer permisos.')); }}>Consultar autorizaciones</button>
      {permissions && <ul>{permissions.grants.map(g => <li key={g.userId}>Usuario {g.userId} · {g.allowed ? 'Autorizado' : 'Revocado'} · {g.createdAt}</li>)}</ul>}
      <form onSubmit={grant} className="row" style={{ flexWrap: 'wrap', gap: 12 }}><label>Número del usuario existente <input value={grantUser} onChange={event => setGrantUser(event.target.value)} inputMode="numeric" required /></label><label>Motivo <input value={grantReason} onChange={event => setGrantReason(event.target.value)} minLength={3} maxLength={1000} required /></label><label className="invoice-check"><input type="checkbox" checked={grantAllowed} onChange={event => setGrantAllowed(event.target.checked)} /> Autorizar (desmarcar para revocar)</label><button className="btn small" disabled={busy || retry.current !== null}>Guardar permiso</button></form>
    </details>}
    {!data?.canUpload && data && <p className="small invoice-warning" data-tone="amber">Puedes consultar las facturas. Para adjuntar, solicita autorización de Víctor o de la persona responsable.</p>}
  </section>;
}
