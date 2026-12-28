import { CatalogoInputError, parseCatalogoFilters, type CatalogoDetail, type CatalogoResult } from '@/lib/m10/catalogo'
import { readCatalogo, readCatalogoDetail } from '@/lib/m10/catalogo-reader'
import { M10Error, m10Failure, m10Json, m10Read, requireM10Access } from '@/lib/m10/runtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export async function GET(request: Request) {
  try {
    await requireM10Access('tarifas', 'lectura')
    const filters = parseCatalogoFilters(new URL(request.url).searchParams)
    const data = await m10Read<CatalogoResult | CatalogoDetail>(tx => filters.tarifaId ? readCatalogoDetail(tx, filters) : readCatalogo(tx, filters))
    return m10Json(data)
  } catch (error) {
    return m10Failure(error instanceof CatalogoInputError ? new M10Error('CATALOGO_FILTER_INVALID', 400, error.message) : error)
  }
}
