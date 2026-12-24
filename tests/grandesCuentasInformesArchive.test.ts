import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { createReportArchive, validateArchivedPdf, type ArchiveTransport } from '../lib/grandes-cuentas-informes/archive'
import { ReportsError, REPORTS_STAGE_ROOT, assertReportsStage, reportAccount, reportDate, uploadFields, reportIdentity, reportStorageName, reportPagination, checkedManifest, publicManifest, hashReport, type ReportManifest } from '../lib/grandes-cuentas-informes/core'

const fields = uploadFields.parse({titulo: 'Revisión de servicios', fecha: '2026-12-24', tipo: 'servicios', version: 1, requestId: '00000000-0000-4000-8000-000000000001'})
async function pdf(text = 'Prueba sintética M6') { const p = await PDFDocument.create(); p.addPage().drawText(text); return Buffer.from(await p.save()) }
function fakeDrive(rootReady = true) {
  let sequence = 0
  const files = new Map<string, any>(), bytes = new Map<string, Buffer>(), calls: {path: string; init?: RequestInit}[] = []
  let corrupt = false, maliciousNext = false, failManifest = false, pageSize = 200, duplicate = false
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), {status, headers: {'Content-Type': 'application/json'}})
  const add = (parent: string, name: string, content?: Buffer) => {
    const item = {id: 'item_' + (++sequence), name, parentReference: {id: parent, driveId: 'drive_test'}, ...(content ? {file: {mimeType: name.endsWith('.pdf') ? 'application/pdf' : 'application/json'}, size: content.length} : {folder: {}})}
    files.set(item.id, item); if (content) bytes.set(item.id, content); return item
  }
  if (rootReady) add('root', REPORTS_STAGE_ROOT.split('/')[0])
  const t: ArchiveTransport = {
    driveId: 'drive_test', siteId: 'site_test',
    async request(path, init) {
      calls.push({path, init})
      const decoded = decodeURIComponent(path)
      if (decoded.startsWith('/sites/')) return json({id: 'drive_test', parentReference: {siteId: 'site_test'}})
      const create = decoded.match(/\/items\/([^/]+)\/children$/) || decoded.match(/\/root\/children$/)
      if (init?.method === 'POST' && create) {
        const data = JSON.parse(String(init.body)), parent = create[1] || 'root'
        if ([...files.values()].some(f => f.parentReference.id === parent && f.name === data.name)) return json({}, 409)
        return json(add(parent, data.name), 201)
      }
      const list = decoded.match(/\/items\/([^/]+)\/children\?/)
      if (list) {
        const start = Number(new URL('https://graph.microsoft.com/v1.0' + path).searchParams.get('$skiptoken') || 0)
        const all = [...files.values()].filter(f => f.parentReference.id === list[1]), value = all.slice(start, start + pageSize)
        if (duplicate && value.length) value.push(value[0])
        return json({value, ...(maliciousNext ? {'@odata.nextLink': 'https://evil.invalid/steal'} : all.length > start + pageSize ? {'@odata.nextLink': 'https://graph.microsoft.com/v1.0/drives/drive_test/items/' + list[1] + '/children?$skiptoken=' + (start + pageSize)} : {})})
      }
      const target = decoded.match(/\/items\/([^/]+):\/([^?:]+)/) || decoded.match(/\/root:\/([^?:]+)/)
      if (target) {
        const isRoot = decoded.includes('/root:'), parent = isRoot ? 'root' : target[1], name = isRoot ? target[1] : target[2]
        const old = [...files.values()].find(f => f.parentReference.id === parent && f.name === name)
        if (init?.method === 'PUT') {
          if (name.endsWith('.json') && failManifest) return json({}, 503)
          if (old) return json({}, 409)
          assert.equal(new URL('https://graph.microsoft.com/v1.0' + path).searchParams.get('@microsoft.graph.conflictBehavior'), 'fail')
          assert.equal((init.headers as Record<string,string>)['If-None-Match'], '*')
          return json(add(parent, name, Buffer.from(init.body as ArrayBuffer)), 201)
        }
        return old ? json(old) : json({}, 404)
      }
      throw new Error('unexpected fake Graph path ' + path)
    },
    async download(id, max) {
      assert.ok(max <= 8 * 1024 * 1024)
      const value = bytes.get(id); assert.ok(value)
      assert.ok(value!.length <= max)
      return corrupt ? Buffer.from('corrupt') : value!
    },
  }
  return {t, files, bytes, calls, add, setCorrupt: () => {corrupt = true}, setNext: () => {maliciousNext = true}, setFailManifest: (v: boolean) => {failManifest = v}, setPageSize: (v:number) => {pageSize=v}, setDuplicate: () => {duplicate=true}}
}
const guard = async () => ({id: 3})
test('M6 sólo se habilita en staging, nunca producción ni previews ajenos', () => {
  assert.doesNotThrow(() => assertReportsStage({VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging'}))
  for (const env of [{}, {VERCEL_ENV:'production', VERCEL_GIT_COMMIT_REF:'staging'}, {VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:'main'}]) assert.throws(() => assertReportsStage(env), ReportsError)
})
test('cuentas y fechas rechazan traversal, codificación y fechas imposibles', () => {
  for (const value of ['../draxton','DRAXTON','a/b','a%2fb','a--b','']) assert.throws(() => reportAccount(value))
  for (const value of ['2026-02-30','2026-13-01','2026-00-02','2026-2-01','not-date']) assert.throws(() => reportDate(value))
  assert.equal(reportDate('2028-02-29'), '2028-02-29')
})
test('metadatos estrictos y nombre estándar sin perder el título original', () => {
  assert.ok(reportStorageName('draxton',fields).startsWith('draxton_2026-12-24_servicios_revision-de-servicios_v1_'))
  assert.notEqual(reportIdentity('draxton',fields), reportIdentity('otra-cuenta',fields))
  assert.notEqual(reportIdentity('draxton',fields), reportIdentity('draxton',{...fields,version:2}))
  for (const bad of [{...fields,titulo:''},{...fields,version:0},{...fields,fecha:'2026-02-30'},{...fields,extra:true},{...fields,tipo:'nominas'}]) assert.throws(() => uploadFields.parse(bad))
})
test('paginación valida límites, filtros desconocidos y duplicados', () => {
  assert.deepEqual(reportPagination(new URLSearchParams()), {limit:20,offset:0})
  for (const q of ['limit=51','offset=5001','limit=20&limit=20','offset=-1','userId=3','limit=0']) assert.throws(() => reportPagination(new URLSearchParams(q)))
})
test('un PDF real se valida y uno falso o cifrado no se archiva', async () => {
  const content = await pdf()
  await validateArchivedPdf(content,'ok.pdf','application/pdf')
  for (const [b,n,m] of [[Buffer.from('%PDF-1.7 fake'), 'fake.pdf','application/pdf'],[content,'x.exe','application/pdf'],[content,'x.pdf','text/html']] as const) await assert.rejects(() => validateArchivedPdf(b,n,m))
})
test('histórico vacío no crea carpetas ni convierte un error remoto en vacío', async () => {
  const d=fakeDrive(),archive=createReportArchive(guard,d.t)
  assert.deepEqual(await archive.list('draxton'),{items:[],hasMore:false})
  assert.ok(!d.calls.some(c=>c.init?.method==='POST'||c.init?.method==='PUT'))
  await assert.rejects(()=>createReportArchive(guard,{...d.t,request:async()=>new Response('{}',{status:403})}).list('draxton'))
})
test('la raíz privada de staging debe existir antes de listar o subir; nunca se crea', async () => {
  const d=fakeDrive(false),a=createReportArchive(guard,d.t),pdfBytes=await pdf()
  await assert.rejects(()=>a.list('draxton'),(e:any)=>e.status===503)
  await assert.rejects(()=>a.upload('draxton',fields,pdfBytes),(e:any)=>e.status===503)
  assert.ok(!d.calls.some(c=>c.init?.method==='POST'||c.init?.method==='PUT'))
})
test('subida, listado y descarga conservan el original y no devuelven URLs ni datos de autor', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),content=await pdf()
  const item=await a.upload('draxton',fields,content)
  assert.equal(item.titulo,fields.titulo); assert.equal(item.version,1)
  assert.deepEqual(Object.keys(item).sort(),['id','titulo','fecha','tipo','version','nombreArchivo','size','createdAt'].sort())
  assert.deepEqual((await a.list('draxton')).items,[item])
  assert.deepEqual((await a.original('draxton',item.id)).bytes,content)
  assert.ok(!JSON.stringify(item).includes('https://'))
})
test('subida repetida del mismo archivo no crea otra versión ni reemplaza nada', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),content=await pdf()
  const first=await a.upload('draxton',fields,content), writes=d.calls.filter(c=>c.init?.method==='PUT').length
  assert.deepEqual(await a.upload('draxton',fields,content),first)
  assert.equal(d.calls.filter(c=>c.init?.method==='PUT').length,writes)
})
test('otro PDF con misma identidad se rechaza; versión nueva permanece junto a la anterior', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),content=await pdf('v1')
  const first=await a.upload('draxton',fields,content)
  const other=await pdf('v2')
  await assert.rejects(()=>a.upload('draxton',fields,other), (e:any)=>e.status===409)
  const second=await a.upload('draxton',{...fields,version:2},other)
  assert.notEqual(first.id,second.id)
  assert.deepEqual((await a.list('draxton')).items.map(i=>i.version),[2,1])
  assert.deepEqual((await a.original('draxton',first.id)).bytes,content)
})
test('el histórico no acepta PDFs que ejecuten JavaScript al abrirse', async () => {
  const document = await PDFDocument.create(); document.addPage(); document.addJavaScript('test', 'app.alert("fixture")')
  const bytes = Buffer.from(await document.save())
  await assert.rejects(() => validateArchivedPdf(bytes, 'test.pdf', 'application/pdf'))
})
test('no se obtiene un informe de otra cuenta cambiando la URL', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),item=await a.upload('draxton',fields,await pdf())
  await assert.rejects(()=>a.original('otra-cuenta',item.id),(e:any)=>e.status===404)
})
test('una descarga rechaza bytes modificados aunque nombre e ID no cambien', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),item=await a.upload('draxton',fields,await pdf())
  const manifest=[...d.files.values()].find(f=>f.name.endsWith('.json'))
  const m=JSON.parse(d.bytes.get(manifest.id)!.toString())
  d.bytes.set(m.itemId, Buffer.from('changed bytes'))
  await assert.rejects(()=>a.original('draxton',item.id),(e:any)=>e.status===409)
})
test('paginación Graph completa, nunca token a host ajeno ni duplicados', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t)
  await a.upload('draxton',fields,await pdf()); d.setPageSize(1)
  assert.equal((await a.list('draxton')).items.length,1)
  d.setNext(); await assert.rejects(()=>a.list('draxton'))
  assert.ok(!d.calls.some(c=>c.path.includes('evil.invalid')))
  const d2=fakeDrive(),a2=createReportArchive(guard,d2.t); await a2.upload('draxton',fields,await pdf());d2.setDuplicate();await assert.rejects(()=>a2.list('draxton'))
})
test('un PDF sin metadatos confirmados queda oculto y su reintento recupera la misma versión', async () => {
  const d=fakeDrive(),a=createReportArchive(guard,d.t),content=await pdf();d.setFailManifest(true)
  await assert.rejects(()=>a.upload('draxton',fields,content))
  assert.equal((await a.list('draxton')).items.length,0)
  d.setFailManifest(false); const item=await a.upload('draxton',fields,content)
  assert.equal((await a.list('draxton')).items.length,1)
  assert.deepEqual((await a.original('draxton',item.id)).bytes,content)
  assert.equal([...d.files.values()].filter(f=>f.name.endsWith('.pdf')).length,1)
})
test('la autorización se revalida y no se convierte un permiso revocado en éxito', async () => {
  const d=fakeDrive();let allowed=true
  const a=createReportArchive(async()=>{if(!allowed)throw new ReportsError('sin permiso',403);return{id:3}},d.t)
  const item=await a.upload('draxton',fields,await pdf());allowed=false
  await assert.rejects(()=>a.original('draxton',item.id),(e:any)=>e.status===403)
})
test('el manifiesto rechaza campos privados, otra cuenta e identidad adulterada', () => {
  const m:ReportManifest={schema:1,cuenta:'draxton',id:reportIdentity('draxton',fields),...fields,nombreArchivo:reportStorageName('draxton',fields),size:30,createdAt:'2026-12-24T12:00:00.000Z',sha256:hashReport(Buffer.from('x')),itemId:'item_test',actorId:3} as any
  delete (m as any).requestId
  assert.equal(checkedManifest(m,'draxton').titulo,fields.titulo)
  assert.ok(!('actorId' in publicManifest(m)))
  for (const bad of [{...m,id:'f'.repeat(32)},{...m,sueldo:123},{...m,cuenta:'otra-cuenta'}])assert.throws(()=>checkedManifest(bad,'draxton'))
})
