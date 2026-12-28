import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { area4RegisteredSurface } from '../lib/area4/section-registry'
import { buildSafeReport, REPORT_LIMITS, type ReportDocument, type ReportInput } from '../lib/m11/report-model'

// Real component/source + synthetic hooks, as in adminSidebarSsr.synthetic.test.tsx.
// No browser, network, DB, environment writes or undeclared packages are required.
const panelSource = readFileSync(new URL('../components/admin/m11/PanelReports.tsx', import.meta.url), 'utf8')
const domSource = readFileSync(new URL('../lib/m11/dom-report.ts', import.meta.url), 'utf8')
const layoutSource = readFileSync(new URL('../app/admin/layout.tsx', import.meta.url), 'utf8')
const cssSource = readFileSync(new URL('../components/admin/m11/panel-reports.css', import.meta.url), 'utf8')
const compiled = ts.transpileModule(panelSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText
const realPath = '/admin/clientes/ggcc/draxton/informes'
const payload = (extra: Partial<ReportInput> = {}): ReportInput => ({
  title: 'Datos autorizados', kind: 'generic', filters: ['Mes: 2026-12'], printedBy: 'Usuario sintético', generatedAt: '2026-12-25T00:00:00.000Z',
  audience: 'internal', allowClientVersion: false, sections: [{ title: 'Resumen', text: ['VISIBLE_AUTHORIZED'], sensitivity: 'public' }],
  tables: [{ title: 'Tabla pública', columns: [{ key: 'name', label: 'Cliente', sensitivity: 'public' }], rows: [{ name: 'ACME' }] }], ...extra,
})
type HooksEntry = { deps?: readonly unknown[]; cleanup?: () => void }
function harness(options: { canRead?: boolean; canExport?: boolean; payrollAllowed?: boolean; isViewingAs?: boolean; isViewingAsUser?: boolean; registered?: boolean } = {}) {
  let pathname = realPath
  let canRead = options.canRead ?? true
  let canExport = options.canExport ?? true
  let registered = options.registered ?? true
  let dirty = false
  let stateCursor = 0, refCursor = 0, effectCursor = 0
  const states: unknown[] = [], refs: { current: any }[] = [], effects: HooksEntry[] = []
  let pending: (() => void)[] = []
  let element: React.ReactNode
  let context: any
  let printed = 0
  const downloadedPdf: ReportDocument[] = [], downloadedExcel: ReportDocument[] = []
  const checkedAreas: [string, string][] = []
  const captures: string[] = []
  const projected: { input: ReportInput; permissions: any }[] = []
  const listeners = new Map<string, Set<() => void>>()
  const sameDeps = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => Boolean(a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index])))
  class MockTable { caption = null; isConnected = true; parentElement = null; getAttribute() { return null } }
  const root = { querySelectorAll: () => [] }
  const window = { location: { href: `https://panel.example.test${pathname}` }, document: { body: {}, querySelectorAll: () => [] },
    print: () => { printed++ }, requestAnimationFrame: () => 1, cancelAnimationFrame: () => undefined,
    addEventListener: (name: string, fn: () => void) => { const set = listeners.get(name) ?? new Set(); set.add(fn); listeners.set(name, set) },
    removeEventListener: (name: string, fn: () => void) => listeners.get(name)?.delete(fn),
  }
  const role = { hasSurfaceAccess: () => canRead,
    hasAreaAccess: (area: string, action: string) => { checkedAreas.push([area, action]); return canExport },
    isViewingAs: options.isViewingAs ?? false, isViewingAsUser: options.isViewingAsUser ?? false,
    viewingUser: options.isViewingAsUser ? { nombre: 'Usuario efectivo', id: 42 } : null,
  }
  const mockedReact = { ...React,
    useState: (initial: unknown) => {
      const index = stateCursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial
      return [states[index], (update: unknown) => { const next = typeof update === 'function' ? (update as (previous: unknown) => unknown)(states[index]) : update; if (!Object.is(next, states[index])) { states[index] = next; dirty = true } }]
    },
    useRef: (initial: unknown) => { const index = refCursor++; return refs[index] ??= { current: index === 0 ? root : initial } },
    useMemo: (fn: () => unknown) => fn(), useCallback: (fn: unknown) => fn,
    useContext: () => context, useId: () => 'm11-synthetic',
    useEffect: (fn: () => (() => void) | void, deps?: readonly unknown[]) => {
      const index = effectCursor++
      if (!sameDeps(effects[index]?.deps, deps)) pending.push(() => { effects[index]?.cleanup?.(); const cleanup = fn(); effects[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined } })
    },
  }
  const exports: Record<string, any> = {}
  runInNewContext(compiled, { exports, React, Error, URL, HTMLTableElement: MockTable,
    MutationObserver: class { observe() {} disconnect() {} }, window,
    require: (id: string) => {
      if (id === 'react') return mockedReact
      if (id === 'react-dom') return { createPortal: (node: React.ReactNode) => node, flushSync: (fn: () => unknown) => fn() }
      if (id === 'next/navigation') return { usePathname: () => pathname }
      if (id === '@/components/admin/RoleContext') return { useRole: () => role }
      if (id === '@/lib/area4/section-registry') return { area4RegisteredSurface: (path: string, kind: 'page') => registered ? area4RegisteredSurface(path, kind) : null }
      if (id === '@/lib/m11/report-model') return { buildSafeReport: (input: ReportInput, permissions: unknown) => { projected.push({ input, permissions }); return buildSafeReport(input, permissions as any) } }
      if (id === '@/lib/m11/dom-report') return { reportElementVisible: () => true, capturePanelReport: (_root: unknown, args: any) => { captures.push(args.path); return payload({ title: `Vista DOM ${args.path}`, printedBy: args.printedBy }) } }
      if (id === '@/lib/m11/report-pdf') return { downloadReportPdf: async (document: ReportDocument) => { downloadedPdf.push(document) } }
      if (id === '@/lib/m11/report-excel') return { downloadReportExcel: async (document: ReportDocument) => { downloadedExcel.push(document) } }
      if (id === './panel-reports.css') return {}
      throw new Error(`Dependencia M11 inesperada: ${id}`)
    },
  })
  function render(flushEffects = true) {
    for (let attempt = 0; attempt < 8; attempt++) {
      stateCursor = 0; refCursor = 0; effectCursor = 0; dirty = false; pending = []
      element = exports.default({ children: React.createElement('p', null, 'ORIGINAL_SHELL_PRIVATE'), printedBy: 'Propietario real', payrollAllowed: options.payrollAllowed ?? false })
      context = (element as React.ReactElement<any>).props.value
      const html = renderToStaticMarkup(element)
      if (flushEffects) pending.forEach(fn => fn())
      if (!dirty) return html
    }
    throw new Error('Los hooks M11 no estabilizaron en ocho renders')
  }
  function visit(node: React.ReactNode, fn: (node: React.ReactElement<any>) => void) {
    React.Children.forEach(node, child => { if (!React.isValidElement<any>(child)) return; fn(child); visit((child as React.ReactElement<any>).props.children, fn) })
  }
  return {
    render, context: () => context, captures, projected, downloadedPdf, downloadedExcel, checkedAreas, prints: () => printed,
    route: (path: string) => { pathname = path; window.location.href = `https://panel.example.test${path}` },
    permissions: (read: boolean, exp: boolean) => { canRead = read; canExport = exp },
    registered: (next: boolean) => { registered = next },
    register: (data: ReportInput | null, id = 'current') => context.register({ id, path: pathname, data }),
    export: (format: 'print' | 'pdf' | 'excel', table?: unknown) => context.exportReport(format, table),
    beforePrint: () => listeners.get('beforeprint')?.forEach(fn => fn()),
    selectAudience: (value: 'internal' | 'client') => { let found = false; visit(element, node => { if (node.type === 'select' && node.props['aria-label'] === 'Versión del informe') { found = true; node.props.onChange({ target: { value } }) } }); assert.ok(found, 'selector de versión real') },
    table: () => new MockTable(),
    unmount: () => effects.forEach(effect => effect.cleanup?.()),
    listenerCount: (name: string) => listeners.get(name)?.size ?? 0,
  }
}

test('M11 shell: montaje selectivo dentro de ProtectedRoute conserva el inicio Main, Draxton y móvil sin conceder rutas', () => {
  assert.match(layoutSource, /import\s+PanelReports\s+from\s+['"]@\/components\/admin\/m11\/PanelReports['"]/)
  assert.match(layoutSource, /process\.env\.VERCEL_ENV\s*===\s*['"]preview['"]/)
  assert.match(layoutSource, /process\.env\.VERCEL_ENV\s*===\s*['"]production['"]/)
  assert.match(layoutSource, /<ProtectedRoute\b[\s\S]*<PanelReports\b[\s\S]*<\/PanelReports>[\s\S]*<\/ProtectedRoute>/)
  assert.match(layoutSource, /<ProtectedRoute productionHomeEnabled=\{orderedEnabled\}/)
  assert.match(layoutSource, /productionHomeItems=\{productionHomeItems\} productionHomeName=\{session\.user\.name \|\| undefined\} homePath=\{homePath\}/)
  assert.match(layoutSource, /const orderedEnabled = productionPresentationEnabled\(productionPresentationOrigin\(requestHeaders\)\)/)
  assert.match(layoutSource, /<DraxtonPageScopeProvider restricted=\{draxtonRestricted\}>/)
  assert.match(layoutSource, /<AdminMobileContent>[\s\S]*<PanelReports/)
  assert.match(layoutSource, /const payrollAllowed = isOwner\s*\n/)
  assert.equal((layoutSource.match(/panelReportsEnabled\s*\?\s*<PanelReports\b/g) || []).length, 2)
  assert.match(layoutSource, /<PanelReports\b[^>]*payrollAllowed=\{payrollAllowed\}/)
})

test('M11 shell: Provider disponible en Production y Preview autorizado; development, entorno desconocido o ausente siguen OFF', () => {
  const expression = layoutSource.match(/const panelReportsEnabled = ([^\n]+)/)?.[1]
  assert.ok(expression)
  for (const branch of ['main', 'staging', 'rel/m11-production-selective-20261228', 'feat/m13-grupos-empresas', 'otra-tarea']) {
    for (const environment of ['preview', 'production', 'development', 'otro', undefined]) {
      const actual = runInNewContext(expression, { process: { env: { VERCEL_ENV: environment, VERCEL_GIT_COMMIT_REF: branch } } })
      assert.equal(actual, environment === 'preview' || environment === 'production', `${environment}/${branch}`)
    }
  }
})

test('M11 shell: solo DOM y DTO autorizados, sin fetch, endpoints ni DB nuevos', () => {
  for (const [name, source] of [['PanelReports', panelSource], ['dom-report', domSource]]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|\bXMLHttpRequest\b|\baxios\b|\bprisma\b|\bcreateClient\s*\(|\bsupabase\b|\bgetServerSession\b|['"]\/api\//, name)
  }
  assert.match(panelSource, /buildSafeReport\(input,\s*permissions\)/)
  assert.match(panelSource, /hasSurfaceAccess\(path\)/)
  assert.match(panelSource, /hasAreaAccess\(match\.section\.areaCode,\s*['"]exportar['"]\)/)
  assert.doesNotMatch(panelSource, /\bisSuperAdmin\b|\buserRoles\b|\bSUPER_ADMIN\b|\bOWNER\b/, 'M11 no reconstruye grants a partir de roles')
  assert.match(panelSource, /registration\?\.path\s*===\s*path/)
  assert.match(panelSource, /setAudience\(['"]internal['"]\)[\s\S]*setPrintDocument\(null\)[\s\S]*\[path\]/)
})

test('M11 shell: CSS imprime solo el documento seguro y conserva encabezados/filas', () => {
  assert.match(cssSource, /\[data-m11-print-document\]\s*\{\s*display:\s*none/)
  assert.match(cssSource, /@media\s+print/)
  assert.match(cssSource, /body:has\(>\s*\[data-m11-print-document\]\)\s*>\s*\*:not\(\[data-m11-print-document\]\)\s*\{\s*display:\s*none\s*!important/)
  assert.match(cssSource, /body\s*>\s*\[data-m11-print-document\][^{]*\{[^}]*display:\s*block\s*!important/)
  assert.match(cssSource, /thead\s*\{\s*display:\s*table-header-group/)
  assert.match(cssSource, /tr\s*\{\s*break-inside:\s*avoid/)
})

for (const denial of [{ name: 'sin lectura', canRead: false, canExport: true }, { name: 'sin exportación', canRead: true, canExport: false }, { name: 'sin ambas', canRead: false, canExport: false }, { name: 'superficie no registrada', canRead: true, canExport: true, registered: false }]) {
  test(`M11 SSR: ${denial.name} no concede print/PDF/Excel aunque se invoque el callback`, async () => {
    const ui = harness(denial)
    const html = ui.render()
    assert.equal(ui.context().allowed, false)
    assert.equal((html.match(/<button[^>]*disabled=""/g) ?? []).length, 3)
    for (const format of ['print', 'pdf', 'excel'] as const) { await ui.export(format); ui.render() }
    assert.equal(ui.prints(), 0)
    assert.equal(ui.downloadedPdf.length + ui.downloadedExcel.length, 0)
    ui.beforePrint()
    assert.match(ui.render(), /No se puede imprimir este informe/)
    ui.unmount()
  })
}

test('M11 SSR: exportación permitida exige la superficie real y exportar en su área', async () => {
  const ui = harness()
  assert.ok(area4RegisteredSurface(realPath, 'page'), 'fixture usa una superficie registrada real')
  ui.render()
  ui.register(payload()); ui.render()
  await ui.export('pdf'); ui.render()
  await ui.export('excel'); ui.render()
  await ui.export('print'); ui.render()
  assert.equal(ui.downloadedPdf.length, 1)
  assert.equal(ui.downloadedExcel.length, 1)
  assert.equal(ui.prints(), 1)
  const { generatedAt: pdfGeneratedAt, ...pdfData } = ui.downloadedPdf[0]
  const { generatedAt: excelGeneratedAt, ...excelData } = ui.downloadedExcel[0]
  assert.ok(Number.isFinite(Date.parse(pdfGeneratedAt)) && Number.isFinite(Date.parse(excelGeneratedAt)))
  assert.deepEqual(pdfData, excelData, 'salvo generatedAt, misma proyección DTO')
  assert.ok(ui.checkedAreas.every(([, action]) => action === 'exportar'))
  assert.ok(ui.projected.every(({ permissions }) => permissions.canRead && permissions.canExport))
  assert.equal(ui.captures.length, 0, 'DTO registrado no cae en extracción DOM')
  ui.unmount()
})

test('M11 SSR: registro null indica carga, bloquea todas las exportaciones y Ctrl+P', async () => {
  const ui = harness(); ui.render(); ui.register(null)
  assert.match(ui.render(), /Cargando los datos del informe/)
  assert.equal(ui.context().allowed, false)
  for (const format of ['print', 'pdf', 'excel'] as const) { await ui.export(format); ui.render() }
  ui.beforePrint()
  const html = ui.render()
  assert.match(html, /No se puede imprimir este informe/)
  assert.match(html, /Espera a que termine la carga/)
  assert.equal(ui.prints(), 0)
  assert.equal(ui.downloadedPdf.length + ui.downloadedExcel.length, 0)
  assert.equal(ui.context().busy, false)
  ui.unmount()
})

test('M11 SSR: cambio de ruta descarta DTO, audiencia y copia de impresión anteriores', async () => {
  const ui = harness(); ui.render(); ui.register(payload({ title: 'OLD_ROUTE_PRIVATE', allowClientVersion: true })); ui.render()
  await ui.export('print'); assert.match(ui.render(), /OLD_ROUTE_PRIVATE/)
  ui.selectAudience('client'); ui.render()
  ui.route('/admin/clientes'); const changed = ui.render()
  assert.doesNotMatch(changed, /OLD_ROUTE_PRIVATE|Versión del informe/)
  await ui.export('pdf'); ui.render()
  assert.equal(ui.downloadedPdf.at(-1)?.title, 'Vista DOM /admin/clientes')
  assert.equal(ui.downloadedPdf.at(-1)?.audience, 'internal')
  ui.unmount()
})

test('M11 SSR: limpiar un registro antiguo no elimina el registro actual', async () => {
  const ui = harness(); ui.render()
  const cleanupOld = ui.register(payload({ title: 'OLD_REGISTRATION' }), 'old'); ui.render()
  ui.register(payload({ title: 'CURRENT_REGISTRATION' }), 'current'); ui.render()
  cleanupOld(); ui.render()
  await ui.export('pdf'); ui.render()
  assert.equal(ui.downloadedPdf[0].title, 'CURRENT_REGISTRATION')
  ui.unmount()
})

test('M11 SSR: Ctrl+P revalida permisos; error elimina documento anterior y muestra fallback', async () => {
  const ui = harness(); ui.render(); ui.register(payload({ title: 'PREVIOUS_PRINT_PRIVATE' })); ui.render()
  await ui.export('print'); assert.match(ui.render(), /PREVIOUS_PRINT_PRIVATE/)
  ui.permissions(true, false); ui.render(); ui.beforePrint()
  const html = ui.render()
  assert.doesNotMatch(html, /PREVIOUS_PRINT_PRIVATE/)
  assert.match(html, /data-m11-print-document[^>]*role="alert"/)
  assert.match(html, /No se puede imprimir este informe/)
  assert.equal(ui.prints(), 1, 'beforeprint no llama recursivamente a print')
  assert.equal(ui.listenerCount('beforeprint'), 1)
  ui.unmount()
  assert.equal(ui.listenerCount('beforeprint'), 0, 'cleanup evita listeners de pantallas desmontadas')
})

for (const acting of [{ name: 'técnico', payrollAllowed: false }, { name: 'previsualización de rol', payrollAllowed: true, isViewingAs: true }, { name: 'actuación como persona', payrollAllowed: true, isViewingAsUser: true }]) {
  test(`M11 SSR: ${acting.name} no hereda salarios del propietario`, async () => {
    const ui = harness(acting); ui.render(); ui.register(payload({ tables: [{ title: 'Clientes', columns: [{ key: 'name', label: 'Cliente', sensitivity: 'public' }, { key: 'salary', label: 'Sueldo', sensitivity: 'payroll' }], rows: [{ name: 'ACME', salary: 'PAYROLL_PRIVATE_7777' }] }] })); ui.render()
    await ui.export('excel'); ui.render()
    assert.equal(ui.downloadedExcel.length, 1)
    assert.doesNotMatch(JSON.stringify(ui.downloadedExcel[0]), /PAYROLL_PRIVATE_7777|Sueldo/)
    assert.equal(ui.projected[0].permissions.canReadPayroll, false)
    if (acting.isViewingAsUser) assert.equal(ui.downloadedExcel[0].printedBy, 'Usuario efectivo')
    ui.unmount()
  })
}

test('M11 SSR: versión para cliente requiere DTO público; tabla DOM no se disfraza de cliente', async () => {
  const ui = harness(); ui.render(); ui.register(payload({ allowClientVersion: true })); ui.render(); ui.selectAudience('client'); ui.render()
  await ui.export('pdf'); ui.render()
  assert.equal(ui.downloadedPdf[0].audience, 'client')
  assert.equal(ui.downloadedPdf[0].confidential, false)
  await ui.export('pdf', ui.table())
  assert.match(ui.render(), /Para cliente, usa el informe completo/)
  assert.equal(ui.downloadedPdf.length, 1)
  assert.equal(ui.context().busy, false)
  ui.unmount()
})

test('M11 SSR: límites de exportación abortan sin descargar ni imprimir datos recortados', async () => {
  const ui = harness(); ui.render()
  ui.register(payload({ tables: [{ title: 'Demasiadas filas', columns: [{ key: 'name', label: 'Cliente', sensitivity: 'public' }], rows: Array.from({ length: REPORT_LIMITS.rowsPerTable + 1 }, (_, index) => ({ name: `Fila ${index}` })) }] })); ui.render()
  for (const format of ['print', 'pdf', 'excel'] as const) {
    await ui.export(format)
    const html = ui.render()
    assert.match(html, /límite|Reduce el alcance/)
    assert.equal(ui.context().busy, false)
  }
  ui.beforePrint(); assert.match(ui.render(), /No se puede imprimir este informe/)
  assert.equal(ui.downloadedPdf.length + ui.downloadedExcel.length + ui.prints(), 0)
  ui.unmount()
})
