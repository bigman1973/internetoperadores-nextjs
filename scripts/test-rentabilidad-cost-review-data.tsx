import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import manifest from '../lib/rentabilidad/cost-review-data';
import { getStagingCostReview, validateCostReview } from '../lib/rentabilidad/cost-review';
import CostReviewPanel, { costReviewCsv } from '../app/admin/rentabilidad/CostReviewPanel';

// Evidence projection only. No financial readers, DB, users or sessions.
const cents = (n: number): bigint => {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(n));
  assert.ok(match, `not exact signed cents: ${n}`);
  return (match[1] ? -1n : 1n) * (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0')));
};
async function main() {
  let networkCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { networkCalls++; throw new Error('NETWORK_FORBIDDEN'); }) as typeof fetch;
  try {
    const before = JSON.stringify(manifest);
    const review = validateCostReview(manifest);
    assert.equal(review.status, 'PROPUESTA_NO_APLICADA');
    assert.equal(review.invoices.length, 102);
    assert.equal(review.invoices.filter(r => r.topic === 'ZOOM').length, 11);
    assert.equal(review.invoices.filter(r => r.topic === 'TELEFONICA').length, 83);
    assert.equal(review.invoices.filter(r => r.topic === 'CLASIFICACION').length, 8);
    assert.equal(new Set(review.invoices.map(r => `${r.topic}|${r.number}|${r.date}`)).size, 102);
    const sum = (rows: typeof review.invoices) => rows.reduce((s, r) => s + cents(r.base!), 0n);
    assert.equal(sum(review.invoices.filter(r => r.topic === 'ZOOM')), 2855458n);
    for (const [month, count, expected] of [['2026-05', 42, 102988n], ['2026-06', 41, 720232n]] as const) {
      const rows = review.invoices.filter(r => r.topic === 'TELEFONICA' && r.date.startsWith(month));
      assert.equal(rows.length, count); assert.equal(sum(rows), expected);
    }
    const ac = review.invoices.filter(r => r.number.startsWith('AC-'));
    assert.equal(ac.length, 2); assert.equal(sum(ac), -331778n);
    assert.equal(ac.find(r => r.number === 'AC-E6TG-100006')!.state, 'ACREDITADO');
    assert.equal(ac.find(r => r.number === 'AC-E6TG-100021')!.state, 'PENDIENTE');
    assert.equal(review.invoices.filter(r => r.number.startsWith('DRAX26/24')).length, 2);
    assert.equal(sum(review.invoices.filter(r => r.number.startsWith('DRAX26/24'))), 619114n);
    assert.ok(review.invoices.filter(r => r.topic === 'ZOOM').every(r => r.state === 'PENDIENTE'));
    const gestors = review.invoices.find(r => r.topic === 'ZOOM' && r.number === '2026/741')!;
    assert.match(gestors.proposedBlock, /2026-09/); assert.doesNotMatch(gestors.proposedBlock, /2026-10/);
    assert.equal(review.months[1].zoomIncome, null);
    assert.equal(review.months[2].zoomCostBefore, null);
    assert.equal(review.months[3].zoomIncome, null);
    const deltas = [-173254n, -1123924n, 13491n, -544458n];
    for (const [index, row] of review.months.entries()) {
      assert.equal(cents(row.ioAfterProposed!) - cents(row.ioAfterBefore!), -deltas[index]);
      assert.equal(cents(row.consolidatedAfterProposed!) - cents(row.consolidatedAfterBefore!), -deltas[index]);
      assert.match(row.note, /SIN CAMBIO ACREDITADO/);
    }
    // Every source is conserved across its old/new month. The four-month view
    // alone cannot be advertised as an annual gain.
    const movements = [[532426n, '05', '03'], [267952n, '06', '04'], [496800n, '06', '02'],
      [359172n, '06', '05'], [530967n, '11', '09'], [13491n, '11', '10']] as const;
    const byMonth = new Map<string, bigint>();
    for (const [amount, from, to] of movements) {
      byMonth.set(from, (byMonth.get(from) ?? 0n) - amount);
      byMonth.set(to, (byMonth.get(to) ?? 0n) + amount);
    }
    assert.equal([...byMonth.values()].reduce((s, n) => s + n, 0n), 0n);
    for (const [index, m] of ['05', '06', '10', '11'].entries()) assert.equal(byMonth.get(m), deltas[index]);
    const stage = { FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
      DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas' };
    assert.deepEqual(await getStagingCostReview(stage), review);
    assert.equal(await getStagingCostReview({ ...stage, VERCEL_ENV: 'production' }), null);
    const html = renderToStaticMarkup(<CostReviewPanel review={review} />);
    assert.match(html, /hipótesis anterior a la aprobación PR18/);
    assert.match(html, /Hipótesis histórica, no resultado PR18/);
    assert.match(html, /no certificaba coste total/);
    assert.match(html, /se descartan los escenarios A y B/);
    const csv = costReviewCsv(review);
    assert.match(csv, /DRAX26\/24 · ISP 52321/);
    assert.match(csv, /DRAX26\/24 · ISP 52325/);
    assert.match(csv, /"-1658.89"/);
    for (const r of review.invoices) assert.ok(csv.includes(r.number));
    assert.equal(JSON.stringify(manifest), before);
    let goldenMonths = 0;
    if (process.env.RENTABILIDAD_COST_REVIEW_BASELINE) {
      const golden = JSON.parse(readFileSync(process.env.RENTABILIDAD_COST_REVIEW_BASELINE, 'utf8'));
      for (const row of review.months) {
        const source = golden.find((r: any) => r.period === row.month);
        assert.ok(source);
        const io = source.selected.blocks.find((r: any) => r.id === 'IO_TELECOM');
        assert.equal(io.afterPersonal, row.ioAfterBefore);
        assert.equal(source.selected.total.afterPersonal, row.consolidatedAfterBefore);
        goldenMonths++;
      }
      assert.equal(goldenMonths, 4);
    }
    assert.equal(networkCalls, 0);
    console.log(JSON.stringify({ suite: 'cost-review-real-manifest', passed: true, invoices: 102,
      signedAmountsReconciled: true, nullCoveragePreserved: true, archivedSnapshotBeforeApproval: true,
      candidatesConservedWithinYear: true, goldenMonths, networkCalls, databaseCalls: 0 }, null, 2));
  } finally { globalThis.fetch = originalFetch; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
