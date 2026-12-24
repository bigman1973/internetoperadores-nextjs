import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import * as core from '../lib/grandes-cuentas-informes/core'

// Real NextRequest/multipart; only identity and Graph are simulated. No live acceptance claimed.
const endpoint = 'https://staging.internetoperadores.com/api/admin/clientes/ggcc/draxton/informes'
const id = 'a'.repeat(32)
const pdf = Buffer.from('%PDF-1.7\nexample')
const item = { id, titulo: 'Informe de prueba', fecha: '2026-12-01', tipo: 'servicios', version: 1, nombreArchivo: 'draxton_informe.pdf', size: pdf.length, createdAt: '2026-12-01T12:00:00Z' }
function harness() {
  let denied = false, actor = 3, changeDuringOperation = false, creations = 0
  const calls: unknown[][] = []
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie' }
  const sandbox: any = { module: { exports: {} }, exports: {}, Buffer, Response, Uint8Array, URLSearchParams,
    require: (name: string) => {
      if (name === 'next/server') return { NextRequest, NextResponse }
      if (name === './core') return core
      if (name === './auth') return {
        reportsHeaders: headers,
        requireReportsRequest: async () => ({ id: 3 }),
        requireReportsAccount: async (_: unknown, cuenta: string) => {
          calls.push(['auth', cuenta]); if (denied) throw new core.ReportsError('No tienes permiso.', 403)
          return { id: actor }
        },
        reportsErrorResponse: (error: unknown) => NextResponse.json({ error: error instanceof core.ReportsError ? error.message : 'Error del informe.' }, { status: error instanceof core.ReportsError ? error.status : 400, headers }),
      }
      if (name === './archive') return { createReportArchive: (guard: () => Promise<{id: number}>) => {
        creations++
        const finish = async () => { if (changeDuringOperation) actor = 9; await guard() }
        return {
          list: async (...args: unknown[]) => { calls.push(['list', ...args]); await finish(); return { items: [item], hasMore: false } },
          original: async (...args: unknown[]) => { calls.push(['original', ...args]); await finish(); return { item, bytes: pdf } },
          upload: async (...args: unknown[]) => { calls.push(['upload', ...args]); await finish(); return item },
        }
      } }
      throw new Error('Unexpected import ' + name)
    },
  }
  sandbox.exports = sandbox.module.exports
  vm.runInNewContext(ts.transpileModule(readFileSync('lib/grandes-cuentas-informes/archive-http.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, sandbox)
  return { api: sandbox.module.exports, calls, creations: () => creations, deny: () => { denied = true }, change: () => { changeDuringOperation = true }, differentActor: () => { actor = 9 } }
}
function request(query = 'modo=historico&cuenta=draxton') { return new NextRequest(endpoint + '?' + query) }
function form() {
  const f = new FormData()
  for (const [key, value] of Object.entries({ titulo: item.titulo, fecha: item.fecha, tipo: item.tipo, version: '1', requestId: '12345678-1234-4123-8123-123456789abc' })) f.set(key, value)
  f.set('file', new Blob([pdf], { type: 'application/pdf' }), 'prueba.pdf')
  return f
}
function post(body: FormData, query = 'modo=historico&cuenta=draxton') { return new NextRequest(endpoint + '?' + query, { method: 'POST', body }) }

test('HTTP listado valida cuenta y paginación y devuelve sólo una respuesta privada', async () => {
  const h = harness(), response = await h.api.reportHistoryGET(request('modo=historico&cuenta=exagrid&limit=10&offset=20'))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { items: [item], hasMore: false })
  assert.deepEqual(h.calls.find(c => c[0] === 'list'), ['list', 'exagrid', 10, 20])
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('vary'), 'Cookie')
})
test('HTTP rechaza filtros ambiguos, desconocidos, mezclados o fuera de límite antes del proveedor', async () => {
  for (const query of ['modo=historico&cuenta=draxton&cuenta=exagrid', 'modo=historico&cuenta=../otra', 'modo=historico&cuenta=draxton&token=x', 'modo=historico&cuenta=draxton&limit=51', 'modo=historico&cuenta=draxton&offset=5001', 'modo=otro&cuenta=draxton', 'modo=historico&cuenta=draxton&download=1', `modo=historico&cuenta=draxton&informeId=${id}&limit=1`, `modo=historico&cuenta=draxton&informeId=${id}&download=0`]) {
    const h = harness(), response = await h.api.reportHistoryGET(request(query))
    assert.equal(response.status, 400, query); assert.equal(h.creations(), 0, query)
  }
})
test('HTTP ver y descargar devuelven los mismos bytes originales sin URL de OneDrive', async () => {
  for (const download of [false, true]) {
    const h = harness(), response = await h.api.reportHistoryGET(request(`modo=historico&cuenta=draxton&informeId=${id}${download ? '&download=1' : ''}`))
    assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'application/pdf')
    assert.match(response.headers.get('content-disposition'), new RegExp(download ? '^attachment;' : '^inline;'))
    assert.equal(response.headers.get('content-security-policy'), "sandbox; default-src 'none'")
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf)
  }
})
test('HTTP no crea conexión ni procesa la subida cuando falta autoridad de la cuenta', async () => {
  const h = harness(); h.deny()
  assert.equal((await h.api.reportHistoryGET(request())).status, 403)
  assert.equal((await h.api.reportHistoryPOST(post(form()))).status, 403)
  assert.equal(h.creations(), 0)
})
test('HTTP una identidad distinta o cambiada no recibe PDF ni resultado de archivo', async () => {
  const initial = harness(); initial.differentActor()
  assert.equal((await initial.api.reportHistoryGET(request())).status, 403); assert.equal(initial.creations(), 0)
  const during = harness(); during.change()
  assert.equal((await during.api.reportHistoryGET(request(`modo=historico&cuenta=draxton&informeId=${id}`))).status, 403)
})
test('HTTP subida multipart conserva PDF, metadatos y versión, devuelve 201', async () => {
  const h = harness(), response = await h.api.reportHistoryPOST(post(form()))
  assert.equal(response.status, 201); assert.deepEqual(await response.json(), { item })
  const upload = h.calls.find(c => c[0] === 'upload')!
  assert.equal(upload[1], 'draxton'); assert.equal((upload[2] as core.ReportUpload).version, 1)
  assert.deepEqual(upload[3], pdf)
})
test('HTTP subida rechaza campos duplicados, inesperados, fichero incorrecto y consultas de lectura', async () => {
  for (const modify of [(f: FormData) => f.append('titulo', 'Duplicado'), (f: FormData) => f.set('interno', 'privado'), (f: FormData) => f.delete('fecha'), (f: FormData) => f.set('file', new Blob(['text'], {type:'text/plain'}), 'prueba.txt')]) {
    const h = harness(), f = form(); modify(f)
    assert.equal((await h.api.reportHistoryPOST(post(f))).status, 400); assert.equal(h.creations(), 0)
  }
  const h = harness(); assert.equal((await h.api.reportHistoryPOST(post(form(), 'modo=historico&cuenta=draxton&limit=20'))).status, 400)
})
test('HTTP el límite multipart se aplica a Content-Length y a los bytes efectivos del stream', async () => {
  const h = harness(), max = core.MAX_REPORT_BYTES + 128 * 1024
  const oversizedHeader = new NextRequest(endpoint, {method:'POST', headers:{'content-type':'multipart/form-data; boundary=test', 'content-length': String(max + 1)}, body:'small'})
  await assert.rejects(h.api.reportsMultipart(oversizedHeader), (e: any) => e.status === 413)
  const oversizedBody = new NextRequest(endpoint, {method:'POST', headers:{'content-type':'multipart/form-data; boundary=test'}, body:new Uint8Array(max + 1)})
  await assert.rejects(h.api.reportsMultipart(oversizedBody), (e: any) => e.status === 413)
  const wrongType = new NextRequest(endpoint, {method:'POST', headers:{'content-type':'application/json'}, body:'{}'})
  await assert.rejects(h.api.reportsMultipart(wrongType), (e: any) => e.status === 400)
})
