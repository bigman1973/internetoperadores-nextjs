import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { array, type Mode, type Report, type Row } from '../app/admin/rentabilidad/view-model';
import { clientTipo, rowTotals } from '../app/admin/rentabilidad/io-model';
import { clientPresentation, selectionPresentation, visibleContracts } from '../app/admin/rentabilidad/contract-selection';
import { clientCostInDraxtonGroup, hasProportionalCost } from '../app/admin/rentabilidad/product-cost-attribution';
import { reconciliationDisplayClients } from '../app/admin/rentabilidad/ReconciliationDetails';

/**
 * Causal, offline and callback-only: extract the REAL first useMemo of Clientes
 * with the TypeScript AST, then execute it in a fresh, closed VM context with
 * the real pure helpers. No React mount, network, SQL, browser, build or Git.
 *
 * Instrumentation wraps ONLY the two DIRECT presentation calls in the callback.
 * clientPresentation's lexical selectionPresentation is deliberately NOT
 * intercepted: its one known internal selection is accounted as +1 per direct
 * clientPresentation. Internal reconciliationDisplayClients selections are also
 * unobserved and excluded from this per-client presentation count (same helper
 * and input on both sides). These are deterministic call counts, NOT timings,
 * HTTP/Flight measurements, React memo-hit claims or end-to-end latency claims.
 *
 * The original oracle below is a fixed literal supplied independently of the
 * candidate. It is never regenerated or rewritten from the runtime source.
 */
const ORIGINAL_CALLBACK = `() => reconciliationDisplayClients(report, array(report.clients), mode).map((c, index) => {
    const selected = visibleContracts(array(c.contracts), { product: prod, category }, array(report.productCatalog));
    const contracts = selected.map(x => x.contract), visibleClient = { ...c, contracts };
    const presentation = selectionPresentation(contracts, mode);
    const monthlyKnown = mode === 'real' && !contracts.some(k => k.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE');
    const t = scoped ? presentation : monthlyKnown ? clientPresentation(c, mode) : rowTotals(c, mode);
    const hasRed = mode === 'real' && contracts.some(k => k.product === 'Red propia');
    const group = clientCostInDraxtonGroup(report, visibleClient, mode);
    return { c, selected, code: String(c.clientCode ?? \`sin-codigo-\${index}\`), name: String(c.clientName), tipo: clientTipo(c), n: contracts.length,
      i: t.income, co: group && t.cost === 0 ? null : t.cost, m: group ? null : monthlyKnown || hasRed ? presentation.margin : t.margin,
      mp: group || hasRed && t.income === 0 ? null : monthlyKnown || hasRed ? presentation.marginPct : t.marginPct,
      est: t.estimated, group, presentation: !scoped && monthlyKnown ? t as ReturnType<typeof clientPresentation> : presentation,
      hasRed, monthlyKnown, noIncome: hasRed && t.income === 0, logicalGroup: c.reconciliationLogicalGroup === true,
      proportional: mode === 'real' && hasProportionalCost(visibleClient) };
  }).filter(r => r.n)`;

const RUNTIME_PATH = resolve(__dirname, '../app/admin/rentabilidad/RentabilidadClient.tsx');
const runtimeText = readFileSync(RUNTIME_PATH, 'utf8');
const runtimeAst = ts.createSourceFile(RUNTIME_PATH, runtimeText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function descendants<T extends ts.Node>(root: ts.Node, guard: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node) => { if (guard(node)) found.push(node); ts.forEachChild(node, visit); };
  visit(root);
  return found;
}
const clientesNodes = runtimeAst.statements.filter((node): node is ts.FunctionDeclaration =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'Clientes');
assert.equal(clientesNodes.length, 1, 'one actual Clientes declaration, never a handwritten candidate');
const memoCalls = descendants(clientesNodes[0], ts.isCallExpression).filter(call =>
  ts.isIdentifier(call.expression) && call.expression.text === 'useMemo');
assert.ok(memoCalls.length > 0, 'Clientes has a first useMemo');
const firstMemo = memoCalls[0];
assert.ok(ts.isVariableDeclaration(firstMemo.parent) && ts.isIdentifier(firstMemo.parent.name)
  && firstMemo.parent.name.text === 'all', 'extract only the actual first all derivation');
assert.ok(ts.isArrowFunction(firstMemo.arguments[0]), 'first useMemo receives an arrow');
const CANDIDATE_CALLBACK = firstMemo.arguments[0].getText(runtimeAst);
const dependencies = firstMemo.arguments[1];
assert.ok(dependencies && ts.isArrayLiteralExpression(dependencies));
assert.equal(dependencies.elements.map(node => node.getText(runtimeAst)).join(','), 'report,mode,prod,category,scoped');

type Calls = { selection: number; client: number };
type DerivedRow = Row & { c: Row; selected: { contract: Row; index: number }[] };
type Execution = { rows: DerivedRow[]; calls: Calls; selectionArgs: Row[][]; clientArgs: Row[] };

function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) deepFreeze(descriptor.value, seen);
    }
    Object.freeze(value);
  }
  return value;
}
function assertDeepFrozen(value: unknown, seen = new Set<object>()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  assert.ok(Object.isFrozen(value), 'every input object/array is frozen');
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && 'value' in descriptor) assertDeepFrozen(descriptor.value, seen);
  }
}
function compileCallback(callback: string, filename: string) {
  const compiled = ts.transpileModule(`(${callback})()`, {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    reportDiagnostics: true,
  });
  assert.equal((compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const script = new vm.Script(compiled.outputText, { filename });
  return (report: Report, mode: Mode, prod = '', category = ''): Execution => {
    const before = JSON.stringify(report);
    deepFreeze(report);
    assertDeepFrozen(report);
    const calls: Calls = { selection: 0, client: 0 };
    const selectionArgs: Row[][] = [], clientArgs: Row[] = [];
    const bindings = Object.assign(Object.create(null), {
      report, mode, prod, category, scoped: !!prod || !!category,
      array, visibleContracts, rowTotals, clientTipo, clientCostInDraxtonGroup,
      hasProportionalCost, reconciliationDisplayClients,
      selectionPresentation: (contracts: Row[], selectedMode: Mode) => {
        calls.selection++;
        selectionArgs.push(contracts);
        return selectionPresentation(contracts, selectedMode);
      },
      clientPresentation: (client: Row, selectedMode: Mode) => {
        calls.client++;
        clientArgs.push(client);
        return clientPresentation(client, selectedMode);
      },
    });
    const context = vm.createContext(bindings, { codeGeneration: { strings: false, wasm: false } });
    try {
      const rows = script.runInContext(context, { timeout: 2_000 }) as DerivedRow[];
      return { rows, calls, selectionArgs, clientArgs };
    } finally {
      assert.equal(JSON.stringify(report), before, 'input JSON remains unchanged, including on errors');
      assertDeepFrozen(report);
    }
  };
}
const runOriginal = compileCallback(ORIGINAL_CALLBACK, 'clientes-original-literal.ts');
const runCandidate = compileCallback(CANDIDATE_CALLBACK, 'clientes-first-useMemo-runtime.ts');

function tokens(source: string): string[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, source);
  const result: string[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    result.push(`${kind}:${scanner.getTokenText()}`);
  }
  return result;
}
function callbackHunk(source: string) {
  const ast = ts.createSourceFile('callback.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const maps = descendants(ast, ts.isCallExpression).filter(call =>
    ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'map'
    && ts.isCallExpression(call.expression.expression)
    && ts.isIdentifier(call.expression.expression.expression)
    && call.expression.expression.expression.text === 'reconciliationDisplayClients');
  assert.equal(maps.length, 1);
  const mapper = maps[0].arguments[0];
  assert.ok(ts.isArrowFunction(mapper) && ts.isBlock(mapper.body));
  const statements = mapper.body.statements;
  assert.ok(statements.length > 5);
  const hunk = statements.slice(2, 5);
  assert.ok(hunk.every(ts.isVariableStatement), 'exactly three declaration statements');
  const start = hunk[0].getStart(ast), end = hunk[2].getEnd();
  return { hunk: source.slice(start, end), outside: source.slice(0, start) + '\n;\n' + source.slice(end) };
}

test('AST: only the exact three-declaration callback hunk differs from the fixed original', () => {
  const original = callbackHunk(ORIGINAL_CALLBACK), candidate = callbackHunk(CANDIDATE_CALLBACK);
  assert.deepEqual(tokens(candidate.hunk), tokens(`
    const monthlyKnown = mode === 'real' && !contracts.some(k => k.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE');
    const presentation = !scoped && monthlyKnown ? clientPresentation(c, mode) : selectionPresentation(contracts, mode);
    const t = scoped || monthlyKnown ? presentation : rowTotals(c, mode);
  `));
  assert.deepEqual(tokens(candidate.outside), tokens(original.outside), 'all other callback tokens, branches and fields remain literal');
  // This assertion is callback-scoped, not proof of the diff scope of the whole file.
});

function amounts(income: number | null, cost: number | null): Row {
  const margin = income === null || cost === null ? null : income - cost;
  return { income, rawIncome: income, cost, rawCost: cost, estimatedCost: 0,
    margin, marginPct: income && margin !== null ? 100 * margin / income : null, status: 'REAL' };
}
function contract(code: string, product: string, income: number | null, cost: number | null, extra: Row = {}): Row {
  return { contractCode: code, product, ...amounts(income, cost), ...extra };
}
function client(code: string | undefined, contracts: Row[], extra: Row = {}): Row {
  return { clientCode: code, clientName: `Synthetic ${code ?? 'missing'}`, ...amounts(901, 77), contracts, ...extra };
}
function report(clients: Row[], extra: Row = {}): Report {
  return { period: '2026-11', mode: 'real', products: [], monthly: [], clients, comparison: [], alerts: [],
    rules: [], externalCosts: [], runs: [], notices: [], snapshots: [], productCatalog: [], ...extra } as Report;
}
function rowBy(rows: DerivedRow[], code: string): DerivedRow {
  const found = rows.find(row => row.code === code);
  assert.ok(found, `expected row ${code}`);
  return found;
}
function assertIdentities(rows: DerivedRow[], input: Report) {
  for (const row of rows) {
    if (!row.logicalGroup) {
      assert.ok(input.clients.some(c => c === row.c), 'ordinary c retains exact input identity, not a DTO clone');
      assert.strictEqual(row.c, input.clients.find(c => c === row.c));
    } else {
      assert.equal(row.c.reconciliationLogicalGroup, true);
      for (const member of array(row.c.reconciliationMembers)) {
        const original = input.clients.find(c => c === member);
        assert.ok(original, 'logical membership preserves original legal-client identity');
        assert.strictEqual(member, original);
        assert.notStrictEqual(row.c, original, 'logical c is a display row, not a replaced legal identity');
      }
    }
    for (const selected of row.selected) {
      assert.strictEqual(selected.contract, row.c.contracts[selected.index], 'selected.contract is the exact c.contracts[index] object');
      assert.strictEqual(selected.contract.costSources, row.c.contracts[selected.index].costSources, 'source references survive selection');
    }
  }
}

type Scenario = {
  name: string; input: Report; display: number; monthlyUnscoped: number;
  mode?: Mode; prod?: string; category?: string;
  verify?: (rows: DerivedRow[], input: Report) => void;
};

const monthlyReport = report([
  client('aggregate', [contract('a-zoom', 'Zoom', 100, 40), contract('a-acens', 'Acens', 60, 10)], {
    ...amounts(1000, 90), rawEstimatedCost: 5, status: 'ESTIMADO',
  }),
  client('unknown', [contract('u-null', 'Zoom', null, null, { costPending: true, pendingCost: true }),
    contract('u-known', 'Acens', 40, 8)], { ...amounts(null, null), incomePending: true }),
  client('zero', [contract('z-red', 'Red propia', 0, 0, { redCostBasis: 'VALIDATED_ZERO' })], amounts(0, 0)),
  client('credit', [contract('c-credit', 'Acens', -30, -10)], amounts(-100, -5)),
  client('estimated', [contract('e-est', 'Zoom', 50, 10, { rawEstimatedCost: 3, status: 'ESTIMADO', costPending: true })],
    { ...amounts(100, 20), rawEstimatedCost: 7 }),
  client(undefined, [contract('missing-code', 'Acens', 10, 2)], { clientName: undefined }),
]);

const redReport = report([
  client('no-matrix', [contract('nm', 'Red propia', 80, 0, { redCostBasis: 'NO_MATRIX' })], amounts(80, 0)),
  client('pending', [contract('pend', 'Red propia', 45, 0, { redCostBasis: 'PENDING', pendingCost: true })], amounts(45, 0)),
  client('validated', [contract('valid', 'Red propia', 30, 0, { redCostBasis: 'VALIDATED_ZERO' })], amounts(30, 0)),
  client('documentary', [contract('doc', 'Red propia', 70, 15, { redCostBasis: 'PENDING',
    costSources: [{ source: 'synthetic:documentary', reconciliation: true, status: 'REAL', amount: 15 }] })], amounts(70, 15)),
]);

const principal = contract('principal', 'Red propia', 100, 30, { redCostBasis: 'ALLOCATED', costSources: [{
  source: 'synthetic:principal', reconciliation: true, status: 'REAL', amount: 30,
  provenance: [{ contractCode: 'principal', provenanceContractCodes: ['provenance'] }],
}] });
const provenance = contract('provenance', 'Red propia', 40, 0, { redCostBasis: 'PENDING', pendingCost: true });
const sourceReport = report([client('source', [principal, provenance], amounts(140, 30))]);
const destination = { recipientKey: 'synthetic:duo', groupKey: 'duo', groupName: 'Synthetic logical duo',
  clientCodes: ['L1', 'L2'], contractCode: 'principal', provenanceContractCodes: ['provenance'], amountCents: '3000' };
const logicalReport = report([
  client('L1', [principal], amounts(100, 30)), client('L2', [provenance], amounts(40, 0)),
  client('outside', [contract('out', 'Acens', 25, 5)], amounts(25, 5)),
], { reconciliationGroups: [{ groupKey: 'duo', groupName: 'Synthetic logical duo', clientCodes: ['L1', 'L2'],
  reconciliation: { destinations: [destination] } }] });

const draxtonReport = report([
  client('draxton', [contract('5125', 'Servicios IT', 100, 0), contract('d-zoom', 'Zoom', 20, 5)], amounts(120, 0)),
], { summary: { draxtonGroup: { cost: 300 } } });
const telecomReport = report([
  client('6004', [contract('5757', 'Draxton telecomunicaciones', 50, 0, { clientCode: '06004' })], amounts(50, 0)),
], { businessBlocks: { selected: { blocks: [{ id: 'DRAXTON_RECURRENTE', knownCost: 250 }] } },
  comparison: [{ contractId: 'a3764dad-2b78-4444-aed7-375e8fe1fc73', contractCode: 'DRX-TELCO 2026' }] });

const nativeReport = report([
  client('monthly', [contract('m-normal', 'Zoom', 10, 2)], amounts(50, 7)),
  client('native', [contract('n-native', 'Acens', 120, 45, { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE',
    rawCost: 999, estimatedCost: 100, margin: 11, marginPct: 9.17 })], {
    ...amounts(800, 200), financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', margin: 33.33, marginPct: 4.17,
  }),
]);
const mixedReport = report([client('mixed', [
  contract('mix-native', 'Acens', 120, 45, { financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE', margin: 11, marginPct: 9.17 }),
  contract('mix-monthly', 'Zoom', 30, 10),
], { ...amounts(1000, 333), margin: 667, marginPct: 66.7 })]);
const filterReport = report([client('filter', [
  contract('f-acens', 'Acens', 10, 2),
  contract('f-zoom', 'Zoom', 20, 5, { costSources: [{ method: 'peso en ingreso del producto', amount: 5 }] }),
  contract('f-special', 'Synthetic custom product', 30, 6),
  contract('f-red', 'Red propia', 40, 0, { redCostBasis: 'VALIDATED_ZERO' }),
], amounts(1000, 77))], { productCatalog: [
  { key: 'Zoom', categoria: 'HOSTING' }, { product: 'Synthetic custom product', category: 'INTERNET' },
] });

const duplicateA = client('DUP', [contract('dup-a', 'Zoom', 10, 1)], amounts(10, 1));
const duplicateB = client('DUP', [contract('dup-b', 'Acens', 20, 2)], amounts(20, 2));
const bulkClients = Array.from({ length: 73 }, (_, index) => client(`bulk-${index % 7}`,
  [contract(`bulk-contract-${index}`, index % 2 ? 'Zoom' : 'Acens', index + 1, 1)], amounts(index + 1000, index + 2)));

const scenarios: Scenario[] = [
  { name: 'real monthly: aggregate differs, null/unknown/zero/credits/estimates and missing code', input: monthlyReport, display: 6, monthlyUnscoped: 6,
    verify(rows) {
      const aggregate = rowBy(rows, 'aggregate');
      assert.equal(aggregate.i, 1000); assert.equal(aggregate.co, 95); assert.equal(aggregate.m, 110);
      assert.notEqual(aggregate.m, aggregate.i - aggregate.co, 'accredited margin is NOT aggregate income minus cost');
      assert.equal(aggregate.est, true); assert.equal(aggregate.presentation.costEst, 5);
      const unknown = rowBy(rows, 'unknown');
      assert.equal(unknown.i, 40); assert.equal(unknown.co, 8); assert.equal(unknown.m, 32);
      assert.equal(unknown.presentation.incomePending, 1); assert.equal(unknown.presentation.pendingCosts, 1);
      const zero = rowBy(rows, 'zero'); assert.equal(zero.i, 0); assert.equal(zero.co, 0); assert.equal(zero.mp, null); assert.equal(zero.noIncome, true);
      const credit = rowBy(rows, 'credit'); assert.equal(credit.i, -100); assert.equal(credit.co, -5); assert.equal(credit.m, -20);
      const estimated = rowBy(rows, 'estimated'); assert.equal(estimated.co, 27); assert.equal(estimated.m, 37); assert.equal(estimated.est, true);
      assert.equal(rowBy(rows, 'sin-codigo-5').name, 'undefined');
    } },
  { name: 'real monthly: every amount unknown stays null, never synthetic zero',
    input: report([client('all-unknown', [contract('all-null', 'Zoom', null, null)], amounts(null, null))]), display: 1, monthlyUnscoped: 1,
    verify(rows) { const row = rows[0]; assert.equal(row.i, null); assert.equal(row.co, null); assert.equal(row.m, null); assert.equal(row.mp, null); } },
  { name: 'Red propia: NO_MATRIX, PENDING, VALIDATED_ZERO and documentary allocation', input: redReport, display: 4, monthlyUnscoped: 4,
    verify(rows) {
      assert.equal(rowBy(rows, 'no-matrix').presentation.missingMatrix, 1); assert.equal(rowBy(rows, 'no-matrix').m, 0);
      assert.equal(rowBy(rows, 'pending').m, null); assert.equal(rowBy(rows, 'pending').presentation.pendingCosts, 1);
      assert.equal(rowBy(rows, 'validated').m, 30); assert.equal(rowBy(rows, 'validated').mp, 100);
      assert.equal(rowBy(rows, 'documentary').m, 55); assert.equal(rowBy(rows, 'documentary').presentation.knownContracts, 1);
      assert.equal(rowBy(rows, 'documentary').presentation.pendingCosts, 0);
    } },
  { name: 'principal/provenance consumes provider cost once without altering source identity', input: sourceReport, display: 1, monthlyUnscoped: 1,
    verify(rows) {
      const row = rows[0]; assert.equal(row.i, 140); assert.equal(row.co, 30); assert.equal(row.m, 110);
      assert.equal(row.presentation.knownContracts, 2); assert.equal(row.presentation.pendingCosts, 1);
      assert.strictEqual(row.selected[0].contract, principal); assert.strictEqual(row.selected[1].contract, provenance);
      assert.strictEqual(row.selected[0].contract.costSources[0], principal.costSources[0]);
    } },
  { name: 'logical group: explicit membership, principal/provenance clones and original legal identities', input: logicalReport, display: 2, monthlyUnscoped: 2,
    verify(rows, input) {
      assert.equal(rows.length, 2);
      const logical = rowBy(rows, 'reconciliation-group:duo');
      assert.equal(logical.logicalGroup, true); assert.equal(logical.i, 140); assert.equal(logical.co, 30); assert.equal(logical.m, 110);
      assert.strictEqual(logical.c.reconciliationMembers[0], input.clients[0]);
      assert.strictEqual(logical.c.reconciliationMembers[1], input.clients[1]);
      assert.notStrictEqual(logical.selected[0].contract, principal);
      assert.notStrictEqual(logical.selected[1].contract, provenance);
      assert.equal(logical.selected[0].contract.reconciliation.destinations[0].role, 'principal');
      assert.equal(logical.selected[1].contract.reconciliation.destinations[0].role, 'provenance');
    } },
  { name: 'logical group survives scoped selection with the same explicit members', input: logicalReport, display: 2, monthlyUnscoped: 0, prod: 'Red propia',
    verify(rows) { assert.equal(rows.length, 1); assert.equal(rows[0].logicalGroup, true); assert.equal(rows[0].n, 2); } },
  { name: 'overlapping memberships fail closed rather than merging clients', input: report(logicalReport.clients, {
    reconciliationGroups: [{ groupKey: 'a', groupName: 'A', clientCodes: ['L1', 'L2'] },
      { groupKey: 'b', groupName: 'B', clientCodes: ['L2', 'outside'] }],
  }), display: 3, monthlyUnscoped: 3, verify(rows) { assert.ok(rows.every(r => !r.logicalGroup)); } },
  { name: 'Draxton IT aggregate: zero cost becomes unknown, margin excluded', input: draxtonReport, display: 1, monthlyUnscoped: 1,
    verify(rows) { assert.equal(rows[0].group, true); assert.equal(rows[0].co, null); assert.equal(rows[0].m, null); assert.equal(rows[0].mp, null); } },
  { name: 'Draxton IT filtered in: group marker retained', input: draxtonReport, display: 1, monthlyUnscoped: 0, prod: 'Servicios IT',
    verify(rows) { assert.equal(rows[0].group, true); assert.equal(rows[0].n, 1); assert.equal(rows[0].co, null); } },
  { name: 'Draxton IT filtered out: only visible contracts determine group', input: draxtonReport, display: 1, monthlyUnscoped: 0, prod: 'Zoom',
    verify(rows) { assert.equal(rows[0].group, false); assert.equal(rows[0].co, 5); assert.equal(rows[0].m, 15); assert.equal(rows[0].selected[0].index, 1); } },
  { name: 'Draxton telecom: documented service identity and selected business block', input: telecomReport, display: 1, monthlyUnscoped: 1,
    verify(rows) { assert.equal(rows[0].group, true); assert.equal(rows[0].m, null); } },
  { name: 'product filter retains original index and proportional provenance', input: filterReport, display: 1, monthlyUnscoped: 0, prod: 'Zoom',
    verify(rows) { assert.equal(rows[0].i, 20); assert.equal(rows[0].co, 5); assert.equal(rows[0].n, 1); assert.equal(rows[0].selected[0].index, 1); assert.equal(rows[0].proportional, true); } },
  { name: 'category filter uses real product catalog override', input: filterReport, display: 1, monthlyUnscoped: 0, category: 'HOSTING',
    verify(rows) { assert.equal(rows[0].n, 2); assert.equal(rows[0].i, 30); assert.equal(rows[0].selected[0].index, 0); assert.equal(rows[0].selected[1].index, 1); } },
  { name: 'product and category matching intersection', input: filterReport, display: 1, monthlyUnscoped: 0, prod: 'Zoom', category: 'HOSTING',
    verify(rows) { assert.equal(rows[0].n, 1); assert.equal(rows[0].i, 20); } },
  { name: 'product and category mismatching intersection removes row only after mapping', input: filterReport, display: 1, monthlyUnscoped: 0, prod: 'Zoom', category: 'INTERNET',
    verify(rows) { assert.equal(rows.length, 0); } },
  { name: 'special Red propia category does not invent general catalog membership', input: filterReport, display: 1, monthlyUnscoped: 0, category: 'Red propia',
    verify(rows) { assert.equal(rows[0].n, 1); assert.equal(rows[0].selected[0].index, 3); assert.equal(rows[0].proportional, false); } },
  { name: 'contratado retains aggregate totals and performs no monthly client derivation', input: monthlyReport, display: 6, monthlyUnscoped: 0, mode: 'contratado',
    verify(rows) { assert.equal(rows[0].monthlyKnown, false); assert.equal(rows[0].hasRed, false); assert.equal(rows[0].group, false); assert.equal(rows[0].est, false); } },
  { name: 'contratado scoped totals use only selection with no proportional flag', input: filterReport, display: 1, monthlyUnscoped: 0, mode: 'contratado', prod: 'Zoom',
    verify(rows) { assert.equal(rows[0].i, 20); assert.equal(rows[0].proportional, false); } },
  { name: 'contratado does not collapse real reconciliation logical groups', input: logicalReport, display: 3, monthlyUnscoped: 0, mode: 'contratado',
    verify(rows) { assert.equal(rows.length, 3); assert.ok(rows.every(r => !r.logicalGroup)); } },
  { name: 'native ledger preserves canonical native totals beside monthly clients', input: nativeReport, display: 2, monthlyUnscoped: 1,
    verify(rows) { const row = rowBy(rows, 'native'); assert.equal(row.monthlyKnown, false); assert.equal(row.i, 800); assert.equal(row.co, 200); assert.equal(row.m, 33.33); assert.equal(row.mp, 4.17); } },
  { name: 'native ledger scoped selection retains canonical contract margin', input: nativeReport, display: 2, monthlyUnscoped: 0, prod: 'Acens',
    verify(rows) { assert.equal(rows.length, 1); assert.equal(rows[0].i, 120); assert.equal(rows[0].co, 45); assert.equal(rows[0].m, 11); assert.equal(rows[0].monthlyKnown, false); } },
  { name: 'mixed native/monthly contracts prevent monthly aggregate reinterpretation', input: mixedReport, display: 1, monthlyUnscoped: 0,
    verify(rows) { assert.equal(rows[0].monthlyKnown, false); assert.equal(rows[0].i, 1000); assert.equal(rows[0].co, 333); assert.equal(rows[0].m, 667); } },
  { name: 'filtering native contract out re-evaluates monthly eligibility on visible subset', input: mixedReport, display: 1, monthlyUnscoped: 0, prod: 'Zoom',
    verify(rows) { assert.equal(rows[0].monthlyKnown, true); assert.equal(rows[0].i, 30); assert.equal(rows[0].m, 20); } },
  { name: 'empty report has zero derivations', input: report([]), display: 0, monthlyUnscoped: 0,
    verify(rows) { assert.equal(rows.length, 0); } },
  { name: 'array helper tolerates absent clients and non-array catalog', input: report([], { clients: undefined, productCatalog: { not: 'an array' } }), display: 0, monthlyUnscoped: 0,
    verify(rows) { assert.equal(rows.length, 0); } },
  { name: 'empty client still maps once before n filter', input: report([client('empty', [])]), display: 1, monthlyUnscoped: 1,
    verify(rows) { assert.equal(rows.length, 0); } },
  { name: 'duplicate client codes and repeated object identity are not deduplicated', input: report([duplicateA, duplicateB, duplicateA]), display: 3, monthlyUnscoped: 3,
    verify(rows) { assert.equal(rows.length, 3); assert.strictEqual(rows[0].c, duplicateA); assert.strictEqual(rows[1].c, duplicateB); assert.strictEqual(rows[2].c, duplicateA); } },
  { name: 'more than forty clients derive all seventy-three rows, including duplicate codes', input: report(bulkClients), display: 73, monthlyUnscoped: 73,
    verify(rows) { assert.equal(rows.length, 73); assert.strictEqual(rows[72].c, bulkClients[72]); assert.equal(rows[72].i, 1072); } },
  { name: 'real clientTipo classifies public name and private document with original c', input: report([
    client('public', [contract('public-k', 'Zoom', 10, 2)], { clientName: 'Ajuntament Synthetic' }),
    client('private', [contract('private-k', 'Zoom', 10, 2, { clientCif: '12345678Z' })]),
  ]), display: 2, monthlyUnscoped: 2, verify(rows) { assert.equal(rows[0].tipo, 'P'); assert.equal(rows[1].tipo, 'R'); } },
];

for (const scenario of scenarios) {
  test(`causal equivalence + counts: ${scenario.name}`, () => {
    const input = deepFreeze(scenario.input), before = JSON.stringify(input);
    const args = [input, scenario.mode ?? 'real', scenario.prod ?? '', scenario.category ?? ''] as const;
    const original = runOriginal(...args), candidate = runCandidate(...args);
    // Complete JSON equality avoids cross-realm prototype mismatches. Identity is
    // intentionally checked separately and strictly, not erased by serialization.
    assert.equal(JSON.stringify(candidate.rows), JSON.stringify(original.rows), 'complete rows match the independent original literal');
    assertIdentities(original.rows, input);
    assertIdentities(candidate.rows, input);
    for (let index = 0; index < candidate.rows.length; index++) {
      const row = candidate.rows[index], baseline = original.rows[index];
      if (!row.logicalGroup) assert.strictEqual(row.c, baseline.c);
      else assert.notStrictEqual(row.c, baseline.c, 'each reconciliation call creates its own logical display object');
      for (let k = 0; k < row.selected.length; k++) {
        if (!row.logicalGroup) assert.strictEqual(row.selected[k].contract, baseline.selected[k].contract);
      }
    }
    assert.deepEqual(original.calls, { selection: scenario.display, client: scenario.monthlyUnscoped });
    assert.deepEqual(candidate.calls, { selection: scenario.display - scenario.monthlyUnscoped, client: scenario.monthlyUnscoped });
    const originalKnownDerivations = original.calls.selection + original.calls.client;
    const candidateKnownDerivations = candidate.calls.selection + candidate.calls.client;
    assert.equal(originalKnownDerivations, scenario.display + scenario.monthlyUnscoped, 'includes one lexical internal selection per direct client helper');
    assert.equal(candidateKnownDerivations, scenario.display, 'one known presentation selection derivation per mapped display client');
    assert.equal(originalKnownDerivations - candidateKnownDerivations, scenario.monthlyUnscoped, 'only redundant monthly unscoped derivations removed');
    for (const calledClient of candidate.clientArgs) {
      const ownRow = candidate.rows.find(row => row.c === calledClient);
      if (ownRow) assert.strictEqual(ownRow.c, calledClient, 'direct client helper receives the exact c object');
      else assert.equal(array(calledClient.contracts).length, 0, 'only empty rows can disappear after an unscoped client call');
    }
    assert.equal(candidate.selectionArgs.length, candidate.calls.selection);
    scenario.verify?.(candidate.rows, input);
    assert.equal(JSON.stringify(input), before);
    assertDeepFrozen(input);
  });
}

test('negative: actual client/selection helper coercion errors propagate unchanged and inputs stay frozen', () => {
  for (const prod of ['', 'Zoom']) {
    const sentinel = new Error(`synthetic-real-presentation-error:${prod || 'unscoped'}`);
    const poisonousIncome = { valueOf() { throw sentinel; } };
    const badContract = contract('throws', 'Zoom', 10, 2, { income: poisonousIncome, rawIncome: poisonousIncome });
    const input = deepFreeze(report([client('throws', [badContract])]));
    const before = JSON.stringify(input);
    assert.throws(() => runOriginal(input, 'real', prod), error => error === sentinel);
    assert.throws(() => runCandidate(input, 'real', prod), error => error === sentinel);
    assert.equal(JSON.stringify(input), before);
    assertDeepFrozen(input);
  }
});

test('negative: actual visibleContracts and native rowTotals errors are not swallowed', () => {
  const visibleError = new Error('synthetic-visibleContracts-error');
  const product = { toString() { throw visibleError; } };
  const visibleInput = deepFreeze(report([client('visible-throws', [contract('bad-product', 'Zoom', 10, 2, { product })])]));
  for (const run of [runOriginal, runCandidate]) assert.throws(() => run(visibleInput, 'real'), error => error === visibleError);
  const totalsError = new Error('synthetic-native-rowTotals-error');
  const income = { valueOf() { throw totalsError; } };
  const nativeInput = deepFreeze(report([client('native-throws', [contract('good-native', 'Zoom', 10, 2, {
    financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE',
  })], { income, financialProjection: 'NATIVE_INVOICE_LEDGER_ONCE' })]));
  for (const run of [runOriginal, runCandidate]) assert.throws(() => run(nativeInput, 'real'), error => error === totalsError);
});

test('fresh report: same code, new reference and changed aggregate must rederive; no callback-result memo', () => {
  const first = deepFreeze(report([client('same-code', [contract('same-contract', 'Zoom', 10, 2)], amounts(101, 11))]));
  const fresh = deepFreeze(report([client('same-code', [contract('same-contract', 'Zoom', 30, 4)], amounts(909, 99))]));
  const firstJson = JSON.stringify(first), freshJson = JSON.stringify(fresh);
  const before = runCandidate(first, 'real'), after = runCandidate(fresh, 'real'), again = runCandidate(first, 'real');
  for (const execution of [before, after, again]) assert.deepEqual(execution.calls, { selection: 0, client: 1 });
  assert.notStrictEqual(first, fresh);
  assert.strictEqual(before.rows[0].c, first.clients[0]);
  assert.strictEqual(after.rows[0].c, fresh.clients[0]);
  assert.equal(before.rows[0].i, 101); assert.equal(after.rows[0].i, 909);
  assert.equal(before.rows[0].m, 8); assert.equal(after.rows[0].m, 26);
  assert.notEqual(JSON.stringify(before.rows), JSON.stringify(after.rows));
  assert.equal(JSON.stringify(again.rows), JSON.stringify(before.rows));
  assert.equal(JSON.stringify(after.rows), JSON.stringify(runOriginal(fresh, 'real').rows));
  assert.equal(JSON.stringify(first), firstJson); assert.equal(JSON.stringify(fresh), freshJson);
  // Fresh contexts invoke the extracted callback; this does not test React's
  // useMemo lifecycle, dependencies changing in a mounted component, or cache hits.
});
