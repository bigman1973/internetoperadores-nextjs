import { Prisma } from '@prisma/client';
import { facturaEconomicaSQL } from '../finanzas/invoice-economic-filter';
import { canonicalReferences, assertRentabilidadReadIdentity } from './store';
import { withPrivateRentabilidadRead, type PrivateReadTx } from './private-read';
import { readImputacionesYearFromTransaction } from './imputaciones-store';
import type { ImputacionesConfig } from './imputaciones';
import { calculateDraxtonMonthlyCost } from './draxton-coste-mensual';
import { readProductionAnalyticalEnvelope } from './production-publication-read';
import { monthSchema, RentabilidadError, type RentabilidadInputs } from './types';

/** Match the existing native graph: dates/Decimals become JSON primitives before hashing. */
export function canonicalRentabilidadSources<T>(value:T):T { return JSON.parse(JSON.stringify(value)); }
async function pages<T>(op:(offset:number)=>Promise<T[]>,cap=100000):Promise<T[]> {
  const all:T[]=[];
  for(let offset=0;offset<=cap;offset+=500){const rows=await op(offset);all.push(...rows);if(all.length>cap)throw new RentabilidadError('RENTABILIDAD_SOURCE_COVERAGE_PENDING',409);if(rows.length<500)return all;}
  throw new RentabilidadError('RENTABILIDAD_SOURCE_COVERAGE_PENDING',409);
}
export async function readAnalyticalInputsFromTransaction(tx:PrivateReadTx):Promise<RentabilidadInputs> {
  const versions=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT kind,stable_key AS key,version,source_hash AS "sourceHash",payload,created_at AS "observedAt"
    FROM (SELECT DISTINCT ON(kind,stable_key) kind,stable_key,version,source_hash,payload,created_at
      FROM rentabilidad_versiones WHERE kind IN ('contract','product','tariffRule','costRule','externalCost','cost','reference','exception','decision')
      ORDER BY kind,stable_key,version DESC) latest ORDER BY kind,stable_key LIMIT 500 OFFSET ${offset}`));
  const byKind=(...kinds:string[])=>versions.filter(r=>kinds.includes(r.kind)).map(r=>({...r.payload,key:r.key,version:r.version,sourceHash:r.sourceHash}));
  const lines=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`SELECT id,payload FROM rentabilidad_lineas ORDER BY created_at,id LIMIT 500 OFFSET ${offset}`));
  let references=canonicalReferences(versions.filter(r=>r.kind==='reference').map(r=>({...r.payload,key:r.key,version:r.version,sourceHash:r.sourceHash,__referenceSeenAt:r.observedAt})));
  if(await assertRentabilidadReadIdentity(tx)==='production-read-only'){
    const envelope=await readProductionAnalyticalEnvelope(tx);
    if(envelope){const keys=new Set(envelope.references.map(r=>r.key));references=[...references.filter(r=>!keys.has(r.key)),...envelope.references];}
  }
  return {contracts:byKind('contract'),lines:lines.map(r=>({...r.payload,_id:r.id})),costs:byKind('cost','externalCost'),rules:byKind('tariffRule','costRule'),products:byKind('product'),runs:[],decisions:byKind('decision','exception'),references};
}
/** Caller owns a readonly transaction. Never persist/log inputs or extra: they include private in-memory costs. */
export async function prepareRentabilidadSourcesFromTransaction(tx:PrivateReadTx,month:string,approvedConfigOverride?:ImputacionesConfig) {
  monthSchema.parse(month);
  const year=Number(month.slice(0,4)),lookback=new Date(`${year-1}-01-01`),startYear=new Date(`${year}-01-01`);
  const inputs=await readAnalyticalInputsFromTransaction(tx);
  const invoices=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT fr.id,fr.proveedor,fr.cif,fr.num_factura AS "numFactura",fr.fecha::text AS fecha,fr.base,fr.concepto,fr.lineas_detalle AS "lineasDetalle",fr.datos_ocr_raw AS "datosOcrRaw"
    FROM facturas_recibidas fr WHERE ${facturaEconomicaSQL('fr')} AND fr.estado::text<>'RECHAZADA' AND fr.conflicto_identidad=false AND fr.fecha>=${lookback}
    ORDER BY fr.fecha,fr.id LIMIT 500 OFFSET ${offset}`));
  const contracts=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT id,codigo_contrato AS "codigoContrato",titulo,tipo,estado,importe_mensual::text AS "importeMensual",fecha_inicio_servicio AS "fechaInicioServicio",fecha_inicio AS "fechaInicio",fecha_fin AS "fechaFin",servicios_json AS "serviciosJson"
    FROM contratos_draxton ORDER BY id LIMIT 500 OFFSET ${offset}`),500);
  const suppliers=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT id,contrato_cliente_id AS "contractId",titulo,proveedor,cif_proveedor AS "cifProveedor",importe_mensual::text AS "importeMensual",estado,fecha_inicio_servicio AS "fechaInicioServicio",fecha_inicio AS "fechaInicio",fecha_fin AS "fechaFin",servicios_json AS "serviciosJson"
    FROM contratos_proveedor_draxton ORDER BY id LIMIT 500 OFFSET ${offset}`));
  const assignments=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT id,contrato_draxton_id AS "contractId",empleado_id AS "empleadoId",porcentaje_dedicacion::text AS "porcentajeDedicacion",activo,fecha_inicio AS "fechaInicio",fecha_fin AS "fechaFin"
    FROM personal_contratos_draxton ORDER BY id LIMIT 500 OFFSET ${offset}`));
  const payroll=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT empleado_id AS "employeeId",mes,anio,coste_total_empresa::text AS "costeTotalEmpresa",gastos_desplazamiento::text AS "gastosDesplazamiento"
    FROM nominas WHERE anio=${year} ORDER BY empleado_id,anio DESC,mes DESC,id LIMIT 500 OFFSET ${offset}`));
  const ggcc=canonicalRentabilidadSources(contracts.map(g=>({...g,contratosProveedor:suppliers.filter(p=>p.contractId===g.id),personalAsignado:assignments.filter(a=>a.contractId===g.id).map(a=>({...a,empleado:{id:a.empleadoId,nominas:payroll.filter(p=>p.employeeId===a.empleadoId)}}))})));
  const series=await tx.$queryRaw<any[]>(Prisma.sql`SELECT to_char(fecha,'YYYY-MM') AS month,serie_factura AS serie,sum(base)::text AS amount,count(*)::int AS rows FROM facturas WHERE fecha>=${startYear} AND (serie_factura LIKE 'AF/%' OR serie_factura LIKE 'F26%' OR serie_factura IN ('HTSP','ZOOM')) GROUP BY to_char(fecha,'YYYY-MM'),serie_factura ORDER BY month,serie LIMIT 1001`);
  if(series.length>1000)throw new RentabilidadError('RENTABILIDAD_SOURCE_COVERAGE_PENDING',409);
  const imputacionesByMonth=await readImputacionesYearFromTransaction(tx,month,approvedConfigOverride);
  const from=new Date(Date.UTC(year,0,1)-6*86400000).toISOString().slice(0,10),to=`${year}-12-31`;
  const weeks=await pages<any>(offset=>tx.$queryRaw<any[]>(Prisma.sql`
    SELECT a.id,c.contrato_id AS "contractId",a.semana_inicio::text AS start,a.semana_fin::text AS finish,a.importe_semana::text AS amount
    FROM guardia_asignaciones a JOIN guardia_config c ON c.id=a.config_id WHERE a.semana_fin>=${from}::date AND a.semana_inicio<=${to}::date ORDER BY a.semana_inicio,a.id LIMIT 500 OFFSET ${offset}`),10000);
  const draxtonCostsByMonth=Object.fromEntries(Object.entries(imputacionesByMonth).map(([m,ctx])=>[m,calculateDraxtonMonthlyCost(ggcc,m,ctx.costs,weeks)]));
  return {inputs,extra:{invoices:JSON.parse(JSON.stringify(invoices)),ggcc:JSON.parse(JSON.stringify(ggcc)),series,imputacionesByMonth,draxtonCostsByMonth}};
}
/** Native read/preparation only: never imported by HTTP GET/SSR report readers and never persists snapshots. */
export async function prepareProductionRentabilidadSources(month:string,actorId:number,approvedConfigOverride?:ImputacionesConfig) {
  return withPrivateRentabilidadRead(actorId,tx=>prepareRentabilidadSourcesFromTransaction(tx,month,approvedConfigOverride));
}
