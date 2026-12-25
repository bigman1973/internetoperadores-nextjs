import { test } from '@playwright/test';
import { loadProfile, PROFILE_KEYS } from '../../scripts/m14/safety.mjs';
import { screens, allowedScreen, sensitiveMenuPaths } from './contracts';
import { readonlyNetwork, verifySession, getJson, loadScreen, noOverflow, warmLoad, check } from './browser';

// A missing profile is a failure, not a skipped/green role matrix.
const profile = loadProfile(process.env.M14_PROFILE_FILE, process.cwd());

async function setup(browser: any, info: any, key: string) {
  const role = profile.roles.find((r: any) => r.key === key);
  const context = await browser.newContext({ storageState: role.storageState, viewport: info.project.use.viewport,
    isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch, serviceWorkers: 'block' });
  const guard = await readonlyNetwork(context);
  const page = await context.newPage();
  try { await verifySession(page, role); }
  catch (error) { await context.close(); throw error; }
  guard.monitor(key !== 'superadmin');
  return { role, context, guard, page };
}

for (const key of PROFILE_KEYS) {
  for (const screen of screens) {
    const allowed = allowedScreen(key, screen.key);
    test(`${key} · ${screen.key} · ${allowed ? 'carga autorizada' : 'no debe verse'}`, async ({ browser }, info) => {
      const { context, guard, page } = await setup(browser, info, key);
      try {
        await loadScreen(page, screen, allowed);
        if (allowed) {
          await noOverflow(page);
          await warmLoad(page, screen, info);
          await guard.settle();
          check(guard.counters.pageErrors + guard.counters.httpErrors + guard.counters.failedRequests === 0, 'M14_ERRORES_DE_CARGA');
          check(guard.counters.consoleErrors === 0, 'M14_ERROR_CONSOLA');
          if (key !== 'superadmin') {
            check(await page.locator('[data-dashboard-block="margen"]').count() === 0, 'M14_MARGEN_VISIBLE');
            check(guard.counters.sensitiveResponses === 0, 'M14_DATOS_SENSIBLES_EN_RED');
          }
        }
        check(guard.counters.mutations === 0, 'M14_INTENTO_DE_ESCRITURA');
      } finally { await context.close(); }
    });
  }

  test(`${key} · menú por rol y cajón móvil`, async ({ browser }, info) => {
    const { context, guard, page } = await setup(browser, info, key);
    try {
      const initial = key === 'superadmin' || key === 'contabilidad' ? '/admin' : '/admin/clientes/ggcc/draxton/actualizaciones';
      await page.goto(initial, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-admin-sidebar-ssr] nav').first().waitFor({ state: 'attached' });
      const menu = page.locator('[data-admin-sidebar-ssr] nav');
      if (key !== 'superadmin') {
        for (const path of sensitiveMenuPaths) check(await menu.locator(`a[href="${path}"]`).count() === 0, 'M14_ENLACE_PRIVADO_EN_MENU');
      }
      if (key.startsWith('tecnico-') || key === 'actuando-tecnico') {
        for (const screen of screens.filter(s => s.key.startsWith('draxton-') && s.key !== 'draxton-finanzas')) {
          check(await menu.locator(`a[href="${screen.path}"]`).count() > 0, 'M14_FALTA_ENLACE_TECNICO');
        }
        check(await menu.locator('a[href*="/finanzas"], a[href="/admin/crm"], a[href="/admin/empleados"]').count() === 0, 'M14_MENU_TECNICO_FILTRA_DATOS');
      }
      if (info.project.name === 'movil-390') {
        await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
        await page.getByRole('dialog', { name: 'Navegación del panel', exact: true }).waitFor({ state: 'visible' });
        await page.getByRole('button', { name: 'Cerrar menú', exact: true }).click();
        await page.getByRole('dialog', { name: 'Navegación del panel', exact: true }).waitFor({ state: 'hidden' });
      }
      await noOverflow(page);
      check(guard.counters.mutations === 0, 'M14_INTENTO_DE_ESCRITURA');
    } finally { await context.close(); }
  });

  test(`${key} · Mis nóminas: propias, nunca ajenas ni selector de identidad`, async ({ browser }, info) => {
    const { role, context, guard, page } = await setup(browser, info, key);
    try {
      const own = await getJson(page, '/api/empleado/nominas');
      check(own.status === 200 && Array.isArray(own.body?.nominas), 'M14_NOMINAS_PROPIAS_NO_CARGAN');
      const wire = JSON.stringify(own.body);
      check(wire.includes(role.ownPayrollMarker) && !wire.includes(role.foreignPayrollMarker), 'M14_NOMINA_AJENA_O_FIXTURE_AUSENTE');
      const selected = await getJson(page, '/api/empleado/nominas?usuarioId=99999999');
      check([400, 403, 404].includes(selected.status), 'M14_SELECTOR_IDENTIDAD_ACEPTADO');
      check(!JSON.stringify(selected.body).includes(role.foreignPayrollMarker), 'M14_NOMINA_AJENA_EN_RESPUESTA');
      for (const path of ['/api/empleado/nominas/documento/' + role.foreignPayrollMarker, ...role.deniedApiPaths]) {
        const response = await getJson(page, path);
        check([400, 401, 403, 404].includes(response.status), 'M14_API_PRIVADA_NO_DENEGADA');
        check(!JSON.stringify(response.body).includes(role.foreignPayrollMarker), 'M14_API_DENEGADA_CONTIENE_DATOS');
      }
      check(guard.counters.mutations === 0, 'M14_INTENTO_DE_ESCRITURA');
    } finally { await context.close(); }
  });
}

test('Actuar como · sesión efectiva técnica ya existente, sin iniciar ni finalizar actuación', async ({ browser }, info) => {
  const { role, context, guard, page } = await setup(browser, info, 'actuando-tecnico');
  try {
    check(role.acting === true, 'M14_ACTUACION_NO_EXISTENTE');
    await page.goto('/admin/clientes/ggcc/draxton/actualizaciones', { waitUntil: 'domcontentloaded' });
    check(await page.getByText(/Actuando como|Estás actuando como/).count() > 0, 'M14_ACTUACION_SIN_AVISO');
    // Do not click Start/Stop. The normal role matrix proves effective grants.
    check(await page.locator('a[href="/admin/rentabilidad"], a[href="/admin/empleados/nominas"]').count() === 0, 'M14_ACTUACION_HEREDA_PRIVILEGIOS');
    check(guard.counters.mutations === 0, 'M14_ACTUACION_ESCRITURA');
  } finally { await context.close(); }
});
