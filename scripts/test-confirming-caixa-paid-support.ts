import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readCaixaPaidSupportContent } from '../lib/finanzas/confirming-caixa-paid-support'
const bytes = Buffer.from('%PDF-1.4 synthetic original only')
const text = `CaixaBank
Detalle del anticipo
Cliente
DRAXTON EUROPE&ASIA
CIF cliente
B66605593
Fecha liquidación
03/03/2026
Cuenta de abono
ES91 2100 0418 4502 0005 1332
Importe factura
100,00 €
Intereses
1,00 €
Comisiones
0,20 €
IVA comisiones
0,04 €
Importe neto
98,76 €
Importe a deducir
1,24 €`
test('historical complete content identity is classification-only, no invoice table or invented binary hash', () => {
  const result = readCaixaPaidSupportContent(text, bytes)!
  assert(result); assert.equal(result.clasificacionCobroSolo, true)
  assert.equal(result.fechaLiquidacion, '2026-03-03'); assert.equal(result.clienteCifDocumental, 'B66605593')
  assert.equal(result.totalRemesa, 100); assert.equal(result.netoBancario, 98.76)
  assert.equal(result.sourceHash, createHash('sha256').update(bytes).digest('hex'))
  assert.deepEqual(result.lineas, []); assert.equal(result.cuadre.estado, 'NO_VERIFICABLE')
})
test('missing, duplicated, changed, wrong customer/issuer, cesion, unrecognised and newer content cannot classify', () => {
  for (const value of ['', 'Confirming Caixa 03.03.2026.pdf', text.replace('CaixaBank', 'BBVA'), text + '\nBBVA',
    text.replace('EUROPE&ASIA', 'OTHER'), text.replace('B66605593', 'B62926118'), text.replace('03/03/2026', '31/02/2026'),
    text.replace('03/03/2026', '03/09/2026'), text.replace('IVA comisiones\n0,04 €', ''),
    text.replace('98,76 €', '98,77 €'), text + '\nIntereses\n1,00 €', text + '\nCesión de créditos',
    text.replace('1,24 €', '1,23 €'), text.replace('ES91 2100 0418 4502 0005 1332', '1332')]) {
    assert.equal(readCaixaPaidSupportContent(value, bytes), null)
  }
})
test('different receiving bank needs a unique explicitly labelled Caixa issuer, never filename dispatch', () => {
  assert(readCaixaPaidSupportContent(`${text}\nBanco emisor: CaixaBank\nBanco receptor Santander`, bytes))
  assert.equal(readCaixaPaidSupportContent(`${text}\nBanco emisor: BBVA`, bytes), null)
  assert.equal(readCaixaPaidSupportContent(`${text}\nBanco emisor: CaixaBank\nBanco emisor: BBVA`, bytes), null)
})
