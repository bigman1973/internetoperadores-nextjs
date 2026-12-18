'use client';

import { useEffect, useRef, useState } from 'react';
import type { PaidInvoicesReport } from '@/lib/finanzas/paid-invoices-report';
import type { BankCoverage, BankInvoicingResult } from '@/lib/finanzas/bank-invoicing-core';

type Summary = PaidInvoicesReport['summary'];
type Row = PaidInvoicesReport['items'][number];
type ReportResponse = PaidInvoicesReport & { total: number; page: number; limit: number; totalPages: number; bankCoverage: BankCoverage; calculationBasis: BankInvoicingResult['calculationBasis'] };
type Filters = { cliente: string; desde: string; hasta: string; grupo?: 'DRAXTON' };
type AppliedQuery = { id: number; filters: Filters };
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const todayMadrid = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const value = Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  return `${value.year}-${value.month}-${value.day}`;
};
const defaultFilters = (): Filters => {
  const hasta = todayMadrid();
  return { cliente: '', desde: `${hasta.slice(0, 4)}-01-01`, hasta };
};
const money = (value: { cents: number | null } | undefined) => {
  const cents = value?.cents;
  if (!Number.isSafeInteger(cents)) return 'Sin dato';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents as number);
  return `${sign}${Math.floor(abs / 100).toLocaleString('es-ES')},${String(abs % 100).padStart(2, '0')} €`;
};
const dateWritten = (iso: string) => iso.slice(0, 10);
const spanishDate = (iso: string) => {
  const day = iso.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : 'Sin dato';
};
const bankCoverageText = (coverage: BankCoverage) => coverage.status === 'KNOWN' && coverage.asOf
  ? `Banco actualizado hasta el ${spanishDate(coverage.asOf)}`
  : coverage.status === 'PARTIAL' ? 'Faltan extractos de algunas cuentas bancarias.'
    : 'Todavía no consta hasta qué día está actualizado el banco.';
const paymentSourceLabel = (source: string) => ({ B4_DIRECTO: 'Banco directo', B4_REMESA: 'Remesa bancaria', REMESA: 'Remesa bancaria', ISP: 'Cobrada en ISP', RECOBRO: 'Recobro bancario', CONFIRMING: 'Confirming · liquidación documentada' }[source] ?? 'Sin dato');
const record = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const nullableCents = (v: unknown) => v === null || (typeof v === 'number' && Number.isSafeInteger(v));
const nonnegativeInteger = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isAggregate = (v: unknown) => record(v) && nullableCents(v.cents) && nullableCents(v.knownCents) && nonnegativeInteger(v.unknownInvoiceCount);
const isSummary = (v: unknown): v is Summary => record(v)
  && ['invoicesTotal', 'cobradasCalculadas', 'pendientesCobro', 'revisiones'].every(key => nonnegativeInteger(v[key]))
  && isAggregate(v.facturado) && isAggregate(v.cobroDocumentalConfirmado) && isAggregate(v.pendienteNoConfirmado)
  && record(v.diferenciasCaja) && isAggregate(v.diferenciasCaja.atribuible) && isAggregate(v.diferenciasCaja.sinAtribuir);
const isRow = (v: unknown): v is Row => {
  if (!record(v)) return false;
  // Comprobar el contrato recibido; no reconstruir evidencia bancaria ni reclasificar filas.
  return typeof v.invoiceId === 'string' && v.invoiceId.trim().length > 0
    && [v.numFactura, v.cliente].every(x => x === null || typeof x === 'string')
    && typeof v.fechaEmisionISO === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(v.fechaEmisionISO) && Number.isFinite(Date.parse(v.fechaEmisionISO))
    && typeof v.targetCents === 'number' && Number.isSafeInteger(v.targetCents) && v.targetCents !== 0
    && v.paidDocumentaryCents === v.targetCents && v.remainingCents === 0 && v.paymentState === 'COBRADA_CALCULADA'
    && nullableCents(v.cashCents) && nullableCents(v.attributableCashDifferenceCents)
    && Array.isArray(v.paymentSources) && v.paymentSources.length > 0 && v.paymentSources.length <= 6
    && new Set(v.paymentSources).size === v.paymentSources.length
    && v.paymentSources.every(source => ['B4_DIRECTO', 'B4_REMESA', 'REMESA', 'ISP', 'RECOBRO', 'CONFIRMING'].includes(source))
    && (v.paymentDateISO === undefined || v.paymentDateISO === null || typeof v.paymentDateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.paymentDateISO))
    && (v.contractReferences === undefined || Array.isArray(v.contractReferences) && v.contractReferences.every(reference => typeof reference === 'string'));
};
const isDispositionList = (rows: unknown) => rows === undefined || Array.isArray(rows) && rows.every(row => record(row)
  && typeof row.invoiceId === 'string' && row.invoiceId.length > 0
  && [row.numFactura, row.cliente].every(value => value === null || typeof value === 'string')
  && typeof row.fechaEmisionISO === 'string' && nullableCents(row.targetCents) && typeof row.reason === 'string');
const isValidResponse = (v: unknown): v is ReportResponse => {
  if (!record(v) || v.dateBasis !== 'EMISION_NO_FECHA_COBRO' || !isSummary(v.summary)) return false;
  if (!nonnegativeInteger(v.total) || !nonnegativeInteger(v.page) || v.page < 1
    || !nonnegativeInteger(v.limit) || v.limit < 1 || v.limit > 100 || !nonnegativeInteger(v.totalPages)) return false;
  if (v.summary.invoicesTotal !== v.total || v.totalPages !== Math.ceil(v.total / v.limit)) return false;
  if (!Array.isArray(v.items) || !v.items.every(isRow) || v.items.length > v.limit || v.items.length > v.total
    || new Set(v.items.map(row => row.invoiceId)).size !== v.items.length) return false;
  return record(v.excluded) && ['pending', 'partiallyPaid', 'review'].every(key => nonnegativeInteger(v.excluded[key]))
    && (v.excluded.returned === undefined || nonnegativeInteger(v.excluded.returned))
    && (v.monthly === undefined || Array.isArray(v.monthly) && v.monthly.every(month => record(month)
      && typeof month.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month.month)
      && nonnegativeInteger(month.invoiceCount) && nullableCents(month.totalCents)))
    && [v.returnedItems, v.pendingItems, v.reviewItems].every(isDispositionList)
    && record(v.bankCoverage) && ['KNOWN', 'PARTIAL', 'UNKNOWN'].includes(String(v.bankCoverage.status))
    && (v.bankCoverage.asOf === null || typeof v.bankCoverage.asOf === 'string')
    && nonnegativeInteger(v.bankCoverage.activeAccountCount) && nonnegativeInteger(v.bankCoverage.accountsWithKnownCutoff)
    && typeof v.calculationBasis === 'string';
};

export default function PaidInvoicesReportClient() {
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [applied, setApplied] = useState<AppliedQuery | null>(null);
  const [response, setResponse] = useState<ReportResponse | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const appliedRef = useRef<AppliedQuery | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const validQuery = Boolean(applied && response && applied.id === sequence.current);
  const rows = response?.items ?? [];
  const summary = response?.summary;
  const total = response?.total ?? 0;
  const totalPages = response?.totalPages ?? 0;

  useEffect(() => () => {
    ++sequence.current; appliedRef.current = null;
    abortRef.current?.abort(); exportAbortRef.current?.abort();
  }, []);

  const invalidate = () => {
    ++sequence.current;
    appliedRef.current = null;
    abortRef.current?.abort(); abortRef.current = null;
    exportAbortRef.current?.abort(); exportAbortRef.current = null;
    setResponse(null); setApplied(null); setError(null); setPage(1);
    setLoading(false); setExporting(false);
  };
  const query = async (nextPage: number, nextFilters: Filters) => {
    invalidate();
    const id = sequence.current;
    const capturedFilters = { ...nextFilters };
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    const params = new URLSearchParams({ informe: 'cobradas', desde: nextFilters.desde, hasta: nextFilters.hasta, page: String(nextPage), limit: '50', formato: 'json' });
    if (nextFilters.cliente !== '') params.set('cliente', nextFilters.cliente);
    if (nextFilters.grupo) params.set('grupo', nextFilters.grupo);
    try {
      const res = await fetch(`/api/admin/finanzas/facturas-emitidas?${params}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (id !== sequence.current || controller.signal.aborted) return;
      if (!res.ok) throw new Error(res.status === 403 ? 'No tienes permiso para consultar este informe.' : 'No se pudo cargar el informe.');
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('json')) throw new Error('La respuesta no es un informe válido.');
      const json: unknown = await res.json();
      if (id !== sequence.current || controller.signal.aborted) return;
      if (!isValidResponse(json) || json.page !== nextPage || json.limit !== 50) throw new Error('La respuesta del informe no tiene el formato esperado.');
      const nextApplied = { id, filters: capturedFilters };
      appliedRef.current = nextApplied;
      setResponse(json); setApplied(nextApplied); setPage(json.page);
    } catch (e) {
      if ((e as Error)?.name === 'AbortError' || id !== sequence.current || controller.signal.aborted) return;
      setResponse(null); setApplied(null); setError(e instanceof Error ? e.message : 'No se pudo cargar el informe.');
    } finally {
      if (id === sequence.current) { abortRef.current = null; setLoading(false); }
    }
  };

  const changeFilter = (key: 'cliente' | 'desde' | 'hasta', value: string) => {
    invalidate();
    setFilters(prev => ({ ...prev, [key]: value }));
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!filters.desde || !filters.hasta || filters.desde > filters.hasta) { invalidate(); setError('Indica un periodo de emisión válido y ordenado.'); return; }
    return query(1, filters);
  };
  const download = async () => {
    const capturedApplied = applied;
    const id = sequence.current;
    if (!capturedApplied || !response || loading || exporting || exportAbortRef.current
      || capturedApplied.id !== id || appliedRef.current !== capturedApplied) return;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    const isCurrent = () => id === sequence.current && appliedRef.current === capturedApplied
      && exportAbortRef.current === controller && !controller.signal.aborted;
    setExporting(true); setError(null);
    const params = new URLSearchParams({ informe: 'cobradas', desde: capturedApplied.filters.desde, hasta: capturedApplied.filters.hasta, page: '1', limit: '50', formato: 'xlsx' });
    if (capturedApplied.filters.cliente !== '') params.set('cliente', capturedApplied.filters.cliente);
    if (capturedApplied.filters.grupo) params.set('grupo', capturedApplied.filters.grupo);
    try {
      const res = await fetch(`/api/admin/finanzas/facturas-emitidas?${params}`, { signal: controller.signal, headers: { Accept: XLSX_MIME } });
      if (!isCurrent()) return;
      if (!res.ok) throw new Error('No se pudo descargar el Excel.');
      const type = res.headers.get('content-type') ?? '';
      if (type !== XLSX_MIME) throw new Error('La respuesta no es un Excel válido.');
      const blob = await res.blob();
      if (!isCurrent()) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a'); link.href = url; link.download = 'facturas-cobradas.xlsx';
        if (!isCurrent()) return;
        link.click();
        if (!isCurrent()) return;
      } finally {
        // Dar al navegador el turno de activar la descarga; revocar también si cambió la consulta.
        queueMicrotask(() => URL.revokeObjectURL(url));
      }
    } catch (e) {
      if (!isCurrent() || (e as Error)?.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'No se pudo descargar el Excel.');
    } finally {
      if (isCurrent()) { exportAbortRef.current = null; setExporting(false); }
    }
  };

  return <div className="space-y-5 rounded-xl border border-orange-100 bg-orange-50/30 p-4 sm:p-6">
    <div><h2 className="text-xl font-bold text-[#2D2A26]">Facturas cobradas</h2><p className="mt-1 text-sm text-[#2D2A26]">Consulta las facturas cobradas por banco, remesa o ISP y descarga el Excel.</p><p className="mt-2 font-semibold text-[#2D2A26]">El periodo corresponde a la emisión, no a cuándo se cobró.</p></div>
    <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-[minmax(180px,1fr)_160px_160px_auto] sm:items-end">
      <label className="text-sm font-medium text-[#2D2A26]">Cliente exacto<input aria-label="Cliente exacto" autoComplete="off" disabled={filters.grupo === 'DRAXTON'} value={filters.cliente} onChange={e => changeFilter('cliente', e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border px-3 disabled:bg-gray-100" /></label>
      <label className="text-sm font-medium text-[#2D2A26]">Desde<input aria-label="Fecha desde" type="date" value={filters.desde} onChange={e => changeFilter('desde', e.target.value)} className="mt-1 min-h-11 rounded-lg border px-3" /></label>
      <label className="text-sm font-medium text-[#2D2A26]">Hasta<input aria-label="Fecha hasta" type="date" value={filters.hasta} onChange={e => changeFilter('hasta', e.target.value)} className="mt-1 min-h-11 rounded-lg border px-3" /></label>
      <button type="submit" disabled={loading} className="min-h-11 rounded-lg bg-[#FF5300] px-4 font-semibold text-white disabled:opacity-50">{loading ? 'Consultando…' : 'Consultar'}</button>
      <label className="flex min-h-11 items-center gap-2 text-sm text-[#2D2A26] sm:col-span-4"><input type="checkbox" aria-label="Todo el grupo Draxton" checked={filters.grupo === 'DRAXTON'} onChange={e => { invalidate(); setFilters(prev => ({ ...prev, cliente: '', grupo: e.target.checked ? 'DRAXTON' : undefined })); }} />Todo el grupo Draxton: telecomunicaciones, IT y guardias</label>
    </form>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {!validQuery && !loading && <p className="rounded-lg bg-white p-5 text-sm text-[#2D2A26]">Indica el periodo y pulsa «Consultar» para ver el informe.</p>}
    {validQuery && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Kpi label="Número de facturas" value={String(summary.invoicesTotal)} /><Kpi label="Total facturado" value={money(summary.facturado)} /><Kpi label="Cobro confirmado" value={money(summary.cobroDocumentalConfirmado)} good /><Kpi label="Diferencia de caja" value={money(summary.diferenciasCaja.atribuible)} /></div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-[#2D2A26]">{total} facturas cobradas del periodo consultado.</p><button type="button" onClick={download} disabled={loading || exporting || !validQuery} className="min-h-11 rounded-lg border border-[#FF5300] px-4 font-semibold text-[#FF5300] disabled:opacity-50">{exporting ? 'Preparando…' : 'Descargar Excel'}</button></div>
      <p className="text-sm text-[#2D2A26]">{bankCoverageText(response.bankCoverage)}. Una remesa enviada sin abono bancario no se cuenta como cobrada.</p>
      <details className="rounded-lg border bg-white p-3 text-sm"><summary className="cursor-pointer font-semibold">Devueltas, pendientes y datos por revisar</summary><p className="mt-2">Fuera del total cobrado: <strong className="text-red-700">{response.excluded.returned ?? 0} devueltas</strong>, {response.excluded.pending} pendientes de cobro (incluyen {response.excluded.partiallyPaid} parciales) y {response.excluded.review} por revisar.</p><p>Extractos actualizados: {response.bankCoverage.accountsWithKnownCutoff} de {response.bankCoverage.activeAccountCount} cuentas. El corte del banco no es una fecha de cobro.</p><DispositionList title="Devueltas" rows={response.returnedItems} /><DispositionList title="Pendientes de cobro" rows={response.pendingItems} /><DispositionList title="Datos por revisar" rows={response.reviewItems} /></details>
      {!!response.monthly?.length && <details className="rounded-lg border bg-white p-3 text-sm"><summary className="cursor-pointer font-semibold">Facturas cobradas por mes de emisión</summary><p className="mt-2">Incluye todas las facturas del filtro, no sólo esta página. No atribuye el cobro a un mes si falta su fecha.</p><div className="mt-3 overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-2 text-left">Mes de emisión</th><th className="p-2 text-right">Facturas cobradas</th><th className="p-2 text-right">Importe</th></tr></thead><tbody>{response.monthly.map(month => <tr key={month.month} className="border-t"><td className="p-2">{month.month}</td><td className="p-2 text-right">{month.invoiceCount}</td><td className="p-2 text-right">{money({ cents: month.totalCents })}</td></tr>)}</tbody></table></div></details>}
      <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[700px] text-sm"><thead className="border-b bg-gray-50"><tr>{['Factura','Cliente','Emisión','Total facturado','Cobro confirmado','Diferencia de caja','Estado'].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold uppercase text-gray-600">{h}</th>)}</tr></thead><tbody className="divide-y">{rows.length === 0 ? <tr><td colSpan={7} className="px-4 py-6 text-center text-gray-600">No hay facturas cobradas en esta página del periodo consultado.</td></tr> : rows.map(row => <tr key={row.invoiceId}><td className="px-4 py-3">{row.numFactura ?? 'Sin dato'}{!!row.contractReferences?.length && <p className="mt-1 text-xs text-gray-600">{row.contractReferences.join(' · ')}</p>}</td><td className="px-4 py-3">{row.cliente ?? 'Sin dato'}</td><td className="px-4 py-3 whitespace-nowrap">{dateWritten(row.fechaEmisionISO)}</td><td className="px-4 py-3">{money({ cents: row.targetCents })}</td><td className="px-4 py-3 text-green-700">{money({ cents: row.paidDocumentaryCents })}</td><td className="px-4 py-3">{money({ cents: row.attributableCashDifferenceCents })}</td><td className="px-4 py-3"><span className="rounded-full bg-green-100 px-2 py-1 text-xs text-green-800">Cobro confirmado</span><p className="mt-2 text-xs text-gray-600">{row.paymentSources.map(paymentSourceLabel).join(' · ')}</p>{row.paymentDateISO && <p className="text-xs text-gray-600">Cobro: {spanishDate(row.paymentDateISO)}</p>}</td></tr>)}</tbody></table></div>
      {totalPages > 1 && <div className="flex items-center justify-between gap-3"><span className="text-sm">Página {page} de {totalPages}</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => applied && query(page - 1, applied.filters)} className="min-h-11 rounded border px-3 disabled:opacity-50">Anterior</button><button type="button" disabled={page >= totalPages || loading} onClick={() => applied && query(page + 1, applied.filters)} className="min-h-11 rounded border px-3 disabled:opacity-50">Siguiente</button></div></div>}
    </>}
  </div>;
}
function Kpi({ label, value, good = false }: { label: string; value: string; good?: boolean }) { return <div className="min-h-28 rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">{label}</p><p className={`mt-2 text-xl font-bold ${good ? 'text-green-700' : 'text-[#2D2A26]'}`}>{value}</p></div>; }
function DispositionList({ title, rows }: { title: string; rows?: Array<{ invoiceId: string; numFactura: string | null; cliente: string | null; fechaEmisionISO: string; targetCents: number | null; reason: string }> }) {
  if (!rows?.length) return null;
  return <div className="mt-4"><h3 className="font-semibold">{title}</h3><ul className="mt-2 space-y-2">{rows.slice(0, 50).map(row => <li key={row.invoiceId} className="rounded border p-2"><span className="font-medium">{row.numFactura ?? 'Factura sin número'}</span> · {row.cliente ?? 'Cliente sin dato'} · {money({ cents: row.targetCents })}<p className="mt-1 text-gray-600">{row.reason}</p></li>)}</ul>{rows.length > 50 && <p className="mt-2 text-gray-600">Se muestran las primeras 50; el Excel incluye el detalle completo.</p>}</div>;
}
