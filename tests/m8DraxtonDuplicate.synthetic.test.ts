/** DATOS SINTÉTICOS. PG local temporal vacío; sin .env, ISP, auth real ni BD corporativa. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { readBankInvoicing } from '../lib/finanzas/bank-invoicing-db';
const local = createRequire(import.meta.url);
const { Client } = local('pg');
const { transformSync } = createRequire(local.resolve('tsx/package.json'))('esbuild');
const bin = '/usr/lib/postgresql/16/bin';
const fixtureRow = { id: 7001, fecha: '2042-04-25', id_cliente: 77, serie_factura: 'SYN',
  numero_documento: 'SYN/24', codigo_cliente: 'SYN', nombrecompleto: 'CLIENTE SINTETICO',
  base: '100.00', total_impuesto: '21.00', total: '121.00' };
function loadSource(relative: string, deps: Record<string, any>) {
  const module = { exports: {} as any };
  const code = transformSync(readFileSync(new URL(relative, import.meta.url), 'utf8'), {
    loader: 'ts', format: 'cjs', platform: 'node', target: 'es2022',
  }).code;
  new Function('require', 'module', 'exports', code)((name: string) => {
    assert.ok(Object.hasOwn(deps, name), `Import de fixture no previsto: ${name}`);
    return deps[name];
  }, module, module.exports);
  return module.exports;
}
function bulkFixture() {
  const invoice = { id: 'FI-SYN-ARCHIVED', idExterno: '7001', origenSistema: 'ISPGestion', facturaISPId: null,
    estado: 'ANULADA', importeCobrado: 0, fechaCobro: null, formaCobro: 'Confirming', remesaRef: 'SYN',
    cliente: 'CLIENTE SINTETICO', numFactura: 'SYN/24', serie: 'SYN', fecha: new Date('2042-04-25T00:00:00Z'),
    base: 100, importeIva: 21, total: 121, concepto: '' };
  const native = { id: 7, ispGestionId: 7001, ...Object.fromEntries([]) } as any;
  let creates = 0, updates = 0;
  const tx = {
    facturaEmitida: {
      findUnique: async ({ where }: any) => where.idExterno === '7001' ? invoice : null,
      create: async () => { creates++; assert.fail('No se debe recrear una identidad anulada.'); },
      update: async ({ where, data }: any) => { assert.equal(where.id, invoice.id); updates++;
        assert.ok(!('estado' in data) && !('importeCobrado' in data) && !('fechaCobro' in data));
        Object.assign(invoice, data); return invoice; },
    },
    factura: {
      findUnique: async () => ({ id: 7 }),
      update: async ({ data }: any) => Object.assign(native, data),
      create: async () => { assert.fail('No crear una fuente ya presente.'); },
    },
  };
  const db = { $transaction: async (callback: any) => callback(tx) };
  const importer = loadSource('../lib/ispgestion/sync-facturas.ts', {
    '../prisma': { prisma: db },
    './service': { __esModule: true, default: () => assert.fail('NO red ISP en fixture.'), requireIspSyncActor: async () => {} },
    '../isp-origen-server': { acquireIspOrigenFenceTx: async () => {}, runWithIspSourceWriteTx: async (_: any, exactTx: any, callback: any) => callback(exactTx) },
  });
  return { importer, db, invoice, counters: () => ({ creates, updates }) };
}
test('importador ISP real conserva ANULADA, identidad externa y cobros en dos importaciones repetidas', async () => {
  const f = bulkFixture();
  await f.importer.applyIspInvoiceSnapshot(f.db, [fixtureRow]);
  await f.importer.applyIspInvoiceSnapshot(f.db, [fixtureRow]);
  assert.equal(f.invoice.estado, 'ANULADA'); assert.equal(f.invoice.idExterno, '7001');
  assert.equal(f.invoice.facturaISPId, null); assert.equal(f.invoice.importeCobrado, 0);
  assert.equal(f.invoice.fechaCobro, null); assert.equal(f.invoice.formaCobro, 'Confirming');
  assert.deepEqual(f.counters(), { creates: 0, updates: 2 });
});
test('migración histórica real no vuelve a crear la identidad anulada: colisión idExterno=P2002, estado intacto', async () => {
  let attempts = 0;
  let disconnect!: () => void;
  const done = new Promise<void>(resolve => { disconnect = resolve; });
  const archived = { idExterno: '7001', estado: 'ANULADA' };
  const prisma = { $queryRaw: async () => [{ id: 7, isp_gestion_id: 7001, fecha: '2042-04-25', nombre_completo: 'CLIENTE SINTETICO',
    numero_documento: 'SYN/24', serie_factura: 'SYN', base: '100.00', total_impuesto: '21.00', total: '121.00', total_pendiente: '121.00', situacion: 'PENDIENTE' }],
    facturaEmitida: { create: async ({ data }: any) => { attempts++; assert.equal(data.idExterno, archived.idExterno); throw Object.assign(new Error('SYN_DUPLICATE'), { code: 'P2002' }); } },
    $disconnect: async () => disconnect(),
  };
  // Ejecuta el archivo histórico íntegro, sólo sustituyendo la dependencia Prisma.
  const module = { exports: {} };
  const code = transformSync(readFileSync(new URL('../scripts/migrar-facturas-emitidas.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs', platform: 'node', target: 'es2022' }).code;
  new Function('require', 'module', 'exports', 'console', code)((name: string) => {
    assert.equal(name, '@prisma/client'); return { PrismaClient: class { constructor() { return prisma; } } };
  }, module, module.exports, { log() {}, error() {} });
  await done; assert.equal(attempts, 1); assert.equal(archived.estado, 'ANULADA');
});
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = (server.address() as any).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}
test('B7 SQL real omite ANULADA y conserva todas las activas, importe exacto, paginación y fuente sin escritura', async () => {
  assert.ok(existsSync(join(bin, 'initdb')), 'PG local obligatorio; no SKIP ni fallback corporativo.');
  const root = mkdtempSync(join(tmpdir(), 'm8-draxton-duplicate-local-'));
  const data = join(root, 'data'); const port = await freePort(); const user = userInfo().username;
  let started = false, client: any;
  try {
    execFileSync(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', user, '--no-locale', '-E', 'UTF8'], { stdio: 'pipe' });
    execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${root}`, '-w', 'start'], { stdio: 'pipe' });
    started = true; client = new Client({ host: '127.0.0.1', port, user, database: 'postgres' }); await client.connect();
    await client.query(`CREATE TABLE facturas_emitidas(id text PRIMARY KEY, id_externo text UNIQUE, estado text NOT NULL,
      total double precision, num_factura text, cliente text, fecha timestamp, fecha_vencimiento timestamp,
      factura_isp_id integer, serie text);
      INSERT INTO facturas_emitidas VALUES
      ('FI-SYN-VALID','7002','EMITIDA',121,'SYN/24','CLIENTE SINTETICO','2042-04-25',NULL,NULL,'SYN'),
      ('FI-SYN-ARCHIVED','7001','ANULADA',100,'SYN/24','CLIENTE SINTETICO','2042-04-25',NULL,NULL,'SYN'),
      ('FI-SYN-NO-ISP',NULL,'IMPAGADA',50,'SYN/25','CLIENTE SINTETICO','2042-04-26',NULL,NULL,'SYN');`);
    const before = (await client.query('SELECT row_to_json(fe) AS row FROM facturas_emitidas fe ORDER BY id')).rows;
    const statements: string[] = [];
    const adapter = { async $queryRawUnsafe<T>(sql: string): Promise<T> {
      assert.match(sql, /^\s*(SELECT|WITH)\b/); assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|FOR\s+UPDATE)\b/i);
      statements.push(sql);
      if (sql.includes('FROM facturas_emitidas fe') || sql.includes('SELECT id, serie')) return (await client.query(sql)).rows as T;
      // Evidencia B4/B6 vacía, expresamente sintética: nunca genera cobros positivos.
      return [] as T;
    } };
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await readBankInvoicing(adapter, { enabled: true, assertIsolatedStaging: async () => {} }, new URLSearchParams('limit=1'));
    assert.equal(result.summary.invoicesTotal, 2, 'Una ANULADA no pertenece al censo exigible B7.');
    assert.equal(result.summary.facturado.cents, 17100); assert.equal(result.items.length, 1);
    assert.equal(result.summary.cobradasCalculadas, 0);
    const full = await readBankInvoicing(adapter, { enabled: true, assertIsolatedStaging: async () => {} }, new URLSearchParams('limit=10&serie=SYN'));
    assert.deepEqual(full.items.map(x => x.invoiceId).sort(), ['FI-SYN-NO-ISP', 'FI-SYN-VALID']);
    assert.ok(statements.some(sql => /WHERE fe\.estado::text\s*<>\s*'ANULADA'/.test(sql)));
    assert.ok(full.items.every(x => x.paymentState === 'PENDIENTE_COBRO'));
    await client.query('ROLLBACK');
    assert.deepEqual((await client.query('SELECT row_to_json(fe) AS row FROM facturas_emitidas fe ORDER BY id')).rows, before);
    // Identidad conservada: la unicidad real PG impide que la importación cree otra copia.
    await assert.rejects(client.query(`INSERT INTO facturas_emitidas(id,id_externo,estado) VALUES('FI-SYN-REIMPORT','7001','EMITIDA')`), (error: any) => error.code === '23505');
    assert.equal((await client.query("SELECT estado FROM facturas_emitidas WHERE id='FI-SYN-ARCHIVED' LIMIT 1")).rows[0].estado, 'ANULADA');
  } finally {
    if (client) await client.end();
    if (started) execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'pipe' });
    rmSync(root, { recursive: true, force: true });
  }
});
