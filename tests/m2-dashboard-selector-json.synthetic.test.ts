import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

/** Synthetic SQL/reader contract only. Reuse the original closed fixture without
 * running or changing its cases. PostgreSQL execution/performance is separately
 * checked in the local TEMP/ROLLBACK experiment, not claimed by these doubles. */
const root = path.resolve(__dirname, '..')
const fixture = path.join(root, 'scripts/test-rentabilidad-durable-runtime-read.ts')
const source = fs.readFileSync(fixture, 'utf8')
const firstCase = source.indexOf('\ntest(')
assert(firstCase > 0, 'Original closed fixture prefix must exist')
const code = ts.transpileModule(source.slice(0, firstCase), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const moduleFixture = { exports: {} as { harness?: (...args: boolean[]) => any } }
new Function('require', 'module', 'exports', '__filename', '__dirname', code + '\nmodule.exports={harness};')(
  createRequire(fixture), moduleFixture, moduleFixture.exports, fixture, path.dirname(fixture),
)
const harness = moduleFixture.exports.harness!
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const metadataSql = (h: any): string => {
  const statement = h.statements.find((s: any) => s.sql.includes('AS "nativeDetailValid"'))
  assert(statement, 'Real validation SELECT must execute')
  return statement.sql
}
const projection = (sql: string) => sql.slice(0, sql.indexOf('\n        FROM public.rentabilidad_runtime_presentations r'))

function nativeStageProjection(sql: string) {
  const documents: Record<string, string> = { md: 'd.payload', mf: 'f.payload', ms: 'r.summary', mr: 'r.report' }
  return projection(sql).replace(/\b(md|mf|ms|mr)\."([A-Za-z]+)"(?:#>>'\{([^}]+)\}')?/g,
    (_all, alias, key, rest) => rest
      ? `${documents[alias]}#>>'{${key},${rest}}'`
      : `${documents[alias]}->>'${key}'`)
}

test('Stage: same selected DTO, four guarded TEXT/JSONB records, no extra source read', async () => {
  const h = harness(), pkg = await h.seed()
  const result = await h.reader.readDurableRuntimePresentation('2026-11', 'summary')
  assert.deepEqual(copy(result.payload), pkg.payloads.get('2026-11').summary)
  assert.equal(result.publicationStatus.pending, false)
  const sql = metadataSql(h)
  assert.equal((sql.match(/LEFT JOIN LATERAL jsonb_to_record\(/g) || []).length, 4)
  for (const document of ['d.payload', 'f.payload', 'r.summary', 'r.report']) {
    assert(sql.includes(`CASE WHEN jsonb_typeof(${document})='object' THEN ${document} ELSE '{}'::jsonb END`))
  }
  for (const record of ['md', 'mf', 'ms', 'mr']) {
    const definition = sql.match(new RegExp(`AS ${record}\\(([^)]+)\\) ON true`))
    assert(definition)
    for (const field of definition[1].split(',')) assert.match(field, / (text|jsonb)$/)
  }
  assert.equal(h.calls.filter((c: string) => c === 'metadata').length, 1)
  assert.equal(h.calls.filter((c: string) => c === 'dto').length, 1)
  assert.match(sql, /ORDER BY r\.period LIMIT 13$/)
  assert(!h.statements.some((s: any) => s.sql.startsWith('SELECT report::text')))
})

test('Every Stage comparison reverses to the existing native expression, including SQL NULL logic', async () => {
  const stage = harness(), prod = harness(true, true)
  await stage.seed(); await prod.seed()
  await stage.metadata(); await prod.metadata()
  const expected = projection(metadataSql(prod))
    .replace(/r\.publication_id/g, 'r.snapshot_id')
    .replace(/r\.publication_version/g, 'r.snapshot_version')
    .replace(/r\.publication_hash/g, 'r.snapshot_hash')
    .replace(/\$16\b/g, '$13').replace(/\$17\b/g, '$14')
  assert.equal(nativeStageProjection(metadataSql(stage)), expected)
})

test('Production synthetic branch keeps native operators and has no JSON record join', async () => {
  const h = harness(true, true)
  await h.seed(); await h.metadata()
  const sql = metadataSql(h)
  assert.doesNotMatch(sql, /jsonb_to_record|jsonb_typeof|LEFT JOIN LATERAL|\b(?:md|mf|ms|mr)\./)
  assert.match(sql, /d\.payload->>'reportHash'/)
  assert.match(sql, /r\.report#>>'\{snapshot,sourceHash\}'/)
  assert.match(sql, /r\.publication_id=\$13::uuid/)
})

for (const key of ['context', 'events', 'annualInvoice', 'annualCharge'] as const) {
  test(`Fresh ${key} change at same revision stays pending; no cached authority or overlay`, async () => {
    const h = harness(), pkg = await h.seed()
    const first = await h.reader.readDurableRuntimePresentation('2026-11', 'summary')
    assert.equal(first.publicationStatus.pending, false)
    h.state[key] = key === 'context' ? [{ version: 3, source_hash: 'f'.repeat(64) }]
      : key === 'events' ? [{ count: '1', hash: 'f'.repeat(32) }] : [{ hash: 'f'.repeat(32) }]
    h.clear()
    const second = await h.reader.readDurableRuntimePresentation('2026-11', 'summary')
    assert.equal(second.publicationStatus.pending, true)
    assert.equal(second.publicationStatus.servedRevision, second.publicationStatus.currentRevision)
    assert.deepEqual(copy(second.payload), pkg.payloads.get('2026-11').summary)
    assert(h.calls.includes('identity') && h.calls.includes('actor') && h.calls.includes('current-heads'))
    assert.equal(h.calls.filter((c: string) => c === 'metadata').length, 1)
  })
}

test('Revoked live owner cannot reach the metadata selector', async () => {
  const h = harness(); await h.seed(); h.state.actorRows = []
  await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'),
    (error: any) => error.code === 'RENTABILIDAD_SUPERADMIN_REQUIRED' && error.status === 403)
  assert(!h.calls.includes('metadata') && !h.calls.includes('dto'))
})

test('A failed native metadata validation remains a closed error, never a zero or accepted cache hit', async () => {
  const h = harness(), pkg = await h.seed()
  pkg.metadata[0].nativeDetailValid = null
  await assert.rejects(() => h.reader.readDurableRuntimePresentation('2026-11', 'summary'),
    (error: any) => error.code === 'RUNTIME_PRESENTATION_HASH_MISMATCH' && error.status === 409)
  assert(!h.calls.includes('dto'))
})
