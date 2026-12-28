import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMarginAlerts, filterMarginAlerts, knownMarginAmount, type MarginAlertCandidate } from '../lib/rentabilidad/m8-margin-alerts';

const row = (key: string, extra: Partial<MarginAlertCandidate> = {}): MarginAlertCandidate => ({
  key, scope: 'servicio', period: '2026-11', clientCode: 'c1', clientName: 'Cliente sintético',
  service: 'Servicio sintético', contractCode: key, income: 100, cost: 98, margin: 2, marginPct: 2,
  source: 'Informe sintético, no datos de producción', ...extra,
});
const frozen = <T>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); } return value; };

test('M8: negativo y margen bajo son tipos distintos, sin constantes por cliente', () => {
  const alerts = buildMarginAlerts([
    row('datos101', { clientName: 'Ilermediación', service: 'Datos101', income: 20, cost: 33, margin: -13, marginPct: -65 }),
    row('google', { clientName: 'Santber', service: 'Google Workspace' }),
  ]);
  assert.deepEqual(alerts[0].types, ['MARGEN_NEGATIVO']);
  assert.equal(alerts[0].margin, -13);
  assert.deepEqual(alerts[1].types, ['MARGEN_BAJO']);
  assert.equal(buildMarginAlerts([row('google', { clientName: 'Santber', cost: 80, margin: 20, marginPct: 20 })]).length, 0);
});

test('M8: umbral estricto <5%, cero incluido y 5 exacto excluido, sin redondear', () => {
  const alerts = buildMarginAlerts([row('zero', { margin: 0, marginPct: 0 }), row('near', { marginPct: 4.999999 }),
    row('five', { marginPct: 5 }), row('high', { marginPct: 5.000001 }), row('negative', { margin: -0.001, marginPct: -0.001 })]);
  assert.deepEqual(new Set(alerts.map(a => a.key)), new Set(['zero', 'near', 'negative']));
  assert.equal(alerts.find(a => a.key === 'near')?.marginPct, 4.999999);
  assert.deepEqual(alerts.find(a => a.key === 'negative')?.types, ['MARGEN_NEGATIVO']);
});

test('M8: venta sin coste desconocido sigue pendiente, nunca 0 ni margen 100%', () => {
  const [alert] = buildMarginAlerts([row('unknown', { cost: null, margin: 100, marginPct: 100 })]);
  assert.equal(alert.cost, null);
  assert.equal(alert.margin, null);
  assert.equal(alert.marginPct, null);
  assert.deepEqual(alert.types, ['VENTA_SIN_COSTE']);
  assert.equal(buildMarginAlerts([row('bothUnknown', { income: null, cost: null })]).length, 0);
});

test('M8: coste sin venta diferencia ingreso pendiente y cero explícito; sin dividir por cero', () => {
  const alerts = buildMarginAlerts([row('no-sale', { income: null, cost: 33 }),
    row('zero-sale', { income: 0, cost: 33, margin: -33, marginPct: -Infinity })]);
  const pending = alerts.find(a => a.key === 'no-sale')!, zero = alerts.find(a => a.key === 'zero-sale')!;
  assert.equal(pending.income, null); assert.equal(pending.margin, null);
  assert.deepEqual(pending.types, ['COSTE_SIN_VENTA']);
  assert.equal(zero.income, 0); assert.equal(zero.margin, -33); assert.equal(zero.marginPct, null);
  assert.deepEqual(zero.types, ['MARGEN_NEGATIVO', 'COSTE_SIN_VENTA']);
});

test('M8: cero de coste explícito no se inventa; cero validado no es pendiente de coste', () => {
  const [alert] = buildMarginAlerts([row('bare-zero', { cost: 0, margin: 100, marginPct: 100 })]);
  assert.equal(alert.cost, 0); assert.deepEqual(alert.types, ['VENTA_SIN_COSTE']);
  assert.equal(buildMarginAlerts([row('validated', { cost: 0, margin: 100, marginPct: 100, validatedZeroCost: true })]).length, 0);
});

test('M8: conserva estimados y parciales ya publicados, no calcula cantidades ausentes', () => {
  const [alert] = buildMarginAlerts([row('estimate', { estimated: true, partial: true, margin: -7, marginPct: null })]);
  assert.equal(alert.margin, -7); assert.equal(alert.marginPct, null);
  assert.equal(alert.estimated, true); assert.equal(alert.partial, true);
  assert.deepEqual(alert.types, ['MARGEN_NEGATIVO']);
  assert.equal(buildMarginAlerts([row('absent-margin', { margin: null, marginPct: null })]).length, 0);
  assert.equal(buildMarginAlerts([row('excluded', { marginEligible: false })]).length, 0);
});

test('M8: no acepta NaN, infinitos, cadenas, blancos, booleanos ni objetos como importes', () => {
  for (const value of [undefined, null, NaN, Infinity, -Infinity, '', '0', '25', false, true, {}]) assert.equal(knownMarginAmount(value), null);
  assert.equal(knownMarginAmount(0), 0);
  const [alert] = buildMarginAlerts([row('invalid', { cost: NaN, marginPct: Infinity })]);
  assert.equal(alert.cost, null); assert.equal(alert.marginPct, null);
});

test('M8: filtros combinados españoles por ámbito, tipo, nombre/código, servicio/contrato y periodo', () => {
  const alerts = buildMarginAlerts([row('101', { clientName: 'Ilermediación', service: 'Datos101', margin: -13 }),
    row('102', { scope: 'cliente', clientName: 'Ilermediación', service: null }),
    row('103', { clientName: 'Santber', service: 'Google', period: '2026-10' })]);
  assert.deepEqual(filterMarginAlerts(alerts, { scope: 'servicio', type: 'MARGEN_NEGATIVO', client: '  ILERMEDIACION ', service: 'datos', period: '2026-11' }).map(a => a.key), ['101']);
  assert.equal(filterMarginAlerts(alerts, { client: 'c1', service: '101' }).length, 1);
  assert.equal(filterMarginAlerts(alerts, { period: '2026-12' }).length, 0);
  assert.equal(filterMarginAlerts(alerts, { scope: 'cliente', service: 'Google' }).length, 0);
  assert.equal(filterMarginAlerts(alerts).length, 3);
});

test('M8: pureza y claves estables; deduplica dentro de ámbito/periodo, no suma cliente+servicio', () => {
  const input = frozen([row('shared'), row('shared'), row('shared', { scope: 'cliente' }), row('shared', { period: '2026-10' })]);
  const before = JSON.stringify(input), output = buildMarginAlerts(input);
  assert.equal(output.length, 3); assert.equal(JSON.stringify(input), before);
  filterMarginAlerts(frozen(output), { scope: 'cliente' });
  assert.equal(JSON.stringify(input), before);
});

test('M8: abonos de compra y venta sin contrapartida conservan su signo y ausencias', () => {
  const rows = buildMarginAlerts([row('purchase-credit', { income: null, cost: -33, margin: null, marginPct: null }),
    row('sale-credit', { income: -100, cost: null, margin: null, marginPct: null })]);
  assert.equal(rows.find(r => r.key === 'purchase-credit')?.cost, -33);
  assert.deepEqual(rows.find(r => r.key === 'purchase-credit')?.types, ['COSTE_SIN_VENTA']);
  assert.equal(rows.find(r => r.key === 'sale-credit')?.income, -100);
  assert.deepEqual(rows.find(r => r.key === 'sale-credit')?.types, ['VENTA_SIN_COSTE']);
});
