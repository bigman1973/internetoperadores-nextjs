import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

/**
 * Ejecutar desde la raíz: node_modules/.bin/tsx scripts/test-area5-nominas-diagnostico-production.ts
 * Fuentes REALES Production: motor, ruta y página; transpileModule + VM.
 * No importa runtime de aplicación en el host. Imports cerrados; sesión, Prisma,
 * parser Production parseCostesIOPdf y Graph son mocks. Una fixture compuesta,
 * octubre 2026, PERSONA PRUEBA / 00000000T, con variaciones locales.
 * Sin sesiones, PDFs, SQL, red, Graph ni escrituras de datos reales.
 * VM ejecuta fuentes locales de confianza: no es una frontera contra código hostil.
 * No incorpora parser, guard ACL, fetchRespuestaNominas ni reglas UI de Stage.
 */
const ROOT = resolve(__dirname, '..');
const SOURCES = {
  engine: 'lib/nominas-sync.ts',
  route: 'app/api/admin/nominas/sync/route.ts',
  page: 'app/admin/empleados/nominas/page.tsx',
} as const;
const SAFE_NAME = 'NÓMINAS IO OCTUBRE 2026__PERSONA PRUEBA.pdf';
const GENERIC = 'Los importes de un PDF individual no concuerdan con el resumen de costes. No se ha contabilizado el mes.';
const LABELS = {
  devengadoTotal: 'bruto', netoPercibir: 'líquido', irpf: 'IRPF',
  ssTrabajador: 'Seguridad Social trabajador', ssEmpresa: 'Seguridad Social empresa',
  baseIrpf: 'base IRPF', costeTotalEmpresa: 'coste total empresa',
} as const;
type Field = keyof typeof LABELS;
const FIELDS = Object.keys(LABELS) as Field[];
const BASE = {
  mes: 10, anio: 2026, nombre: 'PERSONA PRUEBA', nif: '00000000T', tipo: 'NOMINA',
  devengadoTotal: 1000, netoPercibir: 900, irpf: 50, ssTrabajador: 50,
  ssEmpresa: 200, baseIrpf: 1000, costeTotalEmpresa: 1200, complementoEspecie: 0,
};
const DEFAULT_DIFF = { netoPercibir: 900.02, costeTotalEmpresa: 1200.03 };
const INPUT = { anio: 2026, meses: [10], dryRun: true };
const plain = (value: unknown): any => JSON.parse(JSON.stringify(value));
const compiled = new Map<string, string>();
const sources = new Map<string, string>();
for (const relative of Object.values(SOURCES)) {
  const filename = resolve(ROOT, relative);
  const source = readFileSync(filename, 'utf8');
  sources.set(relative, source);
  const result = ts.transpileModule(source, {
    fileName: filename, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const errors = result.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error) ?? [];
  assert.equal(errors.length, 0, `Error de transpilación en ${relative}: ${errors.map(e => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join('; ')}`);
  compiled.set(relative, result.outputText);
}

class MockNextResponse extends Response {
  static json(body: unknown, init: ResponseInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    return new MockNextResponse(JSON.stringify(body), { ...init, headers });
  }
}
type Principal = { id: number; activo: boolean; rol: string; roles: string[] };
const principal = (rol = 'SUPER_ADMIN', roles: string[] = []): Principal => ({ id: 101, activo: true, rol, roles });
const session = (id: unknown = '101', role = 'SUPER_ADMIN'): any => ({ user: {
  id, email: 'fixture-admin@example.invalid', userType: 'admin', role, roles: ['SUPER_ADMIN'],
} });
type Options = { name?: string; person?: string; diff?: Partial<typeof BASE>; session?: any;
  principal?: Principal | null; discoveryError?: boolean; parserError?: boolean;
  tipo?: 'NOMINA' | 'LIQUIDACION' };

function harness(options: Options = {}) {
  const calls: { name: string; args: any[] }[] = [];
  const unexpected: string[] = [];
  const counters = { transactions: 0, writes: 0, employeeReads: 0, parser: 0, downloads: 0 };
  const mark = (name: string, ...args: any[]) => calls.push({ name, args });
  function forbidden(name: string): never {
    unexpected.push(name);
    throw new Error(`Operación/import inesperado y prohibido: ${name}`);
  }
  function closed(name: string, target: Record<string, any>): any {
    return new Proxy(Object.freeze(target), {
      get(object, key, receiver) {
        if (!Object.hasOwn(object, key)) return forbidden(`${name}.${String(key)}`);
        return Reflect.get(object, key, receiver);
      },
    });
  }
  const name = options.name ?? SAFE_NAME;
  const person = options.person ?? BASE.nombre;
  const summary = { ...BASE, nombre: person, tipo: options.tipo ?? BASE.tipo };
  const individual = { ...summary, ...(options.diff ?? DEFAULT_DIFF) };
  const files = Object.freeze([
    Object.freeze({ id: 'fixture-summary', name: 'COSTES INTERNET OPERADORES OCTUBRE 2026.pdf', month: 'OCTUBRE', monthNum: 10, tipo: 'costes_io' }),
    Object.freeze({ id: 'fixture-receipt', name, month: 'OCTUBRE', monthNum: 10, tipo: options.tipo === 'LIQUIDACION' ? 'liquidacion' : 'nomina_individual' }),
  ]);
  const sqlPrincipal = options.principal === undefined ? principal() : options.principal;
  const authSession = options.session === undefined ? session() : options.session;
  const write = (name: string) => () => { counters.writes++; return forbidden(name); };
  const db = closed('prisma', {
    usuarioAdmin: closed('usuarioAdmin', {
      async findUnique(query: any) {
        mark('sql.usuarioAdmin.findUnique', query);
        assert.deepEqual(plain(query), { where: { email: authSession.user.email }, select: { id: true, activo: true, rol: true, roles: true } }, 'Conservar autorización SQL legacy por email');
        return sqlPrincipal ? { ...sqlPrincipal, roles: [...sqlPrincipal.roles] } : null;
      },
    }),
    empleado: closed('empleado', {
      async findMany(query: any) {
        counters.employeeReads++; mark('sql.empleado.findMany', query);
        assert.deepEqual(plain(query), { select: { id: true, nif: true, nombreCompleto: true, email: true, fechaAlta: true, antiguedadNomina: true } });
        return [{ id: 'fixture-employee', nif: BASE.nif, nombreCompleto: person, email: null, fechaAlta: null, antiguedadNomina: null }];
      },
      update: write('empleado.update'), updateMany: write('empleado.updateMany'),
      create: write('empleado.create'), upsert: write('empleado.upsert'), delete: write('empleado.delete'),
    }),
    nomina: closed('nomina', {
      async groupBy(query: any) {
        mark('sql.nomina.groupBy', query);
        assert.deepEqual(plain(query), { by: ['mes'], where: { anio: 2026 }, _count: { _all: true } });
        return [];
      },
      upsert: write('nomina.upsert'), create: write('nomina.create'), update: write('nomina.update'),
      updateMany: write('nomina.updateMany'), delete: write('nomina.delete'), deleteMany: write('nomina.deleteMany'),
    }),
    nominaDocumento: closed('nominaDocumento', {
      upsert: write('nominaDocumento.upsert'), create: write('nominaDocumento.create'),
      update: write('nominaDocumento.update'), delete: write('nominaDocumento.delete'),
    }),
    $transaction: () => { counters.transactions++; return forbidden('prisma.$transaction'); },
    $executeRaw: write('prisma.$executeRaw'), $executeRawUnsafe: write('prisma.$executeRawUnsafe'),
    $queryRaw: () => forbidden('prisma.$queryRaw'), $queryRawUnsafe: () => forbidden('prisma.$queryRawUnsafe'),
  });
  const parser = closed('parser.Production', {
    async parseCostesIOPdf(buffer: Buffer, filename: string) {
      counters.parser++; mark('parser.parseCostesIOPdf', buffer.toString(), filename);
      if (options.parserError) throw new Error('PRIVATE_SQLSTATE_FIXTURE');
      const id = buffer.toString().slice('%PDF:'.length);
      assert.ok(id === files[0].id || id === files[1].id);
      assert.equal(filename, id === files[0].id ? files[0].name : files[1].name);
      return { mes: 10, anio: 2026, verificado: true, nominas: [{ ...(id === files[0].id ? summary : individual) }] };
    },
    async extractPayrollPdfText(buffer: Buffer) { mark('parser.extractPayrollPdfText', buffer.toString()); return 'TEXTO PDF SINTÉTICO'; },
    extractProfessionalCategoryFromPayrollText: () => null,
    extractPayrollSeniorityDate: () => null,
    extractPayrollReimbursements: () => null,
    parseCombinedSettlementReceipt: () => null,
  });
  const graph = closed('graph.mock', {
    async downloadCostesFile(id: string) {
      counters.downloads++; mark('graph.downloadCostesFile', id);
      assert.ok(files.some(file => file.id === id));
      return Buffer.from(`%PDF:${id}`);
    },
    async findCostesFiles(...args: any[]) {
      mark('graph.findCostesFiles', ...args);
      if (options.discoveryError) throw new Error('PRIVATE_GRAPH_FIXTURE');
      return files;
    },
  });
  const authOptions = Object.freeze({ fixture: true });
  function load(relative: string, mocks: Record<string, any>, globals: Record<string, any> = {}) {
    assert.ok(compiled.has(relative), `Fuente no autorizada ${relative}`);
    const module = { exports: {} as any };
    const context = vm.createContext({
      module, exports: module.exports, Buffer, Uint8Array, Date, Error, URL, Set,
      console: { error: (...args: any[]) => mark('console.error', ...args) },
      setTimeout: (callback: () => void) => { callback(); return 0; },
      fetch: () => forbidden('fetch.real'),
      require: (name: string) => {
        if (!Object.hasOwn(mocks, name)) return forbidden(`require:${name}`);
        return mocks[name];
      },
      ...globals,
    }, { codeGeneration: { strings: false, wasm: false } });
    new vm.Script(compiled.get(relative)!, { filename: resolve(ROOT, relative) }).runInContext(context, { timeout: 5000 });
    return module.exports;
  }
  const engine = load(SOURCES.engine, {
    '@prisma/client': closed('Prisma.module', { Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' } } }),
    '@/lib/prisma': closed('prisma.module', { __esModule: true, default: db }),
    '@/lib/microsoft-graph': graph, '@/lib/nominas-parser': parser,
  });
  const route = load(SOURCES.route, {
    'next/server': closed('next.server', { NextResponse: MockNextResponse }),
    'next-auth': closed('next.auth', { async getServerSession(config: any) {
      assert.equal(config, authOptions); mark('session'); return authSession;
    } }),
    '@/lib/auth': closed('auth', { authOptions }),
    '@/lib/prisma': closed('prisma.module', { __esModule: true, default: db }),
    '@/lib/microsoft-graph': graph,
    '@/lib/nominas-sync': closed('motor.real', { async syncPayrollMonth(...args: any[]) {
      mark('syncPayrollMonth', ...args); return engine.syncPayrollMonth(...args);
    } }),
  });
  const named = (name: string) => calls.filter(call => call.name === name);
  const noEffects = () => {
    assert.equal(counters.transactions, 0, 'Cero transacciones incluso en mismatch de importación');
    assert.equal(counters.writes, 0, 'Cero intentos de escritura');
    assert.deepEqual(unexpected, [], 'Ninguna operación inesperada capturada silenciosamente');
  };
  async function mismatch(dryRun = true, flag?: unknown) {
    // Distinguir omisión del segundo argumento de undefined explícito.
    const actualFlag = arguments.length >= 2 ? flag : true;
    const result = await engine.syncPayrollMonth(2026, 10, files, dryRun, { diagnosticoSinImportes: actualFlag });
    noEffects();
    assert.equal(result.success, false); assert.equal(result.mes, 10);
    assert.equal(result.empleados, 0); assert.equal(result.documentos, 0);
    assert.ok(result.error?.startsWith(GENERIC), 'Llegar al mismatch real, no a identidad/periodo/ausencia de David');
    assert.equal(counters.employeeReads, 1); assert.equal(counters.parser, 2); assert.equal(counters.downloads, 2, 'Mismatch sin reintentos');
    return result;
  }
  async function request(method: 'GET' | 'POST' = 'POST', body: any = INPUT, malformed = false) {
    const response = await route[method]({
      nextUrl: new URL('https://fixture.example.invalid/api/admin/nominas/sync?anio=2026&dryRun=true&diagnosticoSinImportes=true'),
      headers: new Headers({ 'content-type': 'application/json' }),
      async json() { mark('body'); if (malformed) throw new SyntaxError('JSON sintético inválido'); return body; },
    });
    assert.ok(response instanceof Response); noEffects(); return response as Response;
  }
  return { engine, files, counters, unexpected, calls, named, noEffects, mismatch, request, load };
}

function diagnostic(name = SAFE_NAME, fields: Field[] = ['netoPercibir', 'costeTotalEmpresa']) {
  return `${GENERIC} Fichero: ${name}. Campos: ${fields.map(field => LABELS[field]).join(', ')}.`;
}
async function routeMismatch(h: ReturnType<typeof harness>, enabled: boolean, body: any = INPUT) {
  const response = await h.request('POST', body);
  assert.equal(response.status, 422, 'Mismatch mantiene HTTP 422 de negocio');
  const data = await response.json();
  const args = h.named('syncPayrollMonth')[0]?.args;
  assert.equal(args?.length, 5); assert.equal(args[0], 2026); assert.equal(args[1], 10);
  assert.equal(args[2], h.files); assert.equal(args[3], body.dryRun === true);
  assert.deepEqual(plain(args[4]), { diagnosticoSinImportes: enabled });
  assert.equal(data.success, false); assert.equal(data.dryRun, body.dryRun === true);
  assert.equal(data.resultados.length, 1); assert.equal(data.resultados[0].success, false);
  assert.equal(data.resultados[0].error, enabled ? diagnostic() : GENERIC);
  assert.deepEqual(data.resumen, { totalArchivos: 2, exitosos: 0, fallidos: 1, documentosVinculados: 0 });
  assert.doesNotMatch(JSON.stringify(data), /00000000T|900[.,]02|1200[.,]03|diagnosticoSinImportes/);
  assert.deepEqual(plain(h.named('graph.findCostesFiles').map(c => c.args)), [[2026, [10]]]);
  assert.deepEqual(h.calls.map(c => c.name).filter(n => ['session', 'sql.usuarioAdmin.findUnique', 'body', 'graph.findCostesFiles', 'syncPayrollMonth'].includes(n)),
    ['session', 'sql.usuarioAdmin.findUnique', 'body', 'graph.findCostesFiles', 'syncPayrollMonth']);
  return data;
}

type Element = { type: any; props: Record<string, any> };
const catalog = () => ({ anio: 2026, archivosOneDrive: [{
  id: 'fixture-month', name: 'Octubre 2026', month: 'OCTUBRE', monthNum: 10, loaded: false,
  empleadosEnBD: 0, archivosDetectados: 2, individuales: 1, liquidaciones: 0, resumenDisponible: true,
}], mesesCargados: [], totalMesesDisponibles: 1, totalMesesCargados: 0 });
const json = (data: unknown, status = 200) => MockNextResponse.json(data, { status });
function pageHarness(initialResult: any = null) {
  const h = harness();
  const hooks: any[] = [];
  const queue: Response[] = [json(catalog())];
  const requests: { url: string; init?: RequestInit }[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const react = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = index === 0 ? 2026 : index === 6 ? initialResult : typeof initial === 'function' ? initial() : initial;
      return [hooks[index], (value: any) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }];
    },
    useRef(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
    useEffect(callback: () => void, deps: any[]) {
      const index = cursor++; const previous = hooks[index];
      if (!previous || deps.some((value, i) => value !== previous[i])) { hooks[index] = [...deps]; effects.push(callback); }
    },
  };
  const jsx = (type: any, props: Record<string, any>): Element => ({ type, props: props ?? {} });
  const page = h.load(SOURCES.page, {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'next/link': { __esModule: true, default: 'a' },
    '@heroicons/react/24/outline': Object.fromEntries(['CloudArrowUpIcon', 'ArrowPathIcon', 'DocumentArrowUpIcon', 'CheckCircleIcon', 'XCircleIcon', 'ExclamationTriangleIcon', 'ArrowLeftIcon'].map(name => [name, 'svg'])),
  }, {
    async fetch(url: string, init?: RequestInit) {
      requests.push({ url, init });
      assert.ok(queue.length, 'No se permite fetch no previsto, ni red real');
      return queue.shift()!;
    },
  });
  const render = (): Element => { cursor = 0; return page.default(); };
  function nodes(node: any): Element[] {
    if (Array.isArray(node)) return node.flatMap(nodes);
    if (!node || typeof node !== 'object') return [];
    return [node, ...nodes(node.props?.children)];
  }
  function text(node: any): string {
    if (Array.isArray(node)) return node.map(text).join('');
    if (node == null || typeof node === 'boolean') return '';
    return typeof node === 'object' ? text(node.props?.children) : String(node);
  }
  const buttons = (label: string) => nodes(render()).filter(node => node.type === 'button' && text(node) === label);
  async function mount() {
    render(); const pending = effects; effects = []; pending.forEach(effect => effect());
    await new Promise<void>(resolve => setImmediate(resolve)); return render();
  }
  const enqueue = (response: Response) => queue.push(response, json(catalog()));
  const exhausted = () => { assert.equal(queue.length, 0); h.noEffects(); };
  return { mount, render, nodes, text, buttons, requests, enqueue, exhausted, hooks };
}

let passed = 0, failed = 0;
const groups: Record<string, { pass: number; fail: number }> = {};
const failures: { name: string; error: string }[] = [];
async function test(group: string, name: string, callback: () => void | Promise<void>) {
  groups[group] ??= { pass: 0, fail: 0 };
  try { await callback(); passed++; groups[group].pass++; console.log(`PASS ${group}: ${name}`); }
  catch (error) {
    failed++; groups[group].fail++;
    const message = error instanceof Error ? error.message : String(error);
    failures.push({ name: `${group}: ${name}`, error: message });
    console.error(`FAIL ${group}: ${name}\n${message}`);
  }
}

async function main() {
  await test('contratos', 'tres fuentes reales transpileModule; UsuarioAdmin.id es Int, no string', () => {
    assert.equal(compiled.size, 3);
    const schema = readFileSync(resolve(ROOT, 'prisma/schema.prisma'), 'utf8');
    const userModel = schema.match(/model UsuarioAdmin \{([\s\S]*?)\n\}/)?.[1];
    assert.ok(userModel); assert.match(userModel, /^\s+id\s+Int\s+@id\s+@default\(autoincrement\(\)\)/m);
    assert.match(sources.get(SOURCES.engine)!, /await parseCostesIOPdf\(buffer, file\.name\)/);
    assert.doesNotMatch(sources.get(SOURCES.engine)!, /parseCostesIOText|payroll-live|nominas-respuesta/);
    assert.match(sources.get(SOURCES.route)!, /where: \{ email: session\.user\.email \}/);
    assert.doesNotMatch(sources.get(SOURCES.page)!, /fetchRespuestaNominas|puedeImportarMes/);
  });
  for (const field of FIELDS) {
    await test('tolerancia', field === 'baseIrpf' ? 'baseIrpf: NOMINA no bloquea; LIQUIDACION conserva igualdad, ±1 y rechazo ±2 en ambos sentidos' : `${field}: igualdad, ±1 céntimo admitidos; ±2 rechazados en ambos sentidos`, () => {
      const h = harness();
      assert.equal(h.engine.payrollAmountsMatch(BASE, { ...BASE }), true);
      for (const delta of [-0.01, 0.01, -0.02, 0.02]) {
        const changed = { ...BASE, [field]: Math.round((BASE[field] + delta) * 100) / 100 };
        if (field === 'baseIrpf') {
          assert.equal(h.engine.payrollAmountsMatch(BASE, changed), true);
          assert.equal(h.engine.payrollAmountsMatch(changed, BASE, 'NOMINA'), true);
          assert.equal(h.engine.payrollAmountsMatch(BASE, changed, 'LIQUIDACION'), Math.abs(delta) <= 0.01);
          assert.equal(h.engine.payrollAmountsMatch(changed, BASE, 'LIQUIDACION'), Math.abs(delta) <= 0.01);
        } else {
          assert.equal(h.engine.payrollAmountsMatch(BASE, changed), Math.abs(delta) <= 0.01);
          assert.equal(h.engine.payrollAmountsMatch(changed, BASE), Math.abs(delta) <= 0.01);
        }
      }
      h.noEffects();
    });
    await test('motor', field === 'baseIrpf' ? 'baseIrpf: NOMINA genera aviso sin relajar David; LIQUIDACION conserva mismatch y etiqueta' : `${field}: mismatch >1 céntimo informa solo su etiqueta y no escribe`, async () => {
      const h = harness({ diff: { [field]: Math.round((BASE[field] + 0.02) * 100) / 100 } });
      if (field === 'baseIrpf') {
        const result = await h.engine.syncPayrollMonth(2026, 10, h.files, true, { diagnosticoSinImportes: true });
        // La fixture original de octubre carece del PDF de David. Se llega al
        // aviso NOMINA, pero se conserva ese preflight Production posterior.
        assert.equal(result.success, false);
        assert.match(result.error, /Falta el recibo individual separado de David/);
        assert.doesNotMatch(result.error, /importes de un PDF individual|Fichero:|Campos:/);
        const messages = Array.from(result.incidencias).filter(message => /base IRPF/i.test(String(message)));
        assert.equal(messages.length, 1);
        assert.doesNotMatch(String(messages[0]), /PERSONA|PRUEBA|00000000T|\.pdf|\d|Fichero:|NIF/i);
        assert.equal(h.counters.employeeReads, 1); assert.equal(h.counters.parser, 2); assert.equal(h.counters.downloads, 2);
        h.noEffects();
        const settlement = harness({ tipo: 'LIQUIDACION', diff: { baseIrpf: 1000.02 } });
        assert.equal((await settlement.mismatch()).error, diagnostic(SAFE_NAME, ['baseIrpf']));
        return;
      }
      const result = await h.mismatch();
      assert.equal(result.error, diagnostic(SAFE_NAME, [field]));
    });
  }
  await test('motor', 'una fixture compuesta: siete inputs discrepantes, solo seis campos NOMINA bloqueantes, nombre seguro y detalle sin valores', async () => {
    const diff = Object.fromEntries(FIELDS.map(field => [field, Math.round((BASE[field] + 0.03) * 100) / 100]));
    const h = harness({ diff }); const result = await h.mismatch();
    assert.equal(result.error, diagnostic(SAFE_NAME, FIELDS.filter(field => field !== 'baseIrpf')));
    assert.doesNotMatch(JSON.stringify(result), /00000000T|1000[.,]03|900[.,]03|1200[.,]03/);
  });
  for (const [dryRun, flag, enabled] of [[true, true, true], [true, false, false], [false, true, false], [false, false, false], [true, 'true', false], [true, 1, false], [true, undefined, false]] as const) {
    await test('motor', `dryRun=${dryRun}; flag=${String(flag)}; detalle=${enabled}`, async () => {
      const h = harness(); const result = await h.mismatch(dryRun, flag);
      assert.equal(result.error, enabled ? diagnostic() : GENERIC);
    });
  }
  await test('motor', 'opciones omitidas por legacy: mismatch genérico y cero transacciones', async () => {
    const h = harness(); const result = await h.engine.syncPayrollMonth(2026, 10, h.files, true);
    assert.equal(result.error, GENERIC); h.noEffects();
  });
  const unsafeNames = [
    ['NIF en nombre', 'NÓMINAS IO OCTUBRE 2026 00000000T__PERSONA PRUEBA.pdf'],
    ['importe decimal en nombre', 'NÓMINAS IO OCTUBRE 2026 900,02__PERSONA PRUEBA.pdf'],
    ['importe entero en nombre', 'NÓMINAS IO OCTUBRE 2026 1200__PERSONA PRUEBA.pdf'],
    ['HTML en nombre', 'NÓMINAS IO OCTUBRE 2026<script>__PERSONA PRUEBA.pdf'],
    ['SQL en nombre', 'NÓMINAS IO OCTUBRE SELECT 2026__PERSONA PRUEBA.pdf'],
    ['newline interno', 'NÓMINAS IO OCTUBRE 2026\n__PERSONA PRUEBA.pdf'],
    ['newline final: fullmatch obligatorio', `${SAFE_NAME}\n`],
    ['control NUL', 'NÓMINAS IO OCTUBRE 2026\u0000__PERSONA PRUEBA.pdf'],
    ['control ESC', 'NÓMINAS IO OCTUBRE 2026\u001b__PERSONA PRUEBA.pdf'],
    ['anotación Unicode ajena a la identidad impresa', 'NÓMINAS IO OCTUBRE 2026__PERSONA PRUEBA 癌症.pdf'],
    ['otro empleador', 'NÓMINAS SOTIC XXI OCTUBRE 2026__PERSONA PRUEBA.pdf'],
    ['nombre no convencional', 'recibo__PERSONA PRUEBA.pdf'],
  ];
  for (const [name, filename] of unsafeNames) await test('safeName', name, async () => {
    const h = harness({ name: filename });
    if (filename.endsWith('\n')) {
      // La identidad nativa rechaza primero el sufijo .pdf seguido de newline.
      // No forzar el mismatch ni cambiar el motor para eludir ese rechazo.
      const result = await h.engine.syncPayrollMonth(2026, 10, h.files, true, { diagnosticoSinImportes: true });
      assert.equal(result.success, false);
      assert.match(result.error, /La persona en el PDF no coincide con el nombre del archivo/);
      assert.doesNotMatch(result.error, /Fichero:|Campos:/);
      assert.equal(h.counters.employeeReads, 0); h.noEffects();
    } else {
      assert.equal((await h.mismatch()).error, GENERIC);
    }
  });
  for (const keyword of ['SQLSTATE', 'Prisma', 'Postgres', 'SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    await test('safeName', `blacklist ${keyword} aunque la forma y la identidad coincidan`, async () => {
      const person = `PERSONA PRUEBA ${keyword}`;
      const h = harness({ name: `NÓMINAS IO OCTUBRE 2026__${person}.pdf`, person });
      assert.equal((await h.mismatch()).error, GENERIC);
    });
  }
  for (const length of [240, 241]) await test('safeName', `límite exacto ${length} caracteres`, async () => {
    const prefix = 'NÓMINAS IO OCTUBRE 2026__'; const ending = '.pdf';
    const person = `PERSONA PRUEBA ${'A'.repeat(length - prefix.length - ending.length - 'PERSONA PRUEBA '.length)}`;
    const filename = `${prefix}${person}${ending}`; assert.equal(filename.length, length);
    const h = harness({ name: filename, person });
    assert.equal((await h.mismatch()).error, length === 240 ? diagnostic(filename) : GENERIC);
  });

  await test('ruta', 'principal SQL SUPER_ADMIN, id string canónico equivalente a Int: diagnóstico 422', async () => {
    await routeMismatch(harness(), true);
  });
  await test('ruta', 'rol token VISOR no reduce el principal SQL SUPER_ADMIN', async () => {
    const token = session('101', 'VISOR'); token.user.roles = [];
    await routeMismatch(harness({ session: token }), true);
  });
  await test('ruta', 'body flag false no controla la opción privada del servidor', async () => {
    await routeMismatch(harness(), true, { ...INPUT, diagnosticoSinImportes: false });
  });
  await test('ruta', 'principal RRHH con roles SUPER_ADMIN, token/body/options no elevan detalle', async () => {
    await routeMismatch(harness({ principal: principal('RRHH', ['SUPER_ADMIN']) }), false, {
      ...INPUT, role: 'SUPER_ADMIN', rol: 'SUPER_ADMIN', roles: ['SUPER_ADMIN'], userId: 101,
      diagnosticoSinImportes: true, options: { diagnosticoSinImportes: true }, superAdmin: true,
    });
  });
  for (const role of ['RRHH', 'GERENTE', 'CONTABILIDAD']) await test('ruta', `principal ${role}: legacy permite ruta, no diagnóstico`, async () => {
    await routeMismatch(harness({ principal: principal(role) }), false);
  });
  await test('ruta', 'rol SQL VISOR con roles SUPER_ADMIN permite legacy, no diagnóstico principal', async () => {
    await routeMismatch(harness({ principal: principal('VISOR', ['SUPER_ADMIN']) }), false);
  });
  for (const [name, id] of [
    ['id discordante', '102'], ['id ausente', undefined], ['id null', null], ['id numérico no string', 101],
    ['cero inicial', '0101'], ['signo positivo', '+101'], ['decimal textual', '101.0'],
    ['exponente textual', '101e0'], ['espacio inicial', ' 101'], ['espacio final', '101 '],
    ['newline final no canónico', '101\n'], ['cero', '0'], ['negativo', '-101'],
    ['entero inseguro', '9007199254740993'],
  ] as const) await test('identidad', `${name}: no detalle, sin alterar emailSQL legacy`, async () => {
    const token = session(); token.user.id = id;
    await routeMismatch(harness({ session: token }), false);
  });
  await test('identidad', 'SQL id discordante con sesión: solo deniega diagnóstico adicional', async () => {
    await routeMismatch(harness({ principal: { ...principal(), id: 102 } }), false);
  });
  for (const acting of [{ actorId: '101' }, false, 0, '']) await test('identidad', `impersonation=${JSON.stringify(acting)} no null deniega detalle`, async () => {
    await routeMismatch(harness({ session: { ...session(), impersonation: acting } }), false);
  });
  await test('identidad', 'impersonation null explícito no es acting', async () => {
    await routeMismatch(harness({ session: { ...session(), impersonation: null } }), true);
  });
  const denials: { name: string; options: Options; status: number; sql: number }[] = [
    { name: 'sin sesión', options: { session: null }, status: 401, sql: 0 },
    { name: 'sin user', options: { session: {} }, status: 401, sql: 0 },
    { name: 'sin email', options: { session: { user: { id: '101', userType: 'admin' } } }, status: 401, sql: 0 },
    { name: 'userType no admin', options: { session: { user: { ...session().user, userType: 'cliente' } } }, status: 401, sql: 0 },
    { name: 'SQL principal inexistente', options: { principal: null }, status: 403, sql: 1 },
    { name: 'SQL principal inactivo', options: { principal: { ...principal(), activo: false } }, status: 403, sql: 1 },
    { name: 'SQL rol no permitido, token y body SUPER_ADMIN no elevan', options: { principal: principal('VISOR') }, status: 403, sql: 1 },
  ];
  for (const denied of denials) await test('auth nativa', denied.name, async () => {
    const h = harness(denied.options);
    const response = await h.request('POST', { ...INPUT, rol: 'SUPER_ADMIN', diagnosticoSinImportes: true }, true);
    assert.equal(response.status, denied.status);
    assert.equal(h.named('sql.usuarioAdmin.findUnique').length, denied.sql);
    for (const name of ['body', 'graph.findCostesFiles', 'syncPayrollMonth']) assert.equal(h.named(name).length, 0, `${name} bloqueado antes de payload`);
    assert.equal(h.counters.downloads, 0); assert.equal(h.counters.parser, 0);
    assert.doesNotMatch(await response.text(), /Fichero:|Campos:/);
  });
  for (const dryRun of [false, undefined, 'true', 1, null, [], {}]) await test('dryRun literal', `${JSON.stringify(dryRun)} no activa comprobar ni detalle`, async () => {
    await routeMismatch(harness(), false, { ...INPUT, dryRun, diagnosticoSinImportes: true, options: { diagnosticoSinImportes: true } });
  });
  await test('ruta', 'GET ignora opciones diagnósticas, no motor ni descarga', async () => {
    const h = harness(); const response = await h.request('GET', { ...INPUT, diagnosticoSinImportes: true }, true);
    assert.equal(response.status, 200); const data = await response.json();
    assert.equal(data.archivosOneDrive.length, 1); assert.equal(data.totalMesesDisponibles, 1);
    assert.deepEqual(plain(h.named('graph.findCostesFiles').map(c => c.args)), [[2026]]);
    assert.equal(h.named('sql.nomina.groupBy').length, 1); assert.equal(h.named('body').length, 0);
    assert.equal(h.named('syncPayrollMonth').length, 0); assert.equal(h.counters.downloads, 0);
    assert.doesNotMatch(JSON.stringify(data), /diagnosticoSinImportes|Campos:|Fichero:/);
  });
  for (const body of [{ ...INPUT, meses: [9, 10] }, { ...INPUT, meses: ['10'] }, { ...INPUT, anio: 2023 }, null]) {
    await test('ruta', `entrada inválida ${JSON.stringify(body)}: 400 antes de discovery`, async () => {
      const h = harness(); assert.equal((await h.request('POST', body)).status, 400);
      assert.equal(h.named('graph.findCostesFiles').length, 0); assert.equal(h.named('syncPayrollMonth').length, 0);
    });
  }
  await test('ruta', 'fallo discovery: 503 genérico sin marcador privado', async () => {
    const h = harness({ discoveryError: true }); const response = await h.request();
    assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /PRIVATE_|Fichero:/);
    assert.equal(h.named('syncPayrollMonth').length, 0);
  });

  await test('UI real', 'handleSync consume 422 resultados reales; no éxito ni permiso Importar; detalle plegado', async () => {
    const response = await harness().request(); assert.equal(response.status, 422);
    const h = pageHarness(); await h.mount();
    assert.equal(h.buttons('Importar')[0].props.disabled, true);
    h.enqueue(response); await h.buttons('Comprobar')[0].props.onClick();
    const tree = h.render();
    assert.equal(h.buttons('Importar')[0].props.disabled, true);
    assert.deepEqual(plain(h.hooks[7]), [], 'Preview no concedida a success false');
    assert.equal(h.hooks[6].success, false); assert.equal(h.hooks[6].resultados[0].success, false);
    assert.equal(h.hooks[6].resumen.fallidos, 1); assert.equal(h.hooks[6].resumen.exitosos, 0);
    assert.ok(h.text(tree).includes('Meses comprobados (sin importar): 0/1'));
    const details = h.nodes(tree).filter(node => node.type === 'details'); assert.equal(details.length, 1);
    assert.equal(details[0].props.open, undefined, 'Plegado por defecto');
    assert.ok(h.text(details[0]).includes('Ver motivo'));
    assert.ok(h.text(details[0]).includes(`Fichero: ${SAFE_NAME}. Campos: líquido, coste total empresa.`));
    const mainSpan = h.nodes(tree).find(node => node.type === 'span' && h.text(node).startsWith('Octubre:'));
    assert.ok(mainSpan); assert.equal(h.text(mainSpan), `Octubre: ${GENERIC}`);
    assert.doesNotMatch(h.text(tree), /00000000T|900[.,]02|1200[.,]03/);
    assert.equal(h.requests.length, 3, 'GET inicial, POST comprobar, refresco GET nativo');
    assert.deepEqual(JSON.parse(String(h.requests[1].init?.body)), INPUT);
    h.exhausted();
  });
  await test('UI real', '422 sin detalle autorizado muestra motivo genérico y no Ver motivo', async () => {
    const response = await harness({ principal: principal('RRHH', ['SUPER_ADMIN']) }).request();
    const h = pageHarness(); await h.mount(); h.enqueue(response);
    await h.buttons('Comprobar')[0].props.onClick();
    assert.equal(h.buttons('Importar')[0].props.disabled, true);
    assert.equal(h.nodes(h.render()).filter(node => node.type === 'details').length, 0);
    assert.ok(h.text(h.render()).includes(GENERIC)); assert.ok(!h.text(h.render()).includes(SAFE_NAME));
    h.exhausted();
  });
  await test('UI real', 'comprobación previa exitosa; nuevo mismatch 422 revoca permiso y no importa', async () => {
    const h = pageHarness(); await h.mount();
    h.enqueue(json({ success: true, dryRun: true, anio: 2026,
      resultados: [{ mes: 10, success: true, summary: { empleados: 1 }, documentos: 1 }],
      resumen: { totalArchivos: 2, exitosos: 1, fallidos: 0 } }));
    await h.buttons('Comprobar')[0].props.onClick();
    assert.equal(h.buttons('Importar')[0].props.disabled, false);
    h.enqueue(await harness().request()); await h.buttons('Comprobar')[0].props.onClick();
    assert.equal(h.buttons('Importar')[0].props.disabled, true);
    assert.deepEqual(plain(h.hooks[7]), []); assert.equal(h.hooks[6].success, false);
    assert.equal(h.requests.filter(request => request.init?.method === 'POST').length, 2);
    assert.ok(h.requests.filter(request => request.init?.method === 'POST').every(request => JSON.parse(String(request.init?.body)).dryRun === true));
    h.exhausted();
  });
  for (const [success, dryRun, expected] of [[false, true, true], [false, false, false], [false, undefined, false], [false, 'true', false], [true, true, false]] as const) {
    await test('UI condición', `Ver motivo: success=${success}; dryRun=${String(dryRun)} -> ${expected}`, () => {
      const h = pageHarness({ success, dryRun, anio: 2026,
        resultados: [{ mes: 10, success, error: diagnostic(), summary: { empleados: 1 }, documentos: 1 }],
        resumen: { totalArchivos: 2, exitosos: success ? 1 : 0, fallidos: success ? 0 : 1 } });
      const tree = h.render();
      assert.equal(h.nodes(tree).filter(node => node.type === 'details').length, expected ? 1 : 0);
      assert.equal(h.text(tree).includes('Ver motivo'), expected);
      assert.equal(h.text(tree).includes(SAFE_NAME), expected);
    });
  }
  await test('UI condición', 'error genérico sin Fichero nunca genera details', () => {
    const h = pageHarness({ success: false, dryRun: true, anio: 2026,
      resultados: [{ mes: 10, success: false, error: GENERIC }], resumen: { totalArchivos: 2, exitosos: 0, fallidos: 1 } });
    assert.equal(h.nodes(h.render()).filter(node => node.type === 'details').length, 0);
  });
  console.log(`\nRESULTADO: ${passed} PASS, ${failed} FAIL, ${passed + failed} pruebas.`);
  console.log(`GRUPOS: ${JSON.stringify(groups)}`);
  console.log(`FALLOS_EJECUCION: ${JSON.stringify(failures)}`);
  console.log('LÍMITES EXACTOS: tres fuentes Production reales ejecutadas con transpileModule/VM; imports cerrados; parseCostesIOPdf Production simulado (no parser Stage).');
  console.log('SQL y sesión simulados; identidad integer Prisma verificada por lectura de schema. No autentica sesiones reales ni valida Prisma/Next/Auth/Graph/parser PDF reales.');
  console.log('Motor mismatch antes de transacción: se cuentan y prohíben cero transacciones/escrituras; no prueba commit, rollback, importación válida ni obligatoriedad posterior del recibo de David.');
  console.log('UI: JSX/hook stubs, callbacks nativos reales y consumo de Response 422 honesta success false; no navegador/DOM, eventos, hidratación ni validación de respuestas falsas success true. UI nativa refresca GET también tras comprobar.');
  console.log('Middleware/proxy/headers válidos se gestionan fuera de esta ruta y no se prueban; no sustituye pruebas E2E ni controles externos de autorización.');
  console.log('Sin datos reales, red/SQL/Graph, runtime edits, Git ni build. Únicos archivos previstos: este script y log /tmp/area5-diagnostico-production-tests.log.');
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error('ERROR_FATAL_ARNÉS', error); process.exitCode = 1; });
