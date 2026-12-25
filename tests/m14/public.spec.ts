import { test } from '@playwright/test';
import { readonlyNetwork, noOverflow, check } from './browser';
import { STAGING_ORIGIN } from '../../scripts/m14/safety.mjs';

test('Login staging: formulario claro y móvil sin desbordes, sin enviar credenciales', async ({ browser }, info) => {
  const context = await browser.newContext({ viewport: info.project.use.viewport, serviceWorkers: 'block' });
  const guard = await readonlyNetwork(context);
  const page = await context.newPage();
  try {
    const response = await page.goto(`${STAGING_ORIGIN}/login`, { waitUntil: 'domcontentloaded' });
    check(response?.status() === 200, 'M14_LOGIN_HTTP');
    check(new URL(page.url()).pathname !== '/acceso-staging', 'M14_ACCESO_STAGING_PROTEGIDO');
    await page.getByRole('heading', { name: 'Iniciar sesión', exact: true }).waitFor({ state: 'visible' });
    await page.getByLabel('Email', { exact: true }).waitFor({ state: 'visible' });
    await page.getByLabel('Contraseña', { exact: true }).waitFor({ state: 'visible' });
    check(await page.getByRole('button', { name: 'Iniciar sesión con Microsoft', exact: true }).isVisible(), 'M14_LOGIN_MICROSOFT');
    await page.getByRole('button', { name: 'Cliente', exact: true }).click();
    check(await page.getByRole('button', { name: 'Iniciar sesión con Microsoft', exact: true }).count() === 0, 'M14_LOGIN_SELECTOR_CLIENTE');
    await page.getByRole('button', { name: 'Administrador', exact: true }).click();
    await noOverflow(page);
    check(guard.counters.pageErrors + guard.counters.httpErrors === 0, 'M14_LOGIN_ERROR');
    check(guard.counters.mutations === 0, 'M14_MUTACION_BLOQUEADA');
  } finally { await context.close(); }
});

for (const path of ['/admin/estado-panel', '/admin/rentabilidad', '/empleado/nominas']) {
  test(`Sin sesión: ${path} no muestra información privada`, async ({ browser }, info) => {
    const context = await browser.newContext({ viewport: info.project.use.viewport, serviceWorkers: 'block' });
    const guard = await readonlyNetwork(context);
    const page = await context.newPage();
    try {
      const response = await page.goto(STAGING_ORIGIN + path, { waitUntil: 'domcontentloaded' });
      check(response && response.status() < 500, 'M14_SIN_SESION_HTTP');
      check(new URL(page.url()).pathname !== '/acceso-staging', 'M14_ACCESO_STAGING_PROTEGIDO');
      await page.waitForURL(url => url.origin === STAGING_ORIGIN && url.pathname === '/login', { timeout: 15000 });
      check(await page.locator('table tbody tr, [data-dashboard-block="margen"]').count() === 0, 'M14_SIN_SESION_DATOS');
      check(guard.counters.mutations === 0, 'M14_MUTACION_BLOQUEADA');
    } finally { await context.close(); }
  });
}
