'use client'

import { useRef, useState } from 'react'

type Result = {
  leidos: number; importados: number; yaRegistrados: number;
  carpetas: readonly { path: string; status: string; archivos: number }[];
  pendientes: readonly { nombre: string; ruta: string; motivo: string }[];
  noLiquidaciones: readonly { nombre: string; ruta: string; motivo: string }[];
}
/** Always a deliberate POST. Opening Finance remains a read, not an import. */
export function ConfirmingFolderImportButton({ onSuccess }: { onSuccess(): void }) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function run() {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(null); setResult(null)
    try {
      const response = await fetch('/api/admin/clientes/ggcc/draxton/finanzas', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leer_liquidaciones_onedrive' }),
      })
      if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('No se pudo leer la respuesta. Comprueba el acceso a staging antes de repetir.')
      const data = await response.json()
      if (!response.ok) {
        const sandboxBlocked = data.code === 'FINANCE_EXTERNAL_ACTIONS_DISABLED' || data.codigo === 'FINANCE_EXTERNAL_ACTIONS_DISABLED'
          || (typeof data.error === 'string' && data.error.startsWith('Sandbox de Finanzas:'))
        throw new Error(sandboxBlocked ? 'En pruebas este botón no está activo.' : typeof data.error === 'string' ? data.error : 'No se pudo completar la lectura de liquidaciones.')
      }
      if (!Number.isSafeInteger(data.leidos) || !Number.isSafeInteger(data.importados) || !Number.isSafeInteger(data.yaRegistrados) || !Array.isArray(data.pendientes) || !Array.isArray(data.noLiquidaciones) || !Array.isArray(data.carpetas)) throw new Error('La respuesta de la lectura está incompleta. No se dan los cobros por comprobados.')
      setResult(data)
      onSuccess()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo completar la lectura. No se dan los cobros por comprobados.')
    } finally { lock.current = false; setBusy(false) }
  }
  return <div className="min-w-0 space-y-3">
    <button type="button" disabled={busy} onClick={run} className="rounded-lg border border-[#FF5300] bg-white px-3 py-2 text-sm font-medium text-[#2D2A26] disabled:opacity-50">{busy ? 'Leyendo liquidaciones…' : 'Leer liquidaciones de OneDrive'}</button>
    <p className="text-xs text-gray-600">Revisa las carpetas de confirming de 2026 y la nueva carpeta de 2027. Registra sólo las liquidaciones completas; no mueve ni renombra los originales.</p>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm">{error}</p>}
    {result && <div role="status" className="space-y-2 rounded-lg border bg-white p-3 text-sm">
      <p>{result.leidos} archivos leídos · {result.importados} liquidaciones incorporadas · {result.yaRegistrados} ya registradas · {result.pendientes.length} archivos por revisar.</p>
      <p>{result.noLiquidaciones.length} archivos no son liquidaciones adicionales: avisos de cesión y soportes ya verificados. No se incluyen entre los archivos por revisar.</p>
      {result.importados > 0 && <p>Los cobros ya están disponibles en Finanzas. Para incorporar los gastos al resumen de Rentabilidad, pulsa su botón habitual «Actualizar».</p>}
      <details><summary className="cursor-pointer font-medium">Carpetas revisadas</summary><ul className="mt-2 space-y-2">{result.carpetas.map(folder => <li key={folder.path} className="break-words">{folder.path}: {folder.status === 'DISPONIBLE' ? `${folder.archivos} archivos` : 'No existe; se comprobará en la próxima lectura'}.</li>)}</ul></details>
      {result.noLiquidaciones.length > 0 && <details><summary className="cursor-pointer font-medium">Archivos que no son liquidaciones adicionales ({result.noLiquidaciones.length})</summary><ul className="mt-2 space-y-3">{result.noLiquidaciones.map((row, index) => <li key={`${row.ruta}-${index}`} className="break-words"><p className="font-medium">{row.nombre}</p><p>{row.motivo}</p><p className="text-xs text-gray-600">{row.ruta}</p></li>)}</ul></details>}
      {result.pendientes.some(row => row.motivo.includes('Lorena debe bajar el detalle de CaixaBank')) && <p className="rounded-lg border border-orange-200 bg-orange-50 p-3">Falta saber qué facturas son: Lorena debe bajar el detalle de CaixaBank.</p>}
      {result.pendientes.length > 0 && <details><summary className="cursor-pointer font-medium">Lista para Lorena: lo que falta ({result.pendientes.length})</summary><ul className="mt-2 space-y-3">{result.pendientes.map((row, index) => <li key={`${row.ruta}-${index}`} className="break-words"><p className="font-medium">{row.nombre}</p><p>{row.motivo}</p><p className="text-xs text-gray-600">{row.ruta}</p></li>)}</ul></details>}
    </div>}
  </div>
}
