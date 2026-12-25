import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateSavings, createSavingsInput, diagnosticPdfReport, diagnosticReport } from '../lib/m17/model'

const NOW = '2026-12-25T10:00:00Z'
test('PDF M17: dos decimales solo en copia visual, cálculos y DTO precisos intactos', () => {
  const result = calculateSavings(createSavingsInput('S2'))
  const before = structuredClone(result)
  const precise = diagnosticReport(result, NOW), pdf = diagnosticPdfReport(result, NOW)
  const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
  assert.deepEqual(pdf.sections, precise.sections)
  assert.equal(pdf.tables.length, precise.tables.length)
  assert.equal(pdf.generatedAt, NOW)
  precise.tables.forEach((table, tableIndex) => {
    const presentation = pdf.tables[tableIndex]
    assert.deepEqual(presentation.columns, table.columns)
    assert.equal(presentation.title, table.title)
    assert.equal(presentation.rows.length, table.rows.length)
    table.rows.forEach((row, rowIndex) => Object.entries(row).forEach(([key, value]) => {
      assert.equal(presentation.rows[rowIndex][key], typeof value === 'number' ? number.format(value) : value)
    }))
  })
  const raw = precise.tables[0].rows[0].hoursMonthly
  assert.equal(typeof raw, 'number')
  assert.ok(String(raw).length > 10)
  assert.equal(pdf.tables[0].rows[0].hoursMonthly, '107,58')
  assert.equal(Object.isFrozen(pdf), true)
  assert.equal(Object.isFrozen(pdf.tables[0].rows[0]), true)
  assert.deepEqual(result, before)
  assert.equal(result.scenarios.pro.netYear1 < 0, true)
  const financial = pdf.tables.find(table => table.title.startsWith('Tres escenarios'))!
  assert.ok(String(financial.rows.find(row => row.metric === 'Neto económico hipotético año 1 (EUR)')!.pro).startsWith('-'))
  assert.equal(financial.rows.find(row => row.metric === 'ROI 12 meses (ratio, no definitivo)')!.pro, null)
})

test('PDF M17: la copia visual no evita el filtro seguro ni exporta documentos parciales', () => {
  const input = createSavingsInput('S2')
  const result = calculateSavings({ ...input, programs: [{ category: 'Otros', name: 'Nóminas confidenciales', users: 1, monthlyFee: 10, usage: 'bajo' }] })
  assert.throws(() => diagnosticPdfReport(result, NOW), /No se ha generado un informe parcial/)
  assert.throws(() => diagnosticPdfReport(calculateSavings(input), 'fecha inválida'), /ISO 8601/)
})
