import type { Page, BrowserContext, TestInfo } from '@playwright/test';
import { networkDecision, STAGING_ORIGIN, DENIAL_TEXT, validLiveSession } from '../../scripts/m14/safety.mjs';
import { sensitiveData, type Screen } from './contracts';

export function check(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code); // No DOM, cookies, payroll or response bodies in reports.
}
export async function readonlyNetwork(context: BrowserContext) {
  const counters = { mutations: 0, external: 0, pageErrors: 0, consoleErrors: 0, httpErrors: 0, failedRequests: 0, sensitiveResponses: 0 };
  let monitorSensitive = false;
  const pending = new Set<Promise<void>>();
  await context.route('**/*', async route => {
    const request = route.request();
    const decision = networkDecision(request.url(), request.method());
    if (decision !== 'allow') {
      if (decision === 'mutation') counters.mutations++;
      else counters.external++;
      return route.abort('blockedbyclient');
    }
    try {
      // route.continue can follow redirects without a new interception.
      // Fetch exactly one hop and validate Location before exposing a redirect.
      const response = await route.fetch({ maxRedirects: 0, timeout: 20000 });
      const location = response.headers()['location'];
      if (response.status() >= 300 && response.status() < 400 && location) {
        const target = new URL(location, request.url()).href;
        if (networkDecision(target, request.method()) !== 'allow') {
          counters.external++;
          return route.abort('blockedbyclient');
        }
      }
      return route.fulfill({ response });
    } catch {
      counters.failedRequests++;
      return route.abort('failed');
    }
  });
  context.on('page', page => {
    // Playwright captures aria snapshots even when traces/screenshots are off.
    // Replace only the artifact API: no DOM or application behavior is changed.
    page.ariaSnapshot = async () => '- note: "Contenido privado omitido por M14"';
    page.on('pageerror', () => counters.pageErrors++);
    page.on('console', message => { if (message.type() === 'error') counters.consoleErrors++; });
    page.on('requestfailed', request => { if (networkDecision(request.url(), request.method()) === 'allow') counters.failedRequests++; });
    page.on('response', response => {
      const path = new URL(response.url()).pathname;
      if (response.status() >= 500) counters.httpErrors++;
      if (monitorSensitive && path.startsWith('/api/') && !path.startsWith('/api/empleado/nominas') && !path.startsWith('/api/auth/')) {
        const operation = response.text().then(text => { if (sensitiveData.test(text)) counters.sensitiveResponses++; }).catch(() => {});
        pending.add(operation); operation.finally(() => pending.delete(operation));
      }
    });
  });
  return { counters, monitor: (enabled: boolean) => { monitorSensitive = enabled; }, settle: () => Promise.all([...pending]) };
}

export async function getJson(page: Page, path: string) {
  check(networkDecision(STAGING_ORIGIN + path, 'GET') === 'allow', 'M14_GET_NO_PERMITIDO');
  return page.evaluate(async pathname => {
    const response = await fetch(pathname, { cache: 'no-store', redirect: 'error' });
    const contentType = response.headers.get('content-type') || '';
    return { status: response.status, body: contentType.includes('application/json') ? await response.json() : null };
  }, path);
}

export async function verifySession(page: Page, role: any) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  const response = await getJson(page, '/api/auth/session');
  check(response.status === 200 && validLiveSession(response.body, role), 'M14_SESION_SINTETICA_INVALIDA_O_CADUCADA');
}

export async function loadScreen(page: Page, screen: Screen, allowed: boolean) {
  const response = await page.goto(screen.path, { waitUntil: 'domcontentloaded' });
  check(response && response.status() < 500, 'M14_CARGA_HTTP_ERROR');
  const current = new URL(page.url());
  check(current.pathname !== '/acceso-staging', 'M14_ACCESO_STAGING_PROTEGIDO');
  check(current.origin === STAGING_ORIGIN && !current.pathname.startsWith('/login'), 'M14_SESION_PERDIDA');
  if (!allowed) {
    // Denial must be demonstrable, never an empty heading or hidden element.
    const text = await page.locator('body').innerText();
    check(current.pathname !== screen.path || DENIAL_TEXT.test(text) || response.status() === 403 || response.status() === 404, 'M14_RUTA_PRIVADA_VISIBLE');
    if (current.pathname === screen.path) {
      check(await page.locator('table tbody tr, [data-dashboard-block="margen"]').count() === 0, 'M14_DATOS_TRAS_DENEGACION');
    }
    return;
  }
  check(current.pathname === screen.path, 'M14_PANTALLA_AUTORIZADA_REDIRECT');
  await page.locator(screen.ready).first().waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('[aria-busy="true"]:visible').first().waitFor({ state: 'hidden', timeout: 15000 });
  const text = await page.locator('body').innerText();
  check(!DENIAL_TEXT.test(text) && !/Application error|Internal Server Error|client-side exception|Error al cargar|No se han podido|No se pudo verificar/i.test(text), 'M14_ERROR_EN_PANTALLA');
}

export async function noOverflow(page: Page) {
  const measurement = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const overflow: string[] = [];
    for (const node of Array.from(document.querySelectorAll<HTMLElement>('main, header, main *'))) {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue;
      let scrollable = false;
      for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const s = getComputedStyle(parent);
        if (['auto', 'scroll'].includes(s.overflowX) && parent.scrollWidth > parent.clientWidth) { scrollable = true; break; }
      }
      if (!scrollable && (rect.right > width + 1 || rect.left < -1)) overflow.push(node.tagName);
    }
    return { width, documentWidth: document.documentElement.scrollWidth, count: overflow.length };
  });
  check(measurement.documentWidth <= measurement.width + 1 && measurement.count === 0, 'M14_DESBORDE_HORIZONTAL');
}

export async function warmLoad(page: Page, screen: Screen, info: TestInfo) {
  const times: number[] = [];
  for (let index = 0; index < 3; index++) {
    const start = performance.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator(screen.ready).first().waitFor({ state: 'visible', timeout: 15000 });
    await page.locator('[aria-busy="true"]:visible').first().waitFor({ state: 'hidden', timeout: 15000 });
    times.push(Math.round(performance.now() - start));
  }
  const median = [...times].sort((a, b) => a - b)[1];
  const metric = { screen: screen.key, samplesMs: times, medianMs: median, thresholdMs: 2000, warning: median >= 2000, mode: 'live-staging-readonly' };
  if (metric.warning) info.annotations.push({ type: 'aviso-rendimiento', description: `${screen.key}: ${median} ms en caliente; objetivo <2000 ms` });
  await info.attach('tiempo-caliente', { body: JSON.stringify(metric), contentType: 'application/json' });
  // Threshold is advisory as requested; functional/permission errors remain blocking.
}
