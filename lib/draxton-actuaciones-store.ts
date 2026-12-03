import { Prisma } from '@prisma/client'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { verificarPermisoServer } from './permisos'
import { ACTUACIONES_AREA, type ActuacionRow, type ActuacionRate, type ActuacionDelivery, type ActuacionDraftInput, type ActuacionesData } from './draxton-actuaciones-contract'
import { buildActuacion, selectRate, pendingTotals, validateDate, eligibleForDelivery } from './draxton-actuaciones-core'
import { actuacionesPrivateDataAllowed, hasPrivateActuacionFields, prepareActuacionPrivateDraft, projectActuacionRow, projectActuacionRate, projectActuacionDeliverySummary, projectActuacionesMutation } from './draxton-actuaciones-privacy'

type Tx = Prisma.TransactionClient
export class ActuacionesError extends Error { constructor(message: string, public status = 400) { super(message) } }
export function assertActuacionesEnvironment(env: Record<string, string | undefined> = process.env) {
  const isStaging = env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'staging' && env.FINANCE_STAGING_SANDBOX === '1' && [undefined, '1'].includes(env.FINANCE_EXTERNAL_ACTIONS_DISABLED)
  const isProduction = env.VERCEL_ENV === 'production' && env.FINANCE_STAGING_SANDBOX !== '1' && env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1' && env.RENTABILIDAD_ENABLED === '1' && env.RENTABILIDAD_PRODUCTION_READ_ONLY === '1'
  let url: URL
  try { url = new URL(env.DATABASE_URL || '') } catch { throw new ActuacionesError('Destino de Actuaciones no disponible.', 404) }
  const stagingDb = isStaging && url.protocol === 'postgresql:' && url.username === 'io_staging_finanzas' && url.pathname === '/io_staging_finanzas'
  const productionDb = isProduction && url.protocol === 'postgresql:' && url.username === 'postgres' && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880' && url.pathname === '/railway'
  if (!stagingDb && !productionDb) throw new ActuacionesError('Destino de Actuaciones no disponible.', 404)
}

export function actuacionesAvailable() { try { assertActuacionesEnvironment(); return true } catch { return false } }
export function assertActuacionesWritable() {
  assertActuacionesEnvironment()
  if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1') throw new ActuacionesError('El despliegue está en solo lectura.', 403)
}
async function db() { assertActuacionesEnvironment(); return (await import('./prisma')).prisma }
export async function actuacionesPermissions(tx: Tx, actorId: number, write = false) {
  assertActuacionesEnvironment()
  const identity = await tx.$queryRaw<{db:string;usuario:string}[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`)
  const production = process.env.VERCEL_ENV === 'production'
  const expectedDb = production ? 'railway' : 'io_staging_finanzas'
  const expectedUser = production ? 'postgres' : 'io_staging_finanzas'
  if (identity[0]?.db !== expectedDb || identity[0]?.usuario !== expectedUser) throw new ActuacionesError('Destino de Actuaciones no disponible.',404)
  const actor = await tx.$queryRaw<{id:number}[]>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true LIMIT 1 ${write ? Prisma.sql`FOR SHARE` : Prisma.empty}`)
  if (actor.length !== 1) throw new ActuacionesError('No autorizado.',403)
  const p = await verificarPermisoServer(actorId, ACTUACIONES_AREA, undefined, tx)
  if (!p.lectura) throw new ActuacionesError('Sin permiso de lectura.',403)
  return p
}
async function canManagePrivateData(tx: Tx, actorId: number) {
  // Same transaction/snapshot as ACL and events. The write path has already
  // locked the actor row FOR SHARE; no session/browser role or extra role wins.
  const principal = await tx.usuarioAdmin.findUnique({ where: { id: actorId }, select: { id: true, activo: true, rol: true, roles: true } })
  if (!principal?.activo || principal.id !== actorId) throw new ActuacionesError('No autorizado.',403)
  return actuacionesPrivateDataAllowed(principal)
}
async function schemaReady(tx: Tx) {
  const found = await tx.$queryRaw<{ok:boolean}[]>(Prisma.sql`SELECT to_regclass('draxton_actuaciones_eventos') IS NOT NULL AS ok LIMIT 1`)
  if (!found[0]?.ok) throw new ActuacionesError('El esquema de Actuaciones está pendiente de preparar.',409)
}
export async function readActuacionesTransaction<T>(actorId: number, op: (tx: Tx) => Promise<T>) {
  return (await db()).$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`)
    await actuacionesPermissions(tx,actorId); await schemaReady(tx)
    return op(tx)
  }, { isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:60_000,maxWait:15_000 })
}
export async function latestActuaciones<T>(tx: Tx, kind: string): Promise<T[]> {
  const result:T[]=[]
  for (let offset=0;offset<=10_000;offset+=100) {
    const rows = kind==='tarifa'
      ? await tx.$queryRaw<{payload:T}[]>(Prisma.sql`SELECT payload FROM draxton_actuaciones_eventos WHERE kind='tarifa' ORDER BY version DESC LIMIT 100 OFFSET ${offset}`)
      : await tx.$queryRaw<{payload:T}[]>(Prisma.sql`SELECT payload FROM (SELECT DISTINCT ON (entity_key) entity_key,payload,created_at FROM draxton_actuaciones_eventos WHERE kind=${kind} ORDER BY entity_key,version DESC) heads ORDER BY entity_key LIMIT 100 OFFSET ${offset}`)
    result.push(...rows.map(r=>r.payload)); if(rows.length<100)return result
  }
  throw new ActuacionesError('Demasiados registros: se rechaza una lectura parcial.',409)
}
export async function appendActuacionEvent(tx:Tx,kind:string,key:string,version:number,payload:unknown,actorId:number) {
  await tx.$executeRaw(Prisma.sql`INSERT INTO draxton_actuaciones_eventos(id,kind,entity_key,version,payload,actor_id) VALUES(${randomUUID()}::uuid,${kind},${key},${version},${JSON.stringify(payload)}::jsonb,${actorId})`)
}
export async function readActuaciones(actorId:number,filters:{anio?:string;estado?:string;tecnico?:string}={}):Promise<ActuacionesData> {
  if (filters.anio && !/^(20\d{2})$/.test(filters.anio))throw new ActuacionesError('Año no válido.')
  if(filters.estado && !['pendiente','en_albaran','facturado','informativo'].includes(filters.estado))throw new ActuacionesError('Estado no válido.')
  return readActuacionesTransaction(actorId,async tx=>{
    const permissions=await actuacionesPermissions(tx,actorId)
    const privateData=await canManagePrivateData(tx,actorId)
    const [allRows,rates,deliveries,imports,staff,incidents]=await Promise.all([
      latestActuaciones<ActuacionRow>(tx,'actuacion'),latestActuaciones<ActuacionRate>(tx,'tarifa'),latestActuaciones<ActuacionDelivery>(tx,'albaran'),latestActuaciones<{status:string;initialImport?:ActuacionesData['initialImport']}>(tx,'importacion'),
      tx.empleado.findMany({where:{estado:'ACTIVO'},select:{id:true,nombreCompleto:true},orderBy:{nombreCompleto:'asc'},take:501}),
      tx.guardiaIncidencia.findMany({where:{config:{contratoId:'8d5e4790-cf71-4047-a286-9b0d6e6e8cef'}},select:{id:true,fechaHora:true,resumen:true},orderBy:{fechaHora:'desc'},take:200})
    ])
    if(staff.length>500)throw new ActuacionesError('Censo incompleto; se rechaza la lista.',409)
    // La regla de 03/12 prevalece también ante una fila histórica antigua pendiente.
    // Es una proyección informativa: no se borra ni reescribe el evento original.
    const publicRows=allRows.map(r=>r.fecha<'2026-01-01'&&r.estado==='pendiente'?{...r,estado:'informativo' as const}:r)
    const rows=publicRows.filter(r=>(!filters.anio||r.fecha.startsWith(filters.anio+'-'))&&(!filters.estado||r.estado===filters.estado)&&(!filters.tecnico||r.tecnicoId===filters.tecnico)).sort((a,b)=>b.fecha.localeCompare(a.fecha)||a.id.localeCompare(b.id))
    const imported=imports.find(item=>item.initialImport)?.initialImport
    const initialImport=imported?{status:imported.status,fileSha256:imported.fileSha256,year:imported.year,subtotalCents:imported.subtotalCents,fonolleresCents:imported.fonolleresCents,totalDeclaredCents:imported.totalDeclaredCents,historical:{minutes:imported.historical.minutes,contractMinutes:imported.historical.contractMinutes,valueCents:imported.historical.valueCents},roundingAdjustmentCents:imported.roundingAdjustmentCents,parkingReceiptPending:imported.parkingReceiptPending,rowsCount:imported.rowsCount,linkedUpdates:imported.linkedUpdates,newUpdates:imported.newUpdates}:undefined
    return {rows:rows.map(row=>projectActuacionRow(row,privateData)),rates:rates.sort((a,b)=>b.version-a.version).map(rate=>projectActuacionRate(rate,privateData)),deliveries:deliveries.sort((a,b)=>b.fecha.localeCompare(a.fecha)).map(projectActuacionDeliverySummary),tecnicos:staff.map(s=>({id:s.id,nombre:s.nombreCompleto||''})),incidencias:incidents.map(i=>({id:i.id,fecha:i.fechaHora.toISOString(),resumen:i.resumen.slice(0,140)})),permissions:{read:permissions.lectura,write:permissions.escritura,confirm:permissions.confirmar,export:permissions.exportar},canManagePrivateData:privateData,readOnly:process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||process.env.IO_PRODUCTION_READ_ONLY==='1',totals:pendingTotals(rows),importStatus:imports[0]?.status||'Carga inicial pendiente del Excel; no se han inventado datos.',...(initialImport?{initialImport}:{})}
  })
}
const requestSchema=z.string().uuid()
const idSchema=z.string().uuid()
const rateSchema=z.object({from:z.string(),hourCents:z.number().int().min(0).max(100_000_000),kmCents:z.literal(0).default(0),fixedCents:z.number().int().min(0).max(100_000_000),travelMode:z.enum(['pendiente','fijo_km','horas_km','fijo_horas_km']),notes:z.string().max(2000)}).strict()
function requirePermission(p:{escritura:boolean;confirmar:boolean;exportar:boolean},action:string) {
  if(!p.escritura)throw new ActuacionesError('Sin permiso de edición.',403)
  if(['albaran','facturar'].includes(action)&&!p.confirmar)throw new ActuacionesError('Sin permiso de confirmación.',403)
  if(action==='albaran'&&!p.exportar)throw new ActuacionesError('Sin permiso de exportación.',403)
}
function requestHash(raw:unknown):string { return createHash('sha256').update(JSON.stringify(raw)).digest('hex') }
export async function mutateActuaciones(actorId:number,raw:unknown) {
  assertActuacionesWritable()
  const body=z.object({action:z.enum(['guardar','tarifa','albaran','facturar']),requestId:requestSchema}).passthrough().parse(raw)
  const action=body.action
  const allowed:Record<string,string[]>={guardar:['action','requestId','id','expectedVersion','draft'],tarifa:['action','requestId','draft'],albaran:['action','requestId','selection'],facturar:['action','requestId','id','expectedVersion','facturaNumero']}
  if(Object.keys(body).some(k=>!allowed[action].includes(k)))throw new ActuacionesError('El comando contiene campos no esperados.')
  return (await db()).$transaction(async tx=>{
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'))`)
    assertActuacionesWritable();const p=await actuacionesPermissions(tx,actorId,true);requirePermission(p,action);await schemaReady(tx)
    const privateData=await canManagePrivateData(tx,actorId)
    const hash=requestHash(body),requestKey=actorId+':'+body.requestId
    const previous=await tx.$queryRaw<{payload:{hash:string;result:unknown}}[]>(Prisma.sql`SELECT payload FROM draxton_actuaciones_eventos WHERE kind='request' AND entity_key=${requestKey} LIMIT 1`)
    if(previous.length){if(previous[0].payload.hash!==hash)throw new ActuacionesError('La petición repetida tiene datos distintos.',409);return projectActuacionesMutation(previous[0].payload.result,privateData)}
    const [rates,rows]=await Promise.all([latestActuaciones<ActuacionRate>(tx,'tarifa'),latestActuaciones<ActuacionRow>(tx,'actuacion')])
    let result:unknown
    if(action==='tarifa'){
      if(!privateData&&body.draft&&typeof body.draft==='object'&&Object.prototype.hasOwnProperty.call(body.draft,'notes'))throw new ActuacionesError('Solo SUPER_ADMIN puede modificar campos privados.',403)
      const draft=rateSchema.parse(!privateData&&body.draft&&typeof body.draft==='object'?{...body.draft,notes:''}:body.draft) as Pick<ActuacionRate,'from'|'hourCents'|'kmCents'|'fixedCents'|'travelMode'|'notes'>;validateDate(draft.from)
      if(draft.from<'2025-05-01')throw new ActuacionesError('La vigencia inicial no puede ser anterior a 01/05/2025.')
      const rate:ActuacionRate={...draft,id:randomUUID(),version:Math.max(0,...rates.map(r=>r.version))+1,actorId,createdAt:new Date().toISOString()}
      await appendActuacionEvent(tx,'tarifa','tarifas',rate.version,rate,actorId);result={success:true,rate}
    }else if(action==='guardar'){
      const input=body.draft as ActuacionDraftInput
      if(!input||typeof input!=='object'||Array.isArray(input))throw new ActuacionesError('Faltan los campos de la actuación.')
      if(!privateData&&hasPrivateActuacionFields(input))throw new ActuacionesError('Solo SUPER_ADMIN puede modificar campos privados.',403)
      let old:ActuacionRow|undefined
      if(body.id){idSchema.parse(body.id);old=rows.find(r=>r.id===body.id);if(!old)throw new ActuacionesError('Actuación no encontrada.',404);if(old.estado!=='pendiente')throw new ActuacionesError('Una actuación en albarán o facturada no se puede modificar.',409);if(old.version!==body.expectedVersion)throw new ActuacionesError('La actuación ha cambiado. Recarga antes de guardar.',409)}
      const draft=prepareActuacionPrivateDraft(input,privateData,old)
      if(!draft.tecnicoId)throw new ActuacionesError('Selecciona un técnico de Personal.')
      const tecnico=await tx.empleado.findFirst({where:{id:draft.tecnicoId,estado:'ACTIVO'},select:{id:true,nombreCompleto:true}})
      if(!tecnico)throw new ActuacionesError('Técnico no disponible.')
      if(draft.incidenciaId){const found=await tx.guardiaIncidencia.findFirst({where:{id:draft.incidenciaId,config:{contratoId:'8d5e4790-cf71-4047-a286-9b0d6e6e8cef'}},select:{id:true}});if(!found)throw new ActuacionesError('Incidencia de guardia no válida.')}
      if(draft.aplicarTarifaVigente!==undefined&&typeof draft.aplicarTarifaVigente!=='boolean')throw new ActuacionesError('Selección de tarifa no válida.')
      const rate=old&&!draft.aplicarTarifaVigente?old.rate:selectRate(rates,draft.fecha)
      const row=buildActuacion(draft,rate,{id:tecnico.id,nombre:tecnico.nombreCompleto||''},old)
      if(row.fecha<'2026-01-01')throw new ActuacionesError('2023–2025 son históricos informativos, no pendientes de facturar.',409)
      // Los vínculos de importación son inmutables: un formulario no crea ni
      // cambia una ejecución de Actualizaciones ni permite cobrarla dos veces.
      if(input.actualizacionId!==undefined&&input.actualizacionId!==old?.actualizacionId)throw new ActuacionesError('El vínculo de Actualizaciones sólo se establece mediante la carga verificada.',403)
      if(old?.actualizacionId){row.actualizacionId=old.actualizacionId;if(row.tipo!=='actualizacion'||row.fecha!==old.fecha||row.minutos!==old.minutos)throw new ActuacionesError('La ejecución enlazada no se modifica desde Actuaciones.',409)}
      if(old?.roundingGroup&&(row.minutos!==old.minutos||row.hourRateCents!==old.hourRateCents||row.tipo!==old.tipo||row.gastoCents!==old.gastoCents||row.rate.fixedCents!==old.rate.fixedCents))throw new ActuacionesError('La línea pertenece a un cuadre importado; sus importes requieren un nuevo ensayo del conjunto.',409)
      // Identidad de tarifa congelada; editar horas no aplica retroactivamente una tarifa nueva.
      row.rate={...rate};row.createdAt=old?.createdAt||new Date().toISOString();row.updatedAt=new Date().toISOString()
      if(old?.roundingGroup){row.roundingGroup=old.roundingGroup;row.roundingAdjustmentCents=old.roundingAdjustmentCents;row.amountCents=old.amountCents}
      if(!privateData&&old){row.pagadoNomina=old.pagadoNomina;row.mesNomina=old.mesNomina;row.observaciones=old.observaciones;row.privateCost=old.privateCost;row.kmHundredths=old.kmHundredths}
      await appendActuacionEvent(tx,'actuacion',row.id,row.version,row,actorId);result={success:true,row}
    }else if(action==='albaran'){
      const selection=z.array(z.object({id:idSchema,version:z.number().int().positive()}).strict()).min(1).max(200).parse(body.selection)
      if(new Set(selection.map(s=>s.id)).size!==selection.length)throw new ActuacionesError('La selección contiene líneas duplicadas.')
      const lines=selection.map(s=>{const r=rows.find(r=>r.id===s.id);if(!r||r.version!==s.version||r.estado!=='pendiente')throw new ActuacionesError('La selección ha cambiado; no se genera ningún albarán.',409);if(!eligibleForDelivery(r))throw new ActuacionesError('Completa horas, tarifas y justificantes; los históricos no se incluyen en albaranes.',409);return r})
      const totalCents=lines.reduce((s,r)=>s+r.amountCents!,0);if(!Number.isSafeInteger(totalCents))throw new ActuacionesError('Importe total no válido.')
      const deliveries=await latestActuaciones<ActuacionDelivery>(tx,'albaran')
      const fecha=new Date().toISOString().slice(0,10),year=fecha.slice(0,4)
      const sequence=deliveries.filter(d=>d.numero.startsWith('BOR-DRAX-'+year+'-')).length+1
      const delivery:ActuacionDelivery={id:randomUUID(),version:1,numero:'BOR-DRAX-'+year+'-'+sequence.toString().padStart(5,'0'),fecha,estado:'borrador',lines:lines.map(r=>({...r})),totalCents,requestId:body.requestId,actorId,createdAt:new Date().toISOString()}
      await appendActuacionEvent(tx,'albaran',delivery.id,1,delivery,actorId)
      for(const r of lines){const next={...r,version:r.version+1,estado:'en_albaran' as const,albaranId:delivery.id,albaranNumero:delivery.numero,updatedAt:new Date().toISOString()};await appendActuacionEvent(tx,'actuacion',r.id,next.version,next,actorId)}
      result={success:true,delivery}
    }else{
      idSchema.parse(body.id);const numero=z.string().trim().min(1).max(80).regex(/^[\p{L}\p{N}\-_/ .]+$/u).parse(body.facturaNumero)
      const old=rows.find(r=>r.id===body.id);if(!old)throw new ActuacionesError('Actuación no encontrada.',404)
      if(old.version!==body.expectedVersion||old.estado!=='en_albaran')throw new ActuacionesError('Solo se puede registrar la factura de una actuación en albarán vigente.',409)
      const next:ActuacionRow={...old,version:old.version+1,estado:'facturado',facturaNumero:numero,updatedAt:new Date().toISOString()}
      await appendActuacionEvent(tx,'actuacion',next.id,next.version,next,actorId);result={success:true,row:next}
    }
    await appendActuacionEvent(tx,'request',requestKey,1,{hash,result,action},actorId)
    return projectActuacionesMutation(result,privateData)
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60_000,maxWait:15_000})
}
export async function readActuacionDelivery(actorId:number,id:string) {
  idSchema.parse(id)
  return readActuacionesTransaction(actorId,async tx=>{
    const p=await actuacionesPermissions(tx,actorId);if(!p.exportar)throw new ActuacionesError('Sin permiso de exportación.',403)
    const rows=await tx.$queryRaw<{payload:ActuacionDelivery}[]>(Prisma.sql`SELECT payload FROM draxton_actuaciones_eventos WHERE kind='albaran' AND entity_key=${id} ORDER BY version DESC LIMIT 1`)
    if(!rows[0])throw new ActuacionesError('Albarán no encontrado.',404)
    return rows[0].payload
  })
}
