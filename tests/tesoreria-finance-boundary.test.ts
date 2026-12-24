import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const root = process.cwd()
const proxy = readFileSync(join(root, 'proxy.js'), 'utf8')
const start = proxy.indexOf('function financeAreas(pathname) {')
const end = proxy.indexOf('\n/**', start)
assert.ok(start >= 0 && end > start)
const native = proxy.slice(start, end)
const financeAreas = runInNewContext(`${native}\nfinanceAreas`) as (path: string) => string[]
const literal = "    tesoreria: pathname === '/api/admin/finanzas/tesoreria' ? ['admin.finanzas.tesoreria'] : [],\n"

test('M4: el resolvedor financiero real reconoce únicamente la API exacta de Tesorería', () => {
  assert.deepEqual(Array.from(financeAreas('/api/admin/finanzas/tesoreria')), ['admin.finanzas.tesoreria'])
  for (const path of [
    '/api/admin/finanzas/tesoreria/', '/api/admin/finanzas/tesoreria/extra',
    '/api/admin/finanzas/tesoreria2', '/api/admin/finanzas/tesoreria-otra',
    '/api/admin/finanzas/Tesoreria', '/api/admin/finanzas/TESORERIA',
    '/api/admin/tesoreria', '/api/admin/finanzas/no-registrada',
  ]) assert.deepEqual(Array.from(financeAreas(path)), [], path)
})

test('M4: retirar solo el literal restaura cada byte del proxy M6 ya publicado; no cambia guardas ni permisos', () => {
  assert.equal(proxy.split(literal).length, 2)
  const base = execFileSync('git', ['show', 'a9712542e7485d237064ac1f9899be2d9aa5b9b8:proxy.js'], { cwd: root, encoding: 'utf8' })
  assert.equal(proxy.replace(literal, ''), base)
  const priorStart = base.indexOf('function financeAreas(pathname) {')
  const priorEnd = base.indexOf('\n/**', priorStart)
  const prior = runInNewContext(`${base.slice(priorStart, priorEnd)}\nfinanceAreas`) as (path: string) => string[]
  for (const path of [
    '/api/admin/finanzas/dashboard', '/api/admin/finanzas/cobros-pendientes',
    '/api/admin/finanzas/conciliar', '/api/admin/finanzas/confirming-draxton',
    '/api/admin/finanzas/remesas/b6', '/api/admin/finanzas/cuentas',
    '/api/admin/finanzas/facturas', '/api/admin/finanzas/movimientos',
    '/api/admin/finanzas/tickets', '/api/admin/finanzas/impuestos',
    '/api/admin/finanzas/clientes/ggcc-draxton', '/api/admin/finanzas/renovaciones',
  ]) assert.deepEqual(Array.from(financeAreas(path)), Array.from(prior(path)), path)
})
