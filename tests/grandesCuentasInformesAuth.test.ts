import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { NextRequest, NextResponse } from 'next/server'
import { ReportsError, assertReportsStage } from '../lib/grandes-cuentas-informes/core'
import { ZodError } from 'zod'
function harness() {
  let principal:any={id:3,activo:true,rol:'SUPER_ADMIN'},impersonation:any=null,unauthorized=false,reads=0,canonicalAllowed=true
  const capabilities: {area:string; capability:string; path:string}[] = []
  const deniedAreas = new Set<string>()
  const deniedOperations = new Set<string>()
  const sandbox:any={module:{exports:{}},exports:{},process:{env:{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging'}},
    require:(name:string)=>{
      if(name==='next/server')return{NextRequest,NextResponse}
      if(name==='next/navigation')return{redirect:(p:string)=>{throw new Error('REDIRECT '+p)}}
      if(name==='@/lib/prisma')return{prisma:{}}
      if(name==='@/lib/area4/live-admin')return{
        requireLiveArea4Admin:async()=>{reads++;return unauthorized?{response:NextResponse.json({},{status:401})}:{principal,session:{impersonation}}},
        requireArea4Capability:async(_:unknown,area:string,capability:string,path:string)=>{capabilities.push({area,capability,path});return canonicalAllowed&&!deniedAreas.has(area)&&!deniedOperations.has(area+':'+capability)?{ok:true,principal,session:{impersonation}}:{ok:false,response:NextResponse.json({},{status:403})}},
      }
      if(name==='@/lib/area4/policy')return{isArea4Owner:(p:any)=>p.activo&&p.rol==='SUPER_ADMIN'&&p.id===3}
      if(name==='@/lib/area4/section-registry')return{area4RegisteredSurface:(path:string)=>/\/ggcc\/(?:draxton\/informes|exagrid)$/.test(path)?{section:{areaCode:'admin.clientes.ggcc.'+path.split('/')[4]+(path.endsWith('/informes')?'.informes':'')},surface:{path}}:null}
      if(name==='./core')return{ReportsError,assertReportsStage:()=>assertReportsStage(sandbox.process.env),reportAccount:(value:string)=>{if(!/^[a-z][a-z0-9-]+$/.test(value))throw new ReportsError('cuenta');return value}}
      if(name==='zod')return{ZodError}
      throw new Error('unexpected import '+name)
    }}
  sandbox.exports=sandbox.module.exports
  vm.runInNewContext(ts.transpileModule(readFileSync('lib/grandes-cuentas-informes/auth.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox)
  return{api:sandbox.module.exports,env:sandbox.process.env,set:(p:any,i:any=null)=>{principal=p;impersonation=i},noSession:()=>{unauthorized=true},reads:()=>reads,capabilities,denyCanonical:()=>{canonicalAllowed=false},denyArea:(area:string)=>deniedAreas.add(area),denyOperation:(area:string,cap:string)=>deniedOperations.add(area+':'+cap)}
}
const get=()=>new NextRequest('https://staging.internetoperadores.com/api/admin/clientes/ggcc/draxton/informes/generar?formato=horas')
test('el acceso depende del principal vivo, no de un rol secundario o de una sesión antigua',async()=>{
  const h=harness();assert.equal((await h.api.requireReportsRequest(get())).id,3)
  h.set({id:7,activo:true,rol:'GERENTE'});assert.equal((await h.api.requireReportsRequest(get())).id,7)
  for(const p of [{id:3,activo:false,rol:'SUPER_ADMIN'},{id:8,activo:true,rol:'SUPER_ADMIN'},{id:8,activo:true,rol:'VISOR',roles:['SUPER_ADMIN','GERENTE']},{id:3,activo:true,rol:'TECNICO'}]){
    h.set(p);await assert.rejects(()=>h.api.requireReportsRequest(get()),(e:any)=>e.status===403)
  }
})
test('sin sesión no se lee ningún informe y las actuaciones se rechazan antes de resolver identidad',async()=>{
  const h=harness();h.noSession();await assert.rejects(()=>h.api.requireReportsRequest(get()),(e:any)=>e.status===401)
  for(const key of ['x-io-acting-session','x-io-impersonation-context','next-action']){
    const b=harness(),req=new NextRequest(get().url,{headers:{[key]:'invalid'}})
    await assert.rejects(()=>b.api.requireReportsRequest(req),(e:any)=>e.status===403);assert.equal(b.reads(),0)
  }
  const acting=harness();acting.set({id:3,activo:true,rol:'SUPER_ADMIN'},{actorId:3,targetId:8})
  await assert.rejects(()=>acting.api.requireReportsRequest(get()),(e:any)=>e.status===403)
})
test('subir PDF exige HTTPS, origen propio y modo de escritura',async()=>{
  const h=harness(),url=get().url
  const post=(origin:string,site='same-origin',target=url)=>new NextRequest(target,{method:'POST',headers:{origin,'sec-fetch-site':site}})
  assert.equal((await h.api.requireReportsRequest(post('https://staging.internetoperadores.com'))).id,3)
  for(const req of [post('https://evil.invalid'),post('https://staging.internetoperadores.com','cross-site'),post('http://staging.internetoperadores.com','same-origin',url.replace('https:','http:'))])await assert.rejects(()=>h.api.requireReportsRequest(req),(e:any)=>e.status===403)
  h.env.FINANCE_DEPLOYMENT_READ_ONLY='1';await assert.rejects(()=>h.api.requireReportsRequest(post('https://staging.internetoperadores.com')),(e:any)=>e.status===403)
})
test('producción no se puede habilitar por cabeceras o parámetros de navegador',async()=>{
  const h=harness();h.env.VERCEL_ENV='production'
  await assert.rejects(()=>h.api.requireReportsRequest(get()),(e:any)=>e.status===403);assert.equal(h.reads(),0)
})
test('errores no muestran SQL, tokens, costes ni respuestas privadas del proveedor',async()=>{
  const h=harness(),response=h.api.reportsErrorResponse(new Error('SQL secret salary token'))
  assert.equal(response.status,500);assert.ok(!(await response.text()).includes('secret'))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  assert.equal(response.headers.get('x-content-type-options'),'nosniff')
})
test('la lectura, exportación y subida exigen la capacidad canónica, no sólo el rol',async()=>{
  const h=harness();await h.api.requireReportsRequest(get());assert.equal(h.capabilities.at(-1)?.capability,'exportar')
  await h.api.requireReportsRequest(new NextRequest(get().url.replace('/generar?formato=horas','?modo=historico&cuenta=draxton')))
  assert.equal(h.capabilities.at(-1)?.capability,'lectura')
  await h.api.requireReportsRequest(new NextRequest(get().url,{method:'POST',headers:{origin:'https://staging.internetoperadores.com','sec-fetch-site':'same-origin'}}))
  assert.equal(h.capabilities.at(-1)?.capability,'escritura')
  h.denyCanonical();await assert.rejects(()=>h.api.requireReportsRequest(get()),(e:any)=>e.status===403)
})
test('otra gran cuenta requiere su autoridad nativa y un apartado registrado; no basta el permiso Draxton',async()=>{
  const h=harness();await h.api.requireReportsAccount(get(),'exagrid')
  assert.equal(h.capabilities.at(-1)?.area,'admin.clientes.ggcc.exagrid')
  assert.equal(h.capabilities.at(-1)?.path,'/admin/clientes/ggcc/exagrid')
  await assert.rejects(()=>h.api.requireReportsAccount(get(),'cuenta-ajena'),(e:any)=>e.status===403)
  await assert.rejects(()=>h.api.requireReportsAccount(get(),'../draxton'))
  h.denyArea('admin.clientes.ggcc.exagrid')
  await h.api.requireReportsRequest(get())
  await assert.rejects(()=>h.api.requireReportsAccount(get(),'exagrid'),(e:any)=>e.status===403)
})
test('ver PDF inline y descargar exigen exportación de la facade y de la cuenta; lectura no devuelve bytes',async()=>{
  const url='https://staging.internetoperadores.com/api/admin/clientes/ggcc/draxton/informes?modo=historico&cuenta=exagrid'
  for(const suffix of ['&informeId='+'a'.repeat(32),'&informeId='+'a'.repeat(32)+'&download=1']){
    const h=harness(), req=new NextRequest(url+suffix)
    await h.api.requireReportsAccount(req,'exagrid')
    assert.equal(h.capabilities.at(-1)?.area,'admin.clientes.ggcc.exagrid')
    assert.equal(h.capabilities.at(-1)?.capability,'exportar')
    h.denyOperation('admin.clientes.ggcc.exagrid','exportar')
    await h.api.requireReportsAccount(new NextRequest(url),'exagrid')
    await assert.rejects(()=>h.api.requireReportsAccount(req,'exagrid'),(e:any)=>e.status===403)
    const facade=harness();facade.denyOperation('admin.clientes.ggcc.draxton.informes','exportar')
    await facade.api.requireReportsRequest(new NextRequest(url))
    await assert.rejects(()=>facade.api.requireReportsRequest(req),(e:any)=>e.status===403)
  }
})
