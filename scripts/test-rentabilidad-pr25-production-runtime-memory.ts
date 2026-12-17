import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { buildBusinessBlocks, BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
import * as Fast from '../lib/rentabilidad/fast-summary';
import * as Runtime from '../lib/rentabilidad/runtime-presentation';
import * as Detail from '../lib/rentabilidad/detail-cache';
import * as Types from '../lib/rentabilidad/types';
import * as Context from '../lib/rentabilidad/pr25-panel-context';
import { projectReconciliationReport } from '../lib/rentabilidad/reconciliation-report';
import { projectBilledIncomeReport } from '../lib/rentabilidad/billed-income-projection';
import { projectProductionAnnualServicesReports } from '../lib/rentabilidad/annual-services-store';
import { PR25_COMPANY_GROUPS } from '../lib/rentabilidad/company-groups-pr25';
import { canonicalRedComponentesConfig, defaultRedComponentesConfig } from '../lib/rentabilidad/red-componentes';

/** SYNTH only. VM refuses real Prisma, sockets, auth/session/ISP and unknown imports.
 * Run: node_modules/.bin/tsx --test scripts/test-rentabilidad-pr25-production-runtime*.ts */
const root = path.resolve(__dirname, '..'), native = createRequire(path.join(root, 'package.json'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const hash = Types.sourceHash;
const periods = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const at = '2026-12-14T09:00:00.000Z';
const principal = { actorId: 3 as const, principalId: 3 as const, isImpersonating: false as const, globalReadOnly: false };
const publication = { id: '00000000-0000-4000-8000-000000000099', version: 9, hash: '9'.repeat(64) };
function snapshot(period: string) { return { id: `00000000-0000-4000-8000-${String(periods.indexOf(period) + 1).padStart(12, '0')}`, version: 2, sourceHash: 'a'.repeat(64) }; }
function fixture(period: string) {
  const blocks = buildBusinessBlocks({ report: { period, mode: 'real', monthly: periods.map(month => ({ month, products: [] })) },
    incomeBasis: 'INVOICE_LEDGER_PROVISIONAL', sales: [], purchases: [], links: [], contractsByMonth: {}, draxtonIds: [],
    source: { environment: 'PRODUCTION', database: 'railway', readOnly: true, bookCount: 0, bookDateMax: null, relationshipCount: 0 } });
  return { period, mode: 'real', generatedAt: at, snapshot: snapshot(period), businessBlocks: blocks,
    products: [{ product: 'Google Workspace', income: 0, rawIncome: 0, cost: 0, rawCost: 0, knownCost: 0, estimatedCost: 20, rawEstimatedCost: 20, margin: null, pending: true, sources: [] }],
    clients: [], monthly: periods.map(month => ({ month, products: [{ product: 'Google Workspace', income: 0, cost: 0, knownCost: 0, estimatedCost: 20, margin: null, sources: [] }], consolidated: { income: 0, cost: 0, knownCost: 0, estimatedCost: 20, margin: null } })),
    controls: {}, summary: { month: { income: 0, cost: 0, margin: null } }, consolidated: { month: { income: 0, cost: 0, margin: null }, byMonth: {} } } as Record<string, any>;
}
// Byte-exact producer at bb5376ef; text fixture is evaluated only in the isolated VM.
const baselineFile = path.join(root, 'scripts/fixtures/runtime-presentation-production.bb5376ef.ts.txt');
/** Independent INPUT commitment at an explicit empty-policy unit boundary. Real
 * carrier classification/sources belong to the selective suite, not this fixture. */
function unitCarrierInputs() {
  return { schema: 'PR25_UNIT_CARRIER_POLICY_INPUTS_V1', version: 'SYNTH_NEUTRAL_V1', month: '2026-11',
    rules: [], declarations: [], plans: [], execution: { classifier: 'IDENTITY_EMPTY_POLICY', documentary: 'IDENTITY_NO_CARRIER_SOURCES', revision: 1 } };
}
function assertNeutralCarrierReport(report: any) {
  assert(periods.includes(report.period));
  for (const row of [...(report.products ?? []), ...(report.contracts ?? []), ...(report.clients ?? []).flatMap((c: any) => c.contracts ?? [])])
    assert(['Google Workspace', 'Cloud 101'].includes(row.product), 'Carrier financial inputs are outside this unit boundary');
}
/** In-memory shadow ONLY: keep the immutable release bytes and all its memory,
 * validation, SQL, publication and seal paths. Attach the same carrier boundary
 * as the candidate; never copy candidate prepare/validate/publish implementations. */
function referenceWithCarrierBoundary(source: string) {
  const replaceOnce = (before: string, after: string) => {
    assert.equal(source.split(before).length, 2, `Reference anchor must be unique: ${before}`);
    source = source.replace(before, after);
  };
  source = `import { PRODUCTION_CARRIER_RULES, productionCarrierPolicyDigest } from './production-carrier-policy';\nimport { projectClassifier } from './classification-projection';\nimport { projectProductionCarrierDocumentaryReports } from './production-carrier-documentary';\nimport { readProductionRedComponentesVersions } from './red-componentes-production';\nimport { productionRedConfig } from './red-componentes-production-projection';\n` + source;
  replaceOnce('groups: PR25_COMPANY_GROUPS })', 'groups: PR25_COMPANY_GROUPS, carrierPolicyDigest: productionCarrierPolicyDigest() })');
  replaceOnce('return { context, responses, annual };', 'const redVersions = await readProductionRedComponentesVersions(q);\n    return { context, responses, annual, redVersions };');
  replaceOnce('const reconciled = reports.map(base => {', `const classifiedReports = reports.map(base => {
    if (base.period !== '2026-11') return base;
    const ownMonthly = { ...base, monthly: (base.monthly ?? []).map((month: any) => month.month === base.period ? { ...month, products: base.products } : month) };
    return projectClassifier(ownMonthly, PRODUCTION_CARRIER_RULES, productionRedConfig(inputs.redVersions, base.period), { enabled: true, environment: 'PRODUCTION', basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION' });
  });
  const reconciled = classifiedReports.map(base => {`);
  replaceOnce('const own = reports.find(r => r.period === m.month);', 'const own = classifiedReports.find(r => r.period === m.month);');
  replaceOnce('projectProductionAnnualServicesReports(reconciled, inputs.annual)', 'projectProductionAnnualServicesReports(projectProductionCarrierDocumentaryReports(reconciled), inputs.annual)');
  return source;
}
function harness(producerFile = path.join(root, 'lib/rentabilidad/runtime-presentation-production.ts')) {
  const env: Record<string, string> = { VERCEL_ENV: 'production', RENTABILIDAD_ENABLED: '1', RENTABILIDAD_PRODUCTION_READ_ONLY: '1',
    DATABASE_URL: 'postgresql://postgres@127.0.0.1:9/railway', AREA4_OWNER_USER_ID: '3', FINANCE_EXTERNAL_ACTIONS_DISABLED: '1' };
  const calls: string[] = [], statements: Array<{ sql: string; args: any[] }> = [], saved = new Map<string, any>();
  const bases = periods.map(p => copy(fixture(p)));
  const state = { installed: true, nativeInstalled: true, triggers: 6, revision: '18', publication: copy(publication),
    context: [] as any[], events: { count: '0', hash: '0'.repeat(32) }, red: { count: '2', hash: '2'.repeat(32) },
    annualInvoice: { count: '0', hash: '3'.repeat(32) }, annualBank: { count: '0', hash: '4'.repeat(32) },
    heads: bases.map(r => ({ period: r.period, id: r.snapshot.id, version: r.snapshot.version, hash: r.snapshot.sourceHash, detailHash: hash(r), summaryHash: 'e'.repeat(64) })),
    actor: [{ id: 3 }], identityPatch: {} as any, waitChange: null as null | (() => void), conflict: false, responses: null as any,
    annual: null as any, trace: [] as string[], rawReports: [] as any[], serializations: [] as string[], failAnnual: false, txOptions: [] as any[], package: null as any, prepareChange: null as null | (() => void), responseCount: 0, carrierPolicyInputs: unitCarrierInputs() };
  const reports = () => bases.map(r => ({ ...copy(r), controls: { redComponentesProductionProjection: {
    baseReportHash: state.heads.find(h => h.period === r.period)!.detailHash,
    financialHead: { revision: state.revision, ...state.publication }, derivedSourceHash: 'd'.repeat(64),
  } } }));
  let inTx = false, readOnly = false, isolation = '';
  const tx = {
    async $queryRawUnsafe(sql: string, ...args: any[]) {
      assert(inTx); assert(/^SELECT\b/.test(sql)); assert(/\bLIMIT\s+\d+/i.test(sql)); assert(!/;|SELECT\s+\*/i.test(sql));
      statements.push({ sql, args: copy(args) });
      if (sql.includes('pg_advisory_xact_lock')) { assert(!readOnly); calls.push(`fence:${args[0]}`); if (state.waitChange) { const c = state.waitChange; state.waitChange = null; c(); } return [{ locked: '' }]; }
      if (sql.includes('set_config(')) { assert(!readOnly); calls.push('receipt'); return [{}]; }
      if (sql.includes('current_database()')) { calls.push('identity'); return [{ db: 'railway', usr: 'postgres', ro: readOnly ? 'on' : 'off', isolation, replication: 'origin', ...state.identityPatch }]; }
      if (sql.includes('usuarios_admin')) { calls.push('actor'); return copy(state.actor); }
      if (sql.includes('FROM pg_trigger')) { calls.push('triggers'); return [{ count: state.triggers }]; }
      if (sql.includes('to_regclass(')) { calls.push('installed'); return [{ installed: state.installed }]; }
      if (sql.includes('FROM rentabilidad_production_fast_revisions')) { calls.push('publication'); assert.deepEqual(copy(args), [Fast.PRODUCTION_GET_GRAPH]); return [{ revision: state.revision, ...copy(state.publication) }]; }
      if (sql.includes('unnest($1::text[])')) { calls.push('native-pins'); assert.deepEqual(copy(args.slice(0,5)), [periods, state.revision, state.publication.id, state.publication.version, state.publication.hash]); return copy(state.heads); }
      if (sql.includes('FROM public.rentabilidad_pr25_panel_context')) { calls.push('context'); return copy(state.context); }
      if (sql.includes('FROM public.rentabilidad_reconciliation_events')) { calls.push('events'); return [copy(state.events)]; }
      if (sql.includes('FROM public.rentabilidad_red_componentes_versiones')) return [copy(state.red)];
      if (sql.includes('FROM public.facturas_recibidas')) return [copy(state.annualInvoice)];
      if (sql.includes('FROM public.movimientos_bancarios')) return [copy(state.annualBank)];
      if (sql.includes('FROM public.rentabilidad_runtime_presentations')) {
        calls.push('runtime-json');
        if (sql.includes('SELECT summary,summary_hash')) {
          const r = saved.get(`${args[2]}:${args[4]}`); return r ? [{ summary: r.summary, summaryHash: r.summaryHash, reportHash: state.conflict ? 'f'.repeat(64) : r.reportHash }] : [];
        }
        const row = saved.get(`${args[2]}:${args[4]}`); if (!row) return [];
        const kind = sql.startsWith('SELECT summary') ? 'summary' : 'report';
        return [{ payload: JSON.stringify(row[kind]), hash: row[`${kind}Hash`] }];
      }
      assert.fail(`Unreviewed query: ${sql}`);
    },
    async $executeRawUnsafe(sql: string, ...args: any[]) {
      assert(inTx); statements.push({ sql, args: copy(args) });
      if (sql === 'SET TRANSACTION READ ONLY') { readOnly = true; calls.push('ro'); return 0; }
      assert(!readOnly); assert.match(sql, /^INSERT INTO public\.rentabilidad_runtime_presentations/); assert.match(sql, /ON CONFLICT DO NOTHING/);
      assert.equal(calls.filter(c => c.startsWith('fence:')).length, 5); assert(calls.includes('receipt')); calls.push('insert');
      const key = `${args[2]}:${args[4]}`;
      if (!saved.has(key)) saved.set(key, { summary: JSON.parse(args[8]), summaryHash: args[9], report: JSON.parse(args[10]), reportHash: args[11] });
      assert.deepEqual(copy(args.slice(12)), [state.publication.id, state.publication.version, state.publication.hash]); return 1;
    },
  };
  const db = { async $transaction(fn: any, options: any) {
    assert(!inTx, 'No nested transaction'); inTx = true; readOnly = false; isolation = options.isolationLevel === 'ReadCommitted' ? 'read committed' : 'repeatable read';
    state.txOptions.push(copy(options)); calls.push('transaction');
    const before = copy([...saved]);
    try { return await fn(tx); } catch (e) { saved.clear(); for (const [k,v] of before) saved.set(k,v); throw e; } finally { inTx = false; }
  } };
  const mocks = new Map<string, any>([
    ['./production-carrier-policy', { PRODUCTION_CARRIER_RULES: state.carrierPolicyInputs.rules, productionCarrierPolicyDigest: () => hash(copy(state.carrierPolicyInputs)) }],
    ['./classification-projection', { projectClassifier(report: any, rules: any, config: any, options: any) {
      assertNeutralCarrierReport(report); assert.equal(rules, state.carrierPolicyInputs.rules); assert.equal(rules.length, 0);
      assert.deepEqual(copy(options), { enabled: true, environment: 'PRODUCTION', basis: 'NATIVE_MONTHLY_BEFORE_RECONCILIATION' });
      assert.deepEqual(copy(config), canonicalRedComponentesConfig(defaultRedComponentesConfig())); return report;
    } }],
    ['./production-carrier-documentary', { projectProductionCarrierDocumentaryReports(reports: any[]) {
      assert.deepEqual(reports.map(r => r.period), periods); reports.forEach(assertNeutralCarrierReport); state.trace.push('carrier-boundary:12'); return reports;
    } }],
    ['./red-componentes-production', { async readProductionRedComponentesVersions(_query: any) { assert(inTx && readOnly); return []; } }],
    ['./red-componentes-production-projection', { productionRedConfig(versions: any[], month: string) {
      assert.deepEqual(copy(versions), []); assert(periods.includes(month)); return canonicalRedComponentesConfig(defaultRedComponentesConfig());
    } }],
    ['../prisma', { prisma: db }], ['zod', native('zod')], ['./types', { ...Types, sourceHash: (v: unknown) => hash(copy(v)) }], ['./bloques', { BUSINESS_BLOCKS_ENGINE }],
    ['./bloques-reader', { assertBusinessBlocksSelect: (sql: string) => { assert(/^SELECT\b/.test(sql)); assert(/\bLIMIT\s+\d+/i.test(sql)); } }],
    ['./detail-cache', Detail], ['./fast-summary', { ...Fast, prepareProductionPr25FastSummary: (...args: any[]) => (Fast.prepareProductionPr25FastSummary as any)(...copy(args)), validateFastSummary: (v: any) => Fast.validateFastSummary(copy(v)) }], ['./runtime-presentation', { ...Runtime, sealProductionRuntimePresentation: (...args: any[]) => { state.trace.push(`seal:${args[0].period}`); return (Runtime.sealProductionRuntimePresentation as any)(...copy(args)); }, validateProductionRuntimePresentation: (v:any) => Runtime.validateProductionRuntimePresentation(copy(v)) }],
    ['./detail-cache-store', { async detailCacheInstalled() { return state.nativeInstalled; }, async readPublishedDetailReports(ps: string[], revision: string) {
      assert(!inTx); calls.push('native-batch'); assert.deepEqual(copy(ps),periods); assert.equal(revision,state.revision);
      const rows = reports(); state.rawReports = rows; if (state.prepareChange) state.prepareChange(); return rows;
    } }],
    ['./fast-summary-production', { FAST_PRODUCTION_HEAD_SQL: 'SELECT r.revision::text AS revision,p.id,p.version,p.manifest_hash AS hash FROM rentabilidad_production_fast_revisions r LIMIT 1',
      fastSummaryProductionConfigured: (e: any = env) => e.VERCEL_ENV === 'production' && e.RENTABILIDAD_ENABLED === '1', async productionFastSummaryInstalled() { return state.nativeInstalled; } }],
    ['./company-groups-pr25', { PR25_COMPANY_GROUPS }],
    ['./pr25-panel-context', { async readProductionPr25PanelContext() { return state.context.length ? Context.validateProductionPr25PanelContext(state.context[0].payload) : null; } }],
    ['./reconciliation-store', { async readProductionReconciliationResponsesFromTransaction(_q: any, year: string, actorId: number, rs: any[]) {
      assert(inTx && readOnly); assert.equal(year,'2026'); assert.equal(actorId,3); assert.equal(rs.length,12); calls.push('providers');
      state.responseCount += 4;
      return state.responses ?? ['ZOOM','CLOUD_101','ACENS','GOOGLE_WORKSPACE'].map(provider => ({ provider, lines: [], contracts: [], history: [], rules: [], alerts: [], notes: [] }));
    } }],
    ['./reconciliation-report', { projectReconciliationReport: (...args:any[]) => { state.trace.push(`reconcile:${args[0].period}`); return (projectReconciliationReport as any)(...args); } }], ['./billed-income-projection', { projectBilledIncomeReport: (...args:any[]) => (projectBilledIncomeReport as any)(...args) }],
    ['./annual-services-store', { async readProductionAnnualServicesEvidence() { if (state.failAnnual) throw Error('SYNTH_ANNUAL_CHANGED'); return state.annual; }, projectProductionAnnualServicesReports: (reports: any[], evidence: any) => { state.trace.push(`annual:${reports.map(r => r.period).join(',')}`); return projectProductionAnnualServicesReports(reports, evidence); } }],
  ]);
  const file = producerFile, module = { exports: {} as any };
  const originalSource = fs.readFileSync(file,'utf8');
  const sourceText = file === baselineFile ? referenceWithCarrierBoundary(originalSource) : originalSource;
  const code = ts.transpileModule(sourceText, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  class FixedDate extends Date { constructor(...args: any[]) { super(args.length ? args[0] : at); } static now() { return new Date(at).getTime(); } }
  const trackedJSON = { parse: JSON.parse, stringify(v: any, ...args: any[]) {
    state.serializations.push(v?.rows ? `package:${v.rows.length}` : v?.schema === 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1' ? 'row' : 'metadata');
    return (JSON.stringify as any)(v, ...args);
  } };
  vm.runInNewContext(code, { module, exports: module.exports, Buffer, URL, Date: FixedDate, JSON: trackedJSON, structuredClone, process: { env }, require(name: string) {
    assert(mocks.has(name), `Forbidden import: ${name}`); return mocks.get(name);
  } }, { filename: file, timeout: 10_000 });
  const store = module.exports;
  async function source() { inTx = true; readOnly = true; isolation = 'repeatable read'; try { return await store.readProductionRuntimeSource((sql: string,args: any[] = []) => tx.$queryRawUnsafe(sql,...args)); } finally { inTx = false; } }
  async function prepare() { state.package = await store.prepareProductionRuntimePresentations(principal); return state.package; }
  async function publish(p = state.package) { calls.length = 0; return store.publishProductionRuntimePresentations(p,principal); }
  return { store, state, env, calls, statements, saved, source, prepare, publish };
}

test('Production source separates global publication from twelve effective snapshots and native hashes', async () => {
  const h = harness(), s = await h.source(); assert.equal(s.revision,'18'); assert.equal(s.heads.length,12);
  assert.equal(s.publication.id,publication.id); assert.notEqual(s.heads[10].id,s.publication.id);
  assert(h.statements.every(s => !/\b(?:INSERT|UPDATE|DELETE|CREATE|DROP|TRUNCATE)\b|SELECT\s+\*/i.test(s.sql)));
  assert(h.statements.every(s => !/nominas|sesiones|ISP/i.test(s.sql)));
});
const changes: Array<[string,(h: ReturnType<typeof harness>) => void]> = [
  ['revision',h=>{h.state.revision='19';}], ['publication',h=>{h.state.publication.hash='b'.repeat(64);}],
  ['other-month DETAIL',h=>{h.state.heads[0].detailHash='b'.repeat(64);}], ['other-month SUMMARY',h=>{h.state.heads[0].summaryHash='b'.repeat(64);}],
  ['effective snapshot',h=>{h.state.heads[0].hash='b'.repeat(64);}], ['context',h=>{h.state.context=[{version:1,hash:'b'.repeat(64)}];}],
  ['alert/event',h=>{h.state.events={count:'1',hash:'b'.repeat(32)};}], ['Red',h=>{h.state.red.hash='b'.repeat(32);}],
  ['annual invoice',h=>{h.state.annualInvoice.hash='b'.repeat(32);}], ['annual bank',h=>{h.state.annualBank.hash='b'.repeat(32);}],
  ['carrier execution input',h=>{h.state.carrierPolicyInputs.execution.revision++;}],
];
for (const [name,change] of changes) test(`source change ${name} invalidates all twelve rows and rejects CAS before INSERT`, async () => {
  const h=harness(), s=await h.source(); await h.prepare(); change(h); assert.notEqual((await h.source()).sourceHash,s.sourceHash);
  await assert.rejects(()=>h.publish(), (e:any)=>e.code==='RUNTIME_PRESENTATION_SOURCE_CHANGED'); assert.equal(h.saved.size,0); assert(!h.calls.includes('insert'));
});
test('preparation uses native batch, four providers with empty ledger and pending Google native structure; no locks/writes', async () => {
  const h=harness(), p=await h.prepare(); assert.equal(p.rows.length,12); assert.equal(h.state.responseCount,4);
  assert(h.calls.includes('native-batch')); assert(!h.calls.some(c=>c.startsWith('fence:')||c==='insert'));
  for(const r of p.rows) { Fast.validateFastSummary(r.summary); assert(r.summary.structure); assert(r.summary.structure.lines.some((l:any)=>l.provider==='GOOGLE_WORKSPACE'&&l.scope==='native_budget'));
    assert.equal(r.summary.structure.noClientProductAllocation,true); assert.equal(r.report.products[0].margin,null);
    assert(!JSON.stringify(r.report).includes('reconciliationBase')); assert.equal(r.report.snapshot.id,r.snapshot.id); }
});
test('native source change between pins aborts preparation, never serves a mixed batch', async () => {
  const h=harness(); h.state.prepareChange=()=>{h.state.events.hash='b'.repeat(32);};
  await assert.rejects(()=>h.prepare(),(e:any)=>e.code==='RUNTIME_PRESENTATION_SOURCE_CHANGED'); assert.equal(h.saved.size,0);
});
test('publication is RC, acquires five fences before identity/source; all12 rows get exact LOCAL receipts', async () => {
  const h=harness(); await h.prepare(); const result=await h.publish(); assert.equal(result.complete,true); assert.equal(h.saved.size,12);
  assert.deepEqual(h.calls.slice(0,7), ['transaction',...h.store.PRODUCTION_RUNTIME_FENCES.map((f:string)=>`fence:${f}`),'identity']);
  assert.equal(h.state.txOptions.at(-1).isolationLevel,'ReadCommitted'); assert.equal(h.calls.filter(c=>c==='insert').length,12);
  for(const s of h.statements.filter(s=>s.sql.includes('set_config'))) assert(!s.sql.includes(',false)')); // LOCAL only
  assert(!h.statements.some(s=>/\b(?:UPDATE|DELETE|TRUNCATE|CREATE|DROP)\b|INSERT INTO (?!public\.rentabilidad_runtime_presentations)/i.test(s.sql)));
});
test('source committed while publisher waits on fence is visible AFTER fence and rejected', async () => {
  const h=harness(); await h.prepare(); h.state.waitChange=()=>{h.state.events.hash='b'.repeat(32);};
  await assert.rejects(()=>h.publish(),(e:any)=>e.code==='RUNTIME_PRESENTATION_SOURCE_CHANGED'); assert.equal(h.saved.size,0);
  assert(h.calls.indexOf('events')>h.calls.findIndex(c=>c.startsWith('fence:')));
});
test('replay same source with a newly prepared timestamp is idempotent, no UPDATE/duplicate native writes', async () => {
  const h=harness(); const p=await h.prepare(); await h.publish(p);
  const again=copy(p); for(const r of again.rows) { r.summary.preparedAt='2026-12-14T10:00:00.000Z'; const {projectionHash:_h,...b}=r.summary; r.summary.projectionHash=hash(b); const {hash:_r,...rb}=r; r.hash=hash(rb); }
  const {seal:_s,...b}=again; again.seal=hash(b); const result=await h.publish(again); assert(result.complete); assert.equal(h.saved.size,12);
});
test('reader HIT reads current pin and exactly one compact DTO, never annual graph/providers/repair; stale MISS503', async () => {
  const h=harness(); await h.prepare(); await h.publish(); h.calls.length=0;
  const summary=await h.store.readProductionRuntimePresentation('2026-11','summary'); assert(summary.structure);
  assert.equal(h.calls.filter(c=>c==='runtime-json').length,1); assert(!h.calls.includes('providers')); assert(!h.calls.includes('native-batch')); assert(!h.calls.includes('insert'));
  h.state.events.hash='b'.repeat(32); await assert.rejects(()=>h.store.readProductionRuntimePresentation('2026-11','summary'),(e:any)=>e.code==='RUNTIME_PRESENTATION_MISSING'&&e.status===503);
});
test('absent runtime alone returns null; installed corrupt graph/triggers or missing12 fails503', async () => {
  const absent=harness(); absent.state.installed=false; assert.equal(await absent.store.readProductionRuntimePresentation('2026-11','summary'),null);
  for(const change of [(h:any)=>{h.state.triggers=5;},(h:any)=>{h.state.nativeInstalled=false;},(h:any)=>{h.state.heads.pop();}]) {
    const h=harness(); change(h); await assert.rejects(()=>h.store.readProductionRuntimePresentation('2026-11','summary'),(e:any)=>e.status===503); }
});
test('principal/global read-only/owner/no-acting flags reject BEFORE connection import', async () => {
  const h=harness(); const p=await h.prepare();
  for(const principalPatch of [{globalReadOnly:true},{actorId:2},{principalId:2},{isImpersonating:true}]) { h.calls.length=0;
    await assert.rejects(()=>h.store.publishProductionRuntimePresentations(p,{...principal,...principalPatch})); assert.equal(h.calls.length,0); }
  for(const flag of ['FINANCE_DEPLOYMENT_READ_ONLY','IO_PRODUCTION_READ_ONLY']) { h.env[flag]='1'; await assert.rejects(()=>h.publish(),(e:any)=>e.code==='RENTABILIDAD_READ_ONLY'); assert.equal(h.calls.length,0); delete h.env[flag]; }
  await assert.rejects(()=>h.store.refreshProductionRuntimePresentations(3),(e:any)=>e.code==='RENTABILIDAD_SUPERADMIN_REQUIRED');
});
test('wrong identity/live revoked owner and stored conflict fail closed', async () => {
  for(const patch of [{db:'io_staging_finanzas'},{usr:'other'},{replication:'replica'},{isolation:'repeatable read'}]) {
    const h=harness(); await h.prepare(); h.state.identityPatch=patch; await assert.rejects(()=>h.publish(),(e:any)=>e.code==='RUNTIME_PRESENTATION_PRODUCTION_IDENTITY_REQUIRED'); assert.equal(h.saved.size,0); }
  const revoked=harness(); await revoked.prepare(); revoked.state.actor=[]; await assert.rejects(()=>revoked.publish(),(e:any)=>e.code==='RENTABILIDAD_SUPERADMIN_REQUIRED');
  const conflict=harness(); await conflict.prepare(); conflict.state.conflict=true; await assert.rejects(()=>conflict.publish(),(e:any)=>e.code==='RUNTIME_PRESENTATION_CONFLICT'); assert.equal(conflict.saved.size,0);
});
test('SUMMARY historical scope rejects structure while new Production PR25 schema validates it', async () => {
  const h=harness(), p=await h.prepare(), row=p.rows[0];
  const old={...row.summary,schema:Fast.FAST_PRODUCTION_SCHEMA,scope:Fast.FAST_PRODUCTION_SCOPE}; const {projectionHash:_h,...b}=old; old.projectionHash=hash(b);
  assert.throws(()=>Fast.validateFastSummary(old),/FAST_SUMMARY_SCOPE_MISMATCH/);
  assert.equal(Fast.validateFastSummary(row.summary).schema,Fast.FAST_PRODUCTION_PR25_SCHEMA);
});
test('context Production strictly refuses fixture lines/groups/manifests and requires SAFE_ONLY_V2 coverage', () => {
  const c={schema:'PR25_PANEL_CONTEXT_V1',year:'2026',authorizedAt:at,declaredBy:'SYNTH',executor:'SYNTH',sourceManifest:[],groups:[],lines:[],income:null};
  assert(Context.validateProductionPr25PanelContext(c));
  assert.throws(()=>Context.validateProductionPr25PanelContext({...c,groups:[{key:'fixture',name:'fixture',clientCodes:['1']}]}));
  const income={month:'2026-11',complete:true,sourceHash:'a'.repeat(64),matchingPolicy:'SAFE_ONLY_V2',invoices:[],contractCoverage:[]};
  assert(Context.validateProductionPr25PanelContext({...c,income}));
  for(const patch of [{matchingPolicy:undefined},{contractCoverage:undefined}]) assert.throws(()=>Context.validateProductionPr25PanelContext({...c,income:{...income,...patch}}));
  const incomplete={contractCode:'5475',complete:false,expectedReferenceKeys:['a'.repeat(64),'b'.repeat(64)],coveredReferenceKeys:['a'.repeat(64)]};
  assert(Context.validateProductionPr25PanelContext({...c,income:{...income,contractCoverage:[incomplete]}}));
});

test('compact output-only preserves primitive signs/nulls and marks final DTO as non-native input', async () => {
  const h=harness(), p=await h.prepare(), r=p.rows[10];
  assert.equal(r.report.controls.runtimePresentation.outputOnly,true);
  assert.equal(r.report.controls.runtimePresentation.sourceHash,p.source.sourceHash);
  for(const id of ['IO_TELECOM','TOTAL']) {
    const detail=id==='TOTAL'?r.report.businessBlocks.selected.total:r.report.businessBlocks.selected.blocks.find((b:any)=>b.id===id);
    const summary=id==='TOTAL'?r.summary.selected.total:r.summary.selected.blocks.find((b:any)=>b.id===id);
    for(const k of ['income','cost','knownCost','estimatedCost','margin','personal','afterPersonal']) assert.equal(summary[k],detail[k]);
  }
  const compact=Runtime.compactRuntimeReport({period:'2026-11',mode:'real',controls:{amount:-12.34,nullable:null,reconciliationBase:{values:{amount:0},absent:[]},contentKey:'opaque'},products:[]});
  assert.deepEqual(compact.controls,{amount:-12.34,nullable:null});
});
test('empty ledger with neutral income-only Production context remains current and applies four providers', async () => {
  const h=harness(); const context={schema:'PR25_PANEL_CONTEXT_V1',year:'2026',authorizedAt:at,declaredBy:'SYNTH',executor:'SYNTH',sourceManifest:[],groups:[],lines:[],
    income:{month:'2026-11',complete:true,sourceHash:'a'.repeat(64),matchingPolicy:'SAFE_ONLY_V2',contractCoverage:[],invoices:[]}};
  h.state.context=[{version:1,hash:hash(context),payload:context}];
  const p=await h.prepare(); assert.equal(h.state.events.count,'0'); assert.equal(h.state.responseCount,4); assert(p.rows[10].summary.structure);
  assert.equal((await h.publish()).complete,true); assert.equal(h.saved.size,12);
});
test('annual capability absent preserves exact Production native costs and refuses copied staging identities', async () => {
  const Annual = await import('../lib/rentabilidad/annual-services-store');
  const reports = [copy(fixture('2026-10'))];
  const query = async (sql:string) => { assert.match(sql,/current_database/); return [{db:'railway',usr:'postgres',ro:'on',isolation:'repeatable read',replication:'origin'}]; };
  assert.equal(await Annual.readProductionAnnualServicesEvidence(query,reports),null);
  assert.strictEqual(Annual.projectProductionAnnualServicesReports(reports,null),reports);
  reports[0].controls.annualServicesProductionEvidence={sourceHash:'a'.repeat(64),identity:{invoiceId:'f1f5324b-5624-469c-8b44-bcc6567766a1',bankId:'13c60ed8-4044-4dee-bc25-c1b96b541a7d',nativeCustomerId:681},dto:{controls:{source:'READONLY_PRODUCTION_EVIDENCE',sourceHash:'a'.repeat(64)}}};
  await assert.rejects(()=>Annual.readProductionAnnualServicesEvidence(query,reports),(e:any)=>e.code==='ANNUAL_SERVICE_PRODUCTION_EVIDENCE_INVALID');
});

function freezeTree(value: any): any {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freezeTree(child); Object.freeze(value); }
  return value;
}
test('memory patch: exact prepared package/hash parity with readonly release producer', async () => {
  assert.equal(createHash('sha256').update(fs.readFileSync(baselineFile)).digest('hex'),
    '0aefd8a1a7492ced17134fb3e213e1181e93152c37e288cb1729e01891afb9f9');
  const baseline = harness(baselineFile), patched = harness();
  const oldPackage = await baseline.prepare(), newPackage = await patched.prepare();
  assert.deepEqual(copy(newPackage), copy(oldPackage));
  assert.equal(newPackage.seal, oldPackage.seal);
  assert.deepEqual(copy(patched.state.rawReports), copy(baseline.state.rawReports));
  assert.deepEqual(copy(patched.statements), copy(baseline.statements));
});
test('memory patch: twelve reconciled own months cross carrier boundary before per-row sealing; no whole-package serialization', async () => {
  const h = harness(); await h.prepare();
  assert.deepEqual(h.state.trace, [...periods.map(period => `reconcile:${period}`), 'carrier-boundary:12', ...periods.map(period => `seal:${period}`)]);
  assert(!h.state.serializations.some(kind => kind.startsWith('package:')));
  assert.equal(h.state.serializations.filter(kind => kind === 'row').length, 12);
});
test('memory patch: validator remains isolated and rejects same resealed coverage violations', async () => {
  const h = harness(), baseline = harness(baselineFile), original = copy(await h.prepare());
  const input = copy(original), validated = h.store.validatePreparedProductionRuntimePresentations(freezeTree(input));
  validated.rows[0].report.products[0].cost = -123;
  assert.equal(input.rows[0].report.products[0].cost, original.rows[0].report.products[0].cost);
  const patches = [
    (p: any) => { p.rows.pop(); },
    (p: any) => { [p.rows[0], p.rows[1]] = [p.rows[1], p.rows[0]]; },
    (p: any) => { p.source.heads[0].hash = 'f'.repeat(64); },
    (p: any) => { p.source.publication.hash = 'f'.repeat(64); },
    (p: any) => { p.rows[0].report.products[0].cost = -123; },
  ];
  for (const patch of patches) {
    const p = copy(original); patch(p); const { seal: _seal, ...body } = p; p.seal = hash(body);
    for (const producer of [h, baseline]) assert.throws(() => producer.store.validatePreparedProductionRuntimePresentations(copy(p)));
  }
});
test('memory patch: only runtime publishing has 120s; preparation keeps existing read deadlines', async () => {
  const h = harness(); await h.prepare(); await h.publish();
  assert.deepEqual(h.state.txOptions.map(option => [option.isolationLevel, option.timeout]), [
    ['RepeatableRead', 30_000], ['RepeatableRead', 60_000], ['ReadCommitted', 120_000],
  ]);
});

test('memory patch: reconciliation route allows the 300s refresh budget', () => {
  const route = fs.readFileSync(path.join(root, 'app/api/admin/rentabilidad/reconciliation/route.ts'), 'utf8');
  assert.match(route, /^export\s+const\s+maxDuration\s*=\s*300\s*;/m);
});
