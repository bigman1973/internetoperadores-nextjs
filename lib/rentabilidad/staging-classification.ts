import { CACATUA_POLICY, resolveCacatuaClassification } from './classification-cacatua';
import { IP_AIRE_CLASSIFICATION_POLICY, resolveIpAireClassification } from './classification-ip-aire';
import { POLICY_5022, resolveClassification5022 } from './classification-5022';
import { POLICY_DATOS101, resolveDatos101Classification } from './classification-datos101';
import { CLASSIFICATION_BAJAS_POLICY, resolveBajasClassification } from './classification-bajas';
import { POLICY_FAMILIA, resolveFamiliaClassification } from './classification-familia';
import { CLASSIFICATION_ANUALES_POLICY, buildAnnualYearView } from './classification-anuales';
import { projectClassifier, type ClassificationPolicyEntry } from './classification-projection';
import type { RedComponentesConfig } from './red-componentes';
import { sourceHash } from './types';

export const STAGING_CLASSIFICATION_VERSION = 'PR25_STAGING_CLASSIFICATION_20261216_V1' as const;
type Row = Record<string, any>;
/** Exact-code rules for the reviewed month only; no guessed historical validity. */
export function stagingClassificationPolicies(report: Row): ClassificationPolicyEntry[] {
  const month = report.period;
  if (month !== '2026-11') return [];
  const contracts = new Map<string, Row>((report.clients ?? []).flatMap((c: Row) => c.contracts ?? []).map((k: Row) => [String(k.contractCode), k]));
  const entries = new Map<string, ClassificationPolicyEntry>();
  const put = (entry: ClassificationPolicyEntry) => {
    if (entries.has(entry.contractCode)) throw Error('STAGING_CLASSIFICATION_POLICY_OVERLAP');
    entries.set(entry.contractCode, entry);
  };
  for (const contractCode of [...CACATUA_POLICY.moveToAire, ...CACATUA_POLICY.remainXfera, ...CACATUA_POLICY.remainPending]) {
    const rule = resolveCacatuaClassification({ contractCode, month });
    if (rule.targetProduct === 'Aire Networks') put({ contractCode, targetProduct: rule.targetProduct, excludeComponents: rule.excludedComponents, reason: rule.reason, version: CACATUA_POLICY.version });
    else put({ contractCode, reason: rule.reason, version: CACATUA_POLICY.version });
  }
  for (const contractCode of IP_AIRE_CLASSIFICATION_POLICY.contractCodes) {
    const rule = resolveIpAireClassification({ contractCode, month });
    if (rule.applies) put({ contractCode, targetProduct: rule.targetProduct, excludeComponents: rule.excludedComponents, reason: rule.reason, version: rule.scope.policyId });
  }
  for (const contractCode of POLICY_5022.contractCodes) {
    const rule = resolveClassification5022({ contractCode, month });
    if (rule.status === 'APPLY') put({ contractCode, targetProduct: rule.targetProduct, excludeComponents: rule.excludedComponents, reason: rule.reason, version: rule.ruleId });
  }
  for (const contractCode of POLICY_DATOS101.contractCodes) {
    const rule = resolveDatos101Classification({ contractCode, month });
    if (rule.scope === 'STAGING_MONTHLY') put({ contractCode, excludeComponents: rule.excludedComponents, reason: rule.reason, version: rule.policyVersion });
  }
  for (const contractCode of CLASSIFICATION_BAJAS_POLICY.contractCodes) {
    const row = contracts.get(contractCode);
    const rule = resolveBajasClassification({ contractCode, month, nativeState: row ?? null, billedIncome: row?.rawIncome ?? row?.income ?? null });
    if (rule.excluded) put({ contractCode, excludeFromMonth: '2026-11', reason: rule.reason, version: CLASSIFICATION_BAJAS_POLICY.version });
    else if (row) throw Error('STAGING_CLASSIFICATION_BAJA_BILLED_CONFLICT');
  }
  for (const { contractCode } of POLICY_FAMILIA.contracts) {
    const rule = resolveFamiliaClassification({ contractCode, month });
    if (rule.scope !== 'NONE') put({ contractCode, accountLabel: rule.labels[0], reason: rule.reason, version: POLICY_FAMILIA.version });
  }
  return [...entries.values()];
}
/** Native monthly base only. Does not mutate sources, assignments, ISP or dates. */
export function projectStagingClassifications<T extends Row>(report: T, config: RedComponentesConfig): T {
  const rules = stagingClassificationPolicies(report);
  if (!rules.length) return report;
  const native = { ...report, controls: { ...report.controls, stagingClassification: {
    version: STAGING_CLASSIFICATION_VERSION, policyHash: sourceHash({ version: STAGING_CLASSIFICATION_VERSION, month: report.period, rules, annualVersion: CLASSIFICATION_ANUALES_POLICY.version }),
    scope: 'REVIEWED_NOVEMBER_2026_ONLY', sourceAssignmentsChanged: false, nativeDocumentsChanged: false,
    xferaJointDeclaration: CACATUA_POLICY.retainedXferaMonthlyDeclaration,
  }, classificationAnnual: buildAnnualYearView({ year: 2026 }) } };
  return projectClassifier(native, rules, config, { enabled: true, environment: 'STAGING', basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION' });
}
