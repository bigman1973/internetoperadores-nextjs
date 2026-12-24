import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { reportsHistoryStagePostAllowed } from '../lib/grandes-cuentas-informes/boundary'
import { area4CommandBodyLimit, area4RequestCapabilities } from '../lib/area4/request-policy'

// Eligibility and literal proposal only. No real JWT, database, Graph or proxy acceptance.
const path = '/api/admin/clientes/ggcc/draxton/informes'
const origin = 'https://staging.internetoperadores.com'
const env = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', DATABASE_URL: 'postgresql://io_staging_finanzas@synthetic.invalid/io_staging_finanzas' }
function req(query = 'modo=historico&cuenta=draxton', method = 'POST', target = path, host = origin) {
  return { method, nextUrl: new URL(host + target + '?' + query), headers: new Headers({ origin: host, 'sec-fetch-site': 'same-origin' }) }
}
const approved = (request = req(), values: Record<string, string | undefined> = env) => reportsHistoryStagePostAllowed(request, values)

test('B1: sólo el POST histórico de cuentas registradas es elegible; no concede acceso', () => {
  assert.equal(approved(), true)
  assert.equal(approved(req('cuenta=exagrid&modo=historico')), true)
  assert.deepEqual(area4RequestCapabilities({path, method:'POST'}), ['lectura', 'escritura'])
  assert.equal(area4CommandBodyLimit(path, 'POST'), null)
})
test('B1: otros métodos y rutas vecinas permanecen fuera de la excepción', () => {
  for (const method of ['GET','HEAD','OPTIONS','PUT','PATCH','DELETE']) assert.equal(approved(req(undefined, method)), false, method)
  for (const target of [path+'/',path+'/generar',path+'/horas',path+'/historico',path+'-otro','/api/admin/clientes/ggcc/exagrid/informes','/api/admin/clientes/ggcc/draxton/finanzas']) assert.equal(approved(req(undefined,'POST',target)), false, target)
})
test('B1: modo exacto único y cuenta única; no extras, filtros, duplicados ni otros modos', () => {
  for (const query of ['cuenta=draxton','modo=historico','modo=historico&cuenta=draxton&modo=historico','modo=historico&cuenta=draxton&cuenta=exagrid','modo=historico&cuenta=draxton&limit=20','modo=historico&cuenta=draxton&action=guardar','modo=historico&cuenta=draxton&informeId=a','modo=historico&cuenta=draxton&download=1','modo=horas&cuenta=draxton','modo=historico%20&cuenta=draxton','modo=historico&cuenta=draxton&extra=']) assert.equal(approved(req(query)), false, query)
})
test('B1: Production, otras ramas, sandbox apagado, base no aislada y readonly siguen cerrados', () => {
  for (const delta of [{VERCEL_ENV:'production'},{VERCEL_ENV:undefined},{VERCEL_GIT_COMMIT_REF:'main'},{FINANCE_STAGING_SANDBOX:'0'},{FINANCE_DEPLOYMENT_READ_ONLY:'1'},{IO_PRODUCTION_READ_ONLY:'1'},{DATABASE_URL:undefined},{DATABASE_URL:'invalid'},{DATABASE_URL:'postgresql://postgres@synthetic.invalid/railway'},{DATABASE_URL:'postgresql://io_staging_finanzas@synthetic.invalid/otra'}]) assert.equal(approved(req(), {...env,...delta}), false)
  // This predicate does not turn off the independent external-action flag.
  assert.equal(approved(req(), {...env,FINANCE_EXTERNAL_ACTIONS_DISABLED:'1'}), true)
})
test('B1: sólo HTTPS y origen staging propio, sin actuación ni Server Actions', () => {
  for (const host of ['http://staging.internetoperadores.com','https://www.internetoperadores.com','https://preview.example.invalid']) assert.equal(approved(req(undefined,'POST',path,host)), false)
  for (const [key,value] of [['origin','https://evil.invalid'],['sec-fetch-site','cross-site'],['x-io-acting-session',''],['x-io-impersonation-context',''],['next-action','']]) { const r=req();r.headers.set(key,value);assert.equal(approved(r),false,key) }
  const missing=req();missing.headers.delete('origin');assert.equal(approved(missing),false)
})
test('B1: cuentas desconocidas, mayúsculas, traversal y namespaces ambiguos se rechazan', () => {
  for (const cuenta of ['cuenta-ajena','../draxton','Draxton','draxton--otra','draxton/otra','dr%2Faxton']) assert.equal(approved(req('modo=historico&cuenta='+cuenta)),false,cuenta)
})
test('B1: la clasificación no lee multipart ni toca proveedores antes de las guardas', () => {
  const r=req()
  Object.defineProperty(r,'body',{get(){throw new Error('No se debe leer multipart')}})
  Object.defineProperty(r,'formData',{get(){throw new Error('No se debe analizar multipart')}})
  assert.equal(approved(r),true)
  const source=readFileSync('lib/grandes-cuentas-informes/boundary.ts','utf8')
  assert.doesNotMatch(source,/\.formData\(|\.clone\(|fetch\(|getAccessToken|prisma|createReportArchive/)
})
test('B1: hunk virtual de cuatro líneas reversible; todo A5/CRM/ACL/readonly/externo permanece byte idéntico', () => {
  const additions = ["import { reportsHistoryStagePostAllowed } from './lib/grandes-cuentas-informes/boundary';\n", "    const reportsHistoryAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)\n      && reportsHistoryStagePostAllowed(request, process.env);\n", "      || reportsHistoryAllowed\n"]
  const current=readFileSync('proxy.js','utf8')
  const present=additions.map(a=>current.split(a).length-1)
  assert.ok(present.every(n=>n===0)||present.every(n=>n===1),'No se admite un hunk parcial o duplicado')
  let base=current
  if(present[0]) for(const addition of additions) base=base.replace(addition,'')
  const anchors=["import { m365FichaLecturaRequestAllowed } from './lib/area1-m365';\n", "    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);\n", "    const allowed = path === '/api/admin/finanzas/sincronizar-onedrive'\n"]
  let proposed=base
  for(let i=0;i<anchors.length;i++){assert.equal(proposed.split(anchors[i]).length-1,1);proposed=proposed.replace(anchors[i],anchors[i]+additions[i])}
  let restored=proposed
  for(const addition of additions){assert.equal(restored.split(addition).length-1,1);restored=restored.replace(addition,'')}
  assert.equal(restored,base)
  if(present[0]) assert.equal(proposed,current)
  assert.ok(proposed.indexOf('const area4RegisteredDenied = await area4RegisteredAdminApiBoundary(request, permissionDatabase);')>proposed.indexOf('|| reportsHistoryAllowed'))
  assert.ok(proposed.indexOf("if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' && path.startsWith('/api/')")>proposed.indexOf('|| reportsHistoryAllowed'))
  assert.match(proposed,/const reportsHistoryAllowed = !trustedHeaders\.has\(IMPERSONATION_HEADER\)/)
})
