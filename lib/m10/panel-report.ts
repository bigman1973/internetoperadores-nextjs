import type { PanelReportData } from '@/components/admin/m11/PanelReports'
import type { CierreMoney, CierreMetric, SavedCierre } from './cierre'

const money = (value: CierreMoney): string => {
  if (value === null) return 'Sin datos'
  const zero = BigInt(0), hundred = BigInt(100), n = BigInt(value), absolute = n < zero ? -n : n
  return `${n < zero ? '-' : ''}${absolute / hundred},${String(absolute % hundred).padStart(2, '0')} €`
}
const metricRows = (rows: CierreMetric[]) => rows.map(row => ({
  clave: row.key,
  clienteBloque: row.label,
  facturadoBase: money(row.billedBase),
  contratadoBase: money(row.contractedBase),
  diferenciaBase: money(row.differenceBase),
  costeConocido: money(row.knownCostBase),
  costeCompleto: money(row.costBase),
  margenProvisional: money(row.marginBase),
  porcentajeMargen: row.marginPct === null ? 'Sin datos' : `${row.marginPct}%`,
  incidencias: row.issues.map(issue => `${issue.severity} · ${issue.code}: ${issue.detail}`).join(' | ') || 'Sin incidencias',
}))

export function cierreReportTable(close: SavedCierre, tableTitle: string) {
  const snapshot = close.snapshot
  if (tableTitle === 'Clientes') return { title: `Facturado vs contratado · clientes · ${close.period}`, columns: [
    { key: 'clave', label: 'Clave', sensitivity: 'internal' as const }, { key: 'clienteBloque', label: 'Cliente / bloque', sensitivity: 'internal' as const },
    { key: 'facturadoBase', label: 'Facturado base', sensitivity: 'internal' as const }, { key: 'contratadoBase', label: 'Contratado base', sensitivity: 'internal' as const },
    { key: 'diferenciaBase', label: 'Diferencia base', sensitivity: 'internal' as const }, { key: 'costeConocido', label: 'Coste conocido', sensitivity: 'internal' as const },
    { key: 'costeCompleto', label: 'Coste completo', sensitivity: 'internal' as const }, { key: 'margenProvisional', label: 'Margen provisional', sensitivity: 'internal' as const },
    { key: 'porcentajeMargen', label: '% margen', sensitivity: 'internal' as const }, { key: 'incidencias', label: 'Incidencias', sensitivity: 'internal' as const },
  ], rows: metricRows(snapshot.clients) }
  if (tableTitle === 'Bloques') return { title: `Margen por bloque · ${close.period}`, columns: cierreReportTable(close, 'Clientes').columns, rows: metricRows(snapshot.blocks) }
  if (tableTitle === 'Cobros') return { title: `Cobros observados · ${close.period}`, columns: [
    { key: 'factura', label: 'Factura', sensitivity: 'internal' as const }, { key: 'cliente', label: 'Cliente / código', sensitivity: 'internal' as const },
    { key: 'total', label: 'Total con impuestos', sensitivity: 'internal' as const }, { key: 'estado', label: 'Cobro', sensitivity: 'internal' as const }, { key: 'fecha', label: 'Fecha', sensitivity: 'internal' as const },
  ], rows: snapshot.collections.map(row => ({ factura: row.invoiceId, cliente: `${row.label} · ${row.clientCode ?? 'sin identificar'}`, total: money(row.totalIncludingTax), estado: row.status, fecha: row.paymentDate ?? 'Desconocida' })) }
  if (tableTitle === 'Proveedores') return { title: `Proveedores · ${close.period}`, columns: [
    { key: 'proveedor', label: 'Proveedor', sensitivity: 'internal' as const }, { key: 'estado', label: 'Estado', sensitivity: 'internal' as const }, { key: 'documentos', label: 'Documentos', sensitivity: 'internal' as const }, { key: 'base', label: 'Neto base', sensitivity: 'internal' as const },
  ], rows: snapshot.providers.map(row => ({ proveedor: row.key, estado: row.status, documentos: row.documents === null ? 'Desconocidos' : row.documents, base: money(row.netBase) })) }
  return { title: `Nóminas · ${close.period}`, columns: [
    { key: 'cargadas', label: 'Nóminas cargadas', sensitivity: 'payroll' as const }, { key: 'soporte', label: 'Con soporte', sensitivity: 'payroll' as const }, { key: 'cobertura', label: 'Cobertura', sensitivity: 'payroll' as const },
  ], rows: [{ cargadas: snapshot.payroll.loaded, soporte: snapshot.payroll.documented, cobertura: 'Desconocida' }] }
}

export function buildCierrePanelReport(close: SavedCierre): PanelReportData {
  const snapshot = close.snapshot
  const payrollText = (value: string) => /nóminas?|sueldos?|salarios?|salarial|payroll/i.test(value)
  const warningText = [...snapshot.caveats, ...snapshot.issues.map(issue => `${issue.severity} · ${issue.code}: ${issue.detail}`)]
  const generalWarnings = warningText.filter(value => !payrollText(value))
  const payrollWarnings = warningText.filter(payrollText)
  const evidence = { title: `Evidencia de fuentes · ${close.period}`, columns: [
    { key: 'fuente', label: 'Fuente', sensitivity: 'internal' as const }, { key: 'id', label: 'ID', sensitivity: 'internal' as const }, { key: 'version', label: 'Versión', sensitivity: 'internal' as const }, { key: 'hash', label: 'Hash', sensitivity: 'internal' as const }, { key: 'fecha', label: 'Observada', sensitivity: 'internal' as const },
  ], rows: snapshot.evidence.map(row => ({ fuente: row.source, id: row.id ?? 'Desconocido', version: row.version ?? 'Desconocida', hash: row.hash ?? 'Desconocido', fecha: row.observedAt ?? 'Desconocida' })) }
  return {
    title: `Cierre mensual · ${close.period}`,
    kind: 'monthly-close',
    filters: [`Periodo: ${close.period}`, `Versión snapshot: ${close.version}`, `Estado: BORRADOR`, `Revisión: ${close.reviewed ? 'revisado' : 'pendiente'}`],
    allowClientVersion: false,
    sections: [
      { title: 'Advertencias y alcance', sensitivity: 'internal', text: generalWarnings },
      { title: 'Metadatos del snapshot', sensitivity: 'internal', text: [`Semáforo: ${snapshot.trafficLight}`, `Snapshot: ${close.id}`, `Hash: ${close.snapshotHash}`, `Huella de fuentes: ${snapshot.sourceFingerprint}`, `Generado: ${snapshot.generatedAt}`, `Persistido: ${close.createdAt}`, close.reviewed ? `Revisado: ${close.reviewed.at}` : 'Pendiente de revisión por Víctor', 'Correo preparado, pero ENVÍO DESHABILITADO.'] },
      { title: 'Advertencias de nóminas', sensitivity: 'payroll', text: payrollWarnings.length ? payrollWarnings : ['Sin advertencias salariales adicionales.'] },
      { title: 'Correo preparado · ENVÍO DESHABILITADO', sensitivity: 'internal', text: [snapshot.preparedMail.subject, snapshot.preparedMail.body, 'No se ha enviado correo ni se ha creado una tarea de entrega.'] },
      { title: 'Resumen de cobros · totales con impuestos', sensitivity: 'internal', text: [`Confirmados: ${money(snapshot.collectionSummary.confirmed)}`, `Pendientes acreditados: ${money(snapshot.collectionSummary.pending)}`, `Estado desconocido: ${money(snapshot.collectionSummary.unknown)}`, 'Cohorte por fecha de factura; no se compara con bases sin IVA ni se usa como margen.'] },
    ],
    tables: [cierreReportTable(close, 'Clientes'), cierreReportTable(close, 'Bloques'), cierreReportTable(close, 'Cobros'), cierreReportTable(close, 'Proveedores'), cierreReportTable(close, 'Nóminas'), evidence],
  }
}
