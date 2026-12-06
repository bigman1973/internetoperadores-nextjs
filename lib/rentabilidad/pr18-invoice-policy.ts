import type { NativeSale } from './bloques';
import { sourceHash } from './types';

/** Víctor 06/12/2026. Analytical policy only: never repairs/deletes source rows.
 * The local PK, ISP identity, customer, date, signed BASE and total are all gates.
 * A number/amount alone is not an invoice identity or permission to lift quarantine. */
export const PR18_INVOICE_POLICY = '2026-12-06.victor-pr18-drax24-it5125-v1';
const customer = { idCliente: 1890, clientCode: '006004', clientName: 'DRAXTON POWERTRAIN & CHASSIS, S.L.' } as const;
export const PR18_DRAX24 = [
  { nativeId: 6247, ispId: 52321, base: '3027.07', total: '3662.75', issuedId: '509a720a-8ad7-47f0-b23c-23064ca1424e', role: 'EXCLUDED_NOT_IN_ISP' },
  { nativeId: 8057, ispId: 52325, base: '3164.07', total: '3828.52', issuedId: '8f9629f1-ad15-4401-9d42-f9ef67bdcd92', role: 'INCLUDED_SPLIT' },
] as const;
export const PR18_POLICY_DEFINITION = {
  policy: PR18_INVOICE_POLICY, number: 'DRAX26/24', series: 'DRAX', date: '2026-04-25', customer,
  census: PR18_DRAX24,
  recurring: { contractCode: '5757', income: 3027.07 },
  oneOff: { contractCode: '5757', income: 137, subgroup: 'Draxton telecom puntual', installation: false, recurring: false },
  it: { contractCode: '5125', businessIdentity: 'DRAXTON_IDENTIFICADO', order: 'PCB24-04755', excludeFromExternalEvenWithoutGgcc: true, addAgainToDraxtonLedger: false },
  reason: 'Decisión Víctor 06/12/2026: sólo ISP 52325 existe. La cabecera local PK 6247 / ISP 52321 no existe en ISP; se excluye de ingreso sin borrar ni modificar fuentes. ISP 52325 se incluye una vez: 3027.07 recurrente telecom contrato 5757 + 137.00 telecom puntual, no Instalaciones.',
} as const;
export const PR18_INVOICE_POLICY_HASH = sourceHash(PR18_POLICY_DEFINITION);
const exactDecimal = (value: unknown) => {
  if (typeof value !== 'string' && typeof value !== 'number' || !/^\d+(?:\.\d+)?$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  return `${BigInt(whole)}.${fraction.replace(/0+$/, '')}`;
};
const decimalEquals = (value: unknown, expected: string) => exactDecimal(value) === exactDecimal(expected);
function exactHeader(sale: NativeSale, row: typeof PR18_DRAX24[number]) {
  return sale.id === `factura:${row.nativeId}` && sale.nativeId === row.nativeId && sale.ispId === row.ispId
    && sale.number === PR18_POLICY_DEFINITION.number && sale.series === PR18_POLICY_DEFINITION.series
    && sale.date === PR18_POLICY_DEFINITION.date && sale.idCliente === customer.idCliente
    && sale.clientCode === customer.clientCode && sale.clientName === customer.clientName
    && decimalEquals(sale.base, row.base) && decimalEquals(sale.total, row.total)
    && (!sale.issuedId || sale.issuedId === row.issuedId);
}
export type Pr18InvoiceDecision = {
  policy: typeof PR18_INVOICE_POLICY; policyHash: string;
  role: typeof PR18_DRAX24[number]['role']; reason: string;
  sourceBase: number; includedIncome: number; excludedIncome: number;
  recurringIncome: number; oneOffIncome: number; contractCode: '5757';
};
/** Exact two-header census. Unexpected extra identities/duplicates fail closed.
 * identityConflict is NEVER cleared here: only the reader's exact cross-mirror
 * SQL exception may eliminate the known false conflict, leaving every other one. */
export function pr18InvoiceDecisions(sales: readonly NativeSale[]): Map<string, Pr18InvoiceDecision> {
  const candidates = sales.filter(s => PR18_DRAX24.some(r => s.nativeId === r.nativeId || s.ispId === r.ispId)
    || s.number === PR18_POLICY_DEFINITION.number && s.series === PR18_POLICY_DEFINITION.series && s.date === PR18_POLICY_DEFINITION.date
      && (s.idCliente === customer.idCliente || s.clientName === customer.clientName));
  if (candidates.length !== 2 || PR18_DRAX24.some(r => candidates.filter(s => exactHeader(s, r)).length !== 1)
    || candidates.some(s => ['ANULADA', 'BORRADOR'].includes(s.state ?? ''))) return new Map();
  const decisions = new Map<string, Pr18InvoiceDecision>();
  for (const row of PR18_DRAX24) {
    const sale = candidates.find(s => exactHeader(s, row))!;
    // Excluding a non-existent income is not a quarantine lift. The surviving
    // header, however, must remain pending if any independent conflict survives.
    if (row.role === 'INCLUDED_SPLIT' && sale.identityConflict) continue;
    decisions.set(sale.id, { policy: PR18_INVOICE_POLICY, policyHash: PR18_INVOICE_POLICY_HASH, role: row.role,
      reason: PR18_POLICY_DEFINITION.reason, sourceBase: Number(row.base),
      includedIncome: row.role === 'EXCLUDED_NOT_IN_ISP' ? 0 : Number(row.base),
      excludedIncome: row.role === 'EXCLUDED_NOT_IN_ISP' ? Number(row.base) : 0,
      recurringIncome: row.role === 'EXCLUDED_NOT_IN_ISP' ? 0 : 3027.07,
      oneOffIncome: row.role === 'EXCLUDED_NOT_IN_ISP' ? 0 : 137, contractCode: '5757' });
  }
  return decisions;
}
/** Accredited contract identity, independent of GGCC mapping or customer-name heuristics. */
export const isPr18DraxtonITContract = (contract: { contractCode?: unknown }) => String(contract.contractCode ?? '').trim() === '5125';

/** Only suppress the FALSE cross-number collision between these two exact archived
 * mirrors and native tuples. Direct FK conflicts and every other mirror remain
 * in the existing identity_conflict predicate. Both native headers must exist.
 * SQL literals below are policy-owned constants, never request/customer inputs. */
export function pr18ReviewedCrossMirrorSql(native = 'f', mirror = 'm'): string {
  if (!/^[a-z]+$/.test(native) || !/^[a-z]+$/.test(mirror)) throw Error('PR18_SQL_ALIAS_INVALID');
  const nativeTuple = (alias: string, r: typeof PR18_DRAX24[number]) => `(${alias}.id=${r.nativeId} AND ${alias}.isp_gestion_id=${r.ispId}
    AND ${alias}.numero_documento='DRAX26/24' AND ${alias}.serie_factura='DRAX' AND ${alias}.fecha='2026-04-25'::date
    AND ${alias}.id_cliente=1890 AND ${alias}.codigo_cliente='006004' AND ${alias}.nombre_completo='DRAXTON POWERTRAIN & CHASSIS, S.L.'
    AND ${alias}.base=${r.base}::numeric AND ${alias}.total=${r.total}::numeric)`;
  return `coalesce((${PR18_DRAX24.map((row, index) => {
    const other = PR18_DRAX24[index === 0 ? 1 : 0];
    return `(${nativeTuple(native, row)} AND ${mirror}.id='${other.issuedId}' AND ${mirror}.id_externo='${other.ispId}'
      AND ${mirror}.factura_isp_id IS NULL AND ${mirror}.num_factura='DRAX26/24' AND ${mirror}.serie='DRAX'
      AND ${mirror}.fecha::date='2026-04-25'::date AND ${mirror}.cliente='DRAXTON POWERTRAIN & CHASSIS, S.L.'
      AND ${mirror}.base::numeric=${other.base}::numeric AND ${mirror}.total::numeric=${other.total}::numeric
      AND EXISTS (SELECT pr18_other.id FROM facturas pr18_other WHERE ${nativeTuple('pr18_other', other)}))`;
  }).join(' OR ')}),false)`;
}
