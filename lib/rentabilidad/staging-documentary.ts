import { buildPlan as airePbx, AIRE_PBX_MOVED_CODES } from './documentary-aire-pbx';
import { buildPlan as aireReal } from './documentary-aire-real';
import { buildPlan as xferaFamilia, allocateByCurrentIncome } from './documentary-xfera-familia';
import { buildPlan as nominalia } from './documentary-nominalia-domains';
import { buildPlan as telefonica } from './documentary-telefonica-5022';
import { projectDocumentaryReport, restoreDocumentaryProjection, sealDocumentaryRecomposition, type DocumentaryPlan, type DocumentaryPool, type DocumentaryAllocation } from './documentary-projection';
import { buildPlan as xferaLineas } from './documentary-xfera-lineas';
import { buildPlan as telefonicaLineas } from './documentary-telefonica-lineas';
import { type CarrierLookupEvidence } from './documentary-carrier-lookup';
import { STAGING_CARRIER_LOOKUP } from './documentary-carrier-staging-evidence';

/** Local pure adapter, never a publication or supplier reader. Input is twelve OWN months,
 * already classified/reconciled/billed, BEFORE annual-services and runtime presentation. */
export const STAGING_DOCUMENTARY_VERSION = 'PR25_STAGING_DOCUMENTARY_20261216_V2' as const;
export const STAGING_CARRIER_DOCUMENTARY_VERSION = 'PR25_STAGING_DOCUMENTARY_20261216_V3' as const;
export const STAGING_CARRIER_MAP_VERSION = 'PR25_STAGING_DOCUMENTARY_LORENA_20261216_V5' as const;
export interface StagingDocumentaryOptions { carrierLines: true; carrierLookup?: CarrierLookupEvidence; carrierContractMap?: true }
type CarrierPlan = ReturnType<typeof xferaLineas> | ReturnType<typeof telefonicaLineas>;
type Row = Record<string, any>;
export interface StagingDocumentaryPlan extends DocumentaryPlan {
  blockingPending: string[];
  informationalPending: string[];
  resolvedPending: Array<{ original: string; resolution: string }>;
  unknownLines?: CarrierPlan['unknownLines'];
  cancelledLines?: CarrierPlan['cancelledLines'];
  lookupComplete?: boolean;
}
const array = (v: any): Row[] => Array.isArray(v) ? v : [];
const monthOf = (r: Row): string => r.period ?? r.month;
const cents = (n: any): number => {
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw Error('STAGING_DOCUMENTARY_INVALID_MONEY');
  return Math.round(n * 100);
};
const eq = (a: Row, b: Row) => a.source === b.source && a.provider === b.provider && (a.sourceId ?? null) === (b.sourceId ?? null);
const contracts = (r: Row): Row[] => Array.isArray(r.clients) ? array(r.clients).flatMap(c => array(c.contracts)) : array(r.contracts);
const sources = (r: Row): Array<{ product: string; source: Row }> => array(r.products).flatMap(p => array(p.sources).map(source => ({ product: p.product, source })));
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const plain = (p: DocumentaryPlan): StagingDocumentaryPlan => ({ ...p, pools: [...p.pools], pending: [...p.pending], notes: [...p.notes], blockingPending: [], informationalPending: [], resolvedPending: [] });
function resolved(p: StagingDocumentaryPlan, predicate: (s: string) => boolean, reason: string): void {
  for (const s of p.pending.filter(predicate)) p.resolvedPending.push({ original: s, resolution: reason });
  p.pending = p.pending.filter(s => !predicate(s));
  p.notes.push(reason);
}
function block(p: StagingDocumentaryPlan, message: string): void { p.pending.push(message); }
function apportion(total: number, weighted: Array<{ code: string; weight: number }>): DocumentaryAllocation[] {
  const eligible = weighted.filter(w => w.weight > 0).sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  if (!Number.isSafeInteger(total) || !eligible.length || eligible.some(w => !Number.isSafeInteger(w.weight))) throw Error('STAGING_DOCUMENTARY_RESIDUAL_WEIGHTS_REQUIRED');
  const denominator = eligible.reduce((s, w) => s + BigInt(w.weight), BigInt(0));
  const parts = eligible.map(w => ({ contractCode: w.code, amountCents: Number(BigInt(total) * BigInt(w.weight) / denominator), remainder: BigInt(total) * BigInt(w.weight) % denominator }));
  const left = total - sum(parts.map(p => p.amountCents));
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder ? a.contractCode < b.contractCode ? -1 : 1 : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < left; i++) ranked[i].amountCents++;
  return parts.map(({ contractCode, amountCents }) => ({ contractCode, amountCents }));
}
function placements(r: Row, source: Row): Array<{ contract: Row; amount: number }> {
  return contracts(r).flatMap(contract => array(contract.costSources).filter(s => eq(s, source)).map(s => {
    if (s.status !== source.status) throw Error('STAGING_DOCUMENTARY_SOURCE_STATE_CONFLICT');
    return { contract, amount: cents(s.amount) };
  }));
}
function replayPartial(r: Row, pool: DocumentaryPool, native: { product: string; source: Row }, allocations: DocumentaryAllocation[]): void {
  const old = placements(r, native.source), total = cents(native.source.amount);
  if (sum(old.map(o => o.amount)) !== total) throw Error(`STAGING_DOCUMENTARY_EXACT_NATIVE_PLACEMENTS_REQUIRED:${native.source.source}`);
  pool.replaceSourceKeys = [];
  pool.reserveFromSource = [{ product: native.product, source: native.source.source, ...(native.source.sourceId ? { sourceId: native.source.sourceId } : {}), amountCents: pool.amountCents }];
  pool.removeContractSources = old.map(o => ({ contractCode: o.contract.contractCode, source: native.source.source, provider: native.source.provider, ...(native.source.sourceId ? { sourceId: native.source.sourceId } : {}) }));
  pool.replayResidual = [{ product: native.product, source: native.source.source, ...(native.source.sourceId ? { sourceId: native.source.sourceId } : {}), amountCents: total - pool.amountCents, allocations }];
}
const VOLA = 'Xfera, Yoigo y Xtra pagados por Vola';
const VOLA_KEY = 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11';
const JOINT = ['2038', '2815', '3208', '3862'];
function volaNative(r: Row): { product: string; source: Row } | undefined {
  const matches = sources(r).filter(e => e.product === 'Cablemóvil/Xfera' && e.source.source === 'AUTO_LAST_KNOWN_EXTERNAL' && e.source.provider === VOLA);
  const external = array(r.externalCosts).filter(e => e.key === VOLA_KEY);
  if (matches.length !== 1 || matches[0].source.payer !== 'Vola' || matches[0].source.status !== 'ESTIMADO' || cents(matches[0].source.amount) !== 29300 || external.length !== 1) return;
  const e = external[0];
  if (e.month !== '2026-11' || e.product !== 'Cablemóvil/Xfera' || e.provider !== VOLA || e.payer !== 'Vola' || e.source !== 'AUTO_LAST_KNOWN_EXTERNAL' || cents(e.amount) !== 29300 || (e.status ?? e.state) !== 'ESTIMADO') return;
  return matches[0];
}
function adaptVola(r: Row, pbx: StagingDocumentaryPlan, family: StagingDocumentaryPlan): void {
  const native = volaNative(r), moved = new Set<string>(AIRE_PBX_MOVED_CODES);
  if (!native) {
    family.pools = [];
    block(family, `VOLA_EXACT_IDENTITY_REQUIRED:${VOLA_KEY}; unique provider/source/payer/month EST 29300c required.`);
    return;
  }
  const old = placements(r, native.source);
  if (sum(old.map(o => o.amount)) !== 29300) { family.pools = []; block(family, 'VOLA_EXACT_NATIVE_PLACEMENTS_REQUIRED: full 29300c attribution census required.'); return; }
  const familyPool = family.pools[0];
  const familyReady = familyPool && family.pending.every(s => /^(PARTITION_REQUIRED|EXACT_REPLACEMENT_REQUIRED):/.test(s));
  const jointRows = JOINT.map(code => contracts(r).find(k => k.contractCode === code));
  const jointReady = jointRows.every(k => k && k.product === 'Cablemóvil/Xfera' && k.provider === 'Cablemóvil');
  const joint = jointReady ? allocateByCurrentIncome(3948, jointRows as Row[]) : [];
  if (!jointReady) block(family, `CACATUA_JOINT_CENSUS_REQUIRED:${JOINT.join(',')}; 3948c not additive.`);
  if (familyReady && jointReady) {
    const excluded = new Set([...AIRE_PBX_MOVED_CODES, ...JOINT, ...familyPool.allocations.flatMap(a => a.contractCode ? [a.contractCode] : [])]);
    const remainder = apportion(29300 - 15940 - 3948, old.filter(o => !excluded.has(o.contract.contractCode) && o.contract.product === native.product).map(o => ({ code: o.contract.contractCode, weight: o.amount })));
    familyPool.status = 'REAL';
    familyPool.invoiceNumber = 'CC260000006034';
    familyPool.description = 'Declaración REAL base sin IVA de Víctor: 15940c mensuales, referencia septiembre CC260000006034; reserva exacta de Vola, sin alta de 5000c ni invoiceId inventado.';
    replayPartial(r, familyPool, native, [...joint, ...remainder]);
    resolved(family, s => /^(PARTITION_REQUIRED|EXACT_REPLACEMENT_REQUIRED):/.test(s), 'RESOLVED_BY_DECLARATION: la declaración autoriza reservar 15940c dentro de la identidad exacta Vola 29300c. Se retiran TODAS sus atribuciones antiguas y se reproduce residual EST 13360c: Cacatúa conjunta 3948c + resto 9412c según pesos nativos previos, excluidos los 36 movidos y familia. Sin gasto adicional.');
    family.notes = family.notes.filter(s => !s.startsWith('ESTIMADO expresa') && !s.startsWith('Pool propuesto bloqueado'));
    resolved(pbx, s => s.startsWith('SCOPED_SOURCE_SPLIT_REQUIRED:'), 'RESOLVED_PROVIDER_SCOPED: retirada de las porciones Vola de los 36 movidos incluida en reserva/replay de familia; executor aísla provider/source/sourceId. No wildcard AUTO de otros proveedores.');
  } else {
    // Family cannot execute; PBX can still conservatively release the moved Vola shares.
    family.pools = [];
    const retained = old.filter(o => !moved.has(o.contract.contractCode));
    const released = sum(old.filter(o => moved.has(o.contract.contractCode)).map(o => o.amount));
    if (released > 0) {
      const extra = apportion(released, retained.filter(o => o.contract.product === native.product).map(o => ({ code: o.contract.contractCode, weight: o.amount })));
      const shares = new Map(extra.map(a => [a.contractCode, a.amountCents]));
      pbx.pools.push({ key: 'documentary:aire-pbx:release:vola-scoped', source: native.source.source, ...(native.source.sourceId ? { sourceId: native.source.sourceId } : {}), provider: VOLA, status: 'ESTIMADO', amountCents: 29300, sourceMonth: '2026-11', description: 'Replay Vola exacto para liberar sólo los 36 movidos; presupuesto 29300c intacto. Familia pendiente.', replaceSourceKeys: [native.source.source], allocations: retained.map(o => ({ contractCode: o.contract.contractCode, amountCents: o.amount + (shares.get(o.contract.contractCode) ?? 0) })) });
      resolved(pbx, s => s.startsWith('SCOPED_SOURCE_SPLIT_REQUIRED:'), 'RESOLVED_PROVIDER_SCOPED: replay exclusivo de la identidad Vola exacta; proveedores homónimos intactos.');
    }
  }
  block(family, 'CACATUA_1025_PENDING: clasificación/documentación propia pendiente; sin nuevo importe ni eliminación del presupuesto nativo.');
}
function adaptNominalia(r: Row, p: StagingDocumentaryPlan): void {
  for (const pool of p.pools) {
    if (monthOf(r) === '2026-05') {
      const spec = pool.invoiceNumber === '7226039577' ? { id: '46a5f203-4899-4bb3-8b9d-77913847ae1b', total: 3895, part: 1245 } : pool.invoiceNumber === '7226045659' ? { id: '7e291c56-18ab-4949-94cd-a47a6db74c10', total: 8630, part: 2920 } : undefined;
      if (!spec) continue;
      const matches = sources(r).filter(e => e.product === 'Dominios' && e.source.provider === pool.provider && e.source.source === `factura:${spec.id}:linea:0` && e.source.sourceId === spec.id && e.source.status === 'REAL' && cents(e.source.amount) === spec.total);
      if (matches.length !== 1 || pool.amountCents !== spec.part) continue;
      const old = placements(r, matches[0].source);
      replayPartial(r, pool, matches[0], apportion(spec.total - spec.part, old.map(o => ({ code: o.contract.contractCode, weight: o.amount }))));
      pool.status = 'REAL'; delete pool.sourceId;
      pool.description += ` Partición autorizada por Víctor de la fuente REAL nativa ${spec.id}: ${spec.part}c estructura y ${spec.total - spec.part}c residual REAL. El residual conserva pesos relativos históricos de TODOS los contratos, incluidos ingresos cero; no elige beneficiarios por ingresos.`;
      resolved(p, s => s.startsWith(`PARTITION_REQUIRED: factura:${spec.id}:linea:0;`), `RESOLVED_DECLARED_PARTITION:${spec.id}; ${spec.total}-${spec.part}=${spec.total - spec.part}c REAL residual; fuente de declaración sin ID ficticio, reserva exacta + retiro/replay de atribuciones antiguas.`);
    }
    if (pool.invoiceNumber === '7226095655') {
      pool.status = 'REAL';
      pool.description = 'Declaración REAL base sin IVA de Víctor: joelbenet.com 1675c, 30/11/2026, referencia 7226095655, estructura a cuenta Joel. Compra nueva declarada; sin invoiceId y sin mover 5111 / EXCATRANS.';
      const unrelated = sources(r).filter(e => e.source.provider === pool.provider && e.source.source !== pool.source && ![
        'estimacion:2026-11:factura:8004e3ab-a8c6-4eb5-8eab-cc4f3f51c985:linea:0',
        'estimacion:2026-11:factura:13fbecac-93ff-42cf-8656-39e7f46c0ba0:linea:0',
      ].includes(e.source.source));
      if (unrelated.length) block(p, `JOEL_NON_DUPLICATION_UNPROVEN:7226095655; otras fuentes Nominalia sin alcance excluyente=${unrelated.map(e => e.source.source).join(',')}. No sumar hasta acreditar independencia; no elegir por importe.`);
      else p.notes.push('JOEL_NON_DUPLICATION_PROVEN: censo de productos del mes sin otra compra REAL Nominalia ni fuente de alcance desconocido; sólo los dos arrastres históricos exactos de septiembre que se revierten. 1675c es nuevo gasto declarado, no reserva por capacidad ni match con 5111.');
    }
  }
  // Joel is independent of the ISP contract; an absent 5111 is not permission to fuzzy match.
  resolved(p, s => s.startsWith('JOEL_CENSUS_REQUIRED:'), 'RESOLVED_JOEL_STRUCTURE_ONLY: la compra declarada no depende de enlazar un contrato ISP. 5111 y sus ingresos/cliente permanecen intactos; nunca fuzzy match.');
}
function finish(p: StagingDocumentaryPlan): StagingDocumentaryPlan {
  p.informationalPending = p.pending.filter(s => s.startsWith('EXTRA_4_IP:') || s.startsWith('CACATUA_1025_PENDING:'));
  p.blockingPending = p.pending.filter(s => !p.informationalPending.includes(s));
  // Never execute an additive proposal whose own unresolved text requires partition.
  if (p.id === 'aire-real' && p.blockingPending.length || p.id === 'telefonica-5022' && p.blockingPending.length) p.pools = [];
  if (p.id === 'xfera-familia' && p.blockingPending.length) p.pools = [];
  if (p.id === 'nominalia-domains') p.pools = p.pools.filter(pool => !p.blockingPending.some(s => s.includes(pool.invoiceNumber ?? '\u0000') || pool.reserveFromSource?.some(ref => s.includes(ref.source))));
  return p;
}
/** UI/test API: exactly five plans for this own report; pending != global execution veto.
 * `pending` preserves unresolved questions; blockingPending concerns only associated pools.
 * Missing invoiceId is never itself a blocker: user declarations are financial authority. */
export function buildStagingDocumentaryPlans(report: Record<string, any>, options?: StagingDocumentaryOptions): StagingDocumentaryPlan[] {
  const r = restoreDocumentaryProjection(report), month = monthOf(r);
  if (!/^2026-(0[1-9]|1[0-2])$/.test(month)) throw Error('STAGING_DOCUMENTARY_MONTH_REQUIRED');
  if (options) {
    if (options.carrierLines !== true) throw Error('STAGING_CARRIER_POLICY_REQUIRED');
    return buildCarrierPlans(r, { ...options, carrierLookup: options.carrierLookup ?? STAGING_CARRIER_LOOKUP });
  }
  const make = (id: string, build: (r: Row) => DocumentaryPlan): StagingDocumentaryPlan => {
    if (id !== 'nominalia-domains' && month !== '2026-11') return plain({ id, month, pools: [], notes: ['NOOP: noviembre exclusivamente.'], pending: [] });
    try { return plain(build(r)); } catch (e) { return plain({ id, month, pools: [], notes: [], pending: [`PLAN_VALIDATION_FAILED:${id}:${(e as Error).message}`] }); }
  };
  const plans = [make('aire-pbx', airePbx), make('aire-real', aireReal), make('xfera-familia', xferaFamilia), make('nominalia-domains', nominalia), make('telefonica-5022', telefonica)];
  if (month === '2026-11') {
    // The explicit 17:30 declaration replaces the whole Aire estimate and includes
    // the four surplus IPs. It does not authorise changing the later Telefonica total.
    try { adaptVola(r, plans[0], plans[2]); } catch (e) { plans[2].pools = []; block(plans[2], `VOLA_RESIDUAL_REPLAY_BLOCKED:${(e as Error).message}`); }
  }
  try { adaptNominalia(r, plans[3]); } catch (e) { plans[3].pools = []; block(plans[3], `NOMINALIA_RESIDUAL_REPLAY_BLOCKED:${(e as Error).message}`); }
  return plans.map(finish);
}

/** A complete new source policy supersedes the former one; they never both spend
 * the same source. An unavailable Telefonica lookup keeps the approved 5022
 * policy only, with an explicit blocking plan for the newly authorized total. */
function buildCarrierPlans(r: Row, options: StagingDocumentaryOptions): StagingDocumentaryPlan[] {
  const traditional = buildStagingDocumentaryPlans(r);
  if (monthOf(r) !== '2026-11') return traditional;
  const wrap = (p: CarrierPlan): StagingDocumentaryPlan => ({ ...p, resolvedPending: [] });
  const safe = (id: string, build: () => CarrierPlan): StagingDocumentaryPlan => {
    try { return wrap(build()); }
    catch (error) { const message = `PLAN_VALIDATION_FAILED:${id}:${(error as Error).message}`; return { id, month: monthOf(r), pools: [], notes: [], pending: [message], blockingPending: [message], informationalPending: [], resolvedPending: [], unknownLines: [], lookupComplete: false }; }
  };
  const mapOptions = options.carrierContractMap ? { carrierContractMap: true } as const : undefined;
  const xfera = safe('xfera-lineas', () => xferaLineas(r, options.carrierLookup, mapOptions));
  const tele = safe('telefonica-lineas', () => telefonicaLineas(r, options.carrierLookup, mapOptions));
  const result = traditional.slice();
  if (!xfera.blockingPending.length && xfera.pools.length) {
    const pbx = plain(airePbx(r, { xferaReleaseOwner: 'xfera-lineas' }));
    const pbxFinished = finish(pbx);
    if (pbxFinished.blockingPending.length) {
      const message = 'XFERA_PBX_COORDINATION_REQUIRED: exact PBX must validate before the four-source owner changes.';
      xfera.pools = []; xfera.pending.push(message); xfera.blockingPending.push(message); result.push(xfera);
    } else {
      result[0] = pbxFinished; result[2] = xfera;
      xfera.informationalPending.push('CACATUA_1025_PENDING: mantener clasificación nativa y revisión, sin nuevo importe.');
      xfera.pending.push(xfera.informationalPending[xfera.informationalPending.length - 1]);
    }
  } else result.push(xfera);
  if (!tele.blockingPending.length && tele.pools.length) result[4] = tele;
  else result.push(tele);
  return result;
}

type Delta = { product: number; productKnown: number; group: number; groupKnown: number };
const zero = (): Delta => ({ product: 0, productKnown: 0, group: 0, groupKnown: 0 });
const plus = (a: Delta, b: Delta): Delta => ({ product: a.product + b.product, productKnown: a.productKnown + b.productKnown, group: a.group + b.group, groupKnown: a.groupKnown + b.groupKnown });
function adjust(row: Row | undefined, cost: number, known: number): void {
  if (!row || !cost && !known) return;
  for (const field of ['cost', 'rawCost']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) + cost) / 100;
  if (typeof row.knownCost === 'number') row.knownCost = (cents(row.knownCost) + known) / 100;
  for (const field of ['estimatedCost', 'rawEstimatedCost']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) + cost - known) / 100;
  for (const field of ['margin', 'afterPersonal', 'marginRecurring']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) - cost) / 100;
  if (typeof row.costRecurring === 'number') row.costRecurring = (cents(row.costRecurring) + known) / 100;
  const provisional = row.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE' ? cost : known;
  for (const field of ['provisionalMargin', 'afterPersonalProvisional']) if (typeof row[field] === 'number') row[field] = (cents(row[field]) - provisional) / 100;
  if (typeof row.afterPersonalCents === 'string' && /^-?\d+$/.test(row.afterPersonalCents)) row.afterPersonalCents = (BigInt(row.afterPersonalCents) - BigInt(cost)).toString();
  const income = row.marginIncome ?? row.rawIncome ?? row.income;
  for (const [pct, value] of [['marginPct', 'margin'], ['afterPersonalMarginPct', 'afterPersonal'], ['provisionalMarginPct', 'provisionalMargin'], ['afterPersonalProvisionalMarginPct', 'afterPersonalProvisional']]) if (typeof row[pct] === 'number') row[pct] = typeof income === 'number' && income !== 0 && typeof row[value] === 'number' ? Math.round(10000 * row[value] / income) / 100 : null;
}
function blockDelta(block: Row | undefined, d: Delta): void {
  if (!block) return;
  adjust(array(block.blocks).find(b => b.id === 'IO_TELECOM'), d.product, d.productKnown);
  adjust(block.total, d.group, d.groupKnown);
}
function ownDelta(r: Row): Delta {
  const d = r.controls?.documentaryAttribution?.byMonth?.[monthOf(r)];
  return d ? { product: Number(d.productCostDeltaCents), productKnown: Number(d.knownDeltaCents), group: Number(d.groupCostDeltaCents), groupKnown: Number(d.groupKnownDeltaCents) } : zero();
}
function serviceMirror(r: Row): any {
  const view = structuredClone(r.serviceDevengo);
  for (const p of array(view?.products)) {
    const d = array(r.controls?.documentaryAttribution?.productDeltas).find(d => d.product === p.product);
    if (d) adjust(p, Number(d.costDeltaCents), Number(d.knownDeltaCents));
  }
  return view;
}
/** No IO. Full-year mirrors use delta[mirror.month], never the selected-month delta.
 * Annual/YTD totals receive the sum of applicable OWN-month deltas over the original
 * classified+billed baseline. Documentary structure is not added a second time. */
export function projectStagingDocumentaryReports(reports: readonly Record<string, any>[], options?: StagingDocumentaryOptions): Record<string, any>[] {
  if (reports.length !== 12 || new Set(reports.map(monthOf)).size !== 12 || reports.some(r => !/^2026-(0[1-9]|1[0-2])$/.test(monthOf(r)))) throw Error('STAGING_DOCUMENTARY_TWELVE_OWN_MONTHS_REQUIRED');
  const originals = reports.map(restoreDocumentaryProjection).sort((a, b) => monthOf(a).localeCompare(monthOf(b)));
  const plans = originals.map(r => buildStagingDocumentaryPlans(r, options));
  const own = originals.map((r, i) => projectDocumentaryReport(r, plans[i], { enabled: true, environment: 'STAGING', basis: 'OWN_MONTH_AFTER_RECONCILIATION_AND_BILLED_BEFORE_ANNUAL' }));
  const byMonth = new Map(own.map(r => [monthOf(r), r]));
  const deltas = new Map(own.map(r => [monthOf(r), ownDelta(r)]));
  const annualStructureLines = own.flatMap(r => r.controls.documentaryStructure.lines);
  const results = own.map((projected, index) => {
    const original = originals[index], r = structuredClone(projected), month = monthOf(r);
    const through = original.businessBlocks?.ytd && Object.prototype.hasOwnProperty.call(original.businessBlocks.ytd, 'closedThrough') ? original.businessBlocks.ytd.closedThrough : month;
    const closed = (m: string) => typeof through === 'string' && m <= through;
    const ytd = [...deltas].filter(([m]) => closed(m)).reduce((a, [, d]) => plus(a, d), zero());
    for (const mirror of array(r.monthly)) {
      const ownReport = byMonth.get(mirror.month)!;
      if (!ownReport) throw Error('STAGING_DOCUMENTARY_MIRROR_MONTH_REQUIRED');
      if (Array.isArray(mirror.products)) mirror.products = structuredClone(ownReport.products);
      if (Array.isArray(mirror.clients)) mirror.clients = structuredClone(ownReport.clients);
      if (Array.isArray(mirror.contracts)) mirror.contracts = structuredClone(ownReport.contracts ?? contracts(ownReport));
      if (mirror.serviceDevengo !== undefined) mirror.serviceDevengo = serviceMirror(ownReport);
      const baseline = array(original.monthly).find(m => m.month === mirror.month);
      if (baseline?.consolidated) { mirror.consolidated = structuredClone(baseline.consolidated); const d = deltas.get(mirror.month)!; adjust(mirror.consolidated, d.group, d.groupKnown); }
    }
    if (r.serviceDevengo !== undefined) {
      // Preserve native service-period operations: documentary costs are invoice-month,
      // not an invented monthly service accrual. The optional cost mirrors use own delta.
      r.serviceDevengo = serviceMirror(projected);
    }
    if (r.businessBlocks) {
      r.businessBlocks.months = structuredClone(original.businessBlocks.months);
      for (const b of array(r.businessBlocks.months)) blockDelta(b, deltas.get(b.month) ?? zero());
      r.businessBlocks.selected = structuredClone(original.businessBlocks.selected);
      blockDelta(r.businessBlocks.selected, deltas.get(month)!);
      r.businessBlocks.ytd = structuredClone(original.businessBlocks.ytd);
      blockDelta(r.businessBlocks.ytd, ytd);
    }
    for (const key of ['ytd', 'consolidatedYtd', 'consolidatedAnnual']) if (original.summary?.[key]) { r.summary[key] = structuredClone(original.summary[key]); adjust(r.summary[key], ytd.group, ytd.groupKnown); }
    if (original.summary?.december) { r.summary.december = structuredClone(original.summary.december); const d = deltas.get('2026-12')!; adjust(r.summary.december, d.group, d.groupKnown); }
    for (const key of ['ytd', 'annual']) if (original.consolidated?.[key]) { r.consolidated[key] = structuredClone(original.consolidated[key]); adjust(r.consolidated[key], ytd.group, ytd.groupKnown); }
    for (const [m, baseline] of Object.entries(original.consolidated?.byMonth ?? {}) as Array<[string, Row]>) { r.consolidated.byMonth[m] = structuredClone(baseline); const d = deltas.get(m) ?? zero(); adjust(r.consolidated.byMonth[m], d.group, d.groupKnown); }
    const allStructureMonths = Object.fromEntries(own.map(other => [monthOf(other), structuredClone(other.controls.documentaryStructure.monthly[monthOf(other)])]));
    const structure = r.controls.documentaryStructure;
    structure.lines = structuredClone(annualStructureLines);
    structure.monthly = allStructureMonths;
    structure.closedThrough = through;
    const closedLines = annualStructureLines.filter(l => closed(l.month));
    const amount = closedLines.reduce((n, l) => n + BigInt(l.amountCents), BigInt(0));
    const known = closedLines.filter(l => l.state === 'REAL').reduce((n, l) => n + BigInt(l.amountCents), BigInt(0));
    structure.yearly = { amountCents: amount.toString(), knownCents: known.toString(), estimatedCents: (amount - known).toString() };
    const blocked = plans.some(ps => ps.some(p => p.blockingPending.length));
    const carrierPlans = plans.flat().filter(p => p.id === 'xfera-lineas' || p.id === 'telefonica-lineas');
    const pendingLines = own.flatMap(other => array(other.controls?.documentaryAttribution?.pendingLines));
    const recipientPending = pendingLines.length > 0;
    if (options?.carrierContractMap) {
      r.controls.documentaryAttribution.pendingLines = structuredClone(pendingLines);
      r.controls.documentaryAttribution.pendingRecipientCents = pendingLines.filter(l => l.month === month).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString();
      r.controls.documentaryAttribution.pendingRecipientYearlyCents = pendingLines.filter(l => closed(l.month)).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString();
    }
    const appliedTele = carrierPlans.some(p => p.id === 'telefonica-lineas' && p.pools.length > 0 && !p.blockingPending.length);
    r.controls.stagingDocumentary = { version: options?.carrierContractMap ? STAGING_CARRIER_MAP_VERSION : options ? STAGING_CARRIER_DOCUMENTARY_VERSION : STAGING_DOCUMENTARY_VERSION, environment: 'STAGING', readOnly: true, published: false, ownMonthBeforeAnnual: true, ownMonths: own.map(monthOf), acceptanceComplete: !blocked && !recipientPending, partial: blocked || recipientPending,
      informationalReviewOutstanding: plans.some(ps => ps.some(p => p.informationalPending.length)),
      deferredTelefonicaTotal: { amountCents: '259213', applied: appliedTele, authorized: !!options, reason: options ? appliedTele ? 'Total autorizado de líneas aplicado una vez; el antiguo plan 5022 queda sustituido.' : 'Total autorizado; pendiente de casado acreditado por telefono_contrato, sin inventar resultados de ISP.' : 'Revisión posterior con Víctor; sólo 5022 autorizado ahora.' },
      ...(options ? { carrierLineAttribution: { declaredTelefonicaCents: '259213', declaredCableProviderCents: '329877', lookupComplete: carrierPlans.every(p => p.lookupComplete === true),
        appliedCable: carrierPlans.some(p => p.id === 'xfera-lineas' && p.pools.length > 0 && !p.blockingPending.length), appliedTelefonica: appliedTele,
        ...(options.carrierContractMap ? { documentaryContractMap: true, provenance: 'LORENA_CONTRACTS_20261216', ispExportClaimed: false,
          reviewProvenance: 'VICTOR_LORENA_ASSIGNMENTS_20261216',
          financialCostComplete: !blocked, recipientAssignmentComplete: !recipientPending, pendingLines: structuredClone(pendingLines),
          reclaimMovistarCents: annualStructureLines.filter(l => l.month === month && l.label.startsWith('línea de baja – reclamar a Movistar')).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString(),
          reclaimXferaCents: annualStructureLines.filter(l => l.month === month && l.label.includes('reclamar a Xfera')).reduce((s, l) => s + BigInt(l.amountCents), BigInt(0)).toString() } : {}),
        unknownLines: carrierPlans.flatMap(p => p.unknownLines ?? []) } } : {}),
      pendingByMonth: Object.fromEntries(plans.map((ps, i) => [monthOf(originals[i]), ps.flatMap(p => p.pending.map(message => ({ planId: p.id, message, blocksFinancialPool: p.blockingPending.includes(message) })))])), sourceAssignmentsChanged: false, nativeDocumentsChanged: false };
    r.controls.documentaryAttribution.byMonth = Object.fromEntries(own.map(other => [monthOf(other), structuredClone(other.controls.documentaryAttribution.byMonth[monthOf(other)])]));
    return sealDocumentaryRecomposition(projected, r);
  });
  const indexed = new Map(results.map(r => [monthOf(r), r]));
  return reports.map(r => indexed.get(monthOf(r))!);
}
