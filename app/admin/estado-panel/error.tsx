'use client'

export default function PanelStatusError({ reset }: { reset: () => void }) {
  return <section role="alert" className="mx-auto max-w-2xl rounded-xl border border-amber-200 bg-white p-5"><h1 className="text-xl font-bold text-slate-900">No se ha podido comprobar el estado del panel</h1><p className="mt-3 text-sm leading-6 text-slate-600">No sabemos si los procesos están al día. Vuelve a cargar esta vista dentro de unos minutos. No se ha ejecutado ninguna sincronización ni se ha enviado ningún correo.</p><button type="button" onClick={reset} className="mt-4 min-h-11 rounded-lg bg-orange-600 px-4 text-sm font-semibold text-white hover:bg-orange-700">Volver a cargar la vista</button></section>
}
