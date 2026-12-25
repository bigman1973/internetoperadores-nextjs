import { NextResponse } from 'next/server'
import { z } from 'zod'
import { m17Enabled } from '@/lib/m17/environment'
import { M17Error, M17_HEADERS, M17_ADMIN_MAX_BYTES, assertSameOrigin, m17Failure, readM17Json, revisionSchema } from '@/lib/m17/http'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const json = (body: unknown, status = 200, headers: Record<string, string> = M17_HEADERS) => NextResponse.json(body, { status, headers })
const failure = (error: unknown) => { const result = m17Failure(error); return json(result.body, result.status, result.headers) }
export async function GET(request: Request) {
  if (!m17Enabled()) return json({ error: 'No disponible.' }, 404)
  try {
    const { requireM17Access } = await import('@/lib/m17/access')
    const access = await requireM17Access()
    const params = new URL(request.url).searchParams
    if ([...params.keys()].some(key => !['id', 'offset', 'limit'].includes(key)) || ['id', 'offset', 'limit'].some(key => params.getAll(key).length > 1)) throw new M17Error(400, 'Los filtros no son válidos.')
    const { readM17List, readM17Detail } = await import('@/lib/m17/workspace')
    if (params.has('id')) {
      if (params.has('offset') || params.has('limit')) throw new M17Error(400, 'No mezcles detalle y paginación.')
      const id = z.string().uuid().safeParse(params.get('id'))
      if (!id.success) throw new M17Error(400, 'Diagnóstico no válido.')
      return json(await readM17Detail(id.data, access))
    }
    const offsetRaw = params.get('offset') || '0'; const limitRaw = params.get('limit') || '20'
    if (!/^\d{1,6}$/.test(offsetRaw) || !/^\d{1,2}$/.test(limitRaw)) throw new M17Error(400, 'La paginación no es válida.')
    const offset = Number(offsetRaw); const limit = Number(limitRaw)
    if (offset > 100000 || limit < 1 || limit > 50) throw new M17Error(400, 'La paginación supera el límite.')
    return json(await readM17List(offset, limit, access))
  } catch (error) { return failure(error) }
}
export async function PATCH(request: Request) {
  if (!m17Enabled()) return json({ error: 'No disponible.' }, 404)
  try {
    const { requireM17Access } = await import('@/lib/m17/access')
    await requireM17Access(true)
    assertSameOrigin(request)
    const parsed = revisionSchema.safeParse(await readM17Json(request, M17_ADMIN_MAX_BYTES))
    if (!parsed.success) throw new M17Error(400, 'Revisa el borrador y la acción solicitada.')
    const access = await requireM17Access(true, parsed.data.status === 'REVISADO')
    const { reviseM17 } = await import('@/lib/m17/workspace')
    return json(await reviseM17(parsed.data, access))
  } catch (error) { return failure(error) }
}
