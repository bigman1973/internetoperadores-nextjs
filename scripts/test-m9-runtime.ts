import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import type { M9RuntimeInput } from '../lib/finanzas/m9-runtime'

/** Same closed transpile/CJS/require-shim pattern as test-m9-safety.ts. */
type Modules = Record<string, any>
type Case = { group: string; name: string; run: () => unknown | Promise<unknown> }
const cases: Case[] = []
const effects = { network: 0, unmockedRequire: 0, realPrisma: 0, mutations: 0 }
let assertions = 0
const eq = (actual: unknown, expected: unknown, message?: string) => { assertions++; assert.equal(actual, expected, message) }
const ok = (value: unknown, message?: string) => { assertions++; assert.ok(value, message) }
const same = (actual: unknown, expected: unknown) => { assertions++; assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected) }
function test(group: string, name: string, run: Case['run']) { cases.push({ group, name, run }) }
function forbiddenNetwork(): never { effects.network++; throw new Error('Network forbidden') }
function load(file: string, modules: Modules, globals: Modules = {}): any {
  const filename = resolve(file)
  const module: { exports: any } = { exports: {} }
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename, reportDiagnostics: true,
  })
  const errors = compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) || []
  if (errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\n',
  }))
  vm.runInNewContext(compiled.outputText, {
    module, exports: module.exports,
    require(name: string) {
      if (!Object.prototype.hasOwnProperty.call(modules, name)) {
        effects.unmockedRequire++
        if (name === '@/lib/prisma' || name === '@prisma/client') effects.realPrisma++
        throw new Error(`Unmocked import forbidden: ${name}`)
      }
      return modules[name]
    },
    process: { env: {} }, console: { error() {}, warn() {}, log() {} },
    URL, URLSearchParams, Headers, Set, Map, fetch: forbiddenNetwork, ...globals,
  }, { filename, timeout: 10_000 })
  return module.exports
}
const finance = load('lib/finanzas/finance-environment.ts', {})
const stageBoundary = load('lib/finanzas/m9-stage-boundary.ts', {})
const unavailablePrisma = new Proxy({}, { get() { effects.realPrisma++; throw new Error('Real Prisma forbidden') } })
const pure = load('lib/finanzas/m9-runtime.ts', { './finance-environment': finance, '@/lib/prisma': { prisma: unavailablePrisma } })
const stage: M9RuntimeInput = Object.freeze({
  stagingSandbox: '1', vercelEnvironment: 'preview', gitCommitRef: 'staging',
  databaseUrl: 'postgresql://io_staging_finanzas:fixture@stage.fixture.invalid:5432/io_staging_finanzas',
})
const production: M9RuntimeInput = Object.freeze({
  stagingSandbox: '0', vercelEnvironment: 'production', gitCommitRef: 'main',
  modelProductionEnabled: '1', automaticLinksDisabled: '1',
  databaseUrl: 'postgresql://postgres:fixture@yamanote.proxy.rlwy.net:34880/railway',
})
function environment(input: M9RuntimeInput): Record<string, string | undefined> {
  return {
    FINANCE_STAGING_SANDBOX: input.stagingSandbox, VERCEL_ENV: input.vercelEnvironment,
    VERCEL_GIT_COMMIT_REF: input.gitCommitRef, FINANCE_EASY_PRODUCTION_ENABLED: input.easyProductionEnabled,
    FINANCE_MODEL_PRODUCTION_ENABLED: input.modelProductionEnabled, FINANCE_AUTOMATIC_LINKS_DISABLED: input.automaticLinksDisabled,
    IO_PRODUCTION_READ_ONLY: input.productionReadOnly, DATABASE_URL: input.databaseUrl,
  }
}
function stagePostAllowed(input: M9RuntimeInput): boolean {
  const origin = 'https://staging.internetoperadores.com'
  return stageBoundary.m9StagePostAllowed({
    method: 'POST', nextUrl: { pathname: '/api/admin/finanzas/facturas/entrada-auto', search: '', protocol: 'https:', origin },
    headers: new Headers({ origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }),
  }, environment(input))
}
const identity = (runtime: 'production' | 'staging') => runtime === 'production'
  ? { database_name: 'railway', database_user: 'postgres', session_user: 'postgres' }
  : { database_name: 'io_staging_finanzas', database_user: 'io_staging_finanzas', session_user: 'io_staging_finanzas' }
function harness(input: M9RuntimeInput = production, extraEnv: Record<string, string | undefined> = {}) {
  // This object belongs only to the VM: the actual process.env is never changed.
  const env = { ...environment(input), ...extraEnv }
  const calls: { client: string; sql: string; values: any[] }[] = []
  const state: { rootRows: any; txRows: any; failRoot: boolean; failTx: boolean } = {
    rootRows: [identity(input.vercelEnvironment === 'production' ? 'production' : 'staging')],
    txRows: [identity(input.vercelEnvironment === 'production' ? 'production' : 'staging')], failRoot: false, failTx: false,
  }
  function client(name: 'root' | 'tx') {
    const target = { $queryRaw: async function (parts: TemplateStringsArray, ...values: any[]) {
      eq(this, clientProxy, 'Query must stay bound to the caller client')
      calls.push({ client: name, sql: parts.join('?').replace(/\s+/g, ' ').trim(), values })
      if (name === 'root' ? state.failRoot : state.failTx) throw new Error('PRIVATE_DB_URL_PASSWORD_SESSION_USER_FIXTURE')
      return name === 'root' ? state.rootRows : state.txRows
    } }
    const clientProxy = new Proxy(target, { get(object, key) {
      if (key !== '$queryRaw') { effects.mutations++; throw new Error('Only identity SELECT permitted') }
      return object[key]
    } })
    return clientProxy
  }
  const root = client('root'), tx = client('tx')
  const api = load('lib/finanzas/m9-runtime.ts', { './finance-environment': finance, '@/lib/prisma': { prisma: root } }, { process: { env } })
  function safe() {
    for (const call of calls) {
      eq(call.sql, 'SELECT current_database() AS database_name, current_user AS database_user, session_user AS session_user LIMIT 1')
      eq(call.values.length, 0)
      ok(!/SELECT\s+\*|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|GRANT|SET)\b/i.test(call.sql))
    }
  }
  return { api, root, tx, state, calls, env, safe }
}
async function rejected(h: ReturnType<typeof harness>, run: () => unknown | Promise<unknown>, status = 404) {
  let error: any
  try { await run() } catch (value) { error = value }
  ok(error, 'Must reject, never return partial success')
  ok(error instanceof h.api.M9RuntimeError)
  eq(error.status, status)
  eq(error.code, status === 403 ? 'M9_WRITE_DISABLED' : 'M9_RUNTIME_DISABLED')
  eq(error.message, status === 403 ? 'La escritura M9 no está habilitada.' : 'M9 no está habilitado para este entorno financiero.')
  ok(!/PRIVATE|fixture|postgres|railway|io_staging|password|yamanote/.test(JSON.stringify(error)))
  eq(error.cause, undefined)
  return error
}

for (const [name, input, expected] of [
  ['production exact', production, 'production'], ['sandbox absent', { ...production, stagingSandbox: undefined }, 'production'],
  ['no Easy opt-in required', { ...production, easyProductionEnabled: '0' }, 'production'],
  ['Easy enabled does not change M9', { ...production, easyProductionEnabled: '1' }, 'production'],
  ['stage original', stage, 'staging'], ['stage opt-ins explicitly zero', { ...stage, easyProductionEnabled: '0', modelProductionEnabled: '0' }, 'staging'],
  ['stage original automatic links disabled', { ...stage, automaticLinksDisabled: '1' }, 'staging'],
  ['production postgres scheme', { ...production, databaseUrl: production.databaseUrl!.replace('postgresql:', 'postgres:') }, 'production'],
  ['stage postgres scheme', { ...stage, databaseUrl: stage.databaseUrl!.replace('postgresql:', 'postgres:') }, 'staging'],
  ['production public schema', { ...production, databaseUrl: production.databaseUrl + '?schema=public' }, 'production'],
  ['stage public schema', { ...stage, databaseUrl: stage.databaseUrl + '?schema=public' }, 'staging'],
  ['normal connection tuning', { ...production, databaseUrl: production.databaseUrl + '?schema=public&sslmode=require&connection_limit=2&pool_timeout=10' }, 'production'],
  ['encoded valid user', { ...production, databaseUrl: production.databaseUrl!.replace('postgres:', '%70ostgres:') }, 'production'],
] as const) test('classification', name, () => eq(pure.classifyM9Runtime(Object.freeze(input)), expected))

const badConfigurations: { name: string; input: M9RuntimeInput }[] = []
function bad(name: string, input: M9RuntimeInput) { badConfigurations.push({ name, input }) }
for (const value of [undefined, '', '0', 'true', 'false', 'yes', '01', '1 ', ' 1', 'TRUE', '2']) {
  for (const key of ['modelProductionEnabled', 'automaticLinksDisabled'] as const) bad(`production ${key}=${String(value)}`, { ...production, [key]: value })
}
for (const value of ['', '1', 'true', 'false', '00', '0 ', ' 0', '2']) bad(`production wrong sandbox presence=${value}`, { ...production, stagingSandbox: value })
for (const value of [undefined, '', 'preview', 'development', 'Production', 'production ', 'staging']) bad(`production VERCEL_ENV=${String(value)}`, { ...production, vercelEnvironment: value })
for (const value of [undefined, '', 'staging', 'Main', 'main ', 'refs/heads/main', 'feature/main', 'production']) bad(`production ref=${String(value)}`, { ...production, gitCommitRef: value })
for (const value of [undefined, '', 'production', 'development', 'Preview', 'preview ', 'staging']) bad(`stage VERCEL_ENV=${String(value)}`, { ...stage, vercelEnvironment: value })
for (const value of [undefined, '', 'main', 'Staging', 'staging ', 'refs/heads/staging', 'feature/staging']) bad(`stage ref=${String(value)}`, { ...stage, gitCommitRef: value })
for (const value of [undefined, '', '0', 'true', '01', '1 ', '2']) bad(`stage sandbox=${String(value)}`, { ...stage, stagingSandbox: value })
for (const key of ['easyProductionEnabled', 'modelProductionEnabled'] as const) {
  for (const value of ['', '1', 'true', 'false', '00', '0 ', '2']) bad(`stage ${key}=${value}`, { ...stage, [key]: value })
}
for (const [name, base] of [['production', production], ['stage', stage]] as const) {
  bad(`${name} private readonly`, { ...base, productionReadOnly: '1' })
  for (const databaseUrl of [undefined, '', 'not a URL', '/railway', 'postgresql:', 'postgresql://',
    base.databaseUrl!.replace('postgresql:', 'https:'), base.databaseUrl!.replace('postgresql:', 'mysql:'),
    base.databaseUrl!.replace('postgresql:', 'postgresqlx:'),
    base.databaseUrl!.replace('fixture@', '%ZZ@'), base.databaseUrl!.replace('fixture@', '%E0%A4%A@'),
    base.databaseUrl!.replace('fixture@', '%FF@'), base.databaseUrl + '?schema=%ZZ', base.databaseUrl + '?schema=private',
    base.databaseUrl + '?schema=', base.databaseUrl + '?schema=PUBLIC', base.databaseUrl + '?schema=public&schema=private',
    base.databaseUrl + '?schema=public&schema=public', base.databaseUrl + '#secret', base.databaseUrl + '?host=/tmp',
    base.databaseUrl + '?host=outside.invalid', base.databaseUrl + '?hostaddr=127.0.0.1', base.databaseUrl + '?port=9999',
    base.databaseUrl + '?user=other', base.databaseUrl + '?dbname=other', base.databaseUrl + '?options=-csearch_path=private',
    base.databaseUrl + '?socket=/tmp', base.databaseUrl + '?search_path=private', base.databaseUrl + '?service=other',
    ' ' + base.databaseUrl, base.databaseUrl + '\n', base.databaseUrl!.replace('fixture@', 'fi\txture@'),
    base.databaseUrl + '/', base.databaseUrl + '/other', base.databaseUrl + '%00',
    base.databaseUrl!.replace(/\/([^/]+)$/, '/%ZZ'), base.databaseUrl!.replace(/\/([^/]+)$/, '/%2F$1'),
  ]) bad(`${name} URL ${String(databaseUrl)}`, { ...base, databaseUrl })
}
for (const databaseUrl of [
  'postgresql://postgres@outside.invalid:34880/railway', 'postgresql://postgres@yamanote.proxy.rlwy.net.outside.invalid:34880/railway',
  'postgresql://postgres@yamanote.proxy.rlwy.net.:34880/railway', 'postgresql://postgres@yamanote.proxy.rlwy.net/railway',
  'postgresql://postgres@yamanote.proxy.rlwy.net:5432/railway', 'postgresql://other@yamanote.proxy.rlwy.net:34880/railway',
  'postgresql://postgres@yamanote.proxy.rlwy.net:34880/other', 'postgresql://postgres@yamanote.proxy.rlwy.net:34880/Railway',
  'postgresql://postgres@/railway', 'postgresql:///railway', stage.databaseUrl!,
]) bad(`production identity URL ${databaseUrl}`, { ...production, databaseUrl })
for (const databaseUrl of [
  'postgresql://postgres@stage.fixture.invalid/io_staging_finanzas',
  'postgresql://io_staging_finanzas@stage.fixture.invalid/railway',
  'postgresql://io_staging_finanzas@stage.fixture.invalid/IO_staging_finanzas',
  'postgresql://io_staging_finanzas@/io_staging_finanzas', 'postgresql:///io_staging_finanzas', production.databaseUrl!,
]) bad(`stage identity URL ${databaseUrl}`, { ...stage, databaseUrl })
bad('nothing configured', {})
bad('Host fields never substitute for URL', { ...production, databaseUrl: undefined, host: 'yamanote.proxy.rlwy.net', origin: 'https://production.fixture.invalid' } as M9RuntimeInput)
for (const item of badConfigurations) test('invalid config / zero SQL', item.name, async () => {
  eq(pure.classifyM9Runtime(Object.freeze(item.input)), null)
  const h = harness(item.input)
  await rejected(h, () => h.api.assertM9Runtime())
  await rejected(h, () => h.api.assertM9Runtime(h.tx))
  await rejected(h, () => h.api.assertM9Runtime(h.tx, true))
  eq(h.calls.length, 0)
})

test('Stage literal', 'same existing Stage boundary for valid and flag/ref-negative configurations', () => {
  for (const input of [stage, { ...stage, easyProductionEnabled: '0', modelProductionEnabled: '0' },
    { ...stage, automaticLinksDisabled: '1' },
    ...badConfigurations.filter(item => item.name.startsWith('stage ') && !item.name.includes('URL')).map(item => item.input)]) {
    eq(pure.classifyM9Runtime(input) === 'staging', stagePostAllowed(input))
  }
  eq(stagePostAllowed({ ...stage, vercelEnvironment: 'development' }), false)
  eq(stagePostAllowed({ ...stage, gitCommitRef: undefined }), false)
})
for (const [name, input] of [['production', production], ['stage', stage]] as const) {
  const runtime = name === 'stage' ? 'staging' : 'production'
  for (const target of ['root', 'tx'] as const) test('live identity', `${name} ${target} SELECT and runtime context`, async () => {
    const h = harness(input)
    const result = target === 'root' ? await h.api.assertM9Runtime() : await h.api.assertM9Runtime(h.tx)
    same(result, { runtime, stagingOnly: runtime === 'staging' })
    eq(h.calls.length, 1); eq(h.calls[0].client, target); h.safe()
  })
  for (const rows of [[], null, undefined, {}, [null], [identity(runtime), identity(runtime)],
    [{}], [{ ...identity(runtime), database_name: 'other' }], [{ ...identity(runtime), database_user: 'other' }],
    [{ ...identity(runtime), session_user: 'other' }], [{ ...identity(runtime), session_user: undefined }],
    [{ ...identity(runtime), database_user: undefined }], [{ ...identity(runtime), database_name: undefined }],
    [{ ...identity(runtime), session_user: null }], [{ ...identity(runtime), database_user: new String(identity(runtime).database_user) }],
    [identity(runtime === 'staging' ? 'production' : 'staging')],
  ]) test('identity mismatch', `${name} malformed/mismatched rows ${JSON.stringify(rows)}`, async () => {
    const h = harness(input); h.state.txRows = rows
    await rejected(h, () => h.api.assertM9Runtime(h.tx))
    eq(h.calls.length, 1); eq(h.calls[0].client, 'tx'); h.safe()
  })
  for (const target of ['root', 'tx'] as const) test('redaction', `${name} driver ${target} errors become generic 404`, async () => {
    const h = harness(input); h.state.failRoot = h.state.failTx = true
    await rejected(h, () => target === 'tx' ? h.api.assertM9Runtime(h.tx) : h.api.assertM9Runtime())
    eq(h.calls.length, 1); eq(h.calls[0].client, target); h.safe()
  })
  test('fresh caller tx', `${name} caller tx cannot borrow valid root identity`, async () => {
    const h = harness(input); h.state.txRows = [{ ...identity(runtime), session_user: 'borrowed_role' }]
    await rejected(h, () => h.api.assertM9Runtime(h.tx))
    eq(h.calls.filter(call => call.client === 'root').length, 0); h.safe()
  })
  test('fresh caller tx', `${name} root failure cannot replace caller proof`, async () => {
    const h = harness(input); h.state.failRoot = true
    same(await h.api.assertM9Runtime(h.tx), { runtime, stagingOnly: runtime === 'staging' })
    eq(h.calls.length, 1); eq(h.calls[0].client, 'tx'); h.safe()
  })
  test('fresh caller tx', `${name} repeat calls recheck identity and do not memoize`, async () => {
    const h = harness(input)
    await h.api.assertM9Runtime(h.tx)
    h.state.txRows = [{ ...identity(runtime), database_name: 'changed' }]
    await rejected(h, () => h.api.assertM9Runtime(h.tx))
    eq(h.calls.length, 2); h.safe()
  })
  test('configuration refresh', `${name} configuration revocation is checked before a second SQL`, async () => {
    const h = harness(input); await h.api.assertM9Runtime(h.tx)
    h.env.VERCEL_GIT_COMMIT_REF = 'unapproved'
    await rejected(h, () => h.api.assertM9Runtime(h.tx))
    eq(h.calls.length, 1); h.safe()
  })
  test('write gates', `${name} approved write precheck remains SELECT-only`, async () => {
    const h = harness(input)
    eq(h.api.assertM9WriteAllowed(), undefined)
    same(await h.api.assertM9Runtime(h.tx, true), { runtime, stagingOnly: runtime === 'staging' })
    eq(h.calls.length, 1); h.safe()
  })
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'FINANCE_EXTERNAL_ACTIONS_DISABLED', 'IO_PRODUCTION_READ_ONLY']) {
    test('write gates', `${name} ${flag}=1 preserves exact runtime scope`, async () => {
      const h = harness(input, { [flag]: '1' })
      if (runtime === 'staging' && flag === 'FINANCE_EXTERNAL_ACTIONS_DISABLED') {
        // Preserve only the already authorized Stage POST scope; request/actor
        // eligibility still belongs to the original proxy and HTTP handlers.
        eq(stagePostAllowed(input), true)
        eq(h.api.assertM9WriteAllowed(), undefined)
        same(await h.api.assertM9Runtime(h.tx, true), { runtime, stagingOnly: true })
        same(await h.api.assertM9Runtime(undefined, true), { runtime, stagingOnly: true })
        eq(h.calls.length, 2); h.safe()
        return
      }
      await rejected(h, () => h.api.assertM9WriteAllowed(), 403)
      // The private executor is hidden entirely, even for reads. Other flags
      // govern writes only and do not become a new runtime/promotion flag.
      const expected = flag === 'IO_PRODUCTION_READ_ONLY' ? 404 : 403
      await rejected(h, () => h.api.assertM9Runtime(h.tx, true), expected)
      await rejected(h, () => h.api.assertM9Runtime(undefined, true), expected)
      eq(h.calls.length, 0)
      if (flag !== 'IO_PRODUCTION_READ_ONLY') {
        same(await h.api.assertM9Runtime(h.tx), { runtime, stagingOnly: runtime === 'staging' })
        eq(h.calls.length, 1)
      } else await rejected(h, () => h.api.assertM9Runtime(h.tx))
      h.safe()
    })
    test('write gates', `${name} ${flag}=0 does not invent a new opt-in`, async () => {
      const h = harness(input, { [flag]: '0' })
      eq(h.api.assertM9WriteAllowed(), undefined)
      await h.api.assertM9Runtime(h.tx, true); eq(h.calls.length, 1); h.safe()
    })
  }
  test('write gates', `${name} write flag revocation is fresh, not cached`, async () => {
    const h = harness(input); await h.api.assertM9Runtime(h.tx, true)
    h.env.FINANCE_DEPLOYMENT_READ_ONLY = '1'
    await rejected(h, () => h.api.assertM9Runtime(h.tx, true), 403)
    eq(h.calls.length, 1); h.safe()
  })
}
test('Stage external-action scope', 'external1 never creates eligibility for invalid Stage or production configs', async () => {
  for (const { input } of badConfigurations) {
    const h = harness(input, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '1' })
    await rejected(h, () => h.api.assertM9WriteAllowed(), 403)
    await rejected(h, () => h.api.assertM9Runtime(h.tx, true))
    eq(h.calls.length, 0)
  }
})
test('Stage external-action scope', 'external1 never bypasses live identity or read-only deployment', async () => {
  const h = harness(stage, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '1' })
  h.state.txRows = [{ ...identity('staging'), session_user: 'other' }]
  await rejected(h, () => h.api.assertM9Runtime(h.tx, true))
  eq(h.calls.length, 1); eq(h.calls[0].client, 'tx'); h.safe()
  for (const flag of ['FINANCE_DEPLOYMENT_READ_ONLY', 'IO_PRODUCTION_READ_ONLY']) {
    const denied = harness(stage, { FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', [flag]: '1' })
    await rejected(denied, () => denied.api.assertM9WriteAllowed(), 403)
    await rejected(denied, () => denied.api.assertM9Runtime(denied.tx, true), flag === 'IO_PRODUCTION_READ_ONLY' ? 404 : 403)
    eq(denied.calls.length, 0)
  }
})
test('configuration precedence', 'bad config with every write-denial flag still 404 before SQL', async () => {
  const h = harness({ ...production, gitCommitRef: 'staging' }, {
    FINANCE_DEPLOYMENT_READ_ONLY: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', IO_PRODUCTION_READ_ONLY: '1',
  })
  await rejected(h, () => h.api.assertM9Runtime(h.tx, true)); eq(h.calls.length, 0)
})
test('error contract', 'default M9RuntimeError is generic 404; explicit write error is 403', () => {
  const defaultError = new pure.M9RuntimeError(), writeError = new pure.M9RuntimeError(403)
  eq(defaultError.status, 404); eq(defaultError.code, 'M9_RUNTIME_DISABLED')
  eq(writeError.status, 403); eq(writeError.code, 'M9_WRITE_DISABLED')
})

async function main() {
  const groups: Record<string, number> = {}
  for (const item of cases) {
    try { await item.run() } catch (error) { console.error(`FAIL ${item.group}: ${item.name}`); throw error }
    groups[item.group] = (groups[item.group] || 0) + 1
  }
  same(effects, { network: 0, unmockedRequire: 0, realPrisma: 0, mutations: 0 })
  for (const [group, count] of Object.entries(groups)) console.log(`PASS ${group}: ${count}`)
  console.log(`M9 runtime: ${cases.length}/${cases.length} PASS; ${assertions} assertions; no real env/DB/Prisma/network or mutations.`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
