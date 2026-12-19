/** Comprobación estática: no importa la página, no ejecuta lectores, BD, red ni fuentes. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(__dirname, '..')
const source = readFileSync(resolve(root, 'app/admin/crm/page.tsx'), 'utf8')
const css = readFileSync(resolve(root, 'app/admin/crm/area1-resumen.css'), 'utf8')
const page = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const nodes: ts.Node[] = []
function visit(node: ts.Node) { nodes.push(node); ts.forEachChild(node, visit) }
visit(page)
let checks = 0
function check(label: string, test: () => void) {
  test()
  checks++
  console.log(`OK ${label}`)
}
function elements(tag: string): ts.JsxElement[] {
  return nodes.filter((n): n is ts.JsxElement => ts.isJsxElement(n) && n.openingElement.tagName.getText(page) === tag)
}
function parentDetails(node: ts.Node): ts.JsxElement[] {
  const result: ts.JsxElement[] = []
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) && p.openingElement.tagName.getText(page) === 'details') result.push(p)
  }
  return result
}
function summary(details: ts.JsxElement) {
  const child = details.children.find((n) => ts.isJsxElement(n) && n.openingElement.tagName.getText(page) === 'summary')
  return child && ts.isJsxElement(child) ? child.children.map((n) => n.getText(page)).join('').trim() : ''
}
function foldedHeading(text: string) {
  const heading = elements('h2').find((h) => h.children.map((n) => n.getText(page)).join('').trim() === text)
  assert.ok(heading, `Falta el título ${text}`)
  assert.ok(parentDetails(heading).some((d) => summary(d) === 'Más información'), `${text} debe estar plegado`)
}

check('frase inicial y lenguaje sencillo', () => {
  assert.ok(source.includes('Consulta tus clientes, ventas y tareas; abre una ficha para continuar.'))
  assert.ok(source.includes('>Ventas en curso'))
  assert.ok(!source.includes('Pipeline ponderado'))
  assert.ok(!source.includes('Pipelines de venta'))
  assert.ok(!source.includes('Kanban'))
  assert.ok(!source.includes('· perfil'))
})
check('cuatro KPI principales y dos plegados, con datos originales', () => {
  const declaration = nodes.find((n): n is ts.VariableDeclaration => ts.isVariableDeclaration(n) && n.name.getText(page) === 'kpis')
  assert.ok(declaration?.initializer && ts.isArrayLiteralExpression(declaration.initializer))
  const entries = declaration.initializer.elements.map((n) => n.getText(page))
  assert.equal(entries.length, 6)
  ;['Clientes activos', 'Leads abiertos', 'Ventas previstas', 'Reuniones esta semana'].forEach((label, i) => assert.ok(entries[i].includes(label)))
  assert.ok(entries[2].includes('fmtEur(d.kpis.ponderado)'))
  assert.ok(entries[2].includes('Estimación según el importe y la probabilidad de cerrar cada venta.'))
  assert.ok(source.includes('kpis.slice(0, 4).map'))
  const extra = elements('details').find((d) => summary(d) === 'Más indicadores')
  assert.ok(extra?.getText(page).includes('kpis.slice(4).map'))
})
check('plegables nativos cerrados por defecto, sin nuevo cliente ni handshake', () => {
  assert.ok(elements('details').length >= 6)
  for (const detail of elements('details')) {
    assert.ok(!detail.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText(page) === 'open'))
    assert.ok(!detail.openingElement.attributes.properties.some(ts.isJsxSpreadAttribute))
  }
  assert.ok(!source.includes("'use client'"))
  assert.ok(!/useEffect|useState|hydrateRoot|createRoot|handshake/.test(source))
})
check('una tabla principal y detalle por comercial plegado sin perder columnas', () => {
  const tables = elements('table')
  assert.equal(tables.length, 2)
  assert.equal(tables.filter((table) => parentDetails(table).length === 0).length, 1)
  const detail = tables.find((table) => parentDetails(table).some((d) => summary(d) === 'Por comercial'))
  assert.ok(detail)
  ;['c.nombre', 'c.n', 'fmtEur(c.valor)', 'fmtEur(c.ponderado)'].forEach((value) => assert.ok(detail.getText(page).includes(value)))
  ;['p.nombre', 'p.total', 'p.etapas', 'p.ganados', 'fmtEur(p.valor)'].forEach((value) => assert.ok(tables[0].getText(page).includes(value)))
})
check('clientes a cuidar con ayuda corta y fecha solo en detalle', () => {
  assert.ok(source.includes('Revisa los avisos pendientes de tus clientes.'))
  assert.ok(!source.includes('Cruce con Rentabilidad'))
  const date = nodes.find((n) => ts.isPropertyAccessExpression(n) && n.getText(page) === 'd.cuidar.mes')
  assert.ok(date && parentDetails(date).some((d) => summary(d) === 'Detalle de los avisos'))
  assert.ok(source.includes('{r.nombre}'))
  assert.ok(source.includes('{r.texto}'))
  const calculationText = nodes.filter((n) => ts.isStringLiteral(n) && n.text.includes('cálculo guardado'))
  assert.ok(calculationText.every((n) => parentDetails(n).length > 0))
})
check('base, newsletter y limpieza como información secundaria plegada', () => {
  foldedHeading('Base de contactos')
  foldedHeading('Newsletter y consentimiento')
  foldedHeading('Limpieza de datos pendiente')
  assert.ok(source.includes('vista.puede.consentimiento &&'))
  assert.ok(source.includes('vista.puede.limpieza && d.limpieza &&'))
})
check('coincidencias con ruta correcta y doble condición intacta', () => {
  assert.ok(source.includes('vista.puede.vinculosIsp && importacionesAbiertas ? <Link className="btn small" href="/admin/crm/isp/vinculos-bloque">Revisar coincidencias</Link>'))
  assert.ok(source.includes('const importacionesAbiertas = !importacionesCrmCerradas()'))
  assert.ok(source.includes('vista.puede.importarIsp && importacionesAbiertas &&'))
  assert.ok(!/href=[^\n]*(lorena|draxton)/i.test(source))
})
check('controles y agenda de solo lectura conservados', () => {
  assert.ok(source.includes('<AlcanceSeg alcance={vista.alcance} habilitado={vista.puede.alternarAlcance} />'))
  assert.ok(source.includes('{vista.puede.verComo && <VerComo opciones={verComoOpciones} actual={enVerComo ? vista.usuarioId : null} />}'))
  assert.ok(source.includes('Viendo como <b>{vista.usuarioNombre}</b>. Sin cambios de datos en este modo.'))
  assert.ok(source.includes('<TareaHecho id={t.id} deshabilitado={enVerComo} />'))
  assert.ok(source.includes('bloqueada: vista.verComoActivo ?'))
  assert.ok(source.includes('solo lectura'))
  assert.ok(source.includes('const session = await requireAuth(\'admin\')'))
  assert.ok(source.includes("verificarPermisoServer(real.id, 'admin.crm.contactos', session.user.role)"))
  assert.ok(source.includes('cargarResumenCrm(vista)'))
  assert.ok(source.includes('const puedeConectar = m365Habilitado() && !!permisoCrm?.escritura && !vista.verComoActivo && !bloqueoActuacion(session)'))
  assert.equal(nodes.filter((n) => ts.isCallExpression(n) && n.expression.getText(page) === 'registrarArea').length, 6)
})
check('estilos acotados, kit, fuentes locales y reglas móviles', () => {
  assert.ok(source.includes("import '@/components/io-ui/io-ui.css'"))
  assert.ok(source.includes('${ioFontClasses}'))
  assert.ok(css.includes('--accent:#FF5300'))
  assert.ok(css.includes('--fg:#2D2A26'))
  assert.ok(css.includes('repeat(4,minmax(0,1fr))'))
  assert.ok(css.includes('@media(max-width:700px)'))
  assert.ok(css.includes('repeat(2,minmax(0,1fr))'))
  assert.ok(css.includes('.io-ui.area1-resumen header.top{position:static}'))
  assert.ok(css.includes('.io-ui.area1-resumen .item, .io-ui.area1-resumen .q{grid-template-columns:auto minmax(0,1fr)'))
  assert.ok(!/@import|https?:|url\(/.test(css))
})
check('sintaxis TSX dirigida sin ejecutar el módulo', () => {
  const result = ts.transpileModule(source, {
    fileName: 'page.tsx',
    compilerOptions: { target: ts.ScriptTarget.ES2017, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, isolatedModules: true },
    reportDiagnostics: true,
  })
  const errors = (result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error)
  assert.deepEqual(errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [])
})
console.log(`\n${checks} comprobaciones estáticas correctas. Sin BD, red, build ni render SSR/móvil real.`)
