import assert from 'node:assert/strict'
import test from 'node:test'
import { assertConciliarLiveAccessTx } from '../lib/finanzas/conciliar-live-access'

type Photo = Readonly<{
  actor: { id: number; activo: boolean; rol: string; roles: string[] | null; permisosArea4Vivos: boolean | null } | null
  target: { activo: boolean } | null
  permissions: readonly { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean; area: { codigo: string } }[]
  granular: number
}>

const ACTOR = 41
const AREA = 'admin.finanzas.conciliacion'
const DATABASE = 'io_staging_finanzas'
const USER = 'io_staging_finanzas'

function actor(overrides: Partial<NonNullable<Photo['actor']>> = {}): NonNullable<Photo['actor']> {
  return { id: ACTOR, activo: true, rol: 'OPERADOR', roles: [], permisosArea4Vivos: false, ...overrides }
}

function permission(codigo = AREA, overrides: Partial<Omit<Photo['permissions'][number], 'area'>> = {}): Photo['permissions'][number] {
  return { lectura: true, escritura: true, confirmar: false, exportar: false, area: { codigo }, ...overrides }
}

function photo(overrides: Partial<Photo> = {}): Photo {
  return {
    actor: actor(),
    target: { activo: true },
    permissions: [permission()],
    granular: 1,
    ...overrides,
  }
}

function sqlText(statement: unknown): string {
  if (Array.isArray(statement)) return statement.join('?')
  const candidate = statement as { strings?: unknown }
  return Array.isArray(candidate?.strings) ? candidate.strings.join('?') : ''
}

function txFor(value: unknown) {
  const queries: string[] = []
  return {
    queries,
    async $queryRaw<T>(statement: unknown): Promise<T> {
      const sql = sqlText(statement)
      queries.push(sql)
      assert.match(sql, /WITH actor_locked AS MATERIALIZED/, 'B8 must lock the actor in the one coalesced photo')
      assert.match(sql, /permissions_locked AS MATERIALIZED/, 'B8 must lock permission rows after actor')
      assert.match(sql, /FOR SHARE OF u/, 'the actor lock remains FOR SHARE')
      assert.match(sql, /FOR SHARE OF p/, 'permission lock remains FOR SHARE')
      assert.match(sql, /'permisosArea4Vivos'/, 'the native adoption marker is included in the photo')
      assert.match(sql, /p\.confirmar,p\.exportar/, 'the photo includes the native confirmation and export columns')
      assert.match(sql, /'area',jsonb_build_object\('codigo',a\.codigo\)/, 'native grants retain their area code')
      return [{ database_name: DATABASE, database_user: USER, ...structuredClone(value as object) }] as T
    },
  }
}

async function withStagingRuntime<T>(run: () => Promise<T>): Promise<T> {
  const names = [
    'FINANCE_STAGING_SANDBOX',
    'VERCEL_ENV',
    'DATABASE_URL',
    'FINANCE_EASY_PRODUCTION_ENABLED',
    'FINANCE_MODEL_PRODUCTION_ENABLED',
    'FINANCE_CONCILIAR_PRODUCTION_ENABLED',
    'NEXT_PUBLIC_FINANCE_CONCILIAR_PRODUCTION_ENABLED',
    'IO_PRODUCTION_READ_ONLY',
    'AREA4_OWNER_USER_ID',
    'IMPERSONATION_ALLOWED_ACTOR_IDS',
  ] as const
  const before = new Map(names.map(name => [name, process.env[name]]))
  process.env.FINANCE_STAGING_SANDBOX = '1'
  process.env.VERCEL_ENV = 'preview'
  process.env.DATABASE_URL = 'postgresql://io_staging_finanzas:fixture@127.0.0.1:1/io_staging_finanzas'
  process.env.FINANCE_EASY_PRODUCTION_ENABLED = '0'
  process.env.FINANCE_MODEL_PRODUCTION_ENABLED = '0'
  process.env.FINANCE_CONCILIAR_PRODUCTION_ENABLED = '0'
  process.env.NEXT_PUBLIC_FINANCE_CONCILIAR_PRODUCTION_ENABLED = '0'
  process.env.IO_PRODUCTION_READ_ONLY = '0'
  // These fixtures have no owner: never borrow a real environment identity or
  // turn ACTOR 41 into an owner to resurrect the old SUPER_ADMIN positive.
  delete process.env.AREA4_OWNER_USER_ID
  delete process.env.IMPERSONATION_ALLOWED_ACTOR_IDS
  try {
    return await run()
  } finally {
    for (const name of names) {
      const previous = before.get(name)
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    }
  }
}

test('G7 coalesced live access preserves native B4/B8 authorization outcomes and lock order', async () => {
  await withStagingRuntime(async () => {
    for (const fixture of [
      photo(),
      photo({ actor: actor({ rol: 'GERENTE', roles: ['CONTABILIDAD'] }), target: null, permissions: [], granular: 4 }),
      photo({ actor: actor({ roles: ['CONTABILIDAD', 'OTRO'] }), permissions: [], granular: 0 }),
      photo({ permissions: [permission(AREA, { escritura: false }), permission('admin.finanzas', { lectura: false })], granular: 2 }),
      photo({ actor: actor({ permisosArea4Vivos: true }) }),
      photo({ actor: actor({ permisosArea4Vivos: null }) }),
    ]) {
      const tx = txFor(fixture)
      const result = await assertConciliarLiveAccessTx(tx as never, ACTOR, true)
      assert.equal(result.ok, true, 'the real B4 and B8 validators accept this exact live photo')
      assert.equal('response' in result, false)
      assert.equal(tx.queries.length, 1, 'only the coalesced original-transaction photo reads authorization state')
    }
  })
})

test('G7 coalesced live access retains denials for inactive, area-off, granular and cross-context actors', async () => {
  await withStagingRuntime(async () => {
    for (const fixture of [
      photo({ actor: null }),
      photo({ actor: actor({ activo: false, rol: 'SUPER_ADMIN' }) }),
      photo({ target: { activo: false } }),
      photo({ permissions: [permission(AREA, { escritura: false })], granular: 1 }),
      photo({ actor: actor({ roles: ['SUPER_ADMIN'] }), permissions: [], granular: 0 }),
      photo({ actor: actor({ id: ACTOR + 1, rol: 'SUPER_ADMIN' }) }),
      // The former positive is a native denial: SUPER_ADMIN 41 is not an owner,
      // and granular rows prevent the real CONTABILIDAD legacy fallback.
      photo({ actor: actor({ rol: 'SUPER_ADMIN', roles: ['CONTABILIDAD'] }), target: { activo: false }, permissions: [], granular: 7 }),
    ]) {
      const tx = txFor(fixture)
      if (fixture.actor?.id === ACTOR + 1) {
        await assert.rejects(assertConciliarLiveAccessTx(tx as never, ACTOR, true), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      } else {
        const result = await assertConciliarLiveAccessTx(tx as never, ACTOR, true)
        assert.equal(result.ok, false, 'no stale photo, role-array escalation or inactive target grants write access')
        assert.ok('response' in result)
        assert.equal(result.response.status, fixture.actor?.activo ? 403 : 401)
      }
      assert.equal(tx.queries.length, 1)
    }
  })
})

test('G7 incomplete old photos are rejected instead of silently bypassing the native contract', async () => {
  await withStagingRuntime(async () => {
    const complete = photo()
    const { permisosArea4Vivos: _marker, ...oldActor } = actor()
    const { confirmar: _confirmar, exportar: _exportar, ...oldPermission } = permission()
    const { area: _area, ...permissionWithoutCode } = permission()
    for (const fixture of [
      { ...complete, actor: oldActor, permissions: [{ lectura: true, escritura: true }] },
      { ...complete, actor: oldActor },
      { ...complete, permissions: [oldPermission] },
      { ...complete, permissions: [permissionWithoutCode] },
      { ...complete, actor: { ...actor(), permisosArea4Vivos: undefined } },
    ]) {
      const tx = txFor(fixture)
      await assert.rejects(assertConciliarLiveAccessTx(tx as never, ACTOR, true), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      assert.equal(tx.queries.length, 1, 'a malformed photo is not retried or replaced by another authorization read')
    }
  })
})

test('G7 roles arrays cannot escalate an operator to SUPER_ADMIN or GERENTE', async () => {
  await withStagingRuntime(async () => {
    for (const roles of [['SUPER_ADMIN'], ['GERENTE'], ['SUPER_ADMIN', 'GERENTE']]) {
      const tx = txFor(photo({ actor: actor({ roles }), permissions: [], granular: 0 }))
      const result = await assertConciliarLiveAccessTx(tx as never, ACTOR, true)
      assert.equal(result.ok, false, 'only the native root role and live grants may authorize; roles[] is not a bypass')
      assert.ok('response' in result)
      assert.equal(result.response.status, 403)
      assert.equal(tx.queries.length, 1)
    }
  })
})

test('G7 adopted ACL denials are delegated to the native policy rather than legacy inheritance', async () => {
  await withStagingRuntime(async () => {
    for (const fixture of [
      photo({ actor: actor({ permisosArea4Vivos: true }), permissions: [permission(AREA, { escritura: false }), permission('admin.finanzas')], granular: 2 }),
      photo({ actor: actor({ rol: 'GERENTE', permisosArea4Vivos: true }), permissions: [], granular: 4 }),
    ]) {
      const tx = txFor(fixture)
      const result = await assertConciliarLiveAccessTx(tx as never, ACTOR, true)
      assert.equal(result.ok, false, 'an adopted child revocation or empty ACL cannot be reopened by a parent or GERENTE')
      assert.ok('response' in result)
      assert.equal(result.response.status, 403)
      assert.equal(tx.queries.length, 1)
    }
  })
})

test('G7 live access consumes only the already locked adapter surface', async () => {
  await withStagingRuntime(async () => {
    const tx = txFor(photo())
    const result = await assertConciliarLiveAccessTx(tx as never, ACTOR, true)
    assert.equal(result.ok, true)
    assert.equal(tx.queries.length, 1)
    const source = await import('node:fs').then(({ readFileSync }) => readFileSync('lib/finanzas/conciliar-live-access.ts', 'utf8'))
    assert.match(source, /await assertConciliarRuntime\(accessTx\)/)
    assert.match(source, /await requireB4ActorAccess\(actorId, 'escritura', accessTx\)/)
    assert.match(source, /await requireActualActorPermissionB8Tx\(accessTx, actorId, 'escritura'\)/)
    assert.doesNotMatch(source, /hasConciliarSerializableAuthorizationForActor|WeakMap|Map<|setTimeout|AsyncLocalStorage/)
  })
})
