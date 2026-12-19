import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import * as sidebarActive from '../components/admin/sidebar-active'
import { filterAuthorizedSidebarNavigation, getSidebarNavigation, getEasyOnlySidebarNavigation, isSidebarNavigationGroup, type SidebarNavigationEntry, type SidebarNavigationItem } from '../components/admin/sidebar-navigation'
import AdminSidebarMenu from '../components/admin/server/AdminSidebarMenu'

// No browser, session or database: parse actual SSR HTML and execute the complete
// transpiled AdminSidebar component. Neither its effects nor its matcher are copied.
const source = readFileSync(resolve(process.cwd(), 'components/admin/AdminSidebar.tsx'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const activeCompiled = ts.transpileModule(readFileSync('components/admin/sidebar-active.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
assert.doesNotMatch(activeCompiled, /require\(/, 'el matcher ligero sólo importa tipos; no carga navegación, registro ni iconos')
assert.doesNotMatch(compiled, /require\(["'].*(?:sidebar-navigation|section-registry|AdminSidebarIcon)["']\)/, 'la puerta inicial no carga el catálogo ni iconos')

const htmlEntities: Record<string, string> = {
  '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&#x27;': "'", '&#39;': "'",
}
const decode = (value: string) => value.replace(/&(?:amp|quot|apos|lt|gt|#x27|#39);/g, entity => htmlEntities[entity])
class SyntheticElement {
  children: SyntheticElement[] = []
  parentElement: SyntheticElement | null = null
  attributes = new Map<string, string>()
  constructor(readonly tagName: string) {}
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)) }
  removeAttribute(name: string) { this.attributes.delete(name) }
  hasAttribute(name: string) { return this.attributes.has(name) }
  get href() { return new URL(this.getAttribute('href') || '', 'https://offline.example.test').href }
  get target() { return this.getAttribute('target') || '' }
  get open() { return this.hasAttribute('open') }
  set open(value: boolean) { if (value) this.setAttribute('open', ''); else this.removeAttribute('open') }
  classList = {
    contains: (name: string) => (this.getAttribute('class') || '').split(/\s+/).includes(name),
    toggle: (name: string, force: boolean) => {
      const names = new Set((this.getAttribute('class') || '').split(/\s+/).filter(Boolean))
      if (force) names.add(name); else names.delete(name)
      this.setAttribute('class', [...names].join(' '))
      return force
    },
  }
  private matchesToken(token: string): boolean {
    const match = token.match(/^([\w-]+)?(?:\[([\w-]+)\])?$/)
    assert.ok(match, `selector sintético soportado: ${token}`)
    return (!match[1] || this.tagName === match[1]) && (!match[2] || this.hasAttribute(match[2]))
  }
  private matches(selector: string): boolean {
    const tokens = selector.split(/\s+/)
    if (!this.matchesToken(tokens.pop()!)) return false
    let parent = this.parentElement
    while (tokens.length) {
      const token = tokens.pop()!
      while (parent && !parent.matchesToken(token)) parent = parent.parentElement
      if (!parent) return false
      parent = parent.parentElement
    }
    return true
  }
  querySelectorAll(selector: string): SyntheticElement[] {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)])
  }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null }
  closest(selector: string): SyntheticElement | null {
    return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null
  }
  contains(element: SyntheticElement): boolean { return element === this || this.children.some(child => child.contains(element)) }
}
function parseHtml(html: string) {
  const root = new SyntheticElement('div')
  const stack = [root]
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
  for (const [token] of html.matchAll(/<!--[\s\S]*?-->|<\/?[\w:-]+\b[^>]*>/g)) {
    if (token.startsWith('<!--')) continue
    const tagName = token.match(/^<\/?([\w:-]+)/)![1]
    if (token.startsWith('</')) {
      assert.equal(stack.pop()!.tagName, tagName, 'el DOM sintético conserva la ascendencia del HTML SSR real')
      continue
    }
    const element = new SyntheticElement(tagName)
    const attributeText = token.slice(tagName.length + 1, token.length - 1)
    for (const [, name, quoted, single, bare] of attributeText.matchAll(/([:\w-]+)(?:="([^"]*)"|'([^']*)'|=([^\s>]+))?/g)) {
      element.setAttribute(name, decode(quoted ?? single ?? bare ?? ''))
    }
    element.parentElement = stack.at(-1)!
    element.parentElement.children.push(element)
    if (!voidTags.has(tagName) && !token.endsWith('/>')) stack.push(element)
  }
  assert.equal(stack.length, 1)
  return root
}
const ssrHtml = (navigation: SidebarNavigationEntry[], easyOnly = false, conciliarEnabled = true) => renderToStaticMarkup(React.createElement(AdminSidebarMenu, {
  navigation, user: { name: 'Sintético', email: 'sintetico@example.test', role: 'VISOR' }, easyOnly, conciliarEnabled,
}))
type EffectSlot = { deps: unknown[]; fn: () => void | (() => void); cleanup?: () => void }
function mount(html: string, initialPath: string | null, initialSearch = '', initialOpen = false) {
  let root = parseHtml(html)
  let pathname = initialPath
  let search = initialSearch
  let isOpen = initialOpen
  let hookIndex = 0
  const refs: { current: any }[] = []
  const effects: (EffectSlot | undefined)[] = []
  let pending: number[] = []
  const closes: boolean[] = []
  const pushes: string[] = []
  const setIsOpen = (open: boolean) => { closes.push(open); isOpen = open }
  const listeners = new Map<string, (event: any) => void>()
  const document = {
    body: { style: { overflow: '' } },
    addEventListener: (name: string, fn: (event: any) => void) => listeners.set(name, fn),
    removeEventListener: (name: string, fn: (event: any) => void) => { if (listeners.get(name) === fn) listeners.delete(name) },
  }
  const requested: string[] = []
  let dynamicLoads = 0
  const exports: Record<string, any> = {}
  runInNewContext(compiled, { exports, URL, Element: SyntheticElement, document,
    window: { location: new URL('https://offline.example.test/admin') },
    require: (id: string) => {
      requested.push(id)
      if (id === 'react/jsx-runtime') return jsxRuntime
      if (id === 'react') return {
        useRef: (initial: unknown) => {
          const index = hookIndex++
          return refs[index] ?? (refs[index] = { current: initial })
        },
        useEffect: (fn: EffectSlot['fn'], deps: unknown[]) => {
          const index = hookIndex++
          const previous = effects[index]
          if (!previous || deps.some((value, offset) => !Object.is(value, previous.deps[offset]))) pending.push(index)
          effects[index] = { fn, deps, cleanup: previous?.cleanup }
        },
      }
      if (id === 'next/dynamic') return { default: (_loader: unknown) => { dynamicLoads++; return () => null } }
      if (id === 'next/navigation') return { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(search), useRouter: () => ({ push: (href: string) => pushes.push(href) }) }
      if (id === './RoleContext') return { useRole: () => ({ isViewingAs: false, isViewingAsUser: false, permisosGranulares: [], surfacePermissions: [], permisosLoaded: true, effectiveUserId: 42 }) }
      if (id === './AdminSidebarContext') return { useSidebar: () => ({ isOpen, setIsOpen }) }
      if (id === './sidebar-access-evaluator') return { permissionSignature: () => '' }
      if (id === '@/lib/area4/surface-access-contract') return { area4SurfacePermissionSignature: () => '' }
      if (id === './sidebar-active') return sidebarActive
      if (id === './presentation/AdminSidebarPlaceholder') return { AdminSidebarPlaceholder: () => null }
      throw new Error(`Dependencia inicial inesperada (catálogo/lazy no autorizado): ${id}`)
    },
  })
  let gate: any
  let initialMenu: React.ReactNode = React.createElement('div', { 'data-synthetic-seed': true })
  function render(nextPath = pathname, nextSearch = search, replaceSeed = false) {
    pathname = nextPath
    search = nextSearch
    if (replaceSeed) initialMenu = React.createElement('div', { 'data-synthetic-seed': true })
    hookIndex = 0
    pending = []
    gate = exports.default({ user: { name: 'Sintético', email: 'sintetico@example.test' }, initialMenu,
      initialMenuMode: 'seed', initialPermissionSignature: '::' })
    const attach = (node: any) => {
      if (!node || typeof node !== 'object') return
      if (node.props?.ref) node.props.ref.current = root
      React.Children.forEach(node.props?.children, attach)
    }
    attach(gate)
    for (const index of pending) {
      const slot = effects[index]!
      slot.cleanup?.()
      const cleanup = slot.fn()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
    return gate
  }
  render()
  return {
    get root() { return root }, closes, pushes, document, listeners, requested,
    get dynamicLoads() { return dynamicLoads }, render,
    replaceHtml: (nextHtml: string) => { root = parseHtml(nextHtml); render(pathname, search, true) },
    replayEffects: () => { for (const slot of effects) if (slot) { slot.cleanup?.(); const cleanup = slot.fn(); slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined } },
    click: (target: SyntheticElement, overrides: Record<string, unknown> = {}) => {
      let prevented = false
      gate.props.children[0].props.onClick({ target, defaultPrevented: false, button: 0,
        preventDefault: () => { prevented = true }, ...overrides })
      return prevented
    },
  }
}
const anchors = (root: SyntheticElement) => root.querySelector('nav')?.querySelectorAll('a[href]') ?? []
const currentLinks = (root: SyntheticElement) => anchors(root).filter(anchor => anchor.getAttribute('aria-current') === 'page')
const currentHref = (root: SyntheticElement) => currentLinks(root)[0]?.getAttribute('href')
const openLabels = (root: SyntheticElement) => root.querySelectorAll('details').filter(group => group.open)
  .map(group => group.getAttribute('data-admin-sidebar-group') || group.getAttribute('data-admin-sidebar-item'))
function assertMarking(root: SyntheticElement, href: string | null, groups: string[], context = '') {
  const nav = root.querySelector('nav')!
  const links = nav.querySelectorAll('a[href]')
  const current = links.filter(anchor => anchor.getAttribute('aria-current') === 'page')
  assert.equal(current.length, href === null ? 0 : 1, `${context}: un único enlace actual`)
  assert.equal(current[0]?.getAttribute('href'), href ?? undefined, context)
  assert.deepEqual(openLabels(root), groups, `${context}: únicamente ascendencia real`)
  for (const anchor of links) {
    const active = anchor === current[0]
    assert.equal(anchor.classList.contains('bg-orange-50'), active, `${context}: fondo`)
    assert.equal(anchor.classList.contains('text-orange-600'), active, `${context}: color activo`)
    assert.equal(anchor.classList.contains('text-gray-700'), !active, `${context}: se limpia color anterior`)
  }
  for (const logo of root.querySelectorAll('a[href]').filter(anchor => !nav.contains(anchor))) {
    assert.equal(logo.getAttribute('aria-current'), null, 'el logo nunca compite con el enlace del nav')
    assert.equal(logo.classList.contains('bg-orange-50'), false)
  }
}
function rows(navigation: readonly SidebarNavigationEntry[]) {
  const result: { item: SidebarNavigationItem; depth: number; groups: string[] }[] = []
  const visit = (item: SidebarNavigationItem, parents: string[], depth: number) => {
    const groups = item.collapsible && item.subitems?.length ? [...parents, item.name] : parents
    if (!item.containerOnly) result.push({ item, depth, groups })
    item.subitems?.forEach(child => visit(child, groups, depth + 1))
  }
  navigation.forEach(entry => isSidebarNavigationGroup(entry)
    ? entry.children.forEach(child => visit(child, [entry.name], 0)) : visit(entry, [], 0))
  return result
}
const draxtonRoot = '/admin/clientes/ggcc/draxton'
const financeDraxton = '/admin/finanzas/clientes/ggcc-draxton'
for (const presentation of ['historico', 'agrupado'] as const) {
  const tree = getSidebarNavigation('staging', true, presentation)
  const html = ssrHtml(tree)
  const clientGroup = presentation === 'agrupado' ? 'Clientes y contratos' : 'Clientes'
  const commercialGroup = presentation === 'agrupado' ? 'Comercial' : 'CRM'
  const mounted = mount(html, draxtonRoot, 'segmento=PARTICULAR')
  assertMarking(mounted.root, draxtonRoot, [clientGroup, 'GGCC Draxton'], `${presentation}: reproducción Draxton`)
  assert.equal(mounted.closes.length, 0, 'no pierde un clic recibido en el primer montaje')
  const particulars = anchors(mounted.root).find(anchor => anchor.getAttribute('href')?.includes('segmento=PARTICULAR'))!
  assert.equal(particulars.getAttribute('aria-current'), null, 'query de lista no posee rutas hijas')
  const rootItem = rows(tree).find(row => row.item.href === draxtonRoot)!.item
  for (const item of [rootItem, ...rootItem.subitems!]) {
    for (const path of [item.href, `${item.href}/detalle/42`]) {
      mounted.render(path, 'segmento=PARTICULAR')
      assertMarking(mounted.root, item.href, [clientGroup, 'GGCC Draxton'], `${presentation}: ${path}`)
    }
  }
  mounted.render(financeDraxton, '')
  assertMarking(mounted.root, financeDraxton, [clientGroup, 'GGCC Draxton'], 'Finanzas Draxton no abre Finanzas')
  const draxtonDetails = mounted.root.querySelectorAll('details').find(group => group.getAttribute('data-admin-sidebar-item') === 'GGCC Draxton')!
  const commercialDetails = mounted.root.querySelectorAll('details').find(group => group.getAttribute('data-admin-sidebar-group') === commercialGroup)!
  draxtonDetails.open = false
  commercialDetails.open = true
  mounted.render(financeDraxton, '', true)
  mounted.replayEffects()
  assert.equal(draxtonDetails.open, false, 'misma ruta: respeta cierre manual, incluso replay/semilla nueva con mismo DOM')
  assert.equal(commercialDetails.open, true, 'misma ruta: conserva expansión manual')
  mounted.render('/admin/clientes', 'segmento=PARTICULAR')
  assertMarking(mounted.root, '/admin/clientes?segmento=PARTICULAR', [commercialGroup], 'cambio de rama cierra Clientes/Draxton')
  for (const query of ['', 'pagina=2', 'segmento=EMPRESA', 'segmento=particular', 'segmento=', 'otro=PARTICULAR', 'segmento=EMPRESA&segmento=PARTICULAR']) {
    mounted.render('/admin/clientes', query)
    assertMarking(mounted.root, '/admin/clientes', [clientGroup], `negativo Particulares: ${query}`)
    const list = rows(tree).find(row => row.item.name === 'Todos los clientes')!
    assert.equal(Number(currentLinks(mounted.root)[0].getAttribute('data-admin-sidebar-depth')), list.depth, 'el duplicado padre cede a Todos los clientes')
  }
  for (const query of ['segmento=PARTICULAR', 'pagina=2&segmento=%50ARTICULAR', 'segmento=PARTICULAR&orden=nombre']) {
    mounted.render('/admin/clientes', query)
    assertMarking(mounted.root, '/admin/clientes?segmento=PARTICULAR', [commercialGroup], `query reactiva en misma pathname: ${query}`)
  }
  mounted.render('/admin')
  assertMarking(mounted.root, '/admin', presentation === 'agrupado' ? ['Inicio'] : [], 'Inicio, no logo')
  mounted.render('/admin/asistente/ruta-no-listada')
  assertMarking(mounted.root, presentation === 'historico' ? null : '/admin/asistente', presentation === 'historico' ? [] : ['Comercial'], 'exact SSR')
  mounted.render('/admin/no-menu-sintetico')
  assertMarking(mounted.root, null, [], 'ruta sin menú limpia todos los marcados y ramas')
  const onlyChild = `${draxtonRoot}/informes`
  const filtered = filterAuthorizedSidebarNavigation('staging', () => true, true, presentation, href => href === onlyChild)
  const filteredHtml = ssrHtml(filtered)
  mounted.replaceHtml(filteredHtml)
  mounted.render(onlyChild)
  assertMarking(mounted.root, onlyChild, [clientGroup, 'GGCC Draxton'], 'contenedor sin link sigue abriendo hijo')
  assert.ok(!anchors(mounted.root).some(anchor => anchor.getAttribute('href') === draxtonRoot))
  mounted.render(draxtonRoot)
  assertMarking(mounted.root, null, [], 'contenedor no autorizado nunca se marca')
  mounted.replaceHtml(ssrHtml([]))
  assertMarking(mounted.root, null, [], 'árbol vacío no infiere enlaces')
  assert.equal(mounted.dynamicLoads, 1, 'sólo declara el lazy; nunca ejecuta el loader')
}

// Exhaust the visible links of the preserved main registry in every environment
// and presentation. These are synthetic projections, not route-access grants.
let checkedVisibleHrefs = 0
let expectedVisibleHrefs = 0
for (const presentation of ['historico', 'agrupado'] as const) {
  for (const [environment, conciliarEnabled] of [['staging', true], ['staging', false], ['production', false], [null, false]] as const) {
    const navigation = filterAuthorizedSidebarNavigation(environment, () => true, conciliarEnabled, presentation, () => true)
    const before = JSON.stringify(navigation)
    const candidates = rows(navigation)
    const visibleHrefs = new Set(candidates.map(row => row.item.href))
    assert.ok(visibleHrefs.size > 0, `${presentation}/${environment}/${conciliarEnabled}: matriz main no vacía`)
    expectedVisibleHrefs += visibleHrefs.size
    const mounted = mount(ssrHtml(navigation), '/admin/no-menu-sintetico')
    for (const href of visibleHrefs) {
      const [pathname, search = ''] = href.split('?')
      const expected = candidates.filter(row => row.item.href === href).sort((a, b) => b.depth - a.depth)[0]
      const context = `${presentation}/${environment}/${conciliarEnabled}: ${href}`
      for (const query of [search, [search, 'pagina=2&orden=nombre'].filter(Boolean).join('&')]) {
        mounted.render(pathname, query)
        assertMarking(mounted.root, href, expected.groups, context)
        const selected = currentLinks(mounted.root)[0]
        assert.equal(Number(selected.getAttribute('data-admin-sidebar-depth')), expected.depth, 'profundidad SSR real')
        assert.equal(selected.getAttribute('data-admin-sidebar-exact') === 'true', !!expected.item.exact, 'exact SSR real')
      }
      mounted.render(`${pathname}-no-es-esta-pagina`, search)
      assert.notEqual(currentHref(mounted.root), href, `${context}: negativo de límite de segmento`)
      assert.notEqual(currentHref(mounted.root), '/admin', 'el root no absorbe descendientes')
      const isolated = mount(ssrHtml([{ ...expected.item, subitems: undefined }]), `${pathname}/detalle-sintetico/42`, search)
      const matchesDetail = !expected.item.exact && pathname !== '/admin' && !search
      assert.equal(currentHref(isolated.root), matchesDetail ? href : undefined, `${context}: exact/query no absorben detalle`)
      if (matchesDetail) {
        mounted.render(`${pathname}/detalle-sintetico/42`, search)
        assertMarking(mounted.root, href, expected.groups, `${context}: detalle`)
      }
      checkedVisibleHrefs++
    }
    assert.equal(JSON.stringify(navigation), before, 'el efecto no altera árbol, autorización ni URLs')
  }
}
assert.equal(checkedVisibleHrefs, expectedVisibleHrefs, 'cada href de la matriz main se comprueba, sin importar el cardinal de staging')
for (const conciliarEnabled of [true, false]) {
  const navigation = getEasyOnlySidebarNavigation('staging', conciliarEnabled)
  const href = conciliarEnabled ? '/admin/finanzas/conciliar' : '/admin/finanzas/modo-facil'
  const mounted = mount(ssrHtml(navigation, true, conciliarEnabled), href)
  assertMarking(mounted.root, href, [], 'Modo fácil: sólo enlace nav, no logo idéntico')
}

// Multiple query requirements and stable sibling ties also run through SSR DOM.
const make = (name: string, href: string, extra: Partial<SidebarNavigationItem> = {}): SidebarNavigationItem => ({ name, href, icon: 'users', ...extra })
const plain = make('Todos', '/admin/clientes')
const particular = make('Particulares', '/admin/clientes?segmento=PARTICULAR')
const filtered = make('Activos', '/admin/clientes?segmento=PARTICULAR&estado=ACTIVO')
const queryMounted = mount(ssrHtml([plain, particular, filtered, make('Duplicado', filtered.href)]), plain.href, 'estado=ACTIVO&segmento=PARTICULAR&pagina=2')
assertMarking(queryMounted.root, filtered.href, [])
assert.equal(anchors(queryMounted.root).indexOf(currentLinks(queryMounted.root)[0]), 2, 'empate entre hermanos conserva orden')
queryMounted.render(plain.href, 'estado=INACTIVO&segmento=PARTICULAR')
assertMarking(queryMounted.root, particular.href, [])

// Existing overlay/hydration regression now executes the actual component too.
const overlay = mount('', '/admin/finanzas/conciliar', '', true)
assert.deepEqual(overlay.closes, [], 'primer montaje conserva overlay abierto')
assert.equal(overlay.document.body.style.overflow, 'hidden')
overlay.render('/admin/finanzas/conciliar')
assert.deepEqual(overlay.closes, [], 'la misma ruta no cierra overlay')
overlay.render('/admin/finanzas/para-pedir')
assert.deepEqual(overlay.closes, [false], 'navegación real cierra overlay')
overlay.render()
assert.equal(overlay.document.body.style.overflow, '')
const unknown = mount('', null)
unknown.render('/admin/finanzas/conciliar')
assert.deepEqual(unknown.closes, [], 'resolver el pathname por primera vez no se considera navegación')
const escape = mount('', '/admin', '', true)
escape.listeners.get('keydown')!({ key: 'Escape' })
assert.deepEqual(escape.closes, [false], 'Escape sigue cerrando el overlay')

const navigationClick = mount(ssrHtml([make('Query', '/admin/clientes?segmento=PARTICULAR#vista')]), '/admin')
const link = anchors(navigationClick.root)[0]
assert.equal(navigationClick.click(link), true)
assert.deepEqual(navigationClick.pushes, ['/admin/clientes?segmento=PARTICULAR#vista'], 'router conserva URL/query/hash y no prefetch')
assert.equal(navigationClick.click(link, { ctrlKey: true }), false, 'clic modificado conserva navegación nativa')
link.setAttribute('target', '_blank')
assert.equal(navigationClick.click(link), false)
link.removeAttribute('target')
link.setAttribute('download', '')
assert.equal(navigationClick.click(link), false)
link.removeAttribute('download')
link.setAttribute('href', 'https://external.example.test/admin')
assert.equal(navigationClick.click(link), false, 'URL externa no es interceptada')

const header = readFileSync(resolve(process.cwd(), 'components/admin/AdminHeader.tsx'), 'utf8')
assert.match(header, /const \[menuReady, setMenuReady\] = useState\(false\)/)
assert.match(header, /useEffect\(\(\) => \{ setMenuReady\(true\) \}, \[\]\)/)
assert.match(header, /disabled=\{!menuReady\}/)
assert.match(header, /aria-busy=\{!menuReady\}/)
assert.doesNotMatch(header, /if \(!menuReady\) return/, 'no se oculta encabezado ni contenido SSR')
console.log(`admin sidebar actual transpiled desktop effects: query/exact/depth, Draxton/Finanzas ancestry, branch cleanup, manual expansion, native URLs, overlay and lightweight imports: ok (${checkedVisibleHrefs} visible href/environment/presentation cases; synthetic only)`)

// Original main hydration/header oracles remain intact beside the full VM harness.
function assertOriginalMainHydrationRegression() {
  const match = source.match(/useEffect\(\(\) => \{([\s\S]*?)\}, \[pathname, setIsOpen\]\)/)
  assert.ok(match, 'existe el efecto real de cierre por cambio de ruta')
  // Se ejecuta el cuerpo real, no una implementación duplicada de la transición.
  const body = match![1].slice(match![1].lastIndexOf('if (previousPath.current'))
  const effect = new Function('previousPath', 'pathname', 'setIsOpen', body)
  const previous = { current: '/admin/finanzas/conciliar' as string | null }
  const calls: boolean[] = []
  const close = (open: boolean) => calls.push(open)
  effect(previous, '/admin/finanzas/conciliar', close)
  assert.deepEqual(calls, [], 'no pierde un clic recibido durante el primer montaje')
  effect(previous, '/admin/finanzas/conciliar', close)
  assert.deepEqual(calls, [], 'no se cierra por volver a evaluar la misma ruta')
  effect(previous, '/admin/finanzas/para-pedir', close)
  assert.deepEqual(calls, [false], 'una navegación real sí cierra el overlay')
  assert.equal(previous.current, '/admin/finanzas/para-pedir')
  const unknown = { current: null }
  effect(unknown, '/admin/finanzas/conciliar', close)
  assert.deepEqual(calls, [false], 'resolver por primera vez el pathname no se considera navegación')
  const header = readFileSync(resolve(process.cwd(), 'components/admin/AdminHeader.tsx'), 'utf8')
  assert.match(header, /const \[menuReady, setMenuReady\] = useState\(false\)/)
  assert.match(header, /useEffect\(\(\) => \{ setMenuReady\(true\) \}, \[\]\)/)
  assert.match(header, /disabled=\{!menuReady\}/)
  assert.match(header, /aria-busy=\{!menuReady\}/)
  assert.doesNotMatch(header, /if \(!menuReady\) return/, 'no se oculta el encabezado ni el contenido SSR')
  console.log('admin sidebar initial hydration click and navigation close: ok')
}
assertOriginalMainHydrationRegression()
