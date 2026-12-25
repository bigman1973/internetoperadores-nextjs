/** PRUEBAS SINTÉTICAS funcionales: ningún fixture es evidencia de identidades reales. */
import { test as syntheticTest } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { Prisma } from '@prisma/client'
import * as XLSX from 'xlsx'
import * as core from '../lib/m10/catalogo'
import { buildCatalogoExcel } from '../lib/m10/catalogo-excel'
import { readCatalogo, readCatalogoDetail, readCatalogoExport } from '../lib/m10/catalogo-reader'
import { M10Error } from '../lib/m10/runtime'

const test = (name: string, fn: () => void | Promise<void>) => syntheticTest(`SINTÉTICAS · ${name}`, fn)
const filters = (query = '') => core.parseCatalogoFilters(new URLSearchParams(query), new Date('2026-12-01T00:00:00Z'))
const tariff: core.CatalogoTarifa = {
  id: 1, nombre: 'Producto sintético', nombreComercial: null, categoria: 'Categoría sintética', tipoCliente: 'EMPRESA', activa: true,
  ispGestionId: 'SYN-T1', venta: 30, coste: null, margen: null, margenPct: null, periodicidad: 1, precioPeriodo: 30,
  fechaInicio: '2026-01-01', fechaFin: null, updatedAt: '2026-01-01T00:00:00Z', clientes: 2, contratos: 2,
  ambiguos: 0, contratosNativos: 2, proveedores: [], precio2027: null, propuestaMin: null, propuestaMax: null, propuestas: 0,
}
const raw = { ...tariff, venta: '30', coste: null }
const result: core.CatalogoResult = { items: [tariff], total: 1, page: 1, pageSize: 25, pages: 1, resumen: { total: 1, activas: 1, sinCoste: 1 }, categorias: ['Categoría sintética'], escenario: null, mes: '2026-12' }
const line: core.CatalogoComparisonInput = {
  base: '60', cantidad: '2', periodMonths: '1', desde: '2026-12-01', hasta: '2026-12-31', tarifa: tariff,
  contratoInicio: '2026-01-01', contratoBaja: null, facturaIsp: true, identidadExacta: true, tarifaLineaExacta: true,
  prorrateado: false, descuento: null,
}

// SINTÉTICA: all evidence below is invented for functional coverage, not copied from staging.
const syntheticIdentity: core.CatalogoIdentityInput = {
  facturaId: 900001, facturaIspId: 900001, serieFactura: 'SYN-PRIVATE-SERIE', numeroDocumento: 'SYN-PRIVATE-NUMERO',
  clientCodeOrigin: 'ISP CSV por código de contrato', clientCode: 'SYN-PRIVATE-CODE-000021', codigoCliente: 'SYN-PRIVATE-CODE-000021',
  codigoClienteFactura: 'SYN-PRIVATE-CODE-000021', cif: 'B12345674', nifCifFactura: 'B12345674',
}
function syntheticBilledLine(patch: Record<string, unknown> = {}) {
  return { ...syntheticIdentity, id: 'SYN-L-COMPLETE', contrato: 'SYN-CONTRACT-000041', fecha: '2026-12-05', mes: '2026-12',
    factura: 'SYN/1', contratoInicio: '2026-01-01', contratoBaja: null, base: '60', concepto: 'Línea SINTÉTICA funcional, NO evidencia real',
    tarifaNativa: tariff.nombre, tarifaLinea: tariff.nombre, aliasLineaCoherentes: true, cantidad: '2', periodMonths: '1',
    desde: '2026-12-01', hasta: '2026-12-31', prorrateado: null, descuento: null, ...patch }
}

test('filtros estrictos, mes determinista, valores paginados y búsqueda literal', () => {
  assert.equal(filters().mes, '2026-12')
  assert.equal(filters().pageSize, 25)
  assert.equal(filters('q=%25_producto').q, '%_producto')
  assert.equal(filters('page=2&pageSize=100&coste=sin&estado=activas').page, 2)
  for (const q of ['page=0', 'page=-1', 'page=1.5', 'page=10001', 'pageSize=101', 'page=1&page=1', 'mes=2026-13', 'tarifaId=0', 'coste=falso', 'detalle=sql', 'unknown=1', `q=${'x'.repeat(101)}`]) assert.throws(() => filters(q), core.CatalogoInputError, q)
})
test('coste ausente no se convierte en cero; cero documentado y márgenes negativos válidos', () => {
  for (const value of [null, undefined, '', 'no', true]) assert.equal(core.catalogoNumber(value), null)
  assert.equal(core.catalogoNumber('0'), 0)
  assert.deepEqual(core.catalogoMargin(30, null), { euros: null, pct: null })
  assert.deepEqual(core.catalogoMargin(30, 0), { euros: 30, pct: 100 })
  assert.deepEqual(core.catalogoMargin(30, 45), { euros: -15, pct: -50 })
  assert.equal(core.catalogoMargin(0, 20).pct, null)
})
test('relación de tarifa exacta global: no normalización, fuzzy ni selección por filtros', () => {
  assert.equal(core.resolveCatalogoTarifa('Producto sintético', [tariff]).id, 1)
  for (const label of ['producto sintético', 'Producto sintético ', 'Producto', 'SYN-T1', '']) assert.equal(core.resolveCatalogoTarifa(label, [tariff]).estado, 'POR_REVISAR')
  assert.equal(core.resolveCatalogoTarifa(tariff.nombre, [tariff, { ...tariff, id: 2 }]).id, null)
  assert.equal(core.resolveCatalogoTarifa('Alias', [{ ...tariff, nombreComercial: 'Alias' }]).id, 1)
})
test('historial usa antes/después explícitos y jamás infiere de fecha o precio actual', () => {
  const base = { id: 1, fecha: '2026-12-01', accion: 'EDITAR' }
  assert.deepEqual(core.catalogoHistory({ ...base, cambios: { precioSinIva: { anterior: 0, nuevo: 30 } } }).antes, 0)
  assert.equal(core.catalogoHistory({ ...base, cambios: { antes: { precioSinIva: 25 }, despues: { precioSinIva: 30 } } }).despues, 30)
  for (const cambios of [null, {}, { activa: true }, { precioSinIva: 30 }, { precioSinIva: { nuevo: 30 } }]) assert.equal(core.catalogoHistory({ ...base, cambios }).antes, null)
})
test('compara importe neto de LÍNEA dividido por cantidad, no total de factura', () => {
  const actual = core.compareCatalogoLine(line)
  assert.equal(actual.estado, 'COINCIDE'); assert.equal(actual.precioUnitario, 30); assert.equal(actual.diferencia, 0)
  const changed = core.compareCatalogoLine({ ...line, base: '62' })
  assert.equal(changed.estado, 'DIFERENCIA'); assert.equal(changed.diferencia, 1)
  assert.equal(core.compareCatalogoLine({ ...line, base: '60.008' }).estado, 'COINCIDE')
})
for (const [label, patch] of [
  ['cantidad ausente', { cantidad: null }], ['cantidad cero', { cantidad: 0 }], ['abono', { base: -30 }],
  ['factura sin FK', { facturaIsp: false }], ['cliente ambiguo', { identidadExacta: false }], ['tarifa no acreditada', { tarifaLineaExacta: false }],
  ['periodicidad desconocida', { periodMonths: null }], ['periodicidad distinta', { periodMonths: 12 }],
  ['sin fechas', { desde: null }], ['fecha inexistente', { hasta: '2026-12-32' }], ['prorrateo', { prorrateado: true }],
  ['periodo parcial', { hasta: '2026-12-30' }], ['descuento', { descuento: 2 }], ['descuento ilegible', { descuento: 'sí' }],
  ['alta parcial', { contratoInicio: '2026-12-10' }], ['alta ausente', { contratoInicio: null }], ['baja parcial', { contratoBaja: '2026-12-20' }],
  ['precio posterior al servicio', { tarifa: { ...tariff, updatedAt: '2027-01-01' } }],
  ['tarifa fuera de vigencia', { tarifa: { ...tariff, fechaFin: '2026-12-10' } }],
] as [string, Partial<core.CatalogoComparisonInput>][]) test(`ambigüedad «${label}» = por revisar, sin diferencia calculada`, () => {
  const actual = core.compareCatalogoLine({ ...line, ...patch })
  assert.equal(actual.estado, 'POR_REVISAR'); assert.equal(actual.diferencia, null); assert.equal(actual.precioUnitario, null)
})
test('periodos anuales completos y bisiestos; no multiplicar mensual por 12 inventando precio', () => {
  const annual = { ...line, desde: '2024-01-01', hasta: '2024-12-31', periodMonths: 12, base: 600, cantidad: 2, contratoInicio: '2020-01-01', tarifa: { ...tariff, fechaInicio: '2020-01-01', updatedAt: '2020-01-01', periodicidad: 12, precioPeriodo: 300 } }
  assert.equal(core.compareCatalogoLine(annual).estado, 'COINCIDE')
  assert.equal(core.compareCatalogoLine({ ...annual, tarifa: { ...annual.tarifa, precioPeriodo: null } }).estado, 'POR_REVISAR')
  assert.equal(core.compareCatalogoLine({ ...line, desde: '2024-02-01', hasta: '2024-02-29', contratoInicio: '2020-01-01', tarifa: { ...tariff, fechaInicio: '2020-01-01', updatedAt: '2020-01-01' } }).estado, 'COINCIDE')
})

function probe(total = 1, optional = false, patch: { scenario?: boolean; proposed?: any; natives?: number; localContracts?: number; history?: any[]; clients?: any[]; lines?: any[]; tariffRow?: Record<string, unknown>; summary?: core.CatalogoResult['resumen']; categories?: string[]; totals?: number[]; duplicateIds?: boolean } = {}) {
  const calls: { sql: string; values: unknown[] }[] = []
  let countReads = 0
  const tx = { $queryRaw: async (sql: Prisma.Sql) => {
    const text = sql.text.replace(/\s+/g, ' ').trim(), values = sql.values
    calls.push({ sql: text, values })
    assert(!/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE)\b/i.test(text), 'lector solo SELECT')
    assert(text.includes('LIMIT'), 'toda consulta devuelta debe estar limitada')
    if (text.includes("to_regclass('public.rentabilidad_versiones')")) return [{ versiones: optional, lineas: optional, escenarios: optional }]
    if (text.startsWith('SELECT id, nombre, fecha_efecto')) return patch.scenario ? [{ id: 'SYN-SCENARIO', nombre: 'Propuesta sintética', fechaEfecto: '2027-01-01' }] : []
    if (text.startsWith('SELECT count(*)::int AS total FROM tarifas t')) return [{ total: patch.totals?.[countReads++] ?? total }]
    if (text.startsWith('SELECT count(*) FILTER (WHERE')) return [{ total: patch.totals?.[countReads++] ?? total,
      globalTotal: patch.summary?.total ?? total, activas: patch.summary?.activas ?? total, sinCoste: patch.summary?.sinCoste ?? total, categorias: patch.categories ?? ['Categoría sintética'] }]
    if (text.startsWith('SELECT t.id, t.nombre')) {
      const offset = Number(values.at(-1)), take = Number(values.at(-2))
      return Array.from({ length: Math.max(0, Math.min(take, total - offset)) }, (_, i) => ({ ...raw, ...patch.tariffRow, contratos: patch.localContracts ?? raw.contratos, id: patch.duplicateIds ? 1 : offset + i + 1 }))
    }
    if (text.includes('AS proveedores')) return [{ id: 1, contratosNativos: patch.natives ?? 2, proveedores: ['Proveedor sintético'], minimo: patch.proposed?.min ?? null, maximo: patch.proposed?.max ?? null, propuestas: patch.proposed?.count ?? 0 }]
    if (text.includes('SELECT count(*)::int AS n ')) return [{ n: patch.history?.length ?? patch.clients?.length ?? patch.lines?.length ?? 0 }]
    if (text.startsWith('SELECT id, created_at AS fecha')) return patch.history ?? []
    if (text.includes('SELECT cs.id, cs.isp_gestion_contrato_id')) return patch.clients ?? []
    if (text.includes('SELECT l.id, l.codigo_contrato_isp')) return patch.lines ?? []
    throw new Error('Consulta inesperada: ' + text)
  } }
  return { tx: tx as any, calls }
}
test('lector pagina con orden estable y parámetros; no interpola la búsqueda ni usa coincidencia fuzzy', async () => {
  const p = probe(105)
  const f = filters("q=Producto%27%20OR%201%3D1--&page=2&pageSize=25")
  const actual = await readCatalogo(p.tx, f)
  assert.equal(actual.total, 105); assert.equal(actual.items.length, 25); assert.equal(actual.items[0].id, 26)
  const select = p.calls.find(c => c.sql.startsWith('SELECT t.id, t.nombre'))!
  assert(select.sql.includes('ORDER BY t.nombre ASC, t.id ASC'))
  assert(select.values.includes(f.q)); assert(!select.sql.includes(f.q)); assert(!/ILIKE|similarity|levenshtein/.test(select.sql))
  assert(select.sql.includes('FROM tarifas all_t'))
  assert.equal(actual.items[0].coste, null); assert.equal(actual.items[0].margen, null)
})
test('exportación incluye todas las páginas filtradas, no solo la visible, y limita volumen', async () => {
  const p = probe(205)
  const actual = await readCatalogoExport(p.tx, filters('page=7&pageSize=25&coste=sin'))
  assert.equal(actual.items.length, 205); assert.equal(actual.items[204].id, 205)
  const pages = p.calls.filter(c => c.sql.startsWith('SELECT t.id, t.nombre'))
  assert.equal(pages.length, 3)
  assert.deepEqual(pages.map(p => p.values.at(-1)), [0, 100, 200])
  assert(pages.every(p => p.sql.includes('t.coste_operador IS NULL')))
  await assert.rejects(readCatalogoExport(probe(5001).tx, filters()), /exportación admite/)
})
test('metadata agregada mantiene filtros sólo en total y categorías/resumen GLOBAL con límite independiente', async () => {
  const p = probe(2, false, { summary: { total: 205, activas: 120, sinCoste: 15 }, categories: ['', 'Otra', 'SINTETICA'] })
  const actual = await readCatalogo(p.tx, filters('q=SINTETICA&categoria=SINTETICA&estado=activas&coste=sin'))
  assert.equal(actual.total, 2); assert.deepEqual(actual.resumen, { total: 205, activas: 120, sinCoste: 15 })
  assert.deepEqual(actual.categorias, ['', 'Otra', 'SINTETICA'])
  const metadata = p.calls.filter(c => c.sql.startsWith('SELECT count(*) FILTER (WHERE'))
  assert.equal(metadata.length, 1)
  assert(metadata[0].sql.includes('ARRAY(SELECT DISTINCT categoria FROM tarifas ORDER BY categoria LIMIT 501)'))
  assert(metadata[0].sql.endsWith('AS categorias FROM tarifas t LIMIT 1'), 'no WHERE global ni JOIN que multiplique conteos')
  assert(metadata[0].sql.includes('t.coste_operador IS NULL')); assert(metadata[0].values.includes('SINTETICA'))
})
test('metadata existe con filtro vacío o página fuera de rango, sin enriquecimiento de filas ausentes', async () => {
  for (const [total, query] of [[0, 'q=SIN_RESULTADO'], [105, 'page=9']] as const) {
    const p = probe(total, true, { summary: { total: 205, activas: 120, sinCoste: 15 }, categories: ['Otra'] })
    const actual = await readCatalogo(p.tx, filters(query))
    assert.equal(actual.total, total); assert.equal(actual.resumen.total, 205); assert.deepEqual(actual.categorias, ['Otra'])
    assert.deepEqual(actual.items, []); assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 0)
  }
})
test('categorías 501 mantienen error409 antes de filas y de límite export; 500 sigue admitido', async () => {
  const categories = Array.from({ length: 501 }, (_, i) => `SYN-${i}`)
  for (const exportAll of [false, true]) {
    const p = probe(5001, true, { categories })
    await assert.rejects(exportAll ? readCatalogoExport(p.tx, filters()) : readCatalogo(p.tx, filters()),
      (e: any) => e instanceof M10Error && e.code === 'CATALOGO_CATEGORIES_LIMIT' && e.status === 409)
    assert.equal(p.calls.filter(c => c.sql.startsWith('SELECT t.id, t.nombre')).length, 0)
  }
  assert.equal((await readCatalogo(probe(0, false, { categories: categories.slice(0, 500) }).tx, filters())).categorias.length, 500)
})
test('Excel multipágina equivale al listado completo: una metadata, conteo FRESCO por página y enrich único GLOBAL/latest', async () => {
  const f = filters('coste=sin&estado=activas'), options = { scenario: true, proposed: { min: '33', max: '33', count: 2 } }
  const p = probe(205, true, options), actual = await readCatalogoExport(p.tx, f)
  const pages: core.CatalogoResult[] = []
  for (const page of [1, 2, 3]) pages.push(await readCatalogo(probe(205, true, options).tx, { ...f, page, pageSize: 100 }))
  const expected = { ...pages[0], items: pages.flatMap(r => r.items), page: 1, pageSize: 205, pages: 1 }
  assert.deepEqual(actual, expected)
  assert.equal(p.calls.filter(c => c.sql.startsWith('SELECT count(*) FILTER (WHERE')).length, 1)
  const counts = p.calls.filter(c => c.sql.startsWith('SELECT count(*)::int AS total FROM tarifas t'))
  assert.equal(counts.length, 2); assert(counts.every(c => c.sql.includes('t.coste_operador IS NULL') && c.sql.includes('t.activa =')))
  const native = p.calls.filter(c => c.sql.includes('AS proveedores'))
  assert.equal(native.length, 1); assert.equal(native[0].values.at(-1), 205)
  assert.deepEqual(native[0].values.slice(-206, -1), actual.items.map(t => t.id))
  assert(native[0].sql.includes('alias_counts.n = 1')); assert(native[0].sql.includes('ORDER BY stable_key, version DESC'))
  const sheets = (r: core.CatalogoResult) => {
    const book = XLSX.read(buildCatalogoExcel(r, f), { type: 'buffer', cellStyles: true })
    book.Sheets['Cómo leerlo'].B2.v = 'GENERATED_UTC_VOLATILE'; delete book.Sheets['Cómo leerlo'].B2.w; delete book.Sheets['Cómo leerlo'].B2.h
    return { names: book.SheetNames, sheets: book.Sheets }
  }
  assert.deepEqual(sheets(actual), sheets(expected), 'todas las celdas y metadata Excel salvo fecha de generación')
})
test('export conserva error snapshot409 por conteo independiente cambiado, sin enrich ni total tautológico', async () => {
  const p = probe(205, true, { totals: [205, 204] })
  await assert.rejects(readCatalogoExport(p.tx, filters()), (e: any) => e.code === 'CATALOGO_SNAPSHOT_CHANGED' && e.status === 409)
  assert.equal(p.calls.filter(c => c.sql.startsWith('SELECT count(*)::int AS total FROM tarifas t')).length, 1)
  assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 0)
})
test('export conserva error integridad409 para IDs duplicados y filas incompletas, antes de enrich', async () => {
  for (const duplicates of [false, true]) {
    const p = probe(205, true, { duplicateIds: duplicates })
    if (!duplicates) {
      const query = p.tx.$queryRaw
      p.tx.$queryRaw = async (sql: Prisma.Sql) => {
        const rows = await query(sql)
        return sql.text.trim().startsWith('SELECT t.id, t.nombre') ? rows.slice(0, -1) : rows
      }
    }
    await assert.rejects(readCatalogoExport(p.tx, filters()), (e: any) => e.code === 'CATALOGO_EXPORT_INCOMPLETE' && e.status === 409)
    assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 0)
  }
})
test('metadata y enriquecimiento se vuelven a leer entre exportaciones, no hay caché de negocio ni autoridad', async () => {
  for (const total of [205, 206]) {
    const p = probe(total, true, { summary: { total: total + 10, activas: total - 1, sinCoste: 4 }, categories: [`SYN-${total}`], natives: total })
    const actual = await readCatalogoExport(p.tx, filters())
    assert.equal(actual.total, total); assert.equal(actual.resumen.total, total + 10)
    assert.deepEqual(actual.categorias, [`SYN-${total}`]); assert.equal(actual.items[0].contratosNativos, total)
    assert.equal(p.calls.filter(c => c.sql.includes('to_regclass')).length, 1)
    assert.equal(p.calls.filter(c => c.sql.startsWith('SELECT count(*) FILTER (WHERE')).length, 1)
  }
})
test('export vacío conserva metadata global, pageSize0 y una página, sin consulta enrich', async () => {
  const p = probe(0, true, { summary: { total: 205, activas: 120, sinCoste: 15 } })
  const actual = await readCatalogoExport(p.tx, filters('q=SIN_RESULTADO'))
  assert.equal(actual.total, 0); assert.deepEqual(actual.items, []); assert.equal(actual.pageSize, 0); assert.equal(actual.pages, 1)
  assert.equal(actual.resumen.total, 205); assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 0)
})
test('sin tablas opcionales no se consultan tablas inexistentes ni se inventa proveedor/propuesta', async () => {
  const p = probe()
  const actual = await readCatalogo(p.tx, filters())
  assert.equal(actual.escenario, null); assert.deepEqual(actual.items[0].proveedores, []); assert.equal(actual.items[0].precio2027, null)
  assert.equal(p.calls.filter(c => c.sql.includes('FROM rentabilidad_versiones')).length, 0)
})
test('propuesta congelada nativa sin FK local: código acreditado y tarifa exacta única global', async () => {
  const p = probe(1, true, { scenario: true, proposed: { min: '33', max: '33', count: 2 } })
  const actual = await readCatalogo(p.tx, filters())
  assert.equal(actual.escenario?.estado, 'APROBADO'); assert.equal(actual.items[0].precio2027, 33)
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.includes('FROM tarifas t JOIN aliases ON aliases.id = t.id')); assert(!sql.includes('JOIN contratos_servicio'))
  assert(sql.includes('JOIN catalogo_native AS native ON native.tarifa = aliases.alias')); assert(sql.includes('alias_counts.alias = aliases.alias AND alias_counts.n = 1'))
  assert(sql.includes("x->>'contrato' = native.stable_key")); assert(sql.includes("x->>'tarifa' = native.tarifa"))
  const partial = await readCatalogo(probe(1, true, { scenario: true, proposed: { min: '33', max: '33', count: 1 } }).tx, filters())
  assert.equal(partial.items[0].precio2027, null); assert.equal(partial.items[0].propuestaMin, 33)
})
test('detalle historia pagina datos existentes sin exponer payload bruto', async () => {
  const p = probe(1, false, { history: [{ id: 5, fecha: '2026-12-01', accion: 'EDITAR', cambios: { precioSinIva: { anterior: 25, nuevo: 30 }, secreto: 'NO_PUBLICAR' } }] })
  const actual = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=historial'))
  assert.equal(actual.historial[0].antes, 25); assert.equal(actual.historial[0].despues, 30)
  assert(!JSON.stringify(actual).includes('NO_PUBLICAR'))
})
test('detalle facturación no usa f.total ni compara factura completa contra tarifa', async () => {
  const p = probe(1, true, { lines: [{ id: 'SYN-L', contrato: 'SYN-C', fecha: '2026-12-05', mes: '2026-12', base: '60', facturaId: 1,
    facturaCliente: 'SYN-CLIENT', contratoCliente: 'SYN-CLIENT', factura: 'SYN/1', contratoInicio: '2026-01-01', contratoBaja: null,
    concepto: 'Línea sintética', tarifaLinea: tariff.nombre, cantidad: '2', periodMonths: '1', desde: '2026-12-01', hasta: '2026-12-31', prorrateado: null, descuento: null }] })
  const actual = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  assert.equal(actual.facturacion[0].estado, 'POR_REVISAR'); assert.equal(actual.facturacion[0].identidadCliente, false)
  const sql = p.calls.find(c => c.sql.includes('SELECT l.id, l.codigo_contrato_isp'))!.sql
  assert(!sql.includes('f.total')); assert(sql.includes('f.id = l.factura_isp_id')); assert(sql.includes('l.codigo_contrato_isp = native.stable_key')); assert(!sql.includes('JOIN contratos_servicio')); assert(sql.includes('l.importe_base_decimal AS base')); assert(sql.includes('l.mes_servicio ='))
})
test('Excel usa strings, neutraliza fórmulas incluso tras blancos y preserva coste vacío', () => {
  const data = { ...result, items: [{ ...tariff, nombre: ' =HYPERLINK("https://invalid")', nombreComercial: '@SUM(1)', proveedores: ['+CMD'], venta: 0 }] }
  const bytes = buildCatalogoExcel(data, filters('q=producto&coste=sin'))
  const book = XLSX.read(bytes, { type: 'buffer' }), sheet = book.Sheets['Catálogo']
  assert.equal(sheet.C2.t, 's'); assert(sheet.C2.v.startsWith("'")); assert.equal(sheet.H2.v, '0'); assert.equal(sheet.I2.v, '')
  for (const ws of Object.values(book.Sheets)) for (const [key, cell] of Object.entries(ws)) if (!key.startsWith('!')) { assert.equal((cell as any).t, 's'); assert.equal((cell as any).f, undefined) }
  assert(book.SheetNames.includes('Cómo leerlo'))
})

function loadRoute(file: string, deny?: M10Error) {
  const calls: string[] = []
  const mod = { exports: {} as any }
  const runtime = { M10Error, requireM10Access: async (area: string, cap: string) => { calls.push(`${area}:${cap}`); if (deny) throw deny },
    m10Read: async (operation: any) => { calls.push('rr-ro'); return operation('SYN-TX') },
    m10Json: (body: any, status = 200) => ({ body, status, headers: { 'cache-control': 'private, no-store' } }),
    m10Failure: (e: any) => ({ status: e instanceof M10Error ? e.status : 503, body: { error: e instanceof M10Error ? e.message : 'No disponible' } }),
  }
  const mocks: Record<string, any> = {
    '@/lib/m10/runtime': runtime, '@/lib/m10/catalogo': core,
    '@/lib/m10/catalogo-reader': { readCatalogo: async (tx: unknown) => { assert.equal(tx, 'SYN-TX'); calls.push('list'); return result }, readCatalogoDetail: async () => { calls.push('detail'); return {} }, readCatalogoExport: async () => { calls.push('export'); return result } },
    '@/lib/m10/catalogo-excel': { buildCatalogoExcel: () => { calls.push('xlsx'); return Buffer.from('synthetic') } },
    'next/server': { NextResponse: class extends Response { constructor(body: any, options: any) { super(body, options) } } },
  }
  const output = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  vm.runInNewContext(output, { module: mod, exports: mod.exports, require: (name: string) => { if (!(name in mocks)) throw new Error('Import inesperado ' + name); return mocks[name] }, URL, URLSearchParams, Request, Response, Buffer, Uint8Array, Date })
  return { route: mod.exports, calls }
}
for (const file of ['app/api/admin/tarifas/catalogo/route.ts', 'app/api/admin/tarifas/catalogo/excel/route.ts']) {
  test(`${file}: gate servidor antes de leer, sin método de escritura`, async () => {
    for (const status of [401, 403, 404]) {
      const p = loadRoute(file, new M10Error('SYN_DENIED', status, 'Acceso no permitido'))
      const actual = await p.route.GET(new Request('https://synthetic.invalid/api?mes=2026-12'))
      assert.equal(actual.status, status); assert.equal(p.calls.length, 1)
    }
    const p = loadRoute(file)
    for (const name of ['POST', 'PATCH', 'PUT', 'DELETE']) assert.equal(p.route[name], undefined)
    const actual = await p.route.GET(new Request('https://synthetic.invalid/api?mes=2026-12'))
    assert.equal(actual.status, 200)
    assert.equal(p.calls[0], file.includes('/excel/') ? 'tarifas:exportar' : 'tarifas:lectura')
    assert.equal(p.calls[1], 'rr-ro')
  })
  test(`${file}: filtro inválido no llega al lector`, async () => {
    const p = loadRoute(file)
    const actual = await p.route.GET(new Request('https://synthetic.invalid/api?page=0'))
    assert.equal(actual.status, 400); assert.equal(p.calls.length, 1)
  })
}
test('página: decisión staging pura, gate antes del componente; producción conserva legado', () => {
  const page = readFileSync('app/admin/tarifas/page.tsx', 'utf8')
  assert(page.includes('if (!isM10StageConfigured())'))
  assert(page.indexOf('await requireAuth') < page.indexOf('return <TarifasPageClient'))
  assert(page.indexOf("await requireM10Access('tarifas', 'lectura')") < page.indexOf('return <CatalogoPanel'))
  const ui = readFileSync('components/admin/m10/CatalogoPanel.tsx', 'utf8')
  for (const word of ['loading', 'ErrorBox', 'Reintentar', 'No hay productos', 'Exportar Excel', 'Precio 2027 propuesto']) assert(ui.includes(word))
  assert(!/\b334\b|\b239\b/.test(ui + page))
})

// Regression coverage for the native catalogue path. SQL shape is checked without a DB connection;
// the staging data/result cardinalities remain the responsibility of the parent RO QA.
test('nativo: latest antes de validar código y aliases; jamás recuperación de versiones antiguas ni IDs numéricos', async () => {
  const p = probe(1, true)
  await readCatalogo(p.tx, filters('tarifaId=1'))
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.includes("FROM rentabilidad_versiones WHERE kind = 'contract' ORDER BY stable_key, version DESC"))
  assert(sql.includes("FROM rv WHERE stable_key <> ''"))
  assert(sql.includes("payload->>'codigoContratoIsp' = stable_key OR payload->>'contractCode' = stable_key"))
  for (const key of ['codigoContratoIsp', 'contractCode']) assert(sql.includes(`payload->>'${key}' IS NULL OR payload->>'${key}' = stable_key`))
  assert(sql.includes("payload->>'tariff' = payload->>'tarifa'"), 'aliases contradictorios se excluyen')
  assert(!sql.includes('contrato_servicio_id IS NOT NULL'))
  assert(!sql.includes('isp_gestion_contrato_id'))
  assert(!sql.includes('rawFields'))
  assert(!/::(?:int|integer|bigint)\b/.test(sql.replace(/::int\b/g, '')), 'no casteo de identidad')
  assert(!sql.includes('JOIN links'))
})
test('proveedor nativo se obtiene sin contratos locales ni FK y solo de provider/proveedor explícitos latest', async () => {
  const p = probe(1, true, { localContracts: 0, natives: 3 })
  const actual = (await readCatalogo(p.tx, filters())).items[0]
  assert.equal(actual.contratos, 0)
  assert.equal(actual.contratosNativos, 3)
  assert.deepEqual(actual.proveedores, ['Proveedor sintético'])
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.includes("native.payload->>'provider'")); assert(sql.includes("native.payload->>'proveedor'"))
  assert(!sql.includes('resolvedSupplier'), 'no convertir un proveedor resuelto analítico en evidencia nativa')
  assert(sql.includes('SELECT all_t.id, all_t.nombre AS alias FROM tarifas all_t'))
  assert(sql.includes('SELECT all_t.id, all_t.nombre_comercial AS alias FROM tarifas all_t'))
  assert(sql.includes('SELECT alias, count(*)::int AS n FROM aliases GROUP BY alias'))
  assert(sql.includes('alias_counts.alias = aliases.alias AND alias_counts.n = 1'))
})
test('rendimiento nativo: unicidad GLOBAL no se limita a IDs, actividad, categoría o coste visibles', async () => {
  const p = probe(1, true)
  await readCatalogo(p.tx, filters('tarifaId=1&estado=activas&coste=sin&categoria=SINTETICA&q=SINTETICA'))
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  const map = sql.slice(sql.indexOf('aliases AS MATERIALIZED ('), sql.indexOf('SELECT t.id, count(*)'))
  assert(map.includes('FROM tarifas all_t'))
  assert(!/activa|categoria|coste_operador|WHERE t.id|\$\d+/.test(map), 'los filtros nunca desambiguan el alias global')
  assert(sql.includes('WHERE t.id IN ('), 'IDs solo limitan la salida después del mapa global')
})
test('rendimiento nativo: UNION deduplica nombre igual a comercial y mantiene IDs distintos ambiguos', async () => {
  const p = probe(1, true)
  await readCatalogo(p.tx, filters())
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.includes("WHERE all_t.nombre <> '' UNION SELECT all_t.id, all_t.nombre_comercial"))
  assert(!sql.includes('UNION ALL'), 'un nombre repetido en la misma tarifa no duplica contratos nativos')
  assert(sql.includes("WHERE all_t.nombre_comercial <> ''"))
  assert(!/SELECT count\(\*\) FROM tarifas all_t/.test(sql), 'no repetir recuento global por cada contrato')
  assert(sql.includes('JOIN catalogo_native AS native ON native.tarifa = aliases.alias'))
  assert(!/\b(lower|trim|ILIKE|similarity)\b/.test(sql), 'no normalizar identidad ni aplicar fuzzy')
})
test('rendimiento nativo: materialización sólo después de latest/gates y con campos autorizados', async () => {
  const p = probe(1, true)
  await readCatalogo(p.tx, filters())
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.indexOf("FROM rv WHERE stable_key <> ''") < sql.indexOf('catalogo_native AS MATERIALIZED ('))
  const projection = sql.slice(sql.indexOf('catalogo_native AS MATERIALIZED ('), sql.indexOf('SELECT t.id, count(*)'))
  assert(projection.includes('SELECT native.stable_key, native.tarifa,'))
  assert(projection.includes("NULLIF(native.payload->>'provider', '')"))
  assert(projection.includes("NULLIF(native.payload->>'proveedor', '')"))
  assert(projection.includes('FROM native'))
  assert(!/SELECT native\.\*|AS payload|clientCode|salario|cif|rawFields/.test(projection))
})
test('rendimiento nativo: cada lectura conserva fuentes y datos frescos sin cachear entre solicitudes', async () => {
  const first = probe(1, true, { natives: 2 }), second = probe(1, true, { natives: 3 })
  assert.equal((await readCatalogo(first.tx, filters())).items[0].contratosNativos, 2)
  assert.equal((await readCatalogo(second.tx, filters())).items[0].contratosNativos, 3)
  for (const p of [first, second]) {
    assert.equal(p.calls.filter(c => c.sql.includes('to_regclass')).length, 1)
    assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 1)
  }
})
test('rendimiento nativo: página vacía no consulta enriquecimiento ni presume fuente ausente', async () => {
  const p = probe(0, true)
  const result = await readCatalogo(p.tx, filters('q=SINTETICA_SIN_RESULTADO'))
  assert.equal(result.total, 0); assert.deepEqual(result.items, [])
  assert.equal(p.calls.filter(c => c.sql.includes('AS proveedores')).length, 0)
  assert.equal(p.calls.filter(c => c.sql.includes('to_regclass')).length, 1)
})
test('precio2027 usa denominador nativo: cobertura completa aunque los contratos locales sean cero o distintos', async () => {
  for (const localContracts of [0, 2, 99]) {
    const p = probe(1, true, { scenario: true, localContracts, natives: 3, proposed: { min: '33', max: '33', count: 3 } })
    const t = (await readCatalogo(p.tx, filters())).items[0]
    assert.equal(t.contratos, localContracts); assert.equal(t.contratosNativos, 3)
    assert.equal(t.propuestas, 3); assert.equal(t.precio2027, 33)
  }
})
test('precio2027 no se completa por coincidencia con el conteo local; rango parcial o variable permanece explícito', async () => {
  for (const proposed of [{ min: '33', max: '33', count: 2 }, { min: '30', max: '33', count: 3 }]) {
    const t = (await readCatalogo(probe(1, true, { scenario: true, localContracts: 2, natives: 3, proposed }).tx, filters())).items[0]
    assert.equal(t.precio2027, null); assert.equal(t.contratosNativos, 3); assert.equal(t.propuestaMin, Number(proposed.min))
  }
})
test('propuesta exige resultado aprobado 2027, contrato+etiqueta exactos y una sola fila válida por contrato nativo', async () => {
  const p = probe(1, true, { scenario: true })
  await readCatalogo(p.tx, filters())
  const scenario = p.calls.find(c => c.sql.startsWith('SELECT id, nombre, fecha_efecto'))!.sql
  assert(scenario.includes("estado_aprobacion = 'APROBADO'")); assert(scenario.includes("fecha_efecto >= '2027-01-01'"))
  assert(scenario.includes("fecha_efecto < '2028-01-01'")); assert(scenario.includes('resultado IS NOT NULL'))
  const sql = p.calls.find(c => c.sql.includes('AS proveedores'))!.sql
  assert(sql.includes("x->>'contrato' = native.stable_key AND x->>'tarifa' = native.tarifa"))
  assert(sql.includes('min(p.price) FILTER (WHERE p.n = 1)')); assert(sql.includes('count(p.price) FILTER (WHERE p.n = 1)'))
  assert(sql.includes("(x->>'precioNuevoMes') ~ '^[0-9]+([.][0-9]+)?$'"))
  const noScenario = (await readCatalogo(probe(1, true, { natives: 2, proposed: { min: '33', max: '33', count: 2 } }).tx, filters())).items[0]
  assert.equal(noScenario.precio2027, null)
})
test('fuente nativa ausente no equivale a cero y una fuente disponible sin cruces sí tiene cero', async () => {
  assert.equal((await readCatalogo(probe().tx, filters())).items[0].contratosNativos, null)
  assert.equal((await readCatalogo(probe(1, true, { natives: 0 }).tx, filters())).items[0].contratosNativos, 0)
  const p = probe(2, true)
  const rows = (await readCatalogo(p.tx, filters())).items
  assert.equal(rows[1].contratosNativos, 0, 'tarifa sin fila de enriquecimiento')
  assert.equal(rows[1].precio2027, null); assert.deepEqual(rows[1].proveedores, [])
})
test('líneas reales nativas sin FK se muestran aun con todos los datos de comparación incompletos', async () => {
  const p = probe(1, true, { localContracts: 0, lines: [{ id: 'SYN-NATIVE-L', contrato: '000041', fecha: '2026-12-01', mes: '2026-12', base: '12.3400', cantidad: null, facturaId: 9, factura: 'SYN/9' }] })
  const d = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  assert.equal(d.total, 1); assert.equal(d.facturacion.length, 1)
  const l = d.facturacion[0]
  assert.equal(l.contrato, '000041'); assert.equal(l.base, 12.34); assert.equal(l.factura, 'SYN/9')
  assert.equal(l.identidadCliente, false); assert.equal(l.estado, 'POR_REVISAR'); assert.equal(l.diferencia, null)
  assert(l.motivo.includes('factura ISP fuente enlazada'))
  const queries = p.calls.filter(c => c.sql.includes('JOIN rentabilidad_lineas'))
  assert.equal(queries.length, 2)
  for (const { sql } of queries) {
    assert(sql.includes('l.codigo_contrato_isp = native.stable_key'))
    assert(sql.includes('LEFT JOIN facturas f ON f.id = l.factura_isp_id'))
    assert(sql.includes('all_t.nombre = native.tarifa'))
    assert(!sql.includes('JOIN contratos_servicio')); assert(!sql.includes('JOIN links'))
  }
})
test('igualdad literal cliente/factura en namespaces no acreditados jamás da identidad true, ni por números ni por null', async () => {
  for (const code of ['000021', '21', null]) {
    const p = probe(1, true, { lines: [{ id: 'SYN-L', contrato: 'SYN-C', fecha: '2026-12-05', mes: '2026-12', base: '60', facturaId: 1,
      facturaCliente: code, contratoCliente: code, identidadCliente: true, factura: 'SYN/1', contratoInicio: '2026-01-01', contratoBaja: null,
      tarifaNativa: tariff.nombre, tarifaLinea: tariff.nombre, aliasLineaCoherentes: true, cantidad: '2', periodMonths: '1', desde: '2026-12-01', hasta: '2026-12-31' }] })
    const l = (await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))).facturacion[0]
    assert.equal(l.identidadCliente, false); assert.equal(l.estado, 'POR_REVISAR'); assert.equal(l.precioUnitario, null)
  }
})
test('clientes locales permanecen en contratos_servicio con vinculación FK explícita opcional, nunca por código numérico', async () => {
  const p = probe(1, true, { clients: [{ id: 4, contratoIspId: 41, clienteId: 'SYN-LOCAL', cliente: 'Cliente sintético', exacta: true, codigoRentabilidad: null }] })
  const d = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=clientes'))
  assert.equal(d.clientes.length, 1); assert.equal(d.clientes[0].codigoRentabilidad, null)
  assert.equal(d.clientes[0].estado, 'Relación local exacta y única')
  const sql = p.calls.find(c => c.sql.includes('SELECT cs.id, cs.isp_gestion_contrato_id'))!.sql
  assert(sql.includes('LEFT JOIN links ON links.contrato_servicio_id = cs.id'))
  assert(!sql.includes('isp_gestion_contrato_id::text')); assert(!sql.includes('cs.isp_gestion_contrato_id ='))
})
test('Excel declara denominador nativo, procedencia sin FK y clientes locales separados', () => {
  const book = XLSX.read(buildCatalogoExcel(result, filters()), { type: 'buffer' })
  const rows = XLSX.utils.sheet_to_json<any[]>(book.Sheets['Catálogo'], { header: 1 })
  assert.equal(rows[0].at(-1), 'Contratos nativos exactos (denominador propuesta)')
  assert.equal(rows[1].at(-1), '2')
  const notes = JSON.stringify(XLSX.utils.sheet_to_json(book.Sheets['Cómo leerlo'], { header: 1 }))
  assert(notes.includes('No requiere FK local')); assert(notes.includes('universo local'))
  assert(notes.includes('no se presupone que estén activas')); assert(notes.includes('Identidad condicional, no siempre false'))
  assert(notes.includes('Datos no acreditados: POR_REVISAR')); assert(notes.includes('solo si ADEMÁS pasan los gates'))
  assert(!notes.includes('identidadCliente es false'))
})

// SINTÉTICAS: functional possibilities, explicitly NOT a claim about current real data.
test('helper puro acepta únicamente la conjunción completa SINTÉTICA, sin mutar evidencia', () => {
  const evidence = Object.freeze({ ...syntheticIdentity })
  const identity = core.catalogoIdentity(evidence)
  assert.equal(identity.identidadExacta, true); assert.equal(identity.facturaIsp, true)
  assert.deepEqual(evidence, syntheticIdentity)
})
const syntheticIdentityNegatives: [string, Partial<core.CatalogoIdentityInput>, RegExp][] = [
  ['falta factura fuente', { facturaId: null }, /factura ISP fuente enlazada/],
  ['falta FK fuente', { facturaIspId: null }, /factura ISP fuente enlazada/],
  ['FK contradictoria', { facturaIspId: 900002 }, /factura ISP fuente enlazada/],
  ['FK sin cast', { facturaIspId: '900001' }, /factura ISP fuente enlazada/],
  ['falta serie', { serieFactura: null }, /serie y número/],
  ['serie vacía', { serieFactura: '' }, /serie y número/],
  ['serie solo blancos', { serieFactura: '  ' }, /serie y número/],
  ['falta número', { numeroDocumento: null }, /serie y número/],
  ['número vacío', { numeroDocumento: '' }, /serie y número/],
  ['número no string', { numeroDocumento: 1 }, /serie y número/],
  ['falta origen', { clientCodeOrigin: null }, /Origen.*no acreditado/],
  ['origen ambiguo', { clientCodeOrigin: 'no disponible o ambiguo' }, /Origen.*no acreditado/],
  ['origen genérico', { clientCodeOrigin: 'ISP' }, /Origen.*no acreditado/],
  ['origen sin trim', { clientCodeOrigin: 'ISP CSV por código de contrato ' }, /Origen.*no acreditado/],
  ['origen sin normalizar mayúsculas', { clientCodeOrigin: 'isp csv por código de contrato' }, /Origen.*no acreditado/],
  ['falta clientCode', { clientCode: undefined }, /aliases nativos/],
  ['falta codigoCliente', { codigoCliente: undefined }, /aliases nativos/],
  ['clientCode vacío', { clientCode: '' }, /aliases nativos/],
  ['codigoCliente solo blancos', { codigoCliente: '  ' }, /aliases nativos/],
  ['clientCode numérico', { clientCode: 21 }, /aliases nativos/],
  ['codigoCliente numérico', { codigoCliente: 21 }, /aliases nativos/],
  ['aliases contradictorios', { codigoCliente: 'SYN-OTHER' }, /contradictorios/],
  ['aliases no se recortan', { codigoCliente: 'SYN-PRIVATE-CODE-000021 ' }, /contradictorios/],
  ['factura sin código', { codigoClienteFactura: null }, /código nativo.*literalmente/],
  ['código factura distinto', { codigoClienteFactura: 'SYN-OTHER' }, /código nativo.*literalmente/],
  ['código factura numérico', { codigoClienteFactura: 21 }, /código nativo.*literalmente/],
  ['código factura no se recorta', { codigoClienteFactura: 'SYN-PRIVATE-CODE-000021 ' }, /código nativo.*literalmente/],
  ['falta CIF nativo', { cif: null }, /CIF nativo.*formato fiscal/],
  ['falta fiscal factura', { nifCifFactura: '' }, /CIF nativo.*formato fiscal/],
  ['CIF numérico', { cif: 12345674 }, /formato fiscal español/],
  ['CIF sin formato', { cif: 'SYN-CIF', nifCifFactura: 'SYN-CIF' }, /formato fiscal español/],
  ['CIF demasiado corto', { cif: 'B1234', nifCifFactura: 'B1234' }, /formato fiscal español/],
  ['CIF solo dígitos', { cif: '123456789', nifCifFactura: '123456789' }, /formato fiscal español/],
  ['CIF sin normalizar caso', { cif: 'b12345674' }, /formato fiscal español/],
  ['CIF sin normalizar espacios', { cif: ' B12345674' }, /formato fiscal español/],
  ['CIF sin normalizar prefijo país', { cif: 'ESB12345674' }, /formato fiscal español/],
  ['fiscal factura inválido', { nifCifFactura: 'UNKNOWN' }, /formato fiscal español/],
  ['fiscal distinto aunque códigos iguales', { nifCifFactura: 'A58818501' }, /fiscalmente distintos/],
]
for (const [label, patch, reason] of syntheticIdentityNegatives) {
  test(`helper AND: ${label} impide identidad sin otras alternativas`, () => {
    const identity = core.catalogoIdentity({ ...syntheticIdentity, ...patch })
    assert.equal(identity.identidadExacta, false); assert.match(identity.motivo, reason)
    assert(!identity.motivo.includes('SYN-PRIVATE-CODE-000021')); assert(!identity.motivo.includes('B12345674'))
  })
  test(`reader AND: ${label} conserva línea SINTÉTICA POR_REVISAR y motivo específico`, async () => {
    const original = syntheticBilledLine(patch)
    const p = probe(1, true, { lines: [original] })
    const actual = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
    assert.equal(actual.total, 1); assert.equal(actual.facturacion.length, 1)
    const billed = actual.facturacion[0]
    assert.equal(billed.id, original.id); assert.equal(billed.contrato, original.contrato); assert.equal(billed.base, 60)
    assert.equal(billed.estado, 'POR_REVISAR'); assert.equal(billed.identidadCliente, false)
    assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
    assert.match(billed.motivo, reason)
  })
}
test('SINTÉTICA: código con ceros conserva su literal; 000021 nunca equivale a 21 ni a ID numérico', () => {
  const evidence = { ...syntheticIdentity, clientCode: '000021', codigoCliente: '000021', codigoClienteFactura: '000021' }
  assert.equal(core.catalogoIdentity(evidence).identidadExacta, true)
  for (const value of ['21', 21, '000021 ', ' 000021']) assert.equal(core.catalogoIdentity({ ...evidence, codigoClienteFactura: value }).identidadExacta, false)
  assert.equal(core.catalogoIdentity({ ...evidence, clientCode: 21, codigoCliente: 21, codigoClienteFactura: 21 }).identidadExacta, false)
})
test('SINTÉTICA: NIF aislado no sustituye al CIF nativo ni igualdad fiscal sustituye código/origen', () => {
  const withOnlyNif = { ...syntheticIdentity, cif: null, nif: 'B12345674', clientCif: 'B12345674', nifCif: 'B12345674' }
  assert.equal(core.catalogoIdentity(withOnlyNif).identidadExacta, false)
  for (const patch of [{ clientCodeOrigin: undefined }, { clientCode: undefined, codigoCliente: undefined }, { codigoClienteFactura: 'OTHER' }]) {
    assert.equal(core.catalogoIdentity({ ...syntheticIdentity, ...patch }).identidadExacta, false)
  }
})
test('SINTÉTICA: formato fiscal español plausible no requiere ni aplica normalización', () => {
  for (const cif of ['B12345674', 'A58818501', '12345678Z', 'X1234567L']) {
    assert.equal(core.catalogoIdentity({ ...syntheticIdentity, cif, nifCifFactura: cif }).identidadExacta, true)
  }
})
for (const [base, state, difference] of [['60', 'COINCIDE', 0], ['62', 'DIFERENCIA', 1]] as const) {
  test(`reader fixture completo SINTÉTICO ${state}: identidad no está hardcodeada y conserva gates`, async () => {
    const p = probe(1, true, { lines: [syntheticBilledLine({ base })] })
    const actual = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
    const billed = actual.facturacion[0]
    assert.equal(billed.estado, state); assert.equal(billed.identidadCliente, true)
    assert.equal(billed.precioCatalogo, 30); assert.equal(billed.diferencia, difference)
    assert.equal(billed.precioUnitario, Number(base) / 2)
    assert.match(billed.motivo, /mismo periodo completo y precio vigente/)
    const serialized = JSON.stringify(actual)
    for (const field of Object.keys(syntheticIdentity)) assert(!Object.hasOwn(billed, field), field)
    for (const secret of ['SYN-PRIVATE-CODE-000021', 'SYN-PRIVATE-SERIE', 'SYN-PRIVATE-NUMERO', 'B12345674']) assert(!serialized.includes(secret), secret)
    assert(!serialized.includes('clientCodeOrigin')); assert(!serialized.includes('facturaIspId'))
  })
}
const syntheticReaderGates: [string, Record<string, unknown>, RegExp][] = [
  ['tarifa ausente', { tarifaLinea: null }, /tarifa de línea/],
  ['tarifa distinta', { tarifaLinea: 'SYN-OTHER' }, /tarifa de línea/],
  ['aliases tarifa contradictorios', { aliasLineaCoherentes: false }, /tarifa de línea/],
  ['cantidad ausente', { cantidad: null }, /cantidad positiva/],
  ['cantidad cero', { cantidad: '0' }, /cantidad positiva/],
  ['abono', { base: '-60' }, /importe neto/],
  ['importe ausente', { base: null }, /importe neto/],
  ['periodicidad ausente', { periodMonths: null }, /Periodicidad/],
  ['periodicidad distinta', { periodMonths: '12' }, /Periodicidad/],
  ['periodicidad no admitida', { periodMonths: '5' }, /Periodicidad/],
  ['fecha inicial ausente', { desde: null }, /fechas de servicio/],
  ['fecha final inexistente', { hasta: '2026-12-32' }, /fechas de servicio/],
  ['fechas invertidas', { desde: '2027-01-01' }, /fechas de servicio/],
  ['mes parcial', { hasta: '2026-12-30' }, /Periodo parcial/],
  ['inicio parcial', { desde: '2026-12-02' }, /Periodo parcial/],
  ['prorrateo explícito', { prorrateado: 'true' }, /prorrateado/],
  ['descuento distinto', { descuento: '2' }, /Descuento/],
  ['descuento desconocido', { descuento: 'sí' }, /Descuento/],
  ['sin alta contractual', { contratoInicio: null }, /Alta o baja contractual/],
  ['alta parcial', { contratoInicio: '2026-12-10' }, /Alta o baja contractual/],
  ['baja parcial', { contratoBaja: '2026-12-20' }, /Alta o baja contractual/],
]
for (const [label, patch, reason] of syntheticReaderGates) test(`reader SINTÉTICO con identidad true no salta gate «${label}»`, async () => {
  const original = syntheticBilledLine(patch)
  const actual = await readCatalogoDetail(probe(1, true, { lines: [original] }).tx, filters('tarifaId=1&detalle=facturacion'))
  const billed = actual.facturacion[0]
  assert.equal(actual.total, 1); assert.equal(billed.id, original.id); assert.equal(billed.identidadCliente, true)
  assert.equal(billed.estado, 'POR_REVISAR'); assert.equal(billed.diferencia, null); assert.equal(billed.precioUnitario, null)
  assert.match(billed.motivo, reason)
})
test('reader SQL mantiene factura LEFT JOIN y evidencia JSON privada tipada sin normalización ni IDs cliente', async () => {
  const p = probe(1, true, { lines: [syntheticBilledLine()] })
  await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  const sql = p.calls.find(c => c.sql.includes('SELECT l.id, l.codigo_contrato_isp'))!.sql
  for (const field of ['clientCode', 'codigoCliente', 'clientCodeOrigin', 'cif']) {
    assert(sql.includes(`native.payload->'${field}'`), field)
    assert(!sql.includes(`native.payload->>'${field}'`), `no convertir ${field} a texto`)
  }
  assert(sql.includes('f.nif_cif AS "nifCifFactura"')); assert(sql.includes('f.codigo_cliente AS "codigoClienteFactura"'))
  assert(sql.includes('LEFT JOIN facturas f ON f.id = l.factura_isp_id'))
  assert(!/f\.id_cliente|cliente_id_isp|JOIN clientes_web|JOIN contratos_servicio|\btrim\(|\bupper\(/i.test(sql))
  const where = sql.slice(sql.lastIndexOf('WHERE t.id ='))
  assert(!/clientCode|codigoCliente|nif_cif|factura_isp_id/.test(where), 'la identidad no filtra líneas')
})
test('Excel no exporta evidencia privada seleccionada; solo notas condicionales y catálogo público', async () => {
  const p = probe(1, true, { lines: [syntheticBilledLine()] })
  const detail = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  assert.equal(detail.facturacion[0].estado, 'COINCIDE', 'positivo exclusivamente SINTÉTICO')
  const bytes = buildCatalogoExcel({ ...result, items: [detail.tarifa] }, filters())
  const book = XLSX.read(bytes, { type: 'buffer' })
  const text = JSON.stringify(book.SheetNames.map(name => XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1 })))
  for (const secret of ['SYN-PRIVATE-CODE-000021', 'SYN-PRIVATE-SERIE', 'SYN-PRIVATE-NUMERO', 'B12345674']) assert(!text.includes(secret), secret)
  for (const field of ['clientCodeOrigin', 'nifCifFactura', 'codigoClienteFactura', 'facturaIspId']) assert(!text.includes(field), field)
  assert(text.includes('Identidad condicional')); assert(text.includes('POR_REVISAR'))
})

for (const [label, tariffRow, reason] of [
  ['precio actualizado tras servicio', { updatedAt: '2027-01-01' }, /vigencia/],
  ['inicio de vigencia posterior', { fechaInicio: '2026-12-10' }, /vigencia/],
  ['fin de vigencia parcial', { fechaFin: '2026-12-10' }, /vigencia/],
  ['vigencia no documentada', { updatedAt: null }, /vigencia/],
  ['precio mensual y de periodo ausentes', { precioPeriodo: null, venta: null }, /precio documentado/],
] as [string, Record<string, unknown>, RegExp][]) test(`reader SINTÉTICO identidad true respeta «${label}»`, async () => {
  const p = probe(1, true, { tariffRow, lines: [syntheticBilledLine()] })
  const d = await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  const billed = d.facturacion[0]
  assert.equal(d.total, 1); assert.equal(billed.identidadCliente, true)
  assert.equal(billed.estado, 'POR_REVISAR'); assert.equal(billed.diferencia, null); assert.equal(billed.precioCatalogo, null)
  assert.match(billed.motivo, reason)
})
test('regresión SINTÉTICA de la carencia real auditada: sin FK, cero positivos aunque todo lo demás esté completo', async () => {
  // Representative synthetic fixtures ONLY. The real audited census (15,824 without FK)
  // is not loaded here and this test must never be presented as fresh real evidence.
  const originals = [syntheticBilledLine({ id: 'SYN-NO-FK-1', facturaIspId: null, facturaId: null }),
    syntheticBilledLine({ id: 'SYN-NO-FK-2', facturaIspId: null, facturaId: null, base: '62' })]
  const d = await readCatalogoDetail(probe(1, true, { lines: originals }).tx, filters('tarifaId=1&detalle=facturacion'))
  assert.equal(d.total, 2); assert.equal(d.facturacion.length, 2)
  assert.equal(d.facturacion.filter(l => l.estado === 'COINCIDE' || l.estado === 'DIFERENCIA').length, 0)
  assert.deepEqual(d.facturacion.map(l => l.id), originals.map(l => l.id))
  assert(d.facturacion.every(l => l.estado === 'POR_REVISAR' && !l.identidadCliente && l.diferencia === null))
})

// SINTÉTICAS: these are the separately selected JSON scalar columns, NOT real invoice data.
// The first service-date column is named desde/hasta by SQL; every other native alias
// remains independent so no stub can silently COALESCE contradictory evidence.
const syntheticAliasGroups: { label: string; keys: string[]; coherent: string | number | boolean; conflict: string | number | boolean }[] = [
  { label: 'cantidad/quantity', keys: ['cantidad', 'quantity'], coherent: '2', conflict: '1' },
  { label: 'periodMonths/periodicityMonths/periodicidadMeses', keys: ['periodMonths', 'periodicityMonths', 'periodicidadMeses'], coherent: '1', conflict: '12' },
  { label: 'periodStart/serviceStart/fechaInicioServicio', keys: ['desde', 'serviceStart', 'fechaInicioServicio'], coherent: '2026-12-01', conflict: '2026-12-10' },
  { label: 'periodEnd/serviceEnd/fechaFinServicio', keys: ['hasta', 'serviceEnd', 'fechaFinServicio'], coherent: '2026-12-31', conflict: '2026-12-20' },
  { label: 'prorrateado/prorated', keys: ['prorrateado', 'prorated'], coherent: false, conflict: true },
  { label: 'descuento/discount', keys: ['descuento', 'discount'], coherent: '0', conflict: '5' },
  { label: 'startDate/fechaAlta/fechaInicio', keys: ['contratoInicio', 'contratoFechaAlta', 'contratoFechaInicio'], coherent: '2026-01-01', conflict: '2026-12-10' },
  { label: 'endDate/fechaBaja/fechaFin', keys: ['contratoBaja', 'contratoFechaBaja', 'contratoFechaFin'], coherent: '2027-01-01', conflict: '2026-12-20' },
]
test('helper aliases puro no muta ni convierte escalares; null significa ausencia, no corroboración', () => {
  const evidence = Object.freeze([null, false, false, undefined])
  assert.deepEqual(core.catalogoAliases(evidence, 'prorrateado/prorated'), { value: false, motivo: null })
  assert.deepEqual(evidence, [null, false, false, undefined])
  assert.deepEqual(core.catalogoAliases([undefined, null], 'cantidad/quantity'), { value: null, motivo: null })
  for (const values of [[2, '2'], ['2', '2.0'], [false, 'false'], [0, false], [0, '0'], ['2026-12-01', '2026-12-01T00:00:00Z']]) {
    const actual = core.catalogoAliases(values, 'campo SINTÉTICO')
    assert.equal(actual.value, null); assert.match(actual.motivo!, /contradictorios.*tipo JSON/)
  }
  for (const value of [{ secret: 'SYN-DO-NOT-EXPOSE' }, ['SYN-DO-NOT-EXPOSE'], Number.NaN, Infinity]) {
    const actual = core.catalogoAliases([value], 'campo SINTÉTICO')
    assert.equal(actual.value, null); assert.match(actual.motivo!, /tipo JSON no válido/)
    assert(!actual.motivo!.includes('SYN-DO-NOT-EXPOSE'))
  }
})
for (const group of syntheticAliasGroups) {
  for (let left = 0; left < group.keys.length; left++) for (let right = left + 1; right < group.keys.length; right++) {
    for (const reverse of [false, true]) for (const base of ['60', '62']) {
      test(`reader aliases ${group.label}: ${group.keys[left]} vs ${group.keys[right]}, inverso=${reverse}, neto=${base} conserva POR_REVISAR`, async () => {
        const patch = Object.fromEntries(group.keys.map(key => [key, null]))
        patch[group.keys[left]] = reverse ? group.conflict : group.coherent
        patch[group.keys[right]] = reverse ? group.coherent : group.conflict
        const original = syntheticBilledLine({ ...patch, base })
        const detail = await readCatalogoDetail(probe(1, true, { lines: [original] }).tx, filters('tarifaId=1&detalle=facturacion'))
        assert.equal(detail.total, 1); assert.equal(detail.facturacion.length, 1)
        const billed = detail.facturacion[0]
        assert.equal(billed.id, original.id); assert.equal(billed.contrato, original.contrato); assert.equal(billed.base, Number(base))
        assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, 'POR_REVISAR')
        assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
        assert(billed.motivo.includes(group.label)); assert.match(billed.motivo, /contradictorios/)
        for (const key of group.keys.slice(1)) assert(!Object.hasOwn(billed, key), 'aliases internos no salen al DTO')
      })
    }
  }
  for (const alias of [...group.keys, 'todos']) for (const [base, state, difference] of [['60', 'COINCIDE', 0], ['62', 'DIFERENCIA', 1]] as const) {
    test(`reader aliases coherentes ${group.label}, ${alias}, neto=${base} mantiene ${state}`, async () => {
      const patch = Object.fromEntries(group.keys.map(key => [key, alias === 'todos' || key === alias ? group.coherent : null]))
      const detail = await readCatalogoDetail(probe(1, true, { lines: [syntheticBilledLine({ ...patch, base })] }).tx, filters('tarifaId=1&detalle=facturacion'))
      assert.equal(detail.total, 1); assert.equal(detail.facturacion.length, 1)
      const billed = detail.facturacion[0]
      assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, state)
      assert.equal(billed.precioCatalogo, 30); assert.equal(billed.precioUnitario, Number(base) / 2); assert.equal(billed.diferencia, difference)
    })
  }
  test(`reader aliases ${group.label} rechaza evidencia JSON compuesta sin exponer su contenido`, async () => {
    const patch = Object.fromEntries(group.keys.map(key => [key, null]))
    patch[group.keys.at(-1)!] = { secret: 'SYN-PRIVATE-ALIAS' }
    const detail = await readCatalogoDetail(probe(1, true, { lines: [syntheticBilledLine(patch)] }).tx, filters('tarifaId=1&detalle=facturacion'))
    const billed = detail.facturacion[0]
    assert.equal(detail.total, 1); assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, 'POR_REVISAR')
    assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
    assert(billed.motivo.includes(group.label)); assert.match(billed.motivo, /tipo JSON no válido/)
    assert(!JSON.stringify(detail).includes('SYN-PRIVATE-ALIAS'))
  })
}
for (const [label, patch, reason] of [
  ['cantidad número/string', { cantidad: 2, quantity: '2' }, /cantidad\/quantity/],
  ['periodicidad número/string', { periodMonths: 1, periodicidadMeses: '1' }, /periodMonths\/periodicityMonths\/periodicidadMeses/],
  ['prorrateo boolean/string', { prorrateado: false, prorated: 'false' }, /prorrateado\/prorated/],
  ['prorrateo boolean/número', { prorrateado: false, prorated: 0 }, /prorrateado\/prorated/],
  ['descuento número/string', { descuento: 0, discount: '0' }, /descuento\/discount/],
  ['fecha mismo día distinto literal', { desde: '2026-12-01', serviceStart: '2026-12-01T00:00:00Z' }, /periodStart\/serviceStart/],
] as [string, Record<string, unknown>, RegExp][]) test(`reader conserva tipos JSON y rechaza equivalencia ambigua ${label}`, async () => {
  const detail = await readCatalogoDetail(probe(1, true, { lines: [syntheticBilledLine({ ...patch, base: '62' })] }).tx, filters('tarifaId=1&detalle=facturacion'))
  const billed = detail.facturacion[0]
  assert.equal(detail.total, 1); assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, 'POR_REVISAR')
  assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
  assert.match(billed.motivo, reason); assert.match(billed.motivo, /contradictorios/)
})
for (const [label, patch, reason] of [
  ['cantidad cero coherente', { cantidad: 0, quantity: 0 }, /cantidad positiva/],
  ['periodicidad distinta coherente', { periodMonths: 12, periodicityMonths: 12, periodicidadMeses: 12 }, /Periodicidad/],
  ['inicio parcial coherente', { desde: '2026-12-02', serviceStart: '2026-12-02', fechaInicioServicio: '2026-12-02' }, /Periodo parcial/],
  ['fin parcial coherente', { hasta: '2026-12-30', serviceEnd: '2026-12-30', fechaFinServicio: '2026-12-30' }, /Periodo parcial/],
  ['prorrateo coherente', { prorrateado: true, prorated: true }, /prorrateado/],
  ['descuento coherente', { descuento: '5', discount: '5' }, /Descuento/],
  ['alta parcial coherente', { contratoInicio: '2026-12-10', contratoFechaAlta: '2026-12-10', contratoFechaInicio: '2026-12-10' }, /Alta o baja contractual/],
  ['baja parcial coherente', { contratoBaja: '2026-12-20', contratoFechaBaja: '2026-12-20', contratoFechaFin: '2026-12-20' }, /Alta o baja contractual/],
] as [string, Record<string, unknown>, RegExp][]) test(`reader aliases coherentes no evitan gate ${label}`, async () => {
  const detail = await readCatalogoDetail(probe(1, true, { lines: [syntheticBilledLine(patch)] }).tx, filters('tarifaId=1&detalle=facturacion'))
  const billed = detail.facturacion[0]
  assert.equal(detail.total, 1); assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, 'POR_REVISAR')
  assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
  assert.match(billed.motivo, reason)
})
test('reader SQL selecciona TODOS los aliases JSON de comparación antes de elegir, sin payload completo ni filtros nuevos', async () => {
  const p = probe(1, true, { lines: [syntheticBilledLine()] })
  await readCatalogoDetail(p.tx, filters('tarifaId=1&detalle=facturacion'))
  const sql = p.calls.find(c => c.sql.includes('SELECT l.id, l.codigo_contrato_isp'))!.sql
  const select = sql.slice(sql.indexOf('SELECT l.id,'), sql.indexOf('FROM tarifas t JOIN native'))
  for (const key of ['cantidad', 'quantity', 'periodMonths', 'periodicityMonths', 'periodicidadMeses', 'periodStart', 'serviceStart', 'fechaInicioServicio', 'periodEnd', 'serviceEnd', 'fechaFinServicio', 'prorrateado', 'prorated', 'descuento', 'discount']) {
    assert(select.includes(`l.payload->'${key}'`), key)
    assert(!select.includes(`l.payload->>'${key}'`), `${key} no pierde su tipo JSON`)
  }
  for (const key of ['startDate', 'fechaAlta', 'fechaInicio', 'endDate', 'fechaBaja', 'fechaFin']) {
    assert(select.includes(`native.payload->'${key}'`), key)
    assert(!select.includes(`native.payload->>'${key}'`), key)
  }
  assert(!/(?:l|native)\.payload\s*(?:,|AS|FROM)/i.test(select), 'no se selecciona payload bruto')
  assert(sql.includes('LEFT JOIN facturas f ON f.id = l.factura_isp_id'))
  assert.equal(sql.slice(sql.lastIndexOf('WHERE t.id =')).replace(/\$\d+/g, '?'), 'WHERE t.id = ? AND l.mes_servicio = ? ORDER BY l.fecha_fuente DESC, l.id DESC LIMIT ? OFFSET ?')
})
test('conflictos de aliases no fabrican identidad ni positivos cuando falta FK fuente', async () => {
  const originals = ['60', '62'].map((base, i) => syntheticBilledLine({ id: `SYN-ALIASES-NO-FK-${i}`, base, facturaId: null, facturaIspId: null,
    prorrateado: false, prorated: true, descuento: '0', discount: '5' }))
  const detail = await readCatalogoDetail(probe(1, true, { lines: originals }).tx, filters('tarifaId=1&detalle=facturacion'))
  assert.equal(detail.total, 2); assert.equal(detail.facturacion.length, 2)
  for (const billed of detail.facturacion) {
    assert.equal(billed.identidadCliente, false); assert.equal(billed.estado, 'POR_REVISAR')
    assert.equal(billed.precioUnitario, null); assert.equal(billed.precioCatalogo, null); assert.equal(billed.diferencia, null)
    assert.match(billed.motivo, /factura ISP fuente enlazada/)
  }
})

for (const prorrateado of [false, 'false', 0, '0']) for (const [base, state, difference] of [['60', 'COINCIDE', 0], ['62', 'DIFERENCIA', 1]] as const) {
  test(`reader todos los aliases coherentes con números JSON nativos y no prorrateo ${typeof prorrateado}:${prorrateado} mantiene ${state}`, async () => {
    const original = syntheticBilledLine({ base, cantidad: 2, quantity: 2, periodMonths: 1, periodicityMonths: 1, periodicidadMeses: 1,
      serviceStart: '2026-12-01', fechaInicioServicio: '2026-12-01', serviceEnd: '2026-12-31', fechaFinServicio: '2026-12-31',
      prorrateado, prorated: prorrateado, descuento: 0, discount: 0,
      contratoFechaAlta: '2026-01-01', contratoFechaInicio: '2026-01-01' })
    const detail = await readCatalogoDetail(probe(1, true, { lines: [original] }).tx, filters('tarifaId=1&detalle=facturacion'))
    assert.equal(detail.total, 1); assert.equal(detail.facturacion.length, 1)
    const billed = detail.facturacion[0]
    assert.equal(billed.identidadCliente, true); assert.equal(billed.estado, state); assert.equal(billed.cantidad, 2)
    assert.equal(billed.precioUnitario, Number(base) / 2); assert.equal(billed.precioCatalogo, 30); assert.equal(billed.diferencia, difference)
  })
}
