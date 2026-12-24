'use client'

import { useRef, useState } from 'react'
import type { ResultadoBloque, SimulacionBloque } from '@/lib/area1-isp-bloque'

type Simulacion = SimulacionBloque & { prerrequisito?: 'SIN_MAESTRO' | null }
const API = '/api/admin/crm/isp/vinculos/bloque'
const avisoRecorte = 'Hay más de 2.000 propuestas. No se puede revisar el conjunto completo ni confirmar. Pide una revisión acotada.'
class AvisoPanel extends Error {}

function bloqueCompleto(b: any): b is Simulacion {
  return b !== null && typeof b === 'object' && b.truncado === false
    && b.prerrequisito !== 'SIN_MAESTRO' && typeof b.hash === 'string' && /^[a-f0-9]{64}$/.test(b.hash)
    && b.fichasNuevas === 0 && b.excluidos !== null && typeof b.excluidos === 'object'
    && [b.vinculos, b.empresas, b.enlacesClienteWeb, b.contratos,
      ...['total', 'NIF_DISTINTO', 'NIF_AUSENTE', 'NOMBRE_DISTINTO', 'EMPRESA_COMPARTIDA', 'EMPRESA_INACTIVA', 'CLIENTE_YA_CON_EMPRESA'].map(k => b.excluidos[k])]
      .every(v => Number.isSafeInteger(v) && v >= 0)
    && Array.isArray(b.ejemplos) && b.ejemplos.every((e: any) => e !== null && typeof e === 'object'
      && typeof e.codigoIsp === 'string' && typeof e.nif === 'string' && Number.isSafeInteger(e.contratos)
      && e.contratos >= 0 && typeof e.conClienteWeb === 'boolean')
}

function avisoError(body: { codigo?: string }, status: number, confirmando: boolean) {
  if (body.codigo === 'BLOQUE_INCOMPLETO') return avisoRecorte
  if (body.codigo === 'HASH_DISTINTO') return 'Las coincidencias han cambiado. Vuelve a revisarlas antes de confirmar.'
  if (body.codigo === 'BLOQUE_VACIO') return 'No hay empresas coincidentes que confirmar. Vuelve a revisar.'
  if (body.codigo === 'REVERTIDO') return 'No se confirmó ninguna empresa. Vuelve a revisar antes de intentarlo.'
  if (body.codigo === 'NO_AUDITADO') return 'No se confirmó ninguna empresa y no se pudo guardar el registro. Pide ayuda antes de continuar.'
  if (status === 401 || status === 403) return 'No tienes permiso para esta acción. Pide acceso al responsable.'
  if (status === 404) return 'Esta revisión no está disponible. Pide ayuda al responsable.'
  return confirmando
    ? 'No se pudo comprobar el resultado. Vuelve a revisar antes de intentarlo; no repitas la confirmación.'
    : 'No se pudo revisar. Inténtalo de nuevo.'
}

/** La página debe pasar el permiso del propietario vivo; no sustituye la autorización del servidor. */
export default function CrmIspVinculosBloquePanel({ production, puedeConfirmar: autorizadoConfirmar = false }: {
  production: boolean
  puedeConfirmar?: boolean
}) {
  const [simulacion, setSimulacion] = useState<Simulacion | null>(null)
  const [resultado, setResultado] = useState<ResultadoBloque | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [revisado, setRevisado] = useState(false)
  const [error, setError] = useState('')
  const revisionBloque = useRef<Simulacion | null>(null)
  const operacionBloque = useRef(false)
  const revisionCompleta = bloqueCompleto(simulacion)
  const puedeConfirmar = autorizadoConfirmar && !ocupado && revisionCompleta
    && simulacion !== null && simulacion.vinculos !== null && simulacion.vinculos > 0
    && /^[a-f0-9]{64}$/.test(simulacion.hash) && revisado

  async function simular() {
    if (operacionBloque.current) return
    operacionBloque.current = true; revisionBloque.current = null
    setOcupado(true); setError(''); setSimulacion(null); setResultado(null); setRevisado(false)
    try {
      const response = await fetch(API, { method: 'GET', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin' })
      const body = await response.json()
      if (!response.ok) throw new AvisoPanel(avisoError(body, response.status, false))
      if (body?.truncado === true || body?.prerrequisito === 'SIN_MAESTRO') {
        setSimulacion({ hash: '', truncado: body?.truncado === true,
          prerrequisito: body?.prerrequisito === 'SIN_MAESTRO' ? 'SIN_MAESTRO' : null,
          vinculos: null, empresas: null, enlacesClienteWeb: null, contratos: null,
          fichasNuevas: 0, excluidos: null, ejemplos: [] })
        return
      }
      if (!bloqueCompleto(body)) {
        throw new AvisoPanel('No se pudo comprobar la revisión. Vuelve a revisar antes de continuar.')
      }
      revisionBloque.current = body
      setSimulacion(body)
    } catch (e) { setError(e instanceof AvisoPanel ? e.message : 'No se pudo revisar. Inténtalo de nuevo.') }
    finally { operacionBloque.current = false; setOcupado(false) }
  }

  async function confirmar() {
    if (!puedeConfirmar || operacionBloque.current || !simulacion
      || revisionBloque.current !== simulacion || !bloqueCompleto(revisionBloque.current)) return
    const hashEsperado = simulacion.hash
    operacionBloque.current = true; revisionBloque.current = null
    // Una sola revisión por intento: nunca reintentar ni confirmar automáticamente.
    setOcupado(true); setError(''); setSimulacion(null); setRevisado(false)
    try {
      const response = await fetch(API, { method: 'POST', cache: 'no-store', credentials: 'same-origin', mode: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmacion: 'CONFIRMAR_BLOQUE', hashEsperado }) })
      const body = await response.json()
      if (!response.ok) throw new AvisoPanel(avisoError(body, response.status, true))
      if (body.ok !== true || body.hash !== hashEsperado
        || [body.vinculos, body.enlacesClienteWeb, body.obsoletas].some((n) => !Number.isSafeInteger(n) || n < 0)) {
        throw new AvisoPanel('No se pudo comprobar el resultado. Vuelve a revisar; no repitas la confirmación.')
      }
      setResultado(body)
    } catch (e) { setError(e instanceof AvisoPanel ? e.message : 'No se pudo comprobar el resultado. Vuelve a revisar; no repitas la confirmación.') }
    finally { operacionBloque.current = false; setOcupado(false) }
  }

  return (
    <section aria-label="Empresas coincidentes" aria-busy={ocupado}
      className="io-ui min-w-0 space-y-4 rounded-xl border border-[#E2DED8] bg-white p-4 text-[#2D2A26] sm:p-5"
      style={{ margin: 0, minHeight: 0, fontFamily: 'var(--font-conciliar, "IO Roboto"), Roboto, sans-serif' }}>
      <div className="space-y-2">
        <p className="text-sm leading-6">Revisa las coincidencias de nombre y NIF. Después, Víctor puede confirmar las empresas revisadas.</p>
        <p className="text-sm text-[#6F6A63]">Revisar no cambia datos. No se crean fichas ni se envían correos.{!production && ' Estás en un entorno de prueba.'}</p>
        <button type="button" disabled={ocupado} onClick={simular}
          style={{ color: '#FFFFFF', backgroundColor: '#2D2A26' }}
          className="min-h-11 w-full rounded-md bg-[#2D2A26] px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FF5300] disabled:opacity-50 sm:w-auto">
          {ocupado ? 'Procesando…' : 'Revisar coincidencias'}
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      {simulacion?.prerrequisito === 'SIN_MAESTRO' && <p role="status" className="text-sm text-amber-900">Faltan los datos de cuentas. No se puede confirmar; pide su preparación al responsable.</p>}
      {simulacion?.truncado && <p role="alert" className="rounded-md bg-[#FFE6DA] p-3 text-sm">{avisoRecorte}</p>}
      {revisionCompleta && simulacion && <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Empresas coincidentes', simulacion.empresas],
            ['Cuentas coincidentes', simulacion.vinculos],
            ['Contratos asociados', simulacion.contratos],
            ['Fuera de esta confirmación', simulacion.excluidos?.total],
          ].map(([titulo, valor]) => <div key={String(titulo)} className="rounded-md bg-[#F7F6F4] p-3">
            <dt className="text-xs text-[#6F6A63]">{titulo}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{valor}</dd>
          </div>)}
        </dl>
        {simulacion.vinculos === 0 && <p role="status">No hay empresas coincidentes que confirmar. Las demás requieren revisión individual.</p>}
        <details className="rounded-md border border-[#E2DED8] p-3">
          <summary className="cursor-pointer font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FF5300]">Ver coincidencias y motivos de exclusión</summary>
          {simulacion.ejemplos.length > 0 && <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="pb-2 text-left text-xs text-[#6F6A63]">Muestra de hasta 10 cuentas coincidentes, con NIF protegido.</caption>
              <thead><tr className="border-b border-[#E2DED8]">
                <th scope="col" className="p-2">Cuenta</th><th scope="col" className="p-2">NIF</th>
                <th scope="col" className="p-2">Contratos</th><th scope="col" className="p-2">Ficha web</th>
              </tr></thead>
              <tbody>{simulacion.ejemplos.map((e, i) => <tr key={`${e.codigoIsp}-${i}`} className="border-b border-[#E2DED8]">
                <td className="p-2">Coincidencia {i + 1}</td><td className="whitespace-nowrap p-2">{e.nif}</td>
                <td className="p-2 tabular-nums">{e.contratos}</td><td className="p-2">{e.conClienteWeb ? 'Sí' : 'No'}</td>
              </tr>)}</tbody>
            </table>
          </div>}
          {simulacion.excluidos && <div className="mt-3 space-y-1 text-[#6F6A63]">
            <p>NIF diferente: {simulacion.excluidos.NIF_DISTINTO} · NIF ausente: {simulacion.excluidos.NIF_AUSENTE}</p>
            <p>Nombre diferente: {simulacion.excluidos.NOMBRE_DISTINTO} · Empresa con varias cuentas o propuestas: {simulacion.excluidos.EMPRESA_COMPARTIDA}</p>
            <p>Empresa inactiva: {simulacion.excluidos.EMPRESA_INACTIVA} · Cuenta ya vinculada: {simulacion.excluidos.CLIENTE_YA_CON_EMPRESA}</p>
            <p>Una cuenta puede tener varios motivos. Las excluidas quedan para revisión individual.</p>
          </div>}
        </details>
        {autorizadoConfirmar ? <div className="space-y-3 border-t border-[#E2DED8] pt-4">
          <p className="font-semibold">Confirmación de Víctor</p>
          <label className="flex items-start gap-2 leading-6">
            <input type="checkbox" checked={revisado} disabled={ocupado || !simulacion.vinculos}
              onChange={e => setRevisado(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[#FF5300]" />
            He revisado estas coincidencias y autorizo la confirmación de las empresas.
          </label>
          <button type="button" disabled={!puedeConfirmar} onClick={confirmar}
            className="min-h-11 w-full rounded-md bg-[#FF5300] px-4 py-2 font-semibold text-[#2D2A26] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2D2A26] disabled:opacity-50 sm:w-auto">
            Confirmar empresas coincidentes
          </button>
        </div> : <p className="text-[#6F6A63]">Esta vista solo revisa. La confirmación corresponde a Víctor.</p>}
      </div>}
      {resultado && <p role="status" className="text-sm text-green-800">Se confirmaron {resultado.vinculos} empresas y se añadieron {resultado.enlacesClienteWeb} enlaces a fichas web. Revisa de nuevo antes de otra confirmación.</p>}
    </section>
  )
}
