'use client'

import { useState, useEffect, useRef } from 'react'
import { UserGroupIcon } from '@heroicons/react/24/outline'
import { useDraxtonPageScope } from '@/components/admin/DraxtonPageScope'
import { readOperationalList, readOperationalObject, readOperationalText, requestOperational } from '@/components/admin/DraxtonGuardiasOperational'

interface Asignacion {
  id: string
  contratoDraxtonId: string
  contrato: {
    id: string
    titulo: string
    tipo: string
    modalidadContrato: string | null
  }
  empleadoId: string
  empleado: {
    id: string
    nombreCompleto: string
    categoria: string | null
    departamento: string | null
    estado: string | null
  }
  porcentajeDedicacion: number
  nivelTecnico: number | null
  rol: string | null
  funciones: string | null
  fechaInicio: string | null
  fechaFin: string | null
  activo: boolean
  notas: string | null
}

interface ContratoGroup {
  contratoId: string
  titulo: string
  tipo: string
  modalidadContrato: string | null
  asignaciones: Asignacion[]
}

const HORAS_NETAS_MES = 128.67

function calcularHorasImputadas(porcentaje: number, nivel: number | null): number {
  const multiplicador = nivel || 1
  return HORAS_NETAS_MES * (porcentaje / 100) * multiplicador
}

function getNivelLabel(nivel: number | null, esHoras: boolean): string {
  if (!nivel) return '—'
  return esHoras ? `N${nivel} (×${nivel})` : `N${nivel}`
}

function getNivelColor(nivel: number | null): string {
  switch (nivel) {
    case 1: return 'bg-blue-100 text-blue-700'
    case 2: return 'bg-orange-100 text-orange-700'
    case 3: return 'bg-purple-100 text-purple-700'
    default: return 'bg-gray-100 text-gray-600'
  }
}

function parseReadonlyPersonal(raw: unknown): Asignacion[] {
  return readOperationalList(raw).map(value => {
    const a = readOperationalObject(value)
    const contrato = readOperationalObject(a.contrato)
    const empleado = readOperationalObject(a.empleado)
    if (typeof a.activo !== 'boolean' || typeof a.porcentajeDedicacion !== 'number' || !Number.isFinite(a.porcentajeDedicacion)
      || (a.nivelTecnico != null && (typeof a.nivelTecnico !== 'number' || !Number.isFinite(a.nivelTecnico)))) {
      throw new Error('El servicio ha devuelto una asignación de personal no válida.')
    }
    return {
      id: readOperationalText(a.id, true)!, contratoDraxtonId: readOperationalText(a.contratoDraxtonId, true)!,
      contrato: { id: readOperationalText(contrato.id, true)!, titulo: readOperationalText(contrato.titulo, true)!, tipo: readOperationalText(contrato.tipo, true)!, modalidadContrato: readOperationalText(contrato.modalidadContrato) },
      empleadoId: readOperationalText(a.empleadoId, true)!,
      empleado: { id: readOperationalText(empleado.id, true)!, nombreCompleto: readOperationalText(empleado.nombreCompleto, true)!, categoria: readOperationalText(empleado.categoria), departamento: readOperationalText(empleado.departamento), estado: readOperationalText(empleado.estado) },
      porcentajeDedicacion: a.porcentajeDedicacion, nivelTecnico: a.nivelTecnico == null ? null : a.nivelTecnico as number,
      rol: readOperationalText(a.rol), funciones: readOperationalText(a.funciones), fechaInicio: readOperationalText(a.fechaInicio),
      fechaFin: readOperationalText(a.fechaFin), activo: a.activo, notas: readOperationalText(a.notas),
    }
  })
}

export default function DraxtonPersonalPage() {
  const restricted = useDraxtonPageScope()
  const [asignaciones, setAsignaciones] = useState<Asignacion[]>([])
  const [loading, setLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)
  const generation = useRef(0)

  useEffect(() => {
    if (!restricted) { fetchPersonal(); return }
    const controller = new AbortController()
    void fetchPersonal(controller.signal)
    return () => { controller.abort(); generation.current++ }
  }, [restricted])

  const fetchPersonal = async (signal?: AbortSignal) => {
    const current = restricted ? ++generation.current : 0
    if (restricted) { setLoading(true); setAsignaciones([]); setDataError(null) }
    try {
      if (restricted) {
        const data = await requestOperational('/api/admin/clientes/ggcc/draxton/personal-contrato', undefined, signal)
        if (data.operational !== true) throw new Error('El servicio no ha confirmado la vista de consulta. No se han mostrado los datos.')
        if (!signal?.aborted && current === generation.current) setAsignaciones(parseReadonlyPersonal(data.asignaciones))
        return
      }
      const res = await fetch('/api/admin/clientes/ggcc/draxton/personal-contrato')
      if (res.ok) {
        const data = await res.json()
        setAsignaciones(data.asignaciones || [])
      }
    } catch (error) {
      if (restricted) { if (!signal?.aborted && current === generation.current) { setAsignaciones([]); setDataError(error instanceof Error ? error.message : 'No se pudo cargar el personal asignado.') } }
      else console.error('Error cargando personal:', error)
    } finally {
      if (!restricted || !signal?.aborted && current === generation.current) setLoading(false)
    }
  }

  // Agrupar por contrato
  const contratoGroups: ContratoGroup[] = []
  const contratoMap = new Map<string, ContratoGroup>()

  asignaciones.forEach(a => {
    if (!a.activo) return
    const key = a.contratoDraxtonId
    if (!contratoMap.has(key)) {
      const group: ContratoGroup = {
        contratoId: key,
        titulo: a.contrato.titulo,
        tipo: a.contrato.tipo,
        modalidadContrato: a.contrato.modalidadContrato,
        asignaciones: [],
      }
      contratoMap.set(key, group)
      contratoGroups.push(group)
    }
    contratoMap.get(key)!.asignaciones.push(a)
  })

  // Ordenar asignaciones dentro de cada contrato por nivel (mayor primero)
  contratoGroups.forEach(g => {
    g.asignaciones.sort((a, b) => (b.nivelTecnico || 0) - (a.nivelTecnico || 0))
  })

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {restricted && <p role="note" className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-[#2D2A26]">Personal de consulta. No se permite editar ni imprimir asignaciones.</p>}
      {restricted && dataError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{dataError} <button type="button" disabled={loading} className="ml-2 underline" onClick={() => fetchPersonal()}>Volver a cargar</button></div>}
      {/* Cabecera */}
      <div className="bg-white rounded-xl border border-gray-200 p-6">
        <div className="flex items-center gap-3">
          <UserGroupIcon className="w-6 h-6 text-indigo-600" />
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Personal Asignado a Contratos</h2>
            <p className="text-sm text-gray-500">
              {restricted ? 'Relación de personas de IO asignadas a cada contrato de Draxton — Nivel técnico y dedicación' : 'Relación de personas de IO asignadas a cada contrato de Draxton — Nivel técnico y horas equivalentes imputadas'}
            </p>
          </div>
        </div>
      </div>

      {/* Sin datos */}
      {contratoGroups.length === 0 && !(restricted && dataError) && (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <p className="text-gray-400">No hay personal asignado a contratos activos.</p>
        </div>
      )}

      {/* Tabla por contrato */}
      {contratoGroups.map(group => {
        const esHoras = !restricted && group.modalidadContrato === 'horas'
        const totalHoras = esHoras ? group.asignaciones.reduce(
          (sum, a) => sum + calcularHorasImputadas(a.porcentajeDedicacion, a.nivelTecnico),
          0
        ) : null
        return (
          <div key={group.contratoId} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            {/* Cabecera del contrato */}
            <div className="px-6 py-4 border-b border-gray-100 bg-gray-50">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">{group.titulo}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">{group.tipo}</p>
                </div>
                {!restricted && <div className="text-right">
                  <span className="text-xs text-gray-500">Total horas equiv./mes</span>
                  <p className="text-lg font-bold text-indigo-600">{totalHoras !== null ? `${totalHoras.toFixed(1)} h` : '—'}</p>
                </div>}
              </div>
            </div>

            {/* Tabla de personal */}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="text-left px-4 py-3 font-medium text-gray-600">Persona</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Nivel</th>
                    <th className="text-center px-4 py-3 font-medium text-gray-600">Dedicación</th>
                    {!restricted && <th className="text-right px-4 py-3 font-medium text-gray-600">Horas equiv./mes</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {group.asignaciones.map(a => {
                    const horasImputadas = esHoras ? calcularHorasImputadas(a.porcentajeDedicacion, a.nivelTecnico) : null
                    const isBaja = a.fechaFin && new Date(a.fechaFin) <= new Date()
                    return (
                      <tr key={a.id} className={isBaja ? 'opacity-50 bg-red-50' : ''}>
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-900">{a.empleado.nombreCompleto}</div>
                          {a.rol && <div className="text-xs text-gray-500">{a.rol}</div>}
                          {isBaja && <span className="text-xs text-red-600 font-medium">Baja</span>}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${getNivelColor(a.nivelTecnico)}`}>
                            {getNivelLabel(a.nivelTecnico, esHoras)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center font-medium text-gray-700">
                          {a.porcentajeDedicacion}%
                        </td>
                        {!restricted && <td className="px-4 py-3 text-right font-semibold text-gray-900">
                          {horasImputadas !== null ? `${horasImputadas.toFixed(1)} h` : '—'}
                        </td>}
                      </tr>
                    )
                  })}
                  {/* Fila total */}
                  {!restricted && <tr className="bg-gray-50 border-t-2 border-gray-200">
                    <td className="px-4 py-3 font-semibold text-gray-700" colSpan={3}>
                      Total Contrato
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-indigo-600">
                      {totalHoras !== null ? `${totalHoras.toFixed(1)} h` : '—'}
                    </td>
                  </tr>}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}

      {/* Leyenda */}
      {contratoGroups.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs text-gray-500 mb-2 font-medium">Leyenda de niveles:</p>
          <div className="flex flex-wrap gap-4 text-xs text-gray-700">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-blue-100 border border-blue-300"></span>
              N1 — Soporte básico
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-orange-100 border border-orange-300"></span>
              N2 — Advanced Support
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-purple-100 border border-purple-300"></span>
              N3 — Gestión / Especialista
            </span>
          </div>
          <p className="text-xs text-gray-400 mt-2">
            {restricted ? 'El nivel indica cualificación técnica. La dedicación corresponde a la asignación registrada.' : 'El nivel indica cualificación técnica. Los contratos por recurso conservan la dedicación sin equivalencia ni multiplicador de horas.'}
          </p>
          {!restricted && contratoGroups.some(g => g.modalidadContrato === 'horas') && (
            <p className="text-xs text-gray-400 mt-2">
              Solo en modalidad horas: Horas equiv./mes = 128,67h × %dedicación × multiplicador nivel. Base: 1.720h/año netas (descontando vacaciones).
            </p>
          )}
        </div>
      )}
    </div>
  )
}
