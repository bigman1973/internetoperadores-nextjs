import assert from 'node:assert/strict';
import test from 'node:test';
import { hash, money } from '../lib/rentabilidad/engine';
import { buildConsolidatedPersonal, CONSOLIDADO_PERSONAL_ENGINE, type ConsolidatedOutput } from '../lib/rentabilidad/consolidado-personal';
import { applyReportMode, calculateReport, economicSourceHash, RENTABILIDAD_ENGINE_VERSION } from '../lib/rentabilidad/report';

const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const product = (label: string, income: number, cost: number | null, patch: any = {}) => ({ product: label, income, cost, estimatedCost: 0, pending: false, status: 'REAL', ...patch });
function report(patch: any = {}) {
  return {
    period: '2026-10', mode: 'real',
    monthly: months.map(month => {
      const m: any = {
        month, imputaciones: { state: 'CALCULADO', totals: { poolCents: '1000' }, blockPools: { ioTelecomCents: '800', draxtonGroupCents: '200' } },
        products: [product('Aire Networks', 100, 20), product('Draxton telecomunicaciones', 50, 10), product('Servicios IT', 70, 30)],
      };
      const itRaw = (field: string) => m.products.filter((p: any) => p.product === 'Servicios IT').reduce((sum: number, p: any) => sum + (p[`raw${field[0].toUpperCase()}${field.slice(1)}`] ?? p[field] ?? 0), 0);
      m.contracts = month === (patch.period ?? '2026-10') && patch.contracts ? patch.contracts : [{
        product: 'Servicios IT', clientName: 'DRAXTON sintético',
        get rawIncome() { return itRaw('income'); }, get rawCost() { return itRaw('cost'); }, get rawEstimatedCost() { return itRaw('estimatedCost'); },
      }];
      return m;
    }), ...patch,
  };
}
function context(patch: any = {}) {
  return {
    imputacionesByMonth: Object.fromEntries(months.map(m => [m, { fingerprint: `private-${m}`, draxtonPersonalFingerprint: hash(`synthetic-context-${m}`), costs: [{ employeeId: 'SYNTH-PRIVATE-EMPLOYEE', monthlyCostCents: '3000', costSource: 'AREA5', percentageDraxton: 100 }] }])),
    draxtonCostsByMonth: Object.fromEntries(months.map(m => [m, { externalCost: 40, state: 'REAL', basis: ['SYNTH-PRIVATE-DOC'], sourceHash: `private-draxton-${m}` }])),
    ...patch,
  };
}
function consolidated(r: any = report(), extra: any = context()): ConsolidatedOutput {
  const result = buildConsolidatedPersonal(r, extra); assert.ok(result); return result;
}
function selected(r: any) { return r.monthly.find((m: any) => m.month === r.period); }

// Only synthetic aggregates and opaque fixture identities. No database or production source reads.
test('reemplaza coste IT completo y reúne IT + Internet sin doblar nómina ni Internet', () => {
  const result = consolidated();
  assert.equal(result.engine, CONSOLIDADO_PERSONAL_ENGINE);
  assert.equal(result.month.income, 220);
  assert.equal(result.month.cost, 70); // IO 20 + Internet 10 + external IT 40; legacy IT 30 is replaced.
  assert.equal(result.month.margin, 150);
  assert.equal(result.month.marginPct, money(150 / 220 * 100));
  assert.equal(result.month.personalPool, 10);
  assert.equal(result.month.afterPersonal, 140);
  assert.equal(result.month.afterPersonalMarginPct, money(140 / 220 * 100));
  assert.equal(result.ioTelecom.income, 100); assert.equal(result.ioTelecom.cost, 20);
  assert.equal(result.draxtonGroup.income, 120); assert.equal(result.draxtonGroup.cost, 50);
  assert.equal(result.ioTelecom.personalPool, 8); assert.equal(result.draxtonGroup.personalPool, 2);
  assert.equal(result.ioTelecom.afterPersonal, 72); assert.equal(result.draxtonGroup.afterPersonal, 68);
  assert.equal(result.ioTelecom.afterPersonal! + result.draxtonGroup.afterPersonal!, result.month.afterPersonal);
});

test('agregar coste externo positivo reduce margen aunque IT legado tenía cero', () => {
  const r = report(); selected(r).products[2].cost = 0;
  const a = consolidated(r, context({ draxtonCostsByMonth: { '2026-10': { externalCost: 0, state: 'REAL', basis: [], sourceHash: 'zero' } } }));
  const b = consolidated(r);
  assert.equal(a.month.margin! - b.month.margin!, 40);
  assert.equal(b.month.cost, 70); assert.equal(b.draxtonGroup.cost, 50);
});

test('coste consolidado suma rawCost + rawEstimatedCost y permite margen provisional con facturas pendientes', () => {
  const r = report(); const m = selected(r);
  Object.assign(m.products[0], { rawIncome: 100.004, rawCost: 20.004, rawEstimatedCost: 5.006, estimatedCost: 5.01, pending: true, status: 'PENDIENTE' });
  Object.assign(m.products[1], { estimatedCost: 3, pending: true, status: 'PENDIENTE' });
  Object.assign(m.products[2], { cost: 999, rawCost: 999, estimatedCost: 777, rawEstimatedCost: 777, pending: true, status: 'PENDIENTE' });
  const result = consolidated(r);
  assert.equal(result.month.cost, 78.01); assert.equal(result.month.margin, 141.99);
  assert.equal(result.month.afterPersonal, 131.99); assert.equal(result.month.state, 'ESTIMADO');
  assert.equal(result.ioTelecom.cost, 25.01); assert.equal(result.draxtonGroup.cost, 53);
  assert.notEqual(result.month.marginPct, null); assert.notEqual(result.month.afterPersonalMarginPct, null);
});

test('referencia Área 5 estimada marca bolsa y consolidado ESTIMADO aun con proyección PENDIENTE por contribución', () => {
  const r = report(); const m = selected(r); m.imputaciones.state = 'PENDIENTE';
  const extra = context(); extra.imputacionesByMonth['2026-10'].costs[0] = { ...extra.imputacionesByMonth['2026-10'].costs[0], estimated: true, costBasis: 'ESTIMATED_AREA5', sourceMonth: '2026-09' };
  extra.imputacionesByMonth['2026-10'].projection = { totals: { poolCents: '999999' } };
  const result = consolidated(r, extra);
  assert.equal(result.month.personalPool, 10); assert.equal(result.month.margin, 150); assert.equal(result.month.afterPersonal, 140);
  assert.equal(result.month.state, 'ESTIMADO'); assert(result.month.sourceBasis.includes('PERSONAL_POOL:REPORT_MONTHLY_AGGREGATE:ESTIMADO'));
});

test('fuente externa ausente, nula, inválida o PENDIENTE nunca se convierte en coste cero', () => {
  for (const ext of [undefined, { externalCost: null, state: 'PENDIENTE' }, { externalCost: 0, state: 'PENDIENTE' }, { externalCost: NaN, state: 'REAL' }]) {
    const result = consolidated(report(), context({ draxtonCostsByMonth: ext ? { '2026-10': { basis: [], sourceHash: 'pending', ...ext } } : {} }));
    assert.equal(result.month.income, 220); assert.equal(result.month.cost, null);
    assert.equal(result.month.margin, null); assert.equal(result.month.afterPersonal, null);
    assert.equal(result.month.marginPct, null); assert.equal(result.month.afterPersonalMarginPct, null); assert.equal(result.month.state, 'PENDIENTE');
    assert.equal(result.draxtonGroup.cost, null); assert.equal(result.ioTelecom.margin, 80);
  }
});

test('cero externo documentado REAL es válido y puede sustituir coste legado desconocido', () => {
  const r = report(); Object.assign(selected(r).products[2], { cost: null, rawCost: null, pending: true, status: 'PENDIENTE' });
  const result = consolidated(r, context({ draxtonCostsByMonth: { '2026-10': { externalCost: 0, state: 'REAL', basis: [], sourceHash: 'real-zero' } } }));
  assert.equal(result.month.cost, 30); assert.equal(result.month.margin, 190); assert.equal(result.month.state, 'REAL');
});

test('coste crítico desconocido mantiene null aunque otros productos sí tienen estimación', () => {
  for (const patch of [{ cost: null }, { cost: 20, rawCost: null }, { cost: 20, criticalUnknownCost: true }, { cost: 0, pending: true, status: 'PENDIENTE' }]) {
    const r = report(); Object.assign(selected(r).products[0], patch); selected(r).products[1].estimatedCost = 3;
    const result = consolidated(r); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.state, 'PENDIENTE');
  }
});

test('abono canónico negativo reduce el coste conocido aunque otra obligación siga pendiente', () => {
  const r = report(), m = selected(r);
  m.products = [product('Aire Networks', 1000, 100), product('Sheetgo', 0, -20), product('Otros', 0, 0, { pending: true, status: 'PENDIENTE' })];
  const extra = context(); extra.draxtonCostsByMonth['2026-10'].externalCost = 0;
  const result = consolidated(r, extra);
  assert.equal(result.month.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.state, 'PENDIENTE');
  assert.equal(result.month.knownCost, 80); assert.equal(result.month.provisionalMargin, 920);
  assert.equal(result.month.afterPersonalProvisional, 910); assert.equal(result.month.provisionalMarginPct, 92);
});

test('bolsa desconocida no se inventa: conserva margen económico conocido pero después queda null', () => {
  const r = report(); selected(r).imputaciones.totals.poolCents = null;
  const result = consolidated(r); assert.equal(result.month.personalPool, null); assert.equal(result.month.cost, 70);
  assert.equal(result.month.margin, 150); assert.equal(result.month.afterPersonal, null); assert.equal(result.month.state, 'PENDIENTE');
});

test('noviembre incompleto usa sólo ingreso canónico y no añade ingreso firmado del módulo', () => {
  const r = report({ period: '2026-11', comparison: [{ contractedIncome: 24048.07 }, { contractedIncome: 4381.75 }, { contractedIncome: 6429.04 }] });
  const m = selected(r); m.products = [product('Aire Networks', 26670.94, 100, { estimatedCost: 20, pending: true }), product('Servicios IT', 425.48, 0, { forecastIncome: 24048.07, contractedIncome: 24048.07, pending: true }), product('Draxton telecomunicaciones', 0, 0, { estimatedCost: 4796.14, pending: true })];
  const extra = context(); Object.assign(extra.draxtonCostsByMonth['2026-11'], { externalCost: 5000, state: 'ESTIMADO', contractIncome: 28429.82 });
  const result = consolidated(r, extra);
  assert.equal(result.month.income, 27096.42); assert.equal(result.draxtonGroup.income, 425.48);
  assert.equal(result.month.cost, 9916.14); assert.equal(result.month.margin, 17180.28); assert.equal(result.month.state, 'ESTIMADO');
});

test('octubre agregado canónico mantiene ingreso y calcula sin objetivo porcentual impuesto', () => {
  const r = report(); const m = selected(r);
  m.products = [product('Aire Networks', 32216.44, 11199.07, { estimatedCost: 10185.32, pending: true }), product('Servicios IT', 25521.97, 0, { pending: true }), product('Draxton telecomunicaciones', 6429.04, 3741.95, { estimatedCost: 1054.19, pending: true })];
  const extra = context(); Object.assign(extra.draxtonCostsByMonth['2026-10'], { externalCost: 10000, state: 'ESTIMADO' });
  const result = consolidated(r, extra);
  assert.equal(result.month.income, 64167.45); assert.equal(result.month.cost, 36180.53);
  assert.equal(result.draxtonGroup.income, 31951.01); assert.equal(result.draxtonGroup.cost, 14796.14);
  assert.equal(result.month.margin, 27986.92); assert.equal(result.month.marginPct, money(27986.92 / 64167.45 * 100));
  assert.equal(result.month.state, 'ESTIMADO'); assert.notEqual(result.month.marginPct, 23);
});

test('IT conocido ajeno pasa a IO y su coste desconocido no invalida margen propio de Draxton', () => {
  const r = report({ contracts: [{ product: 'Servicios IT', clientCode: 'SYNTH-NON-DRAXTON', clientName: 'Cliente sintético ajeno', income: 70, cost: 0, hasCost: false, pendingCost: true }] });
  const result = consolidated(r);
  assert.equal(result.draxtonGroup.income, 50); assert.equal(result.ioTelecom.income, 170); assert.equal(result.month.income, 220);
  assert.equal(result.draxtonGroup.cost, 50); assert.equal(result.draxtonGroup.margin, 0); assert.equal(result.month.cost, null);
  assert(result.ioTelecom.gaps.includes('PRODUCT_COST_PENDING:Servicios IT')); assert.equal(result.month.state, 'PENDIENTE');
  assert(result.draxtonGroup.sourceBasis.includes('SERVICIOS_IT_SCOPE:DRAXTON_IDENTIFIED_MONTHLY_CONTRACTS_ONLY'));
});

test('cliente IT Draxton identificado por cliente o vínculo documental GGCC es compatible', () => {
  for (const linked of [false, true]) {
    const r = report({ contracts: [{ product: 'Servicios IT', clientCode: 'SYNTH-DRAXTON', clientName: linked ? 'Cliente sin identificar' : 'DRAXTON sintético', ggccId: linked ? 'SYNTH-G' : null, income: 70, cost: 30 }] });
    const extra = context({ ggcc: linked ? [{ id: 'SYNTH-G', codigoContrato: 'DRX-SYNTH', titulo: 'Mantenimiento Draxton' }] : [] });
    assert.equal(consolidated(r, extra).month.cost, 70);
  }
});

test('anual e YTD suman meses correctos con bolsa una vez por mes', () => {
  const result = consolidated(); assert.equal(Object.keys(result.byMonth).length, 12);
  assert.equal(result.ytd.income, 2200); assert.equal(result.ytd.cost, 700); assert.equal(result.ytd.personalPool, 100); assert.equal(result.ytd.afterPersonal, 1400);
  assert.equal(result.annual.income, 2640); assert.equal(result.annual.cost, 840); assert.equal(result.annual.personalPool, 120); assert.equal(result.annual.afterPersonal, 1680);
});

test('ingreso cero y margen negativo no fabrican porcentaje ni recortan pérdidas', () => {
  const r = report(); selected(r).products.forEach((p: any) => { p.income = 0; });
  const result = consolidated(r); assert.equal(result.month.income, 0); assert.equal(result.month.margin, -70);
  assert.equal(result.month.marginPct, null); assert.equal(result.month.afterPersonalMarginPct, null);
  selected(r).products[0].income = 10;
  const loss = consolidated(r); assert.equal(loss.month.marginPct, -600); assert.equal(loss.month.afterPersonalMarginPct, -700);
});

test('staging privado ausente o vacío no añade consolidado ni cambia modo contratado', () => {
  for (const extra of [{}, { imputacionesByMonth: {} }, { imputacionesByMonth: [] }, { draxtonCostsByMonth: context().draxtonCostsByMonth }]) assert.equal(buildConsolidatedPersonal(report(), extra), undefined);
  assert.equal(buildConsolidatedPersonal(report({ mode: 'contratado' }), context()), undefined);
});

test('hashes privados completos no exponen empleado, documento, importe individual ni fingerprints originales', () => {
  const result = consolidated(); const text = JSON.stringify(result);
  assert(!text.includes('SYNTH-PRIVATE-EMPLOYEE')); assert(!text.includes('SYNTH-PRIVATE-DOC')); assert(!text.includes('private-2026-10')); assert(!text.includes('monthlyCostCents'));
  assert.deepEqual(Object.keys(result.sourcePrivate).sort(), ['area5Hash', 'draxtonCostsHash', 'draxtonPersonalHash', 'imputacionesHash']);
  Object.values(result.sourcePrivate).forEach(h => assert.match(h, /^[a-f0-9]{64}$/));
  const extra = context(); extra.imputacionesByMonth['2026-10'].costs[0].monthlyCostCents = '4000';
  assert.notEqual(consolidated(report(), extra).sourceHash, result.sourceHash);
});

test('identidad nativa cambia con coste externo, documento y fuente privada; legacy sin staging queda intacto', () => {
  const input = { contracts: [], lines: [], costs: [], rules: [], decisions: [] };
  const baseline = { engine: RENTABILIDAD_ENGINE_VERSION, contracts: [], lines: [], costs: [], rules: [], decisions: [], invoices: [], ggcc: [], series: [] };
  const legacy = hash(Object.fromEntries(Object.entries(baseline).sort(([a], [b]) => a.localeCompare(b))));
  assert.equal(economicSourceHash(input, {}), legacy);
  assert.equal(economicSourceHash(input, { imputacionesByMonth: {} }), legacy);
  assert.equal(economicSourceHash(input, { draxtonCostsByMonth: context().draxtonCostsByMonth }), legacy);
  const extra = context(); const initial = economicSourceHash(input, extra); assert.notEqual(initial, legacy);
  extra.draxtonCostsByMonth['2026-10'].externalCost = 41; assert.notEqual(economicSourceHash(input, extra), initial);
  extra.draxtonCostsByMonth['2026-10'].externalCost = 40; extra.draxtonCostsByMonth['2026-10'].sourceHash = 'changed-document';
  assert.notEqual(economicSourceHash(input, extra), initial);
  extra.draxtonCostsByMonth['2026-10'].sourceHash = 'private-draxton-2026-10'; extra.imputacionesByMonth['2026-10'].costs[0].monthlyCostCents = '4000';
  assert.notEqual(economicSourceHash(input, extra), initial);
});

function input() {
  return {
    contracts: [
      { contractCode: 'SYNTH-IO', clientCode: 'SYNTH-IO-C', clientName: 'Cliente IO sintético', provider: 'IO', product: 'Servicios IO sin coste de proveedor', tariff: 'SERVICIO GENERAL', active: true, startDate: '2026-01-01', endDate: null, price: 100, periodMonths: 1 },
      { contractCode: 'SYNTH-IT', clientCode: 'SYNTH-DRX-C', clientName: 'DRAXTON sintético', provider: 'IO', tariff: 'MANTENIMIENTO INFORMÁTICO GENERAL', description: 'ORDEN SYNTH-IT-G', active: true, startDate: '2026-01-01', endDate: null, price: 50, periodMonths: 1 },
    ],
    lines: [{ contractCode: 'SYNTH-IO', clientCode: 'SYNTH-IO-C', date: '2026-10-01', month: '2026-10', concept: 'Cuota', baseAmount: 100 }, { contractCode: 'SYNTH-IT', clientCode: 'SYNTH-DRX-C', date: '2026-10-01', month: '2026-10', concept: 'Cuota', baseAmount: 50 }],
    costs: [], rules: [], references: [], decisions: [],
  };
}
function integrationExtra() {
  const extra = context({ ggcc: [{ id: 'SYNTH-IT-G', codigoContrato: 'SYNTH-IT-G', titulo: 'Mantenimiento Draxton sintético', personalAsignado: [{ id: 'SYNTH-ASSIGNMENT', empleadoId: 'SYNTH-PRIVATE-EMPLOYEE', activo: true, fechaInicio: '2026-01-01', porcentajeDedicacion: 100, empleado: { nominas: [{ anio: 2026, mes: 10, costeTotalEmpresa: 30, gastosDesplazamiento: 0 }] } }] }] });
  extra.imputacionesByMonth = Object.fromEntries(months.map(m => [m, { fingerprint: `private-${m}`, config: { effectiveFrom: '2026-01', revenueWeight: 50, contractsWeight: 50, scope: { telecomIO: true, internetDraxton: true }, people: [{ employeeId: 'SYNTH-POOL-EMPLOYEE', classification: 'CLIENTES', clientsPercentage: 100, monthlyCostCents: null }] }, costs: [{ employeeId: 'SYNTH-POOL-EMPLOYEE', monthlyCostCents: '1000', costSource: 'AREA5', percentageDraxton: 0, estimated: true, costBasis: 'ESTIMATED_AREA5' }] }]));
  return extra;
}

test('integración calculateReport conserva resumen y nómina legados pero añade reemplazo staging y DTO después de bolsa', () => {
  const result = calculateReport(input(), '2026-10', 'real', integrationExtra());
  assert.equal(result.summary.month.income, 150); assert.equal(result.summary.month.cost, 30);
  assert.equal(result.products.find((p: any) => p.product === 'Servicios IT').cost, 30);
  assert.equal(result.consolidated.month.income, 150); assert.equal(result.consolidated.month.cost, 40);
  assert.equal(result.consolidated.month.margin, 110); assert.equal(result.consolidated.month.personalPool, 10);
  assert.equal(result.consolidated.month.afterPersonal, 100); assert.equal(result.consolidated.month.state, 'ESTIMADO');
  assert.equal(result.summary.consolidated.afterPersonal, 100);
  assert.equal(result.imputaciones.totals.poolCents, '1000'); assert.equal(result.imputaciones.totals.afterPersonalCents, '10000');
  assert.equal(result.imputaciones.state, 'ESTIMADO'); assert.equal(result.imputaciones.scopeTotals.incomeCents, '10000');
  assert(!JSON.stringify(result.consolidated).includes('SYNTH-PRIVATE-EMPLOYEE'));
});

test('calculateReport legacy no publica campos nuevos y contratado elimina métricas facturadas sin mutar original', () => {
  const legacy = calculateReport(input(), '2026-10', 'real', {}); assert(!('consolidated' in legacy)); assert(!('consolidated' in legacy.summary));
  const empty = calculateReport(input(), '2026-10', 'real', { imputacionesByMonth: {} }); assert(!('consolidated' in empty));
  assert.equal(legacy.controls.sourceHash, empty.controls.sourceHash);
  const real = calculateReport(input(), '2026-10', 'real', integrationExtra());
  const signed = applyReportMode(real, 'contratado'); assert.equal(signed.mode, 'contratado'); assert(!('consolidated' in signed));
  for (const key of ['consolidated', 'ioTelecom', 'draxtonGroup', 'consolidatedAnnual', 'consolidatedYtd']) assert(!(key in signed.summary));
  assert(real.consolidated); assert(real.summary.consolidated);
  assert(!('consolidated' in calculateReport(input(), '2026-10', 'contratado', integrationExtra())));
});

// Partial-known DTO contract: full metrics never inherit an incomplete cost lower bound.
test('v3 pendiente genérico conserva coste REAL positivo conocido sin afirmar cobertura completa', () => {
  const r = report(); Object.assign(selected(r).products[0], { rawCost: 100, cost: 999, rawEstimatedCost: 0, pending: true, status: 'PENDIENTE' });
  const result = consolidated(r); const io = result.ioTelecom;
  assert.equal(result.engine, CONSOLIDADO_PERSONAL_ENGINE);
  assert.equal(io.income, 100); assert.equal(io.knownCost, 100);
  assert.equal(io.cost, null); assert.equal(io.margin, null); assert.equal(io.marginPct, null);
  assert.equal(io.state, 'PENDIENTE'); assert.deepEqual(io.gaps, ['PRODUCT_COST_PENDING:Aire Networks']);
  assert.equal(result.month.knownCost, 150); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null);
  assert.equal(result.month.provisionalMargin, 70); assert.equal(result.month.provisionalMarginPct, money(70 / 220 * 100));
  assert.equal(result.month.afterPersonalProvisional, 60); assert.equal(result.month.afterPersonalProvisionalMarginPct, money(60 / 220 * 100));
  assert.equal(result.month.afterPersonal, null); assert.equal(result.month.afterPersonalMarginPct, null);
  assert(result.month.sourceBasis.includes('PROVISIONAL_MARGIN:KNOWN_COSTS_ONLY_INCOMPLETE_UPPER_LIMIT'));
});

test('cada fragmento raw conocido positivo se conserva aunque otro sea desconocido', () => {
  for (const patch of [
    { rawCost: null, rawEstimatedCost: 7, cost: 999, estimatedCost: 999, expected: 7 },
    { rawCost: 100, rawEstimatedCost: null, estimatedCost: 999, expected: 100 },
    { rawCost: 100, rawEstimatedCost: 7, criticalUnknownCost: true, expected: 107 },
    { rawCost: 100, rawEstimatedCost: 7, costKnown: false, expected: 107 },
  ]) {
    const r = report(); Object.assign(selected(r).products[0], patch);
    const result = consolidated(r); assert.equal(result.ioTelecom.knownCost, patch.expected);
    assert.equal(result.ioTelecom.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.state, 'PENDIENTE');
    assert.equal(result.month.knownCost, patch.expected + 50);
    assert(result.ioTelecom.gaps.includes('PRODUCT_COST_PENDING:Aire Networks'));
  }
});

test('Otros cero sin cobertura conserva brecha y lower bound cero, nunca coste completo cero', () => {
  const r = report(); selected(r).products = [product('Otros', 80, 0, { rawCost: 0, rawEstimatedCost: 0, pending: true, status: 'PENDIENTE' })];
  const result = consolidated(r); const io = result.ioTelecom;
  assert.equal(io.knownCost, 0); assert.equal(io.cost, null); assert.equal(io.margin, null); assert.equal(io.marginPct, null);
  assert.equal(io.provisionalMargin, 80); assert.equal(io.provisionalMarginPct, 100);
  assert.equal(io.state, 'PENDIENTE'); assert.deepEqual(io.gaps, ['PRODUCT_COST_PENDING:Otros']);
  assert.equal(result.month.cost, null); assert.equal(result.month.knownCost, 40);
});

test('cero documentado no elimina brechas de otro producto ni acredita coste cero global', () => {
  const r = report(); selected(r).products = [product('Servicios IO sin coste de proveedor', 50, 0, { pending: true }), product('Otros', 30, null, { pending: true })];
  const io = consolidated(r).ioTelecom;
  assert.equal(io.knownCost, 0); assert.equal(io.cost, null); assert.deepEqual(io.gaps, ['PRODUCT_COST_PENDING:Otros']);
  assert.equal(io.margin, null); assert.equal(io.state, 'PENDIENTE');
  selected(r).products = [product('Otros', 80, 0, { pending: true, costKnown: true })];
  const complete = consolidated(r).ioTelecom;
  assert.equal(complete.cost, 0); assert.equal(complete.knownCost, 0); assert.equal(complete.margin, 80); assert.deepEqual(complete.gaps, []);
});

test('IT externo crítico desconocido permite costes parciales pero ningún margen provisional global', () => {
  for (const ext of [undefined, { externalCost: null, state: 'PENDIENTE' }, { externalCost: 0, state: 'PENDIENTE' }, { externalCost: -1, state: 'REAL' }]) {
    const extra = context({ draxtonCostsByMonth: ext ? { '2026-10': { basis: ['SYNTH-PRIVATE-DOC'], sourceHash: 'pending', ...ext } } : {} });
    const result = consolidated(report(), extra);
    assert.equal(result.month.knownCost, 30); assert.equal(result.draxtonGroup.knownCost, 10);
    for (const m of [result.month, result.draxtonGroup, result.ytd, result.annual]) {
      assert.equal(m.cost, null); assert.equal(m.margin, null); assert.equal(m.provisionalMargin, null); assert.equal(m.provisionalMarginPct, null);
      assert.equal(m.afterPersonalProvisional, null); assert.equal(m.afterPersonalProvisionalMarginPct, null);
      assert.equal(m.state, 'PENDIENTE'); assert(m.gaps.includes('DRAXTON_EXTERNAL_COST_PENDING'));
    }
    assert.equal(result.ioTelecom.provisionalMargin, 80);
  }
});

test('IT ajeno identificado conserva sólo su coste contractual, no el agregado legado de producto', () => {
  const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-CUSTOMER', income: 70, cost: 30 }] });
  Object.assign(selected(r).products[2], { rawCost: 999, rawEstimatedCost: 777 });
  const result = consolidated(r);
  assert.equal(result.draxtonGroup.income, 50); assert.equal(result.draxtonGroup.knownCost, 50);
  assert.equal(result.ioTelecom.income, 170); assert.equal(result.ioTelecom.knownCost, 50);
  assert.equal(result.month.knownCost, 100); assert.equal(result.month.cost, 100); assert.equal(result.month.margin, 120);
  assert.deepEqual(result.month.gaps, []);
  assert(!JSON.stringify(result).includes('SYNTH-PRIVATE-CUSTOMER'));
});

test('IT ajeno registrado con ingreso y costes de mes cero no invalida alcance externo', () => {
  const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'DRAXTON sintético', income: 70, cost: 30 }, { product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-CUSTOMER', ggccId: 'SYNTH-PRIVATE-GGCC', rawIncome: 0, income: 999, rawCost: 0, cost: 999, rawEstimatedCost: 0, pending: true, pendingCost: true }] });
  const result = consolidated(r, context({ ggcc: [{ id: 'SYNTH-PRIVATE-GGCC', titulo: 'SYNTH-PRIVATE-TITLE' }] }));
  assert.equal(result.month.cost, 70); assert.equal(result.month.margin, 150); assert.equal(result.month.state, 'REAL');
  assert(!result.draxtonGroup.gaps.includes('SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN'));
  assert(!result.draxtonGroup.sourceBasis.includes('SERVICIOS_IT_NON_DRAXTON:EXTERNAL_COST_SCOPE_UNKNOWN'));
});

test('IT ajeno con ingreso, coste o estimación no cero sin reconciliar sigue invalidando alcance global', () => {
  for (const patch of [{ income: 1 }, { cost: 1 }, { estimatedCost: 1 }, { income: -1 }, { cost: -1 }]) {
    const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-CUSTOMER', income: 0, cost: 0, estimatedCost: 0, ...patch }] });
    const m = consolidated(r).month;
    assert.equal(m.cost, null); assert.equal(m.margin, null); assert.equal(m.provisionalMargin, null); assert.equal(m.state, 'PENDIENTE');
    assert(m.gaps.includes('SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN'));
  }
});

test('brechas siempre usan etiquetas canónicas públicas incluso con nombres de producto privados', () => {
  const r = report(); selected(r).products.push(product('SYNTH-PRIVATE-EMPLOYEE-DOC-CUSTOMER', 1, null, { pending: true }));
  const extra = context(); extra.draxtonCostsByMonth['2026-10'].basis.push('SYNTH-PRIVATE-BASIS-LOCATION');
  const result = consolidated(r, extra); const text = JSON.stringify(result);
  for (const privateText of ['SYNTH-PRIVATE-EMPLOYEE-DOC-CUSTOMER', 'SYNTH-PRIVATE-DOC', 'SYNTH-PRIVATE-EMPLOYEE']) assert(!text.includes(privateText));
  assert(result.month.gaps.includes('PRODUCT_COST_PENDING:Otros'));
  assert(result.ioTelecom.sourceBasis.includes('REPORT_CANONICAL:IO_CANONICAL_EXCLUDING_SERVICIOS_IT_AND_DRAXTON_INTERNET'));
  assert(!result.ioTelecom.sourceBasis.includes('REPORT_CANONICAL:IO_TELECOM'));
});

test('ingreso desconocido nunca se sustituye por cero ni genera margen sobre costes conocidos', () => {
  const r = report(); Object.assign(selected(r).products[0], { rawIncome: null, income: 999, rawCost: 100, pending: true });
  const result = consolidated(r);
  for (const m of [result.ioTelecom, result.month, result.ytd, result.annual]) {
    assert.equal(m.income, null); assert.equal(m.margin, null); assert.equal(m.marginPct, null); assert.equal(m.provisionalMargin, null); assert.equal(m.provisionalMarginPct, null);
    assert.equal(m.afterPersonalProvisional, null); assert.equal(m.state, 'PENDIENTE');
    assert(m.gaps.includes('PRODUCT_INCOME_PENDING:Aire Networks'));
  }
  assert.equal(result.ioTelecom.knownCost, 100);
});

test('YTD y anual suman lower bound y bolsa una vez, propagan brechas y no completan márgenes', () => {
  const r = report(); Object.assign(selected(r).products[0], { rawCost: 100, pending: true, status: 'PENDIENTE' });
  const result = consolidated(r);
  assert.equal(result.ytd.knownCost, 780); assert.equal(result.annual.knownCost, 920);
  assert.equal(result.ytd.provisionalMargin, 1420); assert.equal(result.annual.provisionalMargin, 1720);
  assert.equal(result.ytd.afterPersonalProvisional, 1320); assert.equal(result.annual.afterPersonalProvisional, 1600);
  for (const m of [result.ytd, result.annual]) { assert.equal(m.cost, null); assert.equal(m.margin, null); assert.equal(m.afterPersonal, null); assert.equal(m.state, 'PENDIENTE'); assert(m.gaps.includes('PRODUCT_COST_PENDING:Aire Networks')); }
});

test('provisional negativo no se recorta y porcentaje con ingreso cero sigue null, sin objetivo 23', () => {
  const r = report(); selected(r).products.forEach((p: any) => { p.income = 0; });
  Object.assign(selected(r).products[0], { rawCost: 100, pending: true });
  const zero = consolidated(r).month;
  assert.equal(zero.provisionalMargin, -150); assert.equal(zero.afterPersonalProvisional, -160);
  assert.equal(zero.provisionalMarginPct, null); assert.equal(zero.afterPersonalProvisionalMarginPct, null);
  selected(r).products[0].income = 10;
  const loss = consolidated(r).month;
  assert.equal(loss.provisionalMarginPct, -1400); assert.equal(loss.afterPersonalProvisionalMarginPct, -1500);
  assert.notEqual(loss.provisionalMarginPct, 23); assert.equal(loss.margin, null); assert.equal(loss.state, 'PENDIENTE');
});

test('bolsa desconocida mantiene provisional económico pero bloquea después y declara brecha pública', () => {
  const r = report(); Object.assign(selected(r).products[0], { rawCost: 100, pending: true }); selected(r).imputaciones.totals.poolCents = null;
  const result = consolidated(r);
  assert.equal(result.month.provisionalMargin, 70); assert.equal(result.month.afterPersonalProvisional, null);
  assert.equal(result.month.afterPersonalProvisionalMarginPct, null); assert(result.month.gaps.includes('PERSONAL_POOL_PENDING'));
  assert.equal(result.ytd.afterPersonalProvisional, null); assert.equal(result.annual.afterPersonalProvisional, null);
});

test('DTO y hash incluyen lower bounds y brechas sin cambiar identidad privada ni gating legacy', () => {
  const r = report(); Object.assign(selected(r).products[0], { rawCost: 100, pending: true });
  const initial = consolidated(r); const privateIdentity = initial.sourcePrivate;
  selected(r).products[0].rawCost = 101;
  const costChanged = consolidated(r); assert.notEqual(costChanged.sourceHash, initial.sourceHash); assert.deepEqual(costChanged.sourcePrivate, privateIdentity);
  selected(r).products[0].rawCost = 100; selected(r).products[0].costKnown = true;
  const covered = consolidated(r); assert.equal(covered.month.knownCost, initial.month.knownCost); assert.notEqual(covered.sourceHash, initial.sourceHash);
  assert.deepEqual(covered.month.gaps, []); assert.equal(covered.month.margin, 70);
  for (const m of [covered.month, covered.ioTelecom, covered.draxtonGroup, covered.ytd, covered.annual, ...Object.values(covered.byMonth)]) {
    for (const key of ['knownCost', 'provisionalMargin', 'provisionalMarginPct', 'afterPersonalProvisional', 'afterPersonalProvisionalMarginPct', 'gaps']) assert(key in m);
  }
  assert.equal(buildConsolidatedPersonal(r, {}), undefined); assert.equal(buildConsolidatedPersonal({ ...r, mode: 'contratado' }, context()), undefined);
});


test('octubre particiona siete contratos: total canónico intacto, IT ajeno 425,48 en IO y grupo Draxton real', () => {
  const r = report(); const m = selected(r);
  m.products = [product('Aire Networks', 32216.44, 11199.07, { estimatedCost: 10185.32, pending: true }), product('Servicios IT', 25521.97, 0, { pending: true }), product('Draxton telecomunicaciones', 6429.04, 3741.95, { estimatedCost: 1054.19, pending: true })];
  const monthlyContracts = [
    { product: 'Servicios IT', clientName: 'DRAXTON sintético A', income: 10000, cost: 999 },
    { product: 'Servicios IT', clientName: 'DRAXTON sintético A', income: 3000, cost: 999 },
    { product: 'Servicios IT', clientName: 'DRAXTON sintético A', income: 2379.08, cost: 999 },
    { product: 'Servicios IT', clientName: 'DRAXTON sintético B', income: 5000, cost: 999 },
    { product: 'Servicios IT', clientName: 'DRAXTON sintético B', income: 4717.41, cost: 999 },
    { product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-AJENO', income: 425.48, rawIncome: 425.48, cost: 0, rawCost: 0, rawEstimatedCost: 0, hasCost: false, pendingCost: true },
    { product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-DORMANT', income: 0, cost: 0, pendingCost: true },
  ];
  const extra = context({ consolidadoContractsByMonth: { '2026-10': monthlyContracts } });
  extra.draxtonCostsByMonth['2026-10'].externalCost = 10000; extra.draxtonCostsByMonth['2026-10'].state = 'ESTIMADO';
  const result = consolidated(r, extra);
  assert.equal(result.month.income, 64167.45);
  assert.equal(result.draxtonGroup.income, 31525.53); assert.equal(result.ioTelecom.income, 32641.92);
  assert.equal(money(result.ioTelecom.income! + result.draxtonGroup.income!), result.month.income);
  assert.equal(result.draxtonGroup.cost, 14796.14); assert.equal(result.draxtonGroup.margin, 16729.39); assert.equal(result.draxtonGroup.state, 'ESTIMADO');
  assert.equal(result.ioTelecom.cost, null); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.state, 'PENDIENTE');
  assert.equal(result.month.knownCost, 36180.53); assert.equal(result.month.provisionalMargin, 27986.92);
  assert.equal(result.month.afterPersonalProvisional, 27976.92);
  assert(result.ioTelecom.gaps.includes('PRODUCT_COST_PENDING:Servicios IT'));
  assert(!result.month.gaps.includes('SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN'));
  assert.notEqual(result.month.provisionalMarginPct, 23);
  assert(!JSON.stringify(result).includes('SYNTH-PRIVATE-AJENO'));
});

test('noviembre sólo ingreso IT ajeno mantiene total 27k y no atribuye 425,48 a Draxton', () => {
  const r = report({ period: '2026-11' }); const m = selected(r);
  m.products = [product('Aire Networks', 26670.94, 100, { estimatedCost: 20, pending: true }), product('Servicios IT', 425.48, 0, { pending: true }), product('Draxton telecomunicaciones', 0, 0, { estimatedCost: 4796.14, pending: true })];
  const extra = context({ consolidadoContractsByMonth: { '2026-11': [{ product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-AJENO', income: 425.48, cost: 0, hasCost: false, pendingCost: true }] } });
  extra.draxtonCostsByMonth['2026-11'].externalCost = 5000; extra.draxtonCostsByMonth['2026-11'].state = 'ESTIMADO';
  m.draxtonBilling = { expected: true, sourceLineCount: 0 };
  const result = consolidated(r, extra);
  assert.equal(result.month.income, 27096.42); assert.equal(result.ioTelecom.income, 27096.42); assert.equal(result.draxtonGroup.income, 0);
  assert.equal(result.draxtonGroup.cost, 9796.14); assert.equal(result.draxtonGroup.margin, null);
  assert.equal(result.draxtonGroup.marginPct, null); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null);
  assert.equal(result.month.knownCost, 9916.14); assert.equal(result.month.provisionalMargin, null);
  assert.equal(result.month.afterPersonalProvisional, null); assert.equal(result.month.billingPending, true);
  assert.equal(result.month.billingMessage, 'Mes abierto: falta facturación de Draxton');
  assert.equal(result.ioTelecom.personalPool, null); assert.equal(result.draxtonGroup.personalPool, null);
  assert.equal(result.month.state, 'PENDIENTE'); assert(result.month.gaps.includes('PRODUCT_COST_PENDING:Servicios IT'));
});

test('IT ajeno estimado o pendiente conserva fragmentos sin publicar cobertura REAL', () => {
  for (const patch of [{ cost: 100, pendingCost: true }, { cost: 100, estimatedCost: 7 }, { cost: 100, status: 'ESTIMADO' }]) {
    const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'SYNTH-PRIVATE-CUSTOMER', income: 70, estimatedCost: 0, ...patch }] });
    const result = consolidated(r);
    assert.equal(result.draxtonGroup.income, 50); assert.equal(result.draxtonGroup.cost, 50); assert.equal(result.draxtonGroup.margin, 0);
    assert.equal(result.ioTelecom.cost, null); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.state, 'PENDIENTE');
    assert.equal(result.month.knownCost, 70 + patch.cost + (patch.estimatedCost ?? 0));
    assert.equal(result.month.provisionalMargin, money(220 - result.month.knownCost!));
    assert(result.ioTelecom.gaps.includes('PRODUCT_COST_PENDING:Servicios IT'));
  }
});

test('sin contratos mensuales no se atribuye todo IT a Draxton ni se pierde ingreso canónico', () => {
  const r = report(); r.monthly.forEach((m: any) => { delete m.contracts; });
  const result = consolidated(r);
  assert.equal(result.month.income, 220); assert.equal(result.ioTelecom.income, 170); assert.equal(result.draxtonGroup.income, 50);
  assert.equal(result.month.cost, null); assert.equal(result.month.provisionalMargin, null); assert.equal(result.month.state, 'PENDIENTE');
  assert(result.ioTelecom.gaps.includes('SERVICIOS_IT_INCOME_RECONCILIATION_PENDING'));
  assert.equal(result.draxtonGroup.cost, 50); assert.equal(result.draxtonGroup.margin, 0);
});

test('delta IT no reconciliado queda exclusivamente en IO y bloquea margen consolidado', () => {
  const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'DRAXTON sintético', income: 60, cost: 999 }] });
  const result = consolidated(r);
  assert.equal(result.month.income, 220); assert.equal(result.draxtonGroup.income, 110); assert.equal(result.ioTelecom.income, 110);
  assert.equal(result.draxtonGroup.cost, 50); assert.equal(result.draxtonGroup.margin, 60);
  assert.equal(result.ioTelecom.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.provisionalMargin, null);
  assert(result.ioTelecom.gaps.includes('SERVICIOS_IT_INCOME_RECONCILIATION_PENDING'));
  assert(!result.draxtonGroup.gaps.includes('SERVICIOS_IT_INCOME_RECONCILIATION_PENDING'));
});

test('identidad IT opaca con ingreso y costes cero no crea brecha; activa no se presume Draxton', () => {
  const r = report(); selected(r).contracts.push({ product: 'Servicios IT', clientName: 'Cliente sin identificar', ggccId: 'SYNTH-UNKNOWN', income: 0, cost: 0, pendingCost: true });
  const zero = consolidated(r); assert.equal(zero.month.cost, 70); assert.deepEqual(zero.month.gaps, []);
  selected(r).contracts[0] = { product: 'Servicios IT', clientName: 'Cliente sin identificar', ggccId: 'SYNTH-UNKNOWN', income: 70, cost: 100 };
  const unknown = consolidated(r);
  assert.equal(unknown.draxtonGroup.income, 50); assert.equal(unknown.ioTelecom.income, 170); assert.equal(unknown.month.income, 220);
  assert.equal(unknown.month.cost, null); assert.equal(unknown.month.provisionalMargin, null); assert.equal(unknown.month.knownCost, 70);
  assert(unknown.ioTelecom.gaps.includes('SERVICIOS_IT_EXTERNAL_COST_SCOPE_UNKNOWN'));
});

test('exceso atribuido de IT nunca produce grupo financiero falso ni altera total canónico', () => {
  const r = report({ contracts: [{ product: 'Servicios IT', clientName: 'DRAXTON sintético', income: 80, cost: 999 }] });
  const result = consolidated(r);
  assert.equal(result.month.income, 220); assert.equal(result.month.cost, null); assert.equal(result.month.margin, null);
  assert.equal(result.month.provisionalMargin, null); assert.equal(result.draxtonGroup.income, null);
  assert.equal(result.draxtonGroup.margin, null); assert.equal(result.draxtonGroup.provisionalMargin, null);
  assert.equal(result.month.state, 'PENDIENTE'); assert(result.month.gaps.includes('SERVICIOS_IT_INCOME_RECONCILIATION_PENDING'));
});


test('knownExternalCost conserva proveedor conocido con nómina externa pendiente sin habilitar margen', () => {
  const extra = context({ draxtonCostsByMonth: { '2026-10': { externalCost: null, knownExternalCost: 125, state: 'PENDIENTE', basis: ['SYNTH-PRIVATE-DOC'], sourceHash: 'partial' } } });
  const result = consolidated(report(), extra);
  assert.equal(result.draxtonGroup.knownCost, 135); assert.equal(result.month.knownCost, 155);
  assert.equal(result.month.cost, null); assert.equal(result.month.margin, null); assert.equal(result.month.provisionalMargin, null);
  assert.equal(result.month.afterPersonalProvisional, null); assert.equal(result.month.state, 'PENDIENTE');
  assert(result.month.gaps.includes('DRAXTON_EXTERNAL_COST_PENDING'));
  for (const invalid of [null, -1, NaN]) {
    extra.draxtonCostsByMonth['2026-10'].knownExternalCost = invalid;
    assert.equal(consolidated(report(), extra).month.knownCost, 30);
  }
  extra.draxtonCostsByMonth['2026-10'] = { externalCost: 40, knownExternalCost: 999, state: 'REAL', basis: [], sourceHash: 'complete' };
  const complete = consolidated(report(), extra); assert.equal(complete.month.knownCost, 70); assert.equal(complete.month.cost, 70);
});
