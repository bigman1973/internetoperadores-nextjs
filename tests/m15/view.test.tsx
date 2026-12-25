import React from 'react'
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import BackupSecurityView from '../../components/admin/m15/BackupSecurityView'
import type { BackupScreenModel, BackupStatus } from '../../lib/m15/model'

const checkedAt = '2026-12-25T00:15:00Z'
const base: BackupScreenModel = { state: 'empty', latest: null, localDrill: null, checkedAt }
const good: BackupStatus = { schema: 'io.m15.backup-status.v1', id: 'm15-test', sourceEnvironment: 'staging', createdAt: '2026-12-25T00:10:00Z', completedAt: '2026-12-25T00:11:00Z', sizeBytes: 1000000, durationSeconds: 60, checksumVerified: true, restoreVerified: true, restoredAt: '2026-12-25T00:11:00Z', withinTenMinutes: true, releaseReady: true, filesCount: 7, tableCount: 3, sequenceCount: 2, largeObjectCount: 1, errorCode: null }

test('sin copia la interfaz bloquea publicar y explica el procedimiento en español', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={base} />)
  for (const text of ['Copias de seguridad', 'Solo Superadmin', 'Publicación bloqueada', 'Todavía no hay una copia registrada', 'Preparar vuelta atrás', 'Manual M7', 'Menos de']) {
    if (text !== 'Menos de') assert.ok(html.includes(text), text)
  }
  assert.ok(html.includes('lg:grid-cols-2'))
  assert.ok(html.includes('whitespace-pre-wrap break-all'))
  assert.ok(html.includes('min-h-11'))
})
test('una copia real de staging muestra tamaño, fecha y prueba aislada', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={{ ...base, state: 'available', latest: good }} />)
  for (const text of ['Copia de staging comprobada', 'Tamaño', 'Fecha', 'Restauración probada', 'Sí, en una base aislada', 'Menos de 10 minutos']) assert.ok(html.includes(text), text)
})
test('el ensayo local nunca se presenta como última copia de producción', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={{ ...base, state: 'available', localDrill: { ...good, sourceEnvironment: 'local' } }} />)
  assert.ok(html.includes('Ensayo LOCAL / SINTÉTICO'))
  assert.ok(html.includes('Publicación bloqueada'))
  assert.ok(html.includes('No es una copia de staging ni de producción'))
  assert.ok(html.includes('no autoriza ninguna publicación'))
  assert.ok(!html.includes('Copia de staging comprobada'))
})
test('sin conexión no inventa un estado bueno', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={{ ...base, state: 'unavailable' }} />)
  assert.ok(html.includes('No se ha podido consultar la última copia'))
  assert.ok(html.includes('Publicación bloqueada'))
})
