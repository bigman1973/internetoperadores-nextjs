'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { IspMandaPlan } from '@/lib/area1-isp-manda-types'
import type { ResultadoReglaIspManda } from '@/lib/area1-isp-manda'

const API = '/api/admin/crm/isp/regla-isp-manda'
const CONFIRMACION = 'CONFIRMAR_ISP_MANDA'
const resumenCampos: Array<keyof IspMandaPlan['resumen']> = [
  'propuestasPendientes', 'cuentasIsp', 'crearEmpresas', 'crearContactos', 'fichasCrear',
  'enlazarEmpresas', 'enlazarContactos', 'enlazarWeb', 'enlaces', 'conservarEnlaces',
  'propuestasConfirmar', 'propuestasDescartar', 'titularesAutonomosCrear', 'cuentasExcluidas',
  'relacionesTitularCrear', 'relacionesEmpresaWebCrear',
]
const conteosCampos: Array<keyof ResultadoReglaIspManda['conteos']> = [
  'empresasCreadas', 'contactosCreados', 'fichasCreadas', 'enlacesEmpresa', 'enlacesContacto',
  'enlacesWeb', 'enlacesEmpresaWeb', 'titularesAutonomosCreados', 'propuestasConfirmadas', 'propuestasDescartadas',
]
const objeto = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const texto = (value: unknown): value is string => typeof value === 'string'
const textos = (value: unknown): value is string[] => Array.isArray(value) && value.every(texto)
const conteo = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
const hashValido = (value: unknown): value is string => texto(value) && /^[a-f0-9]{64}$/.test(value)

function esPlan(value: unknown): value is IspMandaPlan {
  if (!objeto(value) || value.version !== 'isp-manda-v1' || !hashValido(value.hash)
    || !objeto(value.resumen) || !resumenCampos.every(key => conteo(value.resumen[key]))
    || !textos(value.avisos) || !Array.isArray(value.acciones) || !Array.isArray(value.decisiones)
    || !Array.isArray(value.relaciones)
    || !Array.isArray(value.excluidas) || !value.excluidas.every(e => objeto(e) && texto(e.ispClienteRowId)
      && texto(e.codigoIsp) && texto(e.nombreIsp) && texto(e.motivo))) return false
  if (!value.acciones.every(a => objeto(a) && texto(a.key) && a.key.length > 0
    && texto(a.ispClienteRowId) && texto(a.codigoIsp) && texto(a.nombreIsp)
    && ['EMPRESA', 'CONTACTO', 'WEB'].includes(String(a.categoria))
    && ['CREAR', 'ENLAZAR', 'CONSERVAR'].includes(String(a.accion))
    && (a.destinoId === null || texto(a.destinoId)) && (a.propuestaId === null || texto(a.propuestaId))
    && textos(a.motivos))) return false
  if (!value.decisiones.every(d => objeto(d) && texto(d.id) && d.id.length > 0
    && ['CONFIRMAR', 'DESCARTAR'].includes(String(d.accion)) && texto(d.motivo))) return false
  if (!value.relaciones.every(r => objeto(r) && texto(r.key) && r.key.length > 0
    && texto(r.ispClienteRowId) && r.ispClienteRowId.length > 0 && texto(r.codigoIsp) && texto(r.nombreIsp)
    && ['TITULAR', 'EMPRESA_WEB'].includes(String(r.tipo)) && r.accion === 'CREAR'
    && texto(r.empresaAccionKey) && r.empresaAccionKey.length > 0
    && texto(r.destinoAccionKey) && r.destinoAccionKey.length > 0 && textos(r.motivos))) return false
  // No aceptar un listado recortado, duplicado o discordante con sus totales.
  const plan = value as IspMandaPlan
  const contar = (categoria: string, accion: string) => plan.acciones.filter(a => a.categoria === categoria && a.accion === accion).length
  const accionesPorKey = new Map(plan.acciones.map(a => [a.key, a]))
  const cuentasExcluidas = new Set(plan.excluidas.map(e => e.ispClienteRowId))
  const r = plan.resumen
  return new Set(plan.acciones.map(a => a.key)).size === plan.acciones.length
    && new Set(plan.decisiones.map(d => d.id)).size === plan.decisiones.length
    && new Set(plan.excluidas.map(e => e.ispClienteRowId)).size === plan.excluidas.length
    && new Set(plan.relaciones.map(rel => rel.key)).size === plan.relaciones.length
    && new Set(plan.relaciones.map(rel => JSON.stringify([rel.tipo, rel.empresaAccionKey, rel.destinoAccionKey]))).size === plan.relaciones.length
    && plan.relaciones.every(rel => {
      const empresa = accionesPorKey.get(rel.empresaAccionKey)
      const destino = accionesPorKey.get(rel.destinoAccionKey)
      return !cuentasExcluidas.has(rel.ispClienteRowId) && empresa?.categoria === 'EMPRESA'
        && destino?.categoria === (rel.tipo === 'TITULAR' ? 'CONTACTO' : 'WEB')
        && [empresa, destino].every(a => a && (a.accion === 'CREAR' || a.accion === 'ENLAZAR')
          && a.ispClienteRowId === rel.ispClienteRowId && a.codigoIsp === rel.codigoIsp && a.nombreIsp === rel.nombreIsp)
    })
    && r.relacionesTitularCrear === plan.relaciones.filter(rel => rel.tipo === 'TITULAR').length
    && r.relacionesEmpresaWebCrear === plan.relaciones.filter(rel => rel.tipo === 'EMPRESA_WEB').length
    && r.cuentasExcluidas === plan.excluidas.length
    && plan.excluidas.every(e => !plan.acciones.some(a => a.ispClienteRowId === e.ispClienteRowId && a.accion !== 'CONSERVAR'))
    && r.crearEmpresas === contar('EMPRESA', 'CREAR') && r.crearContactos === contar('CONTACTO', 'CREAR')
    && r.fichasCrear === r.crearEmpresas + r.crearContactos
    && r.enlazarEmpresas === contar('EMPRESA', 'ENLAZAR') && r.enlazarContactos === contar('CONTACTO', 'ENLAZAR')
    && r.enlazarWeb === contar('WEB', 'ENLAZAR') && r.enlaces === r.enlazarEmpresas + r.enlazarContactos + r.enlazarWeb
    && r.conservarEnlaces === plan.acciones.filter(a => a.accion === 'CONSERVAR').length
    && r.propuestasConfirmar === plan.decisiones.filter(d => d.accion === 'CONFIRMAR').length
    && r.propuestasDescartar === plan.decisiones.filter(d => d.accion === 'DESCARTAR').length
    && r.propuestasPendientes === plan.decisiones.length && r.titularesAutonomosCrear <= r.crearContactos
}

function esResultado(value: unknown, hashEsperado: string): value is ResultadoReglaIspManda {
  return objeto(value) && value.ok === true && typeof value.duplicado === 'boolean'
    && value.version === 'isp-manda-v1' && value.hash === hashEsperado && objeto(value.conteos)
    && conteosCampos.every(key => conteo(value.conteos[key])) && textos(value.avisos)
    && typeof value.duracionMs === 'number' && Number.isFinite(value.duracionMs) && value.duracionMs >= 0
}

// Nunca renderizar emails, tampoco si vienen incrustados en nombres, razones o avisos.
function sinCorreo(value: string, vacio = '—'): string {
  return value.includes('@') ? 'Dato oculto (contiene correo electrónico)' : value || vacio
}
function mensajeHttp(status: number, confirmando: boolean): string {
  if (status === 409) return 'La simulación ya no es válida o hay un conflicto (409). Vuelve a simular y revisa el nuevo plan antes de confirmar.'
  if (status === 401 || status === 403) return 'No se ha autorizado esta operación. La simulación se ha invalidado; vuelve a simular cuando tengas acceso.'
  return confirmando
    ? 'No se pudo verificar la confirmación. No se reintentará automáticamente. Vuelve a simular antes de cualquier nueva confirmación.'
    : 'No se pudo obtener la simulación. Vuelve a simular; no se ha enviado ninguna confirmación.'
}

/** La página decide el entorno y el render. El cliente no autoriza ni habilita puertas. */
export default function CrmIspMandaPanel({ entorno = 'staging' }: { entorno?: 'staging' | 'producción' } = {}) {
  const id = useId()
  const [plan, setPlan] = useState<IspMandaPlan | null>(null)
  const [resultado, setResultado] = useState<ResultadoReglaIspManda | null>(null)
  const [operacion, setOperacion] = useState<'simular' | 'confirmar' | null>(null)
  const [revisado, setRevisado] = useState(false)
  const [frase, setFrase] = useState('')
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const generacion = useRef(0)
  const bloqueo = useRef(false)
  const planVigente = useRef<IspMandaPlan | null>(null)
  const revision = useRef({ revisado: false, frase: '' })
  const solicitud = useRef<AbortController | null>(null)
  const ocupado = operacion !== null
  const hayCambios = plan !== null && (plan.relaciones.length > 0 || plan.decisiones.length > 0 || plan.acciones.some(a => a.accion !== 'CONSERVAR'))
  const puedeConfirmar = !ocupado && hayCambios && revisado && frase === CONFIRMACION

  useEffect(() => () => {
    // Desmontar no cancela una transacción POST ya recibida por el servidor.
    generacion.current++
    planVigente.current = null
    revision.current = { revisado: false, frase: '' }
    solicitud.current?.abort()
    bloqueo.current = false
  }, [])

  function limpiarPlan() {
    planVigente.current = null
    revision.current = { revisado: false, frase: '' }
    setPlan(null)
    setRevisado(false)
    setFrase('')
  }

  function invalidarPlan() {
    generacion.current++
    limpiarPlan()
    return generacion.current
  }

  function cancelar() {
    if (bloqueo.current) return
    invalidarPlan()
    setResultado(null)
    setError('')
    setMensaje('Simulación cancelada. La huella se ha invalidado. Vuelve a simular para continuar.')
  }

  async function simular() {
    if (bloqueo.current) return
    bloqueo.current = true // Síncrono: también bloquea dos clics antes del siguiente render.
    const turno = invalidarPlan()
    const controller = new AbortController()
    solicitud.current = controller
    setOperacion('simular')
    setResultado(null)
    setError('')
    setMensaje('')
    let fallo = mensajeHttp(0, false)
    try {
      const response = await fetch(API, { method: 'GET', cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
      if (turno !== generacion.current) return
      if (!response.ok) { fallo = mensajeHttp(response.status, false); throw new Error('HTTP') }
      const body: unknown = await response.json()
      if (turno !== generacion.current) return
      if (!objeto(body) || !esPlan(body.plan)) {
        fallo = 'Simulación incompleta o no verificable. La huella se ha invalidado. Vuelve a simular.'
        throw new Error('PLAN_INVALIDO')
      }
      planVigente.current = body.plan
      setPlan(body.plan)
    } catch {
      if (turno !== generacion.current) return
      limpiarPlan()
      setError(fallo)
    } finally {
      if (turno === generacion.current) {
        solicitud.current = null
        bloqueo.current = false
        setOperacion(null)
      }
    }
  }

  async function confirmar() {
    // La referencia, además del estado, impide usar handlers de una revisión vieja.
    if (bloqueo.current || !plan || planVigente.current !== plan || !hayCambios
      || !revision.current.revisado || revision.current.frase !== CONFIRMACION || !hashValido(plan.hash)) return
    bloqueo.current = true
    const hashEsperado = plan.hash
    const turno = invalidarPlan() // Consumir la revisión antes de iniciar el único POST.
    const controller = new AbortController()
    solicitud.current = controller
    setOperacion('confirmar')
    setResultado(null)
    setError('')
    setMensaje('')
    let fallo = mensajeHttp(0, true)
    try {
      const response = await fetch(API, {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmacion: CONFIRMACION, hashEsperado }),
      })
      if (turno !== generacion.current) return
      if (!response.ok) { fallo = mensajeHttp(response.status, true); throw new Error('HTTP') }
      const body: unknown = await response.json()
      if (turno !== generacion.current) return
      if (!objeto(body) || !esResultado(body.resultado, hashEsperado)) throw new Error('RESULTADO_INVALIDO')
      setResultado(body.resultado)
    } catch {
      if (turno !== generacion.current) return
      limpiarPlan()
      setError(fallo)
    } finally {
      if (turno === generacion.current) {
        solicitud.current = null
        bloqueo.current = false
        setOperacion(null)
      }
    }
  }

  return (
    <section aria-labelledby={`${id}-titulo`} aria-busy={ocupado} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="space-y-2">
        <h2 id={`${id}-titulo`} className="text-lg font-semibold text-slate-900">Aplicar regla ISP manda</h2>
        <p className="text-sm text-slate-700">Simula primero y revisa todas las acciones, relaciones y decisiones. Sólo la confirmación explícita aplica el plan a la base local de {entorno}.</p>
        <p className="text-sm text-slate-600">Las fichas antiguas no se borran ni se sobrescriben; se conservan los enlaces históricos. No se inventan campos, no se escribe hacia ISP y no se envía nada a Brevo.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={ocupado} onClick={simular} className="rounded-md bg-slate-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {operacion === 'simular' ? 'Simulando…' : plan ? 'Volver a simular' : 'Simular regla ISP manda'}
        </button>
        <button type="button" disabled={ocupado || !plan} onClick={cancelar} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Cancelar simulación</button>
      </div>
      {ocupado && <p role="status" className="text-sm text-slate-700">{operacion === 'simular' ? 'Obteniendo el plan completo, sin aplicar cambios.' : 'Confirmando una sola vez. La revisión y la huella ya se han consumido; no hay reintento automático.'}</p>}
      {error && <p role="alert" className="text-sm font-medium text-red-800">{error}</p>}
      {mensaje && <p role="status" className="text-sm text-slate-700">{mensaje}</p>}
      {plan && <div className="space-y-4 text-sm text-slate-700">
        <p className="font-medium">Simulación: {plan.resumen.cuentasIsp} cuentas ISP · {plan.resumen.propuestasPendientes} propuestas pendientes. Estos totales todavía no son un resultado aplicado.</p>
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 md:grid-cols-3">
          {([
            ['fichasCrear', 'Fichas a crear'], ['crearEmpresas', 'Empresas a crear'], ['crearContactos', 'Contactos a crear'],
            ['titularesAutonomosCrear', 'Titulares autónomos a crear (incluidos en contactos)'],
            ['enlaces', 'Enlaces a establecer (total)'], ['enlazarEmpresas', 'Enlaces a empresas'], ['enlazarContactos', 'Enlaces a contactos'],
            ['enlazarWeb', 'Enlaces web'], ['propuestasConfirmar', 'Propuestas a confirmar'],
            ['propuestasDescartar', 'Propuestas a descartar'], ['conservarEnlaces', 'Enlaces a conservar'],
            ['relacionesTitularCrear', 'Relaciones de titular a crear'], ['relacionesEmpresaWebCrear', 'Relaciones empresa–web a crear'],
            ['cuentasExcluidas', 'Cuentas comodín/prueba excluidas'],
          ] as Array<[keyof IspMandaPlan['resumen'], string]>).map(([campo, etiqueta]) => <div key={campo} data-resumen={campo}>
            <dt className="text-slate-600">{etiqueta}</dt><dd className="text-lg font-semibold text-slate-900">{plan.resumen[campo]}</dd>
          </div>)}
        </dl>
        <p className="break-all">Huella de esta simulación: <code>{plan.hash}</code></p>
        <p>Si se confirma, esta huella será el marcador de lote de las fichas nuevas y del recibo transaccional.</p>
        {plan.excluidas.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <h3 className="font-semibold text-amber-900">Cuentas excluidas: sin ficha nueva ni enlace nuevo</h3>
          <ul className="list-disc space-y-1 pl-5">{plan.excluidas.map(e => <li key={e.ispClienteRowId} data-exclusion={e.ispClienteRowId}>
            {sinCorreo(e.codigoIsp)} · {sinCorreo(e.nombreIsp)} · {sinCorreo(e.motivo)}
          </li>)}</ul>
        </div>}
        {plan.avisos.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
          <h3 className="font-semibold text-amber-900">Avisos del plan</h3>
          <ul className="list-disc space-y-1 pl-5">{plan.avisos.map((aviso, i) => <li key={i}>{sinCorreo(aviso)}</li>)}</ul>
        </div>}
        <details open className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-semibold">Lista completa de acciones ({plan.acciones.length})</summary>
          <div className="mt-3 max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Todas las acciones de esta simulación, sin recortes</caption>
              <thead className="bg-slate-100"><tr>{['Clave de acción', 'Código ISP', 'Nombre ISP', 'Categoría', 'Acción', 'Destino', 'Propuesta', 'Razón'].map(t => <th key={t} scope="col" className="p-2">{t}</th>)}</tr></thead>
              <tbody>{plan.acciones.map(a => <tr key={a.key} className="border-t border-slate-100 align-top">
                <td className="break-all p-2">{sinCorreo(a.key)}</td>
                <td className="p-2">{sinCorreo(a.codigoIsp)}</td>
                <td className="p-2">{sinCorreo(a.nombreIsp, 'Sin nombre')}</td>
                <td className="p-2">{a.categoria}</td><td className="p-2 font-semibold">{a.accion}</td>
                <td className="break-all p-2">{a.destinoId === null ? (a.accion === 'CREAR' ? 'Nueva ficha local (sin ID todavía)' : '—') : sinCorreo(a.destinoId)}</td>
                <td className="break-all p-2">{a.propuestaId === null ? 'Sin propuesta asociada' : sinCorreo(a.propuestaId)}</td>
                <td className="p-2">{a.motivos.map((motivo, i) => <div key={i}>{sinCorreo(motivo)}</div>)}</td>
              </tr>)}</tbody>
            </table>
            {plan.acciones.length === 0 && <p className="p-2">No hay acciones en este plan.</p>}
          </div>
        </details>
        <details open className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-semibold">Lista completa de relaciones a crear ({plan.relaciones.length})</summary>
          <p className="mt-2">Las referencias son claves de acción (actionKey), también para fichas nuevas sin ID todavía. Ambas acciones deben ser CREAR o ENLAZAR de la misma cuenta; nunca se usan enlaces históricos CONSERVAR para crear relaciones.</p>
          <div className="mt-3 max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Todas las relaciones a crear de esta simulación, sin recortes</caption>
              <thead className="bg-slate-100"><tr>{['Clave de relación', 'ID cuenta ISP', 'Código ISP', 'Nombre ISP', 'Tipo', 'Acción', 'Clave de acción empresa', 'Clave de acción destino', 'Razón'].map(t => <th key={t} scope="col" className="p-2">{t}</th>)}</tr></thead>
              <tbody>{plan.relaciones.map(rel => <tr key={rel.key} className="border-t border-slate-100 align-top">
                <td className="break-all p-2">{sinCorreo(rel.key)}</td>
                <td className="break-all p-2">{sinCorreo(rel.ispClienteRowId)}</td>
                <td className="p-2">{sinCorreo(rel.codigoIsp)}</td>
                <td className="p-2">{sinCorreo(rel.nombreIsp, 'Sin nombre')}</td>
                <td className="p-2">{rel.tipo}</td><td className="p-2 font-semibold">{rel.accion}</td>
                <td className="break-all p-2">{sinCorreo(rel.empresaAccionKey)}</td>
                <td className="break-all p-2">{sinCorreo(rel.destinoAccionKey)}</td>
                <td className="p-2">{rel.motivos.map((motivo, i) => <div key={i}>{sinCorreo(motivo)}</div>)}</td>
              </tr>)}</tbody>
            </table>
            {plan.relaciones.length === 0 && <p className="p-2">No hay relaciones a crear en este plan.</p>}
          </div>
        </details>
        <details open className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer font-semibold">Lista completa de decisiones sobre propuestas ({plan.decisiones.length})</summary>
          <div className="mt-3 max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Todas las decisiones sobre propuestas, incluidas las descartadas</caption>
              <thead className="bg-slate-100"><tr><th scope="col" className="p-2">ID de propuesta</th><th scope="col" className="p-2">Acción</th><th scope="col" className="p-2">Motivo</th></tr></thead>
              <tbody>{plan.decisiones.map(d => <tr key={d.id} className="border-t border-slate-100 align-top">
                <td className="break-all p-2">{sinCorreo(d.id)}</td><td className="p-2 font-semibold">{d.accion}</td><td className="p-2">{sinCorreo(d.motivo)}</td>
              </tr>)}</tbody>
            </table>
            {plan.decisiones.length === 0 && <p className="p-2">No hay decisiones sobre propuestas.</p>}
          </div>
        </details>
        {!hayCambios && <p role="status">No hay cambios que aplicar. Confirmar permanece deshabilitado.</p>}
        <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={revisado} disabled={ocupado || !hayCambios} onChange={e => {
              if (bloqueo.current || planVigente.current !== plan) return
              revision.current.revisado = e.target.checked
              setRevisado(e.target.checked)
            }} />
            He revisado la lista completa de acciones, relaciones y decisiones y autorizo aplicar este plan en {entorno}.
          </label>
          <label htmlFor={`${id}-frase`} className="block font-medium">Escribe exactamente <code>{CONFIRMACION}</code></label>
          <input id={`${id}-frase`} type="text" value={frase} disabled={ocupado || !hayCambios} autoComplete="off" spellCheck={false}
            placeholder={CONFIRMACION} onChange={e => {
              if (bloqueo.current || planVigente.current !== plan) return
              revision.current.frase = e.target.value
              setFrase(e.target.value)
            }} className="block w-full max-w-md rounded-md border border-slate-300 bg-white px-3 py-2 disabled:opacity-50" />
          <p className="text-xs text-slate-600">Cancelar, volver a simular o confirmar invalida esta revisión y su huella. Cualquier error exige una nueva simulación y una nueva confirmación explícita.</p>
          <button type="button" disabled={!puedeConfirmar} onClick={confirmar} className="rounded-md bg-red-800 px-4 py-2 font-semibold text-white disabled:opacity-50">Confirmar y aplicar regla ISP manda</button>
        </div>
      </div>}
      {resultado && <div role="status" className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-900">
        <p className="font-semibold">{resultado.duplicado ? 'El servidor indica que esta huella ya se había aplicado. No se ha vuelto a aplicar.' : 'El servidor ha confirmado la aplicación del plan.'}</p>
        <p>Resultado nativo: {resultado.conteos.fichasCreadas} fichas creadas ({resultado.conteos.empresasCreadas} empresas y {resultado.conteos.contactosCreados} contactos); {resultado.conteos.titularesAutonomosCreados} relaciones de titular autónomo creadas mediante acciones CREAR o ENLAZAR revisadas, nunca mediante contactos históricos CONSERVAR.</p>
        <p>Enlaces: {resultado.conteos.enlacesEmpresa} a empresas, {resultado.conteos.enlacesContacto} a contactos, {resultado.conteos.enlacesWeb} web y {resultado.conteos.enlacesEmpresaWeb} empresa–web. Propuestas: {resultado.conteos.propuestasConfirmadas} confirmadas y {resultado.conteos.propuestasDescartadas} descartadas.</p>
        <p className="break-all">Huella del resultado (no reutilizable desde este panel): <code>{resultado.hash}</code></p>
        <p className="break-all">Marcador de lote: <code>{resultado.hash}</code>. Su recibo conserva los IDs y los efectos realmente aplicados.</p>
        {resultado.avisos.length > 0 && <ul className="list-disc pl-5">{resultado.avisos.map((aviso, i) => <li key={i}>{sinCorreo(aviso)}</li>)}</ul>}
        <p>La simulación se ha invalidado. Vuelve a simular y revisar antes de otra confirmación.</p>
      </div>}
    </section>
  )
}
