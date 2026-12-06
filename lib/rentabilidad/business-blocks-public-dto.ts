import type { BusinessBlocks, BusinessMetric, BusinessPeriod, BusinessInstallationSubgroup } from './bloques';

/** The analytical engine needs native document identities to partition once. They
 * are deliberately NOT part of the GET/SSR transport, even inside subgroups. */
const notes = (rows: readonly string[]) => rows.filter((row): row is string => typeof row === 'string').slice();
function subgroup(row: BusinessInstallationSubgroup) {
  return {
    id: row.id, label: row.label, income: row.income, cost: row.cost,
    knownCost: row.knownCost, estimatedCost: row.estimatedCost,
    margin: row.margin, marginPct: row.marginPct, personal: row.personal,
    afterPersonal: row.afterPersonal, weightPct: row.weightPct, weightInBlockPct: row.weightInBlockPct,
    marginIncome: row.marginIncome, excludedMarginIncome: row.excludedMarginIncome,
    status: row.status, costStatus: row.costStatus, costLabel: row.costLabel, notes: notes(row.notes),
  };
}
function metric(row: BusinessMetric) {
  return {
    id: row.id, label: row.label, income: row.income, cost: row.cost,
    knownCost: row.knownCost, estimatedCost: row.estimatedCost,
    margin: row.margin, marginIncome: row.marginIncome, excludedMarginIncome: row.excludedMarginIncome,
    excludedMarginBlocks: row.excludedMarginBlocks?.map(block => ({ id: block.id, label: block.label, income: block.income })),
    marginPct: row.marginPct, personal: row.personal, personalEstimated: row.personalEstimated,
    afterPersonal: row.afterPersonal, afterPersonalMarginPct: row.afterPersonalMarginPct,
    weightPct: row.weightPct, status: row.status, notes: notes(row.notes),
    analyticalIncome: row.analyticalIncome, observedIncome: row.observedIncome,
    costStatus: row.costStatus, costLabel: row.costLabel,
    installationSubgroups: row.installationSubgroups?.map(subgroup),
    draxtonTelecomSubgroups: row.draxtonTelecomSubgroups?.map(group => ({
      id: group.id, label: group.label, income: group.income,
      recurring: group.recurring, contractCode: group.contractCode,
    })),
    provisional: row.provisional, incomeCoverageComplete: row.incomeCoverageComplete,
    costCoverageComplete: row.costCoverageComplete,
  };
}
function period(row: BusinessPeriod) {
  const r = row.reconciliation;
  return {
    month: row.month, periodState: row.periodState ? { state: row.periodState.state, asOf: row.periodState.asOf, reasonCode: row.periodState.reasonCode, reason: row.periodState.reason, evidence: row.periodState.evidence } : undefined, closedThrough: row.closedThrough, excludedOpenMonths: row.excludedOpenMonths?.slice(), blocks: row.blocks.map(metric), unclassified: metric(row.unclassified),
    total: metric(row.total), bridge: row.bridge ? metric(row.bridge) : undefined,
    reconciliation: {
      baseIncome: r.baseIncome, analyticalPartitionIncome: r.analyticalPartitionIncome,
      knownBaseIncome: r.knownBaseIncome, incomeIncompleteCount: r.incomeIncompleteCount,
      analyticalDifference: r.analyticalDifference, observedLedgerIncome: r.observedLedgerIncome,
      excludedLedgerIncome: r.excludedLedgerIncome, productionIoIncludingIT: r.productionIoIncludingIT,
      seriesReplacementIncome: r.seriesReplacementIncome, matchedLedgerIncome: r.matchedLedgerIncome,
      unresolvedLedgerIncome: r.unresolvedLedgerIncome, overlapReserveIncome: r.overlapReserveIncome,
      provisionalBaseIncome: r.provisionalBaseIncome, provisionalPartitionIncome: r.provisionalPartitionIncome,
      unresolvedSubsetIncome: r.unresolvedSubsetIncome, unresolvedSubsetCost: r.unresolvedSubsetCost,
      unrepresentedOneOffIncome: r.unrepresentedOneOffIncome, displayedBlocksIncome: r.displayedBlocksIncome,
      totalBasis: r.totalBasis, ledgerBasisIncome: r.ledgerBasisIncome,
      analyticalReferenceIncome: r.analyticalReferenceIncome, ledgerToAnalyticalDifference: r.ledgerToAnalyticalDifference,
      bridgeIncome: r.bridgeIncome, additiveIncomeDifference: r.additiveIncomeDifference,
      additionalLedgerIncome: r.additionalLedgerIncome, unresolvedDocumentCount: r.unresolvedDocumentCount,
      analyticalCoverage: r.analyticalCoverage ? {
        lineCount: r.analyticalCoverage.lineCount, identifiedLineCount: r.analyticalCoverage.identifiedLineCount,
        seriesLineCount: r.analyticalCoverage.seriesLineCount, verified: r.analyticalCoverage.verified,
      } : undefined,
      invoicePolicy: r.invoicePolicy ? {
        policy: r.invoicePolicy.policy, policyHash: r.invoicePolicy.policyHash,
        sourceHeaderCount: r.invoicePolicy.sourceHeaderCount, includedHeaderCount: r.invoicePolicy.includedHeaderCount,
        excludedHeaderCount: r.invoicePolicy.excludedHeaderCount, excludedIncome: r.invoicePolicy.excludedIncome,
        reason: r.invoicePolicy.reason,
      } : undefined,
      it5125Repartition: r.it5125Repartition ? {
        excludedExternalIncome: r.it5125Repartition.excludedExternalIncome,
        ioResidualIncrease: r.it5125Repartition.ioResidualIncrease,
        draxtonLedgerAddedIncome: r.it5125Repartition.draxtonLedgerAddedIncome,
        totalIncomeChange: r.it5125Repartition.totalIncomeChange,
      } : undefined,
      fiscalReconciled: r.fiscalReconciled, overlap: r.overlap,
    },
  };
}
/** Explicit nested allowlist: do not replace this with object spreads or a raw
 * engine export. In particular there are no document IDs, customers, proposals,
 * material pilot, override evidence, person rows or individual employee costs. */
export function toBusinessBlocksPublicDTO(value: BusinessBlocks) {
  const source = value.source;
  return {
    engine: value.engine, period: value.period, generatedAt: value.generatedAt,
    months: value.months.map(period), ytd: period(value.ytd), selected: period(value.selected), notes: notes(value.notes),
    source: {
      environment: source.environment, database: source.database, readOnly: source.readOnly,
      bookCount: source.bookCount, bookDateMax: source.bookDateMax,
      relationshipCount: source.relationshipCount, invalidRelationshipCount: source.invalidRelationshipCount,
      sourceHash: source.sourceHash,
      snapshots: source.snapshots?.map(snapshot => ({ month: snapshot.month, id: snapshot.id, version: snapshot.version })),
      policy: source.policy, classificationHash: source.classificationHash,
      fiscalReconciled: source.fiscalReconciled, overlap299: source.overlap299,
      pr18: source.pr18 ? {
        policy: source.pr18.policy, policyHash: source.pr18.policyHash,
        excludedHeaderCount: source.pr18.excludedHeaderCount, excludedIncome: source.pr18.excludedIncome,
      } : undefined,
      individualEmployeeCostsIncluded: source.individualEmployeeCostsIncluded,
    },
  };
}
export type BusinessBlocksPublicDTO = ReturnType<typeof toBusinessBlocksPublicDTO>;
