import { createHash } from 'node:crypto';

export interface ContractCoverageReference {
  month: string;
  clientCode: string;
  contractCode: string;
  /** Opaque, source-stable key. Never a name, telephone, description or amount. */
  key: string;
}
export interface ContractCoverageObservation {
  clientCode: string;
  contractCode: string | null;
  classification: 'SEGURO' | 'PROBABLE' | 'DUDOSO';
  referenceKeys: readonly string[];
}
export interface ContractIncomeCoverage {
  contractCode: string;
  complete: boolean;
  expectedReferenceKeys: readonly string[];
  coveredReferenceKeys: readonly string[];
}
const code = (value: string) => value.trim().replace(/^0+(?=\d)/, '');
const validCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,120}$/.test(value);
const validKey = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** Seal a reference locator, not its private prose or financial amount. The caller
 * must attest that the reference manifest covers every attributable line of the month.
 * Price, fuzzy prose and unlinked invoice-header contracts are deliberately absent. */
export function contractCoverageReferenceKey(source: string, month: string, locator: string): string {
  if (!/^[A-Z0-9_]{1,80}$/.test(source) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
    || !/^[A-Za-z0-9:_-]{1,160}$/.test(locator)) throw Error('CONTRACT_COVERAGE_LOCATOR_INVALID');
  return createHash('sha256').update(JSON.stringify([source, month, locator])).digest('hex');
}
/** A safe line is not a complete contract. Compare the entire sealed reference
 * manifest against safe observations for that SAME business customer and contract.
 * Missing quota, usage, credit or bonus keeps the previous whole-contract income.
 * This function neither links a line nor creates/reactivates a contract. */
export function buildContractIncomeCoverage(month: string, references: readonly ContractCoverageReference[], observations: readonly ContractCoverageObservation[]): ContractIncomeCoverage[] {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !Array.isArray(references) || !Array.isArray(observations)) throw Error('CONTRACT_COVERAGE_INPUT_INVALID');
  const byKey = new Map<string, { client: string; contract: string }>();
  const contracts = new Map<string, { client: string; expected: Set<string>; covered: Set<string> }>();
  for (const reference of references) {
    if (!reference || reference.month !== month || !validCode(reference.clientCode) || !validCode(reference.contractCode) || !validKey(reference.key)) throw Error('CONTRACT_COVERAGE_REFERENCE_INVALID');
    const client = code(reference.clientCode), contract = code(reference.contractCode), previous = byKey.get(reference.key);
    if (previous && (previous.client !== client || previous.contract !== contract)) throw Error('CONTRACT_COVERAGE_REFERENCE_CONFLICT');
    const target = contracts.get(contract) ?? { client, expected: new Set<string>(), covered: new Set<string>() };
    if (target.client !== client) throw Error('CONTRACT_COVERAGE_CLIENT_CONFLICT');
    target.expected.add(reference.key); contracts.set(contract, target); byKey.set(reference.key, { client, contract });
  }
  for (const observation of observations) {
    if (!observation || !validCode(observation.clientCode) || !['SEGURO', 'PROBABLE', 'DUDOSO'].includes(observation.classification)
      || !Array.isArray(observation.referenceKeys) || observation.referenceKeys.some(key => !validKey(key))) throw Error('CONTRACT_COVERAGE_OBSERVATION_INVALID');
    if (observation.classification !== 'SEGURO' || observation.contractCode === null) continue;
    if (!validCode(observation.contractCode)) throw Error('CONTRACT_COVERAGE_CONTRACT_INVALID');
    const client = code(observation.clientCode), contract = code(observation.contractCode), target = contracts.get(contract);
    for (const key of observation.referenceKeys) {
      const reference = byKey.get(key);
      if (!reference || reference.client !== client || reference.contract !== contract || !target || target.client !== client) throw Error('CONTRACT_COVERAGE_OBSERVATION_CONFLICT');
      target.covered.add(key);
    }
  }
  return [...contracts].sort(([a], [b]) => a.localeCompare(b)).map(([contractCode, value]) => ({
    contractCode,
    complete: value.expected.size > 0 && value.expected.size === value.covered.size,
    expectedReferenceKeys: [...value.expected].sort(),
    coveredReferenceKeys: [...value.covered].sort(),
  }));
}
