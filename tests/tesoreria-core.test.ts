import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, dayDifference, groupCustomers, isoDay, knownSum, madridDay, moneyCents, weeklyForecast } from '../lib/tesoreria/core'
import type { TreasuryFlow } from '../lib/tesoreria/types'

const today = '2026-12-24'
const flow = (id: string, fecha: string | null, importeCentimos: number | null, sentido: 'entrada' | 'salida' = 'entrada'): TreasuryFlow => ({ id, fecha, importeCentimos, sentido, categoria: sentido === 'entrada' ? 'transferencias' : 'proveedores', referencia: id, tercero: 'Prueba sintética', nota: null })

test('null no se convierte a cero; céntimos exactos y cifras fuera de precisión se rechazan', () => {
  assert.equal(moneyCents(null), null)
  assert.equal(moneyCents(undefined), null)
  assert.equal(moneyCents(''), null)
  assert.equal(moneyCents('0'), 0)
  assert.equal(moneyCents('12.34'), 1234)
  assert.equal(moneyCents('-12.34'), -1234)
  assert.equal(moneyCents('12.345'), null)
  assert.equal(moneyCents(Infinity), null)
  assert.equal(knownSum([]), null)
  assert.equal(knownSum([1, null]), null)
  assert.equal(knownSum([0]), 0)
  assert.equal(knownSum([100, -10]), 90)
})

test('fechas civiles y cambio de año; hora de Madrid no es la UTC', () => {
  assert.equal(isoDay('2026-02-30'), null)
  assert.equal(isoDay('2028-02-29'), '2028-02-29')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(madridDay(new Date('2026-12-23T23:30:00Z')), today)
  assert.equal(dayDifference('2027-01-01', '2026-12-31'), 1)
})

test('90 días exactos, 13 semanas con última semana parcial; no meter vencidos ni inventar salidas', () => {
  const until = addDays(today, 89)
  const result = weeklyForecast([flow('hoy', today, 10000), flow('último', until, 30000), flow('fuera', addDays(today, 90), 999), flow('vencido', addDays(today, -1), 20000), flow('sin-fecha', null, 5000)], today)
  assert.equal(result.semanas.length, 13)
  assert.equal(result.semanas[0].desde, today)
  assert.equal(result.semanas.at(-1)?.hasta, until)
  assert.equal(result.semanas.reduce((sum, week) => sum + dayDifference(week.hasta, week.desde) + 1, 0), 90)
  assert.deepEqual(result.semanas.flatMap(week => week.detalle.map(row => row.id)), ['hoy', 'último'])
  assert.equal(result.semanas[0].entradasCentimos, 10000)
  assert.equal(result.semanas[0].salidasCentimos, null)
  assert.equal(result.semanas[0].netoCentimos, null)
  assert.deepEqual(result.sinProgramar.map(row => row.id), ['vencido', 'sin-fecha'])
  assert.equal(result.cobertura.find(row => row.categoria === 'nominas')?.nota.startsWith('sin dato'), true)
})

test('una cuantía desconocida no permite publicar un subtotal de semana como total completo', () => {
  const result = weeklyForecast([flow('conocido', today, 10000), flow('sin-importe', today, null), flow('salida', today, 2000, 'salida')], today)
  assert.equal(result.semanas[0].entradasCentimos, null)
  assert.equal(result.semanas[0].salidasCentimos, 2000)
  assert.equal(result.semanas[0].netoCentimos, null)
})

test('antigüedad 0/30/31/60/61/90/91 sin asignar fecha a las facturas sin vencimiento', () => {
  const days = [0, 30, 31, 60, 61, 90, 91]
  const rows = days.map((day, i) => ({ id: String(i), clienteId: 'uno', cliente: 'Cliente sintético', pendienteCentimos: 100, fechaVencimiento: addDays(today, -day), ultimaFechaPago: null, impagada: false }))
  rows.push({ id: 'sin-fecha', clienteId: 'uno', cliente: 'Cliente sintético', pendienteCentimos: 500, fechaVencimiento: null, ultimaFechaPago: null, impagada: false })
  rows.push({ id: 'en-plazo', clienteId: 'uno', cliente: 'Cliente sintético', pendienteCentimos: 200, fechaVencimiento: addDays(today, 1), ultimaFechaPago: null, impagada: false })
  const [customer] = groupCustomers(rows, today)
  assert.deepEqual(customer.tramos, [200, 200, 200, 100])
  assert.equal(customer.enPlazoCentimos, 200)
  assert.equal(customer.sinVencimientoCentimos, 500)
  assert.equal(customer.pendienteCentimos, 1400)
  assert.equal(customer.ultimaFechaPago, null)
})

test('último pago de una factura pagada también cuenta; orden de filas no crea alerta falsa', () => {
  const rows = [
    { id: 'pendiente', clienteId: 'uno', cliente: 'Cliente', pendienteCentimos: 100, fechaVencimiento: '2026-12-01', ultimaFechaPago: null, impagada: false },
    { id: 'pagada', clienteId: 'uno', cliente: 'Cliente', pendienteCentimos: 0, fechaVencimiento: null, ultimaFechaPago: '2026-12-20', impagada: false },
  ]
  for (const input of [rows, [...rows].reverse()]) {
    const [customer] = groupCustomers(input, today)
    assert.equal(customer.ultimaFechaPago, '2026-12-20')
    assert.equal(customer.motivoAlerta, null)
  }
  rows[0].impagada = true
  assert.match(groupCustomers(rows, today)[0].motivoAlerta!, /impagada/)
})
