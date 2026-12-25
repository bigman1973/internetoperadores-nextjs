import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { m17Enabled, M17_AUTOMATIC_EMAILS, M17_ONLINE_PAYMENTS } from '../lib/m17/environment'
import { M17Error, M17_ADMIN_MAX_BYTES, M17_DRAFT_MAX_LENGTH, m17Failure, parseSubmission, readM17Json, revisionSchema } from '../lib/m17/http'
import { handlePublicM17, type PublicDependencies } from '../lib/m17/public-handler'
import { evaluateM17 } from '../lib/m17/evaluate'
import { createSavingsInput } from '../lib/m17/model'
const now = Date.now()
const input = () => ({ kind: 'ciberseguridad', answers: { answers: Array(15).fill('no') }, contact: { name: 'Prueba sintética', email: 'm17@example.invalid', company: 'Empresa sintética' }, consent: true, consentVersion: 'm17-2026-12-25', website: '', startedAt: now - 5000, requestId: randomUUID() })
const request = (body: unknown, headers: Record<string, string> = {}) => new Request('https://preview.example/api/public/diagnosticos', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://preview.example', 'sec-fetch-site': 'same-origin', ...headers }, body: JSON.stringify(body) })
function harness(enabled = true) {
  const calls: string[] = []
  const deps: PublicDependencies = {
    enabled: () => enabled, now: () => now,
    evaluate: () => { calls.push('evaluate'); return { answers: {}, result: { kind: 'ciberseguridad', score: 100, summary: 'Sintética' }, draft: 'Borrador sintético' } },
    reserve: async () => { calls.push('reserve') },
    persist: async (_r, i) => { assert.equal(i.consent, true); calls.push('persist'); return { repeated: false } },
  }
  return { calls, deps }
}
const isolated = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m17-herramientas-ia', FINANCE_STAGING_SANDBOX: '1', DATABASE_URL: 'postgresql://io_staging_finanzas@local/io_staging_finanzas' }
test('producción hardOFF incluso con flags de activación; referencia/base/rol exactos', () => {
  assert.equal(m17Enabled(isolated), true)
  assert.equal(m17Enabled({ ...isolated, VERCEL_GIT_COMMIT_REF: 'staging' }), true)
  for (const patch of [{ VERCEL_ENV: 'production', M17_ENABLED: '1' }, { VERCEL_ENV: 'development' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: 'otra-rama' }, { FINANCE_STAGING_SANDBOX: '0' }, { DATABASE_URL: 'postgresql://postgres@local/railway' }, { DATABASE_URL: '' }, { M17_ENABLED: '0' }]) assert.equal(m17Enabled({ ...isolated, ...patch }), false)
  assert.equal(M17_AUTOMATIC_EMAILS, false); assert.equal(M17_ONLINE_PAYMENTS, false)
})
test('cerrado devuelve 404 antes de leer cuerpo/calcular/escribir', async () => {
  const { calls, deps } = harness(false)
  await assert.rejects(handlePublicM17(request(input()), deps), (e: M17Error) => e.status === 404)
  assert.deepEqual(calls, [])
})
test('sin consentimiento: cero cálculo, rate limit, contacto, captación o diagnóstico', async () => {
  const { calls, deps } = harness()
  await assert.rejects(handlePublicM17(request({ ...input(), consent: false }), deps), (e: M17Error) => e.status === 403)
  assert.deepEqual(calls, [])
})
test('rechaza consentimiento implícito, newsletter, versión antigua y resultados cliente', async () => {
  for (const patch of [{ consent: undefined }, { consent: 'true' }, { consentVersion: 'v0' }, { result: { score: 0 } }, { newsletter: true }]) {
    const { calls, deps } = harness()
    await assert.rejects(handlePublicM17(request({ ...input(), ...patch }), deps), (e: M17Error) => e.status === 400)
    assert.deepEqual(calls, [])
  }
})
test('origen ajeno, ausente, cross-site y query no alcanzan escrituras', async () => {
  for (const headers of [{ origin: 'https://evil.example' }, { origin: '' }, { 'sec-fetch-site': 'cross-site' }]) {
    const { calls, deps } = harness()
    await assert.rejects(handlePublicM17(request(input(), headers), deps), (e: M17Error) => e.status === 403)
    assert.deepEqual(calls, [])
  }
})
test('honeypot, envío instantáneo, futuro y formulario expirado no escriben', async () => {
  for (const patch of [{ website: 'https://spam.example' }, { startedAt: now }, { startedAt: now + 1000 }, { startedAt: now - 25 * 3600000 }]) {
    const { calls, deps } = harness()
    await assert.rejects(handlePublicM17(request({ ...input(), ...patch }), deps), (e: M17Error) => e.status === 400)
    assert.deepEqual(calls, [])
  }
})
test('nombre/email/empresa y claves inesperadas estrictamente acotadas', () => {
  for (const contact of [{ name: '', email: 'x', company: '' }, { ...input().contact, email: 'x'.repeat(255) + '@a.es' }, { ...input().contact, phone: '1'.repeat(31) }, { ...input().contact, role: 'ADMIN' }]) assert.throws(() => parseSubmission({ ...input(), contact }, now), M17Error)
})
test('validación de respuestas precede a todas las escrituras', async () => {
  const { calls, deps } = harness(); deps.evaluate = () => { throw new M17Error(400, 'Respuestas no válidas') }
  await assert.rejects(handlePublicM17(request(input()), deps), M17Error)
  assert.deepEqual(calls, [])
})
test('se recalcula antes del rate limit y se guarda solo después; no correo ni cobro', async () => {
  const { calls, deps } = harness()
  assert.deepEqual(await handlePublicM17(request(input()), deps), { ok: true, repeated: false })
  assert.deepEqual(calls, ['evaluate', 'reserve', 'persist'])
})
test('429 conserva Retry-After, no expone PII/SQL ni persiste contacto', async () => {
  const { calls, deps } = harness(); deps.reserve = async () => { throw new M17Error(429, 'Espera 15 minutos.') }
  await assert.rejects(handlePublicM17(request(input()), deps), (error: M17Error) => {
    const response = m17Failure(error); assert.equal(response.headers['Retry-After'], '900'); return error.status === 429
  })
  assert.deepEqual(calls, ['evaluate'])
  assert.equal(m17Failure(new Error('DATABASE_URL=secret')).body.error.includes('secret'), false)
})
test('JSON exige MIME correcto y límite por bytes aunque no haya Content-Length', async () => {
  await assert.rejects(readM17Json(request(input(), { 'content-type': 'text/plain' })), (e: M17Error) => e.status === 415)
  await assert.rejects(readM17Json(request({ x: 'é'.repeat(26000) })), (e: M17Error) => e.status === 413)
  await assert.rejects(readM17Json(request(input(), { 'content-length': '999999' })), (e: M17Error) => e.status === 413)
  const malformed = new Request('https://p.example', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
  await assert.rejects(readM17Json(malformed), (e: M17Error) => e.status === 400)
})
test('marcar revisado exige acción expresa y borrador íntegro con versión', () => {
  const revision = { id: randomUUID(), version: 1, draft: 'Borrador que ha revisado una persona.', status: 'REVISADO' }
  assert.equal(revisionSchema.safeParse(revision).success, false)
  assert.equal(revisionSchema.safeParse({ ...revision, action: 'revisar' }).success, true)
  assert.equal(revisionSchema.safeParse({ ...revision, version: 0, action: 'revisar' }).success, false)
  assert.equal(revisionSchema.safeParse({ ...revision, draft: 'x'.repeat(M17_DRAFT_MAX_LENGTH), action: 'revisar' }).success, true)
  assert.equal(revisionSchema.safeParse({ ...revision, draft: 'x'.repeat(M17_DRAFT_MAX_LENGTH + 1), action: 'revisar' }).success, false)
})
test('captación recalcula y conserva el borrador original completo por encima de 16K', () => {
  const evaluated = evaluateM17(parseSubmission({ ...input(), kind: 'ahorro', answers: createSavingsInput() }, now))
  assert.ok(evaluated.draft.length > 16000)
  assert.ok(evaluated.draft.length <= M17_DRAFT_MAX_LENGTH)
  assert.equal(revisionSchema.safeParse({ id: randomUUID(), version: 1, draft: evaluated.draft, status: 'BORRADOR', action: 'editar' }).success, true)
})
test('el cuerpo ampliado exige límite privado explícito; el público sigue acotado a 48KiB', async () => {
  const revision = { id: randomUUID(), version: 1, draft: 'é'.repeat(M17_DRAFT_MAX_LENGTH), status: 'BORRADOR', action: 'editar' }
  await assert.rejects(readM17Json(request(revision)), (e: M17Error) => e.status === 413)
  assert.deepEqual(await readM17Json(request(revision), M17_ADMIN_MAX_BYTES), revision)
  await assert.rejects(readM17Json(request({ x: 'x'.repeat(M17_ADMIN_MAX_BYTES) }), M17_ADMIN_MAX_BYTES), (e: M17Error) => e.status === 413)
})
