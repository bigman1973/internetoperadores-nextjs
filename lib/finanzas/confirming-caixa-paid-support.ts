import { createHash } from 'node:crypto'
import type { ConfirmingParseResult } from './confirming-parser'

/** NOT a liquidation parser/import authority. A native-unrecognised original may
 * supply this complete content identity ONLY to look up an already validated C11.
 * No filename, archived OCR, month totals, reconstructed invoice table, inferred
 * fee or ambiguous label is accepted. Missing/unknown content stays unrecognised.
 */
export type CaixaPaidSupport = ConfirmingParseResult & {
  clasificacionCobroSolo: true
  clienteCifDocumental: 'B66605593' | 'B62926118'
}
const normalized = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase()
function labelled(rows: string[], labels: readonly string[]): string | null {
  const values: string[] = []
  for (let i = 0; i < rows.length; i++) {
    for (const label of labels) {
      const row = normalized(rows[i]), key = normalized(label)
      if (row === key || row === `${key}:`) values.push(rows[i + 1] ?? '')
      else if (row.startsWith(`${key}:`)) values.push(rows[i].slice(rows[i].indexOf(':') + 1).trim())
    }
  }
  return values.length === 1 && values[0] ? values[0] : null
}
function amount(value: string | null): number | null {
  if (!value || !/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}(?:\s*(?:EUR|€))?$/.test(value)) return null
  const cents = Number(value.replace(/\s*(?:EUR|€)$/, '').replace(/[.,]/g, ''))
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null
}
function day(value: string | null): string | null {
  if (!value) return null
  const m = /^(\d{2})[./-](\d{2})[./-](\d{4})$/.exec(value)
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : value
  if (!/^2026-\d{2}-\d{2}$/.test(iso)) return null
  const date = new Date(`${iso}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null
}
export function readCaixaPaidSupportContent(text: string, bytes: Buffer): CaixaPaidSupport | null {
  if (!text || text.length > 1024 * 1024) return null
  const content = normalized(text)
  if (!/\b(?:CAIXABANK|CAIXA BANK|LA CAIXA)\b/.test(content)
    || !/(?:LIQUIDACION|LIQUIDACIO|DETALLE DEL ANTICIPO|DETALL DE LA BESTRETA)/.test(content)
    || /(?:CESION|CESSIO|CESIO)\s+DE\s+CREDIT/.test(content)) return null
  const rows = text.split(/\r?\n/).map(row => row.trim()).filter(Boolean)
  const issuer = labelled(rows, ['Banco emisor', 'Entidad emisora', 'Emitido por', 'Banc emissor'])
  // Other receiving banks in the text are allowed only with an explicit Caixa issuer.
  if (issuer ? !['CAIXABANK', 'CAIXA BANK', 'LA CAIXA'].includes(normalized(issuer))
    : /\b(?:BBVA|SANTANDER|SABADELL|BANKINTER|ABANCA|UNICAJA)\b/.test(content)) return null
  const customer = labelled(rows, ['Cliente', 'Client'])
  const tax = labelled(rows, ['CIF cliente', 'NIF cliente', 'NIF client'])
  const clients: Record<string, CaixaPaidSupport['clienteCifDocumental']> = {
    'DRAXTON EUROPE&ASIA': 'B66605593', 'DRAXTON EUROPE & ASIA S.L.U.': 'B66605593',
    'DRAXTON POWERTRAIN & CHASSIS S.L.': 'B62926118',
  }
  const clienteCifDocumental = customer ? clients[normalized(customer)] : undefined
  if (!clienteCifDocumental || tax !== null && normalized(tax) !== clienteCifDocumental) return null
  const date = day(labelled(rows, ['Fecha liquidación', 'Data liquidació']))
  // Strict historical scope: never a fallback importer for newer/unknown formats.
  if (!date || date < '2026-01-01' || date > '2026-08-31') return null
  const account = labelled(rows, ['Cuenta de abono', 'Cuenta abono', "Compte d'abonament"])
  if (!account || !/^[A-Z]{2}\s*\d{2}(?:\s*\d){20}$/.test(account)) return null
  const nominal = amount(labelled(rows, ['Importe factura', 'Importe nominal', 'Total nominal']))
  const interest = amount(labelled(rows, ['Intereses', 'Interessos']))
  const commission = amount(labelled(rows, ['Comisiones', 'Comisión', 'Comissió']))
  const vat = amount(labelled(rows, ['IVA comisiones', 'IVA comisión', 'IVA comissió']))
  const net = amount(labelled(rows, ['Importe neto', 'Import net']))
  if (nominal === null || nominal <= 0 || interest === null || commission === null || vat === null || net === null || net <= 0
    || BigInt(nominal) - BigInt(interest) - BigInt(commission) - BigInt(vat) !== BigInt(net)) return null
  const deductionText = labelled(rows, ['Importe a deducir', 'Import a deduir'])
  const deduction = interest + commission + vat
  if (deductionText !== null && amount(deductionText) !== deduction) return null
  return { banco: 'CaixaBank', tipoDocumento: 'LIQUIDACION', clasificacionCobroSolo: true, clienteCifDocumental,
    sourceHash: createHash('sha256').update(bytes).digest('hex'), fechaLiquidacion: date, cuentaAbono: account,
    totalRemesa: nominal / 100, totalIntereses: interest / 100, totalComisiones: commission / 100,
    totalIvaComision: vat / 100, totalDeducir: deduction / 100, netoBancario: net / 100,
    lineas: [], cuadre: { estado: 'NO_VERIFICABLE' } }
}
