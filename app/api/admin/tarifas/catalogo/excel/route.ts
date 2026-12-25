import { NextResponse } from 'next/server'
import { CatalogoInputError, parseCatalogoFilters } from '@/lib/m10/catalogo'
import { buildCatalogoExcel } from '@/lib/m10/catalogo-excel'
import { readCatalogoExport } from '@/lib/m10/catalogo-reader'
import { M10Error, m10Failure, m10Read, requireM10Access } from '@/lib/m10/runtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60
export async function GET(request: Request) {
  try {
    await requireM10Access('tarifas', 'exportar')
    const filters = parseCatalogoFilters(new URL(request.url).searchParams)
    if (filters.tarifaId !== null) throw new M10Error('CATALOGO_EXPORT_FILTER', 400, 'Exporta el catálogo con los filtros de la lista.')
    const result = await m10Read(tx => readCatalogoExport(tx, filters))
    const buffer = buildCatalogoExcel(result, filters)
    return new NextResponse(new Uint8Array(buffer), { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="catalogo-tarifas-${filters.mes}.xlsx"`,
      'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
    } })
  } catch (error) {
    return m10Failure(error instanceof CatalogoInputError ? new M10Error('CATALOGO_FILTER_INVALID', 400, error.message) : error)
  }
}
