import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import { ReportsError } from '../lib/grandes-cuentas-informes/core'
import { parseHoursReportQuery } from '../lib/grandes-cuentas-informes/report-core'

// Synthetic HTTP unit tests: identities, data source and render are mocked. No real data or Graph.
const endpoint = 'https://www.internetoperadores.com/api/admin/clientes/ggcc/draxton/informes/generar'
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' }
function harness(options: { initialStatus?: number; finalStatus?: number; finalActor?: number; sourceStatus?: number; renderFailure?: boolean } = {}) {
  let authCalls = 0, reads = 0, renders = 0
  const periods: any[] = []
  const sandbox: any = { module: { exports: {} }, exports: {}, Uint8Array, URLSearchParams,
    require: (name: string) => {
      if (name === 'next/server') return { NextRequest, NextResponse }
      if (name === '@/lib/prisma') return { prisma: {} }
      if (name === '@/lib/grandes-cuentas-informes/auth') return {
        reportsHeaders: privateHeaders,
        requireReportsRequest: async () => {
          authCalls++
          const status = authCalls === 1 ? options.initialStatus : options.finalStatus
          if (status) throw new ReportsError('No autorizado.', status)
          return { id: authCalls > 1 ? options.finalActor ?? 3 : 3 }
        },
        reportsErrorResponse: (e: unknown) => NextResponse.json({ error: e instanceof ReportsError ? e.message : 'No se pudo completar el informe.' }, { status: e instanceof ReportsError ? e.status : 500, headers: privateHeaders }),
      }
      if (name === '@/lib/grandes-cuentas-informes/core') return { ReportsError }
      if (name === '@/lib/grandes-cuentas-informes/report-core') return { parseHoursReportQuery }
      if (name === '@/lib/grandes-cuentas-informes/report-reader') return { readHoursReport: async (_: unknown, period: unknown) => { reads++; periods.push(period); if (options.sourceStatus) throw new ReportsError('Fuente no disponible.', options.sourceStatus); return { fixture: true } } }
      if (name === '@/lib/grandes-cuentas-informes/report-pdf') return { renderHoursReportPdf: async () => { renders++; if (options.renderFailure) throw new Error('SECRET_PROVIDER_URL https://example.invalid/private'); return Buffer.from('%PDF-1.7\nsynthetic-unit-only') } }
      throw new Error('Unexpected import ' + name)
    },
  }
  sandbox.exports = sandbox.module.exports
  const code = ts.transpileModule(readFileSync('lib/grandes-cuentas-informes/hours-http.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, sandbox)
  return { api: sandbox.module.exports, counts: () => ({ authCalls, reads, renders }), periods }
}
const request = (query = 'formato=horas&desde=2026-01&hasta=2026-12') => new NextRequest(`${endpoint}?${query}`)
function assertPrivate(response: Response) {
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(response.headers.get('vary'), 'Cookie')
}

test('HTTP PDF anual 2026: dos autorizaciones del mismo actor, MIME/attachment privados y doce meses', async () => {
  const h = harness(), response = await h.api.hoursReportGET(request())
  assert.equal(response.status, 200); assertPrivate(response)
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="draxton_horas_actuaciones_2026-01_2026-12.pdf"')
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  assert.equal(Number(response.headers.get('content-length')), bytes.length)
  assert.deepEqual(h.counts(), { authCalls: 2, reads: 1, renders: 1 })
  assert.equal(h.periods[0].meses.length, 12)
  assert.equal(h.periods[0].meses[0], '2026-01'); assert.equal(h.periods[0].meses.at(-1), '2026-12')
})

test('HTTP PDF rechaza formato ausente, vacío, desconocido o duplicado antes de leer fuentes', async () => {
  for (const query of ['desde=2026-01&hasta=2026-12', 'formato=&desde=2026-01&hasta=2026-12', 'formato=html&desde=2026-01&hasta=2026-12', 'formato=horas&formato=horas&desde=2026-01&hasta=2026-12', 'formato=otro&formato=horas&desde=2026-01&hasta=2026-12']) {
    const h = harness(), response = await h.api.hoursReportGET(request(query))
    assert.equal(response.status, 400, query); assertPrivate(response)
    assert.deepEqual(h.counts(), { authCalls: 1, reads: 0, renders: 0 })
  }
})

test('HTTP PDF periodo cerrado: duplicados, extras, inversión y más de24meses no llegan a datos', async () => {
  for (const query of ['desde=2026-01&hasta=2026-12&desde=2026-01', 'desde=2026-01&hasta=2026-12&hasta=2026-12', 'desde=2026-01&hasta=2026-12&modo=historico', 'desde=2026-01&hasta=2026-12&cuenta=ajena', 'desde=2026-12&hasta=2026-01', 'desde=2024-12&hasta=2026-12', 'desde=2026-1&hasta=2026-12', 'desde=2026-01']) {
    const h = harness(), response = await h.api.hoursReportGET(request('formato=horas&' + query))
    assert.equal(response.status, 400, query); assert.equal(h.counts().reads, 0); assert.equal(h.counts().renders, 0)
  }
  const h = harness(), response = await h.api.hoursReportGET(request('formato=horas&desde=2025-01&hasta=2026-12'))
  assert.equal(response.status, 200); assert.equal(h.periods[0].meses.length, 24)
})

test('HTTP PDF denegación inicial: ninguna lectura ni render', async () => {
  for (const initialStatus of [401, 403]) {
    const h = harness({ initialStatus }), response = await h.api.hoursReportGET(request())
    assert.equal(response.status, initialStatus); assertPrivate(response)
    assert.deepEqual(h.counts(), { authCalls: 1, reads: 0, renders: 0 })
  }
})

test('HTTP PDF fuentes incompletas o no disponibles: sin PDF parcial ni render', async () => {
  for (const sourceStatus of [409, 503]) {
    const h = harness({ sourceStatus }), response = await h.api.hoursReportGET(request())
    assert.equal(response.status, sourceStatus); assertPrivate(response)
    assert.match(response.headers.get('content-type'), /application\/json/)
    assert.deepEqual(h.counts(), { authCalls: 1, reads: 1, renders: 0 })
    assert.doesNotMatch(await response.text(), /%PDF-/)
  }
})

test('HTTP PDF revocación durante el render: no entrega bytes PDF', async () => {
  const h = harness({ finalStatus: 403 }), response = await h.api.hoursReportGET(request())
  assert.equal(response.status, 403); assertPrivate(response)
  assert.deepEqual(h.counts(), { authCalls: 2, reads: 1, renders: 1 })
  assert.doesNotMatch(await response.text(), /%PDF-/)
})

test('HTTP PDF cambio de actor durante el render: rechazo403 antes de bytes', async () => {
  const h = harness({ finalActor: 7 }), response = await h.api.hoursReportGET(request())
  assert.equal(response.status, 403); assertPrivate(response)
  assert.match((await response.json()).error, /autorización.*cambiado/)
  assert.deepEqual(h.counts(), { authCalls: 2, reads: 1, renders: 1 })
})

test('HTTP PDF fallo inesperado no filtra diagnósticos ni URL de infraestructura', async () => {
  const h = harness({ renderFailure: true }), response = await h.api.hoursReportGET(request())
  assert.equal(response.status, 500); assertPrivate(response)
  assert.doesNotMatch(await response.text(), /SECRET_PROVIDER_URL|https:|%PDF-/)
})
