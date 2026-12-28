export const dynamic = 'force-dynamic'

import { requireAuth } from '@/lib/middleware/auth'
import TarifasPageClient from '@/components/admin/TarifasPageClient'
import CatalogoPanel from '@/components/admin/m10/CatalogoPanel'
import { isM10Configured, M10Error, requireM10Access } from '@/lib/m10/runtime'

export default async function TarifasPage() {
  // Production has an explicit M10 authorization. An invalid target is an error,
  // never a silent fallback to a legacy page presented as a working catalogue.
  if (!isM10Configured() && process.env.VERCEL_ENV !== 'production') {
    await requireAuth('admin')
    return <TarifasPageClient />
  }
  try {
    await requireM10Access('tarifas', 'lectura')
  } catch (error) {
    return <main className="mx-auto max-w-3xl p-6 sm:p-10"><section role="alert" className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">M10 · Catálogo de tarifas</p><h1 className="mt-2 text-xl font-semibold text-slate-900">No se puede abrir el catálogo</h1><p className="mt-3 text-sm text-slate-600">{error instanceof M10Error ? error.message : 'No se pudo verificar el acceso. Reintenta o revisa la configuración del entorno.'}</p><a className="mt-5 inline-flex rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" href="/admin/tarifas">Reintentar</a></section></main>
  }
  return <CatalogoPanel />
}
