'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DocumentTextIcon, ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import { useSession } from 'next-auth/react';

type Importe = number | string | null;
interface Documento { url: string; tipo: string }
interface Nomina {
  id: string;
  mes: number;
  anio: number;
  devengadoTotal: Importe;
  netoPercibir: Importe;
  liquidacionNeto: Importe;
  liquidacionDevengado: Importe;
  irpf: Importe;
  ssTrabajador: Importe;
  documentos: Documento[];
}
interface RespuestaNominas {
  empleado: { nombreCompleto: string };
  nominas: Nomina[];
  hayMas: boolean;
  offset: number;
  isImpersonating: boolean;
}
interface Vista {
  identidad: string | null;
  estado: 'cargando' | 'listo' | 'error';
  datos: RespuestaNominas | null;
}

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const TAMANO_PAGINA = 25;
const DOCUMENTO_URL = /^\/api\/empleado\/nominas\/documento\/[A-Za-z0-9!_.~-]{4,220}$/;
const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

function numero(valor: unknown): number | null {
  if (typeof valor !== 'number' && typeof valor !== 'string') return null;
  if (typeof valor === 'string' && !valor.trim()) return null;
  const resultado = Number(valor);
  return Number.isFinite(resultado) ? resultado : null;
}

function formatEur(valor: Importe): string {
  const importe = numero(valor);
  return importe === null ? '—' : euros.format(importe);
}

function formatDeduccion(valor: Importe): string {
  const importe = numero(valor);
  return importe === null ? '—' : euros.format(importe === 0 ? 0 : -Math.abs(importe));
}

function objeto(valor: unknown): valor is Record<string, unknown> {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function esDocumento(valor: unknown): valor is Documento {
  if (!objeto(valor) || typeof valor.url !== 'string' || typeof valor.tipo !== 'string') return false;
  // Comparar la coincidencia completa también rechaza un salto de línea final.
  return DOCUMENTO_URL.exec(valor.url)?.[0] === valor.url;
}

function leerRespuesta(valor: unknown, offset: number): RespuestaNominas {
  if (!objeto(valor) || Object.hasOwn(valor, 'error') || !objeto(valor.empleado)
    || typeof valor.empleado.nombreCompleto !== 'string' || !valor.empleado.nombreCompleto.trim()
    || !Array.isArray(valor.nominas) || typeof valor.hayMas !== 'boolean'
    || typeof valor.isImpersonating !== 'boolean' || valor.offset !== offset) {
    throw new Error('Respuesta de nóminas inválida');
  }
  const nominas: Nomina[] = valor.nominas.map((nom: unknown) => {
    if (!objeto(nom) || typeof nom.id !== 'string' || !nom.id
      || !Number.isInteger(nom.mes) || Number(nom.mes) < 1 || Number(nom.mes) > 12
      || !Number.isInteger(nom.anio) || !Array.isArray(nom.documentos)
      || numero(nom.devengadoTotal) === null || numero(nom.netoPercibir) === null
      || !['liquidacionNeto', 'liquidacionDevengado', 'irpf', 'ssTrabajador']
        .every(campo => nom[campo] === null || numero(nom[campo]) !== null)) {
      throw new Error('Nómina inválida');
    }
    return {
      id: nom.id, mes: Number(nom.mes), anio: Number(nom.anio),
      devengadoTotal: nom.devengadoTotal as Importe, netoPercibir: nom.netoPercibir as Importe,
      liquidacionNeto: nom.liquidacionNeto as Importe, liquidacionDevengado: nom.liquidacionDevengado as Importe,
      irpf: nom.irpf as Importe, ssTrabajador: nom.ssTrabajador as Importe,
      documentos: nom.documentos.filter(esDocumento).map(doc => ({ url: doc.url, tipo: doc.tipo })),
    };
  });
  return {
    empleado: { nombreCompleto: valor.empleado.nombreCompleto }, nominas,
    hayMas: valor.hayMas, offset, isImpersonating: valor.isImpersonating,
  };
}

export default function MisNominasPage() {
  const { data: session, status } = useSession();
  // Solo invalida la vista: ni los IDs ni el estado acting se envían a la API.
  const identidad = status === 'authenticated' && session?.user?.id
    ? JSON.stringify([session.user.id, session.impersonation?.sessionId ?? null]) : null;
  const [vista, setVista] = useState<Vista>({ identidad, estado: 'cargando', datos: null });
  const generacion = useRef(0);
  const peticion = useRef<AbortController | null>(null);

  const cargar = useCallback(async (offset = 0, anteriores: RespuestaNominas | null = null) => {
    if (!identidad) return;
    peticion.current?.abort();
    const controller = new AbortController();
    peticion.current = controller;
    const actual = ++generacion.current;
    setVista({ identidad, estado: 'cargando', datos: null });
    try {
      const url = offset === 0 ? '/api/empleado/nominas' : `/api/empleado/nominas?offset=${offset}`;
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error('No se pudieron cargar las nóminas');
      const body: unknown = await res.json();
      if (controller.signal.aborted || actual !== generacion.current) return;
      const datos = leerRespuesta(body, offset);
      // No mezclar páginas si el servidor ha cambiado la identidad efectiva.
      if (anteriores && (anteriores.empleado.nombreCompleto !== datos.empleado.nombreCompleto
        || anteriores.isImpersonating !== datos.isImpersonating)) {
        throw new Error('La identidad efectiva ha cambiado');
      }
      setVista({
        identidad, estado: 'listo',
        datos: { ...datos, nominas: anteriores ? [...anteriores.nominas, ...datos.nominas] : datos.nominas },
      });
    } catch {
      if (!controller.signal.aborted && actual === generacion.current) {
        setVista({ identidad, estado: 'error', datos: null });
      }
    } finally {
      if (peticion.current === controller) peticion.current = null;
    }
  }, [identidad]);

  useEffect(() => {
    setVista({ identidad, estado: 'cargando', datos: null });
    if (identidad) void cargar();
    return () => {
      ++generacion.current;
      peticion.current?.abort();
      peticion.current = null;
    };
  }, [cargar, identidad]);

  // Ocultar los datos anteriores ya en el primer render, antes del efecto.
  const vigente = identidad && vista.identidad === identidad ? vista : null;
  const datos = vigente?.estado === 'listo' ? vigente.datos : null;
  const cargando = status === 'loading' || (!!identidad && (!vigente || vigente.estado === 'cargando'));
  const error = status !== 'loading' && (!identidad || vigente?.estado === 'error');

  return (
    <div className="min-w-0 space-y-5">
      <header className="min-w-0 space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Mis nóminas</h1>
        <p className="text-sm text-gray-600">Solo ves tus nóminas y tus recibos individuales.</p>
        {datos && (
          <div className="min-w-0 space-y-1">
            <p className="break-words font-medium text-gray-900">{datos.empleado.nombreCompleto}</p>
            {datos.isImpersonating && <p className="text-xs text-amber-800">Vista de la identidad activa</p>}
          </div>
        )}
      </header>

      {cargando && (
        <div role="status" aria-live="polite" aria-label="Cargando nóminas" className="space-y-3">
          <p className="text-sm text-gray-600">Cargando tus nóminas…</p>
          <div aria-hidden="true" className="h-44 animate-pulse rounded-xl border bg-gray-100" />
          <div aria-hidden="true" className="h-44 animate-pulse rounded-xl border bg-gray-100" />
        </div>
      )}

      {error && (
        <div role="alert" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm text-amber-900">{identidad ? 'No se pudieron cargar tus nóminas. Vuelve a intentarlo.' : 'Inicia sesión para consultar tus nóminas.'}</p>
          {identidad && <button type="button" onClick={() => { if (!peticion.current) void cargar(); }}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700">
            Reintentar
          </button>}
        </div>
      )}

      {datos && (datos.nominas.length === 0 ? (
        <div role="status" className="rounded-xl border bg-white p-6 text-center">
          <DocumentTextIcon aria-hidden="true" className="mx-auto mb-3 h-8 w-8 text-gray-400" />
          <p className="font-medium text-gray-900">Todavía no tienes nóminas disponibles</p>
          <p className="mt-1 text-sm text-gray-600">Tus recibos individuales aparecerán aquí cuando estén disponibles.</p>
        </div>
      ) : (
        <section aria-label="Tus nóminas" className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          {datos.nominas.map((nom, index) => (
            <article key={`${nom.id}-${index}`} className="min-w-0 space-y-4 rounded-xl border bg-white p-4 sm:p-5">
              <div className="flex min-w-0 items-center gap-2">
                <DocumentTextIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-gray-500" />
                <h2 className="break-words text-lg font-semibold text-gray-900">{MESES[nom.mes]} {nom.anio}</h2>
              </div>
              <dl className="grid min-w-0 grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-sm text-gray-600">Devengado</dt>
                  <dd className="break-words font-medium tabular-nums text-gray-900">{formatEur(nom.devengadoTotal)}</dd>
                </div>
                <div className="min-w-0 rounded-lg bg-green-50 p-2">
                  <dt className="text-sm text-green-900">Neto a percibir</dt>
                  <dd className="break-words text-lg font-semibold tabular-nums text-green-800">{formatEur(nom.netoPercibir)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm text-gray-600">IRPF</dt>
                  <dd className="break-words tabular-nums text-gray-900">{formatDeduccion(nom.irpf)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm text-gray-600">SS trabajador</dt>
                  <dd className="break-words tabular-nums text-gray-900">{formatDeduccion(nom.ssTrabajador)}</dd>
                </div>
                {nom.liquidacionDevengado !== null && (
                  <div className="min-w-0">
                    <dt className="text-sm text-amber-800">Liquidación devengada incluida</dt>
                    <dd className="break-words tabular-nums text-amber-900">{formatEur(nom.liquidacionDevengado)}</dd>
                  </div>
                )}
                {nom.liquidacionNeto !== null && (
                  <div className="min-w-0">
                    <dt className="text-sm text-amber-800">Liquidación neta incluida</dt>
                    <dd className="break-words tabular-nums text-amber-900">{formatEur(nom.liquidacionNeto)}</dd>
                  </div>
                )}
              </dl>
              <div className="flex min-w-0 flex-wrap gap-2 border-t pt-3">
                {nom.documentos.length ? nom.documentos.map((doc, i) => (
                  <a key={`${doc.url}-${i}`} href={doc.url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-lg border border-orange-200 px-3 py-2 text-sm font-medium text-orange-800 hover:bg-orange-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700">
                    <ArrowDownTrayIcon aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {doc.tipo === 'LIQUIDACION' ? 'Liquidación PDF' : 'Nómina PDF'}
                  </a>
                )) : <p className="text-sm text-gray-600">Recibo individual no disponible</p>}
              </div>
            </article>
          ))}
        </section>
      ))}

      {datos?.hayMas && (
        <button type="button" onClick={() => { if (!peticion.current) void cargar(datos.offset + TAMANO_PAGINA, datos); }}
          className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border bg-white px-4 py-3 text-sm font-medium text-gray-900 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 sm:w-auto">
          Cargar más
        </button>
      )}
    </div>
  );
}
