import test from 'node:test';
import assert from 'node:assert/strict';
import { readonlyNetwork } from './browser';
import { STAGING_ORIGIN } from '../../scripts/m14/safety.mjs';

async function harness(url: string, method = 'GET', status = 200, location?: string) {
  let handler: any;
  let pageObserver: any;
  const calls = { fetch: 0, aborted: false, fulfilled: false, options: null as any };
  const context = { route: async (_: string, fn: any) => { handler = fn; }, on: (_: string, fn: any) => { pageObserver = fn; } };
  const guard = await readonlyNetwork(context as any);
  const route = {
    request: () => ({ url: () => url, method: () => method }),
    fetch: async (options: any) => { calls.fetch++; calls.options = options; return { status: () => status, headers: () => location ? { location } : {} }; },
    fulfill: async () => { calls.fulfilled = true; }, abort: async () => { calls.aborted = true; },
  };
  await handler(route);
  return { guard, calls, pageObserver };
}

test('M14 red: toda petición de escritura se bloquea antes de hacer fetch', async () => {
  const { guard, calls } = await harness(STAGING_ORIGIN + '/api/admin/clientes', 'POST');
  assert.equal(calls.fetch, 0); assert.equal(calls.aborted, true); assert.equal(guard.counters.mutations, 1);
});
test('M14 red: destino producción directo nunca llega a fetch', async () => {
  const { calls } = await harness('https://www.internetoperadores.com/admin');
  assert.equal(calls.fetch, 0); assert.equal(calls.aborted, true); assert.equal(calls.fulfilled, false);
});
test('M14 red: un 307 a producción no se sigue ni se entrega al navegador', async () => {
  const { guard, calls } = await harness(STAGING_ORIGIN + '/login', 'GET', 307, 'https://www.internetoperadores.com/login');
  assert.equal(calls.fetch, 1); assert.equal(calls.options.maxRedirects, 0);
  assert.equal(calls.aborted, true); assert.equal(calls.fulfilled, false); assert.equal(guard.counters.external, 1);
});
test('M14 red: un redirect a Azure o cron tampoco se sigue', async () => {
  for (const target of ['https://login.microsoftonline.com/test', '/api/cron/rentabilidad-daily', '//otro.invalid/login']) {
    const { calls } = await harness(STAGING_ORIGIN + '/login', 'GET', 302, target);
    assert.equal(calls.options.maxRedirects, 0); assert.equal(calls.aborted, true); assert.equal(calls.fulfilled, false);
  }
});
test('M14 red: una redirección interna de staging conserva la respuesta', async () => {
  const { calls } = await harness(STAGING_ORIGIN + '/login', 'GET', 307, '/acceso-staging?next=%2Flogin');
  assert.equal(calls.options.maxRedirects, 0); assert.equal(calls.fulfilled, true); assert.equal(calls.aborted, false);
});
test('M14 red: una lectura normal se sirve sin duplicar la petición', async () => {
  const { calls } = await harness(STAGING_ORIGIN + '/api/auth/session');
  assert.equal(calls.fetch, 1); assert.equal(calls.fulfilled, true); assert.equal(calls.aborted, false);
});
test('M14 privacidad: los snapshots de error no pueden extraer el árbol privado', async () => {
  const { pageObserver } = await harness(STAGING_ORIGIN + '/login');
  const page: any = { ariaSnapshot: async () => 'SUELDO-PRIVADO-NUNCA-EN-INFORME', on: () => {} };
  pageObserver(page);
  const snapshot = await page.ariaSnapshot();
  assert.equal(snapshot.includes('SUELDO-PRIVADO'), false); assert.equal(snapshot.includes('omitido'), true);
});
