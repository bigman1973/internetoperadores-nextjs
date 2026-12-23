import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { createElement } from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { RoleProvider, useRole } from '../components/admin/RoleContext'
import * as roleModule from '../components/admin/RoleContext'
import * as registry from '../lib/area4/section-registry'
import * as policy from '../lib/area4/policy'
import * as seedContract from '../lib/admin-permissions-ssr-contract'
import * as surfaceContract from '../lib/area4/surface-access-contract'
import * as roleModuleForHooks from '../components/admin/sidebar-access-evaluator'
import * as draxtonPageContract from '../lib/area4/draxton-page-contract'
import * as draxtonPageScope from '../components/admin/DraxtonPageScope'
import * as loginReturn from '../lib/area4/login-return'

let currentPath = '/admin/finanzas/conciliar'
const source = readFileSync('components/admin/ProtectedRoute.tsx', 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
const mod: any = { exports: {} }
vm.runInNewContext(code, {
  module: mod, exports: mod.exports,
  require(name: string) {
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/navigation') return { usePathname: () => currentPath }
    if (name === './RoleContext') return roleModule
    if (name === '@/lib/area4/draxton-page-contract') return draxtonPageContract
    if (name === './DraxtonPageScope') return draxtonPageScope
    if (name === '@/lib/area4/login-return') return loginReturn
    if (name === '@/lib/area4/section-registry') return registry
    if (name === '@/lib/area4/policy') return policy
    throw new Error(`Unexpected module ${name}`)
  },
})
const ProtectedRoute = mod.exports.default
let checks = 0
const base = { userRole: 'VISOR', userRoles: [], userId: 100, isArea4Owner: false, initialPermissionsLoaded: true, permissionsAdopted: true }
const deniedFinance = [{ codigo: 'admin.finanzas', lectura: false, escritura: false, confirmar: false, exportar: false }]
const readFinance = [{ codigo: 'admin.finanzas', lectura: true, escritura: false, confirmar: false, exportar: false }]
function Probe() { return probe(useRole()) }
function probe(context: ReturnType<typeof useRole>) {
  return createElement('output', null, JSON.stringify({ acting: context.isViewingAsUser, adoptedPolicy: context.tienePermisosGranulares,
    financeV: context.hasAreaAccess('admin.finanzas.conciliacion'), financeE: context.hasAreaAccess('admin.finanzas.conciliacion', 'escritura'),
    financeC: context.hasAreaAccess('admin.finanzas.conciliacion', 'confirmar'), financeX: context.hasAreaAccess('admin.finanzas.conciliacion', 'exportar'),
    taxV: context.hasAreaAccess('admin.finanzas.impuestos'), taxE: context.hasAreaAccess('admin.finanzas.impuestos', 'escritura'),
    taxC: context.hasAreaAccess('admin.finanzas.impuestos', 'confirmar'), taxX: context.hasAreaAccess('admin.finanzas.impuestos', 'exportar'),
    budgetC: context.hasAreaAccess('admin.finanzas.presupuesto', 'confirmar'),
    subida: context.hasAccess('subida-precios'), usuarios: context.hasAccess('usuarios') }))
}
function html(path: string, props: Record<string, unknown>, child = createElement('strong', null, 'SYNTHETIC_PROTECTED_CONTENT')) {
  currentPath = path
  return renderToStaticMarkup(createElement(RoleProvider, { ...base, ...props, children:
    createElement('div', null, createElement(Probe), createElement(ProtectedRoute, null, child)) } as any))
}
function denied(path: string, props: Record<string, unknown>) {
  const markup = html(path, props)
  assert.match(markup, /Acceso denegado/)
  assert.doesNotMatch(markup, /SYNTHETIC_PROTECTED_CONTENT/)
  checks++
}
function allowed(path: string, props: Record<string, unknown>) {
  const markup = html(path, props)
  assert.match(markup, /SYNTHETIC_PROTECTED_CONTENT/)
  assert.doesNotMatch(markup, /Acceso denegado/)
  checks++
  return markup
}
assert.equal(mod.exports.pathToAreaCode('/admin/finanzas/conciliar'), 'admin.finanzas.conciliacion')
assert.equal(mod.exports.pathToAreaCode('/admin/finanzas/para-pedir'), 'admin.finanzas.conciliacion')
checks += 2
denied('/admin/clientes', { initialPermissions: [] })
denied('/admin/finanzas/conciliar', { userRole: 'GERENTE', initialPermissions: deniedFinance })
denied('/admin/finanzas/conciliar', { userRole: 'GERENTE', initialPermissions: [] })
allowed('/admin/finanzas/conciliar', { userRole: 'GERENTE', initialPermissions: [], permissionsAdopted: false })
denied('/admin/usuarios', { userRole: 'GERENTE', initialPermissions: [] })
denied('/admin/sistemas', { userRole: 'GERENTE', initialPermissions: [] })
const contacts = [{ codigo: 'admin.crm.contactos', lectura: true, escritura: true, confirmar: false, exportar: false }]
denied('/admin/crm', { initialPermissions: contacts })
allowed('/admin/crm/contactos', { initialPermissions: contacts })
const vOnly = allowed('/admin/finanzas/conciliar', { initialPermissions: readFinance })
assert.match(vOnly, /financeV&quot;:true/)
for (const capability of ['financeE', 'financeC', 'financeX']) assert.match(vOnly, new RegExp(`${capability}&quot;:false`))
checks += 4
const effectiveUser = { id: 100, nombre: 'Area4 Test', email: 'area4@example.test', rol: 'GERENTE', roles: [] }
// Acting cases below keep their final ACL expectations, after the real GET parser.
const unknown = html('/admin/finanzas/conciliar', { userRole: 'GERENTE', initialPermissionsLoaded: false, initialPermissions: [] })
assert.doesNotMatch(unknown, /SYNTHETIC_PROTECTED_CONTENT/)
assert.match(unknown, /subida&quot;:false/)
checks++
const fullFinance = [{ codigo: 'admin.finanzas', lectura: true, escritura: true, confirmar: true, exportar: true }]
denied('/admin/finanzas/impuestos', { initialPermissions: fullFinance })
denied('/admin/finanzas/presupuesto', { initialPermissions: fullFinance })
for (const secondary of [false, true]) {
  const props = { userRole: secondary ? 'VISOR' : 'CONTABILIDAD', userRoles: secondary ? ['CONTABILIDAD'] : [], initialPermissions: fullFinance }
  const tax = allowed('/admin/finanzas/impuestos', props)
  assert.match(tax, /taxV&quot;:true/)
  for (const capability of ['taxE', 'taxC', 'taxX', 'budgetC']) assert.match(tax, new RegExp(`${capability}&quot;:false`))
  checks += 5
  denied('/admin/finanzas/presupuesto', props)
  denied('/admin/finanzas/impuestos', { ...props, initialPermissions: [...fullFinance, { codigo: 'admin.finanzas.impuestos', lectura: false, escritura: false }] })
}
const budget = allowed('/admin/finanzas/presupuesto', { userRole: 'GERENTE', initialPermissions: fullFinance })
assert.match(budget, /budgetC&quot;:false/); checks++
denied('/admin/finanzas/impuestos', { userRole: 'GERENTE', initialPermissions: [] })
allowed('/admin/finanzas/impuestos', { userRole: 'GERENTE', initialPermissions: [], permissionsAdopted: false })
denied('/admin/finanzas/presupuesto', { userRole: 'GERENTE', initialPermissions: [...fullFinance, { codigo: 'admin.finanzas.presupuesto', lectura: false, escritura: false }] })
const ownerBudget = allowed('/admin/finanzas/presupuesto', { userRole: 'SUPER_ADMIN', userId: 3, isArea4Owner: true, initialPermissions: [] })
assert.match(ownerBudget, /budgetC&quot;:true/); checks++
denied('/admin/finanzas/impuestos', { userRole: 'SUPER_ADMIN', initialPermissions: fullFinance })

// Execute the actual provider across successive SSR seeds and acting GET responses.
// React hooks and GET transport are synthetic; no browser or actual HTTP request.
const state: any[] = []
let stateIndex = 0; let effectIndex = 0
const effectDependencies: any[][] = []
let effects: Array<() => unknown> = []
const hookModule: any = { exports: {} }
const providerCode = ts.transpileModule(readFileSync('components/admin/RoleContext.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
// Run the actual Scope module with the same synthetic React hook harness.
// Its context default comes from source; no fabricated false scope hook.
let scopeHookModule: any
const scopeHookCode = ts.transpileModule(readFileSync('components/admin/DraxtonPageScope.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
function providerRequire(name: string): any {
  if (name === '@/lib/area4/login-return') return loginReturn
  if (name === 'react/jsx-runtime') return jsxRuntime
  if (name === 'next/navigation') return { usePathname: () => currentPath }
  if (name === 'react') return {
    createContext: (value: any) => {
      const context: any = { value }
      context.Provider = Object.assign(function SyntheticProvider() { return null }, { context })
      return context
    },
    useContext: (context: any) => context.value,
    useCallback: (callback: any) => callback,
    useState: (initial: any) => {
      const index = stateIndex++
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
      return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useEffect: (callback: () => unknown, dependencies: any[]) => {
      const index = effectIndex++; const previous = effectDependencies[index]
      if (!previous || dependencies.some((value, i) => !Object.is(value, previous[i]))) effects.push(callback)
      effectDependencies[index] = dependencies
    },
  }
  if (name === '@/lib/area4/policy') return policy
  if (name === '@/lib/area4/section-registry') return registry
  if (name === '@/lib/area4/surface-access-contract') return surfaceContract
  if (name === '@/lib/admin-permissions-ssr-contract') return seedContract
  if (name === './sidebar-access-evaluator') return { hasAccess: (input: any) => roleModuleForHooks.hasAccess(input) }
  if (name === '@/lib/area4/draxton-page-contract') return draxtonPageContract
  if (name === './DraxtonPageScope') {
    if (!scopeHookModule) {
      const scoped: any = { exports: {} }
      vm.runInNewContext(scopeHookCode, { module: scoped, exports: scoped.exports, require: providerRequire })
      scopeHookModule = scoped.exports
    }
    return scopeHookModule
  }
  throw new Error(`Unexpected provider module ${name}`)
}
const unexpectedPermissionFetch = (): Promise<any> => { throw new Error('Unexpected real permission fetch in synthetic SSR seed test') }
let permissionFetch: (url: unknown, options: any) => Promise<any> = unexpectedPermissionFetch
vm.runInNewContext(providerCode, {
  module: hookModule, exports: hookModule.exports, require: providerRequire,
  // JSON fixtures share this realm's Object prototype; the source parser stays strict.
  Object, AbortController, setTimeout, clearTimeout,
  fetch: (url: unknown, options: any) => permissionFetch(url, options),
})
function seeded(props: Record<string, unknown>) {
  let tree: any
  for (let pass = 0; pass < 3; pass++) {
    stateIndex = 0; effectIndex = 0; effects = []
    tree = hookModule.exports.RoleProvider({ ...base, userRole: 'CONTABILIDAD', children: null, ...props })
    const pending = effects
    if (!pending.length) break
    for (const effect of pending) effect()
  }
  return tree.props.value
}
const legacySeed = seeded({ initialPermissions: [], permissionsAdopted: false })
assert.equal(legacySeed.hasAccess('finanzas.impuestos'), true); checks++
const adoptedSeed = seeded({ initialPermissions: [], permissionsAdopted: true })
assert.equal(adoptedSeed.tienePermisosGranulares, true); checks++
assert.equal(adoptedSeed.hasAccess('finanzas.impuestos'), false); checks++
const missingMarkerSeed = seeded({ initialPermissions: [], permissionsAdopted: undefined })
assert.equal(missingMarkerSeed.tienePermisosGranulares, true); checks++

const hookProtected: any = { exports: {} }
vm.runInNewContext(code, {
  module: hookProtected, exports: hookProtected.exports,
  require: (name: string) => name === './RoleContext' ? hookModule.exports : providerRequire(name),
})
let protectedChildRenders = 0
function ProtectedChild() {
  protectedChildRenders++
  return createElement('strong', null, 'SYNTHETIC_PROTECTED_CONTENT')
}
function HookProbe() { return probe(hookModule.exports.useRole()) }
function validPermissionResponse(props: Record<string, unknown>) {
  return {
    permisosArea4Vivos: props.permissionsAdopted === true,
    permisos: ((props.initialPermissions || []) as typeof readFinance).map(permission => ({
      areaId: `SYNTHETIC_AREA:${permission.codigo}`, area: { codigo: permission.codigo },
      lectura: permission.lectura, escritura: permission.escritura,
      confirmar: permission.confirmar, exportar: permission.exportar,
    })),
    surfacePermissions: props.initialSurfacePermissions || [],
  }
}
function pendingMarkup(markup: string) {
  assert.match(markup, /animate-spin/)
  assert.doesNotMatch(markup, /Acceso denegado|SYNTHETIC_PROTECTED_CONTENT/)
  assert.equal(protectedChildRenders, 0)
  checks++
}
function pendingContext(context: ReturnType<typeof useRole>, path: string) {
  assert.equal(context.permissionsSnapshotPending, true)
  assert.equal(context.permisosLoaded, false)
  assert.equal(context.permisosError, null)
  assert.equal(context.tienePermisosGranulares, false)
  assert.equal(context.permisosGranulares.length, 0)
  assert.equal(context.surfacePermissions.length, 0)
  assert.equal(context.hasAccess('subida-precios'), false)
  assert.equal(context.hasAreaAccess('admin.finanzas.conciliacion'), false)
  assert.equal(context.hasSurfaceAccess(path), false)
  checks++
}
async function actingHtml(path: string, props: Record<string, unknown>) {
  state.length = 0; effectDependencies.length = 0
  protectedChildRenders = 0
  const merged = { ...base, ...props }
  const cleanups: Array<() => void> = []
  let resolveResponse!: (value: any) => void
  const response = new Promise<any>(resolve => { resolveResponse = resolve })
  let fetches = 0
  permissionFetch = (url, options) => {
    fetches++
    assert.equal(url, `/api/admin/permisos?action=usuario&usuarioId=${(merged.actingUser as typeof effectiveUser).id}`)
    assert.equal(options.cache, 'no-store')
    return response
  }
  function render() {
    stateIndex = 0; effectIndex = 0; effects = []
    const tree = hookModule.exports.RoleProvider({ ...merged, children: null })
    // Publish only the context returned by the actual provider, never a fabricated ACL.
    tree.type.context.value = tree.props.value
    const markup = renderToStaticMarkup(createElement('div', null, createElement(HookProbe),
      createElement(hookProtected.exports.default, null, createElement(ProtectedChild))))
    return { context: tree.props.value as ReturnType<typeof useRole>, markup }
  }
  try {
    pendingMarkup(html(path, props, createElement(ProtectedChild)))
    const first = render()
    pendingContext(first.context, path); pendingMarkup(first.markup)
    assert.equal(fetches, 0); checks++
    const firstEffects = effects
    for (const effect of firstEffects) {
      const cleanup = effect()
      if (typeof cleanup === 'function') cleanups.push(cleanup as () => void)
    }
    const pending = render()
    pendingContext(pending.context, path); pendingMarkup(pending.markup)
    assert.equal(fetches, 1); checks++
    // Same case's grants, including false and empty ACLs; source validates every field.
    resolveResponse({ ok: true, json: async () => validPermissionResponse(merged) })
    await new Promise<void>(resolve => setImmediate(resolve))
    const live = render()
    assert.equal(fetches, 1)
    assert.equal(live.context.isViewingAsUser, true)
    assert.equal(live.context.permissionsSnapshotPending, false)
    assert.equal(live.context.permisosLoaded, true)
    assert.equal(live.context.permisosError, null)
    assert.equal(live.context.hasVerifiedActingSeed, false)
    assert.doesNotMatch(live.markup, /animate-spin/)
    checks++
    return { ...live, childRenders: protectedChildRenders }
  } finally {
    for (const cleanup of cleanups) cleanup()
    permissionFetch = unexpectedPermissionFetch
    state.length = 0; effectDependencies.length = 0; effects = []
  }
}
async function actingAllowed(path: string, props: Record<string, unknown>) {
  const { markup, context, childRenders } = await actingHtml(path, props)
  assert.match(markup, /SYNTHETIC_PROTECTED_CONTENT/)
  assert.doesNotMatch(markup, /Acceso denegado/)
  assert.equal(context.hasAreaAccess(mod.exports.pathToAreaCode(path)), true)
  assert.equal(context.hasSurfaceAccess(path), true)
  assert.equal(childRenders, 1)
  checks++
  return markup
}
async function actingDenied(path: string, props: Record<string, unknown>, denial: 'area' | 'surface' = 'area') {
  const { markup, context, childRenders } = await actingHtml(path, props)
  assert.match(markup, /Acceso denegado/)
  assert.doesNotMatch(markup, /SYNTHETIC_PROTECTED_CONTENT/)
  assert.equal(context.hasAreaAccess(mod.exports.pathToAreaCode(path)), denial === 'surface')
  if (denial === 'surface') assert.equal(context.hasSurfaceAccess(path), false)
  assert.equal(childRenders, 0)
  checks++
}
async function verifyActingAndSurfaces() {
  const acting = await actingAllowed('/admin/finanzas/conciliar', { userRole: 'GERENTE', actingUser: effectiveUser, initialPermissions: readFinance })
  assert.match(acting, /acting&quot;:true/)
  assert.match(acting, /subida&quot;:false/)
  checks += 2
  assert.match(acting, /financeV&quot;:true/)
  for (const capability of ['financeE', 'financeC', 'financeX']) assert.match(acting, new RegExp(`${capability}&quot;:false`))
  checks += 4
  await actingDenied('/admin/subida-precios', { userRole: 'GERENTE', actingUser: effectiveUser, initialPermissions: [] })
  await actingDenied('/admin/sistemas', { userRole: 'GERENTE', actingUser: effectiveUser, initialPermissions: [] })
  await actingDenied('/admin/finanzas/conciliar', { userRole: 'GERENTE', actingUser: effectiveUser, initialPermissions: deniedFinance })
  for (const role of ['GERENTE', 'CONTABILIDAD']) {
    const target = { ...effectiveUser, rol: role }
    await actingDenied('/admin/finanzas/impuestos', { userRole: role, actingUser: target, initialPermissions: fullFinance })
    await actingDenied('/admin/finanzas/presupuesto', { userRole: role, actingUser: target, initialPermissions: fullFinance })
  }
  // Only an in-memory metadata mutation of an existing real page. No handler,
  // account, HTTP request or permanent registry entry is created by these cases.
  const contactPage = registry.area4RegisteredSurface('/admin/crm/contactos', 'page')!
  const pageActions = contactPage.surface.actions as string[]
  pageActions.push('E')
  try {
    const changedPage = registry.area4RegisteredSurface('/admin/crm/contactos', 'page')!
    assert.equal(changedPage.baseline, false); checks++
    const consent = { id: changedPage.id, descriptor: changedPage.descriptor, actions: 'V' }
    const props = { initialPermissions: contacts, initialSurfacePermissions: [consent] }
    denied('/admin/crm/contactos', { initialPermissions: contacts })
    denied('/admin/crm/contactos', { ...props, permissionsAdopted: false, userRole: 'GERENTE' })
    denied('/admin/crm/contactos', { ...props, initialPermissions: [{ codigo: 'admin.crm', lectura: true, escritura: true }] })
    denied('/admin/crm/contactos', { ...props, initialSurfacePermissions: [{ ...consent, descriptor: 'stale' }] })
    denied('/admin/crm/contactos', { ...props, initialSurfacePermissions: [{ ...consent, actions: 'E' }] })
    denied('/admin/crm/contactos', { ...props, initialPermissionsLoaded: true, initialPermissions: [{ ...contacts[0], lectura: false }] })
    allowed('/admin/crm/contactos', props)
    allowed('/admin/crm/contactos', { userRole: 'SUPER_ADMIN', userId: 3, isArea4Owner: true, initialPermissions: [] })
    await actingDenied('/admin/crm/contactos', { userRole: 'SUPER_ADMIN', userId: 3, isArea4Owner: true, actingUser: effectiveUser, initialPermissions: contacts }, 'surface')
    const before = seeded(props)
    assert.equal(before.hasSurfaceAccess('/admin/crm/contactos'), true); checks++
    const revoked = seeded({ ...props, initialSurfacePermissions: [] })
    assert.equal(revoked.hasSurfaceAccess('/admin/crm/contactos'), false); checks++
  } finally { pageActions.pop() }
  console.log(JSON.stringify({ ok: true, checks, evidence: 'REAL_CLIENT_COMPONENTS_SYNTHETIC_SSR_AND_GET_TRANSPORT', browser: false, httpAcceptance: false, databaseWrites: false }))
}
verifyActingAndSurfaces().catch(error => { console.error(error); process.exitCode = 1 })
