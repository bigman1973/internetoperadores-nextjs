'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = process.env.CONFIRMING_QA_SOURCE_ROOT || path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app/admin/clientes/ggcc/draxton/finanzas/ConfirmingFolderImportButton.tsx'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const fixture = { leidos: 7, importados: 2, yaRegistrados: 3, carpetas: [], noLiquidaciones: [], pendientes: [{ nombre: 'resumen.pdf', ruta: '2026/Confirming/resumen.pdf', motivo: 'Falta detalle de facturas.' }] };
function harness(response = { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => fixture }) {
  const setters = [], values = [];
  const react = { useRef: value => ({ current: value }), useState: value => { const n = setters.length; values[n] = value; const setter = next => { values[n] = next; }; setters.push(setter); return [value, setter]; } };
  const jsx = (type, props) => ({ type, props });
  const module = { exports: {} };
  let calls = 0, refreshed = 0, payload;
  vm.runInNewContext(compiled, { module, exports: module.exports, Error, console, fetch: async (url, options) => { calls++; payload = { url, options }; return response; }, require: name => name === 'react' ? react : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx } : (() => { throw Error(name); })() });
  const tree = module.exports.ConfirmingFolderImportButton({ onSuccess: () => { refreshed++; } });
  const button = tree.props.children.find(child => child?.type === 'button');
  return { click: button.props.onClick, values, stats: () => ({ calls, refreshed, payload }) };
}
(async () => {
  let n = 0;
  const pass = label => console.log('PASS', ++n, label);
  const h = harness(); assert.equal(h.stats().calls, 0); pass('Abrir la pantalla no descarga ni importa documentos');
  await Promise.all([h.click(), h.click()]);
  assert.equal(h.stats().calls, 1); assert.equal(h.stats().refreshed, 1); pass('Dos pulsaciones simultáneas sólo generan una petición y una actualización');
  const { payload } = h.stats();
  assert.equal(payload.options.method, 'POST'); assert.equal(payload.options.credentials, 'same-origin'); assert.equal(payload.options.cache, 'no-store');
  assert.deepEqual(JSON.parse(payload.options.body), { action: 'leer_liquidaciones_onedrive' }); pass('Sólo se envía una acción; nunca rutas, archivos, cuentas o importes');
  assert.equal(h.values[0], false); assert.equal(h.values[1], fixture); assert.equal(h.values[2], null); pass('El resultado conserva los documentos pendientes sin convertirlos en cobrados');
  for (const response of [
    { ok: false, headers: new Headers({ 'content-type': 'text/html' }), json: async () => { throw Error('NO'); } },
    { ok: false, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ error: 'Este despliegue está en modo de sólo lectura.' }) },
    { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ leidos: 7, importados: 7 }) },
  ]) {
    const failure = harness(response); await failure.click(); assert.equal(failure.stats().refreshed, 0); assert.equal(failure.values[1], null); assert.equal(typeof failure.values[2], 'string');
  }
  pass('HTML de acceso, permisos y respuesta incompleta no se presentan como importación correcta');
  assert.match(source, /pulsa su botón habitual «Actualizar»/); assert.match(source, /2027/); assert.doesNotMatch(source, /useEffect|setInterval|setTimeout/);
  pass('Los gastos usan el publicador nativo; no hay cron, bucles ni importación desde GET');
  for (const body of [
    { error: 'Sandbox de Finanzas: esta acción está bloqueada en staging; no se envían comunicaciones ni se ejecutan sincronizaciones ajenas a los bloques autorizados.' },
    { error: 'Aviso técnico', codigo: 'FINANCE_EXTERNAL_ACTIONS_DISABLED' },
  ]) {
    const failure = harness({ ok: false, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body });
    await failure.click(); assert.equal(failure.values[2], 'En pruebas este botón no está activo.'); assert.equal(failure.stats().refreshed, 0);
  }
  pass('El bloqueo de pruebas se muestra sin jerga y no se confunde con una lectura correcta');
  assert.match(source, /ya registrados/);
  assert.match(source, /Lista para Lorena: \{result\.pendientes\.length\}/);
  assert.doesNotMatch(source, /pendientes\.(filter|slice)\s*\(/);
  assert.doesNotMatch(source, /pendientes\s*\.filter/);
  pass('El contador aclara los ya registrados y el encabezado conserva el total literal');
  assert.match(source, /Falta saber qué facturas son: Lorena debe bajar el detalle de CaixaBank/);
  assert.match(source, /result\.pendientes\.map/);
  pass('Las alternativas quedan en la lista de Lorena con el aviso normal y sin ocultar otros pendientes');
  console.log(`PASS ${n} pruebas de interacción sintética; no son capturas ni una revisión autenticada.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
