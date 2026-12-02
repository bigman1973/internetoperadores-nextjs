import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveImputaciones } from '../lib/rentabilidad/imputaciones-store';
import { handleDraxtonPlaza } from '../lib/rentabilidad/draxton-plazas-server';
import { additiveSqlCheck, migrationNameValid } from './areas/check-migrations.mjs';

const config={effectiveFrom:'2026-10',revenueWeight:50,contractsWeight:50,scope:{telecomIO:true,internetDraxton:true},people:[]};
test('los dos escritores privados respetan readonly antes de conectar o verificar token',async()=>{
 const values={DATABASE_URL:'postgresql://io_staging_finanzas@fixture.invalid/io_staging_finanzas',FINANCE_STAGING_SANDBOX:'1',RENTABILIDAD_ENABLED:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',FINANCE_DEPLOYMENT_READ_ONLY:'1',IO_PRODUCTION_READ_ONLY:undefined};
 const before=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
 for(const [k,v] of Object.entries(values)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 try{
  await assert.rejects(()=>saveImputaciones('2026-10',config,'a'.repeat(64),'GUARDAR_IMPUTACIONES',3),(e:any)=>e.code==='RENTABILIDAD_READ_ONLY'&&e.status===403);
  await assert.rejects(()=>handleDraxtonPlaza({action:'GUARDAR',month:'2026-10',slot:{contractId:'00000000-0000-4000-8000-000000000001',level:'N1',dedication:100,monthlyCostCents:null,effectiveFrom:'2026-10',status:'PENDING'},simulationToken:'synthetic-token-never-valid',confirmation:'GUARDAR_PLAZA'},3),(e:any)=>e.code==='RENTABILIDAD_READ_ONLY'&&e.status===403);
 }finally{for(const [k,v]of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
test('migración privada nueva puramente aditiva con append-only y antitruncado',()=>{
 const name='20261202_121300_area3_imputaciones_privadas',sql=readFileSync(`prisma/migrations/${name}/migration.sql`,'utf8');
 assert(migrationNameValid(name));assert(additiveSqlCheck(sql,name));assert.match(sql,/BEFORE TRUNCATE ON rentabilidad_versiones_privadas/);assert.match(sql,/FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_no_truncate/);assert.doesNotMatch(sql,/ALTER TABLE rentabilidad_versiones\b/);
});
test('panel limpia privados tras401/403/404 y el coste AREA5 no se convierte automáticamente en manual',()=>{
 const ui=readFileSync('app/admin/rentabilidad/ReglasImputacion.tsx','utf8');
 assert.match(ui,/\[401,403,404\]/);assert.match(ui,/setData\(null\);setDraft\(null\);setCostTexts\(\{\}\)/);assert.match(ui,/p\.costSource==='MANUAL'\?p\.monthlyCostCents:null/);assert.doesNotMatch(ui,/percentageDraxton:p\.percentageDraxton/);
});
test('editor plazas protege generaciones de acciones distintas del contador GET',()=>{
 const ui=readFileSync('app/admin/clientes/ggcc/draxton/PlazasPendientes.tsx','utf8');
 assert.match(ui,/actionGeneration=useRef\(0\)/);assert.match(ui,/const seq=actionGeneration\.current/);assert.match(ui,/seq!==actionGeneration\.current\) return/);assert.match(ui,/finally \{if \(seq===actionGeneration\.current\) setBusy\(false\)/);
});
test('resumen usa el margen backend, no resta una bolsa sobre una contribución provisional',()=>{
 const ui=readFileSync('app/admin/rentabilidad/EscenarioPlantilla.tsx','utf8');assert.match(ui,/const after = knownCents\(afterPersonalCents\)/);assert.doesNotMatch(ui,/contribution - pool/);
 const parent=readFileSync('app/admin/rentabilidad/RentabilidadClient.tsx','utf8');assert.match(parent,/mode === 'real' && <EscenarioPlantilla/);assert.match(parent,/afterPersonalCents=\{report\.summary\?\.month\?\.afterPersonalCents/);
});
test('API de comisión sólo devuelve la proyección allowlist y nunca el lector privado completo',()=>{
 const api=readFileSync('app/api/admin/rentabilidad/draxton-comision/route.ts','utf8');assert.match(api,/reply\(publicDraxtonCommissionDto\(await readDraxtonCommission\(month, auth\.userId\)\)\)/);assert.doesNotMatch(api,/reply\(await readDraxtonCommission/);
});
