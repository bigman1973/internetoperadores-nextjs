import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { buildM8MarginPanelReport, M8_MARGIN_PAGE_SIZE, type MarginPanelReportInput } from '../app/admin/rentabilidad/m8-margin-panel-report';
import { buildMarginAlerts, filterMarginAlerts, type MarginAlertCandidate, type MarginAlertFilters } from '../lib/rentabilidad/m8-margin-alerts';
import { buildSafeReport, ReportError, type ReportInput } from '../lib/m11/report-model';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';

const report = (extra: Row = {}): Report => ({ period: '2026-11', mode: 'real', products: [], monthly: [], clients: [], comparison: [],
  alerts: [], rules: [], externalCosts: [], runs: [], notices: [], snapshots: [], summary: { month: { pending: false } }, ...extra });
const candidate = (index = 0, extra: Partial<MarginAlertCandidate> = {}): MarginAlertCandidate => ({
  key: `PRIVATE-ID-${index}`, scope: 'servicio', period: '2026-11', clientCode: `C${index}`, clientName: `Cliente ${index}`,
  service: `Servicio ${index}`, contractCode: `K${index}`, income: 20, cost: 33, margin: -13, marginPct: -65,
  source: 'Informe mensual · contrato', partial: false, marginEligible: true, ...extra,
});
const input = (candidates: MarginAlertCandidate[] = [candidate()], filters: MarginAlertFilters = {}, page = 0): MarginPanelReportInput => ({
  report: report(), candidates, filters, page,
  visible: filterMarginAlerts(buildMarginAlerts(candidates), { ...filters, period: filters.period || '2026-11' }).slice(page * M8_MARGIN_PAGE_SIZE, (page + 1) * M8_MARGIN_PAGE_SIZE),
});
const freeze = <T,>(value: T): T => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const prepared = (value = buildM8MarginPanelReport(input())): ReportInput => {
  assert.ok(value);
  return { ...value, audience: 'internal', printedBy: 'Prueba sintética', generatedAt: '2026-12-25T08:00:00Z' };
};

test('M8 consumidor puro: serializable, interno explícito, sin cliente ni campos ocultos y sin mutar', () => {
  const value = input([candidate(), candidate(1, { scope: 'cliente', contractCode: null, service: null })]);
  value.report!.hiddenDetails = { sourceId: 'HIDDEN-SOURCE', credentials: 'HIDDEN-CREDENTIAL' };
  const before = JSON.stringify(value); freeze(value);
  const result = buildM8MarginPanelReport(value); assert.ok(result);
  assert.equal(JSON.stringify(value), before); assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  assert.equal(result.kind, 'client-profitability'); assert.equal(result.allowClientVersion, false);
  assert.ok(result.sections.every(section => section.sensitivity === 'internal'));
  assert.ok(result.tables.every(table => table.columns.every(column => column.sensitivity === 'internal')));
  assert.equal(result.tables.length, 1); assert.equal(result.tables[0].columns.length, 10);
  assert.deepEqual(result.tables[0].columns.map(column => column.label), ['Ámbito', 'Cliente', 'Servicio / contrato', 'Periodo', 'Ingreso', 'Coste', 'Margen €', 'Margen %', 'Tipo / fuente', 'Consulta']);
  assert.equal(result.tables[0].rows.length, 2); // distinct scopes, never aggregate
  assert.deepEqual(result.tables[0].rows.find(row => row.scope === 'Cliente'), {
    scope: 'Cliente', client: 'Cliente 1\nCódigo C1', service: 'Todos sus servicios', period: '2026-11',
    income: 20, cost: 33, margin: -13, marginPct: -65,
    typeSource: 'Margen negativo\nDatos del informe\nInforme mensual · contrato', consultation: 'Ver clientes',
  });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-ID|HIDDEN-SOURCE|HIDDEN-CREDENTIAL|sourceId|credentials|hiddenDetails/);
  assert.match(JSON.stringify(result.sections), /no se suman entre sí/);
  assert.match(JSON.stringify(result.sections), /sin reparación automática/);
  const safe = buildSafeReport(prepared(result), { canRead: true, canExport: true, canReadPayroll: false });
  assert.equal(safe.confidential, true); assert.equal(safe.tables[0].rows[0].margin, -13);
});

test('M8 consumidor: sólo página visible de 25 y filtros actuales, jamás las otras páginas', () => {
  const candidates = Array.from({ length: 27 }, (_, i) => candidate(i));
  const first = buildM8MarginPanelReport(input(candidates)); assert.ok(first);
  const second = buildM8MarginPanelReport(input(candidates, {}, 1)); assert.ok(second);
  const all = filterMarginAlerts(buildMarginAlerts(candidates));
  assert.equal(first.tables[0].rows.length, 25); assert.equal(second.tables[0].rows.length, 2);
  assert.deepEqual(first.tables[0].rows.map(row => row.client), all.slice(0, 25).map(row => `${row.clientName}\nCódigo ${row.clientCode}`));
  assert.deepEqual(second.tables[0].rows.map(row => row.client), all.slice(25).map(row => `${row.clientName}\nCódigo ${row.clientCode}`));
  const firstClients = new Set(first.tables[0].rows.map(row => row.client));
  assert.ok(second.tables[0].rows.every(row => !firstClients.has(row.client)));
  assert.match(second.filters.join(' · '), /Página: 2/); assert.match(second.filters.join(' · '), /sólo página visible · 2 filas/);
  const filters: MarginAlertFilters = { scope: 'servicio', type: 'MARGEN_NEGATIVO', client: 'C26', service: 'K26', period: '2026-11' };
  const filtered = buildM8MarginPanelReport(input(candidates, filters)); assert.ok(filtered);
  assert.equal(filtered.tables[0].rows.length, 1); assert.equal(filtered.tables[0].rows[0].client, 'Cliente 26\nCódigo C26');
  for (const label of ['Periodo: 2026-11', 'Modo: facturado', 'Ámbito: Servicios', 'Tipo: Margen negativo', 'Cliente: C26', 'Servicio / contrato: K26', 'Página: 1']) assert.ok(filtered.filters.includes(label) || filtered.filters.some(value => value.startsWith(label)), label);
  assert.notDeepEqual(first.filters, filtered.filters);
  const contracted = input(); contracted.report = report({ mode: 'contratado' });
  assert.ok(buildM8MarginPanelReport(contracted)?.filters.includes('Modo: contratado'));
  const excessive = input(candidates); excessive.visible = all;
  assert.equal(buildM8MarginPanelReport(excessive), null, 'never silently truncate an oversized visible table');
});

test('M8 consumidor: null, carga, error, pendiente, parcial y publicación atrasada no exportan', () => {
  const value = input(); assert.equal(buildM8MarginPanelReport({ ...value, report: null }), null);
  for (const change of [{ loading: true }, { error: 'Fallo sintético' }, { pending: true }, { partial: true }, { provisional: true },
    { status: 'ERROR' }, { state: 'PENDIENTE' }, { publicationStatus: { pending: true } }, { period: '' }, { mode: 'otro' }]) {
    assert.equal(buildM8MarginPanelReport({ ...value, report: report(change) }), null, JSON.stringify(change));
  }
  for (const month of [null, {}, { pending: null }, { pending: true }, { pending: false, provisional: true },
    { pending: false, incomePending: true }, { pending: false, costCoverageComplete: false }]) {
    assert.equal(buildM8MarginPanelReport({ ...value, report: report({ summary: { month } }) }), null, JSON.stringify(month));
  }
  assert.equal(buildM8MarginPanelReport({ ...value, report: report({ summary: null }) }), null);
});

test('M8 consumidor: cobertura publicada y mes abierto prevalecen aunque candidatos parezcan completos', () => {
  const value = input();
  for (const consolidated of [{ state: 'PENDIENTE' }, { state: 'ESTIMADO', billingPending: true }, { state: 'REAL', gaps: ['COST_PENDING:Cloud 101'] }]) {
    assert.equal(buildM8MarginPanelReport({ ...value, report: report({ summary: { month: { pending: false }, consolidated } }) }), null);
  }
  const complete = { month: '2026-11', total: { provisional: false, incomeCoverageComplete: true, costCoverageComplete: true, status: 'ESTIMADO' } };
  assert.ok(buildM8MarginPanelReport({ ...value, report: report({ businessBlocks: { selected: complete } }) }));
  for (const selected of [{ ...complete, periodState: { state: 'ABIERTO' } }, { ...complete, month: '2026-10' },
    { ...complete, total: { ...complete.total, provisional: true } }, { ...complete, total: { ...complete.total, incomeCoverageComplete: false } },
    { ...complete, total: { ...complete.total, costCoverageComplete: false } }, { ...complete, total: {} }]) {
    assert.equal(buildM8MarginPanelReport({ ...value, report: report({ businessBlocks: { selected } }) }), null, JSON.stringify(selected));
  }
  assert.ok(buildM8MarginPanelReport({ ...value, report: report({ businessBlocks: { months: [complete] } }) }));
});

test('M8 consumidor: cualquier unknown/partial/excluido bloquea, incluso no alertado o filtrado', () => {
  for (const change of [{ partial: true }, { marginEligible: false }, { income: null }, { cost: null }, { margin: null }, { marginPct: null },
    { income: Number.NaN }, { cost: Infinity }, { margin: -Infinity }, { marginPct: undefined }]) {
    const candidates = [candidate(), candidate(1, { income: 100, cost: 50, margin: 50, marginPct: 50, ...change })];
    const value = input(candidates, { client: 'C0' });
    assert.equal(value.visible.length, 1); const before = JSON.stringify(value);
    assert.equal(buildM8MarginPanelReport(value), null, JSON.stringify(change)); assert.equal(JSON.stringify(value), before);
  }
  const zero = input([candidate(0, { income: 0, cost: 0, margin: 0, marginPct: 0, validatedZeroCost: true })]);
  const result = buildM8MarginPanelReport(zero); assert.ok(result); assert.equal(result.tables[0].rows.length, 0);
  assert.equal(buildM8MarginPanelReport(input([candidate(0, { income: 0, marginPct: null })])), null, 'undefined percentage is not reconstructed');
});

test('M8 consumidor: candidates vacío no acredita cero; filtro vacío sobre conjunto conocido sí', () => {
  assert.equal(buildM8MarginPanelReport(input([])), null);
  const result = buildM8MarginPanelReport(input([candidate()], { client: 'Nadie coincide' })); assert.ok(result);
  assert.equal(result.tables[0].rows.length, 0); assert.match(result.filters.join(' · '), /0 filas/);
  assert.match(JSON.stringify(result.sections), /conjunto evaluable no está vacío/);
  assert.match(JSON.stringify(result.sections), /no acredita cobertura completa/);
});

test('M8 consumidor: estimación no parcial conserva cifras, rótulo y fuente sin declararse real', () => {
  const result = buildM8MarginPanelReport(input([candidate(0, { estimated: true, partial: false, source: 'Informe mensual · coste repartido proporcionalmente, no real' })]));
  assert.ok(result); const row = result.tables[0].rows[0];
  assert.deepEqual([row.income, row.cost, row.margin, row.marginPct], [20, 33, -13, -65]);
  assert.match(String(row.typeSource), /Estimado \/ no real/); assert.match(String(row.typeSource), /coste repartido proporcionalmente, no real/);
  assert.doesNotMatch(String(row.typeSource), /Datos del informe/);
  assert.equal(buildM8MarginPanelReport(input([candidate(0, { estimated: true, partial: true })])), null);
});

test('M8 consumidor + buildSafeReport: lectura/exportación vigentes y versión cliente denegada', () => {
  const value = prepared(), permissions = { canRead: true, canExport: true, canReadPayroll: false };
  assert.equal(buildSafeReport(value, permissions).tables[0].rows[0].margin, -13);
  const denied = (error: unknown, code: string) => error instanceof ReportError && error.code === code;
  permissions.canRead = false;
  assert.throws(() => buildSafeReport(value, permissions), error => denied(error, 'PERMISSION_DENIED'));
  permissions.canRead = true; permissions.canExport = false;
  assert.throws(() => buildSafeReport(value, permissions), error => denied(error, 'PERMISSION_DENIED'));
  permissions.canExport = true;
  assert.throws(() => buildSafeReport({ ...value, audience: 'client' }, permissions), error => denied(error, 'CLIENT_VERSION_DENIED'));
  assert.equal(buildSafeReport(value, permissions).confidential, true);
});

test('M8 consumidor frontera: sin consultas, autoridades memoizadas, runtime de motor nuevo ni doble acción', () => {
  const panel = fs.readFileSync('app/admin/rentabilidad/MarginAlertsPanel.tsx', 'utf8');
  const adapter = fs.readFileSync('app/admin/rentabilidad/m8-margin-panel-report.ts', 'utf8');
  const parent = fs.readFileSync('app/admin/rentabilidad/RentabilidadClient.tsx', 'utf8');
  assert.match(parent, /<MarginAlertsPanel\b[^>]*report=\{busy \|\| error \? null : report\}/,
    'carga/error del padre invalidan el informe anterior conservado antes de registrar el consumidor');
  for (const source of [panel, adapter]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|\b(POST|PUT|PATCH|DELETE)\b|\/api\/|localStorage|sessionStorage|process\.env|prisma|execute_sql|hasAreaAccess|hasSurfaceAccess|useRole|RoleContext/);
    assert.doesNotMatch(source, /TableExportActions/);
  }
  assert.equal((panel.match(/\busePanelReport\s*\(/g) ?? []).length, 1);
  assert.match(panel, /const panelReport = useMemo\(/); assert.match(panel, /visible = useMemo\(/);
  assert.ok(panel.indexOf('usePanelReport(panelReport)') < panel.indexOf('if (!report) return'));
  const compiled = ts.transpileModule(adapter, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const imports = [...compiled.matchAll(/require\("([^"]+)"\)/g)].map(match => match[1]);
  assert.deepEqual(imports, ['@/lib/rentabilidad/m8-margin-alerts'], 'only existing classification labels at runtime; M11 model and DTO types erased');
});
