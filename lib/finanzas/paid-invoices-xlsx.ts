import * as XLSX from 'xlsx'
import type { B7MoneyAggregate } from './bank-invoicing-core'
import type { PaidInvoicesReport } from './paid-invoices-report'

export const PAID_INVOICES_XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function text(value: string | null): XLSX.CellObject {
  // Nunca inferir fórmulas, ni alterar el texto con prefijos/apóstrofos.
  return { t: 's', v: value === null ? 'Sin dato' : value }
}

function count(value: number): XLSX.CellObject {
  return { t: 'n', v: value, z: '0' }
}

function exactEuros(cents: number): string {
  const integer = BigInt(cents)
  const magnitude = integer < BigInt(0) ? -integer : integer
  return `${integer < BigInt(0) ? '-' : ''}${magnitude / BigInt(100)}.${String(magnitude % BigInt(100)).padStart(2, '0')}`
}

/** Sólo numérico si céntimos, decimal y precisión de Excel conservan el valor. */
export function paidInvoicesEuroCell(cents: number | null): XLSX.CellObject {
  if (cents === null) return text(null)
  if (!Number.isSafeInteger(cents)) throw new Error('Importe del informe no válido.')
  const exact = exactEuros(cents)
  const euros = cents / 100
  const significantDigits = exact.replace(/[-.]/g, '').replace(/^0+/, '').replace(/0+$/, '').length
  if (euros * 100 === cents && euros.toFixed(2) === exact && significantDigits <= 15) {
    return { t: 'n', v: euros, z: '0.00' }
  }
  return text(exact)
}

function sheet(rows: XLSX.CellObject[][], widths: number[]): XLSX.WorkSheet {
  const result: XLSX.WorkSheet = {}
  rows.forEach((row, r) => row.forEach((cell, c) => {
    result[XLSX.utils.encode_cell({ r, c })] = cell
  }))
  result['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: widths.length - 1 } })
  result['!cols'] = widths.map(wch => ({ wch }))
  return result
}

/** Lista blanca legible: no IDs internos, hashes, razones ni índices de diagnóstico. */
export function buildPaidInvoicesWorkbook(report: PaidInvoicesReport): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  const invoiceRows: XLSX.CellObject[][] = [
    ['Número de factura', 'Cliente', 'Fecha de emisión', 'Facturado (EUR)', 'Cobro documental confirmado (EUR)',
      'Pendiente no confirmado (EUR)', 'Caja atribuible (EUR)', 'Diferencia de caja atribuible (EUR)', 'Fuente de cobro', 'Estado de cobro'].map(text),
    ...report.items.map(row => [
      text(row.numFactura), text(row.cliente), text(row.fechaEmisionISO.slice(0, 10)),
      paidInvoicesEuroCell(row.targetCents), paidInvoicesEuroCell(row.paidDocumentaryCents),
      paidInvoicesEuroCell(row.remainingCents), paidInvoicesEuroCell(row.cashCents),
      paidInvoicesEuroCell(row.attributableCashDifferenceCents),
      text(row.paymentSources.map(source => source === 'B4_DIRECTO' ? 'Cobro directo' : 'Remesa bancaria').join(', ')),
      text('Cobro completo confirmado'),
    ]),
  ]
  XLSX.utils.book_append_sheet(workbook, sheet(invoiceRows, [24, 36, 28, 22, 34, 32, 24, 38, 22, 38]), 'Facturas cobradas')

  const monetary = (label: string, value: B7MoneyAggregate): XLSX.CellObject[] => [
    text(label), paidInvoicesEuroCell(value.cents), count(value.unknownInvoiceCount),
  ]
  const { summary } = report
  const summaryRows: XLSX.CellObject[][] = [
    [text('Concepto'), text('Total (EUR) / cantidad'), text('Importes no verificables')],
    monetary('Facturado (EUR)', summary.facturado),
    monetary('Cobro documental confirmado (EUR)', summary.cobroDocumentalConfirmado),
    monetary('Pendiente no confirmado (EUR)', summary.pendienteNoConfirmado),
    monetary('Diferencias de caja atribuibles (EUR)', summary.diferenciasCaja.atribuible),
    monetary('Diferencias de caja sin atribuir (EUR)', summary.diferenciasCaja.sinAtribuir),
    [text('Total de facturas'), count(summary.invoicesTotal), text('No aplica')],
    [text('Completamente cobradas (calculadas)'), count(summary.cobradasCalculadas), text('No aplica')],
    [text('Pendientes en el conjunto incluido'), count(summary.pendientesCobro), text('No aplica')],
    [text('Revisiones en el conjunto incluido'), count(summary.revisiones), text('No aplica')],
  ]
  XLSX.utils.book_append_sheet(workbook, sheet(summaryRows, [46, 28, 40]), 'Resumen')

  const criterionRows: XLSX.CellObject[][] = [
    [text('Criterio'), text('Descripción')],
    [text('Periodo desde'), text(report.filters.fechaEmisionDesdeISO)],
    [text('Periodo hasta'), text(report.filters.fechaEmisionHastaISO)],
    [text('Cliente exacto'), report.filters.cliente === undefined ? text('Todos (sin filtro)') : text(report.filters.cliente)],
    [text('Base temporal'), text('Emisión; NO fecha de cobro. Ambos días del periodo son inclusivos.')],
    [text('Población'), text('Sólo facturas completamente cobradas, comprobadas con el banco y filtradas por emisión y cliente exacto.')],
    [text('Exclusiones'), text('Pendientes, cobros parciales y revisiones no forman parte de las filas ni del resumen.')],
    [text('Alcance del resumen'), text('Todo el conjunto filtrado; no sólo la página mostrada.')],
    [text('Caja sin atribuir'), text('La diferencia global sin atribuir NO es atribuible a estas facturas: Sin dato; no se reparte.')],
    [text('Importes'), text('EUR firmados. Sin dato nunca equivale a cero. Se conserva texto exacto si la conversión numérica pierde céntimos.')],
  ]
  XLSX.utils.book_append_sheet(workbook, sheet(criterionRows, [28, 108]), 'Criterio')
  return workbook
}

export function paidInvoicesXlsxFilename(report: PaidInvoicesReport): string {
  return `facturas-cobradas-${report.filters.fechaEmisionDesdeISO}-${report.filters.fechaEmisionHastaISO}.xlsx`
}

/** Buffer en memoria: no ficheros temporales, metadatos de población ni fuentes. */
export function writePaidInvoicesXlsx(report: PaidInvoicesReport): Buffer {
  const output: unknown = XLSX.write(buildPaidInvoicesWorkbook(report), { bookType: 'xlsx', type: 'buffer' })
  if (!Buffer.isBuffer(output)) throw new Error('No se pudo generar el informe.')
  return output
}
