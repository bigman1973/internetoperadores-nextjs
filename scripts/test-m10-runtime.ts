import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { isM10StageConfigured, assertM10StageConfiguration, assertM10CronConfiguration, m10CanReview, M10Error, m10Failure } from '../lib/m10/runtime'
import { m10StageRequestAllowed } from '../lib/m10/boundary'
import { area4RegisteredSurface, AREA4_BASELINE_DESCRIPTORS_SHA256 } from '../lib/area4/section-registry'
import { area4RequestCapabilities } from '../lib/area4/request-policy'

const env = { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@localhost:5432/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' }
const previewEnv = { ...env, VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225', FINANCE_DEPLOYMENT_READ_ONLY: '1', RENTABILIDAD_STAGING_ONLY: '1' }
const root = 'https://staging.internetoperadores.com'
const req = (path = '/api/admin/finanzas/cierre-mes', method = 'POST', headers: Record<string,string> = {}) => ({ method, url: root + path, headers: new Headers({ origin: root, 'content-type': 'application/json', ...headers }) })

test('M10 conserva staging/local aislado; jamás production/DB fallback/otra rama', () => {
  assert.equal(isM10StageConfigured(env), true)
  for (const patch of [
    { VERCEL_GIT_COMMIT_REF: undefined, VERCEL_ENV: undefined },
    { VERCEL_GIT_COMMIT_REF: '', VERCEL_ENV: 'development' },
    { FINANCE_DEPLOYMENT_READ_ONLY: '1', RENTABILIDAD_STAGING_ONLY: '0' },
  ]) assert.equal(isM10StageConfigured({ ...env, ...patch }), true)
  for (const patch of [
    { DATABASE_URL: '' }, { DATABASE_URL: 'postgresql://postgres:x@yamanote.proxy.rlwy.net:34880/railway' },
    { DATABASE_URL: 'postgresql://postgres:x@localhost/io_staging_finanzas' },
    { FINANCE_STAGING_SANDBOX: '0' }, { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' },
    { VERCEL_GIT_COMMIT_REF: 'feature/m10' }, { IO_PRODUCTION_READ_ONLY: '1' },
  ]) {
    assert.equal(isM10StageConfigured({ ...env, ...patch }), false)
    assert.throws(() => assertM10StageConfiguration({ ...env, ...patch }), (e: unknown) => e instanceof M10Error && e.status === 404)
  }
})

test('Preview propio solo admite lectura con rama exacta, readonly y RENTABILIDAD_STAGING_ONLY; ningún override', () => {
  assert.equal(isM10StageConfigured(previewEnv), true)
  assert.doesNotThrow(() => assertM10StageConfiguration(previewEnv))
  for (const patch of [
    { FINANCE_DEPLOYMENT_READ_ONLY: '0' }, { FINANCE_DEPLOYMENT_READ_ONLY: undefined },
    { RENTABILIDAD_STAGING_ONLY: '0' }, { RENTABILIDAD_STAGING_ONLY: undefined }, { RENTABILIDAD_STAGING_ONLY: 'true' },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_GIT_COMMIT_REF: 'feat/m10-cierre-catalogo-20261225-extra' },
    { VERCEL_GIT_COMMIT_REF: 'feature/m10', M10_DEPLOYMENT_TARGET: 'staging', M10_BRANCH_OVERRIDE: 'staging' },
    { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: undefined },
    { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@localhost/railway' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@localhost/io_staging_finanzas' },
    { DATABASE_URL: 'https://io_staging_finanzas:synthetic@localhost/io_staging_finanzas' },
  ]) {
    assert.equal(isM10StageConfigured({ ...previewEnv, ...patch }), false)
    assert.throws(() => assertM10StageConfiguration({ ...previewEnv, ...patch }), (e: unknown) => e instanceof M10Error && e.code === 'M10_STAGING_REQUIRED' && e.status === 404)
  }
})

test('cron exige rama staging explícita incluso para GET status con secreto heredado; no concede ejecución', () => {
  assert.doesNotThrow(() => assertM10CronConfiguration(env))
  assert.doesNotThrow(() => assertM10CronConfiguration({ ...env, FINANCE_DEPLOYMENT_READ_ONLY: '0' }))
  for (const blocked of [
    previewEnv, { ...previewEnv, CRON_SECRET: 'synthetic-inherited-secret', RENTABILIDAD_SYSTEM_ACTOR_ID: '3' },
    { ...env, VERCEL_GIT_COMMIT_REF: undefined }, { ...env, VERCEL_GIT_COMMIT_REF: '' },
    { ...previewEnv, VERCEL_GIT_COMMIT_REF: 'main' }, { ...env, VERCEL_ENV: 'production' },
    { ...env, VERCEL_ENV: 'development' }, { ...env, VERCEL_ENV: undefined },
    { ...env, FINANCE_DEPLOYMENT_READ_ONLY: '1' },
    { ...env, DATABASE_URL: 'postgresql://postgres:synthetic@localhost/railway' },
    { ...env, FINANCE_STAGING_SANDBOX: '0' }, { ...env, IO_PRODUCTION_READ_ONLY: '1' },
  ]) assert.throws(() => assertM10CronConfiguration(blocked), (e: unknown) => e instanceof M10Error && e.code === 'M10_STAGING_REQUIRED' && e.status === 404)
})

test('Marcar revisado exige Víctor3 propietario real activo, nunca otro superadmin o Actuar como', () => {
  const victor = { id: 3, activo: true, rol: 'SUPER_ADMIN' }
  assert.equal(m10CanReview(victor, 3), true)
  for (const [principal, owner, acting] of [
    [{ ...victor, id: 4 }, 4, false], [victor, 4, false], [victor, null, false],
    [{ ...victor, activo: false }, 3, false], [{ ...victor, rol: 'GERENTE' }, 3, false], [victor, 3, true],
  ] as const) assert.equal(m10CanReview(principal, owner, acting), false)
})

test('el middleware solo abre dos rutas locales exactas y conserva readonly/origen/no actuación', () => {
  assert.equal(m10StageRequestAllowed(req(), env), true)
  assert.equal(m10StageRequestAllowed(req('/api/cron/cierre-mes', 'GET'), env), true)
  assert.equal(m10StageRequestAllowed(req('/api/cron/cierre-mes', 'POST'), env), true)
  for (const request of [
    req('/api/cron/cierre-mes', 'DELETE'), req('/api/cron/cierre-mes?mes=2026-11', 'GET'),
    req('/api/cron/cierre-mes/extra', 'GET'), req('/api/cron/rentabilidad-daily', 'GET'),
    req('/api/admin/finanzas/cierre-mes', 'DELETE'), req('/api/admin/finanzas/cierre-mes/extra'),
    req(undefined, undefined, { origin: 'https://evil.invalid' }), req(undefined, undefined, { 'content-type': 'text/plain' }),
    req(undefined, undefined, { 'x-io-acting-session': 'fake' }), req(undefined, undefined, { 'x-io-impersonation-context': 'fake' }),
    req(undefined, undefined, { 'next-action': 'fake' }), { ...req(), url: 'https://www.internetoperadores.com/api/admin/finanzas/cierre-mes' },
  ]) assert.equal(m10StageRequestAllowed(request, env), false)
  for (const patch of [{ FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }]) {
    assert.equal(m10StageRequestAllowed(req(), { ...env, ...patch }), false)
  }
  for (const request of [req(), req('/api/cron/cierre-mes', 'GET'), req('/api/cron/cierre-mes', 'POST')]) {
    assert.equal(m10StageRequestAllowed(request, previewEnv), false)
  }
})

test('superficies nuevas sin baseline ni concesiones; exportación exige V y X', () => {
  for (const path of ['/api/admin/finanzas/cierre-mes', '/api/admin/finanzas/cierre-mes/pdf', '/api/admin/tarifas/catalogo', '/api/admin/tarifas/catalogo/excel']) {
    const match = area4RegisteredSurface(path, 'api')
    assert.ok(match, path)
    assert.equal(match.baseline, false)
    assert.equal(match.surface.availability?.stagingOnly, true)
  }
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/cierre-mes/pdf', method: 'GET' }), ['lectura', 'exportar'])
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/tarifas/catalogo/excel', method: 'GET' }), ['lectura', 'exportar'])
  assert.equal(AREA4_BASELINE_DESCRIPTORS_SHA256, '46f6730c0eb75836ee9fbf311d6ebb38b1b5e70babedc56591f6d6c97854a92f')
})

test('lectores M10 son READ ONLY y no importan conexión antes del gate; fallos no filtran datos', async () => {
  const source = readFileSync('lib/m10/runtime.ts', 'utf8')
  const reader = source.slice(source.indexOf('export async function m10Read'), source.indexOf('export function m10CanReview'))
  assert.ok(reader.indexOf('assertM10StageConfiguration()') < reader.indexOf("import('@/lib/prisma')"))
  assert.ok(reader.indexOf('SET TRANSACTION READ ONLY') < reader.indexOf('assertM10StageIdentity(tx)'))
  assert.ok(reader.includes("isolationLevel: 'RepeatableRead'"))
  const response = m10Failure(new Error('password=do-not-expose privatePayroll'))
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(JSON.stringify(await response.json()).includes('privatePayroll'), false)
})
