import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { runAdvancedDailyPreflight, advancedDailyDecimal, advancedDailyPagePlan, type AdvancedDailyPage, type AdvancedDailyReaders, type AdvancedDailyMoneyContract, type AdvancedDailyIdentityCensus, type AdvancedDailyNativeBook } from '../lib/rentabilidad/advanced-daily-preflight';
import { projectBilledDocuments } from '../lib/area1/isp-billed-document-probe';
import * as dailyObservation from '../lib/rentabilidad/daily-observability';

const period = '2026-11';
const raw = (i = 0, extra: Record<string, unknown> = {}) => ({
  id: '999', factura: `F26/${i + 1}`, fecha: '2026-11-01', clienteid: '700', codigo_cliente: '000014',
  base_imponible: '0.3', base_imponible_operacion: '0.3000',
  lineas_facturas: [{ id_contrato: '84', contrato: 'C-0009', cantidad: '3', precio: '0.1', iva: '0.063', importe_remesar: '0.363', descripcion: 'DO_NOT_RETURN_NAME email@example.invalid', password: 'DO_NOT_RETURN_SECRET' }],
  ...extra,
});
const inspected = (rows: ReturnType<typeof raw>[]) => projectBilledDocuments(rows).billedInvoices;
const identities: AdvancedDailyIdentityCensus = { clients: [{ id: '14', clienteid: '700', codigo: '000014' }], contracts: [{ id: '84', numero_contrato: 'C-0009', clienteid: '700' }], complete: true };
const native: AdvancedDailyNativeBook = { headers: [{ invoice: 'F26/1', date: '2026-11-01', baseNet: '0.30', clientId: '700', clientCode: '000014' }], complete: true };
const identityContract = { headerClientNamespace: 'REMOTE' as const, lineContractCodeField: 'contrato' as const };
const semantics = { priceMeaning: 'NET_UNIT' as const, vatMeaning: 'AMOUNT' as const, collectionMeaning: 'GROSS_COLLECTION' as const };
const policy: AdvancedDailyMoneyContract = { ...semantics, discountKind: 'NONE' };
const page = (records = [raw()], patch: Partial<AdvancedDailyPage> = {}): AdvancedDailyPage => ({ records, receivedRecords: records.length, envelope: 'ARRAY', http: 200, ...patch });
const options = (records = [raw()]) => ({ plan: { periodo: period, pagina: 0 }, moneyContract: policy, identityContract,
  manifest: { period, invoices: inspected(records) }, readers: { readPage: async () => page(records), readIdentityCensus: async () => identities, readNativeBook: async () => native } satisfies AdvancedDailyReaders });
const has = (r: Awaited<ReturnType<typeof runAdvancedDailyPreflight>>, code: string) => r.body.checks.some(c => c.codigo === code);
const terminal = (): AdvancedDailyPage => page([], { envelope: 'TERMINAL_MESSAGE' });

// Load only the gate in an isolated compiler context; no server environment, HTTP or DB.
const local = createRequire(import.meta.url);
const gateFile = path.resolve('lib/area1/isp-advanced-probe.ts');
const moduleGate = { exports: {} as any };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(gateFile, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText,
  { module: moduleGate, exports: moduleGate.exports, require: (name: string) => name === 'server-only' ? {} : local(name), URL, Buffer, process: { env: {} } });
const gate = moduleGate.exports.probeRequestGate;
const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1', ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '1', DATABASE_URL: 'postgresql://io_staging_finanzas:FIXTURE@127.0.0.1:9/io_staging_finanzas', RENTABILIDAD_STAGING_CRON_SECRET: 'FIXTURE_ONLY' };
const query = 'diagnostico=isp-avanzada&modo=diario-seco&periodo=2026-11&pagina=0';
const request = (q = query, h: Record<string, string> = {}, method = 'GET') => new Request(`https://fixture.invalid/api/cron/rentabilidad-daily?${q}`, { method, headers: { authorization: 'Bearer FIXTURE_ONLY', ...h } });

test('daily dry gate: exact staging + explicit parameters, Bearer, no cookies/session and no fallback', () => {
  assert.equal(gate(request(), env), null);
  for (const patch of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' }, { ISPGESTION_ADVANCED_STAGING_READ_ENABLED: '0' }, { DATABASE_URL: 'postgresql://wrong:FIXTURE@127.0.0.1/wrong' }]) assert.equal(gate(request(), { ...env, ...patch }).status, 404);
  assert.equal(gate(request(query, { authorization: 'Bearer WRONG' }), env).status, 401);
  for (const header of ['cookie', 'x-io-acting-session', 'x-io-impersonation-context']) assert.equal(gate(request(query, { [header]: 'FIXTURE' }), env).status, 403);
  for (const bad of [query.replace('&pagina=0', ''), query.replace('&periodo=2026-11', ''), query + '&mostrar=25', query + '&campos=billed-match-v2', query + '&operacion=clientes', query + '&objetivo=1', query + '&pagina=1', query.replace('pagina=0', 'pagina=201'), query.replace('2026-11', '2027-01')]) assert.equal(gate(request(bad), env).status, 400);
  assert.equal(gate(request(query, {}, 'POST'), env).status, 400);
});

test('exact decimal quantity times price, tax and collection; internal ids are NOT business codes', async () => {
  const r = await runAdvancedDailyPreflight(options());
  assert.equal(r.status, 200); assert.equal(r.body.estado, 'READ_ONLY_DRY_RUN');
  assert.equal(r.body.contadores.formulasNetasConocidas, 1); assert.equal(r.body.contadores.ivaCobroCorroborados, 1);
  assert.equal(r.body.contadores.documentosDetalleNetoValidos, 1);
  assert.equal(r.body.manifestComplete, true); assert.equal(r.body.terminalVerified, false);
  assert.equal(r.body.cobertura, 'MANIFIESTO_CONOCIDO_COMPLETO');
  assert.equal(r.body.integracionDiariaActivada, false); assert.equal(r.body.integracionCompletaValidada, false);
  assert.equal(advancedDailyDecimal('0000.3000'), '0.3'); assert.equal(advancedDailyDecimal('-0.000'), '0');
  for (const n of [0.1, 3, '1e-7', '0,3', '1,000.00', 'Infinity', null]) assert.equal(advancedDailyDecimal(n), null);
});

test('one real page plan always uses PR25 25, no census/manifests by default and never certifies total', async () => {
  const calls: unknown[] = [];
  const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 12 }, readers: { readPage: async (...args) => { calls.push(args); return page(); } } });
  assert.deepEqual(calls, [['facturas_avanzadas', { pagina: 12, periodo: period, campos: 'billed-match-v2', mostrar: 25 }]]);
  assert.equal(r.body.estado, 'PROVISIONAL'); assert.equal(r.body.cobertura, 'PAGINA_PARCIAL');
  assert.equal(r.body.manifestComplete, false); assert.equal(r.body.terminalVerified, false);
  assert.equal(r.body.contadores.formulasNetasConocidas, 0); assert.ok(has(r, 'IDENTITY_FIELD_SEMANTICS_PENDING'));
  assert.equal(r.body.plan.siguientePagina, 13);
  assert.throws(() => advancedDailyPagePlan({ periodo: period, pagina: 201 }), /PREFLIGHT_PLAN_INVALID/);
  assert.throws(() => advancedDailyPagePlan({ periodo: period, pagina: 200, maxPages: 2 }), /PREFLIGHT_PLAN_INVALID/);
});

test('id-as-code, client namespace and native header mismatches block', async () => {
  const badClient = raw(0, { codigo_cliente: '700' });
  const badContract = raw(); (badContract.lineas_facturas[0] as any).contrato = '84';
  for (const record of [badClient, badContract]) {
    const o = options([record]); const r = await runAdvancedDailyPreflight(o);
    assert.equal(r.body.estado, 'BLOQUEADO'); assert.equal(r.status, 502);
  }
  const changedNative = options(); changedNative.readers.readNativeBook = async () => ({ ...native, headers: [{ ...native.headers[0], baseNet: '0.31' }] });
  assert.ok(has(await runAdvancedDailyPreflight(changedNative), 'PREFLIGHT_NATIVE_HEADER_MISMATCH'));
  const invalidNamespace = { ...options(), identityContract: { headerClientNamespace: 'ISP_ID' as const, lineContractCodeField: 'contrato' as const } };
  assert.ok(has(await runAdvancedDailyPreflight(invalidNamespace), 'PREFLIGHT_CLIENT_ID_UNRESOLVED'));
});

test('manifest mismatch blocks and skip is not a zero invoice or full valid manifest', async () => {
  const o = options(); o.readers.readPage = async () => page([raw(1)]);
  assert.ok(has(await runAdvancedDailyPreflight(o), 'PREFLIGHT_MANIFEST_SOURCE_MISMATCH'));
  const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, manifest: options().manifest,
    readers: { readPage: async () => page([raw(0, { lineas_facturas: [{ cantidad: { invalid: 'PRIVATE' } }] })]) } });
  assert.equal(r.body.estado, 'PROVISIONAL'); assert.equal(r.body.manifestComplete, false);
  assert.equal(r.body.contadores.omitidos, 1); assert.equal(r.body.contadores.documentosValidos, 0);
});

test('terminal explicit differs from short/empty array, and standalone terminal after a gap is partial', async () => {
  for (const records of [[], [raw()]]) {
    const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, readers: { readPage: async () => page(records) } });
    assert.equal(r.body.terminalObserved, false); assert.equal(r.body.terminalVerified, false);
  }
  const gap = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 14 }, readers: { readPage: async () => terminal() } });
  assert.equal(gap.body.terminalObserved, true); assert.equal(gap.body.terminalVerified, false);
  const o = options();
  const r = await runAdvancedDailyPreflight({ ...o, manifest: undefined, plan: { periodo: period, pagina: 0, maxPages: 2 }, readers: { ...o.readers, readPage: async (_, p) => p.pagina === 0 ? page() : terminal() } });
  assert.equal(r.body.terminalVerified, true); assert.equal(r.body.cobertura, 'TERMINAL_EXPLICITO_DESDE_CERO');
  assert.equal(r.body.snapshotAtomico, false);
});

test('partial start never satisfies full manifest; changes after short/repeated page block', async () => {
  const all = Array.from({ length: 26 }, (_, i) => raw(i));
  const o = { plan: { periodo: period, pagina: 1 }, manifest: { period, invoices: inspected(all.slice(0, 25)).concat(inspected(all.slice(25))) }, readers: { readPage: async () => page([raw(25)]) } };
  assert.equal((await runAdvancedDailyPreflight(o)).body.manifestComplete, false);
  const short = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0, maxPages: 2 }, readers: { readPage: async (_, p) => page([raw(p.pagina)]) } });
  assert.ok(has(short, 'PREFLIGHT_DATA_AFTER_SHORT_PAGE'));
  const duplicate = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, readers: { readPage: async () => page([raw(), raw()]) } });
  assert.ok(has(duplicate, 'PREFLIGHT_REPEATED_DOCUMENT'));
});

test('discount amount is whole-line, percent explicit, unknown never assumes zero, collection is not net', async () => {
  const discounted = raw(0, { base_imponible: '19', base_imponible_operacion: '19', lineas_facturas: [{ cantidad: '2', precio: '10', descuento: '1', iva: '3.99', importe_remesar: '22.99' }] });
  const run = (moneyContract?: AdvancedDailyMoneyContract) => runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract, readers: { readPage: async () => page([discounted]) } });
  const amount = await run({ ...semantics, discountKind: 'AMOUNT', discountField: 'descuento' });
  assert.equal(amount.body.contadores.documentosDetalleNetoValidos, 1); assert.equal(amount.body.contadores.ivaCobroCorroborados, 1);
  const unknown = await run(); assert.equal(unknown.body.contadores.formulasNetasConocidas, 0); assert.equal(unknown.body.estado, 'PROVISIONAL');
  assert.ok(has(await run(policy), 'PREFLIGHT_DISCOUNT_SEMANTICS_CONFLICT'));
  const percentRow = raw(0, { base_imponible: '18', base_imponible_operacion: '18', lineas_facturas: [{ cantidad: '2', precio: '10', descuento: '10', iva: '3.78', importe_remesar: '21.78' }] });
  const percent = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: { ...semantics, discountKind: 'PERCENT', discountField: 'descuento' }, readers: { readPage: async () => page([percentRow]) } });
  assert.equal(percent.body.contadores.documentosDetalleNetoValidos, 1);
});

test('noncanonical numeric money remains pending; valid decimal tax or header mismatches block', async () => {
  const numeric = raw(); (numeric.lineas_facturas[0] as any).precio = 0.1;
  let r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: policy, readers: { readPage: async () => page([numeric]) } });
  assert.equal(r.body.contadores.formulasNetasConocidas, 0); assert.equal(r.body.estado, 'PROVISIONAL');
  const badTax = raw(); badTax.lineas_facturas[0].importe_remesar = '0.36';
  r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: policy, readers: { readPage: async () => page([badTax]) } });
  assert.ok(has(r, 'PREFLIGHT_TAX_COLLECTION_MISMATCH'));
  const badBase = raw(0, { base_imponible: '0.31', base_imponible_operacion: '0.31' });
  r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: policy, readers: { readPage: async () => page([badBase]) } });
  assert.ok(has(r, 'PREFLIGHT_NET_DETAIL_MISMATCH'));
});

test('HTTP errors and exceptions never succeed, no default path switch and all output sanitized', async () => {
  const reader = async () => { throw Error('SECRET https://private.invalid BODY name@example.invalid'); };
  for (const readPage of [reader, async () => page([], { http: 403 }), async () => page([], { http: 502 }), async () => page([], { envelope: 'UNVERIFIED' }), async () => page([raw()], { receivedRecords: 26 }), async () => page([raw()], { truncated: true })]) {
    const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, readers: { readPage } });
    assert.equal(r.status, 502); assert.equal(r.body.estado, 'BLOQUEADO');
    assert.doesNotMatch(JSON.stringify(r), /SECRET|private.invalid|BODY|name@example/);
  }
  const r = await runAdvancedDailyPreflight(options());
  assert.doesNotMatch(JSON.stringify(r), /DO_NOT_RETURN|example.invalid|F26\/|C-0009|000014|cabecera|descripcion/);
  for (const key of ['escriturasISP', 'escriturasBD', 'importaciones', 'sincronizaciones', 'recalculos', 'snapshots', 'workers'] as const) assert.equal(r.body[key], 0);
});

test('source boundaries: route auth/live DB/actor before dry branch, normal route legacy untouched', () => {
  const route = fs.readFileSync('app/api/cron/rentabilidad-daily/route.ts', 'utf8');
  const dry = route.indexOf("if(request.nextUrl.searchParams.get('modo')==='diario-seco')");
  assert.ok(dry > route.indexOf('timingSafeEqual(Buffer.from(actual)'));
  assert.ok(dry > route.indexOf("tenant[0].db!=='io_staging_finanzas'"));
  assert.ok(dry > route.indexOf('actor.id!==actorId'));
  assert.ok(route.indexOf('await runRentabilidadDaily(actorId)') > dry);
  assert.match(route, /from '@\/lib\/rentabilidad\/automation'/);
  const core = fs.readFileSync('lib/rentabilidad/advanced-daily-preflight.ts', 'utf8');
  assert.doesNotMatch(core, /from ['"].*(?:automation|store|prisma|crm-isp-import|isp-origen-server)['"]|fetch\(|process\.env|appendRun|importInitial|runRentabilidadDaily/);
  const automation = fs.readFileSync('lib/rentabilidad/automation.ts', 'utf8');
  assert.doesNotMatch(automation, /advanced-daily-preflight|isp-advanced-client/);
  assert.match(automation, /readIspContracts\(createIspReadTransport\(env\),mapping\)/);
  const isp = fs.readFileSync('lib/rentabilidad/isp.ts', 'utf8');
  assert.match(isp, /ISP_ADVANCED_API_BLOCKER = 'ISP_ADVANCED_API_NOT_CONTRACTED'/);
  assert.match(isp, /ISP_ADVANCED_API_BLOCKER_LABEL = 'Integración pendiente'/);
  assert.match(isp, /RENTABILIDAD_ISP_ADVANCED_REACCREDITED !== '1'/);
  const ui = fs.readFileSync('app/admin/rentabilidad/Legacy.tsx', 'utf8');
  assert.match(ui, /Integración pendiente \(ISP_ADVANCED_API_NOT_CONTRACTED\)/);
});

test('handler mocked: auth + exact live DB + actor required; malformed dry never calls daily; default stays legacy', async () => {
  let db = 'io_staging_finanzas', user = db, actor: any = { id: 7, activo: true, rol: 'SUPER_ADMIN' };
  let businessReads = 0, dailyCalls = 0, probeCalls = 0, tenantReads = 0;
  const moduleRoute = { exports: {} as any };
  const routeEnv = { ...env, RENTABILIDAD_SYSTEM_ACTOR_ID: '7' };
  const diagnosticLogs: string[] = [];
  const exports: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, init: { status?: number; headers?: Record<string, string> }) => new Response(JSON.stringify(body), { ...init, headers: { ...init.headers, 'content-type': 'application/json' } }) } },
    'node:crypto': local('node:crypto'),
    '@/lib/rentabilidad/daily-observability': dailyObservation,
    '@/lib/rentabilidad/automation': { assertAutomationEnabled: () => undefined, runRentabilidadDaily: async () => { dailyCalls++; return { estado: 'LEGACY_ONLY' }; } },
    '@/lib/area1/isp-advanced-probe': { probeRequestGate: (r: Request) => gate(r, routeEnv), runIspAdvancedProbe: async () => { probeCalls++; return { status: 200, body: { modo: 'legacy-diagnostic' } }; } },
    '@/lib/prisma': { __esModule: true, default: { $queryRaw: async () => { tenantReads++; return [{ db, usuario: user }]; }, usuarioAdmin: { findUnique: async () => actor } } },
    '@prisma/client': { Prisma: { sql: () => [] } },
    '@/lib/area1/isp-advanced-client': { IspAdvancedError: class extends Error {}, createIspAdvancedClient: (o: any) => {
      assert.equal(o.sampleLimit, 3);
      return { readBookPage: async (operation: string, plan: unknown) => { businessReads++; assert.equal(o.maxRetries, 0); assert.equal(o.timeoutMs, 20000); assert.equal(operation, 'facturas_avanzadas'); assert.deepEqual(JSON.parse(JSON.stringify(plan)), { pagina: 0, periodo: period, campos: 'billed-match-v2', mostrar: 25 }); return page(); } };
    } },
    '@/lib/rentabilidad/advanced-daily-preflight': { runAdvancedDailyPreflight },
  };
  const compiled = ts.transpileModule(fs.readFileSync('app/api/cron/rentabilidad-daily/route.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
  vm.runInNewContext(compiled, { module: moduleRoute, exports: moduleRoute.exports, require: (key: string) => { if (!(key in exports)) throw Error('UNEXPECTED_IMPORT'); return exports[key]; }, process: { env: routeEnv }, Buffer, console: { info: (s: string) => diagnosticLogs.push(s), error: (s: string) => diagnosticLogs.push(s) } });
  const send = async (q = query, headers: Record<string, string> = {}) => {
    const r = request(q, headers) as any; r.nextUrl = new URL(r.url);
    return moduleRoute.exports.GET(r) as Promise<Response>;
  };
  assert.equal((await send(query, { authorization: 'Bearer WRONG' })).status, 401); assert.equal(tenantReads, 0);
  assert.equal((await send('modo=diario-seco&periodo=2026-11&pagina=0')).status, 400); assert.equal(dailyCalls, 0);
  db = 'other'; assert.equal((await send()).status, 404); db = 'io_staging_finanzas';
  user = 'other'; assert.equal((await send()).status, 404); user = 'io_staging_finanzas';
  for (const bad of [null, { id: 8, activo: true, rol: 'SUPER_ADMIN' }, { id: 7, activo: false, rol: 'SUPER_ADMIN' }, { id: 7, activo: true, rol: 'ADMIN' }]) { actor = bad; assert.equal((await send()).status, 403); }
  assert.equal(businessReads, 0); assert.equal(dailyCalls, 0); assert.equal(probeCalls, 0);
  actor = { id: 7, activo: true, rol: 'SUPER_ADMIN' };
  const response = await send(); assert.equal(response.status, 200);
  const body = await response.json(); assert.equal(body.modo, 'diario-seco'); assert.equal(body.estado, 'PROVISIONAL');
  assert.equal(body.integracionDiariaActivada, false); assert.equal(businessReads, 1); assert.equal(dailyCalls, 0); assert.equal(probeCalls, 0);
  const normal = await send(''); assert.equal((await normal.json()).estado, 'LEGACY_ONLY'); assert.equal(dailyCalls, 1); assert.equal(businessReads, 1);
  assert.match(response.headers.get(dailyObservation.DAILY_CORRELATION_HEADER)!, /^[a-f0-9-]{36}$/);
  assert.ok(diagnosticLogs.map(s => JSON.parse(s)).some(r => r.phase === 'diagnostic'));
  assert.ok(diagnosticLogs.map(s => JSON.parse(s)).some(r => r.phase === 'daily'));
  assert.doesNotMatch(JSON.stringify(diagnosticLogs), /Bearer|WRONG|DO_NOT_RETURN|example.invalid|cabecera|descripcion|https?:/);
});

test('credit signs preserved exactly and monetary semantics cannot be inferred from field names', async () => {
  const credit = raw(0, { base_imponible: '-0.3', base_imponible_operacion: '-0.300', lineas_facturas: [{ cantidad: '-3', precio: '0.1', iva: '-0.063', importe_remesar: '-0.363' }] });
  const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: policy, readers: { readPage: async () => page([credit]) } });
  assert.equal(r.body.contadores.documentosDetalleNetoValidos, 1); assert.equal(r.body.contadores.ivaCobroCorroborados, 1);
  const invalid = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0 }, moneyContract: { ...policy, vatMeaning: 'PERCENT' } as any, readers: { readPage: async () => { throw Error('MUST_NOT_READ'); } } });
  assert.equal(invalid.status, 502); assert.ok(has(invalid, 'PREFLIGHT_MONEY_CONTRACT_INVALID'));
});

test('terminal cannot hide a skipped document or a known-manifest discrepancy', async () => {
  const skippedRow = raw(0, { lineas_facturas: [{ precio: { invalid: true } }] });
  const r = await runAdvancedDailyPreflight({ plan: { periodo: period, pagina: 0, maxPages: 2 }, readers: { readPage: async (_, p) => p.pagina === 0 ? page([skippedRow]) : terminal() } });
  assert.equal(r.body.contadores.omitidos, 1); assert.equal(r.body.terminalObserved, true); assert.equal(r.body.terminalVerified, false); assert.equal(r.body.cobertura, 'PAGINA_PARCIAL');
  const changed = await runAdvancedDailyPreflight({ ...options(), readers: { readPage: async () => terminal() } });
  assert.equal(changed.status, 502); assert.equal(changed.body.estado, 'BLOQUEADO'); assert.equal(changed.body.terminalVerified, false); assert.equal(changed.body.manifestComplete, false);
});
