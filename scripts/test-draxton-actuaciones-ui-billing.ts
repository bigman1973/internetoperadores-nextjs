import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import ts from 'typescript'
import * as contract from '../lib/draxton-actuaciones-contract'
import type { ActuacionesData, ActuacionRowDTO, ActuacionDraft } from '../lib/draxton-actuaciones-contract'

const source = readFileSync(resolve(__dirname, '../components/admin/DraxtonActuacionesPanel.tsx'), 'utf8')
const compiled = ts.transpileModule(source, { fileName: 'DraxtonActuacionesPanel.tsx', reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
assert.deepEqual(compiled.diagnostics, [])
const baseRate = { id: 'rate', version: 1, from: '2026-01-01', hourCents: 5166, kmCents: 0, fixedCents: 4737, travelMode: 'fijo_horas_km' as const, notes: 'PRIVATE_RATE_NOTES' }
function row(id = 'current', patch: Partial<ActuacionRowDTO> = {}): ActuacionRowDTO {
  return { id, version: 1, tecnicoId: 'tech', tecnicoNombre: 'Alejandro', fecha: '2026-12-02', minutos: 60, tipo: 'remoto', kmHundredths: 12345678, gastoCents: 0, rate: baseRate, hourRateCents: 5166, amountCents: 5166, pendingReasons: [], descripcion: id, solicitadoPor: '', incidenciaId: null, pagadoNomina: true, mesNomina: '2099-12', observaciones: 'PRIVATE_OBSERVATIONS', estado: 'pendiente', albaranId: null, albaranNumero: null, facturaNumero: null, privateCost: { hourCents: 1800, kmCents: 28, totalCents: 98765432 }, ...patch }
}
function fixture(privateFlag: boolean | undefined = false, rows = [row()]): ActuacionesData {
  return { rows, rates: [baseRate], deliveries: [], tecnicos: [{ id: 'tech', nombre: 'Alejandro' }], incidencias: [], permissions: { read: true, write: true, confirm: true, export: true }, readOnly: false, ...(privateFlag === undefined ? {} : { canManagePrivateData: privateFlag }), totals: { pendingCount: 1, pendingKnownCents: 5166, pendingUnknownCount: 0 }, importStatus: 'synthetic', initialImport: { status: 'Declarado', fileSha256: 'PRIVATE_SHA256', year: 2026, subtotalCents: 1071458, fonolleresCents: 584500, totalDeclaredCents: 1655958, historical: { minutes: 120, contractMinutes: 120, valueCents: 1000 }, roundingAdjustmentCents: 1, parkingReceiptPending: true, rowsCount: 12, linkedUpdates: 3, newUpdates: 1 } }
}
type Element = { type: unknown; props: Record<string, any> }
function isElement(value: unknown): value is Element { return !!value && typeof value === 'object' && 'props' in value }
function expand(value: any): any {
  if (Array.isArray(value)) return value.map(expand)
  if (!isElement(value)) return value
  if (typeof value.type === 'function') return expand((value.type as Function)(value.props))
  return { type: value.type, props: { ...value.props, children: expand(value.props.children) } }
}
function nodes(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (!isElement(value)) return []
  return [value, ...nodes(value.props.children)]
}
function text(value: any): string {
  if (Array.isArray(value)) return value.map(text).join(' ')
  if (isElement(value)) return text(value.props.children)
  return value === null || value === undefined || typeof value === 'boolean' ? '' : String(value)
}
function byText(tree: any, type: string, label: string): Element {
  const node = nodes(tree).find(node => node.type === type && text(node).includes(label))
  assert.ok(node, `Missing ${type}: ${label}`)
  return node
}
function input(tree: any, label: string): Element {
  const container = nodes(tree).find(node => node.type === 'div' && [node.props.children].flat().some(child => isElement(child) && child.type === 'label' && text(child) === label))
  assert.ok(container, `Missing input label: ${label}`)
  const element = nodes(container).find(node => ['input', 'select', 'textarea'].includes(String(node.type)))
  assert.ok(element); return element
}
function harness(data: ActuacionesData | null, overrides: Record<number, unknown> = {}) {
  const states: unknown[] = [], refs: { current: any }[] = [], effects: Function[] = [], requests: { url: string; init: any; body?: any }[] = []
  let stateCursor = 0, refCursor = 0, effectCursor = 0, id = 0
  const hooks = {
    ...React,
    useState: (initial: unknown) => {
      const index = stateCursor++
      if (!(index in states)) states[index] = index in overrides ? overrides[index] : index === 0 ? data : index === 1 ? data === null : typeof initial === 'function' ? (initial as Function)() : initial
      return [states[index], (next: unknown) => { states[index] = typeof next === 'function' ? (next as Function)(states[index]) : next }]
    },
    useRef: (initial: unknown) => refs[refCursor++] ?? (refs[refCursor - 1] = { current: initial }),
    useEffect: (effect: Function) => { effects[effectCursor++] = effect },
    useMemo: (factory: Function) => factory(), useCallback: (callback: Function) => callback, useId: () => `test-${id++}`,
  }
  const exports: Record<string, any> = {}
  const context = vm.createContext({ exports, require: (name: string) => {
    if (name === 'react') return hooks
    if (name === 'react/jsx-runtime') return jsx
    if (name === '@/lib/draxton-actuaciones-contract') return contract
    throw new Error(`Unexpected import ${name}`)
  }, Date, BigInt, Number, Math, Set, URLSearchParams, AbortController, crypto: { randomUUID: () => 'synthetic-request-id' }, fetch: async (url: string, init: any) => {
    requests.push({ url, init, ...(init?.body ? { body: JSON.parse(init.body) } : {}) })
    return { ok: true, status: 200, json: async () => init?.method === 'POST' ? { success: true } : { success: true, data: data ?? fixture() } }
  } })
  new vm.Script(compiled.outputText, { filename: 'DraxtonActuacionesPanel.js' }).runInContext(context)
  const render = () => { stateCursor = 0; refCursor = 0; effectCursor = 0; return expand(exports.default()) }
  const tree = render()
  effects[0]() // The real mount effect enables mutations. No automatic GET runs here.
  return { tree, render, states, requests, load: () => effects[1](), settle: async () => { for (let index = 0; index < 8; index++) await new Promise(done => setTimeout(done, 0)) } }
}
const formEvent = { preventDefault() {} }

test('Default year is 2026 and the real GET callback uses anio=2026, without network', async () => {
  const h = harness(null)
  assert.equal(input(h.tree, 'Año').props.value, '2026')
  h.load(); await h.settle()
  assert.equal(h.requests.length, 1)
  assert.equal(new URL(h.requests[0].url, 'https://synthetic.invalid').searchParams.get('anio'), '2026')
  assert.equal(h.requests[0].init.cache, 'no-store')
})

test('Non-SA and missing flag fail closed even when fixtures contain private fields; rate notes remain hidden', () => {
  for (const flag of [false, undefined]) {
    const h = harness(fixture(flag, [row(), row('history', { fecha: '2025-01-01', estado: 'informativo' })]))
    for (const tree of [h.tree, harness(fixture(flag), { 5: 'tarifas' }).tree, harness(fixture(flag), { 12: true }).tree]) {
      const rendered = text(tree)
      for (const secret of ['PRIVATE_OBSERVATIONS', 'PRIVATE_RATE_NOTES', 'PRIVATE_SHA256', '2099-12', '12345678', '98765432', 'km internos', 'Kilómetros internos', 'Coste interno', 'Nómina', 'Pagado en nómina']) assert.ok(!rendered.includes(secret), secret)
    }
  }
  const sa = text(harness(fixture(true), { 12: true }).tree)
  assert.ok(sa.includes('Kilómetros internos')); assert.ok(sa.includes('Pagado en nómina')); assert.ok(sa.includes('Coste interno del empleado'))
})

test('Historical rows stay in their own informative section even if legacy state is pendiente', () => {
  const h = harness(fixture(false, [row('CURRENT'), row('HISTORICAL', { fecha: '2025-12-02', estado: 'pendiente' }), row('INFO2026', { estado: 'informativo' })]))
  const current = nodes(h.tree).find(node => node.props['aria-label'] === 'Lista de actuaciones')!
  const history = nodes(h.tree).find(node => node.props['aria-label'] === 'Histórico informativo separado')!
  assert.ok(text(current).includes('CURRENT')); assert.ok(!text(current).includes('HISTORICAL')); assert.ok(!text(current).includes('INFO2026'))
  assert.ok(text(history).includes('HISTORICAL')); assert.ok(text(history).includes('INFO2026'))
  assert.equal(nodes(history).filter(node => node.type === 'input' || node.type === 'button').length, 0)
  assert.ok(text(h.tree).includes('fuera de pendientes'))
})

test('Pending receipt, unknown hours, informative and unlinked update cannot be selected; linked update can', () => {
  const h = harness(fixture(false, [
    row('READY'), row('PARKING', { tipo: 'gasto', minutos: null, gastoCents: 980, amountCents: 980, expenseReceiptRef: null }),
    row('UNKNOWN', { minutos: null, amountCents: null, pendingReasons: ['Horas pendientes'] }),
    row('UNLINKED', { tipo: 'actualizacion', hourRateCents: 10652, amountCents: 10652 }),
    row('LINKED', { tipo: 'actualizacion', actualizacionId: 'update', hourRateCents: 10652, amountCents: 10652 }),
    row('WHY', { pendingReasons: ['Justificante pendiente'] }), row('INFO', { estado: 'informativo' }),
    row('NEGATIVE', { amountCents: -1 }), row('UNSAFE', { amountCents: Number.MAX_SAFE_INTEGER + 1 }),
    row('ZEROEXPENSE', { tipo: 'gasto', minutos: null, amountCents: 0 }), row('MISSINGHOURS', { minutos: null }),
  ]))
  const selections = nodes(h.tree).filter(node => node.type === 'input' && node.props['aria-label']?.startsWith('Seleccionar actuación'))
  assert.equal(selections.length, 2)
  assert.ok(selections.some(node => node.props['aria-label'].includes('READY'))); assert.ok(selections.some(node => node.props['aria-label'].includes('LINKED')))
  assert.ok(text(h.tree).includes('Gasto pendiente de justificante')); assert.ok(text(h.tree).includes('106,52 €/h'))
})

test('Initial import summary remains explicitly declared and is not recomputed from edited rows', () => {
  const data = fixture(false, [row('edited', { amountCents: 1 })]), h = harness(data)
  const summary = nodes(h.tree).find(node => node.props['aria-label'] === 'Resumen declarado de la carga inicial')!
  for (const expected of [contract.centsLabel(1071458), contract.centsLabel(584500), contract.centsLabel(1655958), 'no suma actual', 'declarado', 'ni importe íntegramente elegible']) assert.ok(text(summary).includes(expected), expected)
  assert.ok(!text(summary).includes('PRIVATE_SHA256'))
  assert.equal(nodes(h.tree).filter(node => node.type === 'button' && /informe|un clic/i.test(text(node))).length, 0)
})

test('Editing a DTO without km sends public draft without km/payroll and preserves receipt/update links', async () => {
  const publicRow = row('edit', { tipo: 'actualizacion', actualizacionId: 'update', hourRateCents: 10652, expenseReceiptRef: 'receipt' })
  delete publicRow.kmHundredths; delete publicRow.pagadoNomina; delete publicRow.mesNomina; delete publicRow.observaciones
  const h = harness(fixture(false, [publicRow]))
  byText(h.tree, 'button', 'Editar').props.onClick()
  const tree = h.render(), price = input(tree, 'Tarifa por hora aplicada (€/h)')
  assert.equal(price.props.value, '106.52'); assert.equal(price.props.readOnly, true)
  assert.equal(input(tree, 'Fecha *').props.readOnly, true)
  assert.equal(input(tree, 'Duración (HH:MM)').props.readOnly, true)
  assert.equal(input(tree, 'Tipo *').props.disabled, true)
  // Even a synthetic input event cannot replace the confirmed Actualización price.
  price.props.onChange({ target: { value: '106' } })
  const form = nodes(h.render()).find(node => node.type === 'form')!
  form.props.onSubmit(formEvent); await h.settle()
  const post = h.requests.find(request => request.init.method === 'POST')!
  assert.ok(post); assert.equal(post.body.draft.tarifaHora, '106.52')
  assert.equal(post.body.draft.actualizacionId, 'update'); assert.equal(post.body.draft.expenseReceiptRef, 'receipt')
  for (const field of ['km', 'privateCost', 'pagadoNomina', 'mesNomina', 'observaciones']) assert.ok(!(field in post.body.draft), field)
})

test('SA draft retains internal kilometers and private fields, but rate form always posts kmCents=0', async () => {
  const h = harness(fixture(true))
  byText(h.tree, 'button', 'Editar').props.onClick()
  nodes(h.render()).find(node => node.type === 'form')!.props.onSubmit(formEvent)
  await h.settle()
  const draft = h.requests.find(request => request.init.method === 'POST')!.body.draft as ActuacionDraft
  assert.equal(draft.km, '123456.78'); assert.equal(draft.pagadoNomina, true); assert.equal(draft.observaciones, 'PRIVATE_OBSERVATIONS')
  for (const flag of [false, true]) {
    const rates = harness(fixture(flag), { 5: 'tarifas', 16: true })
    const rendered = text(rates.tree)
    for (const forbidden of ['Precio por kilómetro', 'Fijo + km', 'Fijo + kilómetros', 'Horas + kilómetros', '0,28']) assert.ok(!rendered.includes(forbidden), forbidden)
    nodes(rates.tree).find(node => node.type === 'form')!.props.onSubmit(formEvent)
    await rates.settle()
    const body = rates.requests.find(request => request.init.method === 'POST')!.body
    assert.equal(body.draft.kmCents, 0); assert.equal(body.draft.hourCents, 5166); assert.equal(body.draft.fixedCents, 4737)
    assert.equal('notes' in body.draft, flag)
  }
})
