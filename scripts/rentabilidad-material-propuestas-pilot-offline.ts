import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { parseMaterialLines } from '../lib/rentabilidad/instalaciones-material-core';
import { buildInstallationMaterialProposals } from '../lib/rentabilidad/instalaciones-material-propuestas';
import type { InstallationMaterialIspInvoice } from '../lib/rentabilidad/instalaciones-material-isp';

// Explicit local files only. No .env/DB/client/transport/ISP/user/session imports.
// Writes ONLY the requested private result/CSV; never source or application data.
const [corpusPath, ispPrefix, outputPath] = process.argv.slice(2);
if (!corpusPath || !ispPrefix || !outputPath) throw new Error('Uso: tsx scripts/test-instalaciones-material-propuestas-real.ts <source-ro.json> <isp-receipt-prefix> <private-output.json>');
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
assert.equal(corpus.readOnly, true);
assert.equal(corpus.sourceWrites, 0);
const sales = corpus.pilot.pilot15.map((r: any) => r.sale);
assert.equal(sales.length, 15);
const receiptFiles = Array.from({ length: sales.length }, (_, i) => `${ispPrefix}${i + 1}.json`);
const invoices: InstallationMaterialIspInvoice[] = receiptFiles.map(file => {
  const receipt = JSON.parse(readFileSync(file, 'utf8')), material = receipt.material;
  assert.equal(receipt.identityVerified, true); assert.equal(receipt.ok, true);
  const s = sales.find((s: any) => s.number === material.header.number);
  assert.ok(s); assert.equal(s.date, material.header.date);
  const [whole, fraction = ''] = material.header.baseText.split('.');
  assert.equal(BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0')), BigInt(s.baseCents));
  return { ...s, status: 'READ', detailState: material.detailState, lines: material.lines, costStatus: 'PENDING', costCents: null, errorCode: null };
});
const purchases = corpus.source.purchases.map((p: any) => {
  const { rawLines, ...fields } = p;
  return { ...fields, lines: parseMaterialLines(rawLines, p.baseCents), proposalReservations: corpus.source.decisions.flatMap((d: any) =>
    d.allocations.filter((a: any) => a.purchaseId === p.id).map((a: any) => ({ saleId: d.saleId, purchaseLineKey: a.purchaseLineKey, amountCents: a.amountCents, quantity: a.quantity }))) };
});
const input = { sales, invoices, purchases }, before = JSON.stringify(input);
const result = buildInstallationMaterialProposals(input);
assert.equal(JSON.stringify(input), before);
assert.deepEqual(result, buildInstallationMaterialProposals({ ...input, purchases: [...purchases].reverse() }));
const enrichedRows = result.rows.map(row => ({ ...row, candidates: row.candidates.map(c => {
  const purchase = purchases.find((p: any) => p.id === c.purchaseId)!;
  return { ...c, purchaseNumber: purchase.number, provider: purchase.provider, purchaseDate: purchase.date,
    purchaseState: purchase.state, purchaseQuality: purchase.quality };
}) }));
const all = result.rows.flatMap(row => row.candidates);
const output = { ...result, rows: enrichedRows, source: { path: resolve(corpusPath), sha256: digest(corpusPath), at: corpus.at,
  sourceHash: corpus.source.sourceHash, purchases: purchases.length, sales: corpus.source.sales.length,
  receipts: receiptFiles.map(path => ({ path: resolve(path), sha256: digest(path) })), ispLineCount: invoices.reduce((n, i) => n + i.lines.length, 0),
  priceCostPresent: invoices.flatMap(i => i.lines).filter(l => l.priceCostText !== null).length },
  execution: { offline: true, sourceWrites: 0, databaseReads: 0, ispReads: 0, networkReads: 0, usersCreated: 0, sessionsCreated: 0,
    confirmedCostChanged: false, financialSummaryChanged: false, companyMargin: null },
  summary: { incomeCents: sales.reduce((n: number, s: any) => n + s.baseCents, 0), candidatePairs: all.length,
    selectablePairs: all.filter(c => c.selectable).length, scenarioPairs: all.filter(c => c.includedInScenario).length,
    sharedStockPairs: all.filter(c => c.missingEvidence.includes('INVENTARIO_COMPARTIDO_ENTRE_LINEAS_O_INSTALACIONES')).length,
    alternativePairs: all.filter(c => c.missingEvidence.includes('ALTERNATIVAS_COMPRA_PARA_LINEA')).length,
    blockedPairs: all.filter(c => c.blockedReasons.length).length,
    rowsWithProposedCost: result.rows.filter(r => r.proposedCostCents !== null).length,
    proposedKnownSubtotalCents: result.rows.some(r => r.proposedCostCents !== null) ? result.rows.reduce((n, r) => n + (r.proposedCostCents ?? 0), 0) : null,
    completeMaterialScenarioRows: result.rows.filter(r => r.proposedMarginAfterMaterialCents !== null).length,
    fullMaterialCostCents: null, marginAfterMaterialCents: null, companyMargin: null },
  notes: ['Propuestas sin confirmar, no costes reales ni margen final de empresa.',
    'Corpus completo de compras nativas a fecha de captura; competición documental de ventas incompleta (sólo 15 con ISP).',
    'Cobertura técnica media de fracciones de cantidades por línea material, igual peso, no valor fiscal.',
    'Coste propuesto sólo desde compra reconciliada; precio/importe_remesar de ISP excluidos.',
    'No se designa ganador cuando hay alternativas o inventario compartido. Selección manual y validación nativa obligatorias.'] };
writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', { mode: 0o600 });
const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const columns = ['saleId', 'number', 'revenueCents', 'proposedCostCents', 'coveragePct', 'proposedMarginAfterMaterialCents', 'materialLineCount', 'unknownLineCount', 'status'];
const csv = [columns, ...result.rows.map(row => columns.map(k => (row as any)[k]))].map(row => row.map(cell).join(',')).join('\n') + '\n';
writeFileSync(outputPath.replace(/\.json$/, '.csv'), csv, { mode: 0o600 });
const candidateColumns = ['number', 'saleId', 'saleLineIndex', 'saleDescription', 'purchaseId', 'purchaseNumber', 'provider', 'purchaseDate',
  'purchaseDescription', 'purchaseReference', 'purchaseQuantity', 'purchaseLineCents', 'confidence', 'score', 'daysBeforeSale', 'quantity',
  'amountCents', 'partial', 'selectable', 'includedInScenario', 'evidence', 'missingEvidence', 'blockedReasons'];
const candidateRows = enrichedRows.flatMap(row => row.candidates.map(c => ({ ...c, number: row.number })));
writeFileSync(outputPath.replace(/\.json$/, '-candidates.csv'), [candidateColumns, ...candidateRows.map(c => candidateColumns.map(k => {
  const v = (c as any)[k]; return Array.isArray(v) ? v.join(' | ') : v;
}))].map(row => row.map(cell).join(',')).join('\n') + '\n', { mode: 0o600 });
console.log(JSON.stringify({ outputPath, source: { purchases: purchases.length, invoices: invoices.length, lines: output.source.ispLineCount }, summary: output.summary,
  rows: result.rows.map(r => ({ number: r.number, candidates: r.candidates.length, selectable: r.candidates.filter(c => c.selectable).length,
    proposedCostCents: r.proposedCostCents, coveragePct: r.coveragePct, proposedMarginAfterMaterialCents: r.proposedMarginAfterMaterialCents })) }, null, 2));
