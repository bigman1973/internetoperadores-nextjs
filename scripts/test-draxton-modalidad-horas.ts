import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import net from 'node:net'
import tls from 'node:tls'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as privacy from '../lib/draxton-actualizaciones-privacy'

/** Synthetic fixtures only: no .env, database, browser, session provider or durable writes. */
const ROOT = resolve(__dirname, '..')
const CHILD = '--synthetic-modalidad-horas'
const API = '/api/admin/clientes/ggcc/draxton'
const fixedNow = new Date('2026-06-15T12:00:00Z')
class ResponseDouble extends Response {
  static json(value: unknown, init: ResponseInit = {}) {
    return new ResponseDouble(JSON.stringify(value), { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } })
  }
}

async function run() {
  assert.equal(process.env.DATABASE_URL, undefined)
  let networkAttempts = 0
  const noNetwork = () => { networkAttempts++; throw new Error('Synthetic test forbids network') }
  globalThis.fetch = noNetwork as any
  net.connect = noNetwork as any; net.createConnection = noNetwork as any; tls.connect = noNetwork as any
  const NativeDate = Date
  class FixedDate extends NativeDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(fixedNow.getTime())
      else if (args.length === 1) super(args[0])
      else super(args[0], args[1], args[2] ?? 1, args[3] ?? 0, args[4] ?? 0, args[5] ?? 0, args[6] ?? 0)
    }
    static now() { return fixedNow.getTime() }
  }
  globalThis.Date = FixedDate as DateConstructor
  const assignment = (id: string, contratoId: string, nombre: string, porcentaje = 50, nivel = 2, fechaInicio: Date | null = null) => ({
    id, contratoDraxtonId: contratoId, empleadoId: `emp-${id}`, porcentajeDedicacion: porcentaje,
    nivelTecnico: nivel, fechaInicio, fechaFin: null, activo: true, rol: 'Soporte', funciones: null, notas: null, tareas: [],
    empleado: { id: `emp-${id}`, nombreCompleto: nombre, categoria: 'Técnico', departamento: 'IT', estado: 'Activo', fechaBaja: null, costeHoraActual: 20,
      nominas: [{ mes: 5, anio: 2026, costeTotalEmpresa: 3000, devengadoTotal: 2000, gastosDesplazamiento: 200 }] },
  })
  const contract = (id: string, modalidad: string | null, horas: number | null, estado = 'Activo') => ({
    id, titulo: `Contrato ${id}`, codigoContrato: `TEST-${id}`, tipo: 'Mantenimiento', modalidadContrato: modalidad,
    horasContratadas: horas, nivelContratado: 1, importeMensual: 1000, precioHoraContrato: 10,
    estado, fechaInicio: null, fechaFin: new Date('2026-12-31T00:00:00Z'), contratosProveedor: [], clienteFacturacion: null, personalAsignado: [] as any[],
  })
  const recurso = contract('recurso-residual', 'recurso', 9999)
  recurso.importeMensual = 7777
  recurso.personalAsignado = [assignment('jesus', recurso.id, 'Jesús sintético'), assignment('alejandro', recurso.id, 'Alejandro sintético')]
  const horas = contract('horas-activo', 'horas', 100)
  horas.personalAsignado = [assignment('horas-completo', horas.id, 'Horario completo', 50), assignment('horas-parcial', horas.id, 'Horario parcial', 25, 3, new Date('2026-01-16T00:00:00Z'))]
  const inactivo = contract('horas-inactivo', 'horas', 25, 'Inactivo')
  inactivo.personalAsignado = [assignment('inactivo-historico', inactivo.id, 'Histórico horario', 100, 1)]
  const sinHoras = contract('horas-cero', 'horas', 0)
  const sinModalidad = contract('sin-modalidad', null, 8888)
  const contracts = [recurso, horas, inactivo, sinHoras, sinModalidad]
  const staff = contracts.flatMap(c => c.personalAsignado.map(a => ({ ...a, contratoDraxton: c })))
  const execution = { id: 'ejecucion-sintetica', fecha: new Date('2026-02-01T00:00:00Z'), horasDedicadas: 10, totalImputado: 0, pendienteImputar: 10, costeTotal: 100, nivelTecnico: 2, tipo: 'remoto', descripcion: 'Actualización sintética', imputaciones: [], planificacion: null }
  const rate = { id: 'tarifa', factorConversion: 4, fechaHasta: null, costeHora: 10 }
  const queries: { operation: string; args: any }[] = []
  const writes: { operation: string; args: any }[] = []
  let selectedContracts = contracts
  let manualKpi: any = null
  let uiAssignments: any[] = []
  let stateIndex = 0
  let calculatedHours = 0
  let groups = 0
  const reset = () => { queries.length = 0; writes.length = 0; selectedContracts = contracts; manualKpi = null; calculatedHours = 0 }
  async function check(name: string, fn: () => unknown | Promise<unknown>) {
    reset(); await fn(); groups++; console.log(`PASS ${name}`)
  }
  function matches(row: any, where: any = {}): boolean {
    return Object.entries(where).every(([key, value]: [string, any]) => {
      if (value && typeof value === 'object' && !(value instanceof NativeDate)) {
        if ('in' in value) return value.in.includes(row[key])
        if ('not' in value) return row[key] !== value.not
        if ('gt' in value) return row[key] != null && row[key] > value.gt
        return matches(row[key], value)
      }
      return row[key] === value
    })
  }
  function project(row: any, select: any): any {
    if (!select) return structuredClone(row)
    return Object.fromEntries(Object.entries(select).map(([key, choice]: [string, any]) => {
      if (choice === true) return [key, structuredClone(row[key])]
      const value = row[key]
      return [key, Array.isArray(value) ? value.filter(v => matches(v, choice.where)).map(v => project(v, choice.select)) : project(value, choice.select)]
    }))
  }
  const recordRead = (operation: string, result: any) => async (args: any = {}) => { queries.push({ operation, args: structuredClone(args) }); return structuredClone(result) }
  const recordWrite = (operation: string) => async (args: any) => { writes.push({ operation, args: structuredClone(args) }); return { id: operation, ...args.data } }
  const prismaDouble = {
    contratoDraxton: {
      findMany: async (args: any = {}) => { queries.push({ operation: 'contrato.findMany', args: structuredClone(args) }); return selectedContracts.filter(c => matches(c, args.where)).map(c => project(c, args.select)) },
      findUnique: async (args: any) => { queries.push({ operation: 'contrato.findUnique', args: structuredClone(args) }); const c = selectedContracts.find(c => matches(c, args.where)); return c ? project(c, args.select) : null },
    },
    personalContratoDraxton: { findMany: async (args: any = {}) => {
      queries.push({ operation: 'personal.findMany', args: structuredClone(args) })
      const rows = staff.filter(a => selectedContracts.some(c => c.id === a.contratoDraxtonId) && matches(a, args.where))
      if (args.select) return rows.map(a => project(a, args.select))
      return rows.map(a => ({ ...structuredClone(a), contratoDraxton: project(a.contratoDraxton, args.include?.contratoDraxton?.select) }))
    } },
    actualizacionPlanificada: { findMany: recordRead('plan.findMany', []) },
    actualizacionEjecucion: { findMany: recordRead('ejecucion.findMany', [execution]), findUnique: recordRead('ejecucion.findUnique', execution), update: recordWrite('ejecucion.update') },
    actualizacionImputacion: { findMany: recordRead('imputacion.findMany', []), create: recordWrite('imputacion.create') },
    actualizacionTarifaConversion: { findMany: recordRead('tarifa.findMany', [rate]), findFirst: recordRead('tarifa.findFirst', rate) },
    informeMensualDraxton: { findUnique: recordRead('informe.findUnique', null) },
    kpiMensualDraxton: { findFirst: async () => structuredClone(manualKpi) },
    proyectoContratoDraxton: { findMany: recordRead('proyecto.findMany', []) },
    ticketDraxton: { count: recordRead('ticket.count', 0), groupBy: recordRead('ticket.groupBy', []), findMany: recordRead('ticket.findMany', []) },
    $queryRawUnsafe: recordRead('raw.synthetic', []),
  }
  function load(relative: string, instrumentUi = false) {
    const filename = resolve(ROOT, relative)
    let source = readFileSync(filename, 'utf8')
    if (instrumentUi) {
      const original = 'const multiplicador = nivel || 1'
      assert.ok(source.includes(original))
      source = source.replace(original, `require('synthetic:hours-calculated')(); ${original}`)
    }
    const compiled = ts.transpileModule(source, { fileName: filename, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } })
    assert.deepEqual(compiled.diagnostics, [])
    const mod = new Module(filename, module)
    mod.require = (id: string) => {
      if (id === 'next/server') return { NextResponse: ResponseDouble }
      if (id === '@/lib/prisma') return { prisma: prismaDouble }
      if (id === 'next-auth') return { getServerSession: async () => ({ user: { id: 'synthetic' } }) }
      if (id === '@/lib/auth') return { authOptions: {} }
      if (id === '@/lib/area4/live-admin') return { requireArea4Capability: async () => ({ principal: { id: 7, activo: true, rol: 'SUPER_ADMIN' }, session: {} }) }
      if (id === '@/lib/area4/section-registry') return { area4RegisteredSurface: () => ({ section: { key: 'draxton-actualizaciones', areaCode: 'synthetic' }, surface: { actions: ['V', 'E', 'X'] } }) }
      if (id === '@/lib/draxton-actualizaciones-privacy') return privacy
      if (id === 'react') return { useState: () => [stateIndex++ === 0 ? uiAssignments : false, () => undefined], useEffect: () => undefined }
      if (id === 'react/jsx-runtime') return require('react/jsx-runtime')
      if (id === '@heroicons/react/24/outline') return { UserGroupIcon: () => null }
      if (id === 'synthetic:hours-calculated') return () => { calculatedHours++ }
      throw new Error(`Unreviewed import forbidden: ${id}`)
    }
    ;(mod as any)._compile(compiled.outputText, filename)
    return (mod as any).exports
  }
  const routePath = (suffix: string) => `app/api/admin/clientes/ggcc/draxton/${suffix}/route.ts`
  const balance = load(routePath('seguimiento/balance-mensual'))
  const actualizaciones = load(routePath('actualizaciones'))
  const actualizacionesReport = load(routePath('actualizaciones/informe'))
  const services = load(routePath('informes/generar'))
  const pdf = load(routePath('contratos/informe-pdf'))
  const contractReport = load(routePath('contratos/informe-contrato'))
  const personal = load(routePath('personal-contrato'))
  const ui = load('app/admin/clientes/ggcc/draxton/personal/page.tsx', true)
  const request = (suffix: string, body: any = {}) => ({ url: `https://synthetic.invalid${API}/${suffix}`, nextUrl: new URL(`https://synthetic.invalid${API}/${suffix}`), headers: new Headers(), json: async () => structuredClone(body) })
  async function getJson(route: any, suffix: string) { const res = await route.GET(request(suffix)); assert.equal(res.status, 200); return res.json() }
  async function getHtml(route: any, suffix: string) { const res = await route.GET(request(suffix)); assert.equal(res.status, 200); return res.text() }
  const round1 = (n: number) => Math.round(n * 10) / 10
  function workingDays(month: number, start = 1, end = new Date(2026, month, 0).getDate()) {
    let days = 0
    for (let day = start; day <= end; day++) { const weekday = new Date(2026, month - 1, day).getDay(); if (weekday !== 0 && weekday !== 6) days++ }
    return days
  }
  const expectedMonth = (month: number) => 128.67 * 0.5 * 2 + 128.67 * 0.25 * 3 * (month === 1 ? workingDays(1, 16) / workingDays(1) : 1)
  const expectedSaldo = (months: number) => Array.from({ length: months }, (_, i) => expectedMonth(i + 1) - 100).reduce((a, b) => a + b, 0)

  await check('balance normal and explicit ID exclude recurso with residual hours; inactive hourly historical contract remains', async () => {
    const normal = await getJson(balance, 'seguimiento/balance-mensual?anio=2026')
    assert.ok(normal.some((r: any) => r.contrato.id === horas.id))
    assert.ok(!normal.some((r: any) => r.contrato.id === recurso.id || r.contrato.id === sinModalidad.id || r.contrato.id === inactivo.id))
    for (const id of [recurso.id, sinModalidad.id, 'missing']) assert.deepEqual(await getJson(balance, `seguimiento/balance-mensual?anio=2026&contratoId=${id}`), [])
    const historic = await getJson(balance, `seguimiento/balance-mensual?anio=2026&contratoId=${inactivo.id}`)
    assert.equal(historic.length, 1); assert.equal(historic[0].contrato.id, inactivo.id)
    assert.equal(historic[0].meses[0].horasEquivalentes, 128.7)
    assert.equal(historic[0].saldoFinal, round1((128.67 - 25) * 6))
    const fallbackQueries = queries.filter(q => q.operation === 'contrato.findUnique')
    assert.ok(fallbackQueries.length > 0)
    for (const q of fallbackQueries) assert.equal(q.args.where.modalidadContrato, 'horas')
    assert.equal(writes.length, 0)
  })
  await check('hourly base, N2/N3 ratios, working-day prorating, balance sign and forecast stay unchanged', async () => {
    const [result] = await getJson(balance, `seguimiento/balance-mensual?anio=2026&contratoId=${horas.id}`)
    assert.equal(result.meses.length, 6); assert.equal(result.prevision.length, 6)
    assert.equal(result.meses[0].horasEquivalentes, round1(expectedMonth(1)))
    assert.equal(result.meses[0].horasCubiertas, round1(128.67 * 0.5 + 128.67 * 0.25 * workingDays(1, 16) / workingDays(1)))
    assert.equal(result.meses[0].saldoMes, round1(expectedMonth(1) - 100))
    assert.equal(result.meses[0].detalle[1].diasActivos, workingDays(1, 16))
    assert.equal(result.saldoFinal, round1(expectedSaldo(6)))
    assert.equal(result.saldoPrevistoFinContrato, round1(expectedSaldo(12)))
    assert.equal(result.prevision[0].horasEquivalentes, round1(expectedMonth(7)))
  })
  await check('Actualizaciones lists/suggestions and both report variants use only hourly capacity with original formulas', async () => {
    const result = await getJson(actualizaciones, 'actualizaciones?anio=2026')
    assert.deepEqual(result.contratos.map((c: any) => c.id), [horas.id])
    assert.equal(result.contratoSugerido.id, horas.id)
    assert.equal(result.contratos[0].saldoContrato, round1(expectedSaldo(6)))
    assert.equal(result.contratos[0].previsionFinAnio, round1(expectedSaldo(12)))
    assert.equal(result.kpis.totalHorasContrato, 40)
    for (const tipo of ['interno', 'cliente']) {
      const html = await getHtml(actualizacionesReport, `actualizaciones/informe?anio=2026&tipo=${tipo}`)
      assert.ok(html.includes(horas.titulo)); assert.ok(!html.includes(recurso.titulo)); assert.ok(!html.includes(sinModalidad.titulo))
      if (tipo === 'interno') assert.ok(html.includes(`${round1(expectedSaldo(6))}h`))
    }
    const primaryQueries = queries.filter(q => q.operation === 'contrato.findMany' && !q.args.where?.id)
    assert.equal(primaryQueries.length, 3)
    for (const q of primaryQueries) assert.equal(q.args.where.modalidadContrato, 'horas')
  })
  await check('preview rejects recurso/unknown modality/zero capacity before reading imputations and accepts hours', async () => {
    for (const id of [recurso.id, sinModalidad.id, sinHoras.id, 'missing']) {
      queries.length = 0
      const res = await actualizaciones.POST(request('actualizaciones', { action: 'previewImputacion', ejecucionId: execution.id, contratoId: id, horas: '2' }))
      assert.equal(res.status, id === 'missing' ? 404 : 400)
      assert.equal(queries.filter(q => q.operation === 'imputacion.findMany').length, 0)
      assert.equal(writes.length, 0)
    }
    const res = await actualizaciones.POST(request('actualizaciones', { action: 'previewImputacion', ejecucionId: execution.id, contratoId: horas.id, horas: '2' }))
    assert.equal(res.status, 200)
    const value = await res.json(); assert.equal(value.preview.balanceActual, 100); assert.equal(value.preview.balanceDespues, 98)
  })
  await check('imputar validates every destination before any batch write, independent of invalid destination order', async () => {
    for (const invalid of [recurso.id, sinModalidad.id, sinHoras.id, 'missing']) {
      for (const ids of [[horas.id, invalid], [invalid, horas.id]]) {
        queries.length = 0; writes.length = 0
        const res = await actualizaciones.POST(request('actualizaciones', { action: 'imputarHoras', ejecucionId: execution.id, imputaciones: ids.map(contratoId => ({ contratoId, horas: 1 })) }))
        assert.equal(res.status, 400); assert.equal(writes.length, 0)
        const validation = queries.find(q => q.operation === 'contrato.findMany')
        assert.ok(validation); assert.deepEqual([...validation.args.where.id.in].sort(), [...new Set(ids)].sort())
        assert.equal(validation.args.select.modalidadContrato, true)
      }
    }
    const res = await actualizaciones.POST(request('actualizaciones', { action: 'imputarHoras', ejecucionId: execution.id, imputaciones: [{ contratoId: horas.id, horas: 1 }, { contratoId: inactivo.id, horas: 2 }, { contratoId: horas.id, horas: 1 }] }))
    assert.equal(res.status, 200)
    assert.deepEqual(writes.map(w => w.operation), ['imputacion.create', 'imputacion.create', 'imputacion.create', 'ejecucion.update'])
    assert.deepEqual(writes[3].args.data, { totalImputado: 4, pendienteImputar: 6 })
  })
  await check('services capacity and count exclude resources, but every euro row and the monetary total remain', async () => {
    selectedContracts = [horas, recurso]
    const html = await getHtml(services, 'informes/generar?mes=5&anio=2026')
    assert.ok(html.includes('<strong>100h</strong> distribuidas en 1 contratos activos.'))
    assert.ok(html.includes(`<td>${recurso.titulo}</td><td style="text-align:right">7777,00 €</td><td style="text-align:right">—</td>`))
    assert.ok(html.includes('8777,00 €')); assert.ok(!html.includes('9999'))
    assert.ok(html.includes(`<td>${horas.titulo}</td><td style="text-align:right">1000,00 €</td><td style="text-align:right">100h</td>`))
    assert.equal(writes.length, 0)
  })
  await check('manual monthly KPI branch retains exact hours, executed values, utilization and added-value tasks', async () => {
    selectedContracts = [horas, recurso]
    manualKpi = { horasContratadas: 777, horasEjecutadas: 333, horasAuditorias: 12, horasProveedores: 13, horasImplementaciones: 14, preventivosplanificados: 10, preventivosEjecutados: 9 }
    const before = structuredClone(manualKpi)
    const html = await getHtml(services, 'informes/generar?mes=5&anio=2026')
    for (const token of ['Horas Consumidas vs Contratadas', '777h', '333h', `${Math.round(333 / 777 * 100)}%`, '12h', '13h', '14h', '90%']) assert.ok(html.includes(token), token)
    assert.ok(!html.includes('Capacidad Contratada')); assert.deepEqual(manualKpi, before)
    assert.ok(html.includes('8777,00 €')); assert.equal(writes.length, 0)
  })
  await check('both contract reports hide residual resource capacity/base level and keep both N2 people at 50/50 with costs', async () => {
    selectedContracts = [recurso]
    for (const tipo of ['interno', 'cliente']) {
      for (const [route, suffix] of [[pdf, `contratos/informe-pdf?tipo=${tipo}`], [contractReport, `contratos/informe-contrato?id=${recurso.id}&tipo=${tipo}`]] as const) {
        const html = await getHtml(route, suffix)
        for (const token of ['Jesús sintético', 'Alejandro sintético', '50%', '7777,00']) assert.ok(html.includes(token), token)
        assert.ok(/N2|Nivel 2/.test(html)); assert.ok((html.match(/50%/g) || []).length >= 2)
        for (const token of ['9999', 'Nivel 1</div>', 'nivel base <strong>N1</strong>', 'h/mes (N1)', '<h1>Balance de Horas</h1>', '<strong>Balance de horas:</strong>']) assert.ok(!html.includes(token), token)
        if (tipo === 'interno') { assert.ok(html.includes('1400,00')); assert.ok(html.includes('2800,00')); assert.ok(html.includes('4977,00')) }
      }
    }
    assert.equal(queries.filter(q => q.operation === 'imputacion.findMany').length, 0)
    assert.equal(writes.length, 0)
  })
  await check('hourly contract report balance and multipliers remain available with historical staff', async () => {
    selectedContracts = [horas]
    const single = await getHtml(contractReport, `contratos/informe-contrato?id=${horas.id}&tipo=interno`)
    const multiple = await getHtml(pdf, 'contratos/informe-pdf?tipo=interno')
    assert.ok(single.includes('<h1>Balance de Horas</h1>')); assert.ok(single.includes(`${round1(expectedSaldo(6))}h`))
    assert.ok(single.includes('Nivel 1</div>')); assert.ok(multiple.includes('100h/mes (N1)'))
    assert.ok(multiple.includes(`${round1(expectedSaldo(6)).toFixed(1)}h`))
  })
  await check('Personal API projects modality without changing dedication, qualification or monthly cost', async () => {
    selectedContracts = [recurso]
    const result = await getJson(personal, 'personal-contrato')
    assert.equal(result.asignaciones.length, 2)
    for (const a of result.asignaciones) {
      assert.equal(a.contrato.modalidadContrato, 'recurso'); assert.equal(a.porcentajeDedicacion, 50)
      assert.equal(a.nivelTecnico, 2); assert.equal(a.costeMensualImputado, 1400); assert.equal(a.costeMensualTotal, 2800)
    }
    const q = queries.find(q => q.operation === 'personal.findMany')
    assert.equal(q?.args.include.contratoDraxton.select.modalidadContrato, true)
    uiAssignments = result.asignaciones
  })
  await check('Personal resource render never calculates or shows ×2/hours and retains two N2 people at 50/50', () => {
    stateIndex = 0
    const html = renderToStaticMarkup(React.createElement(ui.default))
    assert.equal(calculatedHours, 0)
    for (const token of ['Jesús sintético', 'Alejandro sintético', '>N2</span>']) assert.ok(html.includes(token), token)
    assert.equal((html.match(/50%/g) || []).length, 2)
    assert.ok(!html.includes('×2')); assert.ok(!html.includes('128,67')); assert.ok(!html.includes('128.7')); assert.ok(!html.includes('257.3'))
    assert.equal((html.match(/>—</g) || []).length, 4)
  })
  await check('Personal mixed render computes hourly rows/totals only; resource group and 50/50 stay unmultiplied', () => {
    const hourlyUi = horas.personalAsignado.map(a => ({ ...a, contrato: { id: horas.id, titulo: horas.titulo, tipo: horas.tipo, modalidadContrato: 'horas' } }))
    uiAssignments = [...uiAssignments, ...hourlyUi]; stateIndex = 0
    const html = renderToStaticMarkup(React.createElement(ui.default))
    assert.equal(calculatedHours, hourlyUi.length * 2)
    const resourceGroup = html.slice(html.indexOf(`<h3 class="text-sm font-semibold text-gray-900">${recurso.titulo}`), html.indexOf(`<h3 class="text-sm font-semibold text-gray-900">${horas.titulo}`))
    assert.ok(!resourceGroup.includes('×2')); assert.ok(!resourceGroup.includes('128.7 h'))
    assert.equal((resourceGroup.match(/50%/g) || []).length, 2)
    assert.ok(html.includes('N2 (×2)')); assert.ok(html.includes('N3 (×3)')); assert.ok(html.includes('225.2 h'))
  })
  assert.equal(networkAttempts, 0)
  console.log(`OK modalidad Draxton: ${groups} grupos; 8 módulos reales transpilados; red/BD/navegador/sesiones reales: 0. Los mocks no prueban PostgreSQL, persistencia ni atomicidad ante concurrencia.`)
  globalThis.Date = NativeDate
}

if (!process.argv.includes(CHILD)) {
  const child = spawnSync(process.execPath, [...process.execArgv, resolve(__dirname, 'test-draxton-modalidad-horas.ts'), CHILD], {
    cwd: ROOT, env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/ubuntu', TZ: 'UTC', NODE_ENV: 'test' }, stdio: 'inherit', timeout: 120_000,
  })
  if (child.error) throw child.error
  if (child.signal || child.status === null) throw new Error('Synthetic child did not finish normally')
  process.exitCode = child.status
} else run().catch(error => { console.error(error); process.exitCode = 1 })
