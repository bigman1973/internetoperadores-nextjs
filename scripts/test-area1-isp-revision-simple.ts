import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { NextResponse } from 'next/server'
const requireLocal = createRequire(import.meta.url)
const { transformSync } = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild')
const src = readFileSync('app/api/admin/crm/isp/vinculos/route.ts', 'utf8')
let reads = 0, writes = 0
function fixture(opts: { denied?: number; failure?: boolean; production?: boolean } = {}) {
  const query: any[] = []
  const forbidden = () => { writes++; throw Error('MUTATION_FORBIDDEN') }
  const db: any = {
    ispVinculoArea1: {
      count: async (q: any) => { reads++; query.push(q); if (opts.failure) throw Error('PRIVATE_SYNTHETIC_ERROR'); return 1 },
      groupBy: async (q: any) => { reads++; query.push(q); return [{ tipo: 'CRM_EMPRESA', confianza: 'ALTA', _count: { _all: 1 } }] },
      findMany: async (q: any) => { reads++; query.push(q); assert.equal(q.where.tipo, 'CRM_EMPRESA'); assert.equal(q.take, 50);
        assert.ok(!q.select.cliente.select.email); return [{ id: 'proposal-fixture', tipo: 'CRM_EMPRESA', motivo: 'NIF', confianza: 'ALTA', estado: 'PENDIENTE', destinoId: 'company-fixture', cliente: { codigo: 'COD-FIXTURE', nombre: 'Empresa de prueba', docNormalizado: 'DOC-FIXTURE' } }] },
    },
    crmEmpresa: { findMany: async (q: any) => { reads++; query.push(q); return [{ id: 'company-fixture', nombre: 'Empresa propuesta', nif: 'DOC-FIXTURE' }] } },
    $transaction: forbidden,
  }
  const deps: any = {
    'next/server': { NextResponse }, '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area1-puertas-produccion': { importacionesCrmCerradas: () => false },
    '@/lib/crm-isp-auth': { autorizarSuperadminIsp: async () => opts.denied ? { actor: null, status: opts.denied } : { actor: { email: 'synthetic@example.invalid' } } },
    '@/lib/crm-isp-import': { ErrorVinculo: class extends Error {}, resolverVinculoEnTx: forbidden },
    '@/lib/area1-import-recibo': { propietarioImportacion: forbidden }, '@/lib/area4/audit': { appendArea4Audit: forbidden },
    '@/lib/area4/crm-staging-import': { readArea4IspVinculosStagingCommand: forbidden },
  }
  const module = { exports: {} as any }
  vm.runInNewContext(transformSync(src, { loader: 'ts', format: 'cjs', platform: 'node', target: 'es2022' }).code,
    { module, exports: module.exports, URL, console, process: { env: { VERCEL_ENV: opts.production ? 'production' : 'preview' } },
      require: (id: string) => { assert.ok(Object.hasOwn(deps, id), `Import no permitido: ${id}`); return deps[id] } })
  return { ...module.exports, query }
}
let passed = 0
async function check(name: string, f: () => unknown) { await f(); passed++; console.log(`PASS ${name}`) }
async function main() {
  await check('GET empresa paginado, filtros y DTO sin correo ni autor', async () => {
    const f = fixture(); const r = await f.GET(new Request('https://staging.internetoperadores.com/api/admin/crm/isp/vinculos?tipo=CRM_EMPRESA&motivo=NIF&confianza=ALTA&pagina=2'))
    assert.equal(r.status, 200); const body = await r.json(); assert.equal(body.total, 1); assert.equal(body.pagina, 2)
    assert.deepEqual(Object.keys(body.vinculos[0]).sort(), ['cliente','confianza','destino','destinoNif','estado','id','motivo'].sort())
    assert.deepEqual(Object.keys(body.vinculos[0].cliente).sort(), ['codigo','docNormalizado','nombre'].sort())
    assert.equal(body.vinculos[0].destinoNif, 'DOC-FIXTURE'); assert.match(r.headers.get('cache-control')!, /no-store/)
    assert.equal(f.query.find((q: any) => q.skip !== undefined).skip, 50)
  })
  for (const denied of [401, 403]) await check(`sin sesión/permiso ${denied} antes de leer`, async () => {
    const before = reads; const r = await fixture({ denied }).GET(new Request('https://staging.internetoperadores.com/api/admin/crm/isp/vinculos?tipo=CRM_EMPRESA'))
    assert.equal(r.status, denied); assert.equal(reads, before)
  })
  await check('filtro inválido antes de SQL', async () => { const before = reads; const r = await fixture().GET(new Request('https://staging.internetoperadores.com/api/admin/crm/isp/vinculos?tipo=INVALIDO')); assert.equal(r.status, 400); assert.equal(reads, before) })
  await check('fallo de lectura 503, sin total cero ni mensaje privado', async () => { const r = await fixture({ failure: true }).GET(new Request('https://staging.internetoperadores.com/api/admin/crm/isp/vinculos?tipo=CRM_EMPRESA')); assert.equal(r.status, 503); const body = await r.json(); assert.equal(body.total, undefined); assert.doesNotMatch(JSON.stringify(body), /PRIVATE_SYNTHETIC_ERROR/) })
  await check('POST Production sigue cerrado antes de propietario, recibo y transacción', async () => { const r = await fixture({ production: true }).POST(new Request('https://www.internetoperadores.com/api/admin/crm/isp/vinculos', { method: 'POST' })); assert.equal(r.status, 403) })
  await check('UI una tabla, detalle cerrado y sólo lectura; página exige propietario vivo', () => {
    const ui = readFileSync('components/admin/CrmIspRevisionVinculos.tsx', 'utf8'), page = readFileSync('app/admin/crm/isp/vinculos-bloque/page.tsx', 'utf8')
    assert.equal((ui.match(/<table>/g) || []).length, 1); assert.match(ui, /tipo: 'CRM_EMPRESA'/)
    assert.doesNotMatch(ui, /method:\s*['"]POST|<details[^>]+open|email:|impersonation/)
    assert.match(ui, /Comparar NIF/); assert.match(page, /requireArea4Owner\(prisma\)/); assert.match(page, /puedeConfirmar=\{true\}/)
  })
  assert.equal(writes, 0)
  console.log(`${passed}/${passed} PASS · fuentes reales en VM, datos sintéticos, sin BD/red/Graph ni escrituras. Delegación A4 aún pendiente.`)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
