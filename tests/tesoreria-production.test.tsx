import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import {
  filterAuthorizedSidebarNavigation, getSidebarNavigation, isSidebarNavigationGroup,
  type SidebarNavigationEntry, type SidebarNavigationItem,
} from '../components/admin/sidebar-navigation'

function load(file: string, mocks: Record<string, unknown>) {
  const source = readFileSync(file, 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  const module = { exports: {} as any }
  runInNewContext(code, { module, exports: module.exports, Buffer,
    require: (id: string) => { assert.ok(id in mocks, `Import inesperado: ${id}`); return mocks[id] },
    process: { env: {} },
  }, { filename: file })
  return module.exports
}
const jsx = (type: unknown, props: unknown) => ({ type, props })
const jsxRuntime = { jsx, jsxs: jsx }
const path = '/admin/finanzas/tesoreria'
const leaves = (tree: readonly SidebarNavigationEntry[]): SidebarNavigationItem[] => {
  const visit = (item: SidebarNavigationItem): SidebarNavigationItem[] => [
    ...(item.containerOnly ? [] : [item]), ...(item.subitems || []).flatMap(visit),
  ]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
}

test('envoltorio M4: preview, acting o ausencia de owner nunca producen el cliente que hace GET', () => {
  const Client = () => { throw new Error('No ejecutar el cliente en este test estático') }
  let role = { isArea4Owner: true, isSuperAdmin: true, isViewingAs: false, isViewingAsUser: false }
  const component = load('components/admin/tesoreria/TesoreriaAccessClient.tsx', {
    'react/jsx-runtime': jsxRuntime,
    '@/components/admin/RoleContext': { useRole: () => role },
    './TesoreriaClient': { __esModule: true, default: Client },
  }).default
  assert.equal(component().type, Client)
  for (const patch of [
    { isArea4Owner: false }, { isSuperAdmin: false },
    { isViewingAs: true }, { isViewingAsUser: true },
    { isViewingAs: true, isViewingAsUser: true },
  ]) {
    role = { isArea4Owner: true, isSuperAdmin: true, isViewingAs: false, isViewingAsUser: false, ...patch }
    assert.notEqual(component().type, Client)
    assert.equal(component().props.role, 'status')
  }
})

test('página M4: guarda servidor antes de devolver el envoltorio y redirecciones cerradas', async () => {
  const ClientGate = () => null
  for (const status of [401, 403]) {
    const page = load('app/admin/finanzas/tesoreria/page.tsx', {
      'react/jsx-runtime': jsxRuntime,
      'next/navigation': { redirect: (href: string) => { throw new Error(`redirect:${href}`) } },
      '@/lib/tesoreria/access': { requireTreasuryAccess: async () => ({ ok: false, response: { status } }) },
      '@/components/admin/tesoreria/TesoreriaAccessClient': { __esModule: true, default: ClientGate },
    }).default
    await assert.rejects(page(), { message: `redirect:${status === 401 ? '/login' : '/admin'}` })
  }
  const page = load('app/admin/finanzas/tesoreria/page.tsx', {
    'react/jsx-runtime': jsxRuntime,
    'next/navigation': { redirect: () => { throw new Error('No redirigir propietario autorizado') } },
    '@/lib/tesoreria/access': { requireTreasuryAccess: async () => ({ ok: true, userId: 7 }) },
    '@/components/admin/tesoreria/TesoreriaAccessClient': { __esModule: true, default: ClientGate },
  }).default
  assert.equal((await page()).type, ClientGate)
})

test('cabeceras M4: la función nativa conserva private/no-store y Vary Cookie en éxito y error', () => {
  const access = load('lib/tesoreria/access.ts', {
    'next-auth': { getServerSession: async () => null },
    'next/server': { NextResponse: { json: (body: unknown, options: unknown) => ({ body, options }) } },
    '@/lib/auth': { authOptions: {} }, '@/lib/prisma': { __esModule: true, default: {} },
    '@/lib/area4/policy': { isArea4Owner: () => false },
  })
  for (const status of [200, 401, 403, 503]) {
    const response = access.privateTreasuryJson({ prueba: true }, status)
    assert.equal(response.options.status, status)
    assert.equal(response.options.headers['Cache-Control'], 'private, no-store')
    assert.equal(response.options.headers.Vary, 'Cookie')
  }
})

test('menú M4: una aparición Stage/Production, finance null cerrado y consentimiento por superficie', () => {
  for (const environment of ['staging', 'production', null] as const) {
    for (const conciliar of [false, true]) for (const presentation of ['agrupado', 'historico', 'ordenado'] as const) {
      const gates = { orderedEnabled: true }
      const source = getSidebarNavigation(environment, conciliar, presentation, false, gates)
      const before = JSON.stringify(source)
      const count = (tree: readonly SidebarNavigationEntry[]) => leaves(tree).filter(item => item.href === path).length
      assert.equal(count(source), environment === null ? 0 : 1, `${environment}/${conciliar}/${presentation}`)
      assert.equal(count(filterAuthorizedSidebarNavigation(environment, () => true, conciliar, presentation, undefined, false, gates)), 0)
      assert.equal(count(filterAuthorizedSidebarNavigation(environment, () => false, conciliar, presentation, () => true, false, gates)), 0)
      assert.equal(count(filterAuthorizedSidebarNavigation(environment, () => true, conciliar, presentation, () => false, false, gates)), 0)
      const allowed = filterAuthorizedSidebarNavigation(environment, () => true, conciliar, presentation, () => true, false, gates)
      assert.equal(count(allowed), environment === null ? 0 : 1)
      assert.equal(JSON.stringify(source), before, 'no mutar la proyección original')
      if (environment !== null) assert.equal(leaves(allowed).find(item => item.href === path)?.section, 'admin.finanzas.tesoreria')
    }
  }
})

test('linaje M4: retirar solo import/spread propios restaura cada byte del registry MAIN pre-M4', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/tesoreria-production-base.json', 'utf8'))
  const source = readFileSync('lib/area4/section-registry.ts', 'utf8')
  const ownImport = "import { TESORERIA_SECTIONS } from '@/lib/tesoreria/registry'\n"
  const ownSpread = '  ...TESORERIA_SECTIONS,\n'
  assert.equal(source.split(ownImport).length, 2)
  assert.equal(source.split(ownSpread).length, 2)
  const previous = source.replace(ownImport, '').replace(ownSpread, '')
  assert.equal(createHash('sha256').update(previous).digest('hex'), fixture.sha256['lib/area4/section-registry.ts'])
  assert.match(fixture.baseCommit, /^[a-f0-9]{40}$/)
})
