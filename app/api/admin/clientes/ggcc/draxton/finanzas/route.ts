import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { assertFinanceRuntimeReady } from '@/lib/finanzas/finance-runtime-safety'
import { readBankInvoicingPopulation, type B7ReadDatabase } from '@/lib/finanzas/bank-invoicing-db'
import { buildPaidInvoicesReport } from '@/lib/finanzas/paid-invoices-report'
import { readPaidInvoiceCollectionEvidence } from '@/lib/finanzas/paid-invoices-collection-db'
import { readConfirmingPaidInvoiceEvidence } from '@/lib/finanzas/confirming-paid-evidence'
import { buildDraxtonFinanceReport, type DraxtonFiscalInvoice } from '@/lib/finanzas/draxton-finance-report'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    // Misma puerta de sesión de GGCC; sin rol, permiso ni proxy nuevo.
    if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401, headers })
    const actorId = Number(session.user?.id)
    if (!Number.isSafeInteger(actorId) || actorId <= 0) return NextResponse.json({ error: 'Usuario no activo.' }, { status: 403, headers })
    const query = new URL(request.url).searchParams
    const rawYear = query.get('year') ?? String(new Date().getFullYear())
    if (!/^20\d{2}$/.test(rawYear) || [...query.keys()].some(key => key !== 'year') || query.getAll('year').length > 1) return NextResponse.json({ error: 'Indica un año válido.' }, { status: 400, headers })
    const year = Number(rawYear)
    await assertFinanceRuntimeReady()
    const result = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      await assertFinanceRuntimeReady(tx)
      const actor = await tx.usuarioAdmin.findUnique({ where: { id: actorId }, select: { activo: true } })
      if (!actor?.activo) throw new Error('ACTOR_ADMIN_INACTIVO')
      const db: B7ReadDatabase = { $queryRawUnsafe<T>(sql: string): Promise<T> { return tx.$queryRawUnsafe<T>(sql) } }
      const population = await readBankInvoicingPopulation(db, { enabled: true, assertIsolatedStaging: () => assertFinanceRuntimeReady(tx) })
      const confirming = await readConfirmingPaidInvoiceEvidence(db)
      const evidence = await readPaidInvoiceCollectionEvidence(db, confirming)
      const report = buildPaidInvoicesReport(population, { grupo: 'DRAXTON', fechaEmisionDesdeISO: `${year}-01-01`, fechaEmisionHastaISO: `${year}-12-31` }, evidence)
      const ids = [...report.items, ...report.pendingItems, ...report.reviewItems, ...report.returnedItems].map(row => row.invoiceId)
      const rows = ids.length ? await tx.facturaEmitida.findMany({ where: { id: { in: ids } }, select: { id: true, numFactura: true, fecha: true, cliente: true, base: true, importeIva: true, total: true, estado: true }, take: 25001, orderBy: [{ fecha: 'asc' }, { id: 'asc' }] }) : []
      if (rows.length > 25000) throw new Error('DRAXTON_POPULATION_LIMIT')
      const fiscal: DraxtonFiscalInvoice[] = rows.map(row => ({ id: row.id, numero: row.numFactura, fecha: row.fecha.toISOString().slice(0, 10), cliente: row.cliente,
        baseText: String(row.base), ivaText: String(row.importeIva), totalText: String(row.total), estadoFiscal: row.estado }))
      return buildDraxtonFinanceReport(year, report, confirming, fiscal, population.bankCoverage)
    }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 60000 })
    return NextResponse.json(result, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'ACTOR_ADMIN_INACTIVO') return NextResponse.json({ error: 'Usuario no activo.' }, { status: 403, headers })
    return NextResponse.json({ error: 'No se pudo comprobar Finanzas Draxton. No se muestran ceros como si fueran datos verificados.' }, { status: 503, headers })
  }
}
