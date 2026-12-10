import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as backendTypes from '../lib/rentabilidad/reconciliation-types';
import { splitReconciliationTarget } from '../lib/rentabilidad/reconciliation-destinations';
import { reconciliationDisplayClients, reconciliationDestinations } from '../app/admin/rentabilidad/ReconciliationDetails';
import type { Report, Row } from '../app/admin/rentabilidad/view-model';
import type { ReconciliationResponse } from '../lib/rentabilidad/reconciliation-types';

// Symbolic local React render and in-memory request doubles only. No sessions, SQL or real HTTP.
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const H = 'a'.repeat(64), H2 = 'b'.repeat(64), MONTH = '2026-11';
const contract = (code: string, client: string, extra: Row = {}) => ({ contractCode: code, clientCode: client, clientName: `Cliente ${client}`, provider: 'Datos101', product: 'Cloud 101', tariff: 'Tarifa simbólica', description: '', startDate: null, endDate: null, activeMonths: [MONTH], sales: [], ...extra });
function fixture(): ReconciliationResponse[] {
  const contracts = [contract('K-A', 'A'), contract('K-A2', 'A'), contract('K-B', 'B'), contract('K-C', 'C'), contract('K-OLD', 'D', { activeMonths: ['2026-10'] })];
  return backendTypes.PROVIDERS.map(provider => ({ schema: backendTypes.RECONCILIATION_SCHEMA, provider, month: null, year: '2026', months: [MONTH], contracts, rules: [], alerts: [], history: [], googleCoverage: [], notes: [], persistenceAvailable: true,
    totals: { observedCents: '1001', assignedCents: '0', residualCents: '1001', unknownLines: 0 },
    lines: [{ key: `${provider}-line`, provider, amountCents: '1001', month: MONTH, invoiceDate: '2026-11-01', invoice: { table: 'test_context', id: 'SYMBOLIC-CONTEXT', number: null, detailOrigin: 'manual', index: 0 }, description: 'Fuente declarada simbólica', reference: 'symbolic-ref', domain: null, state: 'REAL', nativeState: 'DECLARED_STAGING', reasons: [], sourceHash: H, sourceVersion: 'context-v1', assignable: true, signature: { provider, reference: 'symbolic-ref', domain: null }, assignment: null,
      testContext: { schema: 'PR25_PANEL_CONTEXT_V1', declaredBy: 'Víctor', authorizedAt: '2026-12-10T19:28:27+01:00', sourceLineKeys: ['symbolic-source'] } }],
  }));
}
function nodes(tree: any): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<any>(tree)) return [];
  if (typeof tree.type === 'function') return nodes((tree.type as any)(tree.props));
  return [tree, ...nodes(tree.props.children)];
}
function text(tree: any): string { return Array.isArray(tree) ? tree.map(text).join('') : React.isValidElement<any>(tree) ? text(tree.props.children) : tree == null ? '' : String(tree); }
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness(props: Row, options: { conflict?: boolean; missingMath?: boolean } = {}) {
  const states: any[] = [], refs: any[] = [], requests: any[] = [], cache = new Map<string, any>(); let index = 0, refIndex = 0;
  const react = { ...React, useState(initial: any) { const i = index++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; }, useRef(initial: any) { const i = refIndex++; return refs[i] ?? (refs[i] = { current: initial }); }, useMemo(fn: any) { return fn(); }, useEffect() {} };
  const math = options.missingMath ? { reconciliationSharedShares: undefined } : { reconciliationSharedShares: backendTypes.reconciliationSharedShares };
  function load(file: string): any {
    const absolute = path.resolve(root, file); if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any }; cache.set(absolute, module);
    const expose = absolute.endsWith('/RentabilidadClient.tsx') ? '\nexports.Clientes=Clientes;exports.ProductContracts=ProductContracts;' : '';
    const result = ts.transpileModule(fs.readFileSync(absolute, 'utf8') + expose, { fileName: absolute, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
    assert.equal(result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
    vm.runInNewContext(result.outputText, { module, exports: module.exports, crypto: webcrypto, TextEncoder, Uint8Array, URLSearchParams, AbortController, console, setTimeout, clearTimeout,
      fetch: async (url: string, init: any) => { requests.push({ url, init }); if (init.method === 'POST') return options.conflict ? { ok: false, status: 409 } : { ok: true, status: 200, json: async () => ({ ok: true, version: 2, hash: H2, requiresRecalculation: true }) }; return { ok: true, status: 200, json: async () => props.initialData.find((d: any) => url.includes(`provider=${d.provider}`)) }; },
      require(name: string) {
        if (name === 'react') return react;
        if (name === 'react/jsx-runtime') return jsx;
        if (name === '@/lib/rentabilidad/reconciliation-types') return { ...backendTypes, ...math };
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: '' };
        if (name === 'next/dynamic') return { __esModule: true, default: () => () => null };
        if (/prisma|next-auth|server-only/.test(name)) throw Error('SHARED_UI_FORBIDDEN_IMPORT');
        const candidate = name.startsWith('@/') ? path.join(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) { const target = [candidate, candidate + '.ts', candidate + '.tsx'].find(f => fs.existsSync(f) && fs.statSync(f).isFile()); assert.ok(target, name); return load(target); }
        return native(name);
      },
    }, { filename: absolute });
    return module.exports;
  }
  const ui = load('app/admin/rentabilidad/ReconciliationPanel.tsx');
  const render = () => { index = 0; refIndex = 0; return ui.default(props); };
  const labelled = (label: string) => { const n = nodes(render()).find(n => n.props['aria-label'] === label); assert.ok(n, label); return n; };
  return { ui, requests, load, render, html: () => renderToStaticMarkup(render()), labelled,
    click(label: string) { const n = nodes(render()).find(n => n.type === 'button' && text(n) === label); assert.ok(n, label); assert.notEqual(n.props.disabled, true, label); return n.props.onClick?.(); },
    clickLabel(label: string) { return labelled(label).props.onClick(); },
    change(label: string, value: string) { return labelled(label).props.onChange({ target: { value } }); },
    checked(label: string, checked: boolean) { return labelled(label).props.onChange({ target: { checked } }); },
    submit() { labelled('Decisión de conciliación').props.onSubmit({ preventDefault() {} }); },
  };
}
function open(h: ReturnType<typeof harness>) { h.clickLabel('Revisar línea CLOUD_101-line'); h.change('Destino de asignación', 'shared'); h.change('Motivo de decisión', 'Revisión simbólica con motivo'); }
function recipient(h: ReturnType<typeof harness>, client: string, principal: string, index: number) { h.click('Añadir destinatario'); h.change(`Cliente destinatario ${index}`, client); h.change(`Principal destinatario ${index}`, principal); }
function body(h: ReturnType<typeof harness>) { const post = h.requests.find(r => r.init.method === 'POST'); assert.ok(post); return JSON.parse(post.init.body); }

test('shared UI preview delegates exact cents to backend; deterministic credits and no IEEE-754', () => {
  const h = harness({ canWrite: true, initialData: fixture() });
  const recipients = ['F', 'E', 'D', 'C', 'B', 'A'].map(code => ({ clientCodes: [code], contractCode: `K-${code}`, provenanceContractCodes: [] }));
  const shares = h.ui.sharedPreview('1001', { kind: 'shared', recipients });
  assert.equal(shares.reduce((s: bigint, r: any) => s + BigInt(r.amountCents), BigInt(0)), BigInt(1001));
  assert.deepEqual(shares.map((r: any) => r.amountCents), ['167', '167', '167', '167', '167', '166']);
  const reverse = h.ui.sharedPreview('-1001', { kind: 'shared', recipients: [...recipients].reverse() });
  assert.deepEqual(reverse.map((r: any) => r.amountCents), ['-167', '-167', '-167', '-167', '-167', '-166']);
  assert.equal(h.ui.sharedPreview(null, { kind: 'shared', recipients }), null);
  assert.equal(h.ui.sharedPreview('900719925474099101', { kind: 'shared', recipients: recipients.slice(0, 1) })[0].amountCents, '900719925474099101');
});
test('shared UI one client gets full cost, principal edit retains other contracts as provenance, no amount POST', async () => {
  const data = fixture(), before = JSON.stringify(data), h = harness({ canWrite: true, initialData: data }); open(h); recipient(h, 'A', 'K-A', 1);
  assert.match(h.html(), /10,01 €/); h.change('Principal destinatario 1', 'K-A2'); h.submit(); await tick();
  const p = body(h); assert.deepEqual(p.target, { kind: 'shared', recipients: [{ clientCodes: ['A'], contractCode: 'K-A2', provenanceContractCodes: ['K-A'] }] });
  assert.equal(p.sourceHash, H); assert.equal(p.sourceVersion, 'context-v1'); assert.equal(p.expectedHash, null); assert.equal(p.expectedVersion, 0);
  for (const key of ['amount', 'amountCents', 'shares', 'actorId', 'createdAt']) assert.equal(key in p, false);
  assert.equal(backendTypes.reconciliationMutationSchema.safeParse(p).success, true); assert.equal(JSON.stringify(data), before);
  assert.equal(h.requests[0].init.credentials, 'same-origin'); assert.equal(h.requests[0].init.cache, 'no-store');
});
test('shared UI exact group membership means one quota; same client cannot double weight', () => {
  const h = harness({ canWrite: true, initialData: fixture() }); open(h); h.click('Añadir destinatario'); h.change('Tipo destinatario 1', 'group'); h.change('Clave grupo 1', 'symbolic-group'); h.change('Nombre grupo 1', 'Grupo simbólico'); h.checked('Miembro A destinatario 1', true); h.checked('Miembro B destinatario 1', true); h.change('Principal destinatario 1', 'K-A'); recipient(h, 'C', 'K-C', 2);
  const html = h.html(); assert.match(html, /5,01 €/); assert.match(html, /5,00 €/); assert.match(html, /Grupo simbólico/); assert.match(html, /membresía explícita|selección explícita/);
  h.change('Cliente destinatario 2', 'A'); h.change('Principal destinatario 2', 'K-A'); h.submit(); assert.equal(h.requests.length, 0); assert.match(h.html(), /dos cuotas/);
});
test('shared UI known active contracts only, unresolved membership and no source never POST', () => {
  const data = fixture(), h = harness({ canWrite: true, initialData: data }); open(h); h.click('Añadir destinatario');
  assert.doesNotMatch(renderToStaticMarkup(h.labelled('Cliente destinatario 1')), /Cliente D/);
  h.change('Cliente destinatario 1', 'A'); h.change('Principal destinatario 1', 'K-OLD'); h.submit(); assert.equal(h.requests.length, 0); assert.match(h.html(), /principal vigente/);
  const unknown = fixture(); unknown[1].lines[0].assignable = false; unknown[1].lines[0].amountCents = null;
  const blocked = harness({ canWrite: true, initialData: unknown }); open(blocked); recipient(blocked, 'A', 'K-A', 1); blocked.submit(); assert.equal(blocked.requests.length, 0); assert.match(blocked.html(), /Preview pendiente/);
});
test('shared UI role and persistence guards retained even direct submit; conflict no retry', async () => {
  for (const canWrite of [false, true]) { const data = fixture(); if (canWrite) data[0].persistenceAvailable = false; const h = harness({ canWrite, initialData: data }); open(h); recipient(h, 'A', 'K-A', 1); h.submit(); assert.equal(h.requests.length, 0); }
  const h = harness({ canWrite: true, initialData: fixture() }, { conflict: true }); open(h); recipient(h, 'A', 'K-A', 1); h.submit(); await tick(); assert.equal(h.requests.length, 1); assert.match(h.html(), /Conflicto de versión/);
});
test('shared UI shares/rules preserve manual heads and reason; no private history payload', async () => {
  const data = fixture(), line = data[1].lines[0], target = { kind: 'shared' as const, recipients: [{ clientCodes: ['A'], contractCode: 'K-A', provenanceContractCodes: ['K-A2'] }] };
  line.assignment = { target, sourceHash: H, sourceVersion: line.sourceVersion, lineKey: line.key, amountCents: '1001', origin: 'manual', version: 4, hash: H2 };
  const h = harness({ canWrite: true, initialData: data }); open(h); assert.equal(h.labelled('Principal destinatario 1').props.value, 'K-A'); h.submit(); await tick(); assert.equal(body(h).expectedVersion, 4); assert.equal(body(h).expectedHash, H2);
  const rule = harness({ canWrite: true, initialData: fixture() }); open(rule); recipient(rule, 'B', 'K-B', 1); await rule.click('Guardar regla de repetición'); await tick(); assert.equal(body(rule).action, 'rule'); assert.equal(body(rule).target.kind, 'shared'); assert.equal(body(rule).effectiveFrom, '2026-12');
});
test('shared UI test_context visibly declared, not native invoice; missing browser math never fabricates preview', () => {
  const h = harness({ canWrite: false, initialData: fixture() }); assert.match(h.html(), /Datos declarados por Víctor \/ ensayo STAGING/); assert.match(h.html(), /no acredita factura documental/);
  const noMath = harness({ canWrite: true, initialData: fixture() }, { missingMath: true }); open(noMath); recipient(noMath, 'A', 'K-A', 1); assert.match(noMath.html(), /Preview pendiente/); assert.equal(noMath.requests.length, 0);
});
function groupReport(): Report {
  const k = (code: string, client: string, income: number, cost: number): Row => ({ contractCode: code, clientCode: client, product: 'Acens', income, rawIncome: income, cost, rawCost: cost, estimatedCost: 0 });
  return { period: MONTH, mode: 'real', clients: [{ clientCode: 'A', clientName: 'Miembro A', contracts: [k('K-A', 'A', 100, 12)] }, { clientCode: 'B', clientName: 'Miembro B', contracts: [k('K-B', 'B', 200, 0)] }, { clientCode: 'C', clientName: 'Cliente C', contracts: [k('K-C', 'C', 50, 4)] }], products: [], monthly: [], comparison: [], alerts: [], rules: [], externalCosts: [], runs: [], snapshots: [], notices: [], reconciliationLogicalDestinations: [{ logicalKey: 'group:symbolic', groupKey: 'symbolic', groupName: 'Grupo simbólico', clientCodes: ['A', 'B'], contractCode: 'K-A', provenanceContractCodes: ['K-B'], amountCents: '1200', lineKeys: ['S'], nonAdditive: true }] };
}
test('shared UI logical group replaces members only in display, total and identities unchanged, no fuzzy merge', () => {
  const r = groupReport(), before = JSON.stringify(r), rows = reconciliationDisplayClients(r, r.clients, 'real');
  assert.equal(rows.length, 2); const group = rows.find(c => c.reconciliationLogicalGroup); assert.ok(group); assert.equal(group.income, 300); assert.equal(group.cost, 12); assert.equal(group.contracts.length, 2); assert.equal(group.reconciliationMembers.length, 2); assert.equal(JSON.stringify(r), before);
  assert.equal(reconciliationDisplayClients(r, r.clients, 'contratado'), r.clients);
  const noMetadata = { ...r, reconciliationLogicalDestinations: undefined }; assert.equal(reconciliationDisplayClients(noMetadata, r.clients, 'real'), r.clients);
  const conflicts = { ...r, reconciliationLogicalDestinations: [...r.reconciliationLogicalDestinations, { ...r.reconciliationLogicalDestinations[0], clientCodes: ['A', 'C'] }] }; assert.equal(reconciliationDisplayClients(conflicts, r.clients, 'real').length, 3);
});
test('shared UI principal/provenance cost metadata supports shares backend and exact strings', () => {
  const row = { shares: [{ logicalKey: 'group:s', clientCodes: ['A', 'B'], contractCode: 'K-A', provenanceContractCodes: ['K-B'], amountCents: '1001', residualCents: '1', groupKey: 's', groupName: 'Grupo simbólico' }] };
  assert.equal(reconciliationDestinations(row)[0].recipientKey, 'group:s'); assert.equal(reconciliationDestinations(row)[0].adjustmentCents, '1');
  const h = harness({ canWrite: false, initialData: fixture() }); const note = h.load('app/admin/rentabilidad/ReconciliationDetails.tsx').ReconciliationSourceNote;
  const principal = renderToStaticMarkup(React.createElement(note, { row, contractCode: 'K-A' })); assert.match(principal, /coste asignado 10,01 €/); assert.match(principal, /Ajuste de céntimo: 0,01 €/);
  const provenance = renderToStaticMarkup(React.createElement(note, { row, contractCode: 'K-B' })); assert.match(provenance, /sólo procedencia aquí/); assert.match(provenance, /no sumar de nuevo/); assert.doesNotMatch(provenance, /coste asignado 10,01 €/);
});
test('shared UI Por cliente/Por producto render one grouped economic row with members visible', () => {
  const r = groupReport(), h = harness({ canWrite: false, initialData: fixture() }), ui = h.load('app/admin/rentabilidad/RentabilidadClient.tsx');
  const html = renderToStaticMarkup(React.createElement(ui.Clientes, { report: r, mode: 'real', preset: { n: 0 }, abrir() {} }));
  assert.match(html, /Grupo simbólico/); assert.match(html, /Miembro A \(A\)/); assert.match(html, /Miembro B \(B\)/); assert.equal((html.match(/aria-label="Ver contratos de Grupo simbólico/g) ?? []).length, 1); assert.doesNotMatch(html, /aria-label="Ver contratos de Miembro [AB]/);
  const product = renderToStaticMarkup(React.createElement(ui.ProductContracts, { report: r, product: { product: 'Acens', sources: [] }, mode: 'real' }));
  assert.match(product, /Grupo simbólico/); assert.equal((product.match(/aria-label="Ver contratos de Grupo simbólico/g) ?? []).length, 1); assert.doesNotMatch(product, /aria-label="Ver contratos de Miembro [AB]/);
});

test('shared UI common pool preview uses one combined budget, never separately rounded source lines', () => {
  const data = fixture(); Object.assign(data[1].lines[0], { sharedPool: { key: 'symbolic-common-pool', amountCents: '1003', lineKeys: ['source-a', 'source-b'] } });
  const h = harness({ canWrite: true, initialData: data }); open(h); recipient(h, 'A', 'K-A', 1); recipient(h, 'B', 'K-B', 2);
  const html = h.html(); assert.match(html, /Pool común symbolic-common-pool/); assert.match(html, /10,03 €/); assert.match(html, /5,02 €/); assert.match(html, /5,01 €/); assert.match(html, /no redondear cada línea por separado/); assert.equal(h.requests.length, 0);
});
test('shared UI native desglose offline keeps exact cents, declared source and principal/provenance visible', () => {
  const h = harness({ canWrite: false, initialData: fixture() }), component = h.load('app/admin/rentabilidad/Desglose.tsx').default;
  const metadata = { logicalKey: 'group:symbolic', groupKey: 'symbolic', groupName: 'Grupo simbólico', clientCodes: ['A', 'B'], contractCode: 'K-A', provenanceContractCodes: ['K-B'], amountCents: '1001', residualCents: '1' };
  const initialData = { month: MONTH, cifraTabla: 10.01, sumaDetalle: 10.01, diferencia: 0, cuadra: true, filas: [{ proveedor: 'Proveedor simbólico', concepto: 'Fuente declarada', contrato: 'K-A', importe: 10.01, amountCents: '1001', estado: 'REAL', origen: 'declarado Víctor / ensayo STAGING', shares: [metadata], testContext: fixture()[1].lines[0].testContext }], notas: [], cobertura: {}, snapshot: { id: 'SYMBOLIC-SNAPSHOT', version: 1, kind: 'PROYECCION' } };
  const html = renderToStaticMarkup(React.createElement(component, { month: MONTH, sel: { tipo: 'cliente', clave: 'A', nombre: 'Cliente A', vista: 'coste' }, initialData, onClose() {} }));
  assert.match(html, /10,01 €/); assert.match(html, /Principal:/); assert.match(html, /Procedencia: K-B/); assert.match(html, /declarado Víctor/); assert.match(html, /no acredita factura documental/); assert.equal(h.requests.length, 0);
});

test('shared UI billed income note displays normalized quantity/formula/invoice/line without deriving amounts', () => {
  const h = harness({ canWrite: false, initialData: fixture() }), note = h.load('app/admin/rentabilidad/BilledIncomeNote.tsx').default;
  const row = { cost: null, pendingCost: true, billedIncome: { quantity: '3', originalIncomeCents: '250', netCents: '725', deltaCents: '475', sourceHash: H, lines: [{ normalized: { invoiceId: 'SYNTHETIC-I', lineId: 'SYNTHETIC-L', quantity: '3', unitPrice: '2.50', discountKind: 'AMOUNT', discountAmount: '0.25' }, status: 'KNOWN', netCents: '725' }] } };
  const before = JSON.stringify(row), html = renderToStaticMarkup(React.createElement(note, { row }));
  assert.match(html, /cantidad × precio − descuento/); assert.match(html, /Cantidad total: 3/); assert.match(html, /Factura SYNTHETIC-I · línea SYNTHETIC-L/); assert.match(html, /7,25 €/); assert.match(html, /4,75 €/); assert.match(html, /costes pendientes siguen pendientes/); assert.equal(JSON.stringify(row), before); assert.equal(h.requests.length, 0);
});

test('shared UI group membership requires a current candidate, not an invented provenance per member',()=>{
  const h=harness({canWrite:true,initialData:fixture()});
  assert.equal(h.ui.sharedRecipientsError([{clientCodes:['A','B'],contractCode:'K-A',provenanceContractCodes:[],groupKey:'g',groupName:'Synthetic group'}],fixture().flatMap(d=>d.contracts),MONTH),'');
  assert.notEqual(h.ui.sharedRecipientsError([{clientCodes:['A','UNKNOWN'],contractCode:'K-A',provenanceContractCodes:[],groupKey:'g',groupName:'Synthetic group'}],fixture().flatMap(d=>d.contracts),MONTH),'');
});
test('shared UI server groups replace members but cannot overwrite current billed contract metrics',()=>{
  const r=groupReport();delete r.reconciliationLogicalDestinations;
  r.controls={grouping:{groups:[{key:'symbolic',name:'Grupo simbólico',clientCodes:['A','B'],income:10,cost:1,estimatedCost:9,margin:0}]}};
  const rows=reconciliationDisplayClients(r,r.clients,'real'),g=rows.find(c=>c.reconciliationLogicalGroup);
  assert.equal(rows.length,2);assert.equal(g.income,300);assert.equal(g.cost,12);assert.equal(g.estimatedCost,0);
});
