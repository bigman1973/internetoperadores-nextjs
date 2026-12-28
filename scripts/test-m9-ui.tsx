import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import type { M9ExportPreview, M9View } from '../lib/finanzas/m9-types'
import { buildM9Report } from '../lib/finanzas/m9-report'

// Ejecutar: ./node_modules/.bin/tsx scripts/test-m9-ui.tsx
// SSR real y componentes reales con hooks/Next/HTTP/control de acceso sintéticos.
// Sin red, OAuth, Prisma, datos reales, navegador ni cambios de permisos.
const uiFile = resolve('components/admin/finanzas/M9InvoiceInbox.tsx')
const pageFile = resolve('app/admin/finanzas/facturas/entrada-auto/page.tsx')
const API = '/api/admin/finanzas/facturas/entrada-auto'
const emptyView: M9View = { empresa: 'io', mes: '2026-12', documentos: [], faltantes: [], totalDocumentos: 0, incompleto: false, avisos: [], buzon: { preparado: true, encendido: false, permiso: 'Mail.Read' } }
const view: M9View = {
  ...emptyView, incompleto: true, avisos: ['Aviso sintético de cobertura'], totalDocumentos: 1,
  documentos: [{
    documento: { id: 'documento-sintetico', empresa: 'io', driveId: 'drive-sintetico', itemId: 'item-sintetico', nombre: 'Factura sintética.pdf', ruta: 'Carpeta sintética/Factura.pdf', etag: null, hash: null, estado: 'DUPLICADA', duplicadoDe: 'duplicado-sintetico', actualizado: '2026-12-01', resultado: { proveedor: '<Proveedor sintético>', nif: 'NIF-SINTETICO', numero: 'TEST-001', fecha: '2026-12-01', base: 100, iva: 21, total: 121, vencimiento: '2026-12-31', moneda: 'EUR', lineas: [{ descripcion: 'Línea sintética', importe: 100 }], incidencias: ['Revisión documental sintética'] } },
    proveedorRegla: 'Regla sintética', contratos: [{ id: 'contrato-sintetico', codigo: 'TEST-C', cliente: 'Cliente sintético', motivo: 'Coincidencia sintética' }], pagos: [{ id: 'pago-sintetico', fecha: '2026-12-02', importe: 121, motivo: 'Pago sintético por revisar' }], estadoVinculo: 'AMBIGUO', facturaExistenteId: 'factura-sintetica',
  }],
  faltantes: [{ proveedor: 'Proveedor faltante sintético', mes: '2026-12', motivo: 'Periodicidad sintética', contratos: ['TEST-F'] }],
}
const preview: M9ExportPreview = { csv: 'Asiento;Apunte\n1;1\n', hash: 'hash-sintetico', listo: true, incidencias: ['Revisión sintética A3'], lineas: [{ asiento: 1, apunte: 1, fecha: '2026-12-01', cuenta: '6000000', concepto: 'Apunte sintético', debe: '100,00', haber: '0,00', documento: 'TEST-001', diario: '1' }] }
const accounts = { proveedores: '4000000', compras: '6000000', iva: '4720000' }
const bankAccounts = [{ id: '11111111-1111-4111-8111-111111111111', label: 'Alias sintético · Banco A' }, { id: '22222222-2222-4222-8222-222222222222', label: 'Otro alias sintético · Banco B' }]
const bankView: M9View = { ...emptyView, cuentasBanco: bankAccounts, cuentaSeleccionadaId: null }
const scan = (cursor: number | null, more = {}) => ({ leidas: 5, reutilizadas: 0, errores: 0, total: 10, incompleto: false, cursor, inventario: 'inventario-sintetico', ...more })
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data, headers: new Headers({ 'Content-Type': 'application/json' }) })
const deferred = () => { let release!: (value: any) => void; const promise = new Promise<any>(resolve => { release = resolve }); return { promise, release } }
const Link = (props: any) => React.createElement('a', props)
const compile = (file: string) => ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
function loadUi(hooks: any, fetchDouble: any, extras = {}) {
  const module = { exports: {} as any }
  vm.runInNewContext(compile(uiFile), {
    module, exports: module.exports, AbortController, URLSearchParams, URL, Intl, console,
    fetch: fetchDouble, ...extras,
    require(name: string) {
      if (name === 'react') return { ...React, ...hooks }
      if (name === 'react/jsx-runtime') return jsxRuntime
      if (name === 'next/link') return Link
      if (name === '@/components/admin/m11/PanelReports') return { usePanelReport: () => {} }
      if (name === '@/lib/finanzas/m9-report') return { buildM9Report }
      throw new Error(`Importación UI no prevista: ${name}`)
    },
  }, { filename: uiFile })
  return module.exports
}
const noNetwork = () => assert.fail('No debe realizarse red real')
const ui = loadUi(React, noNetwork)
const html = (tree: any) => renderToStaticMarkup(tree)
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!React.isValidElement(tree)) return []
  return [tree, ...nodes((tree.props as any).children)]
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('')
  if (React.isValidElement(tree)) return text((tree.props as any).children)
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : ''
}
function byId(tree: any, id: string) { const found = nodes(tree).find(node => node.props.id === id); assert.ok(found, `Control ${id}`); return found }
function button(tree: any, label: string) { const found = nodes(tree).find(node => node.type === 'button' && text(node) === label); assert.ok(found, `Botón ${label}`); return found }
function alwaysOff(tree: any) {
  const output = html(tree)
  const switches = output.match(/<button[^>]*role="switch"[^>]*>/g) ?? []
  assert.equal(switches.length, 1)
  assert.match(switches[0], /disabled=""/)
  assert.match(switches[0], /aria-checked="false"/)
  assert.match(output, /Mail\.Read\.Shared/)
}
function mount(fetchDouble: any, props = { canWrite: true, canExport: true }, extras = {}) {
  const slots: any[] = []; let cursor = 0; let dirty = false; let effects = new Map<number, () => void>(); let tree: any
  const changed = (old: any[] | undefined, deps: any[]) => !old || !deps || old.length !== deps.length || deps.some((value, i) => !Object.is(value, old[i]))
  const hooks = {
    useState(initial: any) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial; return [slots[index], (value: any) => { const next = typeof value === 'function' ? value(slots[index]) : value; if (!Object.is(slots[index], next)) { slots[index] = next; dirty = true } }] },
    useRef(initial: any) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index] },
    useEffect(fn: any, deps: any[]) { const index = cursor++; if (changed(slots[index]?.deps, deps)) effects.set(index, () => { slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() } }) },
    useMemo(fn: any, deps: any[]) { const index = cursor++; if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: fn() }; return slots[index].value },
  }
  const Component = loadUi(hooks, async (url: string, options: any = {}) => { assert.ok(url.startsWith(API), 'Solo endpoint local M9'); assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'same-origin'); assert.ok(options.signal instanceof AbortSignal); return fetchDouble(url, options) }, extras).default
  const render = () => { cursor = 0; dirty = false; tree = Component({ ...props, initialMes: '2026-12' }); return tree }
  const flush = async () => {
    for (let i = 0; i < 180; i++) { render(); const pending = effects; effects = new Map(); pending.forEach(fn => fn()); await new Promise(resolve => setImmediate(resolve)); if (!dirty && effects.size === 0) return tree }
    throw new Error('Hooks M9 sin estabilizar')
  }
  return { render, flush, get tree() { return tree }, dispose() { slots.forEach(slot => slot?.cleanup?.()) } }
}
async function fillAccounts(page: ReturnType<typeof mount>) {
  for (const [name, value] of Object.entries(accounts)) { byId(page.tree, `m9-cuenta-${name}`).props.onChange({ target: { value } }); page.render() }
  await page.flush()
}
async function makePreview(page: ReturnType<typeof mount>) { await fillAccounts(page); assert.equal(button(page.tree, 'Vista previa').props.disabled, false); button(page.tree, 'Vista previa').props.onClick(); await page.flush() }
function loadPage(guard: any, access: any, permissions: any) {
  const module = { exports: {} as any }
  const StubInbox = (props: any) => React.createElement('div', { 'data-can-write': props.canWrite, 'data-can-export': props.canExport }, 'Panel sintético')
  vm.runInNewContext(compile(pageFile), { module, exports: module.exports, console, require(name: string) {
    if (name === 'react/jsx-runtime') return jsxRuntime
    if (name === 'next/link') return Link
    if (name === 'next/navigation') return { notFound() { throw new Error('NOT_FOUND_SINTETICO') } }
    if (name.endsWith('M9InvoiceInbox')) return StubInbox
    if (name.endsWith('m9-runtime')) return { assertM9Runtime: guard }
    if (name.endsWith('invoice-quality-db')) return { requireFacturaAccess: access }
    if (name.endsWith('/permisos')) return { verificarPermisoServer: permissions }
    throw new Error(`Importación de página no prevista: ${name}`)
  } }, { filename: pageFile })
  return module.exports
}
let count = 0
async function test(label: string, fn: () => any) { await fn(); console.log(`ok ${++count} - ${label}`) }

async function main() {
  await test('SSR inicial real sin HTTP: campos vacíos, controles accesibles y buzón apagado para todos los permisos', () => {
    for (const canWrite of [false, true]) for (const canExport of [false, true]) {
      const output = html(React.createElement(ui.default, { canWrite, canExport, initialMes: '2026-12' }))
      alwaysOff(React.createElement(ui.default, { canWrite, canExport, initialMes: '2026-12' }))
      assert.match(output, /aria-live="polite"/); assert.match(output, /aria-busy="true"/)
      for (const account of Object.keys(accounts)) { assert.match(output, new RegExp(`id="m9-cuenta-${account}"[^>]*inputMode="numeric"[^>]*value=""`)); assert.match(output, new RegExp(`for="m9-cuenta-${account}"`)) }
      assert.match(output, /href="\/admin\/finanzas\/facturas"/); assert.match(output, /href="\/admin\/finanzas\/exportar-a3"/)
      assert.match(output, /for="m9-cuenta-banco"/); assert.match(output, /<option value="" selected="">Sin cuenta seleccionada/)
      assert.match(output, /Cuenta de banco para esta empresa \(solo en esta vista\)/)
      assert.match(output, /Comprueba que pertenece a la empresa: no se guarda esta elección ni se confirma ningún pago/)
      if (canWrite) assert.match(output, /id="m9-cuenta-banco"[^>]*disabled=""/)
      assert.doesNotMatch(output, /<button[^>]*>\s*(Confirmar|Contabilizar)/)
      assert.match(output, /id="m9-confirmacion"[^>]*disabled=""/)
      assert.match(output, /BORRADOR/); assert.match(output, /no garantiza la aceptación/)
      if (!canWrite) assert.match(output, /Solo lectura/)
    }
  })
  await test('SSR documentos sintéticos: tabla, duplicado, líneas, ruta sin enlaces remotos, propuestas y faltantes', () => {
    const output = html(React.createElement(ui.M9InboxDocuments, { view }))
    assert.equal((output.match(/scope="col"/g) ?? []).length, 10)
    for (const expected of ['NIF-SINTETICO', 'TEST-001', '2026-12-31', 'Duplicado de', 'duplicado-sintetico', 'Cliente sintético', 'Pago sintético', 'Línea sintética', 'Carpeta sintética', 'Lectura incompleta', 'Aviso sintético de cobertura', 'Revisión documental sintética', 'Facturas que faltan', 'Proveedor faltante sintético']) assert.ok(output.includes(expected), expected)
    assert.match(output, /&lt;Proveedor sintético&gt;/); assert.match(output, /<details/); assert.match(output, /<summary/)
    assert.doesNotMatch(output, /href=|<button/)
  })
  await test('SSR estados vacíos y vista previa bloqueada con incidencias', () => {
    assert.match(html(React.createElement(ui.M9InboxDocuments, { view: emptyView })), /No hay documentos disponibles/)
    const output = html(React.createElement(ui.M9ExportPreviewTable, { preview: { ...preview, listo: false } }))
    assert.match(output, /Vista previa no lista/); assert.match(output, /Revisión sintética A3/)
    assert.equal((output.match(/scope="col"/g) ?? []).length, 9)
  })
  await test('Página dinámica: staging fallido produce notFound antes de comprobar sesión', async () => {
    let accesses = 0
    const page = loadPage(async () => { throw new Error('Guardia sintética') }, async () => { accesses++; return {} }, noNetwork)
    assert.equal(page.dynamic, 'force-dynamic'); await assert.rejects(page.default(), /NOT_FOUND_SINTETICO/); assert.equal(accesses, 0)
  })
  await test('Página no autorizada sin datos ni componente, también ante excepción de acceso', async () => {
    for (const access of [async () => ({ error: response({}, 403) }), async () => { throw new Error('Error sintético') }]) {
      const tree = await loadPage(async () => {}, access, noNetwork).default(); const output = html(tree)
      assert.match(output, /role="alert"/); assert.match(output, /No autorizado/); assert.doesNotMatch(output, /Panel sintético|data-can-write/)
    }
  })
  await test('Página separa escritura B2 de lectura+exportar y falla cerrada en permisos', async () => {
    for (const canWriteB2 of [false, true]) for (const lectura of [false, true]) for (const exportar of [false, true]) {
      const tree = await loadPage(async () => {}, async (write: boolean) => { assert.equal(write, false); return { userId: 42, canWriteB2, session: { user: { role: 'LECTOR-SINTETICO' } } } }, async (id: number, area: string, role: string) => { assert.equal(id, 42); assert.equal(area, 'admin.finanzas.facturas'); assert.equal(role, 'LECTOR-SINTETICO'); return { lectura, exportar } }).default()
      assert.equal(tree.props.canWrite, canWriteB2); assert.equal(tree.props.canExport, lectura && exportar); html(tree)
    }
    const tree = await loadPage(async () => {}, async () => ({ userId: 42, canWriteB2: true, session: { user: { role: 'SINTETICO' } } }), async () => { throw new Error('Permiso sintético fallido') }).default()
    assert.equal(tree.props.canExport, false)
  })
  await test('Lectura automática: cursor0 sin inventario, continuación con huella y GET tras cursor null', async () => {
    const calls: any[] = []
    const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push({ url, body }); return response(body ? scan(body.cursor === 0 ? 5 : null, { incompleto: body.cursor === 0 }) : view) })
    await page.flush(); assert.equal(calls.length, 3)
    assert.deepEqual(calls[0].body, { accion: 'LEER', empresa: 'io', mes: '2026-12', cursor: 0 })
    assert.deepEqual(calls[1].body, { accion: 'LEER', empresa: 'io', mes: '2026-12', cursor: 5, inventario: 'inventario-sintetico' })
    assert.equal(calls[2].url, `${API}?empresa=io&mes=2026-12`)
    assert.match(html(page.tree), /Lotes: 2 \/ 100/); assert.match(html(page.tree), /Leídas: 10/); alwaysOff(page.tree)
    assert.equal(button(page.tree, 'Volver a leer').props.disabled, false)
    button(page.tree, 'Volver a leer').props.onClick(); await page.flush(); assert.equal(calls.length, 6); page.dispose()
  })
  await test('Fin de lotes no deja falso incompleto; seleccionar mismo ámbito no cancela ni repite lectura', async () => {
    let calls = 0
    const page = mount(async (_url: string, options: any) => { calls++; const body = options.body ? JSON.parse(options.body) : null; return response(body ? scan(body.cursor === 0 ? 5 : null, { incompleto: body.cursor === 0 }) : emptyView) })
    await page.flush(); assert.equal(calls, 3); assert.doesNotMatch(html(page.tree), /Lectura incompleta o con errores/)
    byId(page.tree, 'm9-empresa').props.onChange({ target: { value: 'io' } }); byId(page.tree, 'm9-mes').props.onChange({ target: { value: '2026-12' } }); await page.flush()
    assert.equal(calls, 3); assert.equal(button(page.tree, 'Volver a leer').props.disabled, false); page.dispose()
  })
  await test('Máximo 100 lotes por refresh, aviso incompleto visible y GET sin polling posterior', async () => {
    let reads = 0; let gets = 0
    const page = mount(async (_url: string, options: any) => { if (!options.body) { gets++; return response(emptyView) }; reads++; return response(scan(reads * 5, { total: 1000 })) })
    await page.flush(); assert.equal(reads, 100); assert.equal(gets, 1); assert.match(html(page.tree), /límite de 100 lotes/)
    await page.flush(); assert.equal(reads, 100); assert.equal(gets, 1); alwaysOff(page.tree); page.dispose()
  })
  await test('Lectores con o sin X solo consultan GET; escritores sin X no realizan POST exportar', async () => {
    for (const props of [{ canWrite: false, canExport: false }, { canWrite: false, canExport: true }, { canWrite: true, canExport: false }]) {
      const calls: any[] = []
      const page = mount(async (_url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push(body); return response(body ? scan(null) : emptyView) }, props)
      await page.flush(); assert.equal(calls.length, props.canWrite ? 2 : 1)
      if (!props.canWrite) { assert.equal(button(page.tree, 'Volver a leer').props.disabled, true); button(page.tree, 'Volver a leer').props.onClick(); await page.flush(); assert.deepEqual(calls, [null]) }
      await fillAccounts(page); assert.equal(button(page.tree, 'Vista previa').props.disabled, true); button(page.tree, 'Vista previa').props.onClick(); button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush()
      assert.equal(calls.filter(call => call?.accion === 'PREVIEW' || call?.accion === 'DESCARGAR').length, 0)
      assert.match(html(page.tree), /permisos no suficientes/); assert.equal(byId(page.tree, 'm9-confirmacion').props.disabled, true); alwaysOff(page.tree); page.dispose()
    }
  })
  await test('Errores HTTP 401/403/404/503/409 detienen lectura o GET sin reintentos y muestran alert', async () => {
    for (const status of [401, 403, 404, 503, 409]) for (const canWrite of [false, true]) {
      let calls = 0
      const page = mount(async () => { calls++; return response({}, status) }, { canWrite, canExport: false })
      await page.flush(); await page.flush(); assert.equal(calls, 1); assert.match(html(page.tree), /role="alert"/); assert.ok(html(page.tree).includes(`(${status})`)); assert.match(html(page.tree), /No se reintentará automáticamente/); alwaysOff(page.tree); page.dispose()
    }
  })
  await test('Cursor repetido o huella cambiante detiene el flujo sin aceptar respuesta incompatible', async () => {
    for (const invalid of [scan(0), scan(5, { inventario: '' })]) {
      let calls = 0; const page = mount(async () => { calls++; return response(invalid) }); await page.flush(); assert.equal(calls, 1); assert.match(html(page.tree), /Respuesta de lectura no válida/); page.dispose()
    }
    let calls = 0; const page = mount(async () => response(++calls === 1 ? scan(5) : scan(null, { inventario: 'otra-huella-sintetica' })))
    await page.flush(); assert.equal(calls, 2); assert.match(html(page.tree), /inventario o la vista previa han cambiado/); page.dispose()
  })
  await test('Cambio empresa cancela scan pendiente e ignora respuesta antigua aunque el doble no respete abort', async () => {
    const old = deferred(); const calls: any[] = []
    const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push({ url, options, body }); if (body?.empresa === 'io') return old.promise; return response(body ? scan(null) : { ...emptyView, empresa: 'vola' }) })
    await page.flush(); byId(page.tree, 'm9-empresa').props.onChange({ target: { value: 'vola' } }); assert.equal(calls[0].options.signal.aborted, true)
    await page.flush(); old.release(response(scan(5))); await page.flush(); assert.equal(calls.length, 3); assert.match(html(page.tree), /Consulta actualizada para VOLA/); assert.doesNotMatch(html(page.tree), /TEST-001/); alwaysOff(page.tree); page.dispose()
  })
  await test('Cambio mes cancela GET pendiente y nunca muestra datos del ámbito anterior', async () => {
    const old = deferred(); const calls: any[] = []
    const page = mount(async (url: string, options: any) => { calls.push({ url, options }); return url.includes('2026-12') ? old.promise : response({ ...emptyView, mes: '2026-11' }) }, { canWrite: false, canExport: false })
    await page.flush(); byId(page.tree, 'm9-mes').props.onChange({ target: { value: '2026-11' } }); await page.flush(); assert.equal(calls[0].options.signal.aborted, true)
    old.release(response(view)); await page.flush(); assert.doesNotMatch(html(page.tree), /TEST-001/); assert.match(html(page.tree), /2026-11/); assert.equal(calls.length, 2); page.dispose()
  })
  await test('Mes vacío no realiza peticiones, y GET con otro ámbito se rechaza', async () => {
    let calls = 0; const page = mount(async () => { calls++; return response({ ...emptyView, empresa: 'vola' }) }, { canWrite: false, canExport: false })
    await page.flush(); assert.match(html(page.tree), /Respuesta de facturas no válida/)
    byId(page.tree, 'm9-mes').props.onChange({ target: { value: '' } }); await page.flush(); assert.equal(calls, 1); assert.match(html(page.tree), /Selecciona un mes válido/); page.dispose()
  })
  await test('Banco sin selección por defecto: GET sin cuentaId, metadata solo alias/banco y compatibilidad legacy', async () => {
    for (const canWrite of [false, true]) for (const data of [emptyView, { ...bankView, cuentasBanco: bankAccounts.map(cuenta => ({ ...cuenta, iban: 'IBAN-SINTETICO-NO-MOSTRAR', key: 'CLAVE-SINTETICA-NO-MOSTRAR' })) }]) {
      const calls: any[] = []
      const pending = deferred()
      const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push({ url, body }); return body ? pending.promise : response(data) }, { canWrite, canExport: false })
      await page.flush()
      if (canWrite) { assert.equal(byId(page.tree, 'm9-cuenta-banco').props.disabled, true); pending.release(response(scan(null))); await page.flush() }
      const select = byId(page.tree, 'm9-cuenta-banco')
      assert.equal(select.props.value, ''); assert.equal(select.props.disabled, false)
      const options = nodes(select).filter(node => node.type === 'option')
      assert.equal(options.length, 1 + (data.cuentasBanco?.length ?? 0)); assert.equal(options[0].props.value, '')
      if (data.cuentasBanco) { assert.equal(options[1].props.value, bankAccounts[0].id); assert.equal(text(options[1]), bankAccounts[0].label); assert.equal(text(options[2]), bankAccounts[1].label) }
      assert.deepEqual(calls.filter(call => !call.body).map(call => call.url), [`${API}?empresa=io&mes=2026-12`])
      assert.doesNotMatch(text(select), /11111111|22222222|IBAN-SINTETICO|CLAVE-SINTETICA/)
      assert.doesNotMatch(html(page.tree), /IBAN-SINTETICO|CLAVE-SINTETICA|role="alert"/)
      assert.match(html(page.tree), /Consulta actualizada para IO/); page.dispose()
    }
  })
  await test('Elegir o vaciar banco solo hace GET; invalida PREVIEW y confirmación sin releer PDFs', async () => {
    const calls: any[] = []
    const page = mount(async (url: string, options: any) => {
      const body = options.body ? JSON.parse(options.body) : null; calls.push({ url, options, body })
      if (body) return response(body.accion === 'PREVIEW' ? preview : scan(null))
      return response({ ...bankView, cuentaSeleccionadaId: new URL(url, 'https://sintetico.invalid').searchParams.get('cuentaId') })
    })
    await page.flush(); await makePreview(page); byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush()
    const before = calls.length
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); page.render()
    assert.equal(byId(page.tree, 'm9-confirmacion').props.checked, false); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true)
    assert.doesNotMatch(html(page.tree), /hash-sintetico/)
    await page.flush(); assert.equal(calls.length, before + 1); assert.equal(calls.at(-1).url, `${API}?empresa=io&mes=2026-12&cuentaId=${bankAccounts[0].id}`)
    assert.equal(calls.at(-1).body, null); assert.equal(calls.at(-1).options.method, undefined)
    assert.equal(byId(page.tree, 'm9-cuenta-banco').props.value, bankAccounts[0].id); assert.match(html(page.tree), /Consulta actualizada para IO/)
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush(); assert.equal(calls.length, before + 1)
    button(page.tree, 'Volver a leer').props.onClick(); await page.flush()
    assert.deepEqual(calls.at(-2).body, { accion: 'LEER', empresa: 'io', mes: '2026-12', cursor: 0 }); assert.equal(calls.at(-1).url, `${API}?empresa=io&mes=2026-12&cuentaId=${bankAccounts[0].id}`)
    const beforeClear = calls.length
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: '' } }); await page.flush()
    assert.equal(calls.length, beforeClear + 1); assert.equal(calls.at(-1).body, null); assert.equal(calls.at(-1).url, `${API}?empresa=io&mes=2026-12`)
    assert.equal(byId(page.tree, 'm9-cuenta-banco').props.value, ''); assert.equal(calls.filter(call => call.body?.accion === 'LEER').length, 2); page.dispose()
  })
  await test('Cambiar empresa o mes vacía banco inmediatamente y el nuevo escaneo/GET no usa cuenta anterior', async () => {
    for (const change of ['empresa', 'mes']) {
      const pending = deferred(); const calls: any[] = []; let holdScan = false
      const page = mount(async (url: string, options: any) => {
        const body = options.body ? JSON.parse(options.body) : null; calls.push({ url, options, body })
        if (body) return holdScan ? pending.promise : response(scan(null))
        const params = new URL(url, 'https://sintetico.invalid').searchParams
        return response({ ...bankView, empresa: params.get('empresa'), mes: params.get('mes'), cuentaSeleccionadaId: params.get('cuentaId') })
      })
      await page.flush(); byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush()
      const before = calls.length; holdScan = true
      byId(page.tree, `m9-${change}`).props.onChange({ target: { value: change === 'empresa' ? 'vola' : '2026-11' } }); page.render()
      assert.equal(byId(page.tree, 'm9-cuenta-banco').props.value, ''); assert.equal(byId(page.tree, 'm9-cuenta-banco').props.disabled, true)
      assert.equal(nodes(byId(page.tree, 'm9-cuenta-banco')).filter(node => node.type === 'option').length, 1)
      await page.flush(); assert.equal(calls.length, before + 1); assert.equal(calls.at(-1).body.accion, 'LEER'); assert.equal(calls.at(-1).body.cursor, 0); assert.equal('cuentaId' in calls.at(-1).body, false)
      pending.release(response(scan(null))); await page.flush()
      assert.equal(calls.length, before + 2); assert.equal(calls.at(-1).url, `${API}?empresa=${change === 'empresa' ? 'vola' : 'io'}&mes=${change === 'mes' ? '2026-11' : '2026-12'}`)
      assert.equal(byId(page.tree, 'm9-cuenta-banco').props.value, ''); assert.equal(byId(page.tree, 'm9-cuenta-banco').props.disabled, false); page.dispose()
    }
  })
  await test('Cuenta y ámbito cancelan GET viejo aunque ignore abort; cuentaSeleccionadaId incompatible se rechaza', async () => {
    for (const change of ['cuenta', 'empresa', 'mes']) {
      const old = deferred(); const calls: any[] = []
      const page = mount(async (url: string, options: any) => {
        calls.push({ url, options }); const params = new URL(url, 'https://sintetico.invalid').searchParams
        if (params.get('cuentaId') === bankAccounts[0].id) return old.promise
        return response({ ...bankView, empresa: params.get('empresa'), mes: params.get('mes'), cuentaSeleccionadaId: params.get('cuentaId') })
      }, { canWrite: false, canExport: false })
      await page.flush(); byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush()
      assert.equal(byId(page.tree, 'm9-cuenta-banco').props.disabled, false)
      byId(page.tree, change === 'cuenta' ? 'm9-cuenta-banco' : `m9-${change}`).props.onChange({ target: { value: change === 'cuenta' ? bankAccounts[1].id : change === 'empresa' ? 'vola' : '2026-11' } })
      assert.equal(calls[1].options.signal.aborted, true); await page.flush()
      old.release(response({ ...bankView, cuentaSeleccionadaId: bankAccounts[0].id, avisos: ['RESPUESTA-BANCARIA-OBSOLETA'] })); await page.flush()
      assert.equal(calls.length, 3); assert.doesNotMatch(html(page.tree), /RESPUESTA-BANCARIA-OBSOLETA|role="alert"/)
      assert.equal(byId(page.tree, 'm9-cuenta-banco').props.value, change === 'cuenta' ? bankAccounts[1].id : '')
      assert.match(html(page.tree), new RegExp(`Consulta actualizada para ${change === 'empresa' ? 'VOLA' : 'IO'}`)); page.dispose()
    }
    for (const returnedAccount of [undefined, null, bankAccounts[1].id]) {
      let calls = 0
      const page = mount(async () => response(++calls === 1 ? bankView : { ...bankView, cuentaSeleccionadaId: returnedAccount }), { canWrite: false, canExport: false })
      await page.flush(); byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush()
      assert.equal(calls, 2); assert.match(html(page.tree), /Respuesta de facturas no válida/); assert.match(html(page.tree), /role="alert"/); assert.doesNotMatch(html(page.tree), /Consulta actualizada/)
      assert.equal(button(page.tree, 'Vista previa').props.disabled, true); page.dispose()
    }
    const unmounted = deferred(); let bankSignal: AbortSignal | undefined
    const page = mount(async (url: string, options: any) => { if (url.includes('cuentaId=')) { bankSignal = options.signal; return unmounted.promise }; return response(bankView) }, { canWrite: false, canExport: false })
    await page.flush(); byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush()
    page.dispose(); assert.equal(bankSignal?.aborted, true)
    unmounted.release(response({ ...bankView, cuentaSeleccionadaId: bankAccounts[0].id })); await new Promise(resolve => setImmediate(resolve))
  })
  await test('PREVIEW exige cuentas manuales completas y DESCARGAR exige confirmación inline', async () => {
    const calls: any[] = []
    const page = mount(async (_url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push(body); return response(body?.accion === 'PREVIEW' ? preview : body ? scan(null) : emptyView) })
    await page.flush(); button(page.tree, 'Vista previa').props.onClick(); button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush(); assert.equal(calls.length, 2)
    byId(page.tree, 'm9-cuenta-proveedores').props.onChange({ target: { value: 'abc' } }); await page.flush(); assert.equal(button(page.tree, 'Vista previa').props.disabled, true)
    await makePreview(page); assert.equal(byId(page.tree, 'm9-confirmacion').props.checked, false); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true)
    button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush(); assert.equal(calls.filter(call => call?.accion === 'DESCARGAR').length, 0)
    byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush(); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, false); alwaysOff(page.tree); page.dispose()
  })
  await test('Cuentas, empresa, mes y volver a leer invalidan vista previa y confirmación', async () => {
    for (const change of ['cuentas', 'empresa', 'mes', 'lectura']) {
      const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; if (body?.accion === 'PREVIEW') return response(preview); if (body) return response(scan(null)); const params = new URL(url, 'https://sintetico.invalid').searchParams; return response({ ...emptyView, empresa: params.get('empresa'), mes: params.get('mes') }) })
      await page.flush(); await makePreview(page); byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush()
      if (change === 'cuentas') byId(page.tree, 'm9-cuenta-iva').props.onChange({ target: { value: '4720001' } })
      if (change === 'empresa') byId(page.tree, 'm9-empresa').props.onChange({ target: { value: 'vola' } })
      if (change === 'mes') byId(page.tree, 'm9-mes').props.onChange({ target: { value: '2026-11' } })
      if (change === 'lectura') button(page.tree, 'Volver a leer').props.onClick()
      await page.flush(); assert.equal(byId(page.tree, 'm9-confirmacion').props.checked, false); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true); assert.doesNotMatch(html(page.tree), /hash-sintetico/); page.dispose()
    }
  })
  await test('Cambio cuentas cancela PREVIEW pendiente y descarta su respuesta vieja', async () => {
    const pending = deferred(); let signal: any
    const page = mount(async (_url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; if (body?.accion === 'PREVIEW') { signal = options.signal; return pending.promise }; return response(body ? scan(null) : emptyView) })
    await page.flush(); await fillAccounts(page); button(page.tree, 'Vista previa').props.onClick(); await page.flush()
    byId(page.tree, 'm9-cuenta-compras').props.onChange({ target: { value: '6000001' } }); assert.equal(signal.aborted, true)
    pending.release(response(preview)); await page.flush(); assert.doesNotMatch(html(page.tree), /hash-sintetico/); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true); page.dispose()
  })
  await test('Escritor con exportar descarga CSV solo tras PREVIEW+checkbox, petición exacta, sin terceros', async () => {
    const downloads: any[] = []; const calls: any[] = []; let revoked = 0
    const urlDouble = { createObjectURL: () => 'blob:sintetico-local', revokeObjectURL: (url: string) => { assert.equal(url, 'blob:sintetico-local'); revoked++ } }
    const documentDouble = { body: { appendChild() {} }, createElement(tag: string) { assert.equal(tag, 'a'); const link: any = { click() { downloads.push({ href: link.href, download: link.download }) }, remove() {} }; return link } }
    const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; calls.push(body); if (body?.accion === 'PREVIEW' || body?.accion === 'DESCARGAR') assert.equal(url, `${API}/exportar`); if (body?.accion === 'DESCARGAR') return { ok: true, status: 200, headers: new Headers({ 'Content-Type': 'text/csv; charset=utf-8' }), blob: async () => new Blob([preview.csv]) }; const selected = body ? null : new URL(url, 'https://sintetico.invalid').searchParams.get('cuentaId'); return response(body?.accion === 'PREVIEW' ? preview : body ? scan(null) : { ...bankView, cuentaSeleccionadaId: selected }) }, { canWrite: true, canExport: true }, { URL: urlDouble, document: documentDouble })
    await page.flush(); byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: bankAccounts[0].id } }); await page.flush(); await makePreview(page); byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush(); button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush()
    assert.deepEqual(calls[3], { accion: 'PREVIEW', empresa: 'io', mes: '2026-12', cuentas: accounts })
    assert.deepEqual(calls[4], { accion: 'DESCARGAR', empresa: 'io', mes: '2026-12', cuentas: accounts, hash: 'hash-sintetico', confirmacion: true })
    assert.deepEqual(downloads, [{ href: 'blob:sintetico-local', download: 'M9-BORRADOR-io-2026-12.csv' }]); assert.equal(revoked, 1); assert.equal(byId(page.tree, 'm9-confirmacion').props.checked, false); assert.match(html(page.tree), /CSV BORRADOR descargado/); alwaysOff(page.tree); page.dispose()
  })
  await test('Vista previa no lista y errores 409/503 en descarga impiden descargar y obligan a nueva revisión', async () => {
    for (const status of [409, 503]) {
      let downloads = 0
      const page = mount(async (_url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; if (body?.accion === 'DESCARGAR') { downloads++; return response({}, status) }; return response(body?.accion === 'PREVIEW' ? preview : body ? scan(null) : emptyView) })
      await page.flush(); await makePreview(page); byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush(); button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush(); await page.flush()
      assert.equal(downloads, 1); assert.match(html(page.tree), /role="alert"/); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true); assert.doesNotMatch(html(page.tree), /hash-sintetico/); page.dispose()
    }
    const page = mount(async (_url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; return response(body?.accion === 'PREVIEW' ? { ...preview, listo: false } : body ? scan(null) : emptyView) })
    await page.flush(); await makePreview(page); assert.equal(byId(page.tree, 'm9-confirmacion').props.disabled, true); assert.equal(button(page.tree, 'Descargar CSV BORRADOR').props.disabled, true); alwaysOff(page.tree); page.dispose()
  })
  await test('Cambio ámbito cancela descarga pendiente antes de generar enlace local', async () => {
    const pending = deferred(); let downloadSignal: any; let links = 0
    const page = mount(async (url: string, options: any) => { const body = options.body ? JSON.parse(options.body) : null; if (body?.accion === 'DESCARGAR') { downloadSignal = options.signal; return pending.promise }; const empresa = url.includes('vola') ? 'vola' : 'io'; return response(body?.accion === 'PREVIEW' ? preview : body ? scan(null) : { ...emptyView, empresa }) }, { canWrite: true, canExport: true }, { document: { createElement() { links++; assert.fail('No enlace tras cancelación') } } })
    await page.flush(); await makePreview(page); byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } }); await page.flush(); button(page.tree, 'Descargar CSV BORRADOR').props.onClick(); await page.flush()
    byId(page.tree, 'm9-empresa').props.onChange({ target: { value: 'vola' } }); await page.flush(); assert.equal(downloadSignal.aborted, true)
    pending.release({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'text/csv' }), blob: async () => new Blob([preview.csv]) }); await page.flush(); assert.equal(links, 0); alwaysOff(page.tree); page.dispose()
  })
  console.log(`M9 UI: ${count} pruebas sintéticas SSR correctas. Sin red ni datos reales.`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
