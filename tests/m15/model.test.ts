import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { backupBlockers, parseBackupStatus, type BackupStatus } from '../../lib/m15/model'
import { canReadM15, m15StagingEnabled } from '../../lib/m15/access'
import { M15_SECTIONS } from '../../lib/m15/registry'

const now = new Date('2026-12-25T00:15:00Z')
const good: BackupStatus = { schema: 'io.m15.backup-status.v1', id: 'm15-test', sourceEnvironment: 'staging', createdAt: '2026-12-25T00:10:00Z', completedAt: '2026-12-25T00:11:00Z', sizeBytes: 1000000, durationSeconds: 60, checksumVerified: true, restoreVerified: true, restoredAt: '2026-12-25T00:11:00Z', withinTenMinutes: true, releaseReady: true, filesCount: 7, tableCount: 3, sequenceCount: 2, largeObjectCount: 1, errorCode: null }

test('solo una copia probada, reciente y del entorno correcto supera las condiciones', () => {
  assert.deepEqual(backupBlockers(good, 'staging', now), [])
  assert.ok(backupBlockers(null, 'staging', now).length)
  for (const change of [{ sourceEnvironment: 'local' }, { sourceEnvironment: 'production' }, { checksumVerified: false }, { restoreVerified: false }, { withinTenMinutes: false }, { durationSeconds: 600 }, { releaseReady: false }, { errorCode: 'RESTORE_FAILED' }, { createdAt: '2026-12-24T00:00:00Z' }, { createdAt: '2026-12-26T00:00:00Z' }, { restoredAt: '2026-12-26T00:00:00Z' }]) {
    assert.ok(backupBlockers({ ...good, ...change } as BackupStatus, 'staging', now).length, JSON.stringify(change))
  }
})
test('el comprobante rechaza secretos, campos arbitrarios y estados contradictorios', () => {
  assert.deepEqual(parseBackupStatus(good), good)
  for (const change of [{ token: 'no-secret-fixture' }, { sourceUrl: 'postgresql://invalid' }, { restoreVerified: true, restoredAt: null }, { durationSeconds: 600 }, { durationSeconds: 59 }, { sizeBytes: 0 }, { id: '../../etc/passwd' }, { completedAt: '2026-12-24T00:00:00Z' }, { restoredAt: '2026-12-25T00:12:00Z' }, { checksumVerified: false }]) {
    assert.equal(parseBackupStatus({ ...good, ...change }), null)
  }
})
test('un intento fallido sin archivo se registra y siempre bloquea la publicación', () => {
  const failed = { ...good, sizeBytes: 0, filesCount: 0, checksumVerified: false, restoreVerified: false, restoredAt: null, releaseReady: false, errorCode: 'DUMP_FAILED' }
  assert.deepEqual(parseBackupStatus(failed), failed)
  assert.ok(backupBlockers(failed, 'staging', now).length > 0)
})
test('M15 se abre solo en staging y su Preview propio; producción, local y otras ramas permanecen cerrados', () => {
  assert.equal(m15StagingEnabled({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }), true)
  assert.equal(m15StagingEnabled({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', M15_PREVIEW_ISOLATED: '0' }), true)
  assert.equal(m15StagingEnabled({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras', M15_PREVIEW_ISOLATED: '1' }), true)
  for (const env of [{}, { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' }, { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras', M15_PREVIEW_ISOLATED: '1' }, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', M15_PREVIEW_ISOLATED: '1' }, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras-otro', M15_PREVIEW_ISOLATED: '1' }, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras' }, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras', M15_PREVIEW_ISOLATED: '0' }]) assert.equal(m15StagingEnabled(env), false)
})
test('la sesión viva exige el propietario real activo y rechaza Actuar como', () => {
  const read = (session: any, principal: any) => canReadM15(session, principal, { AREA4_OWNER_USER_ID: '3' })
  const owner = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }
  const session = { user: { id: '3', userType: 'admin' }, expires: '2026-12-26T00:00:00Z' } as any
  assert.equal(read(session, owner), true)
  assert.equal(read(null, owner), false)
  assert.equal(read(session, null), false)
  assert.equal(read({ ...session, impersonation: {} }, owner), false)
  assert.equal(read(session, { ...owner, activo: false }), false)
  assert.equal(read(session, { ...owner, rol: 'CONTABILIDAD' }), false)
  assert.equal(read({ ...session, user: { ...session.user, id: '4' } }, { ...owner, id: 4 }), false)
  assert.equal(read({ ...session, user: { ...session.user, userType: 'cliente' } }, owner), false)
})
test('el registro M15 solo describe superficies V y nunca crea permisos', () => {
  assert.equal(M15_SECTIONS.length, 1)
  for (const surface of M15_SECTIONS[0].surfaces) {
    assert.deepEqual(surface.actions, ['V'])
    assert.equal(surface.availability?.stagingOnly, undefined)
    assert.equal(surface.baselineDescriptor, undefined)
  }
})
test('página y API repiten autorización y la API no tiene rutas de escritura', () => {
  const page = readFileSync('app/admin/herramientas/copias-seguridad/page.tsx', 'utf8')
  const api = readFileSync('app/api/admin/herramientas/copias-seguridad/route.ts', 'utf8')
  assert.match(page, /canReadM15\(session, principal\)/)
  assert.match(api, /requireArea4Owner\(prisma\)/)
  assert.ok(page.indexOf('if (!m15Enabled())') >= 0 && page.indexOf('if (!m15Enabled())') < page.indexOf('const session = await requireAuth'))
  assert.ok(api.indexOf('if (!m15Enabled())') >= 0 && api.indexOf('if (!m15Enabled())') < api.indexOf('const access = await requireArea4Owner'))
  assert.match(api, /private, no-store/)
  assert.doesNotMatch(api, /export async function (POST|PUT|PATCH|DELETE)/)
  const server = readFileSync('lib/m15/server.ts', 'utf8') + readFileSync('lib/m15/reader.ts', 'utf8')
  assert.match(server, /SET TRANSACTION READ ONLY/)
  assert.match(server, /LIMIT 20/)
  assert.doesNotMatch(server, /pg_restore|pg_dump|spawn|fetch\(/)
})
