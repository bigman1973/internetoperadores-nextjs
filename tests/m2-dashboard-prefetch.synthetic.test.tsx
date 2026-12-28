import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import type { DashboardModel } from '../lib/area4/dashboard-contract'
import { DashboardRetry } from '../components/admin/dashboard/DashboardLoadState'

// Componentes reales con IO explícita. No HTTP/Flight, sesión, BD ni tiempos reales.
const file = 'components/admin/dashboard/DashboardView.tsx'
const source = readFileSync(file, 'utf8')
type LinkCall = { href: string; prefetch: unknown; className: string }

function assertLinksDisabled(text: string, expected: number) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let checked = 0
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(tree) === 'Link') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute)
      const prefetch = attributes.filter(attribute => attribute.name.getText(tree) === 'prefetch')
      assert.equal(prefetch.length, 1, 'cada Link desactiva explícitamente la precarga una sola vez')
      const value = prefetch[0].initializer
      assert.ok(value && ts.isJsxExpression(value) && value.expression?.kind === ts.SyntaxKind.FalseKeyword,
        'ningún Link deja precarga implícita, true o una condición')
      checked++
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.equal(checked, expected, 'se comprueban todos los sitios reales de Link')
}

function render(model: DashboardModel, text = source) {
  const links: LinkCall[] = []
  const exports: Record<string, any> = {}
  const compiled = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText
  runInNewContext(compiled, {
    exports, React,
    require: (name: string) => {
      if (name === 'next/link') return { default: ({ href, prefetch, children, ...props }: any) => {
        links.push({ href, prefetch, className: props.className })
        return React.createElement('a', { href, ...props }, children)
      } }
      if (name === '@/components/io-ui/kit') return {
        IoShell: ({ children }: any) => React.createElement('section', null, children),
        Panel: ({ title, help, children }: any) => React.createElement('section', { 'aria-label': help },
          React.createElement('h2', null, title), children),
      }
      if (name === './DashboardLoadState') return { DashboardRetry }
      if (name === './dashboard.css') return {}
      throw new Error(`Dependencia de Dashboard inesperada: ${name}`)
    },
  })
  const html = renderToStaticMarkup(React.createElement(exports.DashboardView, {
    model, controls: React.createElement('button', { type: 'button' }, 'Control sintético'),
  }))
  return { html, links }
}

// Catorce destinos SINTÉTICOS para ejercitar todas las ramas, no una captura WWW.
const destinations = [
  '/admin/facturacion', '/admin/usuarios', '/admin/finanzas/conciliar', '/admin/rentabilidad',
  '/admin/estado-panel', '/admin/tarifas', '/admin/contratos', '/admin/clientes', '/admin/crm',
  '/admin/finanzas', '/admin/finanzas/tesoreria', '/empleado', '/admin/actualizaciones',
  '/admin/finanzas/facturas-emitidas?mes=2026-12#detalle',
]
function fixture(): DashboardModel {
  return {
    version: 1, role: 'SUPER_ADMIN', roleLabel: 'Superadmin', userName: 'Sintético',
    greeting: 'Hola', dateLabel: '25 de diciembre', month: '2026-12', owner: true,
    acting: false, actorId: 3, notice: 'Fuente no disponible: no se inventan cifras.',
    permissionText: 'Sólo los enlaces del modelo autorizado.',
    kpis: [{ id: 'kpi', sectionKey: 'facturacion', label: 'Dato pendiente', value: 'sin dato', sub: 'Pendiente', href: destinations[0] }],
    columns: [[{
      id: 'rows', sectionKey: 'prueba', title: 'Apartados', help: 'Filas sintéticas', state: 'ready',
      href: destinations[12],
      rows: destinations.slice(1, 12).map((href, index) => ({ badge: 'Pendiente', title: `Destino ${index}`, detail: 'Sin cifra nueva', action: 'Abrir', href })),
    }, {
      id: 'checks', sectionKey: 'prueba', title: 'Comprobaciones', help: 'Checks sintéticos', state: 'ready',
      checks: [{ label: 'Comprobar', detail: 'Revisión pendiente', done: null, href: destinations[13] }],
    }]],
  }
}

function assertRenderedLinksDisabled(links: LinkCall[]) {
  for (const link of links) assert.equal(link.prefetch, false, `sin precarga para ${link.href}`)
}

test('todos los cuatro sitios Link del Dashboard tienen prefetch false', () => {
  assertLinksDisabled(source, 4)
})

test('catorce destinos sintéticos conservan URL/query/hash y desactivan la precarga en los cuatro tipos', () => {
  const model = fixture()
  const before = JSON.stringify(model)
  const { html, links } = render(model)
  assert.equal(links.length, 14)
  assert.deepEqual(links.map(link => link.href).sort(), [...destinations].sort())
  assertRenderedLinksDisabled(links)
  assert.deepEqual([...new Set(links.map(link => link.className))].sort(),
    ['dashboard-item', 'dashboard-check', 'dashboard-panel-link', 'kpi dashboard-kpi'].sort())
  assert.equal(JSON.stringify(model), before, 'el renderer no muta datos, autoridad, enlaces ni orden del DTO')
  assert.match(html, /Fuente no disponible: no se inventan cifras\./)
  assert.match(html, /sin dato/)
  assert.match(html, /Control sintético/)
  assert.match(html, /href="\/admin\/finanzas\/facturas-emitidas\?mes=2026-12#detalle"/)
})

test('un modelo sin enlaces no inventa destinos ni recupera un catálogo de permisos', () => {
  const model = fixture()
  model.owner = false
  model.acting = true
  model.previewingPerson = true
  model.kpis = model.kpis.map(({ href: _href, ...kpi }) => kpi)
  model.columns = model.columns.map(column => column.map(({ href: _href, ...block }) => ({
    ...block,
    rows: block.rows?.map(({ href: _rowHref, ...row }) => row),
    checks: block.checks?.map(({ href: _checkHref, ...check }) => check),
  })))
  const { html, links } = render(model)
  assert.deepEqual(links, [])
  assert.doesNotMatch(html, /href=/)
  assert.match(html, /Destino 0/)
  assert.match(html, /Comprobar/)
  assert.match(html, /sin dato/)
})

test('unavailable, empty y soon mantienen mensajes sin renderizar filas protegidas o fallidas', () => {
  for (const state of ['unavailable', 'empty', 'soon'] as const) {
    const model = fixture()
    model.kpis = []
    model.columns = [[{ ...model.columns[0][0], href: undefined, state, message: 'No se pudo verificar la fuente.' }]]
    const { html, links } = render(model)
    assert.deepEqual(links, [])
    assert.doesNotMatch(html, /Destino 0/)
    assert.match(html, state === 'soon' ? /Próximamente/ : /No se pudo verificar la fuente\./)
  }
})

test('la comprobación falla si se omite o activa la precarga de una fila real', () => {
  const omitted = source.replace(' prefetch={false}', '')
  const enabled = source.replace('prefetch={false}', 'prefetch={true}')
  assert.throws(() => assertLinksDisabled(omitted, 4), /desactiva explícitamente/)
  assert.throws(() => assertLinksDisabled(enabled, 4), /ningún Link deja precarga/)
  assert.throws(() => assertRenderedLinksDisabled(render(fixture(), omitted).links), /sin precarga/)
  assert.throws(() => assertRenderedLinksDisabled(render(fixture(), enabled).links), /sin precarga/)
})

test('barra lateral y cabecera ya desactivadas conservan todos sus Link; SSR no usa Next Link', () => {
  const interactive = readFileSync('components/admin/lazy/InteractiveAdminSidebarMenu.tsx', 'utf8')
  const header = readFileSync('components/admin/AdminHeader.tsx', 'utf8')
  const serverMenu = readFileSync('components/admin/server/AdminSidebarMenu.tsx', 'utf8')
  const sidebar = readFileSync('components/admin/AdminSidebar.tsx', 'utf8')
  assertLinksDisabled(interactive, 2)
  assertLinksDisabled(header, 1)
  assert.doesNotMatch(serverMenu, /from ['"]next\/link['"]|<Link\b/)
  assert.match(serverMenu, /<a href=\{item\.href\}/)
  assert.doesNotMatch(sidebar, /\.prefetch\s*\(/)
  assert.match(sidebar, /router\.push\(destination\.pathname \+ destination\.search \+ destination\.hash\)/)
})
