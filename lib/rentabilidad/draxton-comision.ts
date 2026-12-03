/** Núcleo puro: no conexión, sesión, escritura, importación de salarios ni cifra objetivo. */
export const normalizeDraxtonExact = (value: unknown): string => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
export function exactMoney(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}
export function sumDraxtonMoney(values: unknown[]): number | null {
  const parsed = values.map(exactMoney); return parsed.some(v => v === null) ? null : parsed.reduce<number>((sum, v) => sum + Math.round(v! * 100), 0) / 100;
}
export type DraxtonDeclaration = { companyProvider:'EmpresaConsultora'; declaredIdentity:'JosepVerdura'; declaredAt:'2026-12-02'; actor:'Víctor'; relation:'DECLARED_BY_VICTOR' };
/** Pure staging-only declaration; it is not a fiscal/documentary verification. */
export function draxtonDeclaration(stage: string|undefined, declared = false): DraxtonDeclaration|null {
  return stage === 'staging' && declared ? {companyProvider:'EmpresaConsultora',declaredIdentity:'JosepVerdura',declaredAt:'2026-12-02',actor:'Víctor',relation:'DECLARED_BY_VICTOR'} : null;
}
export function overlapsMonth(start: string | null, end: string | null, month: string): boolean | null {
  if (!start) return null;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return start <= last && (!end || end >= `${month}-01`);
}
export type CommissionSupplier = { id:string; contractId:string; contractCode:string|null; provider:string; fiscalName:string|null; identityVerified:boolean; amount:unknown; active:boolean; start:string|null; end:string|null; clientActive:boolean; clientStart:string|null; clientEnd:string|null };
export type CommissionSource = { sourceKey:string; pieceKey:string|null; supplierId?:string|null; contractId?:string|null; invoiceId?:string|null; providerId?:string|null; providerFiscalVerified?:boolean; amount:unknown; status:string; month:string; includedInReport:boolean };
/** Only a documentary line locator proves a distinct piece; version keys and amounts do not. */
export function draxtonCommissionPieceKey(invoiceId:string|null, locator:unknown, month:string, contractId:string|null, lineIndex?:unknown):string|null {
  if(!invoiceId||!contractId)return null;
  const hit=typeof locator==='string'?locator.match(/^factura:([^:]+):linea:(\d+)$/):null;
  if(hit&&hit[1]!==invoiceId)return null;
  const line=hit?Number(hit[2]):typeof lineIndex==='number'||typeof lineIndex==='string'&&/^\d+$/.test(lineIndex)?Number(lineIndex):null;
  return line!==null&&Number.isSafeInteger(line)&&line>=0?JSON.stringify([invoiceId,line,month,contractId]):null;
}
export type CommissionCoverage = 'EXACTLY_ONCE'|'DUPLICATE'|'MISSING_LINK'|'NOT_INCLUDED'|'INACTIVE'|'UNKNOWN_VIGENCY'|'AMBIGUOUS_LINK'|'PENDING_DOCUMENT';
/** A company/amount coincidence is never a link. Invoice ID alone is not a contract identity. */
export function summarizeDraxtonCommission(month:string, suppliers:CommissionSupplier[], sources:CommissionSource[]) {
  const rows = suppliers.filter(s => normalizeDraxtonExact(s.provider) === 'empresa consultora').map(s => {
    const inForce = s.active && s.clientActive ? overlapsMonth(s.start,s.end,month) : false;
    const clientInForce = overlapsMonth(s.clientStart,s.clientEnd,month);
    const matched = sources.filter(x => x.month === month && (x.supplierId === s.id || !x.supplierId && x.contractId === s.contractId && x.providerFiscalVerified === true && suppliers.filter(p => p.contractId === s.contractId && normalizeDraxtonExact(p.provider) === 'empresa consultora').length === 1));
    const documentary = matched.filter(x => x.status === 'REAL' && !!x.invoiceId);
    const unique = [...new Map(documentary.map(x => [x.pieceKey||x.sourceKey,x])).values()];
    const duplicate = documentary.some((x,i) => documentary.some((y,j) => j>i && (y.sourceKey===x.sourceKey || y.invoiceId===x.invoiceId && (!x.pieceKey||!y.pieceKey||x.pieceKey===y.pieceKey))));
    const ambiguous = matched.some(x => x.supplierId && x.contractId && (x.supplierId !== s.id || x.contractId !== s.contractId));
    let coverage:CommissionCoverage = inForce === false || clientInForce === false ? 'INACTIVE' : inForce === null || clientInForce === null ? 'UNKNOWN_VIGENCY' : ambiguous ? 'AMBIGUOUS_LINK' : duplicate ? 'DUPLICATE' : !matched.length ? 'MISSING_LINK' : !unique.length ? 'PENDING_DOCUMENT' : unique.some(x => !x.includedInReport) ? 'NOT_INCLUDED' : 'EXACTLY_ONCE';
    const actual = coverage==='EXACTLY_ONCE' ? sumDraxtonMoney(unique.map(x => x.amount)) : null;
    return { contractCode:s.contractCode, companyProvider:s.fiscalName ?? s.provider, providerIdentity:s.identityVerified?'VERIFIED':'unknown', commissionContratada:inForce === true && clientInForce === true ? exactMoney(s.amount) : null, actual, coverage, documentedPieces:unique.length, includedPieces:duplicate||ambiguous?0:unique.filter(x=>x.includedInReport).length, action:'RECLASSIFICATION_ONLY' as const, additionalCost:0 as const };
  });
  return {month, group:'Draxton (grupo)', line:'Comisión Comercial', aggregates:{commissionContratada:sumDraxtonMoney(rows.map(r=>r.commissionContratada)), actual:rows.length && rows.every(r=>r.actual!==null)?sumDraxtonMoney(rows.map(r=>r.actual)):null, coverage:rows.length && rows.every(r=>r.coverage==='EXACTLY_ONCE')?'EXACTLY_ONCE':'PENDING', additionalCost:0}, rows};
}
export function selectUniqueStaffToken<T extends {id:string;name:string}>(census:T[], token:string): {row:T|null;candidates:number} {
  const hits=census.filter(s=>normalizeDraxtonExact(s.name).split(/[^a-z]+/).includes(normalizeDraxtonExact(token)));
  return {row:hits.length===1?hits[0]:null,candidates:hits.length};
}
/** Subtotal visible is part of the existing cost. Unknown or duplicate must not be injected. */
export function reclassifyCommissionCost(totalCost: number|null, actual: number|null, coverage:string) {
  const valid=totalCost!==null&&actual!==null&&coverage==='EXACTLY_ONCE'&&actual>=0&&actual<=totalCost;
  return {totalCost, commissionCommercial:valid?actual:null, otherCost:valid?exactMoney(totalCost!-actual!):null, additionalCost:0, coverage:valid?'EXACTLY_ONCE':'PENDING'};
}
