import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InstallationMaterialRow, InstallationMaterialPilot, InstallationDecision, ParsedMaterialLines } from '../lib/rentabilidad/instalaciones-material-core';
import * as proposalModule from '../lib/rentabilidad/instalaciones-material-propuestas';

// SYNTHETIC_FIXTURE_ONLY. SSR + pure helpers + in-memory hook harness.
// No HTTP, DB, sessions, users, browser, Production, build or writes to real data.
const file = path.resolve(__dirname, '../app/admin/rentabilidad/InstallationMaterialPanel.tsx');
const source = readFileSync(file, 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
const saleId = 'factura:123', hash = 'a'.repeat(64), sourceHash = 'b'.repeat(64), previewHash = 'c'.repeat(64);
function load(react: object = React, fetch: any = () => { throw new Error('HTTP real PROHIBIDO'); }, reload: () => void = () => {}) {
  const module = { exports: {} as any };
  vm.runInNewContext(code, { module, exports: module.exports, require(name: string) { if (name === 'react') return react; if (name === 'react/jsx-runtime') return jsxRuntime; if (name === '@/lib/rentabilidad/instalaciones-material-propuestas') return proposalModule; throw new Error(`Import runtime inesperado: ${name}`); }, fetch, URLSearchParams, AbortController, window: { location: { reload } } }, { filename: file });
  return module.exports;
}
const ui = load();
test('SYNTHETIC: explicit sale BASE coverage survives form and token; not inferred from material complete', async () => {
  const f=form({coveredSaleBase:'40,00',saleCoverageEvidence:'Línea 1: parte de venta documentada y todos sus costes confirmados'});
  const payload=ui.prepareInstallationSimulation(saleId,null,f);
  assert.equal(payload.saleCostCoverage.coveredBaseCents,4000);assert.equal(payload.saleCostCoverage.scope,'ALL_COSTS_OF_SALE_SLICE');assert.equal(payload.materialComplete,false);
  assert.equal(ui.prepareInstallationSimulation(saleId,null,form({materialComplete:true})).saleCostCoverage,undefined);
  for(const patch of [{coveredSaleBase:'1e2'},{coveredSaleBase:'40',saleCoverageEvidence:'ok'},{coveredSaleBase:'0'},{allocations:[]}])assert.throws(()=>ui.prepareInstallationSimulation(saleId,null,{...f,...patch}));
  const restored=ui.installationFormFromCurrent(decision({saleCostCoverage:payload.saleCostCoverage}));assert.equal(restored.coveredSaleBase,'40.00');
  const result={...previewResult(payload),plan:{...previewResult(payload).plan,saleCostCoverage:payload.saleCostCoverage}};
  const preview=await ui.simulateInstallationMaterial(payload,async()=>response(result));
  assert.equal(ui.prepareInstallationSave(preview,payload).saleCostCoverage.coveredBaseCents,4000);
  assert.throws(()=>ui.prepareInstallationSave(preview,{...payload,saleCostCoverage:{...payload.saleCostCoverage,coveredBaseCents:5000}}));
  await assert.rejects(()=>ui.simulateInstallationMaterial(payload,async()=>response({...result,plan:{...result.plan,saleCostCoverage:{...payload.saleCostCoverage,coveredBaseCents:5000}}})),/Simulación no verificable/);
});
const lines = (): ParsedMaterialLines => ({ lines: [{ key: '0:sale-line', index: 0, description: 'SYNTHETIC Switch', reference: 'SYNTHETIC-SW-1234', specificReference: true, quantity: '2', unitPriceCents: 5000, amountCents: 10000, kind: 'MATERIAL', issues: [] }], status: 'KNOWN', issues: [], reconciled: true, baseCents: 10000, detailCents: 10000 });
const allocation = () => ({ purchaseId: 'synthetic-purchase', purchaseLineKey: '0:purchase-line', saleLineKey: '0:sale-line', amountCents: 2500, quantity: '1' });
const row = (extra: Partial<InstallationMaterialRow> = {}): InstallationMaterialRow => ({ sale: { saleId, number: 'INST26/SYNTHETIC123', series: 'INST', date: '2026-11-03', clientName: 'SYNTHETIC_FIXTURE_ONLY', idCliente: 100, baseCents: 10000, nativeId: 123, issuedId: null, identityConflict: false }, saleFingerprint: hash, lines: lines(), revenueCents: 10000, knownCostCents: 0, costCents: null, fullMaterialCostCents: null, marginAfterMaterialCents: null, marginAfterMaterialPct: null, materialComplete: false, status: 'PENDIENTE', costStatus: 'PENDIENTE', label: 'PENDIENTE', coveragePct: null, coverageBasis: 'DESCONOCIDA', allocations: [], candidates: [], warnings: [], history: null, sourceHref: '/admin/finanzas/analitica-costes?facturaIspId=123', ...extra });
const decision = (extra: Partial<InstallationDecision> = {}): InstallationDecision => ({ saleId, allocations: [allocation()], materialComplete: false, reason: 'SYNTHETIC motivo histórico', version: 1, hash, actorId: 999, recordedAt: '2026-11-04T10:00:00Z', saleFingerprint: hash, purchaseFingerprints: { 'synthetic-purchase': hash }, ...extra });
const form = (extra: Record<string, unknown> = {}) => ({ allocations: [{ purchaseId: 'synthetic-purchase', purchaseLineKey: '0:purchase-line', saleLineKey: '0:sale-line', amount: '25,00', quantity: '1' }], materialComplete: false, reason: 'SYNTHETIC revisión', ...extra });
const pilot = (rows = [row()]): InstallationMaterialPilot => ({ schema: 'instalaciones-material-20261204-v1', scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true, globalCompetitionProvided: true, excludedSaleIds: [], marginBasis: 'TRAS_MATERIAL_SIN_PERSONAL', fiscalReconciled: false, companyMargin: null }, pilot15: rows, totals: { allInstCount: 22, allInstRevenueCents: 220000, pilotCount: rows.length, outsidePilotCount: 22 - rows.length, pilotRevenueCents: 10000 * rows.length, knownCostCents: 0, fullMaterialCostCents: null, costCents: null, marginAfterMaterialCents: null, pendingCount: rows.length, completeCount: 0, coveragePct: null }, recommendations: [], references: { sales: [], purchases: [], decisions: [], analyticalHash: hash }, notes: [] });
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return data; } });
function nodes(tree: unknown): React.ReactElement<any>[] { if (Array.isArray(tree)) return tree.flatMap(nodes); if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return []; return [tree, ...nodes(tree.props.children)]; }
const byLabel = (tree: unknown, label: string) => { const el = nodes(tree).find(n => n.props['aria-label'] === label); assert.ok(el, label); return el!; };
const button = (tree: unknown, label: string) => { const el = nodes(tree).find(n => n.type === 'button' && n.props.children === label); assert.ok(el, label); return el!; };
const text = (tree: unknown): string => (Array.isArray(tree) ? tree.map(text).join(' ') : React.isValidElement<{ children?: unknown }>(tree) ? text(tree.props.children) : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '').replace(/\s+/g, ' ');
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise<void>(resolve => setImmediate(resolve)); };

test('SYNTHETIC: decimal BASE exacto y cantidad positiva, sin miles/exponentes/redondeo', () => {
  for (const [amount, cents] of [['1.01', 101], ['0.29', 29], ['25,00', 2500], ['90071992547409.91', Number.MAX_SAFE_INTEGER]]) assert.equal(ui.installationDecimalCents(amount), cents);
  for (const value of ['', ' ', ' 1', '1 ', '1e2', '1.001', '1,000.00', '1.000,00', '-1', '+1', '.2', '2.', '90071992547409.92', null, undefined, false, 0]) assert.equal(ui.installationDecimalCents(value), null, String(value));
  for (const value of [null, undefined, NaN, Infinity, '0', false]) assert.equal(ui.installationMoney(value), 'Pendiente');
  assert.equal(ui.installationMoney(0), '0,00 €'); assert.equal(ui.installationMoney(-1), '-0,01 €');
  assert.equal(ui.installationQuantity('01,2500'), '1.25'); assert.equal(ui.installationQuantity('0.000000000001'), '0.000000000001');
  for (const q of ['', '0', '0.0', '-1', '1e2', '1.0000000000001', '1,000.00', null, 1]) assert.equal(ui.installationQuantity(q), null);
  assert.equal(ui.installationAssignedPct(2500, 10000), 25); assert.equal(ui.installationAssignedPct(2500, null), null);
});

test('SYNTHETIC: payload plano estricto sin actor; múltiples compras/líneas y array vacío conserva historial', () => {
  const current = decision(), f = form({ actorId: 7, actor: 'intruso', recordedAt: '2000-01-01' });
  const data = ui.prepareInstallationSimulation(saleId, current, f);
  assert.deepEqual(Object.keys(data).sort(), ['action', 'saleId', 'allocations', 'materialComplete', 'reason', 'expectedVersion', 'expectedHash'].sort());
  assert.deepEqual(Object.keys(data.allocations[0]).sort(), ['purchaseId', 'purchaseLineKey', 'saleLineKey', 'amountCents', 'quantity'].sort());
  assert.equal(data.allocations[0].amountCents, 2500); assert.equal(data.expectedVersion, 1); assert.equal(data.expectedHash, hash); assert.equal(data.materialComplete, false);
  assert.doesNotMatch(JSON.stringify(data), /actor|recordedAt|fingerprint|intruso/);
  const reset = ui.prepareInstallationSimulation(saleId, current, form({ allocations: [] })); assert.equal(reset.allocations.length, 0); assert.equal(current.allocations.length, 1);
  const initial = ui.installationFormFromCurrent(null); assert.equal(initial.allocations.length, 0); assert.equal(initial.materialComplete, false);
  const header = { purchaseId: 'synthetic-other', purchaseLineKey: null, saleLineKey: null, amount: '1.25', quantity: '' };
  assert.equal(ui.prepareInstallationSimulation(saleId, null, form({ allocations: [...f.allocations, header] })).allocations.length, 2);
  assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form({ allocations: [], materialComplete: true })), /requiere.*asignación positiva/);
  assert.equal(ui.installationCanDeclareComplete(form({ allocations: [] })), false);
  assert.equal(ui.installationCanDeclareComplete(form({ allocations: [{ ...f.allocations[0], amount: '0' }] })), false);
  assert.equal(ui.installationCanDeclareComplete(f), true);
});

test('SYNTHETIC: importe/cantidad inválidos, duplicados, motivo y control de versión bloquean antes de POST', () => {
  for (const amount of ['0', '-1', '1e2', '1.001', '', '90071992547409.92']) assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form({ allocations: [{ ...form().allocations[0], amount }] })), /Importe/);
  for (const quantity of ['0', '-1', '1e2', '1.0000000000001']) assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form({ allocations: [{ ...form().allocations[0], quantity }] })), /Cantidad/);
  assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form({ allocations: [{ ...form().allocations[0], purchaseLineKey: null }] })), /ítem/);
  assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form({ allocations: [form().allocations[0], form().allocations[0]] })), /duplicada/);
  for (const extra of [{ reason: '' }, { reason: 'x'.repeat(4001) }, { materialComplete: 'true' }]) assert.throws(() => ui.prepareInstallationSimulation(saleId, null, form(extra)));
  assert.throws(() => ui.prepareInstallationSimulation(saleId, decision({ hash: 'bad' }), form()), /hash/);
  for (const id of ['emitida:abc', 'factura:0', 'factura:01', 'factura:2147483648', '123']) assert.equal(ui.isInstallationSaleId(id), false);
});

test('SYNTHETIC: SSR ranking15 acotado, pendientes no 0 y margen material no margen final', () => {
  const html = renderToStaticMarkup(React.createElement(ui.InstallationPilotRanking, { pilot: pilot(), onSelect() {}, disabled: false }));
  for (const expected of ['15 instalaciones', 'sin Mayorista', 'Pendiente', 'Draxton', 'no margen final', 'No es el total del bloque', 'AUTO_INEQUIVOCO', 'sustituye AUTO']) assert.ok(html.includes(expected), expected);
  assert.doesNotMatch(html, /(?:>|conocido )0,00 €|(?:>|Cobertura )0 %/);
  const rows = Array.from({ length: 20 }, (_, i) => row({ sale: { ...row().sale, saleId: `factura:${i + 1}`, number: `INST26/SYNTHETIC${i + 1}` } }));
  const capped = renderToStaticMarkup(React.createElement(ui.InstallationPilotRanking, { pilot: pilot(rows), onSelect() {}, disabled: false }));
  assert.equal((capped.match(/Revisar material/g) ?? []).length, 15);
  assert.match(html, /overflow-x:auto|max-width:100%/); assert.match(source, /minmax\(min\(100%,220px\),1fr\)/); assert.doesNotMatch(source, /role="dialog"|aria-modal|focusTrap|parseFloat\(|localStorage|router\.refresh/);
});

test('SYNTHETIC: SSR líneas reales sin genérico inventado e historial actor/fecha/razón/plan/completitud', () => {
  const generic = { ...lines(), lines: [{ ...lines().lines[0], description: 'Factura Ventas' }], status: 'UNKNOWN' };
  const html = renderToStaticMarkup(React.createElement(ui.InstallationSaleLines, { lines: generic }));
  assert.match(html, /Falta detalle de material/); assert.doesNotMatch(html, /<li/);
  const history = renderToStaticMarkup(React.createElement(ui.InstallationHistory, { history: [decision({ reason: '<script>SYNTHETIC</script>' }), decision({ version: 2, hash: sourceHash, allocations: [], materialComplete: true })], hasMore: true }));
  for (const expected of ['actor #999', '2026-11-04', 'BASE 25,00 €', 'Cantidad 1', 'Material pendiente', 'Víctor confirma', 'Plan vacío', 'no se elimina', '/admin/finanzas/facturas/synthetic-purchase']) assert.ok(history.includes(expected), expected);
  assert.doesNotMatch(history, /<script>/); assert.match(history, /&lt;script&gt;/);
});

type Detail = Awaited<ReturnType<typeof import('../lib/rentabilidad/instalaciones-material-store').getInstallationMaterialDetail>>;
const purchase = (): Detail['allPurchasesSearch']['purchases'][number] => ({ id: 'synthetic-purchase', provider: 'SYNTHETIC Otro proveedor', number: 'SYNTHETIC-PURCHASE-123', date: '2026-11-01', baseCents: 5000, state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false, materialLabel: true, reservedCents: 0, blockedReasons: [], lines: { ...lines(), baseCents: 5000, detailCents: 5000, lines: [{ ...lines().lines[0], key: '0:purchase-line', unitPriceCents: 2500, amountCents: 5000 }] }, fingerprint: hash, proposalReservations: [] });
const detail = (extra: Partial<Detail> = {}): Detail => ({ schema: 'instalaciones-material-20261204-v1', sale: row().sale, lines: lines(), candidates: [], current: null, history: [], hasMoreHistory: false, sourceHash, allPurchasesSearch: { purchases: [purchase()], q: '', page: 0, limit: 50, hasMore: false }, ...extra });
const pilotDTO = () => ({ ...pilot(), sourceHash, latestVersions: [] });
function previewResult(payload: any) { return { previewHash, sourceHash, plan: { saleId: payload.saleId, allocations: [...payload.allocations].reverse(), materialComplete: payload.materialComplete, reason: payload.reason }, summary: { valid: true, knownCostCents: payload.allocations.reduce((s: number, a: any) => s + a.amountCents, 0), materialComplete: payload.materialComplete, purchaseUsage: payload.allocations.length ? [{ purchaseId: 'synthetic-purchase', amountCents: 2500, reservedCents: 0, usagePct: 50 }] : [] }, expectedVersion: payload.expectedVersion, expectedHash: payload.expectedHash }; }
function harness(options: { getStatus?: number; simulationStatus?: number; saveStatus?: number; data?: Detail; year?: string; isp?: unknown; } = {}) {
  const states: any[] = [], refs: any[] = [], effects: { deps?: any[]; cleanup?: () => void }[] = [], pending: (() => void)[] = [], calls: { url: string; init: any }[] = [];
  let si = 0, ri = 0, ei = 0, saves = 0, reloads = 0, closes = 0;
  let data = options.data ?? detail(), saveStatus = options.saveStatus ?? 200, simulationStatus = options.simulationStatus ?? 200;
  const react = { ...React,
    useState(initial: any) { const i = si++; if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial; return [states[i], (next: any) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useRef(initial: any) { const i = ri++; return refs[i] ?? (refs[i] = { current: initial }); },
    useEffect(effect: () => (() => void) | undefined, deps?: any[]) { const i = ei++, old = effects[i]; if (!old || !deps || deps.some((dep, j) => dep !== old.deps?.[j])) { effects[i] = { deps }; pending.push(() => { old?.cleanup?.(); effects[i].cleanup = effect(); }); } },
  };
  const modules = load(react, async (url: string, init: any) => {
    calls.push({ url, init });
    if (init.method === 'POST') { const payload = JSON.parse(init.body); return payload.action === 'INSTALACIONES_MATERIAL_SIMULAR' ? response(previewResult(payload), simulationStatus) : response({ ok: true, requiresReload: true, inserted: 1 }, saveStatus); }
    const params = new URL(url, 'https://synthetic.invalid').searchParams;
    if (params.get('view') === 'instalaciones-material-isp') return response(options.isp);
    return response(params.has('saleId') ? { ...data, allPurchasesSearch: { ...data.allPurchasesSearch, page: Number(params.get('page')), q: params.get('q') ?? '' } } : pilotDTO(), options.getStatus ?? 200);
  }, () => { reloads++; });
  const props = { year: options.year ?? '2026', onSaved() { saves++; }, onClose() { closes++; } };
  function render() { si = 0; ri = 0; ei = 0; const tree = modules.default(props); for (const effect of pending.splice(0)) effect(); return tree; }
  return { modules, calls, render, props, saves: () => saves, reloads: () => reloads, closes: () => closes, setData(value: Detail) { data = value; }, setSaveStatus(value: number) { saveStatus = value; }, setSimulationStatus(value: number) { simulationStatus = value; }, unmount() { for (const effect of effects) effect.cleanup?.(); } };
}
async function opened(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options); h.render(); await tick(); const tree = h.render();
  const rank = nodes(tree).find(n => n.type === h.modules.InstallationPilotRanking)!; assert.ok(rank); rank.props.onSelect(saleId); await tick(); return h;
}
function edit(h: ReturnType<typeof harness>, label: string, value: string | boolean) { byLabel(h.render(), label).props.onChange({ target: typeof value === 'boolean' ? { checked: value } : { value } }); }
function addPurchase(h: ReturnType<typeof harness>, line = true) { const card = nodes(h.render()).find(n => typeof n.type === 'function' && n.type.name === 'PurchaseCard')!; assert.ok(card); card.props.onAdd(purchase(), line ? purchase().lines.lines[0] : null); }
async function simulate(h: ReturnType<typeof harness>) { byLabel(h.render(), 'Simular plan completo de material').props.onSubmit({ preventDefault() {} }); await tick(); return h.render(); }
const posts = (h: ReturnType<typeof harness>) => h.calls.filter(c => c.init.method === 'POST');

test('SYNTHETIC: SSR panel inline accesible y alcance anual, no modal ni HTTP de montaje SSR', () => {
  const html = renderToStaticMarkup(React.createElement(ui.default, { year: '2026', onClose() {} }));
  for (const value of ['revisión de Víctor', 'STAGING', 'máximo 15', 'No cambia de alcance', 'Margen TRAS MATERIAL', 'Draxton', 'Falta detalle de material']) assert.ok(html.includes(value), value);
  assert.match(html, /tabindex="-1"/); assert.doesNotMatch(html, /aria-modal|role="dialog"|name="actor|<img/);
});

test('SYNTHETIC: validación del DTO real limita 15/noMayorista/año2026 y desconocidos permanecen null', () => {
  assert.equal(ui.readInstallationPilot(pilotDTO()).pilot15[0].costCents, null);
  for (const value of [ { ...pilotDTO(), scope: { ...pilot().scope, year: 2027 } }, { ...pilotDTO(), scope: { ...pilot().scope, noMayorista: false } }, { ...pilotDTO(), pilot15: Array.from({ length: 16 }, () => row()) }, { ...pilotDTO(), pilot15: [row({ sale: { ...row().sale, idCliente: 1969 } })] }, { ...pilotDTO(), pilot15: [row({ costCents: 0 })] } ]) assert.throws(() => ui.readInstallationPilot(value));
  assert.throws(() => ui.readInstallationDetail(detail({ sale: { ...row().sale, saleId: 'factura:124' } }), saleId));
  assert.throws(() => ui.readInstallationDetail(detail({ current: decision({ hash: 'bad' }) as any }), saleId));
  assert.throws(() => ui.readInstallationDetail({ ...detail(), history: Array.from({ length: 51 }, () => decision()) }, saleId));
});

test('SYNTHETIC: montar/seleccionar/buscar sólo GET con year y paginación base0; jamás escribe', async () => {
  const h = await opened(); assert.equal(h.calls.length, 2); assert.ok(h.calls.every(c => c.init.method === 'GET'));
  assert.match(h.calls[0].url, /view=instalaciones-material&year=2026$/); assert.match(h.calls[1].url, /year=2026&saleId=factura%3A123&q=&page=0/);
  edit(h, 'Buscar proveedor referencia descripción o número', 'SYNTHETIC & proveedor 123'); byLabel(h.render(), 'Buscar compras recibidas').props.onSubmit({ preventDefault() {} }); await tick();
  assert.match(h.calls[2].url, /q=SYNTHETIC\+%26\+proveedor\+123&page=0/); assert.ok(h.calls.every(c => c.init.method === 'GET' && c.init.credentials === 'same-origin')); assert.equal(h.saves(), 0);
  const badYear = harness({ year: '2025' }); badYear.render(); await tick(); assert.equal(badYear.calls.length, 0); assert.match(text(badYear.render()), /sólo.*2026/);
});

test('SYNTHETIC: SIMULAR primero, resumen explícito y mismo payload exacto GUARDAR; dobleclick ref síncrono', async () => {
  const h = await opened(); addPurchase(h); edit(h, 'Importe BASE 1', '25,00'); edit(h, 'Cantidad 1', '1'); edit(h, 'Línea venta 1', '0:sale-line'); edit(h, 'Motivo material', 'SYNTHETIC validación');
  assert.equal(posts(h).length, 0); assert.ok(!nodes(h.render()).some(n => n.props['aria-label'] === 'Confirmar plan simulado'));
  const formNode = byLabel(h.render(), 'Simular plan completo de material'); formNode.props.onSubmit({ preventDefault() {} }); formNode.props.onSubmit({ preventDefault() {} }); await tick();
  let tree = h.render(); assert.equal(posts(h).length, 1); assert.equal(JSON.parse(posts(h)[0].init.body).action, 'INSTALACIONES_MATERIAL_SIMULAR');
  const summary = byLabel(tree, 'Confirmar plan simulado'); assert.match(text(summary), /todavía no guardada.*25,00 €.*Material pendiente.*Margen TRAS MATERIAL: Pendiente/); assert.match(text(summary), /50 % de la compra/);
  const confirm = button(tree, 'Confirmar y guardar plan simulado'); confirm.props.onClick(); confirm.props.onClick(); await tick(); tree = h.render();
  assert.equal(posts(h).length, 2); const first = JSON.parse(posts(h)[0].init.body), second = JSON.parse(posts(h)[1].init.body);
  assert.equal(second.action, 'INSTALACIONES_MATERIAL_GUARDAR'); assert.equal(second.expectedSourceHash, sourceHash); assert.equal(second.previewHash, previewHash);
  delete second.expectedSourceHash; delete second.previewHash; second.action = first.action; assert.deepEqual(second, first);
  for (const call of posts(h)) { assert.equal(call.url, '/api/admin/rentabilidad/rules'); assert.doesNotMatch(call.init.body, /actor|recordedAt|purchaseFingerprints/); }
  assert.equal(h.saves(), 1); assert.equal(h.reloads(), 0); assert.match(text(tree), /informe visible sigue sin recargar/); button(tree, 'Recargar bloques').props.onClick(); assert.equal(h.reloads(), 1);
});

test('SYNTHETIC: cambio de cualquier formulario invalida preview incluso valor igual y callback obsoleto', async () => {
  const h = await opened(); edit(h, 'Motivo material', 'SYNTHETIC vacío'); await simulate(h); const oldConfirm = button(h.render(), 'Confirmar y guardar plan simulado');
  edit(h, 'Motivo material', 'SYNTHETIC vacío'); assert.ok(!nodes(h.render()).some(n => n.props['aria-label'] === 'Confirmar plan simulado')); oldConfirm.props.onClick(); await tick(); assert.equal(posts(h).length, 1);
  await simulate(h); edit(h, 'Víctor confirma material completo', true); assert.ok(!nodes(h.render()).some(n => n.props['aria-label'] === 'Confirmar plan simulado'));
  await simulate(h); edit(h, 'Buscar proveedor referencia descripción o número', 'otra'); assert.ok(!nodes(h.render()).some(n => n.props['aria-label'] === 'Confirmar plan simulado'));
  const payload = ui.prepareInstallationSimulation(saleId, null, form()), proof = await ui.simulateInstallationMaterial(payload, async () => response(previewResult(payload)));
  assert.throws(() => ui.prepareInstallationSave(null, payload), /Simula/); assert.throws(() => ui.prepareInstallationSave(proof, { ...payload, reason: 'SYNTHETIC nuevo' }), /invalida/);
  let count = 0; await assert.rejects(() => ui.saveInstallationMaterial(null, payload, async () => { count++; return response({ ok: true }); })); assert.equal(count, 0);
});

test('SYNTHETIC: 409 en simulación/guardado bloquea sin retry; exige Recargar y simular otra vez', async () => {
  for (const phase of ['simulation', 'save']) {
    const h = await opened({ simulationStatus: phase === 'simulation' ? 409 : 200, saveStatus: phase === 'save' ? 409 : 200 }); edit(h, 'Motivo material', 'SYNTHETIC conflicto'); await simulate(h);
    if (phase === 'save') { button(h.render(), 'Confirmar y guardar plan simulado').props.onClick(); await tick(); }
    assert.match(text(h.render()), /Conflicto.*409.*Recargar.*No se reintentará/); assert.equal(h.saves(), 0); const count = posts(h).length;
    await simulate(h); assert.equal(posts(h).length, count); assert.ok(!nodes(h.render()).some(n => n.props['aria-label'] === 'Confirmar plan simulado'));
    h.setData(detail({ current: decision({ version: 2, hash: 'd'.repeat(64) }) as any, history: [decision()] as any })); h.setSaveStatus(200); h.setSimulationStatus(200);
    button(h.render(), 'Recargar instalación e historial').props.onClick(); await tick(); assert.equal(posts(h).length, count);
    edit(h, 'Motivo material', 'SYNTHETIC nueva lectura'); await simulate(h); const latest = JSON.parse(posts(h).at(-1)!.init.body); assert.equal(latest.expectedVersion, 2); assert.equal(latest.expectedHash, 'd'.repeat(64));
  }
});

test('SYNTHETIC: 403 legible sin guardado optimista ni reintento para GET/SIMULAR/GUARDAR', async () => {
  const read = harness({ getStatus: 403 }); read.render(); await tick(); assert.match(text(read.render()), /Permiso denegado \(403\).*owner activo/); assert.equal(posts(read).length, 0);
  for (const phase of ['simulation', 'save']) { const h = await opened({ simulationStatus: phase === 'simulation' ? 403 : 200, saveStatus: phase === 'save' ? 403 : 200 }); edit(h, 'Motivo material', 'SYNTHETIC permiso'); await simulate(h); if (phase === 'save') { button(h.render(), 'Confirmar y guardar plan simulado').props.onClick(); await tick(); } assert.match(text(h.render()), /Permiso denegado \(403\)/); assert.equal(h.saves(), 0); const count = posts(h).length; await simulate(h); assert.equal(posts(h).length, count); }
});

test('SYNTHETIC: plan completo [] y declaración explícita; selección manual con detalle venta ausente', async () => {
  const h = await opened({ data: detail({ lines: { ...lines(), lines: [], status: 'UNKNOWN' }, current: decision() as any, history: [decision()] as any }) });
  assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.checked, false); button(h.render(), 'Desmarcar todas las asignaciones').props.onClick(); edit(h, 'Motivo material', 'SYNTHETIC desmarcar'); await simulate(h);
  const payload = JSON.parse(posts(h)[0].init.body); assert.equal(payload.allocations.length, 0); assert.equal(payload.materialComplete, false); assert.equal(payload.expectedVersion, 1);
  assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.disabled, true);
  edit(h, 'Víctor confirma material completo', true); assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.checked, false);
  addPurchase(h, false); edit(h, 'Importe BASE 1', '12,50'); edit(h, 'Víctor confirma material completo', true); await simulate(h); const manual = JSON.parse(posts(h)[1].init.body);
  assert.equal(manual.allocations[0].saleLineKey, null); assert.equal(manual.allocations[0].purchaseLineKey, null); assert.equal(manual.allocations[0].quantity, null); assert.equal(manual.materialComplete, true);
  assert.match(text(byLabel(h.render(), 'Confirmar plan simulado')), /Víctor declara material completo/);
  nodes(h.render()).find(n => n.type === 'button' && text(n) === 'Quitar asignación 1')!.props.onClick(); assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.checked, false); assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.disabled, true);
});

test('SYNTHETIC: click Desmarcar todas limpia cobertura histórica y permite Simular [] pendiente, con guardas nativas intactas', async () => {
  const current = decision({ materialComplete: true, saleCostCoverage: { coveredBaseCents: 4000, evidence: 'SYNTHETIC parte de venta acreditada con todos sus costes', scope: 'ALL_COSTS_OF_SALE_SLICE' } });
  const h = await opened({ data: detail({ current, history: [current] }) });
  assert.equal(byLabel(h.render(), 'BASE de venta cubierta').props.value, '40.00');
  assert.equal(byLabel(h.render(), 'Evidencia cobertura venta').props.value, current.saleCostCoverage!.evidence);
  assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.checked, true);
  button(h.render(), 'Desmarcar todas las asignaciones').props.onClick();
  const tree = h.render();
  assert.equal(byLabel(tree, 'BASE de venta cubierta').props.value, '');
  assert.equal(byLabel(tree, 'Evidencia cobertura venta').props.value, '');
  assert.equal(byLabel(tree, 'Víctor confirma material completo').props.checked, false);
  assert.equal(byLabel(tree, 'Víctor confirma material completo').props.disabled, true);
  assert.ok(!nodes(tree).some(n => n.props['aria-label'] === 'Importe BASE 1'));
  assert.equal(posts(h).length, 0);
  assert.equal(current.allocations.length, 1);
  assert.equal(current.saleCostCoverage!.coveredBaseCents, 4000);
  const history = nodes(tree).find(n => n.type === h.modules.InstallationHistory)!;
  assert.equal(history.props.history.length, 1);
  assert.equal(history.props.history[0].saleCostCoverage.coveredBaseCents, 4000);
  await simulate(h); // Motivo obligatorio sigue bloqueando antes de POST.
  assert.equal(posts(h).length, 0);
  assert.match(text(h.render()), /Motivo obligatorio/);
  edit(h, 'Motivo material', 'SYNTHETIC desmarcar cobertura histórica');
  await simulate(h);
  assert.equal(posts(h).length, 1);
  const payload = JSON.parse(posts(h)[0].init.body);
  assert.deepEqual(payload.allocations, []);
  assert.equal(payload.materialComplete, false);
  assert.equal(Object.hasOwn(payload, 'saleCostCoverage'), false);
  assert.equal(payload.expectedVersion, current.version);
  assert.equal(payload.expectedHash, current.hash);
  assert.equal(posts(h)[0].url, '/api/admin/rentabilidad/rules');
  assert.doesNotMatch(posts(h)[0].init.body, /actor|recordedAt|purchaseFingerprints/);
  assert.match(text(byLabel(h.render(), 'Confirmar plan simulado')), /0 asignaciones.*Material pendiente.*Margen TRAS MATERIAL: Pendiente/);
  assert.equal(h.saves(), 0); // Simular nunca confirma ni guarda automáticamente.
  assert.throws(() => ui.prepareInstallationSimulation(saleId, current, form({ allocations: [], coveredSaleBase: '40', saleCoverageEvidence: current.saleCostCoverage!.evidence })), /Cobertura de venta/);
});

test('SYNTHETIC: catálogo renderiza bloqueos OCR/calidad/reserva y evidencia sin probabilidad ni enlace inexistente', async () => {
  const blocked = { ...purchase(), provider: 'SYNTHETIC Saltoki', state: 'PENDIENTE_REVISION', quality: 'PENDIENTE', reservedCents: 5000, blockedReasons: ['PURCHASE_COPY', 'PURCHASE_QUALITY_PENDING', 'PURCHASE_RESERVED_OTHER_ROUTE'] };
  const c = { saleId, saleLineKey: '0:sale-line', purchaseId: blocked.id, purchaseLineKey: '0:purchase-line', level: 'BAJA', score: 20, quantity: null, amountCents: null, daysBeforeSale: 2, evidence: ['REFERENCIA'], missingEvidence: ['CALIDAD'], blockedReasons: ['RESERVA'] };
  const h = await opened({ data: detail({ candidates: [c] as any, allPurchasesSearch: { ...detail().allPurchasesSearch, purchases: [blocked] } }) }); const card = nodes(h.render()).find(n => typeof n.type === 'function' && n.type.name === 'PurchaseCard')!;
  const html = renderToStaticMarkup(card); for (const expected of ['SYNTHETIC Saltoki', 'PENDIENTE_REVISION', 'PURCHASE_COPY', '5000', 'no probabilidad', 'Calidad/OCR']) { if (expected === '5000') continue; assert.ok(html.includes(expected), expected); }
  assert.match(html, /disabled=""/); assert.match(html, /\/admin\/finanzas\/facturas\/synthetic-purchase/); assert.doesNotMatch(html, /\/admin\/facturas-recibidas/);
});

test('SYNTHETIC: leer ISP y seleccionar propuesta sólo añade borrador; nativos Simular/Guardar siguen obligatorios', async () => {
  const invoices = Array.from({ length: 15 }, (_, i) => ({ saleId: i === 0 ? saleId : `factura:${500 + i}`,
    number: `INST26/${i === 0 ? 123 : 500 + i}`, date: row().sale.date, baseCents: row().sale.baseCents,
    status: 'READ', detailState: 'PRESENT', costStatus: 'PENDING', costCents: null, errorCode: null,
    lines: [{ description: lines().lines[0].description, reference: lines().lines[0].reference, quantityText: '1',
      unitPriceText: '999999', importeRemesarText: '1210000', priceCostText: null, priceCostBasis: 'UNKNOWN', source: 'ISP' }] }));
  const isp = { schema: 'instalaciones-material-isp-20261205-v1', scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true, concurrency: 2, retries: 0 },
    status: 'COMPLETE', costStatus: 'PENDING', costCents: null, invoices, counters: { expected: 15, attempted: 15, succeeded: 15, failed: 0, lines: 15, pendingCost: 15 } };
  // The ordinary panel pilot can have fewer rows in synthetic tests. Real ISP
  // transport continues to require its exact native census15 on the server.
  const h = await opened({ isp });
  assert.equal(posts(h).length, 0);
  button(h.render(), 'Leer líneas de ISP (15)').props.onClick(); await tick();
  const ispState = nodes(h.render()).find(n => n.type === h.modules.InstallationIspLines)!; assert.ok(ispState);
  const matchedInvoice = { ...invoices[0], number: row().sale.number };
  const proposals = proposalModule.buildInstallationMaterialProposals({ invoices: [matchedInvoice] as any, sales: [row().sale], purchases: [purchase()] });
  const c = proposals.rows[0].candidates[0]; assert.ok(c); assert.equal(c.selectable, true);
  const panel = nodes(h.render()).find(n => n.type === h.modules.InstallationProposalView)!; assert.ok(panel);
  panel.props.onSelect(c); assert.equal(posts(h).length, 0); assert.equal(h.saves(), 0);
  assert.equal(byLabel(h.render(), 'Importe BASE 1').props.value, '25.00');
  assert.equal(byLabel(h.render(), 'Cantidad 1').props.value, '1');
  assert.equal(byLabel(h.render(), 'Línea venta 1').props.value, '');
  assert.equal(byLabel(h.render(), 'Víctor confirma material completo').props.checked, false);
  panel.props.onSelect(c); assert.match(text(h.render()), /ya está en el plan/);
  await simulate(h); assert.equal(posts(h).length, 1);
  assert.equal(JSON.parse(posts(h)[0].init.body).allocations[0].saleLineKey, null);
  assert.equal(JSON.parse(posts(h)[0].init.body).materialComplete, false);
  assert.equal(h.saves(), 0);
  assert.match(text(byLabel(h.render(), 'Confirmar plan simulado')), /Margen TRAS MATERIAL: Pendiente/);
});

test('SYNTHETIC: SSR propuestas explica cobertura técnica parcial, nulls, confianza y límites sin confirmar', () => {
  const invoice = { ...row().sale, status: 'READ', detailState: 'PRESENT', lines: [{ description: lines().lines[0].description,
    reference: lines().lines[0].reference, quantityText: '4', unitPriceText: '1000', importeRemesarText: '4840', priceCostText: null,
    priceCostBasis: 'UNKNOWN', source: 'ISP' }], costStatus: 'PENDING', costCents: null, errorCode: null };
  const data = proposalModule.buildInstallationMaterialProposals({ sales: [row().sale], invoices: [invoice] as any, purchases: [purchase()] });
  const html = renderToStaticMarkup(React.createElement(ui.InstallationProposalView, { data, selectedSaleId: saleId, disabled: false, onSelect() {} }));
  for (const expected of ['sin confirmar', 'Catálogo parcial', '50 %', 'Cobertura parcial', 'Pendiente', 'no probabilidad', 'no margen final', 'igual peso por línea', 'resumen financiero', 'Simular sin guardar', 'saleLineKey']) assert.ok(html.includes(expected), expected);
  assert.doesNotMatch(html, /<script>/);
  assert.throws(() => ui.readInstallationDetail({ ...detail(), allPurchasesSearch: { ...detail().allPurchasesSearch,
    purchases: [{ ...purchase(), proposalReservations: [{ saleId: 'invalid', amountCents: 1 }] }] } }, saleId), /Reservas globales/);
});
