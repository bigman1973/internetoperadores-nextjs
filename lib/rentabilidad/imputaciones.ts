import { z } from 'zod';
import { RentabilidadError, monthSchema, sourceHash, moneyToCents } from './types';
import { canonicalProduct, classifyIncomeLine, normalize } from './engine';

export const IMPUTACIONES_PRIVATE_KIND = 'imputacionesConfigPrivado';
export const IMPUTACIONES_PRIVATE_KEY = 'imputaciones:config:v1';
export const IMPUTACIONES_ENGINE = '2026-12-02.imputaciones-area5-mensual-v2';
const ZERO = BigInt(0), ONE = BigInt(1), HUNDRED = BigInt(100), BP = BigInt(10000);
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const percentage = z.number().finite().min(0).max(100).refine(v => /^\d+(?:\.\d{1,2})?$/.test(String(v)), 'PERCENTAGE_INVALID');
const centsSchema = z.string().regex(/^(0|[1-9]\d{0,14})$/).nullable();
export const imputacionesPersonSchema = z.object({
  employeeId: z.string().min(1).max(120), classification: z.enum(['CLIENTES', 'ESTRUCTURA']),
  clientsPercentage: percentage, monthlyCostCents: centsSchema,
}).strict().refine(p => p.classification !== 'ESTRUCTURA' || p.clientsPercentage === 0, 'STRUCTURE_PERCENTAGE_MUST_BE_ZERO');
export const imputacionesConfigSchema = z.object({
  effectiveFrom: monthSchema, revenueWeight: percentage, contractsWeight: percentage,
  scope: z.object({ telecomIO: z.boolean(), internetDraxton: z.boolean() }).strict(),
  people: z.array(imputacionesPersonSchema).max(500),
}).strict().superRefine((c, ctx) => {
  if (basisPoints(c.revenueWeight) + basisPoints(c.contractsWeight) !== BP) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'WEIGHTS_MUST_SUM_100' });
  if (new Set(c.people.map(p => p.employeeId)).size !== c.people.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'DUPLICATE_EMPLOYEE' });
});
export type ImputacionesConfig = z.infer<typeof imputacionesConfigSchema>;
export type ImputacionesPerson = ImputacionesConfig['people'][number];
export type ImputacionesStaff = { id: string; label: string };
export type ImputacionesVersion = { id: string; version: number; actorId: number; createdAt: string; config: ImputacionesConfig; changes: string[]; simulationToken?: string; requestHash?: string; simulation?: ImputacionesSimulation };
export type ImputacionesCost = { employeeId: string; monthlyCostCents: string | null; costSource: 'AREA5' | 'MANUAL' | 'PENDING'; percentageDraxton: number | null; alreadyIncludedInScope?: boolean; costBasis?: string; sourceMonth?: string | null; estimated?: boolean };
export type ImputacionesBlock = 'ioTelecom' | 'draxtonGroup';
export type ImputacionesLine = { key: string; clientCode: string; block?: ImputacionesBlock; incomeCents: string | null; contributionCents: string | null; contractCount: number; contractsKnown: boolean };
export type ImputacionesSimulation = {
  state: 'CALCULADO' | 'ESTIMADO' | 'PENDIENTE'; sourceBasis: 'FUENTE_ACTUAL_299'; month: string;
  totals: { incomeCents: string | null; contributionCents: string | null; poolCents: string | null; afterPersonalCents: string | null; afterMarginPct: number | null };
  top10: { clientCode: string; incomeCents: string | null; contributionCents: string | null; allocatedCents: string | null; afterPersonalCents: string | null }[];
  notes: string[];
  scopeTotals?: ImputacionesSimulation['totals'];
  /** Aggregate only: exact sum of the same client allocations, never employee costs. */
  blockPools?: { ioTelecomCents: string | null; draxtonGroupCents: string | null };
};
export type ImputacionesProjection = ImputacionesSimulation & { clients: ImputacionesSimulation['top10'] };
export function basisPoints(v: number): bigint {
  const [whole, fraction = ''] = String(v).split('.');
  return BigInt(whole) * HUNDRED + BigInt(fraction.padEnd(2, '0'));
}
export function canonicalImputacionesConfig(raw: unknown): ImputacionesConfig {
  const parsed = imputacionesConfigSchema.safeParse(raw);
  if (!parsed.success) throw new RentabilidadError('IMPUTACIONES_INVALID_CONFIG', 400);
  return { ...parsed.data, people: parsed.data.people.slice().sort((a, b) => compare(a.employeeId, b.employeeId)) };
}
export function defaultImputacionesConfig(staff: readonly ImputacionesStaff[], effectiveFrom: string): ImputacionesConfig {
  const candidates = (token: string) => staff.filter(p => normalize(p.label).split(' ').includes(token));
  const david = candidates('david'), esteve = candidates('esteve');
  const ids = new Set([...(david.length === 1 ? [david[0].id] : []), ...(esteve.length === 1 ? [esteve[0].id] : [])]);
  if (david.length === 1 && esteve.length === 1 && david[0].id === esteve[0].id) ids.clear();
  const lorena = candidates('lorena'); if (lorena.length === 1) ids.delete(lorena[0].id);
  return canonicalImputacionesConfig({ effectiveFrom, revenueWeight: 50, contractsWeight: 50, scope: { telecomIO: true, internetDraxton: true }, people: staff.map(p => ({ employeeId: p.id, classification: ids.has(p.id) ? 'CLIENTES' : 'ESTRUCTURA', clientsPercentage: ids.has(p.id) ? 100 : 0, monthlyCostCents: null })) });
}
/** La vigencia económica prevalece; desempate por fecha e id, nunca orden incidental SQL. */
export function effectiveImputacionesVersion(rows: readonly ImputacionesVersion[], month: string): ImputacionesVersion | null {
  monthSchema.parse(month);
  return rows.filter(r => r.config.effectiveFrom <= month).slice().sort((a, b) => compare(b.config.effectiveFrom, a.config.effectiveFrom) || compare(b.createdAt, a.createdAt) || compare(b.id, a.id))[0] ?? null;
}
export function completeImputacionesConfig(config: ImputacionesConfig, staff: readonly ImputacionesStaff[]): ImputacionesConfig {
  const current = new Map(config.people.map(p => [p.employeeId, p]));
  const defaults = defaultImputacionesConfig(staff, config.effectiveFrom);
  // Nuevos empleados tras una versión guardada son estructura pendiente, no una nueva coincidencia privilegiada.
  return canonicalImputacionesConfig({ ...config, people: defaults.people.map(p => current.get(p.employeeId) ?? { ...p, classification: 'ESTRUCTURA', clientsPercentage: 0 }) });
}
export function validateImputacionesCensus(config: ImputacionesConfig, staff: readonly ImputacionesStaff[]): void {
  const ids = new Set(staff.map(p => p.id));
  if (config.people.length !== ids.size || config.people.some(p => !ids.has(p.employeeId))) throw new RentabilidadError('IMPUTACIONES_CENSUS_CHANGED', 409);
}
/** Auditoría de campos sin antes/después monetarios ni nombres nominales. */
export function imputacionesChanges(before: ImputacionesConfig | null, after: ImputacionesConfig): string[] {
  if (!before) return ['CONFIG_CREATED'];
  const changes: string[] = [];
  for (const field of ['effectiveFrom', 'revenueWeight', 'contractsWeight'] as const) if (before[field] !== after[field]) changes.push(field);
  for (const field of ['telecomIO', 'internetDraxton'] as const) if (before.scope[field] !== after.scope[field]) changes.push(`scope.${field}`);
  const previous = new Map(before.people.map(p => [p.employeeId, p]));
  for (const p of after.people) {
    const old = previous.get(p.employeeId);
    for (const field of ['classification', 'clientsPercentage', 'monthlyCostCents'] as const) if (!old || old[field] !== p[field]) changes.push(`employee:${p.employeeId}:${field === 'monthlyCostCents' ? 'costChanged' : field}`);
  }
  for (const p of before.people) if (!after.people.some(next => next.employeeId === p.employeeId)) changes.push(`employee:${p.employeeId}:removed`);
  return changes;
}
function ratio(value: unknown): { n: bigint; d: bigint } | null {
  if (value === null || value === undefined || !['string', 'number'].includes(typeof value)) return null;
  const text = String(value);
  if (!/^\d+(?:\.\d{1,12})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.'), d = BigInt(10) ** BigInt(fraction.length);
  return { n: BigInt(whole) * d + BigInt(fraction || '0'), d };
}
export function sumDraxtonPercent(values: readonly unknown[]): number | null {
  const parts = values.map(ratio); if (parts.some(v => !v)) return null;
  const d = parts.reduce((s, p) => p!.d > s ? p!.d : s, ONE), n = parts.reduce((s, p) => s + p!.n * (d / p!.d), ZERO);
  return n > HUNDRED * d ? null : Number(n) / Number(d);
}
export function payrollToCents(value: unknown): string | null {
  const p = ratio(value); return p ? ((p.n * HUNDRED + p.d / BigInt(2)) / p.d).toString() : null;
}
function integer(v: string | null): bigint | null { return v !== null && /^-?\d+$/.test(v) ? BigInt(v) : null; }
function floorShare(n: bigint, d: bigint) {
  const a = n / d, r = n % d;
  return r < ZERO ? { amount: a - ONE, remainder: r + d } : { amount: a, remainder: r };
}
function marginPercent(after: bigint | null, income: bigint | null): number | null {
  if (after === null || income === null || income === ZERO) return null;
  const n = after * BP, sign = n * income < ZERO ? -1 : 1, abs = (v: bigint) => v < ZERO ? -v : v;
  return sign * Number((abs(n) + abs(income) / BigInt(2)) / abs(income)) / 100;
}
/** Preserve client rounding; split mixed clients by their global revenue/contract weights. */
export function imputacionesBlockPools(config: ImputacionesConfig, lines: readonly ImputacionesLine[], allocations: readonly { clientCode: string; allocatedCents: string | null }[]) {
  const pending = { ioTelecomCents: null, draxtonGroupCents: null };
  const rw = basisPoints(config.revenueWeight), cw = basisPoints(config.contractsWeight);
  if (!lines.length || lines.some(l => !l.block || rw > ZERO && integer(l.incomeCents) === null || cw > ZERO && (!l.contractsKnown || !Number.isSafeInteger(l.contractCount) || l.contractCount < 0)) || allocations.some(c => integer(c.allocatedCents) === null)) return pending;
  const revenue = (l: ImputacionesLine) => rw > ZERO ? integer(l.incomeCents)! : ZERO;
  const income = lines.reduce((sum, l) => sum + revenue(l), ZERO);
  const count = (l: ImputacionesLine) => cw > ZERO ? BigInt(l.contractCount) : ZERO;
  const contracts = lines.reduce((sum, l) => sum + count(l), ZERO);
  if (rw > ZERO && income === ZERO || cw > ZERO && contracts === ZERO) return pending;
  const revenueDen = rw > ZERO ? income : ONE, contractDen = cw > ZERO ? contracts : ONE;
  const totals: Record<ImputacionesBlock, bigint> = { ioTelecom: ZERO, draxtonGroup: ZERO };
  for (const client of allocations) {
    const parts = lines.filter(l => l.clientCode === client.clientCode);
    if (!parts.length) return pending;
    const blocks = (['ioTelecom', 'draxtonGroup'] as const).filter(block => parts.some(l => l.block === block));
    const amount = integer(client.allocatedCents)!;
    if (blocks.length === 1) { totals[blocks[0]] += amount; continue; }
    const weights = blocks.map(block => ({ block, weight: parts.filter(l => l.block === block).reduce((sum, l) => sum + rw * revenue(l) * contractDen + cw * count(l) * revenueDen, ZERO) }));
    const weight = weights.reduce((sum, p) => sum + p.weight, ZERO);
    if (weight === ZERO) { if (amount !== ZERO) return pending; continue; }
    const sign = weight < ZERO ? -ONE : ONE;
    const shares = weights.map(p => ({ block: p.block, ...floorShare(amount * p.weight * sign, weight * sign) }));
    const missing = amount - shares.reduce((sum, p) => sum + p.amount, ZERO);
    const ordered = shares.slice().sort((a, b) => a.remainder === b.remainder ? compare(a.block, b.block) : a.remainder > b.remainder ? -1 : 1);
    for (let i = ZERO; i < missing; i++) ordered[Number(i)].amount += ONE;
    for (const share of shares) totals[share.block] += share.amount;
  }
  return { ioTelecomCents: totals.ioTelecom.toString(), draxtonGroupCents: totals.draxtonGroup.toString() };
}
export function calculateImputaciones(configRaw: ImputacionesConfig, month: string, costs: readonly ImputacionesCost[], lines: readonly ImputacionesLine[], sourceNotes: readonly string[] = []): ImputacionesProjection {
  const config = canonicalImputacionesConfig(configRaw); monthSchema.parse(month);
  const notes = new Set<string>(sourceNotes);
  notes.add('FUENTE_ACTUAL_299: líneas 299/devengo actuales; API de libro completo aún pendiente. No certifica cobertura completa.');
  notes.add('Externalización/Servicios IT y vacantes excluidos. Contribución, ingreso y coste previos no se sustituyen.');
  const raw = lines.slice().sort((a, b) => compare(a.clientCode, b.clientCode) || compare(a.key, b.key));
  const grouped = new Map<string, { income: bigint; contribution: bigint; incomeKnown: boolean; contributionKnown: boolean; contractsKnown: boolean; contracts: bigint }>();
  for (const l of raw) {
    const b = grouped.get(l.clientCode) ?? { income: ZERO, contribution: ZERO, incomeKnown: true, contributionKnown: true, contractsKnown: true, contracts: ZERO };
    const income = integer(l.incomeCents), contribution = integer(l.contributionCents);
    b.incomeKnown &&= income !== null; b.contributionKnown &&= contribution !== null; b.contractsKnown &&= l.contractsKnown;
    b.income += income ?? ZERO; b.contribution += contribution ?? ZERO; b.contracts += BigInt(l.contractCount); grouped.set(l.clientCode, b);
  }
  const clients = [...grouped.entries()].sort(([a], [b]) => compare(a, b));
  let pool = ZERO, poolNumerator = ZERO, poolDenominator = ONE, poolKnown = true, estimated = false;
  const costMap = new Map(costs.map(p => [p.employeeId, p]));
  for (const p of config.people.filter(p => p.classification === 'CLIENTES' && p.clientsPercentage > 0)) {
    const c = costMap.get(p.employeeId), cents = c ? integer(c.monthlyCostCents) : null, pct = c ? ratio(c.percentageDraxton) : null;
    if (month < config.effectiveFrom || !c || cents === null || cents < ZERO || !pct || pct.n > HUNDRED * pct.d) { poolKnown = false; notes.add('COSTES_O_PORCENTAJE_DRAXTON_PENDIENTES'); continue; }
    if (c.alreadyIncludedInScope) { poolKnown = false; notes.add('PERSONAL_YA_INCLUIDO_EN_CONTRIBUCION: revisión de solapamiento requerida.'); continue; }
    const numerator = cents * (HUNDRED * pct.d - pct.n) * basisPoints(p.clientsPercentage), denominator = HUNDRED * pct.d * BP;
    // Denominadores decimales compatibles: sumar exacto y redondear la bolsa conjunta una sola vez.
    const common = denominator > poolDenominator ? denominator : poolDenominator;
    poolNumerator = poolNumerator * (common / poolDenominator) + numerator * (common / denominator);
    poolDenominator = common;
    estimated ||= c.costSource === 'MANUAL' || c.estimated === true;
    if (c.estimated && c.costSource === 'AREA5') notes.add('ESTIMADO_AREA5: coste empresa mensual de referencia del ejercicio hasta el mes solicitado; falta nómina exacta. No usa nóminas futuras ni modifica Personal.');
  }
  pool = (poolNumerator + poolDenominator / BigInt(2)) / poolDenominator;
  if (config.people.some(p => p.classification === 'CLIENTES' && costMap.get(p.employeeId)?.costSource === 'MANUAL')) notes.add('MANUAL: previsión recurrente elegida explícitamente por SA desde effectiveFrom; no modifica la nómina. Campo vacío usa coste empresa mensual de Área 5, con referencia estimada si falta el mes exacto.');
  const incomeKnown = clients.length > 0 && clients.every(([, c]) => c.incomeKnown), contributionKnown = clients.length > 0 && clients.every(([, c]) => c.contributionKnown);
  const income = incomeKnown ? clients.reduce((s, [, c]) => s + c.income, ZERO) : null;
  const contribution = contributionKnown ? clients.reduce((s, [, c]) => s + c.contribution, ZERO) : null;
  const nContracts = clients.reduce((s, [, c]) => s + c.contracts, ZERO), rw = basisPoints(config.revenueWeight), cw = basisPoints(config.contractsWeight);
  let allocationKnown = poolKnown && clients.length > 0;
  if (!clients.length) notes.add('SIN_DATOS_DE_AMBITO: no se convierte ausencia en cero.');
  if (rw > ZERO && (income === null || income === ZERO)) { allocationKnown = false; notes.add('EJE_FACTURACION_SIN_BASE'); }
  if (cw > ZERO && (nContracts === ZERO || !clients.every(([, c]) => c.contractsKnown))) { allocationKnown = false; notes.add('EJE_CONTRATOS_SIN_VIGENTES_ACREDITADOS'); }
  let shares: { clientCode: string; amount: bigint; remainder: bigint }[] = [];
  if (allocationKnown) {
    const revenueDen = rw > ZERO ? income! : ONE, contractDen = cw > ZERO ? nContracts : ONE;
    const sign = revenueDen < ZERO ? -ONE : ONE, den = BP * revenueDen * contractDen * sign;
    shares = clients.map(([clientCode, c]) => ({ clientCode, ...floorShare(pool * (rw * c.income * contractDen + cw * c.contracts * revenueDen) * sign, den) }));
    const missing = pool - shares.reduce((s, p) => s + p.amount, ZERO);
    const order = shares.slice().sort((a, b) => a.remainder === b.remainder ? compare(a.clientCode, b.clientCode) : a.remainder > b.remainder ? -1 : 1);
    for (let i = ZERO; i < missing; i++) order[Number(i)].amount += ONE;
  }
  const byClient = new Map(shares.map(p => [p.clientCode, p.amount]));
  const resultClients = clients.map(([clientCode, c]) => {
    const allocated = allocationKnown ? byClient.get(clientCode)! : null;
    return { clientCode, incomeCents: c.incomeKnown ? c.income.toString() : null, contributionCents: c.contributionKnown ? c.contribution.toString() : null, allocatedCents: allocated?.toString() ?? null, afterPersonalCents: c.contributionKnown && allocated !== null ? (c.contribution - allocated).toString() : null };
  });
  const after = contribution !== null && allocationKnown ? contribution - pool : null;
  const abs = (x: bigint) => x < ZERO ? -x : x;
  const top10 = resultClients.slice().sort((a, b) => {
    const av = a.allocatedCents === null ? ZERO : abs(BigInt(a.allocatedCents)), bv = b.allocatedCents === null ? ZERO : abs(BigInt(b.allocatedCents));
    return av === bv ? compare(a.clientCode, b.clientCode) : av > bv ? -1 : 1;
  }).slice(0, 10);
  return { state: after === null ? 'PENDIENTE' : estimated ? 'ESTIMADO' : 'CALCULADO', sourceBasis: 'FUENTE_ACTUAL_299', month,
    totals: { incomeCents: income?.toString() ?? null, contributionCents: contribution?.toString() ?? null, poolCents: poolKnown ? pool.toString() : null, afterPersonalCents: after?.toString() ?? null, afterMarginPct: marginPercent(after, income) }, top10, notes: [...notes], clients: resultClients,
    blockPools: allocationKnown ? imputacionesBlockPools(config, raw, resultClients) : { ioTelecomCents: null, draxtonGroupCents: null } };
}
const TELECOM_PRODUCTS = new Set(['Red propia', 'Telefónica', 'Aire Networks', 'Comisiones Aire', 'Cablemóvil/Xfera', 'Comisiones Xfera', 'Hotspot', 'Wildix', 'Wildix Borges', 'Google Workspace', 'Cloud 101', 'Acens', 'Starlink', 'Adamo', 'Dacast', 'Dominios', 'Zoom', 'Sheetgo', 'Servicios IO sin coste de proveedor']);
/** Clasificación restrictiva: un cliente mixto sólo aporta filas dentro del ámbito. */
export function imputacionesInScope(row: any, scope: ImputacionesConfig['scope']): boolean {
  const explicit = row.ambito ?? row.scope;
  const literal = normalize(`${explicit ?? ''} ${row.description ?? ''} ${row.descripcion ?? ''} ${row.tariff ?? ''} ${row.tarifa ?? ''} ${row.product ?? row.productoId ?? ''}`);
  if (/externalizacion|externalization|servicios it|personal draxton|fuera ambito/.test(literal) || explicit === 'EXTERNALIZACION_DRAXTON' || explicit === 'FUERA_AMBITO') return false;
  if (explicit === 'INTERNET_DRAXTON_EUROPA' || explicit === 'INTERNET_DRAXTON_ASIA') return scope.internetDraxton;
  if (explicit === 'TELECOM_INTERNET_OPERADORES') return scope.telecomIO;
  const product = canonicalProduct(row.product ?? row.productoId ?? row.producto);
  if (product === 'Servicios IT' || classifyIncomeLine(row.description ?? row.descripcion ?? '', row.tariff ?? row.tarifa ?? '', product) === 'SERVICIOS_IT') return false;
  return product === 'Draxton telecomunicaciones' ? scope.internetDraxton && /internet|ftto|ftth|fttx|adsl|sd wan|fibra|transit|transito|radio|conectividad/.test(literal) : scope.telecomIO && TELECOM_PRODUCTS.has(product);
}
function monetaryCents(value: unknown): string | null {
  if (value === null || value === undefined || value === '' || !['number', 'string'].includes(typeof value)) return null;
  try { return moneyToCents(String(value)); } catch { return null; }
}
/** Snapshot real existente, con céntimos calculados al final de la agregación por cliente. */
export function imputacionesLinesFromReport(report: any, config: ImputacionesConfig, contracts: readonly any[]): ImputacionesLine[] {
  if (!report) return [];
  const grouped = new Map<string, { code: string; block: ImputacionesBlock; income: number; cost: number; incomeKnown: boolean; contributionKnown: boolean; count: number; contractsKnown: boolean }>();
  const clientTotals = new Map<string, { income: number; cost: number }>();
  const blockFor = (row: any): ImputacionesBlock => {
    const explicit = row.ambito ?? row.scope;
    if (explicit === 'TELECOM_INTERNET_OPERADORES') return 'ioTelecom';
    return explicit === 'INTERNET_DRAXTON_EUROPA' || explicit === 'INTERNET_DRAXTON_ASIA' || canonicalProduct(row.product ?? row.productoId ?? row.producto) === 'Draxton telecomunicaciones' ? 'draxtonGroup' : 'ioTelecom';
  };
  const keyFor = (code: string, block: ImputacionesBlock) => JSON.stringify([code, block]);
  const bucket = (code: string, block: ImputacionesBlock) => { const key = keyFor(code, block); let b = grouped.get(key); if (!b) { b = { code, block, income: 0, cost: 0, incomeKnown: true, contributionKnown: true, count: 0, contractsKnown: true }; grouped.set(key, b); } return b; };
  const observedClients = new Set<string>();
  const reportContracts = new Map<string,any>((report.contracts ?? []).map((r:any) => [String(r.contractCode),r]));
  for (const r of report.contracts ?? []) {
    if (!imputacionesInScope(r, config.scope)) continue;
    const code = String(r.clientCode ?? ''); if (!code) continue;
    const block = blockFor(r); observedClients.add(keyFor(code, block));
    const b = bucket(code, block), income = Object.prototype.hasOwnProperty.call(r,'rawIncome') ? r.rawIncome : r.income, cost = Object.prototype.hasOwnProperty.call(r,'rawCost') ? r.rawCost : r.cost;
    b.incomeKnown &&= monetaryCents(income) !== null; b.contributionKnown &&= monetaryCents(income) !== null && monetaryCents(cost) !== null && !r.pendingCost && !r.pending && !Number(r.estimatedCost ?? 0);
    b.income += Number(income ?? 0); b.cost += Number(cost ?? 0);
    const total = clientTotals.get(code) ?? { income: 0, cost: 0 };
    total.income += Number(income ?? 0); total.cost += Number(cost ?? 0); clientTotals.set(code, total);
  }
  const seen = new Set<string>();
  for (const c of contracts) {
    const key = String(c.contractCode ?? c.codigoContratoIsp ?? ''), code = String(c.clientCode ?? c.codigoCliente ?? '');
    const classified = reportContracts.get(key);
    const row = { ...c, ambito: c.ambito ?? classified?.ambito, scope: c.scope ?? classified?.scope, product: classified?.product ?? c.product ?? c.productoId ?? c.provider ?? c.proveedor, description: c.description ?? c.descripcion ?? classified?.description, tariff: c.tariff ?? c.tarifa ?? classified?.tariff };
    if (!imputacionesInScope(row, config.scope)) continue;
    if (!key || !code || seen.has(key)) continue; seen.add(key);
    const endField = ['endDate', 'fechaBaja', 'fechaFin'].find(k => Object.prototype.hasOwnProperty.call(c, k));
    const end = endField ? c[endField] : undefined;
    const suppliedEnd = !!endField;
    // Una baja informada no cuenta, aunque el motor legado fuerce vigencia por GGCC.
    // No crear un cliente sin ingreso observado a partir de un contrato fuera de vigencia.
    if (end !== null && end !== undefined && end !== '') continue;
    if (c.active === false || c.activo === false || /baja|inactiv/.test(normalize(c.state ?? c.estado ?? c.estadoOriginal))) continue;
    const start = String(c.startDate ?? c.fechaAlta ?? c.fechaInicio ?? '').slice(0,10);
    const last = /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(report.month ?? report.period ?? '')) ? new Date(Date.UTC(Number(String(report.month ?? report.period).slice(0,4)),Number(String(report.month ?? report.period).slice(5,7)),0)).toISOString().slice(0,10) : null;
    if (last && start && start > last) continue;
    const b = bucket(code, blockFor(row));
    if (!suppliedEnd || end === undefined || end === '') { b.contractsKnown = false; continue; }
    b.count++;
  }
  const result = [...grouped.entries()].sort(([a], [b]) => compare(a, b)).map(([key, b]) => ({ key, clientCode: b.code, block: b.block, incomeCents: observedClients.has(key) && b.incomeKnown ? monetaryCents(b.income) : null, contributionCents: observedClients.has(key) && b.contributionKnown ? monetaryCents(b.income - b.cost) : null, contractCount: b.count, contractsKnown: b.contractsKnown }));
  // Partir un cliente mixto no cambia su neto ni su peso histórico: redondeo único por cliente.
  // Sólo se distribuye el residual entre bloques; datos desconocidos permanecen null.
  for (const [code, total] of clientTotals) {
    const parts = result.filter(r => r.clientCode === code);
    for (const field of ['incomeCents', 'contributionCents'] as const) {
      const target = monetaryCents(field === 'incomeCents' ? total.income : total.income - total.cost);
      if (target === null || parts.some(r => r[field] === null)) continue;
      const delta = BigInt(target) - parts.reduce((sum, r) => sum + BigInt(r[field]!), ZERO);
      const direction = delta < ZERO ? -ONE : ONE;
      const residual = (r: typeof parts[number]) => {
        const b = grouped.get(r.key)!;
        return (field === 'incomeCents' ? b.income : b.income - b.cost) * 100 - Number(r[field]);
      };
      const ordered = parts.slice().sort((a, b) => Number(direction) * (residual(b) - residual(a)) || compare(a.key, b.key));
      for (let i = ZERO; i < delta * direction; i++) {
        const row = ordered[Number(i % BigInt(ordered.length))];
        row[field] = (BigInt(row[field]!) + direction).toString();
      }
    }
  }
  return result;
}
export function publicImputacionesProjection(value: ImputacionesProjection): ImputacionesSimulation {
  const { clients: ignored, ...simulation } = value; return simulation;
}
/** API: totales del snapshot completo; el núcleo conserva sus totales exclusivos de ámbito. */
export function imputacionesSimulationForReport(projection: ImputacionesProjection, report:any): ImputacionesSimulation {
  const consolidated=report?.mode!=='contratado'?report?.summary?.consolidated:null;
  if(consolidated){
    const income=monetaryCents(consolidated.income), contribution=monetaryCents(consolidated.margin);
    const after=projection.totals.poolCents!==null&&contribution!==null?(BigInt(contribution)-BigInt(projection.totals.poolCents)).toString():null;
    return {...publicImputacionesProjection(projection),state:after===null?'PENDIENTE':consolidated.state==='REAL'&&projection.state==='CALCULADO'?'CALCULADO':'ESTIMADO',scopeTotals:projection.totals,
      totals:{incomeCents:income,contributionCents:contribution,poolCents:projection.totals.poolCents,afterPersonalCents:after,afterMarginPct:marginPercent(integer(after),integer(income))},
      notes:[...projection.notes,'TOTALS_CONSOLIDADO: incluye externalización Draxton una sola vez. Las referencias de Personal/proveedor/guardias siguen ESTIMADO; top10 y scopeTotals conservan su cobertura y los valores pendientes.']};
  }
  const summary=report?.summary?.month, income=monetaryCents(summary?.income), contribution=summary&&!summary.pending&&!Number(summary.estimatedCost??0)?monetaryCents(summary.margin):null;
  const after=projection.state!=='PENDIENTE'&&projection.totals.poolCents!==null&&contribution!==null?(BigInt(contribution)-BigInt(projection.totals.poolCents)).toString():null;
  return {...publicImputacionesProjection(projection),state:after===null?'PENDIENTE':projection.state,scopeTotals:projection.totals,
    totals:{incomeCents:income,contributionCents:contribution,poolCents:projection.totals.poolCents,afterPersonalCents:after,afterMarginPct:marginPercent(integer(after),integer(income))},
    notes:[...projection.notes,'TOTALS: snapshot completo; scopeTotals/top10: sólo clientes y líneas del ámbito configurado.']};
}
/** Whole private fingerprint of the monthly costs/dedications that can change external Draxton cost. */
export function draxtonPersonalCostsFingerprint(costs: readonly ImputacionesCost[]): string {
  return sourceHash(JSON.parse(JSON.stringify({ engine: IMPUTACIONES_ENGINE, costs: costs.filter(c => c.percentageDraxton === null || c.percentageDraxton > 0).slice().sort((a,b) => compare(a.employeeId,b.employeeId)) })));
}
export function imputacionesPrivateFingerprint(config: ImputacionesConfig, costs: readonly ImputacionesCost[]): string {
  return sourceHash({ engine: IMPUTACIONES_ENGINE, config, costs: costs.slice().sort((a, b) => compare(a.employeeId, b.employeeId)) });
}
export function attachImputacionesAggregates(report: any, projection: ImputacionesProjection): void {
  const allocations = new Map(projection.clients.map(c => [c.clientCode, c]));
  for (const c of report.clients ?? []) {
    const allocated = allocations.get(c.clientCode)?.allocatedCents ?? (projection.state !== 'PENDIENTE' ? '0' : null), contribution = monetaryCents(c.margin);
    c.allocatedPersonalCents = allocated;
    c.afterPersonalCents = allocated !== null && contribution !== null && !c.pending && !Number(c.estimatedCost??0) ? (BigInt(contribution) - BigInt(allocated)).toString() : null;
    c.afterPersonalMarginPct = marginPercent(c.afterPersonalCents === null ? null : BigInt(c.afterPersonalCents), integer(monetaryCents(c.income)));
  }
  const allContribution = report.summary?.month&&!report.summary.month.pending&&!Number(report.summary.month.estimatedCost??0)?monetaryCents(report.summary.month.margin):null, income = monetaryCents(report.summary?.month?.income);
  const after = projection.state !== 'PENDIENTE' && projection.totals.poolCents !== null && allContribution !== null ? (BigInt(allContribution) - BigInt(projection.totals.poolCents)).toString() : null;
  report.imputaciones = report.summary?.month ? imputacionesSimulationForReport(projection,report) : publicImputacionesProjection(projection);
  if (report.summary?.month) Object.assign(report.summary.month, { allocatedPersonalCents: projection.state !== 'PENDIENTE' ? projection.totals.poolCents : null, afterPersonalCents: after, afterPersonalMarginPct: marginPercent(integer(after), integer(income)), personalState: projection.state });
}
