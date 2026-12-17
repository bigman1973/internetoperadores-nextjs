import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyReconciliationOverlay, assignReconciliationLines, buildReconciliationResponse, manualGoogleLines, reconciliationInvoiceLines, reconciliationNativeSaleEvidence, reconciliationRuleKey, validateReconciliationMutation } from '../lib/rentabilidad/reconciliation';
import * as dto from '../lib/rentabilidad/reconciliation-types';
import type { ReconciliationContract, ReconciliationHistory, ReconciliationLine, ReconciliationOverlayInput, ReconciliationResponse, ReconciliationTarget } from '../lib/rentabilidad/reconciliation-types';
import { sourceHash } from '../lib/rentabilidad/types';

// All evidence is invented in memory. No client corpus, SQL, Prisma, HTTP or writes.
const month = '2026-11';
const contract = (contractCode: string, clientCode = `SYNTHETIC-${contractCode}`): ReconciliationContract => ({ contractCode, clientCode, clientName: `Cliente sintético ${contractCode}`, product: 'Red propia', provider: 'Red propia', tariff: 'SYNTHETIC', description: '', startDate: null, endDate: null, activeMonths: [month, '2026-12'], sales: [{ month, amountCents: '100000' }] });
const contracts = [contract('SYN-A'), contract('SYN-B')];
const event = (kind: ReconciliationHistory['kind'], key: string, payload: Record<string, unknown>, version = 1): ReconciliationHistory => ({ id: `synthetic-${kind}-${key}-${version}`, kind, key, payload, version, hash: sourceHash(payload), actorId: 7, createdAt: '2026-12-09T00:00:00Z', reason: 'Decisión sintética' });
function lines(amounts = ['712.07', '142.06', '809.45'], patch: Record<string, unknown> = {}): ReconciliationLine[] {
  return reconciliationInvoiceLines({ id: 'SYNTHETIC-PURCHASE', number: 'SYN/STRUCTURE', date: `${month}-05`, base: '1663.58', state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', sourceVersion: 'synthetic-v1', lineasDetalle: amounts.map((amount, i) => ({ description: `Línea sintética ${i}`, amount, reference: `SYN-REF-${i}` })), ...patch }, 'CLOUD_101');
}
function assignment(line: ReconciliationLine, target: ReconciliationTarget, patch: Record<string, unknown> = {}) {
  return event('assignment', line.key, { lineKey: line.key, sourceHash: line.sourceHash, sourceVersion: line.sourceVersion, amountCents: line.amountCents, month: line.month, target, ...patch });
}
const response = (rows: ReconciliationLine[], history: ReconciliationHistory[] = [], candidates = contracts) => buildReconciliationResponse({ provider: 'CLOUD_101', month }, rows, candidates, history, true);
function input(amountCents = '166358'): ReconciliationOverlayInput {
  return { pools: [{ key: 'SYN-POOL', provider: 'CLOUD_101', month, amountCents, proportional: [{ contractCode: 'SYN-OLD-A', amountCents: amountCents.startsWith('-') ? '-90000' : '90000' }, { contractCode: 'SYN-OLD-B', amountCents: amountCents.startsWith('-') ? '-76358' : '76358' }] }], assignments: [] };
}
function conserved(result: ReturnType<typeof applyReconciliationOverlay>) {
  assert.equal(BigInt(result.totalCents), result.contracts.reduce((s, c) => s + BigInt(c.costCents), BigInt(0)) + BigInt(result.structureCents));
  assert.equal(result.structureCents, result.pools.reduce((s, p) => s + BigInt(p.internalCents) + BigInt(p.noSaleCents) + BigInt(p.unallocatedCents), BigInt(0)).toString());
  assert(result.contracts.every(c => c.proportionalResidualCents === '0' && !c.pending));
}

test('estructura: presupuesto 166358, dos clientes 71207/14206 y resto 80945 sin reparto', () => {
  const value = input(); value.assignments = [{ poolKey: 'SYN-POOL', lineKey: 'SYN-L1', amountCents: '71207', target: { kind: 'contract', contractCode: 'SYN-A' }, state: 'REAL' }, { poolKey: 'SYN-POOL', lineKey: 'SYN-L2', amountCents: '14206', target: { kind: 'contract', contractCode: 'SYN-B' }, state: 'REAL' }];
  const before = JSON.stringify(value), result = applyReconciliationOverlay(value);
  assert.equal(result.contracts.find(c => c.contractCode === 'SYN-A')?.realCents, '71207');
  assert.equal(result.contracts.find(c => c.contractCode === 'SYN-B')?.costCents, '14206');
  for (const code of ['SYN-OLD-A', 'SYN-OLD-B']) assert.deepEqual(result.contracts.find(c => c.contractCode === code), { contractCode: code, realCents: '0', proportionalResidualCents: '0', costCents: '0', pending: false });
  assert.deepEqual(result.pools[0], { key: 'SYN-POOL', coveredCents: '85413', residualCents: '80945', internalCents: '0', noSaleCents: '0', unallocatedCents: '80945' });
  assert.equal(result.structureCents, '80945'); conserved(result); assert.equal(JSON.stringify(value), before);
});
test('estructura: overlay sin asignaciones conserva el 100% en estructura y retira pesos originales', () => {
  const result = applyReconciliationOverlay(input()); assert.equal(result.structureCents, '166358'); assert.equal(result.pools[0].unallocatedCents, '166358'); assert(result.contracts.every(c => c.costCents === '0')); conserved(result);
});
test('estructura: stale y fuentes pendientes no reducen el residuo', () => {
  const value = input(); value.assignments = [{ poolKey: 'SYN-POOL', lineKey: 'SYN-stale', amountCents: '71207', target: { kind: 'contract', contractCode: 'SYN-A' }, state: 'REAL', stale: true }, { poolKey: 'SYN-POOL', lineKey: 'SYN-pending', amountCents: '14206', target: { kind: 'internal' }, state: 'PENDIENTE' }];
  const result = applyReconciliationOverlay(value); assert.equal(result.structureCents, '166358'); assert.equal(result.pools[0].coveredCents, '0'); conserved(result);
});
test('estructura: internal y no_sale explícitos permanecen separados en pools y agregados en DTO', () => {
  const value = input(); value.assignments = [{ poolKey: 'SYN-POOL', lineKey: 'SYN-i', amountCents: '71207', target: { kind: 'internal' }, state: 'REAL' }, { poolKey: 'SYN-POOL', lineKey: 'SYN-n', amountCents: '14206', target: { kind: 'no_sale' }, state: 'REAL' }];
  const result = applyReconciliationOverlay(value); assert.equal(result.pools[0].internalCents, '71207'); assert.equal(result.pools[0].noSaleCents, '14206'); assert.equal(result.pools[0].residualCents, '80945'); assert.equal(result.structureCents, '166358'); conserved(result);
});
test('estructura: abonos conservan signos, cliente negativo y estructura negativa', () => {
  const value = input('-166358'); value.assignments = [{ poolKey: 'SYN-POOL', lineKey: 'SYN-credit', amountCents: '-71207', target: { kind: 'contract', contractCode: 'SYN-A' }, state: 'REAL' }, { poolKey: 'SYN-POOL', lineKey: 'SYN-credit-i', amountCents: '-14206', target: { kind: 'internal' }, state: 'REAL' }];
  const result = applyReconciliationOverlay(value); assert.equal(result.structureCents, '-95151'); assert.equal(result.pools[0].unallocatedCents, '-80945'); conserved(result);
  const rows = lines(['-712.07', '-142.06', '-809.45'], { base: '-1663.58' }), r = response(rows, [assignment(rows[0], { kind: 'contract', contractCode: 'SYN-A' }), assignment(rows[1], { kind: 'internal' })]);
  assert.equal(r.totals.assignedCents, '-71207'); assert.equal(r.totals.structureCents, '-95151'); assert.equal(r.totals.structurePendingCents, '-80945');
});
test('estructura: cero y cifras mayores que MAX_SAFE_INTEGER conservan céntimos exactos', () => {
  for (const amount of ['0', '9007199254740993123', '-9007199254740993123']) {
    const result = applyReconciliationOverlay({ pools: [{ key: 'SYN', provider: 'ACENS', month, amountCents: amount, proportional: [{ contractCode: 'SYN-OLD', amountCents: amount }] }], assignments: [] }); assert.equal(result.structureCents, amount); conserved(result);
  }
  const rows = lines(['0.00'], { base: '0.00' }), r = response(rows, [assignment(rows[0], { kind: 'contract', contractCode: 'SYN-A' })]); assert.equal(r.lines[0].allocationStatus, 'CLIENT_ASSIGNED'); assert.equal(r.totals.assignedCents, '0');
});
test('estructura: repetir overlay es determinista y no muta ni duplica', () => {
  const value = input(), first = applyReconciliationOverlay(value); assert.deepEqual(applyReconciliationOverlay(value), first); assert.deepEqual(applyReconciliationOverlay(JSON.parse(JSON.stringify(value))), first);
});
test('estructura: guardas de presupuesto, duplicados, pool, signo y native_sale siguen fuertes', () => {
  const value = input(), a = { poolKey: 'SYN-POOL', lineKey: 'SYN', amountCents: '71207', target: { kind: 'internal' as const }, state: 'REAL' as const };
  for (const assignments of [[a, a], [{ ...a, amountCents: '166359' }], [{ ...a, poolKey: 'missing' }], [{ ...a, amountCents: '-1' }], [{ ...a, target: { kind: 'native_sale' as const, saleId: 'SYN' } }]]) assert.throws(() => applyReconciliationOverlay({ ...value, assignments }));
  assert.throws(() => applyReconciliationOverlay({ ...value, pools: [...value.pools, ...value.pools] }), /DUPLICATE_POOL/);
  assert.throws(() => applyReconciliationOverlay({ ...value, pools: [{ ...value.pools[0], proportional: [...value.pools[0].proportional, ...value.pools[0].proportional] }] }), /DUPLICATE_TARGET/);
  assert.throws(() => applyReconciliationOverlay({ ...value, pools: [{ ...value.pools[0], proportional: [{ contractCode: 'SYN', amountCents: '166359' }] }] }), /POOL_BUDGET/);
});
test('estructura: response distingue clientes, estructura explícita y pendiente con conservación', () => {
  const rows = lines(), r = response(rows, [assignment(rows[0], { kind: 'contract', contractCode: 'SYN-A' }), assignment(rows[1], { kind: 'contract', contractCode: 'SYN-B' })]);
  assert.deepEqual(r.lines.map(l => l.allocationStatus), ['CLIENT_ASSIGNED', 'CLIENT_ASSIGNED', 'STRUCTURE_PENDING']);
  assert.deepEqual(r.totals, { observedCents: '166358', assignedCents: '85413', residualCents: '80945', structureCents: '80945', structurePendingCents: '80945', unknownLines: 0 });
  assert.equal(BigInt(r.totals.observedCents), BigInt(r.totals.assignedCents) + BigInt(r.totals.structureCents!));
});
test('estructura: response sin asignaciones es 100% estructura pendiente, sin costes ficticios', () => {
  const r = response(lines()); assert.equal(r.totals.assignedCents, '0'); assert.equal(r.totals.structureCents, '166358'); assert.equal(r.totals.structurePendingCents, '166358'); assert(r.lines.every(l => l.allocationStatus === 'STRUCTURE_PENDING')); assert(r.alerts.filter(a => a.type === 'COST_WITHOUT_SALE').every(a => /Estructura grupo LFGD/.test(a.message)));
});
test('estructura: internal/no_sale vigentes no cuentan como cliente ni alertan como venta perdida', () => {
  const rows = lines(), r = response(rows, [assignment(rows[0], { kind: 'internal' }), assignment(rows[1], { kind: 'no_sale' })]);
  assert.equal(r.totals.assignedCents, '0'); assert.equal(r.totals.structureCents, '166358'); assert.equal(r.totals.structurePendingCents, '80945'); assert.deepEqual(r.lines.map(l => l.allocationStatus), ['STRUCTURE_ASSIGNED', 'STRUCTURE_ASSIGNED', 'STRUCTURE_PENDING']); assert.equal(r.alerts.filter(a => a.type === 'COST_WITHOUT_SALE').length, 1);
});
test('estructura: fuente stale, contrato caducado y cliente vacío son estructura pendiente', () => {
  for (const variant of ['source', 'expired', 'identity'] as const) {
    const rows = lines(), candidates = variant === 'expired' ? contracts.map(c => ({ ...c, activeMonths: [] })) : variant === 'identity' ? [contract('SYN-A', '')] : contracts;
    const r = response(rows, [assignment(rows[0], { kind: 'contract', contractCode: 'SYN-A' }, variant === 'source' ? { sourceHash: '0'.repeat(64) } : {})], candidates);
    assert.equal(r.totals.assignedCents, '0'); assert.equal(r.totals.structurePendingCents, '166358'); assert.equal(r.lines[0].assignment?.stale, true);
  }
});
test('estructura: regla exacta repetida y cambio futuro mantienen vigencia y estructura', () => {
  const rows = lines(), signature = rows[0].signature!, key = reconciliationRuleKey(signature), rule = { key, signature, target: { kind: 'internal' }, effectiveFrom: month, effectiveTo: null, active: true };
  const history = [event('rule', key, rule), event('rule', key, { ...rule, effectiveFrom: '2026-12', active: false }, 2)], r = response(rows, history);
  assert.equal(r.lines[0].assignment?.origin, 'rule'); assert.equal(r.lines[0].allocationStatus, 'STRUCTURE_ASSIGNED'); assert.equal(r.totals.assignedCents, '0'); assert.equal(r.totals.structurePendingCents, '95151');
  const december = rows.map(l => ({ ...l, month: '2026-12', assignment: null })), next = buildReconciliationResponse({ provider: 'CLOUD_101', month: '2026-12' }, december, contracts, history, true); assert.equal(next.totals.structurePendingCents, '166358');
});
test('estructura: etiqueta internal/no_sale nunca promociona PENDIENTE o ESTIMADO a REAL', () => {
  for (const kind of ['internal', 'no_sale'] as const) for (const state of ['PENDIENTE', 'ESTIMADO'] as const) {
    const rows = lines().map(l => ({ ...l, state })), r = response(rows, [assignment(rows[0], { kind })]); assert.equal(r.lines[0].state, state); assert.equal(r.lines[0].allocationStatus, 'STRUCTURE_ASSIGNED');
    const signature = rows[0].signature!, key = reconciliationRuleKey(signature), rule = event('rule', key, { key, signature, target: { kind }, effectiveFrom: month, effectiveTo: null, active: true }); assert.equal(assignReconciliationLines(rows, [rule], contracts)[0].state, state);
  }
});
test('estructura: importe null sigue desconocido, no REAL, no asignable y no cero inventado', () => {
  const rows = lines(['bad'], { base: '10.00' }), r = response(rows, [assignment(rows[0], { kind: 'internal' })]);
  assert.equal(r.lines[0].amountCents, null); assert.equal(r.lines[0].state, 'PENDIENTE'); assert.equal(r.lines[0].allocationStatus, 'STRUCTURE_PENDING'); assert.equal(r.totals.unknownLines, 1); assert(r.alerts.filter(a => a.lineKey === rows[0].key).every(a => a.amountCents === null));
});
test('estructura: duplicado no aditivo no se suma ni incrementa unknownLines', () => {
  const rows = lines(), duplicate = { ...rows[0], key: 'SYN-nonadditive', amountCents: null, nonAdditive: true }, r = response([...rows, duplicate]); assert.equal(r.totals.observedCents, '166358'); assert.equal(r.totals.structureCents, '166358'); assert.equal(r.totals.unknownLines, 0);
});
test('estructura: carga manual Google conserva internal/no_sale y abonos en ledger separado', () => {
  const input = { provider: 'GOOGLE_WORKSPACE', requestId: '00000000-0000-4000-8000-000000000001', expectedVersion: 0, expectedHash: null, reason: 'Documento sintético', action: 'manual_google', invoiceNumber: 'SYN-G', invoiceDate: `${month}-01`, amount: '10.00', documentReference: 'SYN', lines: [{ description: 'Licencia sintética', amount: '12.00', reference: 'SYN-G-1', domain: null }, { description: 'Abono sintético', amount: '-2.00', reference: 'SYN-G-2', domain: null }], confirmed: true };
  const manual = event('manual_google', 'SYN-G', { input }), rows = manualGoogleLines(manual), r = buildReconciliationResponse({ provider: 'GOOGLE_WORKSPACE', month }, rows, [], [manual, assignment(rows[0], { kind: 'internal' }), assignment(rows[1], { kind: 'no_sale' })], true);
  assert.equal(r.totals.observedCents, '1000'); assert.equal(r.totals.assignedCents, '0'); assert.equal(r.totals.structureCents, '1000'); assert.equal(r.totals.structurePendingCents, '0'); assert(r.lines.every(l => l.invoice.table === 'manual_google'));
});
test('estructura: native_sale cliente válido cuenta, venta ausente o identidad cambiada queda pendiente', () => {
  const native = { id: 'SYN-NATIVE', number: 'SYN-Z', date: `${month}-05`, clientCode: 'SYN-CLIENT', clientName: 'Cliente sintético Zoom', base: '2000', state: 'COBRADA' }, sale = reconciliationNativeSaleEvidence(native), rows = lines().map(l => ({ ...l, provider: 'ZOOM' as const, sale })), h = assignment(rows[0], { kind: 'native_sale', saleId: sale.id }, { sale });
  const r = buildReconciliationResponse({ provider: 'ZOOM', month }, rows, [], [h], true, [native]); assert.equal(r.totals.assignedCents, '71207'); assert.equal(r.lines[0].allocationStatus, 'CLIENT_ASSIGNED');
  for (const current of [[], [{ ...native, clientCode: 'CHANGED' }]]) { const stale = buildReconciliationResponse({ provider: 'ZOOM', month }, rows, [], [h], true, current); assert.equal(stale.totals.assignedCents, '0'); assert.equal(stale.lines[0].allocationStatus, 'STRUCTURE_PENDING'); }
});
test('estructura: PR18 cliente válido en documento pendiente clasifica destino sin promover REAL', () => {
  const native = { id: 'SYN-PR18', number: 'SYN-Z-PR18', date: `${month}-05`, clientCode: 'SYN-CLIENT', clientName: 'Cliente sintético Zoom', base: '2000' }, sale = reconciliationNativeSaleEvidence(native), row = { ...lines()[0], provider: 'ZOOM' as const, state: 'PENDIENTE' as const, sale };
  row.assignment = { lineKey: row.key, sourceHash: row.sourceHash, sourceVersion: row.sourceVersion, amountCents: row.amountCents!, target: { kind: 'native_sale', saleId: sale.id }, origin: 'rule', ruleKey: 'PR18_ZOOM_POLICY', version: 0, hash: null };
  const r = buildReconciliationResponse({ provider: 'ZOOM', month }, [row], [], [], true, [native]); assert.equal(r.totals.assignedCents, '71207'); assert.equal(r.lines[0].allocationStatus, 'CLIENT_ASSIGNED'); assert.equal(r.lines[0].state, 'PENDIENTE');
});
test('estructura: schema protegido no admite amount/actor/campos estructura en POST', () => {
  const line = lines()[0], mutation = { provider: 'CLOUD_101', requestId: '00000000-0000-4000-8000-000000000001', expectedVersion: 0, expectedHash: null, reason: 'Decisión sintética', action: 'assign', month, lineKey: line.key, sourceHash: line.sourceHash, sourceVersion: line.sourceVersion, target: { kind: 'internal' } };
  assert.equal(validateReconciliationMutation(mutation).action, 'assign');
  for (const patch of [{ amountCents: '1' }, { actorId: 7 }, { structureCents: '1' }, { target: { kind: 'internal', clientCode: 'invented' } }, { target: { kind: 'newclient' } }]) assert.throws(() => validateReconciliationMutation({ ...mutation, ...patch }));
});

function renderUI(data: ReconciliationResponse[]): string {
  const file = path.resolve(__dirname, '../app/admin/rentabilidad/ReconciliationPanel.tsx'), module = { exports: {} as any };
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }); assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const react = { ...React, useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}], useRef: (v: any) => ({ current: v }), useMemo: (fn: () => any) => fn(), useEffect: () => {} };
  const component = ({ children }: any) => React.createElement('div', null, children);
  const invoiceFile = path.resolve(__dirname, '../app/admin/rentabilidad/InvoiceMissingPanel.tsx'), invoice = { exports: {} as any };
  const invoiceCompiled = ts.transpileModule(readFileSync(invoiceFile, 'utf8'), { fileName: invoiceFile, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  assert.equal(invoiceCompiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  vm.runInNewContext(invoiceCompiled.outputText, { module: invoice, exports: invoice.exports, fetch: () => assert.fail('Invoice HTTP forbidden'), require(name: string) {
    if (name === 'react') return React; if (name === 'react/jsx-runtime') return jsx;
    assert.fail(`Forbidden invoice UI dependency: ${name}`);
  } }, { filename: invoiceFile });
  vm.runInNewContext(compiled.outputText, { module, exports: module.exports, console, fetch: () => assert.fail('HTTP forbidden'), require(name: string) {
    if (name === 'react') return react; if (name === 'react/jsx-runtime') return jsx; if (name === '@/lib/rentabilidad/reconciliation-types') return dto; if (name === './reconciliation.css') return {};
    if (name === './InvoiceMissingPanel') return invoice.exports;
    // No publication metadata exists in this financial fixture. The exact
    // presentation sibling must be null, never a request-capable dependency.
    if (name === './DerivedPublicationNotice') return { __esModule: true, default: ({ publicationStatus }: { publicationStatus?: unknown }) => {
      assert.equal(publicationStatus, undefined, 'STRUCTURE_UI_NOTICE_REQUIRES_ABSENT_STATUS');
      return null;
    } };
    if (name === '@/components/io-ui/kit') return { IoShell: component, Panel: ({ title, help, children }: any) => React.createElement('section', null, title, help, children), Wrap: component, TopBar: component, monthLabel: (m: string) => m, Kpis: ({ items }: any) => React.createElement('div', null, items.map((item: any) => React.createElement('p', { key: item.label }, item.label, ': ', item.value, ' ', item.sub))) };
    assert.fail(`Forbidden UI dependency: ${name}`);
  } });
  return renderToStaticMarkup(module.exports.default({ canWrite: false, initialData: data }));
}
test('estructura: UI tres resúmenes, clasificación y ayuda sin uso interno/reparto ni null a cero', () => {
  const rows = lines(), r = response(rows, [assignment(rows[0], { kind: 'contract', contractCode: 'SYN-A' }), assignment(rows[1], { kind: 'internal' })]), before = JSON.stringify(r), html = renderUI([r]);
  for (const text of ['Asignado a clientes · año', 'Estructura grupo LFGD · año', 'Estructura · pendiente de asignar', '951,51 €', '809,45 €', 'Cliente · contrato SYN-A', 'Estructura grupo LFGD · pendiente de asignar', 'sin reparto a clientes ni productos', 'ni convierte una estimación en coste REAL']) assert(html.includes(text), text);
  assert.doesNotMatch(html, /Estado de publicación derivada|Actualizar publicación|pendiente de actualizar/);
  assert.doesNotMatch(html, /Uso interno|Residuo sin asignar/); assert.equal(JSON.stringify(r), before);
  const unknown = renderUI([response(lines(['bad'], { base: '10.00' }))]); assert.match(unknown, /1 líneas sin importe conocido/); assert.match(unknown, /class="reconciliation-money">Pendiente<\/td>/);
});
