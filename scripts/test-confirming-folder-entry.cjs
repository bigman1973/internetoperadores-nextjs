'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = process.env.CONFIRMING_QA_SOURCE_ROOT || path.resolve(__dirname, '..');
function load(file, dependencies, extras = {}) {
  const exports = {};
  const js = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(`(function(require,exports,module){${js}\n})`, { Buffer, URL, Request, Response, Headers, Error, console, process: { env: {} }, ...extras })(name => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    if (name.startsWith('node:')) return require(name);
    throw Error('UNEXPECTED_DEPENDENCY:' + name);
  }, exports, { exports });
  return exports;
}
let count = 0;
const test = async (name, fn) => { await fn(); console.log('PASS', ++count, name); };
const base = '2. Contabilidad y finanzas/2. Facturas recibidas/1. Facturas recibidas- Internet Operadores/2026';
const constants = { FACTURAS_BASE_PATH: base, CARPETAS: { CONFIRMING_DRAXTON: '3. Confirming Draxton 2026', PENDIENTE_CONTABILIZAR: '2. Pendiente de contabilizar o revisar 2026' } };
const folders = load('lib/finanzas/confirming-folders.ts', { './microsoft-graph': constants });
const roots = folders.CONFIRMING_FOLDER_ROOTS;
const item = (id, name, folder = roots[0]) => ({ id, name, folderPath: folder, fullPath: `${folder}/${name}` });
function port(overrides = {}) { return { resolveLibrary: async () => ({ siteId: 'site', driveId: 'drive' }), verifySite: async () => {}, getFolder: async () => ({ id: 'folder', name: '2027' }), list: async () => [], ...overrides }; }
const names = ['DPC_Confirming BBVA_04092026.pdf', 'DPC_Confirming BBVA_07102026.pdf', 'DPC_Confirming BBVA_14122026.pdf', 'Confirming Caixabank-Santander SEPTIEMBRE 2026.pdf', 'Confirming Caixabank-Santander OCTUBRE 2026.pdf', 'Confirming Caixa 04.11.2026.pdf', 'Confirming Caixa 03.12.2026.pdf'];
(async () => {
  await test('Los siete nombres aportados se enumeran sin patrones de mes ni banco', async () => {
    const result = await folders.listConfirmingFolderFiles(port({ list: async (_drive, root, recursive) => { assert.equal(recursive, true); return root === roots[0] ? names.map((name, n) => item(String(n), name)) : []; } }));
    assert.equal(result.files.length, 7); for (const name of names) assert(result.files.some(file => file.name === name));
    assert.equal(result.folders[1].status, 'DISPONIBLE'); assert.equal(result.folders[1].archivos, 0);
  });
  await test('Nombre arbitrario y subcarpeta de cesiones se conservan para clasificar por contenido', async () => {
    const original = item('a', 'documento del banco.PDF', roots[0] + '/Cesión de Créditos firmados');
    const result = await folders.listConfirmingFolderFiles(port({ list: async (_drive, root) => root === roots[0] ? [original, item('b', 'detalle sin banco.XLSX')] : [] }));
    assert.equal(result.files.length, 2); assert.equal(result.files.find(file => file.id === 'a').fullPath, original.fullPath);
  });
  await test('Se descubre un archivo nuevo en 2027 sin renombrar el directorio', async () => {
    const result = await folders.listConfirmingFolderFiles(port({ list: async (_drive, root) => root === roots[1] ? [item('2027', 'nuevo.pdf', root)] : [] }));
    assert.equal(result.files.length, 1); assert(result.files[0].fullPath.includes('/2027/1. Confirming Draxton 2026/'));
  });
  await test('Sólo el 404 exacto de la raíz opcional significa que no existe', async () => {
    const result = await folders.listConfirmingFolderFiles(port({ getFolder: async () => { throw Error('Graph API error (404)'); } }));
    assert.equal(result.folders[1].status, 'NO_EXISTE');
    await assert.rejects(() => folders.listConfirmingFolderFiles(port({ getFolder: async () => { throw Error('Graph API error (403)'); } })), /403/);
  });
  await test('Errores de una subcarpeta y raíz 2026 ausente abortan; no generan ceros', async () => {
    for (const message of ['Graph API error (404)', 'Graph API error (403)', 'partial-page']) await assert.rejects(() => folders.listConfirmingFolderFiles(port({ list: async () => { throw Error(message); } })), new RegExp(message.replace(/[()]/g, '\\$&')));
  });
  await test('Se rechazan inventario excesivo, IDs repetidos y rutas ajenas', async () => {
    await assert.rejects(() => folders.listConfirmingFolderFiles(port({ list: async () => Array.from({ length: 201 }, (_, i) => item(String(i), `${i}.pdf`)) })), /LIMIT/);
    await assert.rejects(() => folders.listConfirmingFolderFiles(port({ list: async () => [item('same', 'a.pdf'), item('same', 'b.pdf')] })), /IDENTITY/);
    await assert.rejects(() => folders.listConfirmingFolderFiles(port({ list: async () => [item('elsewhere', 'a.pdf', 'otro-sitio')] })), /IDENTITY/);
  });
  await test('Las facturas de gastos bancarios son un catálogo separado; no se convierten en liquidaciones', async () => {
    let recursive;
    const result = await folders.listConfirmingBankBills({ driveId: 'drive' }, { list: async (_d, _p, r) => { recursive = r; return [item('1', 'CAIXABANK FRA. septiembre.pdf'), item('2', 'BANCO BILBAO VIZCAYA ARGENTARIA FRA. octubre.pdf'), item('3', 'Otra factura.pdf')]; } });
    assert.equal(recursive, false); assert.equal(result.length, 2);
  });
  class HttpGuardError extends Error { constructor(status) { super('INVALID'); this.status = status; } }
  let called = 0;
  async function invoke({ session = { user: { id: '3', userType: 'admin' } }, origin = 'https://staging.internetoperadores.com', url = 'https://staging.internetoperadores.com/api/admin/clientes/ggcc/draxton/finanzas', body = { action: 'leer_liquidaciones_onedrive' }, owner = true, denied = false, readOnly = false, bodyError = false, runtimeError = false } = {}) {
    const reply = (body, options = {}) => ({ status: options.status || 200, body });
    const route = load('app/api/admin/clientes/ggcc/draxton/finanzas/route.ts', {
      'next/server': { NextResponse: { json: reply } }, 'next-auth': { getServerSession: async () => session }, '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { default: {} },
      '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async () => { if (runtimeError) throw Error('RUNTIME'); } },
      '@/lib/finanzas/bank-invoicing-db': {}, '@/lib/finanzas/paid-invoices-report': {}, '@/lib/finanzas/paid-invoices-collection-db': {}, '@/lib/finanzas/confirming-paid-evidence': {}, '@/lib/finanzas/draxton-finance-report': {},
      '@/lib/finanzas/reconciliation-auth': { requireB4FinanceAccess: async () => denied ? { response: reply({}, { status: 403 }) } : { actor: { id: 3 } } },
      '@/lib/area4/live-admin': { resolveLiveAdminPrincipal: async () => owner ? { id: 3, activo: true } : null }, '@/lib/area4/policy': { isArea4Owner: () => owner },
      '@/lib/finanzas/sync-jobs/api-guards': { HttpGuardError, readJsonLimited: async (_request, limit) => { assert.equal(limit, 256); if (bodyError) throw new HttpGuardError(413); return body; } },
      '@/lib/finanzas/confirming-folder-import': { importConfirmingFolders: async ({ actorId }) => { assert.equal(actorId, 3); called++; return { leidos: 7, importados: 0, yaRegistrados: 0, pendientes: [], carpetas: [] }; } },
    }, { process: { env: { FINANCE_DEPLOYMENT_READ_ONLY: readOnly ? '1' : '0' } } });
    return route.POST({ nextUrl: new URL(url), headers: new Headers(origin ? { origin } : {}) });
  }
  await test('POST válido llega una vez al servicio con actor vivo; no recibe evidencia del navegador', async () => { assert.equal((await invoke()).status, 200); assert.equal(called, 1); });
  await test('Sin sesión o con usuario no administrador no se ejecuta el importador', async () => { assert.equal((await invoke({ session: null })).status, 401); assert.equal((await invoke({ session: { user: { userType: 'empleado' } } })).status, 401); });
  await test('Actuar como, origen distinto o protocolo HTTP se rechazan', async () => {
    assert.equal((await invoke({ session: { user: { userType: 'admin' }, impersonation: {} } })).status, 403);
    assert.equal((await invoke({ origin: 'https://otro.example' })).status, 403);
    assert.equal((await invoke({ origin: null })).status, 403);
    assert.equal((await invoke({ url: 'http://staging.internetoperadores.com/a', origin: 'http://staging.internetoperadores.com' })).status, 403);
  });
  await test('Propietario vivo, permiso de escritura y modo de sólo lectura se mantienen', async () => {
    for (const options of [{ owner: false }, { denied: true }, { readOnly: true }]) assert.equal((await invoke(options)).status, 403);
  });
  await test('No se aceptan parámetros, rutas, IDs ni decisiones financieras del cliente', async () => {
    assert.equal((await invoke({ url: 'https://staging.internetoperadores.com/a?path=otro' })).status, 400);
    for (const body of [{ action: 'leer_liquidaciones_onedrive', path: '2026' }, { action: 'confirmar' }, {}, [], null]) assert.equal((await invoke({ body })).status, 400);
  });
  await test('Cuerpo limitado y entorno no acreditado fallan antes de importar', async () => { assert.equal((await invoke({ bodyError: true })).status, 413); assert.equal((await invoke({ runtimeError: true })).status, 503); assert.equal(called, 1); });
  console.log(`PASS ${count} comprobaciones de entrada y carpetas; sin red ni base de datos.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
