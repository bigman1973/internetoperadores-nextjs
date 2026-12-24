import Link from 'next/link'
import type { PanelStatus, TrafficLight } from '@/lib/estado-panel/types'

const lights = {
  green: { label: 'Al día', badge: 'border-emerald-200 bg-emerald-50 text-emerald-800', dot: 'bg-emerald-600' },
  amber: { label: 'Revisar', badge: 'border-amber-200 bg-amber-50 text-amber-900', dot: 'bg-amber-500' },
  red: { label: 'Necesita atención', badge: 'border-red-200 bg-red-50 text-red-800', dot: 'bg-red-600' },
} as const

function Light({ value }: { value: TrafficLight }) {
  const style = lights[value]
  return <span className={`inline-flex max-w-full items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-semibold ${style.badge}`}><span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} />{style.label}</span>
}
function date(value: string | null) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return 'Sin registro'
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
}

export default function PanelStatusView({ model }: { model: PanelStatus }) {
  const red = model.processes.filter(p => p.light === 'red').length
  const amber = model.processes.filter(p => p.light === 'amber').length
  const knownAlerts = model.alerts.reduce((total, group) => total + (group.count ?? group.items.length), 0)
  const missing = model.alerts.filter(group => group.state === 'unavailable').length
  const alertTotal = missing ? knownAlerts > 0 ? `≥ ${knownAlerts}` : 'Sin dato' : knownAlerts
  return <div className="mx-auto max-w-7xl space-y-6 pb-8 text-slate-900" data-testid="estado-panel">
    <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
      <div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-orange-700">Herramientas · Solo Superadmin</p><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Estado del panel</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Qué está funcionando, qué hay que revisar y qué necesita tu decisión.</p></div>
      <Link href="/admin/estado-panel" prefetch={false} className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-600">Actualizar vista</Link>
    </header>
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 text-slate-600"><strong className="text-slate-800">Solo consulta.</strong> Actualizar esta vista no ejecuta procesos, no cambia datos y no envía correos.<br /><span className="text-xs">Comprobado: <time dateTime={model.generatedAt}>{date(model.generatedAt)}</time> · Hora de Madrid. Los avisos se calculan con los datos guardados del día.</span></div>
    <section aria-label="Resumen de la comprobación" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[{ value: red, label: 'Procesos que necesitan atención', color: 'text-red-700' }, { value: amber, label: 'Procesos por revisar o sin datos', color: 'text-amber-700' }, { value: alertTotal, label: missing ? 'Avisos para revisar · total incompleto' : 'Avisos para revisar', color: 'text-slate-900' }, { value: missing, label: 'Comprobaciones sin datos fiables', color: 'text-slate-600' }].map(item => <div key={item.label} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4"><p className={`text-3xl font-bold tabular-nums ${item.color}`}>{item.value}</p><p className="mt-2 text-xs leading-5 text-slate-600">{item.label}</p></div>)}
    </section>
    <section aria-labelledby="procesos-title" className="space-y-3">
      <div><h2 id="procesos-title" className="text-lg font-bold">Procesos automáticos</h2><p className="mt-1 text-sm text-slate-600">Verde: ejecución correcta y reciente. Ámbar: por revisar o sin registro. Rojo: fallo o retraso importante.</p></div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{model.processes.map(process => <article key={process.id} className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2"><h3 className="max-w-full text-base font-semibold">{process.name}</h3><Light value={process.light} /></div>
        <dl className="space-y-2 text-sm"><div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><dt className="text-slate-500">Última ejecución</dt><dd className="font-medium"><time dateTime={process.lastRunAt ?? undefined}>{date(process.lastRunAt)}</time></dd></div><div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><dt className="text-slate-500">Resultado</dt><dd className="font-medium">{process.result}</dd></div><div className="flex justify-between gap-3"><dt className="text-slate-500">Filas procesadas</dt><dd className="font-medium tabular-nums">{process.processedRows === null ? 'Sin dato' : process.processedRows.toLocaleString('es-ES')}</dd></div></dl>
        <p className="mt-4 break-words text-sm leading-6 text-slate-600">{process.detail}</p>
        {process.error && <p className="mt-3 rounded-lg border border-red-100 bg-red-50 p-3 text-sm leading-6 text-red-800"><strong>Qué ha pasado: </strong>{process.error}</p>}
        <details className="mt-3 text-xs text-slate-500"><summary className="min-h-11 cursor-pointer py-3 font-medium">De dónde sale este estado</summary><p className="break-words pb-3 leading-5">{process.evidence}</p></details>
        <Link href={process.href} prefetch={false} className="mt-auto inline-flex min-h-11 items-center border-t border-slate-100 pt-3 text-sm font-semibold text-orange-700 hover:text-orange-900">Ver apartado <span aria-hidden="true" className="ml-2">→</span></Link>
      </article>)}</div>
    </section>
    <section aria-labelledby="avisos-title" className="space-y-3"><div><h2 id="avisos-title" className="text-lg font-bold">Avisos del día</h2><p className="mt-1 text-sm text-slate-600">Para revisar antes de decidir. Un aviso no modifica ni confirma ningún cobro o factura.</p></div>
      <div className="space-y-3">{model.alerts.map(group => <details key={group.key} open={group.state === 'unavailable' || Boolean(group.count)} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold sm:text-base">{group.label}</h3><span className={`rounded-full px-3 py-1 text-xs font-semibold ${group.state === 'unavailable' ? 'bg-slate-100 text-slate-600' : group.count ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>{group.count === null ? 'Sin datos fiables' : group.count === 0 ? 'Sin avisos comprobados' : `${group.count.toLocaleString('es-ES')} ${group.count === 1 ? 'aviso' : 'avisos'}`}</span></summary>
        <p className="mt-2 text-sm leading-6 text-slate-600">{group.detail}</p>
        {group.items.length > 0 && <ul className="mt-3 divide-y divide-slate-100">{group.items.map(alert => <li key={alert.id} className="flex min-w-0 flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Light value={alert.light} /><p className="break-words text-sm font-semibold">{alert.title}</p></div><p className="mt-2 break-words text-sm leading-6 text-slate-600">{alert.detail}</p></div><Link href={alert.href} prefetch={false} className="inline-flex min-h-11 shrink-0 items-center self-start rounded-lg border border-slate-200 px-3 text-sm font-semibold text-orange-700 hover:bg-orange-50">{alert.action}</Link></li>)}</ul>}
        {group.truncated && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-900">La lista está resumida. En el apartado de origen puedes revisar el resto.</p>}
      </details>)}</div>
    </section>
    <footer className="border-t border-slate-200 pt-4 text-xs leading-6 text-slate-500">Sin datos no significa que todo vaya bien. Esta pantalla solo muestra evidencias guardadas; no prueba la conexión actual con ISP, OneDrive o el banco. El envío de avisos por correo queda para una fase posterior.</footer>
  </div>
}
