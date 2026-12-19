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
export const runtime = 'nodejs'
export const maxDuration = 180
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
      const rows = ids.length ? await tx.facturaEmitida.findMany({ where: { id: { in: ids } }, select: { id: true, numFactura: true, fecha: true, fechaVencimiento: true, cliente: true, base: true, importeIva: true, total: true, estado: true }, take: 25001, orderBy: [{ fecha: 'asc' }, { id: 'asc' }] }) : []
      if (rows.length > 25000) throw new Error('DRAXTON_POPULATION_LIMIT')
      const fiscal: DraxtonFiscalInvoice[] = rows.map(row => ({ id: row.id, numero: row.numFactura, fecha: row.fecha.toISOString().slice(0, 10), cliente: row.cliente,
        fechaVencimiento: row.fechaVencimiento?.toISOString().slice(0, 10) ?? null,
        baseText: String(row.base), ivaText: String(row.importeIva), totalText: String(row.total), estadoFiscal: row.estado }))
      return buildDraxtonFinanceReport(year, report, confirming, fiscal, population.bankCoverage)
    }, { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 60000 })
    return NextResponse.json(result, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'ACTOR_ADMIN_INACTIVO') return NextResponse.json({ error: 'Usuario no activo.' }, { status: 403, headers })
    return NextResponse.json({ error: 'No se pudo comprobar Finanzas Draxton. No se muestran ceros como si fueran datos verificados.' }, { status: 503, headers })
  }
}

/** Importación explícita de originales existentes. El GET de la pantalla sigue
 * siendo de sólo lectura; no se aceptan archivos, evidencias o rutas del cliente. */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.userType !== 'admin') return NextResponse.json({ error: 'Inicia sesión como administrador.' }, { status: 401, headers })
    if (session.impersonation || request.headers.has('x-io-impersonation-context')) return NextResponse.json({ error: 'Sal de «Actuar como» para leer e incorporar liquidaciones.' }, { status: 403, headers })
    if (request.nextUrl.protocol !== 'https:' || request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'Origen no válido.' }, { status: 403, headers })
    if (request.nextUrl.search) return NextResponse.json({ error: 'Esta acción no admite parámetros.' }, { status: 400, headers })
    const [{ requireB4FinanceAccess }, { resolveLiveAdminPrincipal }, { isArea4Owner }, { readJsonLimited }] = await Promise.all([
      import('@/lib/finanzas/reconciliation-auth'), import('@/lib/area4/live-admin'), import('@/lib/area4/policy'), import('@/lib/finanzas/sync-jobs/api-guards'),
    ])
    const access = await requireB4FinanceAccess('escritura', session)
    if ('response' in access) return access.response
    const principal = await resolveLiveAdminPrincipal(prisma, access.actor.id)
    if (!principal || !isArea4Owner(principal)) return NextResponse.json({ error: 'Esta lectura e incorporación está reservada al propietario administrador.' }, { status: 403, headers })
    if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') return NextResponse.json({ error: 'Este despliegue está en modo de sólo lectura.' }, { status: 403, headers })
    const body = await readJsonLimited(request, 256)
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || (body as { action?: unknown }).action !== 'leer_liquidaciones_onedrive') return NextResponse.json({ error: 'Acción no válida. Las rutas y los documentos se resuelven en el servidor.' }, { status: 400, headers })
    await assertFinanceRuntimeReady()
    const { importConfirmingFolders } = await import('@/lib/finanzas/confirming-folder-import')
    return NextResponse.json(await importConfirmingFolders({ actorId: access.actor.id }), { headers })
  } catch (error) {
    const { HttpGuardError } = await import('@/lib/finanzas/sync-jobs/api-guards')
    if (error instanceof HttpGuardError) return NextResponse.json({ error: 'Solicitud de lectura no válida.' }, { status: error.status, headers })
    return NextResponse.json({ error: 'No se pudo completar la lectura de liquidaciones. Consulta los datos antes de repetir: una lectura incompleta no acredita todos los cobros.' }, { status: 503, headers })
  }
}
