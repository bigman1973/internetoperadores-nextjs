import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// Ejecutar: pnpm exec tsx scripts/test-area5-nominas-ui.tsx
// Componente real, SSR real y hooks deterministas, como test-area5-personal-ui.
// Sesión, HTTP y efectos son dobles: no navegador, Next, Graph, Prisma ni red.
const file = resolve(__dirname, '../app/empleado/nominas/page.tsx');
const source = readFileSync(file, 'utf8');
const authenticated = {
  status: 'authenticated',
  data: { user: { id: 'usuario-propio', name: 'Nombre del navegador NO autorizado', email: 'selector@example.invalid', role: 'SUPER_ADMIN' } },
};
const response = (data: unknown, ok = true) => ({ ok, json: async () => data });
const docUrl = (id: string) => `/api/empleado/nominas/documento/${id}`;
const ownName = 'Persona propia sintética';
const nomina = (index = 0, documentos: any[] = [{ url: docUrl(`recibo-${index}`), tipo: 'NOMINA' }]) => ({
  id: `nomina-${index}`, mes: index % 12 + 1, anio: 2026 - Math.floor(index / 12),
  devengadoTotal: '2345.67', netoPercibir: '1876.50', liquidacionNeto: null,
  liquidacionDevengado: null, irpf: '350.17', ssTrabajador: 119, documentos,
});
const payload = (overrides: Record<string, any> = {}) => ({
  empleado: { nombreCompleto: ownName }, nominas: [nomina()], hayMas: false, offset: 0, isImpersonating: false,
  ...overrides,
});
const money = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const deferred = () => {
  let release!: (value: any) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<any>((resolve, fail) => { release = resolve; reject = fail; });
  return { promise, release, reject };
};
globalThis.fetch = async () => { throw new Error('Red real prohibida en esta prueba'); };

function load(simulatedReact: any, fetchDouble: any, auth: any) {
  const mod: any = { exports: {} };
  const code = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, AbortController, fetch: fetchDouble,
    require(name: string) {
      if (name === 'react') return simulatedReact;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'next-auth/react') return { useSession: () => auth };
      if (name === '@heroicons/react/24/outline') return new Proxy({}, { get: () => () => null });
      throw new Error(`Import real/no previsto: ${name}`);
    },
  }, { filename: file });
  return mod.exports.default;
}

function mount(fetchDouble: any, initialAuth: any = authenticated) {
  const auth = structuredClone(initialAuth);
  const slots: any[] = [];
  const requests: { url: string; options: any }[] = [];
  let cursor = 0;
  let dirty = false;
  let mounted = true;
  let writesAfterUnmount = 0;
  let effects: (() => void)[] = [];
  const changed = (old: any[] | undefined, deps: any[]) => !old || !deps || old.length !== deps.length || deps.some((value, i) => !Object.is(value, old[i]));
  const simulatedReact = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: any) => {
        if (!mounted) { writesAfterUnmount++; return; }
        slots[i] = typeof value === 'function' ? value(slots[i]) : value;
        dirty = true;
      }];
    },
    useRef(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: initial };
      return slots[i];
    },
    useCallback(fn: any, deps: any[]) {
      const i = cursor++;
      if (changed(slots[i]?.deps, deps)) slots[i] = { value: fn, deps };
      return slots[i].value;
    },
    useEffect(fn: () => any, deps: any[]) {
      const i = cursor++;
      if (changed(slots[i]?.deps, deps)) {
        const previous = slots[i];
        slots[i] = { deps, cleanup: previous?.cleanup };
        effects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = fn();
        });
      }
    },
  };
  const Component = load(simulatedReact, (url: string, options: any) => {
    requests.push({ url, options });
    return fetchDouble(url, options);
  }, auth);
  let tree: any;
  function render() { cursor = 0; dirty = false; tree = Component(); return tree; }
  async function flush() {
    for (let i = 0; i < 20; i++) {
      render();
      const pending = effects; effects = []; pending.forEach(fn => fn());
      await new Promise(resolve => setImmediate(resolve));
      if (!dirty && !effects.length) return tree;
    }
    throw new Error('Hooks simulados sin estabilizar');
  }
  function unmount() { mounted = false; effects = []; slots.forEach(slot => slot?.cleanup?.()); }
  return { auth, render, flush, unmount, requests, get tree() { return tree; }, get writesAfterUnmount() { return writesAfterUnmount; } };
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement(tree)) return [];
  return [tree, ...nodes((tree.props as any).children)];
}
const by = (tree: any, predicate: (node: any) => boolean) => nodes(tree).filter(predicate);
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (React.isValidElement(tree)) return text((tree.props as any).children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
const html = (tree: any) => renderToStaticMarkup(tree);
const links = (tree: any) => by(tree, node => node.type === 'a');
const articles = (tree: any) => by(tree, node => node.type === 'article');
function button(tree: any, label: string) {
  const found = by(tree, node => node.type === 'button' && text(node) === label)[0];
  assert.ok(found, `Botón ${label}`); return found;
}
function noPrevious(tree: any) {
  assert.equal(articles(tree).length, 0);
  assert.equal(links(tree).length, 0);
  assert.doesNotMatch(text(tree), /Persona propia sintética|Alejandro sintético|2345|2345,67|1876,50/);
}
function assertRequests(requests: ReturnType<typeof mount>['requests']) {
  for (const { url, options } of requests) {
    assert.match(url, /^\/api\/empleado\/nominas(?:\?offset=[1-9]\d*)?$/);
    assert.doesNotMatch(url, /\bas=|selector|usuario-propio|sessionId/);
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
  }
}
let pruebas = 0;
async function test(title: string, fn: () => any) { await fn(); pruebas++; console.log(`ok ${pruebas} - ${title}`); }

async function main() {
  await test('SSR real: título estable, carga accesible y ninguna nómina ni llamada HTTP', () => {
    for (const status of ['loading', 'authenticated']) {
      const Component = load(React, () => assert.fail('SSR no pide red'), { ...authenticated, status });
      const output = renderToStaticMarkup(React.createElement(Component));
      assert.match(output, /Mis nóminas/); assert.match(output, /Cargando tus nóminas/);
      assert.doesNotMatch(output, /Nombre del navegador|selector|recibo-0|<table/);
    }
  });
  await test('la sesión loading no consulta ni arrastra datos; autenticada inicia GET sin query', async () => {
    const page = mount(async () => response(payload()), { ...authenticated, status: 'loading' });
    await page.flush(); assert.equal(page.requests.length, 0); noPrevious(page.tree);
    page.auth.status = 'authenticated'; await page.flush();
    assert.equal(page.requests[0].url, '/api/empleado/nominas');
    assert.match(text(page.tree), new RegExp(ownName)); assertRequests(page.requests);
  });
  await test('nombre y estado acting son exclusivamente los devueltos por API, no sesión ni selector local', async () => {
    for (const acting of [false, true]) {
      const auth = structuredClone(authenticated) as any;
      if (!acting) auth.data.impersonation = { sessionId: 'acting-sintetico', targetName: 'Nombre NO autorizado' };
      const page = mount(async () => response(payload({ empleado: { nombreCompleto: 'Alejandro sintético' }, isImpersonating: acting })), auth);
      await page.flush();
      assert.equal(text(by(page.tree, node => node.type === 'h1')[0]), 'Mis nóminas');
      assert.match(text(page.tree), /Alejandro sintético/);
      assert.equal(text(page.tree).includes('Vista de la identidad activa'), acting);
      assert.match(text(page.tree), /Solo ves tus nóminas y tus recibos individuales/);
      assert.doesNotMatch(html(page.tree), /Nombre del navegador|Nombre NO autorizado|selector@example|SUPER_ADMIN|Nóminas de/);
      assert.equal(by(page.tree, node => node.type === 'select').length, 0); assertRequests(page.requests);
    }
  });
  await test('tarjetas móvil primero sin tabla de 680px; importes Decimal/string, ceros y liquidación', async () => {
    const page = mount(async () => response(payload({ nominas: [{ ...nomina(), liquidacionNeto: '100.50', liquidacionDevengado: '200.25', irpf: '0', ssTrabajador: null }] })));
    await page.flush(); const output = html(page.tree);
    assert.equal(articles(page.tree).length, 1);
    assert.equal(by(page.tree, node => node.type === 'table').length, 0);
    assert.doesNotMatch(output, /overflow-x-auto|min-w-\[680px\]/);
    for (const expected of ['Enero 2026', 'Devengado', 'Neto a percibir', 'IRPF', 'SS trabajador', 'Liquidación neta incluida', 'Liquidación devengada incluida', money(2345.67), money(1876.5), money(100.5), money(200.25), '—']) assert.ok(text(page.tree).includes(expected), expected);
    assert.doesNotMatch(text(page.tree), /NaN|undefined|Infinity/);
  });
  await test('PDF: solo ruta relativa exacta, longitud 4..220 y caracteres permitidos; rel completo y toque 44px', async () => {
    const valid = ['abcd', 'A0!_.~-z', 'a'.repeat(220)];
    const bad = [
      'https://externo.invalid/recibo.pdf', '//externo.invalid/recibo.pdf', 'javascript:alert(1)',
      '/api/admin/nominas/download/privado', `${docUrl('abcd')}?as=ajeno`, `${docUrl('abcd')}#pdf`,
      docUrl('abc'), docUrl('a'.repeat(221)), docUrl('abcd/otro'), docUrl('%2Fabcd'),
      `${docUrl('abcd')}\n`, `${docUrl('abcd')}\r\n`, `${docUrl('abcd')}\u2028`,
      ` ${docUrl('abcd')}`, docUrl('ábcde'), docUrl('abc:d'), '/API/empleado/nominas/documento/abcd',
    ];
    const docs = [
      ...valid.map((id, i) => ({ url: docUrl(id), tipo: i === 1 ? 'LIQUIDACION' : 'NOMINA' })),
      ...bad.map(url => ({ url, tipo: 'NOMINA' })), null, {}, { url: 12, tipo: 'NOMINA' },
    ];
    const page = mount(async () => response(payload({ nominas: [nomina(0, docs)] })));
    await page.flush();
    assert.deepEqual(links(page.tree).map(link => link.props.href), valid.map(docUrl));
    for (const link of links(page.tree)) {
      assert.equal(link.props.target, '_blank'); assert.equal(link.props.rel, 'noopener noreferrer');
      assert.match(link.props.className, /min-h-\[44px\]/); assert.match(link.props.className, /min-w-\[44px\]/);
    }
    assert.match(text(page.tree), /Liquidación PDF/);
    assert.doesNotMatch(html(page.tree), /externo.invalid|javascript:|api\/admin\/nominas/);
  });
  await test('sin documento válido no hay fallback a archivoUrl ni driveItemId', async () => {
    const page = mount(async () => response(payload({ nominas: [{ ...nomina(0, [{ driveItemId: 'drive-privado', tipo: 'NOMINA' }]), archivoUrl: 'https://privado.invalid/legado.pdf' }] })));
    await page.flush(); assert.equal(links(page.tree).length, 0);
    assert.match(text(page.tree), /Recibo individual no disponible/);
    assert.doesNotMatch(html(page.tree), /drive-privado|privado.invalid/);
    assert.doesNotMatch(source, /archivoUrl|driveItemId|getQueryParam|useImpersonation|impersonatedEmail|\?as=|\/api\/admin\/nominas/);
  });
  await test('vacío real conserva nombre del servidor, sin documentos ni botón de paginación', async () => {
    const page = mount(async () => response(payload({ nominas: [] }))); await page.flush();
    assert.match(text(page.tree), /Todavía no tienes nóminas disponibles/);
    assert.match(text(page.tree), new RegExp(ownName)); assert.equal(links(page.tree).length, 0);
    assert.equal(by(page.tree, node => node.type === 'button').length, 0);
  });
  await test('cargar más solicita offset25/50, borra datos visibles al cargar y acumula solo respuestas propias', async () => {
    const second = deferred(); const third = deferred();
    const firstBatch = Array.from({ length: 25 }, (_, i) => nomina(i));
    const secondBatch = Array.from({ length: 25 }, (_, i) => nomina(i + 25));
    let call = 0;
    const page = mount(async () => ++call === 1 ? response(payload({ nominas: firstBatch, hayMas: true })) : call === 2 ? second.promise : third.promise);
    await page.flush(); assert.equal(articles(page.tree).length, 25);
    button(page.tree, 'Cargar más').props.onClick(); noPrevious(page.render()); await page.flush();
    assert.match(text(page.tree), /Cargando/); assert.equal(page.requests[1].url, '/api/empleado/nominas?offset=25');
    second.release(response(payload({ nominas: secondBatch, hayMas: true, offset: 25 }))); await page.flush();
    assert.equal(articles(page.tree).length, 50);
    button(page.tree, 'Cargar más').props.onClick(); noPrevious(page.render()); await page.flush();
    assert.equal(page.requests[2].url, '/api/empleado/nominas?offset=50');
    third.release(response(payload({ nominas: [nomina(50)], offset: 50 }))); await page.flush();
    assert.equal(articles(page.tree).length, 51);
    assert.equal(by(page.tree, node => node.type === 'button').length, 0); assertRequests(page.requests);
  });
  await test('doble clic en cargar más no duplica solicitudes ni cambia offset', async () => {
    const pending = deferred(); let call = 0;
    const page = mount(async () => ++call === 1 ? response(payload({ hayMas: true })) : pending.promise);
    await page.flush(); const more = button(page.tree, 'Cargar más');
    more.props.onClick(); more.props.onClick(); await page.flush();
    assert.equal(page.requests.length, 2);
    pending.release(response(payload({ nominas: [nomina(1)], offset: 25 }))); await page.flush();
    assert.equal(articles(page.tree).length, 2);
  });

  const failures: [string, () => any][] = [
    ['HTTP 403', () => response(payload(), false)],
    ['error en HTTP 200', () => response(payload({ offset: 25, error: 'Marcador-privado-servidor' }))],
    ['red', () => { throw new Error('Marcador-privado-servidor'); }],
    ['JSON ilegible', () => ({ ok: true, json: async () => { throw new Error('Marcador-privado-servidor'); } })],
    ['contrato nulo', () => response(null)],
    ['sin nombre', () => response(payload({ offset: 25, empleado: {} }))],
    ['sin estado acting', () => response(payload({ offset: 25, isImpersonating: undefined }))],
    ['hayMas mal tipado', () => response(payload({ offset: 25, hayMas: 'false' }))],
    ['offset incorrecto', () => response(payload({ offset: 100 }))],
    ['nóminas no son array', () => response(payload({ offset: 25, nominas: {} }))],
    ['documentos no son array', () => response(payload({ offset: 25, nominas: [{ ...nomina(), documentos: {} }] }))],
    ['importe inválido', () => response(payload({ offset: 25, nominas: [{ ...nomina(), netoPercibir: 'NaN' }] }))],
  ];
  for (const [label, fail] of failures) await test(`${label}: error cerrado sin datos anteriores y reintento explícito desde inicio`, async () => {
    let call = 0;
    const pending = deferred();
    const page = mount(async () => ++call === 1 ? response(payload({ hayMas: true })) : call === 2 ? pending.promise : response(payload()));
    await page.flush(); assert.equal(articles(page.tree).length, 1);
    button(page.tree, 'Cargar más').props.onClick(); noPrevious(page.render()); await page.flush();
    try { pending.release(await fail()); } catch (error) { pending.reject(error); }
    await page.flush(); noPrevious(page.tree);
    assert.equal(by(page.tree, node => node.props.role === 'alert').length, 1);
    assert.doesNotMatch(html(page.tree), /Marcador-privado-servidor/);
    const retry = button(page.tree, 'Reintentar'); assert.match(retry.props.className, /min-h-\[44px\]/);
    retry.props.onClick(); retry.props.onClick(); noPrevious(page.render()); await page.flush();
    assert.equal(page.requests.length, 3); assert.equal(page.requests[2].url, '/api/empleado/nominas');
    assert.equal(articles(page.tree).length, 1); assertRequests(page.requests);
  });
  await test('error inicial permite reintentar sin query ni datos técnicos', async () => {
    let call = 0;
    const page = mount(async () => ++call === 1 ? response({ error: 'Marcador-privado-servidor' }, false) : response(payload()));
    await page.flush(); noPrevious(page.tree); assert.match(text(page.tree), /No se pudieron cargar tus nóminas/);
    button(page.tree, 'Reintentar').props.onClick(); await page.flush();
    assert.deepEqual(page.requests.map(req => req.url), ['/api/empleado/nominas', '/api/empleado/nominas']);
    assert.equal(articles(page.tree).length, 1);
  });
  await test('cambio efectivo user.id limpia antes del efecto, aborta y consulta de nuevo sin query', async () => {
    const pending = deferred(); let call = 0;
    const page = mount(async () => ++call === 1 ? response(payload()) : pending.promise);
    await page.flush(); page.auth.data.user.id = 'otra-identidad-efectiva';
    noPrevious(page.render()); await page.flush(); noPrevious(page.tree);
    assert.equal(page.requests.length, 2); assert.equal(page.requests[1].url, '/api/empleado/nominas');
    pending.release(response(payload({ empleado: { nombreCompleto: 'Segunda persona sintética' } }))); await page.flush();
    assert.match(text(page.tree), /Segunda persona sintética/); assert.doesNotMatch(text(page.tree), new RegExp(ownName));
  });
  await test('acting sessionId cambia o se restaura aunque user.id sea el mismo: nunca conserva el historial previo', async () => {
    let call = 0;
    const page = mount(async () => response(payload({ empleado: { nombreCompleto: `Identidad servidor ${++call}` } })));
    await page.flush();
    for (const sessionId of ['acting-uno', 'acting-dos', null]) {
      if (sessionId) page.auth.data.impersonation = { sessionId };
      else delete page.auth.data.impersonation;
      const previous = `Identidad servidor ${call}`;
      assert.doesNotMatch(text(page.render()), new RegExp(previous));
      assert.equal(links(page.tree).length, 0); await page.flush();
      assert.match(text(page.tree), new RegExp(`Identidad servidor ${call}`));
    }
    assert.equal(page.requests.length, 4); assertRequests(page.requests);
  });
  await test('revalidar el objeto de sesión sin cambiar clave efectiva no recarga; nombre/rol del navegador no mandan', async () => {
    const page = mount(async () => response(payload())); await page.flush();
    page.auth.data = { ...page.auth.data, user: { ...page.auth.data.user, name: 'Otro nombre no autorizado', role: 'RRHH' } };
    await page.flush(); assert.equal(page.requests.length, 1);
    assert.match(text(page.tree), new RegExp(ownName)); assert.doesNotMatch(text(page.tree), /Otro nombre|RRHH/);
  });
  await test('session loading posterior oculta inmediatamente los datos, aborta pendientes y no consulta', async () => {
    const pending = deferred(); let call = 0;
    const page = mount(async () => ++call === 1 ? response(payload({ hayMas: true })) : pending.promise);
    await page.flush(); button(page.tree, 'Cargar más').props.onClick(); await page.flush();
    const signal = page.requests[1].options.signal;
    page.auth.status = 'loading'; noPrevious(page.render()); await page.flush();
    assert.equal(signal.aborted, true); assert.equal(page.requests.length, 2);
    pending.release(response(payload({ offset: 25 }))); await page.flush(); noPrevious(page.tree);
    page.auth.status = 'authenticated'; await page.flush();
    assert.equal(page.requests[2].url, '/api/empleado/nominas');
    // La doble respuesta deliberadamente devuelve offset25 y falla cerrado al reiniciar en cero.
    noPrevious(page.tree);
  });
  await test('sesión perdida o sin user.id no muestra datos ni dispara consultas', async () => {
    for (const next of [{ status: 'unauthenticated', data: null }, { status: 'authenticated', data: { user: {} } }]) {
      const page = mount(async () => response(payload())); await page.flush();
      Object.assign(page.auth, next); noPrevious(page.render()); await page.flush(); noPrevious(page.tree);
      assert.equal(page.requests.length, 1); assert.match(text(page.tree), /Inicia sesión/);
    }
  });
  for (const staleKind of ['éxito', 'fallo', 'body JSON tardío']) await test(`carrera ${staleKind}: una petición antigua abortada no sustituye la identidad actual`, async () => {
    const old = deferred(); let call = 0;
    const page = mount(async () => {
      call++;
      if (call === 1) return staleKind === 'body JSON tardío' ? { ok: true, json: () => old.promise } : old.promise;
      return response(payload({ empleado: { nombreCompleto: 'Identidad vigente sintética' } }));
    });
    await page.flush(); const oldSignal = page.requests[0].options.signal;
    page.auth.data.user.id = 'identidad-vigente'; await page.flush(); assert.equal(oldSignal.aborted, true);
    assert.match(text(page.tree), /Identidad vigente sintética/);
    if (staleKind === 'fallo') old.reject(new Error('fallo antiguo'));
    else old.release(staleKind === 'body JSON tardío' ? payload() : response(payload()));
    await page.flush(); assert.match(text(page.tree), /Identidad vigente sintética/);
    assert.doesNotMatch(text(page.tree), new RegExp(ownName)); assert.equal(page.requests.length, 2);
  });
  await test('desmontar aborta la petición y una resolución tardía no escribe estado', async () => {
    const pending = deferred(); const page = mount(async () => pending.promise);
    await page.flush(); page.unmount(); assert.equal(page.requests[0].options.signal.aborted, true);
    pending.release(response(payload())); await new Promise(resolve => setImmediate(resolve));
    assert.equal(page.writesAfterUnmount, 0);
  });
  await test('cambio de identidad declarado por servidor entre páginas falla cerrado en vez de mezclar personas', async () => {
    for (const changed of [{ empleado: { nombreCompleto: 'Ajena sintética' } }, { isImpersonating: true }]) {
      let call = 0;
      const page = mount(async () => response(++call === 1 ? payload({ hayMas: true }) : payload({ offset: 25, ...changed })));
      await page.flush(); button(page.tree, 'Cargar más').props.onClick(); await page.flush();
      noPrevious(page.tree); assert.doesNotMatch(text(page.tree), /Ajena sintética/);
      assert.equal(by(page.tree, node => node.props.role === 'alert').length, 1);
    }
  });
  console.log(JSON.stringify({ ok: true, pruebas, evidencia: 'COMPONENTE_REAL_SSR_HOOKS_SESION_E_INTERACCION_CON_DOBLES', navegador: false, red: false, sesionesReales: false, databaseWrites: false }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
