import type { InstallationMaterialIspInvoice } from './instalaciones-material-isp';
import type { MaterialAllocation, ParsedMaterialLines } from './instalaciones-material-core';

/** Client-safe, deterministic, proposal-only. No runtime imports, transport, clock,
 * storage or confirmed overlay. The supplied purchase catalogue is NOT exhaustive.
 * ISP line prices/remittance/cost literals NEVER become purchase cost or line BASE.
 */
export type MaterialProposalReservation = Pick<MaterialAllocation, 'purchaseLineKey' | 'amountCents' | 'quantity'> & { saleId: string };
export type MaterialProposalPurchase = {
  id: string; number: string | null; provider: string; date: string; baseCents: number | null;
  state: string; quality: string; nature: string; copyOfId: string | null;
  identityConflict: boolean; externalDuplicate: boolean; materialLabel: boolean | null;
  reservedCents: number; blockedReasons: string[]; lines: ParsedMaterialLines;
  /** Every latest head, even stale/outside pilot/year. Omission is unknown, not []. */
  proposalReservations?: MaterialProposalReservation[];
};
export type MaterialProposalSale = { saleId: string; number: string; date: string; baseCents: number; identityConflict: boolean };
export type InstallationMaterialProposal = {
  id: string; saleId: string; saleLineIndex: number; saleDescription: string | null;
  purchaseId: string; purchaseLineKey: string; purchaseDescription: string | null;
  purchaseReference: string | null; purchaseQuantity: string | null; purchaseLineCents: number | null;
  confidence: 'ALTA' | 'MEDIA' | 'BAJA'; score: number; daysBeforeSale: number | null;
  quantity: string | null; amountCents: number | null; partial: boolean;
  evidence: string[]; missingEvidence: string[]; blockedReasons: string[];
  selectable: boolean; includedInScenario: boolean;
};
export type InstallationMaterialProposalRow = {
  saleId: string; number: string; revenueCents: number; status: 'PROPUESTA' | 'PENDIENTE';
  materialLineCount: number; unknownLineCount: number; candidates: InstallationMaterialProposal[];
  proposedCostCents: number | null; coveragePct: number | null;
  /** Only a complete, unambiguous scenario. Never final job/company margin. */
  proposedMarginAfterMaterialCents: number | null; warnings: string[];
};
export type InstallationMaterialProposals = {
  schema: 'instalaciones-material-propuestas-20261205-v1'; confirmed: false;
  catalogueCount: number; catalogueComplete: false; globalCompetitionComplete: false;
  rows: InstallationMaterialProposalRow[];
};
const ZERO = BigInt(0), SCALE = BigInt('1000000000000'), MAX = BigInt(Number.MAX_SAFE_INTEGER);
const norm = (s: string | null) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim().replace(/\s+/g, ' ');
const compact = (s: string | null) => norm(s).replace(/[^A-Z0-9]/g, '');
const GENERIC = new Set(['0010201', '001020001', 'MATERIAL', 'MATERIALES', 'VARIOS', 'OTROS', 'SERVICIO', 'SERVICIOS', 'ROUTER', 'SWITCH', 'CABLE', 'EQUIPO', 'HARDWARE', 'REF', 'REFERENCIA', 'NA', 'SINREFERENCIA', 'SN', '0', '1']);
export function isSpecificMaterialProposalReference(value: string | null): boolean {
  const s = compact(value);
  return s.length >= 4 && s.length <= 120 && !GENERIC.has(s) && !/^(\d)\1+$/.test(s)
    && !/^(?:ARTICULO|PRODUCTO|ITEM|REF|MATERIAL|ROUTER|SWITCH|CABLE|VARIOS|SERVICIO)(?:GENERIC[OA]|\d{0,3})$/.test(s);
}
const SERVICE = /\b(?:SERVICIO|SERVICIOS|MANO DE OBRA|INSTALACION|CONFIGURACION|MANTENIMIENTO|SUSCRIPCION|CUOTA|LICENCIA|LICENCIAS|HOSTING|DOMINIO|TELEFONIA|CONECTIVIDAD|SOPORTE|SUPPORT|SUBSCRIPTION)\b/;
const HARDWARE = /\b(?:SWITCH|ROUTER|CABLE|CABLEADO|CAMARA|CAMARAS|ANTENA|SFP|RACK|PATCH|PANEL|ACCESS POINT|PUNTO DE ACCESO|SSD|DISCO|ORDENADOR|PORTATIL|MONITOR|MONITORES|UPS|SAI|FIREWALL|LATIGUILLO|CONECTOR|CONTROLADOR|DECODERS|ENCODERS|MEZCLADOR|TRIPODES|MESAS DE AUDIO)\b/;
const STOP = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'CON', 'PARA', 'POR', 'SIN', 'UND', 'UNIDADES', 'SUMINISTRO', 'MATERIAL', 'MATERIALES', 'EQUIPO', 'EQUIPOS', 'SWITCH', 'ROUTER', 'CABLE', 'CABLEADO', 'CAMARA', 'CAMARAS', 'PUERTOS', 'PORT', 'PORTS', 'POE', 'CAT6', 'CAT5E', 'RJ45', 'UTP', 'HDMI', 'USB']);
const tokens = (s: string | null) => [...new Set(norm(s).split(/[^A-Z0-9-]+/).map(compact).filter(t => t.length >= 3 && !STOP.has(t)))];
const models = (s: string | null) => tokens(s).filter(t => /[A-Z]/.test(t) && /\d/.test(t)
  && !/^\d+(?:K|G|GB|TB|MB|V|W|P|X|M|MM|CM|MP|MPX|GHZ|MHZ|HZ|GBPS|MBPS|SSD|RAM)$/.test(t) && !/^GEN\d+$/.test(t));
const generations = (s: string | null) => [...norm(s).matchAll(/\bGEN\s*(\d+)\b/g)].map(m => m[1]);
function quantity(s: string | null): bigint | null {
  if (!s || !/^\d{1,18}(?:[.,]\d{1,12})?$/.test(s)) return null;
  const [whole, tail = ''] = s.split(/[.,]/), n = BigInt(whole) * SCALE + BigInt(tail.padEnd(12, '0'));
  return n > ZERO ? n : null;
}
function quantityText(n: bigint): string { const tail = (n % SCALE).toString().padStart(12, '0').replace(/0+$/, ''); return `${n / SCALE}${tail ? `.${tail}` : ''}`; }
function day(s: string): number | null {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? d.getTime() / 86400000 : null;
}
const unique = (s: string[]) => [...new Set(s)].sort();
const safe = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
function kind(l: InstallationMaterialIspInvoice['lines'][number]): 'MATERIAL' | 'SERVICE' | 'UNKNOWN' {
  if (SERVICE.test(norm(l.description))) return 'SERVICE';
  return HARDWARE.test(norm(l.description)) || isSpecificMaterialProposalReference(l.reference) || models(l.description).length ? 'MATERIAL' : 'UNKNOWN';
}
function candidate(s: MaterialProposalSale, sl: InstallationMaterialIspInvoice['lines'][number], index: number,
  p: MaterialProposalPurchase, pl: ParsedMaterialLines['lines'][number]): InstallationMaterialProposal | null {
  const exactRef = isSpecificMaterialProposalReference(sl.reference) && isSpecificMaterialProposalReference(pl.reference) && compact(sl.reference) === compact(pl.reference);
  const st = tokens(sl.description), pt = tokens(pl.description), overlap = st.filter(t => pt.includes(t));
  const sm = models(sl.description), pm = models(pl.description);
  const modelMatch = sm.some(t => pm.includes(t) || isSpecificMaterialProposalReference(pl.reference) && t === compact(pl.reference))
    || isSpecificMaterialProposalReference(sl.reference) && pm.includes(compact(sl.reference));
  const similarity = overlap.length / Math.max(1, new Set([...st, ...pt]).size);
  const descriptive = overlap.length >= 2 && similarity >= 0.35;
  // Generic reference + date/amount/provider, or one generic word, are NOT a pair.
  if (!exactRef && !modelMatch && !descriptive) return null;
  if (pl.kind === 'SERVICE' || p.materialLabel === false) return null;
  const sd = day(s.date), pd = day(p.date), days = sd === null || pd === null ? null : sd - pd;
  if (days !== null && days > 120) return null;
  const evidence = ['PRECIO_VENTA_E_IMPORTE_REMESAR_NO_SON_COSTE'];
  const missing: string[] = [], blocked = [...p.blockedReasons];
  let score = 0;
  if (exactRef) { score += 45; evidence.push('REFERENCIA_ESPECIFICA_EXACTA'); }
  else if (modelMatch) { score += 40; evidence.push('MODELO_ESPECIFICO_COINCIDENTE'); }
  else { score += 15; missing.push('REFERENCIA_O_MODELO_ESPECIFICO_NO_ACREDITADO'); }
  if (!isSpecificMaterialProposalReference(sl.reference)) missing.push('REFERENCIA_VENTA_GENERICA_O_AUSENTE');
  if (overlap.length) { score += Math.round(similarity * 20); evidence.push(`DESCRIPCION_${Math.round(similarity * 100)}PCT`); }
  if (!exactRef && sm.length && pm.length && !modelMatch) blocked.push('MODELOS_ESPECIFICOS_DISTINTOS');
  if (isSpecificMaterialProposalReference(sl.reference) && isSpecificMaterialProposalReference(pl.reference) && !exactRef && !modelMatch) blocked.push('REFERENCIAS_ESPECIFICAS_DISTINTAS');
  const sg = generations(sl.description), pg = generations(pl.description);
  if (sg.length && pg.length && !sg.some(g => pg.includes(g))) blocked.push('GENERACIONES_PRODUCTO_DISTINTAS');
  if (/\s\+\s/.test(sl.description ?? '') && st.filter(t => !pt.includes(t)).length >= 2) blocked.push('PAQUETE_VENTA_NO_DESGLOSADO_EN_COMPRA');
  if (days !== null && days >= 0 && days <= 60) { score += 10; evidence.push('COMPRA_ANTERIOR_0_60_DIAS'); }
  else if (days !== null && days >= 0) missing.push('COMPRA_61_120_DIAS_SOLO_REVISION');
  else blocked.push(days === null ? 'FECHA_NO_ACREDITADA' : 'COMPRA_FUTURA');
  if (!['VALIDADA', 'CONTABILIZADA'].includes(p.state)) blocked.push('COMPRA_NO_VALIDADA');
  if (p.quality !== 'VALIDA') blocked.push('CALIDAD_COMPRA_PENDIENTE');
  if (p.nature !== 'FACTURA_RECIBIDA' || p.copyOfId || p.identityConflict || p.externalDuplicate) blocked.push('IDENTIDAD_O_NATURALEZA_COMPRA_INVALIDA');
  if (!safe(p.baseCents) || p.baseCents <= 0 || !safe(p.reservedCents) || p.reservedCents < 0) blocked.push('BASE_O_RESERVA_DESCONOCIDA');
  if (p.reservedCents > 0) blocked.push('INVENTARIO_RESERVADO_VIA_NATIVA');
  if (!p.lines.reconciled || p.lines.status !== 'KNOWN' || pl.issues.length || pl.kind !== 'MATERIAL') blocked.push('DETALLE_COMPRA_NO_ACREDITADO');
  if (sl.priceCostText !== null) blocked.push('PRECIO_COSTO_ISP_BASE_DESCONOCIDA_NO_DUPLICAR');
  const sq = quantity(sl.quantityText), pq = quantity(pl.quantity);
  let available = pq, remainingAmount = safe(p.baseCents) ? BigInt(p.baseCents) - BigInt(safe(p.reservedCents) ? p.reservedCents : 0) : ZERO;
  let lineAmount = safe(pl.amountCents) ? BigInt(pl.amountCents) : ZERO;
  if (!Array.isArray(p.proposalReservations)) blocked.push('RESERVAS_GLOBALES_NO_APORTADAS');
  else for (const r of p.proposalReservations) {
    // Count current sale too: proposal additions do not replace its existing form.
    if (!safe(r.amountCents) || r.amountCents <= 0) { blocked.push('RESERVA_GLOBAL_INVALIDA'); continue; }
    remainingAmount -= BigInt(r.amountCents);
    if (r.purchaseLineKey === null) blocked.push('RESERVA_CABECERA_CANTIDAD_DESCONOCIDA');
    if (r.purchaseLineKey === pl.key) {
      lineAmount -= BigInt(r.amountCents);
      const rq = quantity(r.quantity);
      if (rq === null) blocked.push('RESERVA_LINEA_CANTIDAD_DESCONOCIDA');
      else if (available !== null) available -= rq;
    }
  }
  let q: bigint | null = null, amount: number | null = null;
  if (sq !== null && pq !== null && available !== null && available > ZERO && safe(pl.amountCents) && pl.amountCents > 0) {
    q = sq < available ? sq : available;
    const cost = BigInt(pl.amountCents) * q;
    if (cost % pq !== ZERO || cost / pq > MAX) blocked.push('COSTE_PROPORCIONAL_NO_EXPRESABLE_EN_CENTIMOS');
    else { amount = Number(cost / pq); if (amount <= 0) blocked.push('COSTE_COMPRA_NO_POSITIVO'); }
    if (amount !== null && (BigInt(amount) > remainingAmount || BigInt(amount) > lineAmount)) blocked.push('CAPACIDAD_IMPORTE_COMPRA_INSUFICIENTE');
    evidence.push(q === sq ? 'CANTIDAD_VENTA_CUBRIBLE' : 'COBERTURA_PARCIAL_DE_CANTIDAD'); score += q === sq ? 15 : 5;
    if (available < pq) evidence.push('RESERVAS_GLOBALES_DESCONTADAS');
  } else blocked.push(pq === null || sq === null ? 'CANTIDAD_NO_ACREDITADA' : 'INVENTARIO_AGOTADO_O_COSTE_DESCONOCIDO');
  if (!exactRef && !modelMatch) blocked.push('IDENTIDAD_PRODUCTO_INSUFICIENTE');
  const reasons = unique(blocked);
  return { id: JSON.stringify([s.saleId, index, p.id, pl.key]), saleId: s.saleId, saleLineIndex: index,
    saleDescription: sl.description, purchaseId: p.id, purchaseLineKey: pl.key, purchaseDescription: pl.description,
    purchaseReference: pl.reference, purchaseQuantity: pl.quantity, purchaseLineCents: pl.amountCents,
    confidence: reasons.length || score < 45 ? 'BAJA' : score >= 75 ? 'ALTA' : 'MEDIA', score, daysBeforeSale: days,
    quantity: q === null ? null : quantityText(q), amountCents: amount, partial: q !== null && q !== sq,
    evidence: unique(evidence), missingEvidence: unique([...missing, 'UNIVERSO_COMPRAS_Y_VENTAS_PARCIAL']), blockedReasons: reasons,
    selectable: !reasons.length && amount !== null && q !== null, includedInScenario: false };
}
/** One scenario per line only if there are no plausible alternatives or shared
 * purchase-line rivals, including blocked rivals. No greedy global stock winner.
 * Coverage = mean of documented quantity fractions per material line, NOT a sum
 * of heterogeneous units or cost/revenue, and never fiscal-value-weighted.
 */
export function buildInstallationMaterialProposals(input: {
  invoices: readonly InstallationMaterialIspInvoice[]; sales: readonly MaterialProposalSale[]; purchases: readonly MaterialProposalPurchase[];
}): InstallationMaterialProposals {
  const ids = new Set<string>(), purchaseIds = new Set<string>();
  for (const s of input.sales) { if (ids.has(s.saleId)) throw new Error('PROPOSAL_DUPLICATE_SALE'); ids.add(s.saleId); }
  for (const p of input.purchases) { if (purchaseIds.has(p.id)) throw new Error('PROPOSAL_DUPLICATE_PURCHASE'); purchaseIds.add(p.id); }
  if (new Set(input.invoices.map(i => i.saleId)).size !== input.invoices.length) throw new Error('PROPOSAL_DUPLICATE_INVOICE');
  const rows: InstallationMaterialProposalRow[] = input.sales.map(s => {
    const invoice = input.invoices.find(i => i.saleId === s.saleId), warnings: string[] = [];
    const valid = invoice && invoice.status === 'READ' && invoice.number === s.number && invoice.date === s.date
      && invoice.baseCents === s.baseCents && !s.identityConflict && safe(s.baseCents) && s.baseCents > 0;
    if (!valid) warnings.push('LECTURA_O_IDENTIDAD_VENTA_NO_ACREDITADA');
    const lines = valid ? invoice.lines : [], candidates: InstallationMaterialProposal[] = [];
    lines.forEach((sl, index) => {
      if (kind(sl) !== 'MATERIAL') return;
      for (const p of input.purchases) for (const pl of p.lines.lines) { const c = candidate(s, sl, index, p, pl); if (c) candidates.push(c); }
    });
    return { saleId: s.saleId, number: s.number, revenueCents: s.baseCents, status: 'PENDIENTE',
      materialLineCount: lines.filter(l => kind(l) === 'MATERIAL').length, unknownLineCount: lines.filter(l => kind(l) === 'UNKNOWN').length,
      candidates: candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)), proposedCostCents: null, coveragePct: null,
      proposedMarginAfterMaterialCents: null, warnings };
  });
  const candidates = rows.flatMap(r => r.candidates);
  const saleRivals = new Map<string, number>(), purchaseRivals = new Map<string, number>();
  for (const c of candidates) {
    const sk = JSON.stringify([c.saleId, c.saleLineIndex]), pk = JSON.stringify([c.purchaseId, c.purchaseLineKey]);
    saleRivals.set(sk, (saleRivals.get(sk) ?? 0) + 1); purchaseRivals.set(pk, (purchaseRivals.get(pk) ?? 0) + 1);
  }
  for (const c of candidates) {
    if (saleRivals.get(JSON.stringify([c.saleId, c.saleLineIndex]))! > 1) c.missingEvidence.push('ALTERNATIVAS_COMPRA_PARA_LINEA');
    if (purchaseRivals.get(JSON.stringify([c.purchaseId, c.purchaseLineKey]))! > 1) c.missingEvidence.push('INVENTARIO_COMPARTIDO_ENTRE_LINEAS_O_INSTALACIONES');
    const collision = c.missingEvidence.some(r => r === 'ALTERNATIVAS_COMPRA_PARA_LINEA' || r === 'INVENTARIO_COMPARTIDO_ENTRE_LINEAS_O_INSTALACIONES');
    if (collision && c.confidence === 'ALTA') c.confidence = 'MEDIA';
    c.includedInScenario = c.selectable && !collision;
  }
  // Header caps are global too: invalidate only the affected purchase scenario,
  // not unrelated rows. No first-wins assignment among independent lines.
  for (const p of input.purchases) {
    const chosen = candidates.filter(c => c.includedInScenario && c.purchaseId === p.id);
    const proposed = chosen.reduce((n, c) => n + BigInt(c.amountCents!), ZERO);
    const reservesValid = safe(p.reservedCents) && p.reservedCents >= 0 && (p.proposalReservations ?? []).every(r => safe(r.amountCents) && r.amountCents > 0);
    const reserved = reservesValid ? (p.proposalReservations ?? []).reduce((n, r) => n + BigInt(r.amountCents), ZERO) + BigInt(p.reservedCents) : ZERO;
    if (chosen.length && (!reservesValid || !safe(p.baseCents) || proposed + reserved > BigInt(p.baseCents))) {
      for (const c of chosen) { c.includedInScenario = false; c.missingEvidence.push('CAPACIDAD_GLOBAL_CABECERA_INSUFICIENTE'); }
    }
  }
  for (const row of rows) {
    const chosen = row.candidates.filter(c => c.includedInScenario), total = chosen.reduce((n, c) => n + BigInt(c.amountCents!), ZERO);
    if (total > MAX) { row.warnings.push('ESCENARIO_CAPACIDAD_GLOBAL_NO_ACREDITADA'); continue; }
    row.proposedCostCents = chosen.length ? Number(total) : null;
    row.status = chosen.length ? 'PROPUESTA' : 'PENDIENTE';
    if (chosen.length && row.materialLineCount && !row.unknownLineCount && !row.warnings.length) {
      const invoice = input.invoices.find(i => i.saleId === row.saleId)!;
      let covered = ZERO, quantitiesKnown = true;
      invoice.lines.forEach((l, index) => {
        if (kind(l) !== 'MATERIAL') return;
        const q = quantity(l.quantityText), c = chosen.find(c => c.saleLineIndex === index);
        if (q === null) quantitiesKnown = false;
        else if (c) covered += quantity(c.quantity)! * SCALE / q;
      });
      if (quantitiesKnown) row.coveragePct = Number(covered * BigInt(10000) / (BigInt(row.materialLineCount) * SCALE)) / 100;
      if (covered === BigInt(row.materialLineCount) * SCALE && chosen.length === row.materialLineCount && row.proposedCostCents !== null) {
        const margin = BigInt(row.revenueCents) - total;
        row.proposedMarginAfterMaterialCents = margin <= MAX && margin >= -MAX ? Number(margin) : null;
      }
    }
  }
  return { schema: 'instalaciones-material-propuestas-20261205-v1', confirmed: false, catalogueCount: input.purchases.length,
    catalogueComplete: false, globalCompetitionComplete: false, rows };
}

/** Explicit click only. ISP indexes cannot masquerade as persistent sale line
 * keys: native saleLineKey stays null until real native lines exist. Native
 * simulation checks every monetary/quantity/global cap again; completeness false.
 */
export function installationMaterialProposalAllocation(c: InstallationMaterialProposal): MaterialAllocation {
  if (!c.selectable || c.amountCents === null || !safe(c.amountCents) || c.amountCents <= 0 || quantity(c.quantity) === null || c.blockedReasons.length) throw new Error('PROPOSAL_NOT_SELECTABLE');
  return { purchaseId: c.purchaseId, purchaseLineKey: c.purchaseLineKey, saleLineKey: null, amountCents: c.amountCents, quantity: c.quantity };
}
