import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
// Never run this test against Railway, remote staging or production.
const url = new URL(process.env.DATABASE_URL || '')
assert.equal(url.hostname, 'localhost')
assert.equal(url.searchParams.get('host'), '/tmp/m17-pgsock')
assert.equal(url.port, '55417')
assert.equal(url.username, 'io_staging_finanzas')
assert.equal(url.pathname, '/io_staging_finanzas')
assert.equal(process.env.VERCEL_ENV, 'preview')
assert.equal(process.env.FINANCE_STAGING_SANDBOX, '1')
const { persistM17Submission, reserveM17Submission } = await import('../lib/m17/server')
const { readM17Detail, readM17List, reviseM17 } = await import('../lib/m17/workspace')
const { evaluateM17 } = await import('../lib/m17/evaluate')
const { createSavingsInput } = await import('../lib/m17/model')
const db = new PrismaClient({ log: [] })
const suffix = randomUUID()
const email = `m17-${suffix}@example.invalid`
const request = new Request('https://preview.example/api/public/diagnosticos', { headers: { origin: 'https://preview.example', 'x-vercel-forwarded-for': `synthetic-${suffix}` } })
const input = { kind: 'ahorro' as const, answers: createSavingsInput(), contact: { name: 'LOCAL SINTÉTICA M17', email, company: 'LOCAL SINTÉTICA' }, consent: true, consentVersion: 'm17-2026-12-25' as const, website: '', startedAt: Date.now() - 5000, requestId: randomUUID() }
const value = evaluateM17(input)
const access = { actorId: 900017, canWrite: true, canReview: true }
let contactoId: string | undefined; let id: string | undefined
let passed = 0
const pass = (name: string) => { passed++; console.log(`OK ${passed}: ${name}`) }
function assertJsonRoundTrip(actual: unknown, expected: unknown): void {
  // Prisma's JSON number transport can round the last binary floating digits.
  // This is <1e-9 absolute / 1e-12 relative, not a financial-model tolerance.
  if (typeof actual === 'number' && typeof expected === 'number') { assert.ok(Math.abs(actual - expected) <= Math.max(1e-9, Math.abs(expected) * 1e-12)); return }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort())
    for (const key of Object.keys(expected)) assertJsonRoundTrip((actual as Record<string, unknown>)[key], (expected as Record<string, unknown>)[key])
    return
  }
  assert.deepEqual(actual, expected)
}
try {
  assert.ok(value.draft.length > 16000 && value.draft.length <= 100000)
  pass('modelo real conserva el borrador íntegro mayor de 16K antes de persistir')
  await db.m17RateLimit.deleteMany()
  const first = await persistM17Submission(request, input, value, db)
  assert.equal(first.repeated, false)
  const contact = await db.crmRegistroHubspot.findFirst({ where: { email }, select: { id: true, clienteWebId: true } })
  assert.ok(contact); contactoId = contact.id; assert.equal(contact.clienteWebId, null)
  assert.equal(await db.crmRegistroHubspot.count({ where: { email } }), 1)
  const row = await db.m17Diagnostico.findFirst({ where: { contactoId }, select: { id: true, version: true, status: true, draft: true, result: true } })
  assert.ok(row); id = row.id; assert.equal(row.status, 'BORRADOR'); assert.equal(row.version, 1)
  assert.equal(row.draft, value.draft)
  assertJsonRoundTrip(row.result, JSON.parse(JSON.stringify(value.result)))
  const capture = await db.crmCaptacionWeb.findFirst({ where: { contactoId }, select: { consentimientoPrivacidad: true, consentimientoNewsletter: true, consentimientoVersion: true, referenciaId: true } })
  assert.deepEqual(capture, { consentimientoPrivacidad: true, consentimientoNewsletter: false, consentimientoVersion: 'm17-2026-12-25', referenciaId: id })
  pass('contacto + captación RGPD + diagnóstico se guardan juntos; sin convertir a cliente')
  const retry = await persistM17Submission(request, { ...input, startedAt: Date.now() - 6000 }, value, db)
  assert.equal(retry.repeated, true)
  assert.equal(await db.crmRegistroHubspot.count({ where: { email } }), 1)
  assert.equal(await db.m17Diagnostico.count({ where: { contactoId } }), 1)
  pass('reintento idempotente conserva exactamente un lead y un diagnóstico')
  await assert.rejects(persistM17Submission(request, { ...input, contact: { ...input.contact, name: 'Otro nombre' } }, value, db))
  assert.equal(await db.crmRegistroHubspot.count({ where: { email } }), 1)
  pass('misma clave con datos distintos se rechaza y no duplica contacto')
  const altered = { ...value, result: { ...value.result, score: 1000 } }
  await assert.rejects(persistM17Submission(request, { ...input, requestId: randomUUID(), contact: { ...input.contact, email: `rollback-${email}` } }, altered, db))
  assert.equal(await db.crmRegistroHubspot.count({ where: { email: `rollback-${email}` } }), 0)
  pass('fallo del diagnóstico revierte también contacto y captación, sin fila parcial')
  const list = await readM17List(0, 20, access, db)
  assert.ok(list.items.find(i => i.id === id && i.name === 'LOCAL SINTÉTICA M17'))
  assert.equal('answers' in list.items.find(i => i.id === id)!, false)
  pass('lista paginada minimizada no incluye respuestas ni borrador')
  await assert.rejects(reviseM17({ id, version: 1, draft: 'Texto que no debe poder guardarse sin permiso.', status: 'BORRADOR' }, { ...access, canWrite: false }, db))
  assert.equal(await db.m17Revision.count({ where: { diagnosticoId: id } }), 0)
  pass('sin permiso no hay modificación ni auditoría falsa')
  const contenders = await Promise.allSettled([
    reviseM17({ id, version: 1, draft: 'Borrador local primera edición concurrente A.', status: 'BORRADOR', action: 'editar' }, access, db),
    reviseM17({ id, version: 1, draft: 'Borrador local primera edición concurrente B.', status: 'BORRADOR', action: 'editar' }, access, db),
  ])
  assert.equal(contenders.filter(x => x.status === 'fulfilled').length, 1)
  assert.equal(await db.m17Revision.count({ where: { diagnosticoId: id } }), 1)
  assert.equal((contenders.find(x => x.status === 'rejected') as PromiseRejectedResult).reason.status, 409)
  pass('edición concurrente: exactamente un cambio y un asiento, otro recibe 409')
  const detail = await readM17Detail(id, access, db)
  const reviewed = await reviseM17({ id, version: 2, draft: detail.item.draft, status: 'REVISADO', action: 'revisar' }, access, db)
  assert.equal(reviewed.version, 3)
  const reviewRow = await db.m17Diagnostico.findUnique({ where: { id }, select: { reviewedBy: true, reviewedAt: true, result: true } })
  assert.equal(reviewRow.reviewedBy, 900017); assert.ok(reviewRow.reviewedAt); assert.deepEqual(reviewRow.result, row.result)
  await assert.rejects(reviseM17({ id, version: 3, draft: 'Otro texto revisado sin permiso de confirmar.', status: 'REVISADO', action: 'revisar' }, { ...access, canReview: false }, db))
  pass('revisión requiere confirmación; conserva resultado original y actor/fecha de la versión')
  await reviseM17({ id, version: 3, draft: 'Reabierto local para corregir con nueva revisión humana.', status: 'BORRADOR', action: 'editar' }, access, db)
  const reopened = await db.m17Diagnostico.findUnique({ where: { id }, select: { reviewedAt: true, reviewedBy: true } })
  assert.deepEqual(reopened, { reviewedAt: null, reviewedBy: null })
  assert.deepEqual((await readM17Detail(id, access, db)).audit.map(x => x.action), ['REABRIR', 'REVISAR', 'EDITAR'])
  pass('reabrir invalida aprobación anterior y conserva auditoría versionada')
  const rates = await Promise.allSettled(Array.from({ length: 8 }, () => reserveM17Submission(request, db)))
  assert.equal(rates.filter(x => x.status === 'fulfilled').length, 5)
  assert.equal(rates.filter(x => x.status === 'rejected' && x.reason.status === 429).length, 3)
  const rateRows = await db.m17RateLimit.findMany({ select: { key: true, count: true }, take: 10 })
  assert.equal(rateRows.some(x => x.key.includes(`synthetic-${suffix}`)), false)
  assert.equal(rateRows.every(x => x.count === 5), true)
  pass('límite distribuido concurrente exacto: 5 aceptados y 3 rechazados, sin IP en claro')
  console.log(`M17_LOCAL_INTEGRATION: ${passed}/${passed} PASS (solo local sintética; no acredita usuarios de staging)`)
} finally {
  if (id) await db.m17Revision.deleteMany({ where: { diagnosticoId: id } })
  if (id) await db.m17Diagnostico.deleteMany({ where: { id } })
  if (contactoId) await db.crmCaptacionWeb.deleteMany({ where: { contactoId } })
  if (contactoId) await db.crmRegistroHubspot.deleteMany({ where: { id: contactoId } })
  await db.m17RateLimit.deleteMany()
  await db.$disconnect()
}
