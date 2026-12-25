import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import { analizarCuadreDia } from '../lib/finanzas/conciliar-cuadre-dia'

const PATH = 'lib/finanzas/conciliar-cuadre.ts'
const before = execFileSync('git', ['show', `ba477695cfab985a9e171e57f59e4dd031f99cca:${PATH}`], { encoding: 'utf8' })
const after = readFileSync(PATH, 'utf8')
const date = (day: string) => new Date(`${day}T00:00:00Z`)
const accounts = [
  { id: 'a', banco: 'Banco A', alias: 'Principal', iban: 'ES00 0000 1234', activa: true, fechaCorteExtracto: date('2026-12-01') },
  { id: 'b', banco: 'Banco B', alias: null, iban: null, activa: false, fechaCorteExtracto: null },
  { id: 'c', banco: 'Banco C', alias: null, iban: 'ES0012345678', activa: true, fechaCorteExtracto: null },
]
const movements = [
  { cuentaId: 'a', fechaOperacion: date('2026-01-01'), importe: 100, saldo: 100 },
  { cuentaId: 'a', fechaOperacion: date('2026-01-02'), importe: -30, saldo: 70 },
  { cuentaId: 'a', fechaOperacion: date('2026-01-03'), importe: 10, saldo: 80 },
  { cuentaId: 'c', fechaOperacion: date('2026-02-01'), importe: 100, saldo: 100 },
  { cuentaId: 'c', fechaOperacion: date('2026-02-02'), importe: -20, saldo: 40 },
]
const marked = [{ cuentaId: 'a' }, { cuentaId: 'a' }, { cuentaId: 'c' }]
const canonical = (value: unknown) => JSON.parse(JSON.stringify(value))
function compile(source: string, db: unknown, evidence: Record<string, unknown>) {
  const module = { exports: {} as Record<string, any> }
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(js, {
    module, exports: module.exports, Date, Map, Set, Number, console, Promise,
    require(name: string) {
      if (name === '@prisma/client') return { Prisma }
      if (name === '@/lib/prisma') return { prisma: db }
      if (name === '@/lib/finanzas/conciliar-cuadre-dia') return { analizarCuadreDia }
      if (name === './bank-cutoffs-no-movements') return evidence
      throw new Error(`Módulo inesperado: ${name}`)
    },
  })
  return module.exports
}
function harness(source: string, options: { empty?: boolean; enabled?: boolean; fail?: boolean } = {}) {
  const calls: unknown[] = []
  const db = {
    cuentaBancaria: { findMany: async (query: any) => { calls.push(['cuentas', query]); return options.empty ? [] : accounts.filter(a => !query.where || query.where.id.in.includes(a.id)) } },
    movimientoBancario: { findMany: async (query: any) => {
      calls.push(['movimientos', query])
      if (options.fail) throw new Error('LECTURA_NO_DISPONIBLE')
      return (query.where.duplicadoDeId === null ? movements : marked).filter(m => query.where.cuentaId.in.includes(m.cuentaId))
    } },
    $queryRaw: async (query: Prisma.Sql) => { calls.push(['manuales', query.text, query.values]); return [] },
  }
  const evidence = {
    noMovementsStagingReadable: () => options.enabled === true,
    noMovementsOrdinaryRequest: async () => { calls.push(['identidad']); return true },
    readNoMovementsSources: async (_db: unknown, ids: string[]) => { calls.push(['fuentes', ids]); return new Map() },
    noMovementsEvidence: () => ({ fechaComprobadaSinMovimientos: null, comprobacionSinMovimientosObsoleta: false }),
  }
  return { api: compile(source, db, evidence), calls }
}
for (const enabled of [false, true]) {
  test(`misma respuesta, filtros y llamadas antes/después; evidencia ${enabled}`, async () => {
    const base = harness(before, { enabled }), candidate = harness(after, { enabled })
    assert.deepEqual(canonical(await candidate.api.readCuentasCuadre()), canonical(await base.api.readCuentasCuadre()))
    assert.deepEqual(canonical(candidate.calls), canonical(base.calls))
  })
}
test('cuentas vacías no solicitan movimientos, fuentes ni identidad', async () => {
  const h = harness(after, { empty: true, enabled: true })
  assert.deepEqual(canonical(await h.api.readCuentasCuadre()), [])
  assert.equal(h.calls.length, 1)
})
test('onlyIds mantiene el ámbito y los huecos/duplicados no cambian', async () => {
  const base = harness(before), candidate = harness(after)
  const output = await candidate.api.readCuentasCuadre(['a', 'c'])
  assert.deepEqual(canonical(output), canonical(await base.api.readCuentasCuadre(['a', 'c'])))
  assert.deepEqual(output.map((a: any) => a.id), ['a', 'c'])
  assert.equal(output[0].duplicadosMarcados, 2)
  assert.equal(output[1].cuadra, false)
})
test('dos lecturas independientes se inician sin esperar a la primera', async () => {
  let calls = 0
  let resolveFirst!: (rows: unknown[]) => void
  let resolveSecond!: (rows: unknown[]) => void
  const db = {
    cuentaBancaria: { findMany: async () => accounts },
    movimientoBancario: { findMany: (query: any) => {
      calls++
      return new Promise(resolve => { if (query.where.duplicadoDeId === null) resolveFirst = resolve; else resolveSecond = resolve })
    } },
  }
  const api = compile(after, db, { noMovementsStagingReadable: () => false })
  const promise = api.readCuentasCuadre()
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.equal(calls, 2)
  resolveSecond(marked)
  resolveFirst(movements)
  const output = await promise
  assert.equal(output.length, 3)
})
test('una lectura fallida rechaza, no devuelve ceros ni resultado parcial', async () => {
  await assert.rejects(harness(after, { fail: true }).api.readCuentasCuadre(), /LECTURA_NO_DISPONIBLE/)
})
test('resto de exports y lógica de negocio siguen byte a byte', () => {
  const tail = (s: string) => s.slice(s.indexOf('  const marcadosPorCuenta ='))
  assert.equal(tail(after), tail(before))
  const head = (s: string) => s.slice(0, s.indexOf('  const movimientos =')).replace(/\r/g, '')
  assert.equal(after.slice(0, after.indexOf('  // Lecturas independientes')).replace(/\r/g, ''), head(before))
})
