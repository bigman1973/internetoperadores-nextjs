import assert from 'node:assert/strict'
import test from 'node:test'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { projectBilledLineInspection } from '../lib/area1/isp-billed-lines-probe'
import { readIspBilledResume, IspBilledResumeError, ISP_BILLED_RESUME_LIMITS } from '../lib/area1/isp-billed-lines-reader'
const original = (Module as any)._load
let api: typeof import('../lib/area1/isp-advanced-client')
let probe: typeof import('../lib/area1/isp-advanced-probe')
try {
  ;(Module as any)._load = function (id: string, parent: unknown, main: boolean) { return id === 'server-only' ? {} : original.call(this, id, parent, main) }
  api = require('../lib/area1/isp-advanced-client'); probe = require('../lib/area1/isp-advanced-probe')
} finally { (Module as any)._load = original }
const env = { VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:'staging', FINANCE_STAGING_SANDBOX:'1', DATABASE_URL:'postgresql://io_staging_finanzas:fixture@127.0.0.1:9/io_staging_finanzas', ISPGESTION_ADVANCED_STAGING_READ_ENABLED:'1', ISPGESTION_ADVANCED_USER:'fixture', ISPGESTION_ADVANCED_PASSWORD:'fixture', ISPGESTION_CF_ACCESS_CLIENT_ID:'fixture', ISPGESTION_CF_ACCESS_CLIENT_SECRET:'fixture', RENTABILIDAD_STAGING_CRON_SECRET:'fixture' }
const row = (id: number) => ({ id, factura:`F26/${id}`, fecha:'2026-11-01', base_imponible:'3.00', lineas_facturas:[{ cantidad:'2', precio:'1.50', descripcion:'Servicio fibra' }] })
const initial = () => Array.from({ length:3 }, (_, p) => projectBilledLineInspection(Array.from({length:100},(_, i)=>row(p*100+i))).billedInvoices).flat()
const page = (start: number, count: number) => ({ records:Array.from({length:count},(_, i)=>row(start+i)), http:200, truncated:false })
const pause = async (ms: number) => { assert.equal(ms,1_000) }
const request = (extra='') => new Request('https://staging.fixture.invalid/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=libro&operacion=facturas_avanzadas&periodo=2026-11&pagina=15&campos=billed-lines-v1'+extra,{headers:{authorization:'Bearer fixture'}})

test('offline exact invoice-number false positive fixed without PII relaxation', () => {
  for (const factura of ['F2602985964/21','F2602985964/22']) assert.equal(projectBilledLineInspection([{ factura }]).billedInvoices[0].cabecera.factura,factura)
  for (const factura of ['private@example.invalid','ES9121000418450200051332','Servicio-612345678','F2602985964/21-token']) assert.throws(()=>projectBilledLineInspection([{factura}]))
  for (const precio of ['UNKNOWN','<script>','private@example.invalid',{},Infinity]) assert.throws(()=>projectBilledLineInspection([{lineas_facturas:[{precio}]}] as any))
})
test('resume offset300/20=15, 346 is comparator only; terminal after short page',async()=>{
 const pages:number[]=[];let checkpoints=0
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async p=>{pages.push(p);return p===15?page(300,20):p===16?page(320,20):p===17?page(340,6):page(0,0)},checkpoint:async()=>{checkpoints++}})
 assert.deepEqual(pages,[15,16,17,18]);assert.equal(r.uniqueInvoices,346);assert.equal(r.complete,true);assert.equal(checkpoints,3)
})
test('actual source changed census is not forced to346',async()=>{
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async p=>p===15?page(300,5):page(0,0)})
 assert.equal(r.uniqueInvoices,305);assert.equal(r.differenceFromKnown,-41);assert.equal(r.complete,true)
})
test('two retries only502 and pause each attempt',async()=>{
 let calls=0
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>{calls++;if(calls<3)throw new IspBilledResumeError('HTTP_502',502);return page(0,0)}})
 assert.equal(calls,3);assert.deepEqual(r.receipts.map(x=>x.http),[502,502,200]);assert.equal(r.complete,true)
})
for(const http of [400,401,403,429,500,503,504])test(`no retry ${http}`,async()=>{
 let calls=0;const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>{calls++;throw new IspBilledResumeError('HTTP_FAIL',http)}})
 assert.equal(calls,1);assert.equal(r.complete,false);assert.equal(r.uniqueInvoices,300)
})
test('bounded502 exhaustion retains300',async()=>{
 let calls=0;const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>{calls++;throw new IspBilledResumeError('HTTP_502',502)}})
 assert.equal(calls,3);assert.equal(r.uniqueInvoices,300);assert.equal(r.failure,'HTTP_502')
})
test('diagnostic502 caused by local validator is not ISP502 and not retried',async()=>{
 let calls=0;const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>{calls++;throw new IspBilledResumeError('BILLED_FIELD_INVALID',502,false)}})
 assert.equal(calls,1);assert.equal(r.uniqueInvoices,300);assert.equal(r.failure,'BILLED_FIELD_INVALID')
})
test('dedupe stable invoice/date, not amount or id; repeat stops',async()=>{
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>page(0,20)})
 assert.equal(r.uniqueInvoices,300);assert.equal(r.failure,'RESUME_REPEATED_PAGE')
})
test('conflicting identity blocks whole page no first wins',async()=>{
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>({records:[row(300),{...row(0),base_imponible:'9.00'}],http:200,truncated:false})})
 assert.equal(r.uniqueInvoices,300);assert.equal(r.failure,'RESUME_SOURCE_CHANGED_IDENTITY')
})
test('sanitized hash descriptions preserved on initial and remote pages',async()=>{
 const previous=initial();const raw={...row(300),lineas_facturas:[{precio:'1.50',descripcion:'Nombre Privado'}]}
 const inspections=projectBilledLineInspection([raw]).billedInvoices
 const r=await readIspBilledResume({initial:previous,pause,readPage:async p=>({records:[],inspections:p===15?inspections:[],http:200,truncated:false})})
 assert.equal(r.complete,true);assert.match(String(r.invoices[300].lineas_facturas![0].descripcion_hash),/^[a-f0-9]{64}$/);assert.doesNotMatch(JSON.stringify(r),/Nombre Privado/)
})
test('oversized page rejected without truncation',async()=>{
 const r=await readIspBilledResume({initial:initial(),pause,readPage:async()=>page(300,21)})
 assert.equal(r.failure,'RESUME_BATCH_NOT_HONOURED');assert.equal(r.uniqueInvoices,300)
})
test('gate and client mostrar10/20 only billed, no arbitrary fields',async()=>{
 for(const mostrar of [10,20] as const){
  assert.equal(probe.probeRequestGate(request('&mostrar='+mostrar),env),null)
  let calls=0
  const client=api.createIspAdvancedClient({env,fetch:(async(input,init)=>{calls++;const u=new URL(String(input));assert.equal(u.searchParams.get('mostrar'),String(mostrar));assert.equal(init?.method,'GET');return Response.json([row(300)])})as typeof fetch})
  await client.readBookPage('facturas_avanzadas',{pagina:15,periodo:'2026-11',campos:'billed-lines-v1',mostrar});assert.equal(calls,1)
 }
 for(const extra of ['&mostrar=1','&mostrar=100','&mostrar=20&mostrar=20','&campos_detalle=id','&filtrar=id'])assert.equal(probe.probeRequestGate(request(extra),env)?.status,400)
 const client=api.createIspAdvancedClient({env,fetch:(async()=>{throw Error('NO_FETCH')})as typeof fetch})
 for(const campos of [undefined,'detalle-v1','material-v1']as const)await assert.rejects(async()=>client.readBookPage('facturas_avanzadas',{pagina:15,periodo:'2026-11',campos,mostrar:20}))
})
test('probe forwards closed small page and rejects ignored batch',async()=>{
 const forbidden=async()=>{throw Error('NO_WRITER_SESSION_OR_FETCH')}
 const r=await probe.runIspAdvancedProbe(request('&mostrar=20'),forbidden,env,forbidden as typeof fetch,undefined,async(op,p)=>{assert.equal(op,'facturas_avanzadas');assert.equal(p.mostrar,20);return{records:page(300,20).records,envelope:'ARRAY'}})
 assert.equal(r.status,200);assert.equal((r.body as any).mostrar,20)
 const oversized=await probe.runIspAdvancedProbe(request('&mostrar=20'),forbidden,env,forbidden as typeof fetch,undefined,async()=>({records:page(300,21).records,envelope:'ARRAY'}))
 assert.equal(oversized.status,502)
})
test('reader static no environment/network/database/session/import or write',()=>{
 const s=readFileSync('lib/area1/isp-billed-lines-reader.ts','utf8');assert.doesNotMatch(s,/process\.env|prisma|\$executeRaw|\.query\(|createSession|syncIsp|recalculate/);assert.equal(ISP_BILLED_RESUME_LIMITS.retries502,2)
})
test('small billed returns upstreamHTTP only safe metadata, no response body or automatic retry',async()=>{
 let calls=0
 const client=api.createIspAdvancedClient({env,fetch:(async()=>{calls++;return new Response('PRIVATE_UPSTREAM_BODY',{status:502,headers:{'Content-Type':'text/html'}})})as typeof fetch})
 await assert.rejects(async()=>client.readBookPage('facturas_avanzadas',{pagina:15,periodo:'2026-11',campos:'billed-lines-v1',mostrar:20}),(e:unknown)=>e instanceof api.IspAdvancedError&&e.responseEvidence?.http===502&&!JSON.stringify(e.responseEvidence).includes('PRIVATE_UPSTREAM_BODY'))
 assert.equal(calls,1)
 const forbidden=async()=>{throw Error('NO_WRITER')}
 const r=await probe.runIspAdvancedProbe(request('&mostrar=20'),forbidden,env,forbidden as typeof fetch,undefined,async()=>client.readBookPage('facturas_avanzadas',{pagina:15,periodo:'2026-11',campos:'billed-lines-v1',mostrar:20}))
 assert.equal((r.body as any).httpISP,502);assert.equal((r.body as any).codigo,'ISP_ADVANCED_HTTP_ERROR')
 const local=await probe.runIspAdvancedProbe(request('&mostrar=20'),forbidden,env,forbidden as typeof fetch,undefined,async()=>({records:[{...row(300),lineas_facturas:[{precio:'UNKNOWN'}]}],envelope:'ARRAY'}))
 assert.equal((local.body as any).httpISP,null);assert.equal((local.body as any).codigo,'BILLED_FIELD_INVALID')
})

test('explicit checkpoint320 resumes page16 without repeating page15', async () => {
  const saved = [...initial(), ...projectBilledLineInspection(page(300, 20).records).billedInvoices], pages: number[] = []
  const r = await readIspBilledResume({ initial: saved, resumePage: 16, pause, readPage: async p => { pages.push(p); return p === 16 ? page(320, 20) : p === 17 ? page(340, 6) : page(0, 0) } })
  assert.deepEqual(pages, [16, 17, 18]); assert.equal(r.complete, true); assert.equal(r.uniqueInvoices, 346); assert.equal(r.previousInvoices, 320)
})
test('checkpoint after short page requires the next empty terminal, no data accepted', async () => {
  const saved = [...initial(), ...projectBilledLineInspection(page(300, 46).records).billedInvoices]
  const r = await readIspBilledResume({ initial: saved, resumePage: 18, pause, readPage: async p => { assert.equal(p, 18); return page(0, 0) } })
  assert.equal(r.complete, true); assert.equal(r.uniqueInvoices, 346)
  const changed = await readIspBilledResume({ initial: saved, resumePage: 18, pause, readPage: async () => page(346, 1) })
  assert.equal(changed.failure, 'RESUME_DATA_AFTER_SHORT_PAGE'); assert.equal(changed.uniqueInvoices, 346)
})
test('checkpoint page must exactly match saved count and default remains300-only', async () => {
  const forbidden = async () => { throw Error('NO_READ_BEFORE_VALIDATION') }
  await assert.rejects(readIspBilledResume({ initial: initial(), resumePage: 16, pause, readPage: forbidden }), /RESUME_CHECKPOINT_PAGE_MISMATCH/)
  const saved = [...initial(), ...projectBilledLineInspection(page(300, 20).records).billedInvoices]
  await assert.rejects(readIspBilledResume({ initial: saved, pause, readPage: forbidden }), /RESUME_INITIAL_300_REQUIRED/)
})

for (const http of [400, 413, 500]) test('small book preserves non-retryable upstream HTTP without raw body: ' + http, async () => {
  let calls = 0
  const client = api.createIspAdvancedClient({ env, fetch: (async () => { calls++; return new Response('PRIVATE_UPSTREAM_BODY', { status: http }) }) as typeof fetch })
  await assert.rejects(client.readBookPage('facturas_avanzadas', { pagina: 16, periodo: '2026-11', campos: 'billed-lines-v1', mostrar: 10 }), (error: unknown) => error instanceof api.IspAdvancedError && error.responseEvidence?.http === http && !JSON.stringify(error).includes('PRIVATE_UPSTREAM_BODY'))
  assert.equal(calls, 1)
})
