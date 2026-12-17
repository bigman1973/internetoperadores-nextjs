type Row = Record<string, any>;
function fail(code: string): never { throw Error(`PRODUCTION_CARRIER_POLICY_${code}`); }
const own = (row: Row, key: string): boolean => Object.prototype.hasOwnProperty.call(row, key);
export const CARRIER_CACATUA_MOVED_CODES = Object.freeze([
  '389', '414', '768', '818', '847', '856', '960', '992', '1052',
  '1502', '1598', '2069', '2196', '2282', '2294', '2295', '2363',
  '2581', '2615', '2646', '2712', '2755', '2799', '2825', '2826',
  '2906', '3006', '3027', '3071', '3199', '3219', '3291', '3423',
  '3433', '3451', '3563',
]);

function exactCode(row: Row): string {
  const aliases = [row.contractCode, row.codigoContratoIsp].filter(v => v !== undefined && v !== null);
  if (!aliases.length || aliases.some(v => typeof v !== 'string' || !/^\d+$/.test(v)) || new Set(aliases).size !== 1)
    fail('INVALID_CONTRACT_CODE');
  return aliases[0];
}
function compareCode(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/** Exact decimal weight, including scientific notation; no pre-rounding to cents. */
function decimal(value: number): { units: bigint; scale: number } {
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  let units = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  if (scale < 0) { units *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { units, scale };
}

/** For genuinely joint pools only. Fixed family declarations below are NOT proportional.
 * Weights are current rawContractedIncome (or contractedIncome if raw is absent),
 * never billed/forecast income. Nonpositive/unknown/pending weights are ineligible.
 * Signed credits use the same exact largest-remainder split and preserve their sign.
 */
export function allocateByCurrentIncome(amountCents: number, rows: readonly Row[]): Array<{ contractCode: string; amountCents: number }> {
  if (!Number.isSafeInteger(amountCents)) fail('INVALID_CENTS');
  const seen = new Set<string>();
  const eligible = rows.flatMap(row => {
    const code = exactCode(row);
    if (seen.has(code)) fail('DUPLICATE_CONTRACT');
    seen.add(code);
    const value = own(row, 'rawContractedIncome') ? row.rawContractedIncome : row.contractedIncome;
    if (value !== null && value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) fail('INVALID_CURRENT_INCOME');
    if (row.active !== true || row.contractedIncomePending === true || value === null || value === undefined || value <= 0) return [];
    return [{ code, ...decimal(value) }];
  }).sort((a, b) => compareCode(a.code, b.code));
  if (!eligible.length) fail('NO_POSITIVE_CURRENT_INCOME');
  const scale = Math.max(...eligible.map(row => row.scale));
  const weights = eligible.map(row => row.units * BigInt(10) ** BigInt(scale - row.scale));
  const denominator = weights.reduce((a, b) => a + b, BigInt(0));
  const absolute = BigInt(amountCents < 0 ? -amountCents : amountCents);
  const parts = eligible.map((row, i) => ({ code: row.code, cents: absolute * weights[i] / denominator, remainder: absolute * weights[i] % denominator }));
  let left = absolute - parts.reduce((sum, row) => sum + row.cents, BigInt(0));
  const ranked = [...parts].sort((a, b) => a.remainder === b.remainder ? compareCode(a.code, b.code) : a.remainder > b.remainder ? -1 : 1);
  for (const part of ranked) { if (left === BigInt(0)) break; part.cents += BigInt(1); left -= BigInt(1); }
  return parts.map(row => ({ contractCode: row.code, amountCents: Number(row.cents) * (amountCents < 0 ? -1 : 1) || 0 }));
}
