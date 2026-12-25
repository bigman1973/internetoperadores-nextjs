import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  buildConfirmingAlerts, buildMissingPaymentAlerts, buildRecurringInvoiceAlerts,
  buildReturnedPaymentAlerts, collectBusinessAlerts, madridAlertCalendar, normalizeSupplierTaxId,
  type AlertSource, type BankAlertSource, type ConfirmingAlertSource, type RecurringInvoiceSource,
} from '../lib/estado-panel/alerts'
import {
  calculateBankInvoicing, type B4DocumentLineInput, type CanonicalInvoiceInput,
} from '../lib/finanzas/bank-invoicing-core'

const NOW = new Date('2026-12-24T14:00:00Z')
const complete = <T>(data: T): AlertSource<T> => ({ data, complete: true })
function purchase(day: string, change: Partial<RecurringInvoiceSource> = {}): RecurringInvoiceSource {
  return { id: `purchase:${day}`, supplier: 'Proveedor de prueba', taxId: 'B12345678', number: `INV:${day}`,
    day, total: '100.00', quality: 'VALIDA', copyOfId: null, state: 'VALIDADA', nature: 'FACTURA_RECIBIDA',
    identityConflict: false, externalDuplicate: false, economic: true, ...change }
}
const recurring = () => [purchase('2026-10-10'), purchase('2026-11-10')]
function invoice(change: Partial<CanonicalInvoiceInput> = {}): CanonicalInvoiceInput {
  return { id: 'fi-1', sourceTotalText: '10.00', b2Economic: true, numFactura: 'TEST-1', cliente: 'Cliente sintético',
    fechaISO: '2026-12-01', fechaVencimientoISO: '2026-12-20', facturaISPId: null, ...change }
}
function b4(cents: number, change: Partial<B4DocumentLineInput> = {}): B4DocumentLineInput {
  return { invoiceId: 'fi-1', lineId: `line:${cents}`, movementId: `movement:${cents}`, signedCents: cents,
    active: true, documentActive: true, documentKind: 'FACTURA_EMITIDA', wrapperTargetCents: 1000,
    operationApplied: true, operationReverted: false, movementJustified: true, physicalBankCents: cents,
    sumAllActiveCents: cents, activeDocumentLineCount: 1, allActiveLinesApplied: true, ...change }
}
function bank(options: { invoices?: CanonicalInvoiceInput[]; lines?: B4DocumentLineInput[]; state?: string } = {}): BankAlertSource {
  const invoices = options.invoices ?? [invoice()]
  return {
    population: calculateBankInvoicing({ invoices, directDocumentLines: options.lines ?? [b4(700)],
      bankCoverage: { status: 'KNOWN', asOf: '2026-12-24', activeAccountCount: 1, accountsWithKnownCutoff: 1 } }),
    invoiceStates: invoices.map(row => ({ id: row.id, state: options.state ?? 'EMITIDA' })),
    returns: [], unattributedReturns: 0, legacyReturnsPresent: false,
  }
}
function confirming(change: Partial<ConfirmingAlertSource['documents'][number]> = {}): ConfirmingAlertSource {
  return { documents: [{ id: 'c11-v2', confirmingId: 'document-1', version: 2, day: '2026-12-22',
    state: 'CUADRA', hasCurrentSupport: false, hasRevokedSupport: false, ...change }], withoutDocumentaryEvidence: 0 }
}

test('Madrid: cambio de mes/año no depende del día UTC; incluye horario de verano', () => {
  assert.deepEqual(madridAlertCalendar(new Date('2026-12-31T23:30:00Z')), {
    day: '2027-01-01', month: '2027-01', previousMonth: '2026-12', secondPreviousMonth: '2026-11',
  })
  assert.equal(madridAlertCalendar(new Date('2026-06-30T22:30:00Z')).month, '2026-07')
  assert.equal(madridAlertCalendar(new Date('2026-03-31T21:30:00Z')).month, '2026-03')
  assert.throws(() => madridAlertCalendar(new Date('invalid')), /FECHA_INVALIDA/)
})

test('CIF normalizado: puntuación y prefijo ES no duplican al mismo proveedor; sin fuzzy nombres', () => {
  assert.equal(normalizeSupplierTaxId(' es B-123.456-78 '), 'B12345678')
  assert.equal(normalizeSupplierTaxId('DESCONOCIDO'), null)
  const result = buildRecurringInvoiceAlerts(complete([
    purchase('2026-10-10', { taxId: 'ES B-12345678', supplier: 'Nombre antiguo' }),
    purchase('2026-11-10', { taxId: 'b12345678', supplier: 'Nombre nuevo' }),
  ]), NOW)
  assert.equal(result.count, 1)
  assert.match(result.items[0].detail, /suposición por los meses anteriores/)
  assert.match(result.items[0].detail, /no una deuda/)
})

test('recurrencia necesita ambos meses previos, no dos facturas del mismo mes', () => {
  assert.equal(buildRecurringInvoiceAlerts(complete([
    purchase('2026-11-01'), purchase('2026-11-15'), purchase('2026-09-01'),
  ]), NOW).count, 0)
  assert.equal(buildRecurringInvoiceAlerts(complete(recurring()), NOW).count, 1)
})

test('factura válida del mes suprime alerta; factura futura no anticipa la recepción a hoy', () => {
  assert.equal(buildRecurringInvoiceAlerts(complete([...recurring(), purchase('2026-12-01')]), NOW).count, 0)
  assert.equal(buildRecurringInvoiceAlerts(complete([...recurring(), purchase('2026-12-25')]), NOW).count, 1)
})

test('copias/abonos/soportes/rechazadas/conflictos no establecen recurrencia ni ocultan la ausencia', () => {
  const excluded: Partial<RecurringInvoiceSource>[] = [
    { quality: 'COPIA' }, { copyOfId: 'canonical' }, { total: '-100.00' }, { total: '0' },
    { total: 'NaN' }, { total: '1.234' }, { nature: 'SOPORTE_CONFIRMING_CLIENTE' },
    { state: 'RECHAZADA' }, { state: 'PENDIENTE_REVISION' }, { identityConflict: true },
    { externalDuplicate: true }, { economic: false }, { quality: 'REVISAR_LECTURA' },
  ]
  for (const fields of excluded) {
    assert.equal(buildRecurringInvoiceAlerts(complete([purchase('2026-10-10', fields), purchase('2026-11-10')]), NOW).count, 0, JSON.stringify(fields))
    assert.equal(buildRecurringInvoiceAlerts(complete([...recurring(), purchase('2026-12-01', fields)]), NOW).count, 1, JSON.stringify(fields))
  }
})

test('duplicados de facturas no duplican proveedor ni count; CIF ausente tiene limitación visible', () => {
  const result = buildRecurringInvoiceAlerts(complete([...recurring(), ...recurring(),
    purchase('2026-11-15', { taxId: null }),
  ]), NOW)
  assert.equal(result.count, null)
  assert.equal(result.state, 'unavailable')
  assert.equal(result.items.length, 1)
  assert.match(result.detail, /1 facturas sin CIF válido/)
  assert.match(result.detail, /no sabemos si ya se han importado todos los documentos/)
})

test('mes Madrid enero usa noviembre y diciembre, y cambia la ausencia mensual', () => {
  const january = new Date('2026-12-31T23:30:00Z')
  const rows = [purchase('2026-11-10'), purchase('2026-12-10')]
  assert.equal(buildRecurringInvoiceAlerts(complete(rows), NOW).count, 0)
  const result = buildRecurringInvoiceAlerts(complete(rows), january)
  assert.equal(result.count, 1)
  assert.match(result.items[0].detail, /no encontramos una validada de 2027-01 a 2027-01-01/)
})

test('lista acotada conserva agregado exacto y truncated explícito', () => {
  const rows = Array.from({ length: 24 }, (_, i) => [
    purchase('2026-10-01', { taxId: `B${String(i).padStart(8, '0')}` }),
    purchase('2026-11-01', { taxId: `B${String(i).padStart(8, '0')}` }),
  ]).flat()
  const result = buildRecurringInvoiceAlerts(complete(rows), NOW)
  assert.equal(result.count, 24)
  assert.equal(result.items.length, 20)
  assert.equal(result.truncated, true)
  assert.match(result.detail, /hay 24 casos verificados/)
})

test('lectura parcial no demuestra faltante: unavailable/null, nunca count de la muestra', () => {
  const result = buildRecurringInvoiceAlerts({ data: recurring(), complete: false }, NOW)
  assert.equal(result.state, 'unavailable')
  assert.equal(result.count, null)
  assert.deepEqual(result.items, [])
  assert.equal(buildMissingPaymentAlerts({ data: bank(), complete: false }, NOW).count, null)
  assert.equal(buildReturnedPaymentAlerts({ data: bank(), complete: false }).count, null)
  assert.equal(buildConfirmingAlerts({ data: confirming(), complete: false }, NOW).count, null)
})

test('cobro parcial viene del neto nativo B4 y no de FacturaEmitida.estado', () => {
  const result = buildMissingPaymentAlerts(complete(bank({ state: 'COBRADA' })), NOW)
  assert.equal(result.count, 1)
  assert.match(result.items[0].detail, /3,00\s*€/)
  const settled = buildMissingPaymentAlerts(complete(bank({ lines: [b4(1000)], state: 'IMPAGADA' })), NOW)
  assert.equal(settled.count, 0)
  assert.equal(settled.state, 'ready')
})

test('ANULADA sólo veta una cancelación; no se trata como pendiente ni devolución', () => {
  const source = bank({ state: 'ANULADA', lines: [b4(1000), b4(-100)] })
  source.returns = [{ invoiceId: 'fi-1', linkId: 'line:-100', kind: 'direct' }]
  assert.equal(buildMissingPaymentAlerts(complete(source), NOW).count, 0)
  assert.equal(buildReturnedPaymentAlerts(complete(source)).count, 0)
})

test('legacy sin prueba B4 nunca se convierte en cobro esperado por el estado', () => {
  const result = buildMissingPaymentAlerts(complete(bank({ lines: [], state: 'IMPAGADA' })), NOW)
  assert.equal(result.state, 'unavailable')
  assert.equal(result.count, null)
  assert.deepEqual(result.items, [])
  assert.match(result.detail, /No damos por impagada una factura antigua sólo por su estado guardado/)
})

test('cobro exige vencimiento anterior a hoy y fecha fiable, no vencido hoy o futuro', () => {
  for (const due of ['2026-12-24', '2026-12-25']) {
    assert.equal(buildMissingPaymentAlerts(complete(bank({ invoices: [invoice({ fechaVencimientoISO: due })] })), NOW).count, 0)
  }
  for (const due of [null, '2026-02-30']) {
    assert.equal(buildMissingPaymentAlerts(complete(bank({ invoices: [invoice({ fechaVencimientoISO: due })] })), NOW).count, null)
  }
})

test('sin extracto completo hasta hoy no se afirma ausencia de cobro', () => {
  for (const status of ['PARTIAL', 'UNKNOWN', 'KNOWN'] as const) {
    const source = bank()
    source.population.bankCoverage = { ...source.population.bankCoverage, status, asOf: '2026-12-23' }
    const result = buildMissingPaymentAlerts(complete(source), NOW)
    assert.equal(result.state, 'unavailable')
    assert.equal(result.count, null)
    assert.equal(result.items.length, 0)
  }
})

test('certezas parciales se muestran sin total falso cuando hay otras facturas desconocidas', () => {
  const source = bank({ invoices: [invoice(), invoice({ id: 'legacy' })] })
  const result = buildMissingPaymentAlerts(complete(source), NOW)
  assert.equal(result.state, 'unavailable')
  assert.equal(result.count, null)
  assert.equal(result.items.length, 1)
  assert.match(result.detail, /1 casos no comprobables/)
})

test('reversión B4 o cierre físico inválido no produce un cobro pendiente cierto', () => {
  for (const fields of [{ operationReverted: true }, { active: false }, { movementJustified: false }, { sumAllActiveCents: 699 }]) {
    const source = bank({ lines: [b4(700, fields)] })
    const result = buildMissingPaymentAlerts(complete(source), NOW)
    assert.equal(result.count, null, JSON.stringify(fields))
    assert.equal(result.items.length, 0)
  }
})

test('devolución neta y duplicados: una factura afectada; recobro posterior elimina alerta', () => {
  const source = bank({ lines: [b4(1000), b4(-100)] })
  source.returns = [
    { invoiceId: 'fi-1', linkId: 'line:-100', kind: 'direct' },
    { invoiceId: 'fi-1', linkId: 'line:-100', kind: 'direct' },
  ]
  const result = buildReturnedPaymentAlerts(complete(source))
  assert.equal(result.count, 1)
  assert.equal(result.items.length, 1)
  const collected = bank({ lines: [b4(1000), b4(-100), b4(100)] })
  collected.returns = source.returns
  assert.equal(buildReturnedPaymentAlerts(complete(collected)).count, 0)
})

test('devolución sin atribución o factura en revisión deja count desconocido', () => {
  const source = bank({ lines: [b4(1000), b4(-100, { operationReverted: true })] })
  source.returns = [{ invoiceId: 'fi-1', linkId: 'line:-100', kind: 'direct' }]
  assert.equal(buildReturnedPaymentAlerts(complete(source)).count, null)
  const missing = bank({ invoices: [], lines: [] })
  missing.unattributedReturns = 1
  const result = buildReturnedPaymentAlerts(complete(missing))
  assert.equal(result.count, null)
  assert.equal(result.state, 'unavailable')
})

test('registros de devolución antiguos no se convierten en pendientes ni se ocultan como cero', () => {
  const source = bank({ invoices: [], lines: [] })
  source.legacyReturnsPresent = true
  const result = buildReturnedPaymentAlerts(complete(source))
  assert.equal(result.state, 'unavailable')
  assert.equal(result.count, null)
  assert.equal(result.items.length, 0)
  assert.match(result.detail, /registros antiguos de devoluciones/)
})

test('confirming usa versión documental con soporte vigente/revocado, no fechaPago null', () => {
  const pending = buildConfirmingAlerts(complete(confirming()), NOW)
  assert.equal(pending.count, 1)
  assert.match(pending.items[0].detail, /última versión del documento/)
  assert.match(pending.items[0].detail, /no significa que falte un cobro ni que haya deuda/)
  assert.equal(buildConfirmingAlerts(complete(confirming({ hasCurrentSupport: true })), NOW).count, 0)
  const revoked = buildConfirmingAlerts(complete(confirming({ hasRevokedSupport: true })), NOW)
  assert.equal(revoked.count, 1)
  assert.match(revoked.items[0].detail, /se anuló o se deshizo/)
  const review = buildConfirmingAlerts(complete(confirming({ state: 'REQUIERE_REVISION_DOCUMENTAL' })), NOW)
  assert.match(review.items[0].detail, /hay que revisar los documentos/)
  assert.equal(buildConfirmingAlerts(complete(confirming({ state: 'REQUIERE_REVISION_DOCUMENTAL', hasCurrentSupport: true })), NOW).count, 1)
  assert.equal(buildConfirmingAlerts(complete(confirming({ state: 'DESCONOCIDO' })), NOW).count, null)
  assert.equal(buildConfirmingAlerts(complete(confirming({ version: 0 })), NOW).count, null)
})

test('confirming sin C11 no da cero; documentos futuros no son pendientes de hoy', () => {
  const data = confirming()
  data.withoutDocumentaryEvidence = 3
  const result = buildConfirmingAlerts(complete(data), NOW)
  assert.equal(result.count, null)
  assert.equal(result.items.length, 1)
  assert.match(result.detail, /3 casos no comprobables/)
  assert.equal(buildConfirmingAlerts(complete(confirming({ day: '2026-12-25' })), NOW).count, 0)
})

test('fuentes vacías completas tienen cero real, distinto de unavailable', () => {
  const groups = [
    buildRecurringInvoiceAlerts(complete([]), NOW),
    buildMissingPaymentAlerts(complete(bank({ invoices: [], lines: [] })), NOW),
    buildReturnedPaymentAlerts(complete(bank({ invoices: [], lines: [] }))),
    buildConfirmingAlerts(complete({ documents: [], withoutDocumentaryEvidence: 0 }), NOW),
  ]
  for (const result of groups) {
    assert.equal(result.state, 'ready')
    assert.equal(result.count, 0)
    assert.equal(result.truncated, false)
  }
})

test('fallos independientes preservan grupos y no filtran mensajes SQL/credenciales', async () => {
  const result = await collectBusinessAlerts(NOW, {
    recurring: async () => { throw new Error('DATABASE_URL secret raw SQL') },
    bank: async () => complete(bank()),
    confirming: async () => complete(confirming()),
  })
  assert.deepEqual(result.map(row => row.key), ['missing-invoice', 'wrong-customer', 'missing-payment', 'returned-payment', 'pending-confirming'])
  assert.equal(result[0].count, null)
  assert.equal(result[1].count, null)
  assert.equal(result[2].count, 1)
  assert.equal(result[4].count, 1)
  assert.doesNotMatch(JSON.stringify(result), /DATABASE_URL|secret raw SQL/)
  const bankFailed = await collectBusinessAlerts(NOW, {
    recurring: async () => complete(recurring()),
    bank: async () => { throw new Error('DB unavailable') },
    confirming: async () => complete(confirming()),
  })
  assert.equal(bankFailed[0].count, 1)
  assert.equal(bankFailed[2].count, null)
  assert.equal(bankFailed[3].count, null)
  assert.equal(bankFailed[4].count, 1)
})

test('acciones son simples Revisar y enlaces constantes a pantallas existentes', async () => {
  const result = await collectBusinessAlerts(NOW, {
    recurring: async () => complete(recurring()), bank: async () => complete(bank()), confirming: async () => complete(confirming()),
  })
  for (const row of result.flatMap(group => group.items)) {
    assert.equal(row.action, 'Revisar')
    assert.ok(['/admin/finanzas/facturas', '/admin/finanzas/conciliar'].includes(row.href))
    assert.doesNotMatch(row.href, /https?:|\/api\/|confirmar|sync|\?/)
  }
})

test('texto visible sin jerga interna ni identificadores UUID como título de factura', async () => {
  const result = await collectBusinessAlerts(NOW, {
    recurring: async () => complete(recurring()),
    bank: async () => complete(bank({ invoices: [invoice({ numFactura: null })] })),
    confirming: async () => complete(confirming()),
  })
  assert.equal(result[2].items[0].title, 'Factura sin número')
  for (const row of result) {
    const visible = `${row.label} ${row.detail} ${row.items.map(item => `${item.title} ${item.detail}`).join(' ')}`
    assert.doesNotMatch(visible, /\b(?:B2|B4|B6|B7|C9|C11|legacy|canónic[oa]|población|atribución|soporte)\b/i)
  }
})

test('perímetro estático: sólo Prisma/SELECT y lector nativo, sin clientes ni escrituras', () => {
  const source = readFileSync(new URL('../lib/estado-panel/alerts.ts', import.meta.url), 'utf8')
  assert.match(source, /import\('@\/lib\/prisma'\)/)
  assert.match(source, /conciliar-bank-invoicing-db/)
  assert.match(source, /readConciliarBankInvoicingSources/)
  assert.match(source, /assertFinanceRuntimeReady\(tx\)/)
  assert.match(source, /assertConciliarRuntime\(tx\)/)
  assert.match(source, /facturaEconomicaSQL\('fr'\)/)
  assert.match(source, /version_soporte=s\.version/)
  assert.match(source, /newer\.version>l\.version/)
  assert.match(source, /historial_ubicaciones_facturas_recibidas h/)
  assert.match(source, /devolucionRemesa\.findMany\(\{ select: \{ id: true \}, take: 1 \}\)/)
  assert.doesNotMatch(source, /\.(create|update|upsert|delete|createMany|updateMany|deleteMany|\$executeRaw|\$executeRawUnsafe)\s*\(/)
  assert.doesNotMatch(source, /\bfetch\s*\(|axios|from ['"][^'"]*(graph|sync-jobs|ispgestion|mail)/i)
  assert.doesNotMatch(source, /process\.env\.[A-Z_]+\s*=/)
})

test('dos meses sin CIF no producen un cero fiable ni un grupo verde', () => {
  const result = buildRecurringInvoiceAlerts(complete([
    purchase('2026-10-10', { taxId: null }), purchase('2026-11-10', { taxId: null }),
  ]), NOW)
  assert.equal(result.state, 'unavailable')
  assert.equal(result.count, null)
  assert.deepEqual(result.items, [])
})
test('una fuente bloqueada agota su plazo sin ocultar las otras comprobaciones', async () => {
  const result = await collectBusinessAlerts(NOW, {
    recurring: () => new Promise(() => {}),
    bank: async () => complete(bank()),
    confirming: async () => complete(confirming()),
  }, 15)
  assert.equal(result.find(group => group.key === 'missing-invoice')?.state, 'unavailable')
  assert.equal(result.find(group => group.key === 'missing-invoice')?.count, null)
  assert.equal(result.find(group => group.key === 'missing-payment')?.count, 1)
  assert.equal(result.find(group => group.key === 'pending-confirming')?.count, 1)
})
