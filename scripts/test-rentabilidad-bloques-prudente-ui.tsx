import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import * as XLSX from 'xlsx';
import type { BusinessBlockMetric, BusinessBlockPeriod, BusinessBlocksReport } from '../app/admin/rentabilidad/BloquesNegocio';
import { summaryMoney } from '../app/admin/rentabilidad/summary-format';

// SYNTHETIC_FIXTURE_ONLY: SSR real y XLSX en memoria; sin HTTP, DB, datos reales,
// empleados, credenciales, usuarios, navegador, capturas, escritura de libros ni build.
const root = path.resolve(__dirname, '..');
const nativeRequire = createRequire(path.join(root, 'package.json'));
function loadUi() {
  const cache = new Map<string, any>();
  function load(file: string): any {
    const absolute = path.resolve(root, file);
    assert.ok(!absolute.includes('/lib/rentabilidad/'), 'No cargar motor ni lector en pruebas de UI');
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} as any };
    cache.set(absolute, module);
    const code = ts.transpileModule(readFileSync(absolute, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(code, {
      module, exports: module.exports,
      require(name: string) {
        if (name === 'react') return React;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === 'xlsx') return nativeRequire(name);
        if (/MayoristaEditor|InstallationMaterialPanel|ServiceDevengo|PersonalLibro/.test(name)) throw new Error(`Import prohibido en Production: ${name}`);
        if (name.endsWith('.css')) return {};
        if (name === './fonts') return { ioFontClasses: 'SYNTHETIC_FIXTURE_FONT' };
        const candidate = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : name.startsWith('.') ? path.resolve(path.dirname(absolute), name) : null;
        if (candidate) {
          const target = ['.tsx', '.ts'].map(extension => candidate + extension).find(existsSync);
          assert.ok(target, `Import local ${name}`);
          return load(target!);
        }
        throw new Error(`Import inesperado: ${name}`);
      },
      fetch: () => { throw new Error('HTTP prohibido en SYNTHETIC_FIXTURE_ONLY'); },
    }, { filename: absolute });
    return module.exports;
  }
  return { blocks: load('app/admin/rentabilidad/BloquesNegocio.tsx'), kit: load('components/io-ui/kit.tsx') };
}
const ui = loadUi();
const EXCLUDED = 'excluido del margen: coste pendiente';
const ESTIMATE_NOTE = 'Personal agregado ESTIMADO 8.587,60 €/mes, regla 50/50 sobre facturación y contratos vigentes del ámbito IO/Internet Draxton.';
const OBSOLETE_NOTE = 'Margen sobre costes disponibles: límite superior incompleto, no margen cerrado.';
const money = (value: number) => ui.kit.eur(value, 2);
const render = (data: BusinessBlocksReport, period = '2026-11') => renderToStaticMarkup(React.createElement(ui.blocks.default, { report: data, period }));
function metric(id: string, income: number, cost: number | null, personal = 0, extra: Partial<BusinessBlockMetric> = {}): BusinessBlockMetric {
  const margin = cost === null ? null : income - cost;
  return { id, income, cost, knownCost: cost, estimatedCost: 0, margin, marginPct: margin === null || income === 0 ? null : margin / income * 100, personal, afterPersonal: margin === null ? null : margin - personal, weightPct: 0, provisional: true, reconciliationPending: true, status: 'ESTIMADO', costStatus: cost === null ? 'PENDIENTE' : 'ESTIMADO', marginIncome: cost === null ? 0 : income, excludedMarginIncome: cost === null ? income : 0, notes: [], ...extra };
}
function fixturePeriod(month: string, factor = 1, extraExcluded = 0): BusinessBlockPeriod {
  const pool = 8587.60 * factor;
  const blocks = [
    metric('IO_TELECOM', 20000 * factor, 10000 * factor, pool / 2, { personalEstimated: true }),
    metric('DRAXTON_RECURRENTE', 16000 * factor, 10000 * factor, pool / 2, { personalEstimated: true }),
    // Margen malicioso en el DTO: UI debe proteger coste null y no usar ingreso como beneficio.
    metric('INSTALACIONES_PROYECTOS', 1200 * factor + extraExcluded, null, 0, { margin: 987654.32, marginPct: 100, afterPersonal: 987654.32, afterPersonalMarginPct: 100, notes: [OBSOLETE_NOTE] }),
    metric('IT_EXTERNO', 300 * factor, null, 0, { margin: 876543.21, marginPct: 100, afterPersonal: 876543.21 }),
    metric('MAYORISTA', 1000 * factor, 920 * factor),
  ];
  const income = blocks.reduce((sum, row) => sum + row.income!, 0);
  const marginIncome = blocks.reduce((sum, row) => sum + row.marginIncome!, 0);
  const excludedMarginIncome = blocks.reduce((sum, row) => sum + row.excludedMarginIncome!, 0);
  const cost = blocks.reduce((sum, row) => sum + (row.cost ?? 0), 0);
  const margin = marginIncome - cost;
  blocks.forEach(row => { row.weightPct = row.income! / income * 100; });
  return {
    month, blocks, unclassified: metric('SIN_CLASIFICAR', 0, 0),
    total: metric('TOTAL', income, cost, pool, {
      marginIncome, excludedMarginIncome, margin, marginPct: margin / marginIncome * 100,
      afterPersonal: margin - pool, afterPersonalMarginPct: (margin - pool) / marginIncome * 100,
      personalEstimated: true, weightPct: 100,
      excludedMarginBlocks: [
        { id: 'INSTALACIONES_PROYECTOS', label: 'INSTALACIONES_PROYECTOS', income: blocks[2].income! },
        { id: 'IT_EXTERNO', label: 'IT_EXTERNO', income: blocks[3].income! },
      ], notes: [OBSOLETE_NOTE, 'Base del porcentaje: marginIncome, NO el ingreso total. excludedMarginIncome y excludedMarginBlocks conservan INSTALACIONES_PROYECTOS e IT_EXTERNO. personalEstimated identifica la estimación.'],
    }),
    reconciliation: { totalBasis: 'INVOICE_LEDGER_PROVISIONAL', ledgerBasisIncome: income, displayedBlocksIncome: income, additiveIncomeDifference: 0 },
  };
}
function fixture(): BusinessBlocksReport & { documents?: any[] } {
  const selected = fixturePeriod('2026-11');
  return {
    engine: 'SYNTHETIC_ENGINE_DETAIL', period: '2026-11', selected,
    months: [{ ...selected, month: '2026-08' }, selected],
    ytd: fixturePeriod('2026-11', 2, 300),
    documents: [{ id: 'SYNTHETIC_INSTALLATION', number: 'SYNTHETIC_INSTALLATION_INV', date: '2026-11-05', block: 'INSTALACIONES_PROYECTOS', income: 1200, cost: null, margin: 987654.32, status: 'PENDIENTE', notes: [OBSOLETE_NOTE] }],
    notes: [OBSOLETE_NOTE], source: { label: 'Fuente pública sintética' },
  };
}
function table(html: string, label: string): string {
  const start = html.indexOf(`<table aria-label="${label}">`);
  assert.ok(start >= 0, `Tabla ${label}`);
  return html.slice(start, html.indexOf('</table>', start) + '</table>'.length);
}
function row(html: string, id: string): string {
  const match = html.match(new RegExp(`<tr[^>]*data-business-block="${id}"[^>]*>[\\s\\S]*?<\\/tr>`));
  assert.ok(match, `Fila ${id}`);
  const detail = html.match(new RegExp(`<tr[^>]*data-summary-detail="${id}"[^>]*>[\\s\\S]*?<\\/tr>`));
  assert.ok(detail?.[0].includes('hidden=""'), `Detalle ${id} plegado`);
  assert.equal((match[0].match(/<(?:td|th)\b/g) ?? []).length, 7, 'Siete columnas visibles PR20');
  return match[0] + detail[0];
}
function summary(html: string, scope: 'mes' | 'acumulado', period = '2026-11'): string {
  const start = html.indexOf(`aria-label="Base del margen · Cinco bloques · ${scope} ${period}"`);
  assert.ok(start >= 0, `Resumen ${scope}`);
  return html.slice(start, html.indexOf('<div class="tablewrap">', start));
}
function totalRow(html: string, scope: 'mes' | 'acumulado'): string {
  const content = table(html, `Cinco bloques · ${scope} 2026-11 · residual y total`);
  const total = content.match(/<tr[^>]*class="[^"]*\bcompact-summary-total\b[^"]*"[^>]*>[\s\S]*?<\/tr>/);
  const detail = content.match(/<tr[^>]*data-summary-detail="TOTAL"[^>]*>[\s\S]*?<\/tr>/);
  assert.ok(total, 'Fila TOTAL'); assert.ok(detail?.[0].includes('hidden=""'), 'Detalle TOTAL plegado');
  return total[0] + detail[0];
}
function sheetRow(sheet: { rows: (string | number)[][] }, month: string, label: string): (string | number)[] {
  const result = sheet.rows.find(value => value[0] === month && value[1] === label);
  assert.ok(result, `${month} ${label}`);
  return result!;
}

test('PRUDENTE UI: mes y YTD explican importe total excluido y por bloque, ingreso total y base porcentual', () => {
  const data = fixture(), before = JSON.stringify(data), html = render(data);
  for (const [scope, period] of [['mes', data.selected!], ['acumulado', data.ytd!]] as const) {
    const text = summary(html, scope), total = period.total!;
    for (const amount of [total.income!, total.marginIncome!, total.excludedMarginIncome!]) assert.ok(text.includes(money(amount)), `${scope}: ${amount}`);
    assert.match(text, /Base de ingreso usada en margen/);
    assert.match(text, /Margen % antes y después de personal: sobre la base de ingreso usada en margen, no sobre el ingreso total/);
    assert.match(text, /no aportan beneficio al consolidado/);
    for (const excluded of total.excludedMarginBlocks!) assert.ok(text.includes(money(excluded.income!)));
    assert.match(text, /Instalaciones y proyectos/);
    assert.match(text, /IT fuera de Draxton/);
    assert.ok(text.includes(EXCLUDED));
    assert.ok(text.includes(ESTIMATE_NOTE));
    const totalHtml = totalRow(html, scope);
    assert.ok(totalHtml.includes(summaryMoney(total.margin!, 2)));
    assert.ok(totalHtml.includes(summaryMoney(total.afterPersonal!, 2)));
    assert.ok(totalHtml.includes(ui.kit.pct(total.marginPct!)));
    assert.ok(!totalHtml.includes(ui.kit.pct(total.margin! / total.income! * 100)), 'No usar todo el ingreso como denominador');
    assert.ok(!totalHtml.includes(summaryMoney(total.income! - total.cost!, 2)), 'No contar ingreso excluido como beneficio');
  }
  assert.equal(JSON.stringify(data), before, 'Render no muta el DTO');
});

test('PRUDENTE UI: Instalaciones/IT conservan ingreso y peso; coste null protege todo margen en mes/YTD', () => {
  const data = fixture(), html = render(data);
  for (const [scope, period] of [['mes', data.selected!], ['acumulado', data.ytd!]] as const) {
    const selectedTable = table(html, `Cinco bloques · ${scope} 2026-11`);
    for (const [id, index] of [['instalaciones_proyectos', 2], ['it_fuera_draxton', 3]] as const) {
      const block = period.blocks![index], pending = row(selectedTable, id);
      assert.ok(pending.includes(money(block.income!)));
      assert.ok(pending.includes(ui.kit.pct(block.weightPct!)));
      assert.ok(pending.includes(EXCLUDED));
      assert.ok(pending.includes(`Ingreso ${EXCLUDED}: ${money(block.income!)}`));
      const cells = Array.from(pending.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g), match => match[1]);
      for (const index of [1, 2, 3, 4]) assert.equal(cells[index], 'pendiente', `${scope} ${id}: coste/margen/%/después de personal`);
      assert.doesNotMatch(pending, /987\.654|876\.543|100,0 %/);
    }
  }
  assert.doesNotMatch(html, /Documentos fuente de los cinco bloques|SYNTHETIC_INSTALLATION_INV|Filtrar factura|Filtrar cliente/);
  for (const cost of [null, undefined, NaN, Infinity, '0', false]) {
    for (const field of ['margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct']) {
      assert.equal(ui.blocks.businessMetricValue({ cost, margin: 444, marginPct: 100, personal: 0, afterPersonal: 444, afterPersonalMarginPct: 100 }, field), null);
    }
  }
});

test('PRUDENTE UI: agosto ya muestra después de personal y bolsa agregada estimada, sin pendientes inventados', () => {
  const data = fixture(), html = render(data, '2026-08');
  const august = table(html, 'Cinco bloques · mes 2026-08 · residual y total');
  assert.ok(august.includes(summaryMoney(data.selected!.total!.afterPersonal!, 2)));
  assert.match(august, /Personal agregado ESTIMADO/);
  assert.ok(summary(html, 'mes', '2026-08').includes(ESTIMATE_NOTE));
  assert.match(html, /Consolidado provisional de libro único/);
  assert.doesNotMatch(html, /límite superior|margen sobre costes disponibles/i);
  const noEstimated = fixture();
  for (const period of [noEstimated.selected!, noEstimated.ytd!]) {
    period.total!.personalEstimated = false;
    period.blocks!.forEach(block => { block.personalEstimated = false; });
  }
  assert.ok(!render(noEstimated).includes(ESTIMATE_NOTE), 'No afirmar estimación cuando el DTO indica false');
});

test('PRUDENTE UI: textos obsoletos sustituidos sólo en libro provisional; legacy y ausencia no se transforman', () => {
  const prudent = fixture(), html = render(prudent);
  assert.doesNotMatch(html, /margen sobre costes disponibles|límite superior/i);
  const outsideDetails = html.replace(/<details[\s\S]*?<\/details>/g, '');
  assert.doesNotMatch(outsideDetails, /INSTALACIONES_PROYECTOS|IT_EXTERNO|INVOICE_LEDGER_PROVISIONAL|SYNTHETIC_ENGINE_DETAIL|idCliente|AUTO\/ON\/OFF|marginIncome|excludedMarginIncome|excludedMarginBlocks|personalEstimated/);
  const legacy = fixture();
  for (const period of [...legacy.months!, legacy.selected!, legacy.ytd!]) period.reconciliation = { totalBasis: 'KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET' };
  legacy.source = { reconciliationPending: true };
  const legacyHtml = render(legacy);
  assert.ok(legacyHtml.includes(OBSOLETE_NOTE));
  assert.match(legacyHtml, /Se conserva el total proporcionado por el informe/);
  assert.ok(!legacyHtml.includes('aria-label="Base del margen'));
  assert.ok(!legacyHtml.includes(`Ingreso ${EXCLUDED}:`));
  assert.match(render({}), /Sin datos para el mes seleccionado/);
});

test('PRUDENTE XLSX: columnas anexas sin desplazar índices y valores mes/YTD coherentes con exclusiones', () => {
  const data = fixture(), before = JSON.stringify(data), sheets = ui.blocks.businessBlocksWorkbookData(data, '2026-11');
  for (const [sheet, month, period] of [[sheets[0], '2026-11', data.selected!], [sheets[1], 'enero–2026-11', data.ytd!]] as const) {
    const headers = sheet.rows[0];
    assert.equal(headers[2], 'Ingreso');
    assert.equal(headers[7], 'Margen antes de personal');
    assert.equal(headers[8], 'Margen %');
    assert.equal(headers[13], 'Base analítica · partición provisional');
    assert.equal(headers[14], 'Libro observado · evidencia de reemplazo');
    assert.equal(headers[15], 'Estado / etiqueta de coste');
    assert.equal(headers[16], 'Base de ingreso usada en margen');
    assert.equal(headers[17], 'Ingreso excluido del margen: coste pendiente');
    assert.equal(headers[18], 'Bloques excluidos del margen · ingreso');
    assert.equal(headers[19], 'Personal agregado estimado');
    assert.equal(headers[20], 'Base del porcentaje de margen');
    const total = sheetRow(sheet, month, 'Total informe · incluye residual');
    assert.equal(total[2], period.total!.income);
    assert.equal(total[7], period.total!.margin);
    assert.equal(total[8], period.total!.marginPct! / 100);
    assert.equal(total[9], period.total!.personal);
    assert.equal(total[10], period.total!.afterPersonal);
    assert.equal(total[16], period.total!.marginIncome);
    assert.equal(total[17], period.total!.excludedMarginIncome);
    assert.equal(total[19], 'ESTIMADO');
    assert.equal(total[20], 'Base de ingreso usada en margen, no ingreso total');
    for (const excluded of period.total!.excludedMarginBlocks!) assert.ok(String(total[18]).includes(money(excluded.income!)));
    assert.match(String(total[18]), /Instalaciones y proyectos/);
    assert.match(String(total[18]), /IT fuera de Draxton/);
    assert.ok(String(total[18]).includes(EXCLUDED));
    for (const label of ['Instalaciones y proyectos', 'IT fuera de Draxton']) {
      const pending = sheetRow(sheet, month, label);
      for (const index of [4, 7, 8, 10]) assert.equal(pending[index], 'pendiente');
      assert.equal(pending[11], EXCLUDED);
      assert.equal(pending[16], 0);
      assert.equal(pending[17], pending[2]);
      assert.equal(typeof pending[3], 'number', 'Peso visible y numérico');
    }
    assert.ok(sheet.moneyColumns.includes(16));
    assert.ok(sheet.moneyColumns.includes(17));
    assert.deepEqual(Array.from(sheet.percentColumns), [3, 8, 21]);
  }
  const metadata = sheets[2].rows;
  for (const [label, period] of [['Mes', data.selected!], ['Acumulado', data.ytd!]] as const) {
    assert.ok(metadata.some((entry: any) => entry[0] === `${label} · Ingreso ${EXCLUDED}` && entry[1] === period.total!.excludedMarginIncome));
    assert.ok(metadata.some((entry: any) => entry[0] === `${label} · Personal agregado ESTIMADO` && entry[1] === ESTIMATE_NOTE));
  }
  assert.deepEqual(Array.from(sheets.map((sheet: any) => sheet.name)), ['Mensual', 'Acumulado', 'Fuente y cobertura']);
  assert.doesNotMatch(JSON.stringify(sheets), /SYNTHETIC_INSTALLATION_INV/);
  assert.doesNotMatch(JSON.stringify(sheets), /margen sobre costes disponibles|límite superior/i);
  const future = sheets[0].rows.find((entry: any) => entry[0] === '2026-12');
  assert.ok(future.slice(2).every((value: any) => value === ''), 'Futuro vacío incluso columnas nuevas');
  assert.equal(JSON.stringify(data), before);
});

test('PRUDENTE XLSX: libro real en memoria conserva formato dinero/porcentaje y sólo exporta campos públicos', async () => {
  const data: any = fixture();
  data.payroll = { privateEmployee: 'SYNTHETIC_PRIVATE_PAYROLL' };
  data.source.privateObject = { salary: 'SYNTHETIC_PRIVATE_SOURCE' };
  for (const period of [data.selected, data.ytd]) {
    period.total.salary = 'SYNTHETIC_PRIVATE_TOTAL';
    period.total.excludedMarginBlocks[0].privateObject = 'SYNTHETIC_PRIVATE_EXCLUDED';
    period.total.excludedMarginBlocks[0].label = '=HYPERLINK("https://invalid.test")';
    period.total.excludedMarginBlocks.push({ id: 'UNKNOWN_TECH_CODE', label: '=SYNTHETIC_PRIVATE_LABEL', income: 0, salary: 'SYNTHETIC_PRIVATE_UNKNOWN' });
  }
  data.documents[0].number = '=SUM(A1)';
  const html = render(data);
  assert.doesNotMatch(html, /SYNTHETIC_PRIVATE|UNKNOWN_TECH_CODE|HYPERLINK/);
  const book = await ui.blocks.createBusinessBlocksWorkbook(data, '2026-11');
  const reopened = XLSX.read(XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellNF: true, cellFormula: true });
  assert.deepEqual(reopened.SheetNames, ['Mensual', 'Acumulado', 'Fuente y cobertura']);
  for (const [sheet, scope, period] of [[reopened.Sheets.Mensual, '2026-11', data.selected], [reopened.Sheets.Acumulado, 'enero–2026-11', data.ytd]] as const) {
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1 });
    const totalIndex = rows.findIndex(entry => entry[0] === scope && entry[1] === 'Total informe · incluye residual');
    assert.ok(totalIndex > 0);
    const cell = (column: number) => sheet[XLSX.utils.encode_cell({ r: totalIndex, c: column })];
    for (const column of [2, 4, 7, 9, 10, 16, 17]) assert.equal(cell(column).z, '#,##0.00;[Red]-#,##0.00');
    assert.equal(cell(8).z, '0.00%');
    assert.equal(cell(8).v, period.total.marginPct / 100);
    assert.equal(cell(16).v, period.total.marginIncome);
    assert.equal(cell(17).v, period.total.excludedMarginIncome);
    assert.equal(cell(19).v, 'ESTIMADO');
    const pendingIndex = rows.findIndex(entry => entry[0] === scope && entry[1] === 'Instalaciones y proyectos');
    assert.equal(sheet[XLSX.utils.encode_cell({ r: pendingIndex, c: 7 })].v, 'pendiente');
  }
  assert.equal(reopened.Sheets.Documentos, undefined, 'Production nunca exporta detalle documental');
  for (const sheet of Object.values(reopened.Sheets)) for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    assert.ok(!('f' in cell), `Sin fórmulas: ${address}`);
    assert.doesNotMatch(String(cell.v), /SYNTHETIC_PRIVATE|UNKNOWN_TECH_CODE|INSTALACIONES_PROYECTOS|IT_EXTERNO|HYPERLINK|marginIncome|excludedMarginIncome|excludedMarginBlocks|personalEstimated/);
  }
});

// Adaptación Production de las pruebas Stage validadas: subgrupos incluidos en el bloque, nunca sumandos nuevos.
function withInstallationSubgroups(): BusinessBlocksReport & { documents?: any[] } {
  const data = fixture();
  for (const period of [data.selected!, data.ytd!]) {
    const parent = period.blocks![2];
    parent.installationSubgroups = [
      metric('INSTALACIONES_DRAXTON', parent.income! * 0.75, null, 0, { label: 'Instalaciones Draxton', weightPct: parent.weightPct! * 0.75, weightInBlockPct: 75 }),
      metric('INSTALACIONES_RESTO', parent.income! * 0.25, null, 0, { label: 'Instalaciones resto de clientes', weightPct: parent.weightPct! * 0.25, weightInBlockPct: 25 }),
    ];
  }
  data.documents = [
    { id: 'SYNTHETIC_DRAXTON', number: 'SYNTHETIC_DRAX_NONRECURRING', date: '2026-11-01', block: 'INSTALACIONES_PROYECTOS', installationSubgroupId: 'INSTALACIONES_DRAXTON', subgroup: 'Proyectos Draxton Atxondo', income: 900, cost: null },
    { id: 'SYNTHETIC_OTHER', number: 'SYNTHETIC_OTHER_INV', date: '2026-11-02', block: 'INSTALACIONES_PROYECTOS', installationSubgroupId: 'INSTALACIONES_RESTO', income: 300, cost: null },
  ];
  return data;
}

test('INSTALACIONES UI: mes y acumulado muestran exactamente dos subgrupos con ingreso, peso y margen pendiente', () => {
  const data = withInstallationSubgroups(), before = JSON.stringify(data), html = render(data);
  for (const [scope, period] of [['mes', data.selected!], ['acumulado', data.ytd!]] as const) {
    const content = table(html, `Cinco bloques · ${scope} 2026-11`);
    const subgroups = period.blocks![2].installationSubgroups!;
    assert.equal((content.match(/data-installation-subgroup=/g) ?? []).length, 2);
    for (const subgroup of subgroups) {
      const subgroupRow = content.match(new RegExp(`<tr[^>]*data-installation-subgroup="${subgroup.id}"[^>]*>[\\s\\S]*?<\\/tr>`))?.[0];
      const subgroupDetail = content.match(new RegExp(`<tr[^>]*data-summary-detail="${subgroup.id}"[^>]*>[\\s\\S]*?<\\/tr>`))?.[0];
      assert.ok(subgroupRow?.includes('hidden=""'), 'Subgrupo plegado bajo su bloque');
      assert.ok(subgroupDetail?.includes('hidden=""'), 'Evidencia del subgrupo plegada');
      const subgroupHtml = subgroupRow + subgroupDetail;
      assert.ok(subgroupHtml.includes(subgroup.label!));
      assert.ok(subgroupHtml.includes(money(subgroup.income!)));
      assert.ok(subgroupHtml.includes(ui.kit.pct(subgroup.weightPct!)));
      assert.ok(subgroupHtml.includes(EXCLUDED));
      assert.match(subgroupHtml, /del bloque/);
      assert.doesNotMatch(subgroupHtml, /987\.654|876\.543/);
    }
    const totalHtml = totalRow(html, scope);
    assert.ok(totalHtml.includes(summaryMoney(period.total!.income!, 2)));
    assert.ok(totalHtml.includes(summaryMoney(period.total!.margin!, 2)));
  }
  assert.match(html, /no se suman otra vez al consolidado/);
  assert.equal(JSON.stringify(data), before);
});

test('INSTALACIONES XLSX: subgrupos junto al padre sin duplicar total ni alterar columnas existentes', () => {
  const data = withInstallationSubgroups(), sheets = ui.blocks.businessBlocksWorkbookData(data, '2026-11');
  for (const [sheet, month, period] of [[sheets[0], '2026-11', data.selected!], [sheets[1], 'enero–2026-11', data.ytd!]] as const) {
    const parent = sheetRow(sheet, month, 'Instalaciones y proyectos');
    const draxton = sheetRow(sheet, month, 'Instalaciones Draxton');
    const rest = sheetRow(sheet, month, 'Instalaciones resto de clientes');
    assert.equal(typeof draxton[2], 'number');
    assert.equal(typeof rest[2], 'number');
    assert.equal((draxton[2] as number) + (rest[2] as number), parent[2]);
    assert.equal(typeof draxton[3], 'number');
    assert.equal(typeof rest[3], 'number');
    for (const value of [draxton, rest]) {
      for (const index of [4, 7, 8, 10]) assert.equal(value[index], 'pendiente');
      assert.equal(value[11], EXCLUDED);
    }
    assert.equal(sheetRow(sheet, month, 'Total informe · incluye residual')[2], period.total!.income);
    assert.equal(sheetRow(sheet, month, 'Total informe · incluye residual')[7], period.total!.margin);
    assert.equal(sheet.rows[0][16], 'Base de ingreso usada en margen');
  }
  assert.ok(sheets[2].rows.some((entry: any) => entry[0] === 'Subgrupos de instalaciones' && String(entry[1]).includes('no se suman de nuevo')));
});

test('INSTALACIONES Production: ignora datos documentales y subgrupos ajenos con identidades cerradas', () => {
  const data = withInstallationSubgroups();
  // Una entrada no allowlisted nunca debe leerse ni siquiera para contar cobertura.
  Object.defineProperty(data, 'documents', { get() { throw new Error('DOCUMENTS_MUST_NOT_BE_READ'); } });
  Object.defineProperty(data.source, 'privateObject', { get() { throw new Error('PRIVATE_SOURCE_MUST_NOT_BE_READ'); } });
  assert.equal(ui.blocks.filteredBusinessDocuments, undefined);
  assert.equal(ui.blocks.safeBusinessSourceHref, undefined);
  const metric = data.selected!.blocks![2];
  metric.installationSubgroups!.push({ id: 'UNKNOWN_PRIVATE_SUBGROUP', label: '=SYNTHETIC_PRIVATE_LABEL', income: 999 });
  assert.equal(ui.blocks.installationSubgroupRows(metric).length, 2);
  assert.doesNotMatch(render(data), /UNKNOWN_PRIVATE_SUBGROUP|SYNTHETIC_PRIVATE_LABEL/);
  assert.doesNotMatch(JSON.stringify(ui.blocks.businessBlocksWorkbookData(data, '2026-11')), /UNKNOWN_PRIVATE_SUBGROUP|SYNTHETIC_PRIVATE_LABEL/);
});
