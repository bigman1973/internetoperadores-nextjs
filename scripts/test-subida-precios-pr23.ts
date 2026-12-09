import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import ts from 'typescript';
import { Prisma } from '@prisma/client';
import * as calc from '../lib/subida-precios/calc';
import * as coste from '../lib/subida-precios/coste';
import * as network from '../lib/subida-precios/network-allocation';
import * as red from '../lib/rentabilidad/red-componentes';
import { generarResultado } from '../lib/subida-precios/export';
import { sourceHash, RentabilidadError } from '../lib/rentabilidad/types';
import { RED_NETWORK_GROUPS, redNetworkGroup, redNetworkGroupOptions } from '../lib/rentabilidad/red-network-classification';
import * as census from '../lib/rentabilidad/red-census-reader';
import * as censusDecision from '../lib/rentabilidad/red-census-decision';

export function fixture(): calc.Dataset {
  const groups = ['Red propia', 'Aire Networks', 'Comunicaciones unificadas'];
  const contracts: Array<Partial<calc.Contrato>> = [
    { clave: 'external', grupo: 1, ingreso: 80, coste: 50, costeEstimado: 10, tarifa: 'PERDIU 1', tieneRedpropia: false },
    { clave: 'radio', grupo: 0, ingreso: 100, coste: 40, costeEstimado: 5, tarifa: 'PERDIU 1', tieneRedpropia: true, redNetworkGroup: RED_NETWORK_GROUPS[0], componentesRed: { TEMPLUS: { real: 35, estimado: 5 } } },
    { clave: 'dect', grupo: 2, ingreso: 10, coste: 3, tarifa: 'TERMINAL IP DECT', tieneRedpropia: false },
    { clave: 'dedicated', grupo: 0, ingreso: 150, coste: 60, costeEstimado: 20, tarifa: 'TRENCALOS 12', tieneRedpropia: true, redNetworkGroup: RED_NETWORK_GROUPS[1] },
    { clave: 'annual', grupo: 0, cliente: 1, ingreso: 10, coste: 4, periodicidad: 'A', tieneRedpropia: true, redNetworkGroup: RED_NETWORK_GROUPS[0] },
    { clave: 'balance', grupo: 0, cliente: 2, ingreso: 0, coste: 70, costeEstimado: 50, sinContrato: true },
    { clave: 'unknown', grupo: 0, cliente: 1, ingreso: 20, coste: 5, tieneRedpropia: false },
  ];
  return {
    grupos: groups.map(nombre => ({ nombre, fijoCoste: nombre === 'Red propia', sinPrecio: false, propuesta: 10 })),
    clientes: ['Mixed', 'Residential', 'Balance', 'No contracts'].map((nombre, i) => ({ nombre, id: `c${i}`, cif: null, tipo: i === 1 ? 'R' : 'E', tipoOrigen: 'NIF' })),
    contratos: contracts.map((k, i) => ({ codigo: String(i), cliente: 0, grupo: 0, tarifa: '', periodicidad: 'M', ingreso: 0, coste: 0, costeEstimado: 0, ...k } as calc.Contrato)),
  };
}
const scope = (networkGroup?: string): calc.SubidaScope => ({ version: 1, category: calc.OWN_NETWORK_CATEGORY, ...(networkGroup ? { networkGroup } : {}) });
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function loadData(config: red.RedComponentesConfig, enabled = true) {
  const ds = fixture(), calls: string[] = [];
  const contractRows = ds.contratos.filter(k => !k.sinContrato).map(k => ({ code: k.clave, client: ds.clientes[k.cliente].nombre, cif: null, ccode: String(k.cliente), tariff: k.tarifa, product: ds.grupos[k.grupo].nombre, active: true, inc: k.ingreso, speed: 1, cost: 0, est: 0 }));
  const months = [
    { month: '2026-01', product: 'Red propia', inc: 280, cost: 20, est: 10 },
    { month: '2026-02', product: 'Red propia', inc: 280, cost: 40, est: 20 },
    { month: '2026-11', product: 'Red propia', inc: 280, cost: 999, est: 999 },
    { month: '2026-01', product: 'Aire Networks', inc: 80, cost: 50, est: 10 },
    { month: '2026-02', product: 'Aire Networks', inc: 80, cost: 50, est: 10 },
  ];
  const source = (amount: number, status: string) => ({ source: 'synthetic', sourceId: status, provider: 'Templus', amount, status });
  const target = { exports: {} as any };
  const code = ts.transpileModule(readFileSync('lib/subida-precios/data.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(code, { module: target, exports: target.exports, process: { env: { RENTABILIDAD_ENABLED: '1' } }, require(name: string) {
    if (name === '@prisma/client') return { Prisma };
    if (name === '@/lib/prisma') return { prisma: { $queryRaw: async (query: any) => {
      const sql = String(query.sql ?? query.text); calls.push(sql);
      assert.match(sql, /\bLIMIT\s+\d+/i); assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE)\b/i);
      if (sql.includes('SELECT id, month, version')) return [{ id: 'synthetic', month: '2026-11', version: 1 }];
      if (sql.includes('AS months')) return [{ months: [
        { month: '2026-01', sources: [source(20, 'REAL'), source(10, 'ESTIMADO')] },
        { month: '2026-02', sources: [source(40, 'REAL'), source(20, 'ESTIMADO')] },
      ], contracts: contractRows.map(k => ({ contractCode: k.code })) }];
      if (sql.includes('AS c')) return [{ c: contractRows }];
      if (sql.includes('AS m')) return [{ m: months }];
      if (sql.includes('AS rows')) return [{ rows: [] }];
      if (sql.includes('FROM clientes_web') || sql.includes('FROM area2_subida_tipo_cliente')) return [];
      throw Error('Unmocked query');
    } } };
    if (name === './calc') return calc;
    if (name === './coste') return coste;
    if (name === './network-allocation') return network;
    if (name === '../rentabilidad/red-componentes') return red;
    if (name === '../rentabilidad/types') return { RentabilidadError, sourceHash };
    if (name === '../rentabilidad/red-census-reader') return census;
    if (name === '../rentabilidad/red-census-decision') return censusDecision;
    if (name === '../rentabilidad/bloques-reader') return { businessBlocksStageConfigured: () => enabled };
    if (name === '../rentabilidad/red-componentes-production') return { redComponentesProductionConfigured: () => false };
    if (name === '../rentabilidad/red-componentes-store') return { readRedComponentesVersions: async () => [], networkReferences: () => [{ kind: 'network_components_config', version: 3, config }] };
    throw Error('Forbidden import: ' + name);
  } }, { timeout: 5000 });
  return { module: target.exports, calls };
}

test('classification uses only accredited matrix rows; explicit groups, legacy aliases and extras', () => {
  assert.equal(redNetworkGroup('PERDIU 1', null), null);
  assert.equal(redNetworkGroup('PERDIU 1', { group: 'Acceso a Internet', inOwnNetwork: true }), RED_NETWORK_GROUPS[0]);
  assert.equal(redNetworkGroup('TRENCALOS 12', { group: 'Acceso a Internet', inOwnNetwork: true }), RED_NETWORK_GROUPS[1]);
  assert.equal(redNetworkGroup('IP FIJA', { group: 'Servicios IP', inOwnNetwork: true }), RED_NETWORK_GROUPS[2]);
  assert.equal(redNetworkGroup('PBX', { group: 'Comunicaciones unificadas', inOwnNetwork: true }), RED_NETWORK_GROUPS[5]);
  assert.equal(redNetworkGroup('TERMINAL IP DECT', { group: 'Comunicaciones unificadas', inOwnNetwork: false }), null);
  assert.equal(redNetworkGroup('PERDIU 1', { group: 'Acceso residencial vigente', inOwnNetwork: true }), 'Acceso residencial vigente');
  assert.deepEqual(redNetworkGroupOptions(['Otros', 'TV online', 'Otros']).slice(0, 6), [...RED_NETWORK_GROUPS]);
  assert(redNetworkGroupOptions(['Otros', 'TV online']).includes('TV online'));
});

test('scoped price, cost and churn affect only selected contracts at original indices; overrides survive', () => {
  const ds = fixture(), st = { ...calc.estadoBase(ds), scope: scope(RED_NETWORK_GROUPS[0]), cost: { 'Red propia': 20, 'Aire Networks': 50 }, churnE: 10, churnR: 20, cli: { c0: 15 }, con: { radio: 25, dedicated: 90, external: 40 } };
  const before = plain({ ds, st }), r = calc.calcular(ds, st);
  assert.deepEqual(calc.scopeIndices(ds, st.scope), [1, 4]);
  assert.equal(r.con.length, ds.contratos.length); assert.equal(r.con[1].p, 25); assert.equal(r.con[1].c1, 48); assert.equal(r.con[1].cE, 48); assert.equal(r.con[1].iE, 112.5);
  for (const i of [0, 2, 3, 5, 6]) assert.deepEqual(r.con[i], { p: 0, i1: ds.contratos[i].ingreso, c1: ds.contratos[i].coste, iE: ds.contratos[i].ingreso, cE: ds.contratos[i].coste, dI: 0 });
  assert.equal(r.tot.n, 2); assert.equal(r.tot.i0, 110); assert.equal(r.tot.c0, 44); assert.equal(calc.kpis(ds, r).clientes, 2);
  assert.deepEqual(calc.totalesSeleccion(ds, r, [1, 4]), { i0: r.tot.i0, c0: r.tot.c0, i1: r.tot.i1, c1: r.tot.c1, dI: r.tot.dI, n: 2 });
  assert.deepEqual(plain({ ds, st }), before);
  assert.equal(calc.porcentajeContrato(st, ds.grupos[0], ds.clientes[0], ds.contratos[3]).p, 0);
});

test('scope changes, empty scope, missing metadata and reset preserve scenario and legacy result exactly', () => {
  const ds = fixture(), st = { ...calc.estadoBase(ds), con: { dedicated: 90 }, cli: { c0: 15 }, cost: { 'Red propia': 20 }, churnE: 10, rounding: 0.5 };
  const baseline = calc.calcular(ds, st), saved = JSON.stringify(st);
  const radio = { ...st, scope: scope(RED_NETWORK_GROUPS[0]) }, dedicated = { ...radio, scope: scope(RED_NETWORK_GROUPS[1]) };
  assert.equal(calc.calcular(ds, dedicated).con[3].p, 90);
  assert.deepEqual(calc.calcular(ds, calc.sinScope(dedicated)), baseline);
  assert.equal(JSON.stringify(calc.sinScope(dedicated)), saved);
  assert.equal(calc.calcular(ds, { ...st, scope: scope('Absent') }).tot.n, 0);
  assert.equal(calc.calcular(ds, { ...st, scope: { version: 1 } }).tot.n, ds.contratos.length);
  assert.equal(calc.calcular(ds, { ...st, scope: scope() }).tot.n, 3);
  assert.deepEqual(calc.scopeIndices(ds, scope()), [1, 3, 4]);
  assert.deepEqual(calc.calcular(ds, { ...st, scope: scope() }).con[5], { p: 0, i1: 0, c1: 70, iE: 0, cE: 70, dI: 0 });
  assert.throws(() => calc.calcular(ds, { ...st, scope: { version: 2 } as any }), /Versión/);
});

test('legacy engine without scope is byte-for-byte equal to HEAD including no-contract clients', () => {
  const source = execFileSync('git', ['show', 'fbad7fb5:lib/subida-precios/calc.ts'], { encoding: 'utf8' });
  const target = { exports: {} as any }, code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, { module: target, exports: target.exports });
  const ds = fixture();
  for (const preset of calc.PRESETS) {
    const st = { ...preset.build(ds), churnE: 7, churnR: 11, rounding: 0.5, inclAnual: false, cli: { c0: 9 }, con: { annual: 30 } };
    assert.deepEqual(plain(calc.calcular(ds, st)), plain(target.exports.calcular(ds, st)));
    assert.deepEqual(plain(calc.kpis(ds, calc.calcular(ds, st))), plain(target.exports.kpis(ds, target.exports.calcular(ds, st))));
  }
});

test('export and approval result use same scope and original contract keys', () => {
  const ds = fixture(), st = { ...calc.estadoBase(ds), scope: scope(RED_NETWORK_GROUPS[0]), cli: { c0: 15 }, con: { external: 90, dedicated: 80 }, churnE: 10 };
  const live = generarResultado(ds, st, calc.calcular(ds, st)), server = generarResultado(ds, plain(st));
  const comparable = ({ generadoAt: _, ...result }: ReturnType<typeof generarResultado>) => result;
  assert.deepEqual(comparable(live), comparable(server));
  assert.deepEqual(server.precios.map(p => p.contrato), ['1', '4']);
  assert.equal(server.avisos[0].contratos, 1);
  assert.equal(server.avisos.find(a => a.cliente === 'Mixed')?.pctMedio, 15);
  assert(!server.precios.some(p => p.contrato === '0' || p.contrato === '3'));
});

test('annual, caps and fixed-cost rules stay canonical inside scope', () => {
  const ds = fixture(), st = { ...calc.estadoBase(ds), scope: scope(), inclAnual: false, capR: 2, churnE: 10 };
  assert.equal(calc.calcular(ds, st).con[4].p, 0);
  assert.equal(calc.calcular(ds, { ...st, inclAnual: true }).con[4].p, 2);
  assert.equal(calc.calcular(ds, { ...st, con: { annual: 30 } }).con[4].p, 30);
  assert.equal(calc.calcular(ds, st).con[1].cE, ds.contratos[1].coste);
});

test('official categories remain selectable with public catalog precedence and legacy fallback', () => {
  const ds = fixture();
  const category = (name: string): calc.SubidaScope => ({ version: 1, category: name });
  assert.deepEqual(calc.scopeIndices(ds, category('COMUNICACIONES UNIFICADAS')), [2]);
  assert(calc.scopeIndices(ds, category('INTERNET')).includes(1));
  assert.deepEqual(calc.scopeIndices(ds, category('Sin categoría de catálogo')), [0]);
  ds.grupos[1].categoria = 'TELEFONÍA MÓVIL';
  assert.deepEqual(calc.scopeIndices(ds, category('TELEFONÍA MÓVIL')), [0]);
  assert.equal(calc.calcular(ds, { ...calc.estadoBase(ds), scope: category('TELEFONÍA MÓVIL') }).con[1].p, 0);
});

test('actual dataset projects current matrix metadata only; no external reclassification and no November cost replacement', async () => {
  const config = red.defaultRedComponentesConfig('2026-01');
  const h = loadData(config), result = await h.module.construirDataset('2026-01', '2026-02');
  const radio = result.contratos.find((k: any) => k.clave === 'radio'), external = result.contratos.find((k: any) => k.clave === 'external'), dect = result.contratos.find((k: any) => k.clave === 'dect');
  assert.equal(radio.tieneRedpropia, true); assert.equal(radio.redNetworkGroup, RED_NETWORK_GROUPS[0]); assert.equal(radio.grupoRed, radio.redNetworkGroup);
  assert.equal(external.tieneRedpropia, false); assert.equal(external.redNetworkGroup, null); assert.equal(dect.tieneRedpropia, false);
  const pool = result.contratos.filter((k: any) => result.grupos[k.grupo].nombre === 'Red propia').reduce((sum: number, k: any) => sum + Math.round(k.coste * 100), 0);
  assert.equal(pool, 4500); assert.equal(result.meta.calidadCoste['Red propia'].real, 30); assert.equal(result.meta.calidadCoste['Red propia'].estimado, 15);
  const components = Object.values(radio.componentesRed) as any[];
  assert.equal(Math.round(components.reduce((n, p) => n + p.real + p.estimado, 0) * 100), Math.round(radio.coste * 100));
  assert(!JSON.stringify(result).includes('templusWeight')); assert(!JSON.stringify(result).includes('simulationToken'));
  const changed = red.defaultRedComponentesConfig('2026-02'); changed.rows = changed.rows.map(row => row.tariff === 'PERDIU1' ? { ...row, group: 'Grupo vigente nuevo', review: true } : row);
  const updated = await loadData(changed).module.construirDataset('2026-01', '2026-02');
  assert.equal(updated.contratos.find((k: any) => k.clave === 'radio').redNetworkGroup, 'Grupo vigente nuevo');
  assert.equal(updated.contratos.find((k: any) => k.clave === 'radio').redNetworkReview, true);
});

test('unconfigured legacy dataset has no invented network classification; costs unaffected by scope', async () => {
  const result = await loadData(red.defaultRedComponentesConfig(), false).module.construirDataset('2026-01', '2026-02');
  const radio = result.contratos.find((k: any) => k.clave === 'radio');
  assert.equal(radio.tieneRedpropia, undefined); assert.equal(radio.redNetworkGroup, undefined);
  const state = { ...calc.estadoBase(result), scope: scope() };
  assert(calc.calcular(result, state).tot.n > 0);
  assert.equal(calc.calcular(result, { ...state, scope: scope(RED_NETWORK_GROUPS[0]) }).tot.n, 0);
  assert.deepEqual(calc.calcular(result, calc.sinScope(state)), calc.calcular(result, calc.estadoBase(result)));
});

test('external provider bridge never enters Red category, even with matrix membership metadata', () => {
  const ds = fixture(); ds.contratos[0].tieneRedpropia = true; ds.contratos[0].redNetworkGroup = RED_NETWORK_GROUPS[0];
  assert(!calc.scopeIndices(ds, scope()).includes(0));
  assert(!calc.scopeIndices(ds, scope(RED_NETWORK_GROUPS[0])).includes(0));
  assert(!calc.scopeIndices(ds, scope()).includes(5)); // Documentary balance is preserved, never a Red contract.
  assert(!calc.scopeIndices(ds, scope(RED_NETWORK_GROUPS[0])).includes(5));
  assert.equal(ds.contratos[5].coste, 70);
});

test('signed monthly allocation and component cents retain original divisor and no selection reallocation', () => {
  for (const amount of [0.01, -0.01, 100.01, -100.01]) {
    const result = network.asignarRedPropiaPeriodo([
      { month: '2026-01', real: amount, est: amount, sources: [{ source: 'r', provider: 'Templus', amount, status: 'REAL' }, { source: 'e', provider: 'Templus', amount, status: 'ESTIMADO' }] },
    ], ['a', 'b'].map(key => ({ key, contractCode: key, active: true, product: 'Red propia', tariff: 'PERDIU 1' })), [], 3);
    const all = [...result.allocations.values(), result.unallocated];
    assert.equal(all.reduce((n, a) => n + Math.round((a.real + a.est) * 100), 0), Math.round((2 * amount / 3 + Number.EPSILON) * 100) || 0);
    for (const [key, target] of result.allocations) {
      const parts = Object.values(result.components?.get(key) ?? {});
      assert.equal(parts.reduce((n, a) => n + Math.round((a.real + a.est) * 100), 0), Math.round((target.real + target.est) * 100) || 0);
      assert.equal(parts.reduce((n, a) => n + Math.round(a.est * 100), 0), Math.round(target.est * 100) || 0);
    }
  }
});

test('sealed monthly Production allocation keeps each historical identity and public component cents', () => {
  const h = loadData(red.defaultRedComponentesConfig()).module;
  const src = (amount: number, status: string) => ({ source: status, provider: 'XOC', amount, status, lineId: 'old-line' });
  const evidence = [
    { month: { month: '2026-01', real: 10, est: 1, sources: [src(10, 'REAL'), src(1, 'ESTIMADO')] }, contracts: new Map([['a', { operatorLineId: 'old-line' }], ['b', { operatorLineId: 'new-line' }]]) },
    { month: { month: '2026-02', real: 20, est: 2, sources: [src(20, 'REAL'), src(2, 'ESTIMADO')] }, contracts: new Map([['a', { operatorLineId: 'new-line' }], ['b', { operatorLineId: 'old-line' }]]) },
  ];
  const candidates = ['a', 'b'].map(key => ({ key, contractCode: key, active: true, product: 'Red propia', tariff: 'PERDIU 1', operatorLineId: 'latest-wrong' }));
  const refs = [{ kind: 'network_components_config', version: 1, config: red.defaultRedComponentesConfig() }];
  const result = h.allocateProductionSubidaNetwork(evidence, candidates, refs, 3);
  assert.deepEqual(plain(result.allocations.get('a')), { real: 3.34, est: 0.33 });
  assert.deepEqual(plain(result.allocations.get('b')), { real: 6.66, est: 0.67 });
  assert.deepEqual(plain(result.components.get('a').XOC), plain(result.allocations.get('a')));
  assert.deepEqual(plain(result.components.get('b').XOC), plain(result.allocations.get('b')));
  assert.deepEqual(plain(result.unallocated), { real: 0, est: 0 });
});
