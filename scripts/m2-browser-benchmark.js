/* M2 · Medición manual desde la consola de una sesión normal de staging.
 * No autentica, no cambia identidad, no extrae cookies/tokens, no escribe datos de negocio.
 * Ejecutar antes y después en cada identidad; Actuar como se inicia/finaliza en su UI normal.
 * La primera muestra NO demuestra arranque en frío de Vercel. La muestra caliente son 3 repeticiones.
 * Los tiempos de página son navegación HTML + carga inicial de datos en un iframe same-origin;
 * NO son LCP de una ventana principal ni prueban aceptación móvil. Las capturas se hacen aparte.
 */
(async function m2Benchmark() {
  'use strict';
  if (location.origin !== 'https://staging.internetoperadores.com') throw new Error('M2: sólo staging.');
  if (window.__m2Running) throw new Error('M2: ya hay una medición activa.');
  const meta = window.__m2Meta;
  if (!meta || !['antes', 'despues'].includes(meta.phase) || !['superadmin', 'tecnico_actuar_como'].includes(meta.role) || !/^[a-f0-9]{40}$/i.test(meta.sha || '')) {
    throw new Error('M2: definir __m2Meta con phase antes/despues, role superadmin/tecnico_actuar_como y sha completo del despliegue visible.');
  }
  const routes = [
    ['Dashboard', '/admin', null],
    ['CRM resumen', '/admin/crm', null],
    ['CRM empresas', '/admin/crm/empresas', '/api/admin/crm/empresas?limit=20'],
    ['CRM ficha', null, null],
    ['CRM contactos', '/admin/crm/contactos', null],
    ['Facturación', '/admin/facturacion', '/api/admin/facturacion-banco?limit=1&anio=2026'],
    ['Finanzas', '/admin/finanzas', '/api/admin/finanzas/dashboard?year=2026'],
    ['Rentabilidad', '/admin/rentabilidad', null],
    ['Conciliar', '/admin/finanzas/conciliar', '/api/admin/finanzas/conciliar'],
    ['Facturas que faltan', '/admin/rentabilidad/facturas-faltantes', '/api/admin/rentabilidad/invoices?year=2026'],
    ['Usuarios', '/admin/usuarios', '/api/admin/usuarios'],
    ['Draxton inicio', '/admin/clientes/ggcc/draxton', null],
    ['Draxton contratos', '/admin/clientes/ggcc/draxton/contratos', '/api/admin/clientes/ggcc/draxton/contratos'],
    ['Draxton seguimiento', '/admin/clientes/ggcc/draxton/seguimiento', '/api/admin/clientes/ggcc/draxton/seguimiento/balance-mensual?anio=2026'],
    ['Draxton personal', '/admin/clientes/ggcc/draxton/personal', '/api/admin/clientes/ggcc/draxton/personal-contrato'],
    ['Draxton actualizaciones', '/admin/clientes/ggcc/draxton/actualizaciones', '/api/admin/clientes/ggcc/draxton/actualizaciones'],
    ['Draxton finanzas', '/admin/clientes/ggcc/draxton/finanzas', '/api/admin/clientes/ggcc/draxton/finanzas'],
    ['Estado de cuentas', '/admin/finanzas/estado-cuentas', '/api/admin/finanzas/estado-cuentas'],
    ['Mi espacio: calendario', '/admin/empleados/calendario', '/api/admin/calendario'],
    ['Mi espacio: vacaciones', '/admin/empleados/vacaciones', '/api/admin/vacaciones'],
  ];
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const round = n => Math.round(n * 10) / 10;
  const relative = url => {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) return 'OTRO_ORIGEN';
    // Las peticiones auxiliares nunca conservan códigos OAuth, URLs firmadas ni búsquedas personales.
    const safe = new URLSearchParams();
    for (const [key, value] of u.searchParams) {
      if (['limit', 'page', 'anio', 'year'].includes(key) && /^\d{1,6}$/.test(value)) safe.append(key, value);
    }
    return u.pathname + (safe.size ? '?' + safe.toString() : '');
  };
  const samples = [];
  window.__m2Running = true;
  const startedAt = new Date().toISOString();
  try {
    // Sólo id de la primera ficha visible en el lector normal; no se conserva su contenido.
    try {
      const r = await fetch('/api/admin/crm/empresas?limit=1', { credentials: 'same-origin', cache: 'no-store' });
      if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
        const data = await r.json();
        const id = data.companies?.[0]?.id;
        if (typeof id === 'string' && id.length < 200) {
          routes[3][1] = '/admin/crm/empresas/' + encodeURIComponent(id);
          routes[3][2] = '/api/admin/crm/empresas/' + encodeURIComponent(id);
        }
      }
    } catch { /* Se informa sin ficha visible, sin inventar id. */ }
    for (const [name, path, api] of routes) {
      if (!path) { samples.push({ name, phase: 'sin_ficha_visible', status: 'NO_MEDIDO' }); continue; }
      for (let repetition = 0; repetition < 4; repetition++) {
        const sample = { name, path, phase: repetition === 0 ? 'primera_muestra_frio_no_acreditado' : 'caliente', repetition };
        if (api) {
          const start = performance.now();
          try {
            const r = await fetch(api, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(30000) });
            await r.arrayBuffer();
            sample.api = { path: api, status: r.status, finalPath: relative(r.url), ms: round(performance.now() - start), json: !!r.headers.get('content-type')?.includes('application/json'), serverTiming: r.headers.get('server-timing'), vercelId: r.headers.get('x-vercel-id') };
            sample.api.acceptedForThreshold = r.ok && sample.api.json && sample.api.finalPath === api;
          } catch { sample.api = { path: api, error: 'TIMEOUT_O_RED' }; }
        } else sample.api = { status: 'SSR_O_SIN_API_INDEPENDIENTE' };
        const frame = document.createElement('iframe');
        frame.title = 'M2: medición temporal';
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1440px;height:1000px;border:0;pointer-events:none;';
        const start = performance.now();
        try {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('TIMEOUT_PAGINA')), 30000);
            frame.onload = () => { clearTimeout(timer); resolve(); };
            frame.onerror = () => { clearTimeout(timer); reject(new Error('ERROR_PAGINA')); };
            frame.src = path;
            document.body.appendChild(frame);
          });
          const child = frame.contentWindow;
          const finalPath = relative(child.location.href);
          if (child.location.origin !== location.origin) throw new Error('OTRO_ORIGEN');
          let ready = false;
          let quiet = 0;
          let lastCount = -1;
          const waitingSince = performance.now();
          while (performance.now() - waitingSince < 30000) {
            const doc = child.document;
            const resources = child.performance.getEntriesByType('resource');
            const pending = [...doc.querySelectorAll('[aria-busy="true"], [role="progressbar"], .animate-spin')].length;
            const loading = /^(Cargando(?:\.{3}|…)?|Cargando datos(?:\.{3}|…)?|Preparando(?:\.{3}|…)?)$/i.test((doc.querySelector('main')?.textContent || '').trim());
            if (resources.length === lastCount && pending === 0 && !loading) quiet++; else quiet = 0;
            lastCount = resources.length;
            if (quiet >= 3) { ready = true; break; }
            await delay(200);
          }
          const nav = child.performance.getEntriesByType('navigation')[0];
          const apiResources = child.performance.getEntriesByType('resource').filter(r => new URL(r.name).pathname.startsWith('/api/')).map(r => ({ path: relative(r.name), startMs: round(r.startTime), durationMs: round(r.duration), endMs: round(r.responseEnd) }));
          const mainText = (child.document.querySelector('main')?.textContent || '').trim();
          const errorText = (child.document.title + ' ' + mainText).slice(0, 1000);
          const denied = /sin permiso|no autorizado|no tienes acceso|acceso denegado|acceso restringido/i.test(errorText);
          const notFound = /404|this page could not be found|página no encontrada|pagina no encontrada/i.test(errorText);
          const serverError = /application error|internal server error|se ha producido un error/i.test(errorText);
          const httpStatus = nav && nav.responseStatus > 0 ? nav.responseStatus : null;
          sample.page = { finalPath, redirected: new URL(finalPath, location.origin).pathname !== new URL(path, location.origin).pathname, denied, notFound, serverError, httpStatus, readyHeuristic: ready, iframeMs: round(performance.now() - start), ttfbMs: nav ? round(nav.responseStart) : null, loadMs: nav ? round(nav.loadEventEnd) : null, apiResources };
          sample.page.acceptedForThreshold = ready && !!mainText && !sample.page.redirected && !denied && !notFound && !serverError && httpStatus !== null && httpStatus >= 200 && httpStatus < 300;
        } catch { sample.page = { error: 'TIMEOUT_RED_O_IFRAME_NO_PERMITIDO', ms: round(performance.now() - start) }; }
        finally { frame.remove(); }
        samples.push(sample);
        console.info('M2', name, sample.phase, sample.api.ms ?? sample.api.status, sample.page.loadMs ?? sample.page.error);
        await delay(250);
      }
    }
    // Sólo métricas y rutas; no cuerpos, cabeceras de autenticación, datos personales ni cookies.
    const result = { version: 2, role: meta.role, phase: meta.phase, sha: meta.sha, origin: location.origin, startedAt, finishedAt: new Date().toISOString(), coldStartVerified: false, pageMeasurement: 'IFRAME_1440_LOAD_Y_DATOS_HEURISTICA_NO_LCP', samples };
    window.__m2Result = result;
    console.info('M2 terminado. Copiar sólo window.__m2Result, nunca cookies ni sesión.');
    console.table(samples.map(s => ({ pagina: s.name, muestra: s.phase, api_ms: s.api?.ms ?? s.status ?? s.api?.status, pagina_load_ms: s.page?.loadMs, datos_listos: s.page?.readyHeuristic, redirigida: s.page?.redirected })));
    return result;
  } finally { window.__m2Running = false; }
})();
