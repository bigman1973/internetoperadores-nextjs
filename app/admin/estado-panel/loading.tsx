export default function LoadingPanelStatus() {
  return <div className="space-y-4" role="status" aria-live="polite"><h1 className="text-2xl font-bold text-slate-900">Estado del panel</h1><p className="text-sm text-slate-600">Comprobando los registros guardados. No se está ejecutando ninguna sincronización.</p><div aria-hidden="true" className="grid animate-pulse gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-56 rounded-xl border border-slate-200 bg-slate-100" />)}</div></div>
}
