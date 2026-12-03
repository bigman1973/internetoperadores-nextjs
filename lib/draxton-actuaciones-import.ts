import { createHash } from 'node:crypto'
import { unzipSync, strFromU8 } from 'fflate'
import type { ActuacionRate, ActuacionRow, ActuacionesInitialImport } from './draxton-actuaciones-contract'
import { ActuacionValidationError, calcAmount, computePrivateCost, reconcileBillingGroup, sourceFingerprint, validateDate } from './draxton-actuaciones-core'

/** This module performs no file, database, environment, network or payroll I/O. */
export const DRAXTON_IMPORT_FILE_SHA256 = '9b08696f88792e52bbcf3f0fc526d4e4346e3df5fdbfa5e0728c3ebd6547513d'
export const DRAXTON_IMPORT_SHEETS = Object.freeze(['Facturar Draxton', 'Actuaciones mensuales Aleja'] as const)
const IMPORT_VERSION = 'draxton-actuaciones-20261203-v1'

export type ActuacionesImportStaff = { id: string; nombre?: string; nombreCompleto?: string | null }
/** Accepts either the readonly SQL projection or the equivalent Prisma projection, never costs. */
export interface ActuacionesImportExecution {
  id: string; fecha: string | Date; tecnicoId?: string | null; tecnicoNombre?: string | null;
  nivelTecnico?: number; horasDedicadas?: number; minutos?: number; tipo: string; descripcion?: string | null;
  tecnico_id?: string | null; tecnico_nombre?: string | null; nivel_tecnico?: number; horas_dedicadas?: number; totalImputado?: number; total_imputado?: number
}
export interface ActuacionesImportNewExecution {
  id: string; fecha: string; tecnicoId: string; tecnicoNombre: string; nivelTecnico: 2;
  horasDedicadas: number; minutos: number; tipo: 'remoto'; descripcion: string
}
export interface ActuacionesImportReceipt {
  version: string; fileSha256: string; sourceDataFingerprint: string; receiptHash: string;
  rows: { id: string; fingerprint: string; actualizacionId: string | null }[];
  executions: ActuacionesImportNewExecution[]; initialImport: ActuacionesInitialImport;
  linkedExecutions: ReturnType<typeof executionProjection>[];
  declarations: { fonolleres: { amountCents: number; declaredBy: string; date: null; documentRef: null }; july: { sourceLabel: string; actualizacionId: string; confirmedDate: string } }
}
export interface ActuacionesImportPlan {
  version: string; hash: string; fileSha256: string; expectedReadFingerprint: string;
  replay: boolean; rows: ActuacionRow[]; rowsToCreate: ActuacionRow[];
  newExecutions: ActuacionesImportNewExecution[]; rate: ActuacionRate; rateToCreate: ActuacionRate | null;
  initialImport: ActuacionesInitialImport; receipt: ActuacionesImportReceipt;
  diagnostics: { actMinutes: number; updateMinutes: number; linkedUpdateMinutes: number; newUpdateMinutes: number; travelCount: number; expenseCents: number; sheetsRead: string[] }
}
export interface ActuacionesImportOptions { rateVersion?: number }

function fail(message: string): never { throw new ActuacionValidationError(`Importación Draxton: ${message}`) }
function uuid(content: unknown): string {
  const hex = sourceFingerprint({ namespace: IMPORT_VERSION, content }).slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${(8 + (parseInt(hex[16], 16) % 4)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20)}`
}
function normalName(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('es').replace(/[^\p{L}\p{N}]/gu, '')
}
// Explicit, proven aliases only: no fuzzy match, surname guessing or silent creation.
const ALIASES: readonly (readonly string[])[] = [
  ['Aleja Martínez', 'Alejandro Martinez Cayuelas', 'Alejandro MartinezCayuelas', 'MARTINEZ CAYUELAS, ALEJANDRO'],
  ['Jesús Parra', 'PARRA, JESUS', 'PARRA GARCIA, JESUS'],
  ['Patricia Parra', 'PARRA, PATRICIA', 'PARRA GARCIA, PATRICIA'],
  ['Pol Terres', 'TERRES, POL', 'TERRES DURO, POL'],
]
function personKey(name: string): string {
  const key = normalName(name)
  return ALIASES.find(group => group.some(alias => normalName(alias) === key))?.map(normalName)[0] ?? key
}
function roster(staff: readonly ActuacionesImportStaff[]): Map<string, { id: string; nombre: string }> {
  if (!Array.isArray(staff)) fail('censo obligatorio')
  const result = new Map<string, { id: string; nombre: string }>()
  const ids = new Set<string>()
  for (const item of staff) {
    const nombre = item.nombre ?? item.nombreCompleto ?? ''
    if (!item.id || !nombre.trim() || ids.has(item.id)) fail('censo inválido o duplicado')
    ids.add(item.id)
    const key = personKey(nombre)
    if (result.has(key)) fail('varios técnicos corresponden al mismo alias')
    result.set(key, { id: item.id, nombre })
  }
  return result
}
function exactMinutes(hours: number): number {
  const minutes = hours * 60, rounded = Math.round(minutes)
  if (!Number.isFinite(minutes) || rounded < 0 || rounded > 5999 || Math.abs(minutes - rounded) > 0.000001) fail('duración de ejecución no exacta en minutos')
  return rounded
}
function executionProjection(item: ActuacionesImportExecution) {
  const fecha = item.fecha instanceof Date ? item.fecha.toISOString() : item.fecha
  if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(fecha)) fail('fecha de ejecución inválida')
  const date = validateDate(fecha.slice(0, 10))
  const hours = item.horasDedicadas ?? item.horas_dedicadas ?? (item.minutos === undefined ? NaN : item.minutos / 60)
  if (!Number.isFinite(hours) || hours < 0 || hours > 100) fail('horas de ejecución inválidas')
  // Historic rows can contain legacy decimal hours such as 2.33. Preserve their
  // exact read value in the guard, but NEVER reuse it to calculate XLSX history.
  const minutes = item.minutos ?? (date < '2026-01-01' && Math.abs(hours * 60 - Math.round(hours * 60)) > 0.000001 ? null : exactMinutes(hours))
  if (minutes !== null && (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 5999)) fail('minutos de ejecución inválidos')
  if (!item.id || typeof item.tipo !== 'string') fail('ejecución sin identidad')
  return { id: item.id, fecha: date, tecnicoId: item.tecnicoId ?? item.tecnico_id ?? null, tecnicoNombre: item.tecnicoNombre ?? item.tecnico_nombre ?? '',
    nivelTecnico: item.nivelTecnico ?? item.nivel_tecnico ?? null, minutos: minutes, horasDedicadas: hours, tipo: item.tipo,
    descripcion: item.descripcion ?? '', totalImputado: item.totalImputado ?? item.total_imputado ?? 0 }
}
function plainJson(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(plainJson)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, plainJson(entry)]))
  return value
}
/** Parent must recompute this under its native transaction/lock before writing. */
export function actuacionesImportReadFingerprint(existingExecutions: readonly ActuacionesImportExecution[], staff: readonly ActuacionesImportStaff[], existingRows: readonly ActuacionRow[]): string {
  if (!Array.isArray(existingExecutions) || !Array.isArray(existingRows)) fail('lectura completa obligatoria')
  const executions = existingExecutions.map(executionProjection).sort((a, b) => a.id.localeCompare(b.id))
  if (new Set(executions.map(item => item.id)).size !== executions.length) fail('identidad de ejecución duplicada')
  const people = [...roster(staff).values()].sort((a, b) => a.id.localeCompare(b.id))
  if (new Set(existingRows.map(row => row.id)).size !== existingRows.length) fail('identidad de actuación duplicada')
  return sourceFingerprint({ executions, staff: people, rows: existingRows.map(row => plainJson(row)).sort((a: any, b: any) => a.id.localeCompare(b.id)) })
}
export function assertActuacionesImportReadFingerprint(plan: ActuacionesImportPlan, existingExecutions: readonly ActuacionesImportExecution[], staff: readonly ActuacionesImportStaff[], existingRows: readonly ActuacionRow[]): void {
  const { hash, ...payload } = plan
  if (hash !== sourceFingerprint(payload)) fail('plan alterado')
  if (plan.expectedReadFingerprint !== actuacionesImportReadFingerprint(existingExecutions, staff, existingRows)) fail('la lectura persistida ha cambiado; prepare de nuevo')
}

/** Compare the immutable import-event receipt on every replay, inside the native
 * transaction. This also rejects changes to linked execution descriptions/state
 * which are not editable/imported billing-row fields. A receipt is never repaired. */
export function assertActuacionesImportReceipt(plan: ActuacionesImportPlan, persistedReceipt: ActuacionesImportReceipt): void {
  const { hash, ...payload } = plan
  if (hash !== sourceFingerprint(payload)) fail('plan alterado')
  const { receiptHash, ...receiptPayload } = persistedReceipt
  if (receiptHash !== sourceFingerprint(receiptPayload)) fail('recibo persistido alterado')
  if (sourceFingerprint(persistedReceipt) !== sourceFingerprint(plan.receipt)) fail('el origen o estado persistido difiere del recibo inmutable')
  if (!plan.replay || plan.rowsToCreate.length || plan.newExecutions.length || plan.rateToCreate !== null) fail('recibo existente sin repetición completa; no escribir')
}

function xmlText(value: string): string {
  return value.replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (_, numeric: string, named: string) => numeric
    ? String.fromCodePoint(parseInt(numeric.replace(/^x/i, ''), /^x/i.test(numeric) ? 16 : 10))
    : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[named.toLowerCase()])
}
/** Approved OOXML layout only. Other worksheet ZIP entries are NEVER decompressed/read. */
function approvedCells(bytes: Uint8Array): [Map<string, string | number>, Map<string, string | number>] {
  const allowed = new Set(['xl/workbook.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', 'xl/sharedStrings.xml'])
  const zip = unzipSync(bytes, { filter: entry => allowed.has(entry.name) })
  if ([...allowed].some(path => !zip[path])) fail('partes XLSX autorizadas incompletas')
  const workbook = strFromU8(zip['xl/workbook.xml'])
  if (!/<sheet\b[^>]*name="Facturar Draxton"[^>]*sheetId="2"[^>]*r:id="rId2"/.test(workbook)
    || !/<sheet\b[^>]*name="Actuaciones mensuales Aleja"[^>]*sheetId="3"[^>]*r:id="rId3"/.test(workbook)) fail('hojas autorizadas no encontradas')
  const maps = ['xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'].map(path => {
    const values = new Map<string, { value: string | number; shared: boolean }>()
    for (const match of strFromU8(zip[path]).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const address = /\br="([A-Z]+\d+)"/.exec(match[1])?.[1]
      const value = /<v>([\s\S]*?)<\/v>/.exec(match[2] ?? '')?.[1]
      if (!address || value === undefined) continue
      if (values.has(address)) fail('celda duplicada')
      const shared = /\bt="s"/.test(match[1])
      if (!shared && /\bt=/.test(match[1])) fail('tipo de celda inesperado')
      const number = Number(value)
      if (!Number.isFinite(number)) fail('celda numérica inválida')
      values.set(address, { value: number, shared })
    }
    return values
  })
  const referenced = new Set(maps.flatMap(map => [...map.values()].filter(cell => cell.shared).map(cell => Number(cell.value))))
  const strings = new Map<number, string>()
  let index = 0
  // Shared strings are workbook infrastructure. Only strings referenced by the two
  // authorized sheets are decoded; payroll/unreferenced entries are not interpreted.
  for (const match of strFromU8(zip['xl/sharedStrings.xml']).matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
    if (referenced.has(index)) strings.set(index, [...match[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(text => xmlText(text[1])).join(''))
    index += 1
  }
  return maps.map(map => new Map([...map].map(([address, cell]) => {
    const value = cell.shared ? strings.get(Number(cell.value)) : cell.value
    if (value === undefined) fail('cadena compartida no encontrada')
    return [address, value] as [string, string | number]
  }))) as [Map<string, string | number>, Map<string, string | number>]
}
function cellText(cells: Map<string, string | number>, address: string): string {
  const value = cells.get(address)
  if (typeof value !== 'string' || !value.trim()) fail(`texto obligatorio en ${address}`)
  return value.trim()
}
function cellDate(cells: Map<string, string | number>, address: string): string {
  const serial = cells.get(address)
  if (typeof serial !== 'number' || !Number.isSafeInteger(serial)) fail(`fecha completa obligatoria en ${address}`)
  return validateDate(new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10))
}
function cellMinutes(cells: Map<string, string | number>, address: string): number {
  const serial = cells.get(address)
  if (typeof serial !== 'number') fail(`duración obligatoria en ${address}`)
  return exactMinutes(serial * 24)
}
function comparableRow(row: ActuacionRow): unknown {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...data } = row
  return plainJson(data)
}

/**
 * Closed import, authorized on 03/12/2026: 33 billing lines; staging has 9 proven
 * links/3 proposals; a destination with all 12 executions has 12 links/0 proposals.
 * IDs and read guards are rebuilt from this destination, never transplanted.
 * All returned dates/IDs are source-proven or explicitly confirmed, never inferred.
 * Persist receipt unchanged. A complete identical replay proposes zero writes;
 * partial/mutated persisted import rows fail closed. No caller input is mutated.
 */
export function prepareActuacionesImport(bytes: Uint8Array, existingExecutions: readonly ActuacionesImportExecution[], staff: readonly ActuacionesImportStaff[], existingRows: readonly ActuacionRow[], options: ActuacionesImportOptions = {}): ActuacionesImportPlan {
  const rateVersion = options.rateVersion ?? 2
  if (!Number.isSafeInteger(rateVersion) || rateVersion < 1 || rateVersion > 1_000_000) fail('rateVersion debe ser un entero seguro entre 1 y 1000000')
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) fail('se requieren bytes XLSX')
  const fileSha256 = createHash('sha256').update(bytes).digest('hex')
  if (fileSha256 !== DRAXTON_IMPORT_FILE_SHA256) fail('SHA-256 distinto del archivo autorizado')
  const expectedReadFingerprint = actuacionesImportReadFingerprint(existingExecutions, staff, existingRows)
  const people = roster(staff)
  const technician = (name: string) => people.get(personKey(name)) ?? fail(`técnico no resuelto: ${name}`)
  const aleja = technician('Aleja Martínez')
  const executions = existingExecutions.map(executionProjection)
  const [facturar, updates] = approvedCells(bytes)
  const rate: ActuacionRate = { id: uuid({ kind: 'rate', year: 2026 }), version: rateVersion, from: '2026-01-01', hourCents: 5166, kmCents: 0, fixedCents: 4737, travelMode: 'fijo_km', notes: 'Tarifa 2026 declarada por Víctor el 03/12/2026. No extrapolar a 2025. Kilómetros no facturables.' }
  const rows: ActuacionRow[] = []
  const sourceData: unknown[] = []
  function add(input: { sheet: string; row: number; person: { id: string; nombre: string }; fecha: string; tipo: ActuacionRow['tipo']; minutos: number; kmHundredths?: number; gastoCents?: number; descripcion: string; actualizacionId?: string; sourceLabel?: string }) {
    const data = { kind: input.tipo, staffId: input.person.id, fecha: input.fecha, minutes: input.minutos, kmHundredths: input.kmHundredths ?? 0,
      gastoCents: input.gastoCents ?? 0, descripcion: input.descripcion, actualizacionId: input.actualizacionId ?? null, sourceLabel: input.sourceLabel ?? null }
    const fingerprint = sourceFingerprint(data)
    if (rows.some(row => row.source?.fingerprint === fingerprint)) fail('líneas fuente idénticas ambiguas')
    sourceData.push(data)
    const row: ActuacionRow = { id: uuid(input.actualizacionId ? { kind: 'actualizacion-row', actualizacionId: input.actualizacionId } : data), version: 1,
      tecnicoId: input.person.id, tecnicoNombre: input.person.nombre, fecha: input.fecha, minutos: input.minutos, tipo: input.tipo,
      kmHundredths: input.kmHundredths ?? 0, gastoCents: input.gastoCents ?? 0, rate: { ...rate }, hourRateCents: input.tipo === 'actualizacion' ? 10652 : 5166,
      amountCents: null, pendingReasons: [], descripcion: input.descripcion, solicitadoPor: '', incidenciaId: null,
      pagadoNomina: false, mesNomina: null, estado: 'pendiente', albaranId: null, albaranNumero: null, facturaNumero: null, observaciones: '',
      source: { sheet: input.sheet, row: input.row, fingerprint, fileSha256 },
      ...(input.actualizacionId ? { actualizacionId: input.actualizacionId } : {}), ...(input.tipo === 'gasto' ? { expenseReceiptRef: null } : {}),
    }
    Object.assign(row, calcAmount(row))
    row.privateCost = computePrivateCost(row)
    rows.push(row)
  }
  let actMinutes = 0, travelCount = 0, expenseCents = 0
  // Rows 3–6 (2025) are excluded entirely, not imported or valued at the 2026 rate.
  for (let index = 7; index <= 27; index += 1) {
    const person = technician(cellText(facturar, `A${index}`)), fecha = cellDate(facturar, `B${index}`)
    if (!fecha.startsWith('2026-')) fail('actuación fuera del año autorizado')
    const descripcion = cellText(facturar, `F${index}`), time = facturar.get(`C${index}`)
    if (time === 'Desplazamiento') {
      const km = /^(\d+(?:[,.]\d{1,2})?)km\b/i.exec(descripcion)?.[1]
      if (!km) fail('desplazamiento sin distancia documentada')
      const kmHundredths = Math.round(Number(km.replace(',', '.')) * 100)
      add({ sheet: DRAXTON_IMPORT_SHEETS[0], row: index, person, fecha, tipo: 'desplazamiento', minutos: 0, kmHundredths, descripcion })
      travelCount += 1
    } else if (time === 'Aparcamiento') {
      if (!/^9,80€ parking\b/.test(descripcion)) fail('parking no documentado')
      add({ sheet: DRAXTON_IMPORT_SHEETS[0], row: index, person, fecha, tipo: 'gasto', minutos: 0, gastoCents: 980, descripcion })
      expenseCents += 980
    } else {
      const tipo = cellText(facturar, `D${index}`).toLowerCase()
      if (tipo !== 'presencial' && tipo !== 'remoto') fail('tipo de actuación no permitido')
      const minutos = cellMinutes(facturar, `C${index}`)
      actMinutes += minutos
      add({ sheet: DRAXTON_IMPORT_SHEETS[0], row: index, person, fecha, tipo, minutos, descripcion })
    }
  }
  let historicalMinutes = 0
  for (let index = 3; index <= 24; index += 1) {
    const fecha = cellDate(updates, `A${index}`)
    if (fecha < '2023-01-01' || fecha > '2025-12-31' || cellText(updates, `C${index}`) !== 'N2') fail('histórico fuera del ámbito')
    historicalMinutes += cellMinutes(updates, `B${index}`)
  }
  const proposedExecutions: ActuacionesImportNewExecution[] = []
  let linkedUpdates = 0, linkedUpdateMinutes = 0, newUpdateMinutes = 0, updateMinutes = 0
  let julyExecutionId = ''
  const linkedExecutions: ReturnType<typeof executionProjection>[] = []
  const linkedIds = new Set<string>()
  for (let index = 25; index <= 36; index += 1) {
    const julio = index === 33
    if (julio && updates.get(`A${index}`) !== 'JULIO') fail('confirmación JULIO incompatible')
    const fecha = julio ? '2026-07-25' : cellDate(updates, `A${index}`), minutos = cellMinutes(updates, `B${index}`)
    if (!fecha.startsWith('2026-') || cellText(updates, `C${index}`) !== 'N2' || cellText(updates, `D${index}`).toLowerCase() !== 'remoto') fail('actualización fuera del ámbito autorizado')
    const descripcion = cellText(updates, `E${index}`)
    const matches = executions.filter(execution => execution.fecha === fecha && execution.minutos === minutos && execution.nivelTecnico === 2
      && (execution.tecnicoId ? execution.tecnicoId === aleja.id : personKey(execution.tecnicoNombre) === personKey('Aleja Martínez')))
    if (matches.length > 1) fail('varias ejecuciones coinciden con fecha, minutos, N2 y técnico')
    const proposal: ActuacionesImportNewExecution = { id: uuid({ kind: 'execution', fecha, minutos, staffId: aleja.id, nivel: 2, tipo: 'remoto', descripcion }),
      fecha, tecnicoId: aleja.id, tecnicoNombre: aleja.nombre, nivelTecnico: 2, horasDedicadas: minutos / 60, minutos, tipo: 'remoto', descripcion }
    const mayCreate = ['2026-09-19', '2026-10-24', '2026-11-14'].includes(fecha)
    if (julio && (!matches[0] || minutos !== 480)) fail('JULIO requiere la misma ejecución confirmada del 25/07/2026')
    if (!mayCreate && !matches[0]) fail('falta una de las nueve ejecuciones existentes acreditadas')
    const actualizacionId = matches[0]?.id ?? proposal.id
    if (linkedIds.has(actualizacionId)) fail('una ejecución no puede enlazarse dos veces')
    linkedIds.add(actualizacionId)
    if (julio) julyExecutionId = actualizacionId
    // An already-applied deterministic proposal keeps its initial receipt/counts.
    // A target-native existing execution is linked even if its UUID is different.
    if (mayCreate && (!matches[0] || matches[0].id === proposal.id)) { proposedExecutions.push(proposal); newUpdateMinutes += minutos }
    else { linkedUpdates += 1; linkedUpdateMinutes += minutos; linkedExecutions.push(matches[0]) }
    updateMinutes += minutos
    add({ sheet: DRAXTON_IMPORT_SHEETS[1], row: index, person: aleja, fecha, tipo: 'actualizacion', minutos, descripcion, actualizacionId, ...(julio ? { sourceLabel: 'JULIO' } : {}) })
  }
  const reconciled = reconcileBillingGroup(rows)
  const subtotalCents = reconciled.reduce((sum, row) => sum + row.amountCents!, 0)
  const roundingAdjustmentCents = reconciled.reduce((sum, row) => sum + (row.roundingAdjustmentCents ?? 0), 0)
  if (rows.length !== 33 || actMinutes !== 1752 || travelCount !== 3 || expenseCents !== 980 || updateMinutes !== 5100
    || linkedUpdates < 9 || linkedUpdates + proposedExecutions.length !== 12 || linkedUpdateMinutes + newUpdateMinutes !== 5100 || historicalMinutes !== 8930
    || subtotalCents !== 1071458 || roundingAdjustmentCents !== -1) fail('el cuadro exacto no coincide con la autorización')
  const initialImport: ActuacionesInitialImport = { status: 'Importación inicial 2026 conciliada; parking pendiente de justificante. Fonolleres declarado por Víctor, aparte. Histórico informativo.',
    fileSha256, year: 2026, subtotalCents, fonolleresCents: 584500, totalDeclaredCents: subtotalCents + 584500,
    historical: { minutes: historicalMinutes, contractMinutes: historicalMinutes * 4, valueCents: Number((BigInt(historicalMinutes) * BigInt(4) * BigInt(2663) + BigInt(30)) / BigInt(60)) },
    roundingAdjustmentCents, parkingReceiptPending: true, rowsCount: 33, linkedUpdates, newUpdates: proposedExecutions.length }
  const receiptPayload = { version: IMPORT_VERSION, fileSha256, sourceDataFingerprint: sourceFingerprint(sourceData.map(data => sourceFingerprint(data)).sort()),
    rows: reconciled.map(row => ({ id: row.id, fingerprint: sourceFingerprint(comparableRow(row)), actualizacionId: row.actualizacionId ?? null })),
    executions: proposedExecutions, linkedExecutions, initialImport,
    declarations: { fonolleres: { amountCents: 584500, declaredBy: 'Víctor', date: null, documentRef: null },
      july: { sourceLabel: 'JULIO', actualizacionId: julyExecutionId, confirmedDate: '2026-07-25' } } }
  const receipt: ActuacionesImportReceipt = { ...receiptPayload, receiptHash: sourceFingerprint(receiptPayload) }
  const existingById = new Map(existingRows.map(row => [row.id, row]))
  const imported = existingRows.filter(row => row.source?.fileSha256 === fileSha256 || reconciled.some(expected => expected.id === row.id || expected.source?.fingerprint === row.source?.fingerprint || (expected.actualizacionId && expected.actualizacionId === row.actualizacionId)))
  let replay = false
  if (imported.length) {
    if (imported.length !== 33 || reconciled.some(row => !existingById.has(row.id) || sourceFingerprint(comparableRow(existingById.get(row.id)!)) !== sourceFingerprint(comparableRow(row)))) fail('importación persistida parcial o modificada')
    replay = true
  }
  const presentNew = proposedExecutions.filter(proposal => executions.some(execution => execution.id === proposal.id))
  if ((!replay && presentNew.length) || (replay && presentNew.length !== proposedExecutions.length)) fail('ejecuciones e importación persistida no son atómicas')
  if (replay && presentNew.some(proposal => {
    const actual = executions.find(execution => execution.id === proposal.id)!
    return actual.fecha !== proposal.fecha || actual.minutos !== proposal.minutos || actual.tecnicoId !== proposal.tecnicoId || actual.tecnicoNombre !== proposal.tecnicoNombre || actual.nivelTecnico !== 2 || actual.tipo !== proposal.tipo || actual.descripcion !== proposal.descripcion || actual.totalImputado !== 0
  })) fail('ejecución importada modificada')
  const payload = { version: IMPORT_VERSION, fileSha256, expectedReadFingerprint, replay, rows: reconciled, rowsToCreate: replay ? [] : reconciled,
    newExecutions: replay ? [] : proposedExecutions, rate, rateToCreate: replay ? null : rate, initialImport, receipt,
    diagnostics: { actMinutes, updateMinutes, linkedUpdateMinutes, newUpdateMinutes, travelCount, expenseCents, sheetsRead: [...DRAXTON_IMPORT_SHEETS] } }
  return { ...payload, hash: sourceFingerprint(payload) }
}
