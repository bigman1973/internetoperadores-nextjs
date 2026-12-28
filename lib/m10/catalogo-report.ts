import type { PanelReportData } from '@/components/admin/m11/PanelReports'
import type { CatalogoResult } from './catalogo'

export type CatalogoReportFilters = { q: string; categoria: string; estado: string; coste: string; mes: string }

/** M11 page permission is additional, never a substitute for the catalog's own V/X. */
export function catalogoReportExportAllowed(hasAreaAccess: (code: string, capability: 'lectura' | 'exportar') => boolean): boolean {
  return hasAreaAccess('admin.tarifas.catalogo', 'lectura') === true && hasAreaAccess('admin.tarifas.catalogo', 'exportar') === true
}

/** Pure view adapter. It never fetches other pages or substitutes unknown values with zero. */
export function buildCatalogoPanelReport(data: CatalogoResult, filters: CatalogoReportFilters): PanelReportData {
  return {
    title: `Catálogo de tarifas · página ${data.page} de ${data.pages}`,
    kind: 'generic',
    allowClientVersion: false,
    filters: [`Mes: ${filters.mes}`, `Búsqueda: ${filters.q || 'sin búsqueda'}`, `Categoría: ${filters.categoria || 'todas'}`, `Estado: ${filters.estado}`, `Coste: ${filters.coste}`, `Página: ${data.page} de ${data.pages}`],
    sections: [{ title: 'Alcance de la vista', sensitivity: 'internal', text: [
      `Esta exportación M11 incluye solo ${data.items.length} productos de la página actual, de ${data.total} resultados autorizados. Para todos los resultados de los filtros, usa «Exportar Excel» del catálogo.`,
      'ISP manda. Solo consulta. Coste desconocido no significa cero; el margen de ficha no es el margen real por cliente.',
      data.escenario ? `Propuesta 2027: resultado aprobado «${data.escenario.nombre}», efecto ${data.escenario.fechaEfecto}. Cobertura de contratos nativos, no de contratos locales activos.` : 'No hay resultado aprobado de 2027 disponible; no se calculan propuestas inventadas.',
    ] }],
    tables: [{
      title: `Productos de la página ${data.page}`,
      columns: [
        { key: 'id', label: 'ID' }, { key: 'producto', label: 'Producto' }, { key: 'categoria', label: 'Categoría' },
        { key: 'venta', label: 'Venta €/mes' }, { key: 'coste', label: 'Coste €/mes' }, { key: 'margen', label: 'Margen €' },
        { key: 'margenPct', label: 'Margen %' }, { key: 'proveedores', label: 'Proveedores' },
        { key: 'clientes', label: 'Clientes locales' }, { key: 'contratos', label: 'Contratos locales' },
        { key: 'precio2027', label: 'Precio 2027 propuesto €' }, { key: 'cobertura', label: 'Cobertura nativa de propuesta' },
      ].map(column => ({ ...column, sensitivity: 'internal' as const })),
      rows: data.items.map(item => ({
        id: item.id, producto: item.nombreComercial || item.nombre, categoria: item.categoria,
        venta: item.venta, coste: item.coste, margen: item.margen, margenPct: item.margenPct,
        proveedores: item.proveedores.length ? item.proveedores.join(' · ') : null,
        clientes: item.clientes, contratos: item.contratos,
        precio2027: item.precio2027 ?? (item.propuestaMin === null ? null : `${item.propuestaMin} – ${item.propuestaMax ?? 'sin máximo'} · parcial o variable`),
        cobertura: item.contratosNativos === null ? null : `${item.propuestas}/${item.contratosNativos}`,
      })),
    }],
  }
}
