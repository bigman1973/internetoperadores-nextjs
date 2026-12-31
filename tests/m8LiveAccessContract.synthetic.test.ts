import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { Prisma } from '@prisma/client'
import ts from 'typescript'
import * as runtime from '../lib/finanzas/conciliar-runtime'
import * as b4 from '../lib/finanzas/reconciliation-auth'
import * as b8 from '../lib/finanzas/centros-coste-db'
import { verificarPermisoServer } from '../lib/permisos'
import { area4CodeIsBaseline } from '../lib/area4/section-registry'

// Synthetic database evidence ONLY: no session, authentication, DB or financial
// operation is simulated as QA proof. All permission decisions, A4 registry,
// runtime and B4/B8 guards below are the project's actual imported exports.
// The VM loads only the actual seam source to observe its private adapter;
// dependency observers forward to native exports without altering decisions.
const ACTOR = 41
const AREA = b4.B4_CONCILIACION_AREA
const CODES = ['admin', 'admin.finanzas', AREA]
const DENIED = { lectura: false, escritura: false, confirmar: false, exportar: false }
type Grant = { lectura: boolean; escritura: boolean; confirmar: boolean; exportar: boolean; area: { codigo: string } }
type Photo = {
  database_name: string; database_user: string
  actor: { id: number; activo: boolean; rol: string; roles: string[] | null; permisosArea4Vivos: boolean | null } | null
  target: { activo: boolean } | null
  permissions: Grant[]; granular: number
}
function grant(codigo = AREA, overrides: Partial<Grant> = {}): Grant {
  return { lectura: true, escritura: true, confirmar: false, exportar: false, area: { codigo }, ...overrides }
}
function photo(overrides: Partial<Photo> = {}): Photo {
  return { database_name: 'io_staging_finanzas', database_user: 'io_staging_finanzas',
    actor: { id: ACTOR, activo: true, rol: 'OPERADOR', roles: [], permisosArea4Vivos: false },
    target: { activo: true }, permissions: [grant()], granular: 1, ...overrides }
}
function principal(rol: string, adopted: boolean | null = false, roles: string[] | null = []) {
  return { id: ACTOR, activo: true, rol, roles, permisosArea4Vivos: adopted }
}
function sqlText(statement: any): string {
  return Array.isArray(statement) ? statement.join('?') : statement.strings.join('?')
}
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
function nativeEvidence(value: Photo) {
  const calls: { method: string; args: any }[] = []
  const record = (method: string, args: any) => calls.push({ method, args })
  return {
    calls,
    $queryRaw: async (statement: any) => {
      record('$queryRaw', statement)
      const text = sqlText(statement)
      if (/^\s*SELECT current_database\(\) AS database_name, current_user AS database_user LIMIT 1\s*$/.test(text)) {
        return [{ database_name: value.database_name, database_user: value.database_user }]
      }
      assert.match(text, /^\s*SELECT id FROM (usuarios_admin WHERE id|permiso_usuarios WHERE usuario_id) = \? FOR SHARE\s*$/)
      assert.deepEqual(statement.values, [ACTOR])
      return []
    },
    usuarioAdmin: { findUnique: async (args: any) => {
      record('actor', args)
      if (same(args, { where: { id: ACTOR }, select: { id: true, activo: true, rol: true, roles: true } })) {
        return value.actor === null ? null : { id: value.actor.id, activo: value.actor.activo, rol: value.actor.rol, roles: value.actor.roles }
      }
      assert.ok(same(args, { where: { id: ACTOR }, select: { permisosArea4Vivos: true } }))
      if (value.actor === null) return null
      if (value.actor.permisosArea4Vivos === null) throw Object.assign(new Error('physical column absent'), {
        code: 'P2022', meta: { column: 'usuarios_admin.permisos_area4_vivos' },
      })
      return { permisosArea4Vivos: value.actor.permisosArea4Vivos }
    } },
    permisoArea: { findUnique: async (args: any) => {
      record('area', args)
      assert.ok(same(args, { where: { codigo: AREA }, select: { activo: true } }))
      return structuredClone(value.target)
    } },
    permisoUsuario: {
      findMany: async (args: any) => {
        record('grants', args)
        const where = { usuarioId: ACTOR, area: { codigo: { in: CODES }, activo: true } }
        const legacy = { lectura: true, escritura: true, area: { select: { codigo: true } } }
        const live = { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true } } }
        if (same(args, { where, select: legacy })) return structuredClone(value.permissions.map(p => ({ lectura: p.lectura, escritura: p.escritura, area: p.area })))
        assert.ok(same(args, { where, select: live }), 'native policy queries must remain exact')
        return structuredClone(value.permissions)
      },
      count: async (args: any) => {
        record('count', args)
        assert.ok(same(args, { where: { usuarioId: ACTOR, OR: [{ lectura: true }, { escritura: true }] } }))
        return value.granular
      },
    },
  }
}
function observedSeam(options: { probe?: (tx: any) => Promise<void>; inspectPolicy?: boolean } = {}) {
  const events: string[] = []
  let adapter: any
  let permission: any
  const dependencies: Record<string, any> = {
    '@prisma/client': { Prisma },
    './conciliar-runtime': { ...runtime, assertConciliarRuntime: async (tx: any) => {
      events.push('runtime'); return runtime.assertConciliarRuntime(tx)
    } },
    './reconciliation-auth': { ...b4, requireB4ActorAccess: async (id: number, required: 'escritura', tx: any) => {
      events.push('B4'); adapter = tx
      if (options.inspectPolicy) permission = await verificarPermisoServer(id, AREA, undefined, tx)
      if (options.probe) await options.probe(tx)
      return b4.requireB4ActorAccess(id, required, tx)
    } },
    './centros-coste-db': { ...b8, requireActualActorPermissionB8Tx: async (tx: any, id: number, required: 'escritura') => {
      events.push('B8'); return b8.requireActualActorPermissionB8Tx(tx, id, required)
    } },
  }
  const file = resolve(__dirname, '../lib/finanzas/conciliar-live-access.ts')
  const module = { exports: {} as any }
  runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module, exports: module.exports, structuredClone,
    require: (name: string) => {
      assert.ok(name in dependencies, `unresolved dependency is NOT replaced permissively: ${name}`)
      return dependencies[name]
    },
  }, { filename: file })
  return { run: module.exports.assertConciliarLiveAccessTx, events, get adapter() { return adapter }, get permission() { return permission } }
}
function onePhoto(value: unknown, requireB8 = true) {
  const queries: any[] = []
  return { queries, $queryRaw: async (statement: any) => {
    queries.push(statement)
    const sql = sqlText(statement)
    assert.match(sql, /LIMIT 1\s*$/)
    assert.match(sql, /a\.activo=true AND a\.codigo IN \(\?,\?,\?\)/)
    assert.match(sql, /'confirmar',p\.confirmar,'exportar',p\.exportar,'area',jsonb_build_object\('codigo',a\.codigo\)/)
    assert.match(sql, /'permisosArea4Vivos'/)
    assert.match(sql, /row_to_json\(u\)::jsonb->'permisos_area4_vivos'/)
    assert.doesNotMatch(sql, /to_jsonb\(/, 'do not add functions absent from the existing SQL classifier')
    assert.ok(statement.values.includes(ACTOR))
    for (const code of CODES) assert.ok(statement.values.includes(code))
    if (requireB8) {
      assert.match(sql, /WITH actor_locked AS MATERIALIZED/)
      assert.match(sql, /CROSS JOIN actor_locked u WHERE p\.usuario_id=u\.id FOR SHARE OF p/)
      assert.ok(sql.indexOf('FOR SHARE OF u') < sql.indexOf('FOR SHARE OF p'), 'actor lock precedes permission locks')
    } else assert.doesNotMatch(sql, /FOR SHARE|actor_locked|permissions_locked/)
    assert.doesNotMatch(sql, /movimientos_bancarios|documentos_conciliables|INSERT|UPDATE|DELETE/)
    return structuredClone(value)
  } }
}
const ENV = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
  DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@127.0.0.1:1/io_staging_finanzas',
  FINANCE_EASY_PRODUCTION_ENABLED: '0', FINANCE_MODEL_PRODUCTION_ENABLED: '0',
  FINANCE_AUTOMATIC_LINKS_DISABLED: '1', FINANCE_CONCILIAR_PRODUCTION_ENABLED: '0',
  NEXT_PUBLIC_FINANCE_CONCILIAR_PRODUCTION_ENABLED: '0', IO_PRODUCTION_READ_ONLY: '0',
  AREA4_OWNER_USER_ID: String(ACTOR), IMPERSONATION_ALLOWED_ACTOR_IDS: '',
}
async function environment(run: () => Promise<void>) {
  const before = new Map(Object.keys(ENV).map(key => [key, process.env[key]]))
  Object.assign(process.env, ENV)
  try { await run() } finally {
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
  }
}
async function original(value: Photo, requireB8 = true) {
  const tx = nativeEvidence(value)
  await runtime.assertConciliarRuntime(tx as never)
  const result = await b4.requireB4ActorAccess(ACTOR, 'escritura', tx as never)
  if (result.ok && requireB8) await b8.requireActualActorPermissionB8Tx(tx as never, ACTOR, 'escritura')
  return result
}

test('M8 live contract uses the real baseline A4 registry for both native B4/B8 areas', () => {
  assert.equal(AREA, b8.B8_AREA_FINANZAS)
  assert.equal(area4CodeIsBaseline(AREA), true)
  assert.equal(area4CodeIsBaseline(`${AREA}.synthetic_future`), false)
})

test('M8 single-photo seam matches native runtime/B4/B8 outcomes across live role and adoption evidence', async () => {
  await environment(async () => {
    const cases = [
      photo(), photo({ actor: principal('OPERADOR', true) }),
      photo({ actor: principal('SUPER_ADMIN'), target: { activo: false }, permissions: [], granular: 7 }),
      photo({ actor: principal('GERENTE'), permissions: [], granular: 4 }),
      photo({ actor: principal('GERENTE', true), permissions: [], granular: 4 }),
      photo({ actor: principal('OPERADOR', false, ['CONTABILIDAD']), permissions: [], granular: 0 }),
      photo({ actor: principal('OPERADOR', false, ['CONTABILIDAD']), permissions: [], granular: 1 }),
      photo({ actor: principal('OPERADOR', false, ['SUPER_ADMIN']), permissions: [], granular: 0 }),
      photo({ actor: principal('OPERADOR', null, null) }),
      photo({ actor: null }), photo({ actor: { ...principal('SUPER_ADMIN'), activo: false } }),
      photo({ target: { activo: false } }), photo({ target: null }),
      photo({ permissions: [grant(AREA, { escritura: false })] }),
      photo({ actor: principal('OPERADOR', true), permissions: [grant('admin.finanzas')] }),
      photo({ actor: principal('OPERADOR', true), permissions: [grant('admin.finanzas'), grant(AREA, { escritura: false })], granular: 2 }),
      photo({ actor: principal('OPERADOR'), permissions: [grant('admin.finanzas'), grant(AREA, { escritura: false })], granular: 2 }),
    ]
    for (const value of cases) {
      const oracle = await original(value)
      const seam = observedSeam()
      const tx = onePhoto([value])
      const actual = await seam.run(tx, ACTOR, true)
      assert.equal(actual.ok, oracle.ok, JSON.stringify(value))
      if (actual.ok) assert.equal(JSON.stringify(actual.actor), JSON.stringify((oracle as any).actor))
      else assert.equal(actual.response.status, (oracle as any).response.status)
      assert.equal(tx.queries.length, 1)
      assert.deepEqual(seam.events, actual.ok ? ['runtime', 'B4', 'B8'] : ['runtime', 'B4'])
    }
    process.env.AREA4_OWNER_USER_ID = '99'
    const notOwner = photo({ actor: principal('SUPER_ADMIN') })
    const seam = observedSeam()
    const actual = await seam.run(onePhoto([notOwner]), ACTOR, true)
    assert.equal(actual.ok, false, 'SUPER_ADMIN label is not a configured owner grant')
    assert.equal((await original(notOwner)).ok, false)
  })
})

test('M8 REAL verificarPermisoServer consumes exact legacy/marker/live selects and C/X without inventing grants', async () => {
  await environment(async () => {
    for (const adopted of [false, null, true]) {
      const value = photo({ actor: principal('OPERADOR', adopted), permissions: [grant(AREA, { confirmar: true, exportar: true })] })
      const oracle = nativeEvidence(value)
      const expected = await verificarPermisoServer(ACTOR, AREA, 'SUPER_ADMIN', oracle as never)
      const seam = observedSeam({ inspectPolicy: true, probe: async tx => {
        const principalRow = await tx.usuarioAdmin.findUnique({ where: { id: ACTOR }, select: { id: true, activo: true, rol: true, roles: true } })
        assert.equal(JSON.stringify(Object.keys(principalRow)), JSON.stringify(['id', 'activo', 'rol', 'roles']))
        const legacy = await tx.permisoUsuario.findMany({ where: { usuarioId: ACTOR, area: { codigo: { in: CODES }, activo: true } },
          select: { lectura: true, escritura: true, area: { select: { codigo: true } } } })
        assert.equal(JSON.stringify(Object.keys(legacy[0])), JSON.stringify(['lectura', 'escritura', 'area']))
        legacy[0].escritura = false; legacy[0].area.codigo = 'mutated'
        principalRow.rol = 'SUPER_ADMIN'
        assert.equal((await verificarPermisoServer(ACTOR, AREA, undefined, tx)).escritura, true, 'queries receive detached projections, not mutable authority')
      } })
      const result = await seam.run(onePhoto([value]), ACTOR, true)
      assert.equal(result.ok, true)
      assert.equal(JSON.stringify(seam.permission), JSON.stringify(expected))
      assert.equal(expected.confirmar, adopted === true)
      assert.equal(expected.exportar, adopted === true)
      assert.equal(oracle.calls.filter(c => c.method === 'grants').length, adopted === true ? 2 : 1)
      assert.equal(oracle.calls.filter(c => c.method === 'actor').length, 2, 'adoption marker is really consumed')
    }
  })
})

test('M8 A4 exact child revocation wins only for adopted ACL; inherited baseline and ownerOnly remain native', async () => {
  await environment(async () => {
    const revoked = [grant('admin.finanzas', { confirmar: true, exportar: true }), grant(AREA, { escritura: false })]
    for (const adopted of [true, false]) {
      const value = photo({ actor: principal('OPERADOR', adopted), permissions: revoked, granular: 2 })
      const seam = observedSeam({ inspectPolicy: true })
      const result = await seam.run(onePhoto([value]), ACTOR, true)
      assert.equal(result.ok, !adopted)
      assert.equal(seam.permission.escritura, !adopted)
      assert.equal(seam.permission.confirmar, false)
    }
    for (const rol of ['OPERADOR', 'GERENTE', 'SUPER_ADMIN']) {
      process.env.AREA4_OWNER_USER_ID = '99'
      const tx = nativeEvidence(photo({ actor: principal(rol, true) }))
      assert.deepEqual(await verificarPermisoServer(ACTOR, 'admin.usuarios', 'SUPER_ADMIN', tx as never), DENIED)
      assert.equal(tx.calls.length, 1, 'ownerOnly denies before grants/adoption fallback')
      const futureTx = nativeEvidence(photo({ actor: principal(rol, false) }))
      assert.deepEqual(await verificarPermisoServer(ACTOR, `${AREA}.synthetic_future`, 'SUPER_ADMIN', futureTx as never), DENIED)
      assert.equal(futureTx.calls.length, 1, 'new nonbaseline code cannot use unadopted inheritance without audited consent')
    }
  })
})

test('M8 missing adoption column preserves native historical fallback, while malformed missing photo columns fail closed', async () => {
  await environment(async () => {
    const missing = photo({ actor: principal('OPERADOR', null) })
    const seam = observedSeam({ inspectPolicy: true })
    assert.equal((await seam.run(onePhoto([missing]), ACTOR, true)).ok, true)
    assert.equal(seam.permission.confirmar, false)
    const incomplete: any[] = []
    for (const key of ['id', 'activo', 'rol', 'roles', 'permisosArea4Vivos']) {
      const value: any = photo(); delete value.actor[key]; incomplete.push(value)
    }
    for (const key of ['lectura', 'escritura', 'confirmar', 'exportar', 'area']) {
      const value: any = photo(); delete value.permissions[0][key]; incomplete.push(value)
    }
    for (const value of incomplete) {
      const observed = observedSeam()
      await assert.rejects(observed.run(onePhoto([value]), ACTOR, true), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      assert.deepEqual(observed.events, [], 'invalid evidence never reaches a native decision')
    }
  })
})

test('M8 invalid/extra/unbounded/cross-actor evidence cannot become authority', async () => {
  await environment(async () => {
    const invalid: any[] = [null, {}, [], [photo(), photo()], [null],
      [photo({ actor: { ...principal('SUPER_ADMIN'), id: 42 } })],
      [photo({ actor: { ...principal('OPERADOR'), activo: 'true' as any } })],
      [photo({ actor: { ...principal('OPERADOR'), roles: [1] as any } })],
      [photo({ actor: { ...principal('OPERADOR'), permisosArea4Vivos: 'true' as any } })],
      [photo({ permissions: [grant('admin.usuarios')] })],
      [photo({ permissions: [grant(), grant()] })],
      [photo({ permissions: [grant(AREA, { confirmar: 1 as any })] })],
      [photo({ permissions: new Array(1) })],
      [photo({ permissions: Object.assign([grant()], { financialData: 'forbidden' }) })],
      [photo({ actor: { ...principal('OPERADOR'), roles: new Array(1) } })],
      [photo({ actor: { ...principal('OPERADOR'), roles: Object.assign([], { financialData: 'forbidden' }) } })],
      [photo({ permissions: [grant(AREA, { area: { codigo: AREA, importe: 1 } as any })] })],
      [photo({ target: { activo: null as any } })],
      [photo({ granular: -1 })], [photo({ granular: 1.5 })],
      [{ ...photo(), financialData: 'forbidden' }],
      [{ ...photo(), actor: { ...principal('OPERADOR'), email: 'forbidden' } }],
      [{ ...photo(), permissions: [{ ...grant(), importe: 1 }] }],
      [{ ...photo(), database_name: 1 }], [{ ...photo(), database_user: null }],
    ]
    for (const rows of invalid) {
      const seam = observedSeam()
      await assert.rejects(seam.run(onePhoto(rows), ACTOR, true), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      assert.deepEqual(seam.events, [])
    }
    for (const actor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const tx = onePhoto([photo()])
      await assert.rejects(observedSeam().run(tx, actor, true), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      assert.equal(tx.queries.length, 0)
    }
  })
})

test('M8 adapter denies unknown calls, extra selects/raw SQL and post-scope reads', async () => {
  await environment(async () => {
    const seam = observedSeam({ probe: async tx => {
      const where = { usuarioId: ACTOR, area: { codigo: { in: CODES }, activo: true } }
      for (const args of [{ where }, { where, select: { lectura: true } },
        { where, select: { lectura: true, escritura: true, area: { select: { codigo: true } } }, take: 3 }]) {
        await assert.rejects(tx.permisoUsuario.findMany(args), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      }
      await assert.rejects(tx.usuarioAdmin.findUnique({ where: { id: ACTOR + 1 }, select: { id: true, activo: true, rol: true, roles: true } }), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      await assert.rejects(tx.usuarioAdmin.findUnique({ where: { id: ACTOR }, select: { email: true } }), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      await assert.rejects(tx.permisoArea.findUnique({ where: { codigo: 'admin.finanzas' }, select: { activo: true } }), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      await assert.rejects(tx.permisoUsuario.count({ where: { usuarioId: ACTOR } }), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      for (const statement of [Prisma.sql`SELECT 1`, Prisma.sql`SELECT * FROM movimientos_bancarios`,
        Prisma.sql`SELECT id FROM usuarios_admin WHERE id = ${ACTOR + 1} FOR SHARE`,
        Prisma.sql`SELECT id FROM usuarios_admin WHERE id = ${ACTOR} FOR UPDATE`]) {
        assert.throws(() => tx.$queryRaw(statement), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      }
      assert.throws(() => tx.$queryRaw(Prisma.sql`SELECT current_database() AS database_name, current_user AS database_user LIMIT 1`, 'extra'), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
      assert.equal(tx.$executeRaw, undefined)
      assert.equal(tx.$queryRawUnsafe, undefined)
      assert.equal(tx.movimientoBancario, undefined)
    } })
    const result = await seam.run(onePhoto([photo()]), ACTOR, true)
    assert.equal(result.ok, true)
    assert.equal(JSON.stringify(Object.keys(result)), JSON.stringify(['ok', 'actor']))
    await assert.rejects(seam.adapter.usuarioAdmin.findUnique({ where: { id: ACTOR }, select: { permisosArea4Vivos: true } }), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
    assert.throws(() => seam.adapter.$queryRaw(Prisma.sql`SELECT id FROM usuarios_admin WHERE id = ${ACTOR} FOR SHARE`), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
  })
})

test('M8 optional B8 does not admit lock acknowledgements without actual locked photo', async () => {
  await environment(async () => {
    const seam = observedSeam({ probe: async tx => {
      assert.throws(() => tx.$queryRaw(Prisma.sql`SELECT id FROM usuarios_admin WHERE id = ${ACTOR} FOR SHARE`), /CONCILIAR_ACCESS_PHOTO_CONTRATO_INVALIDO/)
    } })
    const tx = onePhoto([photo()], false)
    assert.equal((await seam.run(tx, ACTOR, false)).ok, true)
    assert.equal(tx.queries.length, 1)
    assert.deepEqual(seam.events, ['runtime', 'B4'])
  })
})

test('M8 fresh reads re-evaluate owner, runtime and B8 revocation; no authority is cached', async () => {
  await environment(async () => {
    const seam = observedSeam()
    let value = photo({ actor: principal('OPERADOR', true) })
    const tx = { queries: 0, $queryRaw: async () => { tx.queries++; return [structuredClone(value)] } }
    assert.equal((await seam.run(tx, ACTOR, true)).ok, true)
    value = photo({ actor: principal('OPERADOR', true), permissions: [grant(AREA, { escritura: false })] })
    assert.equal((await seam.run(tx, ACTOR, true)).ok, false)
    const revoked = nativeEvidence(value)
    await assert.rejects(b8.requireActualActorPermissionB8Tx(revoked as never, ACTOR, 'escritura'), (error: any) => {
      assert.equal(error.status, 403)
      assert.equal(error.code, 'FINANCE_CONC_WRITE_REQUIRED')
      return true
    })
    assert.match(sqlText(revoked.calls[0].args), /SELECT id FROM usuarios_admin.*FOR SHARE/)
    assert.match(sqlText(revoked.calls[1].args), /SELECT id FROM permiso_usuarios.*FOR SHARE/)
    assert.equal(tx.queries, 2)
    assert.deepEqual(seam.events, ['runtime', 'B4', 'B8', 'runtime', 'B4'])
    value = photo({ actor: principal('SUPER_ADMIN'), permissions: [], granular: 1 })
    assert.equal((await seam.run(tx, ACTOR, true)).ok, true)
    process.env.AREA4_OWNER_USER_ID = '99'
    assert.equal((await seam.run(tx, ACTOR, true)).ok, false)
    process.env.FINANCE_STAGING_SANDBOX = '0'
    await assert.rejects(seam.run(tx, ACTOR, true), /Conciliar no está habilitado/)
    assert.equal(tx.queries, 5)
  })
})

test('M8 native runtime rejects mismatched database/user and production opt-ins before B4/B8', async () => {
  await environment(async () => {
    for (const value of [photo({ database_name: 'railway' }), photo({ database_user: 'postgres' })]) {
      const seam = observedSeam()
      await assert.rejects(seam.run(onePhoto([value]), ACTOR, true), /Conciliar no está habilitado/)
      assert.deepEqual(seam.events, ['runtime'])
    }
    process.env.FINANCE_MODEL_PRODUCTION_ENABLED = '1'
    const seam = observedSeam()
    await assert.rejects(seam.run(onePhoto([photo()]), ACTOR, true), /Conciliar no está habilitado/)
    assert.deepEqual(seam.events, ['runtime'])
  })
})
