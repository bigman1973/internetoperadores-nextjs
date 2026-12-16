import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import DocumentaryStructurePanel from '../app/admin/rentabilidad/DocumentaryStructurePanel';
import { documentaryPresentation } from '../app/admin/rentabilidad/documentary-view';

const structure = {
  version: 'DOCUMENTARY_ATTRIBUTION_STAGING_V1', scope: 'documentary-providers', label: 'Estructura grupo LFGD', noClientProductAllocation: true,
  closedThrough: '2026-11',
  lines: [{ key: 'fam-5368', provider: 'Xfera', month: '2026-11', amountCents: '3305', state: 'ESTIMADO', label: 'familia / a cuenta', invoiceNumber: 'CC260000006034', sourceMonth: '2026-09', description: 'Declaración documentada de Víctor' },
    { key: 'vola-global', provider: 'Nominalia', month: '2026-07', amountCents: '9045', state: 'REAL', label: 'estructura grupo', invoiceNumber: '7226060214', sourceMonth: '2026-07', description: 'vola.global' }],
  monthly: { '2026-11': { amountCents: '3305', knownCents: '0', estimatedCents: '3305', pending: true } },
  yearly: { amountCents: '12350', knownCents: '9045', estimatedCents: '3305' },
};
const attribution = { pending: ['IP sin asignar: importe pendiente de confirmar', 'IP sin asignar: importe pendiente de confirmar'] };

test('documental UI: sólo expone el shape público y deduplica pendientes sin convertirlos en cero', () => {
  const original = JSON.stringify(structure);
  const result = documentaryPresentation({ ...structure, privateEvidence: 'omitido' }, attribution)!;
  assert.equal(result.structure.yearly.amountCents, '12350');
  assert.deepEqual(result.pending, ['IP sin asignar: importe pendiente de confirmar']);
  assert(!Object.hasOwn(result.structure, 'privateEvidence'));
  assert.equal(JSON.stringify(structure), original);
});

test('documental UI: ausencia, importe desconocido, no entero o incoherente se rechazan', () => {
  assert.equal(documentaryPresentation(null), null);
  assert.equal(documentaryPresentation({ ...structure, yearly: { amountCents: null, knownCents: '0', estimatedCents: '0' } }), null);
  assert.equal(documentaryPresentation({ ...structure, yearly: { amountCents: '1.5', knownCents: '0', estimatedCents: '1.5' } }), null);
  assert.equal(documentaryPresentation({ ...structure, yearly: { amountCents: '12351', knownCents: '9045', estimatedCents: '3305' } }), null);
});

test('documental UI: no acepta otro schema, scope ni reparto a productos', () => {
  for (const patch of [{ version: 'PRODUCTION' }, { scope: 'four-providers' }, { noClientProductAllocation: false }])
    assert.equal(documentaryPresentation({ ...structure, ...patch }), null);
});

test('documental UI: líneas duplicadas, mes inválido e importe inseguro no pasan', () => {
  assert.equal(documentaryPresentation({ ...structure, lines: [structure.lines[0], structure.lines[0]] }), null);
  assert.equal(documentaryPresentation({ ...structure, lines: [{ ...structure.lines[0], month: '2026-13' }] }), null);
  assert.equal(documentaryPresentation({ ...structure, lines: [{ ...structure.lines[0], amountCents: '9999999999999999999' }] }), null);
});

test('documental UI: referencias y cierre nulos se conservan, no acepta estados por coerción', () => {
  const result = documentaryPresentation({ ...structure, closedThrough: null,
    lines: [{ ...structure.lines[0], invoiceNumber: null }] });
  assert.equal(result?.structure.closedThrough, null);
  assert.equal(result?.structure.lines[0].invoiceNumber, null);
  for (const state of [undefined, null, 0, { toString: () => 'REAL' }])
    assert.equal(documentaryPresentation({ ...structure, lines: [{ ...structure.lines[0], state }] }), null);
});

test('documental UI: mensual conserva origen septiembre, estimación y aviso de no doble suma', () => {
  const html = renderToStaticMarkup(<DocumentaryStructurePanel structure={structure} attribution={attribution} period="2026-11" />);
  assert.match(html, /no se suma de nuevo/); assert.match(html, /no equivale a coste cero/);
  assert.match(html, /CC260000006034/); assert.match(html, /origen 2026-09/);
  assert.match(html, /Estimado/); assert.doesNotMatch(html, /7226060214/);
});

test('documental UI: año sólo transporta líneas ya cerradas, sin coste de diciembre', () => {
  const html = renderToStaticMarkup(<DocumentaryStructurePanel structure={{ ...structure, lines: [...structure.lines, { ...structure.lines[0], key: 'open-dec', month: '2026-12', invoiceNumber: 'DICIEMBRE_EXCLUIDO' }] }} period="2026-12" annual />);
  assert.match(html, /CC260000006034/); assert.match(html, /7226060214/);
  assert.doesNotMatch(html, /DICIEMBRE_EXCLUIDO/);
});

test('documental wire: inversa privada no llega al runtime y el modelo anual sólo transporta controles', () => {
  const compact = fs.readFileSync('lib/rentabilidad/runtime-presentation.ts', 'utf8');
  assert.match(compact, /'documentaryProjectionBase'/);
  const model = fs.readFileSync('app/admin/rentabilidad/published-period-model.ts', 'utf8');
  assert.match(model, /documentaryPresentation\(ordered\.at\(-1\)\?\.controls\?\.documentaryStructure/);
  const ui = fs.readFileSync('app/admin/rentabilidad/DocumentaryStructurePanel.tsx', 'utf8');
  assert.doesNotMatch(ui, /\.reduce\(|\*\s*12|\*\s*28/);
});

test('documental pipeline: entre conciliación+facturado y anual, no en Production', () => {
  const code = fs.readFileSync('lib/rentabilidad/runtime-presentation-stage-producer.ts', 'utf8');
  const call = 'projectStagingDocumentaryReports(income, { carrierLines: true, carrierContractMap: true })';
  assert.equal(code.split(call).length - 1, 1);
  assert(code.indexOf(call) > code.indexOf('projectBilledIncomeReport(projectReconciliationReport'));
  assert(code.indexOf(call) < code.indexOf('const projected = projectAnnualServicesReport'));
  for (const file of ['lib/rentabilidad/production-runtime-adapter.ts', 'lib/rentabilidad/derived-publication-worker.ts'])
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /staging-documentary|projectStagingDocumentaryReports/);
});

const pendingLine = { key: 'tele-pending-1', provider: 'Telefónica Móviles', month: '2026-11', product: 'Telefónica',
  label: 'Telefónica pendiente verificar — 690359527 — dos contratos activos', amountCents: '1850',
  description: 'Mapa documental de Lorena; no exportación ISP', state: 'REAL', scope: 'carrier_recipient_pending' };
test('documental UI: pendientes son coste conocido fuera de estructura y sólo campos públicos', () => {
  const model = documentaryPresentation(structure, { ...attribution, pendingLines: [{ ...pendingLine, secretEvidence: 'NO_TRANSPORTAR' }] })!;
  assert.equal(model.pendingLines?.[0].amountCents, '1850');
  assert.equal(model.pendingLines?.[0].product, 'Telefónica');
  assert(!JSON.stringify(model).includes('NO_TRANSPORTAR'));
  assert.deepEqual(model.structure, documentaryPresentation(structure)!.structure);
  const html = renderToStaticMarkup(<DocumentaryStructurePanel presentation={model} period="2026-11" />);
  assert.match(html, /Coste real pendiente de verificar/); assert.match(html, /fuera de estructura/);
  assert.match(html, /690359527/); assert.match(html, /no equivale a comprobación ISP/);
});
test('documental UI: no admite pendientes sin importe exacto, duplicados o estado incorrecto', () => {
  for (const patch of [{ amountCents: null }, { amountCents: '18.5' }, { scope: 'documentary_allocation' },
    { month: '2026-13' }, { state: 'ESTIMADO' }, { product: undefined }]) {
    assert.equal(documentaryPresentation(structure, { pendingLines: [{ ...pendingLine, ...patch }] }), null);
  }
  assert.equal(documentaryPresentation(structure, { pendingLines: [pendingLine, pendingLine] }), null);
});
test('documental UI: pendientes anuales excluyen diciembre y mensual no arrastra otros meses', () => {
  const a = { pendingLines: [pendingLine, { ...pendingLine, key: 'open-pending', month: '2026-12', label: 'ABIERTO_EXCLUIDO' }] };
  const annual = renderToStaticMarkup(<DocumentaryStructurePanel structure={structure} attribution={a} period="2026-12" annual />);
  assert.match(annual, /690359527/); assert.doesNotMatch(annual, /ABIERTO_EXCLUIDO/);
  const october = renderToStaticMarkup(<DocumentaryStructurePanel structure={structure} attribution={a} period="2026-10" />);
  assert.doesNotMatch(october, /690359527|ABIERTO_EXCLUIDO/);
});

test('documental UI: bajas Movistar reclamables fuera de clientes/productos, mensual y anual sin doble suma', () => {
  const claims = ['669811576', '649053436', '693487894'].map((phone, index) => ({
    key: `movistar-reclaim-${phone}`, provider: 'Telefónica Móviles', month: '2026-11',
    amountCents: index === 2 ? '1300' : '1600', state: 'REAL', sourceMonth: '2026-11', invoiceNumber: null,
    label: `línea de baja – reclamar a Movistar — ${phone}`,
    description: 'Baja documental validada por Víctor; sin cargo a cliente',
  }));
  const reclaimStructure = { ...structure, lines: claims,
    monthly: { '2026-11': { amountCents: '4500', knownCents: '4500', estimatedCents: '0', pending: false } },
    yearly: { amountCents: '4500', knownCents: '4500', estimatedCents: '0' } };
  for (const annual of [false, true]) {
    const model = documentaryPresentation(reclaimStructure, { pendingLines: [] })!;
    assert.ok(model); assert.equal(model.pendingLines?.length ?? 0, 0);
    const html = renderToStaticMarkup(<DocumentaryStructurePanel presentation={model} period="2026-11" annual={annual} />);
    for (const phone of ['669811576', '649053436', '693487894']) assert.match(html, new RegExp(phone));
    assert.match(html, /reclamar a Movistar/); assert.match(html, /no se suma de nuevo/);
    assert.doesNotMatch(html, /Coste real pendiente de verificar/);
    assert.equal(model.structure.yearly.amountCents, '4500');
  }
});
