import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import * as icons from '@heroicons/react/24/outline'
import * as policy from '../lib/area4/policy'
import * as registry from '../lib/area4/section-registry'
import * as surfaceContract from '../lib/area4/surface-access-contract'
import * as seedContract from '../lib/admin-permissions-ssr-contract'
import * as draxtonContract from '../lib/area4/draxton-page-contract'
import * as sidebarPolicy from '../components/admin/sidebar-access-evaluator'
import * as navigation from '../components/admin/sidebar-navigation'
import * as sidebarActive from '../components/admin/sidebar-active'
import * as sidebarIcons from '../components/admin/presentation/AdminSidebarIcon'
import * as loginReturn from '../lib/area4/login-return'
import AdminSidebarMenu from '../components/admin/server/AdminSidebarMenu'

/**
 * SYNTHETIC PRESENTATION ONLY. Imports/transpiles the real candidate Main sources.
 * React hooks and transport are isolated IO fixtures; no auth, SQL, browser, MAC,
 * ledger or native production identity is exercised or claimed by this harness.
 * A valid-looking scope below is ONLY an input to the presentation comparator,
 * never proof that readDraxtonPageScope or native authentication accepted it.
 * This file neither imports another test battery nor executes the Stage suite.
 */
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value))
function loadActual(path: string, resolve: (name: string) => any, globals: Record<string, any> = {}, expose = '') {
  const code = ts.transpileModule(source(path) + expose, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: path,
  }).outputText
  const module = { exports: {} as any }
  vm.runInNewContext(code, {
    module, exports: module.exports, require: resolve, console, Object, JSON, Error, TypeError,
    Number, Map, Set, URL, URLSearchParams, AbortController, AbortSignal,
    process: { env: {} }, performance: { now: () => 0 },
    fetch: () => { throw new Error('Uninjected synthetic transport') },
    setTimeout: () => { throw new Error('Uninjected synthetic timer') },
    clearTimeout: () => { throw new Error('Uninjected synthetic timer') },
    ...globals,
  }, { filename: path })
  return module.exports
}

class PresentationHooks {
  slots: any[] = []
  contexts: any[] = []
  contextValues = new Map<any, any>()
  effects: Array<{ deps?: readonly unknown[]; cleanup?: () => void }> = []
  queued: Array<{ index: number; callback: () => unknown; deps?: readonly unknown[] }> = []
  index = 0
  effectIndex = 0
  dirty = false
  props: any = {}
  component!: (props: any) => any
  tree: any
  same(a?: readonly unknown[], b?: readonly unknown[]) {
    return a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  }
  react: any = {
    ...React,
    createContext: (initial: any) => { const context = React.createContext(initial); this.contexts.push(context); return context },
    useContext: (context: any) => this.contextValues.has(context) ? this.contextValues.get(context) : context._currentValue,
    useState: (initial: any) => {
      const index = this.index++
      if (!(index in this.slots)) this.slots[index] = typeof initial === 'function' ? initial() : initial
      return [this.slots[index], (update: any) => {
        const next = typeof update === 'function' ? update(this.slots[index]) : update
        if (!Object.is(next, this.slots[index])) { this.slots[index] = next; this.dirty = true }
      }]
    },
    useRef: (initial: any) => {
      const index = this.index++
      if (!(index in this.slots)) this.slots[index] = { current: initial }
      return this.slots[index]
    },
    useMemo: (factory: () => any, deps?: readonly unknown[]) => {
      const index = this.index++
      const previous = this.slots[index]
      if (!previous || !this.same(previous.deps, deps)) this.slots[index] = { value: factory(), deps }
      return this.slots[index].value
    },
    useCallback: (callback: any, deps?: readonly unknown[]) => this.react.useMemo(() => callback, deps),
    useEffect: (callback: () => unknown, deps?: readonly unknown[]) => {
      const index = this.effectIndex++
      if (!this.effects[index] || !this.same(this.effects[index].deps, deps)) this.queued.push({ index, callback, deps })
    },
  }
  // Crucially, this path does NOT run effects or cleanup before exposing the value.
  beforeEffects(props = this.props) {
    this.props = props
    this.index = 0; this.effectIndex = 0; this.queued = []; this.dirty = false
    this.tree = this.component(props)
    while (React.isValidElement(this.tree) && typeof this.tree.type === 'function') {
      this.tree = (this.tree.type as any)(this.tree.props)
    }
    return this.tree
  }
  settle() {
    for (let pass = 0; pass < 30; pass++) {
      for (const effect of this.queued) {
        this.effects[effect.index]?.cleanup?.()
        const cleanup = effect.callback()
        this.effects[effect.index] = { deps: effect.deps, cleanup: typeof cleanup === 'function' ? cleanup as () => void : undefined }
      }
      if (!this.dirty) return this.tree
      this.beforeEffects()
    }
    throw new Error('Presentation hooks did not stabilize')
  }
  mount(component: (props: any) => any, props: any) { this.component = component; return this.beforeEffects(props) }
  unmount() { for (const effect of this.effects) effect.cleanup?.() }
}
const TARGET = 101
const target = { id: TARGET, nombre: 'Destino sintético', email: 'target@example.test', rol: 'GERENTE', roles: [] }
const grants = draxtonContract.DRAXTON_PAGE_GRANTS.map(grant => ({ ...grant }))
const surfaces = draxtonContract.DRAXTON_PAGE_SURFACES.map(surface => {
  const match = registry.area4RegisteredSurface(surface.path, 'page')!
  return { id: match.id, descriptor: match.descriptor, actions: surface.editable ? 'VE' : 'V' }
})
const roleProps = {
  children: null, userRole: 'GERENTE', userRoles: [], userId: TARGET, isArea4Owner: false,
  actingUser: target, initialPermissions: grants, initialPermissionsLoaded: true,
  permissionsAdopted: true, initialSurfacePermissions: surfaces, initialActingSeedVerified: true,
}
function roleRig(restricted = true) {
  const hooks = new PresentationHooks()
  const modules = new Map<string, any>()
  const calls: Array<{ input: string; init: any }> = []
  let pathname = draxtonContract.DRAXTON_PAGE_SURFACES[0].path as string
  function actual(path: string): any {
    if (!modules.has(path)) modules.set(path, loadActual(path, resolve, {
      fetch: (input: string, init: any) => { calls.push({ input, init }); return new Promise(() => {}) },
      setTimeout: () => 1, clearTimeout: () => {},
    }))
    return modules.get(path)
  }
  function resolve(name: string): any {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/navigation') return { usePathname: () => pathname }
    if (name === '@/lib/area4/policy') return policy
    if (name === '@/lib/area4/section-registry') return registry
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === '@/lib/area4/draxton-page-contract') return draxtonContract
    if (name === '@/lib/admin-permissions-ssr-contract') return seedContract
    if (name === '@/lib/area4/login-return') return loginReturn
    if (name === './sidebar-access-evaluator') return sidebarPolicy
    if (name === './DraxtonPageScope') return actual('components/admin/DraxtonPageScope.tsx')
    if (name === './RoleContext') return actual('components/admin/RoleContext.tsx')
    throw new Error(`Unexpected presentation dependency: ${name}`)
  }
  const scope = actual('components/admin/DraxtonPageScope.tsx')
  const scopeTree = scope.DraxtonPageScopeProvider({ restricted, children: null })
  hooks.contextValues.set(scopeTree.type, restricted)
  const Role = actual('components/admin/RoleContext.tsx')
  const value = () => hooks.tree.props.value
  const mount = (props: any = roleProps) => { hooks.mount(Role.RoleProvider, props); return value() }
  const update = (props: any) => { hooks.beforeEffects(props); return value() }
  function protectedHtml(path = pathname, props: any = {}) {
    pathname = path
    const context = hooks.contexts.find(context => context._currentValue && 'permisosLoaded' in context._currentValue)
    hooks.contextValues.set(context, value())
    return renderToStaticMarkup(actual('components/admin/ProtectedRoute.tsx').default({
      children: React.createElement('strong', null, 'SYNTHETIC_CHILD'), ...props,
    }))
  }
  return { hooks, mount, update, value, calls, protectedHtml,
    setRestricted: (next: boolean) => hooks.contextValues.set(scopeTree.type, next) }
}
function assertPending(value: any) {
  assert.equal(value.permissionsSnapshotPending, true)
  assert.equal(value.permisosLoaded, false)
  assert.equal(value.hasVerifiedActingSeed, false)
  assert.deepEqual(plain(value.permisosGranulares), [])
  assert.deepEqual(plain(value.surfacePermissions), [])
  assert.equal(value.tienePermisosGranulares, false)
  assert.equal(value.hasAccess('clientes'), false)
  assert.equal(value.hasAreaAccess(draxtonContract.DRAXTON_PAGE_SURFACES[0].code), false)
  assert.equal(value.hasSurfaceAccess('/empleado'), false)
}
test('SYNTHETIC Main first render: verified acting seed is presentation-current before effects, default false is closed', () => {
  const verified = roleRig()
  const value = verified.mount()
  assert.equal(value.permissionsSnapshotPending, false)
  assert.equal(value.hasVerifiedActingSeed, true)
  assert.equal(value.permisosLoaded, true)
  assert.equal(verified.calls.length, 0)
  assert.equal(value.hasSurfaceAccess('/empleado'), true)
  assert.match(verified.protectedHtml(), /SYNTHETIC_CHILD/)
  verified.hooks.settle(); assert.equal(verified.calls.length, 0); verified.hooks.unmount()
  const unverified = roleRig()
  assertPending(unverified.mount({ ...roleProps, initialActingSeedVerified: undefined }))
  assert.doesNotMatch(unverified.protectedHtml(), /SYNTHETIC_CHILD|href=/)
  unverified.hooks.settle()
  assert.equal(unverified.calls[0].input, `/api/admin/permisos?action=usuario&usuarioId=${TARGET}`)
  assertPending(unverified.value()); unverified.hooks.unmount()
})
test('SYNTHETIC Main non-acting first render keeps the same response seed without an acting verification claim', () => {
  const rig = roleRig()
  const value = rig.mount({ ...roleProps, actingUser: undefined, initialActingSeedVerified: undefined })
  assert.equal(value.permissionsSnapshotPending, false)
  assert.equal(value.permisosLoaded, true)
  assert.equal(value.hasVerifiedActingSeed, false)
  assert.equal(value.hasSurfaceAccess('/empleado'), true)
  assert.match(rig.protectedHtml(), /SYNTHETIC_CHILD/)
  assert.equal(rig.calls.length, 0)
  rig.hooks.settle(); assert.equal(rig.calls.length, 0); rig.hooks.unmount()
})
for (const [name, change] of [
  ['UID', { userId: TARGET + 1, actingUser: { ...target, id: TARGET + 1 } }],
  ['same UID read flag', { initialPermissions: grants.map((p, i) => ({ ...p, lectura: i === 0 ? !p.lectura : p.lectura })) }],
  ['same UID write flag', { initialPermissions: grants.map((p, i) => ({ ...p, escritura: i === 0 ? !p.escritura : p.escritura })) }],
  ['same UID confirm flag', { initialPermissions: grants.map((p, i) => ({ ...p, confirmar: i === 0 ? !p.confirmar : p.confirmar })) }],
  ['same UID export flag', { initialPermissions: grants.map((p, i) => ({ ...p, exportar: i === 0 ? !p.exportar : p.exportar })) }],
  ['same UID surface descriptor', { initialSurfacePermissions: surfaces.map((p, i) => ({ ...p, descriptor: i === 0 ? `${p.descriptor}:changed` : p.descriptor })) }],
  ['same UID surface actions', { initialSurfacePermissions: surfaces.map((p, i) => ({ ...p, actions: i === 0 ? `${p.actions}X` : p.actions })) }],
  ['adoption', { permissionsAdopted: false }],
  ['SSR verification', { initialActingSeedVerified: false }],
] as const) {
  test(`SYNTHETIC Main ${name} invalidates in RENDER before effects`, () => {
    const rig = roleRig(); rig.mount(); rig.hooks.settle()
    assertPending(rig.update({ ...roleProps, ...change }))
    assert.doesNotMatch(rig.protectedHtml(), /SYNTHETIC_CHILD|href=/)
    rig.hooks.unmount()
  })
}
test('SYNTHETIC Main scope surface change closes a same-UID snapshot before effects', () => {
  const rig = roleRig(); rig.mount(); rig.hooks.settle()
  rig.setRestricted(false)
  assertPending(rig.update(roleProps)); rig.hooks.unmount()
})
test('SYNTHETIC Main local preview and return close snapshots, including owner bypass BEFORE effects', () => {
  const rig = roleRig(false)
  const ownerProps = { ...roleProps, actingUser: undefined, userId: 100, userRole: 'SUPER_ADMIN', isArea4Owner: true }
  const owner = rig.mount(ownerProps)
  assert.equal(owner.permissionsSnapshotPending, false)
  assert.match(rig.protectedHtml('/admin'), /SYNTHETIC_CHILD/)
  rig.hooks.settle()
  rig.value().setViewAsUser(target)
  assertPending(rig.update(ownerProps))
  assert.doesNotMatch(rig.protectedHtml('/admin'), /SYNTHETIC_CHILD|href=/)
  rig.hooks.settle()
  rig.value().setViewAsUser(null)
  assertPending(rig.update(ownerProps))
  assert.equal(rig.value().isArea4Owner, true)
  assert.equal(rig.value().isViewingAs, false)
  assert.doesNotMatch(rig.protectedHtml('/admin'), /SYNTHETIC_CHILD|href=/)
  rig.hooks.settle()
  rig.value().setViewAsRole('VISOR')
  assertPending(rig.update(ownerProps))
  rig.hooks.settle()
  rig.value().setViewAsRole(null)
  assertPending(rig.update(ownerProps)); rig.hooks.unmount()
})

// Expose private comparator/model ONLY in the VM test copy, without changing production exports.
const unavailableIO = () => { throw new Error('Native/server IO is outside this synthetic presentation test') }
const layout = loadActual('app/admin/layout.tsx', name => {
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === '@/components/admin/sidebar-access-evaluator') return sidebarPolicy
  if (name === '@/components/admin/sidebar-navigation') return navigation
  if (name === '@/lib/area4/surface-access-contract') return surfaceContract
  if (name === '@/lib/area4/policy') return policy
  if (name === '@/lib/area1-puertas-produccion') return { importacionesCrmCerradas: () => true }
  if (name === '@/lib/produccion-disponibilidad') return { rentabilidadReadonlyMenuDisponible: unavailableIO }
  // Imports are inert for these pure helpers. No mocked authentication is invoked.
  return new Proxy({}, { get: () => unavailableIO })
}, {}, '\nexport const __presentationSeedMatches = draxtonPermissionSeedMatches;\nexport const __presentationInitialModel = getSidebarInitialModel;\n')
const presentationScope = { userId: TARGET, valid: true, email: target.email, revision: 'synthetic-input-only', grants }
test('SYNTHETIC SSR comparator: UID/adoption/unique codes/four exact flags and every positive are mandatory', () => {
  const matches = layout.__presentationSeedMatches
  assert.equal(matches(presentationScope, TARGET, plain(grants), true), true)
  assert.equal(matches(null, TARGET, grants, true), false)
  assert.equal(matches({ ...presentationScope, valid: false }, TARGET, grants, true), false)
  assert.equal(matches(presentationScope, TARGET + 1, grants, true), false)
  assert.equal(matches(presentationScope, TARGET, grants, false), false)
  assert.equal(matches(presentationScope, TARGET, null, true), false)
  assert.equal(matches(presentationScope, TARGET, [...grants, grants[0]], true), false)
  assert.equal(matches({ ...presentationScope, grants: [...grants, grants[0]] }, TARGET, grants, true), false)
  assert.equal(matches(presentationScope, TARGET, [...grants, { ...grants[0], codigo: 'admin.inventada' }], true), false)
  for (const capability of ['lectura', 'escritura', 'confirmar', 'exportar'] as const) {
    const changed = grants.map((grant, index) => ({ ...grant, [capability]: index === 0 ? !grant[capability] : grant[capability] }))
    assert.equal(matches(presentationScope, TARGET, changed, true), false)
    assert.equal(matches(presentationScope, TARGET, [{ ...grants[0], [capability]: undefined }, ...grants.slice(1)], true), false)
    const positiveOnly = [{ codigo: 'admin.positive', lectura: false, escritura: false, confirmar: false, exportar: false, [capability]: true }]
    assert.equal(matches({ ...presentationScope, grants: positiveOnly }, TARGET, [], true), false)
  }
  const noPositive = [{ codigo: 'admin.denied', lectura: false, escritura: false, confirmar: false, exportar: false }]
  assert.equal(matches({ ...presentationScope, grants: noPositive }, TARGET, [], true), true, 'only fully negative inactive rows may be absent')
})
test('SYNTHETIC SSR model retains Main financial gate signatures and restricts GERENTE to seed mode', () => {
  const model = layout.__presentationInitialModel({
    userRole: 'GERENTE', userRoles: [], easyOnly: false, financeEnvironment: null, conciliarEnabled: false,
    rentabilidadReadonlyEnabled: false, initialPermissions: grants, isArea4Owner: false,
    isViewingAsUser: true, viewingUser: target, menuPresentation: 'ordenado', permissionsAdopted: true,
    surfacePermissions: surfaces, orderedEnabled: true, draxtonRestricted: true,
  })
  assert.equal(model.mode, 'seed')
  assert.equal(model.permissionSignature, `${sidebarPolicy.permissionSignature(grants)}::${surfaceContract.area4SurfacePermissionSignature(surfaces)}`)
  const allowed = [...draxtonContract.DRAXTON_PAGE_SURFACES, ...draxtonContract.DRAXTON_OWN_PAGES].map(surface => surface.path).sort()
  assert.deepEqual(plain(navigation.sidebarAuthorizedHomeItems(model.navigation).map(item => item.href).sort()), allowed)
  const text = source('app/admin/layout.tsx')
  assert.match(text, /resolveSidebarPresentation\(orderedEnabled, resolveArea4MenuPresentation/)
  assert.match(text, /rentabilidadReadonlyMenuDisponible\(financeEnvironment \?\? profileEnvironment\)/)
  assert.match(text, /crmImportacionesCerradas: importacionesCrmCerradas\(\), orderedEnabled, isActing: isViewingAsUser/)
  assert.match(text, /const easyOnly = !draxtonRestricted && profileEnvironment !== null/)
  assert.match(text, /if \(draxtonRestricted && !verifiedDraxtonPermissionSeed\) return <section role="alert"/)
  assert.doesNotMatch(text, /<nav aria-label="Apartados Draxton"|stageEngine|stagingHomeEnabled|payrollAllowed/)
  assert.match(source('components/admin/ProtectedRoute.tsx'), /productionHomeEnabled|safeLoginReturn/)
})
function sidebarHtml(value: any, signature: string) {
  const hooks = new PresentationHooks()
  const initial = React.createElement('div', { 'data-admin-sidebar-ssr': true }, React.createElement('a', { href: '/empleado' }, 'SYNTHETIC_INITIAL'))
  const Sidebar = loadActual('components/admin/AdminSidebar.tsx', name => {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/dynamic') return { __esModule: true, default: () => () => React.createElement('div', { 'data-synthetic-lazy': true }) }
    if (name === 'next/navigation') return { usePathname: () => '/empleado', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: () => {} }) }
    if (name === './RoleContext') return { useRole: () => value }
    if (name === './AdminSidebarContext') return { useSidebar: () => ({ isOpen: true, setIsOpen: () => {} }) }
    if (name === './sidebar-access-evaluator') return sidebarPolicy
    if (name === './sidebar-active') return sidebarActive
    if (name === '@/lib/area4/surface-access-contract') return surfaceContract
    if (name === './presentation/AdminSidebarPlaceholder') return { AdminSidebarPlaceholder: () => React.createElement('div', { 'data-admin-sidebar-placeholder': true }) }
    throw new Error(`Unexpected sidebar presentation dependency: ${name}`)
  }).default
  hooks.mount(Sidebar, { user: { name: 'Sintético', email: 'synthetic@example.test' }, initialMenu: initial, initialMenuMode: 'seed', initialPermissionSignature: signature })
  return renderToStaticMarkup(hooks.tree)
}
test('SYNTHETIC Main Sidebar verified signature reuses SSR twice, mismatch/pending/terminal never exposes stale links', () => {
  const rig = roleRig(); const value = rig.mount()
  const signature = `${sidebarPolicy.permissionSignature(value.permisosGranulares)}::${surfaceContract.area4SurfacePermissionSignature(value.surfacePermissions)}`
  const ready = sidebarHtml(value, signature)
  assert.equal((ready.match(/SYNTHETIC_INITIAL/g) || []).length, 2)
  assert.doesNotMatch(sidebarHtml(value, `${signature}:drift`), /SYNTHETIC_INITIAL|href=/)
  assert.doesNotMatch(sidebarHtml({ ...value, permissionsSnapshotPending: true }, signature), /SYNTHETIC_INITIAL|href=/)
  const error = sidebarHtml({ ...value, permisosError: 'No se pudo verificar tu acceso.' }, signature)
  assert.match(error, /role="alert"/)
  assert.doesNotMatch(error, /SYNTHETIC_INITIAL|href=/)
  rig.hooks.unmount()
})
test('SYNTHETIC Main SSR and real interactive logo have no root fallback when restricted tree has no leaf', () => {
  const user = { name: 'Sintético', email: 'synthetic@example.test' }
  const ssr = renderToStaticMarkup(React.createElement(AdminSidebarMenu, { user, navigation: [], restricted: true, orderedEnabled: true, pathname: '/admin', search: 'segmento=PARTICULAR' }))
  assert.doesNotMatch(ssr, /href=/)
  const hooks = new PresentationHooks()
  const Client = loadActual('components/admin/lazy/InteractiveAdminSidebarMenu.tsx', name => {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/link') return { default: ({ href, children }: any) => React.createElement('a', { href }, children) }
    if (name === 'next/navigation') return { usePathname: () => '/admin', useSearchParams: () => new URLSearchParams() }
    if (name === '../RoleContext') return { useRole: () => ({ hasAccess: () => false, hasSurfaceAccess: () => false, effectiveRole: 'VISOR', isViewingAs: true }) }
    if (name === '../DraxtonPageScope') return { useDraxtonPageScope: () => true }
    if (name === '../sidebar-navigation') return navigation
    if (name === '../presentation/AdminSidebarIcon') return sidebarIcons
    throw new Error(`Unexpected interactive dependency: ${name}`)
  }).default
  hooks.mount(Client, { user, orderedEnabled: true })
  assert.doesNotMatch(renderToStaticMarkup(hooks.tree), /href=/)
  assert.match(source('components/admin/server/AdminSidebarMenu.tsx'), /resolveSidebarActiveNavigation\(navigation, pathname, search\)/)
})

const personalDTO = {
  id: 'assignment-1', contratoDraxtonId: 'contract-1', empleadoId: 'person-1',
  contrato: { id: 'contract-1', titulo: 'Contrato de consulta', tipo: 'RECURSO' },
  empleado: { id: 'person-1', nombreCompleto: 'Persona de consulta', categoria: null, departamento: null, estado: null },
  porcentajeDedicacion: 0, nivelTecnico: null, rol: null, funciones: null, fechaInicio: null, fechaFin: null, activo: false, notas: null,
}
function personalModule(hooks: PresentationHooks, fetchIO: any = () => new Promise(() => {})) {
  const modules = new Map<string, any>()
  function actual(path: string, expose = ''): any {
    if (!modules.has(path)) modules.set(path, loadActual(path, resolve, { fetch: fetchIO, setTimeout: () => 1, clearTimeout: () => {} }, expose))
    return modules.get(path)
  }
  function resolve(name: string): any {
    if (name === 'react') return hooks.react
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === '@heroicons/react/24/outline') return icons
    // These imported hooks are never called by the DTO parser/request helper.
    if (name === 'next-auth/react') return { useSession: unavailableIO }
    if (name === '@/components/admin/RoleContext') return { useRole: unavailableIO }
    if (name === '@/components/admin/DraxtonPageScope') return { useDraxtonPageScope: () => true }
    if (name === '@/components/admin/DraxtonGuardiasOperational') return actual('components/admin/DraxtonGuardiasOperational.tsx')
    throw new Error(`Unexpected personal DTO dependency: ${name}`)
  }
  return actual('app/admin/clientes/ggcc/draxton/personal/page.tsx', '\nexport const __parseReadonlyPersonal = parseReadonlyPersonal;\nexport const __ReadonlyPersonal = ReadonlyPersonal;\n')
}
test('SYNTHETIC Personal real DTO parser survives JSON null/false/zero roundtrip without economic or modality fields', () => {
  const module = personalModule(new PresentationHooks())
  const parsed = plain(module.__parseReadonlyPersonal(JSON.parse(JSON.stringify([personalDTO]))))
  assert.deepEqual(parsed, [personalDTO])
  assert.equal(parsed[0].activo, false)
  assert.equal(parsed[0].nivelTecnico, null)
  assert.equal(parsed[0].porcentajeDedicacion, 0)
  for (const invalid of [
    { ...personalDTO, activo: null }, { ...personalDTO, activo: 'false' },
    { ...personalDTO, porcentajeDedicacion: '0' }, { ...personalDTO, porcentajeDedicacion: Infinity },
    { ...personalDTO, nivelTecnico: '3' }, { ...personalDTO, nivelTecnico: NaN },
    { ...personalDTO, contrato: null }, { ...personalDTO, empleado: null },
  ]) assert.throws(() => module.__parseReadonlyPersonal([invalid]))
})
test('SYNTHETIC Personal readonly real component renders contracts/persons/level/dedication/functions without economy', async () => {
  const hooks = new PresentationHooks()
  const row = { ...personalDTO, activo: true, nivelTecnico: 3, porcentajeDedicacion: 25, funciones: 'Funciones registradas' }
  const calls: Array<{ input: string; init: any }> = []
  const module = personalModule(hooks, async (input: string, init: any) => {
    calls.push({ input, init })
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify({ operational: true, asignaciones: [row] })) }
  })
  hooks.mount(module.default, {})
  assert.match(renderToStaticMarkup(hooks.tree), /Cargando/)
  hooks.settle()
  for (let i = 0; i < 40; i++) await Promise.resolve()
  hooks.beforeEffects(); hooks.settle()
  const html = renderToStaticMarkup(hooks.tree)
  assert.match(html, /Contrato de consulta|Persona de consulta/)
  assert.match(html, /Nivel técnico: N3/)
  assert.match(html, /Dedicación: 25%/)
  assert.match(html, /Funciones registradas/)
  assert.doesNotMatch(html, /Horas equiv|128[.,]67|×3|coste|salario|modalidadContrato|<button|<input/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].input, '/api/admin/clientes/ggcc/draxton/personal-contrato')
  assert.equal(calls[0].init.cache, 'no-store')
  hooks.unmount(); assert.equal(calls[0].init.signal.aborted, true)
})
test('SYNTHETIC Org responsive tokens affect only Main11 readonly tree; legacy inline style/CSS and child navigation remain', () => {
  const org = source('app/admin/clientes/ggcc/draxton/organigrama/page.tsx')
  assert.match(org, /className="org-tree min-w-max md:min-w-\[900px\]"/)
  const readonlyTree = org.match(/\{arbol\.raices\.length > 0 \? <div([^>]*)>/)![1]
  assert.doesNotMatch(readonlyTree, /style=/)
  assert.match(org, /<div className="org-tree" style=\{\{ minWidth: '900px' \}\}>/, 'legacy Main remains literal')
  assert.match(org, /renderArbolOrganigramaConsulta\(arbol\)/)
  const child = source('app/admin/clientes/ggcc/draxton/layout.tsx')
  assert.match(child, /hasAreaAccess\(tab\.area, 'lectura'\) && \(!restricted \|\| hasSurfaceAccess\(tab\.href\)\)/)
  assert.match(child, /prefetch=\{restricted \? false : undefined\}/)
  assert.match(child, /flex flex-wrap gap-2/)
  assert.match(child, /\[#FF5300\]/)
  assert.doesNotMatch(child, /actuaciones-facturables/)
})

// Additional CORE/OWN regressions; append to the NEW Production Navigation test.
// NOT EXECUTED here. VM/source execution with synthetic IO is not native OAuth,
// cookie crypto, a real MAC, live database acceptance, or an HTTP wire assertion.
// All top-level names/import aliases are private to this fragment's namespace.
import nativeA4Assert from 'node:assert/strict'
import nativeA4Test from 'node:test'
import { readFileSync as nativeA4ReadFile } from 'node:fs'
import { join as nativeA4Join } from 'node:path'
import { createRequire as nativeA4CreateRequire } from 'node:module'
import nativeA4Vm from 'node:vm'
import nativeA4Ts from 'typescript'
import { NextRequest as Native_A4Request, NextResponse as Native_A4Response } from 'next/server'
import * as nativeA4Contract from '../lib/area4/draxton-page-contract'
import * as nativeA4Policy from '../lib/impersonation-policy'
import { draxtonScopeCapability as nativeA4Capability } from '../lib/area4/draxton-page-server'
import { EASY_ONLY_HOME as NATIVE_A4_EASY_HOME } from '../lib/finanzas/easy-access-core'

const nativeA4Require = nativeA4CreateRequire(import.meta.url)
const NATIVE_A4_ORIGIN = nativeA4Contract.DRAXTON_PRODUCTION_ORIGIN
const NATIVE_A4_ACTOR = 31
const NATIVE_A4_TARGET = 41
const NATIVE_A4_KEY = '00000000-0000-4000-8000-000000000101'
const NATIVE_A4_COOKIE = '__Secure-next-auth.session-token'
const NATIVE_A4_SENTINEL = 'SYNTHETIC_PRIVATE_LATE_ERROR'
const nativeA4Plain = (value: unknown): any => JSON.parse(JSON.stringify(value))
const nativeA4Unexpected = (name: string): never => { throw new Error(`Uninjected synthetic dependency: ${name}`) }
function nativeA4Load(path: string, modules: Record<string, unknown>, globals: Record<string, unknown> = {}, append = ''): any {
  const input = nativeA4ReadFile(nativeA4Join(process.cwd(), path), 'utf8') + append
  const code = nativeA4Ts.transpileModule(input, { fileName: path, compilerOptions: {
    module: nativeA4Ts.ModuleKind.CommonJS, target: nativeA4Ts.ScriptTarget.ES2022,
    jsx: nativeA4Ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  const module = { exports: {} as any }
  nativeA4Vm.runInNewContext(code, {
    module, exports: module.exports, require: (name: string) => ['./lib/area4/draxton-performance-telemetry', './area4/draxton-performance-telemetry', './draxton-performance-telemetry'].includes(name) ? { runDraxtonPerformanceRoot: (_request, _part, callback) => callback(), withDraxtonPerformancePhase: (_phase, callback) => callback(), withDraxtonPerformancePhaseSync: (_phase, callback) => callback(), installDraxtonPerformancePrisma: () => {} } : name in modules ? modules[name] : nativeA4Unexpected(name),
    Error, TypeError, SyntaxError, Object, Array, JSON, Promise, Date, Number, Set, Map,
    URL, URLSearchParams, Headers, Request, Response, TextDecoder, TextEncoder, Buffer,
    AbortController, AbortSignal, console, process: { env: {} },
    fetch: () => { throw new Error('Uninjected synthetic network') },
    setTimeout: () => { throw new Error('Uninjected synthetic timer') },
    clearTimeout: () => { throw new Error('Uninjected synthetic timer') }, ...globals,
  }, { filename: nativeA4Join(process.cwd(), path) })
  return module.exports
}
function nativeA4Deferred<T = any>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
async function nativeA4Microtasks() { for (let i = 0; i < 60; i++) await Promise.resolve() }
function nativeA4Observe<T>(promise: Promise<T>) {
  const result: { state: 'pending' | 'fulfilled' | 'rejected'; value?: T; error?: unknown } = { state: 'pending' }
  void promise.then(value => { result.state = 'fulfilled'; result.value = value }, error => { result.state = 'rejected'; result.error = error })
  return result
}
class Native_A4Timers {
  now = 0; nextId = 1
  tasks = new Map<number, { due: number; callback: () => void }>()
  delays: number[] = []; cleared: number[] = []
  setTimeout = (callback: () => void, delay: number) => {
    this.delays.push(delay); const id = this.nextId++
    this.tasks.set(id, { due: this.now + delay, callback }); return id
  }
  clearTimeout = (id: number) => { this.cleared.push(id); this.tasks.delete(id) }
  advance(ms: number) {
    const until = this.now + ms
    for (;;) {
      const next = [...this.tasks.entries()].filter(([, task]) => task.due <= until)
        .sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0]
      if (!next) break
      this.now = next[1].due; this.tasks.delete(next[0]); next[1].callback()
    }
    this.now = until
  }
  globals() { return { setTimeout: this.setTimeout, clearTimeout: this.clearTimeout } }
}

function nativeA4StartRig(options: { replay: boolean; scope: any; csrf?: boolean; resultId?: number }) {
  const timers = new Native_A4Timers(), events: string[] = [], ids: number[] = [], starts: any[] = [], replays: any[] = [], csrfInputs: any[] = []
  const sourceToken = { id: String(options.replay ? NATIVE_A4_TARGET : NATIVE_A4_ACTOR), syntheticEffective: options.replay }
  const effectiveToken = { id: String(options.resultId ?? NATIVE_A4_TARGET), syntheticEffective: true }
  const active = { sessionId: NATIVE_A4_KEY, actorId: NATIVE_A4_ACTOR, targetId: options.resultId ?? NATIVE_A4_TARGET, expiresAt: '2099-01-01T00:00:00Z' }
  const db = Object.freeze({ syntheticScopeIO: true })
  class Native_A4ImpersonationError extends Error { constructor(public status: number, public code: string, text: string) { super(text) } }
  const unused = () => { throw new Error('Unexpected synthetic ledger operation') }
  const actual = nativeA4Load('app/api/admin/actuar-como/route.ts', {
    'next/server': { NextRequest: Native_A4Request, NextResponse: Native_A4Response },
    'next-auth/jwt': { getToken: async (input: any) => {
      nativeA4Assert.equal(input.cookieName, NATIVE_A4_COOKIE); events.push('token')
      nativeA4Assert.equal(input.req.cookies.get(NATIVE_A4_COOKIE)?.value, 'SYNTHETIC-SOURCE-NOT-JWT'); return sourceToken
    } },
    '@/lib/impersonation': {
      ImpersonationError: Native_A4ImpersonationError, IMPERSONATION_CSRF_COOKIE_NAME: '__Host-native-a4-synthetic-csrf',
      IMPERSONATION_CSRF_HEADER_NAME: 'x-native-a4-synthetic-csrf', nextAuthSessionCookieName: () => NATIVE_A4_COOKIE,
      privateJsonHeaders: () => ({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' }),
      isActiveImpersonationToken: (token: any) => token.syntheticEffective === true,
      assertImpersonationCsrf: (token: any, cookie: any, header: any) => {
        events.push('csrf'); csrfInputs.push({ token, cookie, header })
        if (cookie !== 'SYNTHETIC-SOURCE-CSRF' || header !== 'SYNTHETIC-SOURCE-CSRF') throw new Native_A4ImpersonationError(403, 'CSRF_INVALID', 'Solicitud no autorizada.')
      },
      requireLiveSuperAdmin: async (token: any) => { nativeA4Assert.equal(token, sourceToken); events.push('actor'); return { id: NATIVE_A4_ACTOR, role: 'SUPER_ADMIN' } },
      startImpersonation: async (input: any) => { events.push('start-durable-result'); starts.push(input); return { token: effectiveToken, active } },
      replayEffectiveImpersonationStart: async (...input: any[]) => { events.push('replay-durable-result'); replays.push(input); return { token: effectiveToken, active, replayed: true } },
      issueEffectiveSessionCookieToken: async (token: any) => { nativeA4Assert.equal(token, effectiveToken); events.push('cookie'); return 'SYNTHETIC-EFFECTIVE-NOT-JWT' },
      issueImpersonationCsrfToken: (token: any) => { nativeA4Assert.equal(token, effectiveToken); events.push('new-csrf'); return 'SYNTHETIC-EFFECTIVE-CSRF' },
      sourceSessionMaxAge: () => 1800, exitImpersonation: unused, issueRestoredSessionCookieToken: unused,
      listImpersonationTargets: unused, readImpersonationLog: unused, replayRestoredImpersonationExit: unused,
      resolveLiveImpersonation: unused, resolveRestorableImpersonation: unused,
    },
    '@/lib/impersonation-policy': nativeA4Policy,
    '@/lib/impersonation-context': { trustedRequestOrigin: () => ({ ip: null, source: 'untrusted_proxy' }) },
    '@/lib/finanzas/easy-access-core': { EASY_ONLY_HOME: NATIVE_A4_EASY_HOME },
    '@/lib/area4/draxton-page-contract': nativeA4Contract,
    '@/lib/prisma': { __esModule: true, default: db },
    '@/lib/area4/live-admin': { requireArea4Owner: async (database: any) => { nativeA4Assert.equal(database, db); events.push('owner'); return { ok: true } } },
    '@/lib/area4/draxton-page-server': {
      // Explicit presentation IO seam, not a replaced claim about native reader validation.
      readDraxtonPageScope: async (database: any, userId: number) => {
        nativeA4Assert.equal(database, db); events.push('scope'); ids.push(userId)
        if (options.scope instanceof Error) throw options.scope
        return options.scope
      }, draxtonScopeCapability: nativeA4Capability,
    },
  }, { process: { env: { NEXTAUTH_URL: NATIVE_A4_ORIGIN } }, ...timers.globals() })
  const request = () => new Native_A4Request(NATIVE_A4_ORIGIN + '/api/admin/actuar-como', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: NATIVE_A4_ORIGIN, 'sec-fetch-site': 'same-origin',
      cookie: `${NATIVE_A4_COOKIE}=SYNTHETIC-SOURCE-NOT-JWT; __Host-native-a4-synthetic-csrf=SYNTHETIC-SOURCE-CSRF`,
      ...(options.csrf === false ? {} : { 'x-native-a4-synthetic-csrf': 'SYNTHETIC-SOURCE-CSRF' }),
    }, body: JSON.stringify({ action: 'iniciar', targetId: NATIVE_A4_TARGET, motivo: 'Prueba sintética', idempotencyKey: NATIVE_A4_KEY }),
  })
  return { actual, request, timers, events, ids, starts, replays, csrfInputs, active, sourceToken, effectiveToken }
}
function nativeA4AssertStart(rig: ReturnType<typeof nativeA4StartRig>, res: Native_A4Response, body: any, destination: string, replay: boolean) {
  nativeA4Assert.equal(res.status, 200); nativeA4Assert.equal(body.ok, true); nativeA4Assert.equal(body.redirectTo, destination)
  nativeA4Assert.deepEqual(body.active, rig.active); nativeA4Assert.deepEqual(rig.ids, [Number(rig.effectiveToken.id)])
  nativeA4Assert.equal(body.grants, undefined); nativeA4Assert.equal(body.permissions, undefined)
  nativeA4Assert.equal(body.csrfToken, 'SYNTHETIC-EFFECTIVE-CSRF')
  const cookie = res.cookies.get(NATIVE_A4_COOKIE)!
  nativeA4Assert.equal(cookie.value, 'SYNTHETIC-EFFECTIVE-NOT-JWT'); nativeA4Assert.equal(cookie.httpOnly, true)
  nativeA4Assert.equal(cookie.secure, true); nativeA4Assert.equal(cookie.sameSite, 'lax'); nativeA4Assert.equal(cookie.path, '/'); nativeA4Assert.equal(cookie.maxAge, 1800)
  const csrf = res.cookies.get('__Host-native-a4-synthetic-csrf')!
  nativeA4Assert.equal(csrf.value, body.csrfToken); nativeA4Assert.equal(csrf.httpOnly, true); nativeA4Assert.equal(csrf.secure, true)
  nativeA4Assert.equal(csrf.sameSite, 'strict'); nativeA4Assert.equal(csrf.maxAge, 600)
  for (let i = 0; i < 8; i++) { nativeA4Assert.equal(res.cookies.get(`${NATIVE_A4_COOKIE}.${i}`)?.value, ''); nativeA4Assert.equal(res.cookies.get(`${NATIVE_A4_COOKIE}.${i}`)?.maxAge, 0) }
  nativeA4Assert.match(res.headers.get('cache-control') || '', /no-store/)
  nativeA4Assert.ok(rig.events.indexOf('scope') > rig.events.indexOf(replay ? 'replay-durable-result' : 'start-durable-result'))
  nativeA4Assert.ok(rig.events.indexOf('cookie') > rig.events.indexOf('scope'))
  nativeA4Assert.equal(rig.csrfInputs[0].token, rig.sourceToken); nativeA4Assert.equal(rig.csrfInputs[0].cookie, 'SYNTHETIC-SOURCE-CSRF')
  nativeA4Assert.equal(rig.csrfInputs[0].header, 'SYNTHETIC-SOURCE-CSRF')
  nativeA4Assert.equal(rig.starts.length, replay ? 0 : 1); nativeA4Assert.equal(rig.replays.length, replay ? 1 : 0)
  if (replay) { nativeA4Assert.deepEqual(rig.replays[0], [rig.sourceToken, NATIVE_A4_TARGET, NATIVE_A4_KEY, null]); nativeA4Assert.ok(!rig.events.includes('owner')); nativeA4Assert.ok(!rig.events.includes('actor')) }
  else { nativeA4Assert.equal(rig.starts[0].sourceToken, rig.sourceToken); nativeA4Assert.equal(rig.starts[0].targetId, NATIVE_A4_TARGET); nativeA4Assert.equal(rig.starts[0].idempotencyKey, NATIVE_A4_KEY); nativeA4Assert.ok(rig.events.indexOf('owner') < rig.events.indexOf('start-durable-result')) }
  nativeA4Assert.deepEqual(rig.timers.delays, [1000]); nativeA4Assert.deepEqual(rig.timers.cleared, [1]); nativeA4Assert.equal(rig.timers.tasks.size, 0)
}
for (const nativeA4Replay of [false, true]) {
  for (const nativeA4Finish of ['pending', 'late-resolve', 'late-reject'] as const) {
    nativeA4Test(`SYNTHETIC native START replay=${nativeA4Replay} ${nativeA4Finish}: local 1000ms presentation deadline preserves durable result/cookies/CSRF`, async () => {
      const late = nativeA4Deferred(), rig = nativeA4StartRig({ replay: nativeA4Replay, resultId: 42, scope: late.promise })
      const observed = nativeA4Observe<Native_A4Response>(rig.actual.POST(rig.request()))
      await nativeA4Microtasks(); nativeA4Assert.equal(observed.state, 'pending'); nativeA4Assert.deepEqual(rig.ids, [42])
      rig.timers.advance(999); await nativeA4Microtasks(); nativeA4Assert.equal(observed.state, 'pending')
      rig.timers.advance(1); await nativeA4Microtasks(); nativeA4Assert.equal(observed.state, 'fulfilled')
      const res = observed.value!, snapshot = res.clone(), body = await res.json()
      nativeA4AssertStart(rig, res, body, '/admin', nativeA4Replay)
      const headers = [...res.headers], cookies = nativeA4Plain(res.cookies.getAll()), events = [...rig.events]
      const unhandled: unknown[] = [], listener = (error: unknown) => { unhandled.push(error) }
      process.on('unhandledRejection', listener)
      try {
        if (nativeA4Finish === 'late-resolve') late.resolve({ userId: 42, valid: false, grants: [] })
        if (nativeA4Finish === 'late-reject') late.reject(new Error(NATIVE_A4_SENTINEL))
        await nativeA4Microtasks(); await new Promise<void>(resolve => setImmediate(resolve))
        nativeA4Assert.deepEqual(unhandled, []); nativeA4Assert.equal(observed.value, res)
        nativeA4Assert.deepEqual([...res.headers], headers); nativeA4Assert.deepEqual(nativeA4Plain(res.cookies.getAll()), cookies)
        nativeA4Assert.deepEqual(rig.events, events); nativeA4Assert.deepEqual(JSON.parse(await snapshot.text()), body)
      } finally { process.off('unhandledRejection', listener) }
      // The underlying read remains pending/settles later; this is not SQL cancellation.
    })
  }
  for (const [nativeA4Label, nativeA4Scope, nativeA4Destination] of [
    ['null-old-EASY', null, NATIVE_A4_EASY_HOME], ['invalid', { valid: false, grants: [] }, '/admin'],
    ['error', new Error(NATIVE_A4_SENTINEL), '/admin'],
    // Explicit presentation seam; no claim that a native receipt reader accepts this fixture.
    ['presentation-leaf', { userId: 41, valid: true, grants: [nativeA4Contract.DRAXTON_PAGE_GRANTS[1]] }, nativeA4Contract.DRAXTON_PAGE_SURFACES[1].path],
  ] as const) nativeA4Test(`SYNTHETIC native START replay=${nativeA4Replay} ${nativeA4Label}: early read clears deadline`, async () => {
    const rig = nativeA4StartRig({ replay: nativeA4Replay, scope: nativeA4Scope }), res = await rig.actual.POST(rig.request())
    nativeA4AssertStart(rig, res, await res.json(), nativeA4Destination, nativeA4Replay)
    rig.timers.advance(1000); nativeA4Assert.equal(rig.timers.tasks.size, 0)
  })
}
nativeA4Test('SYNTHETIC native START old CSRF rejection remains before durable result/scope/cookie', async () => {
  const rig = nativeA4StartRig({ replay: false, scope: null, csrf: false }), res = await rig.actual.POST(rig.request())
  nativeA4Assert.equal(res.status, 403); nativeA4Assert.equal((await res.json()).codigo, 'CSRF_INVALID')
  nativeA4Assert.equal(rig.starts.length, 0); nativeA4Assert.equal(rig.ids.length, 0); nativeA4Assert.equal(res.cookies.get(NATIVE_A4_COOKIE), undefined)
})

// Execute the REAL two proxy boundaries. Test-only exports expose their actual
// implementations; no duplicated policy, bypass, or rewritten dispatch logic.
function nativeA4ProxyRig(options: { revoked?: boolean; auditError?: boolean } = {}) {
  const events: string[] = [], db = {}, syntheticScope = { userId: NATIVE_A4_TARGET, valid: true, email: 'target@example.invalid', revision: 'a'.repeat(64), grants: nativeA4Contract.DRAXTON_PAGE_GRANTS }
  const claims = { sessionId: NATIVE_A4_KEY, actorId: String(NATIVE_A4_ACTOR), targetId: String(NATIVE_A4_TARGET) }
  const token = { id: String(NATIVE_A4_TARGET), userType: 'admin', name: 'Destino sintético', impersonation: claims }
  const actual = nativeA4Load('proxy.js', {
    'next/server': { NextResponse: Native_A4Response }, './lib/admin-render-surface': {}, './lib/finanzas/conciliar-runtime': {},
    './lib/high-risk-api-policy': {}, './lib/altas/contrato-access': {}, './lib/m365-legacy-policy': {},
    'next-auth/jwt': { getToken: async () => { events.push('token'); return token } },
    '@/lib/impersonation-policy': nativeA4Policy,
    '@/lib/impersonation': {
      nextAuthSessionCookieName: () => NATIVE_A4_COOKIE, readImpersonationClaims: () => claims,
      resolveLiveImpersonation: async () => { events.push('ledger'); if (options.revoked) throw Object.assign(new Error(NATIVE_A4_SENTINEL), { code: 'IMPERSONATION_REVOKED', status: 401 }); return { actor: { id: NATIVE_A4_ACTOR }, target: { id: NATIVE_A4_TARGET }, active: { sessionId: NATIVE_A4_KEY, targetName: 'Destino sintético' }, reason: null } },
      appendImpersonationAudit: async (input: any) => { events.push(`audit:${input.outcome}`); if (options.auditError) throw new Error(NATIVE_A4_SENTINEL) },
      terminateImpersonationToken: async () => { throw new Error('Unexpected login replacement') },
    },
    '@/lib/impersonation-context': {
      trustedRequestOrigin: () => ({ ip: null, source: 'untrusted_proxy' }),
      signTrustedImpersonationContext: (input: any) => { nativeA4Assert.equal(events.at(-1), 'audit:ATTEMPT'); nativeA4Assert.equal(input.actorId, NATIVE_A4_ACTOR); nativeA4Assert.equal(input.targetId, NATIVE_A4_TARGET); nativeA4Assert.equal(input.action, null); events.push('sign'); return 'SYNTHETIC-SERVER-MAC-NOT-CRYPTO' },
    },
    '@/lib/area4/draxton-page-server': { readDraxtonPageScope: async () => { events.push('scope'); return syntheticScope }, draxtonScopeCapability: nativeA4Capability },
    // Configuration and scope IO are explicit seams, not native reader authority claims.
    '@/lib/area4/draxton-page-contract': { ...nativeA4Contract, draxtonProductionEnvironment: () => true },
    '@/lib/prisma': { __esModule: true, default: db }, '@/lib/impersonation-denied-page': { isDocumentNavigation: () => false },
    '@/lib/area4/production-presentation': { productionPresentationEnabled: () => false },
  }, { process: { env: { NEXTAUTH_URL: NATIVE_A4_ORIGIN } } }, '\nexport { impersonationBoundary as nativeA4ActingBoundary, draxtonPersonalPageBoundary as nativeA4PersonalBoundary };\n')
  const request = (path: string, method = 'GET') => new Native_A4Request(NATIVE_A4_ORIGIN + path, {
    method, headers: { cookie: `${NATIVE_A4_COOKIE}=SYNTHETIC-NOT-JWT`, 'x-io-impersonation-context': 'UNTRUSTED-BROWSER-MAC',
      ...(method === 'GET' || method === 'HEAD' ? {} : { 'content-type': 'application/json', 'x-io-acting-session': NATIVE_A4_KEY }),
    }, ...(method === 'GET' || method === 'HEAD' ? {} : { body: JSON.stringify({ action: 'comentario', id: 101, mensaje: NATIVE_A4_SENTINEL }) }),
  })
  return { actual, request, events }
}
for (const nativeA4Path of ['/api/auth/session', '/api/admin/permisos?action=usuario&usuarioId=41']) nativeA4Test(`SYNTHETIC real proxy native control ${nativeA4Path}: policy then fresh ledger/audit/sign and coherent second boundary`, async () => {
  const rig = nativeA4ProxyRig(), req = rig.request(nativeA4Path), first = await rig.actual.nativeA4ActingBoundary(req)
  nativeA4Assert.equal(first.response, undefined); nativeA4Assert.equal(first.headers.get('x-io-impersonation-context'), 'SYNTHETIC-SERVER-MAC-NOT-CRYPTO')
  nativeA4Assert.ok(rig.events.indexOf('ledger') < rig.events.indexOf('audit:ATTEMPT')); nativeA4Assert.ok(rig.events.indexOf('audit:ATTEMPT') < rig.events.indexOf('sign'))
  const second = await rig.actual.nativeA4PersonalBoundary(req, first.draxtonScope)
  nativeA4Assert.equal(second.response, undefined)
})
for (const nativeA4Query of ['action=usuario&usuarioId=42', 'action=usuario&usuarioId=041', 'action=usuario&usuarioId=41&usuarioId=41', 'action=usuario&usuarioId=41&extra=1']) nativeA4Test(`SYNTHETIC real proxy permissions exact-self rejects ${nativeA4Query}`, async () => {
  const rig = nativeA4ProxyRig(), result = await rig.actual.nativeA4ActingBoundary(rig.request('/api/admin/permisos?' + nativeA4Query))
  nativeA4Assert.equal(result.response.status, 403); nativeA4Assert.ok(!rig.events.includes('sign'))
})
for (const nativeA4Method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) for (const nativeA4Path of ['/api/peticiones', '/api/empleado/gastos', '/peticiones', '/empleado', '/empleado/gastos']) nativeA4Test(`SYNTHETIC real proxy acting Own E0 ${nativeA4Method} ${nativeA4Path}: zero body/clone before denied dispatch`, async () => {
  const rig = nativeA4ProxyRig(), req = rig.request(nativeA4Path, nativeA4Method); let reads = 0
  req.clone = () => { reads++; throw new Error('BODY_CLONE_MUST_NOT_RUN') }
  req.json = async () => { reads++; throw new Error('BODY_JSON_MUST_NOT_RUN') }
  const result = await rig.actual.nativeA4ActingBoundary(req)
  nativeA4Assert.equal(result.response.status, 403); nativeA4Assert.equal(reads, 0)
  nativeA4Assert.ok(rig.events.includes('ledger')); nativeA4Assert.ok(rig.events.includes('audit:DENIED')); nativeA4Assert.ok(!rig.events.includes('sign'))
})
nativeA4Test('SYNTHETIC real proxy Server Action before body clone, and revoked/audit failure never signs controls', async () => {
  const rig = nativeA4ProxyRig(), req = rig.request('/api/peticiones', 'POST'); let clones = 0
  req.headers.set('next-action', 'SYNTHETIC-ACTION'); req.clone = () => { clones++; throw new Error('CLONE_MUST_NOT_RUN') }
  nativeA4Assert.equal((await rig.actual.nativeA4ActingBoundary(req)).response.status, 403); nativeA4Assert.equal(clones, 0)
  for (const options of [{ revoked: true }, { auditError: true }]) {
    const closed = nativeA4ProxyRig(options), result = await closed.actual.nativeA4ActingBoundary(closed.request('/api/admin/permisos?action=usuario&usuarioId=41'))
    nativeA4Assert.ok([401, 503].includes(result.response.status)); nativeA4Assert.ok(!closed.events.includes('sign'))
  }
})

// Actual Operational authorizer plus actual unmarked/no-receipt reader. No
// positive scope or native receipt validation is replaced with valid=true.
function nativeA4OperationalRig(options: { tokenActing?: boolean; missingSession?: boolean; wrongType?: boolean; decodeNull?: boolean; decodeThrow?: boolean; invalidMac?: boolean; validMac?: boolean; contextPatch?: any } = {}) {
  const events: string[] = []; let business = 0, transactions = 0, legacy = 0, body = 0
  const db = { usuarioAdmin: { findUnique: async () => { events.push('identity'); return { id: NATIVE_A4_TARGET, nombre: 'Cuenta sintética', activo: true, rol: 'VISOR', roles: [], email: 'ordinary@example.invalid', perfilAsignado: null, permisosArea4Vivos: false } } },
    auditoriaPermisosArea4: { findMany: async () => [] }, $transaction: async () => { transactions++; throw new Error('TX_MUST_NOT_RUN') },
    permisoUsuario: new Proxy({}, { get() { business++; throw new Error('BUSINESS_MUST_NOT_RUN') } }),
    $queryRaw: async (sql: any): Promise<any[]> => {
      nativeA4Assert.match(sql.sql, /ORDER BY h\."createdAt" DESC, h\.id DESC/)
      nativeA4Assert.doesNotMatch(sql.sql, /LIMIT|OFFSET|jsonb_agg/i)
      const hints = nativeA4Contract.DRAXTON_PRODUCTION_TARGET_BINDING_HINTS.map(t => t.id)
      nativeA4Assert.deepEqual(sql.values, [NATIVE_A4_TARGET, NATIVE_A4_ACTOR, ...hints, ...hints, NATIVE_A4_TARGET, ...hints])
      return [{ users: [await db.usuarioAdmin.findUnique()], permissions: [], catalog: [],
        history: await db.auditoriaPermisosArea4.findMany() }]
    },
  }
  const actual = nativeA4Load('lib/area4/draxton-page-server.ts', {
    'node:crypto': nativeA4Require('node:crypto'), '@prisma/client': nativeA4Require('@prisma/client'),
    'next/server': { NextResponse: Native_A4Response }, './policy': { configuredArea4OwnerId: () => NATIVE_A4_ACTOR },
    './draxton-page-contract': nativeA4Contract,
    '@/lib/impersonation-context': { resolveSignedImpersonationContext: () => {
      events.push('mac'); return options.invalidMac ? { status: 'invalid' } : options.validMac ? { status: 'valid', context: { sessionId: NATIVE_A4_KEY, actorId: NATIVE_A4_ACTOR, targetId: NATIVE_A4_TARGET, path: nativeA4Contract.DRAXTON_PAGE_SURFACES[0].api, method: 'GET', action: null, ...options.contextPatch } } : { status: 'absent' }
    } },
    'next-auth/jwt': { getToken: async (input: any) => {
      events.push('token'); nativeA4Assert.equal(input.cookieName, NATIVE_A4_COOKIE)
      if (options.decodeThrow) throw new Error(NATIVE_A4_SENTINEL)
      return options.decodeNull ? null : { id: String(NATIVE_A4_TARGET), userType: 'admin', ...(options.tokenActing ? { impersonation: { sessionId: NATIVE_A4_KEY, actorId: '31', targetId: '41' } } : {}) }
    } },
    '@/lib/impersonation': { nextAuthSessionCookieName: () => NATIVE_A4_COOKIE, resolveLiveImpersonation: async () => { throw new Error('No-scope must deny before ledger') } },
    'next-auth': { getServerSession: async () => { events.push('session'); return options.missingSession ? null : { user: { id: '41', userType: options.wrongType ? 'cliente' : 'admin' } } } },
    '@/lib/auth': { authOptions: {} },
  })
  const request = () => new Native_A4Request(NATIVE_A4_ORIGIN + nativeA4Contract.DRAXTON_PAGE_SURFACES[0].api)
  return { actual, db, events, request, counts: () => ({ business, transactions, legacy, body }) }
}
for (const nativeA4Options of [
  { tokenActing: true, missingSession: true }, { tokenActing: true, wrongType: true }, { tokenActing: true },
  { validMac: true, missingSession: true }, { invalidMac: true, missingSession: true },
]) nativeA4Test(`SYNTHETIC actual Operational early acting cannot fall back: ${JSON.stringify(nativeA4Options)}`, async () => {
  const rig = nativeA4OperationalRig(nativeA4Options), result = await rig.actual.authorizeDraxtonOperationalRequest(rig.db, rig.request())
  nativeA4Assert.equal(result.ok, false); nativeA4Assert.equal(result.response.status, 403)
  nativeA4Assert.deepEqual(rig.counts(), { business: 0, transactions: 0, legacy: 0, body: 0 })
})
for (const nativeA4Decode of ['NULL', 'throw'] as const) for (const nativeA4Credential of ['whole', 'chunks', 'bearer'] as const) nativeA4Test(`SYNTHETIC actual Operational presented ${nativeA4Credential} decode=${nativeA4Decode} DENY before session/body`, async () => {
  const rig = nativeA4OperationalRig({ decodeNull: nativeA4Decode === 'NULL', decodeThrow: nativeA4Decode === 'throw', missingSession: true }), req = rig.request()
  if (nativeA4Credential === 'bearer') req.headers.set('authorization', 'Bearer SYNTHETIC-NOT-JWT')
  else if (nativeA4Credential === 'whole') req.cookies.set(NATIVE_A4_COOKIE, 'SYNTHETIC-NOT-JWT')
  else { req.cookies.set(`${NATIVE_A4_COOKIE}.0`, 'SYNTHETIC-A'); req.cookies.set(`${NATIVE_A4_COOKIE}.1`, 'SYNTHETIC-B') }
  nativeA4Assert.deepEqual(req.cookies.getAll().map(({ name, value }) => ({ name, value })), nativeA4Credential === 'bearer' ? [] : nativeA4Credential === 'whole' ? [{ name: NATIVE_A4_COOKIE, value: 'SYNTHETIC-NOT-JWT' }] : [{ name: `${NATIVE_A4_COOKIE}.0`, value: 'SYNTHETIC-A' }, { name: `${NATIVE_A4_COOKIE}.1`, value: 'SYNTHETIC-B' }])
  const result = await rig.actual.authorizeDraxtonOperationalRequest(rig.db, req)
  nativeA4Assert.equal(result.response.status, 403); nativeA4Assert.ok(!rig.events.includes('session'))
  nativeA4Assert.deepEqual(rig.counts(), { business: 0, transactions: 0, legacy: 0, body: 0 })
})
nativeA4Test('SYNTHETIC actual Operational ordinary no-scope remains NULL, while stale form denies before token', async () => {
  const rig = nativeA4OperationalRig(); nativeA4Assert.equal(await rig.actual.authorizeDraxtonOperationalRequest(rig.db, rig.request()), null)
  const stale = nativeA4OperationalRig(), req = stale.request(); req.headers.set('x-io-acting-session', NATIVE_A4_KEY)
  nativeA4Assert.equal((await stale.actual.authorizeDraxtonOperationalRequest(stale.db, req)).response.status, 403)
  nativeA4Assert.deepEqual(stale.events, ['mac'])
})
