import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as clientApi from '../components/finanzas/conciliar-unificado/api'
import * as rebuild from '../lib/finanzas/conciliar-rebuild-contract'

const file = new URL('../components/finanzas/conciliar-unificado/ConciliarUnificado.tsx', import.meta.url)
const requireHere = createRequire(file)
const props = { hoy: '2026-12-31', vistaInicial: 'bandeja', qInicial: '', cuentas: [], conteos: { reglas: 0, rojas: 0, verdes: 0, cobros: 0, pagos: 0 }, remesas: [], resumen: { movimientos: 0, conciliados: 0, entranCentimos: 0, salenCentimos: 0, sinTercero: 0 } }
const reply = { action: 'reconstruir_bandeja', operationId: '11111111-1111-4111-8111-111111111111', rows: 14, emitted: 132, rebuiltAt: '2026-12-31T09:00:00.000Z', projectionVersion: '237', confirmed: 0, idempotent: false }
function fixture(options: { canWrite?: boolean; unproved?: boolean; invalid?: boolean; acting?: boolean } = {}) {
  const states: any[] = [], refs: any[] = [], posts: { url: string; body: any; acting: string | null }[] = []
  let stateIndex = 0, refIndex = 0, refreshes = 0, invalid = !!options.invalid
  const hooks = {
    ...React,
    useState(initial: any) { const i = stateIndex++; if (!(i in states)) states[i] = i === 5 ? options.unproved ? null : { canWrite: options.canWrite !== false, environment: 'staging', easyOnly: false, canManageAutomation: false } : typeof initial === 'function' ? initial() : initial; return [states[i], (value: any) => { states[i] = typeof value === 'function' ? value(states[i]) : value }] },
    useRef(initial: any) { const i = refIndex++; if (!(i in refs)) refs[i] = { current: initial }; return refs[i] },
    useMemo(fn: () => any) { return fn() }, useCallback(fn: any) { return fn }, useEffect() {},
  }
  const exported = { exports: {} as any }
  const api = { ...clientApi, postJson: async (url: string, body: any, acting: string | null) => { posts.push({ url, body, acting }); return invalid ? { ...reply, confirmed: 11 } : reply }, getJson: async () => { throw new Error('UNEXPECTED_FETCH') } }
  const dummy = () => null
  const deps: Record<string, any> = {
    react: hooks, 'next/dynamic': { __esModule: true, default: () => dummy },
    'next/navigation': { useRouter: () => ({ refresh() { refreshes++ } }) },
    '@/components/io-ui/kit': { Menu: dummy, Toast: dummy, Panel: ({ children }: any) => <div>{children}</div>, eur: (amount: number) => `${amount} €` },
    '@/components/impersonation/ActuationProvider': { useActuation: () => ({ active: options.acting ? { sessionId: 'synthetic-signed-session' } : null }) },
    '@/lib/finanzas/conciliar-rebuild-contract': rebuild, './api': api,
  }
  runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), { fileName: file.pathname, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, {
    module: exported, exports: exported.exports, console, Date, Map, Set, window: undefined, setTimeout: () => 1, clearTimeout: () => {},
    require(name: string) { if (name in deps) return deps[name]; if (name.startsWith('@/')) return requireHere(new URL('../' + name.slice(2), import.meta.url).pathname); return requireHere(name) },
  }, { filename: file.pathname })
  return { posts, render() { stateIndex = 0; refIndex = 0; return exported.exports.default(props) as React.ReactElement }, get refreshes() { return refreshes }, valid() { invalid = false } }
}
function elements(node: any, predicate: (element: any) => boolean): any[] {
  if (Array.isArray(node)) return node.flatMap(child => elements(child, predicate))
  if (!React.isValidElement(node)) return []
  return [...(predicate(node) ? [node] : []), ...elements((node.props as any).children, predicate)]
}
function button(tree: React.ReactElement, text: string) {
  const found = elements(tree, element => element.type === 'button' && element.props.children === text)
  assert.equal(found.length, 1, text); return found[0]
}
async function settled() { for (let i = 0; i < 20; i++) await Promise.resolve() }
test('panel real muestra acción separada, no envía nada por render ni confirma automáticamente', () => {
  const f = fixture(); const tree = f.render()
  const b = button(tree, 'Reconstruir bandeja'); assert.equal(b.props.disabled, false)
  assert.match(b.props.title, /No confirma ningún cobro/); assert.equal(f.posts.length, 0)
  assert.match(renderToStaticMarkup(tree), /Reconstruir bandeja/)
})
for (const options of [{ canWrite: false }, { unproved: true }]) test('permiso de escritura ausente o no acreditado no permite reconstruir', async () => {
  const f = fixture(options); const b = button(f.render(), 'Reconstruir bandeja')
  assert.equal(b.props.disabled, true); b.props.onClick(); await settled(); assert.equal(f.posts.length, 0)
})
test('clic explícito y doble clic usan un único comando cerrado; sólo refrescan tras recibo confirmado=0', async () => {
  const f = fixture({ acting: true }); const b = button(f.render(), 'Reconstruir bandeja')
  b.props.onClick(); b.props.onClick(); await settled()
  assert.equal(f.posts.length, 1); const post = f.posts[0]
  assert.equal(post.url, '/api/admin/finanzas/conciliar'); assert.equal(post.acting, 'synthetic-signed-session')
  assert.deepEqual(Object.keys(post.body).sort(), ['action', 'idempotencyKey']); assert.equal(post.body.action, 'reconstruir_bandeja')
  const html = renderToStaticMarkup(f.render()); assert.match(html, /Bandeja reconstruida: 14 filas/); assert.match(html, /Ningún cobro confirmado/)
  assert.equal(f.refreshes, 1)
})
test('respuesta ilegible no da éxito; reintento conserva la misma clave y parser, sin confirmar', async () => {
  const f = fixture({ invalid: true }); button(f.render(), 'Reconstruir bandeja').props.onClick(); await settled()
  assert.equal(f.refreshes, 0); const pending = f.render()
  assert.equal(button(pending, 'Reconstruir bandeja').props.disabled, true)
  assert.match(renderToStaticMarkup(pending), /Resultado sin comprobar/)
  f.valid(); button(pending, 'Reintentar la misma acción').props.onClick(); await settled()
  assert.equal(f.posts.length, 2); assert.equal(f.posts[0].body.idempotencyKey, f.posts[1].body.idempotencyKey)
  assert.equal(f.posts[1].body.action, 'reconstruir_bandeja'); assert.equal(f.refreshes, 1)
  assert.match(renderToStaticMarkup(f.render()), /Ningún cobro confirmado/)
})
