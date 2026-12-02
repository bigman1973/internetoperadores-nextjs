import { Prisma } from '@prisma/client';
import { monthSchema, sourceHash, RentabilidadError } from './types';
import { payrollToCents, type ImputacionesCost } from './imputaciones';
import { assertImputacionesRuntime, type ImputacionesMonthContext } from './imputaciones-store';

export const DRAXTON_COSTE_MENSUAL_ENGINE = '2026-12-02.draxton-monthly-area5-provider-guard-v1';
// Existing GGCC business rule (contratos/page.tsx and draxton-plazas-server.ts), not a new wage assumption.
const UNASSIGNED_WEEKLY_MODULE_REFERENCE_CENTS = 20000;
type GuardWeek = { id:string; contractId:string; start:string; finish:string; amount:string|null };
export type DraxtonMonthlyCost = { externalCost:number|null; knownExternalCost:number; state:'ESTIMADO'|'REAL'|'PENDIENTE'; basis:string[]; sourceHash:string; commercialCommission: { externalAmount:number|null; internetAmount:number|null; contractedAmount:number|null; contracts:number; state:'ESTIMADO'|'PENDIENTE' } };
const iso=(v:unknown):string|null=>v==null?null:v instanceof Date?v.toISOString().slice(0,10):String(v).slice(0,10);
const normal=(v:unknown)=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const days=(a:string,b:string)=>Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000)+1;
const date=(v:number)=>new Date(v).toISOString().slice(0,10);
const cents=(v:unknown)=>{const text=payrollToCents(v);return text===null?null:Number(text);};
function bounds(month:string){monthSchema.parse(month);return {start:`${month}-01`,end:date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0))};}
function inMonth(row:any,month:string){const b=bounds(month),start=iso(row.fechaInicioServicio??row.fechaInicio),end=iso(row.fechaFin);return (!start||start<=b.end)&&(!end||end>=b.start);}
function guardCost(contract:any,month:string,weeks:GuardWeek[],notes:Set<string>):number|null{
  const b=bounds(month),contractStart=iso(contract.fechaInicioServicio??contract.fechaInicio),contractEnd=iso(contract.fechaFin);
  const first=contractStart&&contractStart>b.start?contractStart:b.start,last=contractEnd&&contractEnd<b.end?contractEnd:b.end;
  const firstDay=new Date(first+'T00:00:00Z'),weekday=(firstDay.getUTCDay()+6)%7;
  let total=0;
  for(let monday=firstDay.getTime()-weekday*86400000;monday<=Date.parse(last+'T00:00:00Z');monday+=7*86400000){
    const start=date(monday),finish=date(monday+6*86400000),from=start>first?start:first,to=finish<last?finish:last;
    const found=weeks.filter(w=>w.contractId===contract.id&&iso(w.start)===start);
    if(found.length>1){notes.add('PENDIENTE_GUARDIA_SEMANA_AMBIGUA');return null;}
    const stored=found.length?cents(found[0].amount):UNASSIGNED_WEEKLY_MODULE_REFERENCE_CENTS;
    if(stored===null){notes.add('PENDIENTE_IMPORTE_SEMANA_GUARDIA');return null;}
    if(found.length&&iso(found[0].finish)!==finish){notes.add('PENDIENTE_PERIODO_GUARDIA_NO_SEMANAL');return null;}
    notes.add(found.length?'GUARDIAS_SNAPSHOT_SEMANAL_DEVENGADO_POR_DIAS':'GUARDIAS_SIN_ASIGNACION_REFERENCIA_MODULO_200_EUR_SEMANA');
    total+=stored*days(from,to)/7;
  }
  return total;
}

/** Private in-memory input only. Output is an aggregate and hashes, never staff IDs or wages. */
export function calculateDraxtonMonthlyCost(ggcc:any[],month:string,costs:readonly ImputacionesCost[],weeks:GuardWeek[]):DraxtonMonthlyCost{
  monthSchema.parse(month);
  const basis=new Set<string>(['COSTE_EXTERNALIZACION_MODULO_DRAXTON;INTERNET_EXCLUIDO_YA_EN_COSTE_CANONICO','PROVEEDORES_CONTRATADOS_VIGENTES_REFERENCIA_ESTIMADA_NO_FACTURA','PERSONAL_EMPRESA_AREA5_CON_DEDICACION_GGCC_UNA_VEZ','ASIGNACIONES_VIGENTES_NO_ACREDITA_PLANTILLA_COMPLETA;PLAZAS_PENDIENTES_NO_AÑADIDAS']);
  const active=ggcc.filter(g=>normal(g.estado)==='activo'&&!/internet|teleco/.test(normal(g.tipo))&&inMonth(g,month));
  const privateCost=new Map(costs.map(c=>[c.employeeId,c]));
  let total=0,known=true;
  let externalCommission=0,internetCommission=0,commissionKnown=true,commissionContracts=0;
  const seenSuppliers=new Set<string>();
  for(const g of active){
    const suppliers=(g.contratosProveedor??[]).filter((p:any)=>normal(p.estado)==='activo'&&inMonth(p,month));
    for(const p of suppliers){
      if(!p.id||seenSuppliers.has(p.id)){known=false;commissionKnown=false;basis.add('PENDIENTE_PROVEEDOR_DUPLICADO_O_SIN_IDENTIDAD');continue;}seenSuppliers.add(p.id);
      const amount=cents(p.importeMensual);if(amount===null){known=false;basis.add('PENDIENTE_COSTE_PROVEEDOR');}else total+=amount;
      if(normal(p.proveedor).trim()==='empresa consultora'){commissionContracts++;if(amount===null)commissionKnown=false;else externalCommission+=amount;}
    }
    const seenAssignments=new Set<string>();
    for(const a of (g.personalAsignado??[]).filter((p:any)=>p.activo&&inMonth(p,month))){
      if(!a.id||seenAssignments.has(a.id)){known=false;basis.add('PENDIENTE_ASIGNACION_DUPLICADA_O_SIN_IDENTIDAD');continue;}seenAssignments.add(a.id);
      const pct=Number(a.porcentajeDedicacion);
      if(!Number.isFinite(pct)||pct<0||pct>100){known=false;basis.add('PENDIENTE_PORCENTAJE_ASIGNACION');continue;}
      if(pct===0)continue;
      const c=privateCost.get(a.empleadoId),value=c?.monthlyCostCents===null||c?.monthlyCostCents===undefined?null:Number(c.monthlyCostCents);
      if(value===null||!Number.isSafeInteger(value)||value<0||c?.percentageDraxton===null){known=false;basis.add('PENDIENTE_COSTE_PERSONAL_O_DEDICACION_TOTAL');continue;}
      total+=value*pct/100;basis.add(c?.costSource==='MANUAL'?'PERSONAL_MANUAL_ESTIMADO':c?.estimated?'PERSONAL_AREA5_REFERENCIA_MENSUAL_HASTA_MES_ESTIMADA':'PERSONAL_AREA5_NOMINA_EXACTA_MES');
    }
    if(/guardias/.test(normal(g.tipo))){const amount=guardCost(g,month,weeks,basis);if(amount===null)known=false;else total+=amount;}
    if(!iso(g.fechaInicioServicio??g.fechaInicio))basis.add('VIGENCIA_INICIO_NO_INFORMADA_REFERENCIA_MODULO_ACTIVO');
  }
  if(!active.length){known=false;basis.add('PENDIENTE_CENSO_EXTERNALIZACION_DRAXTON');}
  const externalCost=known?Math.round(total)/100:null;
  // Internet operating costs remain canonical. Its consultant component is reconciled by the consolidator.
  for(const g of ggcc.filter(g=>normal(g.estado)==='activo'&&/internet|teleco/.test(normal(g.tipo))&&inMonth(g,month))){
    for(const p of (g.contratosProveedor??[]).filter((p:any)=>normal(p.estado)==='activo'&&normal(p.proveedor).trim()==='empresa consultora'&&inMonth(p,month))){
      if(!p.id||seenSuppliers.has(p.id)){commissionKnown=false;continue;}seenSuppliers.add(p.id);commissionContracts++;
      const amount=cents(p.importeMensual);if(amount===null)commissionKnown=false;else internetCommission+=amount;
    }
  }
  const commercialCommission={externalAmount:commissionKnown?externalCommission/100:null,internetAmount:commissionKnown?internetCommission/100:null,contractedAmount:commissionKnown?(externalCommission+internetCommission)/100:null,contracts:commissionContracts,state:commissionKnown?'ESTIMADO' as const:'PENDIENTE' as const};
  const source=sourceHash({engine:DRAXTON_COSTE_MENSUAL_ENGINE,month,contracts:active,costs,weeks:weeks.filter(w=>{const b=bounds(month);return iso(w.start)!<=b.end&&iso(w.finish)!>=b.start;})});
  return {externalCost,knownExternalCost:Math.round(total)/100,state:known?'ESTIMADO':'PENDIENTE',basis:[...basis].sort(),sourceHash:sourceHash({source,commercialCommission}) ,commercialCommission};
}

/** Stage-only SELECT with living SA and database identity; no source values persist. */
export async function readDraxtonMonthlyCosts(month:string,actorId:number,ggcc:any[],contexts:Record<string,ImputacionesMonthContext>):Promise<Record<string,DraxtonMonthlyCost>>{
  assertImputacionesRuntime();monthSchema.parse(month);
  if(!Number.isSafeInteger(actorId)||actorId<=0)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    const identity=await tx.$queryRaw<{db:string;usuario:string}[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`);
    if(identity.length!==1||identity[0].db!=='io_staging_finanzas'||identity[0].usuario!=='io_staging_finanzas')throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
    const actor=await tx.$queryRaw<{id:number}[]>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`);
    if(actor.length!==1)throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
    const weeks:GuardWeek[]=[],year=Number(month.slice(0,4)),from=date(Date.UTC(year,0,1)-6*86400000),to=`${year}-12-31`;
    for(let offset=0;;offset+=500){
      const rows=await tx.$queryRaw<GuardWeek[]>(Prisma.sql`SELECT a.id,c.contrato_id AS "contractId",a.semana_inicio::text AS start,a.semana_fin::text AS finish,a.importe_semana::text AS amount FROM guardia_asignaciones a JOIN guardia_config c ON c.id=a.config_id WHERE a.semana_fin>=${from}::date AND a.semana_inicio<=${to}::date ORDER BY a.semana_inicio,a.id LIMIT 500 OFFSET ${offset}`);
      weeks.push(...rows);if(rows.length<500)break;if(offset>=10000)throw new RentabilidadError('DRAXTON_GUARD_COVERAGE_PENDING',409);
    }
    return Object.fromEntries(Object.entries(contexts).map(([m,ctx])=>[m,calculateDraxtonMonthlyCost(ggcc,m,ctx.costs,weeks)]));
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:60000,maxWait:15000});
}
