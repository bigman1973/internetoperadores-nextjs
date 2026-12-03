import { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import type { ActuacionRow, ActuacionRate } from './draxton-actuaciones-contract'
import { actuacionesPrivateDataAllowed } from './draxton-actuaciones-privacy'
import { ActuacionesError, assertActuacionesWritable, actuacionesPermissions, readActuacionesTransaction, latestActuaciones, appendActuacionEvent } from './draxton-actuaciones-store'
import { prepareActuacionesImport, assertActuacionesImportReadFingerprint, assertActuacionesImportReceipt, DRAXTON_IMPORT_FILE_SHA256, type ActuacionesImportPlan, type ActuacionesImportExecution, type ActuacionesImportStaff, type ActuacionesImportReceipt } from './draxton-actuaciones-import'

type Tx = Prisma.TransactionClient
const IMPORT_KEY = 'excel:20261203:' + DRAXTON_IMPORT_FILE_SHA256
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export interface PreparedNativeActuacionesImport { actorId: number; plan: ActuacionesImportPlan; eventsFingerprint: string; nativeHash: string }
export interface NativeActuacionesImportResult { success: true; nativeHash: string; planHash: string; receiptHash: string; rowsCreated: number; updatesCreated: number; updatesLinked: number; ratesCreated: number; importEventsCreated: number; replay: boolean; rolledBack: boolean; subtotalCents: number }

async function requireImportActor(tx: Tx, actorId: number, write: boolean) {
  const permissions = await actuacionesPermissions(tx, actorId, write)
  const principal = await tx.usuarioAdmin.findUnique({ where: { id: actorId }, select: { id: true, activo: true, rol: true, roles: true } })
  if (!principal || principal.id !== actorId || !actuacionesPrivateDataAllowed(principal) || !permissions.escritura || !permissions.confirmar) throw new ActuacionesError('La carga verificada requiere SUPER_ADMIN principal activo y permisos de edición/confirmación.', 403)
}
async function readNativeInputs(tx: Tx) {
  const executions: ActuacionesImportExecution[] = []
  for (let offset = 0; offset <= 10_000; offset += 200) {
    const page = await tx.$queryRaw<ActuacionesImportExecution[]>(Prisma.sql`SELECT id,fecha,tecnico_id AS "tecnicoId",tecnico_nombre AS "tecnicoNombre",nivel_tecnico AS "nivelTecnico",horas_dedicadas AS "horasDedicadas",tipo,descripcion,total_imputado AS "totalImputado" FROM actualizaciones_ejecuciones WHERE fecha >= DATE '2023-01-01' AND fecha < DATE '2027-01-01' ORDER BY id LIMIT 200 OFFSET ${offset}`)
    executions.push(...page)
    if (page.length < 200) break
    if (offset === 10_000) throw new ActuacionesError('Lectura de Actualizaciones incompleta.', 409)
  }
  // El Excel registra trabajos de 2026 de personal que hoy puede estar de baja.
  // El vínculo histórico no reactiva al empleado ni crea una persona/plaza.
  const staff: ActuacionesImportStaff[] = await tx.empleado.findMany({ select: { id: true, nombreCompleto: true }, orderBy: { id: 'asc' }, take: 501 })
  if (staff.length > 500) throw new ActuacionesError('Censo de técnicos incompleto.', 409)
  const [rows, rates] = await Promise.all([latestActuaciones<ActuacionRow>(tx, 'actuacion'), latestActuaciones<ActuacionRate>(tx, 'tarifa')])
  const heads: { id: string; kind: string; key: string; version: number; payload: unknown }[] = []
  for (let offset = 0; offset <= 20_000; offset += 200) {
    const page = await tx.$queryRaw<typeof heads>(Prisma.sql`SELECT id::text,kind,entity_key AS key,version,payload FROM draxton_actuaciones_eventos ORDER BY kind,entity_key,version,id LIMIT 200 OFFSET ${offset}`)
    heads.push(...page)
    if (page.length < 200) break
    if (offset === 20_000) throw new ActuacionesError('Lectura del manifiesto incompleta.', 409)
  }
  const importedRates = new Set(rows.filter(row => row.source?.fileSha256 === DRAXTON_IMPORT_FILE_SHA256).map(row => row.rate.version))
  if (importedRates.size > 1) throw new ActuacionesError('Tarifas importadas incoherentes.', 409)
  const rateVersion = importedRates.size ? [...importedRates][0] : Math.max(0, ...rates.map(rate => rate.version)) + 1
  return { executions, staff, rows, rates, heads, rateVersion, eventsFingerprint: sha(heads) }
}
async function prepareInside(tx: Tx, actorId: number, bytes: Uint8Array): Promise<PreparedNativeActuacionesImport> {
  const input = await readNativeInputs(tx)
  const plan = prepareActuacionesImport(bytes, input.executions, input.staff, input.rows, { rateVersion: input.rateVersion })
  const eventsFingerprint = input.eventsFingerprint
  return { actorId, plan, eventsFingerprint, nativeHash: sha({ actorId, planHash: plan.hash, eventsFingerprint }) }
}
/** Caller-owned transaction; keeps the same live identity/ACL checks and opens no connection. */
export async function prepareNativeActuacionesImportFromTransaction(tx: Tx, actorId: number, bytes: Uint8Array): Promise<PreparedNativeActuacionesImport> {
  await requireImportActor(tx, actorId, false)
  return prepareInside(tx, actorId, bytes)
}
/** No HTTP route calls this publisher. Only the exact XLSX and prepared manifest are accepted. */
export async function prepareNativeActuacionesImport(actorId: number, bytes: Uint8Array) {
  return readActuacionesTransaction(actorId, async tx => { await requireImportActor(tx, actorId, false); return prepareInside(tx, actorId, bytes) })
}
export async function persistPreparedActuacionesImport(tx: Tx, actorId: number, bytes: Uint8Array, prepared: PreparedNativeActuacionesImport): Promise<NativeActuacionesImportResult> {
  assertActuacionesWritable()
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'))`)
  await requireImportActor(tx, actorId, true)
  // El bloqueo advisory nativo serializa este módulo; el aislamiento Serializable
  // protege la lectura de ejecuciones y aborta conflictos de serialización.
  // No se abre LOCK TABLE en la barrera global de origen ISP ni se reintenta.
  const input = await readNativeInputs(tx)
  if (prepared.actorId !== actorId || prepared.eventsFingerprint !== input.eventsFingerprint || prepared.nativeHash !== sha({ actorId, planHash: prepared.plan.hash, eventsFingerprint: prepared.eventsFingerprint })) throw new ActuacionesError('El manifiesto o los eventos han cambiado; no se aplica la carga.', 409)
  assertActuacionesImportReadFingerprint(prepared.plan, input.executions, input.staff, input.rows)
  const native = await prepareInside(tx, actorId, bytes)
  if (native.nativeHash !== prepared.nativeHash) throw new ActuacionesError('La preparación ya no coincide con las fuentes nativas.', 409)
  const previous = await tx.$queryRaw<{ payload: { receipt: ActuacionesImportReceipt } }[]>(Prisma.sql`SELECT payload FROM draxton_actuaciones_eventos WHERE kind='importacion' AND entity_key=${IMPORT_KEY} ORDER BY version DESC LIMIT 1`)
  const plan = native.plan
  const result: NativeActuacionesImportResult = { success: true, nativeHash: native.nativeHash, planHash: plan.hash, receiptHash: plan.receipt.receiptHash, rowsCreated: 0, updatesCreated: 0, updatesLinked: plan.initialImport.linkedUpdates, ratesCreated: 0, importEventsCreated: 0, replay: plan.replay, rolledBack: false, subtotalCents: plan.initialImport.subtotalCents }
  if (previous.length) { assertActuacionesImportReceipt(plan, previous[0].payload.receipt); return result }
  if (plan.replay || !plan.rateToCreate || plan.rowsToCreate.length !== 33) throw new ActuacionesError('La carga y su recibo no son atómicos; no se escriben datos.', 409)
  if (plan.rateToCreate.version !== input.rateVersion || input.rates.some(rate => rate.id === plan.rateToCreate!.id)) throw new ActuacionesError('La versión de tarifa ha cambiado.', 409)
  for (const execution of plan.newExecutions) {
    // Do not set salary, cost, contract imputation or payroll fields. Native defaults
    // are preserved, and the three proposals are included in the immutable receipt.
    await tx.actualizacionEjecucion.create({ data: { id: execution.id, fecha: new Date(execution.fecha + 'T00:00:00.000Z'), tecnicoId: execution.tecnicoId, tecnicoNombre: execution.tecnicoNombre, nivelTecnico: execution.nivelTecnico, horasDedicadas: execution.horasDedicadas, tipo: execution.tipo, descripcion: execution.descripcion } })
  }
  const now = new Date().toISOString()
  await appendActuacionEvent(tx, 'tarifa', 'tarifas', plan.rateToCreate.version, { ...plan.rateToCreate, actorId, createdAt: now }, actorId)
  for (const row of plan.rowsToCreate) await appendActuacionEvent(tx, 'actuacion', row.id, row.version, { ...row, createdAt: now, updatedAt: now }, actorId)
  await appendActuacionEvent(tx, 'importacion', IMPORT_KEY, 1, { status: plan.initialImport.status, initialImport: plan.initialImport, receipt: plan.receipt, nativeHash: native.nativeHash, actorId }, actorId)
  // Verify the rows and links by the same pure native prepare before committing.
  const replay = await prepareInside(tx, actorId, bytes)
  assertActuacionesImportReceipt(replay.plan, plan.receipt)
  result.rowsCreated = plan.rowsToCreate.length; result.updatesCreated = plan.newExecutions.length; result.ratesCreated = 1; result.importEventsCreated = 1
  return result
}
class TrialRollback extends Error { constructor(public result: NativeActuacionesImportResult) { super('ACTUACIONES_TRIAL_ROLLBACK') } }
/** trial=true executes every native insert and final verification, then rolls back. */
export async function applyNativeActuacionesImport(actorId: number, bytes: Uint8Array, prepared: PreparedNativeActuacionesImport, trial = false): Promise<NativeActuacionesImportResult> {
  assertActuacionesWritable()
  const { prisma } = await import('./prisma')
  try {
    return await prisma.$transaction(async tx => {
      const result = await persistPreparedActuacionesImport(tx, actorId, bytes, prepared)
      if (trial) throw new TrialRollback({ ...result, rolledBack: true })
      return result
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000, maxWait: 15_000 })
  } catch (error) { if (error instanceof TrialRollback) return error.result; throw error }
}
