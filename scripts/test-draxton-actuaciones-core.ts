import assert from 'node:assert/strict'
import {
  ACTUACION_LIMITS,
  ActuacionValidationError,
  buildActuacion,
  calcAmount,
  computePrivateCost,
  eligibleForDelivery,
  reconcileBillingGroup,
  parseDecimalCents,
  parseMinutes,
  pendingTotals,
  selectRate,
  sourceFingerprint,
  validateDate,
} from '../lib/draxton-actuaciones-core'
import type { ActuacionDraft, ActuacionRate, ActuacionRow } from '../lib/draxton-actuaciones-contract'

// All fixtures are synthetic, test-only data. No DB, files, environment, network or payroll writes.
const technician = { id: 'synthetic-tech', nombre: 'Técnico sintético autorizado' }
const rate: ActuacionRate = {
  id: 'synthetic-rate-v1', version: 1, from: '2026-01-01',
  hourCents: 5166, kmCents: 28, fixedCents: 2500,
  travelMode: 'pendiente', notes: 'Fixture sintético de prueba',
}
const draft: ActuacionDraft = {
  tecnicoId: technician.id, tecnicoNombre: 'Nombre NO autorizado que debe ignorarse',
  fecha: '2026-12-01', horas: '01:30', tipo: 'presencial',
  km: '100', gasto: '0', tarifaHora: '', descripcion: 'Actuación sintética',
  solicitadoPor: 'Solicitante sintético', incidenciaId: null,
  pagadoNomina: false, mesNomina: null, observaciones: '',
}
let passed = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    passed += 1
  } catch (error) {
    console.error(`FAIL: ${name}`)
    throw error
  }
}
function build(changes: Partial<ActuacionDraft> = {}, chosen: ActuacionRate = rate): ActuacionRow {
  return buildActuacion({ ...draft, ...changes }, chosen, technician)
}

check('strict durations and explicit zero', () => {
  assert.equal(parseMinutes(''), null)
  assert.equal(parseMinutes('PENDIENTES'), null)
  assert.equal(parseMinutes('00:00'), 0)
  assert.equal(parseMinutes('01:30'), 90)
  assert.equal(parseMinutes('24:00'), 1440)
  assert.equal(parseMinutes('99:59'), ACTUACION_LIMITS.maxMinutes)
  for (const bad of ['0', '0:00', '1:30', '01:60', '01:99', '100:00', '-1:00', '01:3', '01.30', ' 01:30', '01:30 ', '01:30\n', 'pendientes', ' ', 'PENDIENTES\n']) {
    assert.throws(() => parseMinutes(bad), ActuacionValidationError, bad)
  }
  assert.throws(() => parseMinutes(null as unknown as string))
})

check('ES/EN decimal hundredths and safe boundaries', () => {
  for (const [input, expected] of [['0', 0], ['00', 0], ['51,66', 5166], ['51.66', 5166], ['0,1', 10], ['100', 10000], ['1.01', 101], ['0001,20', 120], ['90071992547409.91', Number.MAX_SAFE_INTEGER]] as const) {
    assert.equal(parseDecimalCents(input, 'Prueba'), expected)
  }
  for (const bad of ['', ' ', ' 1', '1 ', '1\n', '-1', '+1', '1e3', 'Infinity', 'NaN', '0x10', '.5', ',5', '1.', '1,', '1.001', '1,001', '1.234,56', '1,234.56', '90071992547409.92', '9'.repeat(100), '0'.repeat(100)]) {
    assert.throws(() => parseDecimalCents(bad, 'Prueba'), ActuacionValidationError, bad)
  }
  assert.throws(() => parseDecimalCents(1 as unknown as string, 'Prueba'))
})

check('real Gregorian ISO dates including leap centuries', () => {
  for (const valid of ['0001-01-01', '2000-02-29', '2024-02-29', '2026-12-31', '9999-12-31']) assert.equal(validateDate(valid), valid)
  for (const invalid of ['2026-02-29', '1900-02-29', '2100-02-29', '2026-04-31', '2026-00-01', '2026-13-01', '2026-01-00', '0000-01-01', '2026-1-01', '2026-01-1', '2026-01-01\n', '2026-01-01T00:00:00Z', ' 2026-01-01']) assert.throws(() => validateDate(invalid), ActuacionValidationError, invalid)
})

check('hourly billing never includes kilometres or fixed onsite/remote charges', () => {
  assert.equal(build({ km: '0' }).amountCents, 7749) // 01:30 × 5166 / 60.
  assert.equal(build({ horas: '00:00' }).amountCents, 0) // Km are private costs only.
  assert.equal(build().amountCents, 7749)
  assert.equal(build({ tipo: 'remoto', gasto: '12,34' }).amountCents, 8983)
  assert.equal(build({}, { ...rate, kmCents: Number.MAX_SAFE_INTEGER }).amountCents, 7749)
  assert.deepEqual(build().pendingReasons, [])
})

check('all explicit travel modes', () => {
  const expected = { fijo_km: 2623, horas_km: 7872, fijo_horas_km: 10372 } as const
  for (const travelMode of ['fijo_km', 'horas_km', 'fijo_horas_km'] as const) {
    const row = build({ tipo: 'desplazamiento', gasto: '1,23' }, { ...rate, travelMode })
    assert.equal(row.amountCents, expected[travelMode], travelMode)
  }
  const unresolved = build({ tipo: 'desplazamiento' })
  assert.equal(unresolved.amountCents, null)
  assert.deepEqual(unresolved.pendingReasons, ['Modo de desplazamiento pendiente'])
})

check('unknown hours stay unknown, including zero hourly rate', () => {
  for (const horas of ['', 'PENDIENTES']) {
    const row = build({ horas })
    assert.equal(row.minutos, null)
    assert.equal(row.amountCents, null)
    assert.deepEqual(row.pendingReasons, ['Horas pendientes'])
    assert.equal(build({ horas }, { ...rate, hourCents: 0 }).amountCents, null)
    for (const travelMode of ['horas_km', 'fijo_horas_km'] as const) {
      assert.equal(build({ tipo: 'desplazamiento', horas }, { ...rate, travelMode }).amountCents, null)
    }
    assert.equal(build({ tipo: 'desplazamiento', horas }, { ...rate, travelMode: 'fijo_km' }).amountCents, 2500)
  }
  assert.equal(build({ horas: '00:00', km: '0' }).amountCents, 0)
})

check('expense cannot silently ignore time or distance', () => {
  assert.equal(build({ tipo: 'gasto', horas: '', km: '0', gasto: '12,34' }).amountCents, 1234)
  assert.equal(build({ tipo: 'gasto', horas: '00:00', km: '0', gasto: '0' }).amountCents, 0)
  assert.throws(() => build({ tipo: 'gasto', km: '0' }), /no admite horas/)
  assert.throws(() => build({ tipo: 'gasto', horas: '', km: '0,01' }), /no admite horas/)
})

check('integer rational half-up rounding once on the combined total', () => {
  assert.equal(build({ horas: '00:01', km: '0' }, { ...rate, hourCents: 30 }).amountCents, 1)
  assert.equal(build({ horas: '00:01', km: '0' }, { ...rate, hourCents: 29 }).amountCents, 0)
  // Half-up only on billable hours: km 0.5 cents is not invoiced.
  assert.equal(build({ horas: '00:01', km: '0.5' }, { ...rate, hourCents: 30, kmCents: 1 }).amountCents, 1)
  assert.equal(build({ horas: '00:01', km: '0.5' }, { ...rate, hourCents: 29, kmCents: 1 }).amountCents, 0)
  const high = build({ horas: '00:30', km: '0' }, { ...rate, hourCents: Number.MAX_SAFE_INTEGER })
  assert.equal(high.amountCents, Number((BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1)) / BigInt(2)))
  assert.equal(build({ horas: '01:00', km: '0' }, { ...rate, hourCents: Number.MAX_SAFE_INTEGER }).amountCents, Number.MAX_SAFE_INTEGER)
  assert.throws(() => build({ horas: '01:00', km: '0', gasto: '0.01' }, { ...rate, hourCents: Number.MAX_SAFE_INTEGER }), /rango entero seguro/)
})

check('UUID, version, defaults and authoritative technician', () => {
  const row = build()
  assert.match(row.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  assert.notEqual(row.id, build().id)
  assert.equal(row.version, 1)
  assert.equal(row.tecnicoNombre, technician.nombre)
  assert.equal(row.estado, 'pendiente')
  assert.equal(row.albaranId, null)
  assert.equal(row.albaranNumero, null)
  assert.equal(row.facturaNumero, null)
  assert.equal(row.createdAt, undefined)
  assert.equal(row.updatedAt, undefined)
  assert.throws(() => buildActuacion(draft, rate, null), /seleccione un técnico/)
  assert.throws(() => build({ tecnicoId: null }), /identificador/)
  assert.throws(() => build({ tecnicoId: 'not-authoritative' }), /identificador/)
  assert.throws(() => buildActuacion(draft, rate, { id: technician.id, nombre: '' }), /obligatorio/)
  assert.throws(() => buildActuacion(draft, rate, { id: technician.id, nombre: 'x'.repeat(ACTUACION_LIMITS.nameLength + 1) }))
})

check('historical snapshot, original row and draft stay immutable', () => {
  const row = build({ tarifaHora: '49,00' })
  const original = JSON.stringify(row)
  const source = { sheet: 'Synthetic', row: 2, fingerprint: 'synthetic-fingerprint', fileSha256: 'synthetic-file-hash' }
  const previous: ActuacionRow = { ...row, source, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:01Z' }
  const edited = buildActuacion({ ...draft, gasto: '1' }, { ...rate, hourCents: 9999, kmCents: 9999, fixedCents: 9999, travelMode: 'fijo_horas_km' }, technician, previous)
  assert.equal(edited.id, previous.id)
  assert.equal(edited.version, 2)
  assert.deepEqual(edited.rate, rate)
  assert.notEqual(edited.rate, previous.rate)
  assert.equal(edited.hourRateCents, 4900)
  assert.equal(edited.amountCents, 7450)
  assert.equal(edited.createdAt, previous.createdAt)
  assert.equal(edited.updatedAt, previous.updatedAt)
  assert.deepEqual(edited.source, previous.source)
  assert.notEqual(edited.source, previous.source)
  assert.equal(JSON.stringify(row), original)
  assert.equal(draft.tecnicoNombre, 'Nombre NO autorizado que debe ignorarse')
  assert.equal(rate.hourCents, 5166)
})

check('explicit new snapshot and explicit hourly override', () => {
  const previous = build({ tarifaHora: '49' })
  const selected = { ...rate, id: 'synthetic-rate-v2', version: 2, from: '2026-11-01', hourCents: 6000 }
  const edited = buildActuacion(draft, selected, technician, previous)
  assert.deepEqual(edited.rate, selected)
  assert.equal(edited.hourRateCents, 6000)
  assert.equal(edited.amountCents, 9000)
  assert.equal(buildActuacion({ ...draft, tarifaHora: '60' }, rate, technician, previous).hourRateCents, 6000)
  assert.equal(build({ tarifaHora: '0' }).hourRateCents, 0)
  assert.throws(() => build(draft, { ...rate, from: '2027-01-01' }), /no vigente/)
})

check('nonpending edits and version overflow fail', () => {
  const row = build()
  for (const estado of ['en_albaran', 'facturado', 'informativo'] as const) assert.throws(() => buildActuacion(draft, rate, technician, { ...row, estado }), /pendientes/)
  for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER]) assert.throws(() => buildActuacion(draft, rate, technician, { ...row, version }))
})

check('enums, finite integer snapshots and bounded fields', () => {
  assert.throws(() => build({ tipo: 'other' as ActuacionDraft['tipo'] }), /Tipo/)
  assert.throws(() => build({}, { ...rate, travelMode: 'other' as ActuacionRate['travelMode'] }), /Modo/)
  for (const bad of [-1, Infinity, NaN, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const key of ['hourCents', 'kmCents', 'fixedCents'] as const) assert.throws(() => build({}, { ...rate, [key]: bad }))
  }
  assert.throws(() => build({}, { ...rate, version: 0 }))
  assert.throws(() => build({}, { ...rate, from: '2026-02-30' }))
  assert.throws(() => build({ km: '1000000.01' }), /Kilómetros/)
  assert.throws(() => build({ gasto: '1000000000.01' }), /Gasto/)
  assert.throws(() => build({ km: '' }))
  assert.throws(() => build({ gasto: '' }))
  assert.throws(() => build({ tarifaHora: '1.001' }))
  assert.throws(() => build({ descripcion: 'x'.repeat(ACTUACION_LIMITS.descriptionLength + 1) }))
  assert.throws(() => build({ solicitadoPor: 'x'.repeat(ACTUACION_LIMITS.requestedByLength + 1) }))
  assert.throws(() => build({ observaciones: 'x'.repeat(ACTUACION_LIMITS.observationsLength + 1) }))
  assert.throws(() => build({ incidenciaId: '' }))
  assert.throws(() => build({ descripcion: 'nul\u0000' }))
  assert.equal(build({ descripcion: '  descripción\nmultilínea  ' }).descripcion, 'descripción\nmultilínea')
})

check('payroll month is required only when paid and there are no writes', () => {
  assert.equal(build({ pagadoNomina: true, mesNomina: '2026-12' }).mesNomina, '2026-12')
  for (const mesNomina of [null, '', '2026-00', '2026-13', '0000-01', '2026-1', '2026-12-01', '2026-12\n']) assert.throws(() => build({ pagadoNomina: true, mesNomina }))
  assert.equal(build({ pagadoNomina: false, mesNomina: '2026-12' }).mesNomina, null)
  assert.equal(build({ pagadoNomina: false, mesNomina: 'invalid' }).mesNomina, null)
  assert.throws(() => build({ pagadoNomina: 'true' as unknown as boolean }))
})

check('calculator independently validates runtime input', () => {
  const row = build()
  for (const minutos of [undefined, -1, 0.5, 6000, Infinity]) assert.throws(() => calcAmount({ ...row, minutos } as unknown as ActuacionRow))
  for (const key of ['kmHundredths', 'gastoCents', 'hourRateCents'] as const) assert.throws(() => calcAmount({ ...row, [key]: -1 }))
  assert.throws(() => calcAmount({ ...row, tipo: 'other' } as unknown as ActuacionRow))
})

check('rate selection by effective day/version is deterministic and detached', () => {
  const old = { ...rate, from: '2026-01-01' }
  const newer = { ...rate, id: 'synthetic-new', from: '2026-06-01', version: 2 }
  const sameDateLowerVersion = { ...newer, id: 'synthetic-low-version', version: 1 }
  const future = { ...rate, id: 'synthetic-future', from: '2027-01-01', version: 3 }
  const list = [future, sameDateLowerVersion, newer, old]
  assert.deepEqual(selectRate(list, '2026-05-31'), old)
  assert.deepEqual(selectRate(list, '2026-06-01'), newer)
  assert.deepEqual(selectRate([...list].reverse(), '2026-06-01'), newer)
  assert.notEqual(selectRate(list, '2026-06-01'), newer)
  assert.deepEqual(list, [future, sameDateLowerVersion, newer, old])
  assert.throws(() => selectRate([], '2026-12-01'), /No existe/)
  assert.throws(() => selectRate(list, '2025-12-31'), /No existe/)
  assert.throws(() => selectRate(list, '2026-02-30'), /Fecha/)
  const tie = { ...newer, id: 'aaa-synthetic-tie' }
  assert.equal(selectRate([newer, tie], '2026-06-01').id, tie.id)
  assert.equal(selectRate([tie, newer], '2026-06-01').id, tie.id)
})

check('pending totals distinguish null and zero and ignore billed/delivery rows', () => {
  const known = build()
  const zero = build({ horas: '00:00', km: '0' })
  const unknown = build({ horas: '' })
  const billed: ActuacionRow = { ...known, estado: 'facturado', amountCents: Number.MAX_SAFE_INTEGER }
  const delivered: ActuacionRow = { ...known, estado: 'en_albaran', amountCents: null }
  const historical: ActuacionRow = { ...known, fecha: '2025-12-31' }
  const informative: ActuacionRow = { ...known, estado: 'informativo' }
  assert.deepEqual(pendingTotals([known, zero, unknown, billed, delivered, historical, informative]), { pendingCount: 3, pendingKnownCents: 7749, pendingUnknownCount: 1 })
  assert.deepEqual(pendingTotals([]), { pendingCount: 0, pendingKnownCents: 0, pendingUnknownCount: 0 })
  assert.throws(() => pendingTotals([{ ...known, amountCents: Number.MAX_SAFE_INTEGER }, { ...known, amountCents: 1 }]), /rango entero seguro/)
  assert.throws(() => pendingTotals([{ ...known, amountCents: -1 }]))
})

check('Actualizacion uses 10652 cents per real hour, private cost never multiplied by four', () => {
  const update = build({ tipo: 'actualizacion', horas: '08:00', km: '100', actualizacionId: 'synthetic-execution-20260725', tarifaHora: '18' })
  assert.equal(update.hourRateCents, 10652)
  assert.equal(update.amountCents, 85216)
  assert.equal(update.actualizacionId, 'synthetic-execution-20260725')
  assert.deepEqual(update.privateCost, { hourCents: 1800, kmCents: 28, totalCents: 17200 })
  assert.equal(calcAmount({ ...update, hourRateCents: 1 }).amountCents, 85216)
  const edited = buildActuacion({ ...draft, tipo: 'actualizacion', horas: '08:00' }, rate, technician, update)
  assert.equal(edited.actualizacionId, update.actualizacionId)
  assert.throws(() => build({ actualizacionId: '' }), /Actualización/)
  assert.throws(() => build({ actualizacionId: 'x'.repeat(129) }), /Actualización/)
})

check('explicit fixed travel uses agreed 47.37 and unknown mode stays unresolved', () => {
  const travel = build({ tipo: 'desplazamiento', horas: '', km: '999' }, { ...rate, fixedCents: 4737, travelMode: 'fijo_km' })
  assert.equal(travel.amountCents, 4737)
  assert.deepEqual(travel.pendingReasons, [])
  assert.equal(build({ tipo: 'desplazamiento' }, { ...rate, fixedCents: 4737 }).amountCents, null)
})

check('parking known 9.80 remains in declared pending totals but needs a receipt for delivery', () => {
  const parking = build({ tipo: 'gasto', horas: '', km: '0', gasto: '9.80' })
  assert.equal(parking.amountCents, 980)
  assert.deepEqual(parking.pendingReasons, ['Pendiente de justificante'])
  assert.equal(eligibleForDelivery(parking), false)
  assert.deepEqual(pendingTotals([parking]), { pendingCount: 1, pendingKnownCents: 980, pendingUnknownCount: 0 })
  const receipted = buildActuacion({ ...draft, tipo: 'gasto', horas: '', km: '0', gasto: '9.80', expenseReceiptRef: 'synthetic-receipt' }, rate, technician, parking)
  assert.equal(receipted.amountCents, 980)
  assert.deepEqual(receipted.pendingReasons, [])
  assert.equal(eligibleForDelivery(receipted), true)
  const retained = buildActuacion({ ...draft, tipo: 'gasto', horas: '', km: '0', gasto: '9.80' }, rate, technician, receipted)
  assert.equal(retained.expenseReceiptRef, 'synthetic-receipt')
  assert.deepEqual(retained.pendingReasons, [])
  assert.deepEqual(buildActuacion({ ...draft, tipo: 'gasto', horas: '', km: '0', gasto: '9.80', expenseReceiptRef: null }, rate, technician, receipted).pendingReasons, ['Pendiente de justificante'])
  assert.deepEqual(build({ tipo: 'gasto', horas: '', km: '0', gasto: '9.80', expenseReceiptRef: '  ' }).pendingReasons, ['Pendiente de justificante'])
})

check('historical rows are never pending or deliverable while manual 2027 remains allowed', () => {
  const old = build({ fecha: '2025-12-31' }, { ...rate, from: '2023-01-01' })
  assert.equal(old.estado, 'informativo')
  assert.equal(eligibleForDelivery({ ...old, estado: 'pendiente' }), false)
  assert.deepEqual(pendingTotals([{ ...old, estado: 'pendiente' }]), { pendingCount: 0, pendingKnownCents: 0, pendingUnknownCount: 0 })
  const future = build({ fecha: '2027-04-01' })
  assert.equal(future.estado, 'pendiente')
  assert.equal(eligibleForDelivery(future), true)
  for (const estado of ['informativo', 'en_albaran', 'facturado'] as const) assert.equal(eligibleForDelivery({ ...future, estado }), false)
  assert.equal(eligibleForDelivery({ ...future, amountCents: null }), false)
  assert.equal(eligibleForDelivery({ ...future, amountCents: -1 }), false)
})

check('private cost rounds exact combined real time and km and propagates unknown minutes', () => {
  assert.deepEqual(computePrivateCost({ minutos: 90, kmHundredths: 10000 }), { hourCents: 1800, kmCents: 28, totalCents: 5500 })
  assert.equal(computePrivateCost({ minutos: 0, kmHundredths: 2 }).totalCents, 1)
  assert.equal(computePrivateCost({ minutos: 0, kmHundredths: 0 }).totalCents, 0)
  assert.equal(computePrivateCost({ minutos: null, kmHundredths: 10000 }).totalCents, null)
  assert.throws(() => computePrivateCost({ minutos: -1, kmHundredths: 0 }))
  assert.throws(() => computePrivateCost({ minutos: 60, kmHundredths: -1 }))
})

check('group half-up largest remainder is deterministic, documented and idempotent with a signed minus cent', () => {
  const a = { ...build({ horas: '00:01', km: '0' }, { ...rate, hourCents: 30 }), id: 'synthetic-a', fecha: '2026-07-25' }
  const b = { ...a, id: 'synthetic-b' }
  const original = JSON.stringify([a, b])
  const result = reconcileBillingGroup([b, a])
  assert.equal(result.find(r => r.id === a.id)!.amountCents, 1)
  assert.equal(result.find(r => r.id === b.id)!.amountCents, 0)
  assert.equal(result.find(r => r.id === b.id)!.roundingAdjustmentCents, -1)
  assert.equal(result.reduce((sum, r) => sum + r.amountCents!, 0), 1)
  assert.equal(result.reduce((sum, r) => sum + r.roundingAdjustmentCents!, 0), -1)
  assert.ok(result.every(r => r.roundingGroup && r.amountCents === calcAmount(r).amountCents! + r.roundingAdjustmentCents!))
  assert.deepEqual(reconcileBillingGroup(result), result)
  assert.deepEqual(reconcileBillingGroup([a, b]).sort((x, y) => x.id.localeCompare(y.id)), [...result].sort((x, y) => x.id.localeCompare(y.id)))
  assert.equal(JSON.stringify([a, b]), original)
  assert.notEqual(result[0].rate, b.rate)
  assert.throws(() => reconcileBillingGroup([a, a]), /duplicado/)
})

check('rounding separates concept/rate and date precedence beats id without touching frozen history', () => {
  const first = { ...build({ horas: '00:01', km: '0' }, { ...rate, hourCents: 30 }), id: 'z', fecha: '2026-07-24' }
  const second = { ...first, id: 'a', fecha: '2026-07-25' }
  const remote = { ...second, id: 'remote', tipo: 'remoto' as const }
  const other = { ...second, id: 'other', rate: { ...second.rate, version: 2 } }
  const frozen = { ...second, id: 'frozen', estado: 'en_albaran' as const, amountCents: 42 }
  const old = { ...second, id: 'old', fecha: '2025-12-31', amountCents: 42 }
  const unknown = { ...build({ horas: '' }), id: 'unknown' }
  const result = reconcileBillingGroup([second, first, remote, other, frozen, old, unknown])
  assert.equal(result[0].amountCents, 0)
  assert.equal(result[1].amountCents, 1)
  assert.equal(result[2].amountCents, 1)
  assert.equal(result[3].amountCents, 1)
  assert.equal(result[4].amountCents, 42)
  assert.equal(result[5].amountCents, 42)
  assert.equal(result[6].amountCents, null)
  assert.deepEqual(result[6].pendingReasons, ['Horas pendientes'])
  assert.equal(result[6].roundingGroup, undefined)
  assert.equal(result[6].roundingAdjustmentCents, undefined)
  assert.equal(buildActuacion({ ...draft, horas: '01:00' }, rate, technician, result[6]).amountCents, 5166)
})

check('group target agrees with exact BigInt totals including positive adjustment and overflow', () => {
  const small = { ...build({ horas: '00:01', km: '0' }, { ...rate, hourCents: 20 }), id: 'synthetic-0' }
  const smallRows = [small, { ...small, id: 'synthetic-1' }, { ...small, id: 'synthetic-2' }]
  const allocated = reconcileBillingGroup(smallRows)
  assert.equal(allocated.reduce((sum, r) => sum + r.amountCents!, 0), 1)
  assert.equal(allocated[0].roundingAdjustmentCents, 1)
  const varied = Array.from({ length: 25 }, (_, index) => ({ ...build({ horas: `00:${String(index + 1).padStart(2, '0')}`, km: '9.99' }, { ...rate, hourCents: 2663 }), id: `synthetic-${String(index).padStart(2, '0')}` }))
  const numerator = varied.reduce((sum, r) => sum + BigInt(r.minutos!) * BigInt(2663), BigInt(0))
  const expected = Number((numerator + BigInt(30)) / BigInt(60))
  const rounded = reconcileBillingGroup(varied)
  assert.equal(rounded.reduce((sum, r) => sum + r.amountCents!, 0), expected)
  assert.deepEqual(reconcileBillingGroup(rounded), rounded)
  const huge = { ...build({ horas: '01:00', km: '0' }, { ...rate, hourCents: Number.MAX_SAFE_INTEGER }), id: 'synthetic-huge-1' }
  assert.throws(() => reconcileBillingGroup([huge, { ...huge, id: 'synthetic-huge-2' }]), /rango entero seguro/)
})

check('editing reconciled metadata preserves exact base-plus-adjustment without cumulative drift', () => {
  const chosen = { ...rate, hourCents: 30 }
  const a = { ...build({ horas: '00:01', km: '0' }, chosen), id: 'synthetic-a' }
  const b = { ...a, id: 'synthetic-b', declaredBy: 'Víctor' }
  const [, adjusted] = reconcileBillingGroup([a, b])
  const sameDraft = { ...draft, horas: '00:01', km: '0', descripcion: 'Public edit' }
  const edited = buildActuacion(sameDraft, chosen, technician, adjusted)
  assert.equal(edited.amountCents, 0)
  assert.equal(edited.roundingAdjustmentCents, -1)
  assert.equal(edited.declaredBy, 'Víctor')
  const again = buildActuacion(sameDraft, chosen, technician, edited)
  assert.equal(again.amountCents, 0)
  const economic = buildActuacion({ ...sameDraft, horas: '00:02' }, chosen, technician, edited)
  assert.equal(economic.amountCents, 1)
  assert.equal(economic.roundingAdjustmentCents, 0)
  assert.equal(reconcileBillingGroup([a, economic]).reduce((sum, r) => sum + r.amountCents!, 0), 2)
  assert.throws(() => buildActuacion(sameDraft, chosen, technician, { ...adjusted, amountCents: 7 }), /base y ajuste/)
  assert.throws(() => buildActuacion(sameDraft, chosen, technician, { ...adjusted, roundingAdjustmentCents: 0.5 }), /entero firmado/)
})

check('canonical content fingerprint ignores object key order only', () => {
  const one = { fecha: '2026-12-01', nested: { hours: '01:30', km: 100 }, rows: [1, 2] }
  const two = { rows: [1, 2], nested: { km: 100, hours: '01:30' }, fecha: '2026-12-01' }
  assert.match(sourceFingerprint(one), /^[a-f0-9]{64}$/)
  assert.equal(sourceFingerprint(one), sourceFingerprint(two))
  assert.equal(sourceFingerprint(one), sourceFingerprint(one))
  assert.notEqual(sourceFingerprint(one), sourceFingerprint({ ...one, rows: [2, 1] }))
  assert.notEqual(sourceFingerprint('1'), sourceFingerprint(1))
  assert.notEqual(sourceFingerprint('abc'), sourceFingerprint('abc '))
  assert.equal(sourceFingerprint(null), '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b')
  for (const invalid of [undefined, NaN, Infinity, BigInt(1), new Date('2026-12-01'), { omitted: undefined }, new Array(2)]) assert.throws(() => sourceFingerprint(invalid))
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  assert.throws(() => sourceFingerprint(cyclic), /circular/)
  const shared = { x: 1 }
  assert.equal(sourceFingerprint([shared, shared]), sourceFingerprint([{ x: 1 }, { x: 1 }]))
})

check('public validation errors have a safe HTTP 400 discriminator', () => {
  const invalidOperations = [
    () => parseMinutes('bad'),
    () => parseDecimalCents('-1', 'Gasto'),
    () => validateDate('2026-02-30'),
    () => selectRate([], '2026-12-01'),
    () => buildActuacion(draft, rate, null),
    () => build({ pagadoNomina: true, mesNomina: null }),
    () => calcAmount({ ...build(), minutos: -1 }),
    () => sourceFingerprint(undefined),
  ]
  for (const operation of invalidOperations) {
    assert.throws(operation, error => {
      assert.ok(error instanceof ActuacionValidationError)
      assert.ok(error instanceof Error)
      assert.equal(error.name, 'ActuacionValidationError')
      assert.equal(error.status, 400)
      assert.ok(error.message.length > 0)
      return true
    })
  }
})

console.log(`OK Draxton core: ${passed} grupos de pruebas sintéticas; sin DB/red/env/nóminas.`)
