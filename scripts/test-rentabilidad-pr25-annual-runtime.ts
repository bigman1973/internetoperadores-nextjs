import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { RentabilidadError, sourceHash } from '../lib/rentabilidad/types';
import { buildAnnualServices, readAnnualServiceReport, type AnnualServicesDTO } from '../lib/rentabilidad/annual-services';
import type { DacastAnnualServiceSource } from '../lib/rentabilidad/annual-services-store';
import { aliasDacast, attachDacastInvoiceEvidence, validatedDacastInvoiceBinding, type AnnualServicesProjectionSource, type DacastInvoiceEvidence } from '../lib/rentabilidad/annual-services-projection';

type Row = Record<string, any>;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}
const root = path.resolve(__dirname, '..');
const sourceText = fs.readFileSync(path.join(root, 'lib/rentabilidad/annual-services-store.ts'), 'utf8');
const code = ts.transpileModule(sourceText, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const now = '2026-12-09T22:22:20.000Z';
class FixedDate extends Date { constructor(value: string | number = now) { super(value); } static now() { return Date.parse(now); } }
const months = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const financialVersion = 'PR25_DACAST_FINANCIAL_V1';
const confirmation = frozen({ amount: 1834.58, serviceAmount: 1781.15, commissionAmount: 53.43,
  currency: 'EUR', month: '2026-10', confirmedBy: 'VICTOR', confirmedAt: '2026-12-09T23:22:20+01:00' });
const invoiceId = 'f1f5324b-5624-469c-8b44-bcc6567766a1';
const chargeId = '13c60ed8-4044-4dee-bc25-c1b96b541a7d';
const expectedIdentitySql = "SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation LIMIT 1";
// ca6484f0 -> fc512fdb: native state remains documentary evidence, but ONLY
// this field is excluded from the historical hash unless rejected evidence exists.
const legacyInvoices = (invoices: Row[]) => invoices.map(({ state: _state, ...invoice }) => invoice);
function nativeDacastCandidate(): Row {
  const extraction = { humanVerified: true, currency: 'EUR', total: '1781.15',
    lines: [{ description: 'Synthetic annual service', netAmount: '1781.15', reference: 'SYNTHETIC-PLAN' }] };
  return { id: '00000000-0000-4000-8000-000000000099', provider: 'Dacast Inc.', number: '231328', date: '2026-10-26', base: '1781.15',
    state: 'VALIDADA', quality: 'VALIDA', nature: 'FACTURA_RECIBIDA', copyOfId: null, identityConflict: false, externalDuplicate: false,
    lineasDetalle: JSON.stringify([{ descripcion: extraction.lines[0].description, importe: '1781.15', reference: 'SYNTHETIC-PLAN', mesServicio: '2026-10', moneda: 'EUR' }]),
    datosOcrRaw: JSON.stringify({ source: 'HUMAN_PANEL_METADATA_NOT_OCR', serviceMonth: '2026-10', humanVerified: true, netOnly: true, currency: 'EUR', extraction }),
    authenticatedWebUrl: 'https://synthetic.sharepoint.com/synthetic.pdf', pdfItemId: 'SYNTHETIC-ITEM', pdfDriveId: 'SYNTHETIC-DRIVE' };
}
function report(period = '2026-11', mode = 'real'): Row {
  return frozen({ mode, period,snapshot:{id:`SYNTHETIC_${period}`,version:20,month:period,sourceHash:'a'.repeat(64)},controls: { untouched: true,reconciliationReadSeal:{revision:'37',period,source:'SEALED_DETAIL_REVISION'},sourceHash: 'CALLER_NOT_A_SEALED_BASE' },
    summary: { income: 123 }, clients: [{ contracts: [
      { contractCode: '4922', costSources: [{ component: 'TEMPLUS', amount: 7.28 }, { component: 'OTHER', amount: 999 }] },
      { contractCode: '4923', costSources: [{ component: 'TEMPLUS', amount: 0 }] },
    ] }] });
}

// All rows are synthetic fixtures. The mandatory IDs/amounts below are the public
// constants of the module under test, not a DB read or a private corpus. Every
// dependency is allowlisted: there is no fallback to native require, env or IO.
function harness() {
  const calls: string[] = [], imports: string[] = [];
  const queryCalls: { sql: string; args: unknown[] }[] = [];
  const built: { source: DacastAnnualServiceSource; dto: AnnualServicesDTO }[] = [];
  const projected: { report: Row; dto: AnnualServicesDTO; context: Row; result: Row }[] = [];
  const attached: { report: Row; dto: AnnualServicesDTO; result: Row }[] = [];
  const evidenceCalls: { dto: AnnualServicesDTO; evidence: DacastInvoiceEvidence }[] = [];
  const state = {
    stage: true, authResult: { ok: true } as Row, authError: null as Error | null,
    sealed: { revision: '37', report: { mustNotBeUsed: true } } as Row | null | undefined,
    sealedError: null as Error | null, publishedError: null as Error | null,
    reconciliationError: null as Error | null, queryError: null as Error | null,
    buildError: null as Error | null, helperError: null as Error | null,
    helperVersion: financialVersion as string | null,
    candidates: [] as Row[], candidateError: null as Error | null,
    identity: [{ db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read' }] as Row[],
    headers: [
      { id: 'SYNTHETIC_OCT', isp_gestion_id: 'SYNTHETIC', number: 'CLL26/1740', date: '2026-10-01', client_code: '000001', id_cliente: 681, base: '2100' },
      { id: 'SYNTHETIC_NOV', number: 'CLL26/1934', date: '2026-11-01', client_code: '000001', id_cliente: 681, base: '100' },
      { id: 'SYNTHETIC_DEC', number: 'CLL26/2122', date: '2026-12-01', client_code: '000001', id_cliente: 681, base: '100' },
    ] as Row[],
    invoices: [{ id: invoiceId, number: '231001', date: '2026-10-08', base: '1980', state: 'SYNTHETIC_STATE' }] as Row[],
    charges: [{ id: chargeId, operation_date: '2026-10-28', value_date: '2026-10-27', amount: '-1834.58',
      tercero: 'Dacast synthetic merchant', conciliado: false, invoice_id: invoiceId, duplicate_id: null }] as Row[],
  };
  const publishedReports = frozen(months.map(period => ({ mode: 'real', period,snapshot:report(period).snapshot,controls: { sealed: true } })));
  const reconciledReports = frozen(publishedReports.map(r => ({ ...r, controls: { ...r.controls, reconciled: true } })));
  const detailCalls: unknown[][] = [], publishedCalls: unknown[][] = [], reconciliationCalls: Row[][] = [];
  let inTransaction = false, readonly = false;
  const tx = {
    async $executeRawUnsafe(sql: string, ...args: unknown[]) {
      assert.equal(inTransaction, true); assert.equal(readonly, false);
      assert.equal(sql, 'SET TRANSACTION READ ONLY'); assert.deepEqual(args, []);
      calls.push('readonly'); readonly = true; return 0;
    },
    async $queryRawUnsafe(sql: string, ...args: unknown[]) {
      assert.equal(inTransaction, true); assert.equal(readonly, true);
      assert.match(sql, /^SELECT\b/i); assert.match(sql.trim(), /\bLIMIT \d+$/i);
      assert.doesNotMatch(sql, /;|SELECT\s+\*|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|COPY|CALL)\b/i);
      queryCalls.push({ sql, args: clone(args) });
      if (sql === expectedIdentitySql) { calls.push('identity'); assert.deepEqual(args, []); return state.identity; }
      if (/\bFROM facturas WHERE\b/.test(sql)) {
        calls.push('headers');
        assert.match(sql, /nif_cif=\$1 AND fecha>=\$2::date AND fecha<\$3::date/);
        assert.match(sql, /numero_documento = ANY\(\$4::text\[\]\) ORDER BY fecha,id LIMIT 20$/);
        assert.deepEqual(clone(args), ['P2507000D', '2026-01-01', '2027-01-01', ['CLL26/1740', 'CLL26/1934', 'CLL26/2122']]);
        if (state.queryError) throw state.queryError;
        return state.headers;
      }
      if (/\bFROM facturas_recibidas WHERE\b/.test(sql)) {
        if (sql.includes('ORDER BY id LIMIT 20')) {
          calls.push('candidates');
          assert.match(sql, /WHERE num_factura=\$1 AND fecha::date=\$2::date ORDER BY id LIMIT 20$/);
          for (const column of ['provider', 'state', 'quality', 'nature', 'copyOfId', 'identityConflict', 'externalDuplicate', 'lineasDetalle', 'datosOcrRaw', 'authenticatedWebUrl', 'pdfItemId', 'pdfDriveId']) assert.ok(sql.includes(column), column);
          assert.doesNotMatch(sql, /::jsonb?\b/i); assert.deepEqual(args, ['231328', '2026-10-26']);
          if (state.candidateError) throw state.candidateError;
          return state.candidates;
        }
        calls.push('invoices'); assert.match(sql, /id::text=\$1 AND num_factura=\$2 AND fecha::date=\$3::date LIMIT 2$/);
        assert.deepEqual(args, [invoiceId, '231001', '2026-10-08']); return state.invoices;
      }
      if (/\bFROM movimientos_bancarios WHERE\b/.test(sql)) {
        calls.push('charges'); assert.match(sql, /id::text=\$1 AND fecha_valor::date=\$2::date LIMIT 2$/);
        assert.deepEqual(args, [chargeId, '2026-10-27']); return state.charges;
      }
      assert.fail(`Unexpected SQL: ${sql}`);
    },
  };
  const mocks: Record<string, unknown> = {
    './types': { RentabilidadError, sourceHash: (value: unknown) => sourceHash(clone(value)) },
    './bloques-reader': { businessBlocksStageConfigured() { calls.push('stage'); return state.stage; } },
    './auth': { async requireRentabilidadAdmin() {
      calls.push('acl'); if (state.authError) throw state.authError; return state.authResult;
    } },
    './detail-cache-store': {
      async readDetailCache(...args: unknown[]) {
        calls.push('sealed'); detailCalls.push(args); if (state.sealedError) throw state.sealedError; return state.sealed;
      },
      async readPublishedDetailReports(...args: unknown[]) {
        calls.push('published'); publishedCalls.push(args);
        if (state.publishedError) throw state.publishedError;
        return publishedReports;
      },
    },
    './reconciliation-report': { async readReconciliationReports(reports: Row[]) {
      calls.push('reconcile'); reconciliationCalls.push(reports);
      assert.strictEqual(reports, publishedReports);
      if (state.reconciliationError) throw state.reconciliationError;
      return reconciledReports;
    } },
    '../prisma': { prisma: { async $transaction(fn: (client: typeof tx) => Promise<unknown>, options: Row) {
      calls.push('transaction');
      assert.deepEqual(clone(options), { isolationLevel: 'RepeatableRead', timeout: 15000, maxWait: 5000 });
      assert.equal(inTransaction, false); inTransaction = true; readonly = false;
      try { const result = await fn(tx); calls.push('commit'); return result; }
      catch (error) { calls.push('rollback'); throw error; }
      finally { inTransaction = false; }
    } } },
    './annual-services': {
      buildAnnualServices(input: DacastAnnualServiceSource) {
        calls.push('build'); assert.equal(inTransaction, false);
        if (state.buildError) throw state.buildError;
        const source = clone(input), dto = buildAnnualServices(source);
        built.push({ source, dto }); return dto;
      },
      readAnnualServiceReport(input: Row, dto: AnnualServicesDTO) {
        calls.push('attach');
        const result = readAnnualServiceReport(input, dto);
        attached.push({ report: input, dto, result }); return result;
      },
    },
    './annual-services-projection': { aliasDacast,
      attachDacastInvoiceEvidence(dto: AnnualServicesDTO, evidence: DacastInvoiceEvidence) {
        calls.push('evidence'); assert.equal(inTransaction, false); assert.strictEqual(dto, built.at(-1)!.dto);
        assert.deepEqual(clone(evidence), built.at(-1)!.source.dacastInvoiceEvidence);
        attachDacastInvoiceEvidence(dto, evidence); evidenceCalls.push({ dto, evidence });
      },
      projectAnnualServicesReport(input: Row, dto: AnnualServicesDTO, context: AnnualServicesProjectionSource) {
      calls.push('project'); assert.equal(inTransaction, false);
      assert.strictEqual(dto, built.at(-1)!.dto);
      assert.equal(context.environment, 'STAGING'); assert.equal(context.sourceHash, dto.controls.sourceHash);
      assert.strictEqual(context.monthlyReports, reconciledReports);
      assert.deepEqual(clone(context.monthlyReports!.map((r: Row) => r.period)), months);
      assert.deepEqual(clone(context.dacastInvoiceEvidence ?? null), built.at(-1)!.source.dacastInvoiceEvidence ?? null);
      assert.equal(dto.contracts[0].costState, 'REAL'); assert.deepEqual(dto.costConfirmation, confirmation);
      if (state.helperError) throw state.helperError;
      // This narrow pure double tests orchestration, not financial arithmetic.
      // The real projection's arithmetic is covered by annual-projection tests.
      const result = { ...input, summary: { income: 456 }, controls: { ...input.controls,
        ...(state.helperVersion === null ? {} : { annualServicesFinancial: { version: state.helperVersion } }) } };
      projected.push({ report: input, dto, context, result }); return result;
    } },
  };
  const module = { exports: {} as {
    readAnnualServicesReports<T extends Row>(reports: T[],expected?:{revision:string}): Promise<T[]>;
    readAnnualServicesRuntime<T extends Row>(report: T,expected?:{revision:string}): Promise<T>;
    readAnnualServiceSource(query: (sql: string, args?: unknown[]) => Promise<Row[]>, month: string, asOf: string): Promise<DacastAnnualServiceSource | null>;
  } };
  vm.runInNewContext(code, {
    module, exports: module.exports, Date: FixedDate,
    process: { env: Object.freeze({}) },
    require(name: string) {
      imports.push(name);
      assert(Object.hasOwn(mocks, name), `Unmocked import forbidden: ${name}`);
      return mocks[name];
    },
    fetch() { assert.fail('HTTP forbidden'); },
  }, { filename: 'annual-services-store.runtime-test.cjs', timeout: 1000 });
  return { api: module.exports, calls, imports, state, queryCalls, built, projected, attached, evidenceCalls,
    publishedReports, reconciledReports, detailCalls, publishedCalls, reconciliationCalls };
}
function noFinancialWork(h: ReturnType<typeof harness>) {
  assert.equal(h.built.length, 0); assert.equal(h.projected.length, 0); assert.equal(h.attached.length, 0);
  for (const event of ['build', 'project', 'attach']) assert(!h.calls.includes(event), event);
}
function errorCode(code: string, status: number) {
  return (error: unknown) => error instanceof RentabilidadError && error.code === code && error.status === status;
}

test('Production gate: preserves report identity without ACL, Prisma, cache or DB', async () => {
  const h = harness(); h.state.stage = false;
  const input = [report()]; assert.strictEqual(await h.api.readAnnualServicesReports(input), input);
  assert.deepEqual(h.calls, ['stage']); assert(!h.imports.includes('../prisma'));
  assert(!h.imports.includes('./auth')); assert(!h.imports.includes('./detail-cache-store'));
  assert.deepEqual(h.queryCalls, []); noFinancialWork(h);
});

test('contratado, reference, empty and other-year gates do not import DB dependencies', async () => {
  for (const input of [[], [report('2026-11', 'contratado')], [report('2026-11', 'reference')], [report('2027-11')],[report('2027-11'),report('2026-11','reference')],[report('2026-13')]]) {
    const h = harness(); assert.strictEqual(await h.api.readAnnualServicesReports(input), input);
    assert(!h.calls.includes('acl')); assert(!h.imports.includes('../prisma'));
    assert(!h.imports.includes('./detail-cache-store')); assert.deepEqual(h.queryCalls, []); noFinancialWork(h);
  }
});

for (const status of [401, 403]) test(`ACL denial ${status} aborts before source imports or reads`, async () => {
  const h = harness(); h.state.authResult = { error: { status } };
  await assert.rejects(() => h.api.readAnnualServicesRuntime(report()), errorCode('RENTABILIDAD_ACCESS_REQUIRED', status));
  assert.deepEqual(h.calls, ['stage', 'acl']); assert(!h.imports.includes('../prisma'));
  assert(!h.imports.includes('./detail-cache-store')); assert(!h.imports.includes('./reconciliation-report'));
  assert.deepEqual(h.queryCalls, []); noFinancialWork(h);
});

test('ACL exception is propagated unchanged before any source work', async () => {
  const h = harness(), failure = new Error('SYNTHETIC_ACL_FAILURE'); h.state.authError = failure;
  await assert.rejects(() => h.api.readAnnualServicesRuntime(report()), error => error === failure);
  assert.deepEqual(h.calls, ['stage', 'acl']); assert(!h.imports.includes('../prisma')); noFinancialWork(h);
});

for (const missing of [null, undefined]) test(`readDetailCache MISS ${String(missing)} fails closed before published/reconciliation/DB`, async () => {
  const h = harness(); h.state.sealed = missing;
  await assert.rejects(() => h.api.readAnnualServicesRuntime(report()), errorCode('ANNUAL_SERVICE_SEALED_BASE_MISSING', 503));
  assert.deepEqual(h.calls, ['stage', 'acl', 'sealed']);
  assert.deepEqual(clone(h.detailCalls), [['2026-11', 'real']]);
  assert.deepEqual(h.publishedCalls, []); assert.deepEqual(h.queryCalls, []); noFinancialWork(h);
});

for (const [key, expectedCalls] of [
  ['sealedError', ['stage', 'acl', 'sealed']],
  ['publishedError', ['stage', 'acl', 'sealed', 'published']],
  ['reconciliationError', ['stage', 'acl', 'sealed', 'published', 'reconcile']],
] as const) test(`${key}: sealed/publication/reconciliation errors propagate without partial projection`, async () => {
  const h = harness(), input = frozen([report()]), before = clone(input), failure = new Error(`SYNTHETIC_${key}`);
  h.state[key] = failure;
  await assert.rejects(() => h.api.readAnnualServicesReports(input), error => error === failure);
  assert.deepEqual(h.calls, [...expectedCalls]); assert.deepEqual(input, before);
  assert.deepEqual(h.queryCalls, []); noFinancialWork(h);
});

test('twelve own-month reports use exactly sealed revision and reconciliation precedes annual helper', async () => {
  const h = harness(), input = report(), before = clone(input);
  const result = await h.api.readAnnualServicesRuntime(input);
  assert.deepEqual(clone(h.detailCalls), [['2026-11', 'real']]);
  assert.deepEqual(clone(h.publishedCalls), [[months, '37']]);
  assert.strictEqual(h.reconciliationCalls[0], h.publishedReports);
  assert.strictEqual(h.projected[0].context.monthlyReports, h.reconciledReports);
  assert.notStrictEqual(h.projected[0].context.monthlyReports, h.publishedReports);
  assert.strictEqual(h.projected[0].report, input);
  assert.deepEqual(h.calls, ['stage', 'acl', 'sealed', 'published', 'reconcile', 'transaction', 'readonly',
    'identity', 'headers', 'invoices', 'charges', 'commit', 'build', 'project', 'attach']);
  assert(h.imports.indexOf('./auth') < h.imports.indexOf('../prisma'));
  assert(h.calls.indexOf('acl') < h.calls.indexOf('sealed'));
  assert(h.calls.indexOf('reconcile') < h.calls.indexOf('project'));
  assert.equal(result.summary.income, 456); assert.strictEqual(h.attached[0].report, h.projected[0].result);
  assert.strictEqual(result, h.attached[0].result); assert.deepEqual(input, before);
});

test('actual source reads use one RepeatableRead READ ONLY transaction and exact identity before native tables', async () => {
  const h = harness(); await h.api.readAnnualServicesRuntime(report());
  assert.equal(h.calls.filter(c => c === 'transaction').length, 1);
  assert.equal(h.calls.filter(c => c === 'readonly').length, 1);
  assert.equal(h.calls.filter(c => c === 'commit').length, 1);
  assert.equal(h.queryCalls.length, 4); assert.equal(h.queryCalls[0].sql, expectedIdentitySql);
  assert.deepEqual(h.queryCalls[0].args, []);
  assert(h.calls.indexOf('readonly') < h.calls.indexOf('identity'));
  for (const event of ['headers', 'invoices', 'charges']) assert(h.calls.indexOf('identity') < h.calls.indexOf(event));
});

const validIdentity = { db: 'io_staging_finanzas', usr: 'io_staging_finanzas', ro: 'on', isolation: 'repeatable read' };
for (const [label, rows] of [
  ['missing row', []], ['duplicate rows', [validIdentity, validIdentity]],
  ['wrong database', [{ ...validIdentity, db: 'other_database' }]],
  ['wrong user', [{ ...validIdentity, usr: 'other_role' }]],
  ['read-write', [{ ...validIdentity, ro: 'off' }]],
  ['wrong isolation', [{ ...validIdentity, isolation: 'read committed' }]],
  ['non-exact database case', [{ ...validIdentity, db: 'IO_STAGING_FINANZAS' }]],
] as [string, Row[]][]) test(`identity rejects ${label} before native source reads`, async () => {
  const h = harness(); h.state.identity = rows;
  await assert.rejects(() => h.api.readAnnualServicesRuntime(report()), errorCode('RENTABILIDAD_STAGING_REQUIRED', 404));
  assert.equal(h.queryCalls.length, 1); assert.equal(h.queryCalls[0].sql, expectedIdentitySql);
  assert(!h.calls.includes('headers')); assert(!h.calls.includes('commit')); assert(h.calls.includes('rollback'));
  noFinancialWork(h);
});

test('source and real builder retain the 09 Dec 23:22 REAL confirmation, exact evidence and current source hash', async () => {
  const h = harness(), result = await h.api.readAnnualServicesRuntime(report()), { source, dto } = h.built[0];
  assert.deepEqual(source.costConfirmation, confirmation);
  assert.equal(source.asOfDate, '2026-12-09'); assert.equal(source.selectedMonth, '2026-11');
  assert.equal(source.nativeCustomerId, 681); assert.equal(source.fichaReference, null);
  assert.deepEqual(source.nativeInvoice, { id: invoiceId, number: '231001', date: '2026-10-08', amount: 1980, status: 'PENDIENTE' });
  assert.deepEqual(source.bankCharge, { id: chargeId, operationDate: '2026-10-28', valueDate: '2026-10-27', amount: -1834.58,
    merchant: 'Dacast', cardLast4: '6440', reconciled: false });
  assert.deepEqual(source.declaredInvoice, { number: '231328', date: '2026-10-26', amount: 1980, currency: 'USD', periodStart: '2026-10-26', periodEnd: '2027-10-26' });
  assert.deepEqual(source.lines.map(l => [l.contractCode, l.month, l.amount, l.role, l.state]), [
    ['4922', '2026-10', 2000, 'LICENSE', 'DECLARADO'], ['4923', '2026-10', 100, 'SUPPORT', 'DECLARADO'],
    ['4923', '2026-11', 100, 'SUPPORT', 'DECLARADO'], ['4923', '2026-12', 100, 'SUPPORT', 'DECLARADO'],
  ]);
  for (const line of source.lines) { assert.equal(line.currency, 'EUR'); assert.equal(line.source, 'NATIVE_HEADER_DECLARATION_MAP'); }
  assert.deepEqual(source.headerCandidates, h.state.headers.map(r => ({ invoiceNumber: r.number, month: r.date.slice(0, 7), amount: Number(r.base) })));
  const expectedHash = sourceHash({ headers: h.state.headers, invoices: legacyInvoices(h.state.invoices), charges: h.state.charges,
    costConfirmation: confirmation, policy: 'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD' });
  assert.equal(expectedHash, 'b4b80b746491aba16e629a679723bad8a3883425053a249a32d1aa30c5e151be', 'independent legacy shape excludes state only');
  const oldHash = sourceHash({ headers: h.state.headers, invoices: h.state.invoices, charges: h.state.charges,
    costConfirmation: confirmation, policy: 'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD' });
  assert.equal(oldHash, '34cd496ef5b6fdd337350642e245c747b4afd2e7e4964361f3319bb35c7e50d4', 'historical ca6484f0 shape remains auditable');
  assert.notEqual(expectedHash, oldHash);
  assert.equal(source.sourceHash, expectedHash); assert.equal(dto.controls.sourceHash, expectedHash);
  assert.equal(h.projected[0].context.sourceHash, expectedHash);
  assert.equal(dto.contracts[0].costAmount, 1834.58); assert.equal(dto.contracts[0].costState, 'REAL');
  assert.equal(dto.charges[0].assignment, 'REAL'); assert.equal(dto.charges[0].commissionMentioned, 53.43);
  assert.equal(dto.charges[0].commissionAdded, false); assert.equal(dto.charges[0].invoiceId, null);
  assert.equal(dto.contracts[0].noMonthlySpread, true); assert.equal(dto.contracts[0].saleMonth, '2026-10');
  assert.strictEqual(result.controls.annualServices.contracts, dto.contracts);
});

test('current native evidence changes the hash passed to helper; no stale fixed hash is reused', async () => {
  const a = harness(), b = harness(); b.state.invoices[0].base = '1979';
  await a.api.readAnnualServicesRuntime(report()); await b.api.readAnnualServicesRuntime(report());
  assert.notEqual(a.built[0].source.sourceHash, b.built[0].source.sourceHash);
  assert.equal(b.built[0].source.nativeInvoice!.amount, 1979);
  assert.equal(b.projected[0].context.sourceHash, b.built[0].dto.controls.sourceHash);
});

test('non-rejected native state is documentary only; all legacy financial fields remain hash-sensitive', async () => {
  const original = harness(), stateOnly = harness(); stateOnly.state.invoices[0].state = 'CONTABILIZADA';
  await original.api.readAnnualServicesRuntime(report()); await stateOnly.api.readAnnualServicesRuntime(report());
  assert.equal(original.built[0].source.sourceHash, stateOnly.built[0].source.sourceHash);
  assert.equal(stateOnly.built[0].source.nativeInvoice!.status, 'PENDIENTE');
  assert.equal(stateOnly.calls.includes('candidates'), false); assert.equal(stateOnly.evidenceCalls.length, 0);
  for (const mutate of [
    (h: ReturnType<typeof harness>) => { h.state.headers[0].isp_gestion_id = 'SYNTHETIC-CHANGED'; },
    (h: ReturnType<typeof harness>) => { h.state.invoices[0].number = 'SYNTHETIC-CHANGED'; },
    (h: ReturnType<typeof harness>) => { h.state.charges[0].operation_date = '2026-10-29'; },
  ]) {
    const changed = harness(); mutate(changed); await changed.api.readAnnualServicesRuntime(report());
    assert.notEqual(original.built[0].source.sourceHash, changed.built[0].source.sourceHash);
  }
});

test('rejected original reads one complete native TEXT census; real binding and current evidence hash reach the helper', async () => {
  const h = harness(), input = report(), before = clone(input); h.state.invoices[0].state = 'RECHAZADA';
  const candidate = nativeDacastCandidate(); h.state.candidates = [candidate, { ...candidate, provider: 'Not Dacast Inc' }];
  const result = await h.api.readAnnualServicesRuntime(input), { source, dto } = h.built[0];
  const expectedEvidence: DacastInvoiceEvidence = { original: { id: invoiceId, number: '231001', date: '2026-10-08', state: 'RECHAZADA' }, candidates: [candidate] };
  assert.deepEqual(source.dacastInvoiceEvidence, expectedEvidence);
  const expectedHash = sourceHash({ headers: h.state.headers, invoices: legacyInvoices(h.state.invoices), charges: h.state.charges,
    costConfirmation: confirmation, policy: 'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD', dacastInvoiceEvidence: expectedEvidence });
  assert.equal(source.sourceHash, expectedHash); assert.equal(dto.controls.sourceHash, expectedHash);
  assert.deepEqual(clone(h.projected[0].context.dacastInvoiceEvidence), expectedEvidence);
  assert.equal(h.queryCalls.length, 5); assert.equal(h.evidenceCalls.length, 1);
  assert.deepEqual(h.calls, ['stage', 'acl', 'sealed', 'published', 'reconcile', 'transaction', 'readonly', 'identity',
    'headers', 'invoices', 'candidates', 'charges', 'commit', 'build', 'evidence', 'project', 'attach']);
  assert.deepEqual(clone(h.publishedCalls), [[months, '37']]);
  assert.strictEqual(h.projected[0].context.monthlyReports, h.reconciledReports);
  const controls = (dto.controls as Row).dacastInvoiceEvidence, binding = validatedDacastInvoiceBinding(expectedEvidence)!;
  assert(binding); assert.equal(controls.bindingStatus, 'VALID_NATIVE_HUMAN_PDF');
  assert.deepEqual(controls.binding, binding); assert.equal(binding.invoiceNetBasis, 'CONFIRMED_SERVICE_ONLY');
  assert.equal(binding.source, 'NATIVE_HUMAN_PANEL_METADATA_NOT_OCR');
  assert.equal(source.nativeInvoice!.status, 'REFERENCIA');
  const rejected = dto.invoices.find(i => i.id === invoiceId)!;
  assert.equal(rejected.status, 'REFERENCIA'); assert.equal((rejected as unknown as Row).imputable, false);
  const native = dto.invoices.find(i => i.id === candidate.id)!;
  assert.equal(native.source, 'NATIVE'); assert.equal(native.status, 'REAL'); assert.equal(native.amount, 1781.15);
  assert.equal(dto.invoices.find(i => i.source === 'USER_DECLARATION')!.currency, 'USD');
  assert.equal(dto.contracts[0].costAmount, 1834.58); assert.equal(dto.charges[0].invoiceId, null);
  assert.equal(dto.charges[0].reconciled, false); assert.equal(dto.charges[0].commissionAdded, false);
  assert.equal(dto.charges[0].commissionMentioned, 53.43); assert.deepEqual(input, before);
  assert.strictEqual(result.controls.annualServices.invoices, dto.invoices);
});

test('Dacast census is fail-closed for saturation, ambiguity, metadata SOURCE, human coverage and PDF identity', async () => {
  const cases: [string, (h: ReturnType<typeof harness>) => void][] = [
    ['saturated before alias filtering', h => { h.state.candidates.push(...Array.from({ length: 19 }, () => ({ ...nativeDacastCandidate(), provider: 'Other' }))); }],
    ['duplicate native candidates', h => { h.state.candidates.push(clone(h.state.candidates[0])); }],
    ['missing native candidate', h => { h.state.candidates = []; }],
    ['malformed TEXT metadata', h => { h.state.candidates[0].datosOcrRaw = '{malformed'; }],
    ['wrong metadata SOURCE', h => { const r = h.state.candidates[0], m = JSON.parse(r.datosOcrRaw); m.source = 'OCR'; r.datosOcrRaw = JSON.stringify(m); }],
    ['no human coverage', h => { const r = h.state.candidates[0], m = JSON.parse(r.datosOcrRaw); delete m.extraction; r.datosOcrRaw = JSON.stringify(m); }],
    ['discrepant human coverage', h => { const r = h.state.candidates[0], m = JSON.parse(r.datosOcrRaw); m.extraction.lines[0].netAmount = '1781.14'; r.datosOcrRaw = JSON.stringify(m); }],
    ['native detail mismatch', h => { const r = h.state.candidates[0], d = JSON.parse(r.lineasDetalle); d[0].importe = '1781.14'; r.lineasDetalle = JSON.stringify(d); }],
    ['native identity conflict', h => { h.state.candidates[0].identityConflict = true; }],
    ['missing PDF item', h => { h.state.candidates[0].pdfItemId = ''; }],
    ['non-exact provider alias', h => { h.state.candidates[0].provider = 'Dacast Other'; }],
    ['unauthenticated PDF URL', h => { h.state.candidates[0].authenticatedWebUrl = 'http://synthetic.sharepoint.com/synthetic.pdf'; }],
  ];
  for (const [label, mutate] of cases) {
    const h = harness(); h.state.invoices[0].state = 'RECHAZADA'; h.state.candidates = [nativeDacastCandidate()]; mutate(h);
    const result = await h.api.readAnnualServicesRuntime(report()), { source, dto } = h.built[0];
    const controls = (dto.controls as Row).dacastInvoiceEvidence;
    assert.equal(controls.bindingStatus, 'PENDING_NATIVE_COVERAGE', label); assert.equal(controls.binding, null, label);
    assert.equal(dto.invoices.filter(i => i.status === 'REAL').length, 0, label);
    assert.equal(dto.contracts[0].costAmount, 1834.58, label); assert.equal(dto.charges[0].invoiceId, null, label);
    assert.equal(dto.charges[0].commissionAdded, false, label);
    assert.equal(result.controls.annualServices.controls.financialProjectionApplied, true, label);
    assert.deepEqual(clone(h.projected[0].context.dacastInvoiceEvidence), source.dacastInvoiceEvidence, label);
    if (label.startsWith('saturated')) assert.deepEqual(source.dacastInvoiceEvidence!.candidates, []);
    assert.equal(h.queryCalls.length, 5, label); assert.deepEqual(clone(h.publishedCalls), [[months, '37']], label);
  }
});

test('native Dacast evidence changes current SOURCE hash; rejected state/candidate read errors do not disappear', async () => {
  const a = harness(), b = harness();
  for (const h of [a, b]) { h.state.invoices[0].state = 'RECHAZADA'; h.state.candidates = [nativeDacastCandidate()]; }
  b.state.candidates[0].pdfItemId = 'SYNTHETIC-CHANGED';
  await a.api.readAnnualServicesRuntime(report()); await b.api.readAnnualServicesRuntime(report());
  assert.notEqual(a.built[0].source.sourceHash, b.built[0].source.sourceHash);
  assert.equal(b.projected[0].context.sourceHash, b.built[0].source.sourceHash);
  const h = harness(), failure = Error('SYNTHETIC_DACAST_CENSUS_FAILURE');
  h.state.invoices[0].state = 'RECHAZADA'; h.state.candidateError = failure;
  await assert.rejects(h.api.readAnnualServicesRuntime(report()), error => error === failure);
  assert.deepEqual(h.calls, ['stage', 'acl', 'sealed', 'published', 'reconcile', 'transaction', 'readonly', 'identity', 'headers', 'invoices', 'candidates', 'rollback']);
  assert.equal(h.calls.includes('charges'), false); noFinancialWork(h);
});

for (const [label, mutate] of [
  ['missing anchor', (h: ReturnType<typeof harness>) => { h.state.headers = []; }],
  ['duplicate anchor', (h: ReturnType<typeof harness>) => { h.state.headers.push({ ...h.state.headers[0] }); }],
  ['wrong anchor customer', (h: ReturnType<typeof harness>) => { h.state.headers[0].id_cliente = 682; }],
] as const) test(`source null (${label}) returns original whole batch without partial annual attachment`, async () => {
  const h = harness(); mutate(h);
  const input = frozen([report(), report('2026-12'), report('2026-11', 'contratado')]), before = clone(input);
  assert.strictEqual(await h.api.readAnnualServicesReports(input), input);
  assert.deepEqual(input, before); assert(h.calls.includes('reconcile')); assert(h.calls.includes('commit'));
  assert.deepEqual(h.calls.filter(c => ['identity', 'headers', 'invoices', 'charges'].includes(c)), ['identity', 'headers']);
  noFinancialWork(h);
});

test('batch chooses the real 2026 month, preserves excluded identities and derives each month Templus separately', async () => {
  const h = harness(), november = report(), december = clone(report('2026-12'));
  december.clients[0].contracts[0].contractCode = 4922;
  december.clients[0].contracts[0].costSources = [{ component: 'TEMPLUS', amount: 2 }, { component: 'TEMPLUS', amount: 3 }, { amount: 800 }];
  december.clients[0].contracts[1].costSources = [{ component: 'TEMPLUS', amount: '4' }];
  const contracted = report('2026-02', 'contratado'), other = report('2027-11'), reference = report('2026-12', 'reference');
  const input = frozen([contracted, other, reference, november, december]), before = clone(input);
  const out = await h.api.readAnnualServicesReports(input);
  assert.deepEqual(clone(h.detailCalls), [['2026-11', 'real']]);
  assert.strictEqual(out[0], contracted); assert.strictEqual(out[1], other); assert.strictEqual(out[2], reference);
  assert.equal(h.calls.filter(c => c === 'transaction').length, 1); assert.equal(h.built.length, 2);
  assert.deepEqual(h.built.map(b => b.source.selectedMonth), ['2026-11', '2026-12']);
  assert.deepEqual(h.built.map(b => b.source.templus), [{ '4922': 7.28, '4923': 0 }, { '4922': 5, '4923': null }]);
  assert.equal(out[3].controls.annualServices.selectedMonth, '2026-11'); assert.equal(out[4].controls.annualServices.selectedMonth, '2026-12');
  assert.equal(h.built[0].source.sourceHash, h.built[1].source.sourceHash); assert.deepEqual(input, before);
});

test('missing contracts and non-finite Templus remain unknown, never fabricated zero', async () => {
  for (const clients of [undefined, [{ contracts: undefined }], [{ contracts: [{ contractCode: '4922', costSources: [{ component: 'TEMPLUS', amount: Infinity }] }] }]]) {
    const h = harness(), input = frozen({...report(),clients});
    await h.api.readAnnualServicesRuntime(input);
    assert.deepEqual(h.built[0].source.templus, { '4922': null, '4923': null });
  }
});

test('revision race or absent seal aborts before the twelve-month read and projection',async()=>{
  for(const revision of [undefined,'36','38','not-a-revision']){
    const h=harness(),input=clone(report());input.controls.reconciliationReadSeal.revision=revision;
    await assert.rejects(()=>h.api.readAnnualServicesRuntime(input),errorCode('ANNUAL_SERVICE_REVISION_MISMATCH',409));
    assert.deepEqual(h.calls,['stage','acl','sealed']);noFinancialWork(h);
  }
  const h=harness();h.state.sealed!.revision='38';
  await assert.rejects(()=>h.api.readAnnualServicesRuntime(report()),errorCode('ANNUAL_SERVICE_REVISION_MISMATCH',409));
  assert(!h.calls.includes('published'));noFinancialWork(h);
});

test('mixed-revision batches and explicit revision conflicting with a seal fail closed',async()=>{
  const h=harness(),different=clone(report('2026-12'));different.controls.reconciliationReadSeal.revision='36';
  await assert.rejects(()=>h.api.readAnnualServicesReports([report(),different]),errorCode('ANNUAL_SERVICE_REVISION_MISMATCH',409));
  assert(!h.calls.includes('published'));noFinancialWork(h);
  const other=harness();await assert.rejects(()=>other.api.readAnnualServicesRuntime(different,{revision:'37'}),errorCode('ANNUAL_SERVICE_REVISION_MISMATCH',409));
});

test('same revision with a stale or missing snapshot aborts before reconciliation and native evidence',async()=>{
  for(const mutate of [(r:Row)=>{r.snapshot.version=19;},(r:Row)=>{r.snapshot.sourceHash='b'.repeat(64);},(r:Row)=>{delete r.snapshot;}]){
    const h=harness(),input=clone(report());mutate(input);
    await assert.rejects(()=>h.api.readAnnualServicesRuntime(input),errorCode('ANNUAL_SERVICE_SNAPSHOT_MISMATCH',409));
    assert(h.calls.includes('published'));assert(!h.calls.includes('reconcile'));assert(!h.calls.includes('transaction'));noFinancialWork(h);
  }
});

test('trusted cache callers can pass the exact revision explicitly without a reconciliation stamp',async()=>{
  const h=harness(),input=clone(report());delete input.controls.reconciliationReadSeal;
  const out=await h.api.readAnnualServicesRuntime(input,{revision:'37'});
  assert.equal(out.controls.annualServices.controls.financialProjectionApplied,true);assert.equal(h.projected.length,1);
});

for (const version of [financialVersion, 'UNEXPECTED_VERSION', null]) test(`financialProjectionApplied reflects exact helper marker ${String(version)}`, async () => {
  const h = harness(); h.state.helperVersion = version;
  const out = await h.api.readAnnualServicesRuntime(report()), dto = out.controls.annualServices;
  assert.equal(dto.controls.financialProjectionApplied, version === financialVersion);
  assert.equal(dto.controls.untouched, undefined); assert.equal(out.controls.untouched, true);
  assert.strictEqual(h.attached[0].dto, h.built[0].dto);
  if (version === financialVersion) {
    assert.equal(dto.notes[0], 'Proyección financiera staging aplicada: licencia y coste en octubre, sin mensualizar. Esta tarjeta anual no se suma de nuevo a los bloques.');
    assert.equal(out.controls.annualServicesFinancial.version, version);
  } else {
    assert.equal(dto.notes[0], 'Licencia y coste al mes de venta: octubre, sin mensualizar. Este bloque es una referencia no aditiva, separada de la proyección financiera.');
  }
});

for (const key of ['buildError', 'helperError'] as const) test(`${key} propagates unchanged without returning or attaching partial output`, async () => {
  const h = harness(), failure = new Error(`SYNTHETIC_${key}`), input = frozen([report(), report('2026-12')]), before = clone(input);
  h.state[key] = failure;
  await assert.rejects(() => h.api.readAnnualServicesReports(input), error => error === failure);
  assert(h.calls.includes('commit')); assert(h.calls.includes('build'));
  assert.equal(h.calls.includes('project'), key === 'helperError'); assert(!h.calls.includes('attach'));
  assert.equal(h.attached.length, 0); assert.deepEqual(input, before);
});

test('native query failure propagates, rolls back transaction and never builds a partial DTO', async () => {
  const h = harness(), failure = new Error('SYNTHETIC_NATIVE_READ_FAILURE'); h.state.queryError = failure;
  await assert.rejects(() => h.api.readAnnualServicesRuntime(report()), error => error === failure);
  assert(h.calls.includes('rollback')); assert(!h.calls.includes('commit')); assert(!h.calls.includes('invoices')); noFinancialWork(h);
});

test('real builder rejects discrepant bank debit rather than silently applying confirmed cost', async () => {
  const h = harness(), input = report(), before = clone(input); h.state.charges[0].amount = '-1781.15';
  await assert.rejects(() => h.api.readAnnualServicesRuntime(input), /ANNUAL_SERVICE_COST_CONFIRMATION_MISMATCH/);
  assert(h.calls.includes('build')); assert(!h.calls.includes('project')); assert(!h.calls.includes('attach'));
  assert.deepEqual(input, before);
});

test('missing native bank/invoice evidence preserves explicit REAL declaration without inventing links', async () => {
  const h = harness(); h.state.invoices = []; h.state.charges = [];
  const out = await h.api.readAnnualServicesRuntime(report()), dto = out.controls.annualServices;
  assert.equal(h.built[0].source.nativeInvoice, null); assert.equal(h.built[0].source.bankCharge, null);
  assert.deepEqual(dto.charges, []); assert.equal(dto.invoices.length, 1); assert.equal(dto.invoices[0].source, 'USER_DECLARATION');
  assert.equal(dto.contracts[0].costState, 'REAL'); assert.equal(dto.contracts[0].costAmount, 1834.58);
  assert.deepEqual(dto.costConfirmation, confirmation);
});

test('source API invalid periods does no query at all', async () => {
  const h = harness();
  for (const month of ['2025-11', '2027-01', '2026-00', '2026-13', '2026-1', '2026-11junk']) {
    const result = await h.api.readAnnualServiceSource(async () => assert.fail('Invalid month must not query'), month, '2026-12-09');
    assert.equal(result, null);
  }
  assert.deepEqual(h.calls, []); assert.deepEqual(h.queryCalls, []);
});

test('runtime source stays read-only: explicit SELECT columns/LIMIT and no network, writes, users or background work', async () => {
  const h = harness(); await h.api.readAnnualServicesRuntime(report());
  assert.equal(h.queryCalls.length, 4);
  for (const { sql } of h.queryCalls) {
    assert.match(sql, /^SELECT\b/); assert.match(sql, /\bLIMIT\s+\d+$/);
    assert.doesNotMatch(sql, /SELECT\s+\*|;|\b(?:INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|COPY|CALL)\b/i);
  }
  assert.doesNotMatch(sourceText, /\b(?:fetch|axios|setTimeout|setInterval|getServerSession|new\s+PrismaClient|refreshFastSummaryYear|publishFastSummaryYear|rebuildRentabilidadReport)\s*\(/);
  assert.doesNotMatch(sourceText, /process\.env\.[A-Z_]+\s*=|\b(?:INSERT\s+INTO|DELETE\s+FROM|TRUNCATE\s+TABLE|CREATE\s+TABLE|ALTER\s+TABLE)\b/i);
  assert(!h.imports.some(name => /(?:https?|net|child_process|fs|session|user)/i.test(name)));
});

test('SSR fallback and detail API apply annual correction after reconciliation and red presentation',()=>{
  for(const file of ['app/admin/rentabilidad/page.tsx','app/api/admin/rentabilidad/_shared.ts']){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    assert.match(text,/readAnnualServicesRuntime\(await readRedCostPresentation\(await readReconciliationReport\(/);
  }
});
