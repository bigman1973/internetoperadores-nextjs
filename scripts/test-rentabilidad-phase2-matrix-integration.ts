import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

// Run from the repo, using its installed toolchain; no copied tree/deps/env.
// node --import tsx --test /absolute/private/path/scripts/test-rentabilidad-phase2-matrix-integration.ts
// After applying: node --import tsx --test scripts/test-rentabilidad-phase2-matrix-integration.ts
const repo = process.cwd(), overlay = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const local = createRequire(resolve(repo, 'package.json')), ts = local('typescript');
type Row = Record<string, any>;
const environment = Object.freeze({ DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@offline.invalid/io_staging_finanzas', FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', RENTABILIDAD_ENABLED: '1', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1', AREA4_OWNER_USER_ID: '3' });
const source = (file: string) => readFileSync(existsSync(resolve(overlay, file)) ? resolve(overlay, file) : resolve(repo, file), 'utf8');
const pure = new Set(['lib/rentabilidad/invoice-types.ts', 'lib/rentabilidad/invoice-helpers.ts', 'lib/rentabilidad/monthly-cost-rules.ts', 'lib/rentabilidad/invoice-monthly-cost-adapter.ts', 'lib/rentabilidad/invoice-permissions.ts', 'lib/rentabilidad/store.ts', 'lib/rentabilidad/types.ts', 'lib/area4/policy.ts', 'lib/area4/section-registry.ts', 'lib/impuestos/auth-permisos.ts']);
function load(file: string, overrides: Row = {}, modules = new Map<string, any>()): any {
  if (modules.has(file)) return modules.get(file);
  const mod = { exports: {} as any }; modules.set(file, mod.exports);
  const requireClosed = (name: string) => {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (['node:crypto', 'node:async_hooks', 'zod', '@prisma/client'].includes(name)) return local(name);
    if (name === 'next/server') return { NextResponse: { json: (body: any, init: any) => ({ body, ...init }) } };
    const target = resolve('/', dirname(file), `${name}.ts`).slice(1);
    if (name.startsWith('.') && pure.has(target)) return load(target, overrides, modules);
    throw Error(`FORBIDDEN_IMPORT:${file}:${name}`);
  };
  const compiled = ts.transpileModule(source(file), { fileName: file, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } });
  assert.equal(compiled.diagnostics?.length ?? 0, 0, `INVALID_SYNTAX:${file}`);
  // All real modules share this realm: the engine's plain-data snapshots stay real.
  vm.compileFunction(compiled.outputText, ['module', 'exports', 'require', 'process', 'Buffer', 'URL'], { filename: file })(mod, mod.exports, requireClosed, Object.freeze({ env: environment }), Buffer, URL);
  return mod.exports;
}
const metadata = (value: string | null) => { try { return JSON.parse(value ?? '{}'); } catch { return {}; } };
const extraction = (amount = '100.25', lines?: Row[]) => ({ humanVerified: true, currency: 'EUR', total: amount, lines: lines ?? [{ description: 'Servicio sintético offline', netAmount: amount, reference: 'synthetic-line' }] });
const requirement = (provider = 'CLOUD_101', patch: Row = {}) => ({ provider_key: provider, id: `requirement-${provider}`, version: 7, due_months: Array.from({ length: 12 }, (_, i) => i + 1), estimated_cents: '7777', estimate_basis: 'SYNTHETIC_PERSISTED_RULE', ...patch });
const period = (patch: Row = {}): Row => ({ provider_key: 'CLOUD_101', service_month: '2026-09', version: 1, net_cents: '10025', currency: 'EUR', human_verified: true, extraction: extraction(), revision: '40', id: 'panel-1', num_factura: 'SYN/1', date: '2026-10-02', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', authenticated_web_url: 'https://tenant.sharepoint.com/synthetic.pdf', datos_ocr_raw: null, lineas_detalle: null, ...patch });
const native = (patch: Row = {}): Row => ({ id: 'native-1', proveedor: 'Cloud 101, S.L.', num_factura: 'SYN-NATIVE/1', date: '2026-09-02', base: '100.25', estado: 'VALIDADA', calidad: 'VALIDA', copia_de_id: null, conflicto_identidad: false, duplicado_externo: false, naturaleza_documento: 'FACTURA_RECIBIDA', lineas_detalle: null, datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-09', humanVerified: true, netOnly: true, currency: 'EUR', extraction: extraction() }), archivo_url: 'https://tenant.sharepoint.com/synthetic.pdf', ...patch });
function probe(patch: Row = {}) {
  const periods = patch.periods ?? [], documents = patch.documents ?? [], queries: Row[] = [], executes: string[] = [];
  const requirements = patch.requirements ?? [requirement()];
  const financialSources = patch.financialSources ?? [...periods.map((p: Row) => ({ period: p.service_month, invoice_id: p.id, source_kind: 'DETAIL' })), ...documents.map((d: Row) => ({ period: metadata(d.datos_ocr_raw).serviceMonth, invoice_id: d.id, source_kind: 'DETAIL' }))];
  const query = async (sql: string, args: any[]) => {
    queries.push({ sql, args }); assert.match(sql, /\bLIMIT\s+\d+\b/); assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|pg_advisory)\b/i); assert.doesNotMatch(sql, /SELECT\s+\*/i);
    if (sql.startsWith('SELECT current_database()')) return [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin' }];
    if (sql.startsWith('SELECT id,rol::text AS role FROM usuarios_admin')) return [{ id: 3, role: 'SUPER_ADMIN' }];
    if (sql.startsWith('SELECT DISTINCT ON(provider_key)')) {
      assert.match(sql, /id::text,version FROM rentabilidad_invoice_requirements/); assert.match(sql, /ORDER BY provider_key,version DESC LIMIT 30$/);
      return requirements.filter((r: Row, i: number, rows: Row[]) => !rows.some((other: Row) => other.provider_key === r.provider_key && other.version > r.version));
    }
    if (sql.startsWith('SELECT p.provider_key')) { assert.match(sql, /p.currency,f.datos_ocr_raw/); return [...periods].filter((p: Row) => p.service_month >= args[0] && p.service_month <= args[1]).sort((a: Row, b: Row) => b.version - a.version).slice(0, 2401); }
    if (sql.startsWith('SELECT f.id,f.proveedor')) { assert.match(sql, /NOT EXISTS\(SELECT 1 FROM rentabilidad_invoice_periods/); return documents.filter((d: Row) => !periods.some((p: Row) => p.id === d.id)).slice(args[2], args[2] + 500); }
    if (sql.startsWith('SELECT v.revision::text')) return [{ revision: patch.revision ?? '50' }];
    if (sql.startsWith('SELECT id::text FROM rentabilidad_derived.publication_jobs')) {
      assert.match(sql, /phase='COMPLETED' AND NOT superseded AND generation=desired_generation/); assert.match(sql, /count\(DISTINCT period\)[\s\S]*=12/);
      assert.deepEqual(args, [patch.revision ?? '50', '2026-01', '2026-12']); return patch.published ? [{ id: 'synthetic-publication' }] : [];
    }
    if (sql.startsWith('SELECT DISTINCT d.period')) {
      assert.deepEqual(args, [patch.revision ?? '50', '2025-01', '2026-12']); assert.match(sql, /@.status == "REAL"/); assert.match(sql, /EXISTS\(SELECT 1 FROM rentabilidad_runtime_presentations rp WHERE rp.revision=d.revision AND rp.period=d.period LIMIT 1\)/);
      assert.match(sql, /ANNUAL_DACAST/); assert.match(sql, /confirmedCostUnchanged/); return financialSources;
    }
    throw Error(`UNEXPECTED_SQL:${sql}`);
  };
  const prisma = { $transaction: async (fn: (tx: Row) => any, options: Row) => {
    assert.equal(options.isolationLevel, 'RepeatableRead'); let readOnly = false;
    return fn({ $executeRawUnsafe: async (sql: string) => { assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert(!readOnly); readOnly = true; executes.push(sql); },
      $queryRawUnsafe: async (sql: string, ...args: any[]) => { assert(readOnly); return query(sql, args); } });
  } };
  const store = load('lib/rentabilidad/invoice-store.ts', { '../prisma': { prisma }, './invoice-graph': { uploadInvoiceToStaging: () => { throw Error('NO_GRAPH'); } } });
  return { queries, executes, store, async matrix() { return store.getInvoiceMatrix(2026, 3); }, async cell(provider = 'CLOUD_101', month = '2026-10') { return (await store.getInvoiceMatrix(2026, 3)).rows.find((r: Row) => r.providerKey === provider && r.serviceMonth === month); } };
}

test('GET real: 240 celdas, snapshot RO, reglas versionadas persistidas, cero writer/proveedor', async () => {
  const p = probe({ requirements: [requirement('CLOUD_101', { version: 2, estimated_cents: '1' }), requirement()] });
  const dto = await p.matrix(); assert.equal(dto.rows.length, 240); assert.equal(dto.canUpload, true); assert.equal(dto.canManagePermissions, true);
  for (const row of dto.rows.filter((r: Row) => r.providerKey === 'CLOUD_101')) { assert.equal(row.estimatedAmountCents, '7777'); assert.equal(row.status, 'ESTIMADO'); assert.equal(row.missing, true); }
  assert.deepEqual(p.executes, ['SET TRANSACTION READ ONLY']); assert.equal(p.queries.length, 7);
});
test('enero–diciembre: sólo REAL anterior sustituye regla; octubre no retrocede a enero–septiembre', async () => {
  const dto = await probe({ published: true, periods: [period({ service_month: '2026-10' })] }).matrix();
  for (const row of dto.rows.filter((r: Row) => r.providerKey === 'CLOUD_101')) {
    assert.equal(row.estimatedAmountCents, row.serviceMonth < '2026-10' ? '7777' : '10025');
    assert.equal(row.status, row.serviceMonth === '2026-10' ? 'REAL' : 'ESTIMADO');
  }
});
test('VALIDADA recibida sin publicación/integración no REAL ni última cuota', async () => {
  for (const patch of [{}, { published: true, financialSources: [] }, { published: true, revision: '39' }]) {
    const p = probe({ ...patch, periods: [period()] }); assert.equal((await p.cell()).estimatedAmountCents, '7777');
    assert.notEqual((await p.cell('CLOUD_101', '2026-09')).status, 'REAL');
  }
});
test('último conjunto REAL anterior completo; pendiente/duplicado/invalidado descarta el mes entero', async () => {
  for (const invalid of [{ human_verified: false }, { estado: 'PENDIENTE_REVISION' }, { copia_de_id: 'copy' }, { conflicto_identidad: true }, { duplicado_externo: true }, { calidad: 'REVISAR_LECTURA' }, { naturaleza_documento: 'OTRO' }, { extraction: extraction('1.00') }]) {
    const p = probe({ published: true, periods: [period({ id: 'august', service_month: '2026-08', net_cents: '2000', extraction: extraction('20.00') }), period(), period({ id: 'pending-september', version: 2, ...invalid })] });
    assert.equal((await p.cell()).estimatedAmountCents, '2000', JSON.stringify(invalid));
  }
});
test('split completo panel+nativo suma exacta; rechazada fuera del presupuesto', async () => {
  const p = probe({ published: true, periods: [period(), period({ id: 'rejected', estado: 'RECHAZADA', net_cents: '999999' })], documents: [native({ id: 'native-part', base: '20.00', datos_ocr_raw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-09', humanVerified: true, netOnly: true, currency: 'EUR', extraction: extraction('20.00') }) })] });
  assert.equal((await p.cell('CLOUD_101', '2026-09')).status, 'REAL'); assert.equal((await p.cell()).estimatedAmountCents, '12025');
});
test('nativo sin cobertura humana nunca contamina cuota; fecha de emisión no inventa periodo REAL', async () => {
  for (const datos_ocr_raw of [null, '{broken', JSON.stringify({ serviceMonth: '2026-09', currency: 'USD' })]) {
    const p = probe({ published: true, documents: [native({ datos_ocr_raw })] }); assert.equal((await p.cell()).estimatedAmountCents, '7777');
  }
});
test('enero acepta diciembre anterior sólo con fuente REAL nativa de ese mes en la revisión publicada', async () => {
  const p = period({ service_month: '2025-12' });
  assert.equal((await probe({ published: true, periods: [p] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '10025');
  assert.equal((await probe({ published: true, periods: [p], financialSources: [] }).cell('CLOUD_101', '2026-01')).estimatedAmountCents, '7777');
});
test('aislamiento proveedor/fuente/componente/moneda; ningún ámbito extranjero hereda cuota IO EUR', async () => {
  for (const patch of [{ provider_key: 'ACENS' }, { currency: 'USD' }, { datos_ocr_raw: JSON.stringify({ costSource: 'other-feed' }) }, { datos_ocr_raw: JSON.stringify({ component: 'OTHER_COMPONENT' }) }, { lineas_detalle: JSON.stringify([{ component: 'OTHER_COMPONENT' }]) }]) {
    assert.equal((await probe({ published: true, periods: [period(patch)] }).cell()).estimatedAmountCents, '7777', JSON.stringify(patch));
  }
});
test('Google/Datos101/Acens REAL conservados; Dacast exige binding anual exacto y no mensualiza', async () => {
  for (const provider of ['GOOGLE_WORKSPACE', 'CLOUD_101', 'ACENS']) {
    const p = probe({ published: true, requirements: [requirement(provider)], periods: [period({ provider_key: provider })] });
    assert.equal((await p.cell(provider, '2026-09')).status, 'REAL'); assert.equal((await p.cell(provider)).estimatedAmountCents, '10025');
  }
  const data = { published: true, requirements: [requirement('DACAST', { due_months: [10], estimated_cents: '183458' })], periods: [period({ provider_key: 'DACAST', service_month: '2026-10' })] };
  assert.equal((await probe(data).cell('DACAST')).status, 'ESTIMADO');
  const p = probe({ ...data, financialSources: [{ period: '2026-10', invoice_id: 'panel-1', source_kind: 'ANNUAL_DACAST' }] });
  assert.equal((await p.cell('DACAST')).status, 'REAL'); assert.equal((await p.cell('DACAST', '2026-11')).status, 'NO_APLICA'); assert.equal((await p.cell('DACAST', '2026-11')).estimatedAmountCents, null);
});
test('annualZoom en su mes, nunca importe anual heredado como mensual', async () => {
  for (const patch of [{ datos_ocr_raw: JSON.stringify({ annualZoom: true }) }, { datos_ocr_raw: JSON.stringify({ component: 'annualZoom' }) }, { concepto: 'Licencia Zoom anual' }, { lineas_detalle: JSON.stringify([{ descripcion: 'Zoom annual licence' }]) }]) {
    const p = probe({ published: true, requirements: [requirement('ZOOM')], periods: [period({ provider_key: 'ZOOM', ...patch })] });
    assert.equal((await p.cell('ZOOM', '2026-09')).estimatedAmountCents, '10025'); assert.equal((await p.cell('ZOOM')).estimatedAmountCents, '7777');
  }
});
test('VAN 6650 anual: sin enero–julio, agosto–noviembre 55417, diciembre abierto 55413', async () => {
  const dto = await probe({ requirements: [requirement('VAN', { due_months: [8, 9, 10, 11, 12], estimated_cents: null })] }).matrix();
  for (const row of dto.rows.filter((r: Row) => r.providerKey === 'VAN')) assert.equal(row.estimatedAmountCents, row.serviceMonth < '2026-08' ? null : row.serviceMonth === '2026-12' ? '55413' : '55417');
});
test('VOLA Templus/XOC/RIPE/DE_CIX visibles pendientes, no coste IO ni carpetas/publicación', async () => {
  for (const provider of ['TEMPLUS', 'XOC', 'RIPE', 'DE_CIX']) {
    const p = probe({ published: true, requirements: [requirement(provider, { estimated_cents: null })], documents: [native({ proveedor: provider, carpeta_origen: 'Facturas/Vola/2026/09' })] });
    const row = await p.cell(provider, '2026-09'); assert.equal(row.origin, 'VOLA'); assert.equal(row.reinvoiceStatus, 'BILLVOLA_PENDING_REINVOICE'); assert.equal(row.status, 'ESTIMADO'); assert.equal(row.estimatedAmountCents, null); assert.match(row.notice, /Coste conocido pendiente: 100,25 €/);
    assert.equal((await p.cell(provider)).estimatedAmountCents, null);
  }
});
test('importe pendiente y nueva línea visibles sin sumarse ni repartirse; DTO sin nuevos campos', async () => {
  const row = await probe({ periods: [period({ service_month: '2026-10' })] }).cell();
  assert.equal(row.estimatedAmountCents, '7777'); assert.match(row.notice, /Coste conocido pendiente: 100,25 €/); assert.match(row.notice, /Nueva línea: revisar asignación: 100,25 €/); assert.match(row.notice, /sin reparto automático/);
  assert(!Object.hasOwn(row, 'allocations')); assert(!Object.hasOwn(row, 'pendingLineAmounts'));
  const React = local('react'), { renderToStaticMarkup } = local('react-dom/server');
  const component = load('app/admin/rentabilidad/InvoiceMissingPanel.tsx', { react: React, 'react/jsx-runtime': local('react/jsx-runtime') });
  const html = renderToStaticMarkup(React.createElement(component.default, { initialData: { ok: true, schema: 'rentabilidad-invoice-intake-v1', year: 2026, canUpload: true, canManagePermissions: false, rows: [row] } }));
  assert.match(html, /100,25 €/); assert.match(html, /Nueva línea: revisar asignación/); assert.match(html, /77,77 €/);
});
test('límites de cobertura y de año siguen cerrados; publicación no se fabrica', async () => {
  const p = probe({ periods: Array.from({ length: 2401 }, (_, i) => period({ id: `p-${i}`, version: i + 1 })) });
  await assert.rejects(p.matrix(), (e: Row) => e.code === 'INVOICE_MATRIX_COVERAGE_REQUIRED');
  await assert.rejects(probe().store.getInvoiceMatrix(1999, 3), (e: Row) => e.code === 'INVOICE_YEAR_INVALID');
  assert.doesNotMatch(source('lib/rentabilidad/invoice-monthly-cost-adapter.ts'), /\b(?:fetch|process\.env|INSERT INTO|UPDATE |CREATE TABLE)\b/);
});
