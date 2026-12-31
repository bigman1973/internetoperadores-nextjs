import assert from 'node:assert/strict'
import test from 'node:test'
import type { Session } from 'next-auth'
import { readFileSync } from 'node:fs'
import { m2DashboardSummaryEnabled, m2DashboardSummaryEnvironment, canRecalculateM2Dashboard } from '../lib/m2/dashboard-summary-access'

const production = { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }
for (const target of [undefined, 'production']) test(`explicit production main target ${target}`, () => {
  assert.equal(m2DashboardSummaryEnvironment({ ...production, VERCEL_TARGET_ENV: target }), 'PRODUCTION')
  assert.equal(m2DashboardSummaryEnabled({ ...production, VERCEL_TARGET_ENV: target }), true)
})
for (const env of [
  {}, { ...production, VERCEL_ENV: 'development' }, { ...production, VERCEL_ENV: 'preview' },
  { ...production, VERCEL_GIT_COMMIT_REF: 'staging' }, { ...production, VERCEL_GIT_COMMIT_REF: 'feat/m2-dashboard-summary-production-20261228' },
  { ...production, FINANCE_STAGING_SANDBOX: '1' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_ENV: 'production' },
  ...['preview', 'staging', 'custom-production', '', 'development'].map(VERCEL_TARGET_ENV => ({ ...production, VERCEL_TARGET_ENV })),
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'production' },
]) test(`reject mismatched release ${JSON.stringify(env)}`, () => {
  assert.equal(m2DashboardSummaryEnvironment(env), null)
  assert.equal(m2DashboardSummaryEnabled(env), false)
})
for (const branch of ['staging', 'feat/m2-dashboard-summary-staging-20261228']) test(`stage remains isolated ${branch}`, () => {
  assert.equal(m2DashboardSummaryEnvironment({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: branch }), 'STAGING')
})
test('manual preserves live real owner, principal, active role and no acting', () => {
  const before = process.env.AREA4_OWNER_USER_ID
  process.env.AREA4_OWNER_USER_ID = '3'
  try {
    const session = { user: { id: '3', userType: 'admin' }, expires: '2027-01-01' } as Session
    const principal = { id: 3, rol: 'SUPER_ADMIN', activo: true }
    assert.equal(canRecalculateM2Dashboard(session, principal), true)
    for (const p of [null, { ...principal, activo: false }, { ...principal, id: 4 }, { ...principal, rol: 'VISOR' }]) {
      assert.equal(canRecalculateM2Dashboard(session, p), false)
    }
    assert.equal(canRecalculateM2Dashboard(null, principal), false)
    assert.equal(canRecalculateM2Dashboard({ ...session, impersonation: {} } as Session, principal), false)
    assert.equal(canRecalculateM2Dashboard({ ...session, user: { ...session.user, id: '4' } } as Session, principal), false)
    assert.equal(canRecalculateM2Dashboard({ ...session, user: { ...session.user, userType: 'cliente' } } as Session, principal), false)
    process.env.AREA4_OWNER_USER_ID = '4'
    assert.equal(canRecalculateM2Dashboard(session, principal), false)
  } finally {
    if (before === undefined) delete process.env.AREA4_OWNER_USER_ID
    else process.env.AREA4_OWNER_USER_ID = before
  }
})
test('release has no schedules SDK, route or cron change; own Preview only inhibited', () => {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(config.crons.length, 7)
  assert.equal(config.git.deploymentEnabled['feat/m2-dashboard-summary-production-20261228'], false)
  assert.equal(Object.keys(config.git.deploymentEnabled).length, 9)
  assert.equal(pkg.dependencies['@vercel/schedules'], undefined)
  const producer = readFileSync('lib/m2/dashboard-summary-producer.ts', 'utf8')
  assert.doesNotMatch(producer, /durable-runtime-read|dashboard-readers|dashboardPendingExpenses|FROM area5_gastos|handleSchedule|schedule\/v1beta/)
  assert.match(producer, /\['manual', 'import', 'night'\]\.includes\(reason\)/)
})

test('released night reason extends only its exact literal; no schedules SDK or financial Stage reader', () => {
  const producer = readFileSync('lib/m2/dashboard-summary-producer.ts', 'utf8')
  assert.match(producer, /actorId !== 3 \|\| !\['manual', 'import', 'night'\]\.includes\(reason\)/)
  assert.doesNotMatch(producer, /durable-runtime-read|dashboard-readers|dashboardPendingExpenses|FROM area5_gastos|handleSchedule|schedule\/v1beta/)
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal(config.crons.length, 7)
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).dependencies['@vercel/schedules'], undefined)
})
