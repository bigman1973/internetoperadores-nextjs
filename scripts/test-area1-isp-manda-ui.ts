/** Panel real con SSR y hooks sintéticos. Sólo memoria: 0 navegador, HTTP real, BD, login o credenciales. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import type { IspMandaPlan } from '../lib/area1-isp-manda-types'
import type { ResultadoReglaIspManda } from '../lib/area1-isp-manda'

const file = fileURLToPath(new URL('../components/admin/CrmIspMandaPanel.tsx', import.meta.url))
const source = readFileSync(file, 'utf8')
const api = '/api/admin/crm/isp/regla-isp-manda'
const phrase = 'CONFIRMAR_ISP_MANDA'
const code = ts.transpileModule(source, { fileName: file, compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
}, reportDiagnostics: true })
assert.equal((code.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)

type FakeResponse = { ok: boolean; status: number; json: () => Promise<unknown> }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function response(body: unknown, status = 200): FakeResponse {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}
function load(hooks: unknown, fakeFetch: unknown) {
  const mod: any = { exports: {} }
  vm.runInNewContext(code.outputText, {
    module: mod, exports: mod.exports, AbortController, fetch: fakeFetch,
    require(name: string) {
      if (name === 'react') return hooks
      if (name === 'react/jsx-runtime') return jsxRuntime
      // A type-only DTO/service import must be completely erased.
      throw new Error(`UNEXPECTED_RUNTIME_DEPENDENCY: ${name}`)
    },
  }, { filename: file, timeout: 3000 })
  return mod.exports.default
}
function fixturePlan(hash = 'a'.repeat(64), size = 37): IspMandaPlan {
  const acciones: IspMandaPlan['acciones'] = Array.from({ length: size }, (_, i) => ({
    key: `ficticia-${i}:EMPRESA`, ispClienteRowId: `ficticia-${i}`, codigoIsp: `ISP-FICTICIO-${i}`,
    nombreIsp: i === 2 ? 'Nombre sensible persona@example.test' : `Empresa ficticia ${i}`,
    categoria: 'EMPRESA', accion: 'CREAR', destinoId: null, propuestaId: `propuesta-ficticia-${i}`,
    motivos: ['FICHA_PROPIA_POR_ID_ISP', ...(i === 2 ? ['razon@example.test'] : [])],
  }))
  acciones.push(
    { key: 'ficticia-titular:CONTACTO', ispClienteRowId: 'ficticia-0', codigoIsp: 'AUTONOMO-FICTICIO', nombreIsp: 'Titular ficticio', categoria: 'CONTACTO', accion: 'CREAR', destinoId: null, propuestaId: null, motivos: ['TITULAR_AUTONOMO_EXPLICITO'] },
    { key: 'ficticia-enlace:EMPRESA', ispClienteRowId: 'ficticia-enlace', codigoIsp: 'ENLACE-FICTICIO', nombreIsp: 'Enlace ficticio', categoria: 'EMPRESA', accion: 'ENLAZAR', destinoId: 'empresa-destino-ficticia', propuestaId: null, motivos: ['EXACTO_NIF_NOMBRE', 'UNICIDAD_BILATERAL'] },
    { key: 'ficticia-web:WEB', ispClienteRowId: 'ficticia-web', codigoIsp: 'WEB-FICTICIO', nombreIsp: 'Web ficticia', categoria: 'WEB', accion: 'ENLAZAR', destinoId: '321', propuestaId: null, motivos: ['EXACTO_ID_ISP_NOMBRE'] },
    { key: 'ficticia-previa:CONTACTO', ispClienteRowId: 'ficticia-previa', codigoIsp: 'PREVIO-FICTICIO', nombreIsp: 'Previa ficticia', categoria: 'CONTACTO', accion: 'CONSERVAR', destinoId: 'contacto-historico-ficticio', propuestaId: null, motivos: ['ENLACE_PREVIO_INALTERADO'] },
  )
  const decisiones: IspMandaPlan['decisiones'] = Array.from({ length: size + 11 }, (_, i) => ({
    id: `propuesta-ficticia-${i}`, accion: i < size ? 'CONFIRMAR' : 'DESCARTAR',
    motivo: i < size ? 'CREAR_FICHA_PROPIA_ISP' : 'NOMBRE_FISCAL_DISTINTO_O_INVALIDO',
  }))
  return { version: 'isp-manda-v1', hash, acciones, decisiones, avisos: ['AVISO_FICTICIO', 'oculto@example.test'], resumen: {
    propuestasPendientes: size + 11, cuentasIsp: size + 3, crearEmpresas: size, crearContactos: 1, fichasCrear: size + 1,
    enlazarEmpresas: 1, enlazarContactos: 0, enlazarWeb: 1, enlaces: 2, conservarEnlaces: 1,
    propuestasConfirmar: size, propuestasDescartar: 11, titularesAutonomosCrear: 1,
  } }
}
function fixtureResult(hash: string, duplicado = false): ResultadoReglaIspManda {
  return { ok: true, duplicado, hash, version: 'isp-manda-v1', duracionMs: 12, avisos: ['resultado@example.test'], conteos: {
    empresasCreadas: duplicado ? 0 : 37, contactosCreados: duplicado ? 0 : 1, fichasCreadas: duplicado ? 0 : 38,
    enlacesEmpresa: 0, enlacesContacto: 0, enlacesWeb: 0, enlacesEmpresaWeb: 0, titularesAutonomosCreados: 0,
    propuestasConfirmadas: 0, propuestasDescartadas: 0,
  } }
}
function nodes(tree: any, predicate: (node: any) => boolean): any[] {
  if (Array.isArray(tree)) return tree.flatMap(t => nodes(t, predicate))
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props.children, predicate)]
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('')
  if (tree === null || tree === undefined || typeof tree === 'boolean') return ''
  if (typeof tree !== 'object') return String(tree)
  return text(tree.props?.children)
}
function harness() {
  const slots: any[] = []
  let cursor = 0
  let effectMounted = false
  let cleanup: (() => void) | undefined
  const requests: Array<{ url: string; options: RequestInit; pending: ReturnType<typeof deferred<FakeResponse>> }> = []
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
    useId: () => 'isp-manda-ficticio',
    useEffect(callback: () => (() => void)) {
      if (!effectMounted) { effectMounted = true; cleanup = callback() }
    },
  }
  const Panel = load(hooks, (url: string, options: RequestInit) => {
    assert.equal(url, api, 'Sólo el endpoint propio, sin query ni proveedor externo')
    const pending = deferred<FakeResponse>()
    requests.push({ url, options, pending })
    // No honrar abort a propósito: la referencia/generación debe rechazar respuestas tardías igualmente.
    return pending.promise
  })
  let tree: any
  const h = {
    requests,
    render() { cursor = 0; tree = Panel(); return tree },
    tree: () => tree,
    markup: () => renderToStaticMarkup(tree),
    button(label: string) {
      const found = nodes(tree, n => n.type === 'button' && text(n) === label)
      assert.equal(found.length, 1, `Botón ${label}`)
      return found[0]
    },
    simulateButton() { return nodes(tree, n => n.type === 'button')[0] },
    input(type: string) {
      const found = nodes(tree, n => n.type === 'input' && n.props.type === type)
      assert.equal(found.length, 1, `Input ${type}`)
      return found[0]
    },
    review(value = phrase) {
      h.input('checkbox').props.onChange({ target: { checked: true } })
      h.input('text').props.onChange({ target: { value } })
      h.render()
    },
    unmount() { cleanup?.() },
    // React StrictMode can clean up and restore effects while preserving hook state/references.
    restoreEffectLifecycle() { effectMounted = false; h.render() },
  }
  h.render()
  return h
}
async function simulated(h: ReturnType<typeof harness>, plan = fixturePlan()) {
  const before = h.requests.length
  const pending = h.simulateButton().props.onClick()
  assert.equal(h.requests.length, before + 1)
  h.requests[before].pending.resolve(response({ plan }))
  await pending
  h.render()
  return plan
}
let checks = 0
async function test(name: string, run: () => unknown) {
  await run()
  checks++
  console.log(`ok ${checks} - ${name}`)
}
async function main() {
  await test('SSR real: bloque visible sin gating cliente y sin ningún fetch automático', () => {
    const Panel = load(React, () => { throw new Error('NETWORK_FORBIDDEN') })
    const html = renderToStaticMarkup(React.createElement(Panel))
    assert.match(html, /Aplicar regla ISP manda/)
    assert.match(html, /Simular regla ISP manda/)
    assert.match(html, /Las fichas antiguas no se borran ni se sobrescriben/)
    assert.match(html, /no se escribe hacia ISP/)
    assert.match(html, /no se envía nada a Brevo/)
    assert.doesNotMatch(source, /process\.env|NEXT_PUBLIC_|localStorage|sessionStorage|setInterval|setTimeout|window\./)
    assert.equal((source.match(/await fetch\(/g) ?? []).length, 2)
  })
  await test('GET exacto, sin query/headers: cache no-store, credentials same-origin y doble clic síncrono bloqueado', async () => {
    const h = harness()
    assert.equal(h.requests.length, 0)
    const click = h.simulateButton().props.onClick
    const first = click()
    await click()
    assert.equal(h.requests.length, 1)
    const req = h.requests[0]
    assert.deepEqual(Object.keys(req.options).sort(), ['cache', 'credentials', 'method', 'signal'])
    assert.equal(req.options.method, 'GET')
    assert.equal(req.options.cache, 'no-store')
    assert.equal(req.options.credentials, 'same-origin')
    h.render()
    assert.ok(nodes(h.tree(), n => n.type === 'button').every(n => n.props.disabled))
    req.pending.resolve(response({ plan: fixturePlan() }))
    await first
    h.render()
    assert.equal(h.button('Confirmar y aplicar regla ISP manda').props.disabled, true)
  })
  await test('Listas completas (>10 filas), todos los totales separados y nombres/razones/avisos con @ ocultos', async () => {
    const h = harness(), plan = await simulated(h)
    const bodies = nodes(h.tree(), n => n.type === 'tbody')
    assert.equal(bodies.length, 2)
    assert.equal(nodes(bodies[0], n => n.type === 'tr').length, plan.acciones.length)
    assert.equal(nodes(bodies[1], n => n.type === 'tr').length, plan.decisiones.length)
    const html = h.markup()
    for (const a of plan.acciones) {
      assert.ok(html.includes(a.codigoIsp))
      if (!a.nombreIsp.includes('@')) assert.ok(html.includes(a.nombreIsp))
      if (a.destinoId) assert.ok(html.includes(a.destinoId))
      for (const reason of a.motivos) if (!reason.includes('@')) assert.ok(html.includes(reason))
    }
    for (const d of plan.decisiones) { assert.ok(html.includes(d.id)); assert.ok(html.includes(d.accion)); assert.ok(html.includes(d.motivo)) }
    for (const key of ['fichasCrear', 'crearEmpresas', 'crearContactos', 'titularesAutonomosCrear', 'enlaces', 'enlazarEmpresas', 'enlazarContactos', 'enlazarWeb', 'propuestasConfirmar', 'propuestasDescartar', 'conservarEnlaces'] as const) {
      const totals = nodes(h.tree(), n => n.props['data-resumen'] === key)
      assert.equal(totals.length, 1)
      assert.equal(text(nodes(totals[0], n => n.type === 'dd')[0]), String(plan.resumen[key]))
    }
    assert.doesNotMatch(html, /@|persona|razon@example|oculto@example/)
    assert.match(html, /Dato oculto/)
    assert.match(html, /Nueva ficha local \(sin ID todavía\)/)
    assert.match(html, /Sin propuesta asociada/)
  })
  await test('No POST sin checkbox y frase literal exacta (sin trim, sin equivalencias)', async () => {
    const h = harness()
    await simulated(h)
    let confirm = h.button('Confirmar y aplicar regla ISP manda')
    await confirm.props.onClick()
    assert.equal(h.requests.length, 1)
    h.input('text').props.onChange({ target: { value: phrase } })
    h.render()
    await h.button('Confirmar y aplicar regla ISP manda').props.onClick()
    assert.equal(h.requests.length, 1)
    for (const value of [` ${phrase}`, `${phrase} `, phrase.toLowerCase(), 'CONFIRMAR_BLOQUE', '']) {
      h.review(value)
      confirm = h.button('Confirmar y aplicar regla ISP manda')
      assert.equal(confirm.props.disabled, true)
      await confirm.props.onClick()
      assert.equal(h.requests.length, 1)
    }
    h.review()
    assert.equal(h.button('Confirmar y aplicar regla ISP manda').props.disabled, false)
    h.input('checkbox').props.onChange({ target: { checked: false } })
    h.render()
    assert.equal(h.button('Confirmar y aplicar regla ISP manda').props.disabled, true)
    assert.equal(h.requests.length, 1)
  })
  await test('POST: body exacto, un único envío ante doble clic; invalida plan/revisión inmediatamente', async () => {
    const h = harness(), plan = await simulated(h)
    h.review()
    const confirm = h.button('Confirmar y aplicar regla ISP manda').props.onClick
    const pending = confirm()
    await confirm()
    assert.equal(h.requests.length, 2)
    const req = h.requests[1]
    assert.equal(req.options.method, 'POST')
    assert.equal(req.options.cache, 'no-store')
    assert.equal(req.options.credentials, 'same-origin')
    assert.deepEqual(JSON.parse(String(req.options.body)), { confirmacion: phrase, hashEsperado: plan.hash })
    assert.deepEqual(JSON.parse(JSON.stringify(req.options.headers)), { 'content-type': 'application/json' })
    h.render()
    assert.ok(nodes(h.tree(), n => n.type === 'button').every(n => n.props.disabled))
    assert.equal(nodes(h.tree(), n => n.type === 'input').length, 0)
    assert.doesNotMatch(h.markup(), /Lista completa|Huella de esta simulación/)
    req.pending.resolve(response({ resultado: fixtureResult(plan.hash) }))
    await pending
    h.render()
    assert.match(h.markup(), /El servidor ha confirmado/)
    assert.match(h.markup(), /38 fichas creadas/)
    assert.doesNotMatch(h.markup(), /@|Confirmar y aplicar/)
    await confirm() // Handler capturado antes de confirmar: no puede reutilizar la huella.
    assert.equal(h.requests.length, 2)
    await simulated(h, fixturePlan('b'.repeat(64)))
    assert.equal(h.input('checkbox').props.checked, false)
    assert.equal(h.input('text').props.value, '')
    assert.equal(h.button('Confirmar y aplicar regla ISP manda').props.disabled, true)
  })
  await test('Cancelar invalida el hash y los handlers antiguos sin POST; nueva simulación exige revisión', async () => {
    const h = harness()
    await simulated(h)
    h.review()
    const oldConfirm = h.button('Confirmar y aplicar regla ISP manda').props.onClick
    h.button('Cancelar simulación').props.onClick()
    await oldConfirm()
    h.render()
    assert.equal(h.requests.length, 1)
    assert.doesNotMatch(h.markup(), /Lista completa|Huella de esta simulación/)
    assert.match(h.markup(), /Simulación cancelada/)
    await simulated(h)
    assert.equal(h.input('checkbox').props.checked, false)
    assert.equal(h.input('text').props.value, '')
    await oldConfirm()
    assert.equal(h.requests.length, 2)
  })
  await test('Resimular consume el plan anterior; respuesta incompleta no restaura revisión ni hash', async () => {
    const h = harness()
    await simulated(h)
    h.review()
    const oldConfirm = h.button('Confirmar y aplicar regla ISP manda').props.onClick
    const pending = h.simulateButton().props.onClick()
    await oldConfirm()
    h.render()
    assert.doesNotMatch(h.markup(), /Lista completa|Huella de esta simulación/)
    h.requests[1].pending.resolve(response({ plan: { hash: 'c'.repeat(64) } }))
    await pending
    h.render()
    assert.match(h.markup(), /Simulación incompleta o no verificable/)
    assert.equal(h.requests.length, 2)
    assert.doesNotMatch(h.markup(), /c{64}/)
  })
  await test('Plan truncado/duplicado y hash inválido fallan cerrados sin mostrar listas parciales', async () => {
    for (const modify of [
      (p: IspMandaPlan) => { p.acciones.pop() },
      (p: IspMandaPlan) => { p.decisiones.pop() },
      (p: IspMandaPlan) => { p.acciones.push(p.acciones[0]) },
      (p: IspMandaPlan) => { p.hash = 'NO_ES_HASH' },
      (p: IspMandaPlan) => { p.resumen.titularesAutonomosCrear = -1 },
    ]) {
      const h = harness(), plan = fixturePlan()
      modify(plan)
      await simulated(h, plan)
      assert.match(h.markup(), /Simulación incompleta o no verificable/)
      assert.equal(nodes(h.tree(), n => n.type === 'input').length, 0)
      assert.equal(h.requests.length, 1)
    }
  })
  await test('409 durante POST: mensaje vuelve a simular; no replay, retry ni PII del error', async () => {
    const h = harness()
    await simulated(h)
    h.review()
    const oldConfirm = h.button('Confirmar y aplicar regla ISP manda').props.onClick
    const pending = oldConfirm()
    h.requests[1].pending.resolve(response({ error: 'PII inesperada error@example.test' }, 409))
    await pending
    h.render()
    assert.match(h.markup(), /conflicto \(409\)/)
    assert.match(h.markup(), /Vuelve a simular/)
    assert.doesNotMatch(h.markup(), /@|Lista completa|Confirmar y aplicar/)
    await oldConfirm()
    assert.equal(h.requests.length, 2)
    await simulated(h, fixturePlan('b'.repeat(64)))
    assert.equal(h.button('Confirmar y aplicar regla ISP manda').props.disabled, true)
    await oldConfirm()
    assert.equal(h.requests.length, 3)
  })
  await test('401/403/500 y error de red/JSON en POST siempre invalidan sin reintento automático', async () => {
    for (const kind of ['401', '403', '500', 'network', 'json', 'wrong-result'] as const) {
      const h = harness(), plan = await simulated(h)
      h.review()
      const click = h.button('Confirmar y aplicar regla ISP manda').props.onClick
      const pending = click()
      if (kind === 'network') h.requests[1].pending.reject(new Error('secret@example.test'))
      else if (kind === 'json') h.requests[1].pending.resolve({ ok: true, status: 200, json: async () => { throw new Error('secret@example.test') } })
      else if (kind === 'wrong-result') h.requests[1].pending.resolve(response({ resultado: fixtureResult('f'.repeat(64)) }))
      else h.requests[1].pending.resolve(response({ error: 'secret@example.test' }, Number(kind)))
      await pending
      h.render()
      assert.equal(nodes(h.tree(), n => n.props.role === 'alert').length, 1)
      assert.doesNotMatch(h.markup(), /@|Lista completa|Confirmar y aplicar|El servidor ha confirmado/)
      assert.ok(!h.markup().includes(plan.hash))
      await click()
      assert.equal(h.requests.length, 2)
      assert.equal(h.simulateButton().props.disabled, false)
    }
  })
  await test('GET fallido invalida revisión previa; 409 también exige volver a simular', async () => {
    for (const kind of ['network', 'json', '409', '403'] as const) {
      const h = harness()
      await simulated(h)
      h.review()
      const click = h.button('Confirmar y aplicar regla ISP manda').props.onClick
      const pending = h.simulateButton().props.onClick()
      if (kind === 'network') h.requests[1].pending.reject(new Error('secret@example.test'))
      else if (kind === 'json') h.requests[1].pending.resolve({ ok: true, status: 200, json: async () => { throw new Error('secret@example.test') } })
      else h.requests[1].pending.resolve(response({ error: 'secret@example.test' }, Number(kind)))
      await pending
      h.render()
      assert.equal(nodes(h.tree(), n => n.props.role === 'alert').length, 1)
      assert.doesNotMatch(h.markup(), /@|Lista completa|Huella de esta simulación/)
      if (kind === '409') assert.match(h.markup(), /Vuelve a simular/)
      await click()
      assert.equal(h.requests.length, 2)
    }
  })
  await test('Plan vacío: revisión y confirmar deshabilitados, sin POST', async () => {
    const h = harness(), plan = fixturePlan()
    plan.acciones = []; plan.decisiones = []
    for (const key of Object.keys(plan.resumen)) plan.resumen[key] = 0
    await simulated(h, plan)
    assert.match(h.markup(), /No hay cambios que aplicar/)
    assert.equal(h.input('checkbox').props.disabled, true)
    assert.equal(h.input('text').props.disabled, true)
    h.review()
    await h.button('Confirmar y aplicar regla ISP manda').props.onClick()
    assert.equal(h.requests.length, 1)
  })
  await test('Resultado duplicado: informa de no reaplicación y exige una simulación nueva', async () => {
    const h = harness(), plan = await simulated(h)
    h.review()
    const pending = h.button('Confirmar y aplicar regla ISP manda').props.onClick()
    h.requests[1].pending.resolve(response({ resultado: fixtureResult(plan.hash, true) }))
    await pending
    h.render()
    assert.match(h.markup(), /No se ha vuelto a aplicar/)
    assert.match(h.markup(), /0 fichas creadas/)
    assert.doesNotMatch(h.markup(), /Confirmar y aplicar|Lista completa/)
  })
  await test('Respuesta GET tardía tras cleanup: generación impide pisar una simulación posterior', async () => {
    const h = harness()
    const oldPending = h.simulateButton().props.onClick()
    h.unmount()
    assert.equal(h.requests[0].options.signal?.aborted, true)
    h.restoreEffectLifecycle()
    const newest = await simulated(h, fixturePlan('b'.repeat(64)))
    h.requests[0].pending.resolve(response({ plan: fixturePlan('a'.repeat(64)) }))
    await oldPending
    h.render()
    assert.match(h.markup(), /b{64}/)
    assert.doesNotMatch(h.markup(), /a{64}/)
    assert.equal(h.simulateButton().props.disabled, false)
    assert.ok(h.markup().includes(newest.hash))
  })
  await test('Respuesta JSON tardía no restaura el plan ni desbloquea una operación más reciente', async () => {
    const h = harness(), oldJson = deferred<unknown>()
    const oldPending = h.simulateButton().props.onClick()
    h.requests[0].pending.resolve({ ok: true, status: 200, json: () => oldJson.promise })
    await Promise.resolve()
    h.unmount()
    h.restoreEffectLifecycle()
    const newestPending = h.simulateButton().props.onClick()
    oldJson.resolve({ plan: fixturePlan() })
    await oldPending
    h.render()
    assert.equal(h.simulateButton().props.disabled, true)
    assert.doesNotMatch(h.markup(), /Lista completa|a{64}/)
    h.requests[1].pending.resolve(response({ plan: fixturePlan('b'.repeat(64)) }))
    await newestPending
    h.render()
    assert.match(h.markup(), /b{64}/)
  })
  await test('Respuesta/error POST tardío tras cleanup no pisa el nuevo plan ni dispara otro POST', async () => {
    for (const fail of [false, true]) {
      const h = harness(), plan = await simulated(h)
      h.review()
      const oldPending = h.button('Confirmar y aplicar regla ISP manda').props.onClick()
      h.unmount()
      assert.equal(h.requests[1].options.signal?.aborted, true)
      h.restoreEffectLifecycle()
      await simulated(h, fixturePlan('b'.repeat(64)))
      if (fail) h.requests[1].pending.reject(new Error('late-error@example.test'))
      else h.requests[1].pending.resolve(response({ resultado: fixtureResult(plan.hash) }))
      await oldPending
      h.render()
      assert.match(h.markup(), /b{64}/)
      assert.doesNotMatch(h.markup(), /a{64}|El servidor ha confirmado|role="alert"|@/)
      assert.equal(h.requests.filter(r => r.options.method === 'POST').length, 1)
      assert.equal(h.simulateButton().props.disabled, false)
    }
  })
  console.log(JSON.stringify({ ok: true, checks, evidence: 'REAL_PANEL_SSR_AND_SYNTHETIC_HOOK_RUNTIME', browser: false,
    realHttp: false, databaseWrites: false, externalProviders: false, login: false, credentials: false }))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
