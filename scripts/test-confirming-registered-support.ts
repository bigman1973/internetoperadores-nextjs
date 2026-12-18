import assert from 'node:assert/strict'
import test from 'node:test'
import { authorizedHistoricalCaixaSummaryMonth, registeredConfirmingRootIsPaid, type RegisteredConfirmingRoot } from '../lib/finanzas/confirming-registered-support'

for (const [name, month] of [
  ['Confirming CaixaBank-Santander MAYO 2026.pdf', '2026-05'],
  ['Confirming CaixaBank-Santander DEA JUNIO 2026.pdf', '2026-06'],
  ['Confirming CaixaBank-Santander DEA JULIO 2026.pdf', '2026-07'],
  ['Confirming CaixaBank-Santander SEPTIEMBRE 2026.pdf', null],
  ['Confirming CaixaBank-Santander OCTUBRE 2026.pdf', null],
  ['Confirming CaixaBank-Santander MAYO 2027.pdf', null],
  ['unrelated MAYO 2026.pdf', null],
] as const) test(`authorized historical summary: ${name}`, () => assert.equal(authorizedHistoricalCaixaSummaryMonth(name), month))

const root: RegisteredConfirmingRoot = { id: 'root', sourceHash: 'h', snapshot: { sourceHash: 'h', lineas: [{ facturaEmitidaId: 'invoice', numeroFactura: 'SYN/1', nominalCentimos: 10000 }] } }
function proof() {
  return { confirming: { coverage: 'AVAILABLE', invoices: [{ invoiceId: 'invoice', coverage: 'PAID', nominalCents: 10000, liquidations: [{ liquidationId: 'root', sourceHash: 'h' }] }] },
    report: { items: [{ invoiceId: 'invoice', numFactura: 'SYN/1', targetCents: 10000, paidDocumentaryCents: 10000, remainingCents: 0 }], pendingItems: [], reviewItems: [], returnedItems: [] } }
}
const check = (r: RegisteredConfirmingRoot, p: ReturnType<typeof proof>) => registeredConfirmingRootIsPaid(r, p as unknown as Parameters<typeof registeredConfirmingRootIsPaid>[1])
test('native registered root and canonical full payment classify without modifying inputs', () => {
  const p = proof(), before = structuredClone({ root, p }); assert.equal(check(root, p), true); assert.deepEqual({ root, p }, before)
})
for (const change of ['unavailable', 'partial', 'pending', 'review', 'returned', 'wrong-root', 'wrong-hash', 'wrong-nominal', 'wrong-number', 'duplicate'] as const) test(`registered support rejects ${change}`, () => {
  const p = proof(), r = structuredClone(root)
  if (change === 'unavailable') p.confirming.coverage = 'UNAVAILABLE'
  if (change === 'partial') p.report.items[0].paidDocumentaryCents = 9999
  if (['pending', 'review', 'returned'].includes(change)) (p.report[`${change}Items` as 'pendingItems'] as unknown[]).push({ invoiceId: 'invoice' })
  if (change === 'wrong-root') p.confirming.invoices[0].liquidations[0].liquidationId = 'other'
  if (change === 'wrong-hash') r.snapshot.sourceHash = 'other'
  if (change === 'wrong-nominal') p.confirming.invoices[0].nominalCents = 9999
  if (change === 'wrong-number') p.report.items[0].numFactura = 'SYN/2'
  if (change === 'duplicate') p.report.items.push({ ...p.report.items[0] })
  assert.equal(check(r, p), false)
})
