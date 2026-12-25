import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { calculateBankInvoicing, type B4DocumentLineInput, type CanonicalInvoiceInput, type ExplicitRemittanceInput, type InvoiceSettlement } from '../lib/finanzas/bank-invoicing-core'
import { buildTreasuryReturns, directBankPaymentDate, hasCurrentB6ReturnProof, type B6ReturnInput, type LegacyReturnInput } from '../lib/tesoreria/returns'

const source: CanonicalInvoiceInput = {
  id: 'fi-1', facturaISPId: 1, sourceTotalText: '100.00', b2Economic: true,
  numFactura: 'MISMO-NUMERO', cliente: 'Mismo cliente', fechaISO: '2026-12-01', fechaVencimientoISO: null,
}
const bankLine = (lineId: string, signedCents: number): B4DocumentLineInput => ({
  lineId, movementId: `mov-${lineId}`, remittanceId: '9', signedCents, active: true,
  documentActive: true, documentKind: 'REMESA', wrapperTargetCents: 10000,
  operationApplied: true, operationReverted: false, movementJustified: true,
  physicalBankCents: signedCents, sumAllActiveCents: signedCents, activeDocumentLineCount: 1, allActiveLinesApplied: true,
})
const b6Return = (overrides: Partial<B6ReturnInput> = {}): B6ReturnInput => ({
  id: 'b6-1', remittanceId: 9, sourceRemittanceId: 9, facturaISPId: 1,
  linkId: 'return', movementId: 'mov-return', linkedMovementId: 'mov-return', linkedRemittanceId: 9,
  signedCents: -10000, lineCents: -10000, lineType: 'DOCUMENTO', movementDuplicateOf: null,
  confirmed: true, confirmedByHuman: true, active: true, documentActive: true, documentKind: 'REMESA',
  operationApplied: true, operationReverted: false, movementJustified: true,
  physicalBankCents: -10000, sumAllActiveCents: -10000, activeDocumentLineCount: 1, allActiveLinesApplied: true,
  cliente: 'Mismo cliente', factura: 'MISMO-NUMERO', fecha: '2026-12-10', ...overrides,
})
const legacyReturn = (overrides: Partial<LegacyReturnInput> & { estado?: string } = {}) => ({
  id: 'legacy-1', facturaId: 1, movimientoBancarioId: 'mov-return', nombreCliente: 'Mismo cliente',
  numeroFactura: 'MISMO-NUMERO', fechaDevolucion: '2026-12-10', estado: 'PENDIENTE', motivo: null, motivoBanco: null,
  importe: '100.00', importeCobrado: '100.00', ...overrides,
})
function canonical(refundCents: number | null, recredit = false): InvoiceSettlement[] {
  if (refundCents === null) return calculateBankInvoicing({ invoices: [source] }).invoices
  const remittance: ExplicitRemittanceInput = {
    remittanceId: '9', sourceTotalText: '100.00', wrapperTargetCents: 10000, wrapperActive: true, wrapperCount: 1,
    humanConfirmedAssociation: true, humanAssociationStale: false,
    members: [{ facturaISPId: 1, invoiceId: 'fi-1', facturaISPSourceTotalText: '100.00', facturaEmitidaSourceTotalText: '100.00' }],
    bankDocumentLines: [bankLine('original', 10000), bankLine('return', -refundCents), ...(recredit ? [bankLine('recredit', refundCents)] : [])],
    refunds: [b6Return({ signedCents: -refundCents, lineCents: -refundCents, physicalBankCents: -refundCents, sumAllActiveCents: -refundCents })],
  }
  return calculateBankInvoicing({ invoices: [source], explicitRemittances: [remittance] }).invoices
}

test('100 € legacy sin prueba de recobro mantiene la fila sin dato; jamás resta importeCobrado editable', () => {
  for (const importeCobrado of ['100.00', '0', 'invalido', null, undefined]) {
    const row = { ...legacyReturn(), importeCobrado }
    const [result] = buildTreasuryReturns(canonical(null), [row], [])
    assert.ok(result)
    assert.equal(result.pendienteCentimos, null)
  }
})

test('ningún estado legacy real ni marca editable COBRADA oculta deuda o acredita recobro por sí solo', () => {
  for (const estado of ['PENDIENTE', 'COBRADO_TRANSFERENCIA', 'COBRADO_PARCIAL', 'INCOBRABLE', 'COBRADA']) {
    assert.equal(buildTreasuryReturns(canonical(null), [legacyReturn({ estado })], [])[0].pendienteCentimos, null)
    assert.equal(buildTreasuryReturns(canonical(4000), [legacyReturn({ estado })], [])[0].pendienteCentimos, 4000)
  }
})

test('residual parcial nativo B7, no nominal histórico ni importe cobrado legacy', () => {
  const invoices = canonical(4000)
  assert.equal(invoices[0].remainingCents, 4000)
  assert.equal(invoices[0].paymentState, 'PENDIENTE_COBRO')
  assert.equal(buildTreasuryReturns(invoices, [legacyReturn()], [])[0].pendienteCentimos, 4000)
  const b6 = b6Return({ signedCents: -4000, lineCents: -4000, physicalBankCents: -4000, sumAllActiveCents: -4000 })
  assert.equal(buildTreasuryReturns(invoices, [], [b6])[0].pendienteCentimos, 4000)
})

test('cero canónico omite legacy y B6 nominal 100 €, también con varias devoluciones históricas', () => {
  const invoices = canonical(10000, true)
  assert.equal(invoices[0].remainingCents, 0)
  assert.equal(invoices[0].paymentState, 'COBRADA_CALCULADA')
  assert.deepEqual(buildTreasuryReturns(invoices, [legacyReturn()], []), [])
  assert.deepEqual(buildTreasuryReturns(invoices, [], [b6Return()]), [])
  assert.deepEqual(buildTreasuryReturns(invoices, [legacyReturn(), legacyReturn({ id: 'old-2', movimientoBancarioId: 'mov-2' })], [b6Return()]), [])
})

test('varias devoluciones por factura no se reparten el residual: todas sin dato', () => {
  const invoices = canonical(4000)
  const legacy = [legacyReturn(), legacyReturn({ id: 'old-2', movimientoBancarioId: 'mov-2' })]
  assert.deepEqual(buildTreasuryReturns(invoices, legacy, []).map(row => row.pendienteCentimos), [null, null])
  assert.deepEqual(buildTreasuryReturns(invoices, [], [b6Return(), b6Return({ id: 'b6-2', movementId: 'mov-2', linkedMovementId: 'mov-2', linkId: 'return-2' })]).map(row => row.pendienteCentimos), [null, null])
})

test('legacy y B6 se deduplican exclusivamente por facturaId + movimientoId', () => {
  const invoices = canonical(10000)
  const [row, ...extra] = buildTreasuryReturns(invoices, [legacyReturn()], [b6Return()])
  assert.equal(extra.length, 0)
  assert.equal(row.id, 'legacy-1')
  assert.equal(row.pendienteCentimos, 10000)
  assert.equal(buildTreasuryReturns(invoices, [legacyReturn({ movimientoBancarioId: null })], [b6Return()]).length, 2)
  assert.equal(buildTreasuryReturns(invoices, [legacyReturn({ facturaId: 2 })], [b6Return()]).length, 2)
})

test('mismos nombres/números nunca unen IDs ni atribuyen otra factura; FK ausente o ambigua queda null', () => {
  const invoices = canonical(4000)
  for (const facturaId of [null, 2]) {
    const [row] = buildTreasuryReturns(invoices, [legacyReturn({ facturaId })], [])
    assert.equal(row.pendienteCentimos, null)
  }
  assert.equal(buildTreasuryReturns(invoices, [], [b6Return({ facturaISPId: 2 })])[0].pendienteCentimos, null)
  const duplicatedFk = [...invoices, { ...invoices[0], invoiceId: 'fi-2' }]
  assert.equal(buildTreasuryReturns(duplicatedFk, [legacyReturn()], [])[0].pendienteCentimos, null)
})

test('B7 revisión, ausencia de B4_REMESA o importe canónico inválido no publican nominal', () => {
  const [known] = canonical(4000)
  const invalid: InvoiceSettlement[] = [
    { ...known, paymentState: 'PENDIENTE_COBRO_REVISION' },
    { ...known, paymentSources: ['B4_DIRECTO'] },
    { ...known, remainingCents: null }, { ...known, remainingCents: -1 },
    { ...known, remainingCents: Number.NaN }, { ...known, remainingCents: Number.MAX_SAFE_INTEGER + 1 },
    { ...known, remainingCents: 3500 },
  ]
  for (const invoice of invalid) assert.equal(buildTreasuryReturns([invoice], [legacyReturn()], [])[0].pendienteCentimos, null)
})

test('B6 exige confirmación humana, identidad del vínculo y TODA la prueba física vigente', () => {
  assert.equal(hasCurrentB6ReturnProof(b6Return()), true)
  const invalidProofs: Partial<B6ReturnInput>[] = [
    { confirmed: false }, { confirmedByHuman: false }, { facturaISPId: null },
    { sourceRemittanceId: 10 }, { linkedRemittanceId: 10 }, { linkId: null }, { movementId: null },
    { linkedMovementId: 'otro' }, { active: false }, { documentActive: false },
    { lineType: 'DIFERENCIA' }, { documentKind: 'FACTURA_EMITIDA' }, { operationApplied: false },
    { operationReverted: true }, { movementJustified: false }, { movementDuplicateOf: 'original' },
    { signedCents: 10000 }, { lineCents: -9999 }, { physicalBankCents: null },
    { physicalBankCents: -9000 }, { sumAllActiveCents: -9000 },
    { activeDocumentLineCount: 2 }, { allActiveLinesApplied: false },
  ]
  for (const invalid of invalidProofs) {
    const input = b6Return(invalid)
    assert.equal(hasCurrentB6ReturnProof(input), false, JSON.stringify(invalid))
    const rows = buildTreasuryReturns(canonical(10000), [], [input])
    if (input.confirmed) {
      assert.equal(rows[0].pendienteCentimos, null, JSON.stringify(invalid))
      assert.doesNotMatch(rows[0].motivo!, /confirmada|confirmado/i)
    } else assert.deepEqual(rows, [])
  }
})

test('fecha directa sólo con suma documental exacta, fechas válidas y B7 sin revisión', () => {
  const line = { ...bankLine('direct', 10000), documentKind: 'FACTURA_EMITIDA' as const, invoiceId: source.id }
  const [invoice] = calculateBankInvoicing({ invoices: [source], directDocumentLines: [line] }).invoices
  const dates = [{ fecha: '2026-12-10', importe: '4000' }, { fecha: '2026-12-20', importe: '6000' }]
  assert.equal(directBankPaymentDate(invoice, dates, '2026-12-24'), '2026-12-20')
  for (const invalid of [[dates[0]], [...dates, { fecha: '2026-12-21', importe: '1' }], [{ fecha: '2026-11-30', importe: '10000' }], [{ fecha: '2026-12-25', importe: '10000' }], [{ fecha: '2026-12-20', importe: '' }], [{ fecha: '2026-02-30', importe: '10000' }]]) {
    assert.equal(directBankPaymentDate(invoice, invalid, '2026-12-24'), null)
  }
  assert.equal(directBankPaymentDate({ ...invoice, fechaISO: null }, dates, '2026-12-24'), null)
  assert.equal(directBankPaymentDate({ ...invoice, paymentState: 'PENDIENTE_COBRO_REVISION' }, dates, '2026-12-24'), null)
  assert.equal(directBankPaymentDate({ ...invoice, paymentSources: ['B4_REMESA'] }, dates, '2026-12-24'), null)
})

test('SQL de fechas B4 exige cierre físico exacto y operaciones vigentes de TODAS las líneas activas', () => {
  const db = readFileSync('lib/tesoreria/db.ts', 'utf8')
  const sql = db.split('const BANK_DATES_SQL = `')[1].split('`')[0]
  for (const guard of [
    'd.activo AND v.activo', "v.tipo_linea::text='DOCUMENTO'", "d.tipo::text='FACTURA_EMITIDA'",
    'd.importe_objetivo_centimos BETWEEN 1 AND 2147483647', 'v.importe_centimos>0', 'm.importe>0', 'm.duplicado_de_id IS NULL',
    "o.estado::text='APLICADA'", 'o.revertida_at IS NULL', "e.estado::text='JUSTIFICADO'",
    'b4_importe_bancario_centimos(m.importe)=(SELECT SUM(x.importe_centimos)',
    "x.activo AND x.tipo_linea::text='DOCUMENTO'", 'NOT EXISTS', 'x.movimiento_id=m.id AND x.activo',
    "ox.id IS NULL OR ox.estado::text<>'APLICADA' OR ox.revertida_at IS NOT NULL",
  ]) assert.ok(sql.includes(guard), guard)
  assert.doesNotMatch(db, /importeCobrado:\s*true|row\.importeCobrado|total\s*-\s*recovered|Math\.max\(0,\s*-row\.importeCentimos\)/)
  assert.match(db, /buildTreasuryReturns\(population\.invoices, returns/)
  assert.match(db, /devoluciones tienen pendiente sin dato; no se usa el nominal ni importeCobrado editable/)
  assert.doesNotMatch(db, /report\.reviewItems\.length\s*\+\s*report\.diagnostics\.length/)
})

test('SQL real de fechas no publica cierres físicos falsos ni operaciones ajenas sin aplicar', () => {
  const db = readFileSync('lib/tesoreria/db.ts', 'utf8')
  const sql = db.split('const BANK_DATES_SQL = `')[1].split('`')[0]
  // Execute the actual SELECT in SQLite :memory:, translating PostgreSQL casts
  // only. This is a local SQL regression, not a PostgreSQL integration/guard test.
  const runner = String.raw`
import sqlite3, json, re, sys
from decimal import Decimal
p = json.load(sys.stdin)
schemas = {
 'documentos_conciliables': 'id TEXT, factura_emitida_id TEXT, activo BOOLEAN, tipo TEXT, importe_objetivo_centimos INTEGER',
 'vinculos_movimiento_documento': 'id TEXT, documento_conciliable_id TEXT, movimiento_id TEXT, operacion_creacion_id TEXT, activo BOOLEAN, importe_centimos INTEGER, tipo_linea TEXT',
 'movimientos_bancarios': 'id TEXT, fecha_operacion TEXT, importe TEXT, duplicado_de_id TEXT',
 'operaciones_justificacion_b4': 'id TEXT, estado TEXT, revertida_at TEXT',
 'estado_justificacion_movimientos': 'movimiento_id TEXT, estado TEXT'
}
def bank_cents(value):
 if value is None: return None
 n = Decimal(str(value)) * 100
 return int(n) if n.is_finite() and n == n.to_integral_value() and -2147483648 <= n <= 2147483647 else None
out = []
for fixture in p['cases']:
 db = sqlite3.connect(':memory:')
 db.row_factory = sqlite3.Row
 db.create_function('b4_importe_bancario_centimos', 1, bank_cents)
 for table, schema in schemas.items(): db.execute('CREATE TABLE '+table+' ('+schema+')')
 for table, rows in fixture.items():
  for row in rows:
   names = list(row)
   db.execute('INSERT INTO '+table+' ('+','.join(names)+') VALUES ('+','.join('?' for _ in names)+')', [row[k] for k in names])
 out.append([dict(row) for row in db.execute(re.sub(r'::text\b', '', p['sql']))])
 db.close()
print(json.dumps(out))
`
  const fixture = () => ({
    documentos_conciliables: [{ id: 'doc', factura_emitida_id: 'fi-1', activo: 1, tipo: 'FACTURA_EMITIDA', importe_objetivo_centimos: 10000 }],
    vinculos_movimiento_documento: [{ id: 'line', documento_conciliable_id: 'doc', movimiento_id: 'mov', operacion_creacion_id: 'op', activo: 1, importe_centimos: 10000, tipo_linea: 'DOCUMENTO' }],
    movimientos_bancarios: [{ id: 'mov', fecha_operacion: '2026-12-20', importe: '100.00', duplicado_de_id: null as string | null }],
    operaciones_justificacion_b4: [{ id: 'op', estado: 'APLICADA', revertida_at: null as string | null }],
    estado_justificacion_movimientos: [{ movimiento_id: 'mov', estado: 'JUSTIFICADO' }],
  })
  const invalidMutations: Array<(value: ReturnType<typeof fixture>) => void> = [
    value => { value.documentos_conciliables[0].activo = 0 },
    value => { value.vinculos_movimiento_documento[0].activo = 0 },
    value => { value.vinculos_movimiento_documento[0].tipo_linea = 'DIFERENCIA' },
    value => { value.documentos_conciliables[0].tipo = 'REMESA' },
    value => { value.documentos_conciliables[0].importe_objetivo_centimos = 0 },
    value => { value.movimientos_bancarios[0].duplicado_de_id = 'original' },
    value => { value.movimientos_bancarios[0].importe = '99.00' },
    value => { value.movimientos_bancarios[0].importe = '100.001' },
    value => { value.operaciones_justificacion_b4[0].estado = 'PROPUESTA' },
    value => { value.operaciones_justificacion_b4[0].revertida_at = '2026-12-21' },
    value => { value.estado_justificacion_movimientos[0].estado = 'PENDIENTE' },
    value => { value.operaciones_justificacion_b4.length = 0 },
  ]
  const cases = [fixture()]
  for (const mutate of invalidMutations) { const value = fixture(); mutate(value); cases.push(value) }
  for (const estado of ['PROPUESTA', 'APLICADA', 'INEXISTENTE', 'REVERTIDA']) {
    const value = fixture()
    value.movimientos_bancarios[0].importe = '101.00'
    value.vinculos_movimiento_documento.push({ ...value.vinculos_movimiento_documento[0], id: 'other', operacion_creacion_id: 'other-op', tipo_linea: 'DIFERENCIA', importe_centimos: 100 })
    if (estado !== 'INEXISTENTE') value.operaciones_justificacion_b4.push({ id: 'other-op', estado: estado === 'REVERTIDA' ? 'APLICADA' : estado, revertida_at: estado === 'REVERTIDA' ? '2026-12-21' : null })
    cases.push(value)
  }
  const execution = spawnSync('python3', ['-c', runner], { input: JSON.stringify({ sql, cases }), encoding: 'utf8' })
  assert.equal(execution.status, 0, execution.stderr)
  const rows = JSON.parse(execution.stdout) as Array<Array<{ invoiceId: string; fecha: string; importe: number }>>
  assert.deepEqual(rows[0], [{ invoiceId: 'fi-1', fecha: '2026-12-20', importe: 10000 }])
  for (let i = 1; i <= invalidMutations.length; i++) assert.deepEqual(rows[i], [], `mutación ${i}`)
  const [unapplied, applied, missing, reverted] = rows.slice(-4)
  assert.deepEqual(unapplied, [])
  assert.equal(applied.length, 1) // The justified cash difference never becomes documentary debt.
  assert.deepEqual(missing, [])
  assert.deepEqual(reverted, [])
})
