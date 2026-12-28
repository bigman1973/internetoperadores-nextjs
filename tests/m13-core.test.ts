import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { detectAlerts, previousMonth, proposeGroups, summarize, validMonth } from '../lib/m13/core';
import type { BilledService, Company, Group, Invoice, Margin, Service } from '../lib/m13/types';

const company = (id: number, name = `Empresa distintiva ${id}`, extra: Partial<Company> = {}): Company => ({ id, name, nif: null, email: null, code: null, ispId: null, contractClientId: null, ...extra });
const service = (id: string, companyId = 1, extra: Partial<Service> = {}): Service => ({ id, companyId, key: 'google-workspace', label: 'Google Workspace', start: '2026-01-01', end: null, active: true, quantity: null, priceCents: null, ...extra });
const billed = (id: string, companyId = 1, month = '2026-02', extra: Partial<BilledService> = {}): BilledService => ({ id, companyId, key: 'google-workspace', label: 'Google Workspace', month, quantity: '2', priceCents: 1000, netCents: 2000, ...extra });
const invoice = (id: string, companyId = 1, extra: Partial<Invoice> = {}): Invoice => ({ id, companyId, date: '2026-03-10', netCents: 10000, grossCents: 12100, pendingCents: 2100, ...extra });
const margin = (companyId = 1, extra: Partial<Margin> = {}): Margin => ({ companyId, month: '2026-03', marginCents: 2500, pending: false, ...extra });
const group = (id: string, companyIds: number[]): Group => ({ id, companyIds, name: `Grupo ${id}`, notes: '', version: 1 });

// All fixtures are invented; these tests do not connect to any service or read configuration.
test('mes estricto y mes anterior con cambio de año y límites', () => {
  for (const value of ['2026-03', '2024-02', '0001-01', '9999-12']) assert.equal(validMonth(value), true);
  for (const value of ['2026-3', '2026-00', '2026-13', '0000-01', ' 2026-03', '2026-03-01', '', 'foo']) assert.equal(validMonth(value), false);
  assert.equal(previousMonth('2026-01'), '2025-12');
  assert.equal(previousMonth('2026-03'), '2026-02');
  assert.throws(() => previousMonth('2026-13'), /Mes inválido/);
  assert.throws(() => previousMonth('0001-01'), /fuera del rango/);
});

test('Picber, Vall Companys y Santber: un único grupo de tres por dominio corporativo', () => {
  const companies = [company(3, 'Santber SA', { email: 'admin@vallcompanys.es' }), company(1, 'Picber SL', { email: 'facturacion@VALLCOMPANYS.ES' }), company(2, 'Vall Companys SA', { email: 'info@vallcompanys.es' })];
  const proposals = proposeGroups(companies, []);
  assert.equal(proposals.length, 1);
  assert.deepEqual(proposals[0].companyIds, [1, 2, 3]);
  assert.equal(proposals[0].existingGroupId, null);
  assert.equal(proposals[0].confidence, 'medium');
  assert.match(proposals[0].reasons.join(' '), /Dominio corporativo.*vallcompanys.es/);
  assert.deepEqual(proposeGroups([...companies].reverse(), []), proposals);
});

test('Bernegal y Lodeal: NIF normalizado con formato razonable, no checksum inventado', () => {
  const proposals = proposeGroups([company(1, 'Bernegal', { nif: ' b-1234567-8 ' }), company(2, 'Lodeal', { nif: 'B12345678' })], []);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].confidence, 'high');
  assert.match(proposals[0].reasons[0], /NIF coincidente: B12345678/);
  for (const nif of ['-', 'N/A', 'sin nif', '1234', 'B12345', 'B123456789', 'NIF: B12345678']) {
    assert.equal(proposeGroups([company(1, 'Bernegal', { nif }), company(2, 'Lodeal', { nif })], []).length, 0);
  }
});

test('coincidencias transitivas combinan NIF y dominio sin duplicar propuestas', () => {
  const companies = [company(1, 'Marca uno', { nif: 'B12345678' }), company(2, 'Marca dos', { nif: 'B12345678', email: 'admin@holding-distintivo.es' }), company(3, 'Marca tres', { email: 'contabilidad@holding-distintivo.es' })];
  const result = proposeGroups([...companies, { ...companies[0] }], []);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].companyIds, [1, 2, 3]);
  assert.equal(result[0].reasons.length, 2);
  assert.equal(result[0].confidence, 'medium');
});

test('emails públicos, subdominios públicos, dominios y direcciones de relleno no agrupan', () => {
  for (const email of ['facturas@gmail.com', 'x@yahoo.es', 'x@outlook.com', 'x@proton.me', 'x@sub.gmail.com', 'x@example.com', 'test@marca-distintiva.es', 'noreply@marca-distintiva.es', 'x@empresa.com', 'x@foo.invalid', 'mal@', 'foo@localhost', 'x@127.0.0.1']) {
    assert.equal(proposeGroups([company(1, 'Picber', { email }), company(2, 'Vall Companys', { email })], []).length, 0, email);
  }
});

test('nombre normalizado quita formas legales y acentos; no nombres basura/genéricos', () => {
  const result = proposeGroups([company(1, 'Ácme, S.L.'), company(2, 'ACME SAU'), company(3, 'Acme Sociedad Limitada')], []);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].companyIds, [1, 2, 3]);
  for (const name of ['SL', 'SA', 'Empresa SL', 'Sin nombre', 'Cliente', 'Servicios de Internet', 'Test', '----', '12345678', 'AAAA', 'XXXX', 'No usar']) {
    assert.equal(proposeGroups([company(1, name), company(2, name)], []).length, 0, name);
  }
});

test('extender solo un grupo existente y conservar sus miembros; nunca confirmar ni mutar', () => {
  const companies = [company(1, 'Picber', { email: 'info@vallcompanys.es', groupId: 'vall' }), company(2, 'Vall Companys', { email: 'info@vallcompanys.es' }), company(3, 'Santber', { groupId: 'vall' })];
  const groups = [group('vall', [1, 3])];
  const snapshot = JSON.stringify({ companies, groups });
  const result = proposeGroups(companies, groups);
  assert.equal(result.length, 1);
  assert.equal(result[0].existingGroupId, 'vall');
  assert.deepEqual(result[0].companyIds, [1, 2, 3]);
  assert.equal(result[0].suggestedName, 'Grupo vall');
  assert.equal(JSON.stringify({ companies, groups }), snapshot);
  assert.equal('confirmed' in result[0], false);
  assert.equal(proposeGroups(companies.map(c => ({ ...c, groupId: 'vall' })), [group('vall', [1, 2, 3])]).length, 0);
});

test('no mezcla empresas ya asignadas a grupos diferentes ni asignación interna contradictoria', () => {
  const companies = [company(1, 'Picber', { email: 'info@vallcompanys.es', groupId: 'a' }), company(2, 'Vall Companys', { email: 'info@vallcompanys.es', groupId: 'b' }), company(3, 'Santber', { email: 'info@vallcompanys.es' })];
  assert.equal(proposeGroups(companies, [group('a', [1]), group('b', [2])]).length, 0);
  assert.equal(proposeGroups(companies.slice(0, 1).concat(companies.slice(2)), [group('b', [1])]).length, 0);
});

test('conflicto de empresa o grupo no se resuelve silenciosamente', () => {
  assert.throws(() => proposeGroups([company(1, 'Picber'), company(1, 'Lodeal')], []), /Conflicto de empresa/);
  assert.throws(() => proposeGroups([], [group('g', [1]), group('g', [2])]), /Conflicto de grupo/);
});

test('resumen en céntimos firmados exactos con abonos y deuda histórica, sin duplicar', () => {
  const positive = invoice('current');
  const credit = invoice('credit', 1, { netCents: -2000, grossCents: -2420, pendingCents: -420 });
  const historic = invoice('historic', 1, { date: '2025-12-01', netCents: 5000, grossCents: 6050, pendingCents: 3000 });
  const future = invoice('future', 1, { date: '2026-04-01', pendingCents: 99999 });
  const companies = [company(1, 'Picber'), company(1, 'Picber')];
  const contract = service('contract');
  const result = summarize(companies, [positive, { ...positive }, credit, historic, future], [contract, { ...contract }], [margin(), margin()], '2026-03');
  assert.equal(result.summaries.length, 1);
  assert.deepEqual(result.summaries[0], { companyId: 1, name: 'Picber', invoiceCount: 2, billedNetCents: 8000, billedGrossCents: 9680, collectedCents: 8000, debtCents: 4680, activeContracts: 1, marginCents: 2500, marginPending: false });
  assert.equal(result.total.billedNetCents, 8000);
  assert.equal(result.total.collectedCents, 8000);
  assert.equal(result.total.debtCents, 4680);
});

test('deuda null histórica no destruye cobrado del mes; null del mes sí se propaga', () => {
  const result = summarize([company(1), company(2)], [invoice('historic', 1, { date: '2025-12-10', pendingCents: null }), invoice('one'), invoice('two', 2, { pendingCents: null })], [], [margin()], '2026-03');
  assert.equal(result.summaries[0].debtCents, null);
  assert.equal(result.summaries[0].collectedCents, 10000);
  assert.equal(result.summaries[1].collectedCents, null);
  assert.equal(result.total.collectedCents, null);
  assert.equal(result.total.debtCents, null);
  assert.equal(result.total.marginCents, null);
  assert.equal(result.total.marginPending, true);
});

test('margen ausente/null es desconocido; margen pendiente explícito conserva cifra provisional', () => {
  const result = summarize([company(1), company(2), company(3)], [], [], [margin(1, { marginCents: -100, pending: true }), margin(2, { marginCents: null, pending: false })], '2026-03');
  assert.equal(result.summaries[0].marginCents, -100);
  assert.equal(result.summaries[0].marginPending, true);
  assert.equal(result.summaries[1].marginCents, null);
  assert.equal(result.summaries[1].marginPending, true);
  assert.equal(result.summaries[2].marginCents, null);
  assert.equal(result.total.marginCents, null);
  assert.deepEqual(summarize([], [], [], [], '2026-03').total, { companyId: null, name: 'Total', invoiceCount: 0, billedNetCents: 0, billedGrossCents: 0, collectedCents: 0, debtCents: 0, activeContracts: 0, marginCents: 0, marginPending: false });
});

test('contratos efectivos en mes: fecha de alta, baja, histórico y día de fin inclusivo', () => {
  const contracts = [service('ended', 1, { active: false, end: '2026-02-28' }), service('midmonth', 1, { active: false, end: '2026-03-10' }), service('future', 1, { start: '2026-04-01' }), service('active'), service('first-day', 1, { active: false, end: '2026-03-01' }), service('inactive', 1, { active: false }), service('last-day', 1, { start: '2026-03-31' })];
  assert.equal(summarize([company(1)], [], contracts, [], '2026-03').total.activeContracts, 4);
  assert.equal(summarize([company(1)], [], [service('historic', 1, { active: false, end: '2026-03-10' })], [], '2026-02').total.activeContracts, 1);
});

test('intervalos ISO, meses bisiestos y facturas futuras no alteran el corte', () => {
  const result = summarize([company(1)], [invoice('feb', 1, { date: '2024-02-29T23:59:59Z' }), invoice('march', 1, { date: '2024-03-01' })], [], [], '2024-02');
  assert.equal(result.total.invoiceCount, 1);
  assert.throws(() => summarize([company(1)], [invoice('bad', 1, { date: '2026-02-29' })], [], [], '2026-02'), /Fecha inválida/);
  assert.throws(() => summarize([company(1)], [], [service('bad', 1, { start: '2026-03-10', end: '2026-03-01' })], [], '2026-03'), /Periodo de contrato inválido/);
});

test('conflictos de factura/contrato/margen, empresa ajena y céntimos no exactos generan error', () => {
  assert.throws(() => summarize([company(1)], [invoice('same'), invoice('same', 1, { pendingCents: 0 })], [], [], '2026-03'), /Conflicto de factura/);
  assert.throws(() => summarize([company(1)], [], [service('same'), service('same', 1, { active: false })], [], '2026-03'), /Conflicto de contrato/);
  assert.throws(() => summarize([company(1)], [], [], [margin(), margin(1, { pending: true })], '2026-03'), /Conflicto de margen/);
  assert.throws(() => summarize([company(1)], [invoice('other', 2)], [], [], '2026-03'), /Empresa desconocida/);
  assert.throws(() => summarize([company(1)], [invoice('fraction', 1, { netCents: 1.2 })], [], [], '2026-03'), /Céntimos/);
  assert.throws(() => summarize([company(1)], [invoice('huge', 1, { netCents: Number.MAX_SAFE_INTEGER }), invoice('more')], [], [], '2026-03'), /fuera de rango/);
});

test('Google Picber → Vall Companys: traslado probable y NO FACTURADO en destino activo sin nueva factura', () => {
  const companies = [company(1, 'Picber'), company(2, 'Vall Companys'), company(3, 'Santber')];
  const contracts = [service('old', 1, { active: false, end: '2026-02-28' }), service('new', 2, { start: '2026-03-01', quantity: '2', priceCents: 1000 })];
  const result = detectAlerts(companies, contracts, [billed('old')], '2026-03');
  assert.deepEqual(result.map(a => a.type).sort(), ['NOT_BILLED', 'TRANSFER']);
  const transfer = result.find(a => a.type === 'TRANSFER')!;
  assert.equal(transfer.fromCompanyId, 1);
  assert.equal(transfer.toCompanyId, 2);
  assert.match(transfer.title, /^Posible traslado:/);
  assert.match(transfer.evidence.join(' '), /no demuestra que sea el mismo tenant/);
  assert.match(transfer.detail, /no factura/);
  const missing = result.find(a => a.type === 'NOT_BILLED')!;
  assert.equal(missing.fromCompanyId, 2);
  assert.match(missing.title, /^NO FACTURADO/);
});

test('cambio de empresa con iguales unidades: traslado sin aviso de unidades', () => {
  const result = detectAlerts([company(1, 'Picber'), company(2, 'Vall Companys')], [], [billed('old'), billed('new', 2, '2026-03')], '2026-03');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'TRANSFER');
  assert.equal(result[0].toCompanyId, 2);
});

test('traslado con cambio de unidades/precio compara origen y destino explícitos', () => {
  const result = detectAlerts([company(1), company(2)], [], [billed('old'), billed('new', 2, '2026-03', { quantity: '4', priceCents: 1250, netCents: 5000 })], '2026-03');
  assert.deepEqual(result.map(a => a.type).sort(), ['PRICE', 'QUANTITY', 'TRANSFER']);
  assert.ok(result.every(a => a.fromCompanyId === 1 && a.toCompanyId === 2));
});

test('caída sin transferencia, incluso sin contrato disponible, genera aviso por evidencia positiva', () => {
  const result = detectAlerts([company(1, 'Picber')], [], [billed('old')], '2026-03');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'NOT_BILLED');
  assert.match(result[0].evidence.join(' '), /caída sin traslado/);
});

test('contrato nuevo activo no facturado genera aviso aunque no tenga unidades/precio', () => {
  const result = detectAlerts([company(1)], [service('new', 1, { start: '2026-03-15' })], [], '2026-03');
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'NOT_BILLED');
  assert.match(result[0].evidence.join(' '), /Detección parcial/);
  assert.match(result[0].evidence.join(' '), /No se presuponen unidades/);
});

test('baja previa, contrato inactivo sin periodo y alta futura no generan falso NO FACTURADO', () => {
  for (const change of [{ active: false, end: '2026-02-28' }, { active: true, end: '2026-02-28' }, { active: false, end: null }, { start: '2026-04-01' }] satisfies Partial<Service>[]) {
    assert.deepEqual(detectAlerts([company(1)], [service('contract', 1, change)], [billed('old')], '2026-03'), [], JSON.stringify(change));
  }
  assert.deepEqual(detectAlerts([company(1), company(2)], [service('future', 2, { start: '2026-04-01' }), service('ended', 1, { end: '2026-02-28', active: false })], [billed('old')], '2026-03'), []);
});

test('cero facturado requiere evidencia positiva o contrato activo; un abono no es factura ausente', () => {
  const zero = billed('zero', 1, '2026-03', { netCents: 0, quantity: '0', priceCents: 0 });
  assert.equal(detectAlerts([company(1)], [service('active')], [zero], '2026-03')[0].type, 'NOT_BILLED');
  assert.ok(detectAlerts([company(1)], [], [billed('old'), zero], '2026-03').some(a => a.type === 'NOT_BILLED'));
  assert.deepEqual(detectAlerts([company(1)], [], [billed('oldzero', 1, '2026-02', { netCents: 0, quantity: '0', priceCents: 0 }), zero], '2026-03'), []);
  assert.equal(detectAlerts([company(1)], [service('active')], [billed('credit', 1, '2026-03', { netCents: -2000 })], '2026-03').filter(a => a.type === 'NOT_BILLED').length, 0);
});

test('importes de mes desconocidos no se convierten a cero ni se declaran no facturados', () => {
  const result = detectAlerts([company(1)], [service('active')], [billed('unknown', 1, '2026-03', { netCents: null, quantity: null, priceCents: null })], '2026-03');
  assert.deepEqual(result, []);
});

test('unidades/precios explícitos cambian; nunca se inventa unidades=1', () => {
  const result = detectAlerts([company(1)], [], [billed('old'), billed('new', 1, '2026-03', { quantity: '3', priceCents: 1100, netCents: 3300 })], '2026-03');
  assert.deepEqual(result.map(a => a.type).sort(), ['PRICE', 'QUANTITY']);
  assert.match(result.find(a => a.type === 'QUANTITY')!.detail, /2 → 3/);
  assert.match(result.find(a => a.type === 'PRICE')!.detail, /1000 → 1100/);
  const missing = detectAlerts([company(1)], [], [billed('old', 1, '2026-02', { quantity: null }), billed('new', 1, '2026-03', { quantity: '8', priceCents: 1100 })], '2026-03');
  assert.deepEqual(missing.map(a => a.type), ['PRICE']);
  assert.match(missing[0].evidence.join(' '), /Detección parcial/);
});

test('agregación del mismo servicio/empresa/mes evita cambios por desdoblamiento de líneas', () => {
  const result = detectAlerts([company(1)], [], [billed('old', 1, '2026-02', { quantity: '3', netCents: 3000 }), billed('new1', 1, '2026-03', { quantity: '1', netCents: 1000 }), billed('new2', 1, '2026-03', { quantity: '2', netCents: 2000 })], '2026-03');
  assert.deepEqual(result, []);
});

test('cantidades decimales exactas y precio ponderado de líneas agregadas', () => {
  assert.deepEqual(detectAlerts([company(1)], [], [billed('old', 1, '2026-02', { quantity: '0.3' }), billed('new1', 1, '2026-03', { quantity: '0.1' }), billed('new2', 1, '2026-03', { quantity: '0.2' })], '2026-03'), []);
  const result = detectAlerts([company(1)], [], [billed('old', 1, '2026-02', { quantity: '4', priceCents: 1750 }), billed('new1', 1, '2026-03', { quantity: '1', priceCents: 1000 }), billed('new2', 1, '2026-03', { quantity: '3', priceCents: 2000 })], '2026-03');
  assert.deepEqual(result, []);
});

test('clave canónica exacta: minúsculas/espacios, pero no coincidencia parcial o por etiqueta', () => {
  const match = detectAlerts([company(1), company(2)], [], [billed('old', 1, '2026-02', { key: ' Google-Workspace ' }), billed('new', 2, '2026-03', { key: 'google-workspace' })], '2026-03');
  assert.equal(match[0].type, 'TRANSFER');
  const distinct = detectAlerts([company(1), company(2)], [], [billed('old'), billed('new', 2, '2026-03', { key: 'google-workspace-backup', label: 'Google Workspace' })], '2026-03');
  assert.deepEqual(distinct.map(a => a.type), ['NOT_BILLED']);
});

test('traslado parcial por reducción de unidades y destino nuevo se declara probable', () => {
  const result = detectAlerts([company(1), company(2)], [], [billed('old', 1, '2026-02', { quantity: '5', netCents: 5000 }), billed('reduced', 1, '2026-03', { quantity: '3', netCents: 3000 }), billed('new', 2, '2026-03', { quantity: '2', netCents: 2000 })], '2026-03');
  const transfer = result.find(a => a.type === 'TRANSFER')!;
  assert.match(transfer.title, /traslado parcial/);
  assert.match(transfer.evidence.join(' '), /no demuestra/);
});

test('duplicados exactos no doblan avisos; claves estables con distinto orden y etiqueta', () => {
  const companies = [company(1), company(2)];
  const contracts = [service('new', 2, { start: '2026-03-01' })];
  const bills = [billed('old')];
  const result = detectAlerts(companies, contracts, bills, '2026-03');
  assert.deepEqual(detectAlerts([...companies].reverse(), [...contracts, { ...contracts[0] }], [...bills, { ...bills[0] }], '2026-03'), result);
  assert.deepEqual(detectAlerts(companies, contracts.map(s => ({ ...s, label: 'Google (otro título)' })), bills, '2026-03').map(a => a.id), result.map(a => a.id));
  assert.equal(new Set(result.map(a => a.id)).size, result.length);
  assert.throws(() => detectAlerts(companies, [], [billed('same'), billed('same', 1, '2026-03')], '2026-03'), /Conflicto de línea facturada/);
});

test('meses fuera de comparación y claves vacías no producen coincidencias', () => {
  assert.deepEqual(detectAlerts([company(1)], [], [billed('historic', 1, '2025-01'), billed('future', 1, '2026-04')], '2026-03'), []);
  assert.deepEqual(detectAlerts([company(1)], [], [billed('blank', 1, '2026-02', { key: ' ' })], '2026-03'), []);
});

test('pureza: entradas intactas y núcleo sin red, configuración, persistencia ni integración externa', () => {
  const companies = [company(1)];
  const contracts = [service('one')];
  const bills = [billed('old')];
  const invoices = [invoice('one')];
  const margins = [margin()];
  const snapshot = JSON.stringify({ companies, contracts, bills, invoices, margins });
  summarize(companies, invoices, contracts, margins, '2026-03');
  detectAlerts(companies, contracts, bills, '2026-03');
  assert.equal(JSON.stringify({ companies, contracts, bills, invoices, margins }), snapshot);
  const source = readFileSync(new URL('../lib/m13/core.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /process\s*\.\s*env|dotenv|\bfetch\s*\(|https?:\/\/|\bprisma\b|\bfs\b|\bispId\b|contractClientId|\bsecret\b/i);
  assert.deepEqual([...source.matchAll(/^import .* from ['"]([^'"]+)['"]/gm)].map(m => m[1]), ['node:crypto', './types']);
});

test('claves de propuesta acotadas, deterministas y ligadas a las evidencias', () => {
  const companies = Array.from({ length: 50 }, (_, i) => company(100000000 + i, `Compañía de prueba ${i}`, { nif: 'B12345678', email: null }));
  const first = proposeGroups(companies, []);
  assert.equal(first.length, 1);
  assert.ok(first[0].key.length < 160);
  assert.deepEqual(proposeGroups([...companies].reverse(), []), first);
  const changed = proposeGroups(companies.map(c => ({ ...c, nif: 'B87654321' })), []);
  assert.notEqual(changed[0].key, first[0].key);
});
