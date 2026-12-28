import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import type { PayrollDriveFile } from '../lib/microsoft-graph';

// Ejecutar únicamente con node_modules/.bin/tsx scripts/test-area5-base-irpf-production.ts.
// Motor y parser REALES transpilados en VM. Importaciones cerradas: nada de BD,
// Azure, Graph, red, PDF reales ni importaciones A5. Todas las personas son sintéticas.
const root = resolve(__dirname, '..');
const PERSON = 'ALEJANDRO MARTÍNEZ';
const NIF = '00000000T';
const DAVID = 'DAVID PEREZ';
const DAVID_NIF = '00000001R';
const MONTHS = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const MONTH_NAMES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const FIELDS = ['devengadoTotal', 'netoPercibir', 'irpf', 'ssTrabajador', 'ssEmpresa', 'costeTotalEmpresa'] as const;
type Field = typeof FIELDS[number];
type Amounts = Record<Field | 'baseIrpf', number>;
const MONEY: Amounts = { devengadoTotal: 1000, netoPercibir: 900, irpf: 50, ssTrabajador: 50, ssEmpresa: 200, costeTotalEmpresa: 1200, baseIrpf: 1000 };
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
const money = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const employee = (id = 'alejandro', nif = NIF, nombreCompleto = PERSON, email: string | null = null) =>
  ({ id, nif, nombreCompleto, email, fechaAlta: null, antiguedadNomina: null });
function file(id: string, month = 8, tipo: PayrollDriveFile['tipo'] = 'nomina_individual', person = PERSON): PayrollDriveFile {
  return { id, monthNum: month, month: MONTHS[month - 1], tipo,
    name: `${tipo === 'costes_io' ? 'COSTES IO' : tipo === 'liquidacion' ? 'FINIQUITO IO' : 'NÓMINAS IO'} ${MONTH_NAMES[month - 1]} 2026__${person}.pdf` };
}
// Production clasifica cualquier palabra LIQUIDACION como finiquito; la fixture
// de nómina no debe contener el encabezado ambiguo que admitía Stage.
function individualText(month = 8, changes: Partial<Amounts> = {}, person = PERSON, nif = NIF, title = 'PERIODO DE NOMINA') {
  const a = { ...MONEY, ...changes };
  const m = MONTHS[month - 1];
  return ['NIF. B00000000', title, `    ${person}  TECNICO  01 ENE 25  ${nif}`, 'ANTIGUEDAD\n01 ENE 25',
    `MENS 01 ${m} 26 a 28 ${m} 26`, `995 COTIZACION CONTINGENCIAS ${money(a.ssTrabajador)}`,
    `999 TRIBUTACION I.R.P.F. 5,00 ${money(a.irpf)}`, 'REM. TOTAL BASE I.R.P.F. T. DEVENGADO',
    `${money(a.baseIrpf)} 1.000,00 ${money(a.baseIrpf)} 1.000,00 ${money(a.devengadoTotal)} 100,00`,
    'LIQUIDO A PERCIBIR', money(a.netoPercibir), money(a.costeTotalEmpresa), 'SWIFT/BIC:COSTE EMPRESA:'].join('\n');
}
function bulkRow(month: number, changes: Partial<Amounts> = {}, tipo = 'MENSUAL') {
  const a = { ...MONEY, ...changes };
  return [NIF, tipo, `28/${String(month).padStart(2, '0')}/2026`,
    `-${money(a.irpf)} -${money(a.ssTrabajador)} ${money(a.netoPercibir)} ${money(a.devengadoTotal)} ${money(a.baseIrpf)} ${money(a.ssEmpresa)} 250,00`,
    `000001 ${PERSON}`];
}
function bulkText(month = 8, changes: Partial<Amounts> = {}, tipo = 'MENSUAL', extra: string[] = []) {
  return [`Resumen de Nomina PAGA TOTAL DEL 01/${String(month).padStart(2, '0')}/2026`, ...bulkRow(month, changes, tipo), ...extra].join('\n');
}
function loadModule(relative: string, mocks: Record<string, unknown>) {
  const filename = resolve(root, relative);
  const source = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true }, fileName: filename,
  }).outputText;
  const exports: Record<string, any> = {};
  const context = vm.createContext({ exports, module: { exports }, Buffer, Uint8Array, Date, Error, console,
    setTimeout: (callback: () => void) => { callback(); return 0; },
    fetch: () => { throw new Error('Red real prohibida'); },
    require: (name: string) => {
      if (!Object.hasOwn(mocks, name)) throw new Error(`Import real prohibido: ${name}`);
      return mocks[name];
    },
  });
  new vm.Script(source, { filename }).runInContext(context);
  return exports;
}

// Contratos nativos Production: no portar el parser ni el preflight Stage.
function productionContracts() {
  const parser = readFileSync(resolve(root, 'lib/nominas-parser.ts'), 'utf8');
  const engine = readFileSync(resolve(root, 'lib/nominas-sync.ts'), 'utf8');
  assert.doesNotMatch(parser, /parseCostesIOText/);
  assert.match(engine, /await parseCostesIOPdf\(buffer, file\.name\)/);
  assert.doesNotMatch(engine, /parseCostesIOText|payroll-live|nominas-respuesta/);
  const fragment = (start: string, end: string) => engine.slice(engine.indexOf(start), engine.indexOf(end, engine.indexOf(start)));
  const coverage = fragment('  if (bulk.length) {', '  const linkedCount');
  assert.match(coverage, /previouslyLoaded\.some\(n => !values\.has\(n\.empleadoId\)\)/);
  assert.match(coverage, /El resumen no incluye a todos los empleados que ya constaban ese mes/);
  const ownership = fragment('        const previous = await tx.nominaDocumento.findUnique({', '        await tx.nominaDocumento.upsert({');
  assert.match(ownership, /previous && previous\.driveItemId !== file\.id/);
  assert.match(ownership, /original && original\.nominaId !== payroll\.id/);
}

function harness() {
  const state = { employees: [employee()], payrolls: [] as any[], documents: [] as any[], texts: new Map<string, string>(),
    buffers: new Map<string, Buffer>(), downloads: new Map<string, number>(), extractions: new Map<string, number>(),
    corrupt: new Set<string>(), transactions: 0, writeAttempts: 0, committedWrites: 0,
    options: null as any, parserFixtures: 0, invalidBase: undefined as number | undefined };
  const select = (row: any, fields?: Record<string, boolean>) => row && (fields
    ? Object.fromEntries(Object.keys(fields).filter(key => fields[key]).map(key => [key, row[key]])) : { ...row });
  const delegates = (payrolls: any[], documents: any[], employees: any[], insideTransaction: boolean) => ({
    nomina: {
      findUnique: async ({ where, select: fields }: any) => {
        const k = where.empleadoId_mes_anio;
        return select(payrolls.find(p => p.empleadoId === k.empleadoId && p.mes === k.mes && p.anio === k.anio), fields) || null;
      },
      findMany: async ({ where, select: fields }: any) => payrolls.filter(p => p.mes === where.mes && p.anio === where.anio).map(p => select(p, fields)),
      upsert: async ({ where, create, update }: any) => {
        state.writeAttempts++; assert.equal(insideTransaction, true, 'prohibida escritura fuera de transaction mock');
        const k = where.empleadoId_mes_anio;
        let p = payrolls.find(p => p.empleadoId === k.empleadoId && p.mes === k.mes && p.anio === k.anio);
        if (p) Object.assign(p, update); else { p = { id: `synthetic-${k.empleadoId}-${k.mes}`, ...create }; payrolls.push(p); }
        return { ...p };
      },
    },
    nominaDocumento: {
      findUnique: async ({ where, select: fields }: any) => {
        const k = where.nominaId_tipo;
        return select(documents.find(d => k ? d.nominaId === k.nominaId && d.tipo === k.tipo : d.driveItemId === where.driveItemId), fields) || null;
      },
      upsert: async ({ where, create, update }: any) => {
        state.writeAttempts++; assert.equal(insideTransaction, true);
        const d = documents.find(d => d.driveItemId === where.driveItemId);
        if (d) Object.assign(d, update); else documents.push({ ...create });
      },
    },
    empleado: {
      findMany: async () => employees.map(e => ({ ...e })),
      updateMany: async ({ where, data }: any) => {
        state.writeAttempts++; assert.equal(insideTransaction, true);
        for (const e of employees) if (e.id === where.id && Object.keys(where).filter(k => k !== 'id').every(k => e[k] === where[k])) Object.assign(e, data);
      },
    },
  });
  const prisma = { ...delegates(state.payrolls, state.documents, state.employees, false),
    $transaction: async (callback: (tx: any) => Promise<void>, options: any) => {
      state.transactions++; state.options = options;
      const payrolls = state.payrolls.map(p => ({ ...p })), documents = state.documents.map(d => ({ ...d })), employees = state.employees.map(e => ({ ...e }));
      const before = state.writeAttempts;
      await callback(delegates(payrolls, documents, employees, true));
      state.committedWrites += state.writeAttempts - before;
      state.payrolls.splice(0, state.payrolls.length, ...payrolls);
      state.documents.splice(0, state.documents.length, ...documents);
      state.employees.splice(0, state.employees.length, ...employees);
    },
  };
  const parser = loadModule('lib/nominas-parser.ts', {
    'pdf-parse': async (buffer: Buffer) => {
      const id = buffer.toString().slice(5);
      state.extractions.set(id, (state.extractions.get(id) || 0) + 1);
      if (state.corrupt.has(id)) throw new Error('Documento sintético corrupto');
      if (!state.texts.has(id)) throw new Error('Texto PDF mock ausente');
      return { text: state.texts.get(id) };
    },
    'pdfjs-dist/legacy/build/pdf.mjs': { getDocument: () => { throw new Error('Fallback no autorizado para estas fixtures'); } },
  });
  // Inyección de fallo limitada: el parser REAL primero interpreta el texto.
  // Solo sirve para probar NaN/Infinity/negativo en su frontera con el motor:
  // el parser actual elimina el signo menos y no permite obtener negativo de un PDF.
  const engineParser = { ...parser, parseCostesIOPdf: async (buffer: Buffer, name?: string) => {
    const result = await parser.parseCostesIOPdf(buffer, name);
    if (state.invalidBase !== undefined && name?.startsWith('NÓMINAS IO')) result.nominas[0].baseIrpf = state.invalidBase;
    return result;
  } };
  const sync = loadModule('lib/nominas-sync.ts', {
    '@prisma/client': { Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' } } }, '@/lib/prisma': prisma,
    '@/lib/nominas-parser': engineParser,
    '@/lib/microsoft-graph': { downloadCostesFile: async (id: string) => {
      state.downloads.set(id, (state.downloads.get(id) || 0) + 1);
      if (!state.texts.has(id) && !state.buffers.has(id)) throw new Error('Descarga fuera del mock cerrado');
      return state.buffers.get(id) || Buffer.from(`%PDF:${id}`);
    } },
  });
  const add = (f: PayrollDriveFile, text: string) => { state.texts.set(f.id, text); return f; };
  return { state, parser, sync, add };
}
type Harness = ReturnType<typeof harness>;
function noWrites(h: Harness) {
  assert.equal(h.state.transactions, 0, 'validación/dryRun no abre transacción');
  assert.equal(h.state.writeAttempts, 0, 'cero intentos de escritura');
  assert.equal(h.state.committedWrites, 0);
}
function warnings(result: any): string[] { return Array.from(result.incidencias); }
function genericWarning(result: any, filenames: string[] = []) {
  const messages = warnings(result);
  assert.equal(messages.length, 1, 'exactamente un aviso por base diferente');
  const message = messages[0];
  assert.match(message, /base.*IRPF|IRPF.*base/i);
  for (const privateValue of [PERSON, 'ALEJANDRO', 'MARTÍNEZ', 'MARTINEZ', NIF, DAVID, DAVID_NIF, ...filenames]) {
    assert.equal(message.toUpperCase().includes(privateValue.toUpperCase()), false, 'aviso no incluye identidad o fichero');
  }
  assert.doesNotMatch(message, /\d|\.pdf|Fichero:|NIF|persona:/i, 'aviso sin cifras, importes ni campos identificativos');
  return message;
}
async function parsed(h: Harness, text: string) {
  const id = `parser-only-${++h.state.parserFixtures}`;
  h.state.texts.set(id, text);
  const result = await h.parser.parseCostesIOPdf(Buffer.from(`%PDF:${id}`), 'fixture-sintetica.pdf');
  assert.equal(result.verificado, true, 'fixture debe quedar verificada por parser REAL');
  assert.equal(result.nominas.length, 1);
  return result.nominas[0];
}
function scenario(h: Harness, month = 8, base = 1000, changes: Partial<Amounts> = {}, includeDavid = month >= 9) {
  const files = [h.add(file('bulk', month, 'costes_io'), bulkText(month)), h.add(file('individual', month), individualText(month, { ...changes, baseIrpf: base }))];
  if (includeDavid) {
    h.state.employees.push(employee('david', DAVID_NIF, DAVID, 'david.perez@internetoperadores.com'));
    files.push(h.add(file('david', month, 'nomina_individual', DAVID), individualText(month, {}, DAVID, DAVID_NIF)));
  }
  return files;
}
const labels: Record<Field, string> = { devengadoTotal: 'bruto', netoPercibir: 'líquido', irpf: 'IRPF', ssTrabajador: 'Seguridad Social trabajador', ssEmpresa: 'Seguridad Social empresa', costeTotalEmpresa: 'coste total empresa' };
let passed = 0, failed = 0;
async function test(name: string, run: () => void | Promise<void>) {
  try { await run(); passed++; console.log(`ok ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error instanceof Error ? error.stack : String(error)}`); }
}
async function main() {
  await test('parser REAL conserva base individual diferente con seis cantidades iguales y contratos Production intactos', async () => {
    productionContracts();
    const h = harness(), summary = await parsed(h, bulkText()), individual = await parsed(h, individualText(8, { baseIrpf: 875.25 }));
    assert.equal(summary.tipo, 'NOMINA'); assert.equal(individual.tipo, 'NOMINA');
    assert.equal(summary.baseIrpf, 1000); assert.equal(individual.baseIrpf, 875.25);
    for (const field of FIELDS) assert.equal(summary[field], individual[field], field);
    assert.equal(individual.nombre, PERSON); assert.equal(individual.nif, NIF);
    for (const record of [summary, individual]) for (const field of [...FIELDS, 'baseIrpf'] as const) assert.equal(Number.isFinite(record[field]), true, field);
  });
  await test('helper default NOMINA y tipo explícito; LIQUIDACION conserva siete bloqueantes', async () => {
    const h = harness(), record = await parsed(h, individualText()), other = { ...record, baseIrpf: 875.25 };
    assert.equal(h.sync.payrollAmountsMatch(record, other), true);
    assert.equal(h.sync.payrollAmountsMatch(record, other, 'NOMINA'), true);
    assert.equal(h.sync.payrollAmountsMatch(record, other, 'LIQUIDACION'), false);
  });
  await test('dryRun base distinta: SUCCESS, aviso genérico, dos extracciones Production por PDF, una descarga y 0 writes', async () => {
    const h = harness(), files = scenario(h, 8, 875.25);
    const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
    assert.equal(result.success, true); assert.equal(result.empleados, 1); assert.equal(result.documentos, 1);
    genericWarning(result, files.map(f => f.name)); noWrites(h);
    for (const f of files) { assert.equal(h.state.downloads.get(f.id), 1); assert.equal(h.state.extractions.get(f.id), 2); }
  });
  const baselines = new Map<number, { result: any; payrolls: any[] }>();
  let canonicalWarning: string | undefined;
  for (let month = 1; month <= 11; month++) {
    await test(`2026-${String(month).padStart(2, '0')} sintético: bases iguales, sin avisos, importación solo mock`, async () => {
      const h = harness(), files = scenario(h, month);
      const result = await h.sync.syncPayrollMonth(2026, month, files, true);
      assert.equal(result.success, true); assert.equal(warnings(result).length, 0); noWrites(h);
      assert.equal(result.empleados, month >= 9 ? 2 : 1); assert.equal(result.documentos, month >= 9 ? 2 : 1);
      assert.equal(result.davidSeparadoVerificado, month >= 9);
      const imported = await h.sync.syncPayrollMonth(2026, month, files, false);
      assert.deepEqual(imported, result); assert.equal(h.state.transactions, 1);
      assert.equal(h.state.options.isolationLevel, 'Serializable'); assert.equal(h.state.options.timeout, 30000);
      for (const p of h.state.payrolls) for (const field of [...FIELDS, 'baseIrpf'] as const) assert.equal(p[field], MONEY[field]);
      baselines.set(month, { result, payrolls: h.state.payrolls });
    });
    await test(`2026-${String(month).padStart(2, '0')} sintético: solo base distinta, mismo dinero y autoridad individual`, async () => {
      const h = harness(), base = 875 + month / 100, files = scenario(h, month, base);
      const result = await h.sync.syncPayrollMonth(2026, month, files, true);
      assert.equal(result.success, true); noWrites(h);
      const warning = genericWarning(result, files.map(f => f.name));
      if (canonicalWarning === undefined) canonicalWarning = warning; else assert.equal(warning, canonicalWarning);
      const baseline = baselines.get(month); assert.ok(baseline);
      // Dos harnesses tienen prototipos de VM distintos: comparar toda la estructura
      // en el realm local, sin quitar campos del resultado salvo el aviso esperado.
      assert.deepEqual(JSON.parse(JSON.stringify({ ...result, incidencias: [] })), JSON.parse(JSON.stringify(baseline.result)));
      const imported = await h.sync.syncPayrollMonth(2026, month, files, false);
      assert.equal(imported.success, true); assert.equal(genericWarning(imported), warning);
      assert.equal(h.state.transactions, 1); assert.ok(h.state.committedWrites > 0);
      assert.equal(h.state.payrolls.find(p => p.empleadoId === 'alejandro').baseIrpf, base);
      for (const p of h.state.payrolls) {
        const before = baseline.payrolls.find(b => b.empleadoId === p.empleadoId); assert.ok(before);
        for (const field of FIELDS) assert.equal(p[field], before[field], field);
        if (p.empleadoId === 'david') assert.equal(p.baseIrpf, MONEY.baseIrpf);
      }
    });
  }
  for (const field of FIELDS) {
    await test(`${field}: dos céntimos y base distinta bloquean, diagnóstico excluye base NOMINA`, async () => {
      const helper = harness(), record = await parsed(helper, individualText());
      assert.equal(helper.sync.payrollAmountsMatch(record, { ...record, baseIrpf: 875.25, [field]: record[field] + 0.02 }, 'NOMINA'), false);
      const changes: Partial<Amounts> = field === 'ssEmpresa' ? { costeTotalEmpresa: 1200.02 } : { [field]: MONEY[field] + 0.02 };
      if (field === 'devengadoTotal') changes.costeTotalEmpresa = 1200.02;
      for (const dryRun of [true, false]) {
        const h = harness(), text = individualText(8, { ...changes, baseIrpf: 875.25 });
        const summary = await parsed(h, bulkText()), individual = await parsed(h, text);
        const expected = FIELDS.filter(f => Math.abs(cents(summary[f]) - cents(individual[f])) > 1).map(f => labels[f]);
        assert.ok(expected.includes(labels[field]), 'fixture realmente difiere en el campo probado');
        const files = [h.add(file('bulk', 8, 'costes_io'), bulkText()), h.add(file('individual'), text)];
        const result = await h.sync.syncPayrollMonth(2026, 8, files, dryRun, { diagnosticoSinImportes: true });
        assert.equal(result.success, false); assert.match(result.error, /importes de un PDF individual/); noWrites(h);
        assert.doesNotMatch(result.error, /base IRPF/i);
        if (dryRun) assert.ok(result.error.endsWith(`Campos: ${expected.join(', ')}.`));
        else assert.doesNotMatch(result.error, /Fichero:|Campos:/);
        assert.equal(h.state.downloads.get('individual'), 1);
      }
    });
    await test(`${field}: más/menos un céntimo se tolera aunque base difiera`, async () => {
      const helper = harness(), record = await parsed(helper, individualText());
      for (const delta of [-0.01, 0.01]) {
        assert.equal(helper.sync.payrollAmountsMatch(record, { ...record, baseIrpf: 875.25, [field]: record[field] + delta }), true);
        const changes: Partial<Amounts> = field === 'ssEmpresa' ? { costeTotalEmpresa: 1200 + delta } : { [field]: MONEY[field] + delta };
        if (field === 'devengadoTotal') changes.costeTotalEmpresa = 1200 + delta;
        const h = harness(), files = scenario(h, 8, 875.25, changes);
        const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
        assert.equal(result.success, true); genericWarning(result); noWrites(h);
      }
    });
  }
  await test('base +/-1c sin aviso; +/-2c con aviso; siempre persiste base individual', async () => {
    for (const delta of [-0.02, -0.01, 0.01, 0.02]) {
      const h = harness(), files = scenario(h, 8, 1000 + delta);
      const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
      assert.equal(result.success, true); noWrites(h);
      if (Math.abs(delta) > 0.01) genericWarning(result); else assert.equal(warnings(result).length, 0);
      assert.equal((await h.sync.syncPayrollMonth(2026, 8, files, false)).success, true);
      assert.equal(h.state.payrolls[0].baseIrpf, 1000 + delta);
    }
  });
  await test('base individual cero FINITA y no negativa es válida', async () => {
    const h = harness(), files = scenario(h, 8, 0);
    assert.equal((await parsed(h, individualText(8, { baseIrpf: 0 }))).baseIrpf, 0);
    const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
    assert.equal(result.success, true); genericWarning(result); noWrites(h);
    assert.equal((await h.sync.syncPayrollMonth(2026, 8, files, false)).success, true);
    assert.equal(h.state.payrolls[0].baseIrpf, 0);
  });
  for (const [name, invalid] of [['NaN', NaN], ['Infinity', Infinity], ['negativa', -0.01]] as const) {
    await test(`base ${name} en frontera del parser REAL bloquea con/sin resumen, 0 writes`, async () => {
      for (const withBulk of [true, false]) for (const dryRun of [true, false]) {
        const h = harness(), files = scenario(h, 8, 875.25); h.state.invalidBase = invalid;
        const result = await h.sync.syncPayrollMonth(2026, 8, withBulk ? files : files.slice(1), dryRun);
        assert.equal(result.success, false); noWrites(h);
      }
    });
  }
  for (const [name, token] of [['NaN', '.'], ['Infinity', '9'.repeat(310) + ',00']] as const) {
    await test(`parser REAL produce base ${name}: motor rechaza sin inyección`, async () => {
      const h = harness(), ordinary = individualText();
      const text = ordinary.replace('1.000,00 1.000,00 1.000,00 1.000,00 1.000,00 100,00', `${token} 1.000,00 ${token} 1.000,00 1.000,00 100,00`);
      const record = await parsed(h, text);
      assert.equal(Number.isFinite(record.baseIrpf), false, 'fixture no finita debe salir del parser real');
      const files = [h.add(file('bulk', 8, 'costes_io'), bulkText()), h.add(file('individual'), text)];
      const result = await h.sync.syncPayrollMonth(2026, 8, files, false);
      assert.equal(result.success, false); noWrites(h);
    });
  }
  await test('LIQUIDACION: base distinta bloquea y diagnóstico mantiene base IRPF', async () => {
    for (const dryRun of [true, false]) {
      const h = harness(), files = [h.add(file('bulk', 8, 'costes_io'), bulkText(8, {}, 'FINIQUITO')),
        h.add(file('settlement', 8, 'liquidacion'), individualText(8, { baseIrpf: 875.25 }, PERSON, NIF, 'FINIQUITO'))];
      const result = await h.sync.syncPayrollMonth(2026, 8, files, dryRun, { diagnosticoSinImportes: true });
      assert.equal(result.success, false); noWrites(h);
      assert.match(result.error, /importes de un PDF individual/);
      assert.doesNotMatch(result.error, /Fichero:|Campos:/, 'Production safeName no admite FINIQUITO: no portar el diagnóstico Stage');
    }
  });
  await test('LIQUIDACION: base +/-1c se tolera y +/-2c sigue bloqueando', async () => {
    const h = harness(), record = await parsed(h, individualText(8, {}, PERSON, NIF, 'FINIQUITO'));
    for (const delta of [-0.01, 0.01]) assert.equal(h.sync.payrollAmountsMatch(record, { ...record, baseIrpf: 1000 + delta }, 'LIQUIDACION'), true);
    for (const delta of [-0.02, 0.02]) assert.equal(h.sync.payrollAmountsMatch(record, { ...record, baseIrpf: 1000 + delta }, 'LIQUIDACION'), false);
  });
  await test('NOMINA + LIQUIDACION: autoridad individual suma base de otro componente del resumen', async () => {
    const settlement: Amounts = { devengadoTotal: 100, netoPercibir: 90, irpf: 5, ssTrabajador: 5, ssEmpresa: 20, costeTotalEmpresa: 120, baseIrpf: 80 };
    const h = harness(), files = [h.add(file('bulk', 8, 'costes_io'), bulkText(8, {}, 'MENSUAL', bulkRow(8, settlement, 'FINIQUITO'))),
      h.add(file('individual'), individualText(8, { baseIrpf: 875.25 })),
      h.add(file('settlement', 8, 'liquidacion'), individualText(8, settlement, PERSON, NIF, 'FINIQUITO'))];
    const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
    assert.equal(result.success, true); assert.equal(result.liquidacionesEnResumen, 1); assert.equal(result.documentos, 2); genericWarning(result); noWrites(h);
    assert.equal((await h.sync.syncPayrollMonth(2026, 8, files, false)).success, true);
    const p = h.state.payrolls[0]; assert.equal(p.baseIrpf, 955.25);
    for (const field of FIELDS) assert.equal(p[field], MONEY[field] + settlement[field]);
    assert.equal(p.liquidacionDevengado, 100); assert.equal(p.liquidacionNeto, 90); assert.equal(p.liquidacionCoste, 120);
    assert.equal(h.state.documents.length, 2); assert.equal(h.state.transactions, 1);
  });
  const rejected: [string, (h: Harness, files: PayrollDriveFile[]) => PayrollDriveFile[], RegExp][] = [
    ['NIF desconocido', (h, files) => { h.state.texts.set('individual', individualText(8, { baseIrpf: 875.25 }, PERSON, '00000002W')); return files; }, /personas sin ficha/],
    ['período incorrecto', (h, files) => { h.state.texts.set('individual', individualText(9, { baseIrpf: 875.25 })); return files; }, /período impreso/],
    ['persona incorrecta', (h, files) => { h.state.texts.set('individual', individualText(8, { baseIrpf: 875.25 }, 'OTRA PERSONA')); return files; }, /persona en el PDF/],
    ['individual no verificado', (h, files) => { h.state.texts.set('individual', individualText(8, { baseIrpf: 875.25, netoPercibir: 910 })); return files; }, /individual no cuadran/],
    ['individual duplicado', (h, files) => [...files, h.add(file('duplicate'), individualText(8, { baseIrpf: 875.25 }))], /Hay dos PDF/],
    ['resumen duplicado', (h, files) => [...files, h.add(file('duplicate-bulk', 8, 'costes_io'), bulkText())], /más de un resumen/],
    ['PDF corrupto', (h, files) => { h.state.corrupt.add('individual'); return files; }, /PDF no se ha podido leer/],
    ['archivo no PDF', (h, files) => { h.state.buffers.set('individual', Buffer.from('not a PDF')); return files; }, /no tiene formato PDF/],
    ['archivo sustituido', (h, files) => { h.state.payrolls.push({ id: 'existing', empleadoId: 'alejandro', mes: 8, anio: 2026, baseIrpf: 777 }); h.state.documents.push({ nominaId: 'existing', tipo: 'NOMINA', driveItemId: 'previous', nombre: 'previous.pdf' }); return files; }, /PDF vigente fue sustituido/],
    ['archivo enlazado a otro empleado', (h, files) => { h.state.documents.push({ nominaId: 'foreign', tipo: 'NOMINA', driveItemId: 'individual', nombre: 'foreign.pdf' }); return files; }, /mismo PDF aparece en dos nóminas/],
    ['finiquito clasificado como NOMINA', (h, files) => { h.state.texts.set('individual', individualText(8, { baseIrpf: 875.25 }, PERSON, NIF, 'FINIQUITO')); return files; }, /clasificación como nómina o liquidación/],
  ];
  for (const [name, alter, reason] of rejected) await test(`${name} no obtiene relajación por base distinta`, async () => {
    for (const dryRun of [true, false]) {
      const h = harness(), files = alter(h, scenario(h, 8, 875.25));
      if (name === 'archivo sustituido' || name === 'archivo enlazado a otro empleado') {
        // Production original valida ownership DESPUÉS de nomina.upsert dentro de
        // la transacción. dryRun no ejecuta ese control: no portar preflight Stage.
        if (dryRun) {
          const result = await h.sync.syncPayrollMonth(2026, 8, files, true);
          assert.equal(result.success, true); genericWarning(result); noWrites(h);
        } else {
          await assert.rejects(h.sync.syncPayrollMonth(2026, 8, files, false), reason);
          assert.equal(h.state.transactions, 1); assert.equal(h.state.writeAttempts, 1);
          assert.equal(h.state.committedWrites, 0, 'rollback mock descarta el upsert previo');
          assert.equal(h.state.documents.length, 1);
          assert.equal(h.state.payrolls.length, name === 'archivo sustituido' ? 1 : 0);
        }
        if (name === 'archivo sustituido') assert.equal(h.state.payrolls[0].baseIrpf, 777);
      } else {
        const result = await h.sync.syncPayrollMonth(2026, 8, files, dryRun);
        assert.equal(result.success, false); assert.match(result.error, reason); noWrites(h);
        if (name === 'PDF corrupto') { assert.equal(h.state.downloads.get('individual'), 3); assert.equal(h.state.extractions.get('individual'), 3); }
        if (name === 'archivo no PDF') { assert.equal(h.state.downloads.get('individual'), 3); assert.equal(h.state.extractions.has('individual'), false); }
      }
    }
  });
  for (const month of [9, 10, 11]) await test(`mes ${month}: David separado obligatorio y NIF correcto aun con base NOMINA distinta`, async () => {
    for (const wrongNif of [false, true]) for (const dryRun of [true, false]) {
      const h = harness(), files = scenario(h, month, 875.25);
      if (wrongNif) h.state.texts.set('david', individualText(month, {}, DAVID, NIF));
      else files.pop();
      const result = await h.sync.syncPayrollMonth(2026, month, files, dryRun);
      assert.equal(result.success, false); assert.match(result.error, /David|Hay dos PDF/); noWrites(h);
    }
  });
  console.log(`Base IRPF Production sintética: ${passed} ok, ${failed} fallos, ${passed + failed} pruebas. Motor/parser reales en VM; BD, red, Graph y PDFs reales: 0.`);
  console.log('LÍMITES: parser y motor Production reales en VM; pdf-parse, descarga y persistencia simulan textos/personas. Dos extracciones por PDF válido; negativos de ownership conservan el rollback mock y la ausencia de preflight en dryRun Production. No QA real ni sesiones/SQL/red/Graph/PDFs/importación reales; no Stage ni build.');
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
