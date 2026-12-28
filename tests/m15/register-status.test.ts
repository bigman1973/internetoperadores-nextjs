import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, chmodSync, mkdirSync, writeFileSync, symlinkSync, linkSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { readPrivateStatus, registerStatus } from '../../scripts/m15/register-status'

function fixture(t: any, changes: Record<string, unknown> = {}) {
  const root = mkdtempSync('/tmp/m15-register-')
  chmodSync(root, 0o700)
  const run = join(root, 'm15_test')
  mkdirSync(run, { mode: 0o700 })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const end = Date.now() - 1000
  const status = { schema: 'io.m15.backup-status.v1', id: 'm15_test', sourceEnvironment: 'local', createdAt: new Date(end - 500).toISOString(), completedAt: new Date(end).toISOString(), sizeBytes: 1000, durationSeconds: 0.5, checksumVerified: true, restoreVerified: true, restoredAt: new Date(end - 100).toISOString(), withinTenMinutes: true, releaseReady: true, filesCount: 6, tableCount: 1, sequenceCount: 1, largeObjectCount: 0, errorCode: null, ...changes }
  const file = join(run, 'public-status.json')
  writeFileSync(file, JSON.stringify(status), { mode: 0o600 })
  return { root, run, file, status }
}

test('lee solo el esquema público de un archivo privado fuera de Git', t => {
  const { file, status } = fixture(t)
  assert.deepEqual(readPrivateStatus(file), status)
  assert.throws(() => readPrivateStatus('relative.json'), /M15_PRIVATE_FILE_REQUIRED/)
})
test('rechaza permisos abiertos, enlaces simbólicos y enlaces duros', t => {
  const { file, root } = fixture(t)
  chmodSync(file, 0o644)
  assert.throws(() => readPrivateStatus(file), /M15_PRIVATE_FILE_UNSAFE/)
  chmodSync(file, 0o600)
  const alias = join(root, 'alias.json')
  symlinkSync(file, alias)
  assert.throws(() => readPrivateStatus(alias), /M15_PRIVATE_FILE_UNSAFE/)
  rmSync(alias)
  linkSync(file, alias)
  assert.throws(() => readPrivateStatus(file), /M15_PRIVATE_FILE_UNSAFE/)
})
test('rechaza campos privados y fechas futuras', t => {
  const secretField = fixture(t, { sourceUrl: 'synthetic-invalid-url' })
  assert.throws(() => readPrivateStatus(secretField.file), /M15_INVALID_STATUS/)
  const future = Date.now() + 100000
  const { file } = fixture(t, { createdAt: new Date(future).toISOString(), completedAt: new Date(future + 500).toISOString(), restoredAt: new Date(future + 100).toISOString() })
  assert.throws(() => readPrivateStatus(file), /M15_INVALID_DATE/)
})
test('un intento fallido redactado es visible sin fingir un archivo verificado', t => {
  const { file, status } = fixture(t, { sizeBytes: 0, filesCount: 0, checksumVerified: false, restoreVerified: false, restoredAt: null, releaseReady: false, errorCode: 'DUMP_FAILED' })
  assert.deepEqual(readPrivateStatus(file), status)
})
test('sin conexión explícita no intenta registrar ni obtener credenciales', async t => {
  const { file } = fixture(t)
  await assert.rejects(registerStatus(file, ''), /M15_METADATA_CONNECTION_REQUIRED/)
})
test('un metadato bueno sin manifiesto real no llega a conectar a ninguna base', async t => {
  const { file } = fixture(t)
  await assert.rejects(registerStatus(file, 'not-a-connection'), /PATH_MISSING/)
})
test('el identificador debe ser el directorio de la ejecución real antes de conectar', async t => {
  const { file } = fixture(t, { id: 'm15_other' })
  await assert.rejects(registerStatus(file, 'not-a-connection'), /M15_MANIFEST_ID_REQUIRED/)
})
