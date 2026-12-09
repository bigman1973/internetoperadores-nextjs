import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { calcular, estadoBase, porcentajeContrato, scopeIndices, type Dataset } from '../lib/subida-precios/calc';
import { readRedCensusDataset } from '../lib/rentabilidad/red-census-reader';

const source = path.resolve(__dirname, '../../privado/20261209-pr23-production-native-subida-dataset-private.json');
const native = () => JSON.parse(fs.readFileSync(source, 'utf8')) as Dataset & { meta: any };

/** Unit fixture only. No client identities or private financial corpus in Git. */
const fixture = () => readRedCensusDataset({
  grupos: [{ nombre: 'Red propia', fijoCoste: true, sinPrecio: false, propuesta: 5 }],
  clientes: [{ id: 'fixture', nombre: 'Cliente de prueba en memoria', cif: null, tipo: 'E' as const, tipoOrigen: 'NIF' as const }],
  contratos: [
    ...['310', '311', '5816', '5841', '5843', '5905', '5907'].map(codigo => ({
      clave: codigo, codigo, cliente: 0, grupo: 0, tarifa: 'VOLIBRI 10', periodicidad: 'M' as const,
      ingreso: 10, coste: 2, costeEstimado: 0, tieneRedpropia: true, redNetworkGroup: 'Acceso radio residencial',
    })),
    { clave: 'sc:red-propia:sin-repartir', codigo: '—', cliente: 0, grupo: 0, tarifa: 'Saldo proveedor Red propia sin repartir',
      periodicidad: 'M' as const, ingreso: 0, coste: 3, costeEstimado: 0, sinContrato: true },
  ],
  meta: { desde: '2026-01', hasta: '2026-11', avisos: [], excluidos: [] } as any,
}, '2026-11');

test('PR23b: integración local del corpus nativo noviembre: 191 contratos y siete pendientes, sin saldo en ámbito',
  { skip: !fs.existsSync(source) ? 'Corpus privado opcional; las regresiones puras siguen ejecutándose' : false }, () => {
    const ds = native();
    const before = JSON.stringify(ds);
    const scope = { version: 1 as const, category: 'Red propia' };
    const selected = scopeIndices(ds, scope).map(i => ds.contratos[i]);
    const oldScope = ds.contratos.filter(k => ds.grupos[k.grupo].nombre === 'Red propia' && k.tieneRedpropia !== false);
    assert.equal(oldScope.length, 192);
    assert.equal(selected.length, 191);
    assert.equal(selected.filter(k => k.sinContrato).length, 0);
    assert.equal(selected.filter(k => k.redCensusPending).length, 7);
    assert.equal(selected.filter(k => k.redCensusNoIncome).length, 12);
    assert.equal(ds.meta.redCensus.cutoff, '2026-11-30');
    assert.equal(ds.meta.redCensus.active, selected.length);
    assert.equal(oldScope.filter(k => k.sinContrato).length, 1);
    assert.equal(oldScope.find(k => k.sinContrato)?.clave, 'sc:red-propia:sin-repartir');
    assert.equal(JSON.stringify(ds), before);
  });

test('PR23b: saldo fuera de categoría, producto y grupo; intacto con overrides, subida de coste y bajas', () => {
  for (const ds of [fixture(), ...(fs.existsSync(source) ? [native()] : [])]) {
    const index = ds.contratos.findIndex(k => k.clave === 'sc:red-propia:sin-repartir');
    assert.ok(index >= 0);
    const saldo = ds.contratos[index];
    for (const scope of [
      { version: 1 as const, category: 'Red propia' },
      { version: 1 as const, product: 'Red propia' },
      { version: 1 as const, category: 'Red propia', networkGroup: 'Acceso radio residencial' },
    ]) {
      const st = { ...estadoBase(ds), scope, cost: { 'Red propia': 80 }, con: { [saldo.clave]: 100 }, churnE: 90, churnR: 90 };
      const result = calcular(ds, st);
      assert.ok(!scopeIndices(ds, scope).includes(index));
      assert.deepEqual(result.con[index], { p: 0, i1: saldo.ingreso, c1: saldo.coste, iE: saldo.ingreso, cE: saldo.coste, dI: 0 });
      assert.equal(porcentajeContrato(st, ds.grupos[saldo.grupo], ds.clientes[saldo.cliente], saldo).p, 0);
    }
    assert.equal(calcular(ds, estadoBase(ds)).tot.n, ds.contratos.length, 'Sin ámbito se conserva el conjunto histórico completo');
  }
});

test('PR23b: el censo sigue al mes final, no al primer mes del rango', () => {
  for (const ds of [fixture(), ...(fs.existsSync(source) ? [native()] : [])]) {
    assert.equal(readRedCensusDataset(ds, '2026-11').meta.redCensus.cutoff, '2026-11-30');
    const oct = { ...ds, meta: { ...ds.meta, redCensus: undefined } };
    const next = readRedCensusDataset(oct, '2026-10');
    assert.equal(next.meta.redCensus.cutoff, '2026-10-31');
    assert.equal(next.meta.redCensus.pending, 0, 'Los avisos acreditados se activan desde noviembre');
    assert.equal(ds.meta.redCensus.pending, 7);
  }
});
