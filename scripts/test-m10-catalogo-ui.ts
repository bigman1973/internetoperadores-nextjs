/** PRUEBAS SINTÉTICAS de presentación: no acreditan identidades ni positivos reales. */
import { test as syntheticTest } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as core from '../lib/m10/catalogo'
import * as catalogoReport from '../lib/m10/catalogo-report'

// Client-provider CSS/navigation are not Node SSR artifacts. These UI-only mocks
// make no exports or ACL decisions; real projection/permission tests run separately.
const reportsUi = { usePanelReport: () => {}, TableExportActions: () => null, focusPanelReportActions: () => {} }
const roleUi = { useRole: () => ({ hasAreaAccess: () => false }) }
const initialModule = { exports: {} as any }
vm.runInNewContext(ts.transpileModule(readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText, { module: initialModule, exports: initialModule.exports, require: (name: string) => {
  if (name === 'react') return React
  if (name === '@/lib/m10/catalogo') return core
  if (name === '@/lib/m10/catalogo-report') return catalogoReport
  if (name === '@/components/admin/m11/PanelReports') return reportsUi
  if (name === '@/components/admin/RoleContext') return roleUi
  if (name === 'react/jsx-runtime' || name === '@heroicons/react/24/outline') return require(name)
  throw new Error(`Import inesperado: ${name}`)
}, Date, URLSearchParams, AbortController })
const CatalogoPanel = initialModule.exports.default

const test = (name: string, fn: () => void | Promise<void>) => syntheticTest(`SINTÉTICAS · ${name}`, fn)

test('catálogo renderiza carga inicial accesible, filtros y exportación sin contadores ficticios', () => {
  const html = renderToStaticMarkup(createElement(CatalogoPanel))
  for (const text of ['STAGING', 'ISP manda', 'solo lectura', 'Productos en catálogo', 'Sin coste documentado', 'Buscar producto o ID ISP', 'Todas las categorías', 'Mes facturado', 'Exportar Excel', 'Consultando catálogo', 'No se calculan']) {
    assert(html.includes(text), text)
  }
  assert(html.includes('aria-busy="true"'))
  assert(html.includes('role="status"'))
  assert(html.includes('type="month"'))
  assert(!/\b334\b|\b239\b/.test(html))
  assert(!html.includes('Eliminar tarifa'))
  assert(!html.includes('Editar tarifa'))
})

/** Load the actual UI with deterministic initial hook state. No fetch/effects/browser/DB. */
function loadedCatalog(proposal: Partial<core.CatalogoTarifa> = {}) {
  const item: core.CatalogoTarifa = {
    id: 1, nombre: 'Producto sintético', nombreComercial: null, categoria: 'Sintética', tipoCliente: 'EMPRESA', activa: true,
    ispGestionId: null, venta: 30, coste: null, margen: null, margenPct: null, periodicidad: 1, precioPeriodo: 30,
    fechaInicio: null, fechaFin: null, updatedAt: '2026-12-01', clientes: 7, contratos: 99, ambiguos: 0,
    contratosNativos: 3, proveedores: ['Proveedor nativo sintético'], precio2027: null, propuestaMin: 33, propuestaMax: 33, propuestas: 2,
    ...proposal,
  }
  const data: core.CatalogoResult = { items: [item], total: 1, page: 1, pageSize: 25, pages: 1,
    resumen: { total: 1, activas: 1, sinCoste: 1 }, categorias: [], mes: '2026-12',
    escenario: { id: 'SYN-S', nombre: 'Propuesta sintética', fechaEfecto: '2027-01-01', estado: 'APROBADO' } }
  let hook = 0
  const react = { ...React, useEffect: () => {}, useState: (initial: unknown) => {
    hook++
    return [hook === 3 ? data : hook === 4 ? false : initial, () => {}]
  } }
  const mod = { exports: {} as any }
  const output = ts.transpileModule(readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(output, { module: mod, exports: mod.exports, require: (name: string) => {
    if (name === 'react') return react
    if (name === '@/lib/m10/catalogo') return core
    if (name === '@/lib/m10/catalogo-report') return catalogoReport
    if (name === '@/components/admin/m11/PanelReports') return reportsUi
    if (name === '@/components/admin/RoleContext') return roleUi
    if (name === 'react/jsx-runtime' || name === '@heroicons/react/24/outline') return require(name)
    throw new Error(`Import inesperado: ${name}`)
  }, Date, URLSearchParams, AbortController })
  return renderToStaticMarkup(createElement(mod.exports.default))
}
test('catálogo cargado presenta cobertura 2/3 nativa, no 2/99 local, y explica ambas procedencias', () => {
  const html = loadedCatalog()
  for (const text of ['2/3 contratos nativos', '99 contratos locales exactos', 'Clientes activos locales', '3 contratos nativos exactos', 'Proveedor nativo sintético', 'universo local separado', 'Variable o parcial']) assert(html.includes(text), text)
  assert(!html.includes('2/99'))
})
test('propuesta nativa completa identifica denominador nativo y no convierte ausencia de fuente en cero', () => {
  const full = loadedCatalog({ propuestas: 3, precio2027: 33 })
  assert(full.includes('3/3 contratos nativos · propuesta'))
  assert(!full.includes('Variable o parcial'))
  const absent = loadedCatalog({ contratosNativos: null, precio2027: null, propuestaMin: null, propuestaMax: null, propuestas: 0 })
  assert(absent.includes('Fuente nativa no disponible'))
  assert(absent.includes('Sin propuesta documentada'))
})

/** Render the real Detail function with synthetic hook state; no source edit, effects, DB or network. */
function loadedBilling(comparison: core.CatalogoComparison, identidadCliente: boolean) {
  const item: core.CatalogoTarifa = {
    id: 1, nombre: 'Producto SINTÉTICO funcional', nombreComercial: null, categoria: 'Sintética', tipoCliente: 'EMPRESA', activa: true,
    ispGestionId: null, venta: 30, coste: null, margen: null, margenPct: null, periodicidad: 1, precioPeriodo: 30,
    fechaInicio: '2026-01-01', fechaFin: null, updatedAt: '2026-01-01', clientes: 0, contratos: 0, ambiguos: 0,
    contratosNativos: 1, proveedores: [], precio2027: null, propuestaMin: null, propuestaMax: null, propuestas: 0,
  }
  const data: core.CatalogoDetail = { tarifa: item, tipo: 'facturacion', page: 1, pages: 1, total: 1, clientes: [], historial: [],
    facturacion: [{ id: 'SYN-UI-L', contrato: 'SYN-UI-C-000041', fecha: '2026-12-05', mes: '2026-12',
      concepto: 'Línea SINTÉTICA funcional, NO evidencia real', base: 60, cantidad: 2, desde: '2026-12-01', hasta: '2026-12-31',
      factura: 'SYN-UI-F/1', identidadCliente, ...comparison }] }
  let hook = 0
  const react = { ...React, useEffect: () => {}, useState: (initial: unknown) => {
    hook++
    return [hook === 1 ? 'facturacion' : hook === 4 ? data : hook === 6 ? false : initial, () => {}]
  } }
  const mod = { exports: {} as any }
  const source = readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8') + '\nexport { Detail as SyntheticDetail }\n'
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  vm.runInNewContext(output, { module: mod, exports: mod.exports, require: (name: string) => {
    if (name === 'react') return react
    if (name === '@/lib/m10/catalogo') return core
    if (name === '@/lib/m10/catalogo-report') return catalogoReport
    if (name === '@/components/admin/m11/PanelReports') return reportsUi
    if (name === '@/components/admin/RoleContext') return roleUi
    if (name === 'react/jsx-runtime' || name === '@heroicons/react/24/outline') return require(name)
    throw new Error(`Import inesperado: ${name}`)
  }, Date, URLSearchParams, AbortController })
  return renderToStaticMarkup(createElement(mod.exports.SyntheticDetail, { item, mes: '2026-12', close: () => {} }))
}
const uiSyntheticIdentity: core.CatalogoIdentityInput = {
  facturaId: 900001, facturaIspId: 900001, serieFactura: 'SYN-PRIVATE-SERIE', numeroDocumento: 'SYN-PRIVATE-NUMBER',
  clientCodeOrigin: 'ISP CSV por código de contrato', clientCode: 'SYN-PRIVATE-CODE', codigoCliente: 'SYN-PRIVATE-CODE',
  codigoClienteFactura: 'SYN-PRIVATE-CODE', cif: 'B12345674', nifCifFactura: 'B12345674',
}
const uiSyntheticComparison: core.CatalogoComparisonInput = {
  base: '60', cantidad: '2', periodMonths: '1', desde: '2026-12-01', hasta: '2026-12-31',
  tarifa: { venta: 30, precioPeriodo: 30, periodicidad: 1, fechaInicio: '2026-01-01', fechaFin: null, updatedAt: '2026-01-01' },
  contratoInicio: '2026-01-01', contratoBaja: null, facturaIsp: true, identidadExacta: true, tarifaLineaExacta: true, prorrateado: false, descuento: null,
}
for (const [base, expected, label, color] of [
  ['60', 'COINCIDE', 'Coincide', 'bg-emerald-50'], ['62', 'DIFERENCIA', 'Diferencia', 'bg-red-50'],
] as const) test(`detalle funcional ${expected} se presenta solo con conjunción SINTÉTICA completa`, () => {
  const identity = core.catalogoIdentity(uiSyntheticIdentity)
  const comparison = core.compareCatalogoLine({ ...uiSyntheticComparison, base, facturaIsp: identity.facturaIsp, identidadExacta: identity.identidadExacta })
  assert.equal(comparison.estado, expected)
  const html = loadedBilling(comparison, identity.identidadExacta)
  assert(html.includes(label)); assert(html.includes(color)); assert(html.includes('SYN-UI-C-000041'))
  assert(html.includes('SINTÉTICA funcional, NO evidencia real')); assert(html.includes('mismo periodo completo y precio vigente'))
  for (const secret of ['SYN-PRIVATE-CODE', 'SYN-PRIVATE-SERIE', 'SYN-PRIVATE-NUMBER', 'B12345674']) assert(!html.includes(secret))
})
for (const [label, patch, reason] of [
  ['fuente ausente', { facturaId: null, facturaIspId: null }, 'factura ISP fuente enlazada'],
  ['origen ausente', { clientCodeOrigin: null }, 'Origen del código de cliente no acreditado'],
  ['código contradictorio', { codigoCliente: 'SYN-OTHER' }, 'aliases nativos'],
  ['fiscal distinto', { nifCifFactura: 'A58818501' }, 'fiscalmente distintos'],
  ['aliases faltan', { clientCode: undefined, codigoCliente: undefined }, 'Faltan ambos aliases'],
] as [string, Partial<core.CatalogoIdentityInput>, string][]) test(`detalle conserva línea SINTÉTICA pendiente por ${label} y explica el motivo`, () => {
  const identity = core.catalogoIdentity({ ...uiSyntheticIdentity, ...patch })
  assert.equal(identity.identidadExacta, false)
  const compared = core.compareCatalogoLine({ ...uiSyntheticComparison, facturaIsp: identity.facturaIsp, identidadExacta: identity.identidadExacta })
  const html = loadedBilling({ ...compared, motivo: identity.motivo }, identity.identidadExacta)
  assert(html.includes('Por revisar')); assert(html.includes('bg-amber-50')); assert(html.includes(reason))
  assert(html.includes('SYN-UI-C-000041')); assert(html.includes('Sin dato')); assert(!html.includes('bg-red-50'))
})
for (const [label, patch, reason] of [
  ['cantidad', { cantidad: null }, 'cantidad positiva'],
  ['periodicidad', { periodMonths: null }, 'Periodicidad ausente'],
  ['fechas', { desde: null }, 'fechas de servicio completas'],
  ['prorrateo', { prorrateado: true }, 'Periodo parcial o prorrateado'],
  ['descuento', { descuento: 2 }, 'Descuento no homogéneo'],
  ['vigencia', { tarifa: { ...uiSyntheticComparison.tarifa, updatedAt: '2027-01-01' } }, 'vigencia de este precio'],
] as [string, Partial<core.CatalogoComparisonInput>, string][]) test(`detalle no muestra falso positivo SINTÉTICO si falla gate ${label} aunque haya identidad`, () => {
  const identity = core.catalogoIdentity(uiSyntheticIdentity)
  const comparison = core.compareCatalogoLine({ ...uiSyntheticComparison, ...patch, identidadExacta: identity.identidadExacta })
  assert.equal(identity.identidadExacta, true); assert.equal(comparison.estado, 'POR_REVISAR')
  const html = loadedBilling(comparison, true)
  assert(html.includes('Por revisar')); assert(html.includes(reason)); assert(html.includes('SYN-UI-C-000041'))
  assert(!html.includes('bg-emerald-50')); assert(!html.includes('bg-red-50'))
})
