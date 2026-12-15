import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { RentabilidadError, sourceHash } from './types';
import { assertMayoristaRuntime, readMayoristaOverrides } from './mayorista-store';
import { assertMayoristaOwner, mayoristaBaseCents, mayoristaSaleIdSchema, resolveMayoristaCost } from './mayorista';
import { saleCostCoverageSchema, type SaleCostCoverage } from './instalaciones-estimacion';
import { hayErrorOcrHistorico } from '../finanzas/invoice-quality';
import {
  INSTALLATION_MATERIAL_SCHEMA, buildInstallationMaterialPilot, parseMaterialLines, saleFingerprint,
  purchaseFingerprint, validateMaterialPlan,
  type InstallationSale, type MaterialPurchase, type MaterialAllocation, type InstallationDecision,
} from './instalaciones-material-core';
export { INSTALLATION_MATERIAL_SCHEMA } from './instalaciones-material-core';
export type InstallationMaterialQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type InstallationMaterialStoredDecision = InstallationDecision & {
  schema: typeof INSTALLATION_MATERIAL_SCHEMA; actorLabel: 'Víctor'; sourceHash: string; previewHash: string;
};
export type InstallationMaterialSource = {
  sales: InstallationSale[]; allSales: InstallationSale[]; purchases: MaterialPurchase[];
  decisions: InstallationMaterialStoredDecision[]; excludedSaleIds: string[]; year: 2026; limit: 15;
  /** excludedSaleIds already resolves explicit mayorista ON/OFF before the ID selector. */
  mayoristaExclusionsResolved?: true;
  sourceHash: string; bookDateMax: string | null; latestVersions: { saleId: string; version: number; hash: string }[];
};
const HASH = z.string().regex(/^[a-f0-9]{64}$/);
const saleIdSchema = mayoristaSaleIdSchema.refine(id => id.startsWith('factura:'), 'NATIVE_SALE_REQUIRED');
const identifier = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/);
const quantity = z.string().max(32).regex(/^\d{1,18}(?:\.\d{1,12})?$/).refine(v => /[1-9]/.test(v), 'POSITIVE_QUANTITY_REQUIRED');
const allocationSchema = z.object({
  purchaseId: identifier, purchaseLineKey: identifier.nullable(), saleLineKey: identifier.nullable(),
  amountCents: z.number().int().safe().positive(), quantity: quantity.nullable(),
}).strict();
const inputSchema = z.object({
  action: z.enum(['INSTALACIONES_MATERIAL_SIMULAR', 'INSTALACIONES_MATERIAL_GUARDAR']),
  saleId: saleIdSchema, allocations: z.array(allocationSchema).max(50), materialComplete: z.boolean(),
  reason: z.string().trim().min(1).max(2000), expectedVersion: z.number().int().min(0).max(2_147_483_646),
  expectedHash: HASH.nullable(), expectedSourceHash: HASH.optional(), previewHash: HASH.optional(),
  saleCostCoverage: saleCostCoverageSchema.optional(),
}).strict().superRefine((v, ctx) => {
  if ((v.expectedVersion === 0) !== (v.expectedHash === null)) ctx.addIssue({ code: 'custom', message: 'EXPECTED_HEAD_REQUIRED' });
  if (v.action === 'INSTALACIONES_MATERIAL_GUARDAR' && (!v.expectedSourceHash || !v.previewHash)) ctx.addIssue({ code: 'custom', message: 'SIMULATION_PROOF_REQUIRED' });
});
type Input = z.infer<typeof inputSchema>;
const payloadSchema = z.object({
  schema: z.literal(INSTALLATION_MATERIAL_SCHEMA), saleId: saleIdSchema,
  allocations: z.array(allocationSchema).max(50), materialComplete: z.boolean(), reason: z.string().trim().min(1).max(2000),
  saleFingerprint: HASH, purchaseFingerprints: z.record(identifier, HASH), sourceHash: HASH, previewHash: HASH,
  actorId: z.number().int().positive(), actorLabel: z.literal('Víctor'), recordedAt: z.string().datetime(),
  saleCostCoverage: saleCostCoverageSchema.optional(),
}).strict();
type VersionRow = { key: string; version: number; hash: string; actorId: number; recordedAt: Date | string; payload: unknown };
const stableKey = (id: string) => `inst-material:${saleIdSchema.parse(id)}`;
function conflict(code: string): never { throw new RentabilidadError(`INSTALLATION_MATERIAL_${code}`, 409); }
function decode(row: VersionRow): InstallationMaterialStoredDecision {
  try {
    const p = payloadSchema.parse(row.payload);
    if (!Number.isSafeInteger(row.version) || row.version < 1 || !HASH.safeParse(row.hash).success || sourceHash(row.payload) !== row.hash
      || row.key !== stableKey(p.saleId) || row.actorId !== p.actorId || new Date(row.recordedAt).toISOString() !== p.recordedAt) conflict('HISTORY_QUARANTINED');
    const ids = [...new Set(p.allocations.map(a => a.purchaseId))].sort();
    if (sourceHash(ids) !== sourceHash(Object.keys(p.purchaseFingerprints).sort())) conflict('HISTORY_QUARANTINED');
    return { ...p, version: row.version, hash: row.hash } as InstallationMaterialStoredDecision;
  } catch { return conflict('HISTORY_QUARANTINED'); }
}
function assertSelect(sql: string): void {
  if (!/^SELECT\b/i.test(sql.trim()) || !/\bLIMIT\s+\d+/i.test(sql) || /;|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b/i.test(sql) || /SELECT\s+\*/i.test(sql)) throw new RentabilidadError('INSTALLATION_MATERIAL_SELECT_ONLY', 409);
}
async function pages(query: InstallationMaterialQuery, sql: string, args: unknown[] = []) {
  const all: any[] = [];
  for (let offset = 0; offset < 100_000; offset += 500) {
    const statement = `${sql} LIMIT 500 OFFSET ${offset}`; assertSelect(statement);
    const rows = await query(statement, args); all.push(...rows);
    if (rows.length < 500) return all;
  }
  return conflict('CENSUS_INCOMPLETE');
}
/** Supplied transaction only. Reads every latest material head, including outside pilot/year.
 * The caller proves staging/actor/read-only. No client, session, user or connection creation. */
export async function readInstallationMaterialDecisions(tx: any): Promise<InstallationMaterialStoredDecision[]> {
  const query: InstallationMaterialQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
  const rows = await pages(query, `SELECT DISTINCT ON (stable_key) stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload
    FROM rentabilidad_versiones WHERE kind='reference' AND left(stable_key,14)='inst-material:' ORDER BY stable_key,version DESC`);
  const result = rows.map(decode);
  if (new Set(result.map(d => d.saleId)).size !== result.length) conflict('HISTORY_QUARANTINED');
  return result;
}
// Same documentary identity as mayorista-store: number alone is NEVER identity.
const identityNif = (field: string) => `regexp_replace(upper(coalesce(${field},'')),'[^A-Z0-9]','','g')`;
const identityName = (field: string) => `btrim(regexp_replace(upper(coalesce(${field},'')),'[[:space:]]+',' ','g'))`;
const sameInvoiceCustomer = (an: string, ac: string, bn: string, bc: string) => {
  const a = identityNif(an), b = identityNif(bn), c = identityName(ac), d = identityName(bc);
  return `((${a}<>'' AND ${b}<>'' AND ${a}=${b}) OR ((${a}='' OR ${b}='') AND ${c}<>'' AND ${c}=${d}))`;
};
const nativeMirrorIdentity = (e: string) => `(${e}.id_externo=f.isp_gestion_id::text OR (${e}.num_factura=f.numero_documento AND coalesce(${e}.serie,'')=f.serie_factura AND ${e}.fecha::date=f.fecha AND ${sameInvoiceCustomer(`${e}.cif`, `${e}.cliente`, 'f.nif_cif', 'f.nombre_completo')}))`;
const nativeMirrorConflict = (e: string) => `(${e}.num_factura<>f.numero_documento OR ${e}.fecha::date<>f.fecha OR ${e}.base::numeric<>f.base OR (${e}.serie IS NOT NULL AND ${e}.serie<>f.serie_factura) OR NOT ${sameInvoiceCustomer(`${e}.cif`, `${e}.cliente`, 'f.nif_cif', 'f.nombre_completo')})`;
const SALES_SQL = `SELECT f.id AS "nativeId",'factura:'||f.id::text AS "saleId",f.numero_documento AS number,f.serie_factura AS series,f.fecha::text AS date,
  f.base::text AS "baseText",f.id_cliente AS "idCliente",f.nombre_completo AS "clientName",e.id AS "issuedId",e.lineas AS "rawLines",e.concepto AS concept,
  ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')}) OR EXISTS (SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL AND ${nativeMirrorIdentity('m')} AND ${nativeMirrorConflict('m')})) AS "identityConflict"
  FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id
  WHERE f.fecha >= $1::date AND f.fecha < $2::date ORDER BY f.id`;
const PURCHASE_SQL = `SELECT fr.id,fr.proveedor AS provider,fr.num_factura AS number,fr.fecha::date::text AS date,fr.base::text AS "baseText",fr.lineas_detalle AS "rawLines",
  fr.datos_ocr_raw AS "ocrInternal",fr.ocr_completado AS "ocrCompleted",fr.fecha_provenancia::text AS "dateProvenance",
  fr.estado::text AS state,fr.calidad::text AS quality,fr.naturaleza_documento::text AS nature,fr.copia_de_id AS "copyOfId",fr.conflicto_identidad AS "identityConflict",
  fr.duplicado_externo AS "externalDuplicate",fr.etiqueta_materiales AS "materialLabel",fr.imputado_a_ventas AS imputed,
  (fr.tipo_soporte_financiero IS NOT NULL OR fr.confirming_proveedor IS NOT NULL
    OR coalesce(fr.carpeta_origen,'') ILIKE '%confirming%' OR coalesce(fr.archivo_onedrive,'') ILIKE '%confirming%' OR coalesce(fr.onedrive_ruta_actual,'') ILIKE '%confirming%'
    OR EXISTS (SELECT 1 FROM historial_ubicaciones_facturas_recibidas h WHERE h.factura_id=fr.id AND (h.anterior::text ILIKE '%confirming%' OR h.actual::text ILIKE '%confirming%'))
    OR EXISTS (SELECT 1 FROM soportes_confirming_draxton sc WHERE sc.factura_recibida_id=fr.id AND sc.estado::text='CONFIRMADO')) AS "confirmingEvidence",
  EXISTS (SELECT 1 FROM facturas_recibidas c WHERE c.copia_de_id=fr.id) AS "hasCopies"
  FROM facturas_recibidas fr WHERE (fr.fecha >= $1::date AND fr.fecha < $2::date) OR fr.id=ANY($3::text[]) ORDER BY fr.id`;
const purchaseAliases = ['purchaseId', 'purchase_id', 'facturaId', 'factura_id', 'facturaRecibidaId', 'factura_recibida_id', 'sourceId', 'source_id', 'fuenteId', 'fuente_id', 'source'];
const aliasProjection = purchaseAliases.flatMap(k => [`'${k}',payload->'${k}'`, `'source.${k}',payload#>'{source,${k}}'`, `'document.${k}',payload#>'{document,${k}}'`]).join(',');
/** Select only the top-level OCR line array, preserving exact numeric lexemes.
 * Full OCR is never fingerprinted, returned, logged or passed into the core. */
function ocrEvidence(raw: unknown): { lines: string | null; blocked: boolean } {
  if (raw === null || raw === undefined || raw === '') return { lines: null, blocked: false };
  if (typeof raw !== 'string' || raw.length > 256_000) return { lines: null, blocked: true };
  try {
    const object = JSON.parse(raw);
    if (!object || typeof object !== 'object' || Array.isArray(object)) return { lines: null, blocked: true };
    const blocked = !!object.error || object.pendienteOCR === true || object.pendienteOcr === true;
    let depth = 0, quoted = false, start = -1, key = '', valueStart = -1;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (quoted) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') { quoted = false; if (depth === 1 && start >= 0) { key = JSON.parse(raw.slice(start, i + 1)); start = -1; } }
        continue;
      }
      if (ch === '"') { quoted = true; if (depth === 1) start = i; continue; }
      if (ch === ':' && depth === 1 && key === 'lineas') {
        let j = i + 1; while (/\s/.test(raw[j] ?? '')) j++;
        if (raw[j] === '[') valueStart = j;
      }
      if (ch === '{' || ch === '[') depth++;
      if (ch === '}' || ch === ']') {
        depth--;
        if (valueStart >= 0 && depth === 1 && ch === ']') return { lines: raw.slice(valueStart, i + 1), blocked };
      }
      if (ch === ',' && depth === 1) key = '';
    }
    return { lines: null, blocked };
  } catch { return { lines: null, blocked: true }; }
}
const semanticLines = (raw: unknown) => parseMaterialLines(raw).lines.map(l => ({ description: l.description, reference: l.reference,
  quantity: l.quantity, unitPriceCents: l.unitPriceCents, amountCents: l.amountCents, issues: l.issues }));
/** Internal censo: the public adapter additionally proves READ ONLY. No raw OCR or personal data. */
async function readSource(query: InstallationMaterialQuery): Promise<InstallationMaterialSource> {
  const decisions = await readInstallationMaterialDecisions({ $queryRawUnsafe: (sql: string, ...args: unknown[]) => query(sql, args) });
  const salesRows = await pages(query, SALES_SQL, ['2026-01-01', '2027-01-01']);
  // Outside-year decisions still consume units and line caps globally. Read only
  // native identities referenced by a head; these never become pilot sales.
  const missingSales = decisions.filter(d => !salesRows.some(s => s.saleId === d.saleId)).map(d => Number(d.saleId.slice(8)));
  if (missingSales.length) salesRows.push(...await pages(query, SALES_SQL.replace('WHERE f.fecha >= $1::date AND f.fecha < $2::date', 'WHERE f.id=ANY($1::integer[])'), [missingSales]));
  const seenSales = new Set<string>();
  const allSales: InstallationSale[] = salesRows.map(s => {
    if (seenSales.has(s.saleId)) conflict('SALE_IDENTITY_QUARANTINED'); seenSales.add(s.saleId);
    const baseCents = mayoristaBaseCents(s.baseText);
    // An unknown BASE is quarantined, not an invented usable zero.
    return { saleId: saleIdSchema.parse(s.saleId), number: String(s.number), series: String(s.series), date: String(s.date), clientName: String(s.clientName),
      idCliente: s.idCliente ?? null, baseCents: baseCents ?? 0, nativeId: s.nativeId, issuedId: s.issuedId ?? null,
      identityConflict: s.identityConflict !== false || baseCents === null, rawLines: s.rawLines ?? null };
  });
  const overrides = await readMayoristaOverrides({ $queryRawUnsafe: (sql: string, ...args: unknown[]) => { assertSelect(sql); return query(sql, args); } }, allSales.map(s => s.saleId));
  const excludedSaleIds = allSales.filter(s => s.identityConflict || resolveMayoristaCost(s.baseCents, s.idCliente, overrides.find(o => o.saleId === s.saleId) ?? null).active).map(s => s.saleId).sort();
  const purchaseIds = [...new Set(decisions.flatMap(d => d.allocations.map(a => a.purchaseId)))];
  const purchaseRows = await pages(query, PURCHASE_SQL, ['2025-09-01', '2027-01-01', purchaseIds]);
  // ALL routes are global, not restricted to the pilot or the report's fiscal year.
  const links = await pages(query, 'SELECT id,factura_recibida_id AS "purchaseId",factura_emitida_id AS "saleId",porcentaje::text AS percentage FROM vinculaciones_facturas ORDER BY id');
  const imputations = await pages(query, 'SELECT id,factura_id AS "purchaseId",importe::text AS amount,updated_at::text AS updated FROM imputaciones_coste_cliente WHERE confirmado=true ORDER BY id');
  const splits = await pages(query, `SELECT id,factura_recibida_id AS "purchaseId",fuente_coste_operadora_id AS "sourceId",version,coste_centimos::text AS cents,source_snapshot_hash AS hash FROM repartos_coste_cliente WHERE estado='VIGENTE' ORDER BY id`);
  const documents = await pages(query, 'SELECT d.id,d.factura_id AS "purchaseId",d.fuente_id AS "sourceId",d.rol,d.version,f.version AS "sourceVersion",f.fuente_version AS "sourceHash",f.estado AS "sourceState" FROM documentos_coste_operadora d LEFT JOIN fuentes_coste_operadora f ON f.id=d.fuente_id ORDER BY d.id');
  // Project only source aliases, never an arbitrary cost payload or personal costs.
  const costs = await pages(query, `SELECT DISTINCT ON (kind,stable_key) kind,stable_key AS key,version,source_hash AS hash,jsonb_build_object(${aliasProjection}) AS aliases FROM rentabilidad_versiones WHERE kind IN ('cost','externalCost') ORDER BY kind,stable_key,version DESC`);
  // Published native REAL costs can reserve a purchase outside the fiscal pilot.
  // IDs/status only: no payroll/personal totals or arbitrary snapshot payloads.
  const snapshotSources = await pages(query, `SELECT DISTINCT ON (s.kind,s.month) s.kind,s.month,s.version,
    (SELECT jsonb_agg(jsonb_build_object('sourceId',c->'sourceId','source',c->'source','status',c->'status'))
      FROM jsonb_array_elements(coalesce(s.payload->'products','[]'::jsonb)) p
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(p->'sources','[]'::jsonb)) c
      WHERE c->>'status'='REAL' AND (c->>'sourceId' IS NOT NULL OR c->>'source' IS NOT NULL)) AS sources
    FROM rentabilidad_snapshots s ORDER BY s.kind,s.month,s.version DESC`);
  const reservationRows = [...links.map(r => ({ ...r, route: 'LINK' })), ...imputations.map(r => ({ ...r, route: 'CLIENT' })), ...splits.map(r => ({ ...r, route: 'SPLIT' })), ...documents.map(r => ({ ...r, route: 'SOURCE_DOCUMENT' }))];
  // Per-read indexes only. Positions (not row IDs) preserve duplicate rows and
  // the original filter order; each own document still appends its full evidence.
  const appendPosition = (index: Map<any, number[]>, key: any, position: number) => {
    // Map uses SameValueZero; the legacy relations use strict equality.
    if (typeof key === 'number' && Number.isNaN(key)) return;
    const positions = index.get(key);
    if (positions) positions.push(position); else index.set(key, [position]);
  };
  const documentsByPurchase = new Map<any, number[]>(), documentsBySource = new Map<any, number[]>();
  documents.forEach((d, i) => { appendPosition(documentsByPurchase, d.purchaseId, i); appendPosition(documentsBySource, d.sourceId, i); });
  const reservationsByPurchase = new Map<any, number[]>(), reservationsBySource = new Map<any, number[]>();
  reservationRows.forEach((r, i) => { appendPosition(reservationsByPurchase, r.purchaseId, i); appendPosition(reservationsBySource, r.sourceId, i); });
  const relatedReservations = new Map<any, number[]>();
  const reservationsForSource = (sourceId: any): number[] => {
    const cached = relatedReservations.get(sourceId);
    if (cached) return cached;
    const positions = new Set(reservationsBySource.get(sourceId) ?? []);
    for (const i of documentsBySource.get(sourceId) ?? []) {
      for (const j of reservationsByPurchase.get(documents[i].purchaseId) ?? []) positions.add(j);
    }
    const ordered = [...positions].sort((a, b) => a - b);
    relatedReservations.set(sourceId, ordered);
    return ordered;
  };
  const aliasIndex = (rows: any[], valuesOf: (row: any) => unknown[]) => {
    const exact = new Map<any, number[]>(), linePrefixes = new Map<any, number[]>();
    rows.forEach((row, i) => {
      const values = new Set<string>(), prefixes = new Set<string>();
      for (const value of valuesOf(row)) {
        if (typeof value !== 'string') continue;
        values.add(value);
        // Every occurrence matters: an alias may itself contain ':linea:'.
        for (let at = value.indexOf(':linea:'); at !== -1; at = value.indexOf(':linea:', at + 1)) prefixes.add(value.slice(0, at + 7));
      }
      for (const value of values) appendPosition(exact, value, i);
      for (const prefix of prefixes) appendPosition(linePrefixes, prefix, i);
    });
    return (aliases: Set<string>): any[] => {
      const positions = new Set<number>();
      for (const alias of aliases) {
        for (const i of exact.get(alias) ?? []) positions.add(i);
        for (const i of linePrefixes.get(`${alias}:linea:`) ?? []) positions.add(i);
      }
      return [...positions].sort((a, b) => a - b).map(i => rows[i]);
    };
  };
  const costsForAliases = aliasIndex(costs, c => Object.values(c.aliases ?? {}));
  const snapshotsForAliases = aliasIndex(snapshotSources, s => (s.sources ?? []).flatMap((c: any) => [c.sourceId, c.source]));
  const purchases: MaterialPurchase[] = purchaseRows.map(p => {
    const reasons: string[] = [];
    const evidence: any[] = (reservationsByPurchase.get(p.id) ?? []).map(i => reservationRows[i]);
    if (p.imputed !== false) reasons.push('PURCHASE_ALREADY_IMPUTED');
    if (p.hasCopies !== false) reasons.push('PURCHASE_COPY_FAMILY');
    if (p.confirmingEvidence !== false) reasons.push('PURCHASE_CONFIRMING_EVIDENCE');
    const ownDocs = (documentsByPurchase.get(p.id) ?? []).map(i => documents[i]);
    const aliases = new Set<string>([p.id, `factura:${p.id}`, `recibida:${p.id}`, ...ownDocs.map(d => d.sourceId)]);
    for (const d of ownDocs) {
      // Any document/source relation reserves the whole invoice; no invented remainder.
      evidence.push(...reservationsForSource(d.sourceId).map(i => reservationRows[i]));
    }
    evidence.push(...costsForAliases(aliases), ...snapshotsForAliases(aliases));
    if (evidence.length) reasons.push('PURCHASE_RESERVED_OTHER_ROUTE', `RESERVATION_HASH_${sourceHash(evidence)}`);
    if (!['VALIDADA', 'CONTABILIZADA'].includes(p.state)) reasons.push('PURCHASE_NOT_VALIDATED');
    if (p.quality !== 'VALIDA') reasons.push('PURCHASE_QUALITY_PENDING');
    if (p.nature !== 'FACTURA_RECIBIDA') reasons.push('PURCHASE_NATURE_INVALID');
    if (p.copyOfId) reasons.push('PURCHASE_COPY');
    if (p.identityConflict !== false) reasons.push('PURCHASE_IDENTITY_CONFLICT');
    if (p.externalDuplicate !== false) reasons.push('PURCHASE_EXTERNAL_DUPLICATE');
    const ocr = ocrEvidence(p.ocrInternal), native = parseMaterialLines(p.rawLines ?? null);
    if (ocr.blocked || hayErrorOcrHistorico(p.ocrInternal, p.provider, p.ocrCompleted)) reasons.push('PURCHASE_OCR_PENDING_OR_ERROR');
    if (p.ocrCompleted !== true) reasons.push('PURCHASE_OCR_NOT_COMPLETED');
    if (['NOMBRE_ARCHIVO', 'SIN_CONFIRMAR'].includes(p.dateProvenance)) reasons.push('PURCHASE_DATE_NOT_DOCUMENTED');
    if (native.lines.length && ocr.lines && sourceHash(semanticLines(p.rawLines)) !== sourceHash(semanticLines(ocr.lines))) reasons.push('PURCHASE_NATIVE_OCR_CONFLICT');
    const nativeAbsent = p.rawLines === null || p.rawLines === undefined || typeof p.rawLines === 'string' && ['', 'null', '[]'].includes(p.rawLines.trim());
    if (!nativeAbsent && !native.lines.length) reasons.push('PURCHASE_NATIVE_DETAIL_INVALID');
    const rawLines = !nativeAbsent ? p.rawLines : p.ocrCompleted === true && !ocr.blocked ? ocr.lines : null;
    const baseCents = mayoristaBaseCents(p.baseText), parsed = parseMaterialLines(rawLines, baseCents);
    if (baseCents === null || baseCents <= 0) reasons.push('PURCHASE_BASE_UNKNOWN');
    if (!parsed.reconciled || parsed.status !== 'KNOWN') reasons.push('PURCHASE_DETAIL_UNKNOWN');
    if (!parsed.lines.some(l => l.kind === 'MATERIAL') || parsed.lines.some(l => l.kind !== 'MATERIAL') || p.materialLabel === false) reasons.push('PURCHASE_PHYSICAL_MATERIAL_UNPROVEN');
    return { id: String(p.id), number: p.number ?? null, provider: String(p.provider), date: String(p.date), baseCents, rawLines,
      state: String(p.state), quality: String(p.quality), nature: String(p.nature), copyOfId: p.copyOfId ?? null,
      identityConflict: p.identityConflict !== false, externalDuplicate: p.externalDuplicate !== false, materialLabel: p.materialLabel ?? null,
      reservedCents: evidence.length || p.imputed !== false ? Math.max(0, baseCents ?? 0) : 0, blockedReasons: [...new Set(reasons)].sort() };
  });
  if (new Set(purchases.map(p => p.id)).size !== purchases.length) conflict('PURCHASE_IDENTITY_QUARANTINED');
  const latestVersions = decisions.map(d => ({ saleId: d.saleId, version: d.version, hash: d.hash }));
  // Self head deliberately excluded: an unchanged save after first append can be zero INSERT.
  // Other heads remain in the simulation proof below, preserving global-reservation CAS.
  const censusHash = sourceHash({ schema: INSTALLATION_MATERIAL_SCHEMA, sales: allSales.map(s => ({ id: s.saleId, hash: saleFingerprint(s) })),
    concepts: salesRows.map(s => ({ id: s.saleId, concept: s.concept ?? null })), purchases: purchases.map(p => ({ id: p.id, hash: purchaseFingerprint(p) })),
    overrides: overrides.map(o => ({ saleId: o.saleId, version: o.version, hash: o.hash })), excludedSaleIds,
    reservations: reservationRows, costs, snapshotSources });
  const sales = allSales.filter(s => s.date >= '2026-01-01' && s.date < '2027-01-01');
  return { sales, allSales, purchases, decisions, excludedSaleIds, mayoristaExclusionsResolved: true, year: 2026, limit: 15, sourceHash: censusHash,
    bookDateMax: sales.map(s => s.date).sort().at(-1) ?? null, latestVersions };
}
/** Same supplied READ ONLY transaction for the five-block report. No user/session/client lookup.
 * Caller must prove URL before opening connection; DB role/read-only verified BEFORE source SQL. */
export async function readInstallationMaterialSource(query: InstallationMaterialQuery, expectedReadOnly: 'on' | 'off' = 'on'): Promise<InstallationMaterialSource> {
  const identity = await query("SELECT current_database() AS db,current_user AS usuario,current_setting('transaction_read_only') AS readonly LIMIT 1");
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas' || identity[0].readonly !== expectedReadOnly) throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  return readSource(query);
}
async function database(actorId: number, write: boolean) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  if (write && process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  return (await import('../prisma')).prisma;
}
async function isolatedActor(tx: any, actorId: number, write: boolean) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  if (write && process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1') throw new RentabilidadError('RENTABILIDAD_READ_ONLY', 403);
  const identity = await tx.$queryRawUnsafe('SELECT current_database() AS db,current_user AS usuario LIMIT 1');
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usuario !== 'io_staging_finanzas') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  const actors = await tx.$queryRawUnsafe(`SELECT id FROM usuarios_admin WHERE id=$1 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1${write ? ' FOR SHARE' : ''}`, actorId);
  if (actors.length !== 1 || actors[0].id !== actorId) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
}
async function readOnly<T>(actorId: number, operation: (tx: any) => Promise<T>): Promise<T> {
  const db = await database(actorId, false);
  return db.$transaction(async tx => {
    const { Prisma } = await import('@prisma/client');
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    await isolatedActor(tx, actorId, false);
    return operation(tx);
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 15_000 });
}
const queryOf = (tx: any): InstallationMaterialQuery => (sql, args = []) => { assertSelect(sql); return tx.$queryRawUnsafe(sql, ...args); };
const pilotOf = (source: InstallationMaterialSource) => buildInstallationMaterialPilot(source);
function requirePilot(source: InstallationMaterialSource, id: string) {
  const row = pilotOf(source).pilot15.find(r => r.sale.saleId === id);
  if (!row) conflict('OUTSIDE_CURRENT_PILOT');
  return row;
}
function assertHead(input: Input, current: InstallationDecision | null) {
  if (input.expectedVersion !== (current?.version ?? 0) || input.expectedHash !== (current?.hash ?? null)) conflict('VERSION_CONFLICT');
}
function planOf(input: Input): { saleId: string; allocations: MaterialAllocation[]; materialComplete: boolean; reason: string; saleCostCoverage?: SaleCostCoverage } {
  const allocations = input.allocations.map(a => ({ ...a })) as MaterialAllocation[];
  allocations.sort((a, b) => JSON.stringify([a.purchaseId, a.purchaseLineKey, a.saleLineKey, a.quantity, a.amountCents]).localeCompare(JSON.stringify([b.purchaseId, b.purchaseLineKey, b.saleLineKey, b.quantity, b.amountCents])));
  return { saleId: input.saleId, allocations, materialComplete: input.materialComplete, reason: input.reason, ...(input.saleCostCoverage ? { saleCostCoverage: input.saleCostCoverage } : {}) };
}
function simulation(input: Input, actorId: number, source: InstallationMaterialSource) {
  const current = source.decisions.find(d => d.saleId === input.saleId) ?? null;
  assertHead(input, current);
  const row = requirePilot(source, input.saleId), sale = source.sales.find(s => s.saleId === row.sale.saleId)!;
  const plan = planOf(input), sf = saleFingerprint(sale);
  const purchaseFingerprints = Object.fromEntries([...new Set(plan.allocations.map(a => a.purchaseId))].sort().map(id => {
    const p = source.purchases.find(p => p.id === id); if (!p) conflict('PURCHASE_NOT_FOUND'); return [id, purchaseFingerprint(p)];
  }));
  const summary = validateMaterialPlan({ sale, purchases: source.purchases, allocations: plan.allocations, materialComplete: plan.materialComplete,
    reason: plan.reason, saleCostCoverage: plan.saleCostCoverage, actorId, decisions: source.decisions, allSales: source.allSales, saleFingerprint: sf, purchaseFingerprints });
  const proof = sourceHash({ schema: INSTALLATION_MATERIAL_SCHEMA, actorId, plan, sourceHash: source.sourceHash,
    otherHeads: source.latestVersions.filter(d => d.saleId !== input.saleId) });
  return { previewHash: proof, sourceHash: source.sourceHash, plan, summary, expectedVersion: current?.version ?? 0,
    expectedHash: current?.hash ?? null, saleFingerprint: sf, purchaseFingerprints };
}
export async function getInstallationMaterialPilot(year: number, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId); z.literal(2026).parse(year);
  return readOnly(actorId, async tx => {
    const source = await readInstallationMaterialSource(queryOf(tx));
    return { ...pilotOf(source), sourceHash: source.sourceHash, bookDateMax: source.bookDateMax, latestVersions: source.latestVersions };
  });
}
function purchaseDTO(p: MaterialPurchase, decisions: InstallationDecision[]) {
  const { rawLines, ...safe } = p;
  const proposalReservations = decisions.flatMap(d => d.allocations.filter(a => a.purchaseId === p.id).map(a => ({
    saleId: d.saleId, purchaseLineKey: a.purchaseLineKey, amountCents: a.amountCents, quantity: a.quantity,
  })));
  return { ...safe, lines: parseMaterialLines(rawLines, p.baseCents), fingerprint: purchaseFingerprint(p), proposalReservations };
}
export async function getInstallationMaterialDetail(saleId: string, actorId: number, options: { q?: string; page?: number } = {}) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId); saleIdSchema.parse(saleId);
  const opts = z.object({ q: z.string().trim().max(120).default(''), page: z.number().int().min(0).max(100_000).default(0) }).strict().parse(options);
  return readOnly(actorId, async tx => {
    const query = queryOf(tx), source = await readInstallationMaterialSource(query), row = requirePilot(source, saleId);
    const historyRows = await query(`SELECT stable_key AS key,version,source_hash AS hash,actor_id AS "actorId",created_at AS "recordedAt",payload FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 51`, [stableKey(saleId)]);
    const history = historyRows.slice(0, 50).map(decode);
    // Literal search, parameterized and LIKE metacharacters escaped; never OCR.
    const term = `%${opts.q.replace(/[\\%_]/g, c => `\\${c}`)}%`;
    // OCR itself is never a SQL search surface. Only already-sanitized semantic
    // description/reference matches add bound IDs to the same bounded query.
    const needle = opts.q.toLocaleLowerCase('es-ES');
    const lineMatches = needle ? source.purchases.filter(p => parseMaterialLines(p.rawLines).lines.some(l =>
      (l.description ?? '').toLocaleLowerCase('es-ES').includes(needle) || (l.reference ?? '').toLocaleLowerCase('es-ES').includes(needle))).map(p => p.id) : [];
    const search = await query(`SELECT id FROM facturas_recibidas WHERE fecha >= $1::date AND fecha < $2::date AND (proveedor ILIKE $3 ESCAPE '\\' OR coalesce(num_factura,'') ILIKE $3 ESCAPE '\\' OR coalesce(lineas_detalle,'') ILIKE $3 ESCAPE '\\' OR id=ANY($5::text[])) ORDER BY fecha DESC,id ASC LIMIT 51 OFFSET $4`, ['2025-09-01', '2027-01-01', term, opts.page * 50, lineMatches]);
    const found = new Map(source.purchases.map(p => [p.id, p]));
    return { schema: INSTALLATION_MATERIAL_SCHEMA, sale: row.sale, lines: row.lines, candidates: row.candidates,
      allPurchasesSearch: { purchases: search.slice(0, 50).map(r => found.get(r.id)).filter((p): p is MaterialPurchase => !!p).map(p => purchaseDTO(p, source.decisions)), q: opts.q, page: opts.page, limit: 50, hasMore: search.length > 50 },
      current: source.decisions.find(d => d.saleId === saleId) ?? null, history, hasMoreHistory: historyRows.length > 50, sourceHash: source.sourceHash };
  });
}
export async function previewInstallationMaterial(raw: unknown, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  const input = inputSchema.parse(raw); if (input.action !== 'INSTALACIONES_MATERIAL_SIMULAR') throw new RentabilidadError('INSTALLATION_MATERIAL_ACTION_INVALID');
  return readOnly(actorId, async tx => {
    const result = simulation(input, actorId, await readInstallationMaterialSource(queryOf(tx)));
    const { saleFingerprint: ignoredSale, purchaseFingerprints: ignoredPurchases, ...dto } = result; return dto;
  });
}
/** Full per-sale replacement plan; append-only. NO invoice/link/OCR mutation or retry. */
export async function saveInstallationMaterial(raw: unknown, actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  const input = inputSchema.parse(raw); if (input.action !== 'INSTALACIONES_MATERIAL_GUARDAR') throw new RentabilidadError('INSTALLATION_MATERIAL_ACTION_INVALID');
  const db = await database(actorId, true);
  try {
    return await db.$transaction(async tx => {
      await isolatedActor(tx, actorId, true);
      const { Prisma } = await import('@prisma/client');
      await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'rentabilidad:writer:v1'},0))::text AS locked LIMIT 1`);
      const source = await readSource(queryOf(tx)), current = source.decisions.find(d => d.saleId === input.saleId) ?? null;
      // CAS BEFORE source proof, validation and idempotence (also an absent head).
      assertHead(input, current);
      if (input.expectedSourceHash !== source.sourceHash) conflict('SOURCE_CHANGED');
      const simulated = simulation(input, actorId, source);
      if (input.previewHash !== simulated.previewHash) conflict('PREVIEW_CHANGED');
      const same = current && sourceHash({ saleId: current.saleId, allocations: current.allocations, materialComplete: current.materialComplete, reason: current.reason,
        ...(current.saleCostCoverage ? { saleCostCoverage: current.saleCostCoverage } : {}),
        saleFingerprint: current.saleFingerprint, purchaseFingerprints: current.purchaseFingerprints }) === sourceHash({ ...simulated.plan, saleFingerprint: simulated.saleFingerprint, purchaseFingerprints: simulated.purchaseFingerprints });
      if (same) return { ok: true, current, inserted: 0, unchanged: true, requiresReload: true };
      const recordedAt = new Date().toISOString(), version = (current?.version ?? 0) + 1;
      const payload = { schema: INSTALLATION_MATERIAL_SCHEMA, ...simulated.plan, saleFingerprint: simulated.saleFingerprint, purchaseFingerprints: simulated.purchaseFingerprints,
        sourceHash: source.sourceHash, previewHash: simulated.previewHash, actorId, actorLabel: 'Víctor' as const, recordedAt };
      const hash = sourceHash(payload), key = stableKey(input.saleId);
      // Only existing ledger; timestamp column is UTC wall time, append-only kind=reference.
      await tx.$executeRaw(Prisma.sql`INSERT INTO rentabilidad_versiones (id,kind,stable_key,version,source_hash,payload,actor_id,created_at) VALUES (${randomUUID()},${'reference'},${key},${version},${hash},${JSON.stringify(payload)}::jsonb,${actorId},${recordedAt}::timestamp)`);
      return { ok: true, current: decode({ key, version, hash, actorId, recordedAt, payload }), inserted: 1, unchanged: false, requiresReload: true };
    }, { isolationLevel: 'Serializable', timeout: 60_000, maxWait: 15_000 });
  } catch (error) {
    if (error instanceof RentabilidadError) throw error;
    const codes = ['P2034', 'P2002', '40001', '23505', '40P01'];
    if (codes.includes((error as any)?.code) || codes.includes((error as any)?.meta?.code)
      || (error as any)?.meta?.code === '23514' && String((error as any)?.meta?.message ?? '').includes('RENTABILIDAD_VERSION_CONFLICT')) conflict('VERSION_CONFLICT');
    throw new RentabilidadError('INSTALLATION_MATERIAL_SAVE_UNAVAILABLE', 503);
  }
}
