import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import ts from 'typescript';
import type { InstallationSale, MaterialPurchase, MaterialAllocation, InstallationDecision,
  InstallationMaterialPilotInput, MaterialPlanInput } from '../lib/rentabilidad/instalaciones-material-core';

// Offline differential harness. Only a read-only git show is used, unless an
// explicit private --oracle file is supplied. No DB, network or environment edits.
const root = path.resolve(__dirname, '..');
const target = 'lib/rentabilidad/instalaciones-material-core.ts';
const native = createRequire(path.join(root, 'package.json'));
const oracleIndex = process.argv.indexOf('--oracle');
const beforeSource = oracleIndex >= 0 ? fs.readFileSync(process.argv[oracleIndex + 1], 'utf8')
  : execFileSync('git', ['show', `39a82959:${target}`], { cwd: root, encoding: 'utf8' });
const afterSource = fs.readFileSync(path.join(root, target), 'utf8');
const functions = ['parseMaterialLines', 'exactJson', 'candidateFor', 'similarity', 'units', 'purchaseBlocks',
  'saleFingerprint', 'purchaseFingerprint', 'globalCandidates'];
function load(source: string, instrument = false) {
  const calls: Record<string, number> = {};
  if (instrument) for (const name of functions) {
    const expression = new RegExp(`((?:export )?function ${name}\\([\\s\\S]*?\\)\\s*:\\s*[^\\{]+\\{)`);
    assert.match(source, expression, `instrument ${name}`);
    source = source.replace(expression, `$1 __calls['${name}'] = (__calls['${name}'] ?? 0) + 1;`);
  }
  const file = path.join(root, target);
  const module = new Module(file) as Module & { _compile(code: string, file: string): void };
  module.filename = file;
  // Module._compile preserves the native realm and real canonical hash bytes.
  // The closed import set prevents accidental server, database or HTTP loading.
  module.require = ((name: string) => {
    if (name === './types') return native('./lib/rentabilidad/types.ts');
    if (name === './instalaciones-estimacion') return native('./lib/rentabilidad/instalaciones-estimacion.ts');
    if (name === '../area4/policy') return { configuredArea4OwnerId: () => 7 };
    if (name === '__material_test_calls') return calls;
    throw Error(`FORBIDDEN_IMPORT:${name}`);
  }) as typeof module.require;
  const compiled = ts.transpileModule((instrument ? "const __calls = require('__material_test_calls');\n" : '') + source,
    { reportDiagnostics: true, fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
  assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  module._compile(compiled.outputText, file);
  return { api: module.exports as typeof import('../lib/rentabilidad/instalaciones-material-core'), calls };
}
const before = load(beforeSource), after = load(afterSource);
const line = (patch: Record<string, unknown> = {}) => ({ descripcion: 'Switch industrial TP-Link',
  referencia: 'TL-SG2008P', cantidad: '2', precio: '100', importe: '200', ...patch });
const sale = (saleId = 's1', patch: Partial<InstallationSale> = {}): InstallationSale => ({ saleId,
  number: `INST26/${saleId}`, series: 'INST', date: '2026-11-15', clientName: 'Cliente sintético',
  idCliente: null, baseCents: 20000, nativeId: null, issuedId: saleId, identityConflict: false,
  rawLines: JSON.stringify([line()]), ...patch });
const purchase = (id = 'p1', patch: Partial<MaterialPurchase> = {}): MaterialPurchase => ({ id,
  number: `REC/${id}`, provider: 'Proveedor sintético', date: '2026-11-01', baseCents: 12000,
  rawLines: JSON.stringify([line({ precio: '60', importe: '120' })]), state: 'VALIDADA', quality: 'VALIDA',
  nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
  materialLabel: null, reservedCents: 0, blockedReasons: [], ...patch });
function pilot(sales = [sale()], purchases = [purchase()], decisions: InstallationDecision[] = []): InstallationMaterialPilotInput {
  return { sales, allSales: sales, purchases, decisions, year: 2026, limit: 15 };
}
function allocation(s: InstallationSale, p: MaterialPurchase, patch: Partial<MaterialAllocation> = {}): MaterialAllocation {
  return { purchaseId: p.id, purchaseLineKey: before.api.parseMaterialLines(p.rawLines, p.baseCents).lines[0]?.key ?? null,
    saleLineKey: before.api.parseMaterialLines(s.rawLines, s.baseCents).lines[0]?.key ?? null,
    quantity: '2', amountCents: 12000, ...patch };
}
function decision(s: InstallationSale, p: MaterialPurchase, patch: Partial<InstallationDecision> = {}): InstallationDecision {
  return { saleId: s.saleId, allocations: [allocation(s, p)], materialComplete: false, reason: 'Revisión documental',
    actorId: 7, version: 1, hash: 'a'.repeat(64), recordedAt: '2026-12-04T20:00:00Z',
    saleFingerprint: before.api.saleFingerprint(s), purchaseFingerprints: { [p.id]: before.api.purchaseFingerprint(p) }, ...patch };
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value); Object.values(value).forEach(freeze);
  }
  return value;
}
function outcome(run: () => unknown) {
  try { return { value: run() }; }
  catch (e) { const error = e as Error & { code?: string; status?: number };
    return { error: { name: error.name, message: error.message, code: error.code, status: error.status } }; }
}
let checked = 0;
function parity(input: InstallationMaterialPilotInput, name: string) {
  const original = structuredClone(input);
  freeze(input);
  const expected = outcome(() => before.api.buildInstallationMaterialPilot(input));
  const actual = outcome(() => after.api.buildInstallationMaterialPilot(input));
  // Full DTO + ordered candidates/evidence + metadata + every cost/null + exact hash bytes.
  assert.deepEqual(actual, expected, name);
  assert.equal(JSON.stringify(actual), JSON.stringify(expected), `${name}: bytes`);
  assert.deepEqual(input, original, `${name}: immutable input`);
  checked++;
  return 'value' in actual ? actual.value as ReturnType<typeof after.api.buildInstallationMaterialPilot> : null;
}
const baseline = parity(pilot(), 'unique auto');
assert.equal(baseline?.pilot15[0].costCents, 12000);
assert.equal(baseline?.pilot15[0].status, 'AUTO_INEQUIVOCO');
assert.equal(baseline?.pilot15[0].marginAfterMaterialCents, 8000);
const s = sale(), p = purchase();
const cases: [string, InstallationMaterialPilotInput][] = [
  ['ambiguous purchase', pilot([s], [p, purchase('p2', { quality: 'REVISAR_LECTURA' })])],
  ['ambiguous global sale', { ...pilot(), allSales: [s, sale('outside', { series: 'CLL', number: 'CLL27/1', date: '2027-01-01' })] }],
  ['equal score stable order', pilot([sale('z'), sale('a')], [purchase('z'), purchase('a')])],
  ['no universe', { ...pilot(), allSales: undefined }],
  ['unknown sale header candidates', pilot([sale('unknown', { rawLines: null })])],
  ['unknown purchase header candidates', pilot([s], [purchase('unknown', { rawLines: null, materialLabel: true, reservedCents: 20 })])],
  ['exact reference without shared tokens', pilot([sale('disjoint', { rawLines: [line({ descripcion: 'Álfa beta' })] })],
    [purchase('disjoint', { rawLines: [line({ descripcion: 'Gamma delta', precio: 60, importe: 120 })] })])],
  ['sparse purchase detail', pilot([s], [purchase('sparse', { rawLines: [, line({ precio: 60, importe: 120 })] })])],
  ['sparse purchase no sale reference', pilot([sale('no-ref', { rawLines: [line({ referencia: null })] })],
    [purchase('sparse', { rawLines: [, line({ precio: 60, importe: 120 })] })])],
  ['sparse purchase no sale pair', pilot([sale('unknown', { rawLines: null })],
    [purchase('sparse', { rawLines: [, line({ precio: 60, importe: 120 })] })])],
  ['copy', pilot([s], [purchase('copy', { copyOfId: 'p1' })])],
  ['native reservation', pilot([s], [purchase('reserved', { reservedCents: 6000 })])],
  ['many duplicate blocks', pilot([s], [purchase('blocked', { blockedReasons: ['Z', 'A', 'Z'], externalDuplicate: true })])],
  ['empty manual replaces auto', pilot([s], [p], [decision(s, p, { allocations: [], purchaseFingerprints: {} })])],
  ['complete manual', pilot([s], [p], [decision(s, p, { materialComplete: true })])],
  ['manual cost coverage metadata', pilot([s], [p], [decision(s, p, { saleCostCoverage: {
    coveredBaseCents: 10000, evidence: 'Evidencia documental sintética', scope: 'ALL_COSTS_OF_SALE_SLICE' } })])],
  ['partial manual', pilot([s], [p], [decision(s, p, { allocations: [allocation(s, p, { amountCents: 6000, quantity: '1' })] })])],
  ['stale purchase', pilot([s], [{ ...p, reservedCents: 1 }], [decision(s, p, { materialComplete: true })])],
  ['graph overallocated', pilot([s], [p], [decision(s, p, { allocations: [allocation(s, p, { amountCents: 12001 })] })])],
  ['global local distinct copies', { ...pilot(), allSales: [structuredClone(s)] }],
  ['global source mismatch', { ...pilot(), allSales: [{ ...s, clientName: 'Changed' }] }],
  ['duplicate purchase guard', pilot([s], [p, p])],
  ['duplicate identity guard', pilot([s, sale('other', { issuedId: s.issuedId })])],
  ['resolved exclusions', { ...pilot([sale('off', { idCliente: 1969 }), s]), excludedSaleIds: [s.saleId], mayoristaExclusionsResolved: true }],
];
for (const [name, input] of cases) {
  const result = parity(input, name);
  if (['copy', 'native reservation', 'ambiguous purchase', 'no universe', 'empty manual replaces auto', 'stale purchase'].includes(name)) {
    assert.ok(result?.pilot15.every(row => row.costCents === null && row.materialComplete === false), name);
  }
}
for (const date of ['2026-11-16', '2026-11-15', '2026-09-16', '2026-09-15', '2026-07-18', '2026-07-17', '2026-02-30', 'invalid']) {
  parity(pilot([s], [purchase('date', { date })]), `date:${date}`);
}
for (const reference of ['MATERIAL', 'REF-1', '0000', 'Ábc-1234', '', 'different-reference']) {
  parity(pilot([sale('ref', { rawLines: [line({ referencia: reference })] })],
    [purchase('ref', { rawLines: [line({ referencia: reference, precio: 60, importe: 120 })] })]), `reference:${reference}`);
}
for (const description of ['alpha', 'alpha beta gamma delta epsilon', 'alpha beta gamma delta epsilon zeta', 'unrelated']) {
  parity(pilot([sale('similarity', { rawLines: [line({ descripcion: 'alpha', referencia: null })] })],
    [purchase('similarity', { rawLines: [line({ descripcion: description, referencia: null, material: true, precio: 60, importe: 120 })] })]),
  `similarity boundary:${description}`);
}
for (const cost of [199, 200, 80000, 80001]) {
  parity(pilot([s], [purchase('cost', { baseCents: cost,
    rawLines: [{ descripcion: 'Switch industrial TP-Link', referencia: 'TL-SG2008P',
      cantidad: '2', importe: (cost / 100).toFixed(2) }] })]), `unit cost boundary:${cost}`);
}
for (const rawLines of [null, '[]', 'Factura Ventas', '{invalid',
  '[{"descripcion":"Switch","referencia":"TL-SG2008P","cantidad":1,"precio":1e2,"importe":1e2}]',
  '[{"descripcion":"Switch","cantidad":1,"precio":90071992547409.93,"importe":90071992547409.93}]',
  [line({ quantity: '3' })], [line(), line()], [line({ descripcion: 'Microsoft suscripción mensual' })],
  [line({ descripcion: 'áéí CAMÁRA rack 123 !!!', referencia: null })], { lineas: [line()] }, { lines: [line()], lineas: [line()] }]) {
  parity(pilot([sale('raw', { rawLines })]), 'raw sale');
  parity(pilot([s], [purchase('raw', { rawLines })]), 'raw purchase');
  assert.deepEqual(after.api.parseMaterialLines(rawLines, 20000), before.api.parseMaterialLines(rawLines, 20000));
  assert.equal(after.api.saleFingerprint(sale('raw', { rawLines })), before.api.saleFingerprint(sale('raw', { rawLines })));
  assert.equal(after.api.purchaseFingerprint(purchase('raw', { rawLines })), before.api.purchaseFingerprint(purchase('raw', { rawLines })));
}
// Fixed-seed mixed fixtures include shared/disjoint tokens, generic and exact refs,
// multiple lines, repeated line objects, services, aliases, pending rivals and copies.
let seed = 0x39a82959;
const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
const descriptions = ['Switch Cámara rack', 'Antena industrial cable', 'Monitor equipo patch',
  'Licencia mensual Microsoft', '!!!', 'álfa BÉTA gamma delta epsilon', 'gamma delta zeta', 'AB XY'];
const references = ['TL-SG2008P', 'UNIQUE-991', 'MATERIAL', '', 'RACK-7788'];
function raw(isPurchase: boolean) {
  const lines = Array.from({ length: 1 + random(4) }, () => line({ descripcion: descriptions[random(descriptions.length)],
    referencia: references[random(references.length)], cantidad: random(5) ? '2' : '1.5',
    precio: isPurchase ? '60' : '100', importe: isPurchase ? '120' : '200',
    ...(random(12) === 0 ? { quantity: '3' } : {}) }));
  return random(2) ? JSON.stringify(lines) : lines;
}
for (let i = 0; i < 150; i++) {
  const sales = Array.from({ length: 1 + random(4) }, (_, j) => sale(`s-${j}`, { rawLines: raw(false),
    identityConflict: random(20) === 0, date: random(5) ? '2026-11-15' : '2027-01-01' }));
  const purchases = Array.from({ length: 1 + random(7) }, (_, j) => purchase(`p-${j}`, { rawLines: raw(true),
    reservedCents: random(8) ? 0 : 1, copyOfId: random(10) ? null : 'original',
    quality: random(10) ? 'VALIDA' : 'REVISAR_LECTURA', materialLabel: [null, true, false][random(3)] }));
  parity(pilot(sales, purchases), `seeded:${i}`);
}
// Exact replacement and rejection parity for public manual validation.
const half = allocation(s, p, { amountCents: 6000, quantity: '1' });
const other = sale('other');
const reservation = decision(other, p, { allocations: [allocation(other, p, { amountCents: 6000, quantity: '1' })] });
parity(pilot([s, other], [p], [decision(s, p, { allocations: [half] }), reservation]), 'shared manual stock');
parity(pilot([s], [p], [decision(other, p, { allocations: [allocation(other, p,
  { purchaseLineKey: null, saleLineKey: null, quantity: null, amountCents: 6000 })] })]), 'outside sale reservation');
const autoSale = sale('independent', { rawLines: [line({ referencia: 'INDEPENDENT-9876' })] });
const autoPurchase = purchase('independent', { rawLines: [line({ referencia: 'INDEPENDENT-9876', precio: 60, importe: 120 })] });
parity({ ...pilot([autoSale], [p, autoPurchase], [decision(s, p,
  { allocations: [allocation(s, p, { amountCents: 12001 })] })]), allSales: [s, autoSale] }, 'invalid graph blocks independent auto');
const plan: MaterialPlanInput = { sale: s, purchases: [p], allocations: [half], materialComplete: false,
  reason: 'Revisión', actorId: 7, decisions: [reservation], allSales: [s, other],
  saleFingerprint: before.api.saleFingerprint(s), purchaseFingerprints: { [p.id]: before.api.purchaseFingerprint(p) } };
for (const patch of [{}, { materialComplete: true }, { materialComplete: true, actorId: 8 },
  { allocations: [{ ...half, amountCents: 6001 }] }, { allocations: [{ ...half, quantity: '1.01' }] },
  { allocations: [{ ...half, quantity: '0.99', amountCents: 1 }] },
  { allocations: [{ ...half, purchaseLineKey: 'absent' }] }, { saleFingerprint: 'stale' },
  { allocations: [], materialComplete: false, purchaseFingerprints: {} },
  { allocations: [], materialComplete: true, purchaseFingerprints: {} },
  { allocations: [null as unknown as MaterialAllocation] },
  { saleCostCoverage: { coveredBaseCents: 10000, evidence: 'Evidencia documental sintética', scope: 'ALL_COSTS_OF_SALE_SLICE' as const } },
  { saleCostCoverage: { coveredBaseCents: 20001, evidence: 'Evidencia documental sintética', scope: 'ALL_COSTS_OF_SALE_SLICE' as const } }]) {
  const input = freeze({ ...plan, ...patch }), snapshot = structuredClone(input);
  assert.deepEqual(outcome(() => after.api.validateMaterialPlan(input)), outcome(() => before.api.validateMaterialPlan(input)));
  assert.deepEqual(input, snapshot); checked++;
}
// A different call must observe changed source data; no object/global/persistent cache.
const mutable = pilot();
const first = after.api.buildInstallationMaterialPilot(mutable);
mutable.purchases[0].reservedCents = 1;
const second = after.api.buildInstallationMaterialPilot(mutable);
assert.deepEqual(second, before.api.buildInstallationMaterialPilot(mutable));
assert.notEqual(first.references.analyticalHash, second.references.analyticalHash);
assert.equal(second.pilot15[0].costCents, null);

const perfSales = Array.from({ length: 160 }, (_, i) => sale(`s-${i}`, { rawLines: JSON.stringify([
  line({ descripcion: `Switch industrial ${i}`, referencia: `SECTOR-${i}-A` }),
  line({ descripcion: `Camera rack ${i}`, referencia: `SECTOR-${i}-B` }),
  line({ descripcion: `Antena cable ${i}`, referencia: `SECTOR-${i}-C` })]), baseCents: 60000 }));
const perfPurchases = Array.from({ length: 80 }, (_, i) => purchase(`p-${i}`, { rawLines: JSON.stringify([
  line({ descripcion: `Switch industrial ${i}`, referencia: `SECTOR-${i}-A`, precio: 60, importe: 120 }),
  line({ descripcion: `Camera rack ${i}`, referencia: `SECTOR-${i}-B`, precio: 60, importe: 120 }),
  line({ descripcion: `Antena cable ${i}`, referencia: `SECTOR-${i}-C`, precio: 60, importe: 120 })]), baseCents: 36000 }));
const perfInput = freeze(pilot(perfSales, perfPurchases));
const countedBefore = load(beforeSource, true), countedAfter = load(afterSource, true);
assert.deepEqual(countedAfter.api.buildInstallationMaterialPilot(perfInput), countedBefore.api.buildInstallationMaterialPilot(perfInput));
assert.ok(countedAfter.calls.similarity < countedBefore.calls.similarity, 'index skips impossible pairs');
assert.ok(countedAfter.calls.units < countedBefore.calls.units, 'quantity parsing is reused');
assert.ok(countedAfter.calls.exactJson < countedBefore.calls.exactJson, 'source parsing is reused');
assert.ok(countedAfter.calls.purchaseBlocks < countedBefore.calls.purchaseBlocks, 'blocks are per purchase');
const samplesBefore: number[] = [], samplesAfter: number[] = [];
for (let i = 0; i < 5; i++) {
  for (const item of i % 2 ? [after, before] : [before, after]) {
    const start = performance.now(); item.api.buildInstallationMaterialPilot(perfInput);
    (item === before ? samplesBefore : samplesAfter).push(performance.now() - start);
  }
}
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const beforeMs = median(samplesBefore), afterMs = median(samplesAfter);
console.log(JSON.stringify({ ok: true, baseline: '39a82959', fixturesChecked: checked,
  performance: { sales: perfSales.length, purchases: perfPurchases.length, samplesBefore, samplesAfter,
    medianBeforeMs: beforeMs, medianAfterMs: afterMs, speedup: beforeMs / afterMs,
    reductionPct: (1 - afterMs / beforeMs) * 100 },
  work: { before: countedBefore.calls, after: countedAfter.calls },
  parity: 'full DTO, ordered candidates, costs/nulls, metadata, hashes, errors and input immutability',
  scope: 'offline synthetic; no build or native STAGE claim' }, null, 2));
