import { targetSchema } from './reconciliation-types';
import type { ReconciliationContract, ReconciliationLine, ReconciliationRecipient, ReconciliationResponse, ReconciliationShare, ReconciliationSharedTarget, ReconciliationTarget } from './reconciliation-types';
import { exactCents, RentabilidadError } from './types';

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const reconciliationLogicalKey = (r: ReconciliationRecipient) => r.groupKey === undefined ? `client:${r.clientCodes[0]}` : `group:${r.groupKey}`;
/** Explicit memberships are not aliases or inferred client merges. */
export function canonicalReconciliationTarget(target: ReconciliationTarget): ReconciliationTarget {
  const parsed = targetSchema.parse(target) as ReconciliationTarget;
  if (parsed.kind !== 'shared') return parsed;
  return { kind: 'shared', recipients: parsed.recipients.map(r => ({ ...r, clientCodes: [...r.clientCodes].sort(compare), provenanceContractCodes: [...r.provenanceContractCodes].sort(compare) })).sort((a,b)=>compare(reconciliationLogicalKey(a),reconciliationLogicalKey(b))) };
}
/** Every principal/provenance contract and every declared member needs current candidate evidence. */
export function assertReconciliationSharedTarget(target: ReconciliationSharedTarget, contracts: ReconciliationContract[], month: string): void {
  const parsed = canonicalReconciliationTarget(target) as ReconciliationSharedTarget;
  for (const r of parsed.recipients) {
    const evidence = [...new Set([r.contractCode, ...r.provenanceContractCodes])].map(code => {
      const candidates = contracts.filter(c => c.contractCode === code && c.activeMonths.includes(month));
      if (candidates.length !== 1 || !r.clientCodes.includes(candidates[0].clientCode)) throw new RentabilidadError('RECONCILIATION_TARGET_NOT_VALID',409);
      return candidates[0];
    });
    if (r.clientCodes.some(code => !contracts.some(c=>c.clientCode===code&&c.activeMonths.includes(month)))) throw new RentabilidadError('RECONCILIATION_GROUP_MEMBER_NOT_VALID',409);
  }
}
export function reconciliationSharedTargetValid(target: ReconciliationSharedTarget, contracts: ReconciliationContract[], month: string): boolean {
  try { assertReconciliationSharedTarget(target,contracts,month); return true; } catch { return false; }
}
/** Source budget is checked BEFORE calling this helper; it never expands source-line identities. */
export function splitReconciliationTarget(target: ReconciliationSharedTarget, amountCents: string): ReconciliationShare[] {
  const parsed = canonicalReconciliationTarget(target) as ReconciliationSharedTarget;
  const amount = BigInt(exactCents(amountCents,true)), divisor = BigInt(parsed.recipients.length);
  const quotient = amount / divisor, remainder = amount % divisor;
  const step = remainder < BigInt(0) ? -BigInt(1) : BigInt(1), count = Number(remainder < BigInt(0) ? -remainder : remainder);
  const shares = parsed.recipients.map((r,index) => ({...r,logicalKey:reconciliationLogicalKey(r),amountCents:(quotient+(index<count?step:BigInt(0))).toString(),residualCents:(index<count?step:BigInt(0)).toString()}));
  if (shares.reduce((s,r)=>s+BigInt(r.amountCents),BigInt(0))!==amount) throw new RentabilidadError('RECONCILIATION_SUM_CONSERVATION');
  return shares;
}
export function reconciliationLineContractCents(line: ReconciliationLine, contractCode: string): string | null {
  if (line.nonAdditive || line.amountCents === null || line.allocationStatus !== 'CLIENT_ASSIGNED') return null;
  const target = line.assignment?.target;
  if (target?.kind === 'contract') return target.contractCode === contractCode ? line.amountCents : null;
  if (target?.kind !== 'shared') return null;
  const shares = splitReconciliationTarget(target,line.amountCents).filter(s=>s.contractCode===contractCode);
  return shares.length ? shares.reduce((s,r)=>s+BigInt(r.amountCents),BigInt(0)).toString() : null;
}
/** Non-additive group view: never append these rows to financial client totals. */
export function reconciliationLogicalDestinations(lines: ReconciliationLine[]): NonNullable<ReconciliationResponse['logicalDestinations']> {
  const result = new Map<string, NonNullable<ReconciliationResponse['logicalDestinations']>[number]>();
  for (const line of lines) {
    if (line.nonAdditive || line.allocationStatus !== 'CLIENT_ASSIGNED' || line.amountCents === null || line.assignment?.target.kind !== 'shared') continue;
    for (const share of splitReconciliationTarget(line.assignment.target,line.amountCents)) {
      // Date and principal remain explicit when a group's destination is edited over time.
      const key = JSON.stringify([line.month,share.logicalKey,share.contractCode,share.clientCodes,share.provenanceContractCodes,share.groupName??null]);
      const row = result.get(key);
      if (row) { row.amountCents=(BigInt(row.amountCents)+BigInt(share.amountCents)).toString(); row.lineKeys.push(line.key); }
      else result.set(key,{...share,lineKeys:[line.key],nonAdditive:true});
    }
  }
  return [...result.values()];
}
