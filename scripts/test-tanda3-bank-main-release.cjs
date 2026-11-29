'use strict';
// Release-only regression: real legacy bank modules, memory-only providers.
// No project Prisma/auth/provider implementation is imported; no environment mutation.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
const root = process.cwd();
const main = '1171d8dc8df9dd01c257c6b22e54a443c489a589';
const servicePath = 'lib/finanzas/bank-cutoffs-db.ts';
const routePath = 'app/api/admin/finanzas/cortes-cobertura/route.ts';
const exactMain = [routePath, servicePath, 'lib/finanzas/conciliar-cuadre.ts',
  'lib/finanzas/conciliar-unificado.ts', 'components/finanzas/conciliar-unificado/ConciliarUnificado.tsx'];
const excludedPaths = ['lib/finanzas/bank-cutoffs-no-movements.ts',
  'components/finanzas/conciliar-unificado/ComprobacionSinMovimientos.tsx',
  'scripts/test-area3-cobertura-sin-movimientos.cjs',
  'prisma/migrations/20261205_area3_cobertura_sin_movimientos'];
const excludedRuntime = /noMovements|NoMovements|NO_MOVEMENTS|comprobacionSinMovimientos|fechaComprobadaSinMovimientos|fechaCoberturaLectura|comprobar_sin_movimientos|comprobacion_sin_movimientos|ComprobacionSinMovimientos/;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const forbidden = () => { throw new Error('REAL_IO_FORBIDDEN'); };
function execute(file, imports) {
  const module = { exports: {} };
  const code = ts.transpileModule(read(file), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, console, URL, Date, TextDecoder,
    fetch: forbidden, require: name => {
      assert(Object.hasOwn(imports, name), `UNREVIEWED_IMPORT:${file}:${name}`);
      return imports[name];
    } }, { filename: file });
  return module.exports;
}
const core = execute('lib/finanzas/bank-cutoffs-core.ts', {});
const account = { id: 'memory-bank', banco: 'Banco ficticio', alias: 'Cuenta sintética', activa: true,
  fechaCorteExtracto: new Date('2026-11-20T00:00:00Z'), saldoActual: 100, fechaSaldo: null };
const sql = (strings, ...values) => ({ text: strings.join('?'), values });
function harness() {
  const state = { runtime: 0, reads: 0, tx: 0, writes: 0, bodies: 0, sql: [],
    session: { user: { id: '9', userType: 'admin' } }, readDenied: false, writeDenied: false,
    actorActive: true, liveWrite: true, latest: null, receipts: new Map() };
  const delegate = {
    findUnique: async ({ where }) => state.receipts.get(where.actorId_idempotencyKey.idempotencyKey) ?? null,
    findFirst: async () => state.latest,
    create: async ({ data }) => {
      assert(!excludedRuntime.test(JSON.stringify(data, (_k, v) => typeof v === 'bigint' ? v.toString() : v)));
      state.writes++;
      const row = { ...data, id: 'memory-receipt', confirmedAt: new Date('2026-11-25T12:00:00Z') };
      state.receipts.set(data.idempotencyKey, row); state.latest = row; return row;
    },
  };
  const database = {
    cuentaBancaria: {
      findMany: async () => { state.reads++; return [{ ...account }]; },
      findUnique: async () => ({ ...account }),
    },
    importacionExtracto: { findMany: async () => [] },
    corteCoberturaManualB3: delegate,
    $queryRaw: async query => {
      state.sql.push(query.text); assert(!excludedRuntime.test(query.text));
      if (query.text.includes('FROM usuarios_admin')) return [{ id: 9, rol: 'ADMIN', activo: state.actorActive }];
      assert(query.text.includes('FROM cortes_cobertura_manual_b3'));
      return state.latest ? [{ accountId: account.id, cutoffDate: state.latest.fechaCorte.toISOString().slice(0, 10),
        balanceCents: state.latest.saldoCentimos.toString(), actorId: 9, version: state.latest.version,
        id: state.latest.id, confirmedAt: state.latest.confirmedAt }] : [];
    },
    $executeRaw: async query => { state.sql.push(query.text); assert(!excludedRuntime.test(query.text)); return 1; },
    $transaction: async (callback, options) => {
      state.tx++; assert.equal(options.isolationLevel, 'Serializable');
      return callback(database);
    },
  };
  const service = execute(servicePath, {
    'node:crypto': crypto, '@prisma/client': { Prisma: { sql, join: values => values.join(','),
      TransactionIsolationLevel: { Serializable: 'Serializable' } } },
    '@/lib/prisma': { __esModule: true, default: database },
    '@/lib/permisos': { verificarPermisoServer: async () => ({ escritura: state.liveWrite }) },
    '@/lib/finanzas/finance-runtime-safety': { assertFinanceRuntimeReady: async () => { state.runtime++; } },
    './bank-cutoffs-core': core,
  });
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  });
  const route = execute(routePath, {
    'next/server': {}, 'next-auth': { getServerSession: async () => state.session },
    '@/lib/auth': { authOptions: {} },
    '@/lib/api-admin-area-read': {
      checkAdminAreaRead: async () => state.readDenied ? json({ error: 'DENIED' }, 403) : null,
      checkAdminAreaWrite: async () => state.writeDenied ? json({ error: 'DENIED' }, 403) : null,
    },
    '@/lib/finanzas/reconciliation-auth': { privateJson: json,
      sameOrigin: request => request.headers.get('origin') === 'https://memory.invalid' },
    '@/lib/finanzas/bank-cutoffs-db': service,
  });
  function request(body, headers = {}) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const original = new Request('https://memory.invalid/api/admin/finanzas/cortes-cobertura', {
      method: 'POST', headers: { origin: 'https://memory.invalid', 'content-type': 'application/json', ...headers }, body: text,
    });
    return { headers: original.headers, get body() { state.bodies++; return original.body; } };
  }
  return { state, service, route, request };
}
let passing = 0;
async function check(name, fn) { await fn(); passing++; console.log(`ok ${passing} - ${name}`); }
async function mainTest() {
  await check('cinco archivos bancarios/UI exactamente Main y alcance excluido físicamente ausente', () => {
    for (const file of exactMain) {
      assert.equal(read(file), execFileSync('git', ['show', `${main}:${file}`], { cwd: root, encoding: 'utf8' }));
      assert(!excludedRuntime.test(read(file)), file);
    }
    for (const file of excludedPaths) assert(!fs.existsSync(path.join(root, file)), file);
    const model = text => text.match(/model CorteCoberturaManualB3 \{[\s\S]*?\n\}/)[0];
    assert.equal(model(read('prisma/schema.prisma')), model(execFileSync('git', ['show', `${main}:prisma/schema.prisma`], { encoding: 'utf8' })));
  });
  await check('GET legacy sin campos ni permisos nuevos y SQL sin discriminante excluido', async () => {
    const h = harness(), response = await h.route.GET(), data = await response.json();
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert(!excludedRuntime.test(JSON.stringify(data))); assert(!Object.hasOwn(data, 'access'));
    assert.equal(data.accounts[0].effectiveCutoffDate, '2026-11-20'); assert.equal(h.state.writes, 0);
  });
  const removedAction = { action: 'comprobar_sin_movimientos', cuentaId: account.id, fechaCorte: '2026-11-25',
    nota: 'Revisión humana ficticia', confirmacion: true, idempotencyKey: 'memory-key-0001', sourceVersion: '0'.repeat(64), expectedVersion: 0 };
  await check('acción retirada canónica: 400 antes runtime/SQL/transacción tanto servicio como POST', async () => {
    const h = harness();
    await assert.rejects(h.service.confirmManualCutoff(9, removedAction), e => e.status === 400 && e.code === 'VALIDATION_ERROR');
    assert.equal((await h.route.POST(h.request(removedAction))).status, 400);
    assert.equal(h.state.runtime, 0); assert.equal(h.state.tx, 0); assert.equal(h.state.sql.length, 0); assert.equal(h.state.writes, 0);
  });
  async function legacy(h) {
    const data = await (await h.route.GET()).json();
    return { cuentaId: account.id, fechaCorte: '2026-11-25', saldoCentimos: '12345',
      motivo: 'EXTRACTO_REVISADO_MANUALMENTE', nota: 'Extracto leído ficticio', confirmacion: true,
      idempotencyKey: 'memory-key-legacy', sourceVersion: data.accounts[0].sourceVersion };
  }
  await check('POST legacy 201 conserva saldo exacto, permiso vivo, serializable y reintento idempotente', async () => {
    const h = harness(), body = await legacy(h);
    const response = await h.route.POST(h.request(body)), result = await response.json();
    assert.equal(response.status, 201); assert.equal(result.cutoff.saldoCentimos, '12345'); assert.equal(result.cutoff.version, 1);
    assert.equal(h.state.writes, 1); assert.equal(h.state.latest.saldoCentimos, 12345n);
    const retry = await (await h.route.POST(h.request(body))).json();
    assert.equal(retry.idempotent, true); assert.equal(h.state.writes, 1);
    assert(!h.state.sql.some(text => /INSERT|LOCK TABLE|comprobacion_sin_movimientos/i.test(text)));
  });
  await check('permisos/auth/origen denegados antes lecturas o cuerpo', async () => {
    for (const kind of ['auth', 'read', 'write', 'origin']) {
      const h = harness();
      if (kind === 'auth') h.state.session = null;
      if (kind === 'read') { h.state.readDenied = true; assert.equal((await h.route.GET()).status, 403); }
      else {
        if (kind === 'write') h.state.writeDenied = true;
        const r = await h.route.POST(h.request(removedAction, kind === 'origin' ? { origin: 'https://wrong.invalid' } : {}));
        assert.equal(r.status, kind === 'auth' ? 401 : 403);
      }
      assert.equal(h.state.reads, 0); assert.equal(h.state.bodies, 0); assert.equal(h.state.writes, 0);
    }
  });
  await check('límite original 8192: exacto aceptado, +1 declarado o real rechazado; 415/JSON negativos', async () => {
    const h = harness(), body = await legacy(h), text = JSON.stringify(body);
    assert.equal((await h.route.POST(h.request(text + ' '.repeat(8192 - Buffer.byteLength(text))))).status, 201);
    for (const [value, headers, status] of [
      [text, { 'content-length': '8193' }, 413], [text + ' '.repeat(8193 - Buffer.byteLength(text)), {}, 413],
      [text, { 'content-type': 'text/plain' }, 415], ['{', {}, 400], ['[]', {}, 400],
    ]) assert.equal((await h.route.POST(h.request(value, headers))).status, status);
    assert.equal(h.state.writes, 1);
  });
  await check('negativas legacy: confirmación, céntimos, idempotencia, versión y revocación nunca generan alta', async () => {
    for (const [patch, status, code] of [
      [{ confirmacion: false }, 400, 'CONFIRMACION_REQUERIDA'], [{ saldoCentimos: '1.23' }, 400, 'VALIDATION_ERROR'],
      [{ sourceVersion: '0'.repeat(64) }, 409, 'SOURCE_VERSION_CONFLICT'],
    ]) {
      const h = harness(), body = { ...await legacy(h), ...patch }, response = await h.route.POST(h.request(body));
      assert.equal(response.status, status); assert.equal((await response.json()).codigo, code); assert.equal(h.state.writes, 0);
    }
    for (const kind of ['revoked', 'inactive']) {
      const h = harness(), body = await legacy(h); h.state.liveWrite = kind !== 'revoked'; h.state.actorActive = kind !== 'inactive';
      assert.equal((await h.route.POST(h.request(body))).status, 403); assert.equal(h.state.writes, 0);
    }
    const h = harness(), body = await legacy(h); await h.route.POST(h.request(body));
    const conflict = await h.route.POST(h.request({ ...body, saldoCentimos: '12346' }));
    assert.equal(conflict.status, 409); assert.equal((await conflict.json()).codigo, 'IDEMPOTENCY_KEY_REUSED'); assert.equal(h.state.writes, 1);
  });
  await check('PUT/PATCH/DELETE permanecen 405 y sin operaciones', async () => {
    const h = harness(); for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await h.route[method]()).status, 405);
    assert.equal(h.state.runtime, 0); assert.equal(h.state.writes, 0);
  });
  console.log(`OK: ${passing}/${passing}; módulos reales legacy + proveedor ficticio; cero BD/red/proveedores reales.`);
}
mainTest().catch(error => { console.error(error); process.exitCode = 1; });
