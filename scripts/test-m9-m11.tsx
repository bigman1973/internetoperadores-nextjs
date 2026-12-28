import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildM9Report } from '../lib/finanzas/m9-report'
import type { M9ReportState } from '../lib/finanzas/m9-report'
import { buildSafeReport, REPORT_LIMITS } from '../lib/m11/report-model'
import type { PanelReportData } from '../components/admin/m11/PanelReports'
import type { M9View } from '../lib/finanzas/m9-types'

// Ejecutar: ./node_modules/.bin/tsx --test scripts/test-m9-m11.tsx
// Sólo módulo/builder reales y consumidor real; M11/Next/hooks/HTTP sintéticos.
// Sin red, navegador, login, QA autenticada, Prisma, variables, permisos ni datos reales.
const API = '/api/admin/finanzas/facturas/entrada-auto'
const uiFile = resolve('components/admin/finanzas/M9InvoiceInbox.tsx')
const source = readFileSync(uiFile, 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText
const accounts = [{ id: 'bank-a', label: 'Alias A · Banco sintético' }, { id: 'bank-b', label: 'Alias B · Otro banco sintético' }]
const fixture = (): M9View => ({
  empresa: 'io', mes: '2026-12', incompleto: false, totalDocumentos: 9,
  cuentasBanco: accounts.map(value => ({ ...value })), cuentaSeleccionadaId: 'bank-a',
  avisos: ['Aviso autorizado uno', 'Aviso autorizado dos'],
  buzon: { preparado: true, encendido: false, permiso: 'Mail.Read' },
  documentos: [{
    documento: {
      id: 'documento-uno', empresa: 'io', nombre: 'Factura sintética.pdf', ruta: '2026/Factura sintética.pdf',
      driveId: 'GRAPH-DRIVE-NO-EXPORTAR', itemId: 'GRAPH-ITEM-NO-EXPORTAR',
      etag: 'GRAPH-ETAG-NO-EXPORTAR', hash: 'HASH-NO-EXPORTAR', actualizado: '2026-12-01',
      duplicadoDe: 'documento-original', estado: 'DUPLICADA',
      resultado: {
        proveedor: '<Proveedor sintético>', nif: 'NIF-SINTETICO', numero: 'FACT-SINTETICA',
        fecha: '2026-12-01', vencimiento: '2026-12-31', base: null, iva: 0, total: -123.45, moneda: 'USD',
        lineas: [{ descripcion: 'Línea sin importe', importe: null }, { descripcion: 'Abono original', importe: -123.45 }],
        incidencias: ['Incidencia documental uno', 'Incidencia documental dos'],
      },
    },
    proveedorRegla: 'Regla propuesta', estadoVinculo: 'AMBIGUO', facturaExistenteId: 'factura-existente',
    contratos: [{ id: 'contrato-uno', codigo: 'CONTRATO-UNO', cliente: 'Cliente propuesto', motivo: 'Coincidencia de código' }],
    pagos: [{ id: 'pago-uno', fecha: '2026-12-02', importe: -123.45, motivo: 'Pago por revisar' }],
  }],
  faltantes: [{ proveedor: 'Proveedor faltante', mes: '2026-12', motivo: 'Indicio autorizado', contratos: ['contrato-a', 'contrato-b'] }],
})
const state = (extra: Partial<M9ReportState> = {}): M9ReportState => ({
  view: fixture(), empresa: 'io', mes: '2026-12', cuentaBancoId: 'bank-a',
  canWrite: true, canExport: true, loading: false, scanning: false, error: null, scanWarning: null, ...extra,
})
const report = (extra: Partial<M9ReportState> = {}) => {
  const value = buildM9Report(state(extra)); assert.ok(value); return value
}
const getTable = (data: PanelReportData, prefix: string) => {
  const value = data.tables.find(table => table.title.startsWith(prefix)); assert.ok(value, prefix); return value
}
const noNetwork = () => assert.fail('No se permite red real ni fuentes ajenas al DTO')
const deferred = () => {
  let release!: (value: any) => void
  const promise = new Promise<any>(resolve => { release = resolve })
  return { promise, release }
}
const response = (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data })
const scan = (extra = {}) => ({ leidas: 1, reutilizadas: 0, errores: 0, total: 9, incompleto: false, cursor: null, inventario: 'inventario-sintetico', ...extra })
function dtoFor(url: string): M9View {
  const params = new URL(url, 'https://sintetico.invalid').searchParams
  const data = fixture()
  data.empresa = params.get('empresa') as M9View['empresa']
  data.mes = params.get('mes')!
  data.cuentaSeleccionadaId = params.get('cuentaId')
  data.documentos[0].documento.empresa = data.empresa
  data.documentos[0].documento.resultado.fecha = `${data.mes}-01`
  data.faltantes[0].mes = data.mes
  if (!data.cuentaSeleccionadaId) data.documentos[0].pagos = []
  return data
}
const normalFetch = async (url: string, options: any) => response(options.body ? scan() : dtoFor(url))
function loadUi(hooks: any, fetchDouble: any, register: (data: PanelReportData | null) => void) {
  const module = { exports: {} as any }
  vm.runInNewContext(compiled, {
    module, exports: module.exports, AbortController, URLSearchParams, URL, Intl, console,
    fetch: fetchDouble,
    require(name: string) {
      if (name === 'react') return { ...React, ...hooks }
      if (name === 'react/jsx-runtime') return jsxRuntime
      if (name === 'next/link') return (props: any) => React.createElement('a', props)
      if (name === '@/lib/finanzas/m9-report') return { buildM9Report }
      // Deliberately closed stub: no context, exports, sources, grants or network from M11.
      if (name === '@/components/admin/m11/PanelReports') return { usePanelReport: register }
      throw new Error(`Importación no autorizada en la prueba: ${name}`)
    },
  }, { filename: uiFile })
  return module.exports
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!React.isValidElement(tree)) return []
  return [tree, ...nodes((tree.props as any).children)]
}
function byId(tree: any, id: string) {
  const value = nodes(tree).find(node => node.props.id === id); assert.ok(value, id); return value
}
function button(tree: any, label: string) {
  const value = nodes(tree).find(node => node.type === 'button' && node.props.children === label); assert.ok(value, label); return value
}
type Props = { canWrite: boolean; canExport: boolean }
function mount(fetchDouble: typeof normalFetch = normalFetch, initialProps: Props = { canWrite: true, canExport: true }) {
  const slots: any[] = []; const calls: Array<{ url: string; options: any }> = []
  const registrations: Array<PanelReportData | null> = []
  let cursor = 0; let dirty = false; let effects = new Map<number, () => void>(); let tree: any
  let props = initialProps; let renderCount = 0; let hookCalls = 0
  const changed = (old: any[] | undefined, deps: any[]) => !old || old.length !== deps.length || deps.some((value, index) => !Object.is(value, old[index]))
  const hooks = {
    useState(initial: any) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], (value: any) => {
        const next = typeof value === 'function' ? value(slots[index]) : value
        if (!Object.is(slots[index], next)) { slots[index] = next; dirty = true }
      }]
    },
    useRef(initial: any) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index] },
    useMemo(fn: any, deps: any[]) {
      const index = cursor++
      if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: fn() }
      return slots[index].value
    },
    useEffect(fn: any, deps: any[]) {
      const index = cursor++
      if (changed(slots[index]?.deps, deps)) effects.set(index, () => {
        slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() }
      })
    },
  }
  const ui = loadUi(hooks, async (url: string, options: any) => {
    assert.ok(url === API || url.startsWith(`${API}?`), 'Sólo los endpoints de lectura existentes M9')
    assert.equal(options.credentials, 'same-origin'); assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    if (options.body) assert.equal(JSON.parse(options.body).accion, 'LEER', 'M11 nunca dispara PREVIEW/DESCARGAR')
    calls.push({ url, options }); return fetchDouble(url, options)
  }, value => { hookCalls++; registrations.push(value) })
  const render = () => {
    cursor = 0; dirty = false; renderCount++
    tree = ui.default({ ...props, initialMes: '2026-12' })
    assert.equal(hookCalls, renderCount, 'Un registro incondicional por render, también si es null')
    return tree
  }
  const flush = async () => {
    for (let i = 0; i < 180; i++) {
      render(); const pending = effects; effects = new Map(); pending.forEach(fn => fn())
      await new Promise(resolve => setImmediate(resolve))
      if (!dirty && effects.size === 0) return tree
    }
    throw new Error('El consumidor no se estabiliza')
  }
  return {
    render, flush, calls, registrations,
    get tree() { return tree }, get payload() { return registrations.at(-1) },
    changeProps(next: Props) { props = next; render() },
    dispose() { slots.forEach(slot => slot?.cleanup?.()) },
  }
}

// Builder puro: contrato real, sin limitarse a buscar cadenas en código fuente.
test('builder: permisos conservadores y todos los estados no exportables producen null', () => {
  for (const canWrite of [false, true]) for (const canExport of [false, true]) {
    assert.equal(buildM9Report(state({ canWrite, canExport })) !== null, canWrite && canExport)
  }
  for (const extra of [
    { view: null }, { loading: true }, { scanning: true }, { error: 'Error de lectura' }, { error: '' },
    { scanWarning: 'Límite de lotes' }, { scanWarning: '' }, { view: { ...fixture(), incompleto: true } },
  ]) assert.equal(buildM9Report(state(extra)), null)
})

test('builder: ámbito, banco obsoleto, empresa documental y respuesta incompleta fallan cerrados', () => {
  for (const extra of [
    { empresa: 'vola' as const }, { mes: '2026-11' }, { mes: '2026-13' }, { cuentaBancoId: 'bank-b' },
    { cuentaBancoId: null }, { view: { ...fixture(), cuentaSeleccionadaId: null } },
    { view: { ...fixture(), cuentasBanco: [] } }, { view: { ...fixture(), cuentasBanco: undefined } },
  ]) assert.equal(buildM9Report(state(extra)), null)
  const wrongCompany = fixture(); wrongCompany.documentos[0].documento.empresa = 'vola'
  assert.equal(buildM9Report(state({ view: wrongCompany })), null)
  const partial = fixture(); (partial.documentos[0].documento.resultado as any).lineas = undefined
  assert.equal(buildM9Report(state({ view: partial })), null)
})

test('builder: DTO completo de documentos/faltantes/avisos y propuestas explícitamente no confirmadas', () => {
  const data = report()
  assert.equal(data.kind, 'generic'); assert.equal(data.allowClientVersion, false)
  assert.match(data.title, /BORRADOR.*IO.*2026-12/)
  assert.ok(data.filters.includes('Empresa: IO')); assert.ok(data.filters.includes('Mes: 2026-12'))
  assert.ok(data.filters.includes(`Banco: ${accounts[0].label}`)); assert.ok(data.filters.includes('ID de cuenta seleccionada: bank-a'))
  const document = getTable(data, 'Documentos').rows[0]
  assert.equal(document.documentoId, 'documento-uno'); assert.equal(document.duplicadoDe, 'documento-original')
  assert.equal(document.facturaExistenteId, 'factura-existente'); assert.equal(document.ruta, '2026/Factura sintética.pdf')
  assert.match(String(document.estadoVinculo), /ambigua.*no confirmada/)
  assert.deepEqual(getTable(data, 'Contratos').rows[0], {
    documentoId: 'documento-uno', contratoId: 'contrato-uno', codigo: 'CONTRATO-UNO', cliente: 'Cliente propuesto',
    motivo: 'Coincidencia de código', estado: 'Propuesta no confirmada',
  })
  assert.equal(getTable(data, 'Pagos').rows[0].importe, -123.45)
  assert.equal(getTable(data, 'Pagos').rows[0].estado, 'Propuesta no confirmada')
  assert.equal(getTable(data, 'Líneas').rows.length, 2)
  assert.deepEqual(getTable(data, 'Incidencias').rows.map(row => row.aviso), fixture().documentos[0].documento.resultado.incidencias)
  const missing = getTable(data, 'Posibles').rows[0]
  assert.equal(missing.proveedor, 'Proveedor faltante'); assert.equal(missing.motivo, 'Indicio autorizado')
  assert.equal(missing.contratos, 'contrato-a, contrato-b'); assert.match(String(missing.estado), /no.*confirmado/)
  assert.deepEqual(getTable(data, 'Avisos').rows.map(row => row.aviso), fixture().avisos)
  assert.ok(data.sections.every(section => section.sensitivity === 'internal'))
  assert.ok(data.tables.every(table => table.columns.every(column => column.sensitivity === 'internal')))
  // Total inventariado anual no equivale a filas del mes: no completar otros meses ni inferir totales.
  assert.match(data.sections[0].text.join(' '), /inventario: 9.*mes: 1/)
})

test('builder: null no se convierte en cero y conserva cero, negativos, fechas y moneda originales', () => {
  const data = report(); const row = getTable(data, 'Documentos').rows[0]
  assert.equal(row.base, null); assert.equal(row.iva, 0); assert.equal(row.total, -123.45); assert.equal(row.moneda, 'USD')
  assert.equal(row.fecha, '2026-12-01'); assert.equal(row.vencimiento, '2026-12-31')
  assert.equal(getTable(data, 'Líneas').rows[0].importe, null)
  for (const unknown of [null, undefined, '123', NaN, Infinity]) {
    const dto = fixture(); (dto.documentos[0].documento.resultado as any).total = unknown
    assert.equal(getTable(report({ view: dto }), 'Documentos').rows[0].total, null)
  }
})

test('builder: allowlist no filtra Graph/raw PDF ni campos adicionales y queda desligado del DTO', () => {
  const dto = fixture()
  Object.assign(dto as any, { rawPdf: 'RAW-PDF-NO-EXPORTAR', access_token: 'TOKEN-NO-EXPORTAR', datosOcultos: ['OTRO-AMBITO-NO-EXPORTAR'] })
  Object.assign(dto.documentos[0].documento as any, { graphUrl: 'GRAPH-URL-NO-EXPORTAR', rawPdf: 'PDF-NO-EXPORTAR' })
  Object.assign(dto.documentos[0].documento.resultado as any, { textoCompleto: 'TEXTO-RAW-NO-EXPORTAR' })
  Object.assign(dto.cuentasBanco![1] as any, { iban: 'IBAN-NO-EXPORTAR', secreto: 'SECRETO-NO-EXPORTAR' })
  Object.assign(dto.documentos[0].contratos[0] as any, { privado: 'CONTRATO-EXTRA-NO-EXPORTAR' })
  const data = report({ view: dto }); const serialized = JSON.stringify(data)
  assert.doesNotMatch(serialized, /NO-EXPORTAR|driveId|itemId|etag|rawPdf|access_token|graphUrl|textoCompleto/)
  assert.doesNotMatch(serialized, /Alias B|bank-b/)
  dto.documentos[0].documento.resultado.total = 999
  dto.documentos[0].contratos[0].cliente = 'CAMBIADO'
  assert.equal(JSON.stringify(data), serialized, 'El payload no conserva objetos mutables de las fuentes')
  assert.equal(JSON.stringify(JSON.parse(serialized)), serialized)
  for (const table of data.tables) for (const row of table.rows) {
    assert.deepEqual(Object.keys(row).sort(), table.columns.map(column => column.key).sort())
    assert.ok(Object.values(row).every(value => value === null || typeof value === 'string' || typeof value === 'number'))
  }
})

test('builder: sin banco y vista vacía son ámbitos explícitos; VOLA queda identificada', () => {
  const dto = fixture(); dto.cuentaSeleccionadaId = null; dto.documentos = []; dto.faltantes = []; dto.avisos = []; dto.totalDocumentos = 0
  const data = report({ view: dto, cuentaBancoId: null })
  assert.ok(data.filters.includes('Banco: Sin cuenta seleccionada')); assert.ok(data.tables.every(table => table.rows.length === 0))
  dto.empresa = 'vola'
  assert.ok(report({ view: dto, cuentaBancoId: null, empresa: 'vola' }).filters.includes('Empresa: VOLA'))
})

test('builder: acepta el modelo M11 real, conserva null y rechaza versión cliente sin ampliar grants', () => {
  const data = report()
  const input = { ...data, printedBy: 'Usuario sintético', generatedAt: '2026-12-28T07:00:00Z', audience: 'internal' as const }
  const safe = buildSafeReport(input, { canRead: true, canExport: true, canReadPayroll: false })
  assert.equal(safe.confidential, true); assert.equal(getTable(safe, 'Documentos').rows[0].base, null)
  assert.equal(safe.tables.length, data.tables.length)
  assert.throws(() => buildSafeReport({ ...input, audience: 'client' }, { canRead: true, canExport: true, canReadPayroll: false }), /no permite.*cliente/)
  assert.throws(() => buildSafeReport(input, { canRead: true, canExport: false, canReadPayroll: false }), /permisos/)
})

test('builder: máximos M11 se comprueban sin recortar textos o filas silenciosamente', () => {
  const longCell = fixture(); longCell.documentos[0].documento.resultado.proveedor = 'x'.repeat(REPORT_LIMITS.cell)
  assert.ok(buildM9Report(state({ view: longCell })))
  longCell.documentos[0].documento.resultado.proveedor += 'x'
  assert.equal(buildM9Report(state({ view: longCell })), null)
  const longBank = fixture(); longBank.cuentasBanco![0].label = 'x'.repeat(REPORT_LIMITS.metadata)
  assert.equal(buildM9Report(state({ view: longBank })), null)
  const tooMany = fixture(); tooMany.avisos = Array(REPORT_LIMITS.rowsPerTable + 1).fill('Aviso')
  assert.equal(buildM9Report(state({ view: tooMany })), null)
  const tooMuchText = fixture(); tooMuchText.avisos = Array(1001).fill('x'.repeat(REPORT_LIMITS.cell))
  assert.equal(buildM9Report(state({ view: tooMuchText })), null)
  const tooManyCells = fixture(); tooManyCells.documentos = Array(10000).fill(tooManyCells.documentos[0])
  assert.equal(buildM9Report(state({ view: tooManyCells })), null)
})

test('consumidor SSR real: registra null inicialmente para cada combinación de permisos y no hace HTTP', () => {
  for (const canWrite of [false, true]) for (const canExport of [false, true]) {
    const registrations: Array<PanelReportData | null> = []
    const ui = loadUi(React, noNetwork, value => registrations.push(value))
    const html = renderToStaticMarkup(React.createElement(ui.default, { canWrite, canExport, initialMes: '2026-12' }))
    assert.deepEqual(registrations, [null]); assert.match(html, /aria-busy="true"/)
    assert.doesNotMatch(html, /Prototipo de staging|producción.*cerrad[ao]/i)
    assert.match(html, /Mail\.Read \(o Mail\.Read\.Shared/)
    assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*disabled=""/)
    assert.match(ui.m9HttpIncident(404), /\(404\).*este entorno/)
  }
})

test('consumidor: informe completo memoizado sólo tras el lector actual y sin fetch adicional M11', async () => {
  const page = mount()
  try {
    page.render(); assert.equal(page.payload, null); await page.flush(); assert.ok(page.payload)
    assert.equal(page.calls.length, 2, 'Un scan existente y un GET existente, sin consultas M11')
    assert.equal(page.calls[0].url, API); assert.equal(page.calls[1].url, `${API}?empresa=io&mes=2026-12`)
    const prepared = page.payload
    assert.deepEqual(prepared, buildM9Report(state({ view: dtoFor(page.calls[1].url), cuentaBancoId: null })))
    page.render(); assert.equal(page.payload, prepared)
    byId(page.tree, 'm9-cuenta-proveedores').props.onChange({ target: { value: '4000000' } })
    page.render(); assert.equal(page.payload, prepared, 'Los formularios A3 no forman parte del informe')
    byId(page.tree, 'm9-confirmacion').props.onChange({ target: { checked: true } })
    page.render(); assert.equal(page.payload, prepared)
    await page.flush(); assert.equal(page.calls.length, 2)
  } finally { page.dispose() }
})

test('consumidor: canExport=false o canWrite=false mantienen registro null incluso con DTO completo', async () => {
  for (const props of [{ canWrite: false, canExport: false }, { canWrite: false, canExport: true }, { canWrite: true, canExport: false }]) {
    const page = mount(normalFetch, props)
    try {
      await page.flush(); assert.ok(page.registrations.every(value => value === null))
      assert.equal(page.calls.length, props.canWrite ? 2 : 1)
    } finally { page.dispose() }
  }
  for (const next of [{ canWrite: false, canExport: true }, { canWrite: true, canExport: false }]) {
    const page = mount()
    try {
      await page.flush(); assert.ok(page.payload)
      page.changeProps(next); assert.equal(page.payload, null, 'La revocación bloquea antes del efecto de lectura')
      await page.flush(); assert.equal(page.payload, null)
    } finally { page.dispose() }
  }
})

test('consumidor: scanning y GET loading pendientes nunca publican un payload parcial', async () => {
  const pendingScan = deferred(); const pendingGet = deferred()
  const page = mount(async (_url, options) => options.body ? pendingScan.promise : pendingGet.promise)
  try {
    await page.flush(); assert.equal(page.calls.length, 1); assert.equal(page.payload, null)
    pendingScan.release(response(scan())); await page.flush()
    assert.equal(page.calls.length, 2); assert.equal(page.payload, null)
    pendingGet.release(response(dtoFor(page.calls[1].url))); await page.flush(); assert.ok(page.payload)
    assert.ok(page.registrations.slice(0, -1).some(value => value === null))
  } finally { page.dispose() }
})

test('consumidor: error, vista incompleta y scanWarning bloquean M11 sin reintento', async () => {
  const scenarios = [
    async () => response({}, 503),
    async (url: string, options: any) => response(options.body ? scan() : { ...dtoFor(url), incompleto: true }),
    async (url: string, options: any) => response(options.body ? scan({ errores: 1 }) : dtoFor(url)),
    async (url: string, options: any) => response(options.body ? scan({ incompleto: true }) : dtoFor(url)),
  ]
  for (const fetchDouble of scenarios) {
    const page = mount(fetchDouble)
    try {
      await page.flush(); const calls = page.calls.length; await page.flush()
      assert.equal(page.calls.length, calls); assert.ok(page.registrations.every(value => value === null))
    } finally { page.dispose() }
  }
  let reads = 0
  const capped = mount(async (url, options) => response(options.body ? scan({ cursor: ++reads * 5, total: 1000 }) : dtoFor(url)))
  try {
    await capped.flush(); assert.equal(reads, 100); assert.equal(capped.calls.length, 101)
    assert.equal(capped.payload, null); assert.ok(capped.registrations.every(value => value === null))
  } finally { capped.dispose() }
})

test('consumidor: respuesta de empresa/mes/banco incompatible nunca se registra', async () => {
  for (const mismatch of [{ empresa: 'vola' }, { mes: '2026-11' }, { cuentaSeleccionadaId: 'bank-b' }]) {
    const page = mount(async (url, options) => response(options.body ? scan() : { ...dtoFor(url), ...mismatch }))
    try { await page.flush(); assert.ok(page.registrations.every(value => value === null)) }
    finally { page.dispose() }
  }
})

test('consumidor: cambiar empresa/mes/refresh invalida inmediatamente y descarta respuestas anteriores', async () => {
  for (const change of ['empresa', 'mes', 'refresh']) {
    let hold = false; const pending = deferred()
    const page = mount(async (url, options) => options.body && hold ? pending.promise : normalFetch(url, options))
    try {
      await page.flush(); assert.ok(page.payload); hold = true
      if (change === 'refresh') button(page.tree, 'Volver a leer').props.onClick()
      else byId(page.tree, `m9-${change}`).props.onChange({ target: { value: change === 'empresa' ? 'vola' : '2026-11' } })
      page.render(); assert.equal(page.payload, null); await page.flush(); assert.equal(page.payload, null)
      pending.release(response(scan())); await page.flush(); assert.ok(page.payload)
      assert.ok(page.payload.filters.includes(`Empresa: ${change === 'empresa' ? 'VOLA' : 'IO'}`))
      assert.ok(page.payload.filters.includes(`Mes: ${change === 'mes' ? '2026-11' : '2026-12'}`))
      assert.equal(page.calls.length, 4)
    } finally { page.dispose() }
  }
  const old = deferred(); let first = true
  const page = mount(async (url, options) => {
    if (!options.body && first) { first = false; return old.promise }
    return normalFetch(url, options)
  })
  try {
    await page.flush(); assert.equal(page.payload, null)
    byId(page.tree, 'm9-mes').props.onChange({ target: { value: '2026-11' } }); await page.flush()
    assert.ok(page.payload); const fresh = page.payload
    old.release(response({ ...dtoFor(`${API}?empresa=io&mes=2026-12`), avisos: ['OBSOLETO-NO-EXPORTAR'] }))
    await page.flush(); assert.equal(page.payload, fresh); assert.doesNotMatch(JSON.stringify(page.payload), /OBSOLETO-NO-EXPORTAR/)
  } finally { page.dispose() }
})

test('consumidor: stale bank pendiente, cambio rápido y respuesta antigua no filtran pagos ni avisos', async () => {
  const oldBank = deferred()
  const page = mount(async (url, options) => url.includes('cuentaId=bank-a') ? oldBank.promise : normalFetch(url, options))
  try {
    await page.flush(); assert.ok(page.payload)
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: 'bank-a' } })
    page.render(); assert.equal(page.payload, null); await page.flush(); assert.equal(page.payload, null)
    const oldSignal = page.calls.at(-1)!.options.signal
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: 'bank-b' } })
    page.render(); assert.equal(page.payload, null); assert.equal(oldSignal.aborted, true)
    await page.flush(); assert.ok(page.payload); assert.ok(page.payload.filters.includes(`Banco: ${accounts[1].label}`))
    const fresh = page.payload
    oldBank.release(response({ ...dtoFor(`${API}?empresa=io&mes=2026-12&cuentaId=bank-a`), avisos: ['BANCO-OBSOLETO-NO-EXPORTAR'] }))
    await page.flush(); assert.equal(page.payload, fresh)
    assert.doesNotMatch(JSON.stringify(page.payload), /BANCO-OBSOLETO-NO-EXPORTAR|Alias A|bank-a/)
    assert.equal(page.calls.filter(call => call.options.body).length, 1, 'El banco sólo cambia mediante GET, no relee PDF')
    assert.equal(page.calls.length, 4)
    byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value: '' } })
    page.render(); assert.equal(page.payload, null); await page.flush()
    assert.ok(page.payload); assert.ok(page.payload.filters.includes('Banco: Sin cuenta seleccionada'))
    assert.equal(getTable(page.payload, 'Pagos').rows.length, 0)
    assert.equal(page.calls.length, 5)
  } finally { page.dispose() }
})

test('consumidor: error al volver al banco original no recupera por accidente el DTO previo', async () => {
  let bankBCalls = 0
  const page = mount(async (url, options) => {
    if (url.includes('cuentaId=bank-b') && ++bankBCalls === 2) return response({}, 503)
    return normalFetch(url, options)
  })
  try {
    await page.flush()
    for (const value of ['bank-b', 'bank-a', 'bank-b']) {
      byId(page.tree, 'm9-cuenta-banco').props.onChange({ target: { value } }); page.render()
      assert.equal(page.payload, null); await page.flush()
    }
    assert.equal(page.payload, null)
    assert.equal(page.calls.length, 5)
  } finally { page.dispose() }
})
