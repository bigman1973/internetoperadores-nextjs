import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { area4RegisteredSurface, area4RegisteredSurfacePaths } from '../lib/area4/section-registry';
import { area4RequestCapabilities, area4CommandBodyLimit } from '../lib/area4/request-policy';
import { evaluateArea4Capability } from '../lib/area4/policy';

const file = (path: string) => readFileSync(path, 'utf8');

test('M13 registra ruta y API Production una sola vez, sin baseline ni grants nuevos', () => {
  for (const [path, kind] of [['/admin/finanzas/grupos', 'page'], ['/api/admin/finanzas/grupos', 'api']] as const) {
    const match = area4RegisteredSurface(path, kind)!;
    assert.ok(match);
    assert.equal(match.section.areaCode, 'admin.finanzas.grupos');
    assert.equal(match.baseline, false);
    assert.equal(match.surface.baselineDescriptor, undefined);
    assert.equal(match.surface.availability?.stagingOnly, undefined);
    assert.equal(match.surface.availability?.needsFinance, true);
    assert.equal(area4RegisteredSurfacePaths(kind).filter(p => p === path).length, 1);
  }
  for (const path of ['/api/admin/finanzas/grupos/extra', '/admin/finanzas/grupos/extra']) assert.equal(area4RegisteredSurface(path, 'api'), null);
  assert.equal(area4CommandBodyLimit('/api/admin/finanzas/grupos', 'POST'), 16384);
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/grupos', method: 'GET' }), ['lectura']);
  // Main reserves the global extra C classifier for its established commands.
  // M13's native confirm/dismiss authority remains owner + actor 3 in its writer.
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/grupos', method: 'POST', action: 'confirm' }), ['lectura', 'escritura']);
  assert.match(file('lib/m13/write.ts'), /command\.action === 'confirm'.*command\.action === 'dismiss'.*!access\.canConfirm.*access\.actorId !== 3/);
  assert.match(file('lib/m13/access.ts'), /const canConfirm = writable && actorId === 3/);
});

test('registrar M13 no concede acceso por permiso padre ni por sesión de actuación', () => {
  const principal = { id: 814, activo: true, rol: 'VISOR', roles: [] } as const;
  const input = { principal, grants: [], codigoArea: 'admin.finanzas.grupos', capability: 'lectura', isImpersonating: false, permissionsAdopted: true, newSurfaceConsent: false, requireExactGrant: true } as const;
  assert.equal(evaluateArea4Capability(input), false);
  assert.equal(evaluateArea4Capability({ ...input, isImpersonating: true }), false);
  assert.equal(evaluateArea4Capability({ ...input, newSurfaceConsent: true }), false);
});

test('migración Production conserva exactamente el DDL Stage, sin semillas ni modificaciones ajenas', () => {
  const stage = file('scripts/m13/20261225_m13_grupos_staging.sql');
  const production = file('scripts/m13/20261228_m13_grupos_production.sql');
  const ddl = (source: string) => source.slice(source.indexOf('CREATE TABLE IF NOT EXISTS m13_grupos'));
  assert.equal(ddl(production), ddl(stage));
  assert.match(production, /current_database\(\) <> 'railway'/);
  assert.match(production, /current_user <> 'postgres'/);
  assert.match(production, /SET LOCAL search_path = public/);
  assert.equal((production.match(/CREATE TABLE IF NOT EXISTS m13_/g) ?? []).length, 4);
  assert.equal((production.match(/CREATE INDEX IF NOT EXISTS m13_/g) ?? []).length, 2);
  assert.doesNotMatch(production, /ALTER TABLE|CREATE USER|CREATE ROLE|GRANT |INSERT INTO|UPDATE |DELETE FROM/);
  for (const source of [file('lib/m13/read.ts'), file('lib/m13/write.ts')]) {
    assert.doesNotMatch(source, /(?:FROM|INTO|UPDATE|DELETE FROM) m13_/);
    assert.doesNotMatch(source, /CREATE TABLE|ALTER TABLE|CREATE INDEX/);
  }
});

test('página y M11 son componentes reales, sin stub ni bypass de sesión o permisos', () => {
  const page = file('app/admin/finanzas/grupos/page.tsx');
  const bridge = file('components/admin/m13/GroupsWithReports.tsx');
  const route = file('app/api/admin/finanzas/grupos/route.ts');
  assert.match(page, /await requireM13Access\(\)/);
  assert.match(page, /return <GroupsWithReports\s*\/>/);
  assert.match(bridge, /usePanelReport/);
  assert.match(bridge, /useMemo/);
  assert.match(bridge, /allowClientVersion: false/);
  assert.match(route, /requireM13Access\(true\)/);
  assert.match(route, /request\.headers\.get\('origin'\)/);
  assert.match(route, /private, no-store/);
  for (const name of ['core', 'alerts', 'read', 'write', 'access', 'runtime']) {
    assert.doesNotMatch(file(`lib/m13/${name}.ts`), /fetch\(|process\.env\.[A-Z_]+\s*=(?!=)|\.usuarioAdmin\.(?:create|update|delete)/);
  }
});
