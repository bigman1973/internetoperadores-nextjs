import { createHmac } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import prisma from '@/lib/prisma'
import { guardarCaptacionWebEn } from '@/lib/crm-captacion-web-core'
import { m17Enabled } from './environment'
import { M17_CONSENT_VERSION, M17Error, type Submission } from './http'
import type { EvaluatedDiagnostic } from './public-handler'

export async function assertM17Database(db: Pick<Prisma.TransactionClient, '$queryRaw'> = prisma) {
  if (!m17Enabled()) throw new M17Error(404, 'No disponible.')
  const rows = await db.$queryRaw<{ db: string; usr: string }[]>`SELECT current_database() AS db, current_user AS usr LIMIT 1`
  if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usr !== 'io_staging_finanzas') throw new M17Error(503, 'No se ha verificado el entorno aislado.')
}
/** Distributed fixed window, serialized by PostgreSQL; no process-local fallback. */
export async function reserveM17Submission(request: Request, db: Pick<PrismaClient, '$transaction'> = prisma, now = Date.now()) {
  if (!m17Enabled()) throw new M17Error(404, 'No disponible.')
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret || secret.length < 16) throw new M17Error(503, 'No se ha configurado la protección de envíos.')
  const window = Math.floor(now / (15 * 60 * 1000))
  // Vercel overwrites x-vercel-forwarded-for. Do not trust arbitrary x-forwarded-for.
  const source = (request.headers.get('x-vercel-forwarded-for') || 'unknown').split(',')[0].trim().slice(0, 128)
  const sourceHash = createHmac('sha256', secret).update(`m17:${window}:${source}`).digest('hex')
  const keys = [`m17:ip:${window}:${sourceHash}`, `m17:global:${window}`]
  const expires = new Date((window + 2) * 15 * 60 * 1000)
  const allowed = await db.$transaction(async tx => {
    await assertM17Database(tx)
    // Stable ordering also avoids deadlocks when many different sources submit at once.
    for (const key of [...keys].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
    const current = await tx.m17RateLimit.findMany({ where: { key: { in: keys } }, select: { key: true, count: true }, take: 2 })
    if (current.some(row => row.count >= (row.key.includes(':global:') ? 100 : 5))) return false
    for (const key of keys) await tx.m17RateLimit.upsert({ where: { key }, create: { key, count: 1, expiresAt: expires }, update: { count: { increment: 1 } } })
    // Bounded TTL cleanup. Hashes expire even though there is no external cron.
    await tx.$executeRaw`DELETE FROM public.m17_rate_limits WHERE key IN (SELECT key FROM public.m17_rate_limits WHERE expires_at < ${new Date(now)} ORDER BY expires_at LIMIT 100)`
    return true
  }, { timeout: 5000, maxWait: 5000 })
  if (!allowed) throw new M17Error(429, 'Has alcanzado el límite de envíos. Espera 15 minutos antes de volver a intentarlo.')
}

export async function persistM17Submission(request: Request, input: Submission, evaluated: EvaluatedDiagnostic, db: Pick<PrismaClient, '$transaction'> = prisma) {
  if (!m17Enabled() || input.consent !== true) throw new M17Error(403, 'No se guardan solicitudes sin consentimiento en staging aislado.')
  const headers = new Headers(request.headers)
  headers.set('idempotency-key', `m17:${input.requestId}`)
  const captureRequest = new Request(request.url, { headers })
  const { answers, result, draft } = evaluated
  // No timestamp, honeypot or client-supplied result enters the idempotency payload.
  const datos = {
    kind: input.kind, answers, result,
    automaticEmails: false, onlinePayments: false,
    offer: { amountExVat: 100, currency: 'EUR', discountDays: 60, sessionMinutes: 30, presenter: 'David', status: 'SOLICITUD_SIN_COBRO' },
    automation: 'REGLAS_SIN_IA_GENERATIVA', reviewRequired: true,
  }
  const capture = await guardarCaptacionWebEn(db, captureRequest, {
    formulario: '/api/public/diagnosticos', segmentoCrm: 'EMPRESA',
    nombre: input.contact.name, email: input.contact.email, empresa: input.contact.company,
    telefono: input.contact.phone, datos, newsletter: false, privacidad: true,
    consentimientoVersion: M17_CONSENT_VERSION, referenciaTipo: 'M17_DIAGNOSTICO',
    persistir: async (tx, contactoId) => {
      await assertM17Database(tx)
      return tx.m17Diagnostico.create({ data: {
        contactoId, kind: input.kind, answers: answers as Prisma.InputJsonValue,
        result: result as Prisma.InputJsonValue, score: result.score, summary: result.summary,
        draft, status: 'BORRADOR', version: 1,
      }, select: { id: true } })
    },
  })
  return { repeated: capture.repetido }
}
