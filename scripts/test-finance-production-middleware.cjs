const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(require('node:path').resolve(__dirname,'../proxy.js'),'utf8').replace(/^import .+;\n/gm,'').replace('export async function proxy','async function proxy').replace('export const config','const config')+'\nthis.run=proxy;';
const ts=require('typescript');const policyModule={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require('node:path').resolve(__dirname,'../lib/m365-legacy-policy.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module:policyModule,exports:policyModule.exports,process:{env:{}}});
async function check(flags,path,method){const context={...policyModule.exports,runDraxtonPerformanceRoot:(_request,_part,callback)=>callback(),withDraxtonPerformancePhase:(_phase,callback)=>callback(),performance,Headers,URL,ADMIN_RENDER_SURFACE_HEADER:'x-test-render-surface',adminRenderSurface:()=> 'test',conciliarRuntimeConfigured:()=>null,highRiskApiRequirement:()=>null,hasAltaContractCapability:()=>false,process:{env:flags},Set,NextResponse:{json:(body,options)=>({body,...options}),next:()=>({status:200})}};vm.createContext(context);vm.runInContext(source,context);return context.run({method,nextUrl:{pathname:path,hostname:'www.internetoperadores.com'},cookies:{get:()=>null,getAll:()=>[]},headers:new Headers()});}
(async()=>{const flags={VERCEL_ENV:'production',FINANCE_DEPLOYMENT_READ_ONLY:'0',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1'};
for(const [path,method] of [['/api/cron/recordatorio-wizard','GET'],['/api/sync-facturas','GET'],['/api/admin/finanzas/sincronizar-onedrive','POST'],['/api/admin/nominas/sync','GET'],['/api/admin/peticiones/enviar-email','POST']]){assert.equal((await check(flags,path,method)).status,403);}
assert.equal((await check(flags,'/api/admin/finanzas/conciliacion/auto','POST')).status,409);
for(const path of ['/api/admin/finanzas/conciliacion-remesas','/api/admin/finanzas/conciliacion-remesas/importar-pdf','/api/admin/finanzas/conciliacion-remesas/importar-devoluciones','/api/admin/finanzas/clientes/ggcc-draxton','/api/admin/finanzas/tickets/fixture-id/conciliar'])assert.equal((await check(flags,path,'POST')).status,409);

const p2={...flags,FINANCE_BACKGROUND_SYNC_ENABLED:'1',FINANCE_ONEDRIVE_SYNC_ENABLED:'1',FINANCE_ISP_SYNC_ENABLED:'1'};
for(const path of ['/api/cron/finance-sync-worker','/api/cron/finance-sync-daily']){
 assert.equal((await check(flags,path,'GET')).status,403);
 assert.equal((await check(p2,path,'GET')).status,200);
 assert.equal((await check({...p2,VERCEL_ENV:'preview',FINANCE_STAGING_SANDBOX:'1'},path,'GET')).status,403);
 assert.equal((await check({...p2,FINANCE_DEPLOYMENT_READ_ONLY:'1'},path,'GET')).status,403);
}
// Main convierte fallos de la importación/autoridad viva en 503, nunca deja alcanzar el handler.
for(const method of ['GET','POST','PATCH'])assert.equal((await check(p2,'/api/admin/finanzas/sync-jobs',method)).status,503);
for(const path of ['/api/admin/finanzas/sincronizar-onedrive','/api/sync-facturas','/api/cron/recordatorio-wizard','/api/admin/peticiones/enviar-email'])assert.equal((await check(p2,path,'GET')).status,403);
assert.equal((await check(flags,'/api/auth/session','GET')).status,200);
assert.equal((await check(flags,'/api/admin/permisos','POST')).status,503); // Excepción readonly no salta la autoridad viva del propietario.
// No hay bloqueo financiero manual en el borde: llegaría a autorización viva.
// Al importar la política financiera el VM falla deliberadamente por no admitir I/O.
for(const path of ['/api/admin/finanzas/conciliacion-v2','/api/admin/finanzas/remesas/b6','/api/admin/finanzas/centros-coste/asignar']){
 assert.equal((await check(flags,path,'POST')).status,503);
}
assert.equal((await check({...flags,FINANCE_DEPLOYMENT_READ_ONLY:'1'},'/api/admin/finanzas/conciliacion-v2','POST')).status,403);
console.log('Límites dinámicos y auto-vínculos legacy comprobados sin red, BD ni ejecución de acciones financieras.');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
