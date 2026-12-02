import { z } from 'zod';
import { monthSchema, RentabilidadError, sourceHash } from './types';

export const DRAXTON_PLAZAS_RULES = 'draxton-vacancy-v1:rate100:dedication-once:month-effective:pending-only:no-assignment';
export const DRAXTON_PLAZAS_KIND = 'draxtonVacancy' as const;
const cents = z.number().int().min(0).max(1_000_000_000);
export const draxtonSlotSchema = z.object({
  id: z.string().uuid().optional(), contractId: z.string().uuid(), level: z.enum(['N1', 'N2', 'N3']),
  dedication: z.number().min(0.01).max(100).refine(n => Number.isInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-8),
  // Tarifa mensual del puesto al 100%, NO coste aplicado ni salario de persona.
  monthlyCostCents: cents.nullable(), effectiveFrom: monthSchema, status: z.literal('PENDING'),
}).strict();
export const draxtonPlazaRequestSchema = z.object({
  action: z.enum(['SIMULAR', 'GUARDAR']), month: monthSchema, slot: draxtonSlotSchema,
  simulationToken: z.string().min(20).max(8192).optional(), confirmation: z.literal('GUARDAR_PLAZA').optional(),
}).strict().superRefine((r, c) => {
  if (r.action === 'GUARDAR' && (!r.simulationToken || r.confirmation !== 'GUARDAR_PLAZA')) c.addIssue({code: z.ZodIssueCode.custom, message: 'SIMULAR y confirmar GUARDAR_PLAZA antes de guardar'});
});
export type DraxtonSlotInput = z.infer<typeof draxtonSlotSchema>;
export type DraxtonSlot = DraxtonSlotInput & { id: string; appliedMonthlyCostCents: number | null };
export type PlazaVersion = { key: string; version: number; sourceHash: string; payload: Record<string, any> };
export type Metric = {incomeCents: number | null; costCents: number | null; marginCents: number | null; marginPct: number | null; sourceBasis: string};
export type ContractBasis = {contractId: string; code: string | null; title: string; current: Metric; notes: string[]};
export type N1Default = {monthlyCostCents: number | null; sourceContractId: string | null; sourceBasis: string; state: 'REAL' | 'ESTIMADO' | 'PENDIENTE'};
export type DraxtonPlazasDTO = {
  month: string; contracts: Array<ContractBasis & {vacancies: DraxtonSlot[]; fullStaff: Metric; pendingCostCents: number | null}>;
  group: {current: Metric; fullStaff: Metric}; rentabilidadForecast: {extraCostCents: number | null};
  defaultN1: N1Default; headVersion: string;
};
export const plazaKey = (id: string) => `draxtonVacancy:${z.string().uuid().parse(id)}`;
export function appliedPlazaCost(rate: number | null, dedication: number): number | null {
  if (rate === null) return null;
  cents.parse(rate); const basisPoints = Math.round(dedication * 100);
  if (!Number.isInteger(basisPoints) || basisPoints < 1 || basisPoints > 10000) throw new RentabilidadError('INVALID_DEDICATION');
  return Number((BigInt(rate) * BigInt(basisPoints) + BigInt(5000)) / BigInt(10000));
}
export function metric(incomeCents: number | null, costCents: number | null, sourceBasis: string): Metric {
  const marginCents = incomeCents === null || costCents === null ? null : incomeCents - costCents;
  return {incomeCents, costCents, marginCents, marginPct: marginCents === null || !incomeCents ? null : Math.round(marginCents / incomeCents * 1000) / 10, sourceBasis};
}
export function knownSum(values: Array<number | null>): number | null {
  return values.some(v => v === null) ? null : values.reduce<number>((s, v) => s + v!, 0);
}
/** Highest version effective in the selected month per immutable slot identity.
 * A later future amendment never hides the previous version in an earlier month. */
export function effectivePlazas(versions: PlazaVersion[], month: string): DraxtonSlot[] {
  monthSchema.parse(month); if (versions.length > 10000) throw new RentabilidadError('PLAZAS_READ_CAP', 409);
  const chosen = new Map<string, {slot: DraxtonSlotInput & {id: string}; version: number}>();
  const owners = new Map<string, string>();
  for (const row of versions) {
    const parsed = draxtonSlotSchema.safeParse(row.payload.slot);
    if (!parsed.success || !parsed.data.id || row.key !== plazaKey(parsed.data.id) || !Number.isSafeInteger(row.version) || row.version < 1 || sourceHash(row.payload) !== row.sourceHash) throw new RentabilidadError('PLAZAS_VERSION_INVALID', 409);
    const slot = parsed.data as DraxtonSlotInput & {id: string};
    if (owners.has(slot.id) && owners.get(slot.id) !== slot.contractId) throw new RentabilidadError('PLAZAS_CONTRACT_IMMUTABLE', 409);
    owners.set(slot.id, slot.contractId);
    if (slot.effectiveFrom > month) continue;
    const old = chosen.get(slot.id);
    if (!old || row.version > old.version) chosen.set(slot.id, {slot, version: row.version});
    else if (row.version === old.version && sourceHash(old.slot) !== sourceHash(slot)) throw new RentabilidadError('PLAZAS_VERSION_CONFLICT', 409);
  }
  return [...chosen.values()].map(({slot}) => ({...slot, appliedMonthlyCostCents: appliedPlazaCost(slot.monthlyCostCents, slot.dedication)})).sort((a, b) => a.id.localeCompare(b.id));
}
export function plazasHead(versions: PlazaVersion[]): string {
  return sourceHash(versions.map(v => ({key:v.key, version:v.version, sourceHash:v.sourceHash})).sort((a,b) => a.key.localeCompare(b.key) || a.version - b.version));
}
/** Forecast-only additive overlay. No contracted/actual input is mutated. */
export function buildDraxtonPlazasDTO(month: string, contracts: ContractBasis[], versions: PlazaVersion[], defaultN1: N1Default): DraxtonPlazasDTO {
  const slots = effectivePlazas(versions, month);
  const rows = contracts.map(c => {
    const vacancies = slots.filter(s => s.contractId === c.contractId);
    const pendingCostCents = knownSum(vacancies.map(v => v.appliedMonthlyCostCents));
    const fullCost = c.current.costCents === null || pendingCostCents === null ? null : c.current.costCents + pendingCostCents;
    return {...c, vacancies, pendingCostCents, fullStaff: metric(c.current.incomeCents, fullCost, `ESTIMADO_PLANTILLA_COMPLETA;${c.current.sourceBasis}`)};
  });
  if (slots.some(s => !contracts.some(c => c.contractId === s.contractId))) throw new RentabilidadError('PLAZAS_CONTRACT_SCOPE', 403);
  const income = knownSum(rows.map(r => r.current.incomeCents));
  return {month, contracts:rows, group:{current:metric(income, knownSum(rows.map(r => r.current.costCents)), 'MODULO_CONTRATOS_AGREGADO;NO_FACTURACION_REAL'), fullStaff:metric(income, knownSum(rows.map(r => r.fullStaff.costCents)), 'ESTIMADO_PLANTILLA_COMPLETA')}, rentabilidadForecast:{extraCostCents:knownSum(rows.map(r => r.pendingCostCents))}, defaultN1, headVersion:plazasHead(versions)};
}

export type PayrollBasis = {month: string; companyCents: number | null; travelCents: number | null};
export type AssignmentBasis = {contractId: string; staffKey: string; level: number | null; role?: string | null; dedication: number; payroll: PayrollBasis[]; hourlyRateCents: number | null};
export function projectedStaffRate(a: AssignmentBasis, month: string): {rate: number | null; basis: string; state: 'REAL' | 'ESTIMADO' | 'PENDIENTE'} {
  const valid = a.payroll.filter(p => p.companyCents !== null && p.companyCents >= 0).sort((a,b) => b.month.localeCompare(a.month));
  // Existing current dashboard: latest six payrolls of selected year, including later recorded months.
  // This is a current KPI projection, NOT the historical actual payroll for the requested month.
  const recent = valid.filter(p => p.month.slice(0,4) === month.slice(0,4)).slice(0,6);
  const sample = recent;
  if (sample.length) return {rate:Math.round(sample.reduce((s,p) => s + p.companyCents! - (p.travelCents ?? 0),0) / sample.length), basis:recent.length ? 'ESTIMADO_PROMEDIO_6_NOMINAS_ANIO_SIN_DESPLAZAMIENTOS;TRAVEL_NULL_COMO_0_CONVENCION_KPI' : 'ESTIMADO_PROMEDIO_6_NOMINAS_ANTERIORES_SIN_DESPLAZAMIENTOS', state:'ESTIMADO'};
  if (a.hourlyRateCents !== null && a.hourlyRateCents > 0) return {rate:Math.round(a.hourlyRateCents * 143.33), basis:'ESTIMADO_COSTE_HORA_POR_143_33;MODULO_PERSONAL', state:'ESTIMADO'};
  return {rate:null, basis:'PENDIENTE_COSTE_EMPRESA', state:'PENDIENTE'};
}
const contractToken = (title: string, token: string) => title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z0-9]+/).includes(token);
/** The source contract is resolved from its own title, never an employee name. */
export function deriveN1Default(contracts: Array<{contractId:string; title:string}>, assignments: AssignmentBasis[], month:string): N1Default {
  const candidates = contracts.filter(c => contractToken(c.title, 'gonzalo'));
  if (candidates.length !== 1) return {monthlyCostCents:null, sourceContractId:null, sourceBasis:'PENDIENTE_CONTRATO_GONZALO_NO_UNIVOCO', state:'PENDIENTE'};
  const source = candidates[0];
  const roleN1 = (role: string | null | undefined) => String(role ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ') === 'tecnico nivel 1';
  const n1 = assignments.filter(a => a.contractId === source.contractId && (a.level === 1 || a.level === null && roleN1(a.role)));
  if (!n1.length) return {monthlyCostCents:null, sourceContractId:source.contractId, sourceBasis:'PENDIENTE_GONZALO_SIN_N1_EXPLICITO;COSTE_MANUAL_SA_REQUERIDO', state:'PENDIENTE'};
  const unique = new Map<string, AssignmentBasis>();
  for (const a of n1) {if (unique.has(a.staffKey)) return {monthlyCostCents:null, sourceContractId:source.contractId, sourceBasis:'PENDIENTE_ASIGNACION_N1_DUPLICADA', state:'PENDIENTE'};unique.set(a.staffKey,a);}
  let weighted = 0, dedication = 0;
  for (const a of unique.values()) {
    const projected = projectedStaffRate(a,month);
    if (projected.rate === null || a.dedication <= 0 || a.dedication > 100) return {monthlyCostCents:null, sourceContractId:source.contractId, sourceBasis:'PENDIENTE_COSTE_N1_VALIDO;COSTE_MANUAL_SA_REQUERIDO', state:'PENDIENTE'};
    weighted += projected.rate * a.dedication; dedication += a.dedication;
  }
  return {monthlyCostCents:Math.round(weighted / dedication), sourceContractId:source.contractId, sourceBasis:'ESTIMADO_N1_GONZALO_NIVEL_NUMERICO_O_ROL_EXACTO_TECNICO_NIVEL_1;PROMEDIO_ULTIMAS_6_NOMINAS_ANIO_SIN_DESPLAZAMIENTOS_O_COSTE_HORA_143_33;PONDERADO_DEDICACION_TARIFA_100;KPI_ACTUAL_NO_NOMINA_REAL_MES', state:'ESTIMADO'};
}
