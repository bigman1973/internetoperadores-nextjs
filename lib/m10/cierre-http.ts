import { z } from 'zod'
import { timingSafeEqual } from 'node:crypto'
import { cierrePeriod, reviewInput } from './cierre'
import { M10Error } from './runtime'

export const cierreAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('generar'), period: cierrePeriod }).strict(),
  reviewInput.extend({ action: z.literal('revisar') }).strict(),
])
export async function readCierreAction(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin || request.headers.get('sec-fetch-site') === 'cross-site') throw new M10Error('M10_ORIGIN_REQUIRED', 403)
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) throw new M10Error('M10_JSON_REQUIRED', 415)
  const declared = request.headers.get('content-length')
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 4096)) throw new M10Error('M10_BODY_TOO_LARGE', 413)
  if (!request.body) throw new M10Error('M10_BODY_REQUIRED')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 4096) { await reader.cancel(); throw new M10Error('M10_BODY_TOO_LARGE', 413) }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  let body: unknown
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new M10Error('M10_JSON_INVALID') }
  const parsed = cierreAction.safeParse(body)
  if (!parsed.success) throw new M10Error('M10_BODY_INVALID', 400, 'Petición de cierre no válida.')
  return parsed.data
}
export function parseCierreQuery(url: URL) {
  const allowed = new Set(['period', 'version', 'offset'])
  for (const [key] of url.searchParams) if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw new M10Error('M10_QUERY_INVALID')
  const period = cierrePeriod.safeParse(url.searchParams.get('period'))
  if (!period.success) throw new M10Error('M10_PERIOD_INVALID')
  const number = (key: string, min: number, max: number): number | undefined => {
    const text = url.searchParams.get(key)
    if (text === null) return undefined
    const result = Number(text)
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(result) || result < min || result > max) throw new M10Error('M10_QUERY_INVALID')
    return result
  }
  return { period: period.data, version: number('version', 1, 2147483647), offset: number('offset', 0, 1000000) ?? 0 }
}
export function authorizeCierreCron(request: Request, env: Record<string, string | undefined> = process.env): void {
  const actual = Buffer.from(request.headers.get('authorization') ?? '')
  let matched = false
  for (const secret of [env.RENTABILIDAD_STAGING_CRON_SECRET, env.CRON_SECRET]) {
    if (!secret) continue
    const expected = Buffer.from(`Bearer ${secret}`)
    if (actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected)) matched = true
  }
  if (!matched) throw new M10Error('M10_CRON_UNAUTHORIZED', 401)
  if (new URL(request.url).search !== '') throw new M10Error('M10_CRON_NO_PERIOD_ARGUMENT')
}
