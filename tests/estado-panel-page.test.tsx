import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import type { Session } from 'next-auth'
import type { Area4Principal } from '../lib/area4/policy'
import { canReadPanelStatus, panelStatusStagingEnabled } from '../lib/estado-panel/access'

const allowedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'custom-stage' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
]
const deniedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
  {},
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
  { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feature', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' },
  { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  ...['preview', 'staging', 'development', 'custom-prod', ''].map(VERCEL_TARGET_ENV => ({
    VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV,
  })),
]

const oldOwner = process.env.AREA4_OWNER_USER_ID
process.env.AREA4_OWNER_USER_ID = '3'
test.after(() => { if (oldOwner === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = oldOwner })
const owner = { user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' }, expires: '2027-01-01' } as Session
const principal: Area4Principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }

/** Real server component and pure guard. Only auth/database/render IO is doubled. */
function page(options: { env: Record<string, string | undefined>; session: Session | null; principal: Area4Principal | null }) {
  const events: string[] = []
  const model = { generatedAt: '2026-12-24T16:00:00Z', day: '2026-12-24', processes: [], alerts: [] }
  const exports: Record<string, unknown> = {}
  const code = ts.transpileModule(readFileSync('app/admin/estado-panel/page.tsx', 'utf8'), {
    fileName: 'page.tsx', compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const require = (path: string) => {
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === 'next/navigation') return {
      notFound: () => { events.push('404'); throw new Error('NOT_FOUND') },
      redirect: (to: string) => { events.push(`redirect:${to}`); throw new Error('REDIRECT') },
    }
    if (path === '@/lib/middleware/auth') return { requireAuth: async (kind: string) => {
      assert.equal(kind, 'admin'); events.push('auth')
      if (!options.session) throw new Error('LOGIN_REQUIRED')
      return options.session
    } }
    if (path === '@/lib/prisma') return { default: {} }
    if (path === '@/lib/area4/live-admin') return { resolveLiveAdminPrincipal: async (_db: unknown, id: number) => {
      events.push('principal'); assert.equal(id, Number(options.session?.user.id)); return options.principal
    } }
    if (path === '@/lib/estado-panel/access') return {
      panelStatusStagingEnabled: () => panelStatusStagingEnabled(options.env),
      canReadPanelStatus,
    }
    if (path === '@/lib/estado-panel/server') return { readPanelStatus: async () => { events.push('read'); return model } }
    if (path === '@/components/admin/estado-panel/PanelStatusView') return { default: 'PanelStatusView' }
    throw new Error(`Unexpected import: ${path}`)
  }
  vm.runInNewContext(code, { exports, require, Object, Number }, { filename: 'estado-panel-page.cjs' })
  return { render: exports.default as () => Promise<{ type: string; props: { model: unknown } }>, events, model }
}

test('página real fuera de staging preview o Production Main autorizada termina antes de autenticación y fuentes', async () => {
  for (const env of deniedEnvironments) {
    const real = page({ env, session: owner, principal })
    await assert.rejects(real.render(), /NOT_FOUND/)
    assert.deepEqual(real.events, ['404'])
  }
})
test('página real sin sesión no consulta principal ni fuentes en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    const real = page({ env, session: null, principal })
    await assert.rejects(real.render(), /LOGIN_REQUIRED/)
    assert.deepEqual(real.events, ['auth'])
  }
})
test('página real deniega principal ausente, inactivo, distinto o sin rol propietario antes de fuentes en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    for (const denied of [null, { ...principal, activo: false }, { ...principal, id: 4 }, { ...principal, rol: 'GERENTE' }, { ...principal, rol: 'VISOR' }]) {
      const real = page({ env, session: owner, principal: denied })
      await assert.rejects(real.render(), /REDIRECT/)
      assert.deepEqual(real.events, ['auth', 'principal', 'redirect:/admin'])
    }
  }
})
test('página real deniega Actuar como y sesión cliente antes de fuentes en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    for (const denied of [{ ...owner, impersonation: {} } as Session, { ...owner, user: { ...owner.user, userType: 'cliente' } } as Session]) {
      const real = page({ env, session: denied, principal })
      await assert.rejects(real.render(), /REDIRECT/)
      assert.deepEqual(real.events, ['auth', 'principal', 'redirect:/admin'])
    }
  }
})
test('página real solo lee después de comprobar al propietario vivo y entrega el modelo a la vista en staging y Production', async () => {
  for (const env of allowedEnvironments) {
    const real = page({ env, session: owner, principal })
    const result = await real.render()
    assert.deepEqual(real.events, ['auth', 'principal', 'read'])
    assert.equal(result.type, 'PanelStatusView')
    assert.equal(result.props.model, real.model)
  }
})
