import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import {
  canonicalEasyCollectionsJson,
  easyCollectionFingerprint,
  parseEasyCollectionLines,
  type EasyCollectionFingerprintInput,
} from './easy-collections-core'
import { literal as m8LiteralReference, m8CivilDate, m8ExplicitBankDifferences, m8PartyKey, type M8Proposal } from './easy-collections-matching'
import { normalizarReferenciaLiteral } from './reconciliation-proposals'
import { referenciasEmitidasComposicionCompatible } from './conciliar-issued-reference-core'
import { B6ProposalServiceError, readPropuestasFacturaM8Tx } from './reconciliation-proposals-db'

/** Physical query size only; there is no discovery-universe ceiling. */
const DISCOVERY_PAGE_SIZE = 200
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SOURCE = 'M8_DIRECTAS_DERIVADAS_V1'
type ReadM8 = Awaited<ReturnType<typeof readPropuestasFacturaM8Tx>>
type BankDiscovery = { id: string; concepto: string; referencia: string | null; infoAdicional: string | null }
type DirectDiscovery = { id: string; numFactura: string }
type Composition = { facturaEmitidaId: string; numFactura: string; cliente: string; importeCentimos: number; vencimiento: string | null }
type Candidate = EasyCollectionFingerprintInput & { facturaEmitidaId: string; composicion: readonly Composition[]; explicacion: string; fingerprint: string }
type Existing = { id: string; movimientoId: string; movimientoParId: string | null; fingerprint: string; importeMovimientoCentimos: number | bigint;
  metodo: string; nivel: string; estadoPropuesto: string; motivoNoRequiere: string | null; lineas: unknown; composicion: unknown }
export type ConciliarDirectDiagnostic = Readonly<{ code: string; facturaEmitidaId?: string; movimientoId?: string; residualCentimos?: number | null }>
/** A source-only display seam, NOT a persisted proposal or confirmation token.
 * Parent may show it on a native non-selectable review row after G7 rebuild;
 * neither a proposal UUID/fingerprint nor a made-up DIFFERENCE exists here. */
export type ConciliarDirectReviewSource = Readonly<{
  kind: 'M8_DIRECTA_REVISION'
  code: 'M8_RESIDUAL_SIN_PUENTE_NATIVO'
  facturaEmitidaId: string
  movimientoId: string
  fechaBanco: string
  fechaFactura: string
  numeroFactura: string
  cliente: string
  importeBancoCentimos: number
  importeFacturaCentimos: number
  capacidadPendienteCentimos: number
  residualCentimos: number
  seleccionable: false
}>
export type ConciliarDirectMaterializationStats = {
  generationId: string | null
  generationCreated: boolean
  /** Unique SQL-superset IDs scanned, including batched candidates pruned by the native literal predicate. */
  referencesRead: number
  m8Reads: number
  inserted: number
  reviews: number
  conflicts: number
  existing: number
  blockers: string[]
  diagnostics: ConciliarDirectDiagnostic[]
  reviewSources: ConciliarDirectReviewSource[]
}
export class ConciliarDirectMaterializationError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly details?: ConciliarDirectMaterializationStats) { super(message) }
}
const bankText = (row: Pick<BankDiscovery, 'concepto'> & Partial<Pick<BankDiscovery, 'referencia' | 'infoAdicional'>>) => [row.concepto, row.referencia ?? '', row.infoAdicional ?? ''].join('\n')
// Exactly M8's published superset: NFKC is applied by the caller, then the same
// ECMAScript whitespace set plus slash is removed. This never decides identity.
function compactSql(value: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`regexp_replace(${value}, ${'[/ \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'}, '', 'g')`
}
function review(stats: ConciliarDirectMaterializationStats, diagnostic: ConciliarDirectDiagnostic) {
  // One diagnostic per FI/movement/code; co-cited invoice reads cannot multiply
  // a residual review. Identifiers are server source IDs, never public names.
  const key = (item: ConciliarDirectDiagnostic) => `${item.movimientoId ?? item.facturaEmitidaId}:${item.code}`
  if (!stats.diagnostics.some(item => key(item) === key(diagnostic))) stats.diagnostics.push(diagnostic)
}
function block(stats: ConciliarDirectMaterializationStats, code: string): never {
  if (!stats.blockers.includes(code)) stats.blockers.push(code)
  stats.reviews = new Set(stats.diagnostics.map(item => item.movimientoId ?? item.facturaEmitidaId).filter(Boolean)).size
  // Fatal completeness/runtime failures must abort a caller that only consumes
  // aggregate statistics. Preservable proposal conflicts never call this helper.
  throw new ConciliarDirectMaterializationError(409, code, 'No se ha podido verificar el universo completo de propuestas directas M8; no se materializa una selección parcial.', stats)
}
/** Each scope reaches an empty terminal page in the caller's SAME snapshot.
 * C collation/UUID order is checked as UTF-8 bytes, not locale-dependent JS order.
 * Duplicates inside a scope are corrupt; overlap BETWEEN discovery scopes is
 * expected and is deduplicated globally before the single native read per FI. */
async function readKeyset<T extends { id: string }>(
  tx: Prisma.TransactionClient, stats: ConciliarDirectMaterializationStats,
  kind: 'BANCOS' | 'REFERENCIAS' | 'CONFLICTOS', query: (cursor: string | null) => Prisma.Sql,
): Promise<T[]> {
  return readKeysetPages(stats, kind, cursor => tx.$queryRaw<T[]>(query(cursor)))
}
async function readKeysetPages<T extends { id: string }>(
  stats: ConciliarDirectMaterializationStats, kind: 'BANCOS' | 'REFERENCIAS' | 'CONFLICTOS',
  readPage: (cursor: string | null) => Promise<T[]>,
): Promise<T[]> {
  const rows: T[] = [], seen = new Set<string>()
  let cursor: string | null = null
  for (;;) {
    const page = await readPage(cursor)
    if (!Array.isArray(page)) return block(stats, `M8_${kind}_PAGINA_INVALIDA`)
    if (page.length > DISCOVERY_PAGE_SIZE) return block(stats, `M8_${kind}_PAGINA_EXCESIVA`)
    if (!page.length) return rows
    for (const row of page) {
      if (!row || typeof row.id !== 'string' || !row.id.trim() || row.id.length > 160
        || (kind !== 'BANCOS' && !UUID.test(row.id))) {
        return block(stats, kind === 'REFERENCIAS' ? 'M8_REFERENCIAS_INVALIDAS' : `M8_${kind}_IDENTIDAD_INVALIDA`)
      }
      const identity = kind === 'BANCOS' ? row.id : row.id.toLowerCase()
      if (seen.has(identity)) return block(stats, `M8_${kind}_PAGINACION_DUPLICADA`)
      if (cursor !== null && Buffer.compare(Buffer.from(row.id), Buffer.from(cursor)) <= 0) return block(stats, `M8_${kind}_PAGINACION_SIN_AVANCE`)
      seen.add(identity)
      rows.push(row)
      cursor = row.id
    }
  }
}
function rejection(read: ReadM8, proposal: M8Proposal): string | null {
  const invoice = read.factura
  const movements = read.fuentesM8.movimientos.filter(row => row.id === proposal.movimientoId)
  const invoices = read.fuentesM8.facturas.filter(row => row.id === invoice.id)
  if (read.lecturasTruncadas) return 'M8_UNIVERSO_TRUNCADO'
  if (proposal.metodo !== 'REFERENCIA') return 'M8_NO_ES_DIRECTA_REFERENCIADA'
  if (proposal.facturaIds.length !== 1 || proposal.facturaIds[0] !== invoice.id || invoices.length !== 1 || movements.length !== 1) return 'M8_COMPOSICION_NO_ES_FI_UNICA'
  const movement = movements[0]
  if (invoice.stale || !Number.isSafeInteger(invoice.objetivoCentimos) || invoice.objetivoCentimos! <= 0
    || !Number.isSafeInteger(invoice.asignadoCentimos) || invoice.asignadoCentimos < 0 || invoice.asignadoCentimos >= invoice.objetivoCentimos!) return 'M8_FUENTE_O_CAPACIDAD_NO_VERIFICABLE'
  if (!m8CivilDate(invoice.fecha) || !m8CivilDate(movement.fecha) || movement.fecha < invoice.fecha
    || movement.utilizado || !Number.isSafeInteger(movement.version) || movement.version < 1) return 'M8_FECHA_O_BANCO_NO_VERIFICABLE'
  // A residual is display-only even if client identity ALSO needs review. It
  // cannot reach the exact-client path or create any native confirmation token.
  if (proposal.residualCentimos !== 0) return 'M8_RESIDUAL_SIN_PUENTE_NATIVO'
  if (!invoice.numero?.trim() || invoice.numero.length > 240 || !invoice.cliente?.trim() || invoice.cliente.length > 240
    || !movement.tercero?.trim() || m8PartyKey(movement.tercero) !== m8PartyKey(invoice.cliente)) return 'M8_CLIENTE_O_REFERENCIA_NO_EXACTOS'
  if (read.fuentesM8.grupos.some(group => group.movimientoId === movement.id)) return 'M8_GRUPO_REQUIERE_AUTORIDAD_NATIVA'
  if (proposal.diferencias.length || m8ExplicitBankDifferences(movement.id, bankText(movement)).length) return 'M8_DIFERENCIAS_NO_ADMITIDAS_EN_PUENTE_DIRECTO'
  const available = invoice.objetivoCentimos! - invoice.asignadoCentimos
  if (!proposal.cierreExacto || proposal.totalFacturasCentimos !== available || movement.importeCentimos !== available
    || proposal.importeBancoCentimos !== movement.importeCentimos || !Number.isSafeInteger(available) || available > 2_147_483_647) return 'M8_CIERRE_O_CAPACIDAD_NO_EXACTOS'
  if (proposal.confianza !== 'ALTA') return 'M8_IDENTIDAD_O_RECLAMACION_NO_UNICA'
  // Native reference compatibility is independent of the M8 confidence label.
  // The full co-citation universe, including unusable siblings, comes from M8.
  if (!referenciasEmitidasComposicionCompatible(bankText(movement), [invoice.numero], read.fuentesM8.facturas.map(row => row.numero))) return 'M8_REFERENCIA_INCOMPATIBLE_CON_G7'
  return null
}
function nativeCandidate(read: ReadM8, proposal: M8Proposal): Candidate {
  const invoice = read.factura
  const input: EasyCollectionFingerprintInput = {
    v: 1, movimientoId: proposal.movimientoId, movimientoParId: null,
    importeMovimientoCentimos: proposal.importeBancoCentimos, metodo: 'REF_FACTURA', nivel: 'EXACTA',
    estadoPropuesto: 'JUSTIFICADO', motivoNoRequiere: null,
    lineas: [{ tipo: 'DOCUMENTO', tipoDocumento: 'FACTURA_EMITIDA', sourceId: invoice.id, importeCentimos: proposal.importeBancoCentimos }],
  }
  // Real native parser, not an adapter-only capability claim. G7 and B4 must
  // still re-read references, client, dates, source amount and capacity later.
  parseEasyCollectionLines(input.lineas, input.importeMovimientoCentimos, input.estadoPropuesto, input.motivoNoRequiere)
  return { ...input, facturaEmitidaId: invoice.id, fingerprint: easyCollectionFingerprint(input),
    composicion: [{ facturaEmitidaId: invoice.id, numFactura: invoice.numero!, cliente: invoice.cliente!,
      importeCentimos: proposal.importeBancoCentimos, vencimiento: m8CivilDate(invoice.vencimiento) ? invoice.vencimiento : null }],
    explicacion: 'Factura emitida referenciada con cliente, fecha y capacidad actuales; composición única y cierre exacto sin diferencias. Propuesta derivada M8 pendiente de confirmación humana.',
  }
}
function sameExisting(row: Existing, candidate: Candidate): boolean {
  try {
    return row.movimientoId === candidate.movimientoId && row.movimientoParId === null
      && row.metodo === candidate.metodo && row.nivel === candidate.nivel && row.estadoPropuesto === candidate.estadoPropuesto
      && row.motivoNoRequiere === null && Number(row.importeMovimientoCentimos) === candidate.importeMovimientoCentimos
      && row.fingerprint === candidate.fingerprint
      && canonicalEasyCollectionsJson(parseEasyCollectionLines(row.lineas, candidate.importeMovimientoCentimos, 'JUSTIFICADO', null)) === canonicalEasyCollectionsJson(candidate.lineas)
      && canonicalEasyCollectionsJson(row.composicion) === canonicalEasyCollectionsJson(candidate.composicion)
  } catch { return false }
}
function claimsInvoice(row: Existing, id: string): boolean {
  return Array.isArray(row.composicion) && row.composicion.some(entry => entry && typeof entry === 'object'
    && typeof entry.facturaEmitidaId === 'string' && entry.facturaEmitidaId.toLowerCase() === id.toLowerCase())
}

/**
 * Explicit derived-source write ONLY. Caller owns authorization, audit, staging
 * guard and SERIALIZABLE transaction, then calls the complete native G7 rebuild.
 * Never confirms, creates B4 wrappers, edits FI/ISP or awards a green projection.
 * The existing current generation is extended; older sources are never replaced.
 */
export async function materializeConciliarDirectProposalsTx(tx: Prisma.TransactionClient, actorId: number): Promise<ConciliarDirectMaterializationStats> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) throw new ConciliarDirectMaterializationError(400, 'VALIDATION_ERROR', 'El actor no es válido.')
  const stats: ConciliarDirectMaterializationStats = { generationId: null, generationCreated: false, referencesRead: 0, m8Reads: 0,
    inserted: 0, reviews: 0, conflicts: 0, existing: 0, blockers: [], diagnostics: [], reviewSources: [] }
  const ready = await tx.$queryRaw<Array<{ ready: boolean }>>(Prisma.sql`
    SELECT (to_regclass('public.modo_facil_propuestas_cobro') IS NOT NULL
      AND to_regclass('public.modo_facil_generaciones_cobro') IS NOT NULL) AS ready LIMIT 1
  `)
  if (ready[0]?.ready !== true) return block(stats, 'M8_TABLAS_NATIVAS_AUSENTES')
  const generations = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id::text AS id FROM modo_facil_generaciones_cobro ORDER BY creada_at DESC,id DESC LIMIT 1 FOR UPDATE
  `)
  stats.generationId = generations[0]?.id ?? null
  if (stats.generationId !== null && !UUID.test(stats.generationId)) return block(stats, 'M8_GENERACION_NATIVA_INVALIDA')
  // Exhaustive discovery, physically bounded reads, no FI x bank cross join.
  // Nothing is published until ALL discovery/native/conflict reads validate.
  const banks = await readKeyset<BankDiscovery>(tx, stats, 'BANCOS', cursor => Prisma.sql`
    SELECT m.id,m.concepto,m.referencia,m.info_adicional AS "infoAdicional"
    FROM movimientos_bancarios m LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id
    WHERE COALESCE(e.estado::text,'SIN_DOCUMENTO')='SIN_DOCUMENTO' AND m.duplicado_de_id IS NULL AND m.importe>0
      AND m.factura_id IS NULL AND m.factura_emitida_id IS NULL AND m.gasto_id IS NULL AND m.nomina_id IS NULL
      AND m.entrega_a_cuenta_empleado_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo)
      ${cursor === null ? Prisma.empty : Prisma.sql`AND m.id COLLATE "C">${cursor} COLLATE "C"`}
    ORDER BY m.id COLLATE "C" LIMIT ${DISCOVERY_PAGE_SIZE}
  `)
  if (!banks.length) return stats
  const texts = [...new Set(banks.map(row => normalizarReferenciaLiteral(bankText(row))))]
  // ASCII NFKC/uppercase is exact here. ALL non-ASCII invoice numbers remain
  // in the superset (including Unicode expansions); M8 repeats NFKC/boundaries.
  // LIKE metacharacters can only add candidates, never prove a match. No new
  // function, classifier exception or caller-supplied SQL enters this query.
  const number = Prisma.sql`upper(btrim(fe.num_factura))`
  const referencesById = new Map<string, { id: string }>()
  for (let offset = 0; offset < texts.length; offset += DISCOVERY_PAGE_SIZE) {
    const batch = texts.slice(offset, offset + DISCOVERY_PAGE_SIZE)
    const pageReferences = await readKeyset<{ id: string }>(tx, stats, 'REFERENCIAS', cursor => Prisma.sql`
      SELECT fe.id FROM facturas_emitidas fe
      WHERE fe.estado::text<>'ANULADA' AND fe.num_factura IS NOT NULL AND btrim(fe.num_factura)<>''
        ${cursor === null ? Prisma.empty : Prisma.sql`AND fe.id COLLATE "C">${cursor} COLLATE "C"`}
        AND (fe.num_factura COLLATE "C" ~ '[^ -~]' OR EXISTS (
          SELECT 1 FROM (VALUES ${Prisma.join(batch.map(text => Prisma.sql`(${text})`))}) AS candidate_text(texto)
          WHERE candidate_text.texto LIKE '%' || ${number} || '%'
            OR ${compactSql(Prisma.sql`candidate_text.texto`)} LIKE '%' || ${compactSql(number)} || '%'
        ))
      ORDER BY fe.id COLLATE "C" LIMIT ${DISCOVERY_PAGE_SIZE}
    `)
    for (const reference of pageReferences) referencesById.set(reference.id.toLowerCase(), reference)
  }
  const references = [...referencesById.values()].sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)))
  stats.referencesRead = references.length
  const candidates: Candidate[] = []
  for (const reference of references) {
    stats.m8Reads++
    let read: ReadM8
    try { read = await readPropuestasFacturaM8Tx(tx, reference.id) }
    catch (error) {
      if (!(error instanceof B6ProposalServiceError) || ![404, 422].includes(error.status)) throw error
      review(stats, { facturaEmitidaId: reference.id, code: error.code })
      continue
    }
    if (read.lecturasTruncadas) {
      review(stats, { facturaEmitidaId: reference.id, code: 'M8_UNIVERSO_TRUNCADO' })
      return block(stats, 'M8_UNIVERSO_TRUNCADO')
    }
    for (const proposal of read.propuestas) {
      const code = rejection(read, proposal)
      if (code) {
        review(stats, { facturaEmitidaId: reference.id, movimientoId: proposal.movimientoId, code, residualCentimos: proposal.residualCentimos })
        if (code === 'M8_RESIDUAL_SIN_PUENTE_NATIVO' && proposal.residualCentimos !== null && proposal.totalFacturasCentimos !== null
          && read.factura.numero?.trim() && read.factura.cliente?.trim()) {
          stats.reviewSources.push({ kind: 'M8_DIRECTA_REVISION', code, facturaEmitidaId: read.factura.id, movimientoId: proposal.movimientoId,
            fechaBanco: proposal.fechaBanco, fechaFactura: read.factura.fecha!, numeroFactura: read.factura.numero!, cliente: read.factura.cliente!,
            importeBancoCentimos: proposal.importeBancoCentimos, importeFacturaCentimos: read.factura.objetivoCentimos!,
            capacidadPendienteCentimos: read.factura.objetivoCentimos! - read.factura.asignadoCentimos,
            residualCentimos: proposal.residualCentimos, seleccionable: false })
        }
      }
      else candidates.push(nativeCandidate(read, proposal))
    }
  }
  stats.reviews = new Set(stats.diagnostics.map(item => item.movimientoId ?? item.facturaEmitidaId).filter(Boolean)).size
  if (!candidates.length) return stats
  const movements = [...new Set(candidates.map(item => item.movimientoId))].sort()
  const invoiceIds = [...new Set(candidates.map(item => item.facturaEmitidaId))].sort()
  let existing: Existing[] = []
  if (stats.generationId) {
    const existingById = new Map<string, Existing>()
    for (let offset = 0; offset < Math.max(movements.length, invoiceIds.length); offset += DISCOVERY_PAGE_SIZE) {
      const movementBatch = movements.slice(offset, offset + DISCOVERY_PAGE_SIZE)
      const invoiceBatch = invoiceIds.slice(offset, offset + DISCOVERY_PAGE_SIZE).map(id => id.toLowerCase())
      const overlaps = await readKeyset<Existing>(tx, stats, 'CONFLICTOS', cursor => Prisma.sql`
        SELECT p.id::text AS id,p.movimiento_id AS "movimientoId",p.movimiento_par_id AS "movimientoParId",p.fingerprint,
          p.importe_movimiento_centimos AS "importeMovimientoCentimos",p.metodo,p.nivel,p.estado_propuesto AS "estadoPropuesto",
          p.motivo_no_requiere AS "motivoNoRequiere",p.lineas,p.composicion
        FROM modo_facil_propuestas_cobro p
        WHERE p.generacion_id=CAST(${stats.generationId} AS uuid)
          ${cursor === null ? Prisma.empty : Prisma.sql`AND p.id>CAST(${cursor} AS uuid)`}
          AND (${movementBatch.length ? Prisma.sql`p.movimiento_id IN (${Prisma.join(movementBatch)}) OR p.movimiento_par_id IN (${Prisma.join(movementBatch)})` : Prisma.sql`false`}
            OR ${invoiceBatch.length ? Prisma.sql`EXISTS (
              SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.composicion)='array' THEN p.composicion ELSE '[]'::jsonb END) entry
              WHERE lower(entry->>'facturaEmitidaId') IN (${Prisma.join(invoiceBatch)})
            )` : Prisma.sql`false`})
        ORDER BY p.id LIMIT ${DISCOVERY_PAGE_SIZE}
      `)
      for (const row of overlaps) existingById.set(row.id.toLowerCase(), row)
    }
    existing = [...existingById.values()]
  } else {
    // Do not hide orphaned/legacy proposals by making a partial last generation.
    const older = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id::text AS id FROM modo_facil_propuestas_cobro ORDER BY id LIMIT 1`)
    if (older.length) return block(stats, 'M8_PROPUESTAS_SIN_GENERACION_ACTUAL')
  }
  const pending: Candidate[] = []
  for (const candidate of candidates) {
    const siblings = candidates.filter(item => item.movimientoId === candidate.movimientoId || item.facturaEmitidaId === candidate.facturaEmitidaId)
    const overlaps = existing.filter(row => row.movimientoId === candidate.movimientoId || row.movimientoParId === candidate.movimientoId || claimsInvoice(row, candidate.facturaEmitidaId))
    if (siblings.length !== 1 || overlaps.some(row => !sameExisting(row, candidate))) {
      stats.conflicts++
      review(stats, { facturaEmitidaId: candidate.facturaEmitidaId, movimientoId: candidate.movimientoId, code: 'M8_PROPUESTA_EXISTENTE_O_RECLAMACION_CONFLICTIVA' })
      if (!stats.blockers.includes('M8_CONFLICTO_PRESERVADO')) stats.blockers.push('M8_CONFLICTO_PRESERVADO')
    } else if (overlaps.length) stats.existing++
    else pending.push(candidate)
  }
  if (pending.length && !stats.generationId) {
    const id = randomUUID()
    const created = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      INSERT INTO modo_facil_generaciones_cobro(id,fuente,resumen)
      VALUES(CAST(${id} AS uuid),${SOURCE},CAST(${JSON.stringify({ schema: SOURCE, actorId, referencesRead: stats.referencesRead, m8Reads: stats.m8Reads })} AS jsonb))
      RETURNING id::text AS id
    `)
    if (created.length !== 1 || created[0].id !== id) throw new ConciliarDirectMaterializationError(409, 'M8_GENERACION_NO_CREADA', 'No se pudo crear la generación nativa.')
    stats.generationId = id
    stats.generationCreated = true
  }
  for (const candidate of pending) {
    const id = randomUUID()
    const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      INSERT INTO modo_facil_propuestas_cobro(id,generacion_id,movimiento_id,movimiento_par_id,importe_movimiento_centimos,
        metodo,nivel,estado_propuesto,motivo_no_requiere,lineas,composicion,explicacion,fingerprint)
      VALUES(CAST(${id} AS uuid),CAST(${stats.generationId} AS uuid),${candidate.movimientoId},NULL,${candidate.importeMovimientoCentimos},
        ${candidate.metodo},${candidate.nivel},${candidate.estadoPropuesto},NULL,CAST(${JSON.stringify(candidate.lineas)} AS jsonb),
        CAST(${JSON.stringify(candidate.composicion)} AS jsonb),${candidate.explicacion},${candidate.fingerprint})
      ON CONFLICT (generacion_id,movimiento_id) DO NOTHING RETURNING id::text AS id
    `)
    if (inserted.length === 1 && inserted[0].id === id) stats.inserted++
    else if (inserted.length === 0) {
      stats.conflicts++
      review(stats, { facturaEmitidaId: candidate.facturaEmitidaId, movimientoId: candidate.movimientoId, code: 'M8_INSERCION_CONFLICTIVA_PRESERVADA' })
      if (!stats.blockers.includes('M8_CONFLICTO_PRESERVADO')) stats.blockers.push('M8_CONFLICTO_PRESERVADO')
    } else throw new ConciliarDirectMaterializationError(409, 'M8_PROPUESTA_NO_CREADA', 'No se pudo verificar la inserción nativa.')
  }
  stats.reviews = new Set(stats.diagnostics.map(item => item.movimientoId ?? item.facturaEmitidaId).filter(Boolean)).size
  return stats
}
/** Caller opens a REAL short SERIALIZABLE transaction for each invocation, with
 * explicit timeout, staging/ACL/audit guards. No client, proxy or retry here. */
export type RunTx = <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>

function directStats(): ConciliarDirectMaterializationStats {
  return { generationId: null, generationCreated: false, referencesRead: 0, m8Reads: 0,
    inserted: 0, reviews: 0, conflicts: 0, existing: 0, blockers: [], diagnostics: [], reviewSources: [] }
}
function cloneDirectStats(stats: ConciliarDirectMaterializationStats): ConciliarDirectMaterializationStats {
  return { ...stats, blockers: [...stats.blockers], diagnostics: [...stats.diagnostics], reviewSources: [...stats.reviewSources] }
}
function preservedConflict(stats: ConciliarDirectMaterializationStats, candidate: Candidate) {
  stats.conflicts++
  review(stats, { facturaEmitidaId: candidate.facturaEmitidaId, movimientoId: candidate.movimientoId,
    code: 'M8_PROPUESTA_EXISTENTE_O_RECLAMACION_CONFLICTIVA' })
  if (!stats.blockers.includes('M8_CONFLICTO_PRESERVADO')) stats.blockers.push('M8_CONFLICTO_PRESERVADO')
}
async function currentDirectGeneration(tx: Prisma.TransactionClient, stats: ConciliarDirectMaterializationStats, recheck: boolean) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id::text AS id FROM modo_facil_generaciones_cobro ORDER BY creada_at DESC,id DESC LIMIT 1 FOR UPDATE
  `)
  const id = rows[0]?.id ?? null
  if (id !== null && !UUID.test(id)) return block(stats, 'M8_GENERACION_NATIVA_INVALIDA')
  if (recheck && id !== stats.generationId) return block(stats, 'M8_GENERACION_ACTUAL_CAMBIADA')
  return id
}
async function noOrphanDirectProposals(tx: Prisma.TransactionClient, stats: ConciliarDirectMaterializationStats) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id::text AS id FROM modo_facil_propuestas_cobro ORDER BY id LIMIT 1`)
  if (rows.length) return block(stats, 'M8_PROPUESTAS_SIN_GENERACION_ACTUAL')
}
function directOverlapQuery(generationId: string, movements: string[], invoiceIds: string[], cursor: string | null, limit: number) {
  return Prisma.sql`
    SELECT p.id::text AS id,p.movimiento_id AS "movimientoId",p.movimiento_par_id AS "movimientoParId",p.fingerprint,
      p.importe_movimiento_centimos AS "importeMovimientoCentimos",p.metodo,p.nivel,p.estado_propuesto AS "estadoPropuesto",
      p.motivo_no_requiere AS "motivoNoRequiere",p.lineas,p.composicion
    FROM modo_facil_propuestas_cobro p
    WHERE p.generacion_id=CAST(${generationId} AS uuid)
      ${cursor === null ? Prisma.empty : Prisma.sql`AND p.id>CAST(${cursor} AS uuid)`}
      AND (${movements.length ? Prisma.sql`p.movimiento_id IN (${Prisma.join(movements)}) OR p.movimiento_par_id IN (${Prisma.join(movements)})` : Prisma.sql`false`}
        OR ${invoiceIds.length ? Prisma.sql`EXISTS (
          SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.composicion)='array' THEN p.composicion ELSE '[]'::jsonb END) entry
          WHERE lower(entry->>'facturaEmitidaId') IN (${Prisma.join(invoiceIds.map(id => id.toLowerCase()))})
        )` : Prisma.sql`false`})
    ORDER BY p.id LIMIT ${limit}
  `
}
async function readDirectCandidates(tx: Prisma.TransactionClient, referenceId: string, stats: ConciliarDirectMaterializationStats): Promise<Candidate[]> {
  stats.m8Reads++
  let read: ReadM8
  try { read = await readPropuestasFacturaM8Tx(tx, referenceId) }
  catch (error) {
    if (!(error instanceof B6ProposalServiceError) || ![404, 422].includes(error.status)) throw error
    review(stats, { facturaEmitidaId: referenceId, code: error.code })
    return []
  }
  if (read.lecturasTruncadas) {
    review(stats, { facturaEmitidaId: referenceId, code: 'M8_UNIVERSO_TRUNCADO' })
    return block(stats, 'M8_UNIVERSO_TRUNCADO')
  }
  const candidates: Candidate[] = []
  for (const proposal of read.propuestas) {
    const code = rejection(read, proposal)
    if (!code) { candidates.push(nativeCandidate(read, proposal)); continue }
    review(stats, { facturaEmitidaId: referenceId, movimientoId: proposal.movimientoId, code, residualCentimos: proposal.residualCentimos })
    if (code === 'M8_RESIDUAL_SIN_PUENTE_NATIVO' && proposal.residualCentimos !== null && proposal.totalFacturasCentimos !== null
      && read.factura.numero?.trim() && read.factura.cliente?.trim()
      && !stats.reviewSources.some(row => row.facturaEmitidaId === read.factura.id && row.movimientoId === proposal.movimientoId)) {
      stats.reviewSources.push({ kind: 'M8_DIRECTA_REVISION', code, facturaEmitidaId: read.factura.id, movimientoId: proposal.movimientoId,
        fechaBanco: proposal.fechaBanco, fechaFactura: read.factura.fecha!, numeroFactura: read.factura.numero!, cliente: read.factura.cliente!,
        importeBancoCentimos: proposal.importeBancoCentimos, importeFacturaCentimos: read.factura.objetivoCentimos!,
        capacidadPendienteCentimos: read.factura.objetivoCentimos! - read.factura.asignadoCentimos,
        residualCentimos: proposal.residualCentimos, seleccionable: false })
    }
  }
  return candidates
}
/** Fresh source-only reread AFTER the caller's picture-epoch baseline. Caller
 * guards each real transaction and checks the final epoch before publication.
 * No discovery, generation/proposal writes or native confirmation authority.
 * An exact candidate or a disappeared FI no longer has a residual review source. */
export async function readConciliarDirectReviewSourcesBatched(referenceIds: readonly string[], runTx: RunTx): Promise<ConciliarDirectReviewSource[]> {
  if (!Array.isArray(referenceIds) || referenceIds.length > 500
    || Array.from(referenceIds).some(id => typeof id !== 'string' || !UUID.test(id))) {
    throw new ConciliarDirectMaterializationError(400, 'VALIDATION_ERROR', 'Se requieren como máximo 500 identificadores válidos de facturas emitidas.')
  }
  const sources = new Map<string, ConciliarDirectReviewSource>()
  for (const referenceId of new Set(referenceIds.map(id => id.toLowerCase()))) {
    const committed = await runTx(async tx => {
      // Allocate INSIDE the callback: a P2034 replay must not retain any source
      // or diagnostic from an attempt whose commit was rolled back.
      const stats = directStats()
      await readDirectCandidates(tx, referenceId, stats)
      return stats.reviewSources
    })
    for (const source of committed) sources.set(`${source.facturaEmitidaId}:${source.movimientoId}`, source)
  }
  return [...sources.values()]
}
/** Exhaustive discovery and global claims precede ANY write. Native readers are
 * expensive: a write batch is deliberately ONE FI (<=50), re-read in the SAME
 * real transaction as generation/conflict checks and insert. Completed batches
 * stay committed on failure; a relaunch recalculates sources and deduplicates by
 * current-generation fingerprint AND composition. Never publishes a projection.
 * m8Reads includes the final native rechecks. There is no whole-run snapshot. */
export async function materializeConciliarDirectProposalsBatched(actorId: number, runTx: RunTx): Promise<ConciliarDirectMaterializationStats> {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) throw new ConciliarDirectMaterializationError(400, 'VALIDATION_ERROR', 'El actor no es válido.')
  const stats = directStats()
  const initial = await runTx(async tx => {
    const batchStats = cloneDirectStats(stats)
    const ready = await tx.$queryRaw<Array<{ ready: boolean }>>(Prisma.sql`
      SELECT (to_regclass('public.modo_facil_propuestas_cobro') IS NOT NULL
        AND to_regclass('public.modo_facil_generaciones_cobro') IS NOT NULL) AS ready LIMIT 1
    `)
    if (ready[0]?.ready !== true) return block(batchStats, 'M8_TABLAS_NATIVAS_AUSENTES')
    batchStats.generationId = await currentDirectGeneration(tx, batchStats, false)
    return batchStats
  })
  Object.assign(stats, initial)
  const banks = await readKeysetPages<BankDiscovery>(stats, 'BANCOS', cursor => runTx(tx => tx.$queryRaw<BankDiscovery[]>(Prisma.sql`
    SELECT m.id,m.concepto,m.referencia,m.info_adicional AS "infoAdicional"
    FROM movimientos_bancarios m LEFT JOIN estado_justificacion_movimientos e ON e.movimiento_id=m.id
    WHERE COALESCE(e.estado::text,'SIN_DOCUMENTO')='SIN_DOCUMENTO' AND m.duplicado_de_id IS NULL AND m.importe>0
      AND m.factura_id IS NULL AND m.factura_emitida_id IS NULL AND m.gasto_id IS NULL AND m.nomina_id IS NULL
      AND m.entrega_a_cuenta_empleado_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM vinculos_movimiento_documento v WHERE v.movimiento_id=m.id AND v.activo)
      ${cursor === null ? Prisma.empty : Prisma.sql`AND m.id COLLATE "C">${cursor} COLLATE "C"`}
    ORDER BY m.id COLLATE "C" LIMIT ${DISCOVERY_PAGE_SIZE}
  `)))
  if (!banks.length) return stats
  const sourceTexts = [...new Set(banks.map(row => bankText(row)))]
  const texts = [...new Set(sourceTexts.map(text => normalizarReferenciaLiteral(text)))]
  const number = Prisma.sql`upper(btrim(fe.num_factura))`
  const referencesById = new Map<string, DirectDiscovery>()
  for (let offset = 0; offset < texts.length; offset += DISCOVERY_PAGE_SIZE) {
    const batch = texts.slice(offset, offset + DISCOVERY_PAGE_SIZE)
    const rows = await readKeysetPages<DirectDiscovery>(stats, 'REFERENCIAS', cursor => runTx(tx => tx.$queryRaw<DirectDiscovery[]>(Prisma.sql`
      SELECT fe.id,fe.num_factura AS "numFactura" FROM facturas_emitidas fe
      WHERE fe.estado::text<>'ANULADA' AND fe.num_factura IS NOT NULL AND btrim(fe.num_factura)<>''
        ${cursor === null ? Prisma.empty : Prisma.sql`AND fe.id COLLATE "C">${cursor} COLLATE "C"`}
        AND (fe.num_factura COLLATE "C" ~ '[^ -~]' OR EXISTS (
          SELECT 1 FROM (VALUES ${Prisma.join(batch.map(text => Prisma.sql`(${text})`))}) AS candidate_text(texto)
          WHERE candidate_text.texto LIKE '%' || ${number} || '%'
            OR ${compactSql(Prisma.sql`candidate_text.texto`)} LIKE '%' || ${compactSql(number)} || '%'
        ))
      ORDER BY fe.id COLLATE "C" LIMIT ${DISCOVERY_PAGE_SIZE}
    `)))
    for (const row of rows) {
      if (typeof row.numFactura !== 'string' || !row.numFactura.trim()) return block(stats, 'M8_REFERENCIAS_INVALIDAS')
      referencesById.set(row.id.toLowerCase(), row)
    }
  }
  stats.referencesRead = referencesById.size
  // Necessary condition only: proposeM8Collections builds its referenced set
  // with this EXACT predicate and the SAME joined bank source fields. Every
  // valid direct single-FI REFERENCIA candidate therefore survives. No amount,
  // party, date, capacity or uniqueness is inferred here. All banks/text scopes
  // remain available; native M8 still reads the entire co-citation universe,
  // including unusable/duplicate siblings, before global claims or ANY write.
  const references = [...referencesById.values()]
    .filter(row => sourceTexts.some(text => m8LiteralReference(text, row.numFactura)))
    .sort((a, b) => Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)))
  const candidates: Candidate[] = []
  // At most two independent real transactions, each with ONE full native FI
  // read. The caller still owns its guards, audit, timeout and P2034 retries.
  // Wait for the ENTIRE wave even on failure; no claims or writes may overtake
  // an unfinished reader. Input order, not completion order, decides the error.
  for (let offset = 0; offset < references.length; offset += 2) {
    const wave = await Promise.allSettled(references.slice(offset, offset + 2).map(async reference => runTx(async tx => {
      // A retry is a new attempt: never clone shared/previous mutable counters,
      // diagnostics or candidates into a callback that might roll back.
      const localStats = directStats()
      const localCandidates = await readDirectCandidates(tx, reference.id, localStats)
      return { candidates: localCandidates, stats: localStats }
    })))
    for (const result of wave) if (result.status === 'rejected') throw result.reason
    // Merge only a wholly successful, committed wave, in serialized FI order.
    for (const result of wave) {
      if (result.status !== 'fulfilled') continue
      candidates.push(...result.value.candidates)
      stats.m8Reads += result.value.stats.m8Reads
      for (const diagnostic of result.value.stats.diagnostics) review(stats, diagnostic)
      for (const source of result.value.stats.reviewSources) {
        if (!stats.reviewSources.some(row => row.facturaEmitidaId === source.facturaEmitidaId && row.movimientoId === source.movimientoId)) stats.reviewSources.push(source)
      }
    }
  }
  stats.reviews = new Set(stats.diagnostics.map(item => item.movimientoId ?? item.facturaEmitidaId).filter(Boolean)).size
  if (!candidates.length) return stats
  const checked = await runTx(async tx => {
    const batchStats = cloneDirectStats(stats)
    await currentDirectGeneration(tx, batchStats, true)
    if (!batchStats.generationId) await noOrphanDirectProposals(tx, batchStats)
    return batchStats
  })
  Object.assign(stats, checked)
  const movements = [...new Set(candidates.map(item => item.movimientoId))].sort()
  const invoiceIds = [...new Set(candidates.map(item => item.facturaEmitidaId))].sort()
  const existingById = new Map<string, Existing>()
  if (stats.generationId) {
    const generationId = stats.generationId
    for (let offset = 0; offset < Math.max(movements.length, invoiceIds.length); offset += DISCOVERY_PAGE_SIZE) {
      const movementBatch = movements.slice(offset, offset + DISCOVERY_PAGE_SIZE)
      const invoiceBatch = invoiceIds.slice(offset, offset + DISCOVERY_PAGE_SIZE)
      const rows = await readKeysetPages<Existing>(stats, 'CONFLICTOS', cursor => runTx(tx => tx.$queryRaw<Existing[]>(
        directOverlapQuery(generationId, movementBatch, invoiceBatch, cursor, DISCOVERY_PAGE_SIZE))))
      for (const row of rows) existingById.set(row.id.toLowerCase(), row)
    }
  }
  const existing = [...existingById.values()]
  const movementClaims = new Map<string, number>(), invoiceClaims = new Map<string, number>()
  for (const candidate of candidates) {
    movementClaims.set(candidate.movimientoId, (movementClaims.get(candidate.movimientoId) ?? 0) + 1)
    invoiceClaims.set(candidate.facturaEmitidaId, (invoiceClaims.get(candidate.facturaEmitidaId) ?? 0) + 1)
  }
  const pending: Candidate[] = []
  for (const candidate of candidates) {
    const overlaps = existing.filter(row => row.movimientoId === candidate.movimientoId || row.movimientoParId === candidate.movimientoId || claimsInvoice(row, candidate.facturaEmitidaId))
    if (movementClaims.get(candidate.movimientoId) !== 1 || invoiceClaims.get(candidate.facturaEmitidaId) !== 1 || overlaps.some(row => !sameExisting(row, candidate))) preservedConflict(stats, candidate)
    else if (overlaps.length) stats.existing++
    else pending.push(candidate)
  }
  for (const candidate of pending) {
    // Counters/IDs become visible only AFTER the executor commits the batch.
    const committed = await runTx(async tx => {
      const batchStats = cloneDirectStats(stats)
      await currentDirectGeneration(tx, batchStats, true)
      const fresh = await readDirectCandidates(tx, candidate.facturaEmitidaId, batchStats)
      if (fresh.length !== 1 || fresh[0].fingerprint !== candidate.fingerprint
        || canonicalEasyCollectionsJson(fresh[0].composicion) !== canonicalEasyCollectionsJson(candidate.composicion)) return block(batchStats, 'M8_FUENTE_CAMBIADA')
      if (batchStats.generationId) {
        // Native UNIQUE(generation,movement) permits at most one identical row.
        // Two overlaps suffice to prove a conflict, even in a huge claim universe.
        const overlaps = await tx.$queryRaw<Existing[]>(directOverlapQuery(batchStats.generationId, [candidate.movimientoId], [candidate.facturaEmitidaId], null, 2))
        if (!Array.isArray(overlaps) || overlaps.length > 2) return block(batchStats, 'M8_CONFLICTOS_PAGINA_INVALIDA')
        if (overlaps.length > 1 || overlaps.some(row => !sameExisting(row, candidate))) { preservedConflict(batchStats, candidate); return batchStats }
        if (overlaps.length) { batchStats.existing++; return batchStats }
      } else {
        await noOrphanDirectProposals(tx, batchStats)
        const id = randomUUID()
        const created = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          INSERT INTO modo_facil_generaciones_cobro(id,fuente,resumen)
          VALUES(CAST(${id} AS uuid),${SOURCE},CAST(${JSON.stringify({ schema: SOURCE, actorId, referencesRead: stats.referencesRead, m8Reads: stats.m8Reads })} AS jsonb))
          RETURNING id::text AS id
        `)
        if (created.length !== 1 || created[0].id !== id) return block(batchStats, 'M8_GENERACION_NO_CREADA')
        batchStats.generationId = id
        batchStats.generationCreated = true
      }
      const id = randomUUID()
      const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        INSERT INTO modo_facil_propuestas_cobro(id,generacion_id,movimiento_id,movimiento_par_id,importe_movimiento_centimos,
          metodo,nivel,estado_propuesto,motivo_no_requiere,lineas,composicion,explicacion,fingerprint)
        VALUES(CAST(${id} AS uuid),CAST(${batchStats.generationId} AS uuid),${candidate.movimientoId},NULL,${candidate.importeMovimientoCentimos},
          ${candidate.metodo},${candidate.nivel},${candidate.estadoPropuesto},NULL,CAST(${JSON.stringify(candidate.lineas)} AS jsonb),
          CAST(${JSON.stringify(candidate.composicion)} AS jsonb),${candidate.explicacion},${candidate.fingerprint})
        ON CONFLICT (generacion_id,movimiento_id) DO NOTHING RETURNING id::text AS id
      `)
      if (inserted.length === 1 && inserted[0].id === id) batchStats.inserted++
      else if (inserted.length === 0) {
        const overlaps = await tx.$queryRaw<Existing[]>(directOverlapQuery(batchStats.generationId!, [candidate.movimientoId], [candidate.facturaEmitidaId], null, 2))
        if (overlaps.length === 1 && sameExisting(overlaps[0], candidate)) batchStats.existing++
        else preservedConflict(batchStats, candidate)
      } else return block(batchStats, 'M8_PROPUESTA_NO_CREADA')
      return batchStats
    })
    Object.assign(stats, committed)
  }
  stats.reviews = new Set(stats.diagnostics.map(item => item.movimientoId ?? item.facturaEmitidaId).filter(Boolean)).size
  return stats
}
