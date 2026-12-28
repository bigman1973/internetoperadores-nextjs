import assert from 'node:assert/strict'
import test from 'node:test'
import type { Session } from 'next-auth'
import type { Area4Principal } from '../../lib/area4/policy'
import { canReadM15, m15RuntimeEnvironment, m15StagingEnabled } from '../../lib/m15/access'
import {
  M15_DATABASE_IDENTITIES,
  readM15BackupStatusWithClient,
  type M15ReadClient,
} from '../../lib/m15/reader'

type Env = Record<string, string | undefined>

const production = (extra: Env = {}): Env => ({
  VERCEL_ENV: 'production',
  VERCEL_GIT_COMMIT_REF: 'main',
  ...extra,
})
const staging = (extra: Env = {}): Env => ({
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'staging',
  ...extra,
})
const isolatedPreview = (extra: Env = {}): Env => ({
  VERCEL_ENV: 'preview',
  VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras',
  M15_PREVIEW_ISOLATED: '1',
  ...extra,
})

const owner: Area4Principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }
const session = (overrides: Partial<Session> = {}): Session => ({
  user: { id: '3', userType: 'admin', name: 'M15 fixture', email: 'm15@example.invalid' },
  expires: '2099-01-01T00:00:00.000Z',
  ...overrides,
})

function status(overrides: Record<string, unknown> = {}) {
  return {
    schema: 'io.m15.backup-status.v1',
    id: 'backup-1',
    sourceEnvironment: 'production',
    createdAt: '2026-12-28T10:00:00.000Z',
    completedAt: '2026-12-28T10:00:30.000Z',
    sizeBytes: 1024,
    durationSeconds: 30,
    checksumVerified: true,
    restoreVerified: true,
    restoredAt: '2026-12-28T10:00:20.000Z',
    withinTenMinutes: true,
    releaseReady: true,
    filesCount: 1,
    tableCount: 1,
    sequenceCount: 1,
    largeObjectCount: 0,
    errorCode: null,
    ...overrides,
  }
}

test('Production runtime solo acepta production/main, target production o ausente', () => {
  assert.equal(m15RuntimeEnvironment(production()), 'production')
  assert.equal(m15RuntimeEnvironment(production({ VERCEL_TARGET_ENV: 'production' })), 'production')
  assert.equal(m15RuntimeEnvironment(production({ VERCEL_TARGET_ENV: undefined })), 'production')
  assert.equal(m15RuntimeEnvironment(production({ FINANCE_STAGING_SANDBOX: '1' })), null)
  assert.equal(m15RuntimeEnvironment({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' }), null)
  assert.equal(m15RuntimeEnvironment({ VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'release/main' }), null)
})

test('preview/main y release branches son rechazadas aunque lleven marker1; staging conserva sus contratos', () => {
  assert.equal(m15RuntimeEnvironment({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', M15_PREVIEW_ISOLATED: '1' }), null)
  assert.equal(m15RuntimeEnvironment({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'release/2026-12', M15_PREVIEW_ISOLATED: '1' }), null)
  assert.equal(m15StagingEnabled(staging()), true)
  assert.equal(m15RuntimeEnvironment(staging()), 'staging')
  assert.equal(m15StagingEnabled(isolatedPreview()), true)
  assert.equal(m15RuntimeEnvironment(isolatedPreview()), 'staging')
  assert.equal(m15StagingEnabled({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras' }), false)
  assert.equal(m15RuntimeEnvironment({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/m15-copias-vuelta-atras' }), null)
})

test('canReadM15 exige owner activo, sesión real admin y IDs coincidentes', () => {
  const env = { AREA4_OWNER_USER_ID: '3' }
  assert.equal(canReadM15(session(), owner, env), true)
  assert.equal(canReadM15(session({ impersonation: { actorId: '3' } as never }), owner, env), false)
  assert.equal(canReadM15(session({ user: { ...session().user, userType: 'cliente' } }), owner, env), false)
  // Entrada malformada deliberada: sigue denegada además del tipo cliente válido.
  assert.equal(canReadM15(session({ user: { ...session().user, userType: 'user' } as unknown as Session['user'] }), owner, env), false)
  assert.equal(canReadM15(session({ user: { ...session().user, id: '4' } }), owner, env), false)
  assert.equal(canReadM15(session(), { ...owner, id: 4 }, env), false)
  assert.equal(canReadM15(session(), { ...owner, activo: false }, env), false)
  assert.equal(canReadM15(session(), { ...owner, rol: 'GERENTE' }, env), false)
  assert.equal(canReadM15(session(), null, env), false)
})

type FakeOptions = {
  identity?: { database: string; user: string }[]
  rows?: Array<{ status: unknown }>
  error?: unknown
}
function fakeClient(options: FakeOptions = {}) {
  const calls: string[] = []
  const client = {
    $transaction: async (callback: (tx: {
      $executeRawUnsafe: (sql: string) => Promise<number>
      $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>
    }) => Promise<unknown>) => {
      calls.push('transaction')
      if (options.error) throw options.error
      const tx = {
        $executeRawUnsafe: async (sql: string) => {
          calls.push(sql)
          return 0
        },
        $queryRaw: async (strings: TemplateStringsArray) => {
          const sql = strings.join(' ').replace(/\s+/g, ' ').trim()
          calls.push(sql)
          if (sql.includes('current_database')) return options.identity ?? [{ ...M15_DATABASE_IDENTITIES.production }]
          return options.rows ?? []
        },
      }
      return callback(tx)
    },
  } as unknown as M15ReadClient
  return { client, calls }
}

const fixedNow = () => new Date('2026-12-28T12:00:00.000Z')

test('reader Production usa railway/postgres, READ ONLY antes de identidad y metadata LIMIT 20', async () => {
  const fake = fakeClient({ rows: [{ status: status() }] })
  const result = await readM15BackupStatusWithClient(fake.client, production(), fixedNow)
  assert.equal(result.state, 'available')
  assert.deepEqual(fake.calls, [
    'transaction',
    'SET TRANSACTION READ ONLY',
    'SELECT current_database() AS database, current_user AS "user" LIMIT 1',
    'SELECT status FROM public.m15_copias_seguridad ORDER BY registered_at DESC, id DESC LIMIT 20',
  ])
  assert.deepEqual(M15_DATABASE_IDENTITIES.production, { database: 'railway', user: 'postgres' })
})

test('reader Stage usa io_staging_finanzas y nunca consulta metadata con identidad equivocada', async () => {
  const fake = fakeClient({ identity: [{ database: 'railway', user: 'postgres' }], rows: [{ status: status() }] })
  const result = await readM15BackupStatusWithClient(fake.client, staging(), fixedNow)
  assert.equal(result.state, 'unavailable')
  assert.deepEqual(fake.calls, ['transaction', 'SET TRANSACTION READ ONLY', 'SELECT current_database() AS database, current_user AS "user" LIMIT 1'])
  assert.deepEqual(M15_DATABASE_IDENTITIES.staging, { database: 'io_staging_finanzas', user: 'io_staging_finanzas' })
})

test('reader devuelve unavailable y cero metadata si identidad no coincide; entorno cerrado no abre transacción', async () => {
  const wrong = fakeClient({ identity: [{ database: 'wrong', user: 'postgres' }], rows: [{ status: status() }] })
  const unavailable = await readM15BackupStatusWithClient(wrong.client, production(), fixedNow)
  assert.equal(unavailable.state, 'unavailable')
  assert.equal(wrong.calls.some(call => call.includes('SELECT status')), false)

  const closed = fakeClient({ rows: [{ status: status() }] })
  const closedResult = await readM15BackupStatusWithClient(closed.client, { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }, fixedNow)
  assert.equal(closedResult.state, 'unavailable')
  assert.deepEqual(closed.calls, [])
})

test('reader trata tabla ausente, conexión caída e identity/status inválidos como unavailable', async () => {
  for (const error of [new Error('missing table'), new Error('connection refused')]) {
    const fake = fakeClient({ error })
    const result = await readM15BackupStatusWithClient(fake.client, production(), fixedNow)
    assert.equal(result.state, 'unavailable')
    assert.equal(result.latest, null)
    assert.equal(result.localDrill, null)
  }
  const invalid = fakeClient({ rows: [{ status: { schema: 'not-a-status' } }] })
  const invalidResult = await readM15BackupStatusWithClient(invalid.client, production(), fixedNow)
  assert.equal(invalidResult.state, 'unavailable')
  assert.equal(invalidResult.latest, null)
})

test('reader diferencia tabla vacía de datos válidos y retiene local separado, whitelist y orden newest-first', async () => {
  const empty = fakeClient({ rows: [] })
  assert.equal((await readM15BackupStatusWithClient(empty.client, production(), fixedNow)).state, 'empty')

  const local = status({ id: 'local-new', sourceEnvironment: 'local', createdAt: '2026-12-28T11:00:00.000Z', completedAt: '2026-12-28T11:00:30.000Z', restoredAt: '2026-12-28T11:00:20.000Z' })
  const productionOld = status({ id: 'prod-old', createdAt: '2026-12-28T09:00:00.000Z', completedAt: '2026-12-28T09:00:30.000Z', restoredAt: '2026-12-28T09:00:20.000Z' })
  const productionNew = status({ id: 'prod-new', createdAt: '2026-12-28T11:30:00.000Z', completedAt: '2026-12-28T11:30:30.000Z', restoredAt: '2026-12-28T11:30:20.000Z' })
  const fake = fakeClient({ rows: [{ status: { ...productionOld, extra: 'rejected-by-strict-schema' } }, { status: local }, { status: productionNew }] })
  const result = await readM15BackupStatusWithClient(fake.client, production(), fixedNow)
  assert.equal(result.state, 'available')
  assert.equal(result.latest?.id, 'prod-new')
  assert.equal(result.localDrill?.id, 'local-new')
  assert.notEqual(result.latest?.sourceEnvironment, 'local')
  assert.equal(result.localDrill?.sourceEnvironment, 'local')
})
