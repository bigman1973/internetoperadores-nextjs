import { Prisma } from '@prisma/client'
import type { GraphItemWithPath } from './microsoft-graph'
import type { ConfirmingFolderImportTx, ConfirmingFolderImportPorts } from './confirming-folder-import'
import type { ConfirmingLiquidationEvidence } from './confirming-liquidation-core'

type PaidRead = Awaited<ReturnType<ConfirmingFolderImportPorts['readPaidReport']>>
export type RegisteredConfirmingRoot = { id: string; sourceHash: string; snapshot: Record<string, unknown> }

/** Classification only: the native reader validates C11; every invoice must also
 * remain fully paid in the canonical report. This never creates a payment/cost. */
export function registeredConfirmingRootIsPaid(root: RegisteredConfirmingRoot, { report, confirming }: PaidRead): boolean {
  if (confirming.coverage !== 'AVAILABLE' || root.snapshot?.sourceHash !== root.sourceHash) return false
  const lines = root.snapshot.lineas as ConfirmingLiquidationEvidence['lineas'] | undefined
  if (!Array.isArray(lines) || !lines.length) return false
  return lines.every(line => {
    const native = confirming.invoices.filter(row => row.invoiceId === line.facturaEmitidaId)
    const paid = report.items.filter(row => row.invoiceId === line.facturaEmitidaId)
    return native.length === 1 && native[0].coverage === 'PAID' && native[0].nominalCents === line.nominalCentimos
      && native[0].liquidations.some(row => row.liquidationId === root.id && row.sourceHash === root.sourceHash)
      && paid.length === 1 && paid[0].numFactura === line.numeroFactura && paid[0].targetCents === line.nominalCentimos
      && paid[0].paidDocumentaryCents === line.nominalCentimos && paid[0].remainingCents === 0
      && ![...report.pendingItems, ...report.reviewItems, ...report.returnedItems].some(row => row.invoiceId === line.facturaEmitidaId)
  })
}

/** The exact legacy summaries expressly identified by Víctor on 19/12. A name
 * alone is NOT authority: the original must already exist and its month's Caixa
 * liquidations must all be validated and fully paid. No general month fallback,
 * no September/October inference, no new document imported by this exception. */
export function authorizedHistoricalCaixaSummaryMonth(name: string): string | null {
  const match = /^Confirming CaixaBank-Santander(?: DEA)? (MAYO|JUNIO|JULIO) 2026\.pdf$/i.exec(name.normalize('NFKC').trim())
  const month: Record<string, string> = { MAYO: '05', JUNIO: '06', JULIO: '07' }
  return match ? `2026-${month[match[1].toUpperCase()]}` : null
}

export async function readRegisteredConfirmingSupportPaid(tx: ConfirmingFolderImportTx, item: GraphItemWithPath,
  binaryHash: string, readPaid: ConfirmingFolderImportPorts['readPaidReport']): Promise<boolean> {
  const sources = await tx.$queryRaw<Array<{ id: string; metadata: string | null }>>(Prisma.sql`
    SELECT id,datos_ocr_raw AS metadata FROM facturas_recibidas
    WHERE onedrive_item_id=${item.id}
      OR (onedrive_item_id IS NULL AND (archivo_onedrive=${item.fullPath} OR onedrive_ruta_actual=${item.fullPath}))
    ORDER BY id LIMIT 2 FOR KEY SHARE
  `)
  const month = authorizedHistoricalCaixaSummaryMonth(item.name)
  if (sources.length > 1 || !sources.length && !month) return false
  // Nature/drive mismatch may prevent an IMPORT, not an informational replay of
  // already paid invoices. Do not rewrite the source to make those checks pass.
  if (sources[0]?.metadata) {
    let metadata: Record<string, unknown> | null = null
    try { metadata = JSON.parse(sources[0].metadata) } catch { /* legacy OCR is not payment proof */ }
    if (metadata?.schema === 'CONFIRMING_FOLDER_SOURCE_V1' && metadata.sha256 !== binaryHash) return false
  }
  const roots = sources.length ? await tx.$queryRaw<RegisteredConfirmingRoot[]>(Prisma.sql`
    SELECT l.id::text AS id,l.fuente_hash AS "sourceHash",l.fuente_snapshot AS snapshot
    FROM liquidaciones_confirming_documentales l
    WHERE l.estado_documental::text='CUADRA' AND l.tipo_documento::text='LIQUIDACION'
      AND (l.confirming_id=${sources[0].id} OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(l.fuente_snapshot->'documentos') doc
        WHERE doc->>'facturaRecibidaId'=${sources[0].id} LIMIT 1))
      AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales n
        WHERE n.confirming_id=l.confirming_id AND n.liquidacion_key=l.liquidacion_key AND n.version>l.version LIMIT 1)
    ORDER BY l.id LIMIT 1001
  `) : []
  if (roots.length > 1000) return false
  if (roots.length) {
    const proof = await readPaid(tx, '2026-01-01', new Date().toISOString().slice(0, 10))
    return roots.every(root => registeredConfirmingRootIsPaid(root, proof))
  }
  if (!month) return false
  const monthlyRoots = await tx.$queryRaw<RegisteredConfirmingRoot[]>(Prisma.sql`
    SELECT l.id::text AS id,l.fuente_hash AS "sourceHash",l.fuente_snapshot AS snapshot
    FROM liquidaciones_confirming_documentales l
    WHERE l.banco::text='CAIXABANK' AND l.estado_documental::text='CUADRA' AND l.tipo_documento::text='LIQUIDACION'
      AND to_char(l.fecha_liquidacion,'YYYY-MM')=${month}
      AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales n
        WHERE n.confirming_id=l.confirming_id AND n.liquidacion_key=l.liquidacion_key AND n.version>l.version LIMIT 1)
    ORDER BY l.id LIMIT 1001
  `)
  if (!monthlyRoots.length || monthlyRoots.length > 1000) return false
  const proof = await readPaid(tx, '2026-01-01', new Date().toISOString().slice(0, 10))
  return monthlyRoots.every(root => registeredConfirmingRootIsPaid(root, proof))
}
