import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { sourceHash } from '../lib/rentabilidad/types'
import { sealDetailReport } from '../lib/rentabilidad/detail-cache'
import { readCierreSources } from '../lib/m10/cierre-sources'
import { M10_SECTIONS } from '../lib/m10/registry'
import { area4RegisteredSurface, area4RegistrySurfaceMatches } from '../lib/area4/section-registry'
import { getSidebarNavigation, isSidebarNavigationGroup, type SidebarNavigationEntry, type SidebarNavigationItem } from '../components/admin/sidebar-navigation'

// Synthetic fixtures only. No database, real session, ACL, HTTP or financial write.
const period = '2026-11', observed = '2026-12-05T07:00:00.000Z'
test('M10 migration complies with the existing Area3 name/additive gate; old name and destructive SQL remain rejected', async () => {
  const { migrationNameValid, additiveSqlCheck } = await import('./areas/check-migrations.mjs')
  const name = '20261228_071000_area3_m10_cierre_mes_production'
  const sql = readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8')
  assert.equal(migrationNameValid(name), true)
  assert.equal(migrationNameValid('20261228071000_m10_cierre_mes_production'), false)
  assert.equal(additiveSqlCheck(sql, name), true)
  assert.equal(additiveSqlCheck(sql + '\nDROP TABLE m10_cierres_mensuales;', name), false)
  assert.equal(additiveSqlCheck(sql + '\nTRUNCATE TABLE m10_cierre_auditoria;', name), false)
  assert.equal((sql.match(/CREATE TABLE /g) ?? []).length, 2)
  assert.equal((sql.match(/CREATE TRIGGER /g) ?? []).length, 6)
})
function cacheFixture(environment: 'STAGING' | 'PRODUCTION') {
  const payload = { period, mode: 'real', clients: [], alerts: [], businessBlocks: null }
  const head = { id: '11111111-1111-4111-8111-111111111111', version: 1, hash: sourceHash({ month: period, kind: 'PROYECCION', semantic: payload }), payload, observed }
  const row = sealDetailReport(payload, { environment, mode: 'real', period, head: { revision: '1', id: head.id, version: 1, hash: head.hash }, sourcePin: 'a'.repeat(64), preparedAt: observed })
  return { head, stored: { payload: row, hash: row.reportHash, pin: row.sourcePin, observed } }
}
function nativeTx(environment: 'STAGING' | 'PRODUCTION', cached: 'STAGING' | 'PRODUCTION' | null) {
  const fixture = cacheFixture(cached ?? environment), queries: string[] = []
  return { queries, tx: { async $queryRawUnsafe(sql: string, ...args: unknown[]) {
    assert.match(sql.trim(), /^SELECT\b/i); assert.match(sql, /\bLIMIT\s+\d+/i)
    assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|TRUNCATE|CALL)\b/i)
    queries.push(sql)
    if (sql.includes('unnest($1::text[])')) return (args[0] as string[]).map(name => ({ name, present: ['rentabilidad_snapshots','rentabilidad_public_detail_reports','rentabilidad_get_revisions'].includes(name) }))
    if (sql.includes('FROM rentabilidad_snapshots')) return [fixture.head]
    if (sql.includes('FROM rentabilidad_public_detail_reports')) {
      assert.match(sql, /d\.environment=\$6/); assert.equal(args[5], environment)
      assert.doesNotMatch(sql, /d\.environment='STAGING'/)
      return cached ? [fixture.stored] : []
    }
    return []
  } } as any }
}
for (const environment of ['STAGING', 'PRODUCTION'] as const) test(`source ${environment}: cache is scoped and sealed to the same native snapshot`, async () => {
  const probe = nativeTx(environment, environment), actual = await readCierreSources(probe.tx, period, environment)
  assert.equal(actual.report.period, period)
  assert(actual.evidence.some(item => item.source === 'rentabilidad_public_detail_reports'))
  assert(actual.issues.some(item => item.code === 'CACHE_FRESCURA_PROVISIONAL'))
})
test('Production rejects even a valid sealed Stage cache; no cross-environment fallback', async () => {
  const probe = nativeTx('PRODUCTION', 'STAGING')
  await assert.rejects(readCierreSources(probe.tx, period, 'PRODUCTION'), /M10_NATIVE_CACHE_INVALID/)
})
test('Production without matching cache retains native snapshot with explicit freshness caveat', async () => {
  const probe = nativeTx('PRODUCTION', null), actual = await readCierreSources(probe.tx, period, 'PRODUCTION')
  assert.equal(actual.report.period, period)
  assert(actual.issues.some(item => item.code === 'SOLO_SNAPSHOT_NATIVO'))
  assert(!actual.evidence.some(item => item.source === 'rentabilidad_public_detail_reports'))
})
function leaves(tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] {
  const nested = (item: SidebarNavigationItem): SidebarNavigationItem[] => [...(item.containerOnly ? [] : [item]), ...(item.subitems || []).flatMap(nested)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(nested) : nested(entry))
}
test('exactly five NEW M10 surfaces registered once, visible Stage/Production, never baseline grants', () => {
  const expected = ['/admin/finanzas/cierre-mes','/api/admin/finanzas/cierre-mes','/api/admin/finanzas/cierre-mes/pdf','/api/admin/tarifas/catalogo','/api/admin/tarifas/catalogo/excel']
  const matches = area4RegistrySurfaceMatches().filter(match => expected.includes(match.surface.path))
  assert.equal(matches.length, 5); assert.equal(new Set(matches.map(match => match.id)).size, 5)
  assert.deepEqual(matches.map(match => match.surface.path).sort(), expected.sort())
  assert(matches.every(match => !match.baseline && match.surface.baselineDescriptor === undefined))
  assert(M10_SECTIONS.every(section => section.baselineIdentity === undefined && section.surfaces.every(surface => surface.availability?.stagingOnly !== true)))
  for (const environment of ['staging', 'production']) for (const presentation of ['historico', 'agrupado'] as const) assert.equal(leaves(getSidebarNavigation(environment, true, presentation)).filter(item => item.href === '/admin/finanzas/cierre-mes').length, 1)
  assert.deepEqual(area4RegisteredSurface('/api/admin/finanzas/cierre-mes', 'api')?.surface.request?.requiredActions?.POST, ['V','E','C'])
  assert.deepEqual(area4RegisteredSurface('/api/admin/tarifas/catalogo/excel', 'api')?.surface.actions, ['V','X'])
})
test('normal aggregator merge keeps M10 and M13 once, all branch inhibitions OFF and existing cron schedules unchanged', () => {
  const registry = readFileSync('lib/area4/section-registry.ts', 'utf8')
  for (const name of ['M10_SECTIONS', 'M13_SECTIONS', 'M15_SECTIONS']) {
    assert.equal((registry.match(new RegExp(`import \\{ ${name} \\}`, 'g')) ?? []).length, 1)
    assert.equal((registry.match(new RegExp(`\\.\\.\\.${name},`, 'g')) ?? []).length, 1)
  }
  const m13 = area4RegistrySurfaceMatches().filter(match => match.section.key === 'm13-grupos')
  assert.deepEqual(m13.map(match => match.surface.path).sort(), ['/admin/finanzas/grupos', '/api/admin/finanzas/grupos'])
  assert(m13.every(match => !match.baseline && match.surface.baselineDescriptor === undefined))
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.deepEqual(config.git.deploymentEnabled, {
    'feat/m9-production-functional-20261228': false,
    'perf/m2-dashboard-timeout-production-20261228': false,
    'rel/m11-production-selective-20261228': false,
    'feat/m10-production-funcional-20261228': false,
    'rel/m8-production-pendientes-20261228': false,
    'rel/m15-production-pendientes-20261228-0710': false,
  })
  assert.deepEqual(config.crons, [
    { path: '/api/cron/abandoned-carts', schedule: '*/10 * * * *' },
    { path: '/api/cron/recordatorio-wizard', schedule: '0 9,15,21 * * *' },
    { path: '/api/cron/keep-supabase-alive', schedule: '0 8 */3 * *' },
    { path: '/api/cron/finance-sync-worker', schedule: '*/5 * * * *' },
    { path: '/api/cron/finance-sync-daily', schedule: '0 1 * * *' },
    { path: '/api/cron/asistente-informe', schedule: '0 6,7 * * *' },
    { path: '/api/cron/rentabilidad-daily', schedule: '0 3 * * *' },
  ])
})
test('Production uses published common M11; no alternate renderer, hidden errors or scheduler promise', () => {
  const page = readFileSync('app/admin/finanzas/cierre-mes/page.tsx', 'utf8')
  assert.doesNotMatch(page, /catch\s*\{\s*notFound\(\)/)
  assert.match(page, /role="alert"/); assert.match(page, /requireM10Access\('cierre'\)/)
  const ui = readFileSync('components/admin/m10/CierreMesClient.tsx', 'utf8')
  assert.match(ui, /Programador automático detenido/); assert.doesNotMatch(ui, /Finanzas · M10 · Staging/)
  assert.match(ui, /@\/components\/admin\/m11\/PanelReports/)
  const pdf = readFileSync('lib/m10/cierre-pdf.ts', 'utf8')
  assert.match(pdf, /@\/lib\/m11\/report-pdf/)
})
function loadManualRoute(options: { denied?: boolean; boundary?: boolean; production?: boolean } = {}) {
  const calls: string[] = []
  class SyntheticError extends Error { constructor(public code: string, public status: number, message: string) { super(message) } }
  const module = { exports: {} as any }
  const compiled = ts.transpileModule(readFileSync('app/api/admin/finanzas/cierre-mes/route.ts','utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const mock = (id: string): any => {
    if (id === 'next/server') return {}
    if (id === '@/lib/m10/runtime') return {
      requireM10Access: async (area: string, action: string) => { calls.push(`gate:${area}:${action}`); if (options.denied) throw new SyntheticError('DENIED',403,'Denied') },
      isM10ProductionConfigured: () => { calls.push('configuration'); return options.production !== false },
      M10Error: SyntheticError,
      m10Json: (body: unknown) => Response.json(body),
      m10Failure: (error: SyntheticError) => Response.json({ error: error.code }, { status: error.status ?? 503 }),
    }
    if (id === '@/lib/m10/boundary') return { m10ProductionRequestAllowed: () => { calls.push('boundary'); return options.boundary !== false } }
    if (id === '@/lib/m10/cierre-http') return { readCierreAction: async () => { calls.push('body'); return { action: 'generar', period } } }
    if (id === '@/lib/m10/cierre-store') return { generateMonthlyClose: async () => { calls.push('synthetic-generation'); return { fixture: true } } }
    throw Error(`Unexpected dependency ${id}`)
  }
  runInNewContext(compiled, { module, exports: module.exports, require: mock, process: { env: {} }, Response })
  return { route: module.exports, calls }
}
test('manual Production: fresh authority then boundary then body and synthetic generation', async () => {
  const probe = loadManualRoute(), response = await probe.route.POST(new Request('https://www.internetoperadores.com/api/admin/finanzas/cierre-mes',{method:'POST'}))
  assert.equal(response.status,200); assert.deepEqual(probe.calls,['gate:cierre:confirmar','configuration','boundary','body','synthetic-generation'])
})
test('denied authority never reaches boundary, body or synthetic generation', async () => {
  const probe = loadManualRoute({denied:true}), response = await probe.route.POST(new Request('https://www.internetoperadores.com/api/admin/finanzas/cierre-mes',{method:'POST'}))
  assert.equal(response.status,403); assert.deepEqual(probe.calls,['gate:cierre:confirmar'])
})
test('bad Production boundary never reaches body or synthetic generation', async () => {
  const probe = loadManualRoute({boundary:false}), response = await probe.route.POST(new Request('https://www.internetoperadores.com/api/admin/finanzas/cierre-mes',{method:'POST'}))
  assert.equal(response.status,403); assert.deepEqual(probe.calls,['gate:cierre:confirmar','configuration','boundary'])
})
