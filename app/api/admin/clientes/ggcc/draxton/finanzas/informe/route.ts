import { NextRequest, NextResponse } from 'next/server'
import { GET as getCanonicalFinance } from '../route'
import type { DraxtonFinanceResult } from '@/lib/finanzas/draxton-finance-report'
import { renderDraxtonFinanceHtml } from '@/lib/finanzas/draxton-finance-html'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
export async function GET(request: NextRequest) {
  try {
    const original = new URL(request.url)
    const canonical = new URL(request.url)
    canonical.pathname = canonical.pathname.replace(/\/informe$/, '')
    canonical.search = ''
    // Conservar el año original y sus duplicados para la validación del GET.
    // Ninguna búsqueda SQL, HTTP interno, cookie extraída o puerta sin sesión.
    for (const [key, value] of original.searchParams) {
      if (key === 'anio') canonical.searchParams.append('year', value)
      else if (key !== 'tipo') canonical.searchParams.append('__invalidQuery', value)
    }
    const response = await getCanonicalFinance(new NextRequest(canonical, { headers: request.headers }))
    if (!response.ok) return response
    const tipos = original.searchParams.getAll('tipo')
    const tipo = tipos[0] ?? 'interno'
    if (tipos.length > 1 || (tipo !== 'interno' && tipo !== 'cliente')) return NextResponse.json({ error: 'Indica un tipo de informe válido.' }, { status: 400, headers })
    const data: DraxtonFinanceResult = await response.json()
    return new NextResponse(renderDraxtonFinanceHtml(data, tipo), { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' } })
  } catch {
    return NextResponse.json({ error: 'No se pudo comprobar Finanzas Draxton. No se muestran ceros como si fueran datos verificados.' }, { status: 503, headers })
  }
}
