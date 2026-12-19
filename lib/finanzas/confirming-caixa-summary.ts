import type { ConfirmingParseResult } from './confirming-parser'

/** Two original portal summaries explicitly identified by Víctor. Neither the
 * filename nor the receiving account's bank identifies the document issuer. */
export type CaixaSummary = { clienteCif: 'B66605593'; numeroFacturas: 3 | 5 }
const cases = [
  { date: '02 sep 26', day: '02/09/2026', count: 3 as const, nominal: 1639579, interest: 20376, commission: 1090, vat: 229, net: 1617884 },
  { date: '05 oct 26', day: '05/10/2026', count: 5 as const, nominal: 1176353, interest: 13447, commission: 1671, vat: 351, net: 1160884 },
]
const tidy = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim()
function labelled(text: string, label: string): string | null {
  const rows = text.split(/\r?\n/).map(tidy).filter(Boolean)
  const found = rows.flatMap((row, i) => row.toUpperCase() === label.toUpperCase() ? [rows[i + 1] ?? ''] : [])
  return found.length === 1 ? found[0] : null
}
function cents(text: string | null): number | null {
  if (!text || !/^\d{1,3}(?:\.\d{3})*,\d{2}\s*€$|^\d+,\d{2}\s*€$/.test(text)) return null
  const [a, b] = text.replace(/\s*€$/, '').replace(/\./g, '').split(',')
  const result = Number(a) * 100 + Number(b)
  return Number.isSafeInteger(result) ? result : null
}
export function parseAuthorizedCaixaSummary(text: string, sourceHash?: string, nombreOriginal?: string): (ConfirmingParseResult & { resumenCaixa: CaixaSummary }) | null {
  if (!text || text.length > 1_000_000 || !/Consultar anticipos/i.test(text) || !/Detalle del anticipo/i.test(text)
    || /\b(?:BBVA|SABADELL|BANKINTER|ABANCA|UNICAJA)\b/i.test(text) || /(?:cesi[oó]n|cessi[oó])\s+de\s+cr[eé]dit/i.test(text)
    || /DRAX\s*\d{2}\s*\//i.test(text)) return null
  const customer = labelled(text, 'Cliente')
  if (customer?.replace(/\s/g, '').toUpperCase() !== 'DRAXTONEUROPE&ASIA') return null
  const date = labelled(text, 'Fecha liquidación'), requestDate = labelled(text, 'Fecha solicitud')
  const c = cases.find(c => date?.toLowerCase() === c.date && requestDate?.toLowerCase() === c.date && labelled(text, 'Nro facturas') === String(c.count))
  if (!c) return null
  const nominal = cents(labelled(text, 'Importe factura')), interest = cents(labelled(text, 'Intereses'))
  const commission = cents(labelled(text, 'Comisiones')), vat = cents(labelled(text, 'IVA comisiones')), net = cents(labelled(text, 'Importe neto'))
  if (nominal !== c.nominal || interest !== c.interest || commission !== c.commission || vat !== c.vat || net !== c.net
    || nominal - interest - commission - vat !== net) return null
  const account = labelled(text, 'Cuenta de abono')
  if (!account || !/^[A-Z]{2}\s*\d{2}(?:\s*\d){20}$/.test(account)) return null
  return { banco: 'CaixaBank', tipoDocumento: 'LIQUIDACION', sourceHash, nombreOriginal,
    resumenCaixa: { clienteCif: 'B66605593', numeroFacturas: c.count }, cliente: customer,
    fechaLiquidacion: c.day, fechaDocumento: c.day, cuentaAbono: account,
    totalRemesa: nominal / 100, totalIntereses: interest / 100, totalComisiones: commission / 100,
    totalIvaComision: vat / 100, netoBancario: net / 100, totalNeto: net / 100,
    cuadre: { estado: 'CUADRA', diferenciaCentimos: 0 }, lineas: [],
    procedencia: { documento: 'CAIXABANK_PDF', resumen: 'ETIQUETAS_PDF', lineas: 'NO_APLICA', netoBancario: 'ETIQUETA_PDF', ivaComision: 'ETIQUETA_PDF' } }
}
export type SummaryInvoice = { id: string; numero: string; fecha: string; nominalCentimos: number }
/** Enumerate exact identities, not distinct amounts. A bounded incomplete search
 * never proves uniqueness. The financial caller supplies fully unpaid invoices. */
export function findCaixaSummaryCombinations(invoices: readonly SummaryInvoice[], count: 3 | 5, nominal: number): { completas: boolean; alternativas: SummaryInvoice[][] } {
  if (invoices.length > 64 || !Number.isSafeInteger(nominal) || nominal <= 0
    || new Set(invoices.map(i => i.id)).size !== invoices.length
    || invoices.some(i => !i.id || !i.numero || !/^\d{4}-\d{2}-\d{2}$/.test(i.fecha) || !Number.isSafeInteger(i.nominalCentimos) || i.nominalCentimos <= 0)) return { completas: false, alternativas: [] }
  const rows = [...invoices].sort((a, b) => a.id.localeCompare(b.id)), alternatives: SummaryInvoice[][] = [], chosen: SummaryInvoice[] = []
  let states = 0, complete = true
  function visit(start: number, sum: number) {
    if (!complete) return
    if (++states > 250_000 || alternatives.length >= 2500) { complete = false; return }
    const left = count - chosen.length
    if (!left) { if (sum === nominal) alternatives.push([...chosen]); return }
    for (let i = start; i <= rows.length - left; i++) {
      const next = sum + rows[i].nominalCentimos
      if (next > nominal) continue
      chosen.push(rows[i]); visit(i + 1, next); chosen.pop()
      if (!complete) return
    }
  }
  visit(0, 0)
  return { completas: complete, alternativas: alternatives }
}
