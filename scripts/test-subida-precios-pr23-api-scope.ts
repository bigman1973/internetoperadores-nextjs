import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { calcular, estadoBase, type Dataset, type Estado } from '../lib/subida-precios/calc';
import { generarResultado } from '../lib/subida-precios/export';
import { RentabilidadError } from '../lib/rentabilidad/types';

const denied = (name: string): never => { throw Error('OFFLINE_NO_DATABASE_' + name); };
function load(file: string, resolve: (name: string) => any) {
  const target = { exports: {} as any };
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(code, { module: target, exports: target.exports, require: resolve,
    Buffer, URL, Error, SyntaxError, console: { error() {} } }, { filename: file });
  return target.exports;
}
function shared() {
  return load('app/api/admin/subida-precios/_shared.ts', name => {
    if (name === 'next/server') return { NextResponse };
    if (name === 'zod') return { z };
    if (name === '@prisma/client') return { Prisma };
    if (name === '@/lib/rentabilidad/types') return { RentabilidadError };
    if (name === '@/lib/prisma') return { prisma: new Proxy({}, { get: (_, key) => denied(String(key)) }) };
    return denied(name);
  });
}
const ds: Dataset = {
  grupos: [{ nombre: 'Red propia', fijoCoste: true, sinPrecio: false, propuesta: 5, categoria: 'INTERNET' },
    { nombre: 'Adamo', fijoCoste: false, sinPrecio: false, propuesta: 5, categoria: 'INTERNET' }],
  clientes: [{ id: 'synthetic', nombre: 'Sintético multicontrato', cif: null, tipo: 'E', tipoOrigen: 'NIF' }],
  contratos: [{ clave: 'radio', codigo: 'radio', cliente: 0, grupo: 0, tarifa: 'PERDIU 1', periodicidad: 'M', ingreso: 100, coste: 40, costeEstimado: 20,
    tieneRedpropia: true, redNetworkGroup: 'Acceso radio residencial' },
    { clave: 'dedicated', codigo: 'dedicated', cliente: 0, grupo: 0, tarifa: 'TRENCALOS 12', periodicidad: 'M', ingreso: 200, coste: 80, costeEstimado: 10,
      tieneRedpropia: true, redNetworkGroup: 'Acceso dedicado empresa' },
    { clave: 'adamo', codigo: 'adamo', cliente: 0, grupo: 1, tarifa: 'Adamo', periodicidad: 'M', ingreso: 300, coste: 100, costeEstimado: 0 }],
};
const scoped = (): Estado => ({ ...estadoBase(ds), cli: { synthetic: 10 }, cost: { 'Red propia': 10, Adamo: 10 }, churnE: 20,
  scope: { version: 1, category: 'Red propia', networkGroup: 'Acceso radio residencial' } });

test('estado estricto conserva ámbito v1; escenarios previos sin ámbito siguen válidos', () => {
  const s = shared();
  assert.deepEqual(JSON.parse(JSON.stringify(s.estadoSchema.parse(scoped()))), scoped());
  assert.deepEqual(JSON.parse(JSON.stringify(s.estadoSchema.parse(estadoBase(ds)))), estadoBase(ds));
  for (const scope of [
    { version: 2, category: 'Red propia' }, { version: 1, category: 'Proveedor inventado' },
    { version: 1, category: 'Red propia', product: 'Adamo' }, { version: 1, networkGroup: 'Hotspot' },
    { version: 1, category: 'Red propia', networkGroup: '' }, { version: 1, category: 'Red propia', config: {} },
    { version: 1, category: 'Red propia', networkGroup: 'x'.repeat(161) },
  ]) assert.throws(() => s.estadoSchema.parse({ ...estadoBase(ds), scope }));
});

test('cálculo y exportación del escenario guardado sólo afectan al contrato del grupo elegido', () => {
  const st = shared().estadoSchema.parse(scoped()) as Estado;
  const before = JSON.stringify(ds), result = calcular(ds, st);
  assert.equal(result.con[0].p, 10); assert.equal(result.con[0].c1, 44);
  for (const index of [1, 2]) {
    assert.equal(result.con[index].p, 0); assert.equal(result.con[index].i1, ds.contratos[index].ingreso);
    assert.equal(result.con[index].c1, ds.contratos[index].coste); assert.equal(result.con[index].dI, 0);
  }
  const exported = generarResultado(ds, st, result);
  assert.deepEqual(exported.precios.map(p => p.contrato), ['radio']);
  assert.equal(exported.avisos.length, 1); assert.equal(exported.avisos[0].contratos, 1);
  assert.equal(JSON.stringify(ds), before);
});

test('POST de guardado almacena exactamente el ámbito; escritura sólo en el doble sintético', async () => {
  const s = shared(), calls = { inserts: 0, audits: 0 }; let saved: Estado | undefined;
  const route = load('app/api/admin/subida-precios/escenarios/route.ts', name => {
    if (name === 'next/server') return { NextRequest };
    if (name === '@prisma/client') return { Prisma };
    if (name === 'zod') return { z };
    if (name === '@/lib/subida-precios/auth') return { requireSubidaAuth: async () => ({ userId: 3 }) };
    if (name === '../_shared') return { ...s, auditar: async () => { calls.audits++; } };
    if (name === '@/lib/prisma') return { prisma: { $queryRaw: async (q: any) => {
      if (String(q.sql).includes('SELECT count')) return [{ n: BigInt(0) }];
      assert.match(String(q.sql), /INSERT INTO area2_subida_escenarios/);
      calls.inserts++; saved = JSON.parse(q.values[2]); return [{ id: 'synthetic-only' }];
    } } };
    return denied(name);
  });
  const url = 'https://synthetic.invalid/api/admin/subida-precios/escenarios';
  const response = await route.POST(new NextRequest(url, { method: 'POST', headers: { origin: 'https://synthetic.invalid', 'content-type': 'application/json' },
    body: JSON.stringify({ estado: scoped(), periodo: { desde: '2026-11', hasta: '2026-11' } }) }));
  assert.equal(response.status, 201); assert.deepEqual(saved?.scope, scoped().scope);
  assert.deepEqual(calls, { inserts: 1, audits: 1 });
});
