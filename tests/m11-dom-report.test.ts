import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { buildSafeReport } from '../lib/m11/report-model'

/**
 * No undeclared repo dependency: DOM cases are explicitly opt-in.
 * npm install --prefix /tmp/m11-dom-qa --no-package-lock --ignore-scripts jsdom@26.1.0
 * M11_DOM_QA_PATH=/tmp/m11-dom-qa pnpm exec tsx --test tests/m11-dom-report.test.ts
 * Without M11_DOM_QA_PATH only the dependency-free path contract runs; DOM cases SKIP.
 * jsdom tests CSS/ARIA/tree visibility, not browser layout, media print or PDF pagination.
 */
const qaPath = process.env.M11_DOM_QA_PATH
if (qaPath && !isAbsolute(qaPath)) throw new Error('M11_DOM_QA_PATH debe ser una ruta absoluta al directorio QA externo.')
const JSDOM = qaPath ? createRequire(resolve(qaPath, 'package.json'))('jsdom').JSDOM : undefined
const source = readFileSync(new URL('../lib/m11/dom-report.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const exportsFor = (globals: Record<string, unknown>) => {
  const exports: Record<string, unknown> = {}
  runInNewContext(compiled, { exports, URL, ...globals, require: (id: string) => { throw new Error(`Dependencia DOM inesperada: ${id}`) } })
  return exports as typeof import('../lib/m11/dom-report')
}
function fixture(t: TestContext, html: string) {
  const dom = new JSDOM(`<!doctype html><html><head><style>.css-hidden{display:none}.css-invisible{visibility:hidden}.css-collapsed{visibility:collapse}</style></head><body><main id="report">${html}</main></body></html>`, { url: 'https://panel.example.test/admin/clientes' })
  t.after(() => dom.window.close())
  const { window } = dom
  const api = exportsFor({ NodeFilter: window.NodeFilter, HTMLDetailsElement: window.HTMLDetailsElement, HTMLSelectElement: window.HTMLSelectElement })
  const root = window.document.getElementById('report') as HTMLElement
  const capture = (extra: Partial<Parameters<typeof api.capturePanelReport>[1]> = {}) => api.capturePanelReport(root, {
    title: 'Vista autorizada', path: '/admin/clientes', url: window.location.href, printedBy: 'Técnico sintético', canReadPayroll: false, ...extra,
  })
  const safe = (extra: Partial<Parameters<typeof api.capturePanelReport>[1]> = {}) => buildSafeReport(capture(extra), { canRead: true, canExport: true, canReadPayroll: extra.canReadPayroll === true })
  return { api, root, window, capture, safe }
}
const domTest = (name: string, fn: (t: TestContext) => void) => test(name, { skip: !JSDOM && 'DOM opt-in: establece M11_DOM_QA_PATH al directorio externo con jsdom@26.1.0' }, fn)
const json = (value: unknown) => JSON.parse(JSON.stringify(value))

test('M11 DOM: clases de informe por ruta con límite de segmento', () => {
  const api = exportsFor({})
  for (const [path, kind] of [
    ['/admin/finanzas/cierre-mes', 'monthly-close'], ['/admin/finanzas/cierres/2026', 'monthly-close'],
    ['/admin/finanzas/tesoreria', 'treasury'], ['/admin/finanzas/rentabilidad', 'client-profitability'],
    ['/admin/clientes/123/ficha', 'client-file'], ['/admin/estado-panel', 'panel-status'],
    ['/admin/finanzas/tesoreria-no', 'generic'], ['/admin/clientes', 'generic'],
  ]) assert.equal(api.reportKindForPath(path), kind, path)
})

domTest('M11 DOM: hidden, aria-hidden y CSS oculto no se capturan; offscreen sí', t => {
  const { root, api, capture } = fixture(t, `<h1>Actual</h1><p>VISIBLE</p><div hidden><p>HIDDEN_ATTR</p></div><div aria-hidden="true"><p>HIDDEN_ARIA</p></div><div class="css-hidden"><p>HIDDEN_DISPLAY</p></div><div class="css-invisible"><p>HIDDEN_VISIBILITY</p></div><div class="css-collapsed"><p>HIDDEN_COLLAPSE</p></div><p id="offscreen" style="position:absolute;top:12000px">OFFSCREEN_CARGADO</p><table><thead><tr><th>Cliente</th></tr></thead><tbody><tr style="position:absolute;top:14000px"><td>FILA_OFFSCREEN</td></tr><tr hidden><td>FILA_OCULTA</td></tr></tbody></table>`)
  assert.equal(api.reportElementVisible(root.querySelector('#offscreen')!, root), true)
  const output = JSON.stringify(capture())
  assert.match(output, /VISIBLE/)
  assert.match(output, /OFFSCREEN_CARGADO/)
  assert.match(output, /FILA_OFFSCREEN/)
  assert.doesNotMatch(output, /HIDDEN_|FILA_OCULTA/)
})

domTest('M11 DOM: pestañas ocultas y details cerrados no aportan datos', t => {
  const { root, api, capture } = fixture(t, `<button role="tab" aria-selected="true">Activa</button><section role="tabpanel"><p>TAB_ACTIVA</p></section><section role="tabpanel" aria-hidden="true"><p>TAB_CERRADA</p><table><tr><th>Oculta</th></tr><tr><td>TAB_TABLA_SECRETA</td></tr></table></section><details><summary id="summary">Resumen cerrado</summary><p>DETAIL_CERRADO</p></details><details open><summary>Abierto</summary><p>DETAIL_ABIERTO</p></details>`)
  assert.equal(api.reportElementVisible(root.querySelector('#summary')!, root), true)
  const output = JSON.stringify(capture())
  assert.match(output, /TAB_ACTIVA|DETAIL_ABIERTO/)
  assert.match(output, /Vista: Activa/)
  assert.doesNotMatch(output, /TAB_CERRADA|TAB_TABLA_SECRETA|DETAIL_CERRADO/)
})

domTest('M11 DOM: controles, diálogos, tooltips y estado de formulario no son texto del informe', t => {
  const { root, api, capture } = fixture(t, `<p>Texto <strong>público</strong></p><div data-m11-controls><p>TOOLBAR_PRIVATE</p></div><div data-m11-print-document><p>OLD_PRINT_PRIVATE</p></div><div data-report-exclude><p>EXCLUDED_PRIVATE</p></div><div role="dialog"><p>DIALOG_PRIVATE</p></div><div role="tooltip"><p>TOOLTIP_PRIVATE</p></div><p>Cuenta <input type="password" value="PW_SECRET" data-io-report-filter aria-label="Contraseña"><textarea>TEXTAREA_PRIVATE</textarea><select><option>SELECT_PRIVATE</option></select></p><script>SCRIPT_PRIVATE</script><template><p>TEMPLATE_PRIVATE</p></template>`)
  assert.equal(api.reportVisibleText(root.querySelector('p')!, root, false), 'Texto público')
  assert.doesNotMatch(JSON.stringify(capture()), /TOOLBAR_PRIVATE|OLD_PRINT_PRIVATE|EXCLUDED_PRIVATE|DIALOG_PRIVATE|TOOLTIP_PRIVATE|PW_SECRET|TEXTAREA_PRIVATE|SCRIPT_PRIVATE|TEMPLATE_PRIVATE/)
})

domTest('M11 DOM: filtros permitidos de URL y controles visibles; password/token no son filtros', t => {
  const { root, api } = fixture(t, `<label>Mes <input type="month" value="2026-12"></label><select aria-label="Estado"><option value="paid" selected>Pagado</option></select><input type="password" value="PASSWORD_PRIVATE" data-io-report-filter aria-label="Contraseña"><input type="search" value="HIDDEN_SEARCH" hidden><div role="dialog"><input type="search" value="DIALOG_SEARCH"></div><div data-m11-controls><input type="search" value="TOOLBAR_SEARCH"></div>`)
  const filters = api.captureReportFilters(root, 'https://panel.example.test/admin/clientes?mes=2026-12&cliente=ACME&password=QUERY_PRIVATE&token=TOKEN_PRIVATE&api_key=KEY_PRIVATE')
  assert.ok(filters.includes('mes: 2026-12'))
  assert.ok(filters.includes('cliente: ACME'))
  assert.ok(filters.includes('Mes: 2026-12'))
  assert.ok(filters.includes('Estado: Pagado'))
  assert.doesNotMatch(JSON.stringify(filters), /PASSWORD_PRIVATE|QUERY_PRIVATE|TOKEN_PRIVATE|KEY_PRIVATE|HIDDEN_SEARCH|DIALOG_SEARCH|TOOLBAR_SEARCH/)
})

domTest('M11 DOM: filtros bajo data-report-exclude y etiquetas secretas se excluyen', t => {
  const { root, api } = fixture(t, `<div data-report-exclude><input type="search" value="EXCLUDED_FILTER_SECRET" aria-label="Buscar"></div><input type="search" data-io-report-filter aria-label="API token" value="CREDENTIAL_SECRET"><select data-io-report-filter aria-label="Contraseña"><option selected>PASSWORD_SELECT_SECRET</option></select><input type="search" value="ACME" aria-label="Cliente">`)
  const filters = api.captureReportFilters(root, 'https://panel.example.test/admin/clientes')
  assert.ok(filters.includes('Cliente: ACME'))
  assert.doesNotMatch(JSON.stringify(filters), /EXCLUDED_FILTER_SECRET|CREDENTIAL_SECRET|PASSWORD_SELECT_SECRET/)
})

domTest('M11 DOM: un aria-current oculto no se convierte en filtro Vista vacío', t => {
  const { root, api } = fixture(t, `<a aria-current="page" hidden>NO_ACTIVA</a><button role="tab" aria-selected="true">Activa</button>`)
  assert.deepEqual(json(api.captureReportFilters(root, 'https://panel.example.test/admin/clientes')), ['Vista: Activa'])
})

domTest('M11 DOM: técnico no exporta salarios/comisiones ni columnas payroll etiquetadas', t => {
  const { safe } = fixture(t, `<h1>Clientes</h1><p>Descripción autorizada</p><p data-report-sensitivity="payroll">PAYROLL_PARAGRAPH 9000</p><div hidden><p>Sueldo HIDDEN_PAYROLL 8000</p></div><table><caption>Vista de clientes</caption><thead><tr><th>Cliente</th><th>Sueldo</th><th>Comisión</th><th data-report-sensitivity="payroll">Base protegida</th><th>Acciones</th></tr></thead><tbody><tr><td>ACME</td><td>7777</td><td>8888</td><td>9999</td><td><button>Editar</button></td></tr></tbody></table>`)
  const document = safe()
  assert.deepEqual(json(document.tables[0].columns.map(column => column.label)), ['Cliente'])
  assert.deepEqual(json(document.tables[0].rows), [{ c0: 'ACME' }])
  assert.doesNotMatch(JSON.stringify(document), /PAYROLL_PARAGRAPH|HIDDEN_PAYROLL|7777|8888|9999|Editar/)
})

domTest('M11 DOM: múltiples encabezados usan las hojas, columnas ocultas no desplazan valores', t => {
  const { root, api } = fixture(t, `<table><caption>Facturas</caption><thead><tr><th colspan="3">Facturación</th></tr><tr><th>Cliente</th><th hidden>Privada</th><th>Importe</th><th>Acciones</th></tr></thead><tbody><tr><td>ACME</td><td hidden>HIDDEN_CELL</td><td>12,50 €</td><td>Editar</td></tr><tr><td>Otro</td><td hidden>HIDDEN_CELL_2</td><td>7,50 €</td><td>Eliminar</td></tr></tbody></table>`)
  const table = api.captureReportTable(root.querySelector('table')!, root, false)
  assert.deepEqual(json(table.columns.map(({ key, label }) => ({ key, label }))), [{ key: 'c0', label: 'Cliente' }, { key: 'c2', label: 'Importe' }])
  assert.deepEqual(json(table.rows), [{ c0: 'ACME', c2: '12,50 €' }, { c0: 'Otro', c2: '7,50 €' }])
})

domTest('M11 DOM: encabezados rowspan + colspan mantienen la rejilla real de columnas', t => {
  const { root, api } = fixture(t, `<table><thead><tr><th rowspan="2">Cliente</th><th colspan="2">Facturación</th></tr><tr><th>Base</th><th>IVA</th></tr></thead><tbody><tr><td>ACME</td><td>100,00 €</td><td>21,00 €</td></tr></tbody></table>`)
  const table = api.captureReportTable(root.querySelector('table')!, root, false)
  assert.deepEqual(json(table.columns.map(({ key, label }) => ({ key, label }))), [{ key: 'c0', label: 'Cliente' }, { key: 'c1', label: 'Base' }, { key: 'c2', label: 'IVA' }])
  assert.deepEqual(json(table.rows), [{ c0: 'ACME', c1: '100,00 €', c2: '21,00 €' }])
})

domTest('M11 DOM: colspan y pie explícitos, sin sumar ni inventar totales o filas no cargadas', t => {
  const { root, api } = fixture(t, `<table><thead><tr><th>Concepto</th><th>Importe</th></tr></thead><tbody><tr><td>A</td><td>10,00 €</td></tr><tr><td>B</td><td>20,00 €</td></tr><tr><td colspan="2">Detalle expandido de B</td></tr><tr hidden><td>No cargada visible</td><td>900,00 €</td></tr></tbody><tfoot><tr><td>Total de esta página</td><td>30,00 €</td></tr></tfoot></table>`)
  const table = api.captureReportTable(root.querySelector('table')!, root, false)
  assert.deepEqual(json(table.rows), [{ c0: 'A', c1: '10,00 €' }, { c0: 'B', c1: '20,00 €' }, { c0: 'Detalle expandido de B' }, { c0: 'Total de esta página', c1: '30,00 €' }])
  assert.equal(root.querySelectorAll('tbody tr').length, 4, 'capturar no muta la tabla fuente')
})

domTest('M11 DOM: exportar una tabla no exporta otras tablas ni secciones', t => {
  const { root, capture } = fixture(t, `<h1>Clientes</h1><p>OTRA_SECCION</p><table id="one" aria-label="Primera"><tr><th>Cliente</th></tr><tr><td>ACME</td></tr></table><table aria-label="Segunda"><tr><th>Cliente</th></tr><tr><td>OTHER_TABLE_PRIVATE</td></tr></table>`)
  const report = capture({ table: root.querySelector('#one') as HTMLTableElement })
  assert.equal(report.tables.length, 1)
  assert.equal(report.tables[0].title, 'Primera')
  assert.doesNotMatch(JSON.stringify(report), /OTRA_SECCION|OTHER_TABLE_PRIVATE/)
  assert.equal(report.allowClientVersion, false, 'una captura DOM no fabrica una versión para cliente')
})
