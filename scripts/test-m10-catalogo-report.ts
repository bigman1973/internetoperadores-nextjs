import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildCatalogoPanelReport, catalogoReportExportAllowed } from '../lib/m10/catalogo-report'
import { buildSafeReport, REPORT_LIMITS } from '../lib/m11/report-model'
import type { CatalogoResult, CatalogoTarifa } from '../lib/m10/catalogo'

const item: CatalogoTarifa = { id: 10, nombre: 'Servicio sintético', nombreComercial: null, categoria: 'INTERNET', tipoCliente: 'TODOS', activa: true, ispGestionId: 'SINTETICO', venta: 40, coste: null, margen: null, margenPct: null, periodicidad: 1, precioPeriodo: 40, fechaInicio: null, fechaFin: null, updatedAt: '2026-12-25T00:00:00Z', clientes: 2, contratos: 3, ambiguos: 0, proveedores: [], contratosNativos: null, precio2027: null, propuestaMin: null, propuestaMax: null, propuestas: 0 }
const data: CatalogoResult = { items: [item], total: 334, page: 2, pageSize: 25, pages: 14, resumen: { total: 334, activas: 239, sinCoste: 207 }, categorias: ['INTERNET'], escenario: null, mes: '2026-12' }
const filters = { q: 'Servicio', categoria: 'INTERNET', estado: 'activas', coste: 'sin', mes: '2026-12' }
const permissions = { canRead: true, canExport: true, canReadPayroll: false }
function input(value = data) { return { ...buildCatalogoPanelReport(value, filters), printedBy: 'Usuario sintético', generatedAt: '2026-12-25T00:00:00Z', audience: 'internal' as const } }

test('SINTÉTICO · M11 registra solo filas de la página, filtros y alcance explícito', () => {
  const report = input()
  assert.equal(report.kind, 'generic')
  assert.equal(report.tables[0].rows.length, 1)
  assert.equal(report.tables[0].rows[0].id, 10)
  assert.match(report.title, /página 2 de 14/)
  assert.match(report.sections[0].text[0], /solo 1 productos.*334 resultados/)
  assert.ok(report.filters.includes('Categoría: INTERNET'))
  assert.equal(data.items.length, 1)
})
test('SINTÉTICO · coste, margen, propuesta y fuente nativa desconocidos siguen null', () => {
  const row = input().tables[0].rows[0]
  for (const key of ['coste', 'margen', 'margenPct', 'proveedores', 'precio2027', 'cobertura']) assert.equal(row[key], null)
  assert.equal(row.venta, 40)
  assert.match(input().sections[0].text[2], /No hay resultado aprobado/)
})
test('SINTÉTICO · propuesta parcial no se presenta como precio único aprobado', () => {
  const row = input({ ...data, items: [{ ...item, propuestaMin: 42, propuestaMax: 45, contratosNativos: 3, propuestas: 1 }] }).tables[0].rows[0]
  assert.equal(row.precio2027, '42 – 45 · parcial o variable')
  assert.equal(row.cobertura, '1/3')
})
test('SINTÉTICO · metadatos fiscales, credenciales y payload no son columnas exportables', () => {
  const raw = { ...item, nif: 'PRIVADO', password: 'PRIVADO', payload: { secret: 'PRIVADO' } }
  assert.doesNotMatch(JSON.stringify(input({ ...data, items: [raw] })), /PRIVADO|password|payload/)
  assert.ok(input().tables[0].columns.every(column => column.sensitivity === 'internal'))
})
test('SINTÉTICO · el modelo M11 mantiene confidencialidad, denegación de cliente y V/X', () => {
  assert.equal(buildSafeReport(input(), permissions).confidential, true)
  assert.throws(() => buildSafeReport({ ...input(), audience: 'client' }, permissions), /versión para cliente/)
  assert.throws(() => buildSafeReport(input(), { ...permissions, canRead: false }), /lectura y exportación/)
  assert.throws(() => buildSafeReport(input(), { ...permissions, canExport: false }), /lectura y exportación/)
})
test('SINTÉTICO · M11 rechaza excesos sin recortar silenciosamente las filas', () => {
  const tooMany = { ...input(), tables: [{ ...input().tables[0], rows: Array.from({ length: REPORT_LIMITS.rowsPerTable + 1 }, () => input().tables[0].rows[0]) }] }
  assert.throws(() => buildSafeReport(tooMany, permissions), /no se han recortado datos/)
})
test('CONTRATO · UI memoizada, null durante carga/error y firma exacta contra filtros obsoletos', () => {
  const source = readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8')
  assert.match(source, /useMemo\(\(\) => canExport && !loading && !error && data && loadedKey === requestKey/)
  assert.match(source, /usePanelReport\(report\)/)
  assert.match(source, /setLoadedKey\(requestKey\)/)
  assert.match(source, /TableExportActions table=\{report.tables\[0\]\}/)
  assert.match(source, /onClick=\{focusPanelReportActions\}/)
  assert.match(source, /\/api\/admin\/tarifas\/catalogo\/excel/)
  assert.doesNotMatch(source, /allowClientVersion:\s*true/)
})

test('SINTÉTICO · X del padre no abre exportación M11 sin V/X propios del catálogo', () => {
  const queries: string[] = []
  const parentOnly = (code: string, capability: string) => { queries.push(`${code}:${capability}`); return code === 'admin.tarifas' || (code === 'admin.tarifas.catalogo' && capability === 'lectura') }
  assert.equal(catalogoReportExportAllowed(parentOnly), false)
  assert.deepEqual(queries, ['admin.tarifas.catalogo:lectura', 'admin.tarifas.catalogo:exportar'])
  assert.equal(catalogoReportExportAllowed((code, capability) => code === 'admin.tarifas.catalogo' && capability === 'exportar'), false)
  assert.equal(catalogoReportExportAllowed(() => false), false)
  assert.equal(catalogoReportExportAllowed(code => code === 'admin.tarifas.catalogo'), true)
  const source = readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8')
  assert.match(source, /catalogoReportExportAllowed\(role.hasAreaAccess\)/)
  assert.match(source, /if \(!canExport\).*No tienes permiso de exportación del catálogo/)
  assert.match(source, /disabled=\{!canExport \|\| exporting/)
})
