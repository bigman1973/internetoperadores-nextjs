/** TANDA3 · Modal de edición: fuentes reales en VM, hooks/SSR y transporte simulado.
 * env -i PATH="$PATH" HOME=/home/ubuntu node_modules/.bin/tsx scripts/test-tanda3-ficha-editor-modal.tsx
 * Sin .env, BD, sesiones reales, navegación, HTTP, ISP, M365 ni proveedores.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const local = createRequire(import.meta.url)
const { transformSync } = createRequire(local.resolve('tsx/package.json'))('esbuild')
const plain = (v: any) => JSON.parse(JSON.stringify(v))
let passed = 0, forbidden = 0
const deny = () => { forbidden++; throw Error('EFECTO_REAL_PROHIBIDO') }
function execute(file: string, deps: Record<string, any>, globals: any = {}) {
  const module = { exports: {} as any }
  const code = transformSync(readFileSync(file, 'utf8'), { loader: file.endsWith('.tsx') ? 'tsx' : 'ts', jsx: 'automatic', format: 'cjs', target: 'es2022', platform: 'node' }).code
  runInNewContext(code, { module, exports: module.exports, Date, Intl, console, AbortController, process: { env: {} }, fetch: deny, ...globals,
    require(id: string) { assert.ok(Object.hasOwn(deps, id), `${file}: import no autorizado ${id}`); return deps[id] },
  }, { filename: `${file}:offline`, timeout: 5000 })
  return module.exports
}
const policy = execute('lib/m365-legacy-policy.ts', {})
const ispPolicy = execute('lib/isp-origen-policy.ts', {})
const identity = execute('lib/area1-isp-identidad.ts', { './isp-origen-policy': ispPolicy })
const jsx = (type: any, props: any) => ({ type, props })
const runtime = { jsx, jsxs: jsx, Fragment: 'fragment' }
const same = (a: any[], b: any[]) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
class Hooks {
  index = 0; slots: any[] = []; pending = new Map<number, () => void>()
  memo(fn: any, deps: any[]) { const i = this.index++; if (!this.slots[i] || !same(this.slots[i].deps, deps)) this.slots[i] = { deps, value: fn() }; return this.slots[i].value }
  api = {
    useState: (initial: any) => { const i = this.index++; if (!this.slots[i]) this.slots[i] = { value: typeof initial === 'function' ? initial() : initial }; return [this.slots[i].value, (v: any) => { this.slots[i].value = typeof v === 'function' ? v(this.slots[i].value) : v }] },
    useRef: (current: any) => { const i = this.index++; return this.slots[i] ||= { current } },
    useMemo: (fn: any, deps: any[]) => this.memo(fn, deps), useCallback: (fn: any, deps: any[]) => this.memo(() => fn, deps),
    useEffect: (fn: any, deps: any[]) => { const i = this.index++, old = this.slots[i]; if (old && same(old.deps, deps)) return; this.slots[i] = { deps, cleanup: old?.cleanup }; this.pending.set(i, () => { this.slots[i].cleanup?.(); this.slots[i].cleanup = fn() }) },
  }
  flush() { const queue = [...this.pending.values()]; this.pending.clear(); queue.forEach(fn => fn()) }
  cleanup() { this.slots.forEach(s => s?.cleanup?.()) }
}
function nodes(v: any): any[] { return Array.isArray(v) ? v.flatMap(nodes) : v && typeof v === 'object' ? [v, ...nodes(v.props?.children)] : [] }
function text(v: any): string { return Array.isArray(v) ? v.map(text).join('') : v && typeof v === 'object' ? text(v.props?.children) : v == null || typeof v === 'boolean' ? '' : String(v) }
const cuenta = { id: 'row-interno', fuente: 'area1', codigo: '99', nombre: 'Razón ISP', cif: 'B22222222', nif: null, docNormalizado: 'B22222222', enlace: 'directo', ispClienteId: 'source-secret', presente: true, importacionId: 'carga-secret' }
const identidad = { protegida: true, nombre: 'Razón ISP', nif: 'B22222222', estadoLectura: 'ISP', variasIdentidades: false, identidadCrm: { nombre: 'Nombre CRM', nif: 'B11111111' }, discrepancias: ['discrepancia con ISP'], cuentas: [cuenta] }
const ficha = { hoyIso: '2026-11-28', nivel: 'COMERCIAL', empresa: { id: 'empresa/fixture', nombre: 'Razón ISP', nif: 'B22222222', iniciales: 'RI', tipo: 'Empresa', estado: { tono: 'ok', txt: 'Cliente activo' } }, identidadIsp: identidad,
  resumen: { puntos: ['Resumen local'], origen: 'local' }, kpis: [], eventos: [], personas: [], contratos: [], negocios: [], tareas: [], avisos: [], datos: [], comunicaciones: [], rentabilidad: null, subida: null, verMargen: false,
  facturacion: { meses: [], serie: [], hayFacturas: false, facturas: [], anio: 2026, cobrado: null, pendiente: null },
}
const m365 = { aviso: null, corporativo: '', connectUrl: '/fixture', conexion: { enabled: false, connected: false, email: null, m365: false, envios: false } }
function modules(react: any, rt: any, globals: any = {}) {
  const form = execute('components/admin/CrmCompanyForm.tsx', { react, 'react/jsx-runtime': rt, 'next/navigation': { useRouter: () => globals.router || { refresh: deny, push: deny } }, '@heroicons/react/24/outline': { MagnifyingGlassIcon: () => null }, './RoleContext': { useRole: () => ({ isSuperAdmin: false, hasAreaAccess: () => false }) } }, globals)
  const modal = execute('components/admin/CrmCompanyEditModal.tsx', { react, 'react/jsx-runtime': rt, './CrmCompanyForm': form, '@heroicons/react/24/outline': { XMarkIcon: () => null } }, globals)
  const ui = execute('components/admin/FichaCliente.tsx', { react, 'react/jsx-runtime': rt, './CrmCompanyEditModal': modal, '@/lib/m365-legacy-policy': policy }, globals)
  return { form, modal, ui }
}
const real = modules(local('react'), local('react/jsx-runtime'))
const company = { ...real.form.EMPTY_COMPANY, id: ficha.empresa.id, version: 7, nombre: identidad.nombre, nif: identidad.nif, nombreComercial: 'Alias local', sector: 'Sector previo', descripcion: 'Descripción completa local', identidadIsp: identidad }
function harness() {
  let current: Hooks
  const react = Object.fromEntries(Object.keys(new Hooks().api).map(key => [key, (...args: any[]) => (current.api as any)[key](...args)]))
  const calls: any[] = [], listeners = new Set<any>(), navigation: any[] = []
  let refreshes = 0, closes = 0, response: any = { ok: true, json: async () => ({ success: true }) }
  const doc: any = { activeElement: { focus() {} }, addEventListener(kind: string, fn: any) { if (kind === 'keydown') listeners.add(fn) }, removeEventListener(kind: string, fn: any) { if (kind === 'keydown') listeners.delete(fn) } }
  const location: any = { hash: '#contratos', reload: deny }
  Object.defineProperty(location, 'href', { set(v) { navigation.push(v) } })
  const mod = modules(react, runtime, { document: doc, location, history: { replaceState: deny }, window: { print: deny, scrollTo: deny, confirm: () => true }, setTimeout() { return 0 }, clearTimeout() {},
    router: { refresh() { refreshes++ }, push: deny }, fetch(url: string, init: any) { calls.push({ url, init, body: plain(JSON.parse(init.body)) }); return Promise.resolve(response) },
  })
  function mount(component: any, props: any) {
    const hooks = new Hooks(); let tree: any
    const h = { hooks, props, render() { current = hooks; hooks.index = 0; tree = component(props); return nodes(tree) }, find(fn: any) { const n = nodes(tree).find(fn); assert.ok(n, 'Control ausente'); return n }, get all() { return nodes(tree) }, get tree() { return tree } }
    h.render(); return h
  }
  return { mod, mount, calls, navigation, listeners, doc, get refreshes() { return refreshes }, get closes() { return closes }, close() { closes++ }, response(v: any) { response = v } }
}
async function test(name: string, fn: () => any) { await fn(); passed++; console.log(`OK ${name}`) }
async function main() {
  await test('SSR: elimina técnicos para todos los niveles, conserva cuentas, discrepancias y NIF ISP', () => {
    for (const nivel of ['COMERCIAL', 'GERENTE', 'SUPERADMIN']) {
      const html = renderToStaticMarkup(createElement(real.ui.default, { ficha: { ...ficha, nivel }, companyEditor: company, puedeEscribir: true, m365 }))
      assert.doesNotMatch(html, /Snapshot Área 1|id fuente|source-secret|carga-secret|Datos CRM conservados|enlace directo/)
      for (const visible of ['Cuenta 99 de ISP', 'B22222222', 'discrepancia con ISP', 'Editar datos']) assert.ok(html.includes(visible), visible)
    }
    const html = renderToStaticMarkup(createElement(real.modal.default, { company, close() {} }))
    assert.match(html, /role="dialog"/); assert.match(html, /aria-modal="true"/)
    assert.equal((html.match(/<input[^>]*disabled=""/g) || []).length, 2)
    assert.doesNotMatch(html, /Datos CRM conservados|source-secret|carga-secret/)
  })
  await test('Más > Editar datos abre modal real sin navegar, conserva pestaña; Cerrar y Cancelar cierran', () => {
    const h = harness(), p = { ficha, companyEditor: company, puedeEscribir: true, puedeEscribirContactos: false, m365 }
    const f = h.mount(h.mod.ui.default, p); f.hooks.flush(); f.render()
    const choose = () => f.find(n => n.type === 'select' && n.props['aria-label'] === 'Más acciones').props.onChange({ target: { value: 'Editar datos' } })
    choose(); f.render()
    assert.equal(f.find(n => n.props.id === 'v-contratos').props.hidden, false)
    const opened = f.find(n => n.type === h.mod.modal.default)
    assert.equal(opened.props.company.version, 7); assert.equal(opened.props.company.descripcion, company.descripcion)
    const modal = h.mount(h.mod.modal.default, opened.props)
    modal.find(n => n.type === 'button' && n.props['aria-label'] === 'Cerrar').props.onClick(); f.render()
    assert.ok(!f.all.some(n => n.type === h.mod.modal.default))
    choose(); f.render()
    const m = h.mount(h.mod.modal.default, f.find(n => n.type === h.mod.modal.default).props)
    const form = h.mount(h.mod.form.default, m.find(n => n.type === h.mod.form.default).props)
    form.find(n => n.type === 'button' && text(n) === 'Cancelar').props.onClick(); f.render()
    assert.ok(!f.all.some(n => n.type === h.mod.modal.default)); assert.equal(h.calls.length, 0); assert.equal(h.navigation.length, 0)
  })
  await test('Sin permiso, sin datos o empresa distinta: no opción/modal; callback retenido tras revocación no abre', () => {
    for (const extra of [{ puedeEscribir: false }, { companyEditor: null }, { companyEditor: { ...company, id: 'otra' } }]) {
      const h = harness(), f = h.mount(h.mod.ui.default, { ficha, m365, companyEditor: company, puedeEscribir: true, ...extra })
      assert.ok(!f.all.some(n => n.type === 'option' && text(n) === 'Editar datos'))
      f.find(n => n.type === 'select' && n.props['aria-label'] === 'Más acciones').props.onChange({ target: { value: 'Editar datos' } }); f.render()
      assert.ok(!f.all.some(n => n.type === h.mod.modal.default)); assert.equal(h.calls.length + h.navigation.length, 0)
    }
    const h = harness(), p = { ficha, m365, companyEditor: company, puedeEscribir: true }, f = h.mount(h.mod.ui.default, p)
    const callback = f.find(n => n.type === 'select' && n.props['aria-label'] === 'Más acciones').props.onChange
    callback({ target: { value: 'Editar datos' } }); f.render(); assert.ok(f.all.some(n => n.type === h.mod.modal.default))
    p.puedeEscribir = false; f.render(); callback({ target: { value: 'Editar datos' } }); f.hooks.flush(); f.render()
    assert.ok(!f.all.some(n => n.type === h.mod.modal.default)); assert.equal(h.calls.length + h.navigation.length, 0)
  })
  await test('Modal: Escape, foco inicial, ciclo Tab y restauración de foco al desmontar', () => {
    const h = harness(), m = h.mount(h.mod.modal.default, { company, close: h.close })
    let focused = '', restored = 0
    h.doc.activeElement = { focus() { restored++ } }
    const first = { focus() { focused = 'first' } }, last = { focus() { focused = 'last' } }
    const section = { focus() { focused = 'dialog' }, querySelectorAll: () => [first, last] }
    m.find(n => n.props.role === 'dialog').props.ref.current = section
    m.hooks.flush(); assert.equal(focused, 'dialog')
    h.doc.activeElement = last; let prevented = 0
    for (const fn of h.listeners) fn({ key: 'Tab', preventDefault() { prevented++ } })
    assert.equal(focused, 'first'); assert.equal(prevented, 1)
    for (const fn of h.listeners) fn({ key: 'Escape', preventDefault() {} })
    assert.equal(h.closes, 1); m.hooks.cleanup(); assert.equal(h.listeners.size, 0); assert.equal(restored, 1)
  })
  await test('Formulario real: PATCH local sólo changed + version; nunca nombre/NIF/metadata ISP; refresh sin navegación', async () => {
    const h = harness(), f = h.mount(h.mod.form.default, { initial: company, companyId: company.id, version: 7, close: h.close })
    f.hooks.flush(); assert.equal(h.calls.length, 0)
    for (const value of [company.nombre, company.nif]) assert.equal(f.find(n => n.type === 'input' && n.props.value === value).props.disabled, true)
    f.find(n => n.type === 'input' && n.props.value === 'Sector previo').props.onChange({ target: { value: 'Sector actualizado' } }); f.render()
    // Un callback forzado del campo disabled tampoco puede colar identidad fiscal en el payload.
    f.find(n => n.type === 'input' && n.props.value === company.nombre).props.onChange({ target: { value: 'Intento bloqueado' } }); f.render()
    await f.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} })
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, '/api/admin/crm/empresas/empresa%2Ffixture'); assert.equal(h.calls[0].init.method, 'PATCH')
    assert.deepEqual(h.calls[0].body, { sector: 'Sector actualizado', version: 7, confirmarCambioTipo: false })
    assert.equal(h.refreshes, 1); assert.equal(h.closes, 1); assert.equal(h.navigation.length, 0)
  })
  await test('Formulario sin cambios no envía; 409 mantiene error/modal sin refresh; identidad local editable', async () => {
    const no = harness(), unchanged = no.mount(no.mod.form.default, { initial: company, companyId: company.id, version: 7, close: no.close })
    await unchanged.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(no.calls.length, 0); assert.equal(no.closes, 1)
    const h = harness(); h.response({ ok: false, json: async () => ({ error: 'Conflicto de versión' }) })
    const f = h.mount(h.mod.form.default, { initial: company, companyId: company.id, version: 7, close: h.close })
    f.find(n => n.type === 'input' && n.props.value === 'Sector previo').props.onChange({ target: { value: 'Nuevo sector' } }); f.render()
    await f.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); f.render()
    assert.match(text(f.find(n => n.props.role === 'alert')), /Conflicto de versión/); assert.equal(h.refreshes + h.closes, 0)
    const l = harness(), initial = { ...company, identidadIsp: { ...identidad, protegida: false } }, localForm = l.mount(l.mod.form.default, { initial, companyId: company.id, version: 7 })
    assert.equal(localForm.find(n => n.type === 'input' && n.props.value === initial.nombre).props.disabled, false)
    localForm.find(n => n.type === 'input' && n.props.value === initial.nombre).props.onChange({ target: { value: 'Empresa local' } }); localForm.render()
    await localForm.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); assert.equal(l.calls[0].body.nombre, 'Empresa local')
  })
  await test('Workspace viejo conserva Editar datos con el mismo modal y sus permisos/actuación', () => {
    for (const access of [{ write: true, acting: false }, { write: false, acting: false }, { write: true, acting: true }]) {
      const h = harness(), hooks = new Hooks()
      const workspace = execute('components/admin/CrmCompanyWorkspace.tsx', { react: hooks.api, 'react/jsx-runtime': runtime,
        'next/link': { __esModule: true, default: 'a' }, 'next/navigation': { useRouter: () => ({ refresh: deny }) },
        '@heroicons/react/24/outline': new Proxy({}, { get: () => () => null }), './CrmCompanyEditModal': h.mod.modal,
        './RoleContext': { useRole: () => ({ isSuperAdmin: false, hasAreaAccess: () => access.write, isViewingAs: access.acting }) },
      })
      const props = { company: { ...company, origen: 'LOCAL', updatedAt: '28/11/2026', importedAt: null, contactCount: 0, customerCount: 0 }, contacts: [], customers: [], canReadContacts: false, canReadClients: false }
      const render = () => { hooks.index = 0; return nodes(workspace.default(props)) }
      let tree = render(); const button = tree.find(n => n.type === 'button' && text(n) === 'Editar datos')
      assert.equal(Boolean(button), access.write && !access.acting)
      if (button) {
        button.props.onClick(); tree = render()
        const modal = tree.find(n => n.type === h.mod.modal.default); assert.ok(modal); assert.equal(modal.props.company.version, 7)
        modal.props.close(); assert.ok(!render().some(n => n.type === h.mod.modal.default))
      }
      assert.equal(h.calls.length + h.navigation.length, 0)
    }
  })
  await test('Página VM: proyección completa sólo escritores, no impersonación; guard ISP fail-closed y ?editar=1 intactos', async () => {
    for (const scenario of [{ write: true }, { write: false }, { write: true, acting: true }, { write: true, identityMissing: true }, { write: true, edit: true }]) {
      const reads: any[] = [], companyRow = { ...company, activo: true, nombre: 'Nombre CRM', nif: 'B11111111', contactos: [], clientes: [], _count: { contactos: 0, clientes: 0 }, updatedAt: new Date('2026-11-28'), sincronizadoAt: null }
      const Ficha = () => null, Workspace = () => null
      let fichaReads = 0
      const db = { usuarioAdmin: { findUnique: async () => ({ activo: true, rol: 'GERENTE', roles: [] }) }, crmEmpresa: { findFirst: async (q: any) => { reads.push(plain(q)); return companyRow } },
        crmEmpresaCliente: { findMany: async () => [] }, ispClienteArea1: { findMany: async () => [] }, ispVinculoArea1: { findMany: async () => [] } }
      const page = execute('app/admin/crm/empresas/[id]/page.tsx', { 'react/jsx-runtime': runtime, 'next/navigation': { notFound: deny }, '@/lib/prisma': { __esModule: true, default: db },
        '@/lib/permisos': { registrarArea: async () => null, verificarPermisoServer: async () => ({ escritura: scenario.write }) }, '@/lib/admin-area-auth': { requireAdminAreaRead: async () => ({ user: { id: '7', role: 'GERENTE' }, impersonation: scenario.acting ? {} : undefined }) },
        '@/lib/crm-empresas-auth': { canAccessCrmRelated: async () => false }, '@/lib/area1-ficha-cliente': { cargarFichaCliente: async () => { fichaReads++; return { ...ficha, identidadIsp: scenario.identityMissing ? undefined : identidad } } },
        '@/lib/area1-crm-resumen-vista': { nivelDe: () => 'GERENTE' }, '@/lib/area1-m365': { avisoAislamiento: () => null }, '@/lib/area1-puertas-produccion': { fichaNuevaHabilitada: () => true, fichaNuevaDisponibleParaRol: () => true },
        '@/lib/email': { getDefaultEmailSender: () => '' }, '@/lib/outlook-user-connection': { getOutlookConnectionStatus: async () => m365.conexion }, '@/lib/area1-isp-identidad': identity,
        '@/components/admin/FichaCliente': { __esModule: true, default: Ficha }, '@/components/admin/CrmCompanyWorkspace': { __esModule: true, default: Workspace }, '@/components/admin/CrmCompanyContactsMore': { __esModule: true, default: () => null }, '@/components/admin/CrmIspFichaResumen': { __esModule: true, default: () => null },
        '@/components/io-ui/fonts': { ioFontClasses: '' }, '@/components/io-ui/io-ui.css': {}, './area1-ficha.css': {},
      })
      const tree = await page.default({ params: Promise.resolve({ id: company.id }), searchParams: Promise.resolve({ editar: scenario.edit ? '1' : undefined }) })
      if (scenario.edit) { assert.ok(nodes(tree).some(n => n.type === Workspace)); assert.equal(fichaReads, 0); continue }
      const p = nodes(tree).find(n => n.type === Ficha).props
      const canEdit = scenario.write && !scenario.acting
      assert.equal(p.puedeEscribir, canEdit); assert.equal(reads.length, canEdit ? 1 : 0)
      if (!canEdit) assert.equal(p.companyEditor, null)
      else {
        assert.equal(p.companyEditor.version, 7); assert.equal(p.companyEditor.descripcion, company.descripcion)
        assert.equal(p.companyEditor.identidadIsp.protegida, true)
        assert.equal(p.companyEditor.nombre, scenario.identityMissing ? 'Origen ISP no verificable' : 'Razón ISP')
        if (scenario.identityMissing) assert.equal(p.companyEditor.identidadIsp.estadoLectura, 'ORIGEN_NO_VERIFICABLE')
        assert.equal(reads[0].select.version, true); assert.ok(!reads[0].include)
      }
    }
  })
  assert.equal(forbidden, 0)
  console.log(`PASS ${passed} pruebas comportamentales; BD/HTTP/navegación/proveedores reales: 0`)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
