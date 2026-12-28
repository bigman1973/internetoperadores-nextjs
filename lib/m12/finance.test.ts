import test from 'node:test'
import assert from 'node:assert/strict'
import { DEBT_CRITERION, debtDateBands, m12InvoiceGaps, unavailableM12Debt } from './finance'

test('tramos de antigüedad por factura sin solapamientos en 30/60/90 días', () => {
  const bands = debtDateBands(new Date('2026-12-24T23:59:00Z'))
  const ages = [0, 30, 31, 60, 61, 90, 91, 900]
  for (const age of ages) {
    const date = new Date(Date.UTC(2026, 11, 24) - age * 86_400_000)
    const matches = bands.filter(b => (!b.gte || date >= b.gte) && (!b.lt || date < b.lt))
    assert.equal(matches.length, 1, `antigüedad ${age}`)
  }
  assert.match(DEBT_CRITERION, /No es saldo bancario/)
  assert.match(DEBT_CRITERION, /no registra vencimiento/)
})

test('deuda sin scope no se muestra como cero ni completa', () => {
  assert.deepEqual(unavailableM12Debt('Sin vínculo'), { total: null, completa: false, criterio: 'Sin vínculo', tramos: [] })
})

test('gaps son REVISAR y excluyen meses anteriores al alta persistida', () => {
  const rows = m12InvoiceGaps(['2026-01', '2026-02', '2026-03', '2026-04'], ['2026-03'], '2026-02-20')
  assert.deepEqual(rows.map(r => r.mes), ['2026-02', '2026-04'])
  assert.ok(rows.every(r => r.estado === 'REVISAR' && r.descripcion.includes('no demuestra')))
  assert.deepEqual(m12InvoiceGaps(['2026-01'], [], null), [])
})
