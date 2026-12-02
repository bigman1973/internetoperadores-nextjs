import { calcularPersonalLibroIsp } from './isp-libro-personal';

/** Los DTO privados sólo viven dentro del lector; no deben serializarse. */
export interface PersonalStaffRow { id: string; nombreCompleto: string }
export interface PersonalPayrollRow { empleadoId: string; costeTotalEmpresa: number | string | null }
export interface PersonalAssignmentRow { empleadoId: string; porcentajeDedicacion: number | string }
export interface PersonalMonthlyPrivateSource {
  month: string;
  staff: readonly PersonalStaffRow[];
  payroll: readonly PersonalPayrollRow[];
  assignments: readonly PersonalAssignmentRow[];
  /** El lector de asignaciones ha cubierto todas las filas vigentes del mes. */
  assignmentsComplete: boolean;
}
export interface PersonalMonthlySourceSummary {
  month: string;
  source: 'NOMINA_MES_COSTE_TOTAL_EMPRESA';
  state: 'AVAILABLE' | 'PENDING';
  employeeIdentitiesResolved: number;
  payrollsAvailable: number;
  percentageAlreadyDraxton: string | null;
  /** Únicamente bolsa conjunta: no salarios ni componentes individuales. */
  combinedPoolCents: string | null;
  allocationState: 'PENDING_FULL_BOOK_LINES';
  issues: string[];
}
export class PersonalSourceError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'PersonalSourceError'; }
}
const fail = (code: string): never => { throw new PersonalSourceError(code); };
const monthPattern = /^2026-(0[1-9]|1[0-2])$/;
const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
/** Proyección PRIVADA tras censar el maestro completo y acotado, sin filtro SQL distinto. */
export function selectPersonalStaffCandidates(rows: readonly PersonalStaffRow[]): PersonalStaffRow[] {
  return rows.filter(row => normal(row.nombreCompleto).split(/\s+/).some(token => token === 'david' || token === 'esteve'));
}
function decimalParts(value: unknown): { n: bigint; scale: bigint } | null {
  if (value === null || value === undefined || !['string', 'number'].includes(typeof value)) return null;
  const text = String(value);
  if (!/^\d+(?:\.\d{1,20})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return { n: BigInt(whole) * BigInt(10) ** BigInt(fraction.length) + BigInt(fraction || '0'), scale: BigInt(10) ** BigInt(fraction.length) };
}
function costCents(value: unknown): string | null {
  const p = decimalParts(value);
  return p ? ((p.n * BigInt(100) + p.scale / BigInt(2)) / p.scale).toString() : null;
}
function sumPercent(rows: readonly PersonalAssignmentRow[]): string | null {
  const parsed = rows.map(row => decimalParts(row.porcentajeDedicacion));
  if (parsed.some(row => row === null)) return null;
  const scale = parsed.reduce((s, row) => row!.scale > s ? row!.scale : s, BigInt(1));
  const amount = parsed.reduce((s, row) => s + row!.n * (scale / row!.scale), BigInt(0));
  if (amount > BigInt(100) * scale) return null;
  const integer = amount / scale, remainder = amount % scale;
  return remainder === BigInt(0) ? integer.toString() : `${integer}.${remainder.toString().padStart(scale.toString().length - 1, '0').replace(/0+$/, '')}`;
}
/** Lista de parámetros cerrada: no ids, nombres, salarios ni porcentajes desde URL. */
export function parsePersonalLibroQuery(parameters: Iterable<readonly [string, string]>): string {
  const values = new Map<string, string>();
  for (const [key, value] of parameters) {
    if (!['personal', 'month'].includes(key) || values.has(key)) fail('PERSONAL_QUERY_INVALID');
    values.set(key, value);
  }
  if (values.size !== 2 || values.get('personal') !== 'libro' || !monthPattern.test(values.get('month') || '')) fail('PERSONAL_QUERY_INVALID');
  return values.get('month')!;
}
/** Fórmula del encargo: coste total empresa del mes exacto, SIN restar desplazamientos. */
export function summarizeMonthlyPersonalSource(input: PersonalMonthlyPrivateSource): PersonalMonthlySourceSummary {
  if (!monthPattern.test(input.month)) fail('PERSONAL_MONTH_INVALID');
  const issues: string[] = [];
  const unique = new Set<string>();
  for (const staff of input.staff) {
    if (!staff.id || unique.has(staff.id) || typeof staff.nombreCompleto !== 'string') fail('PERSONAL_STAFF_INVALID');
    unique.add(staff.id);
  }
  // El maestro de nóminas puede guardar APELLIDOS NOMBRE; no presupone orden.
  // Un token exacto sólo se acepta cuando el candidato es único en el maestro.
  const resolve = (first: string) => input.staff.filter(row => normal(row.nombreCompleto).split(/\s+/).includes(first));
  const david = resolve('david'), esteve = resolve('esteve');
  let resolved = Number(david.length === 1) + Number(esteve.length === 1);
  if (resolved === 2 && david[0].id === esteve[0].id) resolved = 1;
  if (resolved !== 2) issues.push('EMPLOYEE_IDENTITY_PENDING');
  const ids = resolved === 2 ? [david[0].id, esteve[0].id] : [];
  const costs = ids.map(id => {
    const rows = input.payroll.filter(row => row.empleadoId === id);
    return rows.length === 1 ? costCents(rows[0].costeTotalEmpresa) : null;
  });
  const payrollsAvailable = costs.filter(value => value !== null).length;
  if (payrollsAvailable !== 2) issues.push('EXACT_MONTH_PAYROLL_PENDING');
  if (!input.assignmentsComplete) issues.push('DRAXTON_ASSIGNMENT_COVERAGE_PENDING');
  const percentage = resolved === 2 && input.assignmentsComplete
    ? sumPercent(input.assignments.filter(row => row.empleadoId === david[0].id)) : null;
  if (percentage === null) issues.push('DRAXTON_PERCENTAGE_PENDING');
  let combinedPoolCents: string | null = null;
  if (!issues.length) {
    // Sin datos ficticios para repartir: el núcleo conserva la bolsa sin imputar.
    const projection = calcularPersonalLibroIsp({ contratos: [], meses: [{ mes:input.month,
      costeDavidCentimos:costs[0], costeEsteveCentimos:costs[1], porcentajeDavidYaDraxton:percentage,
      bolsaPersonalYaIncluidaEnContribucion:false, lineas:[] }] });
    combinedPoolCents = projection.meses[0].totales.bolsaPersonalCentimos;
  }
  return { month:input.month, source:'NOMINA_MES_COSTE_TOTAL_EMPRESA', state:issues.length ? 'PENDING' : 'AVAILABLE',
    employeeIdentitiesResolved:resolved, payrollsAvailable, percentageAlreadyDraxton:percentage,
    combinedPoolCents, allocationState:'PENDING_FULL_BOOK_LINES', issues };
}
