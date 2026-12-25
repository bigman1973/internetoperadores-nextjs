'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

type Fuente = { n: number; titulo: string; url: string; detalle: string };
type Respuesta = {
  respuesta: string;
  fuentes: Fuente[];
  generado: string;
  modo: 'consultas' | 'ia';
  auditoriaId: string;
};
type PreguntaRegistrada = {
  id: string;
  fecha: string;
  pregunta: string;
  respuesta: string;
  estado: string;
};

const SUGERENCIAS = [
  '¿qué me debe Draxton?',
  '¿qué clientes pierden dinero?',
  '¿qué vence en enero?',
  '¿cuánto facturamos en noviembre?',
];
const TIEMPO_LIMITE = 30_000;
const FOCO = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2';

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esRespuesta(valor: unknown): valor is Respuesta {
  return esObjeto(valor)
    && typeof valor.respuesta === 'string'
    && typeof valor.generado === 'string'
    && (valor.modo === 'consultas' || valor.modo === 'ia')
    && typeof valor.auditoriaId === 'string'
    && Array.isArray(valor.fuentes)
    && valor.fuentes.every((fuente: unknown) => esObjeto(fuente)
      && typeof fuente.n === 'number' && Number.isSafeInteger(fuente.n) && fuente.n > 0
      && typeof fuente.titulo === 'string'
      && typeof fuente.url === 'string'
      && typeof fuente.detalle === 'string');
}

function esRegistro(valor: unknown): valor is { preguntas: PreguntaRegistrada[] } {
  return esObjeto(valor) && Array.isArray(valor.preguntas)
    && valor.preguntas.every((pregunta: unknown) => esObjeto(pregunta)
      && typeof pregunta.id === 'string'
      && typeof pregunta.fecha === 'string'
      && typeof pregunta.pregunta === 'string'
      && typeof pregunta.respuesta === 'string'
      && typeof pregunta.estado === 'string');
}

function mensajeError(estado: number, datos: unknown): string {
  if (estado === 401) return 'Tu sesión ha caducado. Inicia sesión de nuevo.';
  if (estado === 403) return 'No tienes permiso para consultar estos datos.';
  if (esObjeto(datos) && typeof datos.error === 'string' && datos.error.trim()) {
    return datos.error;
  }
  return 'No se ha podido completar la consulta. Inténtalo de nuevo.';
}

// Solo rutas internas del área de administración; nunca direcciones externas.
function rutaFuente(valor: string): string | null {
  if (!valor.startsWith('/admin/') || /[\s\\\u0000-\u001f\u007f]/.test(valor)) return null;
  try {
    const url = new URL(valor, window.location.origin);
    const ruta = decodeURIComponent(url.pathname);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/admin/')
      || !ruta.startsWith('/admin/') || /[\\\u0000-\u001f\u007f]/.test(ruta)
      || ruta.includes('//') || ruta.split('/').some((parte) => parte === '.' || parte === '..')) {
      return null;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

function fechaLegible(valor: string): string {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? valor : fecha.toLocaleString('es-ES');
}

export default function PanelAssistant() {
  const id = useId();
  const [pregunta, setPregunta] = useState('');
  const [consultando, setConsultando] = useState(false);
  const [respuesta, setRespuesta] = useState<Respuesta | null>(null);
  const [error, setError] = useState('');
  const [registroVisible, setRegistroVisible] = useState(false);
  const [cargandoRegistro, setCargandoRegistro] = useState(false);
  const [registro, setRegistro] = useState<PreguntaRegistrada[] | null>(null);
  const [errorRegistro, setErrorRegistro] = useState('');
  const entradaRef = useRef<HTMLTextAreaElement>(null);
  const respuestaRef = useRef<HTMLHeadingElement>(null);
  const consultaRef = useRef<AbortController | null>(null);
  const registroRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const consulta = consultaRef.current;
    const auditoria = registroRef.current;
    consultaRef.current = null;
    registroRef.current = null;
    consulta?.abort();
    auditoria?.abort();
  }, []);

  useEffect(() => {
    if (respuesta) respuestaRef.current?.focus();
  }, [respuesta]);

  async function consultar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (consultaRef.current) return;
    const texto = pregunta.trim();
    if (!texto || texto.length > 1000) {
      setError('Escribe una pregunta de entre 1 y 1000 caracteres.');
      entradaRef.current?.focus();
      return;
    }

    const controlador = new AbortController();
    consultaRef.current = controlador;
    let agotado = false;
    const temporizador = window.setTimeout(() => {
      agotado = true;
      controlador.abort();
    }, TIEMPO_LIMITE);
    setConsultando(true);
    setError('');
    setRespuesta(null);

    try {
      const resultado = await fetch('/api/admin/preguntale-al-panel', {
        method: 'POST',
        credentials: 'same-origin',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ pregunta: texto }),
        signal: controlador.signal,
      });
      const datos: unknown = await resultado.json().catch(() => null);
      if (consultaRef.current !== controlador) return;
      if (agotado) throw new Error('timeout');
      if (!resultado.ok) {
        setError(mensajeError(resultado.status, datos));
      } else if (!esRespuesta(datos)) {
        setError('La respuesta no tiene el formato esperado. Inténtalo de nuevo.');
      } else {
        setRespuesta(datos);
      }
    } catch {
      if (consultaRef.current === controlador) {
        setError(agotado
          ? 'La consulta ha tardado más de 30 segundos. Inténtalo de nuevo.'
          : 'No se ha podido conectar con el panel. Inténtalo de nuevo.');
      }
    } finally {
      window.clearTimeout(temporizador);
      if (consultaRef.current === controlador) {
        consultaRef.current = null;
        setConsultando(false);
      }
    }
  }

  async function alternarRegistro() {
    if (registroVisible) {
      const controlador = registroRef.current;
      registroRef.current = null;
      controlador?.abort();
      setRegistroVisible(false);
      setCargandoRegistro(false);
      return;
    }
    if (registroRef.current) return;
    setRegistroVisible(true);
    setCargandoRegistro(true);
    setErrorRegistro('');
    setRegistro(null);
    const controlador = new AbortController();
    registroRef.current = controlador;
    let agotado = false;
    const temporizador = window.setTimeout(() => {
      agotado = true;
      controlador.abort();
    }, TIEMPO_LIMITE);

    // Esta petición solo se ejecuta al abrir explícitamente el registro.
    try {
      const resultado = await fetch('/api/admin/preguntale-al-panel/auditoria', {
        method: 'GET',
        credentials: 'same-origin',
        mode: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: controlador.signal,
      });
      const datos: unknown = await resultado.json().catch(() => null);
      if (registroRef.current !== controlador) return;
      if (agotado) throw new Error('timeout');
      if (!resultado.ok) {
        setErrorRegistro(mensajeError(resultado.status, datos));
      } else if (!esRegistro(datos)) {
        setErrorRegistro('No se ha podido leer el registro de preguntas.');
      } else {
        setRegistro(datos.preguntas);
      }
    } catch {
      if (registroRef.current === controlador) {
        setErrorRegistro(agotado
          ? 'El registro ha tardado más de 30 segundos. Cierra y vuelve a abrir el registro.'
          : 'No se ha podido cargar el registro. Cierra y vuelve a abrirlo.');
      }
    } finally {
      window.clearTimeout(temporizador);
      if (registroRef.current === controlador) {
        registroRef.current = null;
        setCargandoRegistro(false);
      }
    }
  }

  return (
    <section
      data-testid="m16-assistant"
      aria-labelledby={`${id}-titulo`}
      className="mx-auto w-full min-w-0 max-w-4xl rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm sm:p-6"
    >
      <header className="min-w-0 space-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h2 id={`${id}-titulo`} className="break-words text-xl font-semibold sm:text-2xl">Pregúntale al panel</h2>
          <span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-900">Solo lectura · Pruebas</span>
        </div>
        <p id={`${id}-ayuda`} className="break-words text-sm leading-6 text-slate-600">
          Solo consulta los datos visibles para ti en el panel. No realiza acciones, no envía correos y no accede al ISP.
        </p>
      </header>

      <div className="mt-5 flex min-w-0 flex-wrap gap-2" role="group" aria-label="Preguntas de ejemplo">
        {SUGERENCIAS.map((texto) => (
          <button
            key={texto}
            type="button"
            disabled={consultando}
            onClick={() => { setPregunta(texto); entradaRef.current?.focus(); }}
            className={`min-h-11 max-w-full whitespace-normal break-words rounded-xl border border-slate-300 px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 ${FOCO}`}
          >
            {texto}
          </button>
        ))}
      </div>

      <form onSubmit={consultar} className="mt-5 min-w-0 space-y-3" aria-busy={consultando}>
        <label htmlFor={`${id}-pregunta`} className="block text-sm font-semibold">Pregunta al panel</label>
        <textarea
          ref={entradaRef}
          id={`${id}-pregunta`}
          name="pregunta"
          value={pregunta}
          onChange={(evento) => setPregunta(evento.target.value)}
          maxLength={1000}
          required
          rows={4}
          aria-describedby={`${id}-ayuda ${id}-limite`}
          className={`block min-h-28 w-full min-w-0 max-w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-base leading-6 placeholder:text-slate-500 ${FOCO}`}
          placeholder="Por ejemplo: ¿qué me debe Draxton?"
        />
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <p id={`${id}-limite`} className="text-sm text-slate-500">{pregunta.length}/1000 caracteres</p>
          <button
            type="submit"
            disabled={consultando || !pregunta.trim()}
            className={`min-h-11 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 ${FOCO}`}
          >
            {consultando ? 'Consultando' : 'Preguntar'}
          </button>
        </div>
      </form>

      <p role="status" aria-live="polite" aria-atomic="true" className="mt-3 text-sm text-slate-600">
        {consultando ? 'Consultando los datos visibles del panel…' : respuesta ? 'Respuesta disponible.' : ''}
      </p>
      {error && <p role="alert" className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-red-50 p-3 text-sm text-red-800 [overflow-wrap:anywhere]">{error}</p>}

      {respuesta && (
        <article className="mt-5 min-w-0 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 ref={respuestaRef} tabIndex={-1} className={`rounded text-lg font-semibold ${FOCO}`}>Respuesta</h3>
          <p className="whitespace-pre-wrap break-words text-sm leading-7 [overflow-wrap:anywhere]">{respuesta.respuesta}</p>
          <p className="break-words text-xs leading-5 text-slate-600 [overflow-wrap:anywhere]">
            Generado: {fechaLegible(respuesta.generado)} · Modo: {respuesta.modo === 'ia' ? 'IA' : 'Consultas'}
            {' · '}Registro: {respuesta.auditoriaId}
          </p>
          <div className="min-w-0 border-t border-slate-200 pt-4">
            <h4 className="text-sm font-semibold">Fuentes</h4>
            {respuesta.fuentes.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No se han indicado fuentes.</p>
            ) : (
              <ul className="mt-3 min-w-0 space-y-3">
                {respuesta.fuentes.map((fuente, indice) => {
                  const ruta = rutaFuente(fuente.url);
                  return (
                    <li key={`${fuente.n}-${indice}`} className="min-w-0 text-sm">
                      {ruta ? (
                        <a href={ruta} className={`inline-flex min-h-11 max-w-full items-center rounded px-1 py-2 font-medium text-blue-700 underline underline-offset-4 ${FOCO}`}>
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">[{fuente.n}] {fuente.titulo}</span>
                        </a>
                      ) : (
                        <p className="break-words font-medium [overflow-wrap:anywhere]">[{fuente.n}] {fuente.titulo} (enlace no disponible)</p>
                      )}
                      <p className="whitespace-pre-wrap break-words leading-6 text-slate-600 [overflow-wrap:anywhere]">{fuente.detalle}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </article>
      )}

      <div className="mt-6 min-w-0 border-t border-slate-200 pt-4">
        <button
          type="button"
          aria-expanded={registroVisible}
          aria-controls={`${id}-registro`}
          onClick={alternarRegistro}
          className={`min-h-11 max-w-full rounded-xl border border-slate-300 px-4 py-2 text-left text-sm font-medium hover:bg-slate-50 ${FOCO}`}
        >
          {registroVisible ? 'Ocultar registro de preguntas' : 'Ver registro de preguntas'}
        </button>
        <div id={`${id}-registro`} hidden={!registroVisible} className="mt-4 min-w-0 space-y-3" aria-busy={cargandoRegistro}>
          <h3 className="text-base font-semibold">Registro de preguntas recientes</h3>
          <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-slate-600">
            {cargandoRegistro ? 'Cargando registro…' : registro ? `${registro.length} preguntas en el registro.` : ''}
          </p>
          {errorRegistro && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-red-800 [overflow-wrap:anywhere]">{errorRegistro}</p>}
          {registro?.length === 0 && <p className="text-sm text-slate-600">Todavía no hay preguntas registradas.</p>}
          {registro && registro.length > 0 && (
            <ul className="min-w-0 space-y-3">
              {registro.map((item, indice) => (
                <li key={`${item.id}-${indice}`} className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
                  <p className="break-words text-xs text-slate-600 [overflow-wrap:anywhere]">{fechaLegible(item.fecha)} · Estado: {item.estado}</p>
                  <p className="whitespace-pre-wrap break-words font-medium [overflow-wrap:anywhere]">{item.pregunta}</p>
                  <p className="whitespace-pre-wrap break-words leading-6 text-slate-700 [overflow-wrap:anywhere]">{item.respuesta}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
