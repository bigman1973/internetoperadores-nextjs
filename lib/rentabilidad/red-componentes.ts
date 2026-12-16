import { z } from 'zod';

/** PR22: browser-safe policy. No IO, environment, crypto, Prisma or engine dependency. */
export const NETWORK_COMPONENTS = ['TEMPLUS', 'XOC', 'COGENT', 'RIPE'] as const;
export type NetworkComponent = typeof NETWORK_COMPONENTS[number];
export const RED_COMPONENTES_CONFIG_KEY = 'network-components:config:v1';
export const RED_COMPONENTES_SCHEMA = 'RED_COMPONENTES_PR22_V1' as const;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;

/** Exact keys only: punctuation/accents/spacing are presentation, never fuzzy matching. */
export function canonicalRedTariff(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
const TARIFF_ALIASES: Readonly<Record<string,string>> = { RDS: 'SERVIDORRDS', APPBBDD: 'SERVIDORAPPBBDD' };
function tariffKey(value: unknown): string { const key=canonicalRedTariff(value); return TARIFF_ALIASES[key] ?? key; }
const text = z.string().trim().min(1).max(160);
const parameter = (max: number) => z.number().finite().min(0).max(max).nullable();
export const redComponentesRowSchema = z.object({
  tariff: text.transform(tariffKey).refine(Boolean, 'Tarifa vacía'),
  group: text, category: text, inOwnNetwork: z.boolean(), review: z.boolean(),
  templus: z.boolean(), xoc: z.boolean(), cogent: z.boolean(), ripe: z.boolean(),
  mb: parameter(1_000_000), ips: parameter(16_777_216),
  templusWeight: parameter(1_000_000), xocCircuits: parameter(100_000),
}).strict();
export const redComponentesConfigSchema = z.object({
  schema: z.literal(RED_COMPONENTES_SCHEMA), effectiveFrom: z.string().regex(MONTH),
  rows: z.array(redComponentesRowSchema).max(200),
}).strict().superRefine((config, ctx) => {
  const seen = new Set<string>();
  config.rows.forEach((row, index) => {
    if (seen.has(row.tariff)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rows', index, 'tariff'], message: 'Tarifa duplicada tras normalizar' });
    seen.add(row.tariff);
  });
});
export type RedComponentesRow = z.infer<typeof redComponentesRowSchema>;
export type RedComponentesConfig = z.infer<typeof redComponentesConfigSchema>;
export function canonicalRedComponentesConfig(raw: unknown): RedComponentesConfig {
  const parsed = redComponentesConfigSchema.parse(raw);
  return { schema: parsed.schema, effectiveFrom: parsed.effectiveFrom, rows: parsed.rows.sort((a, b) => a.tariff < b.tariff ? -1 : a.tariff > b.tariff ? 1 : 0) };
}

/** User policy, not observed technical capacity. In particular XOC=1 is analytical per contract. */
export function defaultRedComponentesConfig(effectiveFrom = '2026-01'): RedComponentesConfig {
  const rows: RedComponentesRow[] = [];
  const add = (tariff: string, values: Partial<RedComponentesRow> = {}) => rows.push({
    tariff, group: 'Acceso a Internet', category: 'INTERNET', inOwnNetwork: true, review: false,
    templus: false, xoc: false, cogent: false, ripe: false,
    mb: null, ips: null, templusWeight: null, xocCircuits: null, ...values,
  });
  for (const [tariff, mb] of [['PERDIU1', 1], ['PERDIU2', 2], ['PERDIU6', 6], ['VOLIBRI10', 10], ['VOLIBRICOMUNITATS', 10]] as const)
    add(tariff, { templus: true, xoc: true, cogent: true, ripe: true, mb, ips: 0, templusWeight: 1, xocCircuits: 1 });
  for (const [tariff, mb] of [['TRENCALOS12', 12], ['TRENCALOS24', 24], ['TRENCALOS30', 30], ['TRENCALOS80', 80], ['PINGUIDEDICADA4', 4]] as const)
    add(tariff, { templus: true, xoc: true, cogent: true, ripe: true, mb, ips: 1, templusWeight: 1, xocCircuits: 1 });
  add('INTERCONEXIONDEOPERADORXOC', { templus: true, ripe: true, templusWeight: 0 });
  add('IPFIJA', { group: 'Servicios IP', templus: true, ripe: true, ips: 1, templusWeight: 0.2 });
  add('POOLIP/24', { group: 'Servicios IP', templus: true, ripe: true, ips: 256, templusWeight: 0.2 });
  for (const tariff of ['SERVIDORVIRTUAL', 'SERVIDORRDS', 'SERVIDORAPPBBDD', 'FIREWALLVIRTUALIZADO', 'ROUTERCONEXIONADOCONVPSCLOUD', 'SERVICIOSIOBACKUP', 'SERVICIOSVPN/MACROLAN'])
    add(tariff, { group: 'Servidores y hosting', category: tariff === 'SERVICIOSIOBACKUP' ? 'BACKUP Y CLOUD' : 'HOSTING', review: true, templus: true, templusWeight: ['SERVIDORVIRTUAL', 'SERVIDORRDS', 'SERVIDORAPPBBDD'].includes(tariff) ? 5 : 1 });
  for (const tariff of ['MANTENIMIENTOSERVIDORDATA']) add(tariff, { group: 'Servidores y hosting', category: 'HOSTING', review: true });
  add('PLATAFORMATVONLINE', { group: 'TV online', category: 'INTERNET', review: true, templus: true, templusWeight: 1 });
  for (const tariff of ['PBX', 'EXTENSIONIP', 'SERVICIOHOTSPOT', 'VOLAHOTSPOTBASICO'])
    add(tariff, { group: tariff.includes('HOTSPOT') ? 'Hotspot' : 'Comunicaciones unificadas', category: tariff.includes('HOTSPOT') ? 'INTERNET' : 'COMUNICACIONES UNIFICADAS', templus: true, templusWeight: tariff === 'EXTENSIONIP' ? 0 : 1 });
  for (const tariff of ['APHOTSPOT', 'WIFI4EU']) add(tariff, { group: 'Hotspot', category: 'INTERNET' });
  add('TERMINALIPDECT', { group: 'Comunicaciones unificadas', category: 'COMUNICACIONES UNIFICADAS', inOwnNetwork: false });
  add('SERVICIOSVARIOS', { group: 'Otros', category: 'INTERNET', review: true });
  return canonicalRedComponentesConfig({ schema: RED_COMPONENTES_SCHEMA, effectiveFrom, rows });
}

export interface RedComponentesReference { kind?: string; key?: string; version?: number; config?: unknown; payload?: unknown; [key: string]: unknown }
/** Latest version already in force; future versions never erase an earlier monthly policy. */
export function effectiveRedComponentesConfig(references: readonly RedComponentesReference[], month: string): RedComponentesConfig {
  if (!MONTH.test(month)) throw new Error('Mes inválido');
  const candidates: Array<{ config: RedComponentesConfig; version: number }> = [];
  for (const reference of references) {
    const payload = reference.payload && typeof reference.payload === 'object' ? reference.payload as Record<string, unknown> : reference;
    const kind = payload.kind ?? reference.kind;
    if (kind !== 'network_components_config' && kind !== 'red_componentes_config') continue;
    // Invalid saved policies fail closed rather than silently falling back to defaults.
    const config = canonicalRedComponentesConfig(payload.config ?? reference.config);
    if (config.effectiveFrom <= month) candidates.push({ config, version: Number(reference.version ?? payload.version ?? 0) });
  }
  candidates.sort((a, b) => b.config.effectiveFrom.localeCompare(a.config.effectiveFrom) || b.version - a.version);
  if (candidates.length > 1 && candidates[0].version === candidates[1].version && candidates[0].config.effectiveFrom === candidates[1].config.effectiveFrom && JSON.stringify(candidates[0].config) !== JSON.stringify(candidates[1].config)) throw new Error('Configuraciones de red contradictorias');
  return candidates[0]?.config ?? defaultRedComponentesConfig();
}

const COMPONENT_ALIASES: Readonly<Record<string, NetworkComponent>> = {
  TEMPLUS: 'TEMPLUS', TEMPLUSSL: 'TEMPLUS', TEMPLUSHOUSING: 'TEMPLUS', XOC: 'XOC', XOCCIRCUITOS: 'XOC', COGENT: 'COGENT', COGENTCOMMUNICATIONS: 'COGENT', COGENTCOMMUNICATIONSESPANA: 'COGENT', COGENTCOMMUNICATIONSESPANASLU: 'COGENT', COGENTCOMMUNICATIONSESPANASL: 'COGENT', RIPE: 'RIPE', RIPENCC: 'RIPE', RIPEIPS: 'RIPE',
};
export interface RedComponentCost { amount: number; provider?: unknown; proveedor?: unknown; component?: unknown; componentId?: unknown; componente?: unknown; [key: string]: unknown }
/** Unknown suppliers (including DE-CIX) retain their legacy policy. Conflicts are never guessed. */
export function redComponent(cost: Partial<RedComponentCost> | string): NetworkComponent | null {
  if (typeof cost === 'string') return COMPONENT_ALIASES[canonicalRedTariff(cost)] ?? null;
  const components = [cost.component, cost.componentId, cost.componente, cost.provider, cost.proveedor].map(v => COMPONENT_ALIASES[canonicalRedTariff(v)]).filter(Boolean);
  return components.length && new Set(components).size === 1 ? components[0] : null;
}
export const RED_COMPONENT_WEIGHT_BASIS: Readonly<Record<NetworkComponent, 'templusWeight' | 'xocCircuits' | 'mb' | 'ips'>> = {
  TEMPLUS: 'templusWeight', XOC: 'xocCircuits', COGENT: 'mb', RIPE: 'ips',
};
/** Explicit false is a caller-validated contractual exclusion, never an inferred tariff/price rule. */
export interface RedComponentCandidate { key?: string; contractCode?: string; codigoContratoIsp?: string; tariff?: unknown; tarifa?: unknown; active?: boolean; componentUsage?: Partial<Record<NetworkComponent, boolean>>; [key: string]: unknown }
export interface RedComponentAllocation { key: string; amount: number }
export function redComponentesTariff(config: RedComponentesConfig, tariff: unknown): RedComponentesRow | null {
  return config.rows.find(row => row.tariff === tariffKey(tariff)) ?? null;
}
/** All supplied literal IDs must agree, including the provider's own alias. */
export function redOperatorLineIdentity(row: Record<string, unknown>): { value: string | null; conflict: boolean } {
  const aliases = ['directLineId', 'operatorLineId', 'identificadorLineaOperador', 'lineId', 'operatorIdentifier', 'identificadorLinea', 'lineIdentifier', 'numeroLinea', 'telefono', 'serviceId'];
  const values = aliases.map(k => row[k]).filter(v => v !== null && v !== undefined && String(v).trim() !== '').map(v => String(v).trim());
  return { value: new Set(values).size === 1 ? values[0] : null, conflict: new Set(values).size > 1 || row.operatorLineIdConflict === true };
}

/** Largest remainder in integer cents; same tie/sign convention as engine.allocate, without its server imports. */
function allocateExact(total: number, weights: Array<{ key: string; weight: number }>): RedComponentAllocation[] {
  if (!Number.isFinite(total)) throw new Error('Importe de red inválido');
  const scaled = Math.abs(total) * 100;
  const cents = Math.round(scaled + Number.EPSILON * Math.max(1, scaled));
  if (!Number.isSafeInteger(cents)) throw new Error('Importe de red fuera del rango seguro');
  const valid = weights.filter(r => r.weight > 0).sort((a, b) => a.key.localeCompare(b.key));
  const sum = valid.reduce((s, r) => s + r.weight, 0);
  if (!sum) return [];
  const rows = valid.map(r => { const exact = cents * r.weight / sum; return { key: r.key, base: Math.floor(exact), rest: exact - Math.floor(exact) }; });
  const ranking = [...rows].sort((a, b) => b.rest - a.rest || a.key.localeCompare(b.key));
  const left = cents - rows.reduce((s, r) => s + r.base, 0);
  for (let i = 0; i < left; i++) ranking[i % ranking.length].base++;
  return rows.map(r => ({ key: r.key, amount: r.base === 0 ? 0 : (total < 0 ? -1 : 1) * r.base / 100 }));
}

/** Pool scope is the supplied active contracts, not billed income or mutable product classification. */
export function allocateRedComponent(cost: RedComponentCost, candidates: readonly RedComponentCandidate[], rawConfig: RedComponentesConfig): RedComponentAllocation[] {
  const component = redComponent(cost); if (!component) return [];
  const config = canonicalRedComponentesConfig(rawConfig), basis = RED_COMPONENT_WEIGHT_BASIS[component];
  const weights: Array<{ key: string; weight: number }> = [], seen = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.active !== true) continue;
    const key = String(candidate.key ?? candidate.contractCode ?? candidate.codigoContratoIsp ?? '');
    if (!key || seen.has(key)) throw new Error('Identidad de contrato ausente o duplicada');
    seen.add(key);
    // STAGING composition alone emits this field. Excluded unknown tariffs do not
    // poison this component's denominator; true/absent never bypass native policy.
    if (candidate.componentUsage?.[component] === false) continue;
    const row = redComponentesTariff(config, candidate.tariff ?? candidate.tarifa);
    // An unmapped active tariff is an unknown denominator, not a non-consumer.
    if (!row) return [];
    if (!row.inOwnNetwork || !row[component.toLowerCase() as 'templus' | 'xoc' | 'cogent' | 'ripe']) continue;
    // V4: these generic tariff names also occur on unrelated external services.
    // Their new consumption belongs only to the own-network product. Preserve
    // existing cross-product Templus/IP bridges for all previously enabled rows.
    if (['SERVICIOSVARIOS', 'APHOTSPOT'].includes(row.tariff) && candidate.product !== 'Red propia') continue;
    const weight = row[basis];
    if (weight === null) return [];
    weights.push({ key, weight });
  }
  return allocateExact(cost.amount, weights);
}

const literal = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const roundMoney = (value: number) => { const scaled = Math.abs(value) * 100; const result = Math.round(scaled + Number.EPSILON * Math.max(1, scaled)) / 100; return result === 0 ? 0 : (value < 0 ? -result : result); };
export const RED_PRODUCT_ADJUSTMENT_SCHEMA = 'RED_PRODUCT_ADJUSTMENT_DECT_V1' as const;
const DECT_TARIFF = 'TERMINALIPDECT';
const DECT_FROM = 'Red propia', DECT_TO = 'Comunicaciones unificadas';
/** Shared with the price-rise adapter: presentation normalisation only, never contains/fuzzy. */
export function redProductForTariff(product: string, tariff: unknown): string {
  return product === DECT_FROM && canonicalRedTariff(tariff) === DECT_TARIFF ? DECT_TO : product;
}
export interface RedProductAdjustment {
  schema: typeof RED_PRODUCT_ADJUSTMENT_SCHEMA; tariff: typeof DECT_TARIFF;
  fromProduct: typeof DECT_FROM; toProduct: typeof DECT_TO; contracts: number;
  /** Billed product transfer, not the signed quota. Null means the transfer is unknown. */
  billedIncome: number | null; rawBilledIncome: number | null;
  contractedIncome: number | null; rawContractedIncome: number | null;
  forecastIncome: number | null; rawForecastIncome: number | null;
  incomeDeltas: Array<{ product: string; amount: number | null; rawAmount: number | null }>;
  status: 'APLICADO' | 'PENDIENTE';
}
const numericAmount = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
/** Explicit null in a raw field must not fall back to the rounded display value. */
function productAmount(row: Record<string, any>, field: string): number | null {
  const raw = `raw${field[0].toUpperCase()}${field.slice(1)}`;
  return numericAmount(Object.prototype.hasOwnProperty.call(row, raw) ? row[raw] : row[field]);
}
function adjustedDectContract(row: Record<string, any>): boolean {
  return row.product === DECT_TO && canonicalRedTariff(row.tariff ?? row.tarifa) === DECT_TARIFF &&
    row.productAdjustment?.schema === RED_PRODUCT_ADJUSTMENT_SCHEMA && row.productAdjustment.fromProduct === DECT_FROM;
}
/**
 * Staging-only caller opt-in. Reclassifies observed contract income once; never bills quotas.
 * The trace is an aggregate without identities or source documents. Invoices, sources,
 * global summaries and the five business blocks remain the original objects.
 */
export function applyRedProductAdjustmentsToReport<T extends Record<string, any>>(report: T, rawConfig: RedComponentesConfig = defaultRedComponentesConfig()): T {
  // A signed-mode DTO no longer carries raw billed contract income. Its adapter must run
  // this on the real snapshot before converting modes, not reinterpret quotas as bills.
  if (report.mode === 'contratado' || report.contractedBasis) return report;
  const config = canonicalRedComponentesConfig(rawConfig), month = String(report.period ?? report.month ?? '');
  if (!MONTH.test(month)) throw new Error('Mes inválido');
  if (config.effectiveFrom > month || redComponentesTariff(config, DECT_TARIFF)?.inOwnNetwork !== false) return report;
  const byCode = new Map<string, Record<string, any>>();
  for (const row of [...(report.contracts ?? []), ...(report.clients ?? []).flatMap((c: any) => c.contracts ?? [])]) {
    const key = String(row.contractCode ?? row.codigoContratoIsp ?? '');
    if (!key) {
      if (redProductForTariff(row.product, row.tariff ?? row.tarifa) !== row.product) throw new Error('Identidad de contrato DECT ausente');
      continue;
    }
    const previous = byCode.get(key);
    if (previous && (previous.product !== row.product || canonicalRedTariff(previous.tariff ?? previous.tarifa) !== canonicalRedTariff(row.tariff ?? row.tarifa) || String(previous.clientCode ?? '') !== String(row.clientCode ?? '') || ['income', 'contractedIncome', 'forecastIncome'].some(field => productAmount(previous, field) !== productAmount(row, field)))) throw new Error('Contrato contradictorio entre listas');
    if (!previous) byCode.set(key, row);
  }
  const moved = [...byCode.values()].filter(row => redProductForTariff(row.product, row.tariff ?? row.tarifa) !== row.product);
  if (!moved.length) return report;
  if (!(report.products ?? []).some((p: any) => p.product === DECT_FROM)) throw new Error('Producto origen DECT ausente');
  const sum = (field: string): number | null => {
    const values = moved.map(row => field === 'contractedIncome' && row.contractedIncomePending || field === 'income' && row.incomePending ? null : productAmount(row, field));
    return values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + value!, 0);
  };
  const income = sum('income'), contractedIncome = sum('contractedIncome'), forecastIncome = sum('forecastIncome');
  const adjustment: RedProductAdjustment = {
    schema: RED_PRODUCT_ADJUSTMENT_SCHEMA, tariff: DECT_TARIFF, fromProduct: DECT_FROM, toProduct: DECT_TO, contracts: moved.length,
    billedIncome: income === null ? null : roundMoney(income), rawBilledIncome: income,
    contractedIncome: contractedIncome === null ? null : roundMoney(contractedIncome), rawContractedIncome: contractedIncome,
    forecastIncome: forecastIncome === null ? null : roundMoney(forecastIncome), rawForecastIncome: forecastIncome,
    incomeDeltas: [DECT_FROM, DECT_TO].map((product, index) => ({ product, amount: income === null ? null : roundMoney((index ? 1 : -1) * income), rawAmount: income === null ? null : (index ? 1 : -1) * income })),
    status: income === null ? 'PENDIENTE' : 'APLICADO',
  };
  const movedCodes = new Set(moved.map(row => String(row.contractCode ?? row.codigoContratoIsp)));
  const updated = new Map([...byCode].map(([key, row]) => [key, movedCodes.has(key) ? { ...row, product: DECT_TO, productAdjustment: { schema: RED_PRODUCT_ADJUSTMENT_SCHEMA, tariff: DECT_TARIFF, fromProduct: DECT_FROM, toProduct: DECT_TO } } : row]));
  const productsFor = (original: readonly Record<string, any>[]): Record<string, any>[] => {
    if (original.filter(p => p.product === DECT_FROM).length !== 1 || original.filter(p => p.product === DECT_TO).length > 1) throw new Error('Producto de ajuste DECT ausente o duplicado');
    const target = original.find(p => p.product === DECT_TO);
    // A new income-only product has no documentary cost coverage, not a fabricated zero cost.
    const empty: Record<string, any> = { product: DECT_TO, contracts: 0, income: 0, rawIncome: 0, incomeIT: 0, incomeOneOff: 0, incomeRecurring: 0, contractedIncome: 0, rawContractedIncome: 0, contractedIncomePending: false, forecastIncome: 0, rawForecastIncome: 0, cost: null, rawCost: null, estimatedCost: 0, rawEstimatedCost: 0, contractedCost: null, contractedCostPending: true, pending: true, pendingCost: true, costPending: true, margin: null, marginPct: null, forecastMargin: null, marginRecurring: null, sources: [], status: 'PENDIENTE' };
    return [...original, ...(target ? [] : [empty])].map(p => {
      if (p.product !== DECT_FROM && p.product !== DECT_TO) return p;
      const sign = p.product === DECT_FROM ? -1 : 1;
      const next: Record<string, any> = { ...p };
      // Use one rounded aggregate delta for displayed product income: summing rounded
      // contract rows would move 49.87 instead of a raw 49.8617 -> 49.86 transfer.
      for (const [field, delta] of [['income', income], ['contractedIncome', contractedIncome], ['forecastIncome', forecastIncome]] as const) {
        const raw = `raw${field[0].toUpperCase()}${field.slice(1)}`, before = productAmount(p, field);
        next[raw] = before === null || delta === null ? null : before + sign * delta;
        next[field] = numericAmount(p[field]) === null || delta === null ? null : roundMoney(p[field] + sign * roundMoney(delta));
      }
      for (const field of ['incomeIT', 'incomeOneOff', 'incomeRecurring']) {
        if (!(field in p)) continue;
        const it = sum('incomeIT'), oneOff = sum('incomeOneOff');
        const delta = field === 'incomeRecurring' ? income === null || it === null || oneOff === null ? null : income - it - oneOff : sum(field);
        next[field] = numericAmount(p[field]) === null || delta === null ? null : roundMoney(p[field] + sign * roundMoney(delta));
      }
      if (numericAmount(p.contracts) !== null) next.contracts = p.contracts + sign * moved.length;
      if (next.income === null || next.rawIncome === null) { next.incomePending = true; next.pending = true; next.status = 'PENDIENTE'; }
      if (contractedIncome === null) next.contractedIncomePending = true;
      // Existing unknown margins stay unknown; pending states are never cleared.
      for (const [field, delta] of [['margin', income], ['marginRecurring', income], ['forecastMargin', forecastIncome]] as const) {
        if (field in p) next[field] = numericAmount(p[field]) === null || delta === null ? null : roundMoney(p[field] + sign * roundMoney(delta));
      }
      if ('marginPct' in p) next.marginPct = p.marginPct === null || next.pending || next.pendingCost || next.costPending || next.incomePending || next.estimatedCost || !next.rawIncome || next.rawCost === null || next.rawCost === undefined ? null : roundMoney(100 * (next.rawIncome - next.rawCost) / next.rawIncome);
      next.productAdjustments = [...(p.productAdjustments ?? []).filter((a: any) => a.schema !== RED_PRODUCT_ADJUSTMENT_SCHEMA), adjustment];
      return next;
    });
  };
  const mapContract = (row: Record<string, any>) => updated.get(String(row.contractCode ?? row.codigoContratoIsp)) ?? row;
  return {
    ...report, products: productsFor(report.products),
    ...(Array.isArray(report.contracts) ? { contracts: report.contracts.map(mapContract) } : {}),
    ...(Array.isArray(report.clients) ? { clients: report.clients.map((c: any) => ({ ...c, contracts: (c.contracts ?? []).map(mapContract) })) } : {}),
    controls: { ...(report.controls ?? {}), productAdjustments: [...(report.controls?.productAdjustments ?? []).filter((a: any) => !(a.tariff === DECT_TARIFF && a.fromProduct === DECT_FROM && a.toProduct === DECT_TO)), {
      tariff: DECT_TARIFF, fromProduct: DECT_FROM, toProduct: DECT_TO, income: adjustment.billedIncome, rawIncome: adjustment.rawBilledIncome,
      reason: 'Reclasificación analítica de tarifa exacta TERMINAL IP DECT.; ingreso facturado transferido entre productos, separado de la cuota contratada. Sin cambios en facturas, ingreso global ni cinco bloques.',
    }] },
    // Other months contain product totals only: never infer historical bills from this month's quotas.
    ...(Array.isArray(report.monthly) ? { monthly: report.monthly.map((m: any) => m.month === (report.period ?? report.month) ? { ...m, products: productsFor(m.products ?? []) } : m) } : {}),
  };
}
export function hasRedDirectIdentity(cost: Record<string, any>): boolean {
  return cost.allocation === 'DIRECT' || cost.allocation === 'DIRECTA' || ['directContract', 'directClient', 'clientIdentity', 'directSite', 'site'].some(k => cost[k] != null && String(cost[k]).trim() !== '') || redOperatorLineIdentity(cost).value !== null || redOperatorLineIdentity(cost).conflict;
}
/** Same all-identities intersection as the legacy report: documentary direct always precedes policy. */
export function redDirectCandidates(cost: Record<string, any>, rows: readonly Record<string, any>[]): Record<string, any>[] {
  if (cost.commonCost || cost.allocation === 'UNALLOCATED') return [];
  let candidates = rows.filter(r => !cost.product || r.product === cost.product);
  if (cost.directContract != null && String(cost.directContract).trim()) candidates = candidates.filter(r => String(r.contractCode ?? r.codigoContratoIsp) === String(cost.directContract));
  const line = redOperatorLineIdentity(cost);
  if (line.conflict) return [];
  if (line.value !== null) candidates = candidates.filter(r => { const id = redOperatorLineIdentity(r); return !id.conflict && id.value === line.value; });
  if (cost.clientIdentity) candidates = candidates.filter(r => String(r.clientCode) === String(cost.clientIdentity) || !!(r.clientCif ?? r.cif ?? r.clienteCif) && literal(r.clientCif ?? r.cif ?? r.clienteCif) === literal(cost.clientIdentity));
  const target = literal(cost.directClient);
  const matchesSite = (r: Record<string, any>, site: string) => [r.directSite, r.site, r.description].some(v => !!literal(v) && literal(v) === site);
  if (target) {
    const isClient = (r: Record<string, any>) => String(r.clientCode) === String(cost.directClient) || literal(r.clientName) === target;
    const named = rows.some(isClient);
    candidates = candidates.filter(r => named ? isClient(r) : isClient(r) || matchesSite(r, target));
  }
  // Both supplied aliases constrain the result, rather than one silently winning.
  for (const field of ['directSite', 'site']) if (literal(cost[field])) candidates = candidates.filter(r => matchesSite(r, literal(cost[field])));
  return candidates.length === 1 ? candidates : [];
}
export interface RedComponentSourcePart {
  source: string | null; sourceId: string | number | null; component: NetworkComponent;
  amount: number; status: string; real: number; estimated: number; allocated: number; unallocated: number;
  method: string; weightBasis: string; networkRule: string;
  allocations: RedComponentAllocation[];
}
export interface RedComponentesProjection {
  schema: typeof RED_COMPONENTES_SCHEMA; effectiveFrom: string;
  sourceParts: RedComponentSourcePart[]; real: number; estimated: number;
  allocatedReal: number; allocatedEstimated: number; unallocatedReal: number; unallocatedEstimated: number;
}
function candidateActive(row: Record<string, any>, month: string): boolean {
  const start = String(row.startDate ?? row.fechaAlta ?? row.fechaInicio ?? '').slice(0, 10);
  const end = String(row.endDate ?? row.fechaBaja ?? row.fechaFin ?? '').slice(0, 10);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (start && start > last || end && end < `${month}-01`) return false;
  return row.active === true || row.activo === true || (row.active === false || row.activo === false) && !!end && end >= `${month}-01`;
}
function sameSource(a: Record<string, any>, b: Record<string, any>): boolean {
  if (!a.source || !b.source) return false;
  const componentA=redComponent(a),componentB=redComponent(b);
  const providerA=canonicalRedTariff(a.provider ?? a.proveedor),providerB=canonicalRedTariff(b.provider ?? b.proveedor);
  return String(a.source) === String(b.source) && (a.sourceId == null || b.sourceId == null || String(a.sourceId) === String(b.sourceId)) && String(a.status ?? '') === String(b.status ?? '') && String(a.payer ?? 'IO') === String(b.payer ?? 'IO') && (componentA && componentB ? componentA===componentB : providerA!=='' && providerA===providerB) && (!providerA || !providerB || providerA===providerB);
}

/**
 * Read-only projection of the existing Red propia source pool. Global/PR18–21 summaries,
 * personal and unrelated source fragments are untouched. The separate DECT product
 * transfer changes product income only, with its public non-additive adjustment trace.
 * Both nested and flat contract lists point at the one recalculated contract (no double count).
 */
export function applyRedComponentesToReport<T extends Record<string, any>>(report: T, rawConfig: RedComponentesConfig): T {
  const config = canonicalRedComponentesConfig(rawConfig), month = String(report.period ?? report.month ?? '');
  if (!MONTH.test(month)) throw new Error('Mes inválido');
  if (config.effectiveFrom > month) throw new Error('Configuración de red aún no vigente');
  const product = (report.products ?? []).find((p: any) => p.product === 'Red propia');
  if (!product) return report;
  const sources: Record<string, any>[] = (product.sources ?? []).filter((s: any) => redComponent(s) !== null);
  const contracts = new Map<string, Record<string, any>>();
  for (const r of [...(report.contracts ?? []), ...(report.clients ?? []).flatMap((c: any) => c.contracts ?? [])]) {
    const key = String(r.contractCode ?? r.codigoContratoIsp ?? '');
    if (!key) continue;
    const previous = contracts.get(key);
    if (previous && (String(previous.tariff ?? previous.tarifa ?? '') !== String(r.tariff ?? r.tarifa ?? '') || String(previous.clientCode ?? '') !== String(r.clientCode ?? ''))) throw new Error('Contrato contradictorio entre listas');
    if (!previous) contracts.set(key, r);
  }
  const original = [...contracts.values()];
  const updated = new Map<string, Record<string, any>>();
  const removed = new Map<string, { real: number; estimated: number }>();
  for (const [key, row] of contracts) {
    const fragments: Record<string, any>[] = row.costSources ?? [];
    const managed = fragments.filter(f => sources.some(s => sameSource(f, s)));
    const delta = { real: managed.filter(f => f.status === 'REAL').reduce((sum, f) => sum + Number(f.amount ?? 0), 0), estimated: managed.filter(f => f.status !== 'REAL').reduce((sum, f) => sum + Number(f.amount ?? 0), 0) };
    removed.set(key, delta);
    updated.set(key, { ...row, costSources: fragments.filter(f => !managed.includes(f)) });
  }
  const sourceParts: RedComponentSourcePart[] = [];
  const knownSourceIds = new Set<string>();
  for (const source of sources) {
    const component = redComponent(source)!, status = String(source.status ?? 'PENDIENTE'), amount = numericAmount(source.amount);
    if (amount === null) throw new Error('Importe de fuente de red ausente');
    const sourceIdentity = JSON.stringify([source.source ?? null, source.sourceId ?? null, status, source.payer ?? 'IO', component, canonicalRedTariff(source.provider ?? source.proveedor)]);
    // Two same-ID source fragments are ambiguous, never a permission to count a pool twice.
    if (knownSourceIds.has(sourceIdentity)) throw new Error('Fuente de componente duplicada');
    knownSourceIds.add(sourceIdentity);
    const direct = hasRedDirectIdentity(source);
    const historicalDirect = !direct && original.some(r => (r.costSources ?? []).some((f: any) => sameSource(f, source) && /direct/.test(literal(f.method))));
    let allocations: RedComponentAllocation[] = [];
    if (source.allocation !== 'UNALLOCATED' && !source.commonCost && !historicalDirect) {
      if (direct) {
        // Income reclassification must not erase a documentary direct cost on replay.
        const candidates = redDirectCandidates({ ...source, product: 'Red propia' }, original.map(r => adjustedDectContract(r) ? { ...r, product: DECT_FROM } : r));
        allocations = allocateExact(amount, candidates.map(r => ({ key: String(r.contractCode ?? r.codigoContratoIsp), weight: 1 })));
      } else {
        const candidates = original.filter(r => redComponentesTariff(config, r.tariff ?? r.tarifa) !== null || r.product === 'Red propia').map(r => ({ ...r, key: String(r.contractCode ?? r.codigoContratoIsp), active: candidateActive(r, month) }));
        allocations = allocateRedComponent({ ...source, amount }, candidates, config);
      }
    }
    const method = direct || historicalDirect ? 'directo documental único' : `red componentes ${component}`;
    const weightBasis = direct || historicalDirect ? 'documentaryIdentity' : RED_COMPONENT_WEIGHT_BASIS[component];
    const networkRule = `${RED_COMPONENTES_SCHEMA}:${component}:${config.effectiveFrom}${component === 'XOC' && !direct ? ':circuitos-analiticos-por-contrato-no-observados' : ''}`;
    const allocated = roundMoney(allocations.reduce((sum, a) => sum + a.amount, 0));
    sourceParts.push({ source: source.source ?? null, sourceId: source.sourceId ?? null, component, amount, status, real: status === 'REAL' ? amount : 0, estimated: status === 'REAL' ? 0 : amount, allocated, unallocated: roundMoney(amount - allocated), method, weightBasis, networkRule, allocations });
    for (const a of allocations) {
      const row = updated.get(a.key)!;
      row.costSources.push({ ...source, amount: a.amount, component, method, weightBasis, networkRule });
    }
  }
  for (const [key, row] of updated) {
    const old = contracts.get(key)!, delta = removed.get(key)!;
    const additions = sourceParts.flatMap(s => s.allocations.filter(a => a.key === key).map(a => ({ amount: a.amount, status: s.status })));
    const realDelta = -delta.real + additions.filter(a => a.status === 'REAL').reduce((sum, a) => sum + a.amount, 0);
    const estimatedDelta = -delta.estimated + additions.filter(a => a.status !== 'REAL').reduce((sum, a) => sum + a.amount, 0);
    if (!realDelta && !estimatedDelta && !delta.real && !delta.estimated && !additions.length) continue;
    for (const field of ['cost', 'rawCost']) if (old[field] !== undefined && old[field] !== null) row[field] = roundMoney(Number(old[field]) + realDelta);
    for (const field of ['estimatedCost', 'rawEstimatedCost']) if (old[field] !== undefined && old[field] !== null) row[field] = roundMoney(Number(old[field]) + estimatedDelta);
    if (old.margin !== undefined && old.margin !== null) row.margin = roundMoney(Number(old.margin) - realDelta);
    if (old.forecastMargin !== undefined && old.forecastMargin !== null) row.forecastMargin = roundMoney(Number(old.forecastMargin) - realDelta - estimatedDelta);
    if (old.marginPct !== undefined) row.marginPct = old.pending || old.pendingCost || row.estimatedCost || !row.income ? null : roundMoney(100 * (Number(row.income) - Number(row.cost)) / Number(row.income));
    row.hasCost = row.costSources.length > 0;
    if (old.product === 'Red propia' && sourceParts.some(s => s.unallocated !== 0)) { row.pendingCost = true; row.pending = true; row.marginPct = null; }
  }
  const clients = (report.clients ?? []).map((client: any) => {
    const children = (client.contracts ?? []).map((r: any) => updated.get(String(r.contractCode ?? r.codigoContratoIsp)) ?? r);
    const originalChildren = client.contracts ?? [];
    const realDelta = children.reduce((sum: number, r: any, i: number) => sum + Number(r.cost ?? 0) - Number(originalChildren[i].cost ?? 0), 0);
    const estimatedDelta = children.reduce((sum: number, r: any, i: number) => sum + Number(r.estimatedCost ?? 0) - Number(originalChildren[i].estimatedCost ?? 0), 0);
    const next = { ...client, contracts: children };
    const affected=children.some((r:any,i:number)=>JSON.stringify(r.costSources??[])!==JSON.stringify(originalChildren[i].costSources??[]));
    if(!affected&&!realDelta&&!estimatedDelta)return next;
    for (const field of ['cost', 'rawCost']) if (client[field] !== undefined && client[field] !== null) next[field] = roundMoney(Number(client[field]) + realDelta);
    for (const field of ['estimatedCost', 'rawEstimatedCost']) if (client[field] !== undefined && client[field] !== null) next[field] = roundMoney(Number(client[field]) + estimatedDelta);
    if (client.margin !== undefined && client.margin !== null) next.margin = roundMoney(Number(client.margin) - realDelta);
    if (children.some((r: any) => r.pendingCost)) { next.pendingCost = true; next.pending = true; if ('marginPct' in next) next.marginPct = null; }
    else if (client.marginPct !== undefined) next.marginPct = next.pending || next.estimatedCost || !next.income ? null : roundMoney(100 * (Number(next.income) - Number(next.cost)) / Number(next.income));
    return next;
  });
  const sum = (field: 'real' | 'estimated' | 'allocated' | 'unallocated', real?: boolean) => roundMoney(sourceParts.filter(s => real === undefined || (s.status === 'REAL') === real).reduce((total, s) => total + s[field], 0));
  const redComponentes: RedComponentesProjection = { schema: RED_COMPONENTES_SCHEMA, effectiveFrom: config.effectiveFrom, sourceParts, real: sum('real'), estimated: sum('estimated'), allocatedReal: sum('allocated', true), allocatedEstimated: sum('allocated', false), unallocatedReal: sum('unallocated', true), unallocatedEstimated: sum('unallocated', false) };
  // Policy identity only: not an authentication token. Security hashes stay in the server store.
  const canonical = JSON.stringify(config); let fingerprint = 2166136261;
  for (let i = 0; i < canonical.length; i++) fingerprint = Math.imul(fingerprint ^ canonical.charCodeAt(i), 16777619);
  const oldUnallocatedReal=roundMoney(sourceParts.filter(s=>s.status==='REAL').reduce((total,s)=>total+s.amount,0)-[...removed.values()].reduce((total,d)=>total+d.real,0));
  const oldUnallocatedEstimated=roundMoney(sourceParts.filter(s=>s.status!=='REAL').reduce((total,s)=>total+s.amount,0)-[...removed.values()].reduce((total,d)=>total+d.estimated,0));
  // A legacy DTO may omit attribution entirely; it must not create a negative residual.
  const previousManaged=(total:number|undefined,managed:number)=>total===undefined?managed:Math.sign(total)===Math.sign(managed)?Math.sign(managed)*Math.min(Math.abs(total),Math.abs(managed)):0;
  const projectedProduct={...product,redComponentes,unallocatedCost:roundMoney(Number(product.unallocatedCost ?? oldUnallocatedReal)-previousManaged(product.unallocatedCost,oldUnallocatedReal)+redComponentes.unallocatedReal),unallocatedEstimatedCost:roundMoney(Number(product.unallocatedEstimatedCost ?? oldUnallocatedEstimated)-previousManaged(product.unallocatedEstimatedCost,oldUnallocatedEstimated)+redComponentes.unallocatedEstimated)};
  const controls = { ...(report.controls ?? {}), redComponentes: { engine: RED_COMPONENTES_SCHEMA, effectiveFrom: config.effectiveFrom, ruleHash: `fnv1a32:${(fingerprint >>> 0).toString(16).padStart(8, '0')}` } };
  return applyRedProductAdjustmentsToReport({ ...report, products: report.products.map((p: any) => p === product ? projectedProduct : p), clients, ...(Array.isArray(report.contracts) ? { contracts: report.contracts.map((r: any) => updated.get(String(r.contractCode ?? r.codigoContratoIsp)) ?? r) } : {}), controls }, config);
}
