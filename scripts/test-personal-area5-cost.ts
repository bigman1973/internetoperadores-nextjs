import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePersonalArea5Costs } from '../lib/rentabilidad/personal-area5-cost';

const base = (patch: any = {}) => resolvePersonalArea5Costs({
  month: '2026-10', employeeIds: ['a'], payroll: [], ...patch,
});

 test('mes exacto: COSTE TOTAL EMPRESA Area5 prevalece y no resta desplazamiento', () => {
  const [r] = base({ payroll: [{ employeeId: 'a', month: '2026-10', costCents: '12345' }] });
  assert.deepEqual(r, { employeeId: 'a', monthlyCostCents: '12345', costSource: 'AREA5', percentageDraxton: null, costBasis: 'EXACT_MONTH_AREA5', sourceMonth: '2026-10', estimated: false });
});

test('mes faltante: promedio histórico hasta el mes y nunca futuro', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2026-08', costCents: '10000' },
    { employeeId: 'a', month: '2026-09', costCents: '12000' },
    { employeeId: 'a', month: '2026-11', costCents: '99999' },
  ] });
  assert.equal(r.monthlyCostCents, '11000');
  assert.equal(r.costBasis, 'ESTIMATED_AREA5');
  assert.equal(r.sourceMonth, '2026-09');
  assert.equal(r.estimated, true);
});

test('cero acreditado se conserva como cero, no como pendiente', () => {
  const [r] = base({ payroll: [{ employeeId: 'a', month: '2026-10', costCents: '0' }] });
  assert.equal(r.monthlyCostCents, '0');
  assert.equal(r.costSource, 'AREA5');
});

test('override explícito y vigente gana a Area5 y conserva base MANUAL; antes de vigencia no aplica', () => {
  const exact = base({ payroll: [{ employeeId: 'a', month: '2026-10', costCents: '10000' }], overrides: { a: '7777' }, overrideEffectiveFrom: '2026-10' })[0];
  assert.equal(exact.monthlyCostCents, '7777'); assert.equal(exact.costSource, 'MANUAL'); assert.equal(exact.costBasis, 'MANUAL'); assert.equal(exact.estimated, true);
  const prior = resolvePersonalArea5Costs({ month: '2026-09', employeeIds: ['a'], payroll: [], overrides: { a: '7777' }, overrideEffectiveFrom: '2026-10' })[0];
  assert.equal(prior.costSource, 'PENDING'); assert.equal(prior.monthlyCostCents, null);
});

test('override explícito inválido no hace fallback a una fuente válida', () => {
  const [r] = base({ payroll: [{ employeeId: 'a', month: '2026-10', costCents: '10000' }], overrides: { a: 'no-cents' }, overrideEffectiveFrom: '2026-10' });
  assert.equal(r.monthlyCostCents, null); assert.equal(r.costSource, 'PENDING');
});

test('nulo, vacío, fuente futura o formato inválido no se inventan como cero', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2026-10', costCents: null },
    { employeeId: 'a', month: '2026-12', costCents: '10000' },
  ] });
  assert.equal(r.monthlyCostCents, null); assert.equal(r.costSource, 'PENDING');
});

test('duplicado exacto conflictivo queda PENDING y no elige la primera nómina', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2026-10', costCents: '10000' },
    { employeeId: 'a', month: '2026-10', costCents: '12000' },
  ] });
  assert.equal(r.monthlyCostCents, null); assert.equal(r.costSource, 'PENDING');
});

test('duplicado histórico válido no entra arbitrariamente en el promedio', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2026-08', costCents: '10000' },
    { employeeId: 'a', month: '2026-08', costCents: '12000' },
    { employeeId: 'a', month: '2026-09', costCents: '14000' },
  ] });
  assert.equal(r.monthlyCostCents, '14000');
  assert.equal(r.sourceMonth, '2026-09');
});

test('entregas del mismo mes se suman como una observación mensual, no como movimientos', () => {
  const [r] = base({ deliveries: [
    { employeeId: 'a', month: '2026-08', costCents: '1000' },
    { employeeId: 'a', month: '2026-08', costCents: '2000' },
    { employeeId: 'a', month: '2026-09', costCents: '5000' },
  ] });
  assert.equal(r.monthlyCostCents, '4000');
  assert.equal(r.sourceMonth, '2026-09');
  assert.equal(r.costBasis, 'ESTIMATED_AREA5');
});

test('entrega exacta sin nómina es estimada y no se suma a nómina histórica', () => {
  const [r] = base({ payroll: [{ employeeId: 'a', month: '2026-09', costCents: '10000' }], deliveries: [{ employeeId: 'a', month: '2026-10', costCents: '5000' }] });
  assert.equal(r.monthlyCostCents, '5000');
  assert.equal(r.costBasis, 'ESTIMATED_AREA5');
  assert.equal(r.estimated, true);
});

test('años anteriores y meses futuros se ignoran', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2025-12', costCents: '50000' },
    { employeeId: 'a', month: '2026-11', costCents: '60000' },
    { employeeId: 'a', month: '2026-09', costCents: '10000' },
  ] });
  assert.equal(r.monthlyCostCents, '10000');
});

test('todas las filas inválidas quedan PENDING y no false zero', () => {
  const [r] = base({ payroll: [
    { employeeId: 'a', month: '2026-08', costCents: null },
    { employeeId: 'a', month: '2026-09', costCents: 'invalid' },
  ], deliveries: [{ employeeId: 'a', month: '2026-09', costCents: null }] });
  assert.equal(r.monthlyCostCents, null); assert.equal(r.costSource, 'PENDING');
});

test('fuentes privadas no aparecen en el resultado y el resolver no depende de nombres', () => {
  const result = resolvePersonalArea5Costs({ month: '2026-10', employeeIds: ['synthetic-id'], payroll: [{ employeeId: 'synthetic-id', month: '2026-10', costCents: '1' }] });
  const text = JSON.stringify(result);
  assert(!text.includes('nombre')); assert(!text.includes('nif')); assert(!text.includes('neto')); assert(!text.includes('bruto'));
});

test('entrega coste_empresa sólo sirve como fallback y no duplica nómina exacta', () => {
  const [withPayroll] = base({ payroll: [{ employeeId: 'a', month: '2026-10', costCents: '10000' }], deliveries: [{ employeeId: 'a', month: '2026-10', costCents: '5000' }] });
  assert.equal(withPayroll.monthlyCostCents, '10000');
  const [withoutPayroll] = base({ deliveries: [{ employeeId: 'a', month: '2026-09', costCents: '5000' }] });
  assert.equal(withoutPayroll.monthlyCostCents, '5000'); assert.equal(withoutPayroll.estimated, true);
});
