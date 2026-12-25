import * as XLSX from 'xlsx'
import { catalogoPeriod, type CatalogoFilters, type CatalogoResult } from './catalogo'

/** Explicit string cells, with a second guard for spreadsheet programs that reinterpret leading characters. */
export function catalogoExcelText(value: unknown): string {
  const text = value == null ? '' : String(value)
  return /^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text
}
function sheet(rows: unknown[][]) {
  return XLSX.utils.aoa_to_sheet(rows.map(row => row.map(v => ({ t: 's' as const, v: catalogoExcelText(v) }))))
}
export function buildCatalogoExcel(result: CatalogoResult, filters: CatalogoFilters): Buffer {
  const book = XLSX.utils.book_new()
  const rows: unknown[][] = [[
    'ID catálogo', 'ID ISP', 'Producto', 'Nombre comercial', 'Categoría', 'Tipo cliente', 'Estado', 'Venta €/mes sin IVA',
    'Coste operador €/mes', 'Margen €/mes orientativo', 'Margen % orientativo', 'Proveedor documentado', 'Periodicidad',
    'Precio por periodo sin IVA', 'Clientes ISP únicos activos (locales)', 'Contratos activos exactos (locales)', 'Contratos ambiguos por revisar (locales)',
    'Precio 2027 propuesto €/mes', 'Propuesta mínima €/mes', 'Propuesta máxima €/mes', 'Contratos con propuesta',
    'Escenario fuente', 'Fecha efecto propuesta', 'Actualizado fuente', 'Contratos nativos exactos (denominador propuesta)',
  ], ...result.items.map(t => [
    t.id, t.ispGestionId, t.nombre, t.nombreComercial, t.categoria, t.tipoCliente, t.activa ? 'Activa' : 'Inactiva', t.venta,
    t.coste, t.margen, t.margenPct, t.proveedores.join(' · '), catalogoPeriod(t.periodicidad), t.precioPeriodo, t.clientes,
    t.contratos, t.ambiguos, t.precio2027, t.propuestaMin, t.propuestaMax, t.propuestas, result.escenario?.nombre,
    result.escenario?.fechaEfecto, t.updatedAt, t.contratosNativos,
  ])]
  const catalog = sheet(rows)
  catalog['!cols'] = rows[0].map((_, i) => ({ wch: [2, 3, 11, 21].includes(i) ? 34 : 22 }))
  catalog['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, rows.length - 1), c: rows[0].length - 1 } }) }
  XLSX.utils.book_append_sheet(book, catalog, 'Catálogo')
  XLSX.utils.book_append_sheet(book, sheet([
    ['M10 · Catálogo de solo lectura', 'Todos los resultados filtrados; no solo la página visible.'],
    ['Generado UTC', new Date().toISOString()], ['Filas exportadas', result.items.length],
    ['Búsqueda', filters.q], ['Categoría', filters.categoria || 'Todas'], ['Estado', filters.estado], ['Coste', filters.coste], ['Mes de consulta de facturación', filters.mes],
    ['Fuentes', 'tarifas; contratos_servicio; rentabilidad_versiones; resultado aprobado de area2_subida_escenarios (si existe).'],
    ['Consistencia', 'Todas las páginas de este archivo se leen en una sola transacción RepeatableRead de solo lectura.'],
    ['Relación contractual', 'Etiqueta de tarifa exacta y única en TODO el catálogo. Clientes y contratos activos proceden de contratos_servicio (universo local), separado de los contratos nativos. No se unen IDs numéricos con códigos de contrato.'],
    ['Coste y margen', 'Coste ausente = celda vacía, nunca cero. Margen orientativo: venta sin IVA menos coste_operador, ambos de la ficha de tarifa. No es un reparto de Rentabilidad.'],
    ['Proveedor', 'provider/proveedor explícito de la última versión nativa, con stable_key igual a codigoContratoIsp/contractCode acreditado y tarifa exacta única global. No requiere FK local. Un vacío no implica proveedor propio.'],
    ['Precio 2027', 'Resultado congelado del último escenario APROBADO con efecto en 2027. No se recalculan borradores, no se aplica a ISP.'],
    ['Cobertura propuesta', 'Denominador: últimas versiones nativas con código acreditado y tarifa exacta única; no se presupone que estén activas ni se equiparan con los contratos locales. Precio único solo si todas tienen una propuesta exacta por contrato y etiqueta nativa, y los precios coinciden. Mínimo/máximo pueden ser parciales.'],
    ['Comparación ISP', 'El detalle conserva líneas reales por codigo_contrato_isp = stable_key nativo y tarifa exacta única. Identidad condicional, no siempre false: exige factura fuente por f.id = l.factura_isp_id con serie y número; origen literal ISP CSV por código de contrato; ambos aliases nativos de código como strings no vacíos, coherentes e iguales literalmente al código de cliente de factura; CIF nativo y fiscal de factura con formato español plausible y literal exacto. No basta un NIF aislado; no se normalizan códigos ni se equiparan IDs numéricos. Datos no acreditados: POR_REVISAR con motivo específico, sin eliminar la línea.'],
    ['Gates de comparación', 'COINCIDE/DIFERENCIA solo si ADEMÁS pasan los gates de tarifa de línea, cantidad positiva, importe neto, periodicidad, fechas y periodo completo, prorrateo, descuento, vigencia del precio y alta/baja contractual. Si alguno falla: POR_REVISAR con su motivo, sin diferencia calculada. Nunca se compara el total de factura.'],
    ['Historial', 'Se consulta el historial existente en el detalle web. No se reconstruyen precios que no constan.'],
    ['Autoridad', 'ISP manda. Esta consulta y su exportación no modifican ninguna tarifa, contrato, factura ni escenario.'],
  ]), 'Cómo leerlo')
  book.Sheets['Cómo leerlo']['!cols'] = [{ wch: 28 }, { wch: 110 }]
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer
}
