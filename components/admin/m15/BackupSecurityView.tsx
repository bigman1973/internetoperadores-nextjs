'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowPathIcon, ShieldCheckIcon, CircleStackIcon, ArrowUturnLeftIcon, DocumentTextIcon } from '@heroicons/react/24/outline'
import { usePanelReport } from '@/components/admin/m11/PanelReports'
import type { M15Environment } from '@/lib/m15/access'
import { m15PanelReport } from '@/lib/m15/report'
import { backupBlockers, formatBackupDate, formatBackupSize, type BackupScreenModel, type BackupStatus } from '@/lib/m15/model'

const COPY_COMMAND = 'node scripts/m15/backup.mjs --config /ruta/privada/m15-copia.json'
const PLAN_COMMAND = 'node scripts/m15/rollback.mjs --config /ruta/privada/m15-vuelta-atras.json'
const APPLY_COMMAND = PLAN_COMMAND + ' --apply'

function CopyFacts({ status }: { status: BackupStatus }) {
  const facts = [
    ['Fecha', formatBackupDate(status.createdAt)], ['Tamaño', formatBackupSize(status.sizeBytes)],
    ['Duración total', `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(status.durationSeconds)} segundos`],
    ['Archivos comprobados', status.checksumVerified ? 'Sí' : 'Pendiente'],
    ['Restauración probada', status.restoreVerified ? 'Sí, en una base aislada' : 'Pendiente'],
    ['Menos de 10 minutos', status.withinTenMinutes ? 'Sí' : 'No'],
  ]
  return <dl className="mt-5 grid grid-cols-1 gap-4 sm:p-0 sm:grid-cols-2 lg:grid-cols-3">
    {facts.map(([name, value]) => <div key={name} className="min-w-0 rounded-lg bg-slate-50 p-4"><dt className="text-sm text-slate-500">{name}</dt><dd className="mt-1 break-words font-semibold text-slate-900">{value}</dd></div>)}
  </dl>
}

export default function BackupSecurityView({ model, environment = 'staging' }: { model: BackupScreenModel; environment?: M15Environment }) {
  const [showPlan, setShowPlan] = useState(false)
  const [copied, setCopied] = useState('')
  const [copyError, setCopyError] = useState(false)
  const production = environment === 'production'
  const environmentLabel = production ? 'producción' : 'staging'
  const blockers = backupBlockers(model.latest, environment, new Date(model.checkedAt))
  const ready = blockers.length === 0
  const report = useMemo(() => m15PanelReport(model, environment), [model, environment])
  usePanelReport(report)
  const copy = async (text: string, label: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(label); setCopyError(false) }
    catch { setCopyError(true) }
  }
  return <main className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6" data-testid="m15-screen">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div><p className="text-sm font-medium text-slate-500">Herramientas · Solo Superadmin</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Copias de seguridad</h1><p className="mt-2 max-w-2xl text-sm text-slate-600">Antes de publicar, guarda una copia y comprueba que se puede recuperar.</p></div>
      <button type="button" onClick={() => window.location.reload()} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"><ArrowPathIcon className="h-5 w-5" />Actualizar</button>
    </header>
    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950" role="note"><strong>{production ? 'Producción · Solo lectura.' : 'Solo staging.'}</strong> Esta pantalla no cambia despliegues, no crea copias ni restaura datos. {production ? 'El responsable de publicación conserva la copia única verificada y el despliegue anterior. Una tabla vacía no significa que no exista esa copia ni obliga a ejecutar otra.' : 'La copia se ejecuta en el entorno de operaciones. Producción requiere el adelante de Víctor por Claude.'}</div>
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="m15-last-copy">
      <div className="flex flex-wrap items-start justify-between gap-3"><h2 id="m15-last-copy" className="flex items-center gap-2 text-lg font-semibold text-slate-900"><CircleStackIcon className="h-6 w-6 text-blue-700" />Última copia registrada</h2><span className={`rounded-full px-3 py-1 text-xs font-semibold ${ready ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>{ready ? `Copia de ${environmentLabel} comprobada` : production ? 'Publicación no acreditada por este registro' : 'Publicación bloqueada'}</span></div>
      {model.latest ? <><p className="mt-3 text-sm text-slate-600">Origen: <strong>{model.latest.sourceEnvironment === 'production' ? 'Producción' : 'Staging'}</strong>. Referencia: <span className="break-all">{model.latest.id}</span>.</p><CopyFacts status={model.latest} /></> : <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-5"><p className="font-semibold text-slate-900">{model.state === 'unavailable' ? 'No se ha podido consultar la última copia' : 'Todavía no hay una copia registrada'}</p><p className="mt-2 text-sm text-slate-600">{model.state === 'unavailable' ? `El registro de ${environmentLabel} puede estar pendiente de preparar o no responder. Actualiza después de comprobarlo.` : `El registro de ${environmentLabel} está vacío. Solo admite el comprobante de una copia real verificada.`} {production ? 'Conserva el recibo del responsable; no lo sustituyas por una copia ficticia ni repitas la copia del pase.' : 'Ejecuta el procedimiento y registra su comprobante en staging. No se permite publicar con una copia pendiente.'}</p></div>}
      {blockers.length > 0 && <div className="mt-5 rounded-lg bg-amber-50 p-4 text-sm text-amber-950"><p className="font-semibold">Qué falta en este registro antes de acreditar la publicación</p><ul className="mt-2 list-disc space-y-1 pl-5">{blockers.map(reason => <li key={reason}>{reason}</li>)}</ul></div>}
    </section>
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="m15-create"><h2 id="m15-create" className="flex items-center gap-2 text-lg font-semibold text-slate-900"><ShieldCheckIcon className="h-6 w-6 text-blue-700" />1. Crear y probar la copia</h2>
        {production ? <><p className="mt-4 text-sm leading-6 text-slate-700">La copia del pase la gestiona el responsable de publicación. Debe estar completa y probada en un entorno aislado. Esta pantalla no genera otra ni convierte un archivo externo en un comprobante verificado.</p><p className="mt-3 text-sm leading-6 text-slate-700">Conserva el recibo de la copia y su prueba. El objetivo inferior a diez minutos sólo queda acreditado con una medición real completa.</p></> : <><ol className="mt-4 list-decimal space-y-3 pl-5 text-sm text-slate-700"><li>Revisa si Railway ya tiene un punto de restauración válido. No actives funciones ni cambies variables de producción desde aquí.</li><li>Si no lo tiene, ejecuta la copia completa con las herramientas de PostgreSQL 17. No se saltan tablas ni archivos.</li><li>El procedimiento prueba la recuperación en una base nueva y aislada. Comprueba archivos, tablas, secuencias y objetos grandes.</li><li>Registra el comprobante, vuelve aquí y pulsa «Actualizar».</li></ol><pre className="mt-5 whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-4 text-xs leading-6 text-slate-100"><code>{COPY_COMMAND}</code></pre><button type="button" onClick={() => copy(COPY_COMMAND, 'copia')} className="mt-3 min-h-11 w-full rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:w-auto">Copiar comando de copia</button><p className="mt-3 text-xs leading-5 text-slate-500">Un técnico prepara el archivo privado de configuración. Nunca pegues contraseñas, archivos de copia ni datos de clientes en esta pantalla.</p></>}
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="m15-rollback"><h2 id="m15-rollback" className="flex items-center gap-2 text-lg font-semibold text-slate-900"><ArrowUturnLeftIcon className="h-6 w-6 text-blue-700" />2. Volver atrás</h2><p className="mt-4 text-sm leading-6 text-slate-700">{production ? 'El responsable usa el despliegue anterior de Vercel anotado para el pase. Volver a esa versión no restaura los datos; esta pantalla no cambia el dominio.' : 'Primero vuelve a la versión anterior de la web de staging. Esto no cambia los datos. El script comprueba el despliegue anterior y el dominio antes de hacer nada.'}</p>
        <button type="button" onClick={() => setShowPlan(value => !value)} aria-expanded={showPlan} aria-controls="m15-plan" className="mt-5 min-h-11 w-full rounded-lg bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800">{showPlan ? 'Ocultar pasos de vuelta atrás' : 'Preparar vuelta atrás'}</button>
        {showPlan && <div id="m15-plan" className="mt-4 space-y-4 text-sm text-slate-700">{production ? <><p>1. Localiza el despliegue anterior de Vercel en el recibo de publicación.</p><p>2. El responsable revisa compatibilidad de datos y usa la vuelta atrás de ese despliegue. No aplica el script limitado al dominio de staging sobre producción.</p></> : <><p><strong>Dominio único:</strong> staging.internetoperadores.com.</p><p>1. Prepara el plan. Este comando solo comprueba; no cambia el despliegue.</p><pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-950 p-4 text-xs leading-6 text-slate-100"><code>{PLAN_COMMAND}</code></pre><button type="button" onClick={() => copy(PLAN_COMMAND, 'plan')} className="min-h-11 rounded-lg border border-slate-300 px-4 py-2">Copiar comando del plan</button><p>2. Con una copia de staging reciente y probada, el operador puede aplicar el plan:</p><pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-4 text-xs leading-6"><code>{APPLY_COMMAND}</code></pre></>}<p className="rounded-lg bg-amber-50 p-3 text-amber-950">Si también fallan los datos, recupera la copia en una base aislada y revisa el resultado. Este procedimiento nunca restaura sobre producción. No intercambia conexiones ni borra bases.</p><p>3. Comprueba la web en escritorio y móvil. Conserva los comprobantes de la copia y del cambio de versión.</p></div>}
      </section>
    </div>
    {model.localDrill && <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-semibold text-slate-900">Ensayo LOCAL / SINTÉTICO</summary><p className="mt-3 text-sm text-slate-600">Solo datos de prueba. No es una copia de staging ni de producción y no autoriza ninguna publicación.</p><CopyFacts status={model.localDrill} /></details>}
    <section className="rounded-xl border border-slate-200 bg-slate-50 p-5" aria-labelledby="m15-manual"><h2 id="m15-manual" className="flex items-center gap-2 font-semibold text-slate-900"><DocumentTextIcon className="h-5 w-5" />Manual M7 · Copias y recuperación</h2><p className="mt-3 text-sm leading-6 text-slate-700">Sin copia comprobada, no se publica. El objetivo es completar la copia y el ensayo en menos de 10 minutos. Si tarda más, se conserva el fallo y se revisa la causa.</p><p className="mt-2 text-sm text-slate-600">Procedimiento completo: <code className="break-all">docs/manual/M15-copias-y-vuelta-atras.md</code>.</p>{!production && <Link href="/admin/estado-panel" className="mt-3 inline-block min-h-11 py-3 text-sm font-medium text-blue-700 hover:underline">Ver estado del panel</Link>}</section>
    <p aria-live="polite" className="min-h-5 text-sm text-slate-600">{copyError ? 'No se pudo copiar. Selecciona el comando y cópialo manualmente.' : copied ? `Comando de ${copied} copiado.` : ''}</p>
    <p className="text-xs text-slate-500">Consulta: {formatBackupDate(model.checkedAt)}. Las comprobaciones no cambian permisos ni datos.</p>
  </main>
}
