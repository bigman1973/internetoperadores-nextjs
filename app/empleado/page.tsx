'use client';

import { useSession } from 'next-auth/react';
import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { ReceiptPercentIcon, ClockIcon, DocumentTextIcon, ExclamationTriangleIcon, InformationCircleIcon } from '@heroicons/react/24/outline';
import AvisosGastos from '@/components/area5/AvisosGastos';
import { useImpersonation } from '@/components/empleado/ImpersonationContext';
import EmployeeTimesheetSummary from '@/components/imputaciones/EmployeeTimesheetSummary';
import type { ResumenPersonalImputaciones } from '@/lib/imputaciones-diarias';
import { useDraxtonPageScope } from '@/components/admin/DraxtonPageScope';
import { DRAXTON_OWN_PAGES, DRAXTON_PAGE_SURFACES } from '@/lib/area4/draxton-page-contract';

interface Alerta {
  tipo: string;
  nivel: string;
  titulo: string;
  descripcion: string;
  proyectos?: any[];
  peticiones?: Array<{ id: number; titulo: string; fechaResolucion: string | null }>;
  diasSinImputar?: number;
}

export default function EmpleadoPage() {
  const restricted = useDraxtonPageScope();
  return restricted ? <LimitedPortal /> : <LegacyPage />;
}

function LimitedPortal() {
  const { data: session } = useSession();
  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Hola, {session?.user?.name || 'Empleado'}</h1>
        <p className="text-gray-500 mt-1">Tu espacio personal y las páginas de Draxton disponibles</p>
      </div>
      <section aria-labelledby="mi-espacio-title" className="mb-8">
        <h2 id="mi-espacio-title" className="mb-3 text-lg font-semibold text-gray-900">Mi espacio</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {DRAXTON_OWN_PAGES.map(page => (
            <Link key={page.path} href={page.path} className="rounded-xl border bg-white p-6 font-semibold text-gray-900 transition-all hover:border-orange-200 hover:shadow-sm">
              {page.name}
            </Link>
          ))}
        </div>
      </section>
      <section aria-labelledby="draxton-title">
        <h2 id="draxton-title" className="mb-3 text-lg font-semibold text-gray-900">Draxton</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {DRAXTON_PAGE_SURFACES.map(page => (
            <Link key={page.path} href={page.path} className="rounded-xl border bg-white p-6 font-medium text-gray-900 transition-all hover:border-orange-200 hover:shadow-sm">
              {page.name}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

function LegacyPage() {
  const { data: session } = useSession();
  const { impersonatedEmail, impersonatedEmpleado, getQueryParam, isReady } = useImpersonation();
  const [alertas, setAlertas] = useState<Alerta[]>([]);
  const [resumenImputaciones, setResumenImputaciones] = useState<ResumenPersonalImputaciones | null>(null);
  const [loadingAlertas, setLoadingAlertas] = useState(true);
  // Última persona cuyos avisos ya se han pintado: recargar los de la misma
  // persona no vuelve a mostrar el esqueleto (evita saltos de contenido).
  const avisosCargadosDe = useRef<string | null>(null);

  useEffect(() => {
    async function fetchAlertas() {
      if (!isReady) return;
      try {
        const query = getQueryParam();
        if (avisosCargadosDe.current !== query) setLoadingAlertas(true);
        const res = await fetch(`/api/empleado/alertas${query ? `?${query}` : ''}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          setAlertas(data.alertas || []);
          setResumenImputaciones(data.resumenImputaciones || null);
          avisosCargadosDe.current = query;
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoadingAlertas(false);
      }
    }
    fetchAlertas();
  }, [impersonatedEmail, getQueryParam, isReady]);

  return (
    <div className="max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">
          Hola, {impersonatedEmpleado?.nombreCompleto || session?.user?.name || 'Empleado'}
        </h1>
        <p className="text-gray-500 mt-1">Portal de empleado de Internet Operadores</p>
      </div>

      <AvisosGastos compacto />
      {/* Avisos prioritarios al iniciar sesión */}
      {loadingAlertas ? (
        <div className="mb-6 min-h-[620px] animate-pulse rounded-2xl border border-slate-200 bg-white p-4 sm:min-h-[400px]" aria-label="Cargando avisos y resumen de imputaciones" role="status">
          <div className="h-5 w-48 rounded bg-slate-200" />
          <div className="mt-3 h-4 max-w-2xl rounded bg-slate-100" />
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map(item => <div key={item} className="h-20 rounded-xl bg-slate-100" />)}
          </div>
        </div>
      ) : alertas.filter(alerta => !alerta.tipo.startsWith('horas_sin_imputar')).length > 0 && (
        <div className="mb-6 space-y-3">
          {alertas.filter(alerta => !alerta.tipo.startsWith('horas_sin_imputar')).map((alerta, i) => {
            const esPeticion = alerta.tipo === 'peticiones_pendientes_validacion';
            const esError = alerta.nivel === 'error';
            return (
              <div
                key={i}
                className={`rounded-xl border p-4 ${
                  esPeticion
                    ? 'bg-violet-50 border-violet-300'
                    : esError
                      ? 'bg-red-50 border-red-200'
                      : 'bg-amber-50 border-amber-200'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                  {esPeticion ? (
                    <InformationCircleIcon className="w-5 h-5 mt-0.5 flex-shrink-0 text-violet-600" />
                  ) : (
                    <ExclamationTriangleIcon className={`w-5 h-5 mt-0.5 flex-shrink-0 ${esError ? 'text-red-500' : 'text-amber-500'}`} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className={`font-medium ${esPeticion ? 'text-violet-900' : esError ? 'text-red-800' : 'text-amber-800'}`}>
                      {alerta.titulo}
                    </p>
                    <p className={`text-sm mt-0.5 ${esPeticion ? 'text-violet-700' : esError ? 'text-red-600' : 'text-amber-600'}`}>
                      {alerta.descripcion}
                    </p>
                    {esPeticion && alerta.peticiones && (
                      <div className="mt-2 space-y-1">
                        {alerta.peticiones.slice(0, 3).map(peticion => (
                          <p key={peticion.id} className="truncate text-xs font-medium text-violet-900">#{peticion.id} · {peticion.titulo}</p>
                        ))}
                        {alerta.peticiones.length > 3 && <p className="text-xs text-violet-700">Y {alerta.peticiones.length - 3} más pendientes.</p>}
                      </div>
                    )}
                    {alerta.tipo === 'proyectos_pendientes' && alerta.proyectos && (
                      <div className="mt-2 space-y-1">
                        {alerta.proyectos.map((p: any, j: number) => (
                          <div key={j} className="flex flex-wrap items-center gap-2 text-sm">
                            <span className={`text-xs px-1.5 py-0.5 rounded ${p.proyecto.tipo === 'cliente' ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>
                              {p.proyecto.tipo === 'cliente' ? 'Cliente' : 'Interno'}
                            </span>
                            <span className="text-gray-700">{p.proyecto.nombre}</span>
                            <span className="text-amber-700 font-medium">{p.horasPendientes}h pendientes</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <Link
                    href={esPeticion ? `/peticiones${getQueryParam() ? `?${getQueryParam()}` : ''}` : '/empleado/imputaciones'}
                    className={`shrink-0 rounded-lg px-3 py-2 text-center text-xs font-medium text-white ${
                      esPeticion ? 'bg-violet-700 hover:bg-violet-800' : esError ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                  >
                    {esPeticion ? 'Revisar ahora' : 'Imputar ahora'}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loadingAlertas && resumenImputaciones && <EmployeeTimesheetSummary summary={resumenImputaciones} />}

      {/* Accesos rapidos: se pintan al terminar la carga de avisos para que no se desplacen (CLS) */}
      {!loadingAlertas && (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Link
          href="/empleado/imputaciones"
          className="flex items-center gap-4 p-6 bg-white rounded-xl border hover:border-orange-200 hover:shadow-sm transition-all"
        >
          <div className="p-3 bg-blue-50 rounded-lg">
            <ClockIcon className="h-8 w-8 text-blue-600" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900">Imputar Horas</h2>
            <p className="text-sm text-gray-500">Registra tu tiempo de trabajo semanal</p>
          </div>
        </Link>

        <Link
          href="/empleado/gastos"
          className="flex items-center gap-4 p-6 bg-white rounded-xl border hover:border-orange-200 hover:shadow-sm transition-all"
        >
          <div className="p-3 bg-orange-50 rounded-lg">
            <ReceiptPercentIcon className="h-8 w-8 text-orange-600" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900">Tickets de Gasto</h2>
            <p className="text-sm text-gray-500">Sube tickets y gestiona tus gastos</p>
          </div>
        </Link>

        <Link
          href="/empleado/nominas"
          className="flex items-center gap-4 p-6 bg-white rounded-xl border hover:border-orange-200 hover:shadow-sm transition-all"
        >
          <div className="p-3 bg-green-50 rounded-lg">
            <DocumentTextIcon className="h-8 w-8 text-green-600" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900">Mis Nominas</h2>
            <p className="text-sm text-gray-500">Consulta y descarga tus nominas</p>
          </div>
        </Link>

        <div className="flex items-center gap-4 p-6 bg-gray-50 rounded-xl border border-dashed">
          <div className="p-3 bg-gray-100 rounded-lg">
            <InformationCircleIcon className="h-8 w-8 text-gray-400" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-500">Mas secciones</h2>
            <p className="text-sm text-gray-400">Proximamente: vacaciones, formacion...</p>
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
