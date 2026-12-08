import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// Offline VM regression of the COMPLETE real report module. Every dependency is
// mocked; no Prisma client, environment, network, DB, cache or writer is loaded.
const reportPath = resolve(__dirname, '../lib/rentabilidad/report.ts');
const code = ts.transpileModule(readFileSync(reportPath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const LEGACY_NOTICE = 'Snapshot legacy: todavía no incluye la política de devengo servicios STAGING_SERVICES_20261204. Recalcular en staging para obtener una nueva versión; GET no modifica la foto.';
const OLD_ZOOM_NOTICE = 'Zoom: coste y venta en mes de factura; no se asignan compras a clientes por medias, importes o similitud de nombres. Desglose de contrato pendiente de identidad documental.';
const PROJECTED_NOTICES = [
  'Aviso original que sigue vigente.',
  'Consolidado nativo por fecha de factura, una vez.',
  'Compra Zoom casada con la venta por cliente final exacto o alias explícito autorizado. Sin compra identificada, coste y margen pendientes.',
  'Referencia legacy de contrato: identidad documental pendiente; no repartir por cliente.',
];
const staticMocks = new Set([
  '@prisma/client', '@/lib/prisma', '@/lib/finanzas/invoice-economic-filter', './store', './engine', './defaults',
  './devengo-servicios', './presentation', './status', './imputaciones', './types', './consolidado-personal',
  './draxton-facturacion-suplemento', './bloques-public-costs', './red-componentes',
]);
const plain = (value: any) => JSON.parse(JSON.stringify(value));
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function loadAttach(reader: (report: any, capture: (report: any) => void) => Promise<any>) {
  const module = { exports: {} as any };
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require(name: string) {
      if (name === './production-bloques-reader') return { readRentabilidadBusinessBlocks: reader };
      assert.ok(staticMocks.has(name), `Unexpected dependency must never reach the real loader: ${name}`);
      return {}; // Deliberately no real require fallback, even for Prisma.
    },
  }, { filename: reportPath });
  assert.equal(typeof module.exports.attachRentabilidadBusinessBlocks, 'function');
  return module.exports.attachRentabilidadBusinessBlocks as (report: any) => Promise<any>;
}
function fixture(serviceDevengo = false) {
  const original: any = {
    period: '2026-01', mode: 'real', notices: ['Aviso original que sigue vigente.', OLD_ZOOM_NOTICE],
    summary: { month: { income: -12.34, cost: null, margin: null, pending: true } },
    products: [{ product: 'Zoom', income: -12.34, cost: null, estimatedCost: 0 }],
  };
  if (serviceDevengo) original.serviceDevengo = { policyId: 'OFFLINE_ONLY' };
  const projected = { ...original, notices: [...PROJECTED_NOTICES], meetingProjection: { basis: 'OFFLINE_ONLY' } };
  const blocks = { period: original.period, selected: { income: -12.34, cost: null } };
  return { original, projected, blocks };
}

test('PR18 legacy Stage: retain projected notices in order and append the legacy notice, not original notices', async () => {
  const { original, projected, blocks } = fixture();
  const attach = loadAttach(async (report, capture) => { assert.equal(report, original); capture(projected); return blocks; });
  const result = await attach(original);
  assert.deepEqual(plain(result.notices), [...PROJECTED_NOTICES, LEGACY_NOTICE]);
  assert.ok(!result.notices.includes(OLD_ZOOM_NOTICE), 'Removed stale Zoom warning must not be resurrected');
  assert.equal(result.notices.filter((n: string) => n === LEGACY_NOTICE).length, 1);
  assert.equal(result.businessBlocks, blocks);
  assert.equal(result.meetingProjection, projected.meetingProjection);
});

test('PR18 serviceDevengo present: keep exactly projected notices without a legacy append', async () => {
  const { original, projected, blocks } = fixture(true);
  const result = await loadAttach(async (_report, capture) => { capture(projected); return blocks; })(original);
  assert.equal(result.notices, projected.notices);
  assert.deepEqual(plain(result.notices), PROJECTED_NOTICES);
  assert.ok(!result.notices.includes(LEGACY_NOTICE));
});

test('legacy attachment never mutates frozen input, projected notices, financial values or blocks', async () => {
  const f = freeze(fixture());
  const before = JSON.stringify(f);
  const result = await loadAttach(async (_report, capture) => { capture(f.projected); return f.blocks; })(f.original);
  assert.deepEqual(plain(result.notices), [...PROJECTED_NOTICES, LEGACY_NOTICE]);
  assert.equal(JSON.stringify(f), before);
  assert.notEqual(result.notices, f.projected.notices);
  assert.equal(result.summary, f.projected.summary);
  assert.equal(result.products, f.projected.products);
  assert.equal(result.businessBlocks, f.blocks);
  assert.deepEqual(plain(result.summary), { month: { income: -12.34, cost: null, margin: null, pending: true } });
});

test('without captured projection, original notices remain and the existing legacy append still applies', async () => {
  const { original, blocks } = fixture();
  const result = await loadAttach(async () => blocks)(original);
  assert.deepEqual(plain(result.notices), [...original.notices, LEGACY_NOTICE]);
  const absent: any = { period: '2026-01', mode: 'real' };
  assert.deepEqual(plain((await loadAttach(async () => blocks)(absent)).notices), [LEGACY_NOTICE]);
});

test('a projection without notices must not reintroduce original notices', async () => {
  const { original, projected, blocks } = fixture();
  delete (projected as any).notices;
  const result = await loadAttach(async (_report, capture) => { capture(projected); return blocks; })(original);
  assert.deepEqual(plain(result.notices), [LEGACY_NOTICE]);
});

test('no business blocks: return the original object unmodified, even if the reader called capture', async () => {
  const { original, projected } = fixture();
  const before = JSON.stringify(original);
  const result = await loadAttach(async (_report, capture) => { capture(projected); return null; })(original);
  assert.equal(result, original);
  assert.equal(JSON.stringify(original), before);
});

test('reader failures propagate unchanged; no fallback warning removal or comparator bypass', async () => {
  const { original } = fixture();
  const failure = new Error('OFFLINE_READER_FAILURE');
  await assert.rejects(loadAttach(async () => { throw failure; })(original), error => error === failure);
});
