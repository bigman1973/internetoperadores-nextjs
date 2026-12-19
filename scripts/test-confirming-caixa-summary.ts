import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAuthorizedCaixaSummary, findCaixaSummaryCombinations } from '../lib/finanzas/confirming-caixa-summary'
const text = (oct = false) => `Consultar anticipos\nDetalle del anticipo\nFecha solicitud\n${oct ? '05 oct 26' : '02 sep 26'}\nNro facturas\n${oct ? 5 : 3}\nCliente\nDRAXTON EUROPE&ASIA\nFecha liquidación\n${oct ? '05 oct 26' : '02 sep 26'}\nCuenta de abono\nES41 0049 1886 7728 1074 5257\nImporte factura\n${oct ? '11.763,53' : '16.395,79'} €\nIntereses\n${oct ? '134,47' : '203,76'} €\nComisiones\n${oct ? '16,71' : '10,90'} €\nImporte neto\n${oct ? '11.608,84' : '16.178,84'} €\nIVA comisiones\n${oct ? '3,51' : '2,29'} €\n`
test('the two authorized summaries preserve explicit components and contain no PDF invoice lines', () => {
  for (const oct of [false, true]) {
    const parsed = parseAuthorizedCaixaSummary(text(oct), 'a'.repeat(64), 'unrelated-original-name.pdf')!
    assert.equal(parsed.tipoDocumento, 'LIQUIDACION'); assert.equal(parsed.cuadre?.estado, 'CUADRA')
    assert.deepEqual(parsed.lineas, []); assert.equal(parsed.detalleFacturasPdfCompleto, undefined)
    assert.equal(parsed.resumenCaixa.numeroFacturas, oct ? 5 : 3)
    assert.equal(parsed.fechaLiquidacion, oct ? '05/10/2026' : '02/09/2026')
    assert.equal(parsed.totalIvaComision, oct ? 3.51 : 2.29)
  }
})
test('filenames, wrong client, date, count, duplicate label and one cent difference cannot authorize a summary', () => {
  for (const altered of [ '', text().replace('EUROPE&ASIA', 'POWERTRAIN'), text().replace('02 sep 26', '03 sep 26'),
    text().replace('Nro facturas\n3', 'Nro facturas\n4'), text() + 'Importe neto\n16.178,84 €\n',
    text().replace('16.178,84', '16.178,85'), text() + 'Banco emisor BBVA', text() + 'Cesión de créditos', text() + 'DRAX26/1' ]) {
    assert.equal(parseAuthorizedCaixaSummary(altered, undefined, 'Confirming Caixabank-Santander SEPTIEMBRE 2026.pdf'), null)
  }
})
const invoice = (id: string, nominalCentimos: number) => ({ id, numero: `SYN/${id}`, fecha: '2026-08-01', nominalCentimos })
test('distinct identities with identical amounts remain distinct alternatives', () => {
  const result = findCaixaSummaryCombinations([invoice('a', 100), invoice('b', 100), invoice('c', 200), invoice('d', 300)], 3, 600)
  assert.equal(result.completas, true); assert.equal(result.alternativas.length, 2)
})
test('a unique exhaustive combination is distinguished from no combination without rounding', () => {
  assert.equal(findCaixaSummaryCombinations([invoice('a', 100), invoice('b', 200), invoice('c', 300)], 3, 600).alternativas.length, 1)
  assert.equal(findCaixaSummaryCombinations([invoice('a', 100), invoice('b', 200), invoice('c', 300)], 3, 601).alternativas.length, 0)
})
test('truncated or invalid populations never establish uniqueness', () => {
  assert.equal(findCaixaSummaryCombinations(Array.from({ length: 65 }, (_, i) => invoice(String(i), 100)), 3, 300).completas, false)
  assert.equal(findCaixaSummaryCombinations([invoice('a', 100), invoice('a', 200)], 3, 300).completas, false)
  assert.equal(findCaixaSummaryCombinations([invoice('a', 100.1)], 3, 300).completas, false)
})
