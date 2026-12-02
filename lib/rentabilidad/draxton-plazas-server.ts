import { Prisma } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { assertRentabilidadConfiguration } from './store';
import { actorSchema, canonicalJson, monthSchema, moneyToCents, RentabilidadError, sourceHash } from './types';
import {
  appliedPlazaCost, buildDraxtonPlazasDTO, deriveN1Default, draxtonPlazaRequestSchema, draxtonSlotSchema,
  DRAXTON_PLAZAS_KIND, DRAXTON_PLAZAS_RULES, knownSum, metric, plazaKey, projectedStaffRate,
  type AssignmentBasis, type ContractBasis, type DraxtonSlotInput, type PlazaVersion,
} from './draxton-plazas';

type Tx = Prisma.TransactionClient;
const RULES_HASH = sourceHash({rules:DRAXTON_PLAZAS_RULES, current:'dashboard-current-6-payroll-mean-less-travel-v2', guards:'currentdate-all-weekly-assigned-plus-existing-module-rule-200-unassigned-mean-v3'});
export function assertDraxtonPlazasEnvironment(env: Record<string,string|undefined> = process.env) {
  assertRentabilidadConfiguration(env);
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.RENTABILIDAD_ENABLED !== '1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
}
async function verifyTransaction(tx: Tx, actorId: number) {
  assertDraxtonPlazasEnvironment(); actorSchema.parse(actorId);
  const identity = await tx.$queryRaw<Array<{db:string; usuario:string}>>(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`);
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED',404);
  const actor = await tx.$queryRaw<Array<{id:number}>>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`);
  if (actor.length !== 1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
}
function cap<T>(rows:T[], limit:number):T[] {if (rows.length >= limit) throw new RentabilidadError('PLAZAS_READ_CAP',409);return rows;}
function toCents(raw:unknown):number|null {
  if (raw === null || raw === undefined) return null;
  try {const n = Number(moneyToCents(String(raw)));return Number.isSafeInteger(n) ? n : null;} catch {return null;}
}
const iso = (value:unknown) => value == null ? null : value instanceof Date ? value.toISOString().slice(0,10) : String(value).slice(0,10);
function inMonth(start:unknown,end:unknown,month:string) {
  const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  return (!start || iso(start)! <= last) && (!end || iso(end)! >= `${month}-01`);
}
/** SELECT only, no employee names/PII outside memory, every dataset has a fail-closed cap. */
async function readSource(tx: Tx, month:string) {
  monthSchema.parse(month);
  const contracts = cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT id,codigo_contrato AS code,titulo AS title,tipo AS type,estado AS state,importe_mensual::text AS income,
      fecha_inicio_servicio AS start_service,fecha_inicio AS start,fecha_fin AS finish
    FROM contratos_draxton ORDER BY id LIMIT 101`),101);
  const ids = contracts.map(c => c.id);
  const suppliers = ids.length ? cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT id,contrato_cliente_id AS "contractId",importe_mensual::text AS amount,estado AS state,
      fecha_inicio_servicio AS start_service,fecha_inicio AS start,fecha_fin AS finish
    FROM contratos_proveedor_draxton WHERE contrato_cliente_id IN (${Prisma.join(ids)}) ORDER BY id LIMIT 501`),501) : [];
  const assignments = ids.length ? cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT p.id,p.contrato_draxton_id AS "contractId",p.empleado_id AS "staffKey",p.porcentaje_dedicacion AS dedication,
      p.nivel_tecnico AS level,p.rol AS role,p.activo AS active,p.fecha_inicio AS start,p.fecha_fin AS finish,e.coste_hora_actual::text AS hourly
    FROM personal_contratos_draxton p JOIN empleados e ON e.id=p.empleado_id
    WHERE p.contrato_draxton_id IN (${Prisma.join(ids)}) ORDER BY p.id LIMIT 501`),501) : [];
  const staffIds = [...new Set(assignments.map(a => a.staffKey))];
  const year = new Date().getFullYear(), sourceMonth = new Date().toISOString().slice(0,7);
  const payroll = staffIds.length ? cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT empleado_id AS "staffKey",anio AS year,mes AS month,coste_total_empresa::text AS company,gastos_desplazamiento::text AS travel
    FROM nominas WHERE empleado_id IN (${Prisma.join(staffIds)}) AND anio=${year} ORDER BY empleado_id,anio DESC,mes DESC LIMIT 10001`),10001) : [];
  const guards = ids.length ? cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT a.id,c.contrato_id AS "contractId",a.semana_inicio AS start,a.semana_fin AS finish,a.importe_semana::text AS amount
    FROM guardia_asignaciones a JOIN guardia_config c ON c.id=a.config_id
    WHERE c.contrato_id IN (${Prisma.join(ids)})
    ORDER BY a.semana_inicio,a.id LIMIT 1001`),1001) : [];
  const guardTariffs = ids.length ? cap(await tx.$queryRaw<any[]>(Prisma.sql`
    SELECT t.id,c.contrato_id AS "contractId",t.nivel AS level,t.importe_semana::text AS amount,t.fecha_desde AS start,t.fecha_hasta AS finish
    FROM guardia_tarifas t JOIN guardia_config c ON c.id=t.config_id
    WHERE c.contrato_id IN (${Prisma.join(ids)}) ORDER BY t.fecha_desde,t.id LIMIT 201`),201) : [];
  const privateTable=await tx.$queryRaw<Array<{tableName:string|null}>>(Prisma.sql`SELECT to_regclass('public.rentabilidad_versiones_privadas')::text AS "tableName" LIMIT 1`);
  const versions = privateTable[0]?.tableName ? cap(await tx.$queryRaw<PlazaVersion[]>(Prisma.sql`
    SELECT stable_key AS key,version,source_hash AS "sourceHash",payload
    FROM rentabilidad_versiones_privadas WHERE kind=${DRAXTON_PLAZAS_KIND} ORDER BY stable_key,version LIMIT 10001`),10001) : [];
  const active = contracts.filter(c => c.state === 'Activo' && inMonth(c.start_service ?? c.start,c.finish,month));
  const staff: AssignmentBasis[] = assignments.filter(a => a.active && active.some(c => c.id === a.contractId)).map(a => ({
    contractId:a.contractId,staffKey:a.staffKey,level:a.level,role:a.role,dedication:Number(a.dedication),hourlyRateCents:toCents(a.hourly),
    payroll:payroll.filter(p => p.staffKey === a.staffKey).map(p => ({month:`${p.year}-${String(p.month).padStart(2,'0')}`,companyCents:toCents(p.company),travelCents:toCents(p.travel)})),
  }));
  const basis:ContractBasis[] = active.map(c => {
    const notes=[`Ingreso firmado, no factura emitida. Coste actual del módulo: proveedores contratados activos + todas las asignaciones activas con proyección últimas 6 nóminas ${year} sin desplazamientos + guardias a fecha consulta. El mes seleccionado gobierna la vigencia de las plazas, no convierte el KPI actual en coste histórico real. Las plazas son sólo forecast.`];
    const providerCost=knownSum(suppliers.filter(p => p.contractId === c.id && p.state === 'Activo').map(p => toCents(p.amount)));
    const personalCost=knownSum(staff.filter(a => a.contractId === c.id).map(a => {
      const rate=projectedStaffRate(a,sourceMonth);if (rate.rate === null) notes.push('PENDIENTE: falta coste de una asignación; no se imputa cero.');
      if (a.dedication===0) return 0;
      if (!Number.isFinite(a.dedication) || a.dedication < 0 || a.dedication > 100) {notes.push('PENDIENTE: dedicación de asignación no válida.');return null;}
      return appliedPlazaCost(rate.rate,a.dedication);
    }));
    let guardCost:number|null=0;
    if (c.type === 'Guardias') {
      const end=new Date(), jan=new Date(end.getFullYear(),0,1);
      const elapsedMonths=end.getMonth()+1;
      const weeksElapsed=Math.ceil((end.getTime()-jan.getTime())/(7*24*60*60*1000));
      const assigned=guards.filter(g => g.contractId === c.id);
      const assignedCost=knownSum(assigned.map(g => toCents(g.amount)));
      const missing=Math.max(0,weeksElapsed-assigned.length);
      // Existing contratos/page.tsx business rule for unassigned guard weeks, NOT a payroll/N1 position cost.
      const unassignedWeeklyModuleRule=20000;
      guardCost=assignedCost===null ? null : Math.round((assignedCost + missing*unassignedWeeklyModuleRule)/elapsedMonths);
      notes.push(guardCost===null ? 'PENDIENTE: importe asignado de guardias no acreditado.' : 'ESTIMADO_KPI_ACTUAL: (guardias asignadas almacenadas + semanas transcurridas desde enero no asignadas × regla existente del módulo 200 EUR/semana) / meses transcurridos a fecha consulta; no coste real del mes seleccionado.');
    }
    return {contractId:c.id,code:c.code,title:c.title,current:metric(toCents(c.income),knownSum([providerCost,personalCost,guardCost]),'MODULO_CONTRATOS_INGRESO_FIRMADO_COSTE_PROYECCION_ESTIMADO'),notes:[...new Set(notes)]};
  });
  const defaultN1=deriveN1Default(active.map(c => ({contractId:c.id,title:c.title})),staff,sourceMonth);
  // Hash only: private source values never become DTO, receipt or logs.
  const templateHash=sourceHash(JSON.parse(JSON.stringify({month,kpiDate:new Date().toISOString().slice(0,10),contracts,suppliers,assignments,payroll,guards,guardTariffs,rulesHash:RULES_HASH})));
  return {basis,versions,defaultN1,templateHash,contracts,privateTablePresent:!!privateTable[0]?.tableName};
}
function dto(source:Awaited<ReturnType<typeof readSource>>, month:string, versions=source.versions) {
  // Keep historical/inactive slots in history, but never forecast a contract out of monthly scope.
  return buildDraxtonPlazasDTO(month,source.basis,versions.filter(v => source.basis.some(c => c.contractId===v.payload.slot?.contractId)),source.defaultN1);
}
function signingSecret():string {
  const secret=process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length<32) throw new RentabilidadError('PLAZAS_SIMULATION_SECRET_REQUIRED',503);
  return secret;
}
type Receipt = {schema:1; actorId:number; month:string; slot:DraxtonSlotInput & {id:string}; head:string; templateHash:string; rulesHash:string; nonce:string; expires:number};
export function signPlazaSimulation(receipt:Receipt, secret:string):string {
  const body=Buffer.from(canonicalJson(receipt)).toString('base64url');
  const signature=createHmac('sha256',secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}
export function verifyPlazaSimulation(token:string,secret:string,actorId:number,now=Date.now()):Receipt {
  try {
    const [body,signature,...extra]=token.split('.');if (!body || !signature || extra.length || token.length>8192) throw Error();
    const expected=createHmac('sha256',secret).update(body).digest();const actual=Buffer.from(signature,'base64url');
    if (actual.length!==expected.length || !timingSafeEqual(actual,expected)) throw Error();
    const receipt=JSON.parse(Buffer.from(body,'base64url').toString('utf8')) as Receipt;
    if (receipt.schema!==1 || receipt.actorId!==actorId || !Number.isSafeInteger(receipt.expires) || receipt.expires<now || receipt.expires>now+16*60*1000 || receipt.rulesHash!==RULES_HASH || !/^[a-f0-9]{64}$/.test(receipt.head) || !/^[a-f0-9]{64}$/.test(receipt.templateHash)) throw Error();
    monthSchema.parse(receipt.month);draxtonSlotSchema.parse(receipt.slot);if (!receipt.slot.id || !receipt.nonce) throw Error();return receipt;
  } catch {throw new RentabilidadError('PLAZAS_SIMULATION_INVALID_OR_EXPIRED',409);}
}
export async function getDraxtonPlazas(month:string,actorId:number) {
  assertDraxtonPlazasEnvironment();monthSchema.parse(month);
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx => {await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);await verifyTransaction(tx,actorId);return dto(await readSource(tx,month),month);},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000,maxWait:10000});
}
export async function handleDraxtonPlaza(raw:unknown,actorId:number) {
  assertDraxtonPlazasEnvironment();actorSchema.parse(actorId);const request=draxtonPlazaRequestSchema.parse(raw);
  if (request.action==='GUARDAR' && process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
  const secret=signingSecret();
  const receipt=request.action==='GUARDAR' ? verifyPlazaSimulation(request.simulationToken!,secret,actorId) : null;
  const slot={...request.slot,id:request.slot.id ?? receipt?.slot.id ?? randomUUID()};
  if (receipt && (receipt.month!==request.month || sourceHash(receipt.slot)!==sourceHash(slot))) throw new RentabilidadError('PLAZAS_SIMULATION_PAYLOAD_CHANGED',409);
  const requestHash=sourceHash({actorId,month:request.month,slot});
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx => {
    if (request.action==='SIMULAR') await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await verifyTransaction(tx,actorId);
    if (request.action==='GUARDAR') {
      const liveActor=await tx.$queryRaw<Array<{id:number}>>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE`);
      if (liveActor.length!==1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'rentabilidad:writer:v1'},0))::text AS locked LIMIT 1`);
    }
    const source=await readSource(tx,request.month);
    const allForSlot=source.versions.filter(v => v.key===plazaKey(slot.id));
    const latest=allForSlot.sort((a,b)=>b.version-a.version)[0];
    const replay=receipt && allForSlot.find(v => v.payload.simulationId===receipt.nonce && v.payload.requestHash===requestHash);
    if (replay) return {simulationToken:request.simulationToken,simulation:dto(source,request.month),saved:true,version:replay.version,idempotent:true,slot};
    if (!source.basis.some(c => c.contractId===slot.contractId)) throw new RentabilidadError('PLAZAS_CONTRACT_NOT_ACTIVE_IN_MONTH',403);
    if (latest && latest.payload.slot.contractId!==slot.contractId) throw new RentabilidadError('PLAZAS_CONTRACT_IMMUTABLE',409);
    if (request.slot.id && !latest && request.action==='SIMULAR') throw new RentabilidadError('PLAZAS_SLOT_NOT_FOUND',404);
    const current=dto(source,request.month);
    // Hash of all slots, including out-of-month/inactive history, detects concurrent amendments.
    const head=sourceHash(source.versions.map(v=>({key:v.key,version:v.version,sourceHash:v.sourceHash})).sort((a,b)=>a.key.localeCompare(b.key)||a.version-b.version));
    if (receipt && (receipt.head!==head || receipt.templateHash!==source.templateHash)) throw new RentabilidadError('PLAZAS_SOURCE_CHANGED_SIMULATE_AGAIN',409);
    const signed:Receipt=receipt ?? {schema:1,actorId,month:request.month,slot,head,templateHash:source.templateHash,rulesHash:RULES_HASH,nonce:randomUUID(),expires:Date.now()+15*60*1000};
    const payload={slot,rulesHash:RULES_HASH,templateHash:source.templateHash,requestHash,simulationId:signed.nonce,classification:'PRIVATE_PLANNED_POSITION_COST',source:'SA_SIMULATED_VACANCY',forecastOnly:true};
    const planned:PlazaVersion={key:plazaKey(slot.id),version:(latest?.version ?? 0)+1,sourceHash:sourceHash(payload),payload};
    const simulation=dto(source,request.month,[...source.versions,planned]);
    const simulationToken=receipt ? request.simulationToken! : signPlazaSimulation(signed,secret);
    if (request.action==='SIMULAR') return {simulationToken,simulation,saved:false,slot,before:current.group,templateHash:source.templateHash,rulesHash:RULES_HASH};
    if (!source.privateTablePresent) throw new RentabilidadError('PLAZAS_SCHEMA_REQUIRED',409);
    const constraints=await tx.$queryRaw<Array<{definition:string}>>(Prisma.sql`
      SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid='rentabilidad_versiones_privadas'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%kind%' LIMIT 10`);
    if (!constraints.some(c=>c.definition.includes("'draxtonVacancy'"))) throw new RentabilidadError('PLAZAS_SCHEMA_REQUIRED',409);
    // Authorised pending plan may have unknown cost. Persist null, never invent a zero or assign a person.
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO rentabilidad_versiones_privadas (id,kind,stable_key,version,source_hash,payload,actor_id,contrato_draxton_id)
      VALUES (${randomUUID()},${DRAXTON_PLAZAS_KIND},${planned.key},${planned.version},${planned.sourceHash},${JSON.stringify(payload)}::jsonb,${actorId},${slot.contractId})`);
    return {simulationToken,simulation,saved:true,version:planned.version,idempotent:false,slot};
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted,timeout:30000,maxWait:10000});
}
