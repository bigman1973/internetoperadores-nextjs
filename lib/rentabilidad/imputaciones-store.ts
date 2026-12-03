import { Prisma } from '@prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { assertRentabilidadConfiguration } from './store';
import { RentabilidadError, actorSchema, monthSchema, sourceHash } from './types';
import { resolvePersonalArea5Costs, type PersonalArea5Delivery } from './personal-area5-cost';
import { IMPUTACIONES_PRIVATE_KIND, IMPUTACIONES_PRIVATE_KEY, IMPUTACIONES_ENGINE, canonicalImputacionesConfig, defaultImputacionesConfig, completeImputacionesConfig, effectiveImputacionesVersion, validateImputacionesCensus, imputacionesChanges, calculateImputaciones, imputacionesLinesFromReport, imputacionesSimulationForReport, imputacionesPrivateFingerprint, draxtonPersonalCostsFingerprint, payrollToCents, sumDraxtonPercent,
  type ImputacionesConfig, type ImputacionesVersion, type ImputacionesCost, type ImputacionesStaff, type ImputacionesSimulation } from './imputaciones';

type Tx = Prisma.TransactionClient;
type ReadTx = Pick<Tx,'$queryRaw'>;
type Payroll = { employeeId: string; cost: string | null; month?: string };
type Assignment = { id: string; employeeId: string; percentage: string; contractId: string; title: string; code: string; type: string };
export type ImputacionesMonthContext = { config: ImputacionesConfig; costs: ImputacionesCost[]; fingerprint: string; draxtonPersonalFingerprint: string };
export function assertImputacionesRuntime(env: Record<string, string | undefined> = process.env): void {
  assertRentabilidadConfiguration(env);
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.RENTABILIDAD_ENABLED !== '1') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
}
async function database() { assertImputacionesRuntime(); return (await import('../prisma')).prisma; }
async function isolatedActor(tx: Tx, actorId: number, lock: boolean) {
  actorSchema.parse(actorId); assertImputacionesRuntime();
  const identity = await tx.$queryRaw<{ db: string; usuario: string }[]>(Prisma.sql`SELECT current_database() AS db,current_user AS usuario LIMIT 1`);
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  const actor = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 ${lock ? Prisma.sql`FOR SHARE` : Prisma.empty}`);
  if (actor.length !== 1) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED', 403);
}
async function readTransaction<T>(actorId: number, op: (tx: Tx) => Promise<T>) {
  const db = await database();
  return db.$transaction(async tx => { await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`); await isolatedActor(tx, actorId, false); return op(tx); }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60_000, maxWait: 15_000 });
}
async function readVersions(tx: ReadTx): Promise<ImputacionesVersion[]> {
  const available=await tx.$queryRaw<{available:boolean}[]>(Prisma.sql`SELECT to_regclass('rentabilidad_versiones_privadas') IS NOT NULL AS available LIMIT 1`);
  if(!available[0]?.available)return [];
  const result: ImputacionesVersion[] = [];
  for (let offset = 0;; offset += 100) {
    const rows = await tx.$queryRaw<{ id: string; version: number; actorId: number; createdAt: Date; payload: any }[]>(Prisma.sql`
      SELECT id,version,actor_id AS "actorId",created_at AS "createdAt",payload FROM rentabilidad_versiones_privadas
      WHERE kind=${IMPUTACIONES_PRIVATE_KIND} AND stable_key=${IMPUTACIONES_PRIVATE_KEY} ORDER BY version DESC,id DESC LIMIT 100 OFFSET ${offset}`);
    for (const r of rows) result.push({ id: r.id, version: r.version, actorId: r.actorId, createdAt: new Date(r.createdAt).toISOString(), config: canonicalImputacionesConfig(r.payload.config), changes: safeChangeFields(r.payload.changes), simulationToken: r.payload.simulationToken, requestHash: r.payload.requestHash, simulation: r.payload.simulation });
    if (rows.length < 100) break;
    if (offset >= 100_000) throw new RentabilidadError('IMPUTACIONES_HISTORY_COVERAGE_PENDING', 409);
  }
  return result;
}
/** Only recognised field descriptors; a historical payload must not inject salary text into GET history. */
export function safeChangeFields(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && /^(CONFIG_CREATED|effectiveFrom|revenueWeight|contractsWeight|scope\.(telecomIO|internetDraxton)|employee:[a-zA-Z0-9_-]{1,120}:(costChanged|classification|clientsPercentage|removed))$/.test(v)) : [];
}
async function staffCensus(tx: ReadTx): Promise<ImputacionesStaff[]> {
  const staff: ImputacionesStaff[] = [];
  for (let offset = 0;; offset += 100) {
    const rows = await tx.$queryRaw<ImputacionesStaff[]>(Prisma.sql`SELECT id,nombre_completo AS label FROM empleados ORDER BY id LIMIT 100 OFFSET ${offset}`);
    staff.push(...rows); if (rows.length < 100) break;
    if (staff.length >= 500) throw new RentabilidadError('IMPUTACIONES_CENSUS_COVERAGE_PENDING', 409);
  }
  if (staff.length > 500) throw new RentabilidadError('IMPUTACIONES_CENSUS_COVERAGE_PENDING', 409);
  return staff;
}
async function monthlySource(tx: ReadTx, month: string, staff: ImputacionesStaff[]) {
  const payroll: Payroll[] = [], assignments: Assignment[] = [];
  const start = `${month}-01`, end = new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5,7)), 0)).toISOString().slice(0,10);
  for (let offset = 0;; offset += 100) {
    const rows = await tx.$queryRaw<Payroll[]>(Prisma.sql`SELECT empleado_id AS "employeeId",coste_total_empresa::text AS cost,concat(anio,'-',lpad(mes::text,2,'0')) AS month FROM nominas WHERE anio=${Number(month.slice(0,4))} AND mes<=${Number(month.slice(5,7))} ORDER BY empleado_id,anio,mes,id LIMIT 100 OFFSET ${offset}`);
    payroll.push(...rows); if (rows.length < 100) break;
    if (offset >= 10_000) throw new RentabilidadError('IMPUTACIONES_PAYROLL_COVERAGE_PENDING', 409);
  }
  const deliveries: PersonalArea5Delivery[] = [];
  for (let offset = 0;; offset += 100) {
    const rows = await tx.$queryRaw<PersonalArea5Delivery[]>(Prisma.sql`
      SELECT entrega_a_cuenta_empleado_id AS "employeeId",to_char(fecha_operacion,'YYYY-MM') AS month,abs(importe)::text AS "costCents"
      FROM movimientos_bancarios
      WHERE entrega_a_cuenta_empleado_id IS NOT NULL AND tipo_entrega='coste_empresa'
        AND fecha_operacion >= (${month.slice(0,4)} || '-01-01')::date
        AND fecha_operacion < (${end}::date + INTERVAL '1 day')
      ORDER BY entrega_a_cuenta_empleado_id,fecha_operacion,id LIMIT 100 OFFSET ${offset}`);
    deliveries.push(...rows); if (rows.length < 100) break;
    if (offset >= 10_000) throw new RentabilidadError('IMPUTACIONES_DELIVERIES_COVERAGE_PENDING', 409);
  }
  for (let offset = 0;; offset += 100) {
    const rows = await tx.$queryRaw<Assignment[]>(Prisma.sql`
      SELECT p.id,p.empleado_id AS "employeeId",p.porcentaje_dedicacion::text AS percentage,p.contrato_draxton_id AS "contractId",c.titulo AS title,c.codigo_contrato AS code,c.tipo::text AS type
      FROM personal_contratos_draxton p JOIN contratos_draxton c ON c.id=p.contrato_draxton_id
      WHERE p.activo=true AND c.estado='Activo' AND (p.fecha_inicio IS NULL OR p.fecha_inicio<=${end}::date) AND (p.fecha_fin IS NULL OR p.fecha_fin>=${start}::date)
      AND (COALESCE(c.fecha_inicio_servicio,c.fecha_inicio) IS NULL OR COALESCE(c.fecha_inicio_servicio,c.fecha_inicio)<=${end}::date) AND (c.fecha_fin IS NULL OR c.fecha_fin>=${start}::date)
      ORDER BY p.empleado_id,p.id LIMIT 100 OFFSET ${offset}`);
    assignments.push(...rows); if (rows.length < 100) break;
    if (offset >= 10_000) throw new RentabilidadError('IMPUTACIONES_ASSIGNMENTS_COVERAGE_PENDING', 409);
  }
  const known = new Set(staff.map(s => s.id));
  return { payroll: payroll.filter(p => known.has(p.employeeId)), deliveries: deliveries.filter(p => known.has(p.employeeId)), assignments: assignments.filter(p => known.has(p.employeeId)) };
}
export function resolveImputacionesCosts(config: ImputacionesConfig, month: string, payroll: Payroll[], assignments: Assignment[], deliveries: PersonalArea5Delivery[] = []): ImputacionesCost[] {
  return resolvePersonalArea5Costs({ month, employeeIds: config.people.map(p => p.employeeId), payroll: payroll.map(r => ({ employeeId: r.employeeId, month: r.month ?? month, costCents: payrollToCents(r.cost) })), deliveries: deliveries.map(r => ({ ...r, costCents: payrollToCents(r.costCents) })), overrides: Object.fromEntries(config.people.map(p => [p.employeeId, p.monthlyCostCents])), overrideEffectiveFrom: config.effectiveFrom })
    .map(c => ({ ...c, percentageDraxton: sumDraxtonPercent(assignments.filter(a => a.employeeId === c.employeeId).map(a => a.percentage)) }));
}
function chooseConfig(versions: ImputacionesVersion[], staff: ImputacionesStaff[], month: string) {
  const effective = effectiveImputacionesVersion(versions, month);
  return effective ? completeImputacionesConfig(effective.config, staff) : defaultImputacionesConfig(staff, month);
}
export async function getImputacionesConfig(month: string, actorId: number) {
  monthSchema.parse(month);
  return readTransaction(actorId, async tx => {
    return getImputacionesConfigFromTransaction(tx,month);
  });
}
/** Uses only SELECT on the caller's already authenticated read-only transaction. */
export async function getImputacionesConfigFromTransaction(tx: ReadTx, month: string, preparedRequired=false) {
  monthSchema.parse(month);
    const [versions, staff] = await Promise.all([readVersions(tx), staffCensus(tx)]), config = chooseConfig(versions, staff, month);
    if (preparedRequired && !effectiveImputacionesVersion(versions,month)) throw new RentabilidadError('IMPUTACIONES_PRODUCTION_CONFIG_PENDING',409);
    const source = await monthlySource(tx, month, staff);
    const costs = new Map(resolveImputacionesCosts(config, month, source.payroll, source.assignments, source.deliveries).map(c => [c.employeeId, c])), labels = new Map(staff.map(s => [s.id, s.label]));
    return { month, currentConfig: { ...config, people: config.people.map(p => ({ ...p, label: labels.get(p.employeeId) ?? 'Empleado', monthlyCostCents: costs.get(p.employeeId)!.monthlyCostCents, costSource: costs.get(p.employeeId)!.costSource, costBasis: costs.get(p.employeeId)!.costBasis, sourceMonth: costs.get(p.employeeId)!.sourceMonth, estimated: costs.get(p.employeeId)!.estimated === true, percentageDraxton: costs.get(p.employeeId)!.percentageDraxton })) }, history: versions.slice(0,100).map(v => ({ id: v.id, version: v.version, effectiveFrom: v.config.effectiveFrom, actorId: v.actorId, createdAt: v.createdAt, changes: v.changes })), headVersion: versions.reduce((n,v) => Math.max(n,v.version),0) };
}
/** Sólo coste/hash privado para rebuild; nunca se mete el contexto en el payload del informe. */
export async function readImputacionesYear(month: string, actorId: number): Promise<Record<string, ImputacionesMonthContext>> {
  monthSchema.parse(month);
  return readTransaction(actorId, async tx => {
    return readImputacionesYearFromTransaction(tx,month);
  });
}
/** SELECT-only native graph. Private context must never be persisted or logged. */
export async function readImputacionesYearFromTransaction(tx: ReadTx, month: string, approvedConfigOverride?: ImputacionesConfig): Promise<Record<string,ImputacionesMonthContext>> {
  monthSchema.parse(month);
    // Native approved preview only: do not depend on a private table being installed.
    // GET keeps its separate preparedRequired guard and cannot reach this override.
    const [versions, staff] = await Promise.all([approvedConfigOverride ? Promise.resolve([] as ImputacionesVersion[]) : readVersions(tx), staffCensus(tx)]), result: Record<string, ImputacionesMonthContext> = {};
    const override = approvedConfigOverride ? canonicalImputacionesConfig(approvedConfigOverride) : null;
    if (override) validateImputacionesCensus(override, staff);
    for (let i=1;i<=12;i++) {
      const m = `${month.slice(0,4)}-${String(i).padStart(2,'0')}`, config = override ?? chooseConfig(versions,staff,m), source = await monthlySource(tx,m,staff), costs: ImputacionesCost[] = JSON.parse(JSON.stringify(resolveImputacionesCosts(config,m,source.payroll,source.assignments,source.deliveries)));
      result[m] = { config, costs, fingerprint: sourceHash({ effective: imputacionesPrivateFingerprint(config,costs), assignments: source.assignments, payroll: source.payroll }), draxtonPersonalFingerprint: draxtonPersonalCostsFingerprint(costs) };
    }
    return result;
}
async function sourceBasis(tx: Tx, month: string) {
  const snapshots = await tx.$queryRaw<{ id: string; version: number; sourceHash: string; payload: any }[]>(Prisma.sql`SELECT id,version,source_hash AS "sourceHash",payload FROM rentabilidad_snapshots WHERE month=${month} AND kind IN ('PROYECCION','CIERRE') ORDER BY (kind='PROYECCION') DESC,version DESC,created_at DESC,id DESC LIMIT 1`);
  const contracts: any[] = [], heads: any[] = [], lineHeads: any[] = [], invoiceHeads: any[] = [], ggccHeads: any[] = [];
  for (let offset=0;;offset+=500) {
    const rows = await tx.$queryRaw<{ kind: string; key: string; sourceHash: string; payload: any }[]>(Prisma.sql`
      SELECT kind,stable_key AS key,source_hash AS "sourceHash",payload FROM (
        SELECT DISTINCT ON (kind,stable_key) kind,stable_key,source_hash,payload FROM rentabilidad_versiones
        WHERE kind IN ('contract','cost','externalCost','costRule','tariffRule','decision','exception') ORDER BY kind,stable_key,version DESC
      ) current ORDER BY kind,stable_key LIMIT 500 OFFSET ${offset}`);
    heads.push(...rows.map(r=>({kind:r.kind,key:r.key,sourceHash:r.sourceHash})));
    contracts.push(...rows.filter(r=>r.kind==='contract').map(r=>({...r.payload,contractCode:r.payload.contractCode??r.payload.codigoContratoIsp})));
    if(rows.length<500)break;
  }
  for (let offset=0;;offset+=500) {
    const rows = await tx.$queryRaw<{ id:string; sourceHash:string }[]>(Prisma.sql`SELECT id,source_hash AS "sourceHash" FROM rentabilidad_lineas ORDER BY id LIMIT 500 OFFSET ${offset}`);
    lineHeads.push(...rows); if(rows.length<500)break;
  }
  const lookback = `${Number(month.slice(0,4))-1}-01-01`;
  for (let offset=0;;offset+=500) {
    const rows = await tx.$queryRaw<{ id:number; hash:string }[]>(Prisma.sql`SELECT id,md5(jsonb_build_array(proveedor,cif,num_factura,fecha,base,concepto,lineas_detalle,datos_ocr_raw,estado,conflicto_identidad)::text) AS hash FROM facturas_recibidas WHERE fecha>=${lookback}::date ORDER BY id LIMIT 500 OFFSET ${offset}`);
    invoiceHeads.push(...rows); if(rows.length<500)break;
  }
  for (let offset=0;;offset+=500) {
    const rows = await tx.$queryRaw<{ id:string; hash:string }[]>(Prisma.sql`SELECT id,md5(jsonb_build_array(codigo_contrato,titulo,tipo,estado,importe_mensual,fecha_inicio_servicio,fecha_inicio,fecha_fin)::text) AS hash FROM contratos_draxton ORDER BY id LIMIT 500 OFFSET ${offset}`);
    ggccHeads.push(...rows); if(rows.length<500)break;
  }
  const supplierHeads:any[]=[];
  for(let offset=0;;offset+=500){
    const rows=await tx.$queryRaw<{id:string;hash:string}[]>(Prisma.sql`SELECT id,md5(jsonb_build_array(contrato_cliente_id,titulo,proveedor,cif_proveedor,importe_mensual,estado,fecha_inicio_servicio,fecha_inicio,fecha_fin,servicios_json)::text) AS hash FROM contratos_proveedor_draxton ORDER BY id LIMIT 500 OFFSET ${offset}`);
    supplierHeads.push(...rows);if(rows.length<500)break;
  }
  const series = await tx.$queryRaw<any[]>(Prisma.sql`SELECT to_char(fecha,'YYYY-MM') AS month,serie_factura AS serie,sum(base)::text AS amount,count(*)::int AS rows FROM facturas WHERE fecha>=${`${month.slice(0,4)}-01-01`}::date AND (serie_factura LIKE 'AF/%' OR serie_factura LIKE 'F26%' OR serie_factura IN ('HTSP','ZOOM')) GROUP BY to_char(fecha,'YYYY-MM'),serie_factura ORDER BY month,serie LIMIT 1001`);
  if(series.length>1000)throw new RentabilidadError('IMPUTACIONES_SOURCE_COVERAGE_PENDING',409);
  return { snapshot: snapshots[0] ?? null, contracts, currentHash: sourceHash({ heads,lineHeads,invoiceHeads,ggccHeads,supplierHeads,series }) };
}
function tokenSecret() {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32) throw new RentabilidadError('IMPUTACIONES_TOKEN_UNAVAILABLE', 503);
  return secret;
}
export function signImputacionesToken(commitment: unknown, secret: string): string { return createHmac('sha256',secret).update(sourceHash({ namespace: IMPUTACIONES_ENGINE,commitment })).digest('hex'); }
export function equalImputacionesToken(a: string, b: string): boolean { return /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }
export function imputacionesRequestHash(month:string, config:ImputacionesConfig, actorId:number) { return sourceHash({month,config:canonicalImputacionesConfig(config),actorId}); }
export function findImputacionesReplay(versions:ImputacionesVersion[], token:string, requestHash:string):ImputacionesVersion|null {
  const replay=versions.find(v=>v.simulationToken===token);
  if(replay && replay.requestHash!==requestHash)throw new RentabilidadError('IMPUTACIONES_TOKEN_CONFLICT',409);
  return replay??null;
}
async function prepareSimulation(tx:Tx,month:string,config:ImputacionesConfig,actorId:number,versions:ImputacionesVersion[],staff:ImputacionesStaff[]) {
  validateImputacionesCensus(config,staff);
  if(config.effectiveFrom>month)throw new RentabilidadError('IMPUTACIONES_EFFECTIVE_AFTER_MONTH',400);
  const source=await monthlySource(tx,month,staff), costs=resolveImputacionesCosts(config,month,source.payroll,source.assignments,source.deliveries), basis=await sourceBasis(tx,month);
  const lines=imputacionesLinesFromReport(basis.snapshot?.payload,config,basis.contracts);
  const notes=basis.snapshot?['SIMULACION_SOBRE_SNAPSHOT_ACTUAL: cambios económicos sin rebuild no sustituyen esa foto.']:['SNAPSHOT_ACTUAL_NO_DISPONIBLE'];
  const simulation=imputacionesSimulationForReport(calculateImputaciones(config,month,costs,lines,notes),basis.snapshot?.payload);
  const hasDraxtonCost=costs.some(c=>c.percentageDraxton===null||c.percentageDraxton>0);
  const snapshotDraxtonHash=basis.snapshot?.payload?.consolidated?.sourcePrivate?.draxtonPersonalHash;
  const draxtonCostPending=hasDraxtonCost&&snapshotDraxtonHash!==draxtonPersonalCostsFingerprint(costs);
  if(draxtonCostPending&&basis.snapshot?.payload?.mode!=='contratado'&&basis.snapshot?.payload?.summary?.consolidated){
    simulation.state='PENDIENTE';
    simulation.totals.contributionCents=null;
    simulation.totals.afterPersonalCents=null;
    simulation.totals.afterMarginPct=null;
    simulation.notes.push('COSTE_DRAXTON_PENDIENTE_RECALCULO: el snapshot no acredita el coste personal Draxton de esta simulación. La bolsa/top10 son simulables, pero el margen anterior no incorpora ese impacto. Guardar la versión no lo desbloquea: recalcula el mes para obtener el nuevo consolidado.');
  }
  const commitment={month,actorId,config,staff,source,costs,currentSourceHash:basis.currentHash,snapshot:basis.snapshot?{id:basis.snapshot.id,version:basis.snapshot.version,sourceHash:basis.snapshot.sourceHash}:null,configHead:versions.map(v=>({id:v.id,version:v.version,effectiveFrom:v.config.effectiveFrom,hash:sourceHash(v.config)}))};
  return {simulationToken:signImputacionesToken(commitment,tokenSecret()),simulation};
}
export async function simulateImputaciones(month:string,raw:unknown,actorId:number) {
  monthSchema.parse(month);const config=canonicalImputacionesConfig(raw);
  return readTransaction(actorId,async tx=>{const [versions,staff]=await Promise.all([readVersions(tx),staffCensus(tx)]);return prepareSimulation(tx,month,config,actorId,versions,staff);});
}
async function assertPrivateSchema(tx:Tx) {
  const available=await tx.$queryRaw<{available:boolean}[]>(Prisma.sql`SELECT to_regclass('rentabilidad_versiones_privadas') IS NOT NULL AS available LIMIT 1`);
  if(!available[0]?.available)throw new RentabilidadError('IMPUTACIONES_PRIVATE_SCHEMA_PENDING',409);
  const rows=await tx.$queryRaw<{definition:string}[]>(Prisma.sql`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid=to_regclass('rentabilidad_versiones_privadas') AND contype='c' AND pg_get_constraintdef(oid) LIKE '%kind%' ORDER BY conname LIMIT 20`);
  if(!rows.length||rows.some(r=>!r.definition.includes(`'${IMPUTACIONES_PRIVATE_KIND}'`)))throw new RentabilidadError('IMPUTACIONES_PRIVATE_SCHEMA_PENDING',409);
}
export async function saveImputaciones(month:string,raw:unknown,simulationToken:string,confirmation:string,actorId:number) {
  monthSchema.parse(month);const config=canonicalImputacionesConfig(raw);
  if(process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1')throw new RentabilidadError('RENTABILIDAD_READ_ONLY',403);
  if(confirmation!=='GUARDAR_IMPUTACIONES')throw new RentabilidadError('IMPUTACIONES_CONFIRMATION_REQUIRED',400);
  if(!/^[a-f0-9]{64}$/.test(simulationToken))throw new RentabilidadError('IMPUTACIONES_TOKEN_REQUIRED',400);
  const db=await database();
  try { return await db.$transaction(async tx=>{
    await isolatedActor(tx,actorId,true);
    // Mismo lock que los writers actuales: snapshot/import/versiones no pueden competir.
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'rentabilidad:writer:v1'},0))::text AS locked LIMIT 1`);
    const versions=await readVersions(tx),requestHash=imputacionesRequestHash(month,config,actorId),replay=findImputacionesReplay(versions,simulationToken,requestHash);
    if(replay)return {saved:true,version:replay.version,simulation:replay.simulation};
    const staff=await staffCensus(tx),prepared=await prepareSimulation(tx,month,config,actorId,versions,staff);
    if(!equalImputacionesToken(simulationToken,prepared.simulationToken))throw new RentabilidadError('IMPUTACIONES_TOKEN_CONFLICT',409);
    // Guardar reglas no acredita datos faltantes: conserva simulación PENDIENTE y sus nulls.
    await assertPrivateSchema(tx);
    const head=versions.slice().sort((a,b)=>b.version-a.version)[0]??null,version=(head?.version??0)+1,id=randomUUID();
    const payload={config,simulationToken,requestHash,simulation:prepared.simulation,changes:imputacionesChanges(head?.config??null,config),costSourceBasis:'EXACT_MONTH_AREA5_OR_DATED_MONTHLY_AREA5_REFERENCE_OR_RECURRENT_MANUAL_ESTIMATE'};
    await tx.$executeRaw(Prisma.sql`INSERT INTO rentabilidad_versiones_privadas (id,kind,stable_key,version,source_hash,payload,actor_id) VALUES (${id},${IMPUTACIONES_PRIVATE_KIND},${IMPUTACIONES_PRIVATE_KEY},${version},${sourceHash(payload)},${JSON.stringify(payload)}::jsonb,${actorId})`);
    return {saved:true,version,simulation:prepared.simulation};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:60_000,maxWait:15_000});
  } catch(error) {
    if(error instanceof RentabilidadError)throw error;
    if((error as {code?:string})?.code==='P2034')throw new RentabilidadError('IMPUTACIONES_TOKEN_CONFLICT',409);
    // No errores SQL, payloads ni salarios fuera de este servicio.
    throw new RentabilidadError('IMPUTACIONES_SAVE_UNAVAILABLE',503);
  }
}
