import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { area4RegisteredSurface, area4RegistrySurfaceMatches } from '../lib/area4/section-registry'
import { area4RequestCapabilities } from '../lib/area4/request-policy'

const page = '/admin/finanzas/facturas/entrada-auto'
const api = '/api/admin/finanzas/facturas/entrada-auto'
const source = (path: string) => readFileSync(path, 'utf8')

test('M9: tres altas aditivas exactas, sin baseline ni permisos fabricados', () => {
  const expected = [page, api, `${api}/exportar`].sort()
  assert.deepEqual(area4RegistrySurfaceMatches().filter(m => m.surface.path.includes('/facturas/entrada-auto')).map(m => m.surface.path).sort(), expected)
  for (const path of expected) {
    const match = area4RegisteredSurface(path, path.startsWith('/api/') ? 'api' : 'page')!
    assert.equal(match.section.areaCode, 'admin.finanzas.facturas')
    assert.equal(match.baseline, false)
    assert.equal(match.surface.baselineDescriptor, undefined)
    assert.equal(match.surface.availability?.stagingOnly, undefined, 'el registro no veta Production autorizada')
  }
})

test('M9: GET requiere V; leer requiere V/E; exportar requiere V/E/X', () => {
  assert.deepEqual(area4RequestCapabilities({ path: api, method: 'GET' }), ['lectura'])
  assert.deepEqual(area4RequestCapabilities({ path: api, method: 'POST', body: { accion: 'LEER' } }), ['lectura', 'escritura'])
  for (const accion of ['PREVIEW', 'DESCARGAR']) assert.deepEqual(area4RequestCapabilities({ path: `${api}/exportar`, method: 'POST', body: { accion } }), ['lectura', 'escritura', 'exportar'])
  assert.equal(area4RegisteredSurface(api, 'api')!.surface.request?.commandBodyLimit, 8192)
  assert.equal(area4RegisteredSurface(`${api}/exportar`, 'api')!.surface.request?.commandBodyLimit, 8192)
})

test('M9: DDL Production idéntico al Stage original desde CREATE, sólo dos tablas y dos índices', () => {
  const staging = source('prisma/manual/20261225_m9_facturas_entrada_staging.sql')
  const production = source('prisma/manual/20261228_m9_facturas_entrada_production.sql')
  assert.equal(production.slice(production.indexOf('CREATE TABLE')), staging.slice(staging.indexOf('CREATE TABLE')))
  assert.equal((production.match(/CREATE TABLE IF NOT EXISTS/g) || []).length, 2)
  assert.equal((production.match(/CREATE INDEX IF NOT EXISTS/g) || []).length, 2)
  assert.match(production, /current_database\(\) <> 'railway' OR current_user <> 'postgres'/)
  assert.doesNotMatch(production, /\b(?:GRANT|ALTER|DROP|INSERT|UPDATE|DELETE|TRIGGER|EXTENSION)\b/)
})

test('M9: página, handlers y snapshots usan runtime propio; sin dependencia del prototipo Stage', () => {
  for (const path of ['app/admin/finanzas/facturas/entrada-auto/page.tsx', 'lib/finanzas/m9-http.ts', 'lib/finanzas/m9-db.ts']) {
    assert.match(source(path), /assertM9Runtime/)
    assert.doesNotMatch(source(path), /assertPrototypeStaging|prototype-staging/)
  }
  assert.match(source('lib/finanzas/m9-db.ts'), /assertM9Runtime\(tx, capability === 'escritura' \|\| capability === 'exportar'\)/)
  assert.match(source('lib/finanzas/m9-db.ts'), /assertFinanceRuntimeReady\(tx\)/)
  assert.match(source('lib/finanzas/m9-db.ts'), /verificarPermisoServer\(actorId, 'admin\.finanzas\.facturas', actor\.rol, tx\)/)
})

test('M9: la excepción de proxy sigue siendo sólo Stage y no abre el bloqueo RO global', () => {
  const proxy = source('proxy.js')
  const start = proxy.indexOf("if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1'")
  const end = proxy.indexOf('// Rutas internas de alto riesgo', start)
  assert.ok(start > 0 && end > start)
  const readOnlyBlock = proxy.slice(start, end)
  assert.doesNotMatch(readOnlyBlock, /m9|entrada-auto/i)
  assert.match(readOnlyBlock, /path === '\/api\/admin\/permisos'/)
  const stage = source('lib/finanzas/m9-stage-boundary.ts')
  assert.match(stage, /env\.VERCEL_ENV !== 'preview'/)
  assert.match(stage, /env\.VERCEL_GIT_COMMIT_REF !== 'staging'/)
})

test('M9: inhibición exacta de la rama propia sin habilitar despliegues globales', () => {
  const vercel = JSON.parse(source('vercel.json'))
  assert.equal(vercel.git.deploymentEnabled['feat/m9-production-functional-20261228'], false)
  assert.ok(Object.values(vercel.git.deploymentEnabled).every(value => value === false))
})
