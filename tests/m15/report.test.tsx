import React from 'react'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { m15PanelReport } from '../../lib/m15/report'
import { buildSafeReport } from '../../lib/m11/report-model'
import BackupSecurityView from '../../components/admin/m15/BackupSecurityView'
import type { BackupScreenModel, BackupStatus } from '../../lib/m15/model'

const checkedAt = '2026-12-28T06:45:00Z'
const base: BackupScreenModel = { state: 'empty', latest: null, localDrill: null, checkedAt }
const good: BackupStatus = { schema: 'io.m15.backup-status.v1', id: 'm15-production-fixture', sourceEnvironment: 'production', createdAt: '2026-12-28T06:40:00Z', completedAt: '2026-12-28T06:41:00Z', sizeBytes: 1000000, durationSeconds: 60, checksumVerified: true, restoreVerified: true, restoredAt: '2026-12-28T06:41:00Z', withinTenMinutes: true, releaseReady: true, filesCount: 7, tableCount: 3, sequenceCount: 2, largeObjectCount: 1, errorCode: null }
const permissions = { canRead: true, canExport: true, canReadPayroll: false }
const document = (model: BackupScreenModel) => ({ ...m15PanelReport(model, 'production')!, printedBy: 'Operador de prueba', generatedAt: checkedAt, audience: 'internal' as const })

test('Production muestra registro vacío honesto y no invita a generar otra copia del pase', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={base} environment="production" />)
  assert.match(html, /Producción · Solo lectura/)
  assert.match(html, /Todavía no hay una copia registrada/)
  assert.match(html, /Publicación no acreditada por este registro/)
  assert.match(html, /ni obliga a ejecutar otra/)
  assert.doesNotMatch(html, /Copia de producción comprobada|Copiar comando de copia|--apply|staging\.internetoperadores\.com/)
})
test('sólo comprobante Production fresco y probado se presenta como acreditado', () => {
  const html = renderToStaticMarkup(<BackupSecurityView model={{ ...base, state: 'available', latest: good }} environment="production" />)
  assert.match(html, /Copia de producción comprobada/)
  for (const change of [{ sourceEnvironment: 'staging' }, { checksumVerified: false }, { restoreVerified: false }, { createdAt: '2026-12-27T00:00:00Z' }, { releaseReady: false }]) {
    const blocked = renderToStaticMarkup(<BackupSecurityView model={{ ...base, state: 'available', latest: { ...good, ...change } as BackupStatus }} environment="production" />)
    assert.match(blocked, /Publicación no acreditada por este registro/)
    assert.doesNotMatch(blocked, /Copia de producción comprobada/)
  }
})
test('informe unavailable es null y bloquea fallback M11 del apartado incompleto', () => {
  assert.equal(m15PanelReport({ ...base, state: 'unavailable' }, 'production'), null)
  const source = readFileSync('components/admin/m15/BackupSecurityView.tsx', 'utf8')
  assert.match(source, /usePanelReport\(report\)/)
  assert.match(source, /m15PanelReport\(model, environment\)/)
})
test('informe vacío y bueno cumplen contrato M11 real, con metadatos primitivos', () => {
  for (const model of [base, { ...base, state: 'available' as const, latest: good }]) {
    const input = document(model)
    const result = buildSafeReport(input, permissions)
    assert.equal(result.kind, 'generic')
    assert.equal(result.audience, 'internal')
    assert.equal(result.tables[0].rows.length, model.latest ? 1 : 0)
    assert.ok(result.sections.every(s => s.text.every(t => typeof t === 'string')))
    assert.ok(result.tables.every(t => t.rows.every(r => Object.values(r).every(v => v === null || typeof v === 'string' || typeof v === 'number'))))
  }
})
test('informe no amplía lectura/exportación ni habilita versión para cliente', () => {
  for (const p of [{ ...permissions, canRead: false }, { ...permissions, canExport: false }]) assert.throws(() => buildSafeReport(document(base), p), /permisos de lectura y exportación/)
  assert.throws(() => buildSafeReport({ ...document(base), audience: 'client' }, permissions), /no permite una versión para cliente/)
})
test('whitelist informe ignora campos extra y ensayo local no se convierte en última copia real', () => {
  const extended = { ...good, sourceUrl: 'postgresql://invalid-secret-fixture', path: '/private/fake', token: 'never-export-fixture' } as BackupStatus
  const report = m15PanelReport({ ...base, state: 'available', latest: extended, localDrill: { ...good, sourceEnvironment: 'local' } }, 'production')!
  const serialized = JSON.stringify(report)
  assert.doesNotMatch(serialized, /invalid-secret-fixture|never-export-fixture|\/private\/fake/)
  assert.equal(report.tables[0].rows[0].reference, good.id)
  const localOnly = m15PanelReport({ ...base, state: 'available', localDrill: { ...good, sourceEnvironment: 'local' } }, 'production')!
  assert.deepEqual(localOnly.tables[0].rows, [])
})
test('DDL Production conserva cuerpo original, sólo destino y guarda propios', () => {
  const stage = readFileSync('docs/M15-registro-staging.sql', 'utf8')
  const prod = readFileSync('docs/M15-registro-production.sql', 'utf8')
  const body = (s: string) => s.slice(s.indexOf('CREATE TABLE'), s.indexOf('COMMIT;'))
  assert.equal(body(prod), body(stage))
  assert.match(prod, /current_database\(\) <> 'railway' OR current_user <> 'postgres'/)
  assert.doesNotMatch(prod, /\b(?:INSERT|UPDATE|DELETE|GRANT|REVOKE|DROP)\s/i)
})
