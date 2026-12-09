import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { projectReconciliationReport, projectReconciliationFastSummary } from '../lib/rentabilidad/reconciliation-report';

// Optional, local READ ONLY corpus. Never dotenv/Prisma/HTTP; never save or commit financial datasets.
const path = process.argv.find(v => v.startsWith('--corpus='))?.slice('--corpus='.length)
  ?? '/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-staging-public-report-before.json';
test('PR25 empty ledger leaves entire actual published staging report and all protected transports byte-identical', { skip: !fs.existsSync(path) }, () => {
  const report = JSON.parse(fs.readFileSync(path, 'utf8')), before = JSON.stringify(report);
  assert.equal(report.snapshot.version, 20); assert.equal(report.mode, 'real'); assert.equal(report.period, '2026-11');
  const projected = projectReconciliationReport(report, []);
  assert.equal(projected, report); assert.equal(JSON.stringify(projected), before);
  assert.equal(projected.summary, report.summary); assert.equal(projected.businessBlocks, report.businessBlocks);
  const carrier: any = { period: report.period, selected: report.businessBlocks.selected, ytd: report.businessBlocks.ytd, projectionHash: 'a'.repeat(64) };
  assert.equal(projectReconciliationFastSummary(carrier, report, projected), carrier);
});

test('offline current published corpus: synthetic Cloud→Red4744 assignment conserves native income/staff/Draxton/Dominios and total', { skip: !fs.existsSync(path) }, () => {
  const report = JSON.parse(fs.readFileSync(path, 'utf8')), before = JSON.stringify(report), month = report.period;
  const fragment = report.serviceDevengo?.products?.find((p: any) => p.product === 'Cloud 101')?.knownLegacyCostFragments?.find((s: any) => s.status === 'REAL');
  const target = report.clients.flatMap((c: any) => c.contracts).find((k: any) => k.contractCode === '4744');
  assert.ok(fragment); assert.ok(target); const hash = 'a'.repeat(64), total = String(Math.round(fragment.amount * 100));
  const proposed = BigInt('71207'); assert.ok(proposed < BigInt(total));
  const piece = (index: number, amountCents: string, assigned: boolean): any => ({ key: `factura:${fragment.sourceId}:linea:${index}`, provider: 'CLOUD_101', amountCents, invoiceDate: `${month}-01`, month,
    invoice: { table: 'facturas_recibidas', id: fragment.sourceId, number: 'SYNTHETIC_OFFLINE_ONLY', detailOrigin: 'native', index }, description: 'Synthetic offline projection, never persisted', reference: null, domain: null, state: 'REAL', nativeState: 'CONTABILIZADA', reasons: [], sourceHash: hash, sourceVersion: 'SYNTHETIC_OFFLINE_ONLY', assignable: true, signature: null,
    assignment: assigned ? { lineKey: `factura:${fragment.sourceId}:linea:${index}`, sourceHash: hash, sourceVersion: 'SYNTHETIC_OFFLINE_ONLY', amountCents, target: { kind: 'contract', contractCode: '4744' }, origin: 'manual', version: 1, hash } : null });
  const response: any = { provider: 'CLOUD_101', lines: [piece(0, proposed.toString(), true), piece(1, (BigInt(total) - proposed).toString(), false)], history: [], contracts: [{ contractCode: '4744', product: 'Red propia', activeMonths: [month] }] };
  const next = projectReconciliationReport(report, [response]);
  assert.equal(JSON.stringify(report), before); assert.equal(next.summary.month.cost, report.summary.month.cost); assert.equal(next.summary.ytd.cost, report.summary.ytd.cost);
  assert.equal(next.summary.month.income, report.summary.month.income); assert.equal(next.summary.ytd.income, report.summary.ytd.income);
  assert.deepEqual(next.imputaciones, report.imputaciones); assert.deepEqual(next.summary.draxtonGroup, report.summary.draxtonGroup);
  assert.deepEqual(next.products.find((p: any) => p.product === 'Dominios'), report.products.find((p: any) => p.product === 'Dominios'));
  assert.deepEqual(next.businessBlocks.selected.blocks.find((b: any) => b.id === 'DRAXTON_RECURRENTE'), report.businessBlocks.selected.blocks.find((b: any) => b.id === 'DRAXTON_RECURRENTE'));
  const nextTarget = next.clients.flatMap((c: any) => c.contracts).find((k: any) => k.contractCode === '4744');
  assert.equal(nextTarget.product, target.product); assert.equal(nextTarget.income, target.income); assert.equal(nextTarget.personalCost, target.personalCost); assert.equal(nextTarget.cost, Number(proposed) / 100);
  assert.equal(nextTarget.estimatedCost, target.estimatedCost);
  assert.equal(next.products.find((p: any) => p.product === 'Cloud 101').cost, 0); assert.equal(next.controls.structure.monthly[month].amountCents, (BigInt(total) - proposed).toString()); assert.equal(next.businessBlocks.selected.blocks.find((b: any) => b.id === 'IO_TELECOM').cost, Math.round((report.businessBlocks.selected.blocks.find((b: any) => b.id === 'IO_TELECOM').cost - Number(BigInt(total) - proposed) / 100) * 100) / 100);
  const redBefore = report.products.find((p: any) => p.product === 'Red propia'), redAfter = next.products.find((p: any) => p.product === 'Red propia');
  assert.equal(redAfter.cost, Number(BigInt(Math.round(redBefore.rawCost * 100)) + proposed) / 100);
  assert.equal(nextTarget.costSources.filter((s: any) => s.reconciliation && s.status === 'REAL').length, 1);
  assert.equal(nextTarget.costSources.find((s: any) => s.reconciliation && s.status === 'REAL').amount, 712.07);
  assert.deepEqual(next.businessBlocks.selected.total.personal, report.businessBlocks.selected.total.personal);
  assert.equal(projectReconciliationReport(next, [response]), next);
  assert.deepEqual(projectReconciliationReport(JSON.parse(JSON.stringify(next)), []), report);
});
