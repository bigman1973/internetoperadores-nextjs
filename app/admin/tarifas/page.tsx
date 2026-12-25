export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { requireAuth } from '@/lib/middleware/auth'
import TarifasPageClient from '@/components/admin/TarifasPageClient'
import CatalogoPanel from '@/components/admin/m10/CatalogoPanel'
import { isM10StageConfigured, M10Error, requireM10Access } from '@/lib/m10/runtime'

export default async function TarifasPage() {
  // Pure configuration decision: production keeps its existing page until explicit approval.
  if (!isM10StageConfigured()) {
    await requireAuth('admin')
    return <TarifasPageClient />
  }
  try {
    await requireM10Access('tarifas', 'lectura')
  } catch (error) {
    if (error instanceof M10Error && error.status === 404) notFound()
    return <main className="mx-auto max-w-3xl p-6 sm:p-10"><section role="alert" className="rounded-2xl border border-slate-200 bg-white p-6"><p className="text-xs font-semibold uppercase tracking-wider text-indigo-700">M10 · Catálogo de tarifas</p><h1 className="mt-2 text-xl font-semibold text-slate-900">No se puede abrir el catálogo</h1><p className="mt-3 text-sm text-slate-600">{error instanceof M10Error ? error.message : 'No se pudo verificar el acceso. Reintenta o revisa el estado de staging.'}</p><a className="mt-5 inline-flex rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" href="/admin/tarifas">Reintentar</a></section></main>
  }
  return <CatalogoPanel />
}
