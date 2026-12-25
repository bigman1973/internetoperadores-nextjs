import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import * as respuestas from '../lib/area5/nominas-respuesta';

// Ejecutar: node_modules/.bin/tsx scripts/test-area5-nominas-respuesta.ts
// Response y fixtures locales. No se cargan rutas, Prisma, Graph ni parsers de PDF.
const { ErrorRespuestaNominas, esObjetoNominas, fetchRespuestaNominas, mensajeErrorNominas, puedeImportarMes } = respuestas;
globalThis.fetch = async () => { throw new Error('Red real prohibida en esta batería sintética'); };
const anio = new Date().getFullYear();
const reference = 'mad1::iad1::test1-1234567890123-abcdef012345';
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });
const html = (status = 200) => new Response('<!DOCTYPE html><html>Protection: synthetic-private-marker</html>', {
  status, headers: { 'content-type': 'text/html' },
});
const valid = (data: unknown): data is Record<string, unknown> => esObjetoNominas(data);
const sync = (month = 8, dryRun = true) => ({
  success: true, dryRun, anio,
  resultados: [{ mes: month, success: true, summary: { empleados: 1 }, documentos: 1, davidSeparadoVerificado: true }],
  resumen: { totalArchivos: 2, exitosos: 1, fallidos: 0 },
});
const catalogo = () => ({
  anio, archivosOneDrive: [8, 9].map(monthNum => ({
    id: `synthetic-${monthNum}`, name: `Mes sintético ${monthNum}`, month: monthNum === 8 ? 'AGOSTO' : 'SEPTIEMBRE',
    monthNum, loaded: false, empleadosEnBD: 0, archivosDetectados: 2, individuales: 1,
    liquidaciones: 0, resumenDisponible: true,
  })), mesesCargados: [], totalMesesDisponibles: 2, totalMesesCargados: 0,
});

async function expectError(response: Response, tipo: respuestas.TipoErrorNominas, operacion: respuestas.OperacionNominas = 'comprobar') {
  let calls = 0;
  const error = await fetchRespuestaNominas(async () => { calls++; return response; }, { operacion, validar: valid })
    .then(() => { throw new Error('Una respuesta fallida no puede devolverse como éxito'); }, error => error);
  assert.ok(error instanceof ErrorRespuestaNominas);
  assert.equal(error.tipo, tipo);
  assert.equal(error.estado, response.status);
  assert.equal(calls, 1, 'No hay reintentos automáticos');
  assert.doesNotMatch(error.message, /Unexpected token|DOCTYPE|<html|synthetic-private-marker/i);
  assert.equal(Object.hasOwn(error, 'cause'), false);
  return error as respuestas.ErrorRespuestaNominas;
}

test('fetch Response 200: lee texto una vez y devuelve JSON válido, sin Response.json()', async () => {
  const response = json(sync());
  response.json = async () => { throw new Error('No usar Response.json()'); };
  let reads = 0;
  const originalText = response.text.bind(response);
  response.text = async () => { reads++; return originalText(); };
  const data = await fetchRespuestaNominas(async () => response, { operacion: 'comprobar', validar: valid });
  assert.equal(data.success, true);
  assert.equal(reads, 1);
  assert.equal(puedeImportarMes(data, anio, 8), true);
});

test('403 flag financiero: código seguro, bloqueo distinto de ACL y PDF', async () => {
  for (const field of ['codigo', 'code', 'error']) {
    const error = await expectError(json({ [field]: 'FINANCE_EXTERNAL_ACTIONS_DISABLED', errorOriginal: 'synthetic-private-marker' }, 403), 'bloqueo');
    assert.equal(error.codigo, 'FINANCE_EXTERNAL_ACTIONS_DISABLED');
    assert.match(error.message, /deshabilitada en este entorno/);
    assert.doesNotMatch(error.message, /desactiva|deshabilita el guard/i);
  }
});

test('403 sandbox: identifica bloqueo de entorno sin sugerir desactivar el guard', async () => {
  const error = await expectError(json({ codigo: 'FINANCE_STAGING_SANDBOX' }, 403), 'bloqueo');
  assert.match(error.message, /entorno de pruebas/);
});

test('403 ACL JSON: permisos; 403 HTML: acceso al despliegue no atribuido al ACL', async () => {
  const acl = await expectError(json({ error: 'Sin permisos de nóminas' }, 403), 'permisos');
  assert.match(acl.message, /No tienes permisos/);
  assert.equal(acl.codigo, undefined);
  const protection = await expectError(html(403), 'permisos');
  assert.match(protection.message, /acceso al despliegue/);
  assert.doesNotMatch(protection.message, /No tienes permisos/);
});

test('401 JSON y HTML: sesión caducada, no error de parseo ni del PDF', async () => {
  for (const response of [json({ error: 'No autenticado' }, 401), html(401)]) {
    const error = await expectError(response, 'sesion');
    assert.match(error.message, /iniciar sesión/);
  }
});

test('422 con resultados nunca es éxito aunque todos sus indicadores digan success:true', async () => {
  const error = await expectError(json(sync(), 422), 'pdf');
  assert.match(error.message, /conciliar el mes/);
  await expectError(json({ ...sync(), success: false }, 422), 'pdf');
});

test('502, 503 y 504: conexión/servicio, no fallo de PDF ni HTML visible', async () => {
  for (const status of [502, 503, 504]) {
    const error = await expectError(status === 503 ? json({ error: 'synthetic-private-marker' }, status) : html(status), 'conexion', 'importar');
    assert.equal(error.estado, status);
    assert.match(error.message, /estado del mes antes de repetir/);
  }
});

test('200 no JSON, JSON truncado o vacío: respuesta inválida sin contenido técnico visible', async () => {
  for (const response of [html(), new Response('{truncated'), new Response('')]) {
    const error = await expectError(response, 'respuesta');
    assert.match(error.message, /respuesta válida/);
  }
});

test('JSON incompleto, null, array o primitivo: falla el validador, nunca habilita importación', async () => {
  for (const body of [null, [], 'synthetic-private-marker', {}]) {
    await assert.rejects(() => fetchRespuestaNominas(async () => json(body), {
      operacion: 'comprobar', validar: (value): value is ReturnType<typeof sync> => puedeImportarMes(value, anio, 8),
    }), (error: unknown) => error instanceof ErrorRespuestaNominas && error.tipo === 'respuesta');
  }
});

test('200 success:false y error JSON no se confunden con éxito ni se imprimen en crudo', async () => {
  await expectError(json({ success: false, error: '<html>synthetic-private-marker</html>', resultados: [] }), 'pdf');
  await expectError(json({ error: 'synthetic-private-marker' }), 'servidor', 'estado');
});

test('422: conserva motivos controlados de persona, período, duplicado y David sin copiar texto original', async () => {
  for (const [raw, expected] of [
    ['No se importó el PDF 1 de 2 (tipo nomina_individual): La persona en el PDF no coincide con el nombre del archivo synthetic-private-marker', /persona del PDF/],
    ['El período impreso no coincide con la carpeta synthetic-private-marker', /período del PDF/],
    ['Hay dos PDF de nomina del mismo empleado; revisar antes de sumar synthetic-private-marker', /duplicados/],
    ['Falta el recibo individual separado de David en OneDrive o no coincide con su ficha de Personal.', /recibo separado de David/],
    ['El mismo PDF aparece en dos nóminas diferentes', /dos nóminas/],
  ] as const) {
    const error = await expectError(json({ success: false, resultados: [{ mes: 8, success: false, error: raw }] }, 422), 'pdf');
    assert.match(error.detalles.join(' '), expected);
    assert.doesNotMatch(error.detalles.join(' '), /synthetic-private-marker/);
    assert.ok(error.message.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 2);
  }
});

test('422: HTML, errores SQL y causas desconocidas no se muestran ni se copian a detalles', async () => {
  for (const raw of [
    '<html>El período impreso no coincide con la carpeta</html>',
    'Prisma SQLSTATE SELECT Hay dos PDF synthetic-private-marker',
    'synthetic-private-marker: diagnóstico no autorizado',
  ]) {
    const error = await expectError(json({ error: raw }, 422), 'pdf');
    assert.deepEqual(error.detalles, []);
    assert.doesNotMatch(error.message, /SQL|Prisma|synthetic-private-marker|<html/);
  }
});

const diagnosticName = 'NÓMINAS IO OCTUBRE 2026_PERSONA PRUEBA.pdf';
const diagnosticError = (name = diagnosticName, fields = 'líquido, coste total empresa') =>
  `Los importes de un PDF individual no concuerdan con el resumen de costes. No se ha contabilizado el mes. Fichero: ${name}. Campos: ${fields}.`;

test('Comprobar 422: conserva sólo fichero IO y etiquetas permitidas, nunca cifras', async () => {
  const error = await expectError(json({ dryRun: true, resultados: [{ error: diagnosticError() }] }, 422), 'pdf');
  assert(error.detalles.includes(`${diagnosticName}: líquido, coste total empresa.`));
  assert.doesNotMatch(JSON.stringify(error), /900[,.]02|1200|00000000T/);
  for (const [name, fields] of [
    ['NÓMINA SOTIC XXI OCTUBRE 2026_PERSONA.pdf', 'líquido'],
    [diagnosticName.replace('PERSONA PRUEBA', '00000000T'), 'líquido'],
    [diagnosticName.replace('PERSONA PRUEBA', '900,02'), 'líquido'],
    [diagnosticName, 'líquido 900,02'], [diagnosticName, '<script>'],
    [diagnosticName, 'campo desconocido'],
  ]) {
    const denied = await expectError(json({ dryRun: true, resultados: [{ error: diagnosticError(name, fields) }] }, 422), 'pdf');
    assert(!denied.detalles.some(detail => detail.includes('.pdf:')));
  }
  for (const op of ['importar', 'pdf', 'estado'] as const) {
    const denied = await expectError(json({ dryRun: true, resultados: [{ error: diagnosticError() }] }, 422), 'pdf', op);
    assert(!denied.detalles.some(detail => detail.includes(diagnosticName)));
  }
  for (const dryRun of [false, undefined, 'true']) {
    const denied = await expectError(json({ dryRun, resultados: [{ error: diagnosticError() }] }, 422), 'pdf');
    assert(!denied.detalles.some(detail => detail.includes(diagnosticName)));
  }
});

test('red interrumpida: error accionable y sin mensaje original, sin reintentar', async () => {
  let calls = 0;
  await assert.rejects(() => fetchRespuestaNominas(async () => {
    calls++;
    throw new TypeError('Failed to fetch: https://synthetic.invalid/?token=synthetic-private-marker');
  }, { operacion: 'pdf', validar: valid }), (error: unknown) => {
    assert.ok(error instanceof ErrorRespuestaNominas);
    assert.equal(error.tipo, 'conexion');
    assert.match(error.message, /estado del mes antes de repetir/);
    assert.doesNotMatch(JSON.stringify(error), /synthetic-private-marker|token|https:/);
    return true;
  });
  assert.equal(calls, 1);
});

test('lectura interrumpida del body: conserva solo HTTP y referencia segura', async () => {
  const response = json({}, 200, { 'x-vercel-id': reference });
  response.text = async () => { throw new Error('synthetic-private-marker'); };
  const error = await expectError(response, 'conexion');
  assert.equal(error.referencia, reference);
});

test('referencia Vercel: acepta formato acotado, rechaza URL, tokens, HTML y texto libre', async () => {
  const good = await expectError(json({}, 503, { 'x-vercel-id': reference }), 'conexion');
  assert.equal(good.referencia, reference);
  for (const value of ['https://synthetic.invalid', 'Bearer synthetic-private-marker', '<script>bad</script>', 'a'.repeat(180), 'mad1::short', 'mad1::../private-path']) {
    const error = await expectError(json({}, 503, { 'x-vercel-id': value }), 'conexion');
    assert.equal(error.referencia, undefined);
  }
});

test('no se expone el mensaje de errores no reconocidos', () => {
  assert.doesNotMatch(mensajeErrorNominas(new Error('Unexpected token < synthetic-private-marker')), /Unexpected|synthetic-private-marker/);
});

test('autorización de importar: exige dryRun, año, mes y resumen coherentes', () => {
  const good = sync();
  assert.equal(puedeImportarMes(good, anio, 8), true);
  for (const bad of [
    { ...good, dryRun: false }, { ...good, success: false }, { ...good, anio: anio - 1 },
    { ...good, resultados: [{ mes: 9, success: true }] }, { ...good, resultados: [] },
    { ...good, resultados: [{ mes: 8, success: false }] }, { ...good, resultados: [...good.resultados, ...good.resultados] },
    { ...good, resumen: { ...good.resumen, fallidos: 1 } }, { ...good, resumen: { ...good.resumen, exitosos: 0 } },
  ]) assert.equal(puedeImportarMes(bad, anio, 8), false);
});

test('David: septiembre de 2026 y posteriores exigen verificación explícita del recibo separado', () => {
  const result = (year: number, month: number, verified?: boolean) => ({
    ...sync(month), anio: year, resultados: [{ mes: month, success: true, davidSeparadoVerificado: verified }],
  });
  assert.equal(puedeImportarMes(result(2026, 8, false), 2026, 8), true);
  assert.equal(puedeImportarMes(result(2026, 9, true), 2026, 9), true);
  assert.equal(puedeImportarMes(result(2026, 9, false), 2026, 9), false);
  assert.equal(puedeImportarMes(result(2026, 9), 2026, 9), false);
  assert.equal(puedeImportarMes(result(2027, 1), 2027, 1), false);
});

// Ejecuta el componente real con hooks deterministas y fetch cerrado. No monta Next ni un servidor.
type Element = { type?: unknown; props?: Record<string, any> };
type MockResponse = Response | Error | (() => Promise<Response>);
function pageHarness(initialResponses: MockResponse[] = [json(catalogo())]) {
  const queue = [...initialResponses];
  const requests: { url: string; init?: RequestInit }[] = [];
  const hooks: any[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const react = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks[index], (value: any) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }];
    },
    useRef(initial: any) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useEffect(callback: () => void, dependencies: unknown[]) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || dependencies.some((value, i) => value !== previous[i])) {
        hooks[index] = [...dependencies]; effects.push(callback);
      }
    },
  };
  const filename = resolve(__dirname, '../app/admin/empleados/nominas/page.tsx');
  const js = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: Record<string, any> = {};
  const modules: Record<string, unknown> = {
    react, 'react/jsx-runtime': jsxRuntime, 'next/link': { __esModule: true, default: 'a' },
    '@/lib/area5/nominas-respuesta': respuestas,
    '@heroicons/react/24/outline': Object.fromEntries(['CloudArrowUpIcon', 'ArrowPathIcon', 'DocumentArrowUpIcon', 'CheckCircleIcon', 'XCircleIcon', 'ExclamationTriangleIcon', 'ArrowLeftIcon'].map(name => [name, 'svg'])),
  };
  const context = vm.createContext({
    exports, module: { exports }, Date, Set, FormData,
    require: (name: string) => {
      if (!Object.hasOwn(modules, name)) throw new Error(`Import real prohibido: ${name}`);
      return modules[name];
    },
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      assert.ok(queue.length, 'No se permite ninguna petición no prevista');
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return typeof next === 'function' ? next() : next;
    },
  });
  new vm.Script(js, { filename }).runInContext(context);
  function render(): Element {
    cursor = 0;
    return exports.default();
  }
  function nodes(node: any): Element[] {
    if (Array.isArray(node)) return node.flatMap(nodes);
    if (!node || typeof node !== 'object') return [];
    return [node, ...nodes(node.props?.children)];
  }
  function text(node: any): string {
    if (Array.isArray(node)) return node.map(text).join('');
    if (node === null || node === undefined || typeof node === 'boolean') return '';
    return typeof node === 'object' ? text(node.props?.children) : String(node);
  }
  const buttons = (label: string) => nodes(render()).filter(node => node.type === 'button' && text(node) === label);
  const input = () => nodes(render()).find(node => node.type === 'input')!;
  async function mount() {
    render();
    const pending = effects; effects = [];
    pending.forEach(effect => effect());
    await new Promise(resolve => setImmediate(resolve));
    return render();
  }
  return { mount, render, buttons, input, text, nodes, requests, enqueue: (...items: MockResponse[]) => queue.push(...items) };
}

test('UI: catálogo 200; Importar bloqueado incluso si se invoca el handler antes de Comprobar', async () => {
  const h = pageHarness();
  await h.mount();
  assert.equal(h.requests.length, 1);
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
  await h.buttons('Importar')[0].props!.onClick();
  assert.equal(h.requests.length, 1, 'El guard de interfaz impide POST sin comprobación');
  assert.match(h.text(h.render()), /Primero pulsa Comprobar/);
});

test('UI: comprobación correcta habilita solo su mes; importar consume comprobación y refresca estado', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json(sync()));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.equal(h.requests.length, 2, 'Sin refresco de Graph tras dryRun');
  assert.equal(h.buttons('Importar')[0].props!.disabled, false);
  assert.equal(h.buttons('Importar')[1].props!.disabled, true);
  const previewBody = JSON.parse(String(h.requests[1].init?.body));
  assert.deepEqual(previewBody, { anio, meses: [8], dryRun: true });
  h.enqueue(json(sync(8, false)), json(catalogo()));
  await h.buttons('Importar')[0].props!.onClick();
  assert.equal(JSON.parse(String(h.requests[2].init?.body)).dryRun, false);
  assert.equal(h.requests.length, 4);
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
});

test('UI: 422 con resultados success:true nunca habilita importación ni refresca estado', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json(sync(), 422));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
  assert.equal(h.requests.length, 2);
  assert.match(h.text(h.render()), /Revisar PDF o conciliación/);
  assert.doesNotMatch(h.text(h.render()), /Meses comprobados \(sin importar\): 1/);
});

test('UI: una nueva comprobación que falla por red revoca la anterior y no reintenta', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json(sync()));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.equal(h.buttons('Importar')[0].props!.disabled, false);
  h.enqueue(new TypeError('synthetic-private-marker'));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.equal(h.buttons('Importar')[0].props!.disabled, true);
  assert.equal(h.requests.length, 3);
  assert.doesNotMatch(h.text(h.render()), /synthetic-private-marker/);
});

test('UI: año/mes/modo incorrectos, resumen incompleto o David mal tipado no habilitan importación', async () => {
  for (const body of [
    { ...sync(), anio: anio - 1 }, sync(9), sync(8, false),
    { ...sync(), resumen: {} },
    { ...sync(), resultados: [{ ...sync().resultados[0], davidSeparadoVerificado: 'true' }] },
  ]) {
    const h = pageHarness();
    await h.mount();
    h.enqueue(json(body));
    await h.buttons('Comprobar')[0].props!.onClick();
    assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
    assert.match(h.text(h.render()), /incompleta o no corresponde/);
  }
});

test('UI: bloqueo del primer mes detiene Comprobar pendientes; detalles seguros plegados', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json({ codigo: 'FINANCE_EXTERNAL_ACTIONS_DISABLED' }, 403, { 'x-vercel-id': reference }));
  await h.buttons('Comprobar meses pendientes')[0].props!.onClick();
  assert.equal(h.requests.length, 2, 'Sin peticiones al segundo mes ni refrescos tras bloqueo');
  assert.match(h.text(h.render()), /Operación bloqueada por el entorno/);
  assert.match(h.text(h.render()), new RegExp(reference));
  const details = h.nodes(h.render()).filter(node => node.type === 'details');
  assert.ok(details.length >= 2);
  assert.ok(details.every(node => !node.props!.open));
});

test('UI: 403/401/502/503/504/HTML de catálogo producen errores legibles sin PDF ni respuestas originales', async () => {
  for (const response of [json({ error: 'Sin permisos' }, 403), html(401), html(502), html(503), html(504), html()]) {
    const h = pageHarness([response]);
    await h.mount();
    assert.match(h.text(h.render()), /No se pudo completar la operación/);
    assert.doesNotMatch(h.text(h.render()), /Unexpected token|DOCTYPE|synthetic-private-marker/);
    assert.equal(h.buttons('Importar').length, 0);
    assert.equal(h.requests.length, 1);
  }
});

test('UI: PDF upload con 422 success:true nunca muestra Carga exitosa ni refresca', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json({ success: true, error: 'synthetic-private-marker' }, 422));
  await h.input().props!.onChange({ target: { files: [new Blob(['%PDF-synthetic'], { type: 'application/pdf' })] } });
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].url, '/api/admin/nominas/upload');
  assert.doesNotMatch(h.text(h.render()), /Carga exitosa|synthetic-private-marker/);
  assert.match(h.text(h.render()), /Revisar PDF o conciliación/);
});

test('UI: doble clic no duplica solicitudes y bloquea el selector mientras hay una acción en curso', async () => {
  const h = pageHarness();
  await h.mount();
  let finish!: (response: Response) => void;
  h.enqueue(() => new Promise<Response>(resolve => { finish = resolve; }));
  const button = h.buttons('Comprobar')[0];
  const pending = button.props!.onClick();
  await button.props!.onClick();
  assert.equal(h.requests.length, 2);
  const yearSelect = h.nodes(h.render()).find(node => node.type === 'select')!;
  assert.equal(yearSelect.props!.disabled, true);
  finish(json(sync()));
  await pending;
  assert.equal(h.requests.length, 2);
});

test('UI: cambiar el año revoca la comprobación anterior', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json(sync()));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.equal(h.buttons('Importar')[0].props!.disabled, false);
  const yearSelect = h.nodes(h.render()).find(node => node.type === 'select')!;
  yearSelect.props!.onChange({ target: { value: String(anio - 1) } });
  h.enqueue(json({ ...catalogo(), anio: anio - 1 }));
  await h.mount();
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
  assert.equal(h.requests.length, 3);
});

test('UI: subida manual válida antes de septiembre de 2026; no se acepta éxito aparente de períodos posteriores', async () => {
  const upload = (year: number, month: number) => ({
    success: true, archivo: 'COSTES INTERNET OPERADORES synthetic.pdf', anio: year, mes: month,
    empleadosProcesados: 0, empleadosEnPDF: 0, resumen: {
      totalBruto: 0, totalNeto: 0, totalIRPF: 0, totalSSTrabajador: 0, totalSSEmpresa: 0,
      totalCosteEmpresa: 0, verificado: true,
    },
  });
  for (const [year, month, expected] of [[2026, 8, true], [2026, 9, false], [2027, 1, false]] as const) {
    const h = pageHarness();
    await h.mount();
    h.enqueue(json(upload(year, month)));
    if (expected) h.enqueue(json(catalogo()));
    await h.input().props!.onChange({ target: { files: [new Blob(['%PDF-synthetic'], { type: 'application/pdf' })] } });
    assert.equal(h.text(h.render()).includes('Carga exitosa'), expected);
    assert.equal(h.requests.length, expected ? 3 : 2);
  }
});

test('UI: acciones de nóminas mantienen 44 px y reglas visibles de mes/David sin rediseño', async () => {
  const h = pageHarness();
  await h.mount();
  const controls = h.nodes(h.render()).filter(node => node.type === 'button' || node.type === 'select');
  assert.ok(controls.every(node => node.props!.className.includes('min-h-[44px]')));
  assert.match(h.text(h.render()), /La nómina separada de David se valida/);
  assert.match(h.text(h.render()), /meses anteriores a septiembre de 2026/);
});

test('UI: los motivos 422 de cada mes se conservan plegados sin revelar SQL ni HTML', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json({ resultados: [{ mes: 8, success: false, error: 'La persona en el PDF no coincide con el nombre del archivo synthetic-private-marker' }] }, 422));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert.match(h.text(h.render()), /persona del PDF/);
  assert.match(h.text(h.render()), /Ver motivo de Agosto/);
  assert.doesNotMatch(h.text(h.render()), /synthetic-private-marker/);
  assert.ok(h.nodes(h.render()).filter(node => node.type === 'details').every(node => !node.props!.open));
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
});

test('UI real sintética: Comprobar muestra fichero y campos del diagnóstico sin habilitar Importar', async () => {
  const h = pageHarness();
  await h.mount();
  h.enqueue(json({ dryRun: true, resultados: [{ mes: 8, success: false, error: diagnosticError() }] }, 422));
  await h.buttons('Comprobar')[0].props!.onClick();
  assert(h.text(h.render()).includes(`${diagnosticName}: líquido, coste total empresa.`));
  assert.ok(h.buttons('Importar').every(button => button.props!.disabled));
  assert.equal(h.requests.length, 2, 'un Comprobar, ningún POST adicional ni importación');
});
