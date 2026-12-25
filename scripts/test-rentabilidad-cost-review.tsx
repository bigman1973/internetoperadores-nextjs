import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import CostReviewPanel, { CostReviewLink, costReviewCsv } from '../app/admin/rentabilidad/CostReviewPanel';
import { costReviewStageConfigured, getStagingCostReview, validateCostReview, type CostReview } from '../lib/rentabilidad/cost-review';
import * as SummaryFormat from '../app/admin/rentabilidad/summary-format';

// SYNTH ONLY: deliberately fictitious business references. No DB, HTTP, users,
// sessions, real invoices, OCR, financial engine or accepted source/cache reads.
const fixture: CostReview = {
  version: 'SYNTH-v1', asOf: '2026-12-06', sourceLabel: 'SYNTH · evidencia ficticia de prueba', status: 'PROPUESTA_NO_APLICADA',
  summary: ['SYNTH · casar coste y venta sin mensualizar', '<script>alert("SYNTH")</script> & prueba'],
  months: ['2026-01', '2026-02', '2026-04', '2026-12'].map((month, index) => ({
    month, zoomIncome: 100 + index, zoomCostBefore: 10, zoomCostProposed: index === 3 ? null : 20,
    ioAfterBefore: 30, ioAfterProposed: null, consolidatedAfterBefore: 40, consolidatedAfterProposed: null,
    note: 'SYNTH · pendiente; diciembre abierto preservado',
  })),
  invoices: [
    { topic: 'ZOOM', provider: 'SYNTH Westelco', number: 'SYNTH-Z1', date: '2026-01-01', client: 'SYNTH empresa A', base: null,
      currentBlock: 'SYNTH actual', proposedBlock: 'SYNTH propuesto', evidence: '<img src=x onerror="SYNTH">', state: 'PROPUESTO' },
    { topic: 'TELEFONICA', provider: 'SYNTH Telefónica', number: 'SYNTH-T1', date: '2026-02-01', client: 'SYNTH sede A', base: 12,
      currentBlock: 'SYNTH actual', proposedBlock: 'SYNTH sede', evidence: 'SYNTH referencia empresarial', state: 'ACREDITADO' },
    { topic: 'CLASIFICACION', provider: 'SYNTH proveedor', number: 'SYNTH-C1', date: '2026-04-01', client: 'SYNTH empresa B', base: 0,
      currentBlock: 'SYNTH residual', proposedBlock: 'SYNTH pendiente', evidence: 'SYNTH no concluyente', state: 'PENDIENTE' },
  ],
  pending: ['SYNTH · residual abril e IT enero–febrero sin aplicar', 'SYNTH · no cerrar diciembre ni sus costes pendientes'],
};
const stage = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging',
  DATABASE_URL: 'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
};
const root = process.cwd();
const source = (path: string) => readFileSync(`${root}/${path}`, 'utf8');
const panelSource = source('app/admin/rentabilidad/CostReviewPanel.tsx');
const serverSource = source('lib/rentabilidad/cost-review.ts');
const fastSource = source('app/admin/rentabilidad/FastSummaryClient.tsx');
const clientSource = source('app/admin/rentabilidad/RentabilidadClient.tsx');
const pageSource = source('app/admin/rentabilidad/page.tsx');
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function exportedFunction(body: string, name: string) {
  const file = ts.createSourceFile('guard.ts', body, ts.ScriptTarget.Latest, true);
  const fn = file.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  assert.ok(fn && ts.isFunctionDeclaration(fn));
  return fn!.getText(file);
}
function transpile(body: string, filename: string) {
  const result = ts.transpileModule(body, { fileName: filename, reportDiagnostics: true, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } });
  assert.equal(result.diagnostics?.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error).length, 0, filename);
  return result.outputText;
}
// PR20: mismo componente real, con un mapa de imports cerrado. El CSS no es JS;
// no se omite lógica del componente ni se permite cargar motor, datos o sesiones.
const CompactSummary = (() => {
  const moduleObject: { exports: any } = { exports: {} };
  vm.runInNewContext(transpile(source('app/admin/rentabilidad/CompactBusinessSummary.tsx'), 'CompactBusinessSummary.tsx'), {
    module: moduleObject, exports: moduleObject.exports,
    require(name: string) {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === './compact-summary.css') return {};
      throw Error(`SYNTH_UNEXPECTED_COMPACT_IMPORT: ${name}`);
    },
  });
  return moduleObject.exports;
})();
// PR25 sibling is pure presentation: execute its real TSX, with only JSX allowed.
const StructureGroup = (() => {
  const moduleObject: { exports: any } = { exports: {} };
  vm.runInNewContext(transpile(source('app/admin/rentabilidad/StructureGroupPanel.tsx'), 'StructureGroupPanel.tsx'), {
    module: moduleObject, exports: moduleObject.exports,
    require(name: string) {
      if (name === 'react/jsx-runtime') return jsxRuntime;
      throw Error(`SYNTH_UNEXPECTED_STRUCTURE_IMPORT: ${name}`);
    },
  });
  return moduleObject.exports;
})();
// Exact browser-only sibling, real TSX with React SSR-owned hooks. Its independent
// effect never runs during this parent's SSR/event contract; HTTP remains forbidden.
const InvoiceMissing = (() => {
  const moduleObject: { exports: any } = { exports: {} };
  vm.runInNewContext(transpile(source('app/admin/rentabilidad/InvoiceMissingPanel.tsx'), 'InvoiceMissingPanel.tsx'), {
    module: moduleObject, exports: moduleObject.exports,
    fetch() { throw Error('SYNTH_INVOICE_HTTP_FORBIDDEN'); },
    require(name: string) {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      throw Error(`SYNTH_UNEXPECTED_INVOICE_IMPORT: ${name}`);
    },
  });
  return moduleObject.exports;
})();
function nodes(tree: unknown): React.ReactElement<any>[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement<{ children?: React.ReactNode }>(tree)) return [];
  return [tree, ...nodes(tree.props.children)];
}

async function main() {
  let networkCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { networkCalls++; throw Error('SYNTH_NETWORK_FORBIDDEN'); }) as typeof fetch;
  try {
    // Guard parity without importing bloques-reader or its transitive graph.
    const originalGuard = exportedFunction(source('lib/rentabilidad/bloques-guards.ts'), 'businessBlocksStageConfigured')
      .replace('businessBlocksStageConfigured', 'costReviewStageConfigured').replace('Record<string, string | undefined>', 'Environment');
    assert.equal(exportedFunction(serverSource, 'costReviewStageConfigured'), originalGuard);
    assert.equal(costReviewStageConfigured(stage), true);
    assert.equal(costReviewStageConfigured({ ...stage, DATABASE_URL: stage.DATABASE_URL.replace('postgresql:', 'postgres:') }), true);
    const negativeEnvs = [
      {}, { ...stage, FINANCE_STAGING_SANDBOX: '0' }, { ...stage, FINANCE_STAGING_SANDBOX: undefined },
      { ...stage, VERCEL_ENV: 'production' }, { ...stage, VERCEL_GIT_COMMIT_REF: 'main' }, { ...stage, VERCEL_GIT_COMMIT_REF: 'staging-other' },
      { ...stage, IO_PRODUCTION_READ_ONLY: '1' }, { ...stage, DATABASE_URL: '' },
      ...['postgresql://io_staging_finanzas@production.invalid:34880/io_staging_finanzas',
        'postgresql://other_user@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
        'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/railway',
        'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net:5432/io_staging_finanzas',
        'https://io_staging_finanzas@yamanote.proxy.rlwy.net:34880/io_staging_finanzas',
        'postgresql://io_staging_finanzas@yamanote.proxy.rlwy.net.evil.invalid:34880/io_staging_finanzas',
        'postgresql://%zz@yamanote.proxy.rlwy.net:34880/io_staging_finanzas'].map(DATABASE_URL => ({ ...stage, DATABASE_URL })),
    ];
    let loads = 0;
    const load = async () => { loads++; return { default: fixture }; };
    for (const env of negativeEnvs) {
      assert.equal(costReviewStageConfigured(env), false);
      assert.equal(await getStagingCostReview(env, load), null);
      // With no injected loader, this also proves the missing real manifest is
      // never imported in non-staging runtimes.
      assert.equal(await getStagingCostReview(env), null);
    }
    assert.equal(loads, 0);
    const before = JSON.stringify(freeze(fixture));
    const review = await getStagingCostReview(stage, load);
    assert.equal(loads, 1);
    assert.deepEqual(review, fixture);
    assert.notEqual(review, fixture);
    assert.notEqual(review!.months[0], fixture.months[0]);
    assert.equal(JSON.stringify(fixture), before);

    // Closed server schema rejects extra fields at every object level, not
    // merely on the rendered UI. No real private values are included here.
    for (const key of ['ocr', 'rawPayload', 'credentials', 'password', 'email', 'personal', 'payroll', 'bankAccount', 'phone', 'circuit', 'users', 'sessions', '__proto__']) {
      const extra = JSON.parse(`{"${key}":"SYNTH_PRIVATE_SENTINEL"}`);
      for (const invalid of [
        { ...fixture, ...extra },
        { ...fixture, months: [{ ...fixture.months[0], ...extra }] },
        { ...fixture, invoices: [{ ...fixture.invoices[0], ...extra }] },
      ]) await assert.rejects(() => getStagingCostReview(stage, async () => ({ default: invalid })), /COST_REVIEW_MANIFEST_INVALID/);
    }
    for (const invalid of [
      { ...fixture, status: 'APLICADA' }, { ...fixture, months: [{ ...fixture.months[0], zoomCostProposed: undefined }] },
      { ...fixture, months: [{ ...fixture.months[0], zoomCostProposed: NaN }] },
      { ...fixture, months: [{ ...fixture.months[0], zoomCostProposed: Infinity }] },
      { ...fixture, months: [{ ...fixture.months[0], month: '2026-13' }] },
      { ...fixture, months: [fixture.months[0], fixture.months[0]] },
      { ...fixture, sourceLabel: 'SYNTH@invalid.example' },
      { ...fixture, sourceLabel: 'postgresql://SYNTH:SYNTH@invalid.example' },
    ]) assert.throws(() => validateCostReview(invalid), /COST_REVIEW_MANIFEST_INVALID/);
    const getter = Object.defineProperty({ ...fixture }, 'sourceLabel', { get() { throw Error('SYNTH_GETTER_MUST_NOT_RUN'); } });
    assert.throws(() => validateCostReview(getter), /COST_REVIEW_MANIFEST_INVALID/);

    const html = renderToStaticMarkup(<CostReviewPanel review={review!} />);
    assert.match(html, /Archivo de revisión PR17 · superado por PR18/);
    assert.match(html, /ARCHIVO HISTÓRICO · NO VIGENTE/);
    assert.match(html, /sin exigir cuenta, licencia ni período/);
    assert.match(html, /Fuente: SYNTH/);
    assert.match(html, /corte: 2026-12-06/);
    assert.match(html, /<details id="revision-costes" class="panel">/);
    assert.doesNotMatch(html, /<details[^>]*\bopen=/);
    assert.equal((html.match(/<th scope="row">2026-/g) ?? []).length, 4);
    assert.match(html, /<td class="n">pendiente<\/td>/);
    assert.match(html, /&lt;script&gt;alert\(&quot;SYNTH&quot;\)&lt;\/script&gt; &amp; prueba/);
    assert.match(html, /&lt;img src=x onerror=&quot;SYNTH&quot;&gt;/);
    assert.doesNotMatch(html, /<script|<img|<form|<input|dangerouslySetInnerHTML/);
    assert.match(html, /casar el coste con su venta, sin mensualizar/);
    assert.match(html, /Residual de abril e IT de enero–febrero/);
    assert.match(renderToStaticMarkup(<CostReviewLink />), /href="#revision-costes"/);

    const csv = costReviewCsv(review!);
    assert.ok(csv.startsWith('\uFEFF'));
    assert.match(csv, /"pendiente"/);
    assert.match(csv, /PROPUESTA_NO_APLICADA/);
    assert.match(csv, /SYNTH-Z1/);
    assert.match(csv, /SYNTH-T1/);
    assert.match(csv, /SYNTH-C1/);
    assert.match(csv, /"0"/); // Actual zero stays distinct from missing.
    const formula = { ...fixture, summary: ['=SYNTH()', ' +SYNTH()', '-SYNTH()', '@SYNTH()', 'SYNTH;"quoted"\nnext'] };
    const escapedCsv = costReviewCsv(formula);
    for (const escaped of ["'=SYNTH()", "' +SYNTH()", "'-SYNTH()", "'@SYNTH()", 'SYNTH;""quoted""\nnext']) assert.ok(escapedCsv.includes(escaped));
    assert.equal(JSON.stringify(fixture), before);

    // Source boundary and authentication order. New modules have no DB/session
    // imports, runtime reader imports, request APIs or persistence primitives.
    for (const body of [serverSource, panelSource]) {
      assert.doesNotMatch(body, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|\bPOST\b|prisma|require\(|from\s+['"][^'"]*(?:reader|report|auth|store|financial|bloques)['"]/i);
    }
    assert.equal((serverSource.match(/\bimport\s*\(/g) ?? []).length, 1);
    assert.match(serverSource, /if \(!costReviewStageConfigured\(env\)\) return null;\s*return validateCostReview\(\(await load\(\)\).default\)/);
    assert.ok(pageSource.indexOf('await requireRentabilidadPage()') < pageSource.indexOf('await getStagingCostReview()'));
    assert.equal((pageSource.match(/costReview=\{costReview\}/g) ?? []).length, 4);
    assert.match(fastSource, /<LegacyClient[^>]*costReview=\{costReview\}/);
    const clientAst = ts.createSourceFile('RentabilidadClient.tsx', clientSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const mains: ts.JsxElement[] = [];
    const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.tagName.getText(clientAst) === 'main') mains.push(node); ts.forEachChild(node, visit); };
    visit(clientAst);
    const main = mains.find(node => node.openingElement.getText(clientAst) === '<main className="wrap">');
    assert.ok(main, 'Historic main remains present with its new siblings');
    assert.ok(main.children.some(node => ts.isJsxExpression(node) && node.expression?.getText(clientAst) === 'costReview && <CostReviewPanel review={costReview} />'));
    assert.doesNotMatch(clientSource.match(/const VIEWS = [^;]+/)![0], /revision-costes/);

    // Exercise the actual fast component with a narrow offline import map. Any
    // unexpected import (including financial modules) is a hard failure.
    const effects: Array<() => unknown> = [];
    let legacyMode = false;
    let legacyProps: any;
    let hook = 0;
    const pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
    const kit = {
      IoShell: pass, Note: pass,
      TopBar: ({ controls, tabs, children }: any) => <header>{controls}{tabs}{children}</header>,
      Kpis: ({ items }: any) => <div>{items.map((item: any) => <span key={item.label}>{item.label}: {item.value}</span>)}</div>,
      eur: (n: number) => `${n} SYNTH EUR`, pct: (n: number) => `${n} SYNTH %`, monthLabel: (m: string) => m,
    };
    const moduleObject: { exports: any } = { exports: {} };
    vm.runInNewContext(transpile(fastSource, 'FastSummaryClient.tsx'), {
      module: moduleObject, exports: moduleObject.exports,
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === 'react') return { ...React,
          useEffect: (effect: () => unknown) => effects.push(effect),
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => { hook++; return React.useState(legacyMode && hook === 2 ? { SYNTH: true } : initial); },
        };
        if (name === 'next/dynamic') return () => (props: unknown) => { legacyProps = props; return <span>SYNTH legacy</span>; };
        if (name === '@/components/io-ui/kit') return kit;
        if (name === './CostReviewPanel') return { __esModule: true, default: CostReviewPanel, CostReviewLink };
        if (name === './CompactBusinessSummary') return CompactSummary;
        if (name === './StructureGroupPanel') return StructureGroup;
        if (name === './InvoiceMissingPanel') return InvoiceMissing;
        if (name === './summary-format') return SummaryFormat;
        // These historic fixtures have no publication metadata. Keep the notice
        // fail-closed and absent, without importing its request-capable graph.
        if (name === './DerivedPublicationNotice') return { __esModule: true, default: ({ publicationStatus }: { publicationStatus?: unknown }) => {
          assert.equal(publicationStatus, undefined, 'SYNTH_NOTICE_REQUIRES_ABSENT_STATUS');
          return null;
        } };
        if (name === './PeriodModeSelector') {
          const selector = { exports: {} as any };
          vm.runInNewContext(transpile(source('app/admin/rentabilidad/PeriodModeSelector.tsx'), 'PeriodModeSelector.tsx'), {
            module: selector, exports: selector.exports, URLSearchParams,
            window: { location: { hash: '#revision-costes' } },
            require(selectorImport: string) {
              if (selectorImport === 'react/jsx-runtime') return jsxRuntime;
              if (selectorImport === './published-period-query') {
                const query = { exports: {} as any };
                vm.runInNewContext(transpile(source('app/admin/rentabilidad/published-period-query.ts'), 'published-period-query.ts'), {
                  module: query, exports: query.exports, URLSearchParams,
                  require(queryImport: string) { throw Error(`SYNTH_UNEXPECTED_IMPORT: ${queryImport}`); },
                });
                return query.exports;
              }
              throw Error(`SYNTH_UNEXPECTED_IMPORT: ${selectorImport}`);
            },
          });
          return selector.exports;
        }
        throw Error(`SYNTH_UNEXPECTED_IMPORT: ${name}`);
      },
      fetch: globalThis.fetch,
      window: { location: { hash: '#revision-costes' } }, URLSearchParams,
    });
    const row = (id: string) => ({ id, income: 123, cost: null, knownCost: 4, estimatedCost: 5, margin: null, personal: null, afterPersonal: null, status: 'PENDIENTE' });
    const period = { blocks: [row('IO_TELECOM')], unclassified: row('SIN_CLASIFICAR'), total: row('TOTAL'),
      reconciliation: { overlap: 'PENDING', ledgerToAnalyticalDifference: null }, closedThrough: '2026-11' };
    const acceptedReport = freeze({ SYNTH: true, period: '2026-12', snapshot: { version: 17 }, preparedAt: 'SYNTH',
      selected: period, ytd: period, selectedMaterial: null, ytdMaterial: null });
    const acceptedBefore = JSON.stringify(acceptedReport);
    const Fast = moduleObject.exports.default;
    const tablesBefore = renderToStaticMarkup(<moduleObject.exports.FastSummaryTables summary={acceptedReport} />);
    // React useId binds disclosures to their render-tree position, not finance.
    const withoutTreeIds = (html: string) => html.replace(/(?:id|aria-controls)="[^"]*"/g, 'data-tree-id="stable"');
    const without = renderToStaticMarkup(<Fast initialSummary={acceptedReport} />);
    hook = 0;
    const withReview = renderToStaticMarkup(<Fast initialSummary={acceptedReport} costReview={review} />);
    assert.doesNotMatch(without + withReview, /Estado de publicación derivada|Actualizar publicación|pendiente de actualizar/);
    assert.ok(withoutTreeIds(withReview).includes(withoutTreeIds(tablesBefore)));
    assert.ok(withoutTreeIds(without).includes(withoutTreeIds(tablesBefore)));
    assert.doesNotMatch(without, /id="revision-costes"|href="#revision-costes"/);
    assert.match(withReview, /id="revision-costes"/);
    assert.match(withReview, /href="#revision-costes"/);
    for (const effect of effects) effect(); // The review hash never calls open().
    assert.equal(networkCalls, 0);
    assert.equal(JSON.stringify(acceptedReport), acceptedBefore);
    assert.equal(JSON.stringify(fixture), before);
    assert.equal(renderToStaticMarkup(<moduleObject.exports.FastSummaryTables summary={acceptedReport} />), tablesBefore);
    legacyMode = true; hook = 0;
    renderToStaticMarkup(<Fast initialSummary={acceptedReport} costReview={review} />);
    assert.equal(legacyProps.costReview, review);

    // Native anchors and exact hash effect, exercised with a tiny DOM double.
    let hash = '#revision-costes'; let scrolls = 0; let creates = 0; let downloads = 0; let revoked = 0;
    const listeners = new Map<string, () => void>();
    const timers: Array<() => void> = [];
    class SyntheticDetails { open = false; scrollIntoView() { scrolls++; } }
    const details = new SyntheticDetails();
    const panelEffects: Array<() => any> = [];
    const panelModule: { exports: any } = { exports: {} };
    vm.runInNewContext(transpile(panelSource, 'CostReviewPanel.tsx'), {
      module: panelModule, exports: panelModule.exports, Blob, Intl, HTMLDetailsElement: SyntheticDetails,
      URL: { createObjectURL(blob: Blob) { assert.equal(blob.type, 'text/csv;charset=utf-8'); creates++; return 'blob:SYNTH'; }, revokeObjectURL(url: string) { assert.equal(url, 'blob:SYNTH'); revoked++; } },
      setTimeout(callback: () => void) { timers.push(callback); },
      window: { location: { get hash() { return hash; } }, addEventListener(key: string, callback: () => void) { listeners.set(key, callback); }, removeEventListener(key: string) { listeners.delete(key); } },
      document: { getElementById: () => details, body: { appendChild() {} }, createElement(tag: string) { assert.equal(tag, 'a'); return { href: '', download: '', click() { downloads++; }, remove() {} }; } },
      require(name: string) {
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (name === 'react') return { useRef: () => ({ current: details }), useState: (initial: unknown) => [initial, () => {}], useEffect: (effect: () => any) => panelEffects.push(effect) };
        throw Error(`SYNTH_UNEXPECTED_IMPORT: ${name}`);
      },
    });
    const tree = panelModule.exports.default({ review });
    const cleanup = panelEffects[0]();
    assert.equal(details.open, true); assert.equal(scrolls, 1);
    for (const wrong of ['#revision-costes-extra', '#Revision-costes', '#resumen', '']) {
      details.open = false; hash = wrong; listeners.get('hashchange')!(); assert.equal(details.open, false);
    }
    hash = '#revision-costes'; listeners.get('hashchange')!(); assert.equal(details.open, true);
    details.open = false;
    const anchor = panelModule.exports.CostReviewLink();
    assert.equal(anchor.props.href, '#revision-costes');
    anchor.props.onClick(); assert.equal(details.open, true); // Repeated same-hash click also opens.
    const downloadButton = nodes(tree).find(node => node.type === 'button' && node.props.children === 'Exportar CSV · propuesta no aplicada');
    assert.ok(downloadButton); downloadButton!.props.onClick();
    assert.equal(creates, 1); assert.equal(downloads, 1);
    timers.forEach(callback => callback()); assert.equal(revoked, 1);
    cleanup(); assert.equal(listeners.size, 0);
    assert.equal(networkCalls, 0);
    assert.equal(JSON.stringify(acceptedReport), acceptedBefore);
    assert.equal(JSON.stringify(fixture), before);
    console.log(JSON.stringify({ suite: 'rentabilidad-cost-review', fixture: 'SYNTH_ONLY', passed: true,
      stageGuardPositive: true, stageGuardNegativeCases: negativeEnvs.length, guardParity: true,
      privateFieldsRejected: true, ssrLabels: true, nullIsPending: true, escapedHtml: true,
      csvLocalFormulaSafe: true, exactHashNoFetch: true, legacyPropForwarded: true,
      reportJsonImmutable: true, acceptedTablesUnchanged: true, financialMutation: false, networkCalls, databaseCalls: 0,
      limitation: 'Offline SSR and DOM doubles only; no real manifest, build, DB, browser or financial calculation performed.' }, null, 2));
  } finally { globalThis.fetch = originalFetch; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
