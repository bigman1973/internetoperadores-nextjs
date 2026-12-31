import assert from 'node:assert/strict'
import test from 'node:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Prisma } from '@prisma/client'
import ts from 'typescript'
import { preparationHash } from '../lib/finanzas/conciliar-preparation-core'
import type { ConciliarPreparationEpochFailureDiagnostics } from '../lib/finanzas/conciliar-preparation-epoch'

const source = readFileSync('lib/finanzas/conciliar-preparation-epoch.ts', 'utf8')
const compiled = (text: string) => ts.transpileModule(text, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText

// Load the complete shipped module, not a copied allowlist or classifier. Its
// client is inert and process/global singleton state stays inside this VM. No
// connection, actual middleware request, credentials or environment mutation.
function realClassifier() {
  class InertPrisma {
    $use() { /* no request can execute */ }
    $transaction() { throw new Error('NO_DATABASE_IN_SYNTHETIC_CLASSIFIER') }
  }
  const dependencies: Record<string, unknown> = {
    'node:async_hooks': { AsyncLocalStorage },
    '@prisma/client': { Prisma, PrismaClient: InertPrisma },
    '@/lib/impersonation-context': {}, '@/lib/impersonation-policy': {},
    '@/lib/finanzas/conciliar-runtime': {},
    '@/lib/finanzas/conciliar-recovery-lock-sql': { REVIEWED_CONCILIAR_RECOVERY_LOCK_SQL: new Set() },
    './isp-origen-server': {},
  }
  const module = { exports: {} }
  runInNewContext(compiled(readFileSync('lib/prisma.ts', 'utf8')), {
    module, exports: module.exports, process: { env: {} },
    require: (name: string) => {
      assert.ok(Object.hasOwn(dependencies, name), `unexpected classifier dependency: ${name}`)
      return dependencies[name]
    },
  })
  const api = module.exports as { classifyPrisma5RawSqlStatement(args: unknown): string }
  assert.equal(typeof api.classifyPrisma5RawSqlStatement, 'function')
  return api.classifyPrisma5RawSqlStatement
}
const classify = realClassifier()

type CatalogRow = { name: string; oid: string; shape: string }
type SourceRow = { contents: unknown; xmin: string }
type DigestRow = { name: string; count: string; digest: string }
type EpochApi = {
  PREPARATION_EPOCH_EXCLUDED_TABLES: readonly string[]
  readConciliarPreparationSourceEpochTx(tx: unknown, manualRebuild?: boolean): Promise<string>
  readConciliarPreparationEpochFailureDiagnostics(error: unknown): ConciliarPreparationEpochFailureDiagnostics | null
}
const byteOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
// A deterministic synthetic stand-in, NOT PostgreSQL hashtextextended. These
// state-change tests exercise server reduction/validation; separate assertions
// below verify every real SQL template, all-row/xmin input and SQL-only arrays.
function modeledDigest(rows: SourceRow[]): string {
  const hashes = rows.map(row => preparationHash([row.contents, row.xmin])).sort(byteOrder)
  const hash = preparationHash(hashes)
  return [0, 1, 2, 3].map(index => BigInt.asIntN(64, BigInt(`0x${hash.slice(index * 16, index * 16 + 16)}`)).toString()).join(':')
}
function fixture(names = ['documentos_conciliables'], clockNow = () => performance.now()) {
  const module = { exports: {} }
  runInNewContext(compiled(source), {
    module, exports: module.exports, process: { env: {} }, Map, Set, Error,
    performance: { now: clockNow },
    require: (name: string) => {
      if (name === '@prisma/client') return { Prisma }
      assert.equal(name, './conciliar-preparation-core')
      return { preparationHash }
    },
  })
  const queries: Prisma.Sql[] = []
  const state = {
    catalog: names.map((name, index) => ({ name, oid: String(index + 10), shape: '{1:id:2950:-1:true}' })),
    sources: new Map(names.map(name => [name, [{ contents: { id: 'synthetic-document', amount: 96 }, xmin: '10' }] as SourceRow[]])),
    catalogFailure: undefined as unknown,
    catalogOverride: undefined as unknown[] | undefined,
    digestOverride: undefined as unknown[] | undefined,
    digestPageOverrides: new Map<number, unknown[]>(),
    digestPageFailures: new Map<number, unknown>(),
    legacyDigest: 'a'.repeat(32), reverseDigests: false, enforceReadOnly: true,
  }
  let selected: CatalogRow[] = []
  let digestPage = 0
  const tx = { $queryRaw: async (query: Prisma.Sql) => {
    queries.push(query)
    if (state.enforceReadOnly) {
      assert.equal(classify([query]), 'read_only', query.sql)
      assert.equal(classify([query.strings, ...query.values]), 'read_only', query.sql)
      assert.equal(classify([query.text, ...query.values]), 'read_only', query.sql)
    }
    if (query.sql.includes('FROM pg_class')) {
      if (state.catalogFailure !== undefined) throw state.catalogFailure
      selected = state.catalog.filter(table => !query.values.includes(table.name)).sort((a, b) => byteOrder(a.name, b.name)).slice(0, 1001)
      digestPage = 0
      return state.catalogOverride ?? selected
    }
    digestPage += 1
    if (state.digestPageFailures.has(digestPage)) throw state.digestPageFailures.get(digestPage)!
    if (state.digestPageOverrides.has(digestPage)) return state.digestPageOverrides.get(digestPage)!
    if (state.digestOverride) return state.digestOverride
    // Only the normal SQL model is scoped to the bound table names. Explicit
    // overrides stay untouched so malformed/extra/duplicate negatives are real.
    const result: DigestRow[] = selected.filter(table => query.values.includes(table.name)).map(table => {
      const rows = state.sources.get(table.name) ?? []
      return { name: table.name, count: String(rows.length), digest: query.sql.includes('md5(') ? state.legacyDigest : modeledDigest(rows) }
    })
    return state.reverseDigests ? result.reverse() : result
  } }
  const api = module.exports as EpochApi
  return { api, queries, tx, state, read: () => api.readConciliarPreparationSourceEpochTx(tx, true) }
}

test('manual source epoch excludes exactly its derived side plus its own receipt and acting audit', async () => {
  const f = fixture()
  await f.read()
  const excluded = f.queries[0].values
  assert.deepEqual(excluded, [...f.api.PREPARATION_EPOCH_EXCLUDED_TABLES, 'recibos_reconstruccion_conciliar', 'impersonation_event_log'])
  for (const name of ['usuarios_admin', 'impersonation_sessions', 'impersonation_session_ends',
    'documentos_conciliables', 'nomina_documentos', 'facturas_emitidas', 'facturas_recibidas',
    'modo_facil_generaciones_cobro', 'modo_facil_propuestas_cobro', 'recibos_cobro_remesa_b7',
    'recibos_pago_remesa', 'confirming_documentos', 'vinculos_movimiento_documento']) {
    assert.ok(!excluded.includes(name), `${name} remains an epoch source`)
  }
  assert.equal(f.queries.length, 2)
})

test('all real manual SQL templates pass the shipped classifier in all Prisma 5 raw argument shapes', async () => {
  const f = fixture(['documentos_conciliables', 'usuarios_admin', 'impersonation_sessions', 'recibos_cobro_remesa_b7', 'select'])
  assert.match(await f.read(), /^[a-f0-9]{64}$/)
  assert.equal(f.queries.length, 2)
  const [catalog, hashes] = f.queries
  assert.match(catalog.sql, /array_agg\(a\.attnum::text[\s\S]+ORDER BY a\.attnum\)::text/)
  assert.match(catalog.sql, /n\.nspname='public' AND c\.relkind IN \('r','p'\)/)
  assert.match(catalog.sql, /a\.attnum>0 AND NOT a\.attisdropped/)
  assert.match(catalog.sql, /ORDER BY c\.relname COLLATE "C" LIMIT 1001/)
  assert.equal((hashes.sql.match(/UNION ALL/g) ?? []).length, 4)
  for (const name of ['documentos_conciliables', 'usuarios_admin', 'impersonation_sessions', 'recibos_cobro_remesa_b7', 'select']) {
    assert.ok(hashes.sql.includes(`public."${name}"`))
  }
  assert.match(hashes.sql, /row_to_json\(s\)::text\|\|':'\|\|s\.xmin::text/)
  for (const seed of [0, 1, 2, 3]) {
    assert.ok(hashes.sql.includes(`hashtextextended(row_content,${seed})`))
    assert.ok(hashes.sql.includes(`hashtextextended(row_hashes,${seed})`))
  }
  assert.match(hashes.sql, /count\(\*\)::text/)
  assert.match(hashes.sql, /array_agg\(row_hash ORDER BY row_hash COLLATE "C"\)::text/)
  assert.match(hashes.sql, /COALESCE\(array_agg[\s\S]+,'\{\}'\)/)
  assert.match(hashes.sql, /SELECT name,count,digest FROM/)
  assert.doesNotMatch(hashes.sql, /\bDISTINCT\b|\bWHERE\b|\bOFFSET\b|\bTABLESAMPLE\b/)
  assert.equal((hashes.sql.match(/\bLIMIT\b/g) ?? []).length, 1, 'only result tables are capped, never source rows')
  for (const query of f.queries) assert.doesNotMatch(query.sql, /string_agg|\bmd5\b|to_jsonb|FOR UPDATE|FOR SHARE|INSERT|DELETE|pg_advisory/)
})

test('manual materialized SQL is exact for nested UNION branches, including source names matching CTE names', async () => {
  const f = fixture(['source_rows', 'source_hashes', 'table_hashes', 'select'])
  await f.read()
  const names = f.state.catalog.map(table => table.name).sort(byteOrder)
  const branches = names.map(name => Prisma.sql`
    (
      WITH source_rows AS MATERIALIZED (
        SELECT row_to_json(s)::text||':'||s.xmin::text AS row_content FROM ${Prisma.raw(`public."${name}"`)} s
      ), source_hashes AS MATERIALIZED (
        SELECT concat_ws(':',hashtextextended(row_content,0)::text,hashtextextended(row_content,1)::text,
          hashtextextended(row_content,2)::text,hashtextextended(row_content,3)::text) AS row_hash
        FROM source_rows
      ), table_hashes AS MATERIALIZED (
        SELECT count(*)::text AS count,COALESCE(array_agg(row_hash ORDER BY row_hash COLLATE "C")::text,'{}') AS row_hashes
        FROM source_hashes
      )
      SELECT ${name}::text AS name,count,
        concat_ws(':',hashtextextended(row_hashes,0)::text,hashtextextended(row_hashes,1)::text,
          hashtextextended(row_hashes,2)::text,hashtextextended(row_hashes,3)::text) AS digest
      FROM table_hashes
    )
  `)
  const expected = Prisma.sql`
    SELECT name,count,digest FROM (${Prisma.join(branches, ' UNION ALL ')}) hashes ORDER BY name COLLATE "C" LIMIT 1001
  `
  const actual = f.queries[1]
  assert.equal(actual.sql, expected.sql)
  assert.equal(actual.text, expected.text)
  assert.deepEqual(actual.strings, expected.strings)
  assert.deepEqual(actual.values, expected.values)
})

test('each table fences full row JSON/xmin once and sorted duplicate-preserving array text once before the four unchanged seeds', async () => {
  const f = fixture(['documentos_conciliables', 'empty_source'])
  f.state.sources.set('empty_source', [])
  const first = await f.read()
  assert.equal(await f.read(), first)
  const branches = f.queries[1].sql.split(' UNION ALL ')
  assert.equal(branches.length, 2)
  for (const branch of branches) {
    assert.equal((branch.match(/AS MATERIALIZED \(/g) ?? []).length, 3)
    assert.equal((branch.match(/row_to_json\(s\)::text\|\|':'\|\|s\.xmin::text/g) ?? []).length, 1)
    assert.equal((branch.match(/array_agg\(row_hash ORDER BY row_hash COLLATE "C"\)::text/g) ?? []).length, 1)
    assert.match(branch, /WITH source_rows AS MATERIALIZED \(\s*SELECT row_to_json[\s\S]*?\), source_hashes AS MATERIALIZED \([\s\S]*?FROM source_rows\s*\), table_hashes AS MATERIALIZED \([\s\S]*?FROM source_hashes\s*\)[\s\S]*?FROM table_hashes/)
    assert.match(branch, /count\(\*\)::text AS count,COALESCE\(array_agg\(row_hash ORDER BY row_hash COLLATE "C"\)::text,'\{\}'\) AS row_hashes/)
    assert.equal((branch.match(/hashtextextended\(/g) ?? []).length, 8)
    for (const input of ['row_content', 'row_hashes']) for (const seed of [0, 1, 2, 3]) {
      assert.equal((branch.match(new RegExp(`hashtextextended\\(${input},${seed}\\)::text`, 'g')) ?? []).length, 1)
    }
    assert.doesNotMatch(branch, /\bDISTINCT\b|\bWHERE\b|\bOFFSET\b|\bTABLESAMPLE\b|s\.(?:ctid|tableoid)|relfilenode/)
  }
  assert.equal((f.queries[1].sql.match(/\bLIMIT\b/g) ?? []).length, 1)
})

test('actual classifier still rejects unreviewed nested CTE bodies and modifiers in all three Prisma argument shapes', async () => {
  const f = fixture()
  await f.read()
  const hashes = f.queries[1]
  for (const replacement of ['pg_sleep(s)', 'public.row_to_json(s)', '"row_to_json"(s)']) {
    const strings = hashes.strings.map(part => part.replace('row_to_json(s)', replacement))
    const altered = Prisma.sql(strings as unknown as TemplateStringsArray, ...hashes.values)
    for (const args of [[altered], [altered.strings, ...altered.values], [altered.text, ...altered.values]]) {
      assert.equal(classify(args), 'unknown', altered.sql)
    }
  }
  const strings = hashes.strings.map(part => part.replace('AS MATERIALIZED', 'AS NOT MATERIALIZED'))
  const altered = Prisma.sql(strings as unknown as TemplateStringsArray, ...hashes.values)
  for (const args of [[altered], [altered.strings, ...altered.values], [altered.text, ...altered.values]]) {
    assert.equal(classify(args), 'unknown', altered.sql)
  }
})

test('SQL returns only opaque digests/count/catalog, never financial row contents or arrays', async () => {
  const f = fixture()
  const privateMarker = 'SYNTHETIC_PRIVATE_FINANCIAL_CONTENT_NEVER_EXPORT'
  f.state.sources.get('documentos_conciliables')![0].contents = { privateMarker, amount: 9611 }
  const epoch = await f.read()
  assert.match(epoch, /^[a-f0-9]{64}$/)
  assert.equal(epoch.length, 64)
  assert.deepEqual(f.queries[1].values, ['documentos_conciliables'])
  for (const query of f.queries) assert.ok(!JSON.stringify({ sql: query.sql, values: query.values }).includes(privateMarker))
  assert.match(f.queries[1].sql, /^\s*SELECT name,count,digest FROM/)
})

test('default/explicit false retain the exact legacy SQL, exclusions and server hash; legacy stays unknown', async () => {
  const f = fixture()
  f.state.enforceReadOnly = false
  const first = await f.api.readConciliarPreparationSourceEpochTx(f.tx)
  const expectedCatalog = Prisma.sql`
    SELECT c.relname AS name,c.oid::text AS oid,
      COALESCE((SELECT string_agg(a.attname||':'||a.atttypid::text||':'||a.atttypmod::text||':'||a.attnotnull::text,',' ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'') AS shape
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relname NOT IN (${Prisma.join(Array.from(f.api.PREPARATION_EPOCH_EXCLUDED_TABLES))})
    ORDER BY c.relname LIMIT 1001
  `
  const expectedBranch = Prisma.sql`
      SELECT ${'documentos_conciliables'}::text AS name,count(*)::text AS count,md5(COALESCE(string_agg(row_hash,'' ORDER BY row_hash),'')) AS digest
      FROM (SELECT md5(to_jsonb(s)::text||':'||s.xmin::text) AS row_hash FROM ${Prisma.raw('public."documentos_conciliables"')} s) source_hashes
  `
  const expectedHashes = Prisma.sql`
    SELECT name,count,digest FROM (${Prisma.join([expectedBranch], ' UNION ALL ')}) hashes ORDER BY name COLLATE "C" LIMIT 1001
  `
  for (const [actual, expected] of [[f.queries[0], expectedCatalog], [f.queries[1], expectedHashes]]) {
    assert.equal(actual.sql, expected.sql)
    assert.equal(actual.text, expected.text)
    assert.deepEqual(actual.strings, expected.strings)
    assert.deepEqual(actual.values, expected.values)
    assert.equal(classify([actual]), 'unknown')
    assert.equal(classify([actual.strings, ...actual.values]), 'unknown')
    assert.equal(classify([actual.text, ...actual.values]), 'unknown')
  }
  const { name, oid, shape } = f.state.catalog[0]
  assert.equal(first, preparationHash({ tables: [{ name, oid, shape, count: '1', digest: 'a'.repeat(32) }], controlledDrive: null, driveAlias: null }))
  const second = await f.api.readConciliarPreparationSourceEpochTx(f.tx, false)
  assert.equal(first, second)
  assert.equal(f.queries[2].sql, f.queries[0].sql)
  assert.equal(f.queries[3].sql, f.queries[1].sql)
})

test('ordinary financial content/date UPDATE changes xmin and the epoch without queue/state changes', async () => {
  const f = fixture(), first = await f.read()
  const row = f.state.sources.get('documentos_conciliables')![0]
  row.contents = { id: 'synthetic-document', amount: 97, date: '2026-12-31' }
  row.xmin = '11'
  assert.notEqual(await f.read(), first)
})

test('same-value UPDATE changes xmin and the epoch even with unchanged contents', async () => {
  const f = fixture(), first = await f.read()
  f.state.sources.get('documentos_conciliables')![0].xmin = '11'
  assert.notEqual(await f.read(), first)
  assert.match(f.queries[1].sql, /s\.xmin::text/)
})

test('duplicate source rows and all row counts are retained; physical row order is irrelevant', async () => {
  const f = fixture(), rows = f.state.sources.get('documentos_conciliables')!
  const one = await f.read()
  rows.push({ ...rows[0] })
  const duplicate = await f.read()
  assert.notEqual(duplicate, one)
  rows.push({ contents: { id: 'another' }, xmin: '12' })
  const three = await f.read()
  rows.reverse()
  assert.equal(await f.read(), three)
  rows.pop()
  assert.notEqual(await f.read(), three)
})

test('count changes affect the server epoch even if an opaque digest is unchanged', async () => {
  const f = fixture()
  f.state.digestOverride = [{ name: 'documentos_conciliables', count: '1', digest: '1:2:3:4' }]
  const first = await f.read()
  f.state.digestOverride = [{ name: 'documentos_conciliables', count: '2', digest: '1:2:3:4' }]
  assert.notEqual(await f.read(), first)
})

test('column shape and table OID changes alter the epoch even with identical source digests', async () => {
  const f = fixture(), first = await f.read()
  f.state.catalog[0].shape = '{1:id:2950:-1:true,2:amount:1700:-1:false}'
  const changedSchema = await f.read()
  assert.notEqual(changedSchema, first)
  f.state.catalog[0].oid = '11'
  assert.notEqual(await f.read(), changedSchema)
})

test('adding/removing empty public source tables changes the epoch; catalog order is stable', async () => {
  const f = fixture(), first = await f.read()
  f.state.catalog.unshift({ name: 'empty_source', oid: '50', shape: '{}' })
  const added = await f.read()
  assert.notEqual(added, first)
  f.state.catalog.reverse()
  f.state.reverseDigests = true
  assert.equal(await f.read(), added)
  f.state.catalog = f.state.catalog.filter(table => table.name !== 'empty_source')
  assert.equal(await f.read(), first)
})

test('no public sources skips the hash statement; an empty source remains an epoch member', async () => {
  const f = fixture([]), emptyCatalog = await f.read()
  assert.equal(f.queries.length, 1)
  f.state.catalog.push({ name: 'empty_source', oid: '10', shape: '{}' })
  assert.notEqual(await f.read(), emptyCatalog)
  assert.equal(f.queries.length, 3)
})

test('only own manual receipt/audit and derived side changes are excluded; source authority stays live', async () => {
  const names = ['documentos_conciliables', 'usuarios_admin', 'impersonation_sessions', 'recibos_cobro_remesa_b7',
    'recibos_reconstruccion_conciliar', 'impersonation_event_log', 'conciliar_proyecciones']
  const f = fixture(names), first = await f.read()
  for (const name of names.slice(4)) f.state.sources.get(name)!.push({ contents: { changed: true }, xmin: '99' })
  assert.equal(await f.read(), first)
  for (const name of names.slice(0, 4)) {
    const before = await f.read()
    f.state.sources.get(name)!.push({ contents: { changed: true }, xmin: '99' })
    assert.notEqual(await f.read(), before, `${name} changes remain visible`)
  }
})

test('invalid catalog fails closed before constructing any dynamic identifier', async t => {
  const valid = { name: 'documentos_conciliables', oid: '10', shape: '{}' }
  const cases: Array<[string, unknown[]]> = [
    ['unsafe name', [{ ...valid, name: 'invalid-name' }]],
    ['identifier injection', [{ ...valid, name: 'x"; DELETE FROM documentos_conciliables' }]],
    ['non-string name', [{ ...valid, name: null }]],
    ['missing shape', [{ name: valid.name, oid: valid.oid }]],
    ['non-string shape', [{ ...valid, shape: [] }]],
    ['invalid OID', [{ ...valid, oid: 'not-an-oid' }]],
    ['out-of-range OID', [{ ...valid, oid: '4294967296' }]],
    ['duplicate name', [valid, { ...valid, oid: '11' }]],
    ['duplicate OID', [valid, { ...valid, name: 'another_source' }]],
    ['excluded manual receipt', [{ ...valid, name: 'recibos_reconstruccion_conciliar' }]],
    ['excluded derived side', [{ ...valid, name: 'conciliar_proyecciones' }]],
    ['null entry', [null]],
  ]
  for (const [label, catalog] of cases) await t.test(label, async () => {
    const f = fixture()
    f.state.catalogOverride = catalog
    await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_CATALOG_INVALID/)
    assert.equal(f.queries.length, 1)
  })
})

test('invalid/missing/duplicate/unexpected source digests fail closed', async t => {
  const valid = { name: 'documentos_conciliables', count: '1', digest: '1:-2:3:-4' }
  const cases: Array<[string, unknown[]]> = [
    ['missing row', []], ['duplicate row', [valid, valid]],
    ['unexpected table', [{ ...valid, name: 'another_source' }]],
    ['negative count', [{ ...valid, count: '-1' }]],
    ['numeric count', [{ ...valid, count: 1 }]],
    ['fractional count', [{ ...valid, count: '1.5' }]],
    ['malformed digest', [{ ...valid, digest: 'wrong' }]],
    ['legacy digest', [{ ...valid, digest: 'a'.repeat(32) }]],
    ['missing lane', [{ ...valid, digest: '1:2:3' }]],
    ['extra lane', [{ ...valid, digest: '1:2:3:4:5' }]],
    ['oversized lane', [{ ...valid, digest: '12345678901234567890:2:3:4' }]],
    ['null entry', [null]],
  ]
  for (const [label, rows] of cases) await t.test(label, async () => {
    const f = fixture()
    f.state.digestOverride = rows
    await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID/)
  })
})

test('1000 public tables are accepted without source-row caps; 1001 fails before scanning', async () => {
  const f = fixture(Array.from({ length: 1000 }, (_, index) => `source_${String(index).padStart(4, '0')}`))
  assert.match(await f.read(), /^[a-f0-9]{64}$/)
  assert.equal(f.queries.length, 201)
  assert.equal(f.queries.slice(1).reduce((total, query) => total + (query.sql.match(/FROM public\."source_/g) ?? []).length, 0), 1000)
  f.state.catalog.push({ name: 'source_1000', oid: '1010', shape: '{}' })
  const before = f.queries.length
  await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_CATALOG_INVALID/)
  assert.equal(f.queries.length, before + 1)
})

test('native SQL failure never falls back to legacy or manufactures a partial epoch', async () => {
  const f = fixture()
  let calls = 0
  const tx = { $queryRaw: async (query: Prisma.Sql) => {
    assert.equal(classify([query]), 'read_only')
    if (++calls === 1) return f.state.catalog
    throw new Error('SYNTHETIC_NATIVE_ARRAY_OR_TIMEOUT_LIMIT')
  } }
  await assert.rejects(f.api.readConciliarPreparationSourceEpochTx(tx, true), /SYNTHETIC_NATIVE_ARRAY_OR_TIMEOUT_LIMIT/)
  assert.equal(calls, 2)
})

test('DO_NOT_IMPLEMENT physical-only epoch: ENUM label rename changes JSON with identical tuple/storage/schema markers', async () => {
  // PostgreSQL stores an ENUM value as the OID of its pg_enum row. Supported
  // ALTER TYPE status RENAME VALUE 'pending' TO 'reviewed' changes enumlabel,
  // not any source heap tuple. pg_enum is outside the public source catalog.
  // https://www.postgresql.org/docs/current/catalog-pg-enum.html
  // https://www.postgresql.org/docs/current/sql-altertype.html
  // This is a synthetic reduction proof, not a native DB execution claim.
  const f = fixture()
  f.state.catalog[0].shape = '{1:status:12345:-1:true}'
  const row = f.state.sources.get('documentos_conciliables')![0]
  row.contents = { status: 'pending' }
  const physical = { tableoid: '10', ctid: '(0,1)', xmin: row.xmin, storageOid: '100' }
  const physicalOnlyEpoch = () => preparationHash({ tables: [{ ...f.state.catalog[0],
    storageOid: physical.storageOid, count: '1', digest: preparationHash([
      physical.tableoid, physical.ctid, physical.xmin,
    ]) }], controlledDrive: null, driveAlias: null })
  const fullBefore = await f.read(), markersBefore = physicalOnlyEpoch()
  // This is schema/type-label rendering, NOT ordinary content/date DML and
  // NOT an in-place source write, tuple ABA, XID wrap or a future-change claim.
  row.contents = { status: 'reviewed' }
  assert.equal(row.xmin, physical.xmin)
  assert.equal(physicalOnlyEpoch(), markersBefore, 'proposed physical detector misses ENUM label rename')
  assert.notEqual(await f.read(), fullBefore, 'retained full-content detector still sees rendered label change')
  assert.match(f.queries[1].sql, /row_to_json\(s\)::text/)
})

const pagedNames = (count: number) => Array.from({ length: count }, (_, index) => `source_${String(index).padStart(4, '0')}`)

test('manual pages cover 0, 50, 51, 101 and 1000 sources once and preserve the old whole-catalog epoch/order', async t => {
  for (const count of [0, 50, 51, 101, 1000]) await t.test(String(count), async () => {
    const names = pagedNames(count)
    const f = fixture([...names].reverse())
    f.state.reverseDigests = true
    if (count) f.state.sources.set(names[count - 1], [])
    if (count > 1) f.state.sources.get(names[0])!.push({ ...f.state.sources.get(names[0])![0] })
    const expected = preparationHash({ tables: [...f.state.catalog].sort((a, b) => byteOrder(a.name, b.name)).map(table => ({
      ...table, count: String((f.state.sources.get(table.name) ?? []).length),
      digest: modeledDigest(f.state.sources.get(table.name) ?? []),
    })), controlledDrive: null, driveAlias: null })
    assert.equal(await f.read(), expected, 'unchanged old manual hash input, including duplicates and empty source')
    assert.equal(f.queries.filter(query => query.sql.includes('FROM pg_class')).length, 1)
    const pages = f.queries.slice(1)
    assert.equal(pages.length, Math.ceil(count / 5))
    assert.deepEqual(pages.flatMap(query => query.values), names, 'original catalog order and exact once-only coverage')
    for (const [index, query] of pages.entries()) {
      const size = Math.min(5, count - index * 5)
      assert.equal(query.values.length, size)
      assert.equal((query.sql.match(/FROM public\."source_/g) ?? []).length, size)
      assert.equal((query.sql.match(/UNION ALL/g) ?? []).length, size - 1)
      assert.equal((query.sql.match(/AS MATERIALIZED \(/g) ?? []).length, size * 3)
      assert.equal((query.sql.match(/hashtextextended\(/g) ?? []).length, size * 8)
      assert.equal((query.sql.match(/\bLIMIT\b/g) ?? []).length, 1)
      assert.match(query.sql, /ORDER BY name COLLATE "C" LIMIT 1001\s*$/)
      assert.doesNotMatch(query.sql, /\bDISTINCT\b|\bWHERE\b|\bOFFSET\b|\bTABLESAMPLE\b/)
      for (const args of [[query], [query.strings, ...query.values], [query.text, ...query.values]]) {
        assert.equal(classify(args), 'read_only', 'whole shipped classifier remains inert for every page/shape')
      }
    }
  })
})

test('all pages run sequentially on the same caller transaction without opening a transaction', async () => {
  const f = fixture(pagedNames(101))
  let active = false, calls = 0
  const tx = {
    $transaction() { throw new Error('MUST_NOT_OPEN_TRANSACTION') },
    async $queryRaw(query: Prisma.Sql) {
      assert.equal(this, tx)
      assert.equal(active, false, 'no concurrent page dispatch')
      active = true
      calls += 1
      try {
        await new Promise(resolve => setTimeout(resolve, 1))
        return await f.tx.$queryRaw(query)
      } finally { active = false }
    },
  }
  assert.equal(await f.api.readConciliarPreparationSourceEpochTx(tx, true), preparationHash({
    tables: f.state.catalog.map(table => ({ ...table, count: '1', digest: modeledDigest(f.state.sources.get(table.name)!) })),
    controlledDrive: null, driveAlias: null,
  }))
  assert.equal(calls, 22)
})

test('malformed middle/late pages fail closed immediately with no later queries or partial epoch', async t => {
  for (const page of [16, 31]) await t.test(`page ${page}`, async () => {
    const f = fixture(pagedNames(151))
    const names = pagedNames(151).slice((page - 1) * 5, page * 5)
    f.state.digestPageOverrides.set(page, names.map((name, index) => ({ name, count: '1', digest: index ? '1:2:3:4' : 'malformed' })))
    await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID/)
    assert.equal(f.queries.length, 1 + page)
  })
})

test('native first/middle/last page exceptions propagate without fallback, partial epoch or later SQL', async t => {
  for (const page of [1, 16, 31]) await t.test(`page ${page}`, async () => {
    const f = fixture(pagedNames(151)), failure = new Error(`SYNTHETIC_PAGE_${page}_TIMEOUT`)
    f.state.digestPageFailures.set(page, failure)
    await assert.rejects(f.read(), error => error === failure)
    assert.equal(f.queries.length, 1 + page)
    assert.ok(f.queries.every(query => !query.sql.includes('md5(')))
  })
})

test('global missing/extra/duplicate/cross-page swapped names cannot produce an epoch', async t => {
  const names = pagedNames(151)
  const valid = names.slice(5, 10).map(name => ({ name, count: '1', digest: '1:2:3:4' }))
  const cases: Array<[string, unknown[]]> = [
    ['missing name', valid.slice(1)],
    ['extra name', [...valid, { ...valid[0], name: 'unexpected_source' }]],
    ['extra replaces expected name', [{ ...valid[0], name: 'unexpected_source' }, ...valid.slice(1)]],
    ['duplicate within page', [valid[1], ...valid.slice(1)]],
    ['duplicate across pages', [{ ...valid[0], name: names[0] }, ...valid.slice(1)]],
    ['future-page name replaces missing name', [{ ...valid[0], name: names[10] }, ...valid.slice(1)]],
    ['non-string name', [{ ...valid[0], name: 50 }, ...valid.slice(1)]],
    ['non-string digest', [{ ...valid[0], digest: null }, ...valid.slice(1)]],
  ]
  for (const [label, rows] of cases) await t.test(label, async () => {
    const f = fixture(names)
    f.state.digestPageOverrides.set(2, rows)
    await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID/)
    assert.equal(f.queries.length, 3, 'stop at invalid middle page')
  })
  await t.test('globally complete names swapped between pages are rejected, not silently accepted', async () => {
    const f = fixture(names)
    const first = names.slice(0, 5).map(name => ({ name, count: '1', digest: '1:2:3:4' }))
    f.state.digestPageOverrides.set(1, [{ ...first[0], name: names[5] }, ...first.slice(1)])
    f.state.digestPageOverrides.set(2, [{ ...valid[0], name: names[0] }, ...valid.slice(1)])
    await assert.rejects(f.read(), /CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID/)
    assert.equal(f.queries.length, 2)
  })
})

test('repeated full multi-page epochs preserve catalog order and detect the final page source change', async () => {
  const names = pagedNames(101), f = fixture(names)
  const first = await f.read()
  f.state.catalog.reverse()
  f.state.reverseDigests = true
  assert.equal(await f.read(), first)
  assert.equal(f.queries.length, 44)
  assert.deepEqual(f.queries.slice(23).flatMap(query => query.values), names)
  const last = f.state.sources.get(names[100])![0]
  last.contents = { id: 'synthetic-document', amount: 97 }
  last.xmin = '11'
  const changed = await f.read()
  assert.notEqual(changed, first)
  assert.equal(changed, preparationHash({ tables: [...f.state.catalog].sort((a, b) => byteOrder(a.name, b.name)).map(table => ({
    ...table, count: String(f.state.sources.get(table.name)!.length), digest: modeledDigest(f.state.sources.get(table.name)!),
  })), controlledDrive: null, driveAlias: null }))
  assert.equal(f.queries.length, 66)
})

const diagnosticKeys = ['pageIndex', 'pageCount', 'pageTableCount', 'pageElapsedMs', 'previousPageElapsedMs']
function assertFailureDiagnostics(api: EpochApi, error: unknown, expected: ConciliarPreparationEpochFailureDiagnostics) {
  const diagnostics = api.readConciliarPreparationEpochFailureDiagnostics(error)
  assert.ok(diagnostics)
  assert.deepEqual({ ...diagnostics }, expected)
  assert.deepEqual(Reflect.ownKeys(diagnostics), diagnosticKeys, 'closed scalar fields only')
  assert.equal(Object.isFrozen(diagnostics), true)
  assert.equal(api.readConciliarPreparationEpochFailureDiagnostics(error), diagnostics, 'stable side-channel object')
  for (const key of ['pageIndex', 'pageCount', 'pageTableCount', 'pageElapsedMs'] as const) {
    assert.equal(Number.isInteger(diagnostics[key]), true, key)
    assert.ok(diagnostics[key] >= (key === 'pageElapsedMs' ? 0 : 1), key)
  }
  assert.ok(diagnostics.pageTableCount <= 5)
  if (diagnostics.previousPageElapsedMs !== null) {
    assert.equal(Number.isInteger(diagnostics.previousPageElapsedMs), true)
    assert.ok(diagnostics.previousPageElapsedMs >= 0)
  }
  assert.equal(Reflect.set(diagnostics, 'pageIndex', 999), false)
  assert.equal(Reflect.defineProperty(diagnostics, 'sql', { value: 'MUST_NOT_ADD_DATA' }), false)
  return diagnostics
}
function pageClock(elapsedMs: readonly number[]) {
  let calls = 0
  return () => {
    const call = calls++, page = Math.floor(call / 2)
    assert.ok(page < elapsedMs.length, 'only dispatched pages are timed')
    return page * 1000 + (call % 2 ? elapsedMs[page] + 0.75 : 0)
  }
}

test('manual page-size constant is explicitly five without changing full-content SQL or legacy', () => {
  assert.match(source, /const MANUAL_PREPARATION_EPOCH_PAGE_SIZE = 5\b/)
  assert.match(source, /new WeakMap<object, ConciliarPreparationEpochFailureDiagnostics>/)
  assert.doesNotMatch(source, /SET LOCAL|jit\s*=|\bSUM\s*\(|relfilenode|TABLESAMPLE|\$transaction\s*\(/)
})

test('frozen original SQL errors retain identity and receive exact first/intermediate/last-page diagnostics', async t => {
  const elapsed = [7, 19, 3]
  for (const page of [1, 2, 3]) await t.test(`page ${page}`, async () => {
    const f = fixture(pagedNames(11), pageClock(elapsed))
    const failure = Object.freeze(new Error(`SYNTHETIC_FROZEN_PAGE_${page}`))
    const before = Object.getOwnPropertyDescriptors(failure)
    assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(failure), null)
    f.state.digestPageFailures.set(page, failure)
    await assert.rejects(f.read(), error => error === failure)
    assertFailureDiagnostics(f.api, failure, {
      pageIndex: page, pageCount: 3, pageTableCount: page === 3 ? 1 : 5,
      pageElapsedMs: elapsed[page - 1], previousPageElapsedMs: page === 1 ? null : elapsed[page - 2],
    })
    assert.deepEqual(Object.getOwnPropertyDescriptors(failure), before, 'original error has no mutation or attached fields')
    assert.equal(f.queries.length, page + 1, 'no fallback, retry or later page')
    assert.ok(f.queries.every(query => !query.sql.includes('md5(')))
  })
})

test('page corruption is diagnosed on each page before any later SQL', async t => {
  const names = pagedNames(11), elapsed = [4, 13, 0]
  for (const page of [1, 2, 3]) {
    const valid = names.slice((page - 1) * 5, page * 5).map(name => ({ name, count: '1', digest: '1:2:3:4' }))
    const cases: Array<[string, unknown[]]> = [
      ['missing row', valid.slice(1)],
      ['extra row', [...valid, { ...valid[0], name: 'unexpected_source' }]],
      ['duplicate row', [...valid.slice(0, -1), valid[0], valid[0]]],
      ['malformed digest', [{ ...valid[0], digest: 'corrupt' }, ...valid.slice(1)]],
      ['foreign page name', [{ ...valid[0], name: names[page === 1 ? 5 : 0] }, ...valid.slice(1)]],
      ['non-array result', { length: valid.length } as unknown as unknown[]],
    ]
    for (const [label, rows] of cases) await t.test(`page ${page}: ${label}`, async () => {
      const f = fixture(names, pageClock(elapsed))
      f.state.digestPageOverrides.set(page, rows)
      let failure: unknown
      await assert.rejects(f.read(), error => {
        failure = error
        assert.ok(error instanceof Error)
        assert.equal(error.message, 'CONCILIAR_PREPARATION_SOURCE_EPOCH_INVALID')
        return true
      })
      assertFailureDiagnostics(f.api, failure, {
        pageIndex: page, pageCount: 3, pageTableCount: valid.length,
        pageElapsedMs: elapsed[page - 1], previousPageElapsedMs: page === 1 ? null : elapsed[page - 2],
      })
      assert.equal(f.queries.length, page + 1)
    })
  }
})

test('page elapsed time includes both await and validation and preserves a frozen validation error', async () => {
  let now = 100
  const f = fixture(pagedNames(11), () => now)
  const failure = Object.freeze(new Error('SYNTHETIC_FROZEN_VALIDATION_FAILURE'))
  const before = Object.getOwnPropertyDescriptors(failure)
  const tx = { async $queryRaw(query: Prisma.Sql) {
    const result = await f.tx.$queryRaw(query)
    if (query.sql.includes('FROM pg_class')) return result
    now = 112.25 // Completion of the awaited SQL page.
    return [{ get name() { now = 129.875; throw failure } }, ...result.slice(1)]
  } }
  await assert.rejects(f.api.readConciliarPreparationSourceEpochTx(tx, true), error => error === failure)
  assertFailureDiagnostics(f.api, failure, {
    pageIndex: 1, pageCount: 3, pageTableCount: 5, pageElapsedMs: 29, previousPageElapsedMs: null,
  })
  assert.deepEqual(Object.getOwnPropertyDescriptors(failure), before)
  assert.equal(f.queries.length, 2)
})

test('previous elapsed belongs to the last complete validated page, not catalog or cumulative time', async () => {
  const f = fixture(pagedNames(16), pageClock([2, 17, 5, 31]))
  const failure = new Error('SYNTHETIC_FINAL_PAGE_FAILURE')
  f.state.digestPageFailures.set(4, failure)
  await assert.rejects(f.read(), error => error === failure)
  assertFailureDiagnostics(f.api, failure, {
    pageIndex: 4, pageCount: 4, pageTableCount: 1, pageElapsedMs: 31, previousPageElapsedMs: 5,
  })
  assert.equal(f.queries.length, 5)
})

test('failure diagnostics contain no source names, SQL, counts, digests, financial values or original error fields', async () => {
  const marker = 'SYNTHETIC_PRIVATE_FAILURE_FINANCIAL_CONTENT'
  const f = fixture(['private_financial_source'], pageClock([6]))
  const failure = Object.freeze(Object.assign(new Error(marker), {
    table: 'private_financial_source', sql: 'SELECT private_financial_source',
    count: '999', digest: '123:456:789:101', financial: { marker, amount: 96 },
    pageIndex: 'ORIGINAL_PROPERTY_MUST_REMAIN',
  }))
  const before = Object.getOwnPropertyDescriptors(failure)
  f.state.digestPageFailures.set(1, failure)
  await assert.rejects(f.read(), error => error === failure)
  const diagnostics = assertFailureDiagnostics(f.api, failure, {
    pageIndex: 1, pageCount: 1, pageTableCount: 1, pageElapsedMs: 6, previousPageElapsedMs: null,
  })
  const serialized = JSON.stringify(diagnostics)
  for (const privateValue of [marker, failure.table, failure.sql, failure.count, failure.digest, failure.pageIndex]) {
    assert.ok(!serialized.includes(privateValue))
  }
  assert.deepEqual(Object.getOwnPropertyDescriptors(failure), before)
  assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(new Error(marker)), null, 'identity, not text, is the key')
})

test('diagnostic recording never reads or mutates a hostile frozen error object', async () => {
  const target = Object.freeze(new Error('SYNTHETIC_HOSTILE_ERROR'))
  const before = Object.getOwnPropertyDescriptors(target)
  let traps = 0
  const hostile = () => { traps += 1; throw new Error('MUST_NOT_INSPECT_OR_MUTATE_ERROR') }
  const failure = new Proxy(target, { get: hostile, set: hostile, defineProperty: hostile, ownKeys: hostile })
  const f = fixture(pagedNames(6), pageClock([0]))
  f.state.digestPageFailures.set(1, failure)
  let rejected = false
  try { await f.read() } catch (error) {
    rejected = true
    assert.equal(error === failure, true)
  }
  assert.equal(rejected, true)
  assertFailureDiagnostics(f.api, failure, {
    pageIndex: 1, pageCount: 2, pageTableCount: 5, pageElapsedMs: 0, previousPageElapsedMs: null,
  })
  assert.equal(traps, 0)
  assert.deepEqual(Object.getOwnPropertyDescriptors(target), before)
  assert.equal(f.queries.length, 2)
})

test('catalog SQL, invalid catalog and 1001-table sentinel failures have no page diagnostics', async t => {
  await t.test('catalog SQL failure', async () => {
    const f = fixture(pagedNames(11), () => { throw new Error('CATALOG_MUST_NOT_START_PAGE_CLOCK') })
    const failure = Object.freeze(new Error('SYNTHETIC_CATALOG_FAILURE'))
    f.state.catalogFailure = failure
    await assert.rejects(f.read(), error => error === failure)
    assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(failure), null)
    assert.equal(f.queries.length, 1)
  })
  for (const kind of ['invalid catalog', '1001-table sentinel']) await t.test(kind, async () => {
    const f = fixture(kind === 'invalid catalog' ? pagedNames(11) : pagedNames(1001),
      () => { throw new Error('CATALOG_MUST_NOT_START_PAGE_CLOCK') })
    if (kind === 'invalid catalog') f.state.catalogOverride = [{ name: 'invalid-name', oid: '10', shape: '{}' }]
    let failure: unknown
    await assert.rejects(f.read(), error => {
      failure = error
      assert.ok(error instanceof Error)
      assert.equal(error.message, 'CONCILIAR_PREPARATION_SOURCE_CATALOG_INVALID')
      return true
    })
    assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(failure), null)
    assert.equal(f.queries.length, 1)
  })
})

test('successful and empty epochs expose no failure diagnostics; unrelated inputs return null', async () => {
  const f = fixture(pagedNames(11))
  const unrelated = Object.freeze(new Error('SYNTHETIC_UNUSED_ERROR'))
  const epoch = await f.read()
  assert.equal(await f.read(), epoch)
  assert.equal(f.queries.length, 8)
  const empty = fixture([], () => { throw new Error('EMPTY_CATALOG_MUST_NOT_START_PAGE_CLOCK') })
  const emptyEpoch = await empty.read()
  assert.equal(empty.queries.length, 1)
  for (const input of [epoch, emptyEpoch, unrelated, null, undefined, {}, () => undefined, 0, true, Symbol('unused')]) {
    assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(input), null)
    assert.equal(empty.api.readConciliarPreparationEpochFailureDiagnostics(input), null)
  }
})

test('non-object SQL throws are rethrown unchanged and cannot acquire diagnostics or trigger later pages', async t => {
  for (const failure of [undefined, null, 'SYNTHETIC_PRIMITIVE_FAILURE', 42, true, Symbol('synthetic')]) {
    await t.test(String(failure), async () => {
      const f = fixture(pagedNames(6), pageClock([1]))
      f.state.digestPageFailures.set(1, failure)
      let rejected = false
      try { await f.read() } catch (error) {
        rejected = true
        assert.equal(error, failure)
      }
      assert.equal(rejected, true)
      assert.equal(f.api.readConciliarPreparationEpochFailureDiagnostics(failure), null)
      assert.equal(f.queries.length, 2)
    })
  }
})
