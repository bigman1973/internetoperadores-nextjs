import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { NextRequest, NextResponse } from 'next/server';
import * as registry from '../lib/area4/section-registry';
import * as policy from '../lib/area4/policy';
import * as requestPolicy from '../lib/area4/request-policy';
import * as legacy from '../lib/m365-legacy-policy';
import { highRiskApiRequirement } from '../lib/high-risk-api-policy';
import { hasAltaContractCapability } from '../lib/altas/contrato-access';

const src = fs.readFileSync('proxy.js', 'utf8');
const code = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} as any };
let authenticated = true;
let active = true;
let read = true;
let write = false;
vm.runInNewContext(code, { module, exports: module.exports, process: { env: {} }, console, performance, Headers, URL, require: (name: string) => {
      // Observational dependency only; all original IO and policy assertions remain unchanged.
      if (['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name)) return { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} }

  if (name === './lib/admin-render-surface') return { ADMIN_RENDER_SURFACE_HEADER: 'x-test-render-surface', adminRenderSurface: () => 'test' };
  if (name === './lib/finanzas/conciliar-runtime') return { conciliarRuntimeConfigured: () => null };
  if (name === './lib/high-risk-api-policy') return { highRiskApiRequirement };
  if (name === './lib/altas/contrato-access') return { hasAltaContractCapability };
  if (name === './lib/m365-legacy-policy') return legacy;
  if (name === '@/lib/area4/section-registry') return registry;
  if (name === '@/lib/area4/policy') return policy;
  if (name === '@/lib/area4/request-policy') return requestPolicy;
  if (name === 'next/server') return { NextResponse };
  if (name === 'next-auth/jwt') return { getToken: async () => authenticated ? { id: '1', userType: 'admin' } : null };
  if (name === '@/lib/prisma') return { default: {
    usuarioAdmin: { findUnique: async () => ({ activo: active, rol: 'VISOR', roles: [], permisos: [{ lectura: read, escritura: write, area: { codigo: 'admin.finanzas.analitica_costes' } }, { lectura: true, escritura: false, area: { codigo: 'admin.personal' } }] }) },
    permisoArea: { findMany: async () => [] },
  } };
  throw new Error('Módulo inesperado');
}});
async function status(path: string, method = 'GET') {
  return (await module.exports.proxy(new NextRequest(`https://panel.test${path}`, { method }))).status;
}
async function main() {
  for (const path of ['/api/admin/finanzas/rentabilidad', '/api/admin/finanzas/rentabilidad/servicios', '/api/admin/finanzas/rentabilidad/proveedores', '/api/admin/finanzas/rentabilidad/lineas']) {
    assert.equal(await status(path), 200);
    assert.equal(await status(path, 'POST'), 403);
    write = true;
    assert.equal(await status(path, 'POST'), 200);
    write = false;
    read = false;
    assert.equal(await status(path), 403);
    read = true;
    active = false;
    assert.equal(await status(path), 401);
    active = true;
    authenticated = false;
    assert.equal(await status(path), 401);
    authenticated = true;
  }
  assert.equal(await status('/api/admin/finanzas/desconocido'), 403);
  console.log('Middleware de rentabilidad: rutas registradas, lectura/escritura existentes respetadas, sesión y usuario activo requeridos; cero cambios de permisos.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
