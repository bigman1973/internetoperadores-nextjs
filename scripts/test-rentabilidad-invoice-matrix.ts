import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as helpers from '../lib/rentabilidad/invoice-helpers';
import * as types from '../lib/rentabilidad/invoice-types';
import { assertRentabilidadConfiguration } from '../lib/rentabilidad/store';
import * as policy from '../lib/area4/policy';
import type { InvoiceQuery } from '../lib/rentabilidad/invoice-permissions';
import type * as InvoiceStore from '../lib/rentabilidad/invoice-store';

// Shared by intake. Real modules share the fixture realm with closed imports.
// No dotenv, process.env mutation, real Prisma, application sessions or Graph.
export const invoiceTestEnv = Object.freeze({ DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@offline.invalid/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3' });
const local = createRequire(import.meta.url);
type Row = Record<string, any>;
export function loadInvoiceStore(prisma: Row, options: { authority?: () => Promise<number>; graph?: (...args: any[]) => Promise<any>; env?: Row } = {}): typeof InvoiceStore {
  const e = Object.freeze({ ...invoiceTestEnv, ...options.env });
  const load = (file: string, requireFn: (name: string) => any) => {
    const mod = { exports: {} as any };
    const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
    vm.compileFunction(code, ['module', 'exports', 'require', 'process', 'URL', 'Buffer', 'Request', 'Response', 'Headers', 'Date', 'console'], { filename: file })(mod, mod.exports, requireFn, Object.freeze({ env: e }), URL, Buffer, Request, Response, Headers, Date, { log() { throw Error('NO_LOGS'); }, error() { throw Error('NO_LOGS'); } });
    return mod.exports;
  };
  const monthlyRules = load('lib/rentabilidad/monthly-cost-rules.ts', name => { throw Error(`UNEXPECTED_RULE_IMPORT:${name}`); });
  const monthlyAdapter = load('lib/rentabilidad/invoice-monthly-cost-adapter.ts', name => {
    if (name === './monthly-cost-rules') return monthlyRules;
    throw Error(`UNEXPECTED_ADAPTER_IMPORT:${name}`);
  });
  const permissions = load('lib/rentabilidad/invoice-permissions.ts', name => {
    if (name === 'node:async_hooks' || name === 'zod') return local(name);
    if (name === 'next/server') return { NextResponse: { json: (body: any, init: any) => ({ body, ...init }) } };
    if (name === './store') return { assertRentabilidadConfiguration };
    if (name === './invoice-helpers') return helpers;
    if (name === '../area4/policy') return { ...policy, configuredArea4OwnerId: () => policy.configuredArea4OwnerId(e) };
    throw Error(`UNEXPECTED_PERMISSION_IMPORT:${name}`);
  });
  // Provider authority is replaced ONLY for native intake tests. Matrix keeps
  // the real authority function; any accidental provider call fails closed.
  if (options.authority) permissions.assertInvoiceProviderAuthority = options.authority;
  return load('lib/rentabilidad/invoice-store.ts', name => {
    if (name === 'node:crypto') return local(name);
    if (name === './invoice-helpers') return helpers;
    if (name === './invoice-types') return types;
    if (name === './invoice-permissions') return permissions;
    if (name === './invoice-monthly-cost-adapter') return monthlyAdapter;
    if (name === '../prisma') return { prisma };
    if (name === './invoice-graph') return { uploadInvoiceToStaging: options.graph ?? (async () => { throw Error('NO_GRAPH_ALLOWED'); }) };
    throw Error(`UNEXPECTED_STORE_IMPORT:${name}`);
  });
}

const extraction = (amount = '100.25'): Row => ({ humanVerified: true, currency: 'EUR', total: amount, lines: [{ description: 'Servicio sintético offline', netAmount: amount }] });
const period = (patch: Row = {}): Row => ({ provider_key: 'CLOUD_101', service_month: '2026-10', version: 1, currency: 'EUR', net_cents: '10025', human_verified: true, extraction: extraction(), revision: '40', id: 'panel-1', num_factura: 'SYN/1', date: '2026-11-02', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', authenticated_web_url: 'https://tenant.sharepoint.com/synthetic.pdf', ...patch });
const native = (patch: Row = {}): Row => ({ id: 'native-1', proveedor: 'Cloud 101, S.L.', num_factura: 'NATIVE/1', date: '2026-10-02', base: '100.25', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', lineas_detalle: null, datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-10', humanVerified: true, netOnly: true, currency: 'EUR', extraction: extraction() }), archivo_url: 'https://tenant.sharepoint.com/synthetic.pdf', ...patch });
export function matrixProbe(patch: Row = {}) {
  const queries: Array<{ sql: string; args: any[] }> = [], transactions: Row[] = [], executes: string[] = [];
  const requirements = (patch.requirements ?? [{ provider_key: 'CLOUD_101', due_months: Array.from({ length: 12 }, (_, i) => i + 1), estimated_cents: '7777', estimate_basis: 'SYNTHETIC_RULE' }]).map((r: Row) => ({ id: `requirement-${r.provider_key}`, version: 1, estimated_cents: null, estimate_basis: null, ...r }));
  const periods: Row[] = patch.periods ?? [], documents: Row[] = patch.documents ?? [];
  const query: InvoiceQuery = async (sql, args = []) => {
    queries.push({ sql, args });
    assert.match(sql, /\bLIMIT\s+\d+\b/, 'Every mocked SQL read has an explicit bound');
    assert(!/\b(?:INSERT|UPDATE|DELETE|pg_advisory)\b/i.test(sql), `NO_WRITER_SQL:${sql}`);
    if (sql === "SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication LIMIT 1") return [patch.identity ?? { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin' }];
    if (/^SELECT id,rol::text AS role FROM usuarios_admin WHERE/.test(sql)) { assert.equal(args[0], 3); return patch.denied ? [] : [{ id: 3, role: 'SUPER_ADMIN' }]; }
    if (sql.startsWith('SELECT DISTINCT ON(provider_key) provider_key,due_months')) { assert.deepEqual(args, [2026]); assert.match(sql, /id::text,version FROM rentabilidad_invoice_requirements/); assert.match(sql, /ORDER BY provider_key,version DESC LIMIT 30$/); return requirements; }
    if (sql.startsWith('SELECT p.provider_key,p.service_month,p.version,')) {
      assert(!/DISTINCT\s+ON/i.test(sql), 'All documents are retained, not latest-per-period only');
      assert.match(sql, /p.currency,f.datos_ocr_raw/);
      assert.match(sql, /ORDER BY p.provider_key,p.service_month,p.version DESC LIMIT 2401$/);
      assert.deepEqual(args, ['2025-01', '2026-12']);
      return [...periods].filter(p => p.service_month >= args[0] && p.service_month <= args[1]).sort((a, b) => a.provider_key.localeCompare(b.provider_key) || a.service_month.localeCompare(b.service_month) || b.version - a.version).slice(0, 2401);
    }
    if (sql.startsWith('SELECT f.id,f.proveedor,f.num_factura,')) {
      assert.match(sql, /f\.archivo_onedrive AS archivo_one_drive,f\.onedrive_ruta_actual AS one_drive_ruta_actual,f\.carpeta_origen/);
      assert(!/f\.(?:archivo_one_drive|one_drive_ruta_actual)\b/.test(sql), 'Use native physical column names, not invented JS aliases');
      assert.match(sql, /NOT EXISTS\(SELECT 1 FROM rentabilidad_invoice_periods p WHERE p.invoice_id=f.id\) ORDER BY f.id LIMIT 500 OFFSET \$3$/);
      assert.deepEqual(args.slice(0, 2), ['2025-01-01', '2027-01-01']);
      assert.match(sql, /OR f\.datos_ocr_raw LIKE '%HUMAN_PANEL_METADATA_NOT_OCR%'/);
      assert(!/datos_ocr_raw\s*::|datos_ocr_raw\s*->/.test(sql));
      return documents.filter(d => ((d.date >= args[0] && d.date < args[1]) || String(d.datos_ocr_raw).includes('HUMAN_PANEL_METADATA_NOT_OCR')) && !periods.some(p => p.id === d.id)).sort((a, b) => a.id.localeCompare(b.id)).slice(Number(args[2]), Number(args[2]) + 500);
    }
    if (sql === "SELECT v.revision::text AS revision FROM rentabilidad_get_revisions v WHERE v.graph='stage-business-blocks-material-get-v1' ORDER BY v.revision DESC LIMIT 1") return patch.noRevision ? [] : [{ revision: patch.revision ?? '50' }];
    if (sql.startsWith('SELECT id::text FROM rentabilidad_derived.publication_jobs j WHERE')) {
      assert.match(sql, /phase='COMPLETED' AND NOT superseded AND generation=desired_generation/);
      assert.match(sql, /count\(DISTINCT period\) FROM rentabilidad_runtime_presentations[\s\S]*=12/);
      assert.match(sql, /count\(DISTINCT period\) FROM rentabilidad_public_detail_reports[\s\S]*=12 LIMIT 1$/);
      assert.deepEqual(args, [patch.revision ?? '50', '2026-01', '2026-12']);
      return patch.published ? [{ id: 'synthetic-complete-publication' }] : [];
    }
    if (sql.startsWith('SELECT DISTINCT d.period,evidence')) {
      assert.match(sql, /d\.payload->'report'->'products'/); assert.match(sql, /@\.status == "REAL" && @\.sourceId != null/);
      assert.match(sql,/r\.report->'products'/);assert.match(sql,/annual-service:dacast:4922:2026-10/);assert.match(sql,/confirmedCostUnchanged/);assert.match(sql,/bankReconciliationUnchanged/);
      assert.match(sql, /d\.revision=\$1::bigint/); assert.match(sql, /EXISTS\(SELECT 1 FROM rentabilidad_runtime_presentations rp WHERE rp.revision=d.revision AND rp.period=d.period LIMIT 1\)/);
      assert.deepEqual(args, [patch.revision ?? '50', '2025-01', '2026-12']);
      return patch.financialSources ?? [...periods.map(p=>({period:p.service_month,invoice_id:p.id,source_kind:'DETAIL'})),...documents.map(d=>{ let metadata: Row = {}; try { metadata = JSON.parse(d.datos_ocr_raw ?? '{}') ?? {}; } catch {} return {period:metadata.serviceMonth,invoice_id:d.id,source_kind:'DETAIL'}; })];
    }
    throw Error(`UNEXPECTED_MATRIX_SQL:${sql}`);
  };
  const db = { $transaction: async (fn: (tx: Row) => any, options: Row) => {
    transactions.push(options);
    let readOnly = false;
    const result = await fn({ $executeRawUnsafe: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert(!readOnly); executes.push(sql); readOnly = true; return 0; }, $queryRawUnsafe: async (sql: string, ...args: any[]) => { assert(readOnly, 'Snapshot is read-only before the first query'); return query(sql, args); } });
    assert(readOnly); return result;
  } };
  const service = loadInvoiceStore(db, { env: patch.env });
  // Public JSON DTO crosses the VM realm; normalize prototypes, not behavior.
  return { service, queries, transactions, executes, cell: async (provider = 'CLOUD_101', month = '2026-10'): Promise<types.InvoiceMatrixRow> => JSON.parse(JSON.stringify((await service.getInvoiceMatrix(2026, 3)).rows.find(r => r.providerKey === provider && r.serviceMonth === month)!)) };
}

async function main() {
  let checks = 0;
  const test = async (name: string, fn: () => any) => { await fn(); checks++; console.log('OK', name); };
  await test('matriz usa revisión numérica 44/100 y no la revisión alias texto 9/99', async () => {
    for (const revision of ['44', '100']) {
      const p = matrixProbe({ revision, published: true, periods: [period({ revision })] });
      assert.equal((await p.cell()).status, 'REAL');
      const sql = p.queries.find(q => q.sql.includes('FROM rentabilidad_get_revisions'))!.sql;
      assert.match(sql, /SELECT v\.revision::text AS revision/);
      assert.match(sql, /ORDER BY v\.revision DESC LIMIT 1$/);
      assert.doesNotMatch(sql, /ORDER BY revision DESC/);
      assert.equal(p.queries.find(q => q.sql.startsWith('SELECT id::text FROM rentabilidad_derived.publication_jobs'))!.args[0], revision);
    }
  });
  await test('matriz completa 20×12; snapshot RO, LIMIT y cero Graph/writer', async () => {
    const p = matrixProbe(), result = await p.service.getInvoiceMatrix(2026, 3);
    assert.equal(result.rows.length, 240); assert.equal(result.canUpload, true); assert.equal(result.canManagePermissions, true);
    assert.deepEqual(p.executes, ['SET TRANSACTION READ ONLY']); assert.equal(p.transactions[0].isolationLevel, 'RepeatableRead');
    const c = result.rows.find(r => r.providerKey === 'CLOUD_101' && r.serviceMonth === '2026-10')!;
    assert.equal(c.status, 'ESTIMADO'); assert.equal(c.missing, true); assert.match(c.notice, /^Falta factura/); assert.equal(c.estimatedAmountCents, '7777');
  });
  await test('owner 3 fallback unívoco; configuración ambigua no administra', async () => {
    for (const [env, allowed] of [[{ AREA4_OWNER_USER_ID: '', IMPERSONATION_ALLOWED_ACTOR_IDS: '3' }, true], [{ AREA4_OWNER_USER_ID: '', IMPERSONATION_ALLOWED_ACTOR_IDS: '3,7' }, false], [{ AREA4_OWNER_USER_ID: '', IMPERSONATION_ALLOWED_ACTOR_IDS: '' }, false], [{ AREA4_OWNER_USER_ID: '7', IMPERSONATION_ALLOWED_ACTOR_IDS: '3' }, false], [{ AREA4_OWNER_USER_ID: '3', IMPERSONATION_ALLOWED_ACTOR_IDS: '3,7' }, true]] as const) {
      const view = await matrixProbe({ env }).service.getInvoiceMatrix(2026, 3); assert.equal(view.canManagePermissions, allowed); assert.equal(view.canUpload, true);
    }
  });
  await test('múltiples facturas del mismo proveedor/mes se conservan; versión última', async () => {
    const p = matrixProbe({ published: true, periods: [period({ id: 'first', version: 1 }), period({ id: 'second', version: 2 })] });
    const c = await p.cell(); assert.equal(c.version, 2); assert.deepEqual(c.invoices.map(i => i.id), ['second', 'first']); assert.equal(c.status, 'REAL'); assert.equal(c.missing, false);
  });
  await test('latest válido no oculta otro documento sin cobertura', async () => {
    const c = await matrixProbe({ published: true, periods: [period({ id: 'old-pending', human_verified: false, extraction: null }), period({ id: 'latest-valid', version: 2 })] }).cell();
    assert.equal(c.version, 2); assert.equal(c.invoices.length, 2); assert.equal(c.status, 'ESTIMADO'); assert.equal(c.missing, false); assert.match(c.notice, /recibida, cobertura pendiente/); assert(!c.notice.includes('Falta factura'));
  });
  await test('panel human_verified exige true booleano y todos los documentos activos', async () => {
    for (const human_verified of [false, 'true', 1, null]) assert.equal((await matrixProbe({ published: true, periods: [period({ human_verified })] }).cell()).status, 'ESTIMADO');
    const c = await matrixProbe({ published: true, periods: [period()], documents: [native({ id: 'native-without-coverage', datos_ocr_raw: null })] }).cell(); assert.equal(c.invoices.length, 2); assert.equal(c.status, 'ESTIMADO'); assert.equal(c.missing, false);
  });
  await test('documento presente sin cobertura nunca Falta factura', async () => {
    for (const documents of [[native({ datos_ocr_raw: null, lineas_detalle: null })], [native({ datos_ocr_raw: '{malformed' })]]) {
      const c = await matrixProbe({ published: true, documents }).cell(); assert.equal(c.invoices.length, 1); assert.equal(c.status, 'ESTIMADO'); assert.equal(c.missing, false); assert.match(c.notice, /cobertura pendiente/); assert(!c.notice.includes('Falta factura'));
    }
  });
  await test('nativePublished REAL exige extracción humana EUR con suma y total exactos', async () => {
    assert.equal((await matrixProbe({ published: true, documents: [native()] }).cell()).status, 'REAL');
    const metadata = JSON.parse(native().datos_ocr_raw);
    const without = (key: string) => Object.fromEntries(Object.entries(metadata).filter(([k]) => k !== key));
    const invalid = [null, without('humanVerified'), without('netOnly'), without('source'), { ...metadata, source: 'ORDINARY_OCR' }, { ...metadata, humanVerified: false }, { ...metadata, humanVerified: 'true' }, { ...metadata, netOnly: false }, { ...metadata, netOnly: 'true' }, { ...metadata, currency: 'USD' }, { ...metadata, extraction: null }, { ...metadata, extraction: { ...extraction(), humanVerified: false } }, { ...metadata, extraction: { ...extraction(), total: '100.26' } }, { ...metadata, extraction: { ...extraction(), lines: [{ description: 'Insuficiente', netAmount: '100.24' }] } }];
    for (const m of invalid) { const c = await matrixProbe({ published: true, documents: [native({ datos_ocr_raw: JSON.stringify(m) })] }).cell(); assert.equal(c.status, 'ESTIMADO', JSON.stringify(m)); assert.equal(c.missing, false); }
    const c = await matrixProbe({ published: true, documents: [native(), native({ id: 'uncovered', datos_ocr_raw: null })] }).cell(); assert.equal(c.invoices.length, 2); assert.equal(c.status, 'ESTIMADO');
  });
  await test('native safe no reemplaza cobertura; documentos nativos rechazados no REAL', async () => {
    for (const patch of [{ estado: 'RECHAZADA' }, { calidad: 'REVISAR_LECTURA' }, { copia_de_id: 'other' }, { conflicto_identidad: true }, { duplicado_externo: true }, { naturaleza_documento: 'OTRO' }]) assert.equal((await matrixProbe({ published: true, documents: [native(patch)] }).cell()).status, 'ESTIMADO');
    assert.equal((await matrixProbe({ published: true, documents: [native({ proveedor: 'Dacast', num_factura: '231001' })], requirements: [{ provider_key: 'DACAST', due_months: [10] }] }).cell('DACAST')).status, 'ESTIMADO');
  });
  await test('sin publicación o revisión posterior no REAL', async () => {
    for (const patch of [{}, { published: true, noRevision: true }, { published: true, revision: '39' }]) assert.equal((await matrixProbe({ ...patch, periods: [period()] }).cell()).status, 'PENDIENTE_PUBLICACION');
    assert.equal((await matrixProbe({ documents: [native()] }).cell()).status, 'PENDIENTE_PUBLICACION');
  });
  await test('denominaciones legales exactas permanecen separadas', async () => {
    const names = [['Telefónica Soluciones de Informática y Comunicaciones de España, S.A.U.', 'ACENS'], ['Cloud 101, S.L.', 'CLOUD_101'], ['Telefónica Móviles España, S.A.U.', 'MOVISTAR'], ['Xfera Móviles, S.A.U.', 'XFERA']] as const;
    const p = matrixProbe({ published: true, documents: names.map(([proveedor], i) => native({ id: `legal-${i}`, proveedor })) });
    for (const [name, provider] of names) { assert.equal(p.service.invoiceProviderKey(name), provider); const c = await p.cell(provider); assert.equal(c.invoices.length, 1); assert.equal(c.status, ['ACENS','CLOUD_101'].includes(provider)?'REAL':'ESTIMADO'); }
    assert.equal(p.service.invoiceProviderKey('Yoigo'), 'YOIGO'); assert.equal((await p.cell('YOIGO')).invoices.length, 0);
  });
  await test('job completo y PDF válido no certifican un documento ausente de la fuente financiera', async () => {
    for(const financialSources of [[],[{period:'2026-09',invoice_id:'panel-1'}],[{period:'2026-10',invoice_id:'another'}]]){
      const c=await matrixProbe({published:true,periods:[period()],financialSources}).cell(); assert.equal(c.status,'ESTIMADO'); assert.match(c.notice,/integración documental pendiente/); assert.equal(c.missing,false);
    }
    for(const provider of ['DACAST','VAN','TEMPLUS','XOC','RIPE','DE_CIX','MOVISTAR','XFERA']){
      const c=await matrixProbe({published:true,periods:[period({provider_key:provider})]}).cell(provider); assert.equal(c.status,'ESTIMADO'); assert.match(c.notice,/integración documental pendiente/);
    }
  });
  await test('Dacast REAL sólo por invoiceId del binding anual, nunca por ID bancario ni fuente DETAIL genérica',async()=>{
    const periods=[period({provider_key:'DACAST',id:'dacast-new',num_factura:'231328'})];
    const financialSources=[{period:'2026-10',invoice_id:'dacast-new',source_kind:'ANNUAL_DACAST'}];
    assert.equal((await matrixProbe({published:true,periods,financialSources}).cell('DACAST')).status,'REAL');
    for(const source of [{...financialSources[0],source_kind:'DETAIL'},{...financialSources[0],invoice_id:'bank-id'},{...financialSources[0],period:'2026-11'}])
      assert.equal((await matrixProbe({published:true,periods,financialSources:[source]}).cell('DACAST')).status,'ESTIMADO');
  });
  await test('periodo IO nuevo de proveedor VOLA nunca etiquetado VOLA/BillVola', async () => {
    for (const provider of ['TEMPLUS', 'XOC', 'RIPE', 'DE_CIX']) {
      const empty = await matrixProbe().cell(provider); assert.equal(empty.origin, undefined); assert.equal(empty.reinvoiceStatus, null);
      const c = await matrixProbe({ periods: [period({ provider_key: provider })] }).cell(provider); assert.equal(c.origin, 'IO'); assert.equal(c.reinvoiceStatus, null); assert.equal(c.invoices.length, 1);
      const newNative = await matrixProbe({ documents: [native({ proveedor: provider, archivo_one_drive: `STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/${provider}/2026/10/new.pdf` })] }).cell(provider); assert.equal(newNative.origin, 'IO'); assert.equal(newNative.reinvoiceStatus, null);
      const legacy = await matrixProbe({ documents: [native({ proveedor: provider, carpeta_origen: 'Facturas/Vola/2026/10' })] }).cell(provider); assert.equal(legacy.origin, 'VOLA'); assert.equal(legacy.reinvoiceStatus, 'BILLVOLA_PENDING_REINVOICE');
      const noSegment = await matrixProbe({ documents: [native({ proveedor: provider, carpeta_origen: 'Facturas/NotVola/2026/10' })] }).cell(provider); assert.equal(noSegment.origin, 'IO');
    }
    for (const field of ['archivo_one_drive', 'one_drive_ruta_actual', 'carpeta_origen']) assert.equal((await matrixProbe({ documents: [native({ proveedor: 'RIPE', [field]: 'Facturas\\VOLA\\2026\\07\\synthetic.pdf' })] }).cell('RIPE')).origin, 'VOLA');
  });
  await test('sustitución explícita conserva histórico rechazado sin bloquear cobertura nueva', async () => {
    const c = await matrixProbe({ published: true, periods: [period({ id: 'rejected', estado: 'RECHAZADA' }), period({ id: 'replacement', version: 2 })], documents: [native({ id: 'native-rejected', estado: 'RECHAZADA' })] }).cell();
    assert.equal(c.version, 2); assert.equal(c.invoices.length, 3); assert.equal(c.invoices.find(i => i.id === 'rejected')!.imputable, false); assert.equal(c.status, 'REAL'); assert.equal(c.missing, false);
  });
  await test('anual no rellena meses sin prueba; documento fuera de vencimiento se muestra pendiente', async () => {
    const rule = [{ provider_key: 'RIPE', due_months: [7], estimated_cents: null, estimate_basis: 'SYNTHETIC_ANNUAL' }];
    const document = native({ id: '6580952b-c711-48f4-adc3-bf2886850207', proveedor: 'RIPE', date: '2026-07-01', datos_ocr_raw: null });
    assert.equal((await matrixProbe({ requirements: rule, documents: [document], published: true }).cell('RIPE', '2026-07')).status, 'ESTIMADO');
    const august = await matrixProbe({ requirements: rule, documents: [document] }).cell('RIPE', '2026-08'); assert.equal(august.status, 'NO_APLICA'); assert.equal(august.invoices.length, 0);
    const offDue = await matrixProbe({ requirements: rule, documents: [native({ proveedor: 'RIPE', datos_ocr_raw: null })] }).cell('RIPE'); assert.equal(offDue.status, 'NO_APLICA');
    const presentOffDue = await matrixProbe({ requirements: rule, documents: [native({ proveedor: 'RIPE', datos_ocr_raw: JSON.stringify({ serviceMonth: '2026-10' }) })] }).cell('RIPE'); assert.equal(presentOffDue.status, 'ESTIMADO'); assert.equal(presentOffDue.missing, false); assert.match(presentOffDue.notice, /cobertura pendiente/);
  });
  await test('URL nativa sin capability; queries token/hash/credenciales nunca expuestas', async () => {
    for (const archivo_url of ['https://tenant.sharepoint.com/x.pdf?token=secret', 'https://tenant.sharepoint.com/x.pdf#fragment', 'https://user:secret@tenant.sharepoint.com/x.pdf', 'https://evil.invalid/x.pdf']) { const c = await matrixProbe({ documents: [native({ archivo_url })] }).cell(); assert.equal(c.invoices[0].authenticatedWebUrl, undefined); }
    assert.equal((await matrixProbe({ documents: [native()] }).cell()).invoices[0].authenticatedWebUrl, 'https://tenant.sharepoint.com/synthetic.pdf');
  });
  await test('estimación usa sólo servicio anterior nunca importe futuro', async () => {
    const periods = [period({ id: 'future', service_month: '2026-11', net_cents: '99999', extraction: extraction('999.99') }), period({ service_month: '2026-09', net_cents: '5555', extraction: extraction('55.55') })];
    const p = matrixProbe({ published: true, periods });
    assert.equal((await p.cell()).estimatedAmountCents, '5555');
    assert.equal((await p.cell('CLOUD_101', '2026-09')).status, 'REAL');
    for (const patch of [{}, { published: true, financialSources: [] }, { published: true, revision: '39' }]) {
      const pending = matrixProbe({ ...patch, periods });
      assert.equal((await pending.cell()).estimatedAmountCents, '7777');
      assert.notEqual((await pending.cell('CLOUD_101', '2026-09')).status, 'REAL');
    }
    assert.equal((await matrixProbe({ published: true, periods: [period({ service_month: '2026-11' })] }).cell()).estimatedAmountCents, '7777');
  });
  await test('estimación suma conjunto REAL completo; nativa sin metadatos no es REAL ni cuota previa', async () => {
    const periods = [period({ id: 'past-1', service_month: '2026-09', net_cents: '10025' }), period({ id: 'past-2', version: 2, service_month: '2026-09', net_cents: '2000', extraction: extraction('20.00') }), period({ id: 'rejected-past', service_month: '2026-09', estado: 'RECHAZADA', net_cents: '99999' })];
    const documents = [native({ id: 'past-native', date: '2026-09-01', datos_ocr_raw: null, base: '5.00' }), native({ id: 'past-1', date: '2026-09-01', datos_ocr_raw: null, base: '100.25' }), native({ id: 'other-provider', proveedor: 'Acens', date: '2026-09-01', datos_ocr_raw: null, base: '999.00' })];
    const uncovered = matrixProbe({ periods, documents, published: true });
    assert.equal((await uncovered.cell()).estimatedAmountCents, '7777');
    assert.equal((await uncovered.cell('CLOUD_101', '2026-09')).status, 'ESTIMADO');
    const coveredNative = native({ ...documents[0], datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-09', humanVerified: true, netOnly: true, currency: 'EUR', extraction: extraction('5.00') }) });
    const covered = matrixProbe({ periods, documents: [coveredNative, ...documents.slice(1)], published: true });
    assert.equal((await covered.cell('CLOUD_101', '2026-09')).status, 'REAL');
    assert.equal((await covered.cell()).estimatedAmountCents, '12525');
    const noMetadata = matrixProbe({ documents: [documents[0]], published: true });
    const past = await noMetadata.cell('CLOUD_101', '2026-09'); assert.equal(past.status, 'ESTIMADO'); assert.equal(past.missing, false);
    assert.equal((await noMetadata.cell()).estimatedAmountCents, '7777');
  });
  await test('periodo de servicio conserva fuente humana fuera del año fiscal y última cuota de diciembre anterior', async () => {
    for (const date of ['2024-12-02', '2025-12-02', '2027-01-02']) {
      const c = await matrixProbe({ published: true, documents: [native({ date })] }).cell();
      assert.equal(c.status, 'REAL'); assert.equal(c.missing, false); assert.equal(c.invoices[0].date, date);
    }
    const previous = native({ date: '2025-12-02', datos_ocr_raw: null, base: '12.34' });
    assert.equal((await matrixProbe({ published: true, documents: [previous] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '7777');
    const previousPeriods = [period({ service_month: '2025-12' })];
    assert.equal((await matrixProbe({ periods: previousPeriods }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '7777');
    assert.equal((await matrixProbe({ published: true, periods: previousPeriods }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '10025');
    assert.equal((await matrixProbe({ published: true, periods: previousPeriods, financialSources: [] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '7777');
    assert.equal((await matrixProbe({ published: true, periods: previousPeriods, financialSources: [{ period: '2026-12', invoice_id: 'panel-1', source_kind: 'DETAIL' }] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '7777');
    const previousCovered = native({ date: '2025-12-02', datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2025-12', humanVerified: true, netOnly: true, currency: 'EUR', extraction: extraction('12.34') }), base: '12.34' });
    assert.equal((await matrixProbe({ published: true, documents: [previousCovered] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '1234');
  });
  await test('estimación de recibo previo exige naturaleza y conservación exactas; no confunde elegible con REAL', async () => {
    for (const invalid of [{ naturaleza_documento: 'OTRO' }, { net_cents: '12345' }, { extraction: extraction('1.00') }]) {
      assert.equal((await matrixProbe({ published: true, periods: [period({ service_month: '2026-09', ...invalid })] }).cell()).estimatedAmountCents, '7777');
    }
    const incomplete = await matrixProbe({ published: true, documents: [native({ datos_ocr_raw: null })] }).cell();
    assert.equal(incomplete.status, 'ESTIMADO'); assert.equal(incomplete.invoices[0].imputable, false);
  });
  await test('paginación nativa real 500+1; no duplicación de periodo', async () => {
    const documents = Array.from({ length: 501 }, (_, i) => native({ id: `doc-${String(i).padStart(4, '0')}` }));
    documents.push(native({ id: 'panel-1' })); const p = matrixProbe({ periods: [period()], documents, published: true });
    const c = await p.cell(); assert.equal(c.invoices.length, 502); assert.equal(new Set(c.invoices.map(i => i.id)).size, 502);
    assert.deepEqual(p.queries.filter(q => q.sql.startsWith('SELECT f.id,')).map(q => q.args[2]), [0, 500]);
  });
  await test('2401 periodos y 10000 nativos fallan cerrados por cobertura', async () => {
    const p = matrixProbe({ periods: Array.from({ length: 2401 }, (_, i) => period({ id: `p-${i}`, version: i + 1 })) });
    await assert.rejects(() => p.service.getInvoiceMatrix(2026, 3), (e: any) => e.code === 'INVOICE_MATRIX_COVERAGE_REQUIRED');
    const n = matrixProbe({ documents: Array.from({ length: 10000 }, (_, i) => native({ id: `n-${String(i).padStart(5, '0')}` })) });
    await assert.rejects(() => n.service.getInvoiceMatrix(2026, 3), (e: any) => e.code === 'INVOICE_NATIVE_COVERAGE_REQUIRED');
  });
  await test('year/runtime/identidad/ACL inválidos niegan antes de fuentes', async () => {
    const p = matrixProbe(); for (const year of [1999, 2100, 2026.5, NaN]) await assert.rejects(() => p.service.getInvoiceMatrix(year, 3), (e: any) => e.code === 'INVOICE_YEAR_INVALID'); assert.equal(p.queries.length, 0);
    for (const patch of [{ env: { VERCEL_ENV: 'production' } }, { env: { FINANCE_EXTERNAL_ACTIONS_DISABLED: '0' } }, { identity: { db: 'other', usr: 'other', replication: 'origin' } }, { denied: true }]) { const q = matrixProbe(patch); await assert.rejects(() => q.service.getInvoiceMatrix(2026, 3)); assert(!q.queries.some(r => r.sql.includes('FROM rentabilidad_invoice_requirements'))); }
  });
  console.log(`PASS ${checks} backend matrix cases; real DB=0; real Graph=0; real network=0; runtime env mutation=0`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => { console.error(e); process.exitCode = 1; });
