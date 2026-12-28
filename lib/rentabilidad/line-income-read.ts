import { billedIncomeCentsToSafeNumber, computeBilledLineIncome, type BilledLineDiscountKind } from './billed-line-income';

type Row = Record<string, unknown>;
export interface RentabilidadLineIncome {
  quantity: string | null;
  unitPrice: string | null;
  netDecimalExact: string | null;
  netCents: string | null;
  income: number | null;
  source: 'TOTAL' | 'QUANTITY_PRICE' | null;
}
const own = (row: Row, key: string) => Object.prototype.hasOwnProperty.call(row, key);
const first = (row: Row, keys: readonly string[]) => keys.find(key => own(row, key) && row[key] !== undefined);
/** Numbers are accepted only at this legacy DTO boundary, not inside the decimal core.
 * Empty/invalid values never become zero. Source decimal text is retained for arithmetic. */
function decimal(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) return null;
  const text = String(value).trim();
  return /^-?\d{1,40}(?:\.\d{1,40})?$/.test(text) ? text : null;
}
function fromCents(value: unknown): string | null {
  if (typeof value !== 'string' || !/^-?\d{1,40}$/.test(value)) return null;
  const n = BigInt(value), digits = (n < BigInt(0) ? -n : n).toString().padStart(3, '0');
  return `${n < BigInt(0) ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
/** Read a NET-of-VAT line, never a collection/VAT-inclusive amount.
 * Canonical total aliases are already signed, discounted line totals: do not multiply
 * them or subtract a discount again. Only explicit unit-price evidence uses quantity.
 * A generic precio without TOTAL provenance or quantity is unknown, not one unit.
 * Discount NONE must be explicit on the formula path; ambiguous descuento is not guessed. */
export function readRentabilidadLineIncome(row: Row): RentabilidadLineIncome {
  const qKey = first(row, ['quantity', 'cantidad', 'unidades']);
  const pKey = first(row, ['unitPrice', 'precioUnitario', 'precio_unitario', 'precio']);
  const quantity = qKey ? decimal(row[qKey]) : null, unitPrice = pKey ? decimal(row[pKey]) : null;
  const formula = () => {
    const kind = row.discountKind ?? row.descuentoTipo;
    const discountKind: BilledLineDiscountKind = kind === 'NONE' || kind === 'AMOUNT' || kind === 'PERCENT' ? kind : 'UNKNOWN';
    return computeBilledLineIncome({ invoiceId: 'NORMALIZED-READ', lineId: 'LINE', quantity,
      unitPrice: unitPrice ?? (row.amountBasis === 'UNIT' ? decimal(row.amount) : null), discountKind,
      discountAmount: row.discountAmount == null ? null : decimal(row.discountAmount) ?? '',
      discountPercent: row.discountPercent == null ? null : decimal(row.discountPercent) ?? '',
    });
  };
  const totalKey = row.amountBasis === 'UNIT' ? undefined : first(row, [
    'importeBaseDecimal', 'importeBaseExacto', 'explicitNet', 'importeNeto', 'netAmount',
    'baseAmount', 'amount', 'importe', 'importeBase',
  ]);
  const centsKey = row.amountBasis === 'UNIT' ? undefined : first(row, ['importeBaseCentimos', 'amountCents']);
  let total = totalKey ? decimal(row[totalKey]) : centsKey ? fromCents(row[centsKey])
    : row.amountBasis === 'TOTAL' ? unitPrice : null;
  // Only our quantity-derived normalized NET can exceed the source-input bound.
  // Provenance alone is not authority: recompute from the original bounded inputs
  // and require the entire exact decimal to agree, never just the rounded cents.
  if (total === null && totalKey === 'importeBaseExacto' && row.amountBasis === 'TOTAL'
    && row.incomeSource === 'QUANTITY_PRICE' && typeof row[totalKey] === 'string' && row[totalKey].length <= 250) {
    const computed = formula();
    if (computed.status === 'KNOWN' && computed.netDecimalExact === row[totalKey]) total = computed.netDecimalExact;
  }
  let netDecimalExact: string | null = null, netCents: string | null = null;
  let source: RentabilidadLineIncome['source'] = null;
  if (totalKey || centsKey || row.amountBasis === 'TOTAL') {
    if (total !== null) {
      const computed = sumRentabilidadLineIncome([total]);
      netDecimalExact = computed.netDecimalExact; netCents = computed.netCents; source = 'TOTAL';
    }
  } else {
    const computed = formula();
    if (computed.status === 'KNOWN') {
      netDecimalExact = computed.netDecimalExact; netCents = computed.netCents; source = 'QUANTITY_PRICE';
    }
  }
  const safeCents = billedIncomeCentsToSafeNumber(netCents);
  return { quantity, unitPrice, netDecimalExact, netCents, income: safeCents === null ? null : safeCents / 100, source };
}
/** Sum normalized exact decimal nets before the sole presentation rounding.
 * Generated products can have more than 40 fractional places; do not reparse them
 * through the source-input bound or round each line independently. */
export function sumRentabilidadLineIncome(values: readonly string[]): { netDecimalExact: string; netCents: string; income: number | null } {
  const parts = values.map(text => {
    if (!/^-?\d+(?:\.\d+)?$/.test(text)) throw Error('INVALID_NORMALIZED_LINE_NET');
    const [whole, fraction = ''] = text.replace(/^-/, '').split('.');
    return { n: BigInt(whole + fraction) * (text.startsWith('-') ? -BigInt(1) : BigInt(1)), scale: fraction.length };
  });
  const scale = parts.reduce((n, part) => Math.max(n, part.scale), 0);
  const total = parts.reduce((n, part) => n + part.n * BigInt(10) ** BigInt(scale - part.scale), BigInt(0));
  const negative = total < BigInt(0), absolute = negative ? -total : total;
  const digits = absolute.toString().padStart(scale + 1, '0'), fraction = scale ? digits.slice(-scale).replace(/0+$/, '') : '';
  const netDecimalExact = `${negative ? '-' : ''}${scale ? digits.slice(0, -scale) : digits}${fraction ? '.' + fraction : ''}`;
  const denominator = BigInt(10) ** BigInt(scale), numerator = absolute * BigInt(100);
  const netCents = ((numerator / denominator + (numerator % denominator * BigInt(2) >= denominator ? BigInt(1) : BigInt(0))) * (negative ? -BigInt(1) : BigInt(1))).toString();
  const safe = billedIncomeCentsToSafeNumber(netCents);
  return { netDecimalExact, netCents, income: safe === null ? null : safe / 100 };
}
