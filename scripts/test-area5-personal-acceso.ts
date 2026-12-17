import assert from 'node:assert/strict';
import test from 'node:test';
import { resolverAccesoPersonal } from '../lib/area5/personal-acceso';

const david = { id: 52, activo: true, rol: 'GERENTE', email: 'david.perez@internetoperadores.com' };
function fixture(principal: typeof david | null = david, id?: unknown, tokenEmail = 'david.perez@internetoperadores.com', tokenRole = 'GERENTE', impersonation?: unknown) {
  const fixtureId = arguments.length >= 2 ? id : '52';
  const consultas: unknown[] = [];
  const db = { usuarioAdmin: { findUnique: async (q: unknown) => { consultas.push(q); return principal; } } };
  const session = { user: { id: fixtureId, email: tokenEmail, role: tokenRole, userType: 'admin' }, ...(impersonation !== undefined && { impersonation }) };
  return { consultas, run: () => resolverAccesoPersonal(db as any, session as any) };
}

test('SQL por id y select explícito; JWT no es autoridad salarial', async () => {
  const f = fixture(david, '52', 'lorena@internetoperadores.com', 'VISOR');
  const r = await f.run();
  assert.equal(r.puedeVerSalarios, true);
  assert.deepEqual(f.consultas, [{ where: { id: 52 }, select: { id: true, activo: true, rol: true, email: true } }]);
});
for (const [nombre, principal] of [
  ['email SQL revocado aunque JWT siga David', { ...david, email: 'lorena@internetoperadores.com' }],
  ['rol SQL revocado aunque JWT siga GERENTE', { ...david, rol: 'RRHH' }],
  ['admin no-base con rol GERENTE', { ...david, email: 'otra.persona@example.invalid' }],
] as const) test(nombre, async () => { assert.equal((await fixture(principal).run()).puedeVerSalarios, false); });
for (const impersonation of [{ id: 52 }, {}, false, 'acting']) test(`actuación no concede salario: ${JSON.stringify(impersonation)}`, async () => {
  assert.equal((await fixture(david, '52', david.email, 'GERENTE', impersonation).run()).puedeVerSalarios, false);
});
for (const [nombre, principal] of [
  ['inactivo', { ...david, activo: false }], ['no encontrado', null], ['id discordante', { ...david, id: 53 }],
] as const) test(`actor ${nombre} no válido`, async () => { assert.deepEqual(await fixture(principal).run(), { principal: null, puedeVerSalarios: false }); });
for (const id of [undefined, null, '', '0', '-1', '1.5', 'Infinity', 'NaN', ' 52', '52x', '9007199254740993']) test(`id inválido ${String(id)} no consulta SQL`, async () => {
  const f = fixture(david, id); assert.deepEqual(await f.run(), { principal: null, puedeVerSalarios: false }); assert.equal(f.consultas.length, 0);
});
test('error SQL no cae al email del JWT ni concede permiso', async () => {
  await assert.rejects(resolverAccesoPersonal({ usuarioAdmin: { findUnique: async () => { throw Error('SQL sintético'); } } } as any, { user: { id: '52', email: david.email } } as any), /SQL sintético/);
});
