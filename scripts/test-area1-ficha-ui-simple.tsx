/** Área 1 · UI simple 17/12. Fuente real compilada sólo en memoria.
 * Ejecutar: node_modules/.bin/tsx scripts/test-area1-ficha-ui-simple.tsx
 * SSR y harness de hooks; fixtures sintéticos, sin BD, red, .env ni proveedor.
 * No sustituye capturas de navegador ni pruebas de autenticación de endpoints.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const local = createRequire(import.meta.url)
const { transformSync } = createRequire(local.resolve('tsx/package.json'))('esbuild')
const root = new URL('../', import.meta.url)
const source = readFileSync(new URL('components/admin/FichaCliente.tsx', root), 'utf8')
const css = readFileSync(new URL('app/admin/crm/empresas/[id]/area1-ficha.css', root), 'utf8')
const compiled = transformSync(`${source}\nexport { Drawer, Timeline, Bars }\n`, { loader: 'tsx', jsx: 'automatic', format: 'cjs', target: 'es2022' }).code
const policyModule = { exports: {} as any }
runInNewContext(transformSync(readFileSync(new URL('lib/m365-legacy-policy.ts', root), 'utf8'), { loader: 'ts', format: 'cjs' }).code, { module: policyModule, exports: policyModule.exports, process: { env: {} } })
const pending = 'Correo y reuniones en Outlook: pendiente de activar.'
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
const fixture = () => ({
  hoyIso: '2026-12-17T10:00:00Z', nivel: 'SUPERADMIN', verMargen: true,
  empresa: { id: 'empresa-sintetica', nombre: 'Empresa sintética', iniciales: 'ES', nif: null, tipo: 'Empresa', tagTipo: 'E', codigoIsp: 'CODIGO_INTERNO_OCULTO', comercial: 'INTERNO_COMERCIAL', vinculoIsp: 'vinculado', clienteDesde: '2020', estado: { tono: 'ok', txt: 'Cliente activo' } },
  identidadIsp: { protegida: true, variasIdentidades: false, discrepancias: ['snapshot IDENTIDAD_INTERNA v99'], cuentas: [{ id: 'ID_CUENTA_INTERNA', nombre: 'Cuenta sintética', codigo: 'CODIGO_CUENTA_INTERNO', cif: null, nif: null, docNormalizado: 'DOCUMENTO_INTERNO', conflictoDocumento: false }] },
  kpis: [
    { etiqueta: 'Cuota mensual', valor: '100 €', sub: '1 contrato activo', go: 'contratos' },
    { etiqueta: 'Facturado 12 meses', valor: '999.999 €', sub: 'registro nativo', go: 'facturacion' },
    { etiqueta: 'Margen último mes', valor: '12 %', sub: '', go: 'rentabilidad' },
    { etiqueta: 'Subida 2027', valor: '+2 %', sub: '', go: 'rentabilidad' },
    { etiqueta: 'Pendiente de cobro', valor: '25 €', sub: '', go: 'facturacion' },
    { etiqueta: 'Último contacto', valor: 'ayer', sub: 'Nota', go: 'actividad' },
  ],
  eventos: [{ id: 'evento-sintetico', cat: 'mail', tipo: 'Correo recibido', quien: 'Persona sintética', titulo: 'Actividad conservada', texto: 'Texto sintético', cuando: 'ayer', fechaIso: '2026-12-16', fuente: 'Outlook', contactoId: 'persona-sintetica', etiqueta: null, acciones: ['responder'] }],
  personas: [{ id: 'persona-sintetica', nombre: 'Persona sintética', iniciales: 'PS', papel: 'Contacto', email: 'sintetico@example.invalid', ultimo: 'ayer' }],
  contratos: [{ codigo: 'Contrato sintético', cuentaIsp: 'ID_CUENTA_INTERNA', producto: 'Fibra', sede: 'Sede sintética', cuota: 100, estado: 'Activo', finPermanencia: 'sin dato', margenPct: 12, periodicidad: 'Mensual', presente: true }],
  negocios: [], tareas: [], datos: [], comunicaciones: [],
  avisos: [{ titulo: 'Recibo devuelto', texto: 'Hay un recibo devuelto', nivel: 'bad' }, { titulo: 'Permanencia', texto: 'Revisar contrato', nivel: 'warn' }, { titulo: 'Margen bajo', texto: 'Revisar margen', nivel: 'warn' }],
  facturacion: { meses: months, serie: months.map(() => 100), hayFacturas: true, facturas: [{ numero: 'Factura sintética', fecha: '1/12/2026', fechaIso: '2026-12-01', total: 25, estado: 'Pendiente' }], anio: '2026', cobrado: 0, pendiente: 25, formaPago: null, fuente: 'LIBRO_COMPLETO_ISP', estadoLibro: 'COMPLETO', cobertura: months.map(() => 'COMPLETA'), fechaCorte: '2026-12-17T10:00:00Z', avisoLibro: 'Aviso del libro', fuenteCobros: 'Saldo de facturas registradas', cobrosParciales: true },
  rentabilidad: { mes: '2026-11', meses: ['2026-11'], ingreso: [100], coste: [80], fotos: [{ id: 'ID_FOTO_INTERNO', kind: 'PROYECCION', version: 99 }], estados: ['DISPONIBLE'], snapshot: { id: 'ID_FOTO_INTERNO', kind: 'PROYECCION', version: 99 } },
  subida: null, resumen: { puntos: ['Revisar el próximo paso.'], origen: 'local' },
})
const closed = { enabled: true, connected: true, email: null, mail: true, m365: true, envios: false }
const opened = { ...closed, envios: true }
const props = (conexion = closed, ficha: any = fixture()) => ({ ficha, m365: { conexion, aviso: null, corporativo: 'sintetico@example.invalid', connectUrl: '/__synthetic__/connect' }, puedeEscribir: true, puedeEscribirContactos: true })
const drawerProps = (kind: string, conexion = closed) => ({ ...props(conexion), cajon: { kind }, onClose() {}, onOpen() {}, toast() {} })
let forbidden = 0
function load(react: any, runtime: any, extra: any = {}) {
  const module = { exports: {} as any }
  runInNewContext(compiled, {
    module, exports: module.exports, Date, Intl, URLSearchParams, AbortController, console,
    process: { env: { VERCEL_ENV: 'production' } },
    fetch() { forbidden++; throw Error('Red prohibida') },
    setTimeout() { return 0 }, clearTimeout() {}, crypto: { randomUUID: () => 'solicitud-sintetica' },
    history: { replaceState() {} }, location: { hash: '', reload() {} },
    document: { addEventListener() {}, removeEventListener() {}, getElementById() { return null } },
    window: { scrollTo() {}, print() {} }, ...extra,
    require(id: string) {
      if (id === 'react') return react
      if (id === 'react/jsx-runtime') return runtime
      if (id === '@/lib/m365-legacy-policy') return policyModule.exports
      if (id === './CrmCompanyEditModal') return { __esModule: true, default: () => React.createElement('div', { 'data-editor-sintetico': true }) }
      throw Error(`Import runtime no autorizado: ${id}`)
    },
  }, { timeout: 5000 })
  return module.exports
}
const real = load(React, local('react/jsx-runtime'))
const ssr = (name: string, value: any) => renderToStaticMarkup(React.createElement(real[name], value))
const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : !node || typeof node !== 'object' ? [] : [node, ...nodes(node.props?.children)]
const text = (node: any): string => node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join('') : typeof node !== 'object' ? String(node) : text(node.props?.children)
class Hooks {
  index = 0; slots: any[] = []; effects: Array<() => void> = []
  api = {
    useState: (initial: any) => { const i = this.index++; if (!(i in this.slots)) this.slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [this.slots[i].value, (v: any) => { this.slots[i].value = typeof v === 'function' ? v(this.slots[i].value) : v }] },
    useRef: (initial: any) => { const i = this.index++; if (!(i in this.slots)) this.slots[i] = { current: initial }; return this.slots[i] },
    useMemo: (fn: any) => { this.index++; return fn() },
    useCallback: (fn: any) => { this.index++; return fn },
    useEffect: (fn: any, deps: any[]) => { const i = this.index++, old = this.slots[i]; if (old && deps?.length === old.deps?.length && deps.every((v, n) => Object.is(v, old.deps[n]))) return; this.slots[i] = { deps, cleanup: old?.cleanup }; this.effects.push(() => { this.slots[i].cleanup?.(); this.slots[i].cleanup = fn() }) },
  }
  flush() { const e = this.effects.splice(0); e.forEach(fn => fn()) }
}
function harness(name: string, initial: any) {
  const hooks = new Hooks(), calls: any[] = []
  const jsx = (type: any, props: any) => ({ type, props })
  const ui = load(hooks.api, { jsx, jsxs: jsx, Fragment: 'fragment' }, {
    fetch(url: string, init: any) { calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null }); return Promise.resolve({ ok: true, json: async () => url.includes('borrador') ? { asunto: 'Asunto sintético', cuerpo: 'Texto sintético', avisos: [] } : { success: true } }) },
  })
  let tree: any
  const h = {
    props: initial, hooks, calls,
    render() { hooks.index = 0; tree = ui[name](h.props); return nodes(tree) },
    get all() { return nodes(tree) },
    find(fn: (n: any) => boolean) { const n = nodes(tree).find(fn); assert.ok(n, 'Control no encontrado'); return n },
    button(label: string) { return this.find(n => n.type === 'button' && text(n) === label) },
    update(conexion: any) { h.props.m365 = { ...h.props.m365, conexion: { ...h.props.m365.conexion, ...conexion } }; h.render() },
  }
  h.render(); return h
}
let passed = 0
async function test(name: string, run: () => unknown) { await run(); passed++; console.log(`OK ${name}`) }
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

async function main() {
  await test('SSR: cuatro cifras principales, no margen ni subida en cabecera', () => {
    const html = ssr('default', props()), header = html.split('</header>')[0]
    assert.equal((header.match(/class="kpi click"/g) || []).length, 4)
    for (const t of ['Cuota mensual', 'Facturado 12 meses', 'Pendiente de cobro', 'Último contacto']) assert.ok(header.includes(t))
    assert.ok(!header.includes('Margen último mes') && !header.includes('Subida 2027'))
    assert.ok(header.includes('Revisa las cifras y registra el próximo paso'))
  })
  await test('Facturado 12 usa libro verificado y no suma registros nativos', () => {
    const html = ssr('default', props()).split('</header>')[0]
    assert.match(html, /1\.200 €/); assert.ok(!html.includes('999.999 €'))
  })
  await test('Cobertura incompleta, fuente ausente, null y meses no cubiertos: sin dato', () => {
    for (const change of [{ estadoLibro: 'PARCIAL' }, { fuente: undefined }, { cobertura: months.slice(1).map(() => 'COMPLETA') }, { cobertura: months }, { serie: [null, ...months.slice(1).map(() => 100)] }]) {
      const f = fixture(); Object.assign(f.facturacion, change)
      const h = harness('default', props(closed, f)), k = h.find(n => n.props?.['data-go'] === 'facturacion' && text(n).startsWith('Facturado 12 meses'))
      assert.ok(text(k).includes('sin dato') && !text(k).includes('1.200'))
    }
  })
  await test('Un cero verificado permanece cero, no se sustituye por sin dato', () => {
    const f = fixture(); f.facturacion.serie.fill(0)
    const h = harness('default', props(closed, f)), k = h.find(n => n.props?.['data-go'] === 'facturacion' && text(n).startsWith('Facturado 12 meses'))
    assert.ok(text(k).includes('0 €') && !text(k).includes('sin dato'))
  })
  await test('Fixtures legacy sin campos nuevos siguen renderizando con prudencia', () => {
    const f: any = fixture(); for (const k of ['fuente', 'estadoLibro', 'cobertura', 'fechaCorte', 'avisoLibro', 'fuenteCobros', 'cobrosParciales']) delete f.facturacion[k]
    assert.match(ssr('default', props(closed, f)), /Sin libro de facturación verificado/)
  })
  await test('Fiscal plegado, nombres legibles, sin IDs ni documentos internos', () => {
    const html = ssr('default', props())
    assert.match(html, /<details[^>]*id="origenFiscal"[^>]*>/)
    assert.ok(!/<details[^>]*id="origenFiscal"[^>]*\bopen/.test(html))
    for (const secret of ['IDENTIDAD_INTERNA', 'ID_CUENTA_INTERNA', 'CODIGO_CUENTA_INTERNO', 'DOCUMENTO_INTERNO', 'CODIGO_INTERNO_OCULTO', 'INTERNO_COMERCIAL']) assert.ok(!html.includes(secret), secret)
    assert.ok(html.includes('Cuenta sintética'))
  })
  await test('Cierre Production: reunión local, una frase y ninguna entrada externa', () => {
    const html = ssr('default', props())
    assert.equal(html.split(pending).length - 1, 1)
    assert.ok(html.includes('Reunión local'))
    assert.ok(!html.includes('data-open="mail"') && !html.includes('data-open="ai"') && !html.includes('/__synthetic__/connect') && !html.includes('Ver correos recibidos en mi Outlook'))
  })
  await test('Montar ficha y cajón IA: cero red incluso con puertas abiertas', () => {
    for (const conexion of [closed, opened]) for (const name of ['default', 'Drawer']) {
      const h = harness(name, name === 'Drawer' ? drawerProps('ai', conexion) : props(conexion))
      h.hooks.flush(); assert.equal(h.calls.length, 0)
    }
  })
  await test('IA sólo consulta al pulsar Preparar borrador', async () => {
    const h = harness('Drawer', drawerProps('ai', opened)); h.hooks.flush()
    await h.button('Preparar borrador').props.onClick(); await settle(); h.render()
    assert.equal(h.calls.length, 1); assert.ok(h.calls[0].url.includes('/m365/borrador?'))
    assert.ok(h.button('Otra versión'))
  })
  await test('Cajón IA retenido y cierre posterior: callback bloqueado sin red', async () => {
    const h = harness('Drawer', drawerProps('ai', opened)), click = h.button('Preparar borrador').props.onClick
    h.update({ envios: false }); h.hooks.flush(); await click(); h.render()
    assert.equal(h.calls.length, 0); assert.ok(h.all.some(n => n.props.role === 'status' && text(n) === pending))
  })
  await test('Reunión cerrada: sin checkboxes, conexión ni invitaciones externas', () => {
    const html = ssr('Drawer', drawerProps('meet'))
    assert.ok(html.includes('Reunión local') && html.includes('Crear reunión'))
    assert.ok(!html.includes('type="checkbox"') && !html.includes('/__synthetic__/connect'))
    assert.equal(html.split(pending).length - 1, 1)
  })
  await test('Crear reunión local conserva POST empresa y flags externos false', async () => {
    const h = harness('Drawer', drawerProps('meet')); h.hooks.flush(); await h.button('Crear reunión').props.onClick()
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, '/api/admin/crm/empresas/empresa-sintetica')
    assert.equal(h.calls[0].body.action, 'registrar_actividad')
    for (const k of ['syncOutlook', 'onlineMeeting', 'inviteAttendees']) assert.equal(h.calls[0].body[k], false)
  })
  await test('Reunión Outlook retenida tras cierre: no se convierte silenciosamente en local', async () => {
    const h = harness('Drawer', drawerProps('meet', opened)), create = h.button('Crear reunión').props.onClick
    h.update({ envios: false }); await create(); h.render(); assert.equal(h.calls.length, 0)
    assert.ok(h.button('Guardar solo en la ficha'))
  })
  await test('Permiso de escritura y permiso de personas siguen separándose', async () => {
    const p: any = drawerProps('meet'); p.puedeEscribir = false
    const h = harness('Drawer', p); await h.button('Crear reunión').props.onClick(); assert.equal(h.calls.length, 0)
    const f = harness('default', { ...props(), puedeEscribirContactos: false })
    assert.equal(f.find(n => n.props['aria-label'] === 'Persona de la actividad (opcional)').props.disabled, true)
  })
  await test('Avisos llevan al tab de facturación, contratos o rentabilidad', () => {
    const h = harness('default', props())
    for (const [title, tab] of [['Recibo devuelto', 'facturacion'], ['Permanencia', 'contratos'], ['Margen bajo', 'rentabilidad']]) {
      h.find(n => n.type === 'button' && n.props.title === `Revisar: ${title}`).props.onClick(); h.render()
      assert.equal(h.find(n => n.props.id === `v-${tab}`).props.hidden, false)
    }
  })
  await test('Una tabla principal por tab y saldos en detalle cerrado', () => {
    const h = harness('default', props())
    for (const tab of ['contratos', 'facturacion', 'negocios', 'personas']) assert.equal(nodes(h.find(n => n.props.id === `v-${tab}`)).filter(n => n.type === 'table').length, 1)
    const billing = h.find(n => n.props.id === 'v-facturacion')
    assert.ok(text(billing).includes('Facturas y saldos registrados'))
    const balance = nodes(billing).find(n => n.type === 'details' && text(n).startsWith('Cobros y saldo registrados'))
    assert.ok(balance && !balance.props.open)
  })
  await test('Comercial no renderiza importes de margen/coste aunque haya payload extra', () => {
    const f = fixture(); f.verMargen = false
    const html = ssr('default', props(closed, f))
    assert.ok(!html.includes('12 %') && !html.includes('ID_FOTO_INTERNO') && !html.includes('Margen bajo'))
  })
  await test('Tooltips sólo meses e importes; sin snapshot, kind, version ni IDs', () => {
    const html = ssr('Bars', { meses: ['2026-11'], a: [100], b: [80], fotos: fixture().rentabilidad.fotos, estados: ['DISPONIBLE'] })
    assert.ok(html.includes('noviembre 2026') && html.includes('Ingreso: 100 €') && html.includes('Coste: 80 €'))
    assert.ok(!/snapshot|PROYECCION|ID_FOTO_INTERNO|version|v99/.test(html))
  })
  await test('Móvil 400px: dos columnas, paneles apilados, scroll de tabla y controles táctiles', () => {
    assert.match(css, /--accent:#FF5300/); assert.match(css, /--fg:#2D2A26/)
    assert.match(css, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/)
    assert.match(css, /@media\(max-width:760px\)/); assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
    assert.match(css, /min-height:40px/); assert.match(css, /\.tablewrap\{max-width:100%/)
    assert.ok(!css.includes('repeat(6,'))
  })
  await test('Conserva editmodal, timeline, contratos y Drawer; no llama loader en cliente', () => {
    for (const c of ['CrmCompanyEditModal', 'function Timeline(', 'function Drawer(', 'permisoEditarVigente.current', 'conexionVigente.current']) assert.ok(source.includes(c))
    assert.ok(!source.includes('cargarFichaCliente(') && !source.includes('/resumen-ia'))
    assert.equal(forbidden, 0)
  })
  console.log(`\nUI simple Área 1: ${passed}/${passed} OK · sin red ni BD`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
