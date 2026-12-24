/** Tanda 3 · Ficha Production: puertas existentes de correo/IA y conexión Outlook.
 * Ejecutar: node_modules/.bin/tsx scripts/test-tanda3-ficha-m365-ui.ts
 * Fuente real compilada/exportada sólo en memoria. SSR real + harness de hooks,
 * efectos, callbacks antiguos y respuestas diferidas. Sin HTTP, BD, .env ni proveedor.
 * El harness no sustituye pruebas de autenticación/endpoints ni un navegador React.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const requireLocal = createRequire(import.meta.url)
const { transformSync } = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild')
const sourcePath = fileURLToPath(new URL('../components/admin/FichaCliente.tsx', import.meta.url))
const policyPath = fileURLToPath(new URL('../lib/m365-legacy-policy.ts', import.meta.url))
const source = readFileSync(sourcePath, 'utf8')
const compiled = transformSync(`${source}\nexport { Drawer, Timeline, Bars }\n`, {
  loader: 'tsx', jsx: 'automatic', format: 'cjs', platform: 'node', target: 'es2022', sourcefile: sourcePath,
}).code
const policyModule = { exports: {} as Record<string, any> }
runInNewContext(transformSync(readFileSync(policyPath, 'utf8'), { loader: 'ts', format: 'cjs', platform: 'node' }).code, {
  module: policyModule, exports: policyModule.exports, process: { env: {} },
  require(id: string) { throw new Error(`Import de policy no permitido: ${id}`) },
})
const policy = policyModule.exports
const MESSAGE: string = policy.M365_LEGACY_PENDING_MESSAGE
assert.equal(MESSAGE, 'Envio pendiente de activar (se hara desde Mi Outlook)')
const DRAWER_MESSAGE = 'Correo y reuniones en Outlook: pendiente de activar.'

type Conexion = { enabled: boolean; connected: boolean; email: string | null; mail?: boolean; m365?: boolean; envios?: boolean; lectura?: boolean; mailRead?: boolean; calendarRead?: boolean }
type RoleState = { isViewingAs: boolean; effectiveUserId?: number | null; permissionsSnapshotPending?: boolean }
const mockRoleContext = (roleState: RoleState = { isViewingAs: false }) => ({ useRole: () => ({ effectiveUserId: null, permissionsSnapshotPending: false, ...roleState }) })
const closed: Conexion = { enabled: true, connected: false, email: null, mail: false, m365: false, envios: false }
const open: Conexion = { ...closed, m365: true, envios: true }
const readOnly: Conexion = { ...closed, connected: true, email: 'propio@example.invalid', lectura: true, mailRead: true, calendarRead: true }
const READ_MESSAGE = 'Outlook: solo lectura. Los envíos y la creación de reuniones siguen cerrados.'
const fixture = {
  empresa: { id: 'empresa-fixture', nombre: 'Empresa ficticia', iniciales: 'EF', nif: null, tipo: 'Empresa', estado: { tono: 'ok', txt: 'Cliente activo' } },
  personas: [{ id: 'persona-fixture', nombre: 'Persona ficticia', iniciales: 'PF', papel: 'sin dato', email: 'persona@example.invalid', ultimo: 'sin dato' }],
  eventos: [{ id: 'evento-fixture', cat: 'mail', titulo: 'Conversación histórica', fuente: 'Outlook', cuando: 'ayer', fechaIso: '2026-11-25T10:00:00Z', tipo: 'Correo recibido', quien: 'Persona ficticia', texto: 'Actividad conservada', acciones: ['responder'], contactoId: 'persona-fixture' }],
  kpis: [], contratos: [], negocios: [], tareas: [], avisos: [], datos: [], comunicaciones: [],
  facturacion: { hayFacturas: false, facturas: [], meses: [], serie: [], anio: 2026, cobrado: null, pendiente: null, formaPago: null },
  rentabilidad: null, verMargen: false,
  subida: { pctMedio: 2, subidaMes: 2, subidaAnio: 24, fechaLimiteAviso: null, fechaEfecto: null },
}
const connectUrl = '/__fixture__/outlook/connect'
const m365 = (conexion: Conexion) => ({ conexion: { ...conexion }, aviso: null, corporativo: 'corporativo@example.invalid', connectUrl })
const fichaProps = (conexion: Conexion) => ({ ficha: fixture, m365: m365(conexion), puedeEscribir: true })
const drawerProps = (kind: 'mail' | 'ai' | 'meet', conexion: Conexion) => ({
  ...fichaProps(conexion), cajon: { kind }, onClose() {}, onOpen(_c: unknown) {}, toast(_m: string) {},
})
let forbiddenCalls = 0
function forbiddenFetch(): never { forbiddenCalls++; throw new Error('HTTP/DB/PROVEEDOR PROHIBIDO') }
function load(react: unknown, jsxRuntime: unknown, extra: Record<string, unknown> = {}, roleState: RoleState = { isViewingAs: false }): Record<string, any> {
  const module = { exports: {} }
  runInNewContext(compiled, {
    module, exports: module.exports, console, Date, Intl, URLSearchParams, AbortController,
    fetch: forbiddenFetch,
    // Timers, ubicación y DOM son objetos locales; nunca se navega ni se recarga de verdad.
    setTimeout() { return 0 }, clearTimeout() {},
    crypto: { randomUUID: () => 'request-fixture' },
    history: { replaceState() {} }, location: { hash: '', reload() {} },
    document: { addEventListener() {}, removeEventListener() {} }, window: { scrollTo() {}, print() {} },
    ...extra,
    require(id: string) {
      if (id === 'react') return react
      if (id === 'react/jsx-runtime') return jsxRuntime
      if (id === '@/lib/m365-legacy-policy') return policy
      if (id === './RoleContext') return mockRoleContext(roleState)
      if (id === './CrmCompanyEditModal') return { __esModule: true, default() { throw Error('EDITOR_NO_SOLICITADO') } }
      throw new Error(`Import de runtime no permitido: ${id}`)
    },
  }, { filename: `${sourcePath}:memory-ui-test`, timeout: 5000 })
  return module.exports
}
const real = load(requireLocal('react'), requireLocal('react/jsx-runtime'))
function ssr(name: 'default' | 'Drawer' | 'Bars', props: unknown, roleState?: RoleState): string {
  const ui = roleState ? load(requireLocal('react'), requireLocal('react/jsx-runtime'), {}, roleState) : real
  return renderToStaticMarkup(createElement(ui[name] as ComponentType<any>, props as any))
}
const links = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([^<]+)<\/a>/g)]
  .filter(match => match[1] === connectUrl).map(match => match[2])

type Node = { type: any; props: Record<string, any> }
function nodes(node: any): Node[] {
  if (Array.isArray(node)) return node.flatMap(nodes)
  if (!node || typeof node !== 'object') return []
  return [node, ...nodes(node.props?.children), ...nodes(node.props?.pie)]
}
const text = (node: any): string => {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node !== 'object') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}
const sameDeps = (a?: unknown[], b?: unknown[]) => Boolean(a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i])))
class Hooks {
  index = 0
  slots: any[] = []
  pending = new Map<number, () => void>()
  api = {
    useState: (initial: any) => {
      const i = this.index++
      if (!(i in this.slots)) this.slots[i] = { value: typeof initial === 'function' ? initial() : initial }
      return [this.slots[i].value, (value: any) => { this.slots[i].value = typeof value === 'function' ? value(this.slots[i].value) : value }]
    },
    useRef: (current: any) => {
      const i = this.index++
      if (!(i in this.slots)) this.slots[i] = { current }
      return this.slots[i]
    },
    useMemo: (fn: () => any, deps?: unknown[]) => this.memo(fn, deps),
    useCallback: (fn: (...args: any[]) => any, deps?: unknown[]) => this.memo(() => fn, deps),
    useEffect: (fn: () => any, deps?: unknown[]) => {
      const i = this.index++, old = this.slots[i]
      if (old && sameDeps(old.deps, deps)) return
      this.slots[i] = { deps, cleanup: old?.cleanup }
      this.pending.set(i, () => {
        this.slots[i].cleanup?.()
        this.slots[i].cleanup = fn()
      })
    },
  }
  memo(fn: () => any, deps?: unknown[]) {
    const i = this.index++, old = this.slots[i]
    if (!old || !sameDeps(old.deps, deps)) this.slots[i] = { deps, value: fn() }
    return this.slots[i].value
  }
  flush() { const queue = [...this.pending.values()]; this.pending.clear(); queue.forEach(fn => fn()) }
  unmount() { this.pending.clear(); this.slots.forEach(slot => slot.cleanup?.()) }
}
type Call = { url: string; init: any; body?: any }
function harness(name: 'default' | 'Drawer', props: any, options: { defer?: boolean; roleState?: RoleState; response?: any } = {}) {
  const hooks = new Hooks(), calls: Call[] = [], deferred: Array<{ call: Call; resolve: (response: any) => void }> = []
  const roleState = options.roleState || { isViewingAs: false }
  const jsx = (type: any, props: any): Node => ({ type, props })
  let reloads = 0, closes = 0, opens = 0
  const toasts: string[] = []
  if (name === 'Drawer') {
    props.onClose = () => { closes++ }
    props.onOpen = () => { opens++ }
    props.toast = (message: string) => { toasts.push(message) }
  }
  const module = load(hooks.api, { jsx, jsxs: jsx, Fragment: 'fragment' }, {
    location: { hash: '', reload() { reloads++ } },
    setTimeout(fn: () => void, ms: number) { if (ms < 1000) fn(); return 0 },
    fetch(url: string, init: any) {
      const empresaLocal = /^\/api\/admin\/crm\/empresas\/[^/]+$/.test(url) && init.method === 'POST' && JSON.parse(init.body).action === 'registrar_actividad'
      assert.ok(empresaLocal || /^\/api\/admin\/crm\/(?:empresas|contactos)\/[^/]+\/(?:resumen-ia|correos-recibidos|m365\/borrador\?|actividades)/.test(url), `Ruta mock inesperada: ${url}`)
      const call = { url, init, body: init.body ? JSON.parse(init.body) : undefined }
      calls.push(call)
      if (options.defer) return new Promise(resolve => deferred.push({ call, resolve }))
      return Promise.resolve({ ok: true, json: async () => options.response ?? (url.includes('resumen-ia') ? { puntos: ['Resumen ficticio'] }
        : url.includes('borrador') ? { asunto: 'Propuesta ficticia', cuerpo: 'Mensaje ficticio', avisos: [] }
          : url.includes('correos-recibidos') ? { eventos: [], direcciones: 1, dias: 7 } : { success: true }) })
    },
  }, roleState)
  let tree: any
  const render = () => { hooks.index = 0; tree = module[name](props); return nodes(tree) }
  render()
  return {
    props, calls, deferred, hooks, render, roleState,
    get all() { return nodes(tree) },
    get counters() { return { reloads, closes, opens, toasts } },
    find(predicate: (node: Node) => boolean) { const node = nodes(tree).find(predicate); assert.ok(node, 'Control real de ficha no encontrado'); return node },
    button(label: string) { return this.find(n => n.type === 'button' && text(n) === label) },
    update(conexion: Partial<Conexion>) { props.m365 = { ...props.m365, conexion: { ...props.m365.conexion, ...conexion } }; render() },
    updateRole(value: Partial<RoleState>) { Object.assign(roleState, value); render() },
    updateIdentity(empresaId: string) { props.ficha = { ...props.ficha, empresa: { ...props.ficha.empresa, id: empresaId } }; render() },
  }
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
let passed = 0
let failed = 0
async function test(name: string, run: () => unknown) {
  try { await run(); passed++; console.log(`OK ${name}`) }
  catch (error) { failed++; console.error(`FAIL ${name}`); console.error(error) }
}

const READ_BUTTONS = ['Ver correos recibidos en mi Outlook', 'Ver reuniones en mi Outlook'] as const
type ReadHarness = ReturnType<typeof harness>
const timelines = (h: ReadHarness) => h.all.filter(n => typeof n.type === 'function' && n.type.name === 'Timeline')
function assertNoReadLeak(h: ReadHarness, marker: string) {
  assert.ok(timelines(h).length > 0)
  for (const n of timelines(h)) {
    assert.ok(n.props.eventos.some((e: any) => e.id === 'evento-fixture'), 'Se conserva la actividad nativa')
    assert.ok(!JSON.stringify(n.props.eventos).includes(marker), 'La actividad filtrada de una identidad anterior no se muestra')
    assert.ok(!text(n.props.pie).includes(marker), 'Tampoco se filtra por mensajes del pie')
  }
}
function assertReadGet(call: Call, tipo: 'correo' | 'reuniones') {
  assert.equal(call.url, `/api/admin/crm/empresas/empresa-fixture/correos-recibidos${tipo === 'reuniones' ? '?tipo=reuniones' : ''}`)
  assert.equal(call.init.method ?? 'GET', 'GET')
  assert.equal(call.init.cache, 'no-store')
  assert.equal(call.init.body, undefined)
  assert.equal(call.body, undefined)
}
const filteredResponse = (marker: string, tipo: 'correo' | 'reuniones') => ({ eventos: [{ ...fixture.eventos[0], id: marker, titulo: marker, texto: marker, cat: tipo === 'correo' ? 'mail' : 'meet', fechaIso: '2026-12-24T10:00:00Z' }], direcciones: 1, dias: 7 })
const staleChanges: Array<[string, 'correo' | 'reuniones', (h: ReadHarness) => void]> = [
  ['mailRead:false', 'correo', h => h.update({ mailRead: false })],
  ['calendarRead:false', 'reuniones', h => h.update({ calendarRead: false })],
  ['lectura:false', 'correo', h => h.update({ lectura: false })],
  ['lectura:false', 'reuniones', h => h.update({ lectura: false })],
  ['connected:false', 'correo', h => h.update({ connected: false })],
  ['connected:false', 'reuniones', h => h.update({ connected: false })],
  ['enabled:false', 'correo', h => h.update({ enabled: false })],
  ['enabled:false', 'reuniones', h => h.update({ enabled: false })],
  ['identidad Outlook cambiada', 'correo', h => h.update({ email: 'otro@example.invalid' })],
  ['identidad Outlook cambiada', 'reuniones', h => h.update({ email: 'otro@example.invalid' })],
  ['empresa cambiada', 'correo', h => h.updateIdentity('empresa-distinta')],
  ['empresa cambiada', 'reuniones', h => h.updateIdentity('empresa-distinta')],
  ['ctx Acting:true', 'correo', h => h.updateRole({ isViewingAs: true })],
  ['ctx Acting:true', 'reuniones', h => h.updateRole({ isViewingAs: true })],
  ['identidad efectiva cambiada', 'correo', h => h.updateRole({ effectiveUserId: 202 })],
  ['identidad efectiva cambiada', 'reuniones', h => h.updateRole({ effectiveUserId: 202 })],
  ['snapshot de permisos pendiente', 'correo', h => h.updateRole({ permissionsSnapshotPending: true })],
  ['snapshot de permisos pendiente', 'reuniones', h => h.updateRole({ permissionsSnapshotPending: true })],
]
function restoreReadIdentity(h: ReadHarness) {
  h.update(readOnly)
  h.updateIdentity('empresa-fixture')
  h.updateRole({ isViewingAs: false, effectiveUserId: null, permissionsSnapshotPending: false })
}

async function main() {
  await test('SSR ficha cerrada: cabecera, compositor, resumen, personas, respuestas y tarifas no ofrecen correo/IA', () => {
    const html = ssr('default', fichaProps(closed))
    assert.ok(!html.includes('data-open="mail"') && !html.includes('data-open="ai"'))
    for (const label of ['Escribir correo', 'Redactar con IA', 'Proponer correo de seguimiento', 'Responder', 'Preparar aviso con IA']) assert.ok(!html.includes(label), label)
    assert.ok(!/<button[^>]*>Correo<\/button>/.test(html))
    assert.ok(html.includes('No hay resumen disponible.') && html.includes('role="status"'))
    assert.ok(html.includes(DRAWER_MESSAGE))
    assert.ok(!html.includes(MESSAGE), 'El cierre de envío no bloquea ni etiqueta el resumen local')
    assert.ok(html.includes('Conversación histórica') && html.includes('Actividad conservada'))
    for (const label of ['Reunión local', 'Nota', 'Llamada', 'Tarea', 'Preparar la próxima reunión']) assert.ok(html.includes(label), label)
    assert.deepEqual(links(html), [])
  })
  await test('SSR cierre envios:false oculta todas las entradas aunque M365 global siga abierto y conectado', () => {
    const html = ssr('default', fichaProps({ ...open, envios: false, connected: true, mail: true }))
    assert.ok(!html.includes('data-open="mail"') && !html.includes('data-open="ai"') && !html.includes('Responder'))
    assert.ok(!html.includes('Ver correos recibidos en mi Outlook') && html.includes(DRAWER_MESSAGE))
  })
  await test('SSR fichas/drawers: enabled de agenda no basta para Connect con m365:false', () => {
    for (const envios of [false, true]) {
      const conexion = { ...closed, envios }
      for (const kind of ['mail', 'ai', 'meet'] as const) assert.deepEqual(links(ssr('Drawer', drawerProps(kind, conexion))), [])
      assert.deepEqual(links(ssr('default', fichaProps(conexion))), [])
    }
  })
  await test('SSR drawer retenido: correo e IA inhabilitados y aviso exacto; no hay generación ni conexión', () => {
    for (const kind of ['mail', 'ai'] as const) {
      const html = ssr('Drawer', drawerProps(kind, { ...open, envios: false }))
      assert.ok(html.includes('<fieldset disabled=""'))
      assert.ok(html.includes(DRAWER_MESSAGE) && !html.includes(MESSAGE) && html.includes('>Cerrar</button>'))
      assert.ok(!html.includes('data-open="ai"') && !html.includes('Otra versión'))
      assert.deepEqual(links(html), [])
    }
  })
  await test('SSR apertura existente/compatibilidad: entradas mail/IA y Connect según enabled,m365; sin flags nuevos', () => {
    for (const conexion of [open, { enabled: true, connected: false, email: null, mail: false }]) {
      const html = ssr('default', fichaProps(conexion))
      assert.ok(html.includes('Escribir correo') && html.includes('Redactar con IA') && html.includes('Responder con IA'))
      assert.deepEqual(links(ssr('Drawer', drawerProps('mail', conexion))), ['Conectar mi Outlook'])
      assert.deepEqual(links(ssr('Drawer', drawerProps('meet', conexion))), ['Conectar mi Outlook'])
    }
    assert.deepEqual(links(ssr('Drawer', drawerProps('mail', { ...open, enabled: false }))), [])
    assert.deepEqual(links(ssr('Drawer', drawerProps('mail', { ...open, connected: true, mail: false }))), ['Conceder permiso de correo'])
    assert.deepEqual(links(ssr('Drawer', drawerProps('mail', { ...open, connected: true, mail: true }))), [])
    assert.ok(!source.includes('process.env'))
  })
  for (const conexion of [closed, { ...open, envios: false }, { ...open, m365: false }]) {
    await test(`efectos ficha y AI montados bajo cierre envios=${conexion.envios},m365=${conexion.m365}: cero GET IA`, async () => {
      for (const [name, props] of [['default', fichaProps(conexion)], ['Drawer', drawerProps('ai', conexion)]] as const) {
        const h = harness(name, props); h.hooks.flush(); await settle(); h.render()
        assert.equal(h.calls.length, 0)
        assert.ok(h.all.some(n => text(n) === (name === 'Drawer' ? DRAWER_MESSAGE : 'No hay resumen disponible.')))
        h.hooks.unmount()
      }
    })
  }
  await test('efecto resumen retenido de un render abierto consulta la puerta vigente antes de iniciar GET', async () => {
    const h = harness('default', fichaProps(open))
    h.update({ envios: false }); h.hooks.flush(); await settle(); h.render()
    assert.equal(h.calls.length, 0)
  })
  await test('cabecera/personas/timeline/tarifas/compositor: callbacks previos no abren mail/IA tras cierre', async () => {
    const h = harness('default', fichaProps(open))
    const retained = h.all.filter(n => n.type === 'button' && ['mail', 'ai'].includes(n.props['data-open'])).map(n => n.props.onClick)
    const timeline = h.find(n => typeof n.type === 'function' && n.type.name === 'Timeline').props.onOpen
    h.button('Correo').props.onClick(); h.render()
    const save = h.button('Preparar correo').props.onClick
    h.update({ envios: false })
    for (const callback of retained) callback()
    timeline({ kind: 'mail', para: 'persona-fixture' }); timeline({ kind: 'ai', para: 'persona-fixture' }); await save()
    h.hooks.flush(); await settle(); h.render()
    assert.equal(h.calls.length, 0)
    assert.ok(!h.all.some(n => typeof n.type === 'function' && n.type.name === 'Drawer'))
    assert.equal(text(h.find(n => n.props.id === 'toast')), DRAWER_MESSAGE)
  })
  for (const gate of [{ envios: false }, { m365: false }]) {
    await test(`callbacks IA retenidos tras ${JSON.stringify(gate)}: ni GET borrador ni apertura desde mail`, async () => {
      const ai = harness('Drawer', drawerProps('ai', open))
      const proponer = ai.button('Preparar borrador').props.onClick
      ai.update(gate); ai.hooks.flush(); await proponer(); await settle(); ai.render()
      assert.equal(ai.calls.length, 0)
      const mail = harness('Drawer', drawerProps('mail', open))
      const abrir = mail.button('Redactar con IA').props.onClick
      mail.update(gate); abrir(); mail.hooks.flush(); await settle(); mail.render()
      assert.equal(mail.calls.length, 0); assert.equal(mail.counters.opens, 0)
      assert.ok(mail.all.some(n => n.props.role === 'status' && text(n) === DRAWER_MESSAGE))
    })
  }
  await test('correo retenido: cierre envios bloquea callback Enviar incluso con contenido válido; sin POST ni éxito', async () => {
    const h = harness('Drawer', drawerProps('mail', open))
    h.find(n => n.type === 'input' && n.props.value === '').props.onChange({ target: { value: 'Asunto conservado' } })
    h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Mensaje conservado' } }); h.render()
    const enviar = h.button('Enviar').props.onClick
    h.update({ envios: false }); await enviar(); h.render()
    assert.equal(h.calls.length, 0); assert.equal(h.counters.closes, 0); assert.equal(h.counters.reloads, 0); assert.deepEqual(h.counters.toasts, [])
    assert.equal(h.find(n => n.type === 'textarea').props.value, 'Mensaje conservado')
    assert.equal(h.find(n => n.type === 'fieldset').props.disabled, true)
  })
  await test('resumen sin datos: apertura, cierre y reapertura nunca inician IA automáticamente', async () => {
    const h = harness('default', fichaProps(open), { defer: true })
    h.hooks.flush(); assert.equal(h.calls.length, 0)
    h.update({ envios: false }); h.hooks.flush()
    await settle(); h.render(); assert.equal(h.calls.length, 0)
    h.update({ envios: true }); h.hooks.flush(); await settle(); h.render()
    assert.equal(h.calls.length, 0); assert.equal(h.deferred.length, 0)
    assert.ok(h.all.some(n => text(n) === 'No hay resumen disponible.'))
    h.hooks.unmount()
  })
  await test('IA abierta: cero consultas al montar; Preparar borrador y Otra versión sólo por botón manual', async () => {
    const h = harness('Drawer', drawerProps('ai', open))
    h.hooks.flush(); await settle(); h.render(); assert.equal(h.calls.length, 0)
    await h.button('Preparar borrador').props.onClick(); await settle(); h.render()
    assert.equal(h.calls.length, 1); assert.ok(h.calls[0].url.includes('/m365/borrador?'))
    assert.equal(h.calls[0].init.body, undefined)
    assert.equal(h.find(n => n.type === 'textarea').props.value, 'Mensaje ficticio')
    h.hooks.flush(); await settle(); assert.equal(h.calls.length, 1)
    await h.button('Otra versión').props.onClick(); await settle(); h.render()
    assert.equal(h.calls.length, 2); assert.ok(h.calls.every(c => c.url.includes('/m365/borrador?') && c.init.body === undefined))
    assert.equal(h.counters.closes, 0); assert.equal(h.counters.reloads, 0)
    assert.deepEqual(h.counters.toasts, [])
    h.hooks.unmount()
  })
  await test('propuesta IA en vuelo: aborta y conserva borrador al cerrar M365 o envios', async () => {
    for (const gate of [{ envios: false }, { m365: false }]) {
      const h = harness('Drawer', drawerProps('ai', open), { defer: true })
      h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Mi texto conservado' } })
      h.render(); h.hooks.flush(); assert.equal(h.calls.length, 0)
      const proposing = h.button('Preparar borrador').props.onClick()
      assert.equal(h.calls.length, 1)
      h.update(gate); h.hooks.flush(); assert.equal(h.calls[0].init.signal.aborted, true)
      h.deferred[0].resolve({ ok: true, json: async () => ({ asunto: 'IA ANTIGUA', cuerpo: 'NO SOBRESCRIBIR' }) })
      await proposing; await settle(); h.render()
      assert.equal(h.find(n => n.type === 'textarea').props.value, 'Mi texto conservado')
    }
  })
  for (const [label, type] of [['Nota', 'NOTA'], ['Llamada', 'LLAMADA'], ['Tarea', 'TAREA']] as const) {
    await test(`compositor ${label} cerrado: conserva POST local y éxito sin llamadas IA`, async () => {
      const h = harness('default', fichaProps(closed))
      h.button(label).props.onClick(); h.render()
      h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Actividad local ficticia' } }); h.render()
      h.hooks.flush(); await h.button('Guardar').props.onClick(); await settle(); h.render()
      assert.equal(h.calls.length, 1); assert.equal(h.calls[0].body.type, type)
      assert.equal(h.calls[0].init.method, 'POST'); assert.equal(h.calls[0].body.syncOutlook, undefined)
      assert.equal(h.counters.reloads, 1)
    })
  }
  await test('reunión defaultlocal515 preservada: cierre inicia sin Outlook/Teams/invitaciones y guarda local', async () => {
    for (const conexion of [closed, { ...open, envios: false }]) {
      const h = harness('Drawer', drawerProps('meet', conexion))
      const boxes = h.all.filter(n => n.type === 'input' && n.props.type === 'checkbox')
      assert.equal(boxes.length, 0)
      h.hooks.flush(); await h.button('Crear reunión').props.onClick(); await settle(); h.render()
      assert.equal(h.calls.length, 1)
      const body = h.calls[0].body
      assert.equal(body.type, 'REUNION'); assert.equal(body.syncOutlook, false); assert.equal(body.onlineMeeting, false); assert.equal(body.inviteAttendees, false)
      assert.equal(h.counters.closes, 1); assert.deepEqual(h.counters.toasts, ['Reunión guardada en la ficha.'])
      assert.ok(h.all.some(n => n.props.role === 'status' && text(n) === DRAWER_MESSAGE))
    }
  })
  for (const [label, type] of [['Nota', 'NOTA'], ['Llamada', 'LLAMADA'], ['Tarea', 'TAREA']] as const) {
    await test(`empresa sin personas: UI ${label} guarda sin contacto ni proveedor`, async () => {
      const props = { ...fichaProps(closed), ficha: { ...fixture, personas: [] }, puedeEscribirContactos: false }
      const h = harness('default', props)
      h.button(label).props.onClick(); h.render()
      h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Actividad solo empresa' } }); h.render()
      await h.button('Guardar').props.onClick(); await settle(); h.render()
      assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, '/api/admin/crm/empresas/empresa-fixture')
      assert.equal(h.calls[0].body.type, type); assert.equal(h.calls[0].body.action, 'registrar_actividad'); assert.equal(h.calls[0].body.contactId, null)
      assert.equal(h.counters.reloads, 1)
    })
  }
  await test('empresa con personas: selección explícita opcional y permiso local independiente', async () => {
    const h = harness('default', fichaProps(closed))
    h.find(n => n.props['aria-label'] === 'Persona de la actividad (opcional)').props.onChange({ target: { value: 'persona-fixture' } }); h.render()
    h.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Nota con persona' } }); h.render()
    await h.button('Guardar').props.onClick(); await settle()
    assert.equal(h.calls[0].body.contactId, 'persona-fixture'); assert.equal(h.calls[0].url, '/api/admin/crm/empresas/empresa-fixture')
    const denied = harness('default', { ...fichaProps(closed), puedeEscribir: false, puedeEscribirContactos: true })
    denied.find(n => n.type === 'textarea').props.onChange({ target: { value: 'No guardar' } }); denied.render()
    await denied.button('Guardar').props.onClick(); assert.equal(denied.calls.length, 0)
  })
  await test('reunión local empresa sin personas: UI guarda local y no coge persona implícita', async () => {
    const h = harness('Drawer', { ...drawerProps('meet', closed), ficha: { ...fixture, personas: [] }, puedeEscribirContactos: false })
    await h.button('Crear reunión').props.onClick(); await settle(); h.render()
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, '/api/admin/crm/empresas/empresa-fixture')
    assert.deepEqual(h.calls[0].body.contactIds, []); assert.equal(h.calls[0].body.syncOutlook, false); assert.equal(h.counters.closes, 1)
  })
  await test('elección explícita de Outlook cerrada nunca se convierte en éxito local', async () => {
    const h = harness('Drawer', drawerProps('meet', { ...open, connected: true, mail: true }))
    const checkbox = h.find(n => n.type === 'input' && n.props.type === 'checkbox')
    checkbox.props.onChange({ target: { checked: true } }); h.render()
    h.update({ envios: false }); h.hooks.flush()
    assert.equal(h.all.filter(n => n.type === 'input' && n.props.type === 'checkbox').length, 0)
    await h.button('Crear reunión').props.onClick(); await settle(); h.render()
    assert.equal(h.calls.length, 0); assert.equal(h.counters.closes, 0); assert.ok(h.all.some(n => n.props.role === 'status'))
  })
  await test('lectura Outlook sigue separada del envío y callback viejo no lee tras cierre M365', async () => {
    const h = harness('default', fichaProps({ ...open, connected: true, mail: true }))
    const read = h.button('Ver correos recibidos en mi Outlook').props.onClick
    h.hooks.flush(); await read(); await settle(); h.render()
    assert.equal(h.calls.length, 1); assert.ok(h.calls[0].url.endsWith('/correos-recibidos'))
    h.update({ m365: false }); await read(); h.hooks.flush(); await settle()
    assert.equal(h.calls.length, 1)
  })
  await test('SSR RO con envios:false/m365:false/mail:false: dos botones por timeline y cero entradas de escritura externa', () => {
    const html = ssr('default', fichaProps(readOnly))
    const resumen = html.match(/<section\b[^>]*id="v-resumen"[^>]*>([\s\S]*?)<\/section>/)?.[1]
    assert.ok(resumen, 'Se inspecciona el tab visible, sin contar el segundo timeline oculto')
    const readButtons = [...resumen.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].filter(m => READ_BUTTONS.includes(m[1] as any))
    assert.equal(readButtons.length, 2)
    for (const label of READ_BUTTONS) assert.equal(readButtons.filter(m => m[1] === label).length, 1)
    assert.equal((html.match(/data-open="(?:mail|ai)"/g) || []).length, 0)
    for (const label of ['Escribir correo', 'Redactar con IA', 'Proponer correo de seguimiento', 'Responder', 'Preparar aviso con IA', 'Crear en mi calendario de Outlook', 'Añadir reunión de Microsoft Teams']) assert.ok(!html.includes(label), label)
    assert.ok(!/<button[^>]*>Correo<\/button>/.test(html))
    assert.deepEqual(links(html), [])
    assert.ok(!html.includes('Conectar mi Outlook') && !html.includes('Conceder permiso'))
    assert.ok(html.includes('Conversación histórica') && html.includes('Actividad conservada') && html.includes('Reunión local'))
  })
  await test('SSR cabecera RO usa aviso específico y legacy mantiene exactamente el aviso anterior', () => {
    const html = ssr('default', fichaProps(readOnly)), header = html.split('</header>')[0]
    assert.ok(header.includes(READ_MESSAGE))
    assert.ok(!header.includes(DRAWER_MESSAGE))
    const old = ssr('default', fichaProps(closed)).split('</header>')[0]
    assert.ok(old.includes(DRAWER_MESSAGE) && !old.includes(READ_MESSAGE))
  })
  await test('SSR RO sin scopes sólo informa de Mail.Read/Calendars.Read, sin conexión ni consentimiento', () => {
    for (const change of [{ mailRead: false }, { calendarRead: false }, { mailRead: false, calendarRead: false }]) {
      const html = ssr('default', fichaProps({ ...readOnly, ...change }))
      if (change.mailRead === false) assert.ok(html.includes('Falta Mail.Read') && !html.includes(READ_BUTTONS[0]))
      if (change.calendarRead === false) assert.ok(html.includes('Falta Calendars.Read') && !html.includes(READ_BUTTONS[1]))
      assert.deepEqual(links(html), [])
      assert.ok(!html.includes('Conectar mi Outlook') && !html.includes('Conceder permiso'))
    }
  })
  await test('SSR RO desconectado o Acting: cero botones de lectura ni Connect/consentimiento', () => {
    for (const [conexion, role] of [[{ ...readOnly, connected: false }, { isViewingAs: false }], [readOnly, { isViewingAs: true }]] as const) {
      const html = ssr('default', fichaProps(conexion), role)
      for (const label of READ_BUTTONS) assert.ok(!html.includes(label))
      assert.deepEqual(links(html), [])
      assert.ok(!html.includes('Conectar mi Outlook') && !html.includes('Conceder permiso'))
    }
  })
  await test('RO al montar/re-renderizar/cambiar tabs/reabrir lectura: cero autofetch', async () => {
    const h = harness('default', fichaProps(readOnly))
    h.hooks.flush(); await settle(); h.render()
    assert.equal(h.calls.length, 0)
    for (const tab of ['actividad', 'resumen']) {
      h.find(n => n.props['data-v'] === tab).props.onClick({ preventDefault() {} }); h.render(); h.hooks.flush(); await settle()
      assert.equal(h.calls.length, 0)
    }
    h.update({ lectura: false }); h.hooks.flush(); h.update({ lectura: true }); h.hooks.flush(); await settle(); h.render()
    assert.equal(h.calls.length, 0); h.hooks.unmount()
  })
  for (const [tipo, label] of [['correo', READ_BUTTONS[0]], ['reuniones', READ_BUTTONS[1]]] as const) {
    await test(`RO ${tipo}: doble clic en vuelo no duplica GET y usa sólo API existente`, async () => {
      const h = harness('default', fichaProps(readOnly), { defer: true })
      h.hooks.flush(); assert.equal(h.calls.length, 0)
      const click = h.button(label).props.onClick, first = click(), duplicate = click()
      assert.equal(h.calls.length, 1); assert.equal(h.deferred.length, 1); assertReadGet(h.calls[0], tipo)
      h.render()
      assert.ok(h.all.some(n => n.type === 'button' && text(n) === (tipo === 'correo' ? 'Leyendo tu Outlook…' : 'Leyendo tus reuniones…') && n.props.disabled === true))
      h.deferred[0].resolve({ ok: true, json: async () => ({ eventos: [], direcciones: 1, dias: 7 }) })
      await Promise.all([first, duplicate]); await settle(); h.render()
      assert.equal(h.calls.length, 1); assert.equal(h.counters.reloads, 0)
      const again = h.button(label).props.onClick(); assert.equal(h.calls.length, 2)
      assertReadGet(h.calls[1], tipo)
      h.deferred[1].resolve({ ok: true, json: async () => ({ eventos: [], direcciones: 1, dias: 7 }) })
      await again; await settle(); h.render(); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    })
    await test(`RO ${tipo}: respuesta efímera conserva actividad nativa, cero POST/recarga y no se hereda al remontar`, async () => {
      const marker = `EVENTO_EFIMERO_${tipo}`, snapshot = JSON.stringify(fixture)
      const h = harness('default', fichaProps(readOnly), { response: filteredResponse(marker, tipo) })
      h.hooks.flush(); await h.button(label).props.onClick(); await settle(); h.render()
      assert.equal(h.calls.length, 1); assertReadGet(h.calls[0], tipo)
      for (const n of timelines(h)) {
        assert.ok(n.props.eventos.some((e: any) => e.id === marker))
        assert.ok(n.props.eventos.some((e: any) => e.id === 'evento-fixture'))
        assert.ok(text(n.props.pie).includes('Solo lectura: no se guardan en la ficha.'))
        // El pie ya se inspeccionó arriba; sus nodos de harness no son ReactElements SSR.
        const rendered = renderToStaticMarkup(createElement(real.Timeline, { ...n.props, pie: undefined } as any))
        assert.ok(rendered.includes(marker) && !rendered.includes('Responder'))
      }
      assert.equal(JSON.stringify(fixture), snapshot)
      assert.equal(h.counters.reloads, 0); assert.equal(h.counters.closes, 0); assert.deepEqual(h.counters.toasts, [])
      h.hooks.unmount()
      const remounted = harness('default', fichaProps(readOnly)); remounted.hooks.flush(); await settle(); remounted.render()
      assert.equal(remounted.calls.length, 0); assertNoReadLeak(remounted, marker); remounted.hooks.unmount()
    })
  }
  for (const [change, tipo, update] of staleChanges) {
    await test(`RO callback retenido ${tipo} tras ${change}: cero nuevo HTTP`, async () => {
      const h = harness('default', fichaProps(readOnly))
      h.hooks.flush()
      const retained = h.button(READ_BUTTONS[tipo === 'correo' ? 0 : 1]).props.onClick
      update(h)
      // La puerta vigente se aplica ya en render, antes de ejecutar efectos.
      await retained(); await settle(); h.render(); h.hooks.flush(); await settle(); h.render()
      assert.equal(h.calls.length, 0); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    })
    await test(`RO respuesta diferida ${tipo} tras ${change}: descartada sin leak ni recarga`, async () => {
      const marker = `NO_FILTRAR_${tipo}_${change}`, h = harness('default', fichaProps(readOnly), { defer: true })
      h.hooks.flush()
      const reading = h.button(READ_BUTTONS[tipo === 'correo' ? 0 : 1]).props.onClick()
      assert.equal(h.calls.length, 1); assertReadGet(h.calls[0], tipo)
      update(h); assertNoReadLeak(h, marker); h.hooks.flush()
      h.deferred[0].resolve({ ok: true, json: async () => filteredResponse(marker, tipo) })
      await reading; await settle(); h.render(); assertNoReadLeak(h, marker)
      assert.ok(!JSON.stringify(h.hooks.slots).includes(marker), 'La respuesta obsoleta tampoco queda guardada en el estado')
      restoreReadIdentity(h); h.hooks.flush(); await settle(); h.render()
      assertNoReadLeak(h, marker)
      assert.equal(h.calls.length, 1); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    })
    await test(`RO callback ${tipo} no revive después del ciclo ${change} y vuelta a A`, async () => {
      const h = harness('default', fichaProps(readOnly))
      h.hooks.flush()
      const old = h.button(READ_BUTTONS[tipo === 'correo' ? 0 : 1]).props.onClick
      update(h); restoreReadIdentity(h)
      await old(); await settle(); h.render()
      assert.equal(h.calls.length, 0, 'Una generación antigua no se reautoriza por volver al mismo scope')
      h.hooks.flush(); h.render(); h.hooks.unmount()
    })
    await test(`RO respuesta ${tipo} no revive tras ciclo ${change} y vuelta a A antes del await`, async () => {
      const marker = `NO_REVIVIR_${tipo}_${change}`, h = harness('default', fichaProps(readOnly), { defer: true })
      h.hooks.flush()
      const reading = h.button(READ_BUTTONS[tipo === 'correo' ? 0 : 1]).props.onClick()
      assert.equal(h.calls.length, 1); assertReadGet(h.calls[0], tipo)
      update(h); restoreReadIdentity(h)
      // Incluso sin flush entre A→B→A, la petición sigue perteneciendo a A antigua.
      h.deferred[0].resolve({ ok: true, json: async () => filteredResponse(marker, tipo) })
      await reading; await settle(); h.render(); assertNoReadLeak(h, marker)
      assert.ok(!JSON.stringify(h.hooks.slots).includes(marker))
      h.hooks.flush(); await settle(); h.render(); assertNoReadLeak(h, marker)
      assert.equal(h.calls.length, 1); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    })
  }
  await test('RO los dos timelines comparten deduplicación, correo y calendario siguen siendo peticiones GET independientes', async () => {
    const h = harness('default', fichaProps(readOnly), { defer: true }); h.hooks.flush()
    const mail = h.all.filter(n => n.type === 'button' && text(n) === READ_BUTTONS[0])
    assert.equal(mail.length, 2, 'Se mantienen los timelines de resumen y actividad')
    const first = mail[0].props.onClick(), duplicate = mail[1].props.onClick()
    const meetings = h.button(READ_BUTTONS[1]).props.onClick()
    assert.equal(h.calls.length, 2); assertReadGet(h.calls[0], 'correo'); assertReadGet(h.calls[1], 'reuniones')
    h.deferred[0].resolve({ ok: true, json: async () => filteredResponse('CORREO_PROPIO', 'correo') })
    h.deferred[1].resolve({ ok: true, json: async () => filteredResponse('REUNION_PROPIA', 'reuniones') })
    await Promise.all([first, duplicate, meetings]); await settle(); h.render()
    for (const n of timelines(h)) for (const marker of ['CORREO_PROPIO', 'REUNION_PROPIA']) assert.equal(n.props.eventos.filter((e: any) => e.id === marker).length, 1)
    assert.equal(h.calls.length, 2); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
  })
  await test('RO cambio A→B: callback A no hace HTTP, nuevo callback usa snapshot URL B y respuesta A no pisa B', async () => {
    const h = harness('default', fichaProps(readOnly), { defer: true }); h.hooks.flush()
    const old = h.button(READ_BUTTONS[0]).props.onClick, readingA = old()
    assert.equal(h.calls.length, 1); assertReadGet(h.calls[0], 'correo')
    h.updateIdentity('empresa /?# B')
    const stale = old(); assert.equal(h.calls.length, 1, 'Callback A no puede consultar ni A ni B con la identidad vigente B')
    await stale
    const readingB = h.button(READ_BUTTONS[0]).props.onClick()
    assert.equal(h.calls.length, 2)
    assert.equal(h.calls[1].url, `/api/admin/crm/empresas/${encodeURIComponent('empresa /?# B')}/correos-recibidos`)
    assert.equal(h.calls[1].init.method ?? 'GET', 'GET'); assert.equal(h.calls[1].init.body, undefined)
    h.deferred[1].resolve({ ok: true, json: async () => filteredResponse('RESPUESTA_B_PROPIA', 'correo') })
    await readingB; await settle(); h.render()
    assert.ok(timelines(h).every(n => n.props.eventos.some((e: any) => e.id === 'RESPUESTA_B_PROPIA')))
    h.deferred[0].resolve({ ok: true, json: async () => filteredResponse('NO_FILTRAR_RESPUESTA_A', 'correo') })
    await readingA; await settle(); h.render(); assertNoReadLeak(h, 'NO_FILTRAR_RESPUESTA_A')
    assert.ok(timelines(h).every(n => n.props.eventos.some((e: any) => e.id === 'RESPUESTA_B_PROPIA')))
    assert.equal(h.calls.length, 2); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
  })
  for (const [tipo, label] of [['correo', READ_BUTTONS[0]], ['reuniones', READ_BUTTONS[1]]] as const) {
    await test(`RO ${tipo}: revocación mientras json() espera y vuelta a A también descarta respuesta antigua`, async () => {
      const marker = `NO_FILTRAR_JSON_${tipo}`, h = harness('default', fichaProps(readOnly), { defer: true }); h.hooks.flush()
      let resolveJson!: (value: any) => void
      const json = new Promise(resolve => { resolveJson = resolve })
      const reading = h.button(label).props.onClick()
      h.deferred[0].resolve({ ok: true, json: () => json }); await settle()
      h.updateRole({ isViewingAs: true }); restoreReadIdentity(h)
      resolveJson(filteredResponse(marker, tipo))
      await reading; await settle(); h.render(); assertNoReadLeak(h, marker)
      assert.ok(!JSON.stringify(h.hooks.slots).includes(marker))
      assert.equal(h.calls.length, 1); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    })
  }
  await test('RO datos ya leídos se ocultan inmediatamente al cambiar Acting/desconectar/identidad, sin leak entre timelines', async () => {
    for (const change of ['acting', 'disconnect', 'identity']) {
      const marker = `NO_REUTILIZAR_${change}`, h = harness('default', fichaProps(readOnly), { response: filteredResponse(marker, 'correo') })
      h.hooks.flush(); await h.button(READ_BUTTONS[0]).props.onClick(); await settle(); h.render()
      assert.ok(timelines(h).every(n => n.props.eventos.some((e: any) => e.id === marker)))
      if (change === 'acting') h.updateRole({ isViewingAs: true })
      else if (change === 'disconnect') h.update({ connected: false })
      else h.update({ email: 'distinto@example.invalid' })
      assertNoReadLeak(h, marker); h.hooks.flush(); await settle(); h.render(); assertNoReadLeak(h, marker)
      assert.equal(h.calls.length, 1); assert.equal(h.counters.reloads, 0); h.hooks.unmount()
    }
  })
  await test('barras nulas/sin foto/sin cliente/sin coste: ninguna barra cero falsa ni tooltip monetario inventado', () => {
    const meses = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10']
    const foto = (month: string) => ({ id: `foto-${month}`, month, kind: 'PROYECCION', version: 2, createdAt: null })
    const html = ssr('Bars', { meses, a: [null, 100, 100, null, 100], b: [null, 60, null, 60, 80],
      fotos: [null, foto(meses[1]), foto(meses[2]), foto(meses[3]), foto(meses[4])],
      estados: ['SIN_FOTO', 'SIN_CLIENTE', 'SIN_COSTE', 'DATOS_INCOMPLETOS', 'DISPONIBLE'] })
    assert.equal((html.match(/<rect /g) || []).length, 2, 'Sólo el mes completo dibuja ingreso y coste')
    assert.ok(html.includes('4 meses sin datos completos.'))
    assert.ok(html.includes('octubre 2026 · Ingreso: 100 €') && html.includes('octubre 2026 · Coste: 80 €'))
    assert.ok(!html.includes('julio 2026 · Ingreso:') && !html.includes('agosto 2026 · Coste:') && !html.includes('septiembre 2026 · Coste:'))
    assert.ok(!html.includes('foto PROYECCION'), 'El detalle técnico ya no se añade a cada tooltip')
    assert.ok(!html.includes('NaN') && !html.includes('undefined') && !html.includes('Coste 2026-08: 0'))
  })
  await test('serie sin datos completa: sin SVG ni rects; cero acreditado no se convierte en sin dato', () => {
    const missing = ssr('Bars', { meses: ['2026-09', '2026-10'], a: [null, null], b: [null, null], fotos: [null, null], estados: ['SIN_VINCULO', 'SIN_FOTO'] })
    assert.ok(!missing.includes('<svg') && !missing.includes('<rect'))
    assert.ok(missing.includes('Sin datos completos para el gráfico.'))
    const zero = ssr('Bars', { meses: ['2026-10'], a: [0], b: [0], fotos: [{ id: 'cero-acreditado', month: '2026-10', kind: 'CIERRE', version: 1, createdAt: null }], estados: ['DISPONIBLE'] })
    assert.equal((zero.match(/<rect /g) || []).length, 2)
    assert.ok(zero.includes('octubre 2026 · Ingreso: 0 €') && zero.includes('octubre 2026 · Coste: 0 €'))
    assert.ok(!zero.includes('sin dato') && !zero.includes('NaN'))
    const negative = ssr('Bars', { meses: ['2026-10'], a: [-10], b: [5] })
    assert.ok(!/height="-/.test(negative) && negative.includes('-10 €'))
  })
  await test('SSR ficha rentabilidad: ayuda corta, mes identificado y huecos sin falso cierre certificado', () => {
    const snapshot = { id: 'oct-foto2', month: '2026-10', kind: 'PROYECCION', version: 2, createdAt: '2026-11-24T09:00:00Z' }
    const html = ssr('default', { ...fichaProps(closed), ficha: { ...fixture, verMargen: true, rentabilidad: {
      mes: '2026-10', meses: ['2026-09', '2026-10'], ingreso: [null, 100], coste: [null, 80], hay: true,
      snapshot, fotos: [null, snapshot], estados: ['SIN_FOTO', 'DISPONIBLE'],
    } } })
    assert.ok(html.includes('Margen disponible de octubre 2026.'))
    assert.ok(!html.includes('foto CIERRE') && !html.includes('cierre certificado'))
    assert.ok(html.includes('1 mes sin datos completos.'))
    assert.ok(html.includes('octubre 2026 · Ingreso: 100 €') && html.includes('octubre 2026 · Coste: 80 €'))
    assert.ok(!html.includes('septiembre 2026 · Ingreso:') && !html.includes('septiembre 2026 · Coste:'))
    assert.equal((html.match(/<rect /g) || []).length, 2)
  })
  await test('summary local/guardado permanece visible con M365/envios cerrado y abierto, cero GET IA', async () => {
    for (const origen of ['local', 'guardado']) for (const conexion of [closed, open, { ...open, envios: false }, { ...open, m365: false }]) {
    const props = { ...fichaProps(conexion), ficha: { ...fixture, resumen: { puntos: ['Dato nativo conservado'], origen, generado: null } } }
      const html = ssr('default', props)
      assert.ok(html.includes('Dato nativo conservado')); assert.ok(!html.includes(MESSAGE))
      const h = harness('default', props); h.hooks.flush(); await settle(); h.render(); assert.equal(h.calls.length, 0)
      h.update({ envios: false, m365: false }); h.hooks.flush(); await settle(); h.render(); assert.equal(h.calls.length, 0)
      assert.ok(h.all.some(n => n.props.id === 'aiSum' && text(n).includes('Dato nativo conservado')))
      h.hooks.unmount()
    }
  })
  await test('UI 17/12: cuatro KPI visibles, origen y detalle plegados; fixture sin libro no acredita facturado12', () => {
    const meses = Array.from({ length: 12 }, (_, i) => i === 0 ? '2025-12' : `2026-${String(i).padStart(2, '0')}`)
    const ficha = { ...fixture, hoyIso: '2026-11-25', kpis: [
      { etiqueta: 'Facturado 12 meses', valor: '999999 €', sub: 'fixture antiguo', go: 'facturacion' },
      { etiqueta: 'Margen octubre 2026', valor: '20 %', sub: 'privado', go: 'rentabilidad' },
    ], identidadIsp: { variasIdentidades: false, protegida: true, discrepancias: [], cuentas: [] },
      facturacion: { ...fixture.facturacion, meses, serie: meses.map(() => 100) } }
    const html = ssr('default', { ...fichaProps(closed), ficha })
    const header = html.slice(0, html.indexOf('</header>'))
    assert.equal((header.match(/class="kpi click"/g) || []).length, 4)
    for (const etiqueta of ['Cuota mensual', 'Facturado 12 meses', 'Pendiente de cobro', 'Último contacto']) assert.ok(header.includes(etiqueta))
    assert.ok(!header.includes('999999') && !header.includes('Margen octubre'))
    assert.ok(header.includes('Sin libro verificado'))
    for (const id of ['origenFiscal', 'ficha-libro-detail']) {
      const details = html.match(new RegExp(`<details[^>]*id="${id}"[^>]*>`))
      assert.ok(details); assert.ok(!/\bopen(?:=|\s|>)/.test(details[0]))
    }
    assert.ok(html.includes('Sin datos del libro para el gráfico.'))
  })
  await test('facturado12 UI exige libro COMPLETO con doce estados de cobertura COMPLETA, nunca meses usados como cobertura', () => {
    const meses = Array.from({ length: 12 }, (_, i) => i === 0 ? '2025-12' : `2026-${String(i).padStart(2, '0')}`)
    const ficha = { ...fixture, hoyIso: '2026-11-25', facturacion: { ...fixture.facturacion,
      fuente: 'LIBRO_COMPLETO_ISP', estadoLibro: 'COMPLETO', meses, serie: meses.map(() => 100), cobertura: meses.map(() => 'COMPLETA'), fechaCorte: '2026-11-25' } }
    const header = ssr('default', { ...fichaProps(closed), ficha }).split('</header>')[0]
    assert.ok(header.includes('1.200 €') && header.includes('Cobertura completa'), 'El libro nativo completo debe acreditar los doce meses')
    const parcial = { ...ficha, facturacion: { ...ficha.facturacion, cobertura: ficha.facturacion.cobertura.map((c, i) => i === 5 ? 'PARCIAL' : c) } }
    const incompleteHeader = ssr('default', { ...fichaProps(closed), ficha: parcial }).split('</header>')[0]
    assert.ok(!incompleteHeader.includes('1.200 €') && incompleteHeader.includes('Cobertura incompleta'))
  })
  await test('SSR y VM: cero llamadas reales; únicamente fetch mock local con fuentes de ficha y policy', () => assert.equal(forbiddenCalls, 0))
  console.log(`\n${passed}/${passed + failed} OK · ${failed} fallos · SSR real + callbacks/efectos en memoria; sin HTTP, BD, .env ni proveedor`)
  process.exitCode = failed ? 1 : 0
}
main().catch(error => { console.error(error); process.exitCode = 1 })
