import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { buildBusinessBlocks, type BusinessBlocks, type NativeSale, type NativePurchase } from '../lib/rentabilidad/bloques';
import { buildInstallationMaterialPilot, saleFingerprint, purchaseFingerprint,
  type InstallationSale, type MaterialPurchase, type InstallationDecision } from '../lib/rentabilidad/instalaciones-material-core';
import { applyInstallationMaterialOverlay } from '../lib/rentabilidad/instalaciones-material-bloques';

// Synthetic, deterministic and offline. No connection, network, auth or persistent writes.
process.env.AREA4_OWNER_USER_ID = '7';
const sale = (id: number, patch: Partial<InstallationSale> = {}): InstallationSale => ({
  saleId: `factura:${id}`, nativeId: id, issuedId: `e${id}`, number: `INST26/${id}`, series: 'INST',
  date: '2026-11-05', clientName: 'Cliente sintético', idCliente: 100, baseCents: 20000,
  identityConflict: false, rawLines: null, ...patch,
});
const purchase = (id = 'p1', patch: Partial<MaterialPurchase> = {}): MaterialPurchase => ({ id,
  number: `REC/${id}`, provider: 'Proveedor sintético', date: '2026-11-01', baseCents: 12000,
  rawLines: null, state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA',
  copyOfId: null, identityConflict: false, externalDuplicate: false, materialLabel: true,
  reservedCents: 0, blockedReasons: [], ...patch,
});
function decision(s: InstallationSale, p: MaterialPurchase, complete = false, amountCents = 6000): InstallationDecision {
  return { saleId: s.saleId, allocations: [{ purchaseId: p.id, purchaseLineKey: null, saleLineKey: null,
    quantity: null, amountCents }], materialComplete: complete, reason: 'Revisión documental sintética',
    version: 1, hash: 'a'.repeat(64), actorId: 7, recordedAt: '2026-12-04T20:00:00Z',
    saleFingerprint: saleFingerprint(s), purchaseFingerprints: { [p.id]: purchaseFingerprint(p) } };
}
const pilot = (sales: InstallationSale[], purchases: MaterialPurchase[] = [], decisions: InstallationDecision[] = [], excludedSaleIds: string[] = []) =>
  buildInstallationMaterialPilot({ sales, allSales: sales, purchases, decisions, excludedSaleIds, year: 2026, limit: 15 });
function fixture(sales: InstallationSale[], nativePurchases: NativePurchase[] = [], links: any[] = []): BusinessBlocks {
  const nativeSales: NativeSale[] = sales.map(s => ({ id: s.saleId, nativeId: s.nativeId, issuedId: s.issuedId,
    number: s.number, series: s.series, date: s.date, clientName: s.clientName, idCliente: s.idCliente,
    base: (s.baseCents / 100).toFixed(2), total: null, identityConflict: s.identityConflict,
    projectEvidence: s.series === 'DRAX' }));
  return buildBusinessBlocks({ report: { period: '2026-11', mode: 'real', monthly: ['2026-10', '2026-11', '2026-12'].map(month => ({
    month, products: [], imputaciones: { totals: { poolCents: '1001' }, blockPools: { ioTelecomCents: '801', draxtonGroupCents: '200' } },
  })) }, sales: nativeSales, purchases: nativePurchases, links, contractsByMonth: {}, draxtonIds: [],
  source: { environment: 'STAGING', database: 'io_staging_finanzas', readOnly: true,
    bookCount: sales.length, bookDateMax: '2026-11-05', relationshipCount: links.length,
    sourceHash: 'HISTORICAL-SOURCE', classificationHash: 'BASE-CLASSIFICATION' } });
}
const apply = (blocks: BusinessBlocks, p: ReturnType<typeof pilot>, hash = 'material-census') =>
  applyInstallationMaterialOverlay(blocks, { pilot: p, materialSourceHash: hash, bookDateMax: '2026-11-05' });
const materialBlock = (r: BusinessBlocks) => r.selected.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!;
function legacyOnly(value: any): any {
  if (Array.isArray(value)) return value.map(legacyOnly);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'installationMaterial' && key !== 'materialSourceHash')
    .map(([key, item]) => [key, legacyOnly(item)]));
  return value;
}
function freeze(value: any): any {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
}
function distribute(total: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => Math.floor(total / count) + (i < total % count ? 1 : 0));
}

test('censo sintético 132/90.617,72, INST129/76.741,52, piloto15/45.794,36; proyectos fuera', () => {
  const inst = [...distribute(4579436, 15), ...distribute(7674152 - 4579436, 129 - 15)]
    .map((baseCents, i) => sale(i + 1, { baseCents }));
  const projects = distribute(1387620, 3).map((baseCents, i) => sale(1000 + i, {
    baseCents, series: 'DRAX', number: `DRAX26/${i}`, clientName: 'Proyecto Draxton sintético' }));
  const sales = [...inst, ...projects], base = fixture(sales), core = pilot(sales);
  const before = JSON.stringify(base); freeze(base); freeze(core);
  const r = apply(base, core), m = r.installationMaterial!;
  assert.equal(m.blockDocumentCount, 132); assert.equal(m.blockIncome, 90617.72);
  assert.equal(m.allInstCount, 129); assert.equal(m.allInstRevenue, 76741.52);
  assert.equal(m.pilotCount, 15); assert.equal(m.pilotRevenue, 45794.36);
  assert.equal(m.outsidePilotCount, 114); assert.equal(m.outsidePilotDocumentCount, 117);
  assert.equal(m.knownMaterial, 0); assert.equal(m.fullMaterialCost, null); assert.equal(m.marginAfterMaterial, null);
  assert.equal(m.coverage, null); assert.equal(m.pendingCount, 15); assert.equal(m.completeCount, 0);
  assert.equal(m.pilot.pilot15.filter(r => r.status === 'AUTO_INEQUIVOCO').length, 0);
  assert.ok(m.pilot.pilot15.every(r => r.lines.lines.length === 0 && r.status === 'PENDIENTE' && r.costCents === null));
  assert.ok(r.documents.filter(d => d.number.startsWith('DRAX')).every(d => !d.installationMaterial));
  assert.equal(materialBlock(r).installationMaterial!.blockDocumentCount, 132);
  assert.equal(r.source.sourceHash, 'HISTORICAL-SOURCE'); assert.equal(m.companyMargin, null);
  assert.equal(m.scope.limit, 15); assert.equal(m.scope.marginBasis, 'TRAS_MATERIAL_SIN_PERSONAL');
  assert.deepEqual(legacyOnly(r), base); assert.equal(JSON.stringify(base), before);
});

test('manual parcial queda separado: 60 € vinculados, nunca coste/margen completo ni coverage coste/ingreso', () => {
  const s = sale(1), p = purchase(), d = decision(s, p), base = fixture([s]);
  const r = apply(base, pilot([s], [p], [d])), row = r.documents[0].installationMaterial!;
  assert.equal(row.knownMaterial, 60); assert.equal(row.knownCostCents, 6000);
  assert.equal(row.materialComplete, false); assert.equal(row.status, 'MANUAL');
  assert.equal(row.fullMaterialCost, null); assert.equal(row.marginAfterMaterial, null); assert.equal(row.coverage, null);
  assert.equal(row.history!.version, 1); assert.equal(row.additiveToKnownCost, false);
  assert.equal(materialBlock(r).installationMaterial!.knownMaterial, 60);
  assert.equal(r.documents[0].knownCost, 0); assert.equal(materialBlock(r).knownCost, 0);
  assert.deepEqual(legacyOnly(r), base);
});

test('manual completo calcula sólo margen material de documento/bloque si todos los docs completos', () => {
  const s = sale(1), p = purchase(), base = fixture([s]), d = decision(s, p, true);
  const r = apply(base, pilot([s], [p], [d])), row = r.documents[0].installationMaterial!;
  assert.equal(row.fullMaterialCost, 60); assert.equal(row.marginAfterMaterial, 140); assert.equal(row.coverage, 100);
  assert.equal(r.installationMaterial!.fullMaterialCost, 60); assert.equal(r.installationMaterial!.marginAfterMaterial, 140);
  assert.equal(r.installationMaterial!.companyMargin, null);
  assert.equal(r.documents[0].cost, null); assert.equal(r.documents[0].margin, null);
  assert.equal(materialBlock(r).cost, null); assert.equal(materialBlock(r).margin, null);
  assert.equal(r.selected.total.margin, null); assert.deepEqual(legacyOnly(r), base);
});

test('piloto completo NO cierra bloque con una INST fuera top15 o con Proyectos Draxton', () => {
  const sales = Array.from({ length: 16 }, (_, i) => sale(i + 1, { baseCents: 30000 - i }));
  const purchases = sales.map((_, i) => purchase(`p${i}`));
  const decisions = sales.slice(0, 15).map((s, i) => decision(s, purchases[i], true));
  for (const extra of [sales[15], sale(99, { series: 'DRAX', number: 'DRAX26/99' })]) {
    const scope = [...sales.slice(0, 15), extra], r = apply(fixture(scope), pilot(scope, purchases, decisions));
    assert.notEqual(r.installationMaterial!.pilot.totals.fullMaterialCostCents, null);
    assert.equal(r.installationMaterial!.fullMaterialCost, null); assert.equal(r.installationMaterial!.marginAfterMaterial, null);
    assert.equal(materialBlock(r).installationMaterial!.fullMaterialCost, null);
    assert.equal(r.installationMaterial!.outsidePilotDocumentCount, 1);
  }
});

test('intersección nativa en cualquier bloque excluye todo coste overlay de esa compra con aviso', () => {
  const s = sale(1), other = sale(2, { idCliente: 1969 }), p = purchase(), d = decision(s, p, true);
  const native: NativePurchase = { id: p.id, number: p.number, provider: p.provider, base: '120.00',
    state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA' };
  for (const target of [s, other]) {
    const base = fixture([s, other], [native], [{ id: 'native-link', purchaseId: p.id, issuedId: target.issuedId, percentage: '50' }]);
    const r = apply(base, pilot([s, other], [p], [d])), row = r.documents.find(d => d.id === s.saleId)!.installationMaterial!;
    assert.equal(row.knownMaterial, 0); assert.equal(row.allocations.length, 0); assert.equal(row.fullMaterialCost, null);
    assert.equal(row.marginAfterMaterial, null); assert.equal(row.materialComplete, false);
    assert.deepEqual(row.excludedNativePurchaseIds, [p.id]);
    assert.ok(row.warnings.includes(`INSTALLATION_MATERIAL_NATIVE_PURCHASE_EXCLUDED:${p.id}`));
    assert.equal(r.installationMaterial!.pilot.totals.knownCostCents, 0);
    assert.equal(r.installationMaterial!.pilot.totals.fullMaterialCostCents, null);
    assert.equal(r.installationMaterial!.knownMaterial, 0);
    assert.deepEqual(legacyOnly(r), base);
    assert.equal(r.documents.find(d => d.id === other.saleId)!.installationMaterial, undefined);
  }
});

test('plan mixto conserva compra disjunta pero rebaja completitud/cobertura ante cualquier intersección', () => {
  const s = sale(1), p1 = purchase(), p2 = purchase('p2');
  const d = decision(s, p1, true); d.allocations.push({ ...d.allocations[0], purchaseId: p2.id, amountCents: 1000 });
  d.purchaseFingerprints[p2.id] = purchaseFingerprint(p2);
  const base = fixture([s]); base.documents[0].purchaseDocuments.push({ id: p1.id, number: null, sourceHref: '/native', status: 'PENDIENTE' });
  const r = apply(base, pilot([s], [p1, p2], [d])), row = r.documents[0].installationMaterial!;
  assert.equal(row.knownMaterial, 10); assert.equal(row.allocations.length, 1); assert.equal(row.allocations[0].purchaseId, p2.id);
  assert.equal(row.fullMaterialCost, null); assert.equal(row.coverage, null); assert.equal(r.installationMaterial!.pilot.totals.coveragePct, null);
  assert.deepEqual(legacyOnly(r), base);
});

test('fuente manual stale mantiene history, quita coste y no reintroduce AUTO', () => {
  const s = sale(1), p = purchase(), d = decision(s, p, true), changed = { ...s, baseCents: 21000 };
  const r = apply(fixture([changed]), pilot([changed], [p], [d])), row = r.documents[0].installationMaterial!;
  assert.equal(row.knownMaterial, 0); assert.equal(row.materialComplete, false); assert.equal(row.history!.stale, true);
  assert.equal(row.fullMaterialCost, null); assert.equal(row.status, 'PENDIENTE');
});

test('manual vacío sustituye decisión anterior; sourceHash material cambia con history sin cambiar foto histórica', () => {
  const s = sale(1), p = purchase(), d = decision(s, p), base = fixture([s]);
  const cleared = { ...d, allocations: [], version: 2, hash: 'b'.repeat(64) };
  const first = apply(base, pilot([s], [p], [d])), second = apply(base, pilot([s], [p], [cleared]));
  assert.equal(first.installationMaterial!.knownMaterial, 60); assert.equal(second.installationMaterial!.knownMaterial, 0);
  assert.notEqual(first.source.materialSourceHash, second.source.materialSourceHash);
  assert.equal(first.source.sourceHash, second.source.sourceHash);
  assert.equal(first.source.classificationHash, second.source.classificationHash);
  assert.equal(second.documents[0].installationMaterial!.history!.version, 2);
  assert.equal(second.installationMaterial!.pilot.totals.fullMaterialCostCents, null);
});

test('sourceHash determinista y sensible al censo material, sin mutación de entradas', () => {
  const s = sale(1), base = fixture([s]), core = pilot([s]); const before = JSON.stringify(core);
  const a = apply(base, core, 'source-a'), b = apply(base, core, 'source-b');
  assert.equal(a.source.materialSourceHash, apply(base, core, 'source-a').source.materialSourceHash);
  assert.notEqual(a.source.materialSourceHash, b.source.materialSourceHash);
  assert.equal(a.installationMaterial!.materialSourceHash, a.source.materialSourceHash);
  assert.equal(a.documents[0].installationMaterial!.materialSourceHash, a.source.materialSourceHash);
  assert.equal(JSON.stringify(core), before); assert.deepEqual(legacyOnly(a), base);
});

test('mes/YTD filtran top15 anual sin re-ranking; diciembre fuera de YTD noviembre', () => {
  const sales = [sale(1, { date: '2026-10-05' }), sale(2), sale(3, { date: '2026-12-05' })];
  const base = fixture(sales), r = apply(base, pilot(sales));
  assert.equal(r.installationMaterial!.pilotCount, 3); assert.equal(r.installationMaterial!.blockIncome, 600);
  assert.equal(materialBlock(r).installationMaterial!.pilotCount, 1);
  assert.equal(materialBlock(r).installationMaterial!.blockIncome, 200);
  assert.equal(r.ytd.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationMaterial!.pilotCount, 2);
  assert.equal(r.ytd.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationMaterial!.blockIncome, 400);
  assert.equal(r.months[2].blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationMaterial!.pilotCount, 1);
  assert.equal(r.selected, r.months[1]); assert.deepEqual(legacyOnly(r), base);
});

test('mes vacío no representa coste/margen cero; la cobertura anual no inventa denominadores', () => {
  const s = sale(1), r = apply(fixture([s]), pilot([s]));
  const empty = r.months[0].blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS')!.installationMaterial!;
  assert.equal(empty.blockDocumentCount, 0); assert.equal(empty.blockIncome, null);
  assert.equal(empty.fullMaterialCost, null); assert.equal(empty.marginAfterMaterial, null); assert.equal(empty.coverage, null);
  assert.equal(empty.allInstCount, 1); assert.equal(empty.allInstRevenue, 200);
  assert.equal(empty.pilotCount, 0); assert.equal(empty.materialComplete, false);
});

test('documento no conciliado por identidad/base/clasificación nunca se beneficia del piloto', () => {
  const s = sale(1), p = purchase(), core = pilot([s], [p], [decision(s, p, true)]);
  for (const change of [{ income: 201 }, { number: 'INST26/OTHER' }, { date: '2026-10-05' }, { block: 'MAYORISTA' as const }]) {
    const base = fixture([s]); Object.assign(base.documents[0], change);
    const r = apply(base, core);
    assert.equal(r.documents[0].installationMaterial, undefined);
    assert.equal(r.installationMaterial!.pilot.pilot15[0].knownCostCents, 0);
    assert.equal(r.installationMaterial!.pilot.pilot15[0].materialComplete, false);
    assert.equal(r.installationMaterial!.fullMaterialCost, null);
    assert.deepEqual(legacyOnly(r), base);
  }
});

test('fuera 2026 o del target aislado devuelve objeto original, sin adjuntar nada', () => {
  const s = sale(1), core = pilot([s]);
  for (const patch of [{ period: '2025-11' }, { source: { ...fixture([s]).source, environment: 'PRODUCTION' } },
    { source: { ...fixture([s]).source, readOnly: false } }]) {
    const base = { ...fixture([s]), ...patch } as BusinessBlocks; assert.equal(apply(base, core), base);
  }
});

// Execute the actual wrapper in an isolated VM, with imports replaced by test
// doubles. Transpile only: no project typecheck/build, Prisma import or DB access.
function wrapperHarness(year = '2026', configured = true) {
  const source = readFileSync(new URL('../lib/rentabilidad/bloques-reader.ts', import.meta.url), 'utf8');
  const wrapper = source.slice(source.indexOf('export async function readStagingBusinessBlocks'));
  const js = ts.transpileModule(wrapper, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const events: string[] = []; let passedQuery: unknown, txOptions: any, transactions = 0;
  const s = sale(1), base = fixture([s]), material = { sales: [s], allSales: [s], purchases: [], decisions: [], excludedSaleIds: [], sourceHash: 'census', bookDateMax: '2026-11-05' };
  const tx = { $executeRaw: async () => { events.push('SET RO'); }, $queryRawUnsafe: async () => [] };
  const fakePrisma = { $transaction: async (fn: any, options: any) => { transactions++; txOptions = options; return fn(tx); } };
  const fakeCore = { buildInstallationMaterialPilot: (input: any) => { events.push('PILOT'); assert.equal(input.limit, 15); assert.equal(input.year, 2026); return pilot([s]); } };
  const exports: any = {};
  vm.runInNewContext(js, { exports, businessBlocksStageConfigured: () => configured,
    assertBusinessBlocksSelect: (sql: string) => assert.match(sql, /^SELECT/),
    readBusinessBlocksSource: async (query: unknown) => { events.push('BLOCKS'); passedQuery = query; return base; },
    require: (id: string) => {
      if (id === '@prisma/client') return { Prisma: { sql: () => 'SET TRANSACTION READ ONLY', TransactionIsolationLevel: { RepeatableRead: 'RepeatableRead' } } };
      if (id === '../prisma') return { prisma: fakePrisma };
      if (id === './instalaciones-material-store') return { readInstallationMaterialSource: async (query: unknown) => { events.push('MATERIAL'); assert.equal(query, passedQuery); return material; } };
      if (id === './instalaciones-material-core') return fakeCore;
      if (id === './instalaciones-material-bloques') return { applyInstallationMaterialOverlay: (b: unknown, input: any) => { events.push('OVERLAY'); assert.equal(b, base); assert.equal(input.materialSourceHash, material.sourceHash); return apply(base, input.pilot); } };
      throw Error(`Unexpected import ${id}`);
    },
  });
  return { run: () => exports.readStagingBusinessBlocks({ period: `${year}-11`, monthly: [{}], mode: 'real' }),
    events, base, options: () => txOptions, transactions: () => transactions };
}

test('wrapper usa exactamente mismo query/TX RepeatableRead READ ONLY después del lector legacy', async () => {
  const h = wrapperHarness(), r = await h.run();
  assert.deepEqual(h.events, ['SET RO', 'BLOCKS', 'MATERIAL', 'PILOT', 'OVERLAY']);
  assert.equal(h.transactions(), 1); assert.equal(h.options().isolationLevel, 'RepeatableRead');
  assert.equal(h.options().timeout, 60000); assert.ok(r.installationMaterial);
});

test('wrapper otro año omite imports y consultas material; fuera staging ni abre transacción', async () => {
  const other = wrapperHarness('2025'); assert.equal(await other.run(), other.base);
  assert.deepEqual(other.events, ['SET RO', 'BLOCKS']); assert.equal(other.transactions(), 1);
  const outside = wrapperHarness('2026', false); assert.equal(await outside.run(), null);
  assert.deepEqual(outside.events, []); assert.equal(outside.transactions(), 0);
});
