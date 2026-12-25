import type { M12Debt, M12Gap } from './types'

export const DEBT_CRITERION = 'Suma completa de totalPendiente positivo de las facturas locales vinculadas por id_cliente ISP, hasta hoy. No es saldo bancario. Antigüedad desde fecha de factura: esta fuente no registra vencimiento. No acredita cobertura completa de ISP.'

/** Corte por días civiles UTC de la fecha persistida @db.Date; tramos sin solapamiento. */
export function debtDateBands(today: Date): Array<{ etiqueta: string; gte?: Date; lt?: Date }> {
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())
  const cut = (days: number) => new Date(midnight - days * 86_400_000)
  return [
    { etiqueta: '0–30 días desde factura', gte: cut(30) },
    { etiqueta: '31–60 días desde factura', gte: cut(60), lt: cut(30) },
    { etiqueta: '61–90 días desde factura', gte: cut(90), lt: cut(60) },
    { etiqueta: 'Más de 90 días desde factura', lt: cut(90) },
  ]
}

export function unavailableM12Debt(reason: string): M12Debt {
  return { total: null, completa: false, criterio: reason, tramos: [] }
}

/** Ausencia local es una señal a revisar, jamás prueba de un periodo no facturado. */
export function m12InvoiceGaps(months: readonly string[], invoiced: readonly string[], from: string | null): M12Gap[] {
  if (!from) return []
  const existing = new Set(invoiced)
  return months.filter(month => month >= from.slice(0, 7) && !existing.has(month)).map(mes => ({
    mes, estado: 'REVISAR', descripcion: 'No consta factura local en este mes. Revisar cobertura de importación, periodicidad y contratos; no demuestra falta de facturación.',
  }))
}
