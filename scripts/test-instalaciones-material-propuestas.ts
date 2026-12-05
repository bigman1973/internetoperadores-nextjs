import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildInstallationMaterialProposals as build, installationMaterialProposalAllocation as allocation,
  isSpecificMaterialProposalReference as specific, type MaterialProposalPurchase } from '../lib/rentabilidad/instalaciones-material-propuestas';
import type { InstallationMaterialIspInvoice } from '../lib/rentabilidad/instalaciones-material-isp';

// SYNTHETIC fixtures only; pure matcher, no server runtime imports/DB/network.
const sale = (id = 1) => ({ saleId: `factura:${id}`, number: `INST26/${id}`, date: '2026-11-12', baseCents: 100000, identityConflict: false });
const ispLine = (patch: Partial<InstallationMaterialIspInvoice['lines'][number]> = {}): InstallationMaterialIspInvoice['lines'][number] => ({
  description: 'Switch Ubiquiti USW-16-POE', reference: '0010201', quantityText: '2', unitPriceText: '999999', importeRemesarText: '1210000',
  priceCostText: null, priceCostBasis: 'UNKNOWN', source: 'ISP', ...patch,
});
const invoice = (id = 1, patch: Partial<InstallationMaterialIspInvoice> = {}): InstallationMaterialIspInvoice => ({ ...sale(id), status: 'READ', detailState: 'PRESENT',
  lines: [ispLine()], costStatus: 'PENDING', costCents: null, errorCode: null, ...patch });
const purchase = (patch: Partial<MaterialProposalPurchase> = {}): MaterialProposalPurchase => ({
  id: 'synthetic-purchase', provider: 'Synthetic supplier', number: 'SYN-1', date: '2026-11-10', baseCents: 10000,
  state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
  materialLabel: true, reservedCents: 0, blockedReasons: [], proposalReservations: [],
  lines: { status: 'KNOWN', reconciled: true, baseCents: 10000, detailCents: 10000, issues: [], lines: [{ key: '0:synthetic-line', index: 0,
    description: 'Ubiquiti USW-16-POE UniFi Switch', reference: 'USW-16-POE', specificReference: true, quantity: '4',
    unitPriceCents: 2500, amountCents: 10000, kind: 'MATERIAL', issues: [] }] }, ...patch,
});
const run = (p = purchase(), i = invoice()) => build({ sales: [sale()], invoices: [i], purchases: [p] });
const first = (r = run()) => r.rows[0].candidates[0];
const linePatch = (patch: Partial<MaterialProposalPurchase['lines']['lines'][number]>) => { const p = purchase(); return purchase({ lines: { ...p.lines, lines: [{ ...p.lines.lines[0], ...patch }] } }); };

test('generic ISP refs never establish product identity, including 0010201 and 001020001', () => {
  for (const ref of ['0010201', '001020001', 'SWITCH-01', 'MATERIAL', 'ROUTER', 'REF-1', '11111']) assert.equal(specific(ref), false, ref);
  assert.equal(specific('USW-16-POE'), true);
  const i = invoice(1, { lines: [ispLine({ description: 'Cable genérico', reference: '0010201' })] });
  const p = linePatch({ description: 'Cable genérico', reference: '0010201' });
  assert.equal(first(run(p, i)), undefined);
});

test('specific model + quantity + earlier date yields proposal only, costs exclusively from purchase', () => {
  const r = run(), c = first(r), row = r.rows[0];
  assert.ok(c.evidence.includes('MODELO_ESPECIFICO_COINCIDENTE'));
  assert.equal(c.quantity, '2'); assert.equal(c.amountCents, 5000); assert.equal(c.selectable, true);
  assert.equal(row.proposedCostCents, 5000); assert.equal(row.coveragePct, 100); assert.equal(row.proposedMarginAfterMaterialCents, 95000);
  assert.equal(r.confirmed, false); assert.equal(r.globalCompetitionComplete, false); assert.equal(r.catalogueComplete, false);
  assert.equal((row as any).knownCostCents, undefined); assert.equal((row as any).materialComplete, undefined);
  const changed = invoice(1, { lines: [ispLine({ unitPriceText: '0', importeRemesarText: '0' })] });
  assert.deepEqual(run(purchase(), changed), r);
  assert.equal(allocation(c).saleLineKey, null); assert.equal(allocation(c).amountCents, 5000);
});

test('partial quantities produce exact partial purchase cost; complete margin stays null', () => {
  const r = run(purchase(), invoice(1, { lines: [ispLine({ quantityText: '8' })] })), c = first(r);
  assert.equal(c.quantity, '4'); assert.equal(c.amountCents, 10000); assert.equal(c.partial, true);
  assert.equal(r.rows[0].coveragePct, 50); assert.equal(r.rows[0].proposedMarginAfterMaterialCents, null);
});

test('remaining global line quantities and amounts include stale/outside-year/current-sale reservations', () => {
  const p = purchase({ proposalReservations: [{ saleId: 'factura:999', purchaseLineKey: '0:synthetic-line', amountCents: 7500, quantity: '3' }] });
  const r = run(p), c = first(r); assert.equal(c.quantity, '1'); assert.equal(c.amountCents, 2500); assert.equal(c.partial, true); assert.equal(r.rows[0].coveragePct, 50);
  const own = purchase({ proposalReservations: [{ saleId: sale().saleId, purchaseLineKey: '0:synthetic-line', amountCents: 10000, quantity: '4' }] });
  assert.equal(first(run(own)).selectable, false);
});

test('unknown reservation quantity/header/native/global omitted fail closed, never assumed empty', () => {
  for (const p of [purchase({ proposalReservations: undefined }), purchase({ reservedCents: 1 }),
    purchase({ proposalReservations: [{ saleId: 'factura:9', purchaseLineKey: null, amountCents: 1, quantity: null }] }),
    purchase({ proposalReservations: [{ saleId: 'factura:9', purchaseLineKey: '0:synthetic-line', amountCents: 1, quantity: null }] })]) {
    const c = first(run(p)); assert.equal(c.selectable, false); assert.ok(c.blockedReasons.length); assert.throws(() => allocation(c));
  }
});

test('shared inventory across installations or repeated sale lines has no greedy winner', () => {
  const r = build({ sales: [sale(1), sale(2)], invoices: [invoice(1), invoice(2)], purchases: [purchase()] });
  for (const row of r.rows) { assert.equal(row.proposedCostCents, null); const c = row.candidates[0]; assert.equal(c.selectable, true); assert.equal(c.includedInScenario, false); assert.ok(c.missingEvidence.includes('INVENTARIO_COMPARTIDO_ENTRE_LINEAS_O_INSTALACIONES')); }
  const repeated = run(purchase(), invoice(1, { lines: [ispLine(), ispLine()] }));
  assert.ok(repeated.rows[0].candidates.every(c => !c.includedInScenario));
});

test('rival purchases including blocked ones prevent a unique scenario', () => {
  const r = build({ sales: [sale()], invoices: [invoice()], purchases: [purchase(), purchase({ id: 'synthetic-rival', state: 'PENDIENTE_REVISION' })] });
  assert.equal(r.rows[0].proposedCostCents, null); assert.ok(r.rows[0].candidates.every(c => !c.includedInScenario));
  assert.ok(r.rows[0].candidates.every(c => c.missingEvidence.includes('ALTERNATIVAS_COMPRA_PARA_LINEA')));
});

test('unknown cost, pending/OCR/copy/confirming/identity or future purchase block selection', () => {
  for (const p of [purchase({ baseCents: null }), purchase({ quality: 'PENDIENTE' }), purchase({ state: 'PENDIENTE_REVISION' }),
    purchase({ copyOfId: 'copy' }), purchase({ blockedReasons: ['PURCHASE_CONFIRMING_EVIDENCE'] }),
    purchase({ identityConflict: true }), purchase({ date: '2026-11-13' }),
    purchase({ lines: { ...purchase().lines, reconciled: false } }), linePatch({ amountCents: null }), linePatch({ quantity: null })]) {
    const c = first(run(p)); assert.equal(c.selectable, false); assert.equal(run(p).rows[0].proposedCostCents, null);
  }
});

test('ISP priceCost with unknown unit/total basis blocks double counting, not a fallback cost', () => {
  const r = run(purchase(), invoice(1, { lines: [ispLine({ priceCostText: '0' })] }));
  assert.equal(first(r).selectable, false); assert.ok(first(r).blockedReasons.includes('PRECIO_COSTO_ISP_BASE_DESCONOCIDA_NO_DUPLICAR'));
  assert.equal(r.rows[0].proposedCostCents, null);
});

test('non-integral cent proportional cost and overflow never rounded', () => {
  const p = linePatch({ quantity: '3', amountCents: 100 });
  assert.equal(first(run(p, invoice(1, { lines: [ispLine({ quantityText: '1' })] }))).amountCents, null);
  assert.equal(first(run(p)).selectable, false);
  const noQuantity = run(purchase(), invoice(1, { lines: [ispLine({ quantityText: '0' })] }));
  assert.equal(first(noQuantity).amountCents, null); assert.equal(noQuantity.rows[0].coveragePct, null);
});

test('identity mismatch/read errors never treated as empty detail, costs stay null', () => {
  for (const i of [invoice(1, { number: 'INST26/2' }), invoice(1, { date: '2026-11-11' }), invoice(1, { baseCents: 1 }),
    invoice(1, { status: 'ERROR', lines: [], detailState: null, errorCode: 'ISP_READ_FAILED' })]) {
    const row = run(purchase(), i).rows[0]; assert.equal(row.candidates.length, 0); assert.equal(row.proposedCostCents, null); assert.ok(row.warnings.length);
  }
});

test('services/licences are not hardware and unknown bundled/header lines keep coverage/margin pending', () => {
  const service = run(purchase(), invoice(1, { lines: [ispLine({ description: 'Licencia Switch USW-16-POE' })] }));
  assert.equal(service.rows[0].candidates.length, 0); assert.equal(service.rows[0].coveragePct, null);
  const bundle = run(purchase(), invoice(1, { lines: [ispLine(), ispLine({ description: 'Proviene del presupuesto anterior', quantityText: '1' })] }));
  assert.equal(bundle.rows[0].proposedCostCents, 5000); assert.equal(bundle.rows[0].unknownLineCount, 1); assert.equal(bundle.rows[0].coveragePct, null); assert.equal(bundle.rows[0].proposedMarginAfterMaterialCents, null);
});

test('spec GHz/W/GB alone never considered specific model identity', () => {
  const p = linePatch({ description: 'Servidor 5GHZ 60W 512GB', reference: null });
  const r = run(p, invoice(1, { lines: [ispLine({ description: 'Mikrotik enlace 5GHz 60W 512GB' })] }));
  assert.ok(r.rows[0].candidates.every(c => !c.evidence.includes('MODELO_ESPECIFICO_COINCIDENTE') && !c.selectable));
});

test('determinism/input immutability and duplicate identities are fail-closed', () => {
  const input = { sales: [sale()], invoices: [invoice()], purchases: [purchase(), purchase({ id: 'other' })] }, before = JSON.stringify(input);
  assert.deepEqual(build(input), build({ ...input, purchases: [...input.purchases].reverse() })); assert.equal(JSON.stringify(input), before);
  assert.throws(() => build({ ...input, purchases: [purchase(), purchase()] }), /DUPLICATE_PURCHASE/);
  assert.throws(() => build({ ...input, sales: [sale(), sale()] }), /DUPLICATE_SALE/);
  assert.throws(() => build({ ...input, invoices: [invoice(), invoice()] }), /DUPLICATE_INVOICE/);
});

test('client pure module has no runtime imports, network, writes, clocks or server-only dependencies', () => {
  const source = readFileSync(resolve(__dirname, '../lib/rentabilidad/instalaciones-material-propuestas.ts'), 'utf8');
  assert.doesNotMatch(source, /^import (?!type)/m);
  assert.doesNotMatch(source, /fetch\(|axios|prisma|process\.env|writeFile|readFile|Date\.now|new Date\(\)/);
});
