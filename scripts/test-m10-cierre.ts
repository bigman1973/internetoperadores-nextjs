import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { buildCierre, cents, cierrePaidDataConsistent, sumCents, dueMonthlyClosePeriod, assertExactCierre, type CierreSources, type SavedCierre } from '../lib/m10/cierre'
import { sourceHash } from '../lib/rentabilidad/types'
import { readCierreSources } from '../lib/m10/cierre-sources'
import { authorizeCierreCron, readCierreAction, parseCierreQuery } from '../lib/m10/cierre-http'
import { renderCierrePdf } from '../lib/m10/cierre-pdf'

const period = '2026-11', now = new Date('2026-12-05T03:30:00Z')
const base = (): CierreSources => ({ report: null, evidence: [], collections: [], providers: [], payroll: { loaded: null, documented: null, complete: null }, issues: [] })
const client = (extra: Record<string, any> = {}) => ({ clientCode: '001', clientName: 'Cliente sintético', income: 100, contractedIncome: 100, contractedIncomePending: false, cost: 40, estimatedCost: 0, pending: false, contracts: [{ pendingCost: false, hasCost: true }], ...extra })
function report(extra: Record<string, any> = {}) { return { period, mode: 'real', clients: [client()], notices: [], products: [], businessBlocks: { selected: { month: period, blocks: [{ id: 'IO', label: 'IO', income: 100, cost: 40, knownCost: 40, costCoverageComplete: true }] } }, ...extra } }
function sources(extra: Partial<CierreSources> = {}): CierreSources { return { ...base(), report: report(), ...extra } }
function saved(): SavedCierre {
  const snapshot = buildCierre(period, sources(), now)
  return { id: '11111111-1111-4111-8111-111111111111', period, version: 1, snapshotHash: sourceHash(snapshot), snapshot, createdAt: now.toISOString(), reviewed: null }
}
function fakeTx(available: string[], handle: (sql: string, args: any[]) => any[] = () => []) {
  const queries: string[] = []
  return { queries, tx: { async $queryRawUnsafe(sql: string, ...args: any[]) {
    assert.match(sql.trim(), /^SELECT\b/i)
    assert.match(sql, /\bLIMIT\s+\d+/i)
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|CALL)\b/i)
    assert.doesNotMatch(sql, /SELECT\s+\*/i)
    queries.push(sql)
    if (sql.includes('unnest($1::text[])')) return args[0].map((name: string) => ({ name, present: available.includes(name) }))
    return handle(sql, args)
  } } as any }
}

test('money is exact integer cents; missing and invalid values never become zero', () => {
  assert.equal(cents(null), null); assert.equal(cents(undefined), null); assert.equal(cents(''), null); assert.equal(cents(false), null)
  assert.equal(cents(0), '0'); assert.equal(cents('121.20'), '12120'); assert.equal(cents('-1.01'), '-101')
  assert.equal(cents('1.001'), null); assert.equal(cents(NaN), null); assert.equal(cents(Infinity), null)
  assert.equal(cents('9007199254740993.12'), '900719925474099312')
  assert.equal(sumCents([]), null); assert.equal(sumCents(['100', null]), null); assert.equal(sumCents(['101', '-1']), '100')
})
test('cash presentation requires exact source amount and a payment on or after the invoice issue date', () => {
  assert.equal(cierrePaidDataConsistent('121.20', '121.2', '2026-11-01', '2026-11-02'), true)
  assert.equal(cierrePaidDataConsistent('121.20', '121.20', '2026-11-01', '2026-11-01'), true)
  for (const args of [
    ['121.20', '121.19', '2026-11-01', '2026-11-02'],
    ['121.20', null, '2026-11-01', '2026-11-02'],
    ['121.20', '121.20', '2026-11-01', '2026-10-31'],
    ['121.20', '121.20', '2026-11-31', '2026-12-01'],
    ['121.20', '121.20', '2026-11-01', null],
  ]) assert.equal(cierrePaidDataConsistent(...args as [unknown, unknown, unknown, unknown]), false)
})
test('absent source is provisional and unknown, never an invented 0/100%/definitive close', () => {
  const s = buildCierre(period, base(), now)
  assert.equal(s.state, 'BORRADOR'); assert.equal(s.clients.length, 0); assert.equal(s.blocks.length, 0)
  assert.equal(s.collectionSummary.confirmed, null); assert.equal(s.collectionSummary.pending, null)
  assert.equal(s.payroll.loaded, null); assert.notEqual(s.trafficLight, 'VERDE'); assert.equal(s.preparedMail.enabled, false)
  assert(s.issues.some(i => i.code === 'RENTABILIDAD_AUSENTE'))
})
test('valid native period preserves contracted, complete costs and margin (not all null)', () => {
  const s = buildCierre(period, sources(), now)
  assert.equal(s.clients[0].contractedBase, '10000'); assert.equal(s.clients[0].differenceBase, '0')
  assert.equal(s.clients[0].costBase, '4000'); assert.equal(s.clients[0].marginBase, '6000'); assert.equal(s.clients[0].marginPct, 60)
  assert.equal(s.blocks[0].costBase, '4000'); assert.equal(s.blocks[0].marginPct, 60)
})
test('unknown costs cannot produce 100% margin or a zero known cost', () => {
  const s = buildCierre(period, sources({ report: report({ clients: [client({ cost: 0, pending: true, contracts: [{ pendingCost: true, hasCost: false }] })] }) }), now)
  assert.equal(s.clients[0].knownCostBase, null); assert.equal(s.clients[0].costBase, null); assert.equal(s.clients[0].marginBase, null); assert.equal(s.clients[0].marginPct, null)
})
test('estimated or incomplete cost retains known subtotal but not a definitive margin', () => {
  const s = buildCierre(period, sources({ report: report({ clients: [client({ estimatedCost: 12.5 })] }) }), now)
  assert.equal(s.clients[0].knownCostBase, '4000'); assert.equal(s.clients[0].costBase, null); assert.equal(s.clients[0].marginPct, null)
})
test('confirmed/pending cash totals including taxes are never compared to base or margin', () => {
  const s = buildCierre(period, sources({ collections: [{ invoiceId: 'fe1', clientCode: '001', label: 'Cliente', totalIncludingTax: '12100', status: 'CONFIRMADO', paymentDate: '2026-12-01' }] }), now)
  assert.equal(s.collectionSummary.confirmed, '12100'); assert.equal(s.clients[0].billedBase, '10000'); assert.equal(s.clients[0].differenceBase, '0'); assert.equal(s.clients[0].marginBase, '6000')
})
test('period mismatch rejects a current-month contract/cost substitution', () => {
  assert.throws(() => buildCierre(period, sources({ report: report({ period: '2026-12' }) }), now), /PERIOD_MISMATCH/)
  const s = buildCierre(period, sources({ report: report({ clients: [client({ contractedIncomePending: true })] }) }), now)
  assert.equal(s.clients[0].contractedBase, null); assert.equal(s.clients[0].differenceBase, null)
})
test('shared native block costs are copied once, never added to client totals', () => {
  const s = buildCierre(period, sources({ report: report({ clients: [client({ cost: 25 }), client({ clientCode: '002', cost: 15 })] }) }), now)
  assert.equal(s.blocks[0].knownCostBase, '4000'); assert.equal(s.clients[0].knownCostBase, '2500'); assert.equal(s.clients[1].knownCostBase, '1500')
  assert.equal((s as any).globalCost, undefined)
})
test('products are not invented as business blocks when block source is absent', () => {
  const s = buildCierre(period, sources({ report: report({ businessBlocks: null, products: [{ product: 'AIRE', income: 100, cost: 50 }] }) }), now)
  assert.deepEqual(s.blocks, []); assert(s.issues.some(i => i.code === 'BLOQUES_NO_DISPONIBLES'))
})
test('missing/duplicate client identity does not attribute or double count ambiguous money', () => {
  const s = buildCierre(period, sources({ report: report({ clients: [client(), client(), client({ clientCode: null })] }) }), now)
  assert(s.clients.every(c => c.billedBase === null)); assert.equal(s.trafficLight, 'ROJO')
})
test('differences and negative supported margins are red incidents', () => {
  const s = buildCierre(period, sources({ report: report({ clients: [client({ income: 90, cost: 110 })] }) }), now)
  assert.equal(s.clients[0].differenceBase, '-1000'); assert.equal(s.clients[0].marginBase, '-2000'); assert.equal(s.trafficLight, 'ROJO')
})
test('source fingerprint excludes generation clock but snapshot hash includes it', () => {
  const a = buildCierre(period, sources(), now), b = buildCierre(period, sources(), new Date('2026-12-05T10:00:00Z'))
  assert.equal(a.sourceFingerprint, b.sourceFingerprint); assert.notEqual(sourceHash(a), sourceHash(b))
  const changed = buildCierre(period, sources({ report: report({ clients: [client({ cost: 41 })] }) }), now)
  assert.notEqual(a.sourceFingerprint, changed.sourceFingerprint)
})
test('snapshot review is exact id + version + period + hash and rejects stale content', () => {
  const current = saved(), expected = { id: current.id, period, version: 1, snapshotHash: current.snapshotHash }
  assert.doesNotThrow(() => assertExactCierre(current, expected))
  for (const mutation of [{ version: 2 }, { period: '2026-10' }, { snapshotHash: 'a'.repeat(64) }, { id: '22222222-2222-4222-8222-222222222222' }]) assert.throws(() => assertExactCierre(current, { ...expected, ...mutation }))
  assert.throws(() => assertExactCierre(null, expected))
})
test('Madrid day5 works across year rollover, DST and UTC date boundaries; no month can be supplied', () => {
  assert.equal(dueMonthlyClosePeriod(new Date('2027-01-04T23:00:00Z')), '2026-12')
  assert.equal(dueMonthlyClosePeriod(new Date('2026-12-05T03:30:00Z')), '2026-11')
  assert.equal(dueMonthlyClosePeriod(new Date('2026-07-04T22:00:00Z')), '2026-06')
  assert.equal(dueMonthlyClosePeriod(new Date('2026-07-05T21:59:59Z')), '2026-06')
  assert.equal(dueMonthlyClosePeriod(new Date('2026-07-05T22:00:00Z')), null)
  assert.equal(dueMonthlyClosePeriod(new Date('2026-12-04T10:00:00Z')), null)
  assert.throws(() => dueMonthlyClosePeriod(new Date('invalid')))
})
test('native reader remains SELECT-only with bounded sources, no fallback zero', async () => {
  const fake = fakeTx([]), s = await readCierreSources(fake.tx, period)
  assert.equal(s.report, null); assert.equal(s.payroll.loaded, null); assert.deepEqual(s.providers, [])
  assert(fake.queries.every(sql => /^SELECT/.test(sql)))
})
test('native payroll only reads IO aggregate counts, exact period, no names/salaries', async () => {
  const fake = fakeTx(['nominas','puestos_organizativos','nomina_documentos'], sql => sql.includes('FROM nominas n') ? [{ loaded: 4, documented: 3, unscoped: 0 }] : [])
  const s = await readCierreSources(fake.tx, period)
  assert.deepEqual(s.payroll, { loaded: 4, documented: 3, complete: null })
  const sql = fake.queries.find(q => q.includes('FROM nominas n'))!
  assert.match(sql, /empresa_grupo\)\)='INTERNET OPERADORES'/); assert.match(sql, /n\.anio=\$1 AND n\.mes=\$2/); assert.match(sql, /puestos_organizativos/)
  assert.doesNotMatch(sql, /SELECT\s+.*(salario|devengado|neto_percibir|coste_total_empresa|e\.nombre)/i)
})
test('replacement received invoice is retained and original/duplicate copy cannot create another cost', async () => {
  const fake = fakeTx(['rentabilidad_invoice_requirements','rentabilidad_invoice_periods','rentabilidad_invoice_receipts','facturas_recibidas'], sql => {
    if (sql.includes('FROM (SELECT DISTINCT ON(provider_key)')) return [{ key: 'AIRE', months: [11], version: 1 }, { key: 'DACAST', months: [11], version: 1 }]
    if (sql.includes('FROM rentabilidad_invoice_periods p')) {
      assert.doesNotMatch(sql, /p\.replacement_invoice_id IS NULL/)
      assert.match(sql, /newer\.replacement_invoice_id=p\.invoice_id/)
      return [{ key: 'AIRE', id: 'replacement', cents: '4000', version: 2, verified: true, currency: 'EUR', state: 'VALIDADA', quality: 'VALIDA', conflict: false, duplicate: false, copy: null, nature: 'FACTURA_RECIBIDA', receipt_state: 'COMPLETE' }, { key: 'AIRE', id: 'copy', cents: '4000', version: 3, verified: true, currency: 'EUR', state: 'VALIDADA', quality: 'VALIDA', conflict: false, duplicate: false, copy: 'replacement', nature: 'FACTURA_RECIBIDA', receipt_state: 'COMPLETE' }]
    }
    return []
  })
  const s = await readCierreSources(fake.tx, period)
  assert.deepEqual(s.providers.find(p => p.key === 'AIRE'), { key: 'AIRE', status: 'RECIBIDA', documents: 1, netBase: '4000' })
  assert.equal(s.providers.find(p => p.key === 'DACAST')?.status, 'FALTANTE')
})
test('native snapshot checksum and period are verified; altered payload is rejected', async () => {
  const payload = report(), { generatedAt: _a, runs: _b, snapshots: _c, ...semantic } = payload
  const head = { id: '11111111-1111-4111-8111-111111111111', version: 1, hash: sourceHash({ month: period, kind: 'PROYECCION', semantic }), payload, observed: now }
  const fake = fakeTx(['rentabilidad_snapshots'], sql => sql.includes('FROM rentabilidad_snapshots') ? [head] : [])
  const s = await readCierreSources(fake.tx, period)
  assert.equal(s.report.period, period); assert.equal(s.evidence[0].version, 1)
  head.payload.clients[0].income = 999
  await assert.rejects(readCierreSources(fake.tx, period), /NATIVE_SNAPSHOT_INVALID/)
})
test('strict root POST validates action, body size, JSON and same-origin', async () => {
  const req = (body: any, headers: Record<string, string> = {}) => new Request('https://stage.example/api/admin/finanzas/cierre-mes', { method: 'POST', headers: { origin: 'https://stage.example', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  assert.equal((await readCierreAction(req({ action: 'generar', period }))).action, 'generar')
  await assert.rejects(readCierreAction(req({ action: 'generar', period, mailEnabled: true })), { code: 'M10_BODY_INVALID' })
  await assert.rejects(readCierreAction(req({ action: 'generar', period }, { origin: 'https://evil.example' })), /M10_ORIGIN_REQUIRED/)
  await assert.rejects(readCierreAction(req({ action: 'generar', period }, { 'content-type': 'text/plain' })), /M10_JSON_REQUIRED/)
  await assert.rejects(readCierreAction(req({ action: 'generar', period, ignored: 'x'.repeat(4100) })), /M10_BODY_TOO_LARGE/)
  await assert.rejects(readCierreAction(req({ action: 'revisar', period, version: 1 })), { code: 'M10_BODY_INVALID' })
})
test('GET query cannot smuggle a period, action or mutable mail flag', () => {
  assert.deepEqual(parseCierreQuery(new URL(`https://stage.example/?period=${period}&version=2&offset=25`)), { period, version: 2, offset: 25 })
  for (const tail of ['&action=generar','&period=2026-10','&version=-1','&mailEnabled=1']) assert.throws(() => parseCierreQuery(new URL(`https://stage.example/?period=${period}${tail}`)))
})
test('cron uses existing secrets and cannot receive external month or an empty configured secret', () => {
  const req = (auth: string, query = '') => new Request(`https://stage.example/api/cron/cierre-mes${query}`, { headers: { authorization: auth } })
  assert.doesNotThrow(() => authorizeCierreCron(req('Bearer synthetic'), { RENTABILIDAD_STAGING_CRON_SECRET: 'synthetic' }))
  assert.doesNotThrow(() => authorizeCierreCron(req('Bearer other'), { CRON_SECRET: 'other' }))
  assert.throws(() => authorizeCierreCron(req('Bearer synthetic'), {}), /UNAUTHORIZED/)
  assert.throws(() => authorizeCierreCron(req('Bearer wrong'), { CRON_SECRET: 'synthetic' }), /UNAUTHORIZED/)
  assert.throws(() => authorizeCierreCron(req('Bearer synthetic', '?period=2026-10'), { CRON_SECRET: 'synthetic' }), /NO_PERIOD_ARGUMENT/)
})
test('PDF paginates all content and caveats without truncating the final invoice', async () => {
  const close = saved()
  close.snapshot.collections = Array.from({ length: 220 }, (_, i) => ({ invoiceId: `FULL-CONTENT-${i}`, label: `Cliente ${i}`, clientCode: String(i), totalIncludingTax: '12100', status: 'DESCONOCIDO', paymentDate: null }))
  close.snapshot.caveats.push('FINAL-CAVEAT-SENTINEL-no-truncation')
  const bytes = await renderCierrePdf(close), document = await PDFDocument.load(bytes)
  assert(document.getPageCount() > 3)
  const parse = (await import('pdf-parse/lib/pdf-parse.js')).default
  const text = (await parse(Buffer.from(bytes))).text
  assert.match(text, /FULL-CONTENT-219/); assert.match(text, /FINAL-CAVEAT-SENTINEL-no-truncation/)
  assert.match(text, /ENVÍO DESHABILITADO/); assert.doesNotMatch(text, /nombres ni salarios/)
})
test('schema is additive, immutable and keyed exactly; no existing users/ISP/financial writes', () => {
  const sql = readFileSync('prisma/migrations/20261228_071000_area3_m10_cierre_mes_production/migration.sql', 'utf8')
  assert.match(sql, /current_database\(\) <> 'railway' OR current_user <> 'postgres'/)
  assert.match(sql, /current_database\(\)<>'railway' OR current_user<>'postgres'/)
  assert.equal((sql.match(/CREATE TABLE /g) ?? []).length, 2)
  assert.match(sql, /UNIQUE \(period,version\)/); assert.match(sql, /WHERE origin='CRON'/); assert.match(sql, /UNIQUE \(cierre_id,action\)/)
  assert.equal((sql.match(/BEFORE UPDATE OR DELETE/g) ?? []).length, 2); assert.equal((sql.match(/BEFORE TRUNCATE/g) ?? []).length, 2)
  assert.match(sql, /REFERENCES usuarios_admin\(id\)/); assert.match(sql, /NEW\.actor_id<>3/); assert.match(sql, /NEW\.snapshot_version<>latest_version/)
  assert.doesNotMatch(sql, /\b(ALTER|DROP|INSERT INTO|UPDATE usuarios|GRANT)\b/i)
  assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT)\s*;/m)
  const store = readFileSync('lib/m10/cierre-store.ts', 'utf8')
  assert.match(store, /pg_advisory_xact_lock/); assert.match(store, /m10Read\(sourceTx/); assert.match(store, /ReadCommitted/)
  assert.match(store, /current\?\.snapshot\.sourceFingerprint === snapshot\.sourceFingerprint/)
  assert.match(store, /origin === 'CRON' && current/); assert.match(store, /M10_SOURCE_CHANGED/)
  const targets = [...store.matchAll(/INSERT INTO ([a-z0-9_]+)/g)].map(m => m[1])
  assert.deepEqual([...new Set(targets)].sort(), ['m10_cierre_auditoria','m10_cierres_mensuales'])
  assert.doesNotMatch(store, /\.(usuarioAdmin|factura|nomina|contrato).*\.(create|update|delete)|fetch\(/)
})
test('every SSR/API/export route has a gate; GET cron is status-only and all mail is hard off', () => {
  for (const path of ['app/admin/finanzas/cierre-mes/page.tsx','app/api/admin/finanzas/cierre-mes/route.ts','app/api/admin/finanzas/cierre-mes/pdf/route.ts']) assert.match(readFileSync(path,'utf8'), /requireM10Access\('cierre'/)
  const cron = readFileSync('app/api/cron/cierre-mes/route.ts','utf8'), get = cron.slice(cron.indexOf('export async function GET'), cron.indexOf('export async function POST'))
  assert.match(get, /authorizeCierreCron/); assert.match(get, /getDueMonthlyCloseStatus/); assert.doesNotMatch(get, /runDueMonthlyClose|generateMonthlyClose/)
  const all = ['lib/m10/cierre-store.ts','lib/m10/cierre-sources.ts','lib/m10/cierre.ts'].map(p => readFileSync(p,'utf8')).join('\n')
  assert.doesNotMatch(all, /sendMail|sendEmail|nodemailer|graph.*send|\.send\(|fetch\(/i)
})
