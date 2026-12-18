import { createHash, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { findCaixaSummaryCombinations, type SummaryInvoice } from './confirming-caixa-summary'
import type { GraphItemWithPath } from './microsoft-graph'
import type { ConfirmingParseResult } from './confirming-parser'
import { validateConfirmingDocumentosFile, CONFIRMING_FILE_MAX_BYTES } from './confirming-documentos'
import { exactSourceCents } from './bank-invoicing-core'
import { PAID_INVOICES_DRAXTON_TAX_IDS } from './paid-invoices-collection-db'
import { assessConfirmingLiquidationEvidence, type ConfirmingLiquidationEvidence, type ConfirmingAccountProof } from './confirming-liquidation-core'
import {
  archivedAmountToCents, loadArchivedConfirmingLiquidation,
  type ArchivedConfirmingDocumentBinding, type ArchivedConfirmingInventoryRecord,
  type ExplicitLiquidationInvoiceBinding,
} from './confirming-liquidation-loader'
import { persistConfirmingLiquidationEvidenceTx } from './confirming-liquidation-persist'
import type { BuiltPaidInvoicesReport } from './paid-invoices-report'
import type { ConfirmingPaidInvoiceRead } from './confirming-paid-evidence'
import { readRegisteredConfirmingSupportPaid } from './confirming-registered-support'

/** Server-only, explicitly invoked WRITE service. No route, automatic sync or Graph mutation.
 * The authenticated canonical GGCC POST owns same-origin and signed impersonation policy.
 * actorId must be its live authenticated actor, never a body/query parameter.
 * Original files stay in their original drive/item/path. Only non-economic catalogue
 * sources and native C11 evidence/audit are inserted. No fee invoice or cost is created:
 * C11 already carries interest, commission and commission VAT for native cost readers.
 */
export type ConfirmingFolderInventory = Readonly<{
  library: { siteId: string; driveId: string }
  files: GraphItemWithPath[]
  folders: Array<{ path: string; status: 'DISPONIBLE' | 'NO_EXISTE'; archivos: number }>
}>
export type ConfirmingFolderImportResult = {
  carpetas: ConfirmingFolderInventory['folders']; leidos: number; importados: number; yaRegistrados: number
  pendientes: Array<{ nombre: string; ruta: string; motivo: string }>
  noLiquidaciones: Array<{ nombre: string; ruta: string; motivo: string }>
}
/** Optional parser contract: only a reference explicitly read from the CONTENT.
 * Never populate it from a filename, date, contract, nominal or bank name.
 * Missing references intentionally leave Caixa pairs pending.
 */
export type FolderConfirmingParse = ConfirmingParseResult & {
  documentReference?: string
  detalleFacturasPdfCompleto?: true
  clasificacionCobroSolo?: true
  clienteCifDocumental?: string
}
export type ConfirmingFolderImportTx = Pick<Prisma.TransactionClient,
  '$queryRaw' | '$queryRawUnsafe' | 'facturaRecibida' | 'usuarioAdmin' | 'permisoArea' | 'permisoUsuario' | 'auditoriaPermisosArea4'>
export type ConfirmingFolderImportPorts = Readonly<{
  list(): Promise<ConfirmingFolderInventory>
  download(driveId: string, itemId: string): Promise<Buffer>
  parse(bytes: Buffer, originalName: string): Promise<FolderConfirmingParse | null>
  /** Read-only native census/evidence/report in the caller's authorised snapshot. */
  readPaidReport(tx: ConfirmingFolderImportTx, from: string, through: string): Promise<{ report: BuiltPaidInvoicesReport; confirming: ConfirmingPaidInvoiceRead }>
  transaction<T>(work: (tx: ConfirmingFolderImportTx) => Promise<T>): Promise<T>
  authorize(tx: ConfirmingFolderImportTx, actorId: number): Promise<void>
}>
export class ConfirmingFolderImportError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message) }
}
function fail(code: string, message: string, status = 409): never { throw new ConfirmingFolderImportError(status, code, message) }
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const MAX_FILES = 1000
const MAX_INVOICES = 25000
const MAX_LINES = 10000
const MAX_TOTAL_BYTES = 128 * 1024 * 1024
const normalizeNumber = (value: string) => value.normalize('NFKC').trim().toLocaleUpperCase('es-ES').replace(/[\s\u00a0]+/g, '').replace(/[‐‑‒–—―]/g, '-')

function isoDay(value: string | undefined): string | null {
  if (!value) return null
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(value)
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : value
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}
function reference(parsed: FolderConfirmingParse): string | null {
  const ref = parsed.documentReference
  return typeof ref === 'string' && ref.length <= 160 && !/[\x00-\x1f\x7f]/.test(ref) && ref.trim()
    ? ref.normalize('NFKC').trim().toLocaleUpperCase('es-ES') : null
}
/** Full IBAN only, whitespace-normalized. No suffix, bank or alias fallback. */
export function normalizeConfirmingIban(value: string | undefined): string | null {
  if (!value) return null
  const iban = value.normalize('NFKC').replace(/\s/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return null
  const rotated = iban.slice(4) + iban.slice(0, 4)
  let remainder = 0
  for (const c of rotated) {
    const digits = /[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1 ? iban : null
}
function stableUuid(value: string): string {
  const h = sha(value)
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
}
function graphKey(drive: string, item: string) { return `graph:${sha(JSON.stringify([drive, item]))}` }

/** Defaults are lazy: importing this module does not connect to DB, call Graph or
 * inspect env. Tests supply ports and never need a live database or credentials. */
export const confirmingFolderImportPorts: ConfirmingFolderImportPorts = {
  async list() {
    const { listConfirmingFolderFiles } = await import('./confirming-folders')
    return listConfirmingFolderFiles()
  },
  async download(drive, item) { return (await import('./microsoft-graph')).downloadFile(drive, item) },
  async parse(bytes, name) {
    const native = await import('./confirming-parser')
    const parsed = await native.parseConfirmingFile(bytes, name)
    if (parsed || !Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from('%PDF-'))) return parsed
    const { readCaixaPaidSupportContent } = await import('./confirming-caixa-paid-support')
    return readCaixaPaidSupportContent((await native.extractConfirmingPdf(bytes)).text, bytes)
  },
  async readPaidReport(tx, from, through) {
    const { readBankInvoicingPopulation } = await import('./bank-invoicing-db')
    const { readPaidInvoiceCollectionEvidence } = await import('./paid-invoices-collection-db')
    const { buildPaidInvoicesReport } = await import('./paid-invoices-report')
    const { readConfirmingPaidInvoiceEvidence } = await import('./confirming-paid-evidence')
    const { assertFinanceRuntimeReady } = await import('./finance-runtime-safety')
    const population = await readBankInvoicingPopulation(tx, { enabled: true, assertIsolatedStaging: () => assertFinanceRuntimeReady(tx) })
    const confirming = await readConfirmingPaidInvoiceEvidence(tx)
    const evidence = await readPaidInvoiceCollectionEvidence(tx, confirming)
    return { confirming, report: buildPaidInvoicesReport(population, {
      grupo: 'DRAXTON', fechaEmisionDesdeISO: from, fechaEmisionHastaISO: through,
    }, evidence) }
  },
  async transaction(work) {
    const { default: prisma } = await import('@/lib/prisma')
    for (let attempt = 0; ; attempt++) {
      try {
        return await prisma.$transaction(tx => work(tx), {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 60000,
        })
      } catch (error) {
        if (attempt >= 2 || !error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2034') throw error
      }
    }
  },
  async authorize(tx, actorId) {
    // Existing native guard also verifies the transaction's actual database/user.
    // The canonical POST owns the deployment-read-only and impersonation gates.
    const { assertFinanceRuntimeReady } = await import('./finance-runtime-safety')
    await assertFinanceRuntimeReady(tx)
    await tx.$queryRaw(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} LIMIT 1 FOR SHARE`)
    const { requireB4ActorAccess } = await import('./reconciliation-auth')
    const access = await requireB4ActorAccess(actorId, 'escritura', tx)
    if (!access.ok) fail('PERMISO_REVOCADO', 'Sin permiso financiero de escritura.', 403)
    const { resolveLiveAdminPrincipal } = await import('@/lib/area4/live-admin')
    const { isArea4Owner } = await import('@/lib/area4/policy')
    const actor = await resolveLiveAdminPrincipal(tx, actorId)
    if (!actor || !isArea4Owner(actor)) fail('ACTOR_NO_PROPIETARIO', 'Esta importación requiere al propietario activo.', 403)
  },
}

type Prepared = {
  item: GraphItemWithPath; key: string; extension: 'pdf' | 'xls' | 'xlsx'; hash: string
  parsed: FolderConfirmingParse; record: ArchivedConfirmingInventoryRecord
}
type CurrentDocument = { hash: string; liquidacionId: string; rol: string; sourceHash: string; snapshot: Record<string, unknown>; state: string; type: string }
async function lockOriginals(tx: ConfirmingFolderImportTx, driveId: string, items: readonly { id: string }[]) {
  for (const id of [...new Set(items.map(i => i.id))].sort()) {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`confirming-original:${driveId}:${id}`},0))::text AS locked LIMIT 1`)
  }
}
async function currentDocument(tx: ConfirmingFolderImportTx, drive: string, item: string): Promise<CurrentDocument | null> {
  const rows = await tx.$queryRaw<CurrentDocument[]>(Prisma.sql`
    SELECT d.hash_binario AS hash,d.liquidacion_id::text AS "liquidacionId",d.rol::text AS rol
      ,l.fuente_hash AS "sourceHash",l.fuente_snapshot AS snapshot
      ,l.estado_documental::text AS state,l.tipo_documento::text AS type
    FROM documentos_liquidacion_confirming d
    JOIN liquidaciones_confirming_documentales l ON l.id=d.liquidacion_id
    WHERE d.onedrive_drive_id=${drive} AND d.onedrive_item_id=${item}
      AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales n
        WHERE n.confirming_id=l.confirming_id AND n.liquidacion_key=l.liquidacion_key AND n.version>l.version LIMIT 1)
    ORDER BY d.liquidacion_id LIMIT 3
  `)
  if (rows.length > 1) fail('ORIGINAL_C11_AMBIGUO', 'El original pertenece a varias evidencias vigentes; requiere revisión.')
  const row = rows[0]
  if (!row) return null
  const s = row.snapshot
  if (row.state !== 'CUADRA' || row.type !== 'LIQUIDACION' || !s || s.schema !== 'CONFIRMING_LIQUIDATION_DOCUMENTAL_V1' || s.sourceHash !== row.sourceHash) fail('C11_VIGENCIA_NO_VERIFICABLE', 'La evidencia C11 existente requiere revisión de integridad.')
  const summary = s.resumen as Record<string, unknown> | undefined
  const evidence = { ...s, ...summary, id: s.liquidacionKey, tipoDocumento: 'LIQUIDACION', estadoDocumental: 'CUADRA' } as unknown as ConfirmingLiquidationEvidence
  try {
    if (!assessConfirmingLiquidationEvidence(evidence).cuadroExacto) fail('C11_VIGENCIA_NO_VERIFICABLE', 'La evidencia C11 existente requiere revisión de integridad.')
  } catch { fail('C11_VIGENCIA_NO_VERIFICABLE', 'La evidencia C11 existente requiere revisión de integridad.') }
  if (!evidence.documentos.some(doc => doc.oneDriveDriveId === drive && doc.oneDriveItemId === item && doc.hashBinario === row.hash && doc.rol === row.rol)) fail('C11_VIGENCIA_NO_VERIFICABLE', 'La procedencia de la evidencia C11 no coincide con su original.')
  return row
}

export type ConfirmingInvoiceIdentity = { id: string; numero: string; fecha: string; totalText: string; draxton: boolean }
/** Same identity-only census as paid-invoices-collection-db (census, tax identity,
 * invoice-contract FK, singular-project FK). No group-name, invoice-series, fuzzy
 * client matching, FE payment state, ISP status, B7 or B4 is used as identity proof.
 * The canonical population is ALL FacturaEmitida, as in readBankInvoicingPopulation.
 */
async function readIdentityPopulation(tx: ConfirmingFolderImportTx): Promise<ConfirmingInvoiceIdentity[]> {
  const rows = await tx.$queryRaw<ConfirmingInvoiceIdentity[]>(Prisma.sql`
    SELECT fe.id,fe.num_factura AS numero,fe.fecha::date::text AS fecha,fe.total::text AS "totalText",
      (EXISTS (SELECT 1 FROM empresas_grupo_draxton eg JOIN clientes_web cw ON cw.id=eg.cliente_web_id
        WHERE cw.isp_gestion_id=f.id_cliente::text LIMIT 1)
       OR UPPER(TRIM(COALESCE(fe.cif,''))) IN (${Prisma.join([...PAID_INVOICES_DRAXTON_TAX_IDS])})
       OR UPPER(TRIM(COALESCE(f.nif_cif,''))) IN (${Prisma.join([...PAID_INVOICES_DRAXTON_TAX_IDS])})
       OR EXISTS (SELECT 1 FROM facturas_contratos_draxton fc JOIN contratos_draxton c ON c.id=fc.contrato_draxton_id
         WHERE fc.factura_id=f.id LIMIT 1)
       OR EXISTS (SELECT 1 FROM proyectos_contratos_draxton p JOIN contratos_draxton c ON c.id=p.contrato_draxton_id
         WHERE p.id=fe.proyecto_singular_id LIMIT 1)) AS draxton
    FROM facturas_emitidas fe LEFT JOIN facturas f ON f.id=fe.factura_isp_id
    ORDER BY fe.id LIMIT ${MAX_INVOICES + 1}
  `)
  if (rows.length > MAX_INVOICES) fail('CENSO_FACTURAS_INCOMPLETO', 'El censo supera el límite; no se busca sobre una población truncada.')
  return rows
}

export function resolveConfirmingInvoiceBindings(parsed: FolderConfirmingParse, population: readonly ConfirmingInvoiceIdentity[], liquidationDate: string): ExplicitLiquidationInvoiceBinding[] {
  if (!parsed.lineas.length || parsed.lineas.length > MAX_LINES) fail('DETALLE_FACTURAS_INCOMPLETO', 'Falta el detalle completo de facturas.')
  const seen = new Set<string>()
  return parsed.lineas.map(line => {
    const number = normalizeNumber(line.numFactura)
    const cents = archivedAmountToCents(line.importe)
    if (!number || seen.has(number)) fail('FACTURA_DOCUMENTAL_AMBIGUA', 'Hay números de factura repetidos en el documento.')
    seen.add(number)
    if (cents === null || cents <= 0) fail('NOMINAL_FACTURA_INVALIDO', 'El nominal documental no es positivo y exacto.')
    const matches = population.filter(invoice => invoice.draxton === true && normalizeNumber(invoice.numero) === number
      && exactSourceCents(invoice.totalText) === cents && isoDay(invoice.fecha) !== null && invoice.fecha <= liquidationDate)
    if (!matches.length) fail('FACTURA_EMITIDA_NO_RESUELTA', 'No existe identidad Draxton exacta por número, nominal y emisión no posterior a liquidación.')
    if (matches.length !== 1) fail('FACTURA_EMITIDA_AMBIGUA', 'Más de una factura cumple la identidad documental exacta.')
    // Native persistence currently rechecks literal canonical numbers. Do not
    // rewrite a parser line or source document to make that check pass.
    if (matches[0].numero !== line.numFactura) fail('NUMERO_CANONICO_DIFIERE', 'La identidad normalizada es única pero el número literal difiere; requiere revisión nativa.')
    return { facturaEmitidaId: matches[0].id, numeroFactura: matches[0].numero, confirmingLineaId: null, fechaEmisionRegistrada: matches[0].fecha }
  })
}
export async function resolveConfirmingFolderAccount(tx: ConfirmingFolderImportTx, parsed: FolderConfirmingParse): Promise<{ id: string; pruebaCuenta?: ConfirmingAccountProof }> {
  const iban = normalizeConfirmingIban(parsed.cuentaAbono)
  if (!iban) fail('CUENTA_ABONO_NO_EXPLICITA', 'El documento no declara un IBAN completo y válido de la cuenta de abono.')
  const accounts = await tx.$queryRaw<Array<{ id: string; iban: string }>>(Prisma.sql`
    SELECT id,iban FROM cuentas_bancarias WHERE activa=true ORDER BY id LIMIT 1001 FOR KEY SHARE
  `)
  if (accounts.length > 1000) fail('CUENTAS_INCOMPLETAS', 'La población de cuentas activas supera el límite seguro.')
  const matches = accounts.filter(account => normalizeConfirmingIban(account.iban) === iban)
  if (matches.length === 1) return { id: matches[0].id }
  if (matches.length > 1) fail('CUENTA_ABONO_NO_RESUELTA', 'El IBAN documental no identifica una única cuenta activa; no se infiere por banco o sufijo.')
  const date = isoDay(parsed.fechaLiquidacion), nominal = archivedAmountToCents(parsed.totalRemesa), net = archivedAmountToCents(parsed.netoBancario)
  // Víctor authorises all BBVA liquidations of this same documented account on
  // 19/12. The full audited IBAN and exact October deposit below still prove it;
  // never resolve by suffix, bank name, a guessed contract or a changed account.
  const authorized = parsed.banco === 'BBVA' && /^ES\d{2}0182\d{16}$/.test(iban) && date !== null && nominal !== null && nominal > 0 && net !== null && net > 0
  if (!authorized) fail('CUENTA_ABONO_NO_RESUELTA', 'El IBAN documental no identifica una única cuenta activa; no se infiere por banco o sufijo.')
  // Existing audited full IBAN + the exact real October deposit prove account
  // identity only. No global IBAN correction, bank-name match or movement update.
  const rows = await tx.$queryRaw<Array<{ cuentaId: string; auditoriaId: string; movimientoId: string }>>(Prisma.sql`
    SELECT c.id AS "cuentaId",a.id::text AS "auditoriaId",m.id AS "movimientoId"
    FROM auditorias_correccion_cuenta_bancaria a JOIN cuentas_bancarias c ON c.id=a.cuenta_id AND c.activa=true
    JOIN movimientos_bancarios m ON m.cuenta_id=c.id
    WHERE a.iban_nuevo=${iban} AND a.iban_anterior<>a.iban_nuevo AND c.banco='BBVA'
      AND a.actor_id=3 AND a.usuario_efectivo_id=3
      AND a.idempotency_key='victor-authorized-bbva-20261027-102359'
      AND m.fecha_operacion::date='2026-10-07'::date AND m.fecha_valor::date='2026-10-07'::date
      AND m.importe::text::numeric=18379.60 AND m.duplicado_de_id IS NULL
      AND m.concepto='ANTICIPS CONFIRMING - DRAXTON POWERTRAIN CHASSIS S.'
    ORDER BY a.id,m.id LIMIT 3 FOR KEY SHARE OF a,c,m
  `)
  if (rows.length !== 1) fail('CUENTA_ABONO_NO_RESUELTA', 'No hay una única auditoría de IBAN y un abono BBVA exacto que acrediten la cuenta.')
  return { id: rows[0].cuentaId, pruebaCuenta: { schema: 'CONFIRMING_BBVA_ACCOUNT_PROOF_V1', metodo: 'AUDITORIA_IBAN_Y_ABONO_EXACTO',
    cuentaId: rows[0].cuentaId, auditoriaId: rows[0].auditoriaId, movimientoId: rows[0].movimientoId,
    ibanDocumental: iban, fechaAbono: '2026-10-07', netoAbonoCentimos: 1837960 } }
}

export async function readCaixaSummaryAlternatives(tx: ConfirmingFolderImportTx, parsed: FolderConfirmingParse,
  readPaidReport = confirmingFolderImportPorts.readPaidReport): Promise<string> {
  const summary = parsed.resumenCaixa, date = isoDay(parsed.fechaLiquidacion), nominal = archivedAmountToCents(parsed.totalRemesa)
  if (!summary || !date || nominal === null) fail('RESUMEN_CAIXA_INVALIDO', 'El resumen Caixa no declara sus datos completos.')
  const { report, confirming } = await readPaidReport(tx, '2026-01-01', date)
  if (confirming.coverage !== 'AVAILABLE') fail('C11_NO_DISPONIBLE', 'No se puede comprobar la ausencia de liquidaciones vigentes.')
  const unpaid = new Set([...(report.pendingItems ?? []), ...(report.reviewItems ?? [])].filter(row => row.paidDocumentaryCents === 0).map(row => row.invoiceId))
  const rows = await tx.$queryRaw<Array<{ id: string; numero: string; fecha: string; totalText: string; hasC11: boolean }>>(Prisma.sql`
    SELECT fe.id,fe.num_factura AS numero,fe.fecha::date::text AS fecha,fe.total::text AS "totalText",
      EXISTS (SELECT 1 FROM lineas_liquidacion_confirming x JOIN liquidaciones_confirming_documentales l ON l.id=x.liquidacion_id
        WHERE x.factura_emitida_id=fe.id AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales n
          WHERE n.confirming_id=l.confirming_id AND n.liquidacion_key=l.liquidacion_key AND n.version>l.version LIMIT 1) LIMIT 1) AS "hasC11"
    FROM facturas_emitidas fe LEFT JOIN facturas f ON f.id=fe.factura_isp_id
    WHERE UPPER(TRIM(COALESCE(NULLIF(TRIM(fe.cif),''),f.nif_cif,'')))=${summary.clienteCif}
      AND fe.fecha::date<=${date}::date AND fe.estado::text<>'ANULADA'
    ORDER BY fe.id LIMIT 25001
  `)
  if (rows.length > MAX_INVOICES) fail('CENSO_FACTURAS_INCOMPLETO', 'El censo fiscal supera el límite; no se busca en una lista parcial.')
  const candidates: SummaryInvoice[] = []
  for (const row of rows.filter(row => unpaid.has(row.id) && row.hasC11 === false)) {
    const amount = exactSourceCents(row.totalText)
    if (amount === null || amount <= 0) fail('NOMINAL_NO_VERIFICABLE', 'Una factura pendiente carece de nominal exacto.')
    candidates.push({ id: row.id, numero: row.numero, fecha: row.fecha, nominalCentimos: amount })
  }
  const found = findCaixaSummaryCombinations(candidates, summary.numeroFacturas, nominal)
  const missingDetail = 'Falta saber qué facturas son: Lorena debe bajar el detalle de CaixaBank'
  const alternatives = found.alternativas.map((rows, i) => `${i + 1}: ${rows.map(row => row.numero).join(' + ')}`).join('; ')
  if (!found.completas) return `La búsqueda exacta no se ha podido completar. ${missingDetail}.${alternatives ? ` Combinaciones encontradas (lista incompleta): ${alternatives}.` : ''}`
  if (!found.alternativas.length) return `No hay una combinación exacta de facturas pendientes de Draxton Europe&Asia. ${missingDetail}.`
  return found.alternativas.length > 1
    ? `Hay ${found.alternativas.length} combinaciones exactas de ${summary.numeroFacturas} facturas pendientes. No se ha marcado ningún cobro. ${missingDetail}. Alternativas: ${alternatives}.`
    : `Hay una combinación exacta identificada por importe (${alternatives}), pendiente de incorporar su procedencia documental. No se ha marcado ningún cobro. ${missingDetail}.`
}

async function checkedExistingSource(tx: ConfirmingFolderImportTx, drive: string, file: Prepared) {
  const rows = await tx.$queryRaw<Array<{ id: string; drive: string | null; path: string | null; currentPath: string | null; nature: string; metadata: string | null }>>(Prisma.sql`
    SELECT id,onedrive_drive_id AS drive,archivo_onedrive AS path,onedrive_ruta_actual AS "currentPath",
      naturaleza_documento::text AS nature,datos_ocr_raw AS metadata
    FROM facturas_recibidas WHERE onedrive_item_id=${file.item.id} ORDER BY id LIMIT 2 FOR UPDATE
  `)
  if (rows.length > 1) fail('SOPORTE_ORIGINAL_AMBIGUO', 'La identidad Graph no identifica un soporte único.')
  const existing = rows[0]
  if (existing && (existing.drive !== drive && !(existing.drive === null && [existing.path, existing.currentPath].includes(file.item.fullPath)))) {
    fail('SOPORTE_BIBLIOTECA_CONFLICTIVA', 'El soporte existente pertenece a otra biblioteca o carece de procedencia verificable.')
  }
  if (existing && existing.nature !== 'SOPORTE_CONFIRMING_CLIENTE') {
    fail('SOPORTE_NO_MONETARIO_REQUIERE_REVISION', 'El original ya existe con otra naturaleza; no se reescriben importes ni se reclasifica silenciosamente.')
  }
  if (existing?.metadata) {
    let metadata: unknown
    try { metadata = JSON.parse(existing.metadata) } catch { metadata = null }
    if (metadata && typeof metadata === 'object' && 'schema' in metadata && metadata.schema === 'CONFIRMING_FOLDER_SOURCE_V1'
      && 'sha256' in metadata && metadata.sha256 !== file.hash) fail('ORIGINAL_MODIFICADO', 'El original ha cambiado desde su registro; no se sobrescribe su hash.')
  }
  return existing
}
async function sourceBinding(tx: ConfirmingFolderImportTx, drive: string, file: Prepared): Promise<ArchivedConfirmingDocumentBinding> {
  const existing = await checkedExistingSource(tx, drive, file)
  const id = existing?.id ?? randomUUID()
  if (!existing) {
    // Required legacy numeric fields are structural placeholders ONLY. Nature,
    // non-deductible VAT and incomplete OCR explicitly exclude supplier economics.
    await tx.facturaRecibida.create({ data: {
      id, proveedor: file.parsed.banco, fecha: new Date(`${isoDay(file.parsed.fechaLiquidacion) ?? new Date().toISOString().slice(0,10)}T00:00:00Z`),
      base: 0, tipoIva: 0, importeIva: 0, total: 0, estado: 'PENDIENTE_REVISION',
      naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE',
      concepto: 'Original confirming de cliente; soporte no monetario. Sin gasto, compra ni cobro generado.',
      archivoOneDrive: file.item.fullPath, oneDriveRutaActual: file.item.fullPath,
      oneDriveDriveId: drive, oneDriveItemId: file.item.id, carpetaOrigen: file.item.folderPath,
      estadoCarpeta: 'CONFIRMING', ocrCompletado: false, deducibleIva: false,
      datosOcrRaw: JSON.stringify({ schema: 'CONFIRMING_FOLDER_SOURCE_V1', sha256: file.hash, driveId: drive, itemId: file.item.id }),
    } })
  }
  return { inventarioKey: file.key, facturaRecibidaId: id,
    archivoControladoId: `original:${sha(JSON.stringify([drive, file.item.id, file.hash]))}`,
    oneDriveDriveId: drive, oneDriveItemId: file.item.id }
}
const REASONS: Readonly<Record<string, string>> = {
  FORMATO_NO_ADMITIDO: 'Este archivo no es PDF, XLS ni XLSX.',
  CONFIRMING_FILE_LIMIT: 'El archivo debe estar completo y ocupar como máximo 4 MiB.',
  CONFIRMING_FILE_HEADER_INVALID: 'El contenido binario no corresponde al formato declarado.',
  FORMATO_NO_RECONOCIDO_POR_CONTENIDO: 'El contenido no se reconoce como un documento confirming compatible.',
  ORIGINAL_MODIFICADO: 'El contenido del original ha cambiado desde su registro. Requiere revisión; no se ha sobrescrito.',
  HASH_BINARIO_NO_COINCIDE: 'La huella del parser no coincide con los bytes originales descargados.',
  NO_ES_LIQUIDACION: 'Aviso de cesión de créditos: no es una liquidación.',
  DETALLE_FACTURAS_CONSUMIDO: 'Detalle de facturas utilizado como soporte de una liquidación; no cuenta como otra liquidación.',
  DETALLE_FACTURAS_YA_REGISTRADO: 'Detalle de facturas de una liquidación ya registrada; no cuenta como otra liquidación.',
  DETALLE_FACTURAS_YA_COBRADAS: 'Detalle ya registrado: todas sus facturas están completamente cobradas según identidad y nominal exactos del informe nativo; no genera otra liquidación ni cobro.',
  PDF_LIQUIDACION_DUPLICADO_VERIFICADO: 'PDF duplicado de la misma liquidación vigente, con identidad completa y huellas originales verificadas; no cuenta otra vez.',
  AVISO_CESION_NO_ES_LIQUIDACION: 'Es un aviso de cesión de créditos, no una liquidación.',
  DETALLE_SIN_PAREJA_LIQUIDACION_IMPORTADA: 'Es un detalle de facturas sin liquidación asociada de forma inequívoca.',
  DOCUMENTO_NO_ES_LIQUIDACION: 'El contenido no acredita una liquidación bancaria.',
  IVA_COMISION_AUSENTE: 'Falta el IVA de comisión explícito. No se calcula por diferencia ni porcentaje.',
  LIQUIDACION_ARCHIVADA_NO_CUADRA: 'Faltan conceptos explícitos o el documento no cuadra al céntimo.',
  EVIDENCIA_LIQUIDACION_INVALIDA: 'El detalle y los importes no cumplen el cuadre documental completo.',
}
function simpleReason(code: string): string { return REASONS[code] ?? 'No se pudo completar la lectura o importación. Requiere revisión.' }
function pendingReason(error: unknown): string {
  if (error instanceof ConfirmingFolderImportError) return error.message
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return simpleReason(error.code)
  return simpleReason('LECTURA_O_IMPORTACION_NO_COMPLETADA')
}
function rethrowFatal(error: unknown): void {
  if (error instanceof ConfirmingFolderImportError && (error.status >= 500 || error.status === 403)) throw error
  if (error instanceof Error && /^(STAGING_ISOLATION_REQUIRED|FINANCE_RUNTIME_)/.test(error.message)) throw error
}

/** Classification ONLY. Explicit invoice numbers come from parsed content; the
 * complete nominal must equal their sum, and EVERY resolved invoice must occur
 * once among the canonical report's fully paid rows. No month/filename inference,
 * paid-panel flag, partial receipt, source creation or account creation is used.
 * Without invoice detail, only a live validated C11 with the SAME full financial
 * identity can prove the document. A summary amount combination is never proof.
 */
async function isCaixaAlreadyPaid(tx: ConfirmingFolderImportTx, drive: string, principal: Prepared,
  readPaidReport: ConfirmingFolderImportPorts['readPaidReport']): Promise<boolean> {
  const parsed = principal.parsed
  // XLS detail may declare no liquidation day. Today bounds the native census,
  // not a fabricated settlement date; the report proves the actual collection.
  const date = isoDay(parsed.fechaLiquidacion) ?? (parsed.tipoDocumento === 'DETALLE_FACTURAS' ? new Date().toISOString().slice(0, 10) : null)
  const nominal = archivedAmountToCents(parsed.totalRemesa)
  if (!date || nominal === null || nominal <= 0) return false
  await checkedExistingSource(tx, drive, principal)
  if (parsed.lineas.length) {
    const bindings = resolveConfirmingInvoiceBindings(parsed, await readIdentityPopulation(tx), date)
    const amounts = parsed.lineas.map(line => archivedAmountToCents(line.importe)!)
    if (amounts.reduce((sum, amount) => sum + BigInt(amount), BigInt(0)) !== BigInt(nominal)) return false
    const from = bindings.map(binding => binding.fechaEmisionRegistrada!).sort()[0]
    const { report } = await readPaidReport(tx, from, date)
    return bindings.every((binding, i) => {
      const rows = report.items.filter(row => row.invoiceId === binding.facturaEmitidaId)
      return rows.length === 1 && rows[0].numFactura === binding.numeroFactura
        && rows[0].fechaEmisionISO.slice(0, 10) === binding.fechaEmisionRegistrada
        && rows[0].targetCents === amounts[i] && rows[0].paidDocumentaryCents === amounts[i]
        && rows[0].remainingCents === 0 && rows[0].paymentState === 'COBRADA_CALCULADA'
        && ![...report.pendingItems, ...report.reviewItems, ...report.returnedItems].some(row => row.invoiceId === binding.facturaEmitidaId)
    })
  }
  const iban = normalizeConfirmingIban(parsed.cuentaAbono)
  const interest = archivedAmountToCents(parsed.totalIntereses), commission = archivedAmountToCents(parsed.totalComisiones)
  const vat = archivedAmountToCents(parsed.totalIvaComision), net = archivedAmountToCents(parsed.netoBancario)
  if (!iban || interest === null || commission === null || vat === null || net === null
    || interest < 0 || commission < 0 || vat < 0 || net <= 0
    || BigInt(nominal) - BigInt(interest) - BigInt(commission) - BigInt(vat) !== BigInt(net)) return false
  const deduction = interest + commission + vat
  if (parsed.totalDeducir !== undefined && archivedAmountToCents(parsed.totalDeducir) !== deduction) return false
  const { report, confirming } = await readPaidReport(tx, '0001-01-01', date)
  if (confirming.coverage !== 'AVAILABLE') return false
  const validIds = new Set(confirming.invoices.filter(row => row.coverage === 'PAID').flatMap(row => row.liquidations.map(root => root.liquidationId)))
  if (!validIds.size) return false
  const summary = parsed.resumenCaixa
  const customerTax = summary?.clienteCif ?? parsed.clienteCifDocumental
  const rows = await tx.$queryRaw<Array<{ id: string; sourceHash: string; snapshot: Record<string, unknown>; iban: string }>>(Prisma.sql`
    SELECT l.id::text AS id,l.fuente_hash AS "sourceHash",l.fuente_snapshot AS snapshot,c.iban
    FROM liquidaciones_confirming_documentales l JOIN cuentas_bancarias c ON c.id=l.cuenta_depositaria_id AND c.activa=true
    WHERE l.banco::text='CAIXABANK' AND l.tipo_documento::text='LIQUIDACION' AND l.estado_documental::text='CUADRA'
      AND l.fecha_liquidacion::date=${date}::date AND l.nominal_centimos=${nominal}
      AND l.intereses_centimos=${interest} AND l.comision_centimos=${commission} AND l.iva_comision_centimos=${vat}
      AND l.neto_bancario_centimos=${net} AND (l.deduccion_total_centimos IS NULL OR l.deduccion_total_centimos=${deduction})
      AND NOT EXISTS (SELECT 1 FROM liquidaciones_confirming_documentales n
        WHERE n.confirming_id=l.confirming_id AND n.liquidacion_key=l.liquidacion_key AND n.version>l.version LIMIT 1)
      ${customerTax ? Prisma.sql`AND NOT EXISTS (SELECT 1 FROM lineas_liquidacion_confirming x
        JOIN facturas_emitidas fe ON fe.id=x.factura_emitida_id LEFT JOIN facturas f ON f.id=fe.factura_isp_id
        WHERE x.liquidacion_id=l.id AND UPPER(TRIM(COALESCE(NULLIF(TRIM(fe.cif),''),f.nif_cif,''))) IS DISTINCT FROM ${customerTax} LIMIT 1)` : Prisma.empty}
    ORDER BY l.id LIMIT ${MAX_INVOICES + 1}
  `)
  if (rows.length > MAX_INVOICES) fail('CENSO_C11_INCOMPLETO', 'La población C11 supera el límite seguro.')
  const matches = rows.filter(root => {
    if (!validIds.has(root.id) || normalizeConfirmingIban(root.iban) !== iban
      || root.snapshot?.sourceHash !== root.sourceHash) return false
    const lines = root.snapshot.lineas as ConfirmingLiquidationEvidence['lineas'] | undefined
    if (!Array.isArray(lines) || !lines.length || summary && lines.length !== summary.numeroFacturas) return false
    return lines.every(line => {
      const proof = confirming.invoices.filter(invoice => invoice.invoiceId === line.facturaEmitidaId)
      const paid = report.items.filter(invoice => invoice.invoiceId === line.facturaEmitidaId)
      return proof.length === 1 && proof[0].coverage === 'PAID' && proof[0].nominalCents === line.nominalCentimos
        && proof[0].paymentDateISO === date && proof[0].liquidations.some(item => item.liquidationId === root.id && item.sourceHash === root.sourceHash)
        && paid.length === 1 && paid[0].numFactura === line.numeroFactura && paid[0].targetCents === line.nominalCentimos
        && paid[0].paidDocumentaryCents === line.nominalCentimos && paid[0].remainingCents === 0
        && ![...report.pendingItems, ...report.reviewItems, ...report.returnedItems].some(item => item.invoiceId === line.facturaEmitidaId)
    })
  })
  return matches.length === 1
}

/** Authorised server code may inject its already resolved library/files via list.
 * Neither file IDs, paths, bank, account nor invoice bindings are accepted from UI.
 * Files are processed sequentially; each C11 bundle is atomic and Serializable.
 * leidos counts successfully downloaded, byte-validated originals, including replays;
 * importados/yaRegistrados count principal liquidations (not detail XLS or fees).
 */
export async function importConfirmingFolders(input: { actorId: number }, ports: ConfirmingFolderImportPorts = confirmingFolderImportPorts): Promise<ConfirmingFolderImportResult> {
  const actorId = input?.actorId
  if (!Number.isSafeInteger(actorId) || actorId <= 0) fail('ACTOR_INVALIDO', 'Actor autenticado no válido.', 403)
  await ports.transaction(tx => ports.authorize(tx, actorId))
  const inventory = await ports.list()
  if (!inventory.library.siteId || !inventory.library.driveId || inventory.files.length > MAX_FILES) fail('INVENTARIO_INCOMPLETO', 'No se admite un inventario incompleto o sin biblioteca controlada.')
  const result: ConfirmingFolderImportResult = { carpetas: inventory.folders, leidos: 0, importados: 0, yaRegistrados: 0, pendientes: [], noLiquidaciones: [] }
  const prepared: Prepared[] = []
  const drive = inventory.library.driveId
  const seenItems = new Set<string>()
  let bytesRead = 0
  const originalHashes = new Map<string, string>()
  const replays: Array<{ item: GraphItemWithPath; current: CurrentDocument }> = []
  let registeredPaidRead: ReturnType<ConfirmingFolderImportPorts['readPaidReport']> | undefined
  const readRegisteredPaid: ConfirmingFolderImportPorts['readPaidReport'] = async (tx, _from, _through) => {
    registeredPaidRead ??= ports.readPaidReport(tx, '2026-01-01', new Date().toISOString().slice(0, 10))
    return registeredPaidRead
  }
  const pending = (item: GraphItemWithPath, reason: string) => result.pendientes.push({ nombre: item.name, ruta: item.fullPath, motivo: /^[A-Z][A-Z0-9_]+$/.test(reason) ? simpleReason(reason) : reason })
  const nonLiquidation = (item: GraphItemWithPath, code: string) => result.noLiquidaciones.push({ nombre: item.name, ruta: item.fullPath, motivo: simpleReason(code) })
  // Result classification only: no new binary/financial deduplication or audit writes.
  const verifiedReplay = (current: CurrentDocument) => {
    const sources = current.snapshot.documentos as ConfirmingLiquidationEvidence['documentos']
    return sources.every(doc => doc.oneDriveDriveId === drive && doc.oneDriveItemId !== null
      && originalHashes.get(doc.oneDriveItemId) === doc.hashBinario)
  }
  for (const item of [...inventory.files].sort((a,b) => a.fullPath.localeCompare(b.fullPath))) {
    if (seenItems.has(item.id)) continue // Parent roots may overlap recursively.
    seenItems.add(item.id)
    try {
      if (!item.id || !item.name || !item.fullPath || !item.folderPath || item.parentReference?.driveId && item.parentReference.driveId !== drive) fail('ORIGINAL_GRAPH_INVALIDO', 'Procedencia Graph incompleta o de otra biblioteca.')
      const extension = /\.(pdf|xls|xlsx)$/i.exec(item.name)?.[1].toLowerCase() as Prepared['extension'] | undefined
      if (!extension) { pending(item, 'FORMATO_NO_ADMITIDO'); continue }
      if (typeof item.size === 'number' && item.size > CONFIRMING_FILE_MAX_BYTES) { pending(item, 'CONFIRMING_FILE_LIMIT'); continue }
      const bytes = await ports.download(drive, item.id)
      bytesRead += bytes.length
      if (bytesRead > MAX_TOTAL_BYTES) fail('INVENTARIO_BYTES_LIMIT', 'El inventario supera el límite de lectura por acción.', 503)
      validateConfirmingDocumentosFile({ nombre: item.name, extension, bytes })
      result.leidos++
      const hash = sha(bytes)
      originalHashes.set(item.id, hash)
      const existing = await ports.transaction(async tx => {
        await ports.authorize(tx, actorId)
        await lockOriginals(tx, drive, [item])
        const current = await currentDocument(tx, drive, item.id)
        return { current, paid: current ? false : await readRegisteredConfirmingSupportPaid(tx, item, hash, readRegisteredPaid) }
      })
      const current = existing.current
      if (current) {
        if (current.hash !== hash) pending(item, 'ORIGINAL_MODIFICADO')
        else replays.push({ item, current })
        continue
      }
      if (existing.paid) { result.yaRegistrados++; continue }
      // Native parser gets the ORIGINAL name, never a fabricated dispatch name.
      // A standalone byte array avoids pdf-parse's pooled backing-buffer behaviour.
      const parsed = await ports.parse(extension === 'pdf' ? new Uint8Array(bytes) as unknown as Buffer : bytes, item.name)
      if (!parsed) { pending(item, 'FORMATO_NO_RECONOCIDO_POR_CONTENIDO'); continue }
      if (parsed.sourceHash !== hash) fail('HASH_BINARIO_NO_COINCIDE', 'La huella del parser no coincide con los bytes descargados.')
      if (!Array.isArray(parsed.lineas) || parsed.lineas.length > MAX_LINES) fail('DETALLE_FACTURAS_INCOMPLETO', 'Detalle ausente o demasiado grande.')
      const key = graphKey(drive, item.id)
      // Explicit allowlist: no rawText, debug text, inferred values or reparsing.
      const record: ArchivedConfirmingInventoryRecord = { key, nombre: item.name, extension, sha256: hash, status: 'PARSED', parsed: {
        banco: parsed.banco, tipoDocumento: parsed.tipoDocumento ?? 'NO_CLASIFICADO', sourceHash: hash,
        fechaLiquidacion: parsed.fechaLiquidacion, totalRemesa: parsed.totalRemesa, netoBancario: parsed.netoBancario,
        ...(parsed.detalleFacturasPdfCompleto === true ? { detalleFacturasPdfCompleto: true as const } : {}),
        totalIntereses: parsed.totalIntereses, totalComisiones: parsed.totalComisiones, totalIvaComision: parsed.totalIvaComision,
        totalDeducir: parsed.totalDeducir, cuadre: parsed.cuadre,
        lineas: parsed.lineas.map(line => ({ numFactura: line.numFactura, importe: line.importe, intereses: line.intereses,
          comision: line.comision, fechaFactura: line.fechaFactura, fechaPago: line.fechaPago, fechaVencimiento: line.fechaVencimiento })),
      } }
      prepared.push({ item, key, extension, hash, parsed, record })
    } catch (error) { rethrowFatal(error); pending(item, pendingReason(error)) }
  }
  const countedReplayLiquidations = new Set<string>()
  for (const replay of replays) {
    if (!verifiedReplay(replay.current)) {
      pending(replay.item, 'No se han verificado todos los originales de esta liquidación con sus huellas vigentes. Requiere revisión.')
      continue
    }
    if (replay.current.rol === 'DETALLE_FACTURAS_XLS') {
      nonLiquidation(replay.item, 'DETALLE_FACTURAS_YA_REGISTRADO')
    } else if (replay.current.rol === 'LIQUIDACION_PDF') {
      // currentDocument checked full Graph identity, original hash and valid C11.
      // Equal filenames, DEA/DPC, dates or amounts never prove a duplicate.
      if (countedReplayLiquidations.has(replay.current.liquidacionId)) nonLiquidation(replay.item, 'PDF_LIQUIDACION_DUPLICADO_VERIFICADO')
      else { countedReplayLiquidations.add(replay.current.liquidacionId); result.yaRegistrados++ }
    } else pending(replay.item, 'El rol del original en la liquidación vigente requiere revisión.')
  }
  const consumedDetails = new Set<string>()
  const paidClassification = new Map<string, { paid: boolean; error?: unknown }>()
  const caixaFiles = prepared.filter(file => file.parsed.banco === 'CaixaBank'
    && (file.extension === 'pdf' && file.parsed.tipoDocumento === 'LIQUIDACION' || file.parsed.tipoDocumento === 'DETALLE_FACTURAS'))
  if (caixaFiles.length) await ports.transaction(async tx => {
    // One native read per action, in THIS authorised Serializable snapshot only.
    // Classification never writes; each original retains live authorisation,
    // lock/current-source checks. Imports below use their own revalidated TX.
    let paidRead: ReturnType<ConfirmingFolderImportPorts['readPaidReport']> | undefined
    const readPaid: ConfirmingFolderImportPorts['readPaidReport'] = async (_tx, _from, _through) => {
      paidRead ??= ports.readPaidReport(tx, '2026-01-01', new Date().toISOString().slice(0, 10))
      return paidRead
    }
    for (const file of caixaFiles) {
      await ports.authorize(tx, actorId)
      await lockOriginals(tx, drive, [file.item])
      try {
        const current = await currentDocument(tx, drive, file.item.id)
        if (current) fail('ORIGINAL_C11_YA_UTILIZADO', 'El original acaba de registrarse en C11; requiere verificar de nuevo todos sus originales.')
        paidClassification.set(file.key, { paid: await isCaixaAlreadyPaid(tx, drive, file, readPaid) })
      } catch (error) { rethrowFatal(error); paidClassification.set(file.key, { paid: false, error }) }
    }
  })
  for (const principal of prepared.filter(file => file.extension === 'pdf' && file.parsed.tipoDocumento === 'LIQUIDACION')) {
    try {
      if (principal.parsed.banco === 'CaixaBank') {
        const classification = paidClassification.get(principal.key)!
        if (classification.error) throw classification.error
        if (classification.paid) { result.yaRegistrados++; continue }
      }
      if (principal.parsed.clasificacionCobroSolo === true) {
        pending(principal.item, 'El contenido histórico no tiene una liquidación C11 vigente con identidad financiera exacta y cobro completo acreditado. Requiere revisión; no se importa con este formato.')
        continue
      }
      if (principal.parsed.resumenCaixa) {
        const reason = await ports.transaction(async tx => {
          await ports.authorize(tx, actorId)
          await lockOriginals(tx, drive, [principal.item])
          await resolveConfirmingFolderAccount(tx, principal.parsed)
          return readCaixaSummaryAlternatives(tx, principal.parsed, ports.readPaidReport)
        })
        pending(principal.item, reason)
        continue
      }
      let detail: Prepared | null = null
      if (principal.parsed.banco === 'CaixaBank' && !(principal.parsed.detalleFacturasPdfCompleto === true && principal.parsed.lineas.length > 0)) {
        const ref = reference(principal.parsed)
        const principals = prepared.filter(file => file.extension === 'pdf' && file.parsed.tipoDocumento === 'LIQUIDACION' && file.parsed.banco === 'CaixaBank' && ref !== null && reference(file.parsed) === ref)
        const details = prepared.filter(file => file.extension !== 'pdf' && file.parsed.tipoDocumento === 'DETALLE_FACTURAS' && file.parsed.banco === 'CaixaBank' && ref !== null && reference(file.parsed) === ref)
        if (principals.length !== 1 || details.length !== 1) {
          fail(ref ? 'PAREJA_CAIXA_NO_UNICA' : 'REFERENCIA_OPERACION_CAIXA_AUSENTE', 'No hay una pareja PDF/XLS única con referencia explícita compartida.')
        }
        detail = details[0]
      }
      const bundle = detail ? [principal, detail] : [principal]
      const imported = await ports.transaction(async tx => {
        await ports.authorize(tx, actorId)
        await lockOriginals(tx, drive, bundle.map(file => file.item))
        const current = await Promise.all(bundle.map(file => currentDocument(tx, drive, file.item.id)))
        if (current.some((row,i) => row && row.hash !== bundle[i].hash)) fail('ORIGINAL_MODIFICADO', 'Un original cambió; se requiere revisión documental, no sobrescritura.')
        if (current.every(Boolean) && new Set(current.map(row => row!.liquidacionId)).size === 1) return true
        if (current.some(Boolean)) fail('ORIGINAL_C11_YA_UTILIZADO', 'Una fuente ya pertenece a otra evidencia vigente; no se reutiliza silenciosamente.')
        const date = isoDay(principal.parsed.fechaLiquidacion)
        if (!date) fail('FECHA_LIQUIDACION_AUSENTE', 'La liquidación requiere fecha explícita válida.')
        const account = await resolveConfirmingFolderAccount(tx, principal.parsed)
        const bindings = resolveConfirmingInvoiceBindings((detail ?? principal).parsed, await readIdentityPopulation(tx), date)
        const source = await sourceBinding(tx, drive, principal)
        const detailSource = detail ? await sourceBinding(tx, drive, detail) : null
        const loaded = loadArchivedConfirmingLiquidation({ inventory: bundle.map(file => file.record), manifest: {
          liquidacionKey: principal.key, confirmingId: source.facturaRecibidaId,
          banco: principal.parsed.banco === 'BBVA' ? 'BBVA' : 'CAIXABANK', cuentaDepositariaId: account.id,
          ...(account.pruebaCuenta ? { pruebaCuenta: account.pruebaCuenta } : {}),
          documentoPrincipal: source, detalleFacturasXls: detailSource, bindings,
        } })
        const persisted = await persistConfirmingLiquidationEvidenceTx(tx, { actorRealId: actorId, actorEfectivoId: actorId,
          idempotencyKey: stableUuid(JSON.stringify(['CONFIRMING_FOLDER_IMPORT_V1', actorId, ...bundle.map(file => [file.key, file.hash])])), evidence: loaded.evidence })
        return persisted.existente || persisted.idempotente
      })
      if (detail) consumedDetails.add(detail.key)
      if (imported) result.yaRegistrados++; else result.importados++
    } catch (error) { rethrowFatal(error); pending(principal.item, pendingReason(error)) }
  }
  for (const file of prepared) {
    if (file.parsed.tipoDocumento === 'LIQUIDACION' && file.extension === 'pdf') continue
    if (consumedDetails.has(file.key)) nonLiquidation(file.item, 'DETALLE_FACTURAS_CONSUMIDO')
    else if (file.parsed.tipoDocumento === 'AVISO_CESION') nonLiquidation(file.item, 'NO_ES_LIQUIDACION')
    else if (file.parsed.banco === 'CaixaBank' && file.parsed.tipoDocumento === 'DETALLE_FACTURAS') {
      try {
        const classification = paidClassification.get(file.key)!
        if (classification.error) throw classification.error
        if (classification.paid) nonLiquidation(file.item, 'DETALLE_FACTURAS_YA_COBRADAS')
        else pending(file.item, 'DETALLE_SIN_PAREJA_LIQUIDACION_IMPORTADA')
      } catch (error) { rethrowFatal(error); pending(file.item, pendingReason(error)) }
    }
    else pending(file.item, file.parsed.tipoDocumento === 'DETALLE_FACTURAS' ? 'DETALLE_SIN_PAREJA_LIQUIDACION_IMPORTADA' : 'DOCUMENTO_NO_ES_LIQUIDACION')
  }
  return result
}
