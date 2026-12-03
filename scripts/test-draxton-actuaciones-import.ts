import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import {
  prepareActuacionesImport, actuacionesImportReadFingerprint, assertActuacionesImportReadFingerprint, assertActuacionesImportReceipt,
  DRAXTON_IMPORT_FILE_SHA256, DRAXTON_IMPORT_SHEETS,
  type ActuacionesImportExecution, type ActuacionesImportStaff, type ActuacionesImportPlan,
} from '../lib/draxton-actuaciones-import'
import { calcAmount, computePrivateCost, pendingTotals, reconcileBillingGroup, sourceFingerprint } from '../lib/draxton-actuaciones-core'
import type { ActuacionRow } from '../lib/draxton-actuaciones-contract'

// Only the user-authorized XLSX and the parent's explicitly authorized readonly
// Production fixture (previousActualizaciones only) are read. No cost analysis,
// DB, env, sessions/users, network, payroll or persistence is read or modified.
const bytes = readFileSync('/home/ubuntu/upload/IO-DRAXTONRRHHExtrasyactuaciones.xlsx')
const staff: ActuacionesImportStaff[] = [
  { id: 'synthetic-alejandro', nombre: 'Alejandro Martinez Cayuelas' },
  { id: 'synthetic-jesus', nombre: 'Jesús Parra' },
  { id: 'synthetic-patricia', nombre: 'Patricia Parra' },
  { id: 'synthetic-pol', nombre: 'Pol Terres' },
]
const proven2026: readonly [string, string, number][] = [
  ['5c81d1e2-f7cc-4b7a-877e-dbe1d0daed0f', '01-24', 9],
  ['5eb73286-27ea-46ec-a043-8682f2c78233', '02-14', 1],
  ['5c495a0e-87fa-4e82-ab64-7ad5945c92c3', '02-21', 7],
  ['54ae7a34-4210-44f2-ad22-8525736595aa', '03-21', 6],
  ['54ad943d-7e17-41bd-82cb-1e58ad756bdb', '04-18', 7],
  ['d23e180a-dbc7-4427-b74c-d610afd40dce', '05-16', 8],
  ['a8844cb9-fdbf-4aed-b0dd-b47f790a72a0', '06-25', 8],
  ['5e3bdd57-1c83-4932-beed-e49c90656208', '06-27', 8],
  ['520a3c9c-272b-45cd-91dd-0fbf6124e58a', '07-25', 8],
]
const executions: ActuacionesImportExecution[] = [
  ...Array.from({ length: 22 }, (_, index) => ({ id: `synthetic-historical-${index}`, fecha: `202${index < 3 ? 3 : index < 13 ? 4 : 5}-01-${String(index + 1).padStart(2, '0')}`,
    tecnico_nombre: 'Alejandro Martinez Cayuelas', nivel_tecnico: 2, horas_dedicadas: index === 2 ? 2.33 : 1, tipo: 'remoto', descripcion: 'Historical synthetic execution', total_imputado: 0 })),
  ...proven2026.map(([id, date, hours]) => ({ id, fecha: `2026-${date}T00:00:00.000Z`, tecnico_nombre: 'MARTINEZ CAYUELAS, ALEJANDRO', nivel_tecnico: 2,
    horas_dedicadas: hours, tipo: 'remoto', descripcion: 'Proven update identity fixture', total_imputado: 0 })),
]
let passed = 0
function check(name: string, fn: () => void) {
  try { fn(); passed += 1 } catch (error) { console.error(`FAIL: ${name}`); throw error }
}
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const plan = prepareActuacionesImport(bytes, executions, staff, [])
const updateRows = plan.rows.filter(row => row.tipo === 'actualizacion')
const ordinaryRows = plan.rows.filter(row => row.tipo === 'remoto' || row.tipo === 'presencial')

check('approved SHA, serializable deterministic plan and no mutation', () => {
  assert.equal(plan.fileSha256, DRAXTON_IMPORT_FILE_SHA256)
  assert.deepEqual(clone(plan), plan)
  assert.match(plan.hash, /^[a-f0-9]{64}$/)
  const { hash, ...payload } = plan
  assert.equal(hash, sourceFingerprint(payload))
  const before = JSON.stringify({ executions, staff })
  assert.deepEqual(prepareActuacionesImport(new Uint8Array(bytes), executions, staff, []), plan)
  assert.equal(JSON.stringify({ executions, staff }), before)
  assert.equal(plan.expectedReadFingerprint, actuacionesImportReadFingerprint(executions, staff, []))
})

check('only approved worksheets are decompressed; unreferenced shared strings never become rows', () => {
  const fflate = createRequire(import.meta.url)('fflate')
  const original = fflate.unzipSync
  const inflated: string[] = []
  fflate.unzipSync = (input: Uint8Array, options: any) => original(input, { ...options, filter: (entry: any) => {
    const allowed = options.filter(entry)
    if (allowed) inflated.push(entry.name)
    return allowed
  } })
  try { prepareActuacionesImport(bytes, executions, staff, []) } finally { fflate.unzipSync = original }
  assert.deepEqual(inflated.sort(), ['xl/sharedStrings.xml', 'xl/workbook.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml'].sort())
  assert.deepEqual(plan.diagnostics.sheetsRead, [...DRAXTON_IMPORT_SHEETS])
  assert.deepEqual([...new Set(plan.rows.map(row => row.source!.sheet))], [...DRAXTON_IMPORT_SHEETS])
  assert.equal(JSON.stringify(plan).includes('HRLOG'), false)
  assert.equal(JSON.stringify(plan).includes('Horas acumuladas personal'), false)
})

check('closed bytes gate rejects changed file before parsing', () => {
  const changed = new Uint8Array(bytes); changed[changed.length - 1] ^= 1
  assert.throws(() => prepareActuacionesImport(changed, executions, staff, []), /SHA-256/)
  assert.throws(() => prepareActuacionesImport(new Uint8Array(), executions, staff, []), /bytes/)
})

check('rateVersion defaults to v2 and rejects unsafe/out-of-range values', () => {
  assert.equal(plan.rate.version, 2)
  for (const rateVersion of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => prepareActuacionesImport(bytes, executions, staff, [], { rateVersion }), /rateVersion.*entero seguro.*1 y 1000000/)
  }
})

check('33 rows: 17 hourly + 3 fixed travel + 1 parking + 12 updates', () => {
  assert.equal(plan.rows.length, 33)
  assert.equal(plan.rowsToCreate.length, 33)
  assert.equal(ordinaryRows.length, 17)
  assert.equal(updateRows.length, 12)
  assert.equal(plan.rows.filter(row => row.tipo === 'desplazamiento').length, 3)
  assert.equal(plan.rows.filter(row => row.tipo === 'gasto').length, 1)
  assert.equal(new Set(plan.rows.map(row => row.id)).size, 33)
  for (const row of plan.rows) {
    assert.match(row.id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    assert.equal(row.estado, 'pendiente')
    assert.equal(row.version, 1)
    assert.equal(row.fecha.startsWith('2026-'), true)
    assert.equal(row.albaranId, null); assert.equal(row.facturaNumero, null)
    assert.equal(row.pagadoNomina, false); assert.equal(row.mesNomina, null)
    assert.equal('imputaciones' in row, false)
  }
})

check('exact minutes, rates and global cent adjustment', () => {
  assert.equal(ordinaryRows.reduce((sum, row) => sum + row.minutos!, 0), 1752)
  assert.deepEqual(ordinaryRows.map(row => row.minutos), [60, 50, 39, 76, 162, 100, 32, 145, 42, 87, 60, 60, 60, 60, 60, 89, 570])
  assert.equal(ordinaryRows.reduce((sum, row) => sum + row.amountCents!, 0), 150847)
  assert.equal(updateRows.reduce((sum, row) => sum + row.amountCents!, 0), 905420)
  assert.equal(plan.rows.reduce((sum, row) => sum + row.amountCents!, 0), 1071458)
  assert.equal(plan.rows.reduce((sum, row) => sum + calcAmount(row).amountCents!, 0), 1071459)
  assert.equal(plan.rows.reduce((sum, row) => sum + row.roundingAdjustmentCents!, 0), -1)
  assert.equal(plan.rows.filter(row => row.roundingAdjustmentCents === -1).length, 1)
  assert.deepEqual(reconcileBillingGroup(plan.rows), plan.rows)
  for (const row of plan.rows) {
    assert.equal(row.amountCents, calcAmount(row).amountCents! + row.roundingAdjustmentCents!)
    assert.deepEqual(row.privateCost, computePrivateCost(row))
    assert.equal(row.rate.version, 2); assert.equal(row.rate.hourCents, 5166)
    assert.equal(row.rate.kmCents, 0); assert.equal(row.rate.fixedCents, 4737)
    assert.equal(row.rate.from, '2026-01-01'); assert.equal(row.rate.travelMode, 'fijo_km')
  }
})

check('fixed travel never bills kilometres, private cost uses real hours and distance', () => {
  const travel = plan.rows.filter(row => row.tipo === 'desplazamiento')
  assert.deepEqual(travel.map(row => row.kmHundredths), [18800, 5800, 1230])
  assert.deepEqual(travel.map(row => row.amountCents), [4737, 4737, 4737])
  assert.deepEqual(travel.map(row => row.privateCost!.totalCents), [5264, 1624, 344])
  assert.equal(updateRows[0].hourRateCents, 10652)
  assert.equal(updateRows[0].privateCost!.totalCents, 16200) // 9 real hours × 1800, not ×4.
  for (const row of travel) assert.equal(calcAmount({ ...row, kmHundredths: 99999, rate: { ...row.rate, kmCents: 999 } }).amountCents, 4737)
})

check('parking is documented 980 cents, still missing a receipt', () => {
  const parking = plan.rows.find(row => row.tipo === 'gasto')!
  assert.equal(parking.amountCents, 980); assert.equal(parking.gastoCents, 980)
  assert.equal(parking.expenseReceiptRef, null)
  assert.deepEqual(parking.pendingReasons, ['Pendiente de justificante'])
  assert.equal(plan.initialImport.parkingReceiptPending, true)
  assert.equal(plan.rows.filter(row => row.pendingReasons.length > 0).length, 1)
})

check('historical and Fonolleres are summary-only; no invented date or document', () => {
  assert.deepEqual(plan.initialImport.historical, { minutes: 8930, contractMinutes: 35720, valueCents: 1585373 })
  assert.equal(plan.initialImport.fonolleresCents, 584500)
  assert.equal(plan.initialImport.totalDeclaredCents, 1655958)
  assert.deepEqual(plan.receipt.declarations.fonolleres, { amountCents: 584500, declaredBy: 'Víctor', date: null, documentRef: null })
  assert.equal(plan.rows.some(row => row.gastoCents === 584500 || row.estado === 'informativo'), false)
  assert.equal(plan.rows.filter(row => row.source!.sheet === DRAXTON_IMPORT_SHEETS[0]).every(row => row.source!.row >= 7), true)
  assert.equal(plan.rows.filter(row => row.source!.sheet === DRAXTON_IMPORT_SHEETS[1]).every(row => row.source!.row >= 25), true)
  assert.deepEqual(pendingTotals(plan.rows), { pendingCount: 33, pendingKnownCents: 1071458, pendingUnknownCount: 0 })
})

check('JULIO is the same confirmed execution; June 25 and June 27 remain distinct', () => {
  const july = updateRows.find(row => row.source!.row === 33)!
  assert.equal(july.fecha, '2026-07-25')
  assert.equal(july.actualizacionId, '520a3c9c-272b-45cd-91dd-0fbf6124e58a')
  assert.equal(july.minutos, 480)
  const june = updateRows.filter(row => row.fecha.startsWith('2026-06-'))
  assert.deepEqual(june.map(row => row.fecha), ['2026-06-27', '2026-06-25'])
  assert.notEqual(june[0].actualizacionId, june[1].actualizacionId)
  assert.equal(plan.initialImport.linkedUpdates, 9)
  assert.equal(plan.diagnostics.linkedUpdateMinutes, 3720)
  assert.equal(plan.diagnostics.newUpdateMinutes, 1380)
  assert.equal(plan.diagnostics.updateMinutes, 5100)
  assert.equal(new Set(updateRows.map(row => row.actualizacionId)).size, 12)
})

check('three execution proposals use the same stable UUID as their actualizacionId, no imputaciones/costs', () => {
  assert.equal(plan.newExecutions.length, 3)
  assert.deepEqual(plan.newExecutions.map(execution => [execution.fecha, execution.horasDedicadas]), [['2026-09-19', 8], ['2026-10-24', 9], ['2026-11-14', 6]])
  for (const execution of plan.newExecutions) {
    assert.equal(updateRows.filter(row => row.actualizacionId === execution.id).length, 1)
    assert.equal(execution.tecnicoId, staff[0].id)
    for (const forbidden of ['imputaciones', 'totalImputado', 'pendienteImputar', 'costeHora', 'costeTotal', 'pagadoNomina', 'mesNomina']) assert.equal(forbidden in execution, false)
  }
})

check('Unicode and explicit aliases work; unresolved/multiple names fail closed', () => {
  const unicodeStaff = staff.map(item => ({ id: item.id, nombreCompleto: item.nombre!.normalize('NFD').toUpperCase() }))
  assert.deepEqual(prepareActuacionesImport(bytes, executions, unicodeStaff, []).rows.map(row => row.tecnicoId), plan.rows.map(row => row.tecnicoId))
  const aliasStaff = staff.map((item, index) => index === 0 ? { ...item, nombre: 'Alejandro MartinezCayuelas' } : item)
  assert.equal(prepareActuacionesImport(bytes, executions, aliasStaff, []).rows[1].tecnicoId, staff[0].id)
  assert.throws(() => prepareActuacionesImport(bytes, executions, staff.slice(0, 3), []), /técnico no resuelto/)
  assert.throws(() => prepareActuacionesImport(bytes, executions, [...staff, { id: 'synthetic-duplicate', nombre: 'MARTINEZ CAYUELAS, ALEJANDRO' }], []), /varios técnicos/)
  assert.throws(() => prepareActuacionesImport(bytes, executions, [...staff, staff[0]], []), /censo inválido/)
})

check('dedup requires exact date, minutes, N2 and proven technician, rejects ambiguity', () => {
  const first2026 = 22
  for (const patch of [{ fecha: '2026-01-25' }, { horas_dedicadas: 8 }, { nivel_tecnico: 1 }, { tecnico_nombre: 'Another technician' }, { tecnicoId: staff[1].id }]) {
    const changed = clone(executions); Object.assign(changed[first2026], patch)
    assert.throws(() => prepareActuacionesImport(bytes, changed, staff, []), /falta una de las nueve/)
  }
  assert.throws(() => prepareActuacionesImport(bytes, [...executions, { ...executions[first2026], id: 'synthetic-ambiguous-execution' }], staff, []), /varias ejecuciones/)
  assert.throws(() => prepareActuacionesImport(bytes, [...executions, executions[0]], staff, []), /identidad de ejecución duplicada/)
  const july = clone(executions); july.pop()
  assert.throws(() => prepareActuacionesImport(bytes, july, staff, []), /JULIO requiere/)
  const preExistingNew = { id: 'synthetic-independent-september', fecha: '2026-09-19', horasDedicadas: 8, nivelTecnico: 2, tecnicoNombre: staff[0].nombre!, tipo: 'remoto' }
  const destination = prepareActuacionesImport(bytes, [...executions, preExistingNew], staff, [])
  assert.equal(destination.initialImport.linkedUpdates, 10)
  assert.equal(destination.initialImport.newUpdates, 2)
  assert.equal(destination.rows.find(row => row.fecha === '2026-09-19')!.actualizacionId, preExistingNew.id)
})

check('read fingerprint is order-independent; mutation and plan tampering reject', () => {
  assert.equal(actuacionesImportReadFingerprint([...executions].reverse(), [...staff].reverse(), []), plan.expectedReadFingerprint)
  assertActuacionesImportReadFingerprint(plan, executions, staff, [])
  const changed = clone(executions); changed[0].descripcion = 'changed historic read state'
  assert.throws(() => assertActuacionesImportReadFingerprint(plan, changed, staff, []), /lectura persistida ha cambiado/)
  const changedRoster = clone(staff); changedRoster[1].nombre = 'JESUS PARRA'
  assert.throws(() => assertActuacionesImportReadFingerprint(plan, executions, changedRoster, []), /lectura persistida ha cambiado/)
  const altered = clone(plan); altered.rowsToCreate[0].amountCents! += 1
  assert.throws(() => assertActuacionesImportReadFingerprint(altered, executions, staff, []), /plan alterado/)
})

check('atomic mock apply and identical replay propose zero writes, immutable receipt', () => {
  const memory: { rows: ActuacionRow[]; executions: ActuacionesImportExecution[]; receipts: Map<string, string>; writes: number } = { rows: [], executions: clone(executions), receipts: new Map(), writes: 0 }
  function mockApply(candidate: ActuacionesImportPlan) {
    assertActuacionesImportReadFingerprint(candidate, memory.executions, staff, memory.rows)
    const receipt = JSON.stringify(candidate.receipt)
    if (memory.receipts.has(candidate.receipt.receiptHash)) {
      assert.equal(memory.receipts.get(candidate.receipt.receiptHash), receipt)
      assertActuacionesImportReceipt(candidate, JSON.parse(memory.receipts.get(candidate.receipt.receiptHash)!))
      assert.equal(candidate.replay, true)
      assert.equal(candidate.rowsToCreate.length, 0); assert.equal(candidate.newExecutions.length, 0); assert.equal(candidate.rateToCreate, null)
      return
    }
    assert.equal(candidate.replay, false)
    memory.rows.push(...clone(candidate.rowsToCreate))
    memory.executions.push(...clone(candidate.newExecutions))
    memory.receipts.set(candidate.receipt.receiptHash, receipt)
    memory.writes += candidate.rowsToCreate.length + candidate.newExecutions.length + Number(!!candidate.rateToCreate) + 1
  }
  mockApply(plan)
  assert.equal(memory.writes, 38)
  const replay = prepareActuacionesImport(bytes, memory.executions, staff, memory.rows)
  assert.equal(replay.replay, true)
  assert.deepEqual(replay.receipt, plan.receipt)
  mockApply(replay); assert.equal(memory.writes, 38)
  assert.deepEqual(prepareActuacionesImport(bytes, memory.executions, staff, memory.rows).receipt, plan.receipt)
  const timestampedRows = memory.rows.map(row => ({ ...row, createdAt: '2026-12-03T12:00:00.000Z', updatedAt: '2026-12-03T12:00:00.000Z' }))
  assert.equal(prepareActuacionesImport(bytes, memory.executions, staff, timestampedRows).replay, true)
  const prismaExecutions = memory.executions.map(execution => ({ ...execution, fecha: new Date(execution.fecha) }))
  assert.equal(prepareActuacionesImport(bytes, prismaExecutions, staff, timestampedRows).replay, true)
})

check('immutable receipt rejects linked read-state changes, altered receipt and non-replay', () => {
  const appliedExecutions = [...executions, ...plan.newExecutions]
  const replay = prepareActuacionesImport(bytes, appliedExecutions, staff, plan.rows)
  assertActuacionesImportReceipt(replay, plan.receipt)
  assert.throws(() => assertActuacionesImportReceipt(plan, plan.receipt), /sin repetición completa/)
  const tamperedReceipt = clone(plan.receipt); tamperedReceipt.initialImport.subtotalCents += 1
  assert.throws(() => assertActuacionesImportReceipt(replay, tamperedReceipt), /recibo persistido alterado/)
  const changed = clone(appliedExecutions); changed[22].descripcion = 'Changed description of existing linked execution'
  const changedPlan = prepareActuacionesImport(bytes, changed, staff, plan.rows)
  assert.throws(() => assertActuacionesImportReceipt(changedPlan, plan.receipt), /difiere del recibo inmutable/)
})

check('changed or partial persisted import always rejects instead of repair or duplicate writes', () => {
  const appliedExecutions = [...executions, ...plan.newExecutions]
  assert.throws(() => prepareActuacionesImport(bytes, appliedExecutions, staff, []), /no son atómicas/)
  assert.throws(() => prepareActuacionesImport(bytes, executions, staff, plan.rows), /no son atómicas/)
  assert.throws(() => prepareActuacionesImport(bytes, appliedExecutions, staff, plan.rows.slice(1)), /parcial o modificada/)
  for (const patch of [{ amountCents: 1 }, { estado: 'facturado' }, { version: 2 }, { actualizacionId: 'changed' }, { pagadoNomina: true }, { source: { ...plan.rows[0].source, fingerprint: 'changed' } }]) {
    const changed = clone(plan.rows); Object.assign(changed[0], patch)
    assert.throws(() => prepareActuacionesImport(bytes, appliedExecutions, staff, changed), /parcial o modificada/)
  }
  for (const patch of [{ descripcion: 'changed' }, { tecnicoNombre: 'changed' }, { tipo: 'presencial' }, { totalImputado: 1 }]) {
    const changed = clone(appliedExecutions); Object.assign(changed[changed.length - 1], patch)
    assert.throws(() => prepareActuacionesImport(bytes, changed, staff, plan.rows), /ejecución importada modificada/)
  }
})

check('source identities use canonical data, updates use execution link identity, receipts are hashed', () => {
  assert.equal(sourceFingerprint({ a: 1, b: 2 }), sourceFingerprint({ b: 2, a: 1 }))
  for (const row of plan.rows) {
    assert.match(row.source!.fingerprint, /^[a-f0-9]{64}$/)
    assert.notEqual(row.source!.fingerprint, plan.fileSha256)
    assert.equal(plan.receipt.rows.find(receipt => receipt.id === row.id)!.actualizacionId, row.actualizacionId ?? null)
  }
  const { receiptHash, ...payload } = plan.receipt
  assert.equal(receiptHash, sourceFingerprint(payload))
  assert.deepEqual(plan.rows.map(row => row.id), prepareActuacionesImport(bytes, [...executions].reverse(), [...staff].reverse(), []).rows.map(row => row.id))
})

check('authorized Production readonly fixture rebuilds 12 target-native links at frozen v1, no new execution', () => {
  const previousActualizaciones: ActuacionesImportExecution[] = JSON.parse(readFileSync('/home/ubuntu/rentabilidad-20261124/privado/rentabilidad-actuaciones-production-read-20261203.json', 'utf8')).previousActualizaciones
  assert.equal(previousActualizaciones.length, 12)
  const productionStaff = staff.map((person, index) => index === 0 ? { ...person, id: '633e8841-a8d7-429f-a925-1bde822da559' } : person)
  const production = prepareActuacionesImport(bytes, previousActualizaciones, productionStaff, [], { rateVersion: 1 })
  assert.equal(production.rows.length, 33)
  assert.equal(production.newExecutions.length, 0)
  assert.equal(production.rate.version, 1)
  assert.equal(production.rateToCreate?.version, 1)
  assert.equal(production.rows.every(row => row.rate.version === 1), true)
  assert.equal(production.initialImport.linkedUpdates, 12)
  assert.equal(production.initialImport.newUpdates, 0)
  assert.equal(production.diagnostics.linkedUpdateMinutes, 5100)
  assert.equal(production.diagnostics.newUpdateMinutes, 0)
  assert.equal(production.initialImport.subtotalCents, 1071458)
  assert.equal(production.rows.find(row => row.fecha === '2026-09-19')!.actualizacionId, '4f820a56-967a-4d4c-bd09-c8ad4820def3')
  assert.equal(production.rows.find(row => row.fecha === '2026-10-24')!.actualizacionId, '91a03d32-1049-4146-8ec8-321e38648221')
  assert.equal(production.rows.find(row => row.fecha === '2026-11-14')!.actualizacionId, '25ffe26f-67ee-448b-bfc7-6133668a6062')
  assert.notEqual(production.hash, plan.hash)
  assert.notEqual(production.expectedReadFingerprint, plan.expectedReadFingerprint)
  assert.notEqual(production.receipt.receiptHash, plan.receipt.receiptHash)
  assert.throws(() => assertActuacionesImportReadFingerprint(plan, previousActualizaciones, productionStaff, []), /lectura persistida ha cambiado/)
  const replay = prepareActuacionesImport(bytes, previousActualizaciones, productionStaff, production.rows, { rateVersion: 1 })
  assert.equal(replay.replay, true)
  assert.equal(replay.rate.version, 1)
  assert.equal(replay.rows.every(row => row.rate.version === 1), true)
  assert.equal(replay.rowsToCreate.length, 0); assert.equal(replay.newExecutions.length, 0); assert.equal(replay.rateToCreate, null)
  assert.deepEqual(replay.receipt, production.receipt)
  assertActuacionesImportReceipt(replay, production.receipt)
  assert.throws(() => assertActuacionesImportReceipt(replay, plan.receipt), /difiere del recibo inmutable/)
})

console.log(`OK draxton-actuaciones-import: ${passed} checks; real authorized XLSX; 33 rows; staging 9 links/62h + 3 proposals/23h; Production readonly 12 links/85h + 0 proposals; subtotal 1071458c; replay zero writes; no DB/network/apply.`)
