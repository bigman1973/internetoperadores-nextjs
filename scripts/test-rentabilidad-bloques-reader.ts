import assert from 'node:assert/strict';
import test from 'node:test';
import { businessBlocksStageConfigured, readRentabilidadBusinessBlocks, readProductionBusinessBlocksFromTransaction, readBusinessBlocksSource, assertBusinessBlocksSelect } from '../lib/rentabilidad/bloques-reader';
import { mayoristaInvoiceFingerprint } from '../lib/rentabilidad/mayorista';
import { readZoomInvoiceMonthCosts } from '../lib/rentabilidad/meeting-reader';
import { assertRentabilidadSqlPrivacy } from './rentabilidad-sql-privacy-test-helper';

const env = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', DATABASE_URL: 'postgresql://io_staging_finanzas:NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' };
const report = () => ({ period: '2026-11', mode: 'real', monthly: [{ month: '2026-11', products: [{ product: 'Servicios IT', income: 425.48, cost: 0, estimatedCost: 0, pending: true }], imputaciones: { totals: { poolCents: '0' }, blockPools: { ioTelecomCents: '0', draxtonGroupCents: '0' } } }], clients: [] });

// Payload is required only by these closed reference-ledger contracts. Invoice
// and snapshot reads still use minimal projections; a table-name match alone
// must never classify a scalar config key as an array of Mayorista sale keys.
function readerSelect(sql: string, args: unknown[] = []): 'config' | 'mayorista' | null {
  assertBusinessBlocksSelect(sql);
  assertRentabilidadSqlPrivacy(sql);
  const statement = sql.replace(/\s+/g, ' ').trim();
  if (/\bFROM rentabilidad_versiones\b/i.test(statement)) {
    assert.equal(args.length, 1);
    if (typeof args[0] === 'string') {
      const network = args[0] === 'network-components:config:v1';
      assert.ok(network || args[0] === 'installation-estimates:config:v1');
      const columns = network
        ? 'id,version,source_hash AS hash,payload,actor_id AS "actorId",created_at AS "createdAt"'
        : 'stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload';
      const limit = network ? 100 : 500;
      const page = / OFFSET (\d+)$/.exec(statement);
      assert.ok(page);
      const offset = Number(page[1]);
      assert.ok(Number.isSafeInteger(offset) && offset >= 0 && offset < 100000 && offset % limit === 0);
      assert.equal(statement, `SELECT ${columns} FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT ${limit} OFFSET ${offset}`);
      return 'config';
    }
    assert.ok(Array.isArray(args[0]));
    assert.ok(args[0].length > 0 && args[0].length <= 100);
    assert.ok(args[0].every(key => typeof key === 'string' && /^mayorista:(?:factura:\d+|emitida:[a-f0-9-]{36})$/.test(key)));
    assert.equal(statement, 'SELECT DISTINCT ON (stable_key) stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload FROM rentabilidad_versiones WHERE kind=\'reference\' AND stable_key=ANY($1::text[]) ORDER BY stable_key,version DESC LIMIT 100');
    return 'mayorista';
  }
  assert.doesNotMatch(statement, /\bpayload\b(?!\s*(?:->|#>|\?))/i);
  return null;
}

/** Narrow offline evaluator of the actual boolean SQL predicates, not a DB/SQL-engine test. */
function sourcePredicate(sql: string, marker: string) {
  const at = sql.indexOf(marker); assert.ok(at >= 0, `Missing predicate ${marker}`);
  const start = sql.indexOf('(', at); let depth = 0, quoted = false, end = start;
  for (; end < sql.length; end++) {
    const c = sql[end];
    if (c === "'") { if (quoted && sql[end + 1] === "'") { end++; continue; } quoted = !quoted; }
    if (!quoted && c === '(') depth++;
    if (!quoted && c === ')') { depth--; if (depth === 0) { end++; break; } }
  }
  assert.equal(depth, 0);
  const expression = sql.slice(start, end)
    .replace(/(\w+\.\w+)::date/g, 'date($1)').replace(/(\w+\.\w+)::numeric/g, 'Number($1)').replace(/::text/g, '')
    .replace(/\bIS NOT NULL\b/g, '!= null').replace(/\bIS NULL\b/g, '== null')
    .replace(/<>/g, '!=').replace(/(?<![<>=!])=(?!=)/g, '==')
    .replace(/\bAND\b/g, '&&').replace(/\bOR\b/g, '||').replace(/\bNOT\b/g, '!');
  assert.ok(!/SELECT|EXISTS|extract\(/i.test(expression));
  const evaluate = new Function('f', 'e', 'm', 'd', 'coalesce', 'nullif', 'upper', 'btrim', 'regexp_replace', 'date', 'round', `return ${expression}`);
  return (scope: any) => !!evaluate(scope.f, scope.e, scope.m, scope.d,
    (a: any, b: any) => a ?? b, (a: any, b: any) => a === b ? null : a,
    (s: string) => s.toUpperCase(), (s: string) => s.trim(),
    (s: string, pattern: string, replacement: string, flags: string) => s.replace(pattern === '[[:space:]]+' ? /\s+/g : new RegExp(pattern, flags), replacement),
    (s: string) => s.slice(0, 10), (n: number, scale: number) => Math.round(n * 10 ** scale) / 10 ** scale);
}
async function sourceFixture(native: any[], issued: any[]) {
  return readBusinessBlocksSource(async sql => {
    assertBusinessBlocksSelect(sql);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.startsWith('SELECT f.id AS native_id')) {
      assert.ok(!/FROM facturas x|extract\(year/i.test(sql));
      const linkedConflict = sourcePredicate(sql, '(e.id IS NOT NULL AND '), mirrorIdentity = sourcePredicate(sql, '(m.id_externo=f.');
      const mirrorConflict = sourcePredicate(sql, '(m.num_factura<>');
      return native.map(f => {
        const e = issued.find(e => e.factura_isp_id === f.id);
        return { native_id: f.id, isp_gestion_id: f.isp_gestion_id, number: f.numero_documento, series: f.serie_factura,
          date: f.fecha, client_name: f.nombre_completo, id_cliente: f.id_cliente, base: f.base, total: f.total, issued_id: e?.id ?? null,
          identity_conflict: !!e && linkedConflict({ f, e }) || issued.some(m => m.factura_isp_id == null && mirrorIdentity({ f, m }) && mirrorConflict({ f, m })) };
      });
    }
    if (sql.startsWith('SELECT e.id AS issued_id')) {
      assert.ok(!/extract\(year/i.test(sql));
      const nativeIdentity = sourcePredicate(sql, '(e.id_externo=f.'), collision = sourcePredicate(sql, 'd.id<>e.id AND (');
      return issued.filter(e => e.factura_isp_id == null && !native.some(f => nativeIdentity({ f, e }))).map(e => ({
        issued_id: e.id, number: e.num_factura, series: e.serie, date: e.fecha.slice(0, 10), client_name: e.cliente, base: e.base, total: e.total,
        identity_conflict: (e.origen_sistema ?? '').toUpperCase() === 'ISPGESTION' || issued.some(d => d.id !== e.id && collision({ e, d })),
      }));
    }
    return [];
  }, report());
}

test('guardia estricta valida nombre DB, usuario, rama y entorno, nunca NODE_ENV sólo', () => {
  assert.equal(businessBlocksStageConfigured(env), true);
  for (const patch of [{ DATABASE_URL: 'postgresql://production@localhost/io_staging_finanzas' }, { DATABASE_URL: 'postgresql://io_staging_finanzas@localhost/production' }, { VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' }, { DATABASE_URL: 'not-url' }, { VERCEL_ENV: undefined }]) assert.equal(businessBlocksStageConfigured({ ...env, ...patch }), false);
  assert.equal(businessBlocksStageConfigured({ NODE_ENV: 'development' }), false);
  for (const url of ['postgresql://io_staging_finanzas@localhost:34880/io_staging_finanzas', 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:5432/io_staging_finanzas']) assert.equal(businessBlocksStageConfigured({ ...env, DATABASE_URL: url }), false);
});

test('fuera Production attachment devuelve null sin inicializar Prisma o SQL', async () => {
  const keys = [...Object.keys(env), 'RENTABILIDAD_PRODUCTION_READ_ONLY'], saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  try { delete process.env.RENTABILIDAD_PRODUCTION_READ_ONLY; assert.equal(await readRentabilidadBusinessBlocks(report()), null); }
  finally { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
});

test('attachment Production rechaza identidad Stage antes del carrier o fuentes, sin fallback', async () => {
  const queries: string[] = [];
  const tx = { $queryRawUnsafe: async (sql: string) => {
    queries.push(sql); assertBusinessBlocksSelect(sql);
    return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
  }, $queryRaw: async () => assert.fail('No leer carrier antes de validar identidad Production') };
  await assert.rejects(() => readProductionBusinessBlocksFromTransaction(tx, report()), /BUSINESS_BLOCKS_PRODUCTION_REQUIRED/);
  assert.equal(queries.length, 1); assert.match(queries[0], /current_database\(\)/);
});

test('lector rechaza target runtime antes del primer SELECT de negocio', async () => {
  const sql: string[] = [];
  await assert.rejects(() => readBusinessBlocksSource(async q => { sql.push(q); return [{ db: 'production', usuario: 'io_staging_finanzas', readonly: 'on' }]; }, report()), /STAGING_REQUIRED/);
  assert.equal(sql.length, 1); assert.ok(sql[0].includes('current_database()'));
});

test('conexión no READ ONLY y usuario no aislado fallan cerrado', async () => {
  for (const identity of [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'off' }, { db: 'io_staging_finanzas', usuario: 'root', readonly: 'on' }]) {
    let queries = 0; await assert.rejects(() => readBusinessBlocksSource(async () => { queries++; return [identity]; }, report()), /STAGING_REQUIRED/); assert.equal(queries, 1);
  }
});

test('lector pagina SELECT de columnas mínimas y usa contratos del mismo mes', async () => {
  const queries: string[] = [];
  const q = async (sql: string, args: unknown[] = []) => {
    queries.push(sql);
    if (readerSelect(sql, args) === 'config') return [];
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.startsWith('SELECT f.id AS native_id')) {
      assert.deepEqual(args.slice(0, 2), ['2026-01-01', '2027-01-01']);
      assert.doesNotMatch(sql, /\bOFFSET\b/);
      if (args.length === 2) return Array.from({ length: 500 }, (_, i) => ({ native_id: i + 1, issued_id: `issued-${i}`, number: `INST26/${i}`, series: 'INST', date: '2026-11-05', client_name: 'Cliente sintético', id_cliente: i === 0 ? 1969 : null, total: '1.21', base: '1.00', state: 'EMITIDA' }));
      assert.equal(args[2], 500); assert.match(sql, /AND f\.id > \$3::integer ORDER BY f\.id LIMIT 500$/);
      return [{ native_id: 501, issued_id: 'issued-501', number: 'INST26/501', series: 'INST', date: '2026-11-05', client_name: 'Cliente sintético', base: '1.00', state: 'EMITIDA' }];
    }
    if (sql.includes('FROM rentabilidad_snapshots')) return [{ id: 'snapshot-synth', month: '2026-11', version: 12, contracts: [{ product: 'Servicios IT', contractCode: '2585', ggccId: null, income: 425.48 }], draxton: null }];
    return [];
  };
  const result = await readBusinessBlocksSource(q, report());
  assert.doesNotMatch(JSON.stringify(result), /datos_ocr_raw|original_filename|customer_hints/i);
  assert.equal(result.source.bookCount, 501); assert.equal(result.documents.length, 501);
  assert.equal(result.selected.blocks.find(b => b.id === 'IT_EXTERNO')!.income, 425.48);
  assert.equal(result.selected.reconciliation.analyticalDifference, 0);
  assert.ok(queries.some(q => q.startsWith('SELECT f.id AS native_id') && q.endsWith('AND f.id > $3::integer ORDER BY f.id LIMIT 500')));
  assert.ok(queries.filter(q => q.startsWith('SELECT f.id AS native_id')).every(q => !q.includes('OFFSET')));
  assert.ok(queries.some(q => q.startsWith('SELECT e.id AS issued_id') && q.endsWith('OFFSET 0')));
  assert.ok(queries.some(q => q.includes('FROM rentabilidad_versiones') && /LIMIT 100$/.test(q)));
  assert.equal(result.documents.find(d => d.id === 'factura:1')!.idCliente, 1969);
  assert.equal(result.documents.find(d => d.id === 'factura:1')!.total, 1.21);
  assert.equal(result.documents.find(d => d.id === 'factura:1')!.cost, 0.92);
  assert.equal(result.source.relationshipCount, 0); assert.notEqual(result.selected.total.income, null); assert.equal(result.selected.total.provisional, true);
});

test('SQL no admite mutaciones, select estrella ni LIMIT omitido', () => {
  for (const sql of ['UPDATE facturas SET base=0', 'SELECT id FROM facturas', 'SELECT * FROM facturas LIMIT 1', 'SELECT id FROM facturas LIMIT 1; DELETE FROM facturas']) assert.throws(() => assertBusinessBlocksSelect(sql), /SELECT_ONLY/);
  assertBusinessBlocksSelect('SELECT id FROM facturas ORDER BY id LIMIT 500 OFFSET 0');
});

test('mocks ledger: payload sólo con clave, columnas y paginación cerradas; nunca en facturas', () => {
  const sql = 'SELECT id,version,source_hash AS hash,payload,actor_id AS "actorId",created_at AS "createdAt" FROM rentabilidad_versiones WHERE kind=\'reference\' AND stable_key=$1 ORDER BY version DESC LIMIT 100 OFFSET 0';
  const args = ['network-components:config:v1'];
  assert.equal(readerSelect(sql, args), 'config');
  assert.equal(readerSelect(sql.replace('OFFSET 0', 'OFFSET 100'), args), 'config');
  assert.throws(() => readerSelect(sql, ['otra-config:v1']));
  assert.throws(() => readerSelect(sql, [args]));
  assert.throws(() => readerSelect(sql, []));
  for (const [from, to] of [
    ['SELECT id,', 'SELECT *,id,'],
    ['SELECT id,', 'SELECT datos_ocr_raw,id,'],
    ['SELECT id,', 'SELECT original_filename,id,'],
    ['payload,', 'payload,otra_columna,'],
    ["kind='reference' AND ", ''],
    [' AND stable_key=$1', ''],
    ['stable_key=$1', 'stable_key=ANY($1::text[])'],
    ['LIMIT 100', 'LIMIT 500'],
    [' LIMIT 100', ''],
    ['OFFSET 0', 'OFFSET 1'],
    ['rentabilidad_versiones', 'facturas'],
  ]) {
    const unsafe = sql.replace(from, to); assert.notEqual(unsafe, sql);
    assert.throws(() => readerSelect(unsafe, args));
  }
  assert.throws(() => readerSelect(`${sql}; DELETE FROM facturas`, args));
  for (const columns of ['id,payload', 'payload,id', 'f.payload AS leaked,id']) {
    assert.throws(() => readerSelect(`SELECT ${columns} FROM facturas f LIMIT 500`));
  }
});

test('mocks instalación: clave escalar y columna stable_key obligatorias; sin payload ampliado ni páginas abiertas', () => {
  const sql = 'SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "createdAt",payload FROM rentabilidad_versiones WHERE kind=\'reference\' AND stable_key=$1 ORDER BY version DESC LIMIT 500 OFFSET 0';
  const args = ['installation-estimates:config:v1'];
  for (const offset of [0, 500, 99500]) assert.equal(readerSelect(sql.replace('OFFSET 0', `OFFSET ${offset}`), args), 'config');
  for (const [from, to] of [
    ['stable_key AS key,', ''], ['SELECT stable_key', 'SELECT *,stable_key'],
    ['payload FROM', 'payload,datos_ocr_raw FROM'], ["kind='reference' AND ", ''],
    ['stable_key=$1', 'stable_key=ANY($1::text[])'], ['LIMIT 500', 'LIMIT 100'],
    ['OFFSET 0', 'OFFSET 1'], ['OFFSET 0', 'OFFSET 100000'], [' LIMIT 500 OFFSET 0', ''],
  ]) assert.throws(() => readerSelect(sql.replace(from, to), args));
  for (const invalid of [[], [args], ['network-components:config:v1'], [args[0], args[0]]]) assert.throws(() => readerSelect(sql, invalid));
});

test('privacidad SQL: sólo identidad Zoom acotada; rechaza OCR directo, añadido o con alias', async () => {
  let zoom = '';
  const output = await readZoomInvoiceMonthCosts(async sql => { zoom = sql; assertRentabilidadSqlPrivacy(sql); return []; }, '2026', []);
  assert.ok(zoom.includes('AS customer_hints'));
  assertRentabilidadSqlPrivacy(zoom.replace(/OFFSET 0$/, 'OFFSET 500'));
  assertRentabilidadSqlPrivacy(zoom.replace(/\n\s*/g, ' '));
  assertRentabilidadSqlPrivacy('SELECT id FROM facturas_recibidas LIMIT 500 OFFSET 0');
  assert.doesNotMatch(JSON.stringify(output), /datos_ocr_raw|original_filename|customer_hints/i);
  const direct = [
    'SELECT datos_ocr_raw FROM facturas_recibidas LIMIT 100',
    'SELECT id,datos_ocr_raw FROM facturas_recibidas LIMIT 100',
    'SELECT id,datos_ocr_raw AS identity FROM facturas_recibidas LIMIT 100',
    'SELECT id,f.datos_ocr_raw AS identity FROM facturas_recibidas f LIMIT 100',
    'SELECT id,"f"."datos_ocr_raw" identity FROM facturas_recibidas f LIMIT 100',
  ];
  const mutations: [string, string][] = [
    ['SELECT id,', 'SELECT datos_ocr_raw AS leaked,id,'],
    ['SELECT id,', 'SELECT id,datos_ocr_raw AS leaked,'],
    [' AS customer_hints', ' AS customer_hints,datos_ocr_raw AS leaked'],
    ["field.value #>> '{}' FROM", 'datos_ocr_raw AS leaked FROM'],
    ['FROM facturas_recibidas WHERE', 'FROM otra_tabla WHERE'],
    ['AS customer_hints', 'AS hints'],
    ["'referencia','reference'", "'referencia','reference','descripcion'"],
    ["'cliente','client'", "'client'"],
    ["jsonb_typeof(field.value)='string'", 'true'],
    ["jsonb_each(CASE", "jsonb_each_text(CASE"],
    ['LIMIT 100)', 'LIMIT 101)'],
    [' LIMIT 100)', ')'],
    ["datos_ocr_raw::jsonb->'lineas'", 'datos_ocr_raw::jsonb'],
    ["'^.*/',''", "'^$',''"],
  ];
  for (const [from, to] of mutations) { const unsafe = zoom.replace(from, to); assert.notEqual(unsafe, zoom, from); direct.push(unsafe); }
  for (const column of ['empleados', 'nominas', 'usuarios', 'usuarios_admin', 'password', 'secrets']) direct.push(`SELECT ${column} FROM facturas_recibidas LIMIT 100`);
  direct.push('SELECT * FROM facturas_recibidas LIMIT 100', 'SELECT f.* FROM facturas_recibidas f LIMIT 100');
  for (const sql of direct) assert.throws(() => assertRentabilidadSqlPrivacy(sql), assert.AssertionError, sql);
});

test('censo anual 3973 con páginas 500, issued-only e identidades únicas; una transacción adaptada', async () => {
  const nativeCursors: number[] = [], sidecarKeys: string[] = [];
  const uuid = '00000000-0000-0000-0000-000000000099';
  const result = await readBusinessBlocksSource(async (sql, args = []) => {
    const ledger = readerSelect(sql, args);
    if (ledger === 'config') return [];
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.startsWith('SELECT f.id AS native_id')) {
      const offset = args.length === 2 ? 0 : Number(args[2]); nativeCursors.push(offset);
      assert.deepEqual(args.slice(0, 2), ['2026-01-01', '2027-01-01']);
      assert.equal(args.length, offset === 0 ? 2 : 3); assert.ok(!sql.includes('OFFSET'));
      assert.deepEqual(args, offset === 0 ? ['2026-01-01', '2027-01-01'] : ['2026-01-01', '2027-01-01', offset]);
      assert.match(sql, /ORDER BY f\.id LIMIT 500$/);
      if (offset !== 0) assert.match(sql, /AND f\.id > \$3::integer/);
      assert.ok(sql.includes('f.id_cliente AS id_cliente')); assert.ok(sql.includes('f.total::text AS total'));
      return Array.from({ length: Math.min(500, 3973 - offset) }, (_, i) => ({ native_id: offset + i + 1,
        isp_gestion_id: offset + i + 1, issued_id: null, number: `INST26/${offset + i + 1}`, series: 'INST',
        date: '2026-11-05', client_name: 'Cliente sintético', id_cliente: offset + i < 10 ? [1969, 1851, 1967][i % 3] : 100,
        base: '1.00', total: '1.21', identity_conflict: false }));
    }
    if (sql.startsWith('SELECT e.id AS issued_id')) {
      assert.ok(sql.includes('NOT EXISTS')); assert.ok(sql.includes('e.factura_isp_id IS NULL'));
      return [{ issued_id: uuid, number: 'INST26/issued-only', series: 'INST', date: '2026-11-04',
        client_name: 'Sin FK nativo', base: '2.00', total: '2.42', state: 'EMITIDA', identity_conflict: false }];
    }
    if (ledger === 'mayorista') {
      const keys = args[0] as string[]; assert.ok(keys.length <= 100); sidecarKeys.push(...keys);
      assert.ok(!/INSERT|UPDATE|DELETE|usuarios_admin|nominas/i.test(sql));
    }
    return [];
  }, report());
  assert.deepEqual(nativeCursors, [0, 500, 1000, 1500, 2000, 2500, 3000, 3500]);
  assert.equal(result.source.bookCount, 3973); assert.equal(result.documents.length, 3974);
  assert.equal(new Set(result.documents.map(d => d.id)).size, 3974);
  assert.equal(result.selected.blocks.find(b => b.id === 'MAYORISTA')!.income, 10);
  assert.equal(result.selected.blocks.find(b => b.id === 'MAYORISTA')!.cost, 9.2);
  assert.equal(result.selected.reconciliation.observedLedgerIncome, 3975);
  assert.equal(sidecarKeys.length, 3974); assert.equal(new Set(sidecarKeys).size, 3974);
  assert.ok(sidecarKeys.includes(`mayorista:emitida:${uuid}`));
  assert.equal(result.source.bookDateMax, '2026-11-05'); assert.notEqual(result.selected.total.income, null); assert.equal(result.selected.total.provisional, true);
});

test('INST26/1 repetida con cliente/fecha distintos no descarta ni pone nativas o emitidas en cuarentena', async () => {
  const native = [
    { id: 357, isp_gestion_id: 900357, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-01-15', base: '-4170.00', total: '-5045.70', id_cliente: 1969, nombre_completo: 'Mayorista sintético', nif_cif: 'B12345678' },
    { id: 358, isp_gestion_id: 900358, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-11-02', base: '250.00', total: '302.50', id_cliente: 100, nombre_completo: 'Otro cliente', nif_cif: 'B87654321' },
  ];
  const issued = [
    { id: '00000000-0000-0000-0000-000000000001', factura_isp_id: null, id_externo: null, num_factura: 'INST26/1', serie: 'INST', fecha: '2026-10-03', base: '300.00', total: '363.00', cliente: 'Tercer cliente', cif: 'B11111111' },
    { id: '00000000-0000-0000-0000-000000000002', factura_isp_id: null, id_externo: null, num_factura: 'INST26/1', serie: 'INST', fecha: '2026-10-04', base: '200.00', total: '242.00', cliente: 'Cuarto cliente', cif: 'B22222222' },
  ];
  const result = await sourceFixture(native, issued);
  assert.equal(result.source.bookCount, 2); assert.equal(result.documents.length, 4);
  assert.ok(result.documents.every(d => !d.notes.some(n => n.includes('Cuarentena'))));
  const abono = result.documents.find(d => d.id === 'factura:357')!;
  assert.equal(abono.block, 'MAYORISTA'); assert.equal(abono.cost, -3836.4); assert.equal(abono.margin, -333.6);
  assert.equal(result.documents.find(d => d.id === 'factura:358')!.block, 'INSTALACIONES_PROYECTOS');
});

test('espejo externo o documental se excluye una vez; importe/cliente/FK conflictivos sí conservan cuarentena', async () => {
  const f = { id: 357, isp_gestion_id: 900357, numero_documento: 'INST26/1', serie_factura: 'INST', fecha: '2026-01-15', base: '-4170.00', total: '-5045.70', id_cliente: 1969, nombre_completo: 'Mayorista sintético', nif_cif: 'B-12345678' };
  const e = { id: '00000000-0000-0000-0000-000000000001', factura_isp_id: null, id_externo: '900357', num_factura: 'INST26/1', serie: 'INST', fecha: '2026-01-15T12:00:00', base: '-4170.00', total: '-5045.70', cliente: 'Nombre fiscal alternativo', cif: 'b12345678' };
  for (const mirror of [e, { ...e, id_externo: null }, { ...e, id_externo: null, cif: null, cliente: '  MAYORISTA   SINTÉTICO ' }, { ...e, factura_isp_id: 357 }]) {
    const valid = await sourceFixture([f], [mirror]);
    assert.equal(valid.documents.length, 1); assert.equal(valid.documents[0].id, 'factura:357'); assert.equal(valid.documents[0].block, 'MAYORISTA');
    for (const change of [{ base: '-4000.00' }, { total: '-5000.00' }]) {
      const conflict = await sourceFixture([f], [{ ...mirror, ...change }]);
      assert.equal(conflict.documents.length, 1); assert.equal(conflict.documents[0].block, 'SIN_CLASIFICAR');
      assert.ok(conflict.documents[0].notes.some(n => n.includes('Cuarentena')));
    }
  }
  for (const change of [{ cif: 'B00000000', cliente: f.nombre_completo }, { fecha: '2026-02-15' }]) {
    const distinct = await sourceFixture([f], [{ ...e, id_externo: null, ...change }]);
    assert.equal(distinct.documents.length, 2); assert.ok(distinct.documents.every(d => !d.notes.some(n => n.includes('Cuarentena'))));
    const externalConflict = await sourceFixture([f], [{ ...e, ...change }]);
    assert.equal(externalConflict.documents.length, 1); assert.equal(externalConflict.documents[0].block, 'SIN_CLASIFICAR');
  }
  const linkedConflict = await sourceFixture([f], [{ ...e, factura_isp_id: 357, id_externo: null, cif: 'B00000000' }]);
  assert.equal(linkedConflict.documents[0].block, 'SIN_CLASIFICAR');
});

test('pareja emitida sin FK requiere fecha y cliente inequívocos o ID externo; ISPGestion dudoso queda en cuarentena', async () => {
  const e = { id: '00000000-0000-0000-0000-000000000001', factura_isp_id: null, id_externo: null, num_factura: 'INST26/1', serie: 'INST', fecha: '2026-11-01', base: '100.00', total: '121.00', cliente: 'Cliente sintético', cif: 'B12345678' };
  const d = { ...e, id: '00000000-0000-0000-0000-000000000002' };
  for (const change of [{ fecha: '2026-11-02' }, { cif: 'B87654321' }, { cif: null, cliente: 'Otro cliente' }]) {
    const result = await sourceFixture([], [e, { ...d, ...change }]);
    assert.equal(result.documents.length, 2); assert.ok(result.documents.every(d => !d.notes.some(n => n.includes('Cuarentena'))));
  }
  for (const pair of [[e, { ...d, cif: 'b-12345678' }], [{ ...e, cif: null }, { ...d, cif: null, cliente: ' CLIENTE   SINTÉTICO ' }], [{ ...e, id_externo: 'same' }, { ...d, id_externo: 'same', fecha: '2026-11-02' }]]) {
    const result = await sourceFixture([], pair);
    assert.equal(result.documents.length, 2); assert.ok(result.documents.every(d => d.notes.some(n => n.includes('Cuarentena'))));
  }
  const uncertain = await sourceFixture([], [{ ...e, origen_sistema: 'ISPGestion' }]);
  assert.equal(uncertain.documents.length, 1); assert.ok(uncertain.documents[0].notes.some(n => n.includes('Cuarentena')));
});

test('overrides sidecar versionados aplicados mediante consultas validadas, sin otra conexión', async () => {
  const { sourceHash } = await import('../lib/rentabilidad/types');
  const { MAYORISTA_SCHEMA, MAYORISTA_MANUAL_LABEL } = await import('../lib/rentabilidad/mayorista');
  const invoiceFingerprint = mayoristaInvoiceFingerprint({ saleId: 'factura:1', number: 'CLL26/1', series: 'CLL',
    date: '2026-11-05', baseCents: 10000, idCliente: 100, clientName: 'Cliente no selector', nativeId: 1, issuedId: null,
    identityConflict: false, editable: true, quarantineReason: null, automaticMayorista: false });
  const payload = { schema: MAYORISTA_SCHEMA, saleId: 'factura:1', mode: 'ON',
    manualCost: { supplier: 'ARROW', amountCents: 8000, date: '2026-11-05', evidence: 'Factura coste confirmado' },
    reason: 'Confirmación sintética', actorId: 1, actorLabel: 'Víctor', label: MAYORISTA_MANUAL_LABEL,
    recordedAt: '2026-12-04T10:00:00.000Z', invoiceFingerprint };
  const hash = sourceHash(payload); let sidecarReads = 0;
  const result = await readBusinessBlocksSource(async (sql, args = []) => {
    const ledger = readerSelect(sql, args);
    if (ledger === 'config') return [];
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    if (sql.startsWith('SELECT f.id AS native_id')) return [{ native_id: 1, issued_id: null, number: 'CLL26/1', series: 'CLL',
      date: '2026-11-05', client_name: 'Cliente no selector', id_cliente: 100, base: '100.00', total: '121.00', identity_conflict: false }];
    if (ledger === 'mayorista') {
      sidecarReads++; assert.deepEqual(args, [['mayorista:factura:1']]);
      return [{ key: 'mayorista:factura:1', version: 4, hash, actorId: 1, recordedAt: payload.recordedAt, payload }];
    }
    return [];
  }, report());
  assert.equal(sidecarReads, 1); assert.equal(result.documents.length, 1);
  assert.equal(result.documents[0].block, 'MAYORISTA'); assert.equal(result.documents[0].cost, 80);
  assert.equal(result.documents[0].costStatus, 'MANUAL'); assert.equal(result.documents[0].overrideVersion, 4);
  assert.equal(result.documents[0].overrideHash, hash);
  assert.deepEqual(result.source.overrideVersions, [{ saleId: 'factura:1', version: 4, hash }]);
});
