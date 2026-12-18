'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { ErrorRespuestaNominas, esObjetoNominas, fetchRespuestaNominas, mensajeErrorNominas, puedeImportarMes } from '@/lib/area5/nominas-respuesta';
import {
  CloudArrowUpIcon,
  ArrowPathIcon,
  DocumentArrowUpIcon,
  CheckCircleIcon,
  XCircleIcon,
  ExclamationTriangleIcon,
  ArrowLeftIcon,
} from '@heroicons/react/24/outline';

interface OneDriveFile {
  name: string;
  id: string;
  month: string;
  monthNum: number;
  loaded: boolean;
  empleadosEnBD: number;
  archivosDetectados: number;
  individuales: number;
  liquidaciones: number;
  resumenDisponible: boolean;
}

interface SyncStatus {
  anio: number;
  archivosOneDrive: OneDriveFile[];
  mesesCargados: number[];
  totalMesesDisponibles: number;
  totalMesesCargados: number;
}

interface UploadResult {
  success: boolean;
  archivo?: string;
  mes?: number;
  anio?: number;
  empleadosProcesados?: number;
  empleadosEnPDF?: number;
  noEncontrados?: string[];
  resumen?: {
    totalBruto: number;
    totalNeto: number;
    totalIRPF: number;
    totalSSTrabajador: number;
    totalSSEmpresa: number;
    totalCosteEmpresa: number;
    verificado: boolean;
  };
  error?: string;
}

interface SyncResult {
  success: boolean;
  dryRun?: boolean;
  anio: number;
  resultados: { mes: number; success: boolean; summary?: { empleados: number }; error?: string; detalles?: readonly string[]; documentos?: number; liquidacionesEnResumen?: number; sinReciboIndividual?: number; empleadosFueraResumen?: number; davidSeparadoVerificado?: boolean; incidencias?: string[] }[];
  resumen: { totalArchivos: number; exitosos: number; fallidos: number; documentosVinculados?: number };
  error?: string;
}

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const esContador = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;
const esMes = (value: unknown): value is number => esContador(value) && value >= 1 && value <= 12;

function esEstadoNominas(data: unknown): data is SyncStatus {
  return esObjetoNominas(data) && Number.isInteger(data.anio)
    && esContador(data.totalMesesDisponibles) && esContador(data.totalMesesCargados)
    && Array.isArray(data.mesesCargados) && data.mesesCargados.every(esMes)
    && Array.isArray(data.archivosOneDrive) && data.archivosOneDrive.every(file =>
      esObjetoNominas(file) && typeof file.id === 'string' && typeof file.name === 'string'
      && typeof file.month === 'string' && esMes(file.monthNum) && typeof file.loaded === 'boolean'
      && typeof file.resumenDisponible === 'boolean'
      && ['empleadosEnBD', 'archivosDetectados', 'individuales', 'liquidaciones'].every(key => esContador(file[key])));
}

function esResultadoSync(data: unknown): data is SyncResult {
  return esObjetoNominas(data) && data.success === true && Number.isInteger(data.anio)
    && typeof data.dryRun === 'boolean' && esObjetoNominas(data.resumen)
    && ['totalArchivos', 'exitosos', 'fallidos'].every(key => esContador(data.resumen[key]))
    && data.resumen.exitosos === 1 && data.resumen.fallidos === 0
    && Array.isArray(data.resultados) && data.resultados.length === 1 && data.resultados.every(result =>
      esObjetoNominas(result) && esMes(result.mes) && result.success === true
      && esObjetoNominas(result.summary) && esContador(result.summary.empleados)
      && ['documentos', 'liquidacionesEnResumen', 'sinReciboIndividual', 'empleadosFueraResumen'].every(key => result[key] === undefined || esContador(result[key]))
      && (result.davidSeparadoVerificado === undefined || typeof result.davidSeparadoVerificado === 'boolean')
      && (result.incidencias === undefined || (Array.isArray(result.incidencias) && result.incidencias.every(message => typeof message === 'string'))));
}

function esResultadoSubida(data: unknown): data is UploadResult {
  return esObjetoNominas(data) && data.success === true && typeof data.archivo === 'string'
    && esMes(data.mes) && Number.isInteger(data.anio) && Number(data.anio) >= 2024
    && (Number(data.anio) < 2026 || (data.anio === 2026 && data.mes < 9))
    && esContador(data.empleadosProcesados) && esContador(data.empleadosEnPDF)
    && esObjetoNominas(data.resumen) && data.resumen.verificado === true
    && ['totalBruto', 'totalNeto', 'totalIRPF', 'totalSSTrabajador', 'totalSSEmpresa', 'totalCosteEmpresa'].every(key => typeof data.resumen[key] === 'number' && Number.isFinite(data.resumen[key]))
    && (data.noEncontrados === undefined || (Array.isArray(data.noEncontrados) && data.noEncontrados.every(name => typeof name === 'string')));
}

export default function NominasPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [previewedMonths, setPreviewedMonths] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<ErrorRespuestaNominas | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const currentYearRef = useRef(year);
  const actionInProgressRef = useRef(false);

  function mostrarError(cause: unknown) {
    setError(mensajeErrorNominas(cause));
    setErrorInfo(cause instanceof ErrorRespuestaNominas ? cause : null);
  }

  useEffect(() => {
    currentYearRef.current = year;
    setSyncStatus(null);
    setPreviewedMonths([]);
    setSyncResult(null);
    checkSyncStatus(year);
  }, [year]);

  async function checkSyncStatus(selectedYear = year) {
    setLoading(true);
    setError(null);
    setErrorInfo(null);
    try {
      const data = await fetchRespuestaNominas(() => fetch(`/api/admin/nominas/sync?anio=${selectedYear}`), {
        operacion: 'estado', validar: (value): value is SyncStatus => esEstadoNominas(value) && value.anio === selectedYear,
      });
      if (currentYearRef.current === selectedYear) setSyncStatus(data);
    } catch (cause: unknown) {
      if (currentYearRef.current === selectedYear) {
        setSyncStatus(null);
        setPreviewedMonths([]);
        mostrarError(cause);
      }
    } finally {
      if (currentYearRef.current === selectedYear) setLoading(false);
    }
  }

  async function handleSync(meses?: number[], dryRun = true) {
    if (actionInProgressRef.current || loading) return;
    const selectedYear = year;
    const selected = [...new Set(meses || syncStatus?.archivosOneDrive.filter(f => !f.loaded).map(f => f.monthNum) || [])];
    setErrorInfo(null);
    if (!selected.length) {
      setError('No hay meses pendientes de importar. Para revisar uno ya cargado, pulsa Comprobar en su fila.');
      return;
    }
    if (!dryRun && (!meses || selected.length !== 1 || !previewedMonths.includes(selected[0]) || syncStatus?.anio !== selectedYear)) {
      setError('Primero pulsa Comprobar y espera una comprobación correcta del mismo mes y año antes de importar.');
      return;
    }
    actionInProgressRef.current = true;
    setSyncing(true);
    setSyncResult(null);
    setError(null);
    // Una comprobación anterior no sobrevive a otro intento, ni siquiera si falla la red.
    setPreviewedMonths(previous => previous.filter(month => !selected.includes(month)));
    try {
      const outcomes: SyncResult['resultados'] = [];
      let totalFiles = 0;
      for (const month of selected) {
        let detener = false;
        try {
          const data = await fetchRespuestaNominas(() => fetch('/api/admin/nominas/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ anio: selectedYear, meses: [month], dryRun }),
          }), {
            operacion: dryRun ? 'comprobar' : 'importar',
            validar: (value): value is SyncResult => esResultadoSync(value)
              && value.anio === selectedYear && value.dryRun === dryRun && value.resultados[0].mes === month
              && (!dryRun || puedeImportarMes(value, selectedYear, month)),
          });
          if (currentYearRef.current !== selectedYear) return;
          outcomes.push(...data.resultados);
          totalFiles += data.resumen.totalArchivos;
          if (dryRun && puedeImportarMes(data, selectedYear, month)) {
            setPreviewedMonths(previous => [...new Set([...previous, month])]);
          }
        } catch (cause: unknown) {
          if (currentYearRef.current !== selectedYear) return;
          outcomes.push({ mes: month, success: false, error: mensajeErrorNominas(cause), detalles: cause instanceof ErrorRespuestaNominas ? cause.detalles : [] });
          mostrarError(cause);
          // No insistir con otros meses ante bloqueo, sesión, permisos o conexión.
          detener = !(cause instanceof ErrorRespuestaNominas && cause.tipo === 'pdf');
        }
        setSyncResult({ success: outcomes.every(r => r.success), dryRun, anio: selectedYear, resultados: [...outcomes], resumen: {
          totalArchivos: totalFiles, exitosos: outcomes.filter(r => r.success).length, fallidos: outcomes.filter(r => !r.success).length,
        } });
        if (detener) break;
      }
      // Comprobar no escribe. Solo una importación confirmada necesita refrescar el catálogo.
      if (!dryRun && outcomes.length && outcomes.every(result => result.success)) await checkSyncStatus(selectedYear);
    } catch (cause: unknown) {
      mostrarError(cause);
    } finally {
      actionInProgressRef.current = false;
      setSyncing(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || actionInProgressRef.current || loading) return;

    actionInProgressRef.current = true;
    setUploading(true);
    setUploadResult(null);
    setError(null);
    setErrorInfo(null);
    setPreviewedMonths([]);
    const selectedYear = year;

    try {
      const formData = new FormData();
      formData.append('file', file);

      const data = await fetchRespuestaNominas(() => fetch('/api/admin/nominas/upload', {
        method: 'POST',
        body: formData,
      }), { operacion: 'pdf', validar: esResultadoSubida });
      if (currentYearRef.current !== selectedYear) return;
      setUploadResult(data);
      await checkSyncStatus(selectedYear);
    } catch (cause: unknown) {
      if (currentYearRef.current === selectedYear) mostrarError(cause);
    } finally {
      actionInProgressRef.current = false;
      setUploading(false);
      // Reset file input
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function formatEur(val: number): string {
    return val.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/admin/empleados" aria-label="Volver a empleados" className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 hover:bg-gray-100 rounded-lg">
            <ArrowLeftIcon className="h-5 w-5 text-gray-600" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Importar Nóminas</h1>
              <p className="text-sm text-gray-500 mt-1">Sincronizar con OneDrive o subir el resumen de costes de la gestoría</p>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-gray-700" htmlFor="payroll-year">
          Año
          <select id="payroll-year" value={year} onChange={event => setYear(Number(event.target.value))} disabled={syncing || uploading || loading}
            className="min-h-[44px] rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:outline-none focus:ring-2 focus:ring-orange-500 disabled:opacity-50">
            {Array.from({ length: new Date().getFullYear() - 2023 }, (_, index) => 2024 + index).map(value =>
              <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
      </div>

      {/* Error global */}
      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
          <XCircleIcon className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-red-800">{errorInfo?.tipo === 'bloqueo' ? 'Operación bloqueada por el entorno' : errorInfo?.tipo === 'pdf' ? 'Revisar PDF o conciliación del mes' : 'No se pudo completar la operación'}</p>
            <p className="text-sm text-red-700 mt-1">{error}</p>
            {errorInfo && (errorInfo.estado || errorInfo.codigo || errorInfo.referencia) && (
              <details className="mt-2 text-xs text-red-800">
                <summary className="min-h-[44px] inline-flex items-center cursor-pointer font-medium">{errorInfo.detalles.length ? 'Ver motivo y detalles' : 'Detalles para soporte'}</summary>
                {errorInfo.detalles.map((motivo, index) => <p key={index} className="mb-1">{motivo}</p>)}
                <p>Tipo: {errorInfo.tipo}{errorInfo.estado ? ` · HTTP ${errorInfo.estado}` : ''}</p>
                {errorInfo.codigo && <p>Código: {errorInfo.codigo}</p>}
                {errorInfo.referencia && <p className="break-all">Referencia: {errorInfo.referencia}</p>}
              </details>
            )}
          </div>
        </div>
      )}

      {/* Two columns: Sync OneDrive + Upload Manual */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Sincronizar con OneDrive */}
        <div className="bg-white rounded-xl border p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-orange-50 rounded-lg">
              <CloudArrowUpIcon className="h-6 w-6 text-orange-600" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Sincronizar con OneDrive</h2>
              <p className="text-xs text-gray-500">SharePoint: Accounting & Finances / Nóminas</p>
            </div>
          </div>

          {/* Status */}
          {loading && (
            <div className="flex items-center gap-2 text-gray-500 text-sm py-4">
              <ArrowPathIcon className="h-4 w-4 animate-spin" />
              Consultando OneDrive...
            </div>
          )}
          {syncStatus && (
            <div className="space-y-3">
              <div className="text-sm text-gray-600">
                <span className="font-medium">{syncStatus.totalMesesDisponibles}</span> meses disponibles en OneDrive |{' '}
                <span className="font-medium text-green-600">{syncStatus.totalMesesCargados}</span> meses cargados en BD
              </div>
              <p className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-gray-900">
                <strong>Comprobar</strong> solo lee y concilia los PDF: no guarda nóminas. Si el mes está correcto, pulsa después <strong>Importar</strong> en su misma fila. La nómina separada de David se valida aunque no figure en el resumen.
              </p>

              {/* File list */}
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {syncStatus.archivosOneDrive.map((file) => (
                  <div key={file.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-gray-50 rounded-lg text-sm">
                    <div className="flex min-w-0 items-center gap-2">
                      {file.loaded ? (
                        <CheckCircleIcon className="h-4 w-4 text-green-500" />
                      ) : (
                        <ExclamationTriangleIcon className="h-4 w-4 text-yellow-500" />
                      )}
                          <span className="text-gray-700 break-words">{file.name} · <strong className={file.loaded ? 'text-green-700' : 'text-amber-800'}>{file.loaded ? 'Cargado' : 'Pendiente de importar'}</strong></span>
                    </div>
                    <div className="text-xs">
                      <div className="flex items-center gap-2">
                        {file.loaded && <span className="text-green-700">{file.empleadosEnBD} empleados</span>}
                        <button onClick={() => handleSync([file.monthNum], true)} disabled={syncing || loading || uploading}
                          className="min-h-[44px] px-2 text-gray-900 hover:text-orange-700 font-medium disabled:opacity-50">
                          Comprobar
                        </button>
                        <button onClick={() => handleSync([file.monthNum], false)} disabled={syncing || loading || uploading || !previewedMonths.includes(file.monthNum)}
                          title={previewedMonths.includes(file.monthNum) ? 'Registrar el mes tras comprobarlo' : 'Primero pulsa Comprobar para conciliar el mes'}
                          className="min-h-[44px] rounded-md bg-orange-600 px-3 py-2 font-medium text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-40">{file.loaded ? 'Actualizar' : 'Importar'}</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Sync all button */}
              <button
                onClick={() => handleSync(undefined, true)}
                disabled={syncing || loading || uploading}
                className="min-h-[44px] w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-900 text-white rounded-lg hover:bg-black disabled:opacity-50 disabled:cursor-not-allowed font-medium text-sm"
              >
                {syncing ? (
                  <>
                    <ArrowPathIcon className="h-4 w-4 animate-spin" />
                    {syncResult?.dryRun === false ? 'Importando...' : 'Procesando...'}
                  </>
                ) : (
                  <>
                    <ArrowPathIcon className="h-4 w-4" />
                    Comprobar meses pendientes
                  </>
                )}
              </button>

              <button
                onClick={() => checkSyncStatus(year)}
                disabled={loading || syncing || uploading}
                className="min-h-[44px] w-full text-center text-sm text-gray-600 hover:text-gray-900 disabled:opacity-50"
              >
                Refrescar estado
              </button>
            </div>
          )}

          {/* Sync result */}
          {syncResult && (
            <div className={`p-3 rounded-lg text-sm ${syncResult.resumen.fallidos > 0 ? 'bg-yellow-50 border border-yellow-200' : 'bg-green-50 border border-green-200'}`}>
                <p className="font-medium">
                {syncResult.dryRun ? 'Meses comprobados (sin importar)' : 'Meses importados'}: {syncResult.resumen.exitosos}/{syncResult.resultados.length}
              </p>
              {syncResult.resultados.map((r, i) => (
                <div key={i} className="mt-1 flex flex-wrap items-center gap-1">
                  {r.success ? (
                    <CheckCircleIcon className="h-3.5 w-3.5 text-green-500" />
                  ) : (
                    <XCircleIcon className="h-3.5 w-3.5 text-red-500" />
                  )}
                  <span>{MESES[r.mes]}: {r.success ? `${r.summary?.empleados || 0} empleados; ${r.documentos || 0} documentos ${syncResult.dryRun ? 'previstos' : 'vinculados'}` : r.error}</span>
                  {!r.success && !!r.detalles?.length && <details className="basis-full text-xs text-amber-900">
                    <summary className="min-h-[44px] inline-flex items-center cursor-pointer font-medium">Ver motivo de {MESES[r.mes]}</summary>
                    {r.detalles.map((motivo, index) => <p key={index} className="mb-1">{motivo}</p>)}
                  </details>}
                  {r.success && (r.liquidacionesEnResumen || r.sinReciboIndividual) ? <span className="text-xs text-amber-800">
                    {r.liquidacionesEnResumen || 0} liquidaciones incluidas en resumen; {r.sinReciboIndividual || 0} personas sin recibo individual.
                  </span> : null}
                  {r.success && r.davidSeparadoVerificado && <span className="text-xs font-medium text-green-800">David: recibo separado verificado{r.empleadosFueraResumen ? ` · ${r.empleadosFueraResumen} empleado(s) fuera del resumen` : ''}.</span>}
                </div>
              ))}
              {syncResult.resultados.some(r => r.incidencias?.length) && (
                <details className="mt-2">
                  <summary className="min-h-[44px] inline-flex items-center cursor-pointer font-medium text-amber-900">Ver incidencias de conciliación</summary>
                  {syncResult.resultados.flatMap(r => r.incidencias || []).map((message, index) => (
                    <p key={index} className="mt-1 text-amber-800">Atención: {message}</p>
                  ))}
                </details>
              )}
              {!syncResult.dryRun && syncResult.success && <Link href="/admin/empleados" className="min-h-[44px] mt-2 inline-flex items-center font-medium text-gray-900 underline">Ver costes de personal</Link>}
            </div>
          )}
        </div>

        {/* Subida manual */}
        <div className="bg-white rounded-xl border p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-orange-50 rounded-lg">
              <DocumentArrowUpIcon className="h-6 w-6 text-orange-600" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Subida manual</h2>
              <p className="text-xs text-gray-500">Subir un archivo PDF de COSTES IO directamente</p>
            </div>
          </div>

          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Sube un PDF de <span className="font-medium">&quot;COSTES INTERNET OPERADORES&quot;</span> generado por la gestoría.
              Solo disponible para meses anteriores a septiembre de 2026. Para septiembre y meses posteriores usa OneDrive: el resumen manual no contiene la nómina independiente de David.
            </p>

            <div className="border-2 border-dashed border-gray-200 rounded-lg p-6 text-center hover:border-orange-300 transition-colors">
              <DocumentArrowUpIcon className="h-8 w-8 text-gray-400 mx-auto mb-2" />
              <p className="text-sm text-gray-600 mb-3">
                Arrastra un PDF aquí o haz clic para seleccionar
              </p>
              <label className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-orange-600 text-white rounded-lg hover:bg-orange-700 cursor-pointer text-sm font-medium ${uploading || syncing || loading ? 'opacity-50' : ''}`}>
                <DocumentArrowUpIcon className="h-4 w-4" />
                Seleccionar PDF
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf"
                  onChange={handleUpload}
                  className="hidden"
                  disabled={uploading || syncing || loading}
                />
              </label>
            </div>

            {uploading && (
              <div className="flex items-center gap-2 text-gray-500 text-sm">
                <ArrowPathIcon className="h-4 w-4 animate-spin" />
                Procesando PDF...
              </div>
            )}
          </div>

          {/* Upload result */}
          {uploadResult && (
            <div className={`p-4 rounded-lg text-sm ${uploadResult.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'}`}>
              {uploadResult.success ? (
                <>
                  <div className="flex items-center gap-2 mb-2">
                    <CheckCircleIcon className="h-5 w-5 text-green-500" />
                    <span className="font-semibold text-green-800">Carga exitosa</span>
                  </div>
                  <div className="space-y-1 text-green-700">
                    <p><span className="font-medium">Archivo:</span> {uploadResult.archivo}</p>
                    <p><span className="font-medium">Periodo:</span> {MESES[uploadResult.mes || 0]} {uploadResult.anio}</p>
                    <p><span className="font-medium">Trabajadores:</span> {uploadResult.empleadosProcesados} · {uploadResult.empleadosEnPDF} conceptos en el resumen (un finiquito no crea otro trabajador)</p>
                    {uploadResult.resumen && (
                      <div className="mt-2 pt-2 border-t border-green-200 grid grid-cols-2 gap-1">
                        <p>Bruto: {formatEur(uploadResult.resumen.totalBruto)}</p>
                        <p>Neto: {formatEur(uploadResult.resumen.totalNeto)}</p>
                        <p>IRPF: {formatEur(uploadResult.resumen.totalIRPF)}</p>
                        <p>SS Trab: {formatEur(uploadResult.resumen.totalSSTrabajador)}</p>
                        <p>SS Emp: {formatEur(uploadResult.resumen.totalSSEmpresa)}</p>
                        <p className="font-semibold">Coste: {formatEur(uploadResult.resumen.totalCosteEmpresa)}</p>
                      </div>
                    )}
                    {uploadResult.noEncontrados && uploadResult.noEncontrados.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-yellow-200 text-yellow-700">
                        <p className="font-medium">Empleados no encontrados en BD:</p>
                        {uploadResult.noEncontrados.map((name, i) => (
                          <p key={i} className="ml-2">• {name}</p>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-2">
                  <XCircleIcon className="h-5 w-5 text-red-500 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-red-800">Error al procesar</p>
                    <p className="text-red-700 mt-1">{uploadResult.error}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Información */}
      <details className="bg-gray-50 rounded-xl border p-4 text-sm text-gray-600">
        <summary className="min-h-[44px] inline-flex items-center cursor-pointer font-semibold text-gray-800">Información y reglas de importación</summary>
        <ul className="space-y-1 list-disc list-inside">
          <li>Se reconocen &quot;COSTES INTERNET OPERADORES&quot;, nóminas individuales y liquidaciones del mismo mes; se excluye SOTIC XXI.</li>
          <li>Se conserva la fila mensual y su conciliación bancaria; el sistema actualiza los importes sin borrar las nóminas de otros empleados.</li>
          <li>El sistema verifica automáticamente que Bruto = Neto + IRPF + SS Trabajador.</li>
          <li>Los empleados se identifican por su NIF. Si un empleado del PDF no está en la BD, se reportará.</li>
        </ul>
      </details>
    </div>
  );
}
