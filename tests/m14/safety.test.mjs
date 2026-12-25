import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stagingOrigin, networkDecision, loadProfile, validLiveSession, horizontalOverflow, STAGING_ORIGIN, PROFILE_KEYS } from '../../scripts/m14/safety.mjs';
import { parseArgs, main, ROOT } from '../../scripts/m14/run.mjs';

const dir = mkdtempSync(join(tmpdir(), 'm14-safety-'));
const profilePath = join(dir, 'profile.json');
const statePath = join(dir, 'session.json');
const session = { cookies: [{ name: 'synthetic-not-an-auth-token', value: 'fixture-inerte', domain: 'staging.internetoperadores.com', secure: true, path: '/', expires: Date.now() / 1000 + 3600 }], origins: [] };
const data = () => ({ schema: 'io.m14.synthetic-stage.v1', origin: STAGING_ORIGIN, syntheticDataOnly: true, noExternalIntegrations: true,
  roles: PROFILE_KEYS.map((key, index) => ({ key, role: key === 'superadmin' ? 'SUPER_ADMIN' : key === 'contabilidad' ? 'CONTABILIDAD' : 'VISOR',
    userId: 910001 + index, email: `m14-${key}@example.invalid`, acting: key === 'actuando-tecnico', storageState: statePath,
    ownPayrollMarker: `m14-propia-${index}`, foreignPayrollMarker: `m14-propia-${(index + 1) % PROFILE_KEYS.length}`, deniedApiPaths: [] })) });
function save(profile = data(), state = session) {
  writeFileSync(statePath, JSON.stringify(state), { mode: 0o600 }); chmodSync(statePath, 0o600);
  writeFileSync(profilePath, JSON.stringify(profile), { mode: 0o600 }); chmodSync(profilePath, 0o600);
}
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('M14 destino canónico: staging exclusivo', () => assert.equal(stagingOrigin(), STAGING_ORIGIN));
for (const value of ['https://internetoperadores.com', 'https://www.internetoperadores.com', 'https://staging.internetoperadores.com.evil.invalid', 'http://staging.internetoperadores.com', 'https://staging.internetoperadores.com:444', 'https://user@staging.internetoperadores.com', 'https://staging.internetoperadores.com/login', 'https://staging.internetoperadores.com/?x=1', 'https://staging.internetoperadores.com/#x', '//staging.internetoperadores.com', 'not-a-url']) {
  test(`M14 rechaza destino no canónico: ${value}`, () => assert.throws(() => stagingOrigin(value), /M14_/));
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT']) {
  test(`M14 bloquea toda mutación ${method}`, () => assert.equal(networkDecision(STAGING_ORIGIN + '/api/admin/clientes', method), 'mutation'));
}
for (const path of ['/api/cron/rentabilidad-daily', '/api/auth/callback/credentials', '/api/auth/signin/azure-ad', '/api/auth/csrf', '/api/admin/impersonation/start', '/api/impersonation/stop', '/api/admin/sync', '/api/admin/importar', '/api/admin/exportar', '/api/admin/descargar']) {
  test(`M14 nunca ejecuta autenticación, cron o comando: ${path}`, () => assert.equal(networkDecision(STAGING_ORIGIN + path, 'GET'), 'blocked'));
}
test('M14 no sigue redirecciones ni recursos a producción, Azure o ISP', () => {
  for (const value of ['https://www.internetoperadores.com/admin', 'https://login.microsoftonline.com/test', 'https://isp.example.invalid/api', 'https://otro.invalid/logo.png']) assert.equal(networkDecision(value, 'GET'), 'blocked');
});
test('M14 permite solo lecturas necesarias de staging', () => {
  for (const path of ['/login', '/admin', '/admin/crm', '/api/auth/session', '/api/empleado/nominas?offset=0', '/_next/static/chunk.js', '/images/logo.svg']) assert.equal(networkDecision(STAGING_ORIGIN + path, 'GET'), 'allow');
});
test('M14 perfil ausente bloquea: nunca skip ni credenciales de fallback', () => assert.throws(() => loadProfile(undefined, ROOT), /M14_BLOQUEADO_FALTAN_SESIONES_SINTETICAS/));
test('M14 acepta únicamente la forma privada sintética, no una autenticación', () => { save(); assert.equal(loadProfile(profilePath, ROOT).roles.length, 5); });
for (const mutate of [
  p => { p.syntheticDataOnly = false; }, p => { p.noExternalIntegrations = false; }, p => { p.origin = 'https://www.internetoperadores.com'; },
  p => { p.roles.pop(); }, p => { p.roles[1].key = p.roles[0].key; }, p => { p.roles[1].email = 'persona@example.com'; },
  p => { p.roles[1].role = 'SUPER_ADMIN'; }, p => { p.roles[4].acting = false; }, p => { p.roles[1].foreignPayrollMarker = p.roles[1].ownPayrollMarker; },
  p => { p.roles[1].deniedApiPaths = ['/api/cron/run']; },
]) {
  test(`M14 perfil inválido ${mutate.toString().replace(/\s+/g, ' ')}`, () => { const p = data(); mutate(p); save(p); assert.throws(() => loadProfile(profilePath, ROOT), /M14_/); });
}
test('M14 no acepta perfil legible por otros procesos', () => { save(); chmodSync(profilePath, 0o644); assert.throws(() => loadProfile(profilePath, ROOT), /M14_PERFIL_PRIVADO/); });
test('M14 no acepta symlink como entrada privada', () => { save(); const link = join(dir, 'link.json'); symlinkSync(profilePath, link); assert.throws(() => loadProfile(link, ROOT), /M14_PERFIL_PRIVADO/); });
for (const modify of [
  s => { s.cookies[0].domain = '.internetoperadores.com'; }, s => { s.cookies[0].expires = 1; },
  s => { s.cookies[0].secure = false; }, s => { s.origins = [{ origin: 'https://www.internetoperadores.com', localStorage: [] }]; },
]) test('M14 rechaza sesión caducada o fuera del dominio staging', () => { const s = structuredClone(session); modify(s); save(data(), s); assert.throws(() => loadProfile(profilePath, ROOT), /M14_SESION_NO_EXCLUSIVA/); });
test('M14 coteja identidad, rol y actuación contra sesión nativa, no mock', () => {
  const role = data().roles[1];
  const live = { user: { id: String(role.userId), email: role.email, role: role.role, userType: 'admin' } };
  assert.equal(validLiveSession(live, role), true);
  for (const user of [{ ...live.user, id: 'otro' }, { ...live.user, email: 'real@example.com' }, { ...live.user, role: 'SUPER_ADMIN' }, { ...live.user, userType: 'cliente' }]) assert.equal(validLiveSession({ user }, role), false);
  assert.equal(validLiveSession({ ...live, impersonation: {} }, role), false);
});
test('M14 desborde real, no tablas de scroll legítimo ni invisibles', () => {
  assert.deepEqual(horizontalOverflow([{ visible: true, right: 450, left: 0, scrollContainer: false, tag: 'DIV' }, { visible: true, right: 900, left: 0, scrollContainer: true, tag: 'TD' }, { visible: false, right: 900, left: 0, scrollContainer: false, tag: 'ASIDE' }], 390), ['DIV']);
});
test('M14 CLI exige un modo inequívoco e informe fuera repo', () => {
  assert.equal(parseArgs(['--full', '--output', dir]).mode, 'full');
  assert.throws(() => parseArgs(['--skip']), /M14_/);
  assert.throws(() => parseArgs(['--full', '--output', join(ROOT, 'test-output')]), /M14_/);
  assert.throws(() => parseArgs(['--public', '--output', 'relative']), /M14_/);
});
test('M14 completo solo explícito: sin perfil devuelve exit1 y nunca acredita E2E', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/m14-validacion.yml'), 'utf8');
  assert.doesNotMatch(workflow, /^\s*pull_request_target:/m);
  assert.doesNotMatch(workflow, /branches: \[main\]/);
  assert.match(workflow, /pull_request:\n    branches: \[staging\]\n/);
  assert.match(workflow, /github\.event_name == 'pull_request' && github\.base_ref == 'staging'/);
  const fullJob = workflow.slice(workflow.indexOf('\n  full-manual:'));
  assert.match(fullJob, /if: github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/staging' && inputs\.mode == 'full'\n/);
  assert.match(fullJob, /name: m14\/completo-manual\n/);
  assert.match(fullJob, /run: git switch -C staging\n/);
  assert.match(fullJob, /node scripts\/m14\/run\.mjs --full --output/);
  assert.doesNotMatch(fullJob, /pull_request|continue-on-error|with-publication-lock|release-guard|git push/);
  const old = process.env.M14_PROFILE_FILE; delete process.env.M14_PROFILE_FILE;
  try {
    const output = join(dir, 'blocked');
    assert.equal(main(['--full', '--output', output]), 1);
    const report = JSON.parse(readFileSync(join(output, 'resumen.json')));
    assert.equal(report.publishAllowed, false); assert.equal(report.ok, false); assert.equal(report.total, 0);
    assert.equal(report.code, 'M14_BLOQUEADO_FALTAN_SESIONES_SINTETICAS');
  } finally { if (old !== undefined) process.env.M14_PROFILE_FILE = old; }
});
