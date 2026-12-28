import { NextResponse } from 'next/server'
import { authorizeM12 } from '@/lib/m12/auth'
import { readM12Block } from '@/lib/m12/reader'
import { M12AccessError, M12_BLOCKS, m12DeploymentEnabled } from '@/lib/m12/policy'
import type { M12Block, M12Response } from '@/lib/m12/types'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const runtime = 'nodejs'
const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE })

/** Sólo GET. Next.js rechaza los métodos restantes; no exports de writers. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!m12DeploymentEnabled()) return json({ error: 'Ficha no disponible.' }, 404)
  if (request.method !== 'GET') return json({ error: 'Método no permitido.' }, 405)
  try {
    const url = new URL(request.url)
    const blocks = url.searchParams.getAll('bloque')
    if (blocks.length > 1 || [...url.searchParams.keys()].some(key => key !== 'bloque') || request.body !== null || request.headers.has('next-action')) return json({ error: 'Consulta no válida.' }, 400)
    const block = blocks.length ? blocks[0] : 'principal'
    if (block !== 'principal' && !M12_BLOCKS.includes(block as M12Block)) return json({ error: 'Bloque no válido.' }, 400)
    const { id } = await params
    const auth = await authorizeM12(id, block === 'principal' ? undefined : block as M12Block)
    if (auth.status !== 200 || !auth.header || !auth.context) return json({ error: auth.status === 401 ? 'No autorizado.' : auth.status === 403 ? 'No tienes permiso para esta ficha.' : auth.status === 400 ? 'Identificador no válido.' : auth.status === 503 ? 'Vínculos exceden el límite seguro de lectura.' : 'Ficha no encontrada.' }, auth.status)
    if (block === 'principal') return json(auth.header)
    const datos = await readM12Block(auth.context, block as M12Block)
    const result: M12Response = { bloque: block as M12Block, datos, actualizado: new Date().toISOString() }
    return json(result)
  } catch (error) {
    if (error instanceof M12AccessError) return json({ error: error.message }, error.status)
    // Sin payload SQL, tokens, claves, emails ni trazas internas en respuesta/log.
    return json({ error: 'No se pudo leer este bloque de la ficha.' }, 503)
  }
}
