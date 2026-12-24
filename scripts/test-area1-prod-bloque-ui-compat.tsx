/** Derivado de test-area1-vinculos-legibilidad.tsx (Stage) y test-area1-isp-manda-ui.ts (main).
 * Ejecuta ambos componentes reales: JSX React real + SSR, hooks controlados y E/S sólo en memoria.
 * No es navegador, login real ni aceptación de producción; nunca aplica confirmaciones reales.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'

const API = '/api/admin/crm/isp/vinculos/bloque'
const FILES = {
  dedicado: 'components/admin/CrmIspVinculosBloquePanel.tsx',
  COMPAT: 'components/admin/CrmIspImportPanel.tsx',
}
type Kind = keyof typeof FILES
const counts = ['vinculos', 'empresas', 'enlacesClienteWeb', 'contratos']
const excluded = ['total', 'NIF_DISTINTO', 'NIF_AUSENTE', 'NOMBRE_DISTINTO', 'EMPRESA_COMPARTIDA', 'EMPRESA_INACTIVA', 'CLIENTE_YA_CON_EMPRESA']
const complete = () => ({ hash: 'a'.repeat(64), truncado: false, fichasNuevas: 0,
  vinculos: 2, empresas: 2, enlacesClienteWeb: 1, contratos: 3,
  excluidos: Object.fromEntries(excluded.map(k => [k, 0])),
  ejemplos: [{ codigoIsp: 'SYNTHETIC-1', nif: 'B****01', contratos: 3, conClienteWeb: true }] })
const success = () => ({ ok: true, hash: 'a'.repeat(64), vinculos: 2, enlacesClienteWeb: 1, obsoletas: 0, duracionMs: 1 })
const response = (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!React.isValidElement(tree)) return []
  const e = tree as React.ReactElement<any>
  return [e, ...nodes(e.props.children)]
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('')
  if (tree === null || tree === undefined || typeof tree === 'boolean') return ''
  if (typeof tree !== 'object') return String(tree)
  return text(tree.props?.children)
}
function harness(kind: Kind, permission: boolean | 'omit' = true) {
  const slots: any[] = [], effects: Array<() => unknown> = []
  let cursor = 0, tree: any, confirmValue = true, confirmCalls = 0
  let getBody: any = complete()
  let postResponse: () => Promise<any> = async () => response(success())
  const calls: Array<{ url: string; options: any }> = []
  const sameDeps = (a: any[] | undefined, b: any[] | undefined) => a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const hooks = {
    useState(initial: any) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (value: any) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }]
    },
    useRef(initial: any) {
      const index = cursor++
      if (!(index in slots)) slots[index] = { current: initial }
      return slots[index]
    },
    useCallback(callback: any, deps: any[]) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index].deps, deps)) slots[index] = { deps, callback }
      return slots[index].callback
    },
    useEffect(callback: any, deps: any[]) {
      const index = cursor++
      if (!(index in slots) || !sameDeps(slots[index], deps)) { slots[index] = deps; effects.push(callback) }
    },
  }
  const code = ts.transpileModule(readFileSync(FILES[kind], 'utf8'), { fileName: FILES[kind], compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  }, reportDiagnostics: true })
  assert.equal(code.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
  const module: any = { exports: {} }
  vm.runInNewContext(code.outputText, {
    module, exports: module.exports, URLSearchParams, Set, Map, console,
    window: { confirm: () => { confirmCalls++; return confirmValue } },
    fetch: async (url: string, options: any = {}) => {
      calls.push({ url, options })
      if (url.startsWith('/api/admin/crm/isp/vinculos?')) {
        assert.equal(options.method ?? 'GET', 'GET', 'la lista sólo permite lectura sintética')
        return response({ total: 0, porTipo: [], vinculos: [] })
      }
      assert.equal(url, API, 'ningún otro endpoint ni proveedor permitido')
      if ((options.method ?? 'GET') === 'GET') return response(getBody)
      assert.equal(options.method, 'POST')
      return postResponse()
    },
    require: (name: string) => {
      if (name === 'react') return hooks
      if (name === 'react/jsx-runtime') return jsxRuntime
      throw new Error(`DEPENDENCIA_NO_PERMITIDA:${name}`)
    },
  }, { filename: FILES[kind], timeout: 3000 })
  const Panel = module.exports.default
  const h = {
    calls,
    render() { cursor = 0; tree = Panel(kind === 'dedicado' ? { production: true, ...(permission === 'omit' ? {} : { puedeConfirmar: permission }) } : {}); return tree },
    scope() { return kind === 'dedicado' ? tree : nodes(tree).find(e => e.type === 'section') },
    html() { return renderToStaticMarkup(tree) },
    blockHtml() { return renderToStaticMarkup(h.scope()) },
    button(mode: 'simulate' | 'confirm') {
      const label = mode === 'simulate' ? (kind === 'dedicado' ? 'Revisar coincidencias' : 'Simular bloque')
        : (kind === 'dedicado' ? 'Confirmar empresas coincidentes' : 'Confirmar bloque')
      return nodes(h.scope()).find(e => e.type === 'button' && text(e).startsWith(label))
    },
    posts() { return calls.filter(c => c.options.method === 'POST') },
    setGet(body: any) { getBody = body },
    setPost(fn: () => Promise<any>) { postResponse = fn },
    confirmDialog(value: boolean) { confirmValue = value },
    confirms() { return confirmCalls },
    async mount() { h.render(); for (const effect of effects.splice(0)) await effect(); h.render() },
    async simulate(body: any = complete()) {
      getBody = body
      await h.button('simulate').props.onClick()
      h.render()
    },
    review() {
      if (kind === 'dedicado') {
        const checkbox = nodes(h.scope()).find(e => e.type === 'input' && e.props.type === 'checkbox')
        assert.ok(checkbox, 'revisión explícita existe sólo para resumen íntegro')
        checkbox.props.onChange({ target: { checked: true } }); h.render()
      }
    },
  }
  return h
}
let passed = 0, failed = 0
async function check(name: string, run: () => any) {
  if (process.argv[2] && !new RegExp(process.argv[2]).test(name)) return
  try { await run(); passed++; console.log(`PASS ${name}`) }
  catch (e) { failed++; console.error(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`) }
}
const invalid: Array<[string, () => any]> = [
  ['null', () => null],
  ['truncado=true con cifras no autoritativas', () => ({ ...complete(), truncado: true })],
  ['truncado=true y totales desconocidos', () => ({ ...complete(), truncado: true, vinculos: null, empresas: null, enlacesClienteWeb: null, contratos: null, excluidos: null, ejemplos: [] })],
  ['truncado=null', () => ({ ...complete(), truncado: null })],
  ['SIN_MAESTRO', () => ({ ...complete(), prerrequisito: 'SIN_MAESTRO' })],
  ['hash63', () => ({ ...complete(), hash: 'a'.repeat(63) })],
  ['fichasNuevas ausente', () => { const b: any = complete(); delete b.fichasNuevas; return b }],
  ['fichasNuevas=1', () => ({ ...complete(), fichasNuevas: 1 })],
  ['excluidos=null', () => ({ ...complete(), excluidos: null })],
  ...counts.map((key): [string, () => any] => [`${key} no safeint`, () => ({ ...complete(), [key]: key === 'vinculos' ? Number.MAX_SAFE_INTEGER + 1 : -0.5 })]),
  ...excluded.map((key): [string, () => any] => [`excluidos.${key} ausente`, () => { const b: any = complete(); delete b.excluidos[key]; return b }]),
  ['excluidos.NIF_AUSENTE unsafeint', () => { const b: any = complete(); b.excluidos.NIF_AUSENTE = Number.MAX_SAFE_INTEGER + 1; return b }],
  ['ejemplos ausente', () => { const b: any = complete(); delete b.ejemplos; return b }],
  ['ejemplo null', () => ({ ...complete(), ejemplos: [null] })],
  ...['codigoIsp', 'nif', 'contratos', 'conClienteWeb'].map((key): [string, () => any] => [`ejemplo.${key} tipo inválido`, () => { const b: any = complete(); b.ejemplos[0][key] = key === 'contratos' ? Number.MAX_SAFE_INTEGER + 1 : 123; return b }]),
]
async function main() {
  for (const kind of Object.keys(FILES) as Kind[]) {
    await check(`${kind}: React real/SSR y GET sólo por acción; revisión explícita válida`, async () => {
      const h = harness(kind); await h.mount()
      assert.equal(h.calls.filter(c => c.url === API).length, 0)
      await h.simulate()
      assert.match(h.blockHtml(), /B\*\*\*\*01/)
      if (kind === 'dedicado') {
        assert.equal(h.button('confirm').props.disabled, true)
        const details = nodes(h.scope()).find(e => e.type === 'details')
        assert.equal(details.props.open, undefined)
        assert.match(h.blockHtml(), /color:#FFFFFF;background-color:#2D2A26/)
        assert.doesNotMatch(h.blockHtml(), /SYNTHETIC-1|aaaaaaaa/)
      }
      h.review(); assert.equal(h.button('confirm').props.disabled, false)
      assert.equal(h.posts().length, 0, 'marcar revisión no confirma')
    })
    for (const [name, body] of invalid) await check(`${kind}: ${name} => sin cifras ni POST`, async () => {
      const h = harness(kind); await h.mount(); await h.simulate(body())
      const block = h.scope(), all = nodes(block)
      assert.equal(all.filter(e => ['dl', 'table', 'input', 'code'].includes(e.type)).length, 0, 'sin resumen parcial, ejemplos ni autorización')
      const confirm = h.button('confirm')
      if (confirm) { assert.equal(confirm.props.disabled, true); await confirm.props.onClick() }
      assert.equal(h.posts().length, 0)
    })
    await check(`${kind}: doble invocación MISMO handler antes rerender <=1POST y consume antes await`, async () => {
      const h = harness(kind); await h.mount(); await h.simulate(); h.review()
      const wait = deferred<any>(); h.setPost(() => wait.promise)
      const click = h.button('confirm').props.onClick
      const first = click(), second = click()
      const postsBeforeRender = h.posts().length
      h.render()
      const consumed = !h.button('confirm') || h.button('confirm').props.disabled
      wait.resolve(response(success())); await Promise.all([first, second])
      assert.equal(postsBeforeRender, 1, 'lock síncrono: dos invocaciones del mismo cierre sólo un POST')
      assert.ok(consumed, 'revisión consumida mientras POST pendiente')
      await click(); assert.equal(h.posts().length, 1, 'handler obsoleto no reutiliza revisión consumida')
    })
    const failures: Array<[string, () => Promise<any>]> = [
      ['red', async () => { throw new Error('SYNTHETIC_NETWORK_FAILURE') }],
      ['respuesta perdida', async () => ({ ok: true, status: 200, json: async () => { throw new Error('SYNTHETIC_LOST_RESPONSE') } })],
      ['HTTP500', async () => response({ codigo: 'REVERTIDO' }, 500)],
      ['okfalse', async () => response({ ...success(), ok: false })],
      ['hashmismatch', async () => response({ ...success(), hash: 'b'.repeat(64) })],
      ...['vinculos', 'enlacesClienteWeb', 'obsoletas'].map((key): [string, () => Promise<any>] => [`resultado.${key} inválido`, async () => response({ ...success(), [key]: Number.MAX_SAFE_INTEGER + 1 })]),
    ]
    for (const [name, failure] of failures) await check(`${kind}: ${name} consume revisión, handler viejo no retry y exige NUEVA SIM`, async () => {
      const h = harness(kind); await h.mount(); await h.simulate(); h.review()
      h.setPost(failure)
      const click = h.button('confirm').props.onClick
      await click(); h.render()
      assert.equal(h.posts().length, 1)
      assert.doesNotMatch(h.html(), /Se confirmaron|Bloque confirmado:/)
      assert.match(h.html(), /Vuelve a revisar|Vuelve a revisarlas/)
      const current = h.button('confirm')
      assert.ok(!current || current.props.disabled)
      await click(); assert.equal(h.posts().length, 1, 'cierre obsoleto no reintenta')
      await h.simulate(); h.review(); h.setPost(async () => response(success()))
      await h.button('confirm').props.onClick(); h.render()
      assert.equal(h.posts().length, 2, 'sólo NUEVA SIM habilita un nuevo intento')
      assert.match(h.html(), /Se confirmaron|Bloque confirmado:/)
    })
    await check(`${kind}: éxito sólo ok/hash/counts válidos, cuerpo exacto y revisión consumida`, async () => {
      const h = harness(kind); await h.mount(); await h.simulate(); h.review()
      const click = h.button('confirm').props.onClick
      await click(); h.render()
      assert.deepEqual(JSON.parse(h.posts()[0].options.body), { confirmacion: 'CONFIRMAR_BLOQUE', hashEsperado: 'a'.repeat(64) })
      assert.match(h.html(), /Se confirmaron|Bloque confirmado:/)
      await click(); assert.equal(h.posts().length, 1)
    })
    await check(`${kind}: revisión cero no permite POST`, async () => {
      const h = harness(kind); await h.mount(); await h.simulate({ ...complete(), vinculos: 0, empresas: 0, enlacesClienteWeb: 0, contratos: 0, ejemplos: [] })
      const button = h.button('confirm'); assert.ok(button); assert.equal(button.props.disabled, true)
      await button.props.onClick(); assert.equal(h.posts().length, 0)
    })
  }
  for (const permission of [undefined, false]) await check(`dedicado: permiso ${String(permission)} nunca presenta confirmación`, async () => {
    const h = harness('dedicado', permission === undefined ? 'omit' : permission); await h.mount(); await h.simulate()
    assert.equal(h.button('confirm'), undefined); assert.equal(h.posts().length, 0)
  })
  await check('COMPAT: cancelar diálogo no consume revisión ni envía POST', async () => {
    const h = harness('COMPAT'); await h.mount(); await h.simulate(); h.confirmDialog(false)
    await h.button('confirm').props.onClick(); h.render()
    assert.equal(h.posts().length, 0); assert.equal(h.confirms(), 1); assert.equal(h.button('confirm').props.disabled, false)
  })
  console.log(`SUMMARY React real UI/COMPAT: PASS=${passed} FAIL=${failed}; 0 HTTP/red/BD reales; hooks sintéticos, no aceptación navegador`)
  if (failed) process.exitCode = 1
}
main().catch(e => { console.error('HARNESS_FAILURE', e); process.exitCode = 1 })
