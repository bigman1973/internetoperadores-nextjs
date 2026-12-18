import * as XLSX from 'xlsx'
import type { B7MoneyAggregate } from './bank-invoicing-core'
import type { PaidInvoicesReport, PaidInvoiceReportPaymentSource, PaidInvoiceExcludedItem } from './paid-invoices-report'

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

const sourceLabels: Record<PaidInvoiceReportPaymentSource, string> = {
  B4_DIRECTO: 'Cobro directo bancario', B4_REMESA: 'Remesa bancaria',
  ISP: 'ISP: marcada cobrada', REMESA: 'Remesa cargada y no devuelta',
  RECOBRO: 'Recobro bancario posterior acreditado',
  CONFIRMING: 'Confirming: liquidación documentada',
}

/** Lista blanca legible: sin IDs internos, hashes, motivos de fuente ni índices. */
export function buildPaidInvoicesWorkbook(report: PaidInvoicesReport): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  const invoiceRows: XLSX.CellObject[][] = [
    ['Número de factura', 'Cliente', 'Fecha de emisión', 'Facturado (EUR)', 'Cobro confirmado según origen (EUR)',
      'Pendiente no confirmado (EUR)', 'Caja atribuible (EUR)', 'Diferencia de caja atribuible (EUR)', 'Fuente de cobro', 'Estado de cobro',
      'Mes de emisión (NO cobro)', 'Fecha de cobro acreditada', 'Mes de cobro acreditado', 'Referencias de contrato', 'Serie', 'Concepto'].map(text),
    ...report.items.map(row => [
      text(row.numFactura), text(row.cliente), text(row.fechaEmisionISO.slice(0, 10)),
      paidInvoicesEuroCell(row.targetCents), paidInvoicesEuroCell(row.paidDocumentaryCents),
      paidInvoicesEuroCell(row.remainingCents), paidInvoicesEuroCell(row.cashCents),
      paidInvoicesEuroCell(row.attributableCashDifferenceCents),
      text(row.paymentSources.map(source => sourceLabels[source]).join(', ')), text('Cobro completo confirmado'),
      text(row.emissionMonth ?? row.fechaEmisionISO.slice(0, 7)), text(row.paymentDateISO?.slice(0, 10) ?? null),
      text(row.paymentMonth ?? null), text(row.contractReferences?.length ? row.contractReferences.join(', ') : null),
      text(row.series ?? null), text(row.concept ?? null),
    ]),
  ]
  const appendExcluded = (title: string, rows: PaidInvoiceExcludedItem[]) => {
    if (!rows.length) return
    invoiceRows.push([], [text(title)],
      ['Número de factura', 'Cliente', 'Fecha de emisión', 'Facturado (EUR)', 'Motivo de exclusión', 'Mes de emisión (NO cobro)'].map(text),
      ...rows.map(row => [text(row.numFactura), text(row.cliente), text(row.fechaEmisionISO.slice(0, 10)),
        paidInvoicesEuroCell(row.targetCents), text(row.reason), text(row.emissionMonth ?? row.fechaEmisionISO.slice(0, 7))]))
  }
  appendExcluded('DEVUELTAS — excluidas del total cobrado', report.returnedItems ?? [])
  appendExcluded('PENDIENTES REALES — excluidas del total cobrado', report.pendingItems ?? [])
  appendExcluded('EN REVISIÓN — excluidas del total cobrado', report.reviewItems ?? [])
  XLSX.utils.book_append_sheet(workbook, sheet(invoiceRows, [24, 36, 28, 22, 76, 32, 24, 38, 48, 38, 28, 28, 28, 40, 22, 60]), 'Facturas cobradas')

  const monetary = (label: string, value: B7MoneyAggregate): XLSX.CellObject[] => [
    text(label), paidInvoicesEuroCell(value.cents), count(value.unknownInvoiceCount),
  ]
  const { summary } = report
  const summaryRows: XLSX.CellObject[][] = [
    [text('Concepto'), text('Total (EUR) / cantidad'), text('Importes no verificables')],
    monetary('Facturado de las cobradas (EUR)', summary.facturado),
    monetary('Cobro confirmado según origen (EUR)', summary.cobroDocumentalConfirmado),
    monetary('Pendiente no confirmado (EUR)', summary.pendienteNoConfirmado),
    monetary('Diferencias de caja atribuibles (EUR)', summary.diferenciasCaja.atribuible),
    monetary('Diferencias de caja sin atribuir (EUR)', summary.diferenciasCaja.sinAtribuir),
    [text('Total de facturas cobradas'), count(summary.invoicesTotal), text('No aplica')],
    [text('Completamente cobradas (calculadas)'), count(summary.cobradasCalculadas), text('No aplica')],
    [text('Pendientes en el conjunto incluido'), count(summary.pendientesCobro), text('No aplica')],
    [text('Revisiones en el conjunto incluido'), count(summary.revisiones), text('No aplica')],
    [], [text('EXCLUIDAS — no sumadas al total cobrado')],
    [text('Devueltas vigentes'), count(report.excluded.returned ?? 0)],
    [text('Pendientes reales (incluye parciales)'), count(report.excluded.pending)],
    [text('De ellas, parcialmente cobradas'), count(report.excluded.partiallyPaid)],
    [text('En revisión'), count(report.excluded.review)],
    [], [text('MENSUAL POR EMISIÓN — NO mes de cobro; total firmado de las cobradas, NO base imponible')],
    ['Mes de emisión', 'Facturas cobradas', 'Total cobrado (EUR)', 'Devueltas excluidas', 'Pendientes excluidas', 'Revisiones excluidas'].map(text),
    ...(report.monthly ?? []).map(month => [text(month.month), count(month.invoiceCount), paidInvoicesEuroCell(month.totalCents),
      month.returnedCount === undefined ? text(null) : count(month.returnedCount),
      month.pendingCount === undefined ? text(null) : count(month.pendingCount),
      month.reviewCount === undefined ? text(null) : count(month.reviewCount)]),
  ]
  XLSX.utils.book_append_sheet(workbook, sheet(summaryRows, [60, 28, 40, 26, 26, 26]), 'Resumen')

  const criterionRows: XLSX.CellObject[][] = [
    [text('Criterio'), text('Descripción')],
    [text('Periodo desde'), text(report.filters.fechaEmisionDesdeISO)],
    [text('Periodo hasta'), text(report.filters.fechaEmisionHastaISO)],
    [text('Cliente exacto'), report.filters.cliente === undefined ? text('Todos (sin filtro)') : text(report.filters.cliente)],
    [text('Base temporal'), text('Emisión; NO fecha de cobro. Ambos días del periodo son inclusivos.')],
    [text('Población'), text('Sólo facturas completamente cobradas por banco directo, remesa cargada no devuelta o marca ISP válida, según el origen indicado en cada fila. Sin evidencia adicional sólo se usan cobros bancarios confirmados.')],
    [text('Exclusiones'), text('Pendientes, cobros parciales y revisiones, además de devoluciones vigentes, no forman parte del total cobrado; se detallan en secciones separadas.')],
    [text('Alcance del resumen'), text('Todo el conjunto filtrado; no sólo la página mostrada. Ninguna factura se suma dos veces por tener varios orígenes.')],
    [text('Caja sin atribuir'), text('La diferencia global sin atribuir NO es atribuible a estas facturas: Sin dato; no se reparte.')],
    [text('Importes'), text('EUR firmados. Sin dato nunca equivale a cero. Se conserva texto exacto si la conversión numérica pierde céntimos.')],
    [text('Fechas de cobro'), text('Sólo fecha acreditada expresamente. Una marca ISP sin fecha deja fecha y mes de cobro Sin dato; nunca se copia la emisión ni la fecha actual.')],
    [text('Remesas'), text('La mera inclusión o envío no acredita cobro. Una devolución vigente prevalece sobre la marca ISP; no se presume recobro posterior.')],
    [text('Recobros'), text('Una devolución sólo deja de ser vigente por un recobro bancario posterior, vinculado a esa factura y por su importe completo. Una marca editable no basta.')],
    [text('Mensual'), text('Meses calendario de emisión, incluidos meses vacíos. El total conserva signos y céntimos; no es base imponible ni prueba de caja bancaria.')],
    [text('Grupo de clientes'), text(report.filters.grupo === 'DRAXTON'
      ? 'DRAXTON: censo empresarial, identificación fiscal y contratos acreditados. Incluye empresas del grupo sin Draxton en su nombre. No por nombres, series o conceptos parecidos.'
      : 'No se infieren grupos ni identidades por nombres parecidos. El filtro de cliente usa igualdad literal.')],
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
