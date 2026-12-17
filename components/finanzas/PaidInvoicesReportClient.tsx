'use client';

import { useEffect, useRef, useState } from 'react';
import type { PaidInvoicesReport } from '@/lib/finanzas/paid-invoices-report';
import type { BankCoverage, BankInvoicingResult } from '@/lib/finanzas/bank-invoicing-core';

type Summary = PaidInvoicesReport['summary'];
type Row = PaidInvoicesReport['items'][number];
type ReportResponse = PaidInvoicesReport & { total: number; page: number; limit: number; totalPages: number; bankCoverage: BankCoverage; calculationBasis: BankInvoicingResult['calculationBasis'] };
type Filters = { cliente: string; desde: string; hasta: string };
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
    && Array.isArray(v.paymentSources) && v.paymentSources.length === 1
    && (v.paymentSources[0] === 'B4_DIRECTO' || v.paymentSources[0] === 'B4_REMESA');
};
const isValidResponse = (v: unknown): v is ReportResponse => {
  if (!record(v) || v.dateBasis !== 'EMISION_NO_FECHA_COBRO' || !isSummary(v.summary)) return false;
  if (!nonnegativeInteger(v.total) || !nonnegativeInteger(v.page) || v.page < 1
    || !nonnegativeInteger(v.limit) || v.limit < 1 || v.limit > 100 || !nonnegativeInteger(v.totalPages)) return false;
  if (v.summary.invoicesTotal !== v.total || v.totalPages !== Math.ceil(v.total / v.limit)) return false;
  if (!Array.isArray(v.items) || !v.items.every(isRow) || v.items.length > v.limit || v.items.length > v.total
    || new Set(v.items.map(row => row.invoiceId)).size !== v.items.length) return false;
  return record(v.excluded) && ['pending', 'partiallyPaid', 'review'].every(key => nonnegativeInteger(v.excluded[key]))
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

  const changeFilter = (key: keyof Filters, value: string) => {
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
    <div><h2 className="text-xl font-bold text-[#2D2A26]">Facturas cobradas</h2><p className="mt-1 text-sm text-[#2D2A26]">Consulta las facturas completamente cobradas y descarga el Excel del periodo de emisión.</p><p className="mt-2 font-semibold text-[#2D2A26]">El periodo corresponde a la emisión, no a cuándo se cobró.</p></div>
    <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-[minmax(180px,1fr)_160px_160px_auto] sm:items-end">
      <label className="text-sm font-medium text-[#2D2A26]">Cliente exacto<input aria-label="Cliente exacto" autoComplete="off" value={filters.cliente} onChange={e => changeFilter('cliente', e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border px-3" /></label>
      <label className="text-sm font-medium text-[#2D2A26]">Desde<input aria-label="Fecha desde" type="date" value={filters.desde} onChange={e => changeFilter('desde', e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border px-3" /></label>
      <label className="text-sm font-medium text-[#2D2A26]">Hasta<input aria-label="Fecha hasta" type="date" value={filters.hasta} onChange={e => changeFilter('hasta', e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border px-3" /></label>
      <button type="submit" disabled={loading} className="min-h-11 rounded-lg bg-[#FF5300] px-4 font-semibold text-white disabled:opacity-50">{loading ? 'Consultando…' : 'Consultar'}</button>
    </form>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {!validQuery && !loading && <p className="rounded-lg bg-white p-5 text-sm text-[#2D2A26]">Indica el periodo y pulsa «Consultar» para ver el informe.</p>}
    {validQuery && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Kpi label="Número de facturas" value={String(summary.invoicesTotal)} /><Kpi label="Total facturado" value={money(summary.facturado)} /><Kpi label="Cobro confirmado" value={money(summary.cobroDocumentalConfirmado)} good /><Kpi label="Diferencia de caja" value={money(summary.diferenciasCaja.atribuible)} /></div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-[#2D2A26]">{total} facturas cobradas del periodo consultado.</p><button type="button" onClick={download} disabled={loading || exporting || !validQuery} className="min-h-11 rounded-lg border border-[#FF5300] px-4 font-semibold text-[#FF5300] disabled:opacity-50">{exporting ? 'Preparando…' : 'Descargar Excel'}</button></div>
      <details className="rounded-lg border bg-white p-3 text-sm"><summary className="cursor-pointer font-semibold">Cobertura y exclusiones</summary><p className="mt-2">Sólo se muestran cobros completos. Excluidas: {response.excluded.pending} pendientes (incluyen {response.excluded.partiallyPaid} parciales) y {response.excluded.review} en revisión.</p><p>Cobertura bancaria: {response.bankCoverage.status}. Cuentas con corte conocido: {response.bankCoverage.accountsWithKnownCutoff} de {response.bankCoverage.activeAccountCount}. Corte: {response.bankCoverage.asOf ?? 'Sin dato'}. La cobertura no es una fecha de cobro.</p></details>
      <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[700px] text-sm"><thead className="border-b bg-gray-50"><tr>{['Factura','Cliente','Emisión','Total facturado','Cobro confirmado','Diferencia de caja','Estado'].map(h => <th key={h} className="px-4 py-3 text-left text-xs font-semibold uppercase text-gray-600">{h}</th>)}</tr></thead><tbody className="divide-y">{rows.length === 0 ? <tr><td colSpan={7} className="px-4 py-6 text-center text-gray-600">No hay facturas cobradas en esta página del periodo consultado.</td></tr> : rows.map(row => <tr key={row.invoiceId}><td className="px-4 py-3">{row.numFactura ?? 'Sin dato'}</td><td className="px-4 py-3">{row.cliente ?? 'Sin dato'}</td><td className="px-4 py-3 whitespace-nowrap">{dateWritten(row.fechaEmisionISO)}</td><td className="px-4 py-3">{money({ cents: row.targetCents })}</td><td className="px-4 py-3 text-green-700">{money({ cents: row.paidDocumentaryCents })}</td><td className="px-4 py-3">{money({ cents: row.attributableCashDifferenceCents })}</td><td className="px-4 py-3"><span className="rounded-full bg-green-100 px-2 py-1 text-xs text-green-800">Cobro confirmado</span></td></tr>)}</tbody></table></div>
      {totalPages > 1 && <div className="flex items-center justify-between gap-3"><span className="text-sm">Página {page} de {totalPages}</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => applied && query(page - 1, applied.filters)} className="min-h-11 rounded border px-3 disabled:opacity-50">Anterior</button><button type="button" disabled={page >= totalPages || loading} onClick={() => applied && query(page + 1, applied.filters)} className="min-h-11 rounded border px-3 disabled:opacity-50">Siguiente</button></div></div>}
    </>}
  </div>;
}
function Kpi({ label, value, good = false }: { label: string; value: string; good?: boolean }) { return <div className="min-h-28 rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">{label}</p><p className={`mt-2 text-xl font-bold ${good ? 'text-green-700' : 'text-[#2D2A26]'}`}>{value}</p></div>; }
