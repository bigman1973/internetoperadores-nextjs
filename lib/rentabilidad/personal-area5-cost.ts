import { monthSchema } from './types';

export type PersonalArea5Payroll = {
  employeeId: string;
  month: string;
  costCents: string | null;
};

export type PersonalArea5Delivery = {
  employeeId: string;
  month: string;
  costCents: string | null;
  /** A delivery already represented in the payroll company cost must not be added again. */
  alreadyIncluded?: boolean;
};

export type PersonalArea5Cost = {
  employeeId: string;
  monthlyCostCents: string | null;
  costSource: 'AREA5' | 'MANUAL' | 'PENDING';
  percentageDraxton: number | null;
  costBasis?: 'EXACT_MONTH_AREA5' | 'ESTIMATED_AREA5' | 'MANUAL';
  sourceMonth?: string | null;
  estimated?: boolean;
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function compare(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0; }
function validMonth(value: string) { return MONTH.test(value); }
function cents(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  return /^\d+$/.test(text) ? BigInt(text).toString() : null;
}

type PayrollMonth = { rows: PersonalArea5Payroll[]; valid: string[] };

/**
 * Resolves Area5 costs without database or employee-name assumptions.
 * Observations are one value per employee/month: payroll wins for its month,
 * otherwise deliveries are summed for that month. Ambiguous payroll months are
 * never resolved by picking an arbitrary row.
 */
export function resolvePersonalArea5Costs(input: {
  month: string;
  employeeIds: readonly string[];
  payroll: readonly PersonalArea5Payroll[];
  deliveries?: readonly PersonalArea5Delivery[];
  overrides?: Readonly<Record<string, string | null | undefined>>;
  overrideEffectiveFrom?: string;
  percentageDraxton?: Readonly<Record<string, number | null | undefined>>;
}): PersonalArea5Cost[] {
  monthSchema.parse(input.month);
  if (!validMonth(input.month)) throw new Error('PERSONAL_AREA5_MONTH_INVALID');
  const year = input.month.slice(0, 4);
  const overrideFrom = input.overrideEffectiveFrom && validMonth(input.overrideEffectiveFrom) ? input.overrideEffectiveFrom : null;
  const ids = [...new Set(input.employeeIds)].sort(compare);
  const inScope = (month: string) => validMonth(month) && month.slice(0, 4) === year && month <= input.month;

  const payrollByMonth = new Map<string, PayrollMonth>();
  for (const row of input.payroll) {
    if (!inScope(row.month)) continue;
    const key = `${row.employeeId}\u0000${row.month}`;
    const group = payrollByMonth.get(key) ?? { rows: [], valid: [] };
    group.rows.push(row);
    const value = cents(row.costCents);
    if (value !== null) group.valid.push(value);
    payrollByMonth.set(key, group);
  }

  const deliverySums = new Map<string, bigint>();
  for (const row of input.deliveries ?? []) {
    if (row.alreadyIncluded || !inScope(row.month)) continue;
    const value = cents(row.costCents);
    if (value === null) continue;
    const key = `${row.employeeId}\u0000${row.month}`;
    deliverySums.set(key, (deliverySums.get(key) ?? BigInt(0)) + BigInt(value));
  }

  return ids.map(employeeId => {
    const explicitPresent = overrideFrom !== null && overrideFrom <= input.month &&
      input.overrides !== undefined && Object.prototype.hasOwnProperty.call(input.overrides, employeeId) &&
      input.overrides[employeeId] !== null && input.overrides[employeeId] !== undefined;
    const draxton = input.percentageDraxton?.[employeeId] ?? null;
    if (explicitPresent) {
      const value = cents(input.overrides?.[employeeId]);
      if (value !== null) {
        return { employeeId, monthlyCostCents: value, costSource: 'MANUAL', percentageDraxton: draxton, costBasis: 'MANUAL', sourceMonth: overrideFrom, estimated: true };
      }
      return { employeeId, monthlyCostCents: null, costSource: 'PENDING', percentageDraxton: draxton, costBasis: undefined, sourceMonth: null, estimated: false };
    }

    const exactKey = `${employeeId}\u0000${input.month}`;
    const exactPayroll = payrollByMonth.get(exactKey);
    if (exactPayroll && exactPayroll.rows.length > 1) {
      return { employeeId, monthlyCostCents: null, costSource: 'PENDING', percentageDraxton: draxton, costBasis: undefined, sourceMonth: null, estimated: false };
    }
    if (exactPayroll?.valid.length === 1) {
      return { employeeId, monthlyCostCents: exactPayroll.valid[0], costSource: 'AREA5', percentageDraxton: draxton, costBasis: 'EXACT_MONTH_AREA5', sourceMonth: input.month, estimated: false };
    }
    if (!exactPayroll && deliverySums.has(exactKey)) {
      return { employeeId, monthlyCostCents: deliverySums.get(exactKey)!.toString(), costSource: 'AREA5', percentageDraxton: draxton, costBasis: 'ESTIMATED_AREA5', sourceMonth: input.month, estimated: true };
    }

    const observations: { month: string; cents: bigint }[] = [];
    for (let month = `${year}-01`; month <= input.month; month = nextMonth(month)) {
      const key = `${employeeId}\u0000${month}`;
      const payrollMonth = payrollByMonth.get(key);
      if (payrollMonth) {
        if (payrollMonth.rows.length === 1 && payrollMonth.valid.length === 1) observations.push({ month, cents: BigInt(payrollMonth.valid[0]) });
        continue;
      }
      const delivery = deliverySums.get(key);
      if (delivery !== undefined) observations.push({ month, cents: delivery });
    }
    if (!observations.length) return { employeeId, monthlyCostCents: null, costSource: 'PENDING', percentageDraxton: draxton, costBasis: undefined, sourceMonth: null, estimated: false };
    const total = observations.reduce((sum, row) => sum + row.cents, BigInt(0));
    const average = ((total + BigInt(observations.length) / BigInt(2)) / BigInt(observations.length)).toString();
    const sourceMonth = observations[observations.length - 1].month;
    return { employeeId, monthlyCostCents: average, costSource: 'AREA5', percentageDraxton: draxton, costBasis: 'ESTIMATED_AREA5', sourceMonth, estimated: true };
  });
}

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, '0')}`;
}
