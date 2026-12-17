import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import ts from 'typescript';
import { normalize as norm, canonicalProduct, classifyContract } from '../lib/rentabilidad/engine';
import { moneyToCents, sourceHash } from '../lib/rentabilidad/types';
import { reconciliationContractCandidates } from '../lib/rentabilidad/reconciliation';
import type { ReconciliationContract } from '../lib/rentabilidad/reconciliation-types';

// Complete original function from git show 443f3db4:lib/rentabilidad/reconciliation.ts.
// Only its name/export changes. All dependencies are real production imports,
// including engine.normalize, whose implementation is identical to private norm.
// No database, network, application sessions, environment edits or private corpus.
function originalReconciliationContractCandidates(versions: any[], sales: any[], months: string[], tariffRules: any[] = []): ReconciliationContract[] {
  const result=new Map<string,ReconciliationContract>();
  for(const month of months){
    const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10),by=new Map<string,any>();
    for(const v of versions){const p=v.payload??v,code=String(p.contractCode??p.codigoContratoIsp??v.key??'');if(!code)continue;const effective=p.effectiveFrom??p.vigenteDesde??'0000-00';if(String(effective).slice(0,7)>month)continue;const old=by.get(code),op=old?.payload??old;if(!old||effective>(op.effectiveFrom??op.vigenteDesde??'0000-00')||effective===(op.effectiveFrom??op.vigenteDesde??'0000-00')&&Number(v.version??0)>Number(old.version??0))by.set(code,v);}
    for(const [code,v]of by){const p=v.payload??v,start=String(p.startDate??p.fechaAlta??p.fechaInicio??'').slice(0,10)||null,end=String(p.endDate??p.fechaBaja??p.fechaFin??'').slice(0,10)||null,state=norm(p.estadoOriginal??p.estado),active=p.active??p.activo??!['baja','inactivo','inactiva'].includes(state);if(start&&start>last||end&&end<`${month}-01`||!active&&!end)continue;
      const description=String(p.description??p.descripcion??p.descripcionSede??''),tariff=String(p.tariff??p.tarifa??''),provider=p.provider??p.proveedor??null;
      const classification=classifyContract({...p,provider,product:p.product??p.productoId,tariff,clientName:p.clientName??p.nombreCliente,description},tariffRules);
      const c=result.get(code)??{contractCode:code,clientCode:String(p.clientCode??p.codigoCliente??''),clientName:String(p.clientName??p.nombreCliente??'Cliente sin identificar'),provider,product:canonicalProduct(classification.product),tariff,description,startDate:start,endDate:end,activeMonths:[],sales:[]};
      c.activeMonths.push(month);const own=sales.filter(s=>String(s.contractCode??s.codigoContratoIsp)===code&&(s.month??s.mesServicio??String(s.fechaFuente).slice(0,7))===month);if(own.length)c.sales.push({month,amountCents:own.reduce((sum,s)=>sum+BigInt(s.amountCents??s.importeBaseCentimos??moneyToCents(s.importeBaseDecimal??s.baseAmount)),BigInt(0)).toString()});result.set(code,c);
    }
  }
  return [...result.values()].sort((a,b)=>a.contractCode.localeCompare(b.contractCode));
}

type Row = Record<string, any>;
type Input = { versions: any[]; sales: any[]; months: string[]; tariffRules?: any[] };
const run = (input: Input) => reconciliationContractCandidates(input.versions, input.sales, input.months, input.tariffRules);
const original = (input: Input) => originalReconciliationContractCandidates(input.versions, input.sales, input.months, input.tariffRules);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
function parity(actual: any, expected: any): void {
  assert.deepStrictEqual(actual, expected);
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  assert.equal(a, b, 'Literal JSON bytes, including array/property order');
  assert.equal(digest(a), digest(b), 'SHA-256 of literal JSON');
  assert.equal(sourceHash(actual), sourceHash(expected), 'Real canonical source hash');
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
  return value;
}
function check(input: Input): ReconciliationContract[] {
  const before = structuredClone(input), literal = JSON.stringify(input);
  freeze(input);
  const expected = original(input), actual = run(input);
  parity(actual, expected);
  assert.deepStrictEqual(input, before, 'All source fields/undefined/null/metadata unchanged');
  assert.equal(JSON.stringify(input), literal, 'Source literal JSON unchanged');
  return actual;
}
const contract = (contractCode: any, patch: Row = {}): Row => ({ contractCode, clientCode: 'SYNTHETIC', clientName: 'Cliente sintético', provider: 'IO', product: 'RED_PROPIA', active: true, ...patch });
function sale(contractCode: any, amountCents?: any, patch: Row = {}): Row { return { contractCode, month: '2026-01', amountCents: arguments.length > 1 ? amountCents : '100', ...patch }; }
function declaration(source: string, name: string): string {
  const ast = ts.createSourceFile('oracle.ts', source, ts.ScriptTarget.ES2022, true);
  const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert(node, `Missing independent oracle declaration: ${name}`);
  return node.getText(ast);
}
test('inline oracle is the entire original declaration; real norm is exactly the original norm', () => {
  const source = execFileSync('git', ['show', '443f3db4:lib/rentabilidad/reconciliation.ts'], { encoding: 'utf8' });
  const current = readFileSync('scripts/test-rentabilidad-phase1-candidates-cpu.ts', 'utf8');
  assert.equal(declaration(current, 'originalReconciliationContractCandidates'), declaration(source, 'reconciliationContractCandidates').replace('export function reconciliationContractCandidates', 'function originalReconciliationContractCandidates'));
  const originalNorm = source.match(/^const norm = (.+);$/m)?.[1];
  assert(originalNorm);
  const nativeNorm = declaration(execFileSync('git', ['show', '443f3db4:lib/rentabilidad/engine.ts'], { encoding: 'utf8' }), 'normalize');
  assert(nativeNorm.includes("return String(value ?? '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();"));
  for (const v of [null, undefined, false, 0, '', ' BÁJA ', 'INÁCTIVA', 'a_b']) assert.equal(norm(v), String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
});

test('exact identities, aliases and raw non-string months never normalize or create links', () => {
  const codes = ['001', '1', ' A ', 'A', 'a', 'Á', 'undefined', 'null', 'false', '0', '__proto__', 'constructor', 'toString', 'MISSING'];
  const versions = codes.map(c => contract(c));
  versions.push({ codigoContratoIsp: 'ALIAS', codigoCliente: 'ALIAS-C', nombreCliente: 'Alias', proveedor: 'Google Workspace', productoId: 'GOOGLE_WORKSPACE', descripcionSede: 'Sede', tarifa: 'Workspace', activo: true });
  versions.push(contract('', { codigoContratoIsp: 'MUST-NOT-LINK' }));
  const sales = codes.filter(c => c !== 'MISSING').map(c => sale(c));
  sales.push(sale(1, '23'), sale(0, '24'), sale(false, '25'));
  sales.push({ month: '2026-01', amountCents: '31' }, { contractCode: null, codigoContratoIsp: null, month: '2026-01', amountCents: '32' });
  sales.push({ contractCode: null, codigoContratoIsp: 'ALIAS', month: null, mesServicio: '2026-01', importeBaseCentimos: '42' });
  sales.push({ codigoContratoIsp: 'ALIAS', mesServicio: null, fechaFuente: '2026-01-22T10:00:00Z', importeBaseDecimal: '1.005' });
  sales.push(sale(' A ', '9'), sale('A', '8'), sale('Á', '7'));
  for (const month of [0, false, '', 202601, {}, [], ['2026-01']]) sales.push(sale('A', 'NOT-CENTS', { month, mesServicio: '2026-01', fechaFuente: '2026-01-01' }));
  sales.push(sale('A', '6', { month: undefined, mesServicio: undefined, fechaFuente: '2026-01-02' }));
  sales.push(sale('A', 'NOT-CENTS', { month: null, mesServicio: null, fechaFuente: null }));
  sales.push(sale('NO-REFERENCE', 'NOT-CENTS'), sale('A', 'NOT-CENTS', { month: '2025-12' }));
  const result = check({ versions, sales, months: ['2026-01'] });
  const amount = (code: string) => result.find(c => c.contractCode === code)?.sales[0]?.amountCents;
  assert.equal(amount('001'), '100'); assert.equal(amount('1'), '123');
  assert.equal(amount(' A '), '109'); assert.equal(amount('A'), '114');
  assert.equal(amount('a'), '100'); assert.equal(amount('Á'), '107');
  assert.equal(amount('undefined'), '131'); assert.equal(amount('null'), '132');
  assert.equal(amount('false'), '125'); assert.equal(amount('0'), '124');
  assert.equal(amount('ALIAS'), '143');
  assert.deepEqual(result.find(c => c.contractCode === 'MISSING')?.sales, []);
  assert(!result.some(c => c.contractCode === 'MUST-NOT-LINK' || c.contractCode === 'NO-REFERENCE'));
});

test('cent aliases, nullish/falsy money, discounts, negative ties and arbitrary precision unchanged', () => {
  const sales = [
    sale('A', '9007199254740993123456789'), sale('A', '-9007199254740993123456789'),
    sale('A', undefined, { importeBaseCentimos: '250', importeBaseDecimal: 'INVALID' }),
    sale('A', null, { importeBaseCentimos: null, importeBaseDecimal: '-1.005' }),
    sale('A', undefined, { importeBaseCentimos: undefined, importeBaseDecimal: null, baseAmount: '1.005' }),
    sale('A', 0, { importeBaseCentimos: '999' }), sale('A', false, { importeBaseCentimos: '999' }),
    sale('A', '', { importeBaseDecimal: 'INVALID' }), sale('A', '-25'),
    sale('A', null, { importeBaseDecimal: '-0.005' }), sale('A', null, { baseAmount: '-0.004' }),
    sale('ZERO', '0'), sale('NEGATIVE', '-100'),
  ];
  const result = check({ versions: ['A', 'ZERO', 'NEGATIVE', 'ABSENT'].map(c => contract(c)), sales, months: ['2026-01'] });
  assert.equal(result.find(c => c.contractCode === 'A')?.sales[0].amountCents, '224');
  assert.deepEqual(result.find(c => c.contractCode === 'ZERO')?.sales, [{ month: '2026-01', amountCents: '0' }]);
  assert.deepEqual(result.find(c => c.contractCode === 'NEGATIVE')?.sales, [{ month: '2026-01', amountCents: '-100' }]);
  assert.deepEqual(result.find(c => c.contractCode === 'ABSENT')?.sales, []);
});

test('effective dates/version ties, aliases, active/bajas and first-observed metadata stay intact', () => {
  const versions = [
    { version: 1, payload: contract('TIE', { effectiveFrom: '2026-01', clientName: 'old' }) },
    { version: '2', payload: contract('TIE', { effectiveFrom: '2026-01', clientName: 'first tie' }) },
    { version: 2, payload: contract('TIE', { effectiveFrom: '2026-01', clientName: 'second tie' }) },
    { version: 99, payload: contract('TIE', { effectiveFrom: '2025-12', clientName: 'older effective' }) },
    { version: 0, payload: contract('TIE', { effectiveFrom: '2026-02', clientName: 'new effective', product: 'ACENS' }) },
    { key: 'KEY', version: 3, payload: { codigoCliente: 'KEY-C', vigenteDesde: '2026-01', nombreCliente: 'Key alias', proveedor: 'IO', tarifa: 'VOLIBRI', fechaInicio: '2026-01-31', activo: true } },
    contract('START', { startDate: '2026-02-28' }), contract('FUTURE', { fechaAlta: '2027-01-01' }),
    contract('END', { active: false, endDate: '2026-01-01' }), contract('BAJA', { active: undefined, estadoOriginal: ' BÁJA ' }),
    contract('INACTIVE', { active: null, activo: null, estado: 'INÁCTIVA' }),
    contract('FALSE', { active: false }), contract('FALSE-ALIAS', { active: null, activo: 0 }),
    contract('OVERRIDE', { active: true, estado: 'baja' }),
    contract('END-ALIAS', { active: null, activo: false, fechaFin: '2026-02-01' }),
    contract('DESCRIPTION', { provider: null, product: null, tariff: 'CASE tariff', description: null, descripcion: 'Alias description' }),
    { contractCode: null, codigoContratoIsp: 'NULL-ALIAS', active: true },
    { contractCode: '', codigoContratoIsp: 'NO-LINK' },
    { version: 9, payload: contract('FUTURE-VERSION', { effectiveFrom: '2027-01' }) },
  ];
  const months = ['2026-01', '2026-02', '2026-01'];
  const sales = versions.map(v => sale((v.payload ?? v).contractCode, '10'));
  sales.push(sale('KEY', '11'), sale('START', '12', { month: '2026-02' }));
  const tariffRules = [{ kind: 'TARIFA', pattern: 'case tariff', match: 'exact', priority: 1, product: 'GOOGLE_WORKSPACE', provider: 'Google Workspace' }];
  const result = check({ versions, sales, months, tariffRules });
  assert.equal(result.find(c => c.contractCode === 'TIE')?.clientName, 'first tie');
  assert.deepEqual(result.find(c => c.contractCode === 'TIE')?.activeMonths, months);
  assert.deepEqual(result.find(c => c.contractCode === 'TIE')?.sales.map(s => s.month), ['2026-01', '2026-01']);
  assert.deepEqual(result.find(c => c.contractCode === 'END')?.activeMonths, ['2026-01', '2026-01']);
  assert.deepEqual(result.find(c => c.contractCode === 'START')?.activeMonths, ['2026-02']);
  assert.equal(result.find(c => c.contractCode === 'DESCRIPTION')?.product, 'Google Workspace');
  for (const code of ['BAJA', 'INACTIVE', 'FALSE', 'FALSE-ALIAS', 'FUTURE', 'FUTURE-VERSION', 'NO-LINK']) assert(!result.some(c => c.contractCode === code));
  const reverse = check({ versions, sales, months: ['2026-02', '2026-01'], tariffRules });
  assert.equal(reverse.find(c => c.contractCode === 'TIE')?.clientName, 'new effective');
  assert.equal(reverse.find(c => c.contractCode === 'TIE')?.product, 'Acens');
});

function outcome(fn: () => unknown): any {
  try { return { ok: true, value: fn() }; }
  catch (error: any) { return { ok: false, name: error.name, message: error.message, code: error.code, status: error.status }; }
}
test('money errors remain late and exactly match original candidate/month/reduce ordering', () => {
  for (const invalid of [{ amountCents: 'not-cents' }, { amountCents: 1.5 }, { amountCents: null, importeBaseDecimal: 'not-money' }, { amountCents: null, baseAmount: null }]) {
    const bad = sale('B', undefined, invalid);
    const dormant = { versions: [contract('A'), contract('B', { active: false })], sales: [bad, sale('A')], months: ['2026-01'] };
    parity(run(dormant), original(dormant));
    const active = { ...dormant, versions: [contract('A'), contract('B')] };
    const expected = outcome(() => original(active)), actual = outcome(() => run(active));
    assert.deepStrictEqual(actual, expected); assert.equal(actual.ok, false);
  }
  function fixture(log: string[]): Input {
    const monetary = (code: string, month: string, label: string, value: any) => {
      const row = { contractCode: code, month };
      return Object.defineProperty(row, 'amountCents', { enumerable: true, get() { log.push(label); return value; } });
    };
    return { versions: [contract('B'), contract('A')], months: ['2026-02', '2026-01'], sales: [
      monetary('A', '2026-01', 'unused invalid money', 'bad'),
      monetary('B', '2026-02', 'first B credit', '-10'),
      monetary('B', '2026-02', 'second B zero', 0),
      monetary('B', '2026-02', 'third B invalid cents', 'bad-first'),
      monetary('A', '2026-02', 'unused invalid cents', 'bad-second'),
    ] };
  }
  const a: string[] = [], b: string[] = [];
  assert.deepStrictEqual(outcome(() => run(fixture(a))), outcome(() => original(fixture(b))));
  assert.deepStrictEqual(a, b); assert.deepStrictEqual(a, ['first B credit', 'second B zero', 'third B invalid cents']);
});

test('no eligible candidate means no eager sales access, including legacy throwing getters', () => {
  const untouched = Object.defineProperty({}, 'contractCode', { get() { throw Error('UNCONSUMED_IDENTITY'); } });
  for (const input of [
    { versions: [], sales: [untouched], months: ['2026-01'] },
    { versions: [contract('A')], sales: [untouched], months: [] },
    { versions: [contract('A', { active: false })], sales: [untouched], months: ['2026-01'] },
    { versions: [contract('A', { effectiveFrom: '2027-01' })], sales: [untouched], months: ['2026-01'] },
    { versions: [contract('A', { startDate: '2027-01-01' })], sales: [untouched], months: ['2026-01'] },
  ]) parity(run(input), original(input));
  const invalidMonth = { versions: [contract('A')], sales: [untouched], months: ['invalid-month'] };
  assert.deepStrictEqual(outcome(() => run(invalidMonth)), outcome(() => original(invalidMonth)));
  // Array.filter skips holes; the index must not turn holes into undefined rows.
  const sparse = new Array(5); sparse[1] = sale('A', '7'); sparse[4] = sale('A', '-2');
  parity(run({ versions: [contract('A')], sales: sparse, months: ['2026-01'] }), original({ versions: [contract('A')], sales: sparse, months: ['2026-01'] }));
});

test('successive invocations rebuild the index; source/result mutations cannot poison later calls', () => {
  const input: Input = { versions: [contract('A')], sales: [sale('A', '10')], months: ['2026-01'] };
  const first = run(input); parity(first, original(input));
  input.sales[0].amountCents = '20'; input.sales.push(sale('A', '-3'));
  input.versions[0].clientName = 'Changed source metadata';
  first[0].activeMonths.push('poison'); first[0].sales[0].amountCents = 'poison';
  const second = run(input); parity(second, original(input));
  assert.equal(second[0].sales[0].amountCents, '17');
  assert.equal(second[0].clientName, 'Changed source metadata');
  input.sales[0].contractCode = 'NO-REF'; input.sales[1].month = '2026-02';
  parity(run(input), original(input));
  assert.deepEqual(run(input)[0].sales, []);
});

function largeFixture(): Input {
  const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const versions: Row[] = [], sales: Row[] = [];
  for (let index = 0; index < 400; index++) {
    const code = `SYN-${String(index).padStart(5, '0')}`;
    const metadata = { sourceHash: digest(code), sourceVersion: `source:${index}`, origin: { row: index, opaque: ['keep', null, false, 0] } };
    versions.push({ version: 1, key: code, sourceHash: metadata.sourceHash, payload: { codigoContratoIsp: code, vigenteDesde: '2025-12', codigoCliente: `C-${index}`, nombreCliente: `Cliente ${index}`, proveedor: index % 2 ? 'IO' : 'Cloud 101', productoId: index % 2 ? 'RED_PROPIA' : 'CLOUD_101', tarifa: 'VOLIBRI', descripcionSede: `Sede ${index}`, activo: true, ...metadata } });
    versions.push({ version: 2, payload: contract(code, { effectiveFrom: '2026-07', clientName: `Changed ${index}`, sourceVersion: 'newer', active: index % 13 !== 0, endDate: index % 13 === 0 ? '2026-08-15' : null }) });
    versions.push({ version: 2, payload: contract(code, { effectiveFrom: '2026-07', clientName: 'losing tie' }) });
    for (const month of months) {
      sales.push({ codigoContratoIsp: code, mesServicio: month, importeBaseCentimos: '10025', ...metadata });
      sales.push({ contractCode: code, month, amountCents: '-125', ...metadata });
      sales.push({ contractCode: code, month: null, mesServicio: month, importeBaseDecimal: '1.005', ...metadata });
      sales.push({ contractCode: code, fechaFuente: `${month}-15`, baseAmount: '-0.005', ...metadata });
      sales.push({ contractCode: code, month, amountCents: 0, ...metadata });
      sales.push({ contractCode: code, month: Number(month.replace('-', '')), amountCents: 'IGNORED_INVALID_CENTS', ...metadata });
    }
  }
  sales.push(sale('MISSING-REFERENCE', 'IGNORED_INVALID_CENTS'));
  return { versions, sales, months };
}
test('large 12-month synthetic fixture: complete deep/literal/hash parity, source metadata and CPU', t => {
  const input = largeFixture(), snapshot = structuredClone(input), literal = JSON.stringify(input), inputHash = sourceHash(input);
  freeze(input);
  const beforeOriginal = performance.now(), expected = original(input), originalMs = performance.now() - beforeOriginal;
  const beforeCurrent = performance.now(), actual = run(input), currentMs = performance.now() - beforeCurrent;
  parity(actual, expected);
  assert.deepStrictEqual(input, snapshot); assert.equal(JSON.stringify(input), literal); assert.equal(sourceHash(input), inputHash);
  // Count identity reads without imposing flaky wall-clock thresholds.
  let identityReads = 0;
  const counted = input.sales.map(row => new Proxy(row, { get(target, key, receiver) { if (key === 'contractCode') identityReads++; return Reflect.get(target, key, receiver); } }));
  parity(reconciliationContractCandidates(input.versions, counted, input.months), expected);
  assert.equal(identityReads, input.sales.length, 'One identity read per sale, not one full scan per contract/month');
  parity(run(input), expected);
  t.diagnostic(JSON.stringify({ versions: input.versions.length, sales: input.sales.length, months: input.months.length, contracts: actual.length, identityReads, originalMs: Number(originalMs.toFixed(1)), currentMs: Number(currentMs.toFixed(1)), literalJsonSha256: digest(JSON.stringify(actual)), canonicalHash: sourceHash(actual), sourceHashUnchanged: inputHash }));
});
