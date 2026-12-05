import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { parsePersonalLibroQuery, summarizeMonthlyPersonalSource, selectPersonalStaffCandidates, PersonalSourceError, type PersonalMonthlyPrivateSource } from '../lib/rentabilidad/isp-libro-personal-source';
const fixture = (patch:Partial<PersonalMonthlyPrivateSource> = {}):PersonalMonthlyPrivateSource => ({month:'2026-10',
  staff:[{id:'fixture-a',nombreCompleto:'David Fixture'},{id:'fixture-b',nombreCompleto:'Esteve Fixture'}],
  payroll:[{empleadoId:'fixture-a',costeTotalEmpresa:'11.25'},{empleadoId:'fixture-b',costeTotalEmpresa:'2.00'}],
  assignments:[{empleadoId:'fixture-a',porcentajeDedicacion:'4'},{empleadoId:'fixture-a',porcentajeDedicacion:'7.5'}],assignmentsComplete:true,...patch});
const cents = (d:string,e:string,p:string) => {
  const scaled = BigInt(p.replace('.','')), decimal = p.includes('.') ? p.split('.')[1].length : 0;
  const scale = BigInt(100) * BigInt(10) ** BigInt(decimal);
  return ((BigInt(d) * (scale-scaled) + BigInt(e)*scale + scale/BigInt(2))/scale).toString();
};
test('sólo bolsa conjunta, porcentaje exacto sumado y coste total empresa del mes', () => {
  const output = summarizeMonthlyPersonalSource(fixture());
  assert.equal(output.state,'AVAILABLE'); assert.equal(output.percentageAlreadyDraxton,'11.5');
  assert.equal(output.combinedPoolCents,cents('1125','200','11.5')); assert.equal(output.payrollsAvailable,2);
  const json=JSON.stringify(output); for(const forbidden of ['costeDavid','costeEsteve','costeTotalEmpresa','nombreCompleto','fixture-a','fixture-b','11.25']) assert.ok(!json.includes(forbidden),forbidden);
  assert.equal(output.allocationState,'PENDING_FULL_BOOK_LINES');
});
test('coste cero explícito válido, no confundir con ausencia', () => { const input=fixture({payroll:[{empleadoId:'fixture-a',costeTotalEmpresa:0},{empleadoId:'fixture-b',costeTotalEmpresa:0}]}); assert.equal(summarizeMonthlyPersonalSource(input).combinedPoolCents,'0'); });
test('sin asignaciones cubiertas porcentaje cero, no valor 9 por defecto', () => { assert.equal(summarizeMonthlyPersonalSource(fixture({assignments:[]})).percentageAlreadyDraxton,'0'); });
test('porcentajes decimales y conjunto exacto hasta 100', () => { assert.equal(summarizeMonthlyPersonalSource(fixture({assignments:[{empleadoId:'fixture-a',porcentajeDedicacion:'99.99'},{empleadoId:'fixture-a',porcentajeDedicacion:'0.01'}]})).percentageAlreadyDraxton,'100'); });
for(const amount of [null,-1,'not-money','NaN',Infinity,true]) test(`coste privado inválido ${String(amount)} no produce bolsa ni componente`, () => { const input=fixture(); input.payroll=[{empleadoId:'fixture-a',costeTotalEmpresa:amount as any},input.payroll[1]]; const output=summarizeMonthlyPersonalSource(input); assert.equal(output.state,'PENDING'); assert.equal(output.combinedPoolCents,null); assert.equal(output.payrollsAvailable,1); });
test('falta nómina exacta no usa promedio ni mes anterior', () => { const output=summarizeMonthlyPersonalSource(fixture({payroll:[]})); assert.equal(output.payrollsAvailable,0); assert.equal(output.combinedPoolCents,null); });
test('dos candidatos David no elige por nombre ni orden', () => { const input=fixture(); input.staff=[...input.staff,{id:'fixture-c',nombreCompleto:'David Other'}]; const output=summarizeMonthlyPersonalSource(input); assert.equal(output.employeeIdentitiesResolved,1); assert.equal(output.combinedPoolCents,null); });
test('dos nóminas del empleado no gana la última', () => { const input=fixture(); input.payroll=[...input.payroll,input.payroll[0]]; assert.equal(summarizeMonthlyPersonalSource(input).combinedPoolCents,null); });
test('inventario de asignación incompleto no acredita porcentaje', () => { const output=summarizeMonthlyPersonalSource(fixture({assignmentsComplete:false})); assert.equal(output.percentageAlreadyDraxton,null); assert.equal(output.combinedPoolCents,null); });
test('dedicación mayor100 pendiente, nunca bolsa negativa por ella', () => { const output=summarizeMonthlyPersonalSource(fixture({assignments:[{empleadoId:'fixture-a',porcentajeDedicacion:'101'}]})); assert.equal(output.combinedPoolCents,null); });
test('Lorena y otros empleados no cambian bolsa', () => { const input=fixture(); input.staff=[...input.staff,{id:'fixture-l',nombreCompleto:'Lorena Fixture'}]; input.payroll=[...input.payroll,{empleadoId:'fixture-l',costeTotalEmpresa:'12345'}]; assert.deepEqual(summarizeMonthlyPersonalSource(input),summarizeMonthlyPersonalSource(fixture())); });
test('consulta cerrada válida y errores fijos sin privados', () => { assert.equal(parsePersonalLibroQuery(new URLSearchParams('personal=libro&month=2026-11')),'2026-11'); for(const qs of ['personal=other&month=2026-11','personal=libro&month=2027-01','personal=libro&month=2026-11&month=2026-10','personal=libro&month=2026-11&salary=private','personal=libro']) assert.throws(()=>parsePersonalLibroQuery(new URLSearchParams(qs)),(e:any)=>e instanceof PersonalSourceError&&e.code==='PERSONAL_QUERY_INVALID'&&!e.message.includes('private')); });
const transpile=(file:string)=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
class FixedError extends Error {constructor(public code:string,public status:number){super(code);}}
async function reader(patch:any={}) {
  const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging',...patch.env}; let imports=0; const queries:any[]=[]; let readonly=0;
  const tx={$executeRaw:async(sql:any)=>{assert.equal(sql.text,'SET TRANSACTION READ ONLY');readonly++;},$queryRaw:async(sql:any)=>{
    queries.push(sql); assert.match(sql.text,/LIMIT \d+/);
    if(sql.text.includes('current_database')) return patch.tenant??[{db:'io_staging_finanzas',usuario:'io_staging_finanzas',readonly:'on'}];
    if(sql.text.includes('usuarios_admin'))return patch.actor??[{id:3}];
    if(sql.text.includes('FROM empleados'))return patch.staff??fixture().staff;
    if(sql.text.includes('FROM nominas'))return patch.payroll??fixture().payroll;
    if(sql.text.includes('personal_contratos_draxton'))return patch.assignments??fixture().assignments;
    throw Error('UNEXPECTED_QUERY');
  }};
  const mod={exports:{} as any};
  vm.runInNewContext(transpile('lib/rentabilidad/isp-libro-personal-reader.ts'),{module:mod,exports:mod.exports,process:{env},Date,require:(name:string)=>{
    if(name==='@prisma/client')return {Prisma:{sql:(parts:TemplateStringsArray,...values:any[])=>({text:parts.join('?'),values}),join:(values:any[])=>values,TransactionIsolationLevel:{RepeatableRead:'FIXTURE_RR'}}};
    if(name==='./store')return {assertRentabilidadConfiguration:()=>{if(env.VERCEL_ENV==='production'||patch.configDenied)throw new FixedError('RENTABILIDAD_STAGING_REQUIRED',404);}};
    if(name==='./types')return {RentabilidadError:FixedError};
    if(name==='./isp-libro-personal-source')return {summarizeMonthlyPersonalSource,selectPersonalStaffCandidates};
    if(name==='../prisma'){imports++;return {prisma:{$transaction:async(fn:any,options:any)=>{assert.equal(options.isolationLevel,'FIXTURE_RR');return fn(tx);}}};}
    throw Error('UNEXPECTED_IMPORT');
  },fetch:()=>{throw Error('NO_NETWORK');}});
  try { const result=await mod.exports.readMonthlyPersonalLibro(patch.month??'2026-10',patch.actorId??3); return {result,imports,queries,readonly,error:null}; }
  catch(error){return {result:null,imports,queries,readonly,error:error as FixedError};}
}
test('lector real ejecuta sólo SELECT y SET READ ONLY, devuelve agregado y cero escrituras', async()=>{const r=await reader();assert.equal(r.error,null);assert.equal(r.readonly,1);assert.equal(r.queries.length,5);assert.equal(r.result.businessWrites,0);assert.equal(r.result.snapshotWrites,0);assert.equal(r.result.individualPayrollsReturned,false);assert.equal(r.result.combinedPoolCents,summarizeMonthlyPersonalSource(fixture()).combinedPoolCents);assert.ok(r.queries[3].text.includes('anio=2026'));assert.ok(r.queries[4].text.includes('p.activo=true'));});
for(const patch of [{env:{VERCEL_ENV:'production'}},{env:{VERCEL_GIT_COMMIT_REF:'main'}},{configDenied:true},{month:'2027-01'},{actorId:0}])test(`guardia previa ${JSON.stringify(patch)} sin import de BD`,async()=>{const r=await reader(patch);assert.ok(r.error);assert.equal(r.imports,0);assert.equal(r.queries.length,0);});
for(const tenant of [{db:'railway',usuario:'io_staging_finanzas',readonly:'on'},{db:'io_staging_finanzas',usuario:'postgres',readonly:'on'},{db:'io_staging_finanzas',usuario:'io_staging_finanzas',readonly:'off'}])test(`tenant vivo rechazado ${tenant.db}/${tenant.usuario}/${tenant.readonly}`,async()=>{const r=await reader({tenant:[tenant]});assert.equal(r.error!.status,404);assert.equal(r.queries.length,1);});
test('actor vivo no válido no llega a empleados o nóminas',async()=>{const r=await reader({actor:[]});assert.equal(r.error!.status,403);assert.equal(r.queries.length,2);});
test('consulta de ruta requiere autenticación existente antes de leer personal',async()=>{
  for(const denied of [true,false]){
    let reads=0,reports=0;const mod={exports:{} as any};
    vm.runInNewContext(transpile('app/api/admin/rentabilidad/route.ts'),{module:mod,exports:mod.exports,require:(name:string)=>{
      if(name==='next/server')return {NextResponse:{json:(body:any,options:any={})=>({body,status:options.status??200})}};
      if(name==='zod')return {z};
      if(name==='@/lib/rentabilidad/mayorista-store')return {assertMayoristaRuntime:()=>{throw Error('UNEXPECTED_MAYORISTA_BRANCH');}};
      if(name==='@/lib/rentabilidad/mayorista')return {assertMayoristaSession:()=>{throw Error('UNEXPECTED_MAYORISTA_BRANCH');},parseMayoristaQuery:()=>{throw Error('UNEXPECTED_MAYORISTA_BRANCH');}};
      if(name==='@/lib/rentabilidad/types')return {RentabilidadError:FixedError};
      if(name==='@/lib/rentabilidad/auth')return {requireRentabilidadAdmin:async()=>denied?{error:{status:403}}:{userId:3}};
      if(name==='./_shared')return {failure:()=>({status:500}),reply:(body:any,status=200)=>({body,status}),parseQuery:()=>({}),viewReport:async()=>{reports++;return {};}};
      if(name==='@/lib/rentabilidad/isp-libro-personal-source')return {parsePersonalLibroQuery,PersonalSourceError};
      if(name==='@/lib/rentabilidad/isp-libro-personal-reader')return {readMonthlyPersonalLibro:async(month:string,id:number)=>{reads++;assert.equal(id,3);return {month};}};
      throw Error('UNEXPECTED_IMPORT');
    }});
    const result=await mod.exports.GET({nextUrl:new URL('https://fixture.invalid/api/admin/rentabilidad?personal=libro&month=2026-10')});assert.equal(result.status,denied?403:200);assert.equal(reads,denied?0:1);assert.equal(reports,0);
    if(!denied){const invalid=await mod.exports.GET({nextUrl:new URL('https://fixture.invalid/api/admin/rentabilidad?personal=libro&month=2026-10&salary=secret')});assert.equal(invalid.status,400);assert.equal(reads,1);}
  }
});
test('panel sólo GET, no recálculos, no salarios individuales ni escritura',()=>{const source=fs.readFileSync('app/admin/rentabilidad/PersonalLibro.tsx','utf8');assert.ok(source.includes("method:'GET'"));for(const forbidden of ['/recalculate','costeDavidCentimos','costeEsteveCentimos','costeTotalEmpresa','method:\'POST\''])assert.ok(!source.includes(forbidden));assert.ok(source.includes('siguen pendientes de las líneas completas'));});

test('apellidos antes del nombre: token exacto en cualquier posición, misma bolsa',()=>{const input=fixture();input.staff=[{id:'fixture-a',nombreCompleto:'Apellido David Otro'},{id:'fixture-b',nombreCompleto:'Apellido Esteve'}];assert.deepEqual(summarizeMonthlyPersonalSource(input),summarizeMonthlyPersonalSource(fixture()));});
test('Davidson no es David por parecido de texto',()=>{const input=fixture();input.staff=[{id:'fixture-a',nombreCompleto:'Davidson Fixture'},input.staff[1]];assert.equal(summarizeMonthlyPersonalSource(input).state,'PENDING');});
test('una sola persona con ambos tokens no cuenta como dos empleados',()=>{const input=fixture();input.staff=[{id:'fixture-a',nombreCompleto:'David Esteve Fixture'}];const result=summarizeMonthlyPersonalSource(input);assert.equal(result.employeeIdentitiesResolved,1);assert.equal(result.combinedPoolCents,null);});

test('David y Dávid compiten en el mismo universo normalizado, no falsa unicidad SQL',async()=>{const staff=[...fixture().staff,{id:'fixture-c',nombreCompleto:'Dávid Other'}];assert.equal(selectPersonalStaffCandidates(staff).length,3);const r=await reader({staff});assert.equal(r.error,null);assert.equal(r.result.state,'PENDING');assert.equal(r.result.employeeIdentitiesResolved,1);assert.equal(r.result.combinedPoolCents,null);assert.ok(!r.queries[2].text.includes('WHERE'));assert.ok(r.queries[2].text.includes('LIMIT 501'));});
test('censo de empleados truncado no llega a nóminas ni acredita candidato único',async()=>{const staff=Array.from({length:501},(_,i)=>({id:`fixture-${i}`,nombreCompleto:'Other Fixture'}));const r=await reader({staff});assert.equal(r.error!.status,409);assert.equal(r.queries.length,3);assert.equal(r.result,null);});
