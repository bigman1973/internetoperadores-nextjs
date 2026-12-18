'use strict';
// Offline synthetic fixtures only: no credentials, real originals or network.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ROOT = path.resolve(process.env.CONFIRMING_QA_SOURCE_ROOT || path.join(__dirname, '..'));
const PROPOSAL = path.resolve(__dirname, '..');
const native = createRequire(path.join(ROOT, 'package.json'));
const ts = native('typescript');
const helperFile = path.resolve(process.env.CONFIRMING_QA_CAIXA_HELPER_FILE || path.join(PROPOSAL, 'lib/finanzas/confirming-caixa-catalan.ts'));
const parserFile = path.join(ROOT, 'lib/finanzas/confirming-parser.ts');
const helperText = fs.readFileSync(helperFile, 'utf8');
const parserText = fs.readFileSync(parserFile, 'utf8');
const denied = name => { throw new Error(`OFFLINE_DEPENDENCY_DENIED:${name}`); };
function compile(text, file, resolver = denied) {
  const compiled = ts.transpileModule(text, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS, esModuleInterop: true }, reportDiagnostics: true });
  assert.equal((compiled.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${compiled.outputText}\n})`, { filename: file })(resolver, module, module.exports);
  return module.exports;
}
const helper = compile(helperText, helperFile);
const summaryFile = path.join(ROOT, 'lib/finanzas/confirming-caixa-summary.ts');
const summary = compile(fs.readFileSync(summaryFile, 'utf8'), summaryFile);
const importHook = "import { isCaixaCatalanLiquidationContent, parseCaixaBankCatalanPDFText } from './confirming-caixa-catalan';";
const invokeHook = `  if (isCaixaCatalanLiquidationContent(text, input.pages)) {
    // Reserved Catalan content never falls through to the Spanish parser.
    return parseCaixaBankCatalanPDFText(text, input) ?? {
      banco: 'CaixaBank', tipoDocumento: 'NO_CLASIFICADO', sourceHash: input.sourceHash,
      nombreOriginal: input.fileName, totalRemesa: null, lineas: [], cuadre: { estado: 'NO_VERIFICABLE' },
    };
  }
`;
assert.ok(parserText.includes(importHook), 'Real parser must import the Catalan helper');
assert.ok(parserText.includes(invokeHook), 'Real parser must contain the fail-closed hook');
const parser = compile(parserText, parserFile, name => {
  if (name === './confirming-caixa-catalan') return helper;
  if (name === './confirming-caixa-summary') return summary;
  if (name === 'node:crypto') return require(name);
  if (name === 'pdf-parse') return () => denied('pdf-parse');
  if (name === 'xlsx') return native(name);
  return denied(name);
});
function syntheticIban() {
  // Invented bank code, unrelated to the issuer. Checksum proves integrity only.
  const digits = '99990000000000000001';
  const check = 98n - BigInt(digits + '142800') % 97n;
  return 'ES' + String(check).padStart(2, '0') + digits;
}
const IBAN = syntheticIban();
const hash = 'a'.repeat(64); // Caller metadata, not a hash of a JSON/text surrogate.
const fixture = () => {
  const page = [];
  const add = (text, x, y, width = text.length * 4) => page.push({ text, x, y, width });
  const right = (text, end, y) => add(text, end - text.length * 4, y);
  add('Liquidació', 350, 777, 51); add('de crèdits', 404, 777, 49); add('cedits', 456, 777, 30);
  add('CaixaBank,', 103, 30, 25); add('S.A.', 130, 30, 9);
  add('{DATA LIQUIDACIÓ{', 315, 593, 57); add('}TOTAL LIQUIDACIÓ', 465, 593, 72);
  add('04112026', 315, 575, 32); right('290,74', 537, 575);
  add('TITULAR', 136, 512, 25); add('NIF', 387, 512, 10); add('EMPRESA SINTETICA', 136, 494, 80);
  add('ORDENANT', 136, 467, 33); add('CLIENTE SINTETICO', 136, 449, 80);
  add('DIVISA', 220, 422, 20); add('COMPTE', 346, 422, 24); add('BANCARI', 372, 422, 27);
  add('EUR', 220, 404, 13); add(IBAN, 346, 404, 110);
  add('4 de novembre', 408, 701, 50); add('de 2026', 460, 701, 27);
  add('NÚMERO', 46, 330, 26); add('NÚMERO', 106, 330, 26); add('FACTURA', 134, 330, 27);
  add('DATA', 178, 330, 17); add('IMPORT', 242, 330, 23); add('NOMINAL', 266, 330, 29);
  add('DADES', 337, 330, 20); add('COMISSIÓ', 359, 330, 29);
  add('DADES', 434, 330, 20); add('INTERÈS', 456, 330, 24); add('IMPORT', 514, 330, 23);
  add('EFECTE', 46, 321, 21); add('DATA FACTURA', 106, 321, 46); add('VENCIMENT', 178, 321, 35);
  add('DIES', 233, 321, 14); add('TIPUS', 319, 321, 18); add('IMPORT', 365, 321, 23);
  add('TIPUS', 415, 321, 18); add('IMPORT', 457, 321, 23); add('NET', 526, 321, 11);
  [[303, '001', '100,00', '2,00', '3,00', '95,00'], [276, '2', '200,00', '4,00', '0,00', '196,00']].forEach(([y, id, nominal, commission, interest, net], index) => {
    add('0000000000' + index, 46, y, 45);
    if (!index) { add('DRAX26', 106, y, 27); add('/' + id, 135, y, 16); }
    else add('DRAX26/' + id, 106, y, 40);
    add('01.02.2027', 178, y, 37); right('89', 247, y); right(nominal, 295, y);
    right(index ? '0,050%' : 'MIN', 337, y); right(commission, 388, y);
    right('3,765%', 433, y); right(interest, 480, y); right(net, 537, y);
    add('29.10.2026', 106, y - 9, 37);
  });
  add('Total', 178, 249, 16); right('300,00', 295, 249); right('6,00', 388, 249);
  right('3,00', 480, 249); right('291,00', 537, 249);
  add('21%', 178, 231, 14); add('I.V.A.', 199, 231, 18);
  add('(sobre', 223, 231, 21); add('comissions)', 247, 231, 40); right('0,26', 537, 231);
  add('Total', 178, 204, 17); add('liquidació', 197, 204, 34); right('290,74', 537, 204);
  return { pages: [page] };
};
function textOf(pages) {
  // Same concatenation behavior as native PDF.js (no invented spaces in cells).
  let result = '', last;
  for (const page of pages) for (const i of page) {
    result += last === i.y || last === undefined ? i.text : '\n' + i.text;
    last = i.y;
  }
  return result;
}
function parse(f) {
  return helper.parseCaixaBankCatalanPDFText(f.text === undefined ? textOf(f.pages) : f.text,
    { pages: f.pages, fileName: 'nombre-no-identifica-BBVA.pdf', sourceHash: hash });
}
function change(f, predicate, update) {
  const item = f.pages[0].find(predicate); assert.ok(item, 'synthetic mutation target');
  Object.assign(item, update);
}
function reject(f) {
  const r = parse(f);
  assert.ok(r === null || r.tipoDocumento === 'NO_CLASIFICADO', 'fail closed');
  if (r) { assert.equal(r.cuadre.estado, 'NO_VERIFICABLE'); assert.equal(r.detalleFacturasPdfCompleto, undefined); assert.equal(r.lineas.length, 0); }
}

test('helper imports only the two erased parser types; strict typecheck against real contracts', () => {
  const ast = ts.createSourceFile(helperFile, helperText, ts.ScriptTarget.ES2022, true);
  const imports = ast.statements.filter(ts.isImportDeclaration);
  assert.equal(imports.length, 1); assert.ok(imports[0].importClause.isTypeOnly);
  assert.deepEqual(imports[0].importClause.namedBindings.elements.map(e => e.name.text).sort(), ['BBVACesionPositionalText', 'ConfirmingParseResult']);
  const virtualParser = path.join(path.dirname(helperFile), 'confirming-parser.ts');
  const parserAst = ts.createSourceFile(parserFile, parserText, ts.ScriptTarget.ES2022, true);
  const contracts = "import type { CaixaSummary } from './confirming-caixa-summary';\n" + parserAst.statements.filter(n => (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n))
    && n.pos < parserText.indexOf('type PdfTextItem')).map(n => n.getText(parserAst)).join('\n');
  const options = { strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10, types: [] };
  const host = ts.createCompilerHost(options);
  const originalRead = host.readFile, originalExists = host.fileExists;
  host.readFile = file => file === virtualParser ? contracts : originalRead(file);
  host.fileExists = file => file === virtualParser || originalExists(file);
  host.getSourceFile = (file, languageVersion) => { const text = host.readFile(file); return text === undefined ? undefined : ts.createSourceFile(file, text, languageVersion, true); };
  const program = ts.createProgram([helperFile], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, { getCurrentDirectory: () => ROOT, getCanonicalFileName: x => x, getNewLine: () => '\n' }));
});

test('complete synthetic document: every explicit summary and row sum; IVA not inferred at 21%', () => {
  const r = parse(fixture());
  assert.equal(r.banco, 'CaixaBank'); assert.equal(r.tipoDocumento, 'LIQUIDACION');
  assert.equal(r.sourceHash, hash); assert.equal(r.nombreOriginal, 'nombre-no-identifica-BBVA.pdf');
  assert.equal(r.cuentaAbono, IBAN); assert.equal(r.fechaLiquidacion, '04/11/2026');
  assert.equal(r.totalRemesa, 300); assert.equal(r.totalComisiones, 6); assert.equal(r.totalIntereses, 3);
  assert.equal(r.totalIvaComision, 0.26); assert.equal(r.netoBancario, 290.74); assert.equal(r.totalNeto, 290.74);
  assert.equal(r.totalDeducir, undefined); assert.equal(r.totalGastosFinancieros, undefined);
  assert.equal(r.cuadre.estado, 'CUADRA'); assert.equal(r.detalleFacturasPdfCompleto, true);
  assert.deepEqual(r.lineas.map(l => l.numFactura), ['DRAX26/001', 'DRAX26/2']);
  assert.equal(r.lineas[0].fechaFactura, '29-10-2026'); assert.equal(r.lineas[0].fechaVencimiento, '01-02-2027');
  assert.equal(r.lineas[0].importeNeto, 95); assert.equal(r.lineas[1].intereses, 0);
  for (const key of ['importe', 'comision', 'intereses', 'importeNeto']) assert.ok(r.lineas.every(l => l[key] !== undefined));
});

test('permuting PDF.js item order preserves positional economics', () => {
  const f = fixture(); const originalText = textOf(f.pages); f.pages[0].reverse(); f.text = originalText;
  const r = parse(f); assert.equal(r.tipoDocumento, 'LIQUIDACION'); assert.deepEqual(r.lineas.map(l => l.importe), [100, 200]);
});

test('written date absent is not fabricated; labelled date remains authoritative', () => {
  const f = fixture(); f.pages[0] = f.pages[0].filter(i => i.y !== 701);
  assert.equal(parse(f).fechaLiquidacion, '04/11/2026');
  assert.equal(parse(f).tipoDocumento, 'LIQUIDACION');
});

const negatives = [
  ['missing nominal header', f => change(f, i => i.text === 'NOMINAL', { text: 'NET' })],
  ['missing commission group header', f => change(f, i => i.text === 'COMISSIÓ', { text: 'COMISIÓN' })],
  ['missing lower header', f => { f.pages[0] = f.pages[0].filter(i => !(i.text === 'VENCIMENT')); }],
  ['header bands displaced', f => change(f, i => i.text === 'DATA FACTURA', { y: 310 })],
  ['duplicate header', f => { f.pages[0].push(...f.pages[0].filter(i => i.y === 330 || i.y === 321).map(i => ({ ...i, y: i.y + 30 }))); }],
  ['missing table summary', f => { f.pages[0] = f.pages[0].filter(i => i.y !== 249); }],
  ['duplicate table summary', f => { f.pages[0].push(...f.pages[0].filter(i => i.y === 249).map(i => ({ ...i, y: 240 }))); }],
  ['summary nominal wrong', f => change(f, i => i.y === 249 && i.text === '300,00', { text: '300,01' })],
  ['summary commission wrong', f => change(f, i => i.y === 249 && i.text === '6,00', { text: '6,01' })],
  ['summary interest wrong', f => change(f, i => i.y === 249 && i.text === '3,00', { text: '3,01' })],
  ['summary row net wrong', f => change(f, i => i.y === 249 && i.text === '291,00', { text: '291,01' })],
  ['missing IVA cell', f => { f.pages[0] = f.pages[0].filter(i => i.text !== '0,26'); }],
  ['IVA is percentage not money', f => change(f, i => i.text === '0,26', { text: '0,26%' })],
  ['IVA wrong, no residual fill', f => change(f, i => i.text === '0,26', { text: '0,27' })],
  ['IVA label absent', f => change(f, i => i.text === 'I.V.A.', { text: 'IMPUESTO' })],
  ['final net contradicted', f => change(f, i => i.y === 204 && i.text === '290,74', { text: '290,73' })],
  ['final net header absent', f => change(f, i => i.text === '}TOTAL LIQUIDACIÓ', { text: 'IMPORTE NETO' })],
  ['final total missing', f => { f.pages[0] = f.pages[0].filter(i => i.y !== 204); }],
  ['IBAN missing', f => { f.pages[0] = f.pages[0].filter(i => i.text !== IBAN); }],
  ['IBAN checksum invalid', f => change(f, i => i.text === IBAN, { text: 'ES00' + IBAN.slice(4) })],
  ['IBAN extra digit', f => change(f, i => i.text === IBAN, { text: IBAN + '1' })],
  ['IBAN unlabeled', f => change(f, i => i.text === 'BANCARI', { text: 'REFERENCIA' })],
  ['IBAN multiple declarations', f => { f.pages[0].push({ text: IBAN, x: 346, y: 390, width: 110 }); }],
  ['IBAN raw/native contradiction', f => { f.text = textOf(f.pages).replace(IBAN, 'ES00' + IBAN.slice(4)); }],
  ['issuer removed, other Caixa references not proof', f => { f.pages[0] = f.pages[0].filter(i => i.y !== 30); f.pages[0].push({ text: 'www.CaixaBankFactura.com', x: 100, y: 60, width: 100 }); }],
  ['issuer not CaixaBank', f => change(f, i => i.text === 'CaixaBank,', { text: 'OtroBanco,' })],
  ['issuer ambiguous BBVA', f => { f.pages[0].push({ text: 'BBVA', x: 100, y: 50, width: 20 }); }],
  ['duplicate issuer', f => { f.pages[0].push({ text: 'CaixaBank,S.A.', x: 100, y: 50, width: 70 }); }],
  ['missing invoice nominal cell', f => { f.pages[0] = f.pages[0].filter(i => !(i.y === 303 && i.text === '100,00')); }],
  ['percentage in money column', f => change(f, i => i.y === 303 && i.text === '100,00', { text: '100,00%' })],
  ['malformed numeric token', f => change(f, i => i.y === 303 && i.text === '100,00', { text: '100,000' })],
  ['negative money token', f => change(f, i => i.y === 303 && i.text === '100,00', { text: '-100,00' })],
  ['overlapping duplicate numeric cell', f => { f.pages[0].push({ ...f.pages[0].find(i => i.y === 303 && i.text === '100,00') }); }],
  ['blank nominal cell', f => change(f, i => i.y === 303 && i.text === '100,00', { text: ' ' })],
  ['money cell moved away from header column', f => change(f, i => i.y === 303 && i.text === '100,00', { x: 200 })],
  ['invoice cell suffix not truncated', f => change(f, i => i.text === '/001', { text: '/001X' })],
  ['repeated invoice', f => change(f, i => i.text === 'DRAX26/2', { text: 'DRAX26/001' })],
  ['invoice row net does not close', f => change(f, i => i.y === 303 && i.text === '95,00', { text: '95,01' })],
  ['missing emission date 9 units below', f => { f.pages[0] = f.pages[0].filter(i => i.y !== 294); }],
  ['invalid emission civil date', f => change(f, i => i.y === 294, { text: '31.02.2026' })],
  ['emission displaced', f => change(f, i => i.y === 294, { y: 291 })],
  ['invalid maturity date', f => change(f, i => i.y === 303 && i.text === '01.02.2027', { text: '31.02.2027' })],
  ['invalid liquidation date', f => change(f, i => i.text === '04112026', { text: '31112026' })],
  ['written liquidation date contradicts label', f => change(f, i => i.text === '4 de novembre', { text: '3 de novembre' })],
  ['written date contradicts only in raw text', f => { f.text = textOf(f.pages).replace('4 de novembre', '3 de novembre'); }],
  ['duplicate written date', f => { f.pages[0].push({ text: '4 de novembre de 2026', x: 400, y: 680, width: 100 }); }],
  ['whole row silently truncated', f => { f.pages[0] = f.pages[0].filter(i => i.y !== 276 && i.y !== 267); }],
  ['unknown fragment outside table', f => { f.pages[0].push({ text: 'DRAX26', x: 106, y: 180, width: 27 }, { text: '/3', x: 135, y: 180, width: 8 }); }],
  ['stray table row', f => { f.pages[0].push({ text: '1,00', x: 279, y: 255, width: 16 }); }],
  ['unknown continuation page', f => { f.pages.push([{ text: 'DRAX26/3', x: 100, y: 300, width: 40 }]); }],
  ['native positions absent', f => { f.text = textOf(f.pages); f.pages = []; }],
  ['nonfinite positional coordinate', f => change(f, i => i.text === 'NOMINAL', { x: NaN })],
];
for (const [name, mutation] of negatives) test(name, () => { const f = fixture(); mutation(f); reject(f); });

test('unrelated Spanish template is not reserved by Catalan hook', () => {
  assert.equal(helper.isCaixaCatalanLiquidationContent('CaixaBank Cliente X Fecha liquidación 04/11/2026'), false);
  assert.equal(helper.parseCaixaBankCatalanPDFText('CaixaBank Fecha liquidación 04/11/2026'), null);
});

test('hook in actual Spanish parser: valid synthetic Catalan returned; invalid Catalan cannot fall through', () => {
  const f = fixture(); const r = parser.parseCaixaBankPDFText(textOf(f.pages), { pages: f.pages, sourceHash: hash });
  assert.equal(r.tipoDocumento, 'LIQUIDACION'); assert.equal(r.lineas.length, 2);
  f.pages[0] = f.pages[0].filter(i => i.text !== 'NOMINAL');
  const poisoned = textOf(f.pages) + '\nImporte nominal 300,00\nImporte neto 290,74\nComisión 6,00\nIntereses 3,00\nIVA 0,26';
  const invalid = parser.parseCaixaBankPDFText(poisoned, { pages: f.pages });
  assert.equal(invalid.tipoDocumento, 'NO_CLASIFICADO'); assert.equal(invalid.lineas.length, 0);
});

test('actual parseConfirmingFile dispatch remains content-based and fail closed', async () => {
  const f = fixture(), text = textOf(f.pages), buffer = Buffer.from('%PDF-synthetic-only');
  const r = await parser.parseConfirmingFile(buffer, 'BBVA.pdf', { pdf: { text, pages: f.pages, numpages: 1 } });
  assert.equal(r.banco, 'CaixaBank'); assert.equal(r.tipoDocumento, 'LIQUIDACION');
  assert.equal(r.sourceHash, require('node:crypto').createHash('sha256').update(buffer).digest('hex'));
  f.pages[0] = f.pages[0].filter(i => i.text !== 'NOMINAL');
  assert.equal(await parser.parseConfirmingFile(buffer, 'Caixa.pdf', { pdf: { text: textOf(f.pages), pages: f.pages, numpages: 1 } }), null);
});

function loaderAssessment(r) {
  const coreFile = path.join(ROOT, 'lib/finanzas/confirming-liquidation-core.ts');
  const loaderFile = path.join(ROOT, 'lib/finanzas/confirming-liquidation-loader.ts');
  const core = compile(fs.readFileSync(coreFile, 'utf8'), coreFile, name => name === 'node:crypto' ? require(name) : denied(name));
  const loader = compile(fs.readFileSync(loaderFile, 'utf8'), loaderFile,
    name => name === './confirming-liquidation-core' ? core : denied(name));
  const bound = { inventarioKey: 'synthetic-source', facturaRecibidaId: 'synthetic-received', archivoControladoId: 'synthetic-controlled', oneDriveDriveId: null, oneDriveItemId: null };
  return loader.loadArchivedConfirmingLiquidation({ inventory: [{ key: 'synthetic-source', nombre: 'synthetic.pdf', extension: 'pdf', sha256: hash, status: 'PARSED', parsed: r }],
    manifest: { liquidacionKey: 'synthetic-liquidation', confirmingId: 'synthetic-confirming', banco: 'CAIXABANK', cuentaDepositariaId: 'explicit-preexisting-id-test-double',
      documentoPrincipal: bound, detalleFacturasXls: null, bindings: r.lineas.map((l, i) => ({ facturaEmitidaId: 'synthetic-issued-' + i, numeroFactura: l.numFactura, confirmingLineaId: null })) } });
}

test('unchanged real loader/core accept absent totalDeducir as null and exact global closure', () => {
  const loaded = loaderAssessment(parse(fixture()));
  assert.equal(loaded.evidence.deduccionTotalCentimos, null); assert.equal(loaded.assessment.cuadroExacto, true);
  assert.equal(loaded.evidence.detalleFacturasEnPdf, true); assert.equal(loaded.evidence.lineas[0].fechaEmisionProcedencia, 'DOCUMENTO');
});
