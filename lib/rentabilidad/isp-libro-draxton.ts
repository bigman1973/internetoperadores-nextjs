/**
 * Adaptador puro: no Prisma, HTTP, filesystem, configuración ni efectos laterales.
 * Los DTOs los preparan los lectores existentes; NO se infieren enlaces, meses,
 * precios, costes ni vigencias a partir de nombres, importes o del reloj.
 * La salida NO se suma al reporte: exige sustituir las fuentes consumidas.
 */
export type DraxtonComponent = 'PROVEEDOR' | 'PERSONAL' | 'TECNICO';
export type DraxtonState = 'REAL' | 'CONTRATADO' | 'ESTIMADO' | 'PENDIENTE';
export type DraxtonReader =
  | 'RENTABILIDAD_FACTURAS'
  | 'RENTABILIDAD_NOMINA_MES'
  | 'DRAXTON_GUARDIAS_ASIGNACIONES'
  | 'DRAXTON_CONTRATOS'
  | 'DRAXTON_PERSONAL_PROMEDIO'
  | 'DRAXTON_RENTABILIDAD_MENSUAL'
  | 'ISP_LINEAS';
export type DraxtonClassification = 'EXTERNALIZACION' | 'INTERNET' | 'OTRO';
export interface DraxtonValidity {
  fechaInicioServicio?: string | null;
  fechaInicio?: string | null;
  /** null explícito = fin abierto; undefined = fin desconocido. */
  fechaFin?: string | null;
  estado?: string;
}
export interface DraxtonContractDTO extends DraxtonValidity {
  id: string;
  tipo: string;
}
export interface DraxtonIdentityDTO {
  contratoDraxtonId: string;
  /** Debe coincidir exactamente con ContratoDraxton.tipo, no con el título. */
  expectedTipo: string;
  classification: DraxtonClassification;
  /** Evidencia/decisión de enlace, sin nombres de personas ni contactos. */
  evidenceId: string;
}
export interface DraxtonEvidence {
  /** Identidad económica estable (documento/línea/asignación), no fecha de importación. */
  id: string;
  reader: DraxtonReader;
}
export interface DraxtonValueDTO {
  amount: number | string | null;
  state: DraxtonState;
  evidence: readonly DraxtonEvidence[];
}
export interface DraxtonCostDTO extends DraxtonValueDTO {
  /** Identidad de componente, no nombre de proveedor ni nombre de empleado. */
  componentId: string;
  validity: DraxtonValidity;
}
export interface DraxtonCoverageDTO {
  /** Solo true si el lector acredita que el inventario del componente está completo. */
  complete: boolean;
  entries: readonly DraxtonCostDTO[];
  /** Necesario para acreditar cero: lista vacía NO prueba ausencia. */
  emptyEvidence?: DraxtonEvidence;
}
export interface DraxtonMonthDTO {
  contratoDraxtonId: string;
  /** Mes de servicio ya acreditado; no se desplaza ni se deduce de factura. */
  month: string;
  income: DraxtonValueDTO | null;
  costs: Record<DraxtonComponent, DraxtonCoverageDTO>;
}
export interface DraxtonExistingCostDTO {
  /** Token único de la fuente/asignación actual que el wiring debe quitar. */
  key: string;
  month: string;
  /** El wiring debe declarar explícitamente ajeno, Draxton o sin resolver. */
  scope: 'OTHER' | 'DRAXTON' | 'UNKNOWN';
  contratoDraxtonId: string | null;
  component: DraxtonComponent | null;
  evidence: readonly DraxtonEvidence[];
}
export interface DraxtonAdapterInput {
  month: string;
  contracts: readonly DraxtonContractDTO[];
  identities: readonly DraxtonIdentityDTO[];
  monthly: readonly DraxtonMonthDTO[];
  existingCosts: readonly DraxtonExistingCostDTO[];
  /** Inventario preparado ANTES del reparto, nóminas y estimaciones del reporte. */
  existingCostsComplete: boolean;
}
export interface DraxtonIssue {
  code: string;
  contratoDraxtonId?: string;
  component?: DraxtonComponent;
}
export interface DraxtonComponentResult {
  real: number | null;
  contracted: number | null;
  estimated: number | null;
  knownReal: number;
  pending: boolean;
}
export interface DraxtonRow {
  key: string;
  contratoDraxtonId: string;
  month: string;
  classification: DraxtonClassification;
  block: 'DRAXTON_GRUPO' | 'TELECOM';
  validity: DraxtonValidity;
  inForce: boolean | null;
  income: number | null;
  incomeState: DraxtonState;
  components: Record<DraxtonComponent, DraxtonComponentResult>;
  cost: number | null;
  contractedCost: number | null;
  estimatedCost: number | null;
  knownRealCost: number;
  margin: number | null;
  marginPct: number | null;
  /** Contraste explícito: no confundir ingreso firmado con facturación real. */
  marginOnContractedIncome: number | null;
  pending: boolean;
  sourceIds: string[];
  pricePolicy: { excludeGeneralRise2027: boolean; preciosfijos2027: boolean; preciosfijos2028: boolean; extendsValidity: false };
}
const COMPONENTS: readonly DraxtonComponent[] = ['PROVEEDOR', 'PERSONAL', 'TECNICO'];
const READERS: readonly DraxtonReader[] = ['RENTABILIDAD_FACTURAS', 'RENTABILIDAD_NOMINA_MES', 'DRAXTON_GUARDIAS_ASIGNACIONES', 'DRAXTON_CONTRATOS', 'DRAXTON_PERSONAL_PROMEDIO', 'DRAXTON_RENTABILIDAD_MENSUAL', 'ISP_LINEAS'];
const STATES: readonly DraxtonState[] = ['REAL', 'CONTRATADO', 'ESTIMADO', 'PENDIENTE'];
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const idValid = (id: unknown): id is string => typeof id === 'string' && id.trim() === id && id.length > 0;
const key = (...parts: string[]) => JSON.stringify(parts);
function cents(value: number | string | null): number | null {
  if (value === null || (typeof value !== 'number' && typeof value !== 'string')) return null;
  if (typeof value === 'string' && !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const n = Number(value);
  const scaled = Math.abs(n) * 100;
  const rounded = Math.sign(n) * Math.round(scaled + Number.EPSILON * Math.max(1, scaled));
  return Number.isFinite(n) && Number.isSafeInteger(rounded) ? rounded : null;
}
const euros = (n: number) => n / 100;
const sumMoney = (xs: readonly (number | null)[]): number | null => xs.some(x => x === null) ? null : euros(xs.reduce<number>((s, x) => s + cents(x)!, 0));
function date(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}(?:T00:00:00\.000Z)?$/.test(value)) return null;
  const text = value.slice(0, 10), d = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === text ? text : null;
}
/** Solapamiento mensual inclusivo, sin prorratear ni extender por prórroga. */
export function draxtonInMonth(v: DraxtonValidity, month: string): boolean | null {
  if (!MONTH.test(month)) throw new Error('DRAXTON_INVALID_MONTH');
  const startRaw = v.fechaInicioServicio ?? v.fechaInicio;
  const start = date(startRaw), end = date(v.fechaFin);
  if (!start || v.fechaFin === undefined || (v.fechaFin !== null && !end)) return null;
  if (end && start > end) return null;
  if (!['Activo', 'Vencido', 'Cancelado', 'En renovación'].includes(v.estado || '')) return null;
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  if (start > last || (end && end < `${month}-01`)) return false;
  // Estado actual inactivo solo sirve como historia cuando existe fin fechado.
  if (v.estado !== 'Activo' && !end) return null;
  return true;
}
function evidenceValid(e: DraxtonEvidence): boolean {
  return !!e && idValid(e.id) && READERS.includes(e.reader);
}
function valueValid(v: DraxtonValueDTO): boolean {
  return !!v && STATES.includes(v.state) && v.evidence.length > 0 && v.evidence.every(evidenceValid) && new Set(v.evidence.map(e => e.id)).size === v.evidence.length;
}
/** Una cuota firmada, un promedio o un agregado mixto nunca acreditan REAL. */
function readerAllows(v: DraxtonValueDTO, component?: DraxtonComponent): boolean {
  if (v.state !== 'REAL') return true;
  const allowed: readonly DraxtonReader[] = component === 'PROVEEDOR' ? ['RENTABILIDAD_FACTURAS']
    : component === 'PERSONAL' ? ['RENTABILIDAD_NOMINA_MES']
    : component === 'TECNICO' ? ['DRAXTON_GUARDIAS_ASIGNACIONES'] : ['ISP_LINEAS'];
  return v.evidence.every(e => allowed.includes(e.reader));
}
const unknownComponent = (): DraxtonComponentResult => ({ real: null, contracted: null, estimated: null, knownReal: 0, pending: true });

export function adaptIspLibroDraxton(input: DraxtonAdapterInput) {
  if (!MONTH.test(input.month)) throw new Error('DRAXTON_INVALID_MONTH');
  const issues: DraxtonIssue[] = [];
  const issue = (code: string, contratoDraxtonId?: string, component?: DraxtonComponent) => issues.push({ code, ...(contratoDraxtonId ? { contratoDraxtonId } : {}), ...(component ? { component } : {}) });
  const contracts = new Map<string, DraxtonContractDTO>();
  const identities = new Map<string, DraxtonIdentityDTO>();
  const months = new Map<string, DraxtonMonthDTO>();
  // Duplicados ambiguos se rechazan: no gana el último ni se suman dos veces.
  for (const c of input.contracts) {
    if (!idValid(c.id) || !idValid(c.tipo)) throw new Error('DRAXTON_INVALID_CONTRACT_ID_OR_TYPE');
    if (contracts.has(c.id)) throw new Error('DRAXTON_DUPLICATE_CONTRACT');
    contracts.set(c.id, c);
  }
  for (const i of input.identities) {
    if (!idValid(i.contratoDraxtonId) || !idValid(i.evidenceId) || !['EXTERNALIZACION', 'INTERNET', 'OTRO'].includes(i.classification)) throw new Error('DRAXTON_INVALID_CLASSIFICATION');
    if (identities.has(i.contratoDraxtonId)) throw new Error('DRAXTON_DUPLICATE_CLASSIFICATION');
    if (!contracts.has(i.contratoDraxtonId)) issue('CLASSIFICATION_WITHOUT_CONTRACT', i.contratoDraxtonId);
    identities.set(i.contratoDraxtonId, i);
  }
  for (const m of input.monthly) {
    if (!MONTH.test(m.month) || !idValid(m.contratoDraxtonId)) throw new Error('DRAXTON_INVALID_MONTHLY_ID');
    const k = key(m.contratoDraxtonId, m.month);
    if (months.has(k)) throw new Error('DRAXTON_DUPLICATE_CONTRACT_MONTH');
    if (!contracts.has(m.contratoDraxtonId)) issue('MONTH_WITHOUT_CONTRACT', m.contratoDraxtonId);
    months.set(k, m);
  }
  // Misma evidencia en dos costes (incluso personal/técnico) no se cuenta dos veces.
  const costEvidence = new Set<string>();
  const incomeEvidence = new Set<string>();
  const rows: DraxtonRow[] = [];
  for (const c of [...contracts.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const identity = identities.get(c.id);
    if (!identity || identity.expectedTipo !== c.tipo) { issue('STRONG_CLASSIFICATION_REQUIRED', c.id); continue; }
    if ((c.tipo === 'Servicios Internet') !== (identity.classification === 'INTERNET')) {
      issue('INTERNET_CLASSIFICATION_CONFLICT', c.id); continue;
    }
    const inForce = draxtonInMonth(c, input.month);
    if (inForce === false) continue;
    if (inForce === null) issue('CONTRACT_VALIDITY_UNKNOWN', c.id);
    const m = months.get(key(c.id, input.month));
    if (!m) issue('CONTRACT_MONTH_MISSING', c.id);
    const components = {} as Record<DraxtonComponent, DraxtonComponentResult>;
    const sourceIds = new Set<string>();
    for (const component of COMPONENTS) {
      const coverage = m?.costs[component];
      if (!coverage) { components[component] = unknownComponent(); issue('COMPONENT_COVERAGE_MISSING', c.id, component); continue; }
      let pending = !coverage.complete || inForce !== true;
      if (!coverage.complete) issue('COMPONENT_INVENTORY_INCOMPLETE', c.id, component);
      let real = 0, contracted = 0, estimated = 0;
      let allReal = !pending, allContracted = !pending, allEstimated = !pending;
      const seen = new Set<string>();
      const zeroValid = !!coverage.emptyEvidence && evidenceValid(coverage.emptyEvidence) && readerAllows({ amount: 0, state: 'REAL', evidence: [coverage.emptyEvidence] }, component);
      if (!coverage.entries.length && (!coverage.complete || !zeroValid)) {
        pending = true; allReal = allContracted = allEstimated = false; issue('ZERO_NOT_ACCREDITED', c.id, component);
      }
      if (!coverage.entries.length && coverage.emptyEvidence && zeroValid) sourceIds.add(coverage.emptyEvidence.id);
      for (const entry of coverage.entries) {
        if (!idValid(entry.componentId)) throw new Error('DRAXTON_INVALID_COMPONENT_ID');
        if (seen.has(entry.componentId)) throw new Error('DRAXTON_DUPLICATE_COMPONENT');
        seen.add(entry.componentId);
        const active = draxtonInMonth(entry.validity, input.month);
        if (active === false) continue;
        const amount = cents(entry.amount);
        const repeated = entry.evidence.some(e => costEvidence.has(e.id));
        const valid = active === true && amount !== null && valueValid(entry) && readerAllows(entry, component) && !repeated && entry.state !== 'PENDIENTE';
        if (!valid) {
          pending = true; allReal = allContracted = allEstimated = false;
          issue(repeated ? 'DUPLICATE_COST_EVIDENCE' : 'COST_NOT_ACCREDITED', c.id, component);
          continue;
        }
        for (const e of entry.evidence) { costEvidence.add(e.id); sourceIds.add(e.id); }
        if (entry.state === 'REAL') real += amount!;
        else if (entry.state === 'CONTRATADO') contracted += amount!;
        else if (entry.state === 'ESTIMADO') estimated += amount!;
        allReal &&= entry.state === 'REAL'; allContracted &&= entry.state === 'CONTRATADO'; allEstimated &&= entry.state === 'ESTIMADO';
        if (entry.state !== 'REAL') pending = true;
      }
      components[component] = { real: allReal ? euros(real) : null, contracted: allContracted ? euros(contracted) : null, estimated: allEstimated ? euros(estimated) : null, knownReal: euros(real), pending };
    }
    const repeatedIncome = !!m?.income?.evidence.some(e => incomeEvidence.has(e.id));
    if (repeatedIncome) issue('DUPLICATE_INCOME_EVIDENCE', c.id);
    const incomeValid = !!m?.income && !repeatedIncome && valueValid(m.income) && readerAllows(m.income) && cents(m.income.amount) !== null && m.income.state !== 'PENDIENTE' && inForce === true;
    const income = incomeValid ? euros(cents(m!.income!.amount)!) : null;
    const incomeState: DraxtonState = incomeValid ? m!.income!.state : 'PENDIENTE';
    if (!incomeValid) issue('INCOME_NOT_ACCREDITED', c.id);
    if (incomeValid) for (const e of m!.income!.evidence) { incomeEvidence.add(e.id); sourceIds.add(e.id); }
    const cost = sumMoney(COMPONENTS.map(k => components[k].real));
    const contractedCost = sumMoney(COMPONENTS.map(k => components[k].contracted));
    const estimatedCost = sumMoney(COMPONENTS.map(k => components[k].estimated));
    const difference = income !== null && cost !== null ? euros(cents(income)! - cents(cost)!) : null;
    const margin = incomeState === 'REAL' ? difference : null;
    const external = identity.classification === 'EXTERNALIZACION';
    rows.push({ key: key('ISP_LIBRO_DRAXTON', c.id, input.month), contratoDraxtonId: c.id, month: input.month,
      classification: identity.classification, block: identity.classification === 'INTERNET' ? 'TELECOM' : 'DRAXTON_GRUPO',
      validity: { fechaInicioServicio: c.fechaInicioServicio, fechaInicio: c.fechaInicio, fechaFin: c.fechaFin, estado: c.estado }, inForce,
      income, incomeState, components, cost, contractedCost, estimatedCost, knownRealCost: sumMoney(COMPONENTS.map(k => components[k].knownReal))!,
      margin, marginPct: margin !== null && income ? euros(cents(100 * margin / income)!) : null,
      marginOnContractedIncome: incomeState === 'CONTRATADO' ? difference : null,
      pending: inForce !== true || income === null || incomeState !== 'REAL' || COMPONENTS.some(k => components[k].pending),
      sourceIds: [...sourceIds].sort(), pricePolicy: { excludeGeneralRise2027: external, preciosfijos2027: external, preciosfijos2028: external, extendsValidity: false } });
  }
  const rowMap = new Map(rows.map(r => [r.contratoDraxtonId, r]));
  const existingKeys = new Set<string>(), removeExistingKeys: string[] = [];
  if (!input.existingCostsComplete) issue('EXISTING_COST_INVENTORY_INCOMPLETE');
  for (const e of input.existingCosts) {
    if (!idValid(e.key) || !MONTH.test(e.month) || !['OTHER', 'DRAXTON', 'UNKNOWN'].includes(e.scope)) throw new Error('DRAXTON_INVALID_EXISTING_COST');
    if (existingKeys.has(e.key)) throw new Error('DRAXTON_DUPLICATE_EXISTING_KEY');
    existingKeys.add(e.key);
    if (e.month !== input.month) continue;
    if (e.scope === 'UNKNOWN') { issue('EXISTING_COST_SCOPE_UNKNOWN'); continue; }
    if (e.scope === 'OTHER') {
      if ((e.contratoDraxtonId && contracts.has(e.contratoDraxtonId)) || e.evidence.some(v => costEvidence.has(v.id))) issue('EXISTING_COST_SCOPE_CONFLICT');
      continue;
    }
    const r = e.contratoDraxtonId ? rowMap.get(e.contratoDraxtonId) : undefined;
    if (!r || !e.component || !COMPONENTS.includes(e.component) || !e.evidence.length || !e.evidence.every(evidenceValid)) {
      issue('EXISTING_COST_STRONG_LINK_REQUIRED', e.contratoDraxtonId || undefined); continue;
    }
    // Sustituye TODA fuente del contrato/mes/componente, real O estimada.
    // No se resta por coincidencia de importe ni se conservan dos capas.
    removeExistingKeys.push(e.key);
  }
  const groupRows = rows.filter(r => r.block === 'DRAXTON_GRUPO');
  const groupIncome = sumMoney(groupRows.map(r => r.income));
  const groupCost = sumMoney(groupRows.map(r => r.cost));
  const ready = issues.length === 0;
  return {
    month: input.month, rows, group: { key: 'DRAXTON_GRUPO' as const, contractIds: groupRows.map(r => r.contratoDraxtonId),
      income: groupIncome, cost: groupCost, pending: groupRows.some(r => r.pending),
      margin: groupRows.every(r => r.incomeState === 'REAL') && groupIncome !== null && groupCost !== null ? euros(cents(groupIncome)! - cents(groupCost)!) : null },
    telecomContractIds: rows.filter(r => r.block === 'TELECOM').map(r => r.contratoDraxtonId), issues,
    replacementPlan: { status: ready ? 'READY' as const : 'BLOCKED' as const, strategy: 'REPLACE_CONTRACT_MONTH_COMPONENTS' as const,
      // Si está bloqueado no se autoriza quitar ni añadir ninguna fuente.
      removeExistingKeys: ready ? removeExistingKeys.sort() : [], upsertRowKeys: ready ? rows.map(r => r.key) : [] },
  };
}
