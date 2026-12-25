import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import type { PayrollDriveFile } from '../lib/microsoft-graph';

// Ejecutar con node_modules/.bin/tsx scripts/test-area5-nominas-sync.ts.
// Solo se transpilan los dos módulos bajo prueba. Todo import de ejecución
// queda sustituido por mocks cerrados: no se carga Prisma, Graph ni pdf-parse.
const root = resolve(__dirname, '..');
type Payroll = { id: string; empleadoId: string; mes: number; anio: number; [key: string]: unknown };
type Document = { nominaId: string; driveItemId: string; tipo: string; nombre: string };
type Employee = { id: string; nif: string; nombreCompleto: string; email: string | null; fechaAlta: Date | null; antiguedadNomina: Date | null };
const employee = (id = 'e1', nif = '00000000T', nombreCompleto = 'PERSONA PRUEBA', email: string | null = null): Employee =>
  ({ id, nif, nombreCompleto, email, fechaAlta: null, antiguedadNomina: null });
const file = (id: string, tipo: PayrollDriveFile['tipo'] = 'nomina_individual', month = 8, person = 'PERSONA PRUEBA'): PayrollDriveFile =>
  ({ id, tipo, monthNum: month, month: month === 9 ? 'SEPTIEMBRE' : 'AGOSTO', name: `${tipo === 'liquidacion' ? 'FINIQUITO' : tipo === 'costes_io' ? 'COSTES' : 'NOMINA'} INTERNET OPERADORES_${person}.pdf` });
const monthlyText = (title = 'PERIODO DE LIQUIDACION', month = 'AGO', nif = '00000000T', person = 'PERSONA PRUEBA') => [
  'NIF. B00000000', title,
  `    ${person}  TECNICO  01 ENE 25  ${nif}`,
  'ANTIGUEDAD\n01 ENE 25', `MENS 01 ${month} 26 a 30 ${month} 26`,
  '995 COTIZACION CONTINGENCIAS 50,00', '999 TRIBUTACION I.R.P.F. 5,00 50,00',
  'REM. TOTAL BASE I.R.P.F. T. DEVENGADO', '1.000,00 1.000,00 1.000,00 1.000,00 1.000,00 100,00',
  'LIQUIDO A PERCIBIR', '900,00', '1.200,00', 'SWIFT/BIC:COSTE EMPRESA:',
].join('\n');
const bulkText = (month = 8, settlement = false) => [
  `Resumen de Nomina PAGA TOTAL DEL 01/${String(month).padStart(2, '0')}/2026`,
  '00000000T', 'MENSUAL', `30/${String(month).padStart(2, '0')}/2026`,
  '-50,00 -50,00 900,00 1.000,00 1.000,00 200,00 250,00', '000001 PERSONA PRUEBA',
  ...(settlement ? ['00000000T', 'FINIQUITO', `30/${String(month).padStart(2, '0')}/2026`, '100,00 100,00', '000001 PERSONA PRUEBA'] : []),
].join('\n');
const mixedText = [
  'DOCUMENTO DE LIQUIDACIÓN Y FINIQUITO', 'Apellidos y Nombre: PERSONA PRUEBA N.I.F.: 00000000T',
  'Indemnización 100,00', 'Totales 1.100,00 100,00', 'Importe Líquido a percibir 1.000,00',
  'En LLEIDA, a 30 de AGOSTO de 2026',
].join('\n');

function loadModule(relative: string, mocks: Record<string, unknown>) {
  const filename = resolve(root, relative);
  const js = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const exports: Record<string, any> = {};
  const context = vm.createContext({
    exports, module: { exports }, Buffer, Uint8Array, Date, Error, console,
    setTimeout: (callback: () => void) => { callback(); return 0; },
    require: (name: string) => {
      if (!(name in mocks)) throw new Error(`Import real prohibido en test: ${name}`);
      return mocks[name];
    },
    fetch: () => { throw new Error('Red real prohibida en test'); },
  });
  new vm.Script(js, { filename }).runInContext(context);
  return exports;
}

function harness() {
  const state = {
    employees: [employee()], payrolls: [] as Payroll[], documents: [] as Document[],
    texts: new Map<string, string>(), downloads: new Map<string, number>(), extractions: new Map<string, number>(),
    failures: new Map<string, Error[]>(), modernReads: 0, destroyed: 0,
    reads: 0, writeAttempts: 0, committedWrites: 0, transactions: 0, rollbacks: 0,
    transactionOptions: null as any, beforeTransaction: null as (() => void) | null,
  };
  const select = (row: any, fields?: Record<string, boolean>) => row && (fields
    ? Object.fromEntries(Object.keys(fields).filter(key => fields[key]).map(key => [key, row[key]])) : { ...row });
  const delegates = (payrolls: Payroll[], documents: Document[], employees: Employee[]) => ({
    nomina: {
      findUnique: async ({ where, select: fields }: any) => {
        state.reads++;
        const key = where.empleadoId_mes_anio;
        return select(payrolls.find(p => p.empleadoId === key.empleadoId && p.mes === key.mes && p.anio === key.anio), fields) || null;
      },
      findMany: async ({ where, select: fields }: any) => {
        state.reads++;
        return payrolls.filter(p => p.mes === where.mes && p.anio === where.anio).map(p => select(p, fields));
      },
      upsert: async ({ where, create, update }: any) => {
        state.writeAttempts++;
        const key = where.empleadoId_mes_anio;
        let row = payrolls.find(p => p.empleadoId === key.empleadoId && p.mes === key.mes && p.anio === key.anio);
        if (row) Object.assign(row, update);
        else { row = { id: `nomina-${key.empleadoId}-${key.mes}`, ...create }; payrolls.push(row!); }
        return { ...row };
      },
    },
    nominaDocumento: {
      findUnique: async ({ where, select: fields }: any) => {
        state.reads++;
        const key = where.nominaId_tipo;
        return select(documents.find(d => key ? d.nominaId === key.nominaId && d.tipo === key.tipo : d.driveItemId === where.driveItemId), fields) || null;
      },
      upsert: async ({ where, create, update }: any) => {
        state.writeAttempts++;
        const row = documents.find(d => d.driveItemId === where.driveItemId);
        if (row) Object.assign(row, update); else documents.push({ ...create });
      },
    },
    empleado: {
      findMany: async () => { state.reads++; return employees.map(e => ({ ...e })); },
      updateMany: async ({ where, data }: any) => {
        state.writeAttempts++;
        for (const e of employees) if (e.id === where.id && Object.keys(where).filter(k => k !== 'id').every(k => (e as any)[k] === where[k])) Object.assign(e, data);
      },
    },
  });
  const prisma = {
    ...delegates(state.payrolls, state.documents, state.employees),
    $transaction: async (callback: (tx: any) => Promise<void>, options: any) => {
      state.transactions++; state.transactionOptions = options;
      state.beforeTransaction?.();
      const payrolls = state.payrolls.map(p => ({ ...p }));
      const documents = state.documents.map(d => ({ ...d }));
      const employees = state.employees.map(e => ({ ...e }));
      const writesBefore = state.writeAttempts;
      try {
        await callback(delegates(payrolls, documents, employees));
        state.committedWrites += state.writeAttempts - writesBefore;
        state.payrolls.splice(0, state.payrolls.length, ...payrolls);
        state.documents.splice(0, state.documents.length, ...documents);
        state.employees.splice(0, state.employees.length, ...employees);
      } catch (error) { state.rollbacks++; throw error; }
    },
  };
  let modernText = '';
  const parser = loadModule('lib/nominas-parser.ts', {
    'pdf-parse': async (buffer: Buffer) => {
      const id = buffer.toString().slice(5);
      state.extractions.set(id, (state.extractions.get(id) || 0) + 1);
      const failure = state.failures.get(id)?.shift();
      modernText = state.texts.get(id) || '';
      if (failure) throw failure;
      return { text: modernText };
    },
    'pdfjs-dist/legacy/build/pdf.mjs': {
      getDocument: () => {
        state.modernReads++;
        return { promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({
          items: [{ str: modernText, transform: [1, 0, 0, 1, 0, 0], width: 100, hasEOL: true }],
        }) }) }), destroy: async () => { state.destroyed++; } };
      },
    },
  });
  const sync = loadModule('lib/nominas-sync.ts', {
    '@prisma/client': { Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' } } },
    '@/lib/prisma': prisma, '@/lib/nominas-parser': parser,
    '@/lib/microsoft-graph': { downloadCostesFile: async (id: string) => {
      state.downloads.set(id, (state.downloads.get(id) || 0) + 1);
      if (!state.texts.has(id)) throw new Error('PDF mock ausente');
      return Buffer.from(`%PDF:${id}`);
    } },
  });
  const add = (f: PayrollDriveFile, text = monthlyText()) => { state.texts.set(f.id, text); return f; };
  const seed = (id = 'current', employeeId = 'e1', month = 8) => {
    state.payrolls.push({ id, empleadoId: employeeId, mes: month, anio: 2026, devengadoTotal: 777 });
    return id;
  };
  return { state, parser, sync, add, seed };
}
function noWrites(h: ReturnType<typeof harness>) {
  assert.equal(h.state.writeAttempts, 0, 'dryRun/validación no debe intentar escribir');
  assert.equal(h.state.committedWrites, 0);
  assert.equal(h.state.transactions, 0, 'dryRun/validación no debe abrir transacción de escritura');
}
async function parse(h: ReturnType<typeof harness>, text: string) {
  if (h.parser.parseCostesIOText) return h.parser.parseCostesIOText(text, 'synthetic.pdf');
  h.state.texts.set('parser-fixture', text);
  return h.parser.parseCostesIOPdf(Buffer.from('%PDF:parser-fixture'));
}

let passed = 0, failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`ok ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`); }
}
async function main() {
  await test('mensual: PERIODO DE LIQUIDACION no es finiquito (regresión)', async () => {
    const h = harness();
    const text = monthlyText();
    assert.equal(/\b(?:FINIQUITO|LIQUIDACI[ÓO]N)\b/i.test(text), true, 'la regla antigua confundía la cabecera');
    const result = await parse(h, text);
    assert.equal(result.verificado, true);
    assert.equal(result.nominas[0].tipo, 'NOMINA');
    assert.equal(result.nominas[0].nif, '00000000T');
  });
  await test('títulos explícitos FINIQUITO y Documento de liquidación siguen siendo LIQUIDACION', async () => {
    for (const title of ['FINIQUITO', 'Documento de liquidación', 'DOCUMENTO DE\nLIQUIDACION Y FINIQUITO']) {
      for (const text of [monthlyText(title), `${title}\n${monthlyText('PERIODO DE LIQUIDACION')}`]) {
        const result = await parse(harness(), text);
        assert.equal(result.nominas[0].tipo, 'LIQUIDACION');
        assert.equal(result.verificado, true);
      }
    }
  });
  await test('API pura síncrona y wrapper PDF compatible comparten resultado', async () => {
    const h = harness();
    assert.equal(typeof h.parser.parseCostesIOText, 'function');
    for (const [id, text] of [['monthly', monthlyText()], ['bulk', bulkText()]]) {
      h.state.texts.set(id, text);
      const pure = h.parser.parseCostesIOText(text, 'synthetic.pdf');
      assert.equal(pure instanceof Promise, false);
      assert.equal(h.state.extractions.size, id === 'monthly' ? 0 : 1);
      assert.deepEqual(await h.parser.parseCostesIOPdf(Buffer.from(`%PDF:${id}`), 'synthetic.pdf'), pure);
      assert.equal(h.state.extractions.get(id), 1);
    }
  });
  await test('dryRun válido nuevo: una extracción por resumen/individual, cero escrituras', async () => {
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText()), h.add(file('payslip'))], true);
    assert.equal(result.success, true); assert.equal(result.empleados, 1); assert.equal(result.documentos, 1);
    assert.equal(h.state.extractions.get('bulk'), 1); assert.equal(h.state.extractions.get('payslip'), 1);
    noWrites(h);
  });
  await test('dryRun válido documento vigente: comprueba BD y no escribe', async () => {
    const h = harness(); const id = h.seed();
    h.state.documents.push({ nominaId: id, driveItemId: 'payslip', tipo: 'NOMINA', nombre: 'old.pdf' });
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('payslip'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, true); assert.ok(h.state.reads >= 4);
    noWrites(h); assert.equal(h.state.payrolls[0].devengadoTotal, 777);
  });
  await test('dryRun rechaza driveItemId sustituido antes de éxito, cero escrituras', async () => {
    const h = harness(); const id = h.seed();
    h.state.documents.push({ nominaId: id, driveItemId: 'previous-item', tipo: 'NOMINA', nombre: 'old.pdf' });
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('replacement'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /PDF vigente fue sustituido/);
    noWrites(h);
  });
  await test('dryRun rechaza item enlazado a otra nómina existente, cero escrituras', async () => {
    const h = harness(); h.seed();
    h.state.documents.push({ nominaId: 'foreign-payroll', driveItemId: 'shared', tipo: 'NOMINA', nombre: 'foreign.pdf' });
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('shared'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /mismo PDF aparece en dos nóminas/);
    noWrites(h);
  });
  await test('dryRun rechaza item ajeno aunque nómina destino aún no exista', async () => {
    const h = harness();
    h.state.documents.push({ nominaId: 'foreign-payroll', driveItemId: 'shared', tipo: 'NOMINA', nombre: 'foreign.pdf' });
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('shared'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /mismo PDF aparece en dos nóminas/);
    noWrites(h);
  });
  await test('importación rechaza también conflicto conocido sin escribir parcialmente', async () => {
    const h = harness(); const id = h.seed();
    h.state.documents.push({ nominaId: id, driveItemId: 'previous-item', tipo: 'NOMINA', nombre: 'old.pdf' });
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('replacement'), monthlyText('RECIBO MENSUAL'))], false);
    assert.equal(result.success, false); assert.match(result.error || '', /PDF vigente fue sustituido/);
    noWrites(h);
  });
  await test('carrera: sustitución tras preflight revierte TODO el mes en Serializable', async () => {
    const h = harness(); h.state.employees.push(employee('e2', '00000001R', 'OTRA PERSONA'));
    h.seed('first', 'e1'); h.seed('second', 'e2');
    h.state.beforeTransaction = () => h.state.documents.push({ nominaId: 'second', driveItemId: 'concurrent-old', tipo: 'NOMINA', nombre: 'race.pdf' });
    await assert.rejects(() => h.sync.syncPayrollMonth(2026, 8, [
      h.add(file('first-item'), monthlyText('RECIBO MENSUAL')),
      h.add(file('second-item', 'nomina_individual', 8, 'OTRA PERSONA'), monthlyText('RECIBO MENSUAL', 'AGO', '00000001R', 'OTRA PERSONA')),
    ], false), /PDF vigente fue sustituido/);
    assert.ok(h.state.writeAttempts > 1, 'se habían preparado escrituras del primer empleado');
    assert.equal(h.state.committedWrites, 0); assert.equal(h.state.rollbacks, 1);
    assert.equal(h.state.transactionOptions.isolationLevel, 'Serializable');
    assert.equal(h.state.transactionOptions.timeout, 30000);
    assert.ok(h.state.payrolls.every(p => p.devengadoTotal === 777));
    assert.ok(h.state.employees.every(e => e.fechaAlta === null && e.antiguedadNomina === null));
    assert.equal(h.state.documents.length, 1); assert.equal(h.state.documents[0].driveItemId, 'concurrent-old');
  });
  await test('carrera: item enlazado a otra nómina tras preflight se rechaza en transacción', async () => {
    const h = harness(); h.seed();
    h.state.beforeTransaction = () => h.state.documents.push({ nominaId: 'foreign', driveItemId: 'shared', tipo: 'NOMINA', nombre: 'race.pdf' });
    await assert.rejects(() => h.sync.syncPayrollMonth(2026, 8, [h.add(file('shared'), monthlyText('RECIBO MENSUAL'))], false), /mismo PDF aparece en dos nóminas/);
    assert.equal(h.state.committedWrites, 0); assert.equal(h.state.rollbacks, 1);
    assert.equal(h.state.payrolls[0].devengadoTotal, 777);
  });
  await test('importación válida: resumen no se suma otra vez al individual y commit atómico', async () => {
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText()), h.add(file('payslip'))], false);
    assert.equal(result.success, true); assert.equal(h.state.payrolls.length, 1);
    assert.equal(h.state.payrolls[0].devengadoTotal, 1000); assert.equal(h.state.payrolls[0].costeTotalEmpresa, 1200);
    assert.equal(h.state.documents.length, 1); assert.equal(h.state.committedWrites, 4);
    assert.equal(h.state.transactionOptions.isolationLevel, 'Serializable');
  });
  await test('liquidación conjunta se concilia sin doble contabilización y con una extracción', async () => {
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText(8, true)), h.add(file('mixed', 'liquidacion'), mixedText)], false);
    assert.equal(result.success, true); assert.equal(result.liquidacionesEnResumen, 1);
    assert.equal(h.state.payrolls[0].devengadoTotal, 1100); assert.equal(h.state.payrolls[0].netoPercibir, 1000);
    assert.equal(h.state.extractions.get('mixed'), 1); assert.equal(h.state.extractions.get('bulk'), 1);
  });
  await test('liquidación conjunta discrepante al céntimo no escribe', async () => {
    const h = harness();
    const text = mixedText.replace('1.100,00 100,00', '1.100,01 100,00').replace('1.000,00', '1.000,01');
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText(8, true)), h.add(file('mixed', 'liquidacion'), text)], true);
    assert.equal(result.success, false); assert.match(result.error || '', /liquidación conjunta no coincide al céntimo/); noWrites(h);
  });
  await test('período incorrecto y nombre incorrecto no se reintentan ni escriben', async () => {
    for (const [text, reason] of [[monthlyText('RECIBO MENSUAL', 'SEP'), /período impreso/], [monthlyText('RECIBO MENSUAL', 'AGO', '00000000T', 'OTRA PERSONA'), /persona en el PDF/]] as const) {
      const h = harness();
      const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('payslip'), text)], true);
      assert.equal(result.success, false); assert.match(result.error || '', reason);
      assert.equal(h.state.downloads.get('payslip'), 1); noWrites(h);
    }
  });
  await test('NIF desconocido bloquea el mes entero, nunca importación parcial', async () => {
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText()), h.add(file('unknown'), monthlyText('RECIBO MENSUAL', 'AGO', '00000002W'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /personas sin ficha/); noWrites(h);
  });
  await test('conciliación conserva tolerancia de un céntimo y rechaza dos sin reintentar', async () => {
    const h = harness(); const record = (await parse(h, monthlyText('RECIBO MENSUAL'))).nominas[0];
    assert.equal(h.sync.payrollAmountsMatch(record, { ...record, netoPercibir: 900.01 }), true);
    assert.equal(h.sync.payrollAmountsMatch(record, { ...record, netoPercibir: 900.02 }), false);
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('bulk', 'costes_io'), bulkText()), h.add(file('payslip'), monthlyText('RECIBO MENSUAL').replace('900,00', '900,02'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /importes de un PDF individual/);
    assert.equal(h.state.downloads.get('payslip'), 1); noWrites(h);
  });
  await test('octubre sintético: detalle opcional sólo Comprobar, fichero y campos sin cifras', async () => {
    const generic = 'Los importes de un PDF individual no concuerdan con el resumen de costes. No se ha contabilizado el mes.';
    for (const [dryRun, enabled, expected] of [[true, true, true], [true, false, false], [false, true, false], [false, false, false]] as const) {
      const h = harness();
      const individual = { ...file('payslip', 'nomina_individual', 10), name: 'NÓMINAS IO OCTUBRE 2026_PERSONA PRUEBA.pdf' };
      // Líquido +0,02 y coste empresa +0,03: no modificar el validador para aceptar el caso.
      const text = monthlyText('RECIBO MENSUAL', 'OCT').replace('900,00', '900,02').replace('1.200,00', '1.200,03');
      const result = await h.sync.syncPayrollMonth(2026, 10, [h.add(file('bulk', 'costes_io', 10), bulkText(10)), h.add(individual, text)], dryRun, { diagnosticoSinImportes: enabled });
      assert.equal(result.success, false); noWrites(h);
      if (expected) {
        assert.equal(result.error, `${generic} Fichero: ${individual.name}. Campos: líquido, Seguridad Social empresa, coste total empresa.`);
        assert(!/900|1200|1\.200|00000000|PERSONA PRUEBA.*NIF/.test(result.error));
      } else assert.equal(result.error, generic);
      assert.equal(h.state.downloads.get('payslip'), 1, 'discrepancia no se reintenta');
    }
  });
  await test('clasificación explícita de finiquito no puede entrar como nómina mensual', async () => {
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('payslip'), monthlyText('FINIQUITO'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /clasificación como nómina o liquidación/); noWrites(h);
  });
  await test('dryRun acepta liquidación explícita válida, una extracción y cero escrituras', async () => {
    for (const title of ['FINIQUITO', 'Documento de liquidación']) {
      const h = harness();
      const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('settlement', 'liquidacion'), `${title}\n${monthlyText('PERIODO DE LIQUIDACION')}`)], true);
      assert.equal(result.success, true); assert.equal(result.empleados, 1); assert.equal(result.documentos, 1);
      assert.equal(h.state.extractions.get('settlement'), 1); noWrites(h);
    }
  });
  await test('duplicados de resumen e individual y resumen ausente siguen bloqueando', async () => {
    for (const files of [[file('b1', 'costes_io'), file('b2', 'costes_io')], [file('only-david', 'nomina_individual', 9)]]) {
      const h = harness(); const result = await h.sync.syncPayrollMonth(2026, files[0].monthNum, files, true);
      assert.equal(result.success, false); assert.equal(h.state.downloads.size, 0); noWrites(h);
    }
    const h = harness();
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('one'), monthlyText('RECIBO MENSUAL')), h.add(file('two'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, false); assert.match(result.error || '', /Hay dos PDF/); noWrites(h);
  });
  await test('desde septiembre David separado obligatorio y NIF verificado', async () => {
    const missing = harness(); missing.state.employees.push(employee('david', '00000001R', 'DAVID PEREZ', 'david.perez@internetoperadores.com'));
    const bad = await missing.sync.syncPayrollMonth(2026, 9, [missing.add(file('bulk', 'costes_io', 9), bulkText(9))], true);
    assert.equal(bad.success, false); assert.match(bad.error || '', /Falta el recibo individual separado de David/); noWrites(missing);
    const h = harness(); h.state.employees.push(employee('david', '00000001R', 'DAVID PEREZ', 'david.perez@internetoperadores.com'));
    const good = await h.sync.syncPayrollMonth(2026, 9, [h.add(file('bulk', 'costes_io', 9), bulkText(9)), h.add(file('david', 'nomina_individual', 9, 'DAVID PEREZ'), monthlyText('PERIODO DE LIQUIDACION', 'SEP', '00000001R', 'DAVID PEREZ'))], true);
    assert.equal(good.success, true); assert.equal(good.davidSeparadoVerificado, true); assert.equal(good.empleados, 2);
    assert.equal(h.state.extractions.get('bulk'), 1); assert.equal(h.state.extractions.get('david'), 1); noWrites(h);
  });
  await test('fallback XRef se mantiene y destruye el documento moderno', async () => {
    const h = harness(); h.state.failures.set('xref', [new Error('Invalid XRef entry')]);
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('xref'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, true); assert.equal(h.state.modernReads, 1); assert.equal(h.state.destroyed, 1);
    assert.equal(h.state.downloads.get('xref'), 1); assert.equal(h.state.extractions.get('xref'), 1); noWrites(h);
  });
  await test('lectura transitoria se reintenta, no duplica extracción en intento correcto', async () => {
    const h = harness(); h.state.failures.set('transient', [new Error('Lectura transitoria simulada')]);
    const result = await h.sync.syncPayrollMonth(2026, 8, [h.add(file('transient'), monthlyText('RECIBO MENSUAL'))], true);
    assert.equal(result.success, true); assert.equal(h.state.downloads.get('transient'), 2);
    assert.equal(h.state.extractions.get('transient'), 2); assert.equal(h.state.modernReads, 0); noWrites(h);
  });
  console.log(`Nóminas sintéticas: ${passed} ok, ${failed} fallos. Sin BD, Azure, Graph ni PDF reales.`);
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
