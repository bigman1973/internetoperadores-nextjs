import type { B7ReadDatabase } from './bank-invoicing-db'
import { exactSourceCents } from './bank-invoicing-core'
import {
  assessConfirmingLiquidationEvidence, CONFIRMING_LIQUIDATION_SCHEMA, isCivilDay,
  type ConfirmingLiquidationEvidence,
} from './confirming-liquidation-core'

export type ConfirmingPaidCoverage = 'PAID' | 'REVIEW' | 'UNAVAILABLE'
export interface ConfirmingPaidInvoiceEvidence {
  invoiceId: string
  coverage: ConfirmingPaidCoverage
  nominalCents: number | null
  paymentDateISO: string | null
  liquidations: { liquidationId: string; confirmingId: string; version: number; sourceHash: string }[]
  reasonCodes: string[]
}
export interface ConfirmingPaidInvoiceRead {
  invoices: ConfirmingPaidInvoiceEvidence[]
  coverage: 'AVAILABLE' | 'UNAVAILABLE'
  warningCodes: string[]
}
const MAX_ROWS = 25_000
const LIMIT = MAX_ROWS + 1
const TABLES_SQL = `SELECT to_regclass('public.liquidaciones_confirming_documentales')::text AS liquidations,
  to_regclass('public.documentos_liquidacion_confirming')::text AS documents,
  to_regclass('public.lineas_liquidacion_confirming')::text AS lines LIMIT 1`
const LATEST = `NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales newer
  WHERE newer.confirming_id = l.confirming_id AND newer.liquidacion_key = l.liquidacion_key AND newer.version > l.version LIMIT 1)`
const LIQUIDATIONS_SQL = `SELECT l.id::text AS id, l.confirming_id AS "confirmingId", l.liquidacion_key AS key, l.version,
  l.banco::text AS bank, l.tipo_documento::text AS type, l.estado_documental::text AS state,
  l.fecha_liquidacion::date::text AS date, CURRENT_DATE::text AS "asOf", l.cuenta_depositaria_id AS account,
  l.nominal_centimos AS nominal, l.intereses_centimos AS interest, l.comision_centimos AS commission,
  l.iva_comision_centimos AS vat, l.deduccion_total_centimos AS deduction, l.neto_bancario_centimos AS net,
  l.fuente_hash AS hash, l.fuente_snapshot AS snapshot
  FROM liquidaciones_confirming_documentales l JOIN facturas_recibidas fr ON fr.id = l.confirming_id
  WHERE ${LATEST} ORDER BY l.confirming_id, l.liquidacion_key, l.id LIMIT ${LIMIT}`
const DOCUMENTS_SQL = `SELECT d.liquidacion_id::text AS "liquidationId", d.factura_recibida_id AS "facturaRecibidaId",
  d.rol::text AS rol, d.hash_binario AS "hashBinario", d.procedencia::text AS procedencia,
  d.archivo_controlado_id AS "archivoControladoId", d.onedrive_drive_id AS "oneDriveDriveId",
  d.onedrive_item_id AS "oneDriveItemId", d.nombre_original AS "nombreOriginal",
  fr.id AS "liveDocumentId"
  FROM documentos_liquidacion_confirming d JOIN liquidaciones_confirming_documentales l ON l.id = d.liquidacion_id
  LEFT JOIN facturas_recibidas fr ON fr.id = d.factura_recibida_id
  WHERE ${LATEST} ORDER BY d.liquidacion_id, d.rol LIMIT ${LIMIT}`
const LINES_SQL = `SELECT x.liquidacion_id::text AS "liquidationId", x.confirming_linea_id AS "confirmingLineaId",
  x.factura_emitida_id AS "facturaEmitidaId", x.numero_factura AS "numeroFactura", x.nominal_centimos AS "nominalCentimos",
  x.fecha_emision::date::text AS "fechaEmision", x.fecha_vencimiento::date::text AS "fechaVencimiento",
  x.intereses_explicitos_centimos AS "interesesExplicitosCentimos", x.comision_explicita_centimos AS "comisionExplicitaCentimos",
  fe.id AS "liveInvoiceId", fe.num_factura AS "liveNumber", fe.fecha::date::text AS "liveDate", fe.total::text AS "liveTotal",
  fe.estado::text AS "liveState", f.total::text AS "ispTotal",
  (UPPER(TRIM(fe.cif)) IN ('B62926118','B66605593','CZ46962913') OR UPPER(TRIM(f.nif_cif)) IN ('B62926118','B66605593','CZ46962913')
    OR EXISTS (SELECT 1 FROM empresas_grupo_draxton eg JOIN clientes_web cw ON cw.id = eg.cliente_web_id WHERE cw.isp_gestion_id = f.id_cliente::text LIMIT 1)
    OR EXISTS (SELECT 1 FROM facturas_contratos_draxton fc JOIN contratos_draxton c ON c.id = fc.contrato_draxton_id WHERE fc.factura_id = f.id LIMIT 1)
    OR EXISTS (SELECT 1 FROM proyectos_contratos_draxton p JOIN contratos_draxton c ON c.id = p.contrato_draxton_id WHERE p.id = fe.proyecto_singular_id LIMIT 1)) AS draxton
  FROM lineas_liquidacion_confirming x JOIN liquidaciones_confirming_documentales l ON l.id = x.liquidacion_id
  LEFT JOIN facturas_emitidas fe ON fe.id = x.factura_emitida_id LEFT JOIN facturas f ON f.id = fe.factura_isp_id
  WHERE ${LATEST} ORDER BY x.liquidacion_id, x.id LIMIT ${LIMIT}`

type Root = { id: string; confirmingId: string; key: string; version: number; bank: string; type: string; state: string;
  date: string | null; asOf: string; account: string | null; nominal: number; interest: number; commission: number; vat: number;
  deduction: number | null; net: number; hash: string; snapshot: unknown }
type DocumentRow = ConfirmingLiquidationEvidence['documentos'][number] & { liquidationId: string; liveDocumentId: string | null }
type LineRow = ConfirmingLiquidationEvidence['lineas'][number] & { liquidationId: string; liveInvoiceId: string | null;
  liveNumber: string | null; liveDate: string | null; liveTotal: string | null; liveState: string | null; ispTotal: string | null; draxton: boolean }
function object(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { return null } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function checked<T>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new Error('CONFIRMING_PAID_READ_LIMIT')
  return rows
}
function commercialNumber(value: string | null): string {
  return (value ?? '').normalize('NFKC').trim().toLocaleUpperCase('es-ES').replace(/[\s\u00a0]+/g, '').replace(/[‐‑‒–—―]/g, '-')
}
function sameFields(a: Record<string, unknown>, b: Record<string, unknown>, fields: string[]): boolean {
  return fields.every(key => a[key] === b[key])
}

/** Caller owns the canonical guarded financial READ ONLY snapshot. No transaction,
 * client, env, parser, bank matching, writer or C9 monetary reinterpretation here.
 * Absence is UNAVAILABLE/null, never a fabricated zero or a pending debt claim. */
export async function readConfirmingPaidInvoiceEvidence(db: B7ReadDatabase): Promise<ConfirmingPaidInvoiceRead> {
  const tables = await db.$queryRawUnsafe<Record<string, string | null>[]>(TABLES_SQL)
  if (tables.length !== 1 || Object.values(tables[0]).length !== 3 || Object.values(tables[0]).some(value => !value)) {
    return { invoices: [], coverage: 'UNAVAILABLE', warningCodes: ['CONFIRMING_DOCUMENTAL_UNAVAILABLE'] }
  }
  const [roots, documents, lines] = await Promise.all([
    db.$queryRawUnsafe<Root[]>(LIQUIDATIONS_SQL).then(checked),
    db.$queryRawUnsafe<DocumentRow[]>(DOCUMENTS_SQL).then(checked),
    db.$queryRawUnsafe<LineRow[]>(LINES_SQL).then(checked),
  ])
  const linesByLiquidation = new Map<string, LineRow[]>()
  const documentsByLiquidation = new Map<string, DocumentRow[]>()
  for (const line of lines) {
    const bucket = linesByLiquidation.get(line.liquidationId) ?? []
    bucket.push(line)
    linesByLiquidation.set(line.liquidationId, bucket)
  }
  for (const doc of documents) {
    const bucket = documentsByLiquidation.get(doc.liquidationId) ?? []
    bucket.push(doc)
    documentsByLiquidation.set(doc.liquidationId, bucket)
  }
  const byInvoice = new Map<string, ConfirmingPaidInvoiceEvidence>()
  const candidates = new Map<string, { root: Root; line: LineRow; fingerprint: string }[]>()
  for (const root of roots) {
    const ownLines = linesByLiquidation.get(root.id) ?? []
    const ownDocs = documentsByLiquidation.get(root.id) ?? []
    const snapshot = object(root.snapshot)
    const snapDocs = Array.isArray(snapshot?.documentos) ? snapshot.documentos : []
    const snapLines = Array.isArray(snapshot?.lineas) ? snapshot.lineas : []
    const reasons: string[] = []
    if (!Number.isSafeInteger(root.version) || root.version < 1) reasons.push('CONFIRMING_VERSION_INVALID')
    if (!isCivilDay(root.asOf) || !isCivilDay(root.date) || root.date > root.asOf) reasons.push('CONFIRMING_LIQUIDATION_DATE_INVALID')
    const docsMatch = snapDocs.length === ownDocs.length && snapDocs.every(value => {
      const doc = object(value)
      return doc && ownDocs.filter(row => row.liveDocumentId === row.facturaRecibidaId && sameFields(doc, row as unknown as Record<string, unknown>,
        ['facturaRecibidaId','rol','hashBinario','procedencia','archivoControladoId','oneDriveDriveId','oneDriveItemId','nombreOriginal'])).length === 1
    })
    const linesMatch = snapLines.length === ownLines.length && snapLines.every(value => {
      const line = object(value)
      return line && ownLines.filter(row => sameFields(line, row as unknown as Record<string, unknown>,
        ['confirmingLineaId','facturaEmitidaId','numeroFactura','nominalCentimos','fechaEmision','fechaVencimiento','interesesExplicitosCentimos','comisionExplicitaCentimos'])).length === 1
    })
    if (!docsMatch || !linesMatch || snapshot?.schema !== CONFIRMING_LIQUIDATION_SCHEMA || snapshot?.liquidacionKey !== root.key
      || snapshot?.confirmingId !== root.confirmingId || snapshot?.sourceHash !== root.hash) reasons.push('CONFIRMING_RELATIONAL_SNAPSHOT_MISMATCH')
    if (!['BBVA','CAIXABANK'].includes(root.bank) || !['LIQUIDACION','AVISO_CESION'].includes(root.type)
      || !['CUADRA','REQUIERE_REVISION_DOCUMENTAL'].includes(root.state)) reasons.push('CONFIRMING_DOCUMENT_INVALID')
    const evidence = {
      id: root.key, confirmingId: root.confirmingId, banco: root.bank, tipoDocumento: root.type, estadoDocumental: root.state,
      fechaLiquidacion: root.date, cuentaDepositariaId: root.account, nominalCentimos: root.nominal, interesesCentimos: root.interest,
      comisionCentimos: root.commission, ivaComisionCentimos: root.vat, deduccionTotalCentimos: root.deduction,
      netoBancarioCentimos: root.net, documentos: snapDocs, lineas: snapLines, sourceHash: root.hash,
      ...(snapshot?.detalleFacturasEnPdf === true ? { detalleFacturasEnPdf: true as const } : {}),
      ...(snapshot?.pruebaCuenta !== undefined ? { pruebaCuenta: snapshot.pruebaCuenta } : {}),
    } as ConfirmingLiquidationEvidence
    try { reasons.push(...assessConfirmingLiquidationEvidence(evidence).bloqueos) } catch { reasons.push('CONFIRMING_SNAPSHOT_INVALID') }
    const identitiesValid = ownLines.every(line => line.liveInvoiceId === line.facturaEmitidaId
      && !!commercialNumber(line.numeroFactura) && commercialNumber(line.liveNumber) === commercialNumber(line.numeroFactura)
      && line.liveDate === line.fechaEmision && line.liveState !== 'ANULADA'
      && exactSourceCents(line.liveTotal) === line.nominalCentimos
      && (line.ispTotal === null || exactSourceCents(line.ispTotal) === line.nominalCentimos))
    if (!identitiesValid) reasons.push('CONFIRMING_INVOICE_FK_OR_NOMINAL_MISMATCH')
    for (const line of ownLines.filter(line => line.draxton === true)) {
      const entry = byInvoice.get(line.facturaEmitidaId) ?? { invoiceId: line.facturaEmitidaId, coverage: 'UNAVAILABLE' as const,
        nominalCents: null, paymentDateISO: null, liquidations: [], reasonCodes: [] }
      byInvoice.set(entry.invoiceId, entry)
      if (reasons.length) { entry.reasonCodes.push(...reasons); continue }
      // Duplicate archived imports can differ in local IDs, not documentary content.
      const fingerprint = JSON.stringify([root.date, root.bank, line.nominalCentimos,
        ownDocs.map(doc => [doc.rol, doc.hashBinario]).sort(), ownLines.map(x => [x.facturaEmitidaId,x.nominalCentimos]).sort()])
      const bucket = candidates.get(entry.invoiceId) ?? []
      bucket.push({ root, line, fingerprint }); candidates.set(entry.invoiceId, bucket)
    }
  }
  for (const entry of byInvoice.values()) {
    const choices = candidates.get(entry.invoiceId) ?? []
    // Una liquidación bancaria revocada sólo retira su soporte B4; la autoridad
    // documental C11 se valida arriba. Una fuente corrupta no se sortea con otra.
    // Por FK exacta, nominal y fecha iguales constituyen UN cobro aunque difieran
    // los PDFs o las otras facturas de las dos liquidaciones.
    const unique = new Map(choices.map(choice => [JSON.stringify([choice.root.date, choice.line.nominalCentimos]), choice]))
    if (entry.reasonCodes.length || unique.size !== 1) {
      entry.coverage = 'REVIEW'
      if (unique.size > 1) entry.reasonCodes.push('CONFIRMING_MULTIPLE_LIQUIDATIONS')
    } else {
      const choice = [...unique.values()][0]
      entry.coverage = 'PAID'; entry.nominalCents = choice.line.nominalCentimos; entry.paymentDateISO = choice.root.date
      entry.liquidations = choices.map(({ root }) => ({ liquidationId: root.id, confirmingId: root.confirmingId, version: root.version, sourceHash: root.hash }))
      if (new Set(choices.map(({ root }) => root.id)).size > 1) entry.reasonCodes.push('CONFIRMING_CONCORDANT_DOCUMENTS')
    }
    entry.reasonCodes = [...new Set(entry.reasonCodes)].sort()
  }
  return { invoices: [...byInvoice.values()].sort((a,b) => a.invoiceId.localeCompare(b.invoiceId)), coverage: 'AVAILABLE', warningCodes: [] }
}

/** Exact nominal by LIQUIDATION day, deduped invoice identity. No net or expenses. */
export function sumConfirmingPaidNominalByLiquidationDate(invoices: readonly ConfirmingPaidInvoiceEvidence[]):
  { fechaLiquidacionISO: string; nominalCents: number; invoiceCount: number }[] {
  const grouped = new Map<string, { nominal: bigint; count: number }>()
  const ids = new Set<string>()
  for (const invoice of invoices) {
    if (ids.has(invoice.invoiceId)) throw new Error('CONFIRMING_PAID_DUPLICATE_INVOICE')
    ids.add(invoice.invoiceId)
    if (invoice.coverage !== 'PAID') continue
    if (!isCivilDay(invoice.paymentDateISO) || !Number.isSafeInteger(invoice.nominalCents) || invoice.nominalCents! <= 0) throw new Error('CONFIRMING_PAID_INVALID_NOMINAL')
    const total = grouped.get(invoice.paymentDateISO) ?? { nominal: BigInt(0), count: 0 }
    total.nominal += BigInt(invoice.nominalCents!); total.count++; grouped.set(invoice.paymentDateISO, total)
  }
  return [...grouped].sort(([a],[b]) => a.localeCompare(b)).map(([date,total]) => {
    const nominalCents = Number(total.nominal)
    if (!Number.isSafeInteger(nominalCents)) throw new Error('CONFIRMING_PAID_SUM_OVERFLOW')
    return { fechaLiquidacionISO: date, nominalCents, invoiceCount: total.count }
  })
}
