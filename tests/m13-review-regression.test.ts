import assert from 'node:assert/strict';
import test from 'node:test';
import { observedAlerts } from '../lib/m13/alerts';
import { detectAlerts, proposeGroups, summarize } from '../lib/m13/core';
import { firstText, serviceKey, snapshotPending } from '../lib/m13/read';
import type { Alert, BilledService, Company, Group, Service } from '../lib/m13/types';

// Invented fixtures only. tsx resolves read.ts's @ alias from tsconfig.json.
// Only pure helpers are called: no database, session, ISP, network or secret lookup.
const month = '2026-03';
const previous = '2026-02';
const source = { available: true, invalid: false };
const company = (id: number, extra: Partial<Company> = {}): Company => ({
  id, name: `Empresa distintiva ${id}`, nif: null, email: null, code: null,
  ispId: null, contractClientId: null, ...extra,
});
const companies = [company(1), company(2)];
const service = (id: string, companyId = 1, extra: Partial<Service> = {}): Service => ({
  id, companyId, key: 'google-workspace', label: 'Google Workspace',
  start: '2026-01-01', end: null, active: true, quantity: '2', priceCents: 1000, ...extra,
});
const billed = (id: string, companyId = 1, period = previous, extra: Partial<BilledService> = {}): BilledService => ({
  id, companyId, key: 'google-workspace', label: 'Google Workspace',
  month: period, quantity: '2', priceCents: 1000, netCents: 2000, ...extra,
});
const assertUnverified = (alerts: Alert[]) => {
  assert.ok(alerts.length > 0, 'Los indicios locales deben seguir disponibles para revisión');
  for (const alert of alerts) {
    assert.equal(alert.type, 'UNVERIFIED');
    assert.equal(alert.severity, 'warning');
    assert.match(alert.title, /^Revisar /);
    assert.ok(alert.evidence.some(value => /censo (?:completo|incompleto)/i.test(value)));
    assert.doesNotMatch(alert.evidence.join(' '), /no hay líneas|no presenta (?:facturación|ingreso facturado)|sin facturación positiva|caída sin traslado|no factura el servicio|no facturado/i);
    assert.ok(alert.evidence.every(value => /^(?:Servicio local:|Mes revisado:|Meses comparados:|Empresas candidatas:|Comparación de contratos locales|Traslado no verificado por censo incompleto)/.test(value)), 'La evidencia de revisión solo identifica servicio, meses, candidatas y límites del censo');
  }
  assert.ok(!alerts.some(alert => alert.type === 'NOT_BILLED' || alert.type === 'TRANSFER'));
};

test('regresión: la propuesta de ampliación cambia de clave al pasar la versión existente de v1 a v2', () => {
  const rows = [
    company(1, { nif: 'B12345678', groupId: 'grupo-existente' }),
    company(2, { nif: 'B12345678' }),
    company(3, { groupId: 'grupo-existente' }),
  ];
  const group: Group = { id: 'grupo-existente', name: 'Grupo inicial', notes: 'v1', version: 1, companyIds: [1, 3] };
  const snapshot = JSON.stringify({ rows, group });
  const first = proposeGroups(rows, [group]);
  const versionOnly = proposeGroups(rows, [{ ...group, version: 2 }]);
  const updated = proposeGroups(rows, [{ ...group, name: 'Grupo revisado', notes: 'Metadatos v2', version: 2 }]);
  assert.equal(first.length, 1);
  assert.equal(versionOnly.length, 1);
  assert.equal(updated.length, 1);
  assert.notEqual(versionOnly[0].key, first[0].key, 'La versión debe invalidar una propuesta anterior aunque los miembros no cambien');
  assert.notEqual(updated[0].key, first[0].key);
  assert.equal(updated[0].suggestedName, 'Grupo revisado');
  assert.equal(updated[0].existingGroupId, group.id);
  assert.deepEqual(updated[0].companyIds, [1, 2, 3]);
  assert.deepEqual(updated[0].reasons, first[0].reasons);
  assert.equal(JSON.stringify({ rows, group }), snapshot);
});

test('regresión: orden de empresas y miembros duplicados no cambia la clave ni el orden estable de la propuesta', () => {
  const rows = [
    company(1, { nif: 'B12345678', groupId: 'grupo-existente' }),
    company(2, { nif: 'B12345678' }),
    company(3, { groupId: 'grupo-existente' }),
    company(4, { groupId: 'grupo-existente' }),
  ];
  const group: Group = { id: 'grupo-existente', name: 'Grupo estable', notes: '', version: 2, companyIds: [4, 1, 3] };
  const expected = proposeGroups(rows, [group]);
  assert.equal(expected.length, 1);
  assert.deepEqual(expected[0].companyIds, [1, 2, 3, 4]);
  assert.deepEqual(proposeGroups([...rows].reverse(), [{ ...group, companyIds: [3, 4, 1, 3] }]), expected);
});

test('regresión: firstText rescata Concepto después de valores vacíos y selecciona el primer texto válido', () => {
  assert.equal(firstText('', 'Concepto'), 'Concepto');
  assert.equal(firstText(undefined, null, '', '  ', 0, false, {}, '  Concepto  ', 'Otro'), 'Concepto');
  assert.equal(firstText(' Tarifa ', 'Concepto'), 'Tarifa');
  assert.equal(firstText('', null, undefined, '   ', 123), null);
  assert.equal(firstText(), null);
});

test('regresión: serviceKey normaliza Workspace, Gsuite y Google exacto sin fusionar Ads ni Cloud', () => {
  for (const label of ['Google Workspace', ' GOOGLE-WORKSPACE ', 'Google Workspace Business', 'Gsuite', 'G Suite', 'g-suite', 'Google', ' GOOGLE ']) {
    assert.equal(serviceKey(label), 'google-workspace', label);
  }
  assert.equal(serviceKey('Google Ads'), 'google ads');
  assert.equal(serviceKey('Google Cloud'), 'google cloud');
  assert.notEqual(serviceKey('Google Ads'), serviceKey('Google Workspace'));
  assert.notEqual(serviceKey('Google Cloud'), serviceKey('Google Workspace'));
  assert.notEqual(serviceKey('Google Ads'), serviceKey('Google Cloud'));
});

for (const [label, estimatedCost] of [
  ['negativo', -1], ['negativo fraccionario', -0.01], ['positivo', 1],
  ['undefined', undefined], ['null', null], ['NaN', Number.NaN],
  ['infinito', Number.POSITIVE_INFINITY], ['cero textual', '0'],
] as const) {
  test(`regresión: snapshotPending mantiene provisional el coste estimado ${label} aunque pending sea false`, () => {
    assert.equal(snapshotPending({ pending: false, estimatedCost }), true);
  });
}

test('regresión: solo coste explícito cero y pending false permiten una foto no provisional', () => {
  assert.equal(snapshotPending({ pending: false, estimatedCost: 0 }), false);
  assert.equal(snapshotPending({ pending: false }), true);
  assert.equal(snapshotPending({ estimatedCost: 0 }), true);
  assert.equal(snapshotPending({ pending: true, estimatedCost: 0 }), true);
  assert.equal(snapshotPending({ pending: null, estimatedCost: 0 }), true);
  assert.equal(snapshotPending({ pending: false, estimatedCost: 0, estimatedCostUnallocated: true }), true);
});

test('regresión: margen negativo se conserva con estado provisional derivado de la foto', () => {
  const result = summarize([company(1)], [], [], [{
    companyId: 1, month, marginCents: -125,
    pending: snapshotPending({ pending: false, estimatedCost: -1 }),
  }], month);
  assert.equal(result.summaries[0].marginCents, -125);
  assert.equal(result.summaries[0].marginPending, true);
  assert.equal(result.total.marginCents, -125);
  assert.equal(result.total.marginPending, true);
});

test('regresión: observedAlerts sin fuente no emite avisos ni siquiera con indicios en contratos y mes previo', () => {
  const services = [service('destino', 2, { start: '2026-03-01' })];
  const lines = [billed('anterior')];
  assert.ok(detectAlerts(companies, services, lines, month).length > 0);
  for (const invalid of [false, true]) {
    assert.deepEqual(observedAlerts(companies, services, lines, month, { available: false, invalid }), []);
  }
});

test('regresión: fuente con líneas descartadas suprime cambios de precio y unidades aunque haya pares locales', () => {
  const lines = [billed('anterior'), billed('actual', 1, month, { quantity: '3', priceCents: 1200, netCents: 3600 })];
  assert.deepEqual(detectAlerts(companies, [], lines, month).map(alert => alert.type).sort(), ['PRICE', 'QUANTITY']);
  assert.deepEqual(observedAlerts(companies, [], lines, month, { available: true, invalid: true }), []);
});

test('regresión: desaparición de líneas importadas no se convierte en NO FACTURADO definitivo', () => {
  const lines = [billed('anterior')];
  assert.equal(detectAlerts(companies, [], lines, month)[0].type, 'NOT_BILLED');
  const alerts = observedAlerts(companies, [], lines, month, source);
  assertUnverified(alerts);
  assert.equal(alerts[0].fromCompanyId, 1);
  assert.match(alerts[0].detail, /falta de una línea importada no demuestra/);
});

test('regresión: mes previo válido y contrato actual activo sin líneas actuales son UNVERIFIED warning', () => {
  const alerts = observedAlerts(companies, [service('activo')], [billed('anterior')], month, source);
  assertUnverified(alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].fromCompanyId, 1);
  assert.ok(alerts[0].evidence.includes('Servicio local: google-workspace'));
  assert.ok(alerts[0].evidence.includes('Mes revisado: 2026-03'));
  assert.match(alerts[0].evidence.join(' '), /No existe censo completo de ISP/);
});

test('regresión: origen previo y destino activo sin facturación completa no acreditan traslado ni ausencia', () => {
  const services = [
    service('origen', 1, { active: false, end: '2026-02-28' }),
    service('destino', 2, { start: '2026-03-01' }),
  ];
  const lines = [billed('anterior')];
  assert.deepEqual(detectAlerts(companies, services, lines, month).map(alert => alert.type).sort(), ['NOT_BILLED', 'TRANSFER']);
  for (const invalid of [false, true]) {
    const alerts = observedAlerts(companies, services, lines, month, { available: true, invalid });
    assertUnverified(alerts);
    assert.equal(alerts.length, 2);
    assert.ok(alerts.some(alert => alert.fromCompanyId === 1 && alert.toCompanyId === 2));
    assert.ok(alerts.some(alert => alert.fromCompanyId === 2 && alert.toCompanyId === null));
  }
});

test('regresión: traslado sugerido por desaparición con factura de destino tampoco es definitivo', () => {
  const lines = [billed('anterior'), billed('destino-actual', 2, month)];
  const alerts = observedAlerts(companies, [], lines, month, source);
  assertUnverified(alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].fromCompanyId, 1);
  assert.equal(alerts[0].toCompanyId, 2);
});

test('regresión: línea actual con importe, precio y unidades desconocidos no equivale a cero ni ausencia', () => {
  const lines = [billed('anterior'), billed('actual-incompleta', 1, month, { netCents: null, quantity: null, priceCents: null })];
  for (const invalid of [false, true]) {
    assert.deepEqual(observedAlerts(companies, [service('activo')], lines, month, { available: true, invalid }), []);
  }
});

test('regresión: importe explícito cero conserva NOT_BILLED con descripción limitada a las líneas importadas', () => {
  const lines = [billed('anterior'), billed('actual-cero', 1, month, { netCents: 0 })];
  const alerts = observedAlerts(companies, [service('activo')], lines, month, source);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, 'NOT_BILLED');
  assert.equal(alerts[0].severity, 'danger');
  assert.match(alerts[0].title, /^Importe facturado cero:/);
  assert.match(alerts[0].detail, /líneas importadas.*suman cero/);
  assert.match(alerts[0].detail, /Revisa abonos, cantidad y precio antes de concluir/);
  assert.match(alerts[0].evidence.join(' '), /suman cero céntimos/);
  assertUnverified(observedAlerts(companies, [service('activo')], lines, month, { available: true, invalid: true }));
});

test('regresión: importe agregado explícito cero por factura y abono conserva el aviso de cero importado', () => {
  const lines = [billed('anterior'),
    billed('factura', 1, month, { quantity: '1', netCents: 2000 }),
    billed('abono', 1, month, { quantity: '1', netCents: -2000 }),
  ];
  const alerts = observedAlerts(companies, [], lines, month, source);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, 'NOT_BILLED');
  assert.match(alerts[0].title, /^Importe facturado cero:/);
});

test('regresión: precio y unidades observados se preservan con contexto de importación, no de censo ISP', () => {
  const lines = [billed('anterior'), billed('actual', 1, month, { quantity: '3', priceCents: 1200, netCents: 3600 })];
  const raw = detectAlerts(companies, [], lines, month);
  const alerts = observedAlerts(companies, [], lines, month, source);
  assert.deepEqual(alerts.map(alert => alert.type).sort(), ['PRICE', 'QUANTITY']);
  for (const alert of alerts) {
    const original = raw.find(item => item.id === alert.id)!;
    assert.equal(alert.fromCompanyId, original.fromCompanyId);
    assert.equal(alert.toCompanyId, original.toCompanyId);
    assert.equal(alert.severity, original.severity);
    assert.deepEqual(alert.evidence, original.evidence);
    assert.match(alert.title, /importad[oa]s?:/);
    assert.ok(alert.detail.startsWith(original.detail));
    assert.match(alert.detail, /Comparación de las líneas importadas; no acredita la totalidad de ISP/);
  }
  assert.match(alerts.find(alert => alert.type === 'QUANTITY')!.detail, /2 → 3/);
  assert.match(alerts.find(alert => alert.type === 'PRICE')!.detail, /1000 → 1200/);
  assert.deepEqual(observedAlerts([...companies].reverse(), [], [...lines].reverse(), month, source), alerts);
});

test('regresión: traslado parcial con ambos meses observados en ambas empresas conserva contexto y comparación', () => {
  const lines = [
    billed('origen-previo', 1, previous, { quantity: '5', netCents: 5000 }),
    billed('origen-actual', 1, month, { quantity: '3', netCents: 3000 }),
    billed('destino-previo', 2, previous, { quantity: '1', netCents: 1000 }),
    billed('destino-actual', 2, month, { quantity: '3', priceCents: 1200, netCents: 3600 }),
  ];
  const alerts = observedAlerts(companies, [], lines, month, source);
  const transfer = alerts.find(alert => alert.type === 'TRANSFER');
  assert.ok(transfer);
  assert.equal(transfer.fromCompanyId, 1);
  assert.equal(transfer.toCompanyId, 2);
  assert.equal(transfer.severity, 'warning');
  assert.match(transfer.detail, /Cambios observados en las líneas importadas de ambas empresas/);
  assert.match(transfer.detail, /no prueban identidad del tenant/);
  assert.ok(alerts.some(alert => alert.type === 'PRICE'));
  assert.ok(alerts.some(alert => alert.type === 'QUANTITY'));
  assert.ok(!alerts.some(alert => alert.type === 'NOT_BILLED' || alert.type === 'UNVERIFIED'));
  assertUnverified(observedAlerts(companies, [], lines, month, { available: true, invalid: true }));
});

for (const [label, originNow, destinationNow] of [
  ['destino con cero explícito en ambos meses', { quantity: '3', netCents: 3000 }, { quantity: '0', netCents: 0 }],
  ['origen con cero explícito y destino positivo', { quantity: '0', netCents: 0 }, { quantity: '5', netCents: 5000 }],
] as const) {
  test(`regresión: traslado observado con ${label} mantiene evidencia importada sin afirmar ausencia en ISP`, () => {
    const lines = [
      billed('source-before', 1, previous, { quantity: '5', netCents: 5000 }),
      billed('source-now', 1, month, originNow),
      billed('target-before', 2, previous, { quantity: '0', priceCents: 0, netCents: 0 }),
      billed('target-now', 2, month, { ...destinationNow, priceCents: destinationNow.netCents === 0 ? 0 : 1000 }),
    ];
    const services = [service('target-contract', 2, { start: '2026-03-01' })];
    const alert = observedAlerts(companies, services, lines, month, source).find(row => row.type === 'TRANSFER');
    assert.ok(alert);
    assert.equal(alert.severity, 'warning');
    assert.match(alert.detail, /Cambios observados en las líneas importadas/);
    assert.match(alert.detail, /no acreditan ausencia de facturación en ISP/);
    assert.doesNotMatch(alert.detail + ' ' + alert.evidence.join(' '), /no factura el servicio|no presenta facturación|sin facturación positiva/);
    assert.ok(alert.evidence.some(row => /importe neto 0 céntimos/.test(row)));
    assert.equal(alert.evidence.length, 5);
  });
}
