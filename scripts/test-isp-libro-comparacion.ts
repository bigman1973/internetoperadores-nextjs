import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  exactCents, optionalCents, moneyText, difference, emissionMonth, documentIdentity, buildCensus,
  buildSourceCodeBridge, selectBefore, aggregateBook, compareMonth, topClientDifferences,
  type SourceRow, type HeaderCapture, type BaselineSnapshot,
} from '../lib/rentabilidad/isp-libro-comparacion'

// Exclusivamente datos ficticios. Sin archivos, credenciales, BD, red ni entorno.
const census = buildCensus([
  { id: 7, clienteid: 'REMOTE_A', codigo: '000014' }, { id: 8, clienteid: 'REMOTE_B', codigo: '006004' },
], [{ id: 91, clienteid: 'REMOTE_A' }, { id: 92, clienteid: 'REMOTE_B' }])
const bridge = buildSourceCodeBridge(census, ['14', '6004'], 'FICTICIO: columna de código numérico observada')
const row = (overrides: SourceRow = {}): SourceRow => ({
  id: 7, documento: 3, serie: 'X', factura: 'X26/1', fecha: '2026-01-01', contrato: 91,
  clienteid: 'REMOTE_A', codigo: '000014', base_imponible: '10.00', base_imponible_operacion: '10.00',
  iva_operacion: '2.10', iva: 'CN', total: '12.10', moneda_facturacion: 'EUR', tipo_documento: 999, ...overrides,
})
const capture = (records = [row()], status = 'COMPLETE_HEADERS_ONLY', period = '2026-01'): HeaderCapture => ({ period, status, records })
const snapshot = (overrides: Partial<BaselineSnapshot> = {}): BaselineSnapshot => ({
  id: 'FICTICIO', month: '2026-01', kind: 'PROYECCION', version: 1, created_at: '2026-02-01T00:00:00Z',
  summary: { month: { income: 8 } }, clients: [{ clientCode: '14', income: 8 }], ...overrides,
})
const compare = (overrides: Partial<Parameters<typeof compareMonth>[0]> = {}) => compareMonth({
  month: '2026-01', asOf: '2026-12-02', snapshots: [snapshot()], capture: capture(), census, bridge, ...overrides,
})

test('moneda exacta: signos, coma decimal y cifras grandes sin coma de millares', () => {
  assert.equal(exactCents('-0.01'), -BigInt('1')); assert.equal(exactCents('+12,3'), BigInt('1230'))
  assert.equal(exactCents('9007199254740993.99'), BigInt('900719925474099399'))
  assert.equal(exactCents('-0.00'), BigInt('0')); assert.equal(moneyText(-BigInt('1')), '-0.01')
  assert.equal(moneyText(BigInt('1230')), '12.30'); assert.equal(moneyText(null), '')
  assert.equal(exactCents(1.01), BigInt('101'))
})
test('moneda: faltas y precisión no se convierten en cero ni se redondean', () => {
  for (const v of ['', null, undefined, NaN, Infinity, '1.234', '1,234.56', '1e3', 'EUR 4', 0.1 + 0.2, Number.MAX_SAFE_INTEGER]) assert.throws(() => exactCents(v))
  assert.equal(optionalCents(null), null); assert.equal(optionalCents(''), null)
  assert.equal(difference(null, BigInt('1')), null); assert.equal(difference(BigInt('0'), BigInt('1')), -BigInt('1'))
})
test('identidad documento|serie|factura: id de cliente ignorado y todas las series', () => {
  assert.equal(documentIdentity(row()), '3|X|X26/1')
  assert.equal(documentIdentity(row({ id: 800 })), '3|X|X26/1')
  const r = aggregateBook('2026-01', capture([row(), row({ id: 7, serie: 'Y', factura: 'X26/1' }), row({ documento: 18 })]), census)
  assert.equal(r.documents, 3); assert.equal(r.totals.base, BigInt('3000'))
  assert.throws(() => documentIdentity({ id: 7 }), /IDENTIDAD_FALTA/)
  assert.throws(() => documentIdentity(row({ serie: 'X|Y' })), /SEPARADOR/)
})
test('dedup: misma factura y diferente id cuenta una vez; discordancia falla', () => {
  const a = aggregateBook('2026-01', capture([row(), row({ id: 999 })]), census)
  assert.equal(a.documents, 1); assert.equal(a.duplicates, 1); assert.equal(a.totals.base, BigInt('1000'))
  assert.throws(() => aggregateBook('2026-01', capture([row(), row({ fecha_modificacion: 'cambio' })]), census), /DUPLICADO_DISCORDANTE/)
  assert.throws(() => aggregateBook('2026-01', capture([row(), row({ total: '12.11' })]), census), /DUPLICADO_DISCORDANTE/)
})
test('base verificada, iva_operacion separado y signo negativo intacto', () => {
  const a = aggregateBook('2026-01', capture([row({ documento: 18, base_imponible: '-10.00', base_imponible_operacion: '-10.00', iva_operacion: '-2.10', total: '-12.10' })]), census)
  assert.deepEqual(a.totals, { base: -BigInt('1000'), vat: -BigInt('210'), total: -BigInt('1210') }); assert.equal(a.negativeDocuments, 1)
  assert.throws(() => aggregateBook('2026-01', capture([row({ base_imponible: '9.00' })]), census), /BASE_CABECERA_OPERACION_DISCORDANTE/)
  const missing = aggregateBook('2026-01', capture([row({ base_imponible: null, iva_operacion: null })]), census)
  assert.equal(missing.totals.base, null); assert.equal(missing.totals.vat, null); assert.equal(missing.totals.total, BigInt('1210'))
  const difference = aggregateBook('2026-01', capture([row({ total: '12.09' })]), census)
  assert.equal(difference.totalEquationDifferences, 1)
})
test('monedas no convertidas ni sumadas silenciosamente; ausencia visible', () => {
  assert.throws(() => aggregateBook('2026-01', capture([row(), row({ factura: 'X26/2', moneda_facturacion: 'USD' })]), census), /MONEDAS_MEZCLADAS/)
  assert.throws(() => aggregateBook('2026-01', capture([row({ moneda_facturacion: 'USD' })]), census, 'EUR'), /MONEDA_NO_COMPARABLE/)
  const a = aggregateBook('2026-01', capture([row({ moneda_facturacion: null })]), census)
  assert.equal(a.missingCurrency, 1); assert.equal(a.currency, null)
})
test('mes de emisión validado, no periodos de servicio ni fecha inválida', () => {
  assert.equal(emissionMonth('2026-12-01'), '2026-12')
  assert.throws(() => emissionMonth('2026-02-30'), /FECHA_INVALIDA/)
  assert.throws(() => aggregateBook('2026-01', capture([row({ fecha: '2026-02-01' })]), census), /FUERA_MES_EMISION/)
  assert.throws(() => aggregateBook('2026-13', null, census), /MES_INVALIDO/)
  assert.throws(() => aggregateBook('2026-01', capture([row()], 'COMPLETE_HEADERS_ONLY', '2026-02'), census), /CAPTURA_MES_DISCORDANTE/)
})
test('censo contrato.clienteid->clientes.clienteid; contrato desconocido no inventa vínculo', () => {
  const a = aggregateBook('2026-01', capture(), census)
  assert.equal(a.identityViaContract, 1); assert.equal(a.clients.get('REMOTE_A')?.code, '000014')
  const b = aggregateBook('2026-01', capture([row({ contrato: 0 })]), census)
  assert.equal(b.identityViaHeader, 1)
  const unknown = aggregateBook('2026-01', capture([row({ contrato: 999 })]), census)
  assert.equal(unknown.unidentifiedDocuments, 1); assert.equal(unknown.clients.size, 0)
  assert.throws(() => aggregateBook('2026-01', capture([row({ clienteid: 'REMOTE_B' })]), census), /IDENTIDAD_CONTRATO_CABECERA_DISCORDANTE/)
  assert.throws(() => aggregateBook('2026-01', capture([row({ codigo: '000015' })]), census), /CODIGO_CABECERA_CENSO_DISCORDANTE/)
})
test('puente sólo acreditado y unívoco; no fuzzy, no anchura ni colisión numérica', () => {
  assert.equal(buildSourceCodeBridge(census, ['14']).bySource.size, 0)
  assert.equal(buildSourceCodeBridge(census, ['000014']).bySource.get('000014'), 'REMOTE_A')
  assert.equal(bridge.bySource.get('14'), 'REMOTE_A')
  const collision = buildCensus([{ id: 1, clienteid: 'A', codigo: '00014' }, { id: 2, clienteid: 'B', codigo: '14' }], [])
  assert.equal(buildSourceCodeBridge(collision, ['14'], 'FICTICIO').rejected.get('14'), 'CODIGO_CENSAL_AMBIGUO')
  assert.equal(buildSourceCodeBridge(census, ['Castillo'], 'FICTICIO').bySource.size, 0)
  assert.throws(() => buildCensus([{ id: 1, clienteid: 'A', codigo: '1' }, { id: 2, clienteid: 'A', codigo: '2' }], []), /CENSO_CLIENTE_DUPLICADO/)
  assert.throws(() => buildCensus([], [{ id: 1, clienteid: 'A' }, { id: 1, clienteid: 'B' }]), /CENSO_CONTRATO_DUPLICADO/)
})
test('foto seleccionada por mes/kind: PROYECCION preferida, última fecha y CIERRE fallback', () => {
  const oldProjection = snapshot(), newerClose = snapshot({ id: 'CLOSE', kind: 'CIERRE', created_at: '2026-12-01T00:00:00Z' })
  assert.equal(selectBefore([newerClose, oldProjection], '2026-01')?.id, 'FICTICIO')
  assert.equal(selectBefore([newerClose], '2026-01')?.id, 'CLOSE')
  assert.equal(selectBefore([oldProjection, snapshot({ id: 'NEW', version: 2, created_at: '2026-02-02T00:00:00Z' })], '2026-01')?.id, 'NEW')
  assert.equal(selectBefore([oldProjection], '2026-02'), null)
  assert.throws(() => selectBefore([oldProjection, snapshot({ summary: { month: { income: 9 } } })], '2026-01'), /FOTO_EMPATE/)
})
test('capturas incompletas/ausentes no son cero; vacío completo sí es observación vacía', () => {
  const a = aggregateBook('2026-01', capture([row()], 'PARTIAL'), census)
  assert.equal(a.totals.base, null); assert.equal(a.observed.base, BigInt('1000'))
  assert.equal(aggregateBook('2026-01', null, census).totals.base, null)
  assert.equal(aggregateBook('2026-01', capture([]), census).totals.base, BigInt('0'))
  assert.throws(() => aggregateBook('2026-01', { ...capture(), count: 2 }, census), /CONTEO_DISCORDANTE/)
  assert.throws(() => aggregateBook('2026-01', { ...capture(), unique: 2 }, census), /UNICOS_DISCORDANTE/)
})
test('BEFORE ausente no cero; ingresos de clientes no asignados visibles; no margen nuevo', () => {
  const a = compare({ snapshots: [] }); assert.equal(a.beforeIncome, null); assert.equal(a.delta, null)
  const b = compare({ snapshots: [snapshot({ summary: { month: { income: 12 } } })] })
  assert.equal(b.beforeClientsSum, BigInt('800')); assert.equal(b.beforeUnassigned, BigInt('400')); assert.equal(b.delta, -BigInt('200'))
  assert.equal(b.marginNew, null); assert.equal(b.uplift2027, null)
  assert.throws(() => compare({ snapshots: [snapshot({ clients: [{ clientCode: '14', income: 8 }, { clientCode: '14', income: 9 }] })] }), /BEFORE_CLIENTE_DUPLICADO/)
})
test('diciembre EN_CURSO y no año cerrado; no meses futuros', () => {
  const d = compare({ month: '2026-12', snapshots: [snapshot({ month: '2026-12' })], capture: capture([row({ fecha: '2026-12-01' })], 'COMPLETE_HEADERS_ONLY', '2026-12') })
  assert.equal(d.temporalState, 'EN_CURSO'); assert.equal(d.beforeBasis.includes('NO_EQUIVALENTE'), true)
  assert.throws(() => compare({ month: '2027-01' }), /MES_FUTURO/)
})
test('ranking fija cobertura común: dato ausente excluye, cero explícito se mantiene', () => {
  const a = compare(), b = compare({ month: '2026-02', snapshots: [snapshot({ month: '2026-02', clients: [{ clientCode: '14', income: 0 }] })], capture: capture([row({ fecha: '2026-02-01' })], 'COMPLETE_HEADERS_ONLY', '2026-02') })
  const top = topClientDifferences([a, b], ['2026-01', '2026-02'])
  assert.equal(top.eligible, 1); assert.equal(top.rows[0].delta, BigInt('1200'))
  const absent = compare({ snapshots: [snapshot({ clients: [] })] })
  assert.equal(topClientDifferences([absent], ['2026-01']).eligible, 0)
  const partial = compare({ capture: capture([row()], 'PARTIAL') })
  assert.equal(topClientDifferences([partial], ['2026-01']).eligible, 0)
  assert.throws(() => topClientDifferences([a], ['2026-02']), /RANKING_MES_FALTA/)
})
test('ranking ordena por diferencia absoluta neta (también negativa) y no por coste', () => {
  const a = compare({ snapshots: [snapshot({ clients: [{ clientCode: '14', income: 8, cost: 999 }, { clientCode: '6004', income: 100, cost: 0 }] })], capture: capture([row(), row({ id: 8, contrato: 92, clienteid: 'REMOTE_B', codigo: '006004', factura: 'X26/2' })]) })
  const top = topClientDifferences([a], ['2026-01'], 1)
  assert.equal(top.eligible, 2); assert.equal(top.rows[0].code, '006004'); assert.equal(top.rows[0].delta, -BigInt('9000'))
})
