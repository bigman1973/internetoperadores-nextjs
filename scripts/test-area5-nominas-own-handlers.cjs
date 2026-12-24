'use strict'
// Wiring de handlers reales con autorización/SQL/Graph DOBLES: no es prueba HTTP autenticada.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { NextRequest, NextResponse } = require('next/server')
const root = path.resolve(__dirname, '..')
const files = {
  list: process.env.AREA5_OWN_LIST_SOURCE || path.join(root, 'app/api/empleado/nominas/route.ts'),
  pdf: process.env.AREA5_OWN_PDF_SOURCE || path.join(root, 'app/api/empleado/nominas/documento/[fileId]/route.ts'),
}
function rig(kind, options = {}) {
  const calls = []
  const imports = {
    'next/server': { NextRequest, NextResponse },
    '@/lib/prisma': { default: Object.freeze({ synthetic: true }), __esModule: true },
    '@/lib/area4/own-payroll': { authorizeArea4OwnPayrollRequest: async () => {
      calls.push('guard')
      if (options.guardThrow) throw new Error('PRIVATE_GUARD_SECRET')
      return options.denied ? { ok: false, response: NextResponse.json({ error: 'Denegado' }, { status: options.denied }) } : { ok: true, session: { user: { id: '7' } } }
    } },
    '@/lib/area5/nominas-propias': {
      readOwnPayroll: async (_db, session, query) => {
        calls.push('list')
        assert.equal(session.user.id, '7'); assert.equal(query.get('offset'), '25')
        if (options.sqlThrow) throw new Error('PRIVATE_DATABASE_URL')
        return { status: options.domainDenied || 200, body: options.domainDenied ? { error: 'Acceso no permitido' } : { nominas: [], empleado: { nombreCompleto: 'Sintético' } } }
      },
      resolveOwnPayrollDocument: async (_db, session, fileId, query) => {
        calls.push('ownership'); assert.equal(session.user.id, '7'); assert.equal(fileId, 'fixture_pdf'); assert.equal(query.size, 0)
        if (options.sqlThrow) throw new Error('PRIVATE_DATABASE_URL')
        return options.domainDenied ? { ok: false, status: options.domainDenied, error: 'Acceso no permitido' } : { ok: true, fileId }
      },
    },
    '@/lib/microsoft-graph': { downloadCostesFile: async fileId => {
      calls.push('graph'); assert.equal(fileId, 'fixture_pdf')
      if (options.graphThrow) throw new Error('PRIVATE_GRAPH_TOKEN')
      return Buffer.from('%PDF-synthetic')
    } },
  }
  const module = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(files[kind], 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
  vm.runInNewContext(code, { module, exports: module.exports, require: name => {
    if (!(name in imports)) throw new Error(`UNEXPECTED_IMPORT:${name}`)
    return imports[name]
  }, Uint8Array, Buffer }, { filename: files[kind] })
  const req = new NextRequest(`https://fixture.invalid/api/empleado/nominas${kind === 'pdf' ? '/documento/fixture_pdf' : '?offset=25'}`)
  return { calls, run: () => module.exports.GET(req, { params: Promise.resolve({ fileId: 'fixture_pdf' }) }) }
}
let passing = 0
async function test(name, fn) { await fn(); passing++; console.log(`PASS ${name}`) }
;(async () => {
  for (const kind of ['list', 'pdf']) {
    for (const status of [401, 403]) await test(`${kind}: denegación guard ${status} antes de SQL/Graph`, async () => {
      const r = rig(kind, { denied: status }); assert.equal((await r.run()).status, status); assert.deepEqual(r.calls, ['guard'])
    })
    await test(`${kind}: error del guard se sanea y no continúa`, async () => {
      const r = rig(kind, { guardThrow: true }); const res = await r.run(); assert.equal(res.status, kind === 'pdf' ? 502 : 503); assert.doesNotMatch(await res.text(), /PRIVATE_/); assert.deepEqual(r.calls, ['guard'])
    })
    await test(`${kind}: error SQL no expone secretos ni llega a Graph`, async () => {
      const r = rig(kind, { sqlThrow: true }); const res = await r.run(); assert.equal(res.status, kind === 'pdf' ? 502 : 503); assert.doesNotMatch(await res.text(), /PRIVATE_/); assert.ok(!r.calls.includes('graph'))
    })
    for (const status of [400, 403, 404]) await test(`${kind}: respuesta dominio ${status} conserva estado y privacidad`, async () => {
      const r = rig(kind, { domainDenied: status }); const res = await r.run(); assert.equal(res.status, status); assert.match(res.headers.get('cache-control'), /private, no-store/); assert.equal(res.headers.get('vary'), 'Cookie'); assert.ok(!r.calls.includes('graph'))
    })
  }
  await test('Lista propia: respuesta no cacheable y orden guard→dominio', async () => {
    const r = rig('list'); const res = await r.run(); assert.equal(res.status, 200); assert.deepEqual(r.calls, ['guard', 'list']); assert.match(res.headers.get('cache-control'), /no-store/); assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  })
  await test('PDF: bytes sólo después de guard y propiedad, headers privados', async () => {
    const r = rig('pdf'); const res = await r.run(); assert.equal(res.status, 200); assert.deepEqual(r.calls, ['guard', 'ownership', 'graph']); assert.equal(await res.text(), '%PDF-synthetic'); assert.equal(res.headers.get('content-type'), 'application/pdf'); assert.match(res.headers.get('cache-control'), /private, no-store/); assert.equal(res.headers.get('x-content-type-options'), 'nosniff'); assert.equal(res.headers.get('vary'), 'Cookie')
  })
  await test('Fallo de Graph saneado sin tokens ni respuesta cacheable', async () => {
    const r = rig('pdf', { graphThrow: true }); const res = await r.run(); assert.equal(res.status, 502); assert.doesNotMatch(await res.text(), /PRIVATE_/); assert.match(res.headers.get('cache-control'), /no-store/)
  })
  console.log(`${passing}/${passing} PASS, wiring real offline. MAC/ledger requieren suite A4 independiente.`)
})().catch(error => { console.error(error); process.exitCode = 1 })
