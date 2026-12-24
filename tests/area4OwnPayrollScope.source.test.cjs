'use strict'
// SYNTHETIC / SOURCE-REAL ONLY. Not executed by this unit. No native OAuth,
// live SQL, network, real cookie/MAC verification, browser or latency evidence.
// Candidate overlay defaults to ../; dependencies and untouched sources come
// from the read-only Stage checkout. Parent may point TEST_ROOT at integration.
const assert = require('node:assert/strict')
const test = require('node:test')
const { readFileSync, existsSync } = require('node:fs')
const { resolve, dirname, join } = require('node:path')
const { createRequire } = require('node:module')
const vm = require('node:vm')
const candidate = process.env.AREA4_A5_TEST_ROOT || resolve(__dirname, '..')
const baseline = process.env.AREA4_A5_SOURCE_ROOT || candidate
const local = createRequire(join(baseline, 'package.json'))
const ts = local('typescript')
const React = local('react')
const jsx = local('react/jsx-runtime')
const { renderToStaticMarkup } = local('react-dom/server')
const sourcePath = rel => existsSync(join(candidate, rel)) ? join(candidate, rel) : join(baseline, rel)
const text = rel => readFileSync(sourcePath(rel), 'utf8')
const baseText = rel => process.env.AREA4_A5_SOURCE_ROOT
  ? readFileSync(join(baseline, rel), 'utf8')
  : require('node:child_process').execFileSync('git', ['show', '0b9ea5a9817b37c3f1eb3e034651841a9f4c6fba:' + rel], { cwd: candidate, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
// M1: reverse only approved exact visual literals; compare the entire remainder.
function withoutM1Presentation(rel) {
  const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures/m1-reviewed-presentation.json'), 'utf8'))
  let result = text(rel)
  assert.ok(Array.isArray(fixture.files[rel]) && fixture.files[rel].length > 0, rel)
  for (const [label, before, after] of fixture.files[rel]) {
    assert.ok(after.length > 0, label)
    assert.equal(result.split(after).length - 1, 1, `${rel}: ${label} must occur exactly once`)
    result = result.replace(after, before)
  }
  return result
}
const plain = value => JSON.parse(JSON.stringify(value))
const trap = name => { throw new Error(`Uninjected dependency/IO: ${name}`) }
const pureModules = new Set([
  'lib/area4/draxton-page-contract.ts', 'lib/impersonation-policy.ts',
  'lib/area4/policy.ts', 'lib/area4/section-registry.ts',
  'lib/renovaciones/registry.ts', 'lib/tesoreria/registry.ts', 'lib/estado-panel/registry.ts',
  'lib/impuestos/auth-permisos.ts', // Existing pure finance helper, no server/auth IO.
  'lib/area4/surface-access-contract.ts', 'lib/admin-permissions-ssr-contract.ts',
  'components/admin/sidebar-access-evaluator.ts', 'components/admin/sidebar-navigation.ts',
  'components/admin/sidebar-active.ts', 'components/admin/DraxtonPageScope.tsx',
  'components/admin/RoleContext.tsx',
])
function loader(react = React) {
  const cache = new Map()
  function actual(rel) {
    if (cache.has(rel)) return cache.get(rel)
    if (!pureModules.has(rel)) return trap(rel)
    const result = compile(rel, name => {
      if (name === 'react') return react
      if (name === 'react/jsx-runtime') return jsx
      const stem = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? join(dirname(rel), name) : null
      if (!stem) return trap(name)
      for (const suffix of ['', '.ts', '.tsx']) if (pureModules.has(stem + suffix)) return actual(stem + suffix)
      return trap(name)
    })
    cache.set(rel, result)
    return result
  }
  return actual
}
function compile(rel, dependency, globals = {}, input = text(rel)) {
  const code = ts.transpileModule(input, { fileName: rel, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, require: dependency,
    Error, Object, Array, JSON, URL, URLSearchParams, Headers, Buffer, Date,
    AbortController, TextEncoder, TextDecoder, console, process: { env: {} },
    fetch: () => trap('fetch'), setTimeout: () => trap('timer'), clearTimeout: () => trap('timer'),
    ...globals,
  }, { filename: rel })
  return module.exports
}
const actual = loader()
const C = actual('lib/area4/draxton-page-contract.ts')
const M = actual('lib/impersonation-policy.ts')
const R = actual('lib/area4/section-registry.ts')
const N = actual('components/admin/sidebar-navigation.ts')
const page = '/empleado/nominas'
const list = '/api/empleado/nominas'
const doc = id => list + '/documento/' + id
const q = input => new URLSearchParams(input)
const expectedPages = [
  '/admin/clientes/ggcc/draxton/actualizaciones', '/admin/clientes/ggcc/draxton/contrato-guardias',
  '/admin/clientes/ggcc/draxton/organigrama', '/admin/clientes/ggcc/draxton/personal',
  '/empleado', '/peticiones', '/empleado/gastos', page,
].sort()
function leaves(entries) {
  const visit = item => [...(!item.containerOnly ? [item.href] : []), ...(item.subitems || []).flatMap(visit)]
  return Array.from(entries).flatMap(entry => entry.children ? entry.children.flatMap(visit) : visit(entry)).sort()
}
function roleRig(acting, overrides = {}, restricted = true) {
  const contexts = []
  const react = { ...React,
    createContext: initial => { const context = React.createContext(initial); contexts.push(context); return context },
    useContext: context => contexts.indexOf(context) === 0 ? restricted : context._currentValue,
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => trap('state update during SSR')],
    useCallback: callback => callback,
    useEffect: () => {}, // SSR snapshot; effects/transport deliberately not run.
  }
  const load = loader(react)
  load('components/admin/DraxtonPageScope.tsx')
  const role = load('components/admin/RoleContext.tsx')
  const target = { id: 5, nombre: 'Synthetic target', email: 'synthetic@example.test', rol: 'VISOR', roles: ['VISOR'] }
  const props = { children: null, userRole: 'VISOR', userRoles: ['VISOR'], userId: 5,
    isArea4Owner: false, initialPermissions: C.DRAXTON_PAGE_GRANTS,
    initialPermissionsLoaded: true, permissionsAdopted: true, initialSurfacePermissions: [],
    initialActingSeedVerified: acting, actingUser: acting ? target : undefined, ...overrides }
  const value = role.RoleProvider(props).props.value
  const menu = N.filterDraxtonSidebarNavigation(N.filterAuthorizedSidebarNavigation('staging',
    value.hasAccess, true, 'ordenado', value.hasSurfaceAccess, { isActing: acting }), restricted, acting)
  return { value, menu }
}
function functionSource(input, name, rel = 'source.ts') {
  const ast = ts.createSourceFile(rel, input, ts.ScriptTarget.Latest, true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(fn, name)
  return fn.getText(ast)
}

test('A5C01 real contract: Own4, existing exact Portal descriptor, no new grants/profile/count/targets', () => {
  assert.deepEqual(plain(C.DRAXTON_OWN_PAGES.map(p => p.path)), ['/empleado', '/peticiones', '/empleado/gastos', page])
  assert.equal(C.DRAXTON_PAGE_ACL_ROWS, 122)
  assert.equal(C.DRAXTON_PAGE_PROFILE, 'area4:draxton-pages:v1')
  assert.deepEqual(plain(C.DRAXTON_PAGE_TARGETS), [5, 7])
  const original = compile('lib/area4/draxton-page-contract.ts', trap, {}, baseText('lib/area4/draxton-page-contract.ts'))
  assert.deepEqual(plain(C.DRAXTON_PAGE_GRANTS), plain(original.DRAXTON_PAGE_GRANTS))
  assert.deepEqual(plain(C.DRAXTON_PAGE_SURFACES), plain(original.DRAXTON_PAGE_SURFACES))
  const grant = C.DRAXTON_PAGE_GRANTS.find(g => g.codigo === 'empleado.portal')
  assert.deepEqual(plain(grant), { codigo: 'empleado.portal', lectura: true, escritura: false, confirmar: false, exportar: false })
  const acl = [...C.DRAXTON_PAGE_GRANTS, ...Array.from({ length: 116 }, (_, i) => ({
    codigo: `synthetic.denied.${i}`, lectura: false, escritura: false, confirmar: false, exportar: false }))]
  assert.equal(C.draxtonExactAcl(acl), true)
  for (const name of ['draxtonExactAcl', 'draxtonStageEnvironment', 'draxtonOwnPermissionsRead'])
    assert.equal(functionSource(text('lib/area4/draxton-page-contract.ts'), name), functionSource(baseText('lib/area4/draxton-page-contract.ts'), name))
  const match = R.area4RegisteredSurface(page, 'page')
  assert.equal(match.surface.path, page); assert.equal(match.section.areaCode, 'empleado.portal')
  assert.equal(match.baseline, true); assert.equal(match.descriptor, match.surface.baselineDescriptor)
})

test('A5C02 real helper: canonical unique offset/default and 0..100000 bounds', () => {
  for (const query of ['', 'offset=0', 'offset=1', 'offset=99999', 'offset=100000'])
    assert.equal(C.draxtonOwnPayrollRequestAllowed(list, 'GET', q(query)), true, query)
  for (const query of ['offset=', 'offset=00', 'offset=01', 'offset=-1', 'offset=100001',
    'offset=1000000', 'offset=1.0', 'offset=1e2', 'offset=%2B1', 'offset=+1', 'offset=1+',
    'offset=0%0A', 'offset=0%0D', 'offset=0&offset=0', 'offset=0&offset=1',
    'Offset=0', 'OFFSET=0', 'page=1', 'limit=50', '_rsc=a', 'as=5', 'usuarioId=5',
    'empleadoId=5', 'targetId=5', 'offset=0&foo=', 'offset=0&as=5'])
    assert.equal(C.draxtonOwnPayrollRequestAllowed(list, 'GET', q(query)), false, query)
})

test('A5C03 real helper: FILEID ASCII length/case preserved, document query zero', () => {
  for (const id of ['ABcd', 'Ab09!_.~-', 'sync', 'mail', 'graph', 'roles', 'config', 'a'.repeat(220), 'a'.repeat(4)]) {
    assert.equal(C.draxtonOwnPayrollRequestAllowed(doc(id), 'GET', q('')), true, id)
    for (const query of ['offset=0', '_rsc=a', 'as=5', 'download=1', 'fileId=ABcd', 'x='])
      assert.equal(C.draxtonOwnPayrollRequestAllowed(doc(id), 'GET', q(query)), false, query)
  }
  for (const id of ['', 'abc', 'a'.repeat(221), 'abcé', 'abc ', 'abc+', 'abc/', '%41Bcd',
    'a%2fb', 'a%252fb', 'ABcd/child', 'ABcd/', 'ABcd\\x', 'ABcd\n', 'ABcd\r', 'ABcd?x=1', 'ABcd#x'])
    assert.equal(C.draxtonOwnPayrollRequestAllowed(doc(id), 'GET', q('')), false, id)
})

test('A5C04 real helper/capability/acting: GET only, no aliases or admin download', () => {
  for (const path of [list, doc('ABcd')]) {
    assert.deepEqual(plain(C.draxtonApiCapability(path, 'GET')), { code: 'empleado.portal', capability: 'lectura' })
    assert.equal(C.draxtonActingReadCode(path), 'empleado.portal')
    assert.equal(C.draxtonActingReadAllows(path, 'GET', q('')), true)
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get']) {
      assert.equal(C.draxtonOwnPayrollRequestAllowed(path, method, q('')), false)
      assert.equal(C.draxtonApiCapability(path, method), null)
      assert.equal(C.draxtonActingReadAllows(path, method, q('')), false)
    }
  }
  for (const path of ['/API/empleado/nominas', '/api/Empleado/nominas', list + '/', list + '/child',
    '/api/empleado/Nominas', '/api/empleado/%6eominas', '/api/empleado//nominas',
    list + '/Documento/ABcd', list + '/download/ABcd', '/api/admin/nominas/download/ABcd',
    '/api/admin/nominas/sync', '/api/empleado/nominas-propuestas', list + '/documento/ABcd/extra']) {
    assert.equal(C.draxtonOwnPayrollRequestAllowed(path, 'GET', q('')), false, path)
    assert.equal(C.draxtonApiCapability(path, 'GET'), null, path)
    assert.equal(C.draxtonActingReadCode(path), null, path)
    assert.equal(C.draxtonActingReadAllows(path, 'GET', q('')), false, path)
  }
})

test('A5C05 real page: exact Own page plus native payroll RSC and closed application query', () => {
  assert.equal(C.draxtonPageAllows(page), true); assert.equal(C.draxtonActingReadCode(page), 'empleado.portal')
  assert.equal(C.draxtonActingReadAllows(page, 'GET', q('')), true)
  assert.equal(C.draxtonActingReadAllows(page, 'GET', q('_rsc=A_1')), true)
  for (const query of ['_rsc=', '_rsc=a&_rsc=b', '_rsc=a&x=', 'as=5', 'offset=0', 'x=']) assert.equal(C.draxtonActingReadAllows(page, 'GET', q(query)), false)
  for (const method of ['HEAD', 'OPTIONS', 'POST']) assert.equal(C.draxtonActingReadAllows(page, method, q('')), false)
  for (const path of [page + '/', page + '/child', '/empleado/Nominas', '/empleado/%6eominas']) {
    assert.equal(C.draxtonPageAllows(path), false); assert.equal(C.draxtonActingReadAllows(path, 'GET', q('')), false)
  }
  for (const path of ['/empleado', '/empleado/gastos', '/peticiones', ...C.DRAXTON_PAGE_SURFACES.map(s => s.path)])
    assert.equal(C.draxtonActingReadAllows(path, 'GET', q('_rsc=A_1')), true, path)
})

test('A5M01 real matrix: only three exact payroll destinations with Portal V and targetOnly', () => {
  for (const [path, query] of [[page, ''], [page, '_rsc=A_1'], [list, 'offset=100000'], [doc('ABcd!_'), '']]) {
    const result = M.impersonationRouteDecision(path, 'GET', q(query), 5)
    assert.equal(result.allowed, true); assert.equal(result.targetOnly, true)
    assert.deepEqual(plain(result.permission), { areas: ['empleado.portal'], required: 'lectura' })
    assert.equal(result.permission.allowLegacyFinanceRole, undefined)
  }
  for (const id of ['sync', 'mail', 'graph', 'roles', 'config']) {
    assert.equal(M.impersonationRouteDecision(doc(id), 'GET').allowed, true, 'opaque FILEID ' + id)
    assert.equal(M.impersonationRouteDecision(doc(id), 'POST').allowed, false)
    assert.equal(M.impersonationRouteDecision(doc(id), 'GET', q('as=5')).allowed, false)
  }
  for (const path of [page, list, doc('ABcd')]) for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get'])
    assert.equal(M.impersonationRouteDecision(path, method).allowed, false)
  for (const [path, query] of [[page, '_rsc=a&_rsc=b'], [page, 'offset=0'], [list, 'offset=01'], [list, 'offset=0&offset=0'],
    [list, 'offset=100001'], [list, 'as=5'], [doc('ABcd'), 'offset=0'], [doc('ABcd'), 'usuarioId=5']])
    assert.equal(M.impersonationRouteDecision(path, 'GET', q(query), 5).allowed, false, path + '?' + query)
  for (const path of [page + '/child', list + '/', list + '/child', doc('ABcd') + '/nested', doc('ABcd\n'),
    '/api/admin/nominas/download/ABcd', '/api/admin/nominas/sync', '/admin/empleados/nominas',
    '/admin/nominas', '/api/empleado/nominas/download/ABcd', '/api/empleado/Nominas'])
    assert.equal(M.impersonationRouteDecision(path, 'GET').allowed, false, path)
})

test('A5M02 real canonical path: FILEID case exception only, raw/normalized equality and no escapes', () => {
  const path = doc('ABcd!_.~-')
  assert.equal(M.canonicalActingPath(path, path), path)
  assert.equal(M.canonicalActingPath(doc('abcd'), doc('abcd')), doc('abcd'))
  for (const [raw, normalized] of [[path, doc('abcd!_.~-')], ['/API/empleado/nominas/documento/ABcd', path],
    [list + '/Documento/ABcd', path], [doc('%41Bcd'), doc('ABcd')], [doc('ABcd') + '/', doc('ABcd') + '/'],
    [doc('ABcd') + '/child', doc('ABcd') + '/child'], ['/admin/Finanzas', '/admin/Finanzas'],
    ['/api/admin/finanzas/facturas/Abcd', '/api/admin/finanzas/facturas/Abcd'],
    ['/api//empleado/nominas/documento/ABcd', path], [doc('ABcd\n'), doc('ABcd\n')]])
    assert.equal(M.canonicalActingPath(raw, normalized), null, raw)
})

test('A5M03 real matrix preserves every established non-payroll rule and core/manual actions', () => {
  const original = compile('lib/impersonation-policy.ts', name => name === './area4/draxton-page-contract' ? C : trap(name), {}, baseText('lib/impersonation-policy.ts'))
  const signature = rules => Array.from(rules, row => ({ ...plain(row), path: String(row.path) }))
  assert.deepEqual(signature(M.IMPERSONATION_ROUTE_MATRIX.filter(r => !r.id.startsWith('employee-payroll-'))), signature(original.IMPERSONATION_ROUTE_MATRIX))
  for (const path of ['/api/admin/nominas/sync', '/api/admin/nominas/download/ABcd', '/api/admin/graph', '/api/empleado/mail', '/api/empleado/nominas/sync'])
    assert.equal(M.isSensitiveImpersonationPath(path), original.isSensitiveImpersonationPath(path), path)
  for (const name of ['evaluateLiveImpersonation', 'targetHasLiveRoutePermission', 'manualMutationAllowed',
    'controlEndpointAllowed', 'ownPermissionReadAllowed', 'nextAuthAllowedDuringImpersonation'])
    assert.equal(functionSource(text('lib/impersonation-policy.ts'), name), functionSource(baseText('lib/impersonation-policy.ts'), name))
  for (const [path, method, query, action] of [
    ['/api/admin/finanzas/modo-facil', 'GET', '', null],
    ['/api/admin/finanzas/conciliar', 'POST', '', 'confirmar_traspasos_propios_manual'],
    ['/api/admin/finanzas/conciliar', 'POST', '', 'automatico'],
    ['/api/admin/actuar-como', 'POST', '', 'salir'], ['/api/empleado/alertas', 'HEAD', '', null],
    ['/api/admin/permisos', 'GET', 'action=usuario&usuarioId=5', null],
  ]) assert.deepEqual(plain(M.impersonationRouteDecision(path, method, q(query), 5, action)), plain(original.impersonationRouteDecision(path, method, q(query), 5, action)))
})

test('A5N01 real RoleProvider + registry + ACL + navigation: acting/native exact eight leaves', () => {
  for (const acting of [false, true]) {
    const rig = roleRig(acting)
    assert.equal(rig.value.hasVerifiedActingSeed, acting)
    assert.equal(rig.value.hasSurfaceAccess(page), true)
    assert.equal(rig.value.hasAccess('empleado.portal'), true)
    assert.deepEqual(leaves(rig.menu), expectedPages)
    assert.deepEqual(plain(rig.menu.map(g => g.name)), ['Clientes', 'Mi espacio'])
    for (const path of ['/empleado/gastos/aprobar', '/empleado/mis-gastos', '/admin/finanzas', '/admin/empleados/nominas'])
      assert.equal(rig.value.hasSurfaceAccess(path), false, path)
  }
})

test('A5N02 real ACL/surface denials run BEFORE whitelist, no synthetic grants', () => {
  for (const acting of [false, true]) {
    const denied = C.DRAXTON_PAGE_GRANTS.map(g => ({ ...g, ...(g.codigo === 'empleado.portal' ? { lectura: false } : {}) }))
    const rig = roleRig(acting, { initialPermissions: denied })
    for (const path of ['/empleado', '/empleado/gastos', page]) assert.ok(!leaves(rig.menu).includes(path))
    assert.equal(leaves(rig.menu).length, 5)
    const good = roleRig(acting)
    const filtered = N.filterAuthorizedSidebarNavigation('staging', good.value.hasAccess, true,
      'ordenado', href => href !== page && good.value.hasSurfaceAccess(href))
    assert.ok(!leaves(N.filterDraxtonSidebarNavigation(filtered, true, acting)).includes(page))
    const empty = N.filterAuthorizedSidebarNavigation('staging', () => false, true, 'ordenado', good.value.hasSurfaceAccess)
    assert.deepEqual(leaves(N.filterDraxtonSidebarNavigation(empty, true)), [])
  }
})

test('A5N03 real initial acting mismatched/unverified snapshot remains closed before effects', () => {
  for (const overrides of [{ userId: 7 }, { initialActingSeedVerified: false }, { initialPermissionsLoaded: false }]) {
    const rig = roleRig(true, overrides)
    assert.equal(rig.value.hasVerifiedActingSeed, false)
    assert.equal(rig.value.hasAccess('empleado.portal'), false)
    assert.equal(rig.value.hasSurfaceAccess(page), false)
    assert.deepEqual(leaves(rig.menu), [])
  }
})

test('A5N04 real limited EmpleadoSidebar SSR: fourth icon valid and no legacy provider/fetch', () => {
  const load = loader()
  const scope = load('components/admin/DraxtonPageScope.tsx')
  const component = compile('components/empleado/EmpleadoSidebar.tsx', name => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return jsx
    if (name === 'next/link' || name === '@heroicons/react/24/outline') return local(name)
    if (name === 'next/navigation') return { usePathname: () => page }
    if (name === 'next-auth/react') return { signOut: () => trap('signOut') }
    if (name === './ImpersonationContext') return { useImpersonation: () => trap('legacy provider') }
    if (name === '@/components/admin/DraxtonPageScope') return scope
    if (name === '@/lib/area4/draxton-page-contract') return C
    return trap(name)
  }).default
  const html = renderToStaticMarkup(React.createElement(scope.DraxtonPageScopeProvider, { restricted: true },
    React.createElement(component, { canAccessAdmin: false, user: { name: 'Synthetic user', email: '', role: 'VISOR' } })))
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).sort()
  assert.deepEqual(hrefs, expectedPages)
  assert.match(html, /<a\b(?=[^>]*\shref="\/empleado\/nominas")(?=[^>]*\saria-current="page")[^>]*>/)
  assert.doesNotMatch(html, /href="\/admin"|Revisar gastos|Imputación|Aprobar Tickets|\/admin\/nominas/)
})

// Shell fixtures inject only request/session/scope/ledger IO. No fake MAC or
// native-auth PASS: this test concerns real layout admission and provider shape.
function shellRig(options = {}) {
  const counts = { token: 0, session: 0, auth: 0, scope: 0, ledger: 0, admin: 0 }
  const sessionId = '00000000-0000-4000-8000-000000000001'
  const token = { id: '5', ...(options.ordinary ? {} : { impersonation: { sessionId } }) }
  const session = options.noSession ? null : { user: { id: '5', userType: options.wrongType ? 'cliente' : 'admin' },
    ...(options.ordinary ? {} : { impersonation: { actorId: '3', targetId: '5', sessionId } }) }
  const scope = options.noScope ? null : { userId: 5, valid: !options.invalidScope, grants: C.DRAXTON_PAGE_GRANTS }
  const context = options.invalidContext ? { status: 'invalid' } : options.absent ? { status: 'absent' } : {
    status: 'valid', context: { method: 'GET', path: page, action: null, actorId: 3, targetId: 5, sessionId, ...(options.context || {}) } }
  const providers = Object.fromEntries(['Session', 'Scope', 'Legacy', 'Sidebar', 'Banner'].map(name => [name, props => props.children]))
  const nativeHeaders = new Headers(options.stale ? { 'x-io-acting-session': sessionId } : {})
  const layout = compile('app/empleado/layout.tsx', name => {
    if (name === 'react/jsx-runtime') return jsx
    if (name === '../../lib/middleware/auth') return { requireAuth: async () => { counts.auth++; return session } }
    if (name === '../../components/empleado/EmpleadoSidebar') return { __esModule: true, default: providers.Sidebar }
    if (name === '../../components/SessionProvider') return { __esModule: true, default: providers.Session }
    if (name === '../../components/admin/mobile/AdminMobileContent') return { __esModule: true, default: props => props.children }
    if (name === '../../components/admin/mobile/admin-shell-mobile.css' || name === '../../components/admin/mobile/admin-content-mobile.css') return {}
    if (name === '../../components/empleado/ImpersonationContext') return { ImpersonationProvider: providers.Legacy }
    if (name === '../../components/empleado/ImpersonationBannerWrapper') return { __esModule: true, default: providers.Banner }
    if (name === '../../lib/prisma') return { __esModule: true, default: Object.freeze({ synthetic: true }) }
    if (name === '../../lib/admin-panel-access') return { canAccessAdminPanel: async () => { counts.admin++; return false } }
    if (name === '../../components/admin/DraxtonPageScope') return { DraxtonPageScopeProvider: providers.Scope }
    if (name === '../../lib/area4/draxton-page-contract') return C
    if (name === '../../lib/area4/draxton-page-server') return {
      readDraxtonPageScope: async (_database, id) => { counts.scope++; assert.equal(id, 5); if (options.scopeError) throw Error('synthetic'); return scope },
      draxtonScopeCapability: (value, code, capability) => value.valid && value.grants.some(g => g.codigo === code && g.lectura && g[capability]),
    }
    if (name === '@/lib/impersonation-context') return { trustedImpersonationContextResolutionFromRequest: async () => context }
    if (name === 'next-auth/jwt') return { getToken: async () => { counts.token++; if (options.decodeError) throw Error('synthetic'); return options.noToken ? null : token } }
    if (name === 'next/headers') return { headers: async () => nativeHeaders, cookies: async () => ({ getAll: () => [{ name: 'native-cookie', value: 'synthetic' }] }) }
    if (name === 'next-auth') return { getServerSession: async () => { counts.session++; return session } }
    if (name === '@/lib/auth') return { authOptions: {} }
    if (name === '@/lib/area4/policy') return { configuredArea4OwnerId: () => 3 }
    if (name === '@/lib/impersonation') return { nextAuthSessionCookieName: () => 'native-cookie', resolveLiveImpersonation: async decoded => {
      counts.ledger++; assert.equal(decoded, token); if (options.ledgerError) throw Error('synthetic')
      return { target: { id: options.liveTarget || 5 }, actor: { id: 3 }, active: { sessionId } }
    } }
    return trap(name)
  }).default
  return { counts, providers, render: () => layout({ children: 'SYNTHETIC_CHILD' }) }
}

test('A5S01 real shell exact payroll acting page: native token/session precede scope, fresh ledger, no legacy provider', async () => {
  const rig = shellRig()
  const tree = await rig.render()
  assert.equal(tree.type, rig.providers.Scope); assert.equal(tree.props.restricted, true)
  assert.equal(tree.props.children.type, rig.providers.Session)
  assert.equal(tree.props.children.props.children.type, 'div')
  assert.deepEqual(rig.counts, { token: 1, session: 1, auth: 0, scope: 1, ledger: 1, admin: 0 })
  const rel = 'app/empleado/layout.tsx'
  assert.equal(withoutM1Presentation(rel).replace("['/empleado', '/empleado/gastos', '/empleado/nominas']", "['/empleado', '/empleado/gastos']"), baseText(rel))
})

test('A5S02 real shell preserves absent/invalid/invalid scope/native credential/ledger and binding denies', async () => {
  for (const options of [{ absent: true }, { invalidContext: true }, { stale: true }, { noToken: true },
    { decodeError: true }, { noSession: true }, { wrongType: true }, { noScope: true },
    { invalidScope: true }, { scopeError: true }, { ledgerError: true }, { liveTarget: 7 },
    ...[{ actorId: 4 }, { targetId: 7 }, { sessionId: 'other' }, { method: 'HEAD' }, { action: 'save' },
      { path: page + '/' }, { path: page + '/child' }, { path: '/peticiones' }].map(context => ({ context }))]) {
    const rig = shellRig(options)
    const tree = await rig.render()
    assert.equal(tree.props.role, 'alert', JSON.stringify(options))
    assert.equal(rig.counts.auth, 0); assert.equal(rig.counts.admin, 0)
  }
  const ordinary = shellRig({ ordinary: true, absent: true })
  const tree = await ordinary.render()
  assert.equal(tree.props.restricted, true); assert.equal(ordinary.counts.auth, 1)
  assert.equal(ordinary.counts.ledger, 0); assert.equal(ordinary.counts.admin, 0)
})

test('A5S03 source scope-only delta: native core untouched; AdminSidebar interceptor exact Own4', () => {
  const rel = 'components/admin/AdminSidebar.tsx'
  assert.equal(withoutM1Presentation(rel).replace("['/empleado', '/peticiones', '/empleado/gastos', '/empleado/nominas']", "['/empleado', '/peticiones', '/empleado/gastos']"), baseText(rel))
  // Compile the ACTUAL arrow function, not copied navigation logic.
  const ast = ts.createSourceFile(rel, text(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let arrow
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'navigateInitialMenu') arrow = node.initializer
    ts.forEachChild(node, visit)
  }
  visit(ast); assert.ok(arrow)
  const pushes = [], closed = []
  class Element { closest() { return this } hasAttribute() { return false } }
  const handler = compile(rel, trap, { Element, window: { location: new URL('https://synthetic.example.test/admin') },
    router: { push: path => pushes.push(path) }, setIsOpen: value => closed.push(value) },
    'exports.navigate = ' + arrow.getText(ast)).navigate
  function click(path, mobile) {
    const anchor = new Element(); anchor.href = new URL(path, 'https://synthetic.example.test').href; anchor.target = ''
    let prevented = false
    handler({ defaultPrevented: false, button: 0, target: anchor, preventDefault: () => { prevented = true } }, mobile)
    return prevented
  }
  assert.equal(click(page, true), true); assert.deepEqual(pushes, [page]); assert.deepEqual(closed, [false])
  for (const path of [page + '/', page + '/child', '/empleado/gastos/aprobar', 'https://foreign.example.test/empleado/nominas']) {
    const count = pushes.length
    assert.equal(click(path, true), false); assert.equal(pushes.length, count)
  }
})
