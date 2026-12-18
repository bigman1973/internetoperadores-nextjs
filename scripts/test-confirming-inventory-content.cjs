'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), test = require('node:test'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), ts = require(path.join(root, 'node_modules/typescript'));
const file = path.join(root, 'app/api/admin/finanzas/conciliar/confirming-inventario/route.ts');
const key = crypto.createHash('sha256').update('CONFIRMING_REVIEW_V1:fixed-drive:fixed-item').digest('hex').slice(0, 24);
function load(options = {}) {
  const calls = [];
  const json = (value, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  const mocks = {
    'node:crypto': crypto,
    'next/server': {},
    'next-auth': { getServerSession: async () => { calls.push('session'); return { existing: true }; } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/finanzas/prototype-staging': { assertPrototypeStaging: async () => { calls.push('staging'); if (options.production) throw new Error('PRODUCTION_FORBIDDEN'); }, PrototypeStagingError: class extends Error {} },
    '@/lib/finanzas/reconciliation-auth': { privateJson: json, requireB4FinanceAccess: async (mode) => { calls.push('acl:' + mode); return options.denied ? { response: json({ error: 'denied' }, 403) } : {}; } },
    '@/lib/finanzas/microsoft-graph': { CARPETAS: { CONFIRMING_DRAXTON: 'confirming' }, FACTURAS_BASE_PATH: 'fixed-root', downloadFile: async (drive, item) => { assert.equal(drive, 'fixed-drive'); assert.equal(item, 'fixed-item'); calls.push('download'); return options.bytes || Buffer.from('%PDF-native-original'); } },
    '@/lib/finanzas/confirming-folders': { listConfirmingFolderFiles: async () => { calls.push('list'); return { library: { driveId: 'fixed-drive' }, folders: [], files: [{ id: 'fixed-item', name: 'original.pdf', fullPath: 'fixed-root/confirming/original.pdf', folderPath: 'fixed-root/confirming', size: options.size || 20 }] }; }, listConfirmingBankBills: async () => { calls.push('bank-bills'); return []; } },
    '@/lib/finanzas/confirming-parser': { extractConfirmingPdf: async (bytes) => { assert.deepEqual(bytes, Buffer.from('%PDF-native-original')); calls.push('extract'); return { text: options.largeText ? 'x'.repeat(1024 * 1024) : 'Texto exacto del original', pages: [[{ text: 'DRAX26/81', x: 10, y: 20, width: 30 }]] }; }, readConfirmingWorkbook: () => { throw Error('PDF_ONLY_FIXTURE'); } },
    xlsx: {},
  };
  const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(root);
  m.require = name => { assert.ok(Object.hasOwn(mocks, name), 'UNMOCKED_IMPORT:' + name); return mocks[name]; };
  m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, file);
  return { handler: m.exports.GET, post: m.exports.POST, calls };
}
const request = query => ({ nextUrl: new URL('https://staging.internetoperadores.com/api/admin/finanzas/conciliar/confirming-inventario' + query) });
test('GET real devuelve sólo texto/posiciones del catálogo, tras staging y ACL', async () => {
  const x = load(), response = await x.handler(request('?contenido=' + key)), body = await response.json();
  assert.equal(response.status, 200); assert.equal(body.texto, 'Texto exacto del original'); assert.equal(body.paginas[0][0].text, 'DRAX26/81'); assert.equal(body.imports, 0); assert.equal(body.businessWrites, 0);
  assert.deepEqual(x.calls, ['staging', 'session', 'acl:lectura', 'list', 'download', 'extract']); assert.match(response.headers.get('cache-control'), /private, no-store/);
});
test('consultas desconocidas, duplicadas, combinadas y claves falsas se rechazan', async () => {
  for (const query of ['?contenido=', '?contenido=https://host/file', '?contenido=' + key + '&contenido=' + key, '?contenido=' + key + '&archivo=' + key, '?drive=other', '?contenido=' + 'f'.repeat(24)]) {
    const x = load(), response = await x.handler(request(query)); assert.ok([400, 404].includes(response.status)); assert.ok(!x.calls.includes('download'));
  }
});
test('sin ACL o fuera de staging no se lista ni descarga', async () => {
  for (const options of [{ denied: true }, { production: true }]) { const x = load(options), response = await x.handler(request('?contenido=' + key)); assert.ok([403, 503].includes(response.status)); assert.ok(!x.calls.includes('list')); }
});
test('tamaño declarado, bytes y salida textual fuera de límites se rechazan', async () => {
  for (const options of [{ size: 4 * 1024 * 1024 + 1 }, { bytes: Buffer.alloc(4 * 1024 * 1024 + 1) }, { bytes: Buffer.from('not-a-pdf') }, { largeText: true }]) { const x = load(options), response = await x.handler(request('?contenido=' + key)); assert.equal(response.status, 409); }
});
test('descarga binaria original y catálogo se conservan; POST sigue 405', async () => {
  const x = load(), response = await x.handler(request('?archivo=' + key)); assert.equal(response.status, 200); assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('%PDF-native-original')); assert.match(response.headers.get('content-disposition'), /^attachment;/); assert.ok(!x.calls.includes('extract'));
  const y = load(), catalog = await y.handler(request('')); assert.equal((await catalog.json()).files.length, 1); assert.deepEqual(y.calls, ['staging', 'session', 'acl:lectura', 'list', 'bank-bills']); assert.equal((await y.post()).status, 405);
});
