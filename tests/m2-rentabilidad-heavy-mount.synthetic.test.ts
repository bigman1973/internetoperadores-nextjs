import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import * as React from 'react';
import * as nativeJsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

/**
 * Offline mount contract for COMPLETE real CompactBusinessSummary/CostReviewPanel.
 * Initial renders use native React hooks, JSX and ReactDOM server. Interactions
 * invoke the real component with an explicitly labelled hook/ref/event fixture,
 * then native ReactDOM renders its returned tree and actual detail components.
 * This is NOT hydration, a DOM reconciler, browser/native event dispatch, CSS
 * visibility, network, database correctness, a timing benchmark or total mount
 * performance. A conditional detail unmount is observable as element absence;
 * persistent expanded/topic/page state is fixture state, not a DOM identity claim.
 * Fast opt-ins are checked at actual JSX call sites; full Fast rendering and its
 * pending disclaimer are owned by the separate document test, not mocked here.
 * Originals below are fixed source literals copied from the owner's PRE-APPLY
 * capture during test authoring, never derived from candidate source at runtime.
 * CI reads only the three named runtime sources. No external baseline, Git/hash,
 * regeneration, helper file, download or browser is involved.
 */
const PATHS = {
  compact: resolve(__dirname, '../app/admin/rentabilidad/CompactBusinessSummary.tsx'),
  cost: resolve(__dirname, '../app/admin/rentabilidad/CostReviewPanel.tsx'),
  fast: resolve(__dirname, '../app/admin/rentabilidad/FastSummaryClient.tsx'),
} as const;
// Independent literals are installed here once at authoring, not at test execution.
const ORIGINAL_COMPACT = "'use client';\nimport { Fragment, useId, useState, type ReactNode } from 'react';\nimport './compact-summary.css';\n\n/** Presentación exclusivamente: los importes y porcentajes ya vienen calculados en el DTO. */\nexport const COMPACT_SUMMARY_COLUMNS = [\n  ['income', 'Facturación'],\n  ['cost', 'Coste'],\n  ['margin', 'Margen'],\n  ['marginPct', 'Margen %'],\n  ['afterPersonal', 'Después de personal'],\n  ['afterPersonalMarginPct', 'Después de personal %'],\n] as const;\nexport type CompactSummaryField = (typeof COMPACT_SUMMARY_COLUMNS)[number][0];\nexport const PERSONAL_SCOPE_NOTE = 'Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.';\n\nexport interface CompactSummaryRow<Metric> {\n  id: string;\n  label: string;\n  metric?: Metric | null;\n  detail?: ReactNode;\n  subgroups?: CompactSummaryRow<Metric>[];\n  total?: boolean;\n  onSelect?: () => void;\n}\n\n/** Sin fetch, motores, sumas, ratios ni sustitución de null por cero.\n * Los adaptadores conservan la validación y el formato de su DTO, sin un shape numérico impuesto.\n * Detalle y subgrupos quedan ocultos también en SSR hasta una acción explícita de React.\n */\nexport default function CompactBusinessSummary<Metric>({ rows, label, value, classForValue, zero, personalNote = true }: {\n  rows: CompactSummaryRow<Metric>[];\n  label: string;\n  value: (metric: Metric | null | undefined, field: CompactSummaryField) => ReactNode;\n  classForValue?: (metric: Metric | null | undefined, field: CompactSummaryField) => string | undefined;\n  zero?: (metric: Metric | null | undefined) => boolean;\n  personalNote?: boolean;\n}) {\n  const instanceId = useId();\n  const [expanded, setExpanded] = useState<Record<string, boolean>>({});\n  const toggle = (id: string) => setExpanded(current => ({ ...current, [id]: !current[id] }));\n  let visibleIndex = 0;\n  function renderRow(row: CompactSummaryRow<Metric>, parent?: CompactSummaryRow<Metric>, parentVisible = true, parentKey = '', root = row, depth = 0): ReactNode {\n    const rowKey = parentKey ? `${parentKey}/${row.id}` : row.id;\n    const open = expanded[rowKey] === true;\n    const visible = parentVisible && (!parent || expanded[parentKey] === true);\n    const rowId = `${instanceId}-${rowKey}-row`;\n    const detailId = `${instanceId}-${rowKey}-detail`;\n    const hasDetail = !!row.detail;\n    const hasSubgroups = !!row.subgroups?.length;\n    const controls = [hasDetail ? detailId : '', ...(row.subgroups ?? []).map(child => `${instanceId}-${rowKey}/${child.id}-row`)].filter(Boolean).join(' ');\n    const stripe = visible && visibleIndex++ % 2 === 1;\n    const classes = ['compact-summary-row', row.total ? 'tot compact-summary-total' : '', parent ? 'sub compact-summary-subgroup' : '', stripe ? 'compact-summary-stripe' : '', zero?.(row.metric) === true ? 'compact-summary-zero' : ''].filter(Boolean).join(' ');\n    return <Fragment key={rowKey}>\n      <tr id={rowId} className={classes} hidden={visible ? undefined : true}\n        data-business-block={parent || row.total ? undefined : row.id}\n        data-summary-subgroup={parent ? row.id : undefined}\n        data-summary-parent={parent?.id}\n        data-installation-subgroup={parent && /^inst/i.test(root.id) ? row.id : undefined}>\n        <th scope=\"row\" style={{ paddingLeft: parent ? 12 + 16 * depth : undefined }}>\n          <span className=\"compact-summary-label\">\n            {row.onSelect ? <button type=\"button\" className=\"lnk\" title={`Filtrar documentos de ${row.label}`} onClick={row.onSelect}>{row.label}</button> : <span>{row.label}</span>}\n            {(hasDetail || hasSubgroups) && <button type=\"button\" className=\"compact-summary-toggle\" title={`${open ? 'Ocultar' : 'Ver'} detalle de ${row.label}`} aria-expanded={open} aria-controls={controls} aria-label={`Ver detalle de ${row.label}`} onClick={() => toggle(rowKey)}>\n              <svg width=\"14\" height=\"14\" viewBox=\"0 0 16 16\" fill=\"none\" aria-hidden=\"true\" focusable=\"false\"><path d={open ? 'm4 10 4-4 4 4' : 'm4 6 4 4 4-4'} stroke=\"currentColor\" strokeWidth=\"1.5\" strokeLinecap=\"round\" strokeLinejoin=\"round\" /></svg>\n            </button>}\n          </span>\n        </th>\n        {COMPACT_SUMMARY_COLUMNS.map(([field]) => <td className={['n', classForValue?.(row.metric, field)].filter(Boolean).join(' ')} key={field} data-summary-field={field}>{value(row.metric, field)}</td>)}\n      </tr>\n      {hasDetail && <tr id={detailId} className=\"compact-summary-detail\" hidden={!visible || !open} data-summary-detail={row.id}><td colSpan={COMPACT_SUMMARY_COLUMNS.length + 1}>{row.detail}</td></tr>}\n      {row.subgroups?.map(subgroup => renderRow(subgroup, row, visible, rowKey, root, depth + 1))}\n    </Fragment>;\n  }\n  return <>\n    <div className=\"tablewrap compact-summary\"><table aria-label={label}>\n      <colgroup><col className=\"compact-summary-col-label\" />{COMPACT_SUMMARY_COLUMNS.map(([field]) => <col key={field} className={/Pct$/.test(field) ? 'compact-summary-col-percent' : 'compact-summary-col-money'} />)}</colgroup>\n      <thead><tr><th scope=\"col\">Bloque</th>{COMPACT_SUMMARY_COLUMNS.map(([field, heading]) => <th scope=\"col\" className=\"n\" key={field}>{heading}</th>)}</tr></thead>\n      <tbody>{rows.map(row => renderRow(row))}</tbody>\n    </table></div>\n    {personalNote && <p className=\"small muted\" role=\"note\" data-personal-scope>{PERSONAL_SCOPE_NOTE}</p>}\n  </>;\n}\n";
const ORIGINAL_COST = "'use client';\nimport { useEffect, useRef, useState } from 'react';\nimport type { CostReview } from '@/lib/rentabilidad/cost-review';\n\nconst HASH = '#revision-costes';\nconst PAGE_SIZE = 25;\nconst topicLabels = { ZOOM: 'Zoom / Westelco', TELEFONICA: 'Telefónica · sede / línea', CLASIFICACION: 'Clasificación · residual / IT' } as const;\nconst money = (value: number | null) => value === null || !Number.isFinite(value) ? 'pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(value);\nconst monthColumns = [\n  ['zoomIncome', 'Ingreso Zoom · PR17'], ['zoomCostBefore', 'Coste Zoom · PR17'], ['zoomCostProposed', 'Fuentes Zoom colocadas · hipótesis, no coste total'],\n  ['ioAfterBefore', 'IO después de personal · PR17'], ['ioAfterProposed', 'IO después de personal · hipótesis Zoom'],\n  ['consolidatedAfterBefore', 'Consolidado después de personal · PR17'], ['consolidatedAfterProposed', 'Consolidado después de personal · hipótesis Zoom'],\n] as const;\n\n/** Semicolon CSV, quoted and formula-safe. null remains pending, never zero. */\nexport function costReviewCsv(review: CostReview): string {\n  const cell = (value: string | number | null): string => {\n    const raw = value === null ? 'pendiente' : String(value);\n    const safe = typeof value === 'string' && /^[\\s\\uFEFF]*[=+\\-@]/.test(raw) ? `'${raw}` : raw;\n    return `\"${safe.replace(/\"/g, '\"\"')}\"`;\n  };\n  const rows: Array<Array<string | number | null>> = [\n    ['Archivo de revisión previa PR17', 'SUPERADO_POR_DECISION_VICTOR_PR18_20261206_1800'], ['Estado histórico', 'PROPUESTA_NO_APLICADA'], ['Versión', review.version], ['Fuente', review.sourceLabel], ['Corte', review.asOf],\n    ['Comparativa contra PR17 publicado; propuesta no guardada; diciembre abierto y costes pendientes preservados'],\n    ...review.summary.map(line => ['Resumen', line]), [],\n    ['Mes', ...monthColumns.map(([, label]) => label), 'Nota'],\n    ...review.months.map(row => [row.month, ...monthColumns.map(([key]) => row[key]), row.note]), [],\n    ['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto', 'Evidencia', 'Estado de evidencia'],\n    ...review.invoices.map(row => [row.topic, row.provider, row.number, row.date, row.client, row.base, row.currentBlock, row.proposedBlock, row.evidence, row.state]), [],\n    ...review.pending.map(line => ['Pendiente', line]),\n  ];\n  return '\\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\\r\\n') + '\\r\\n';\n}\n\nfunction openReviewAnchor() {\n  const panel = document.getElementById('revision-costes');\n  if (panel instanceof HTMLDetailsElement) panel.open = true;\n}\n\n/** Native anchor, including repeated clicks on the same hash. No view/fetch. */\nexport function CostReviewLink() {\n  return <a href={HASH} onClick={openReviewAnchor}>Revisión de costes</a>;\n}\n\nexport default function CostReviewPanel({ review }: { review: CostReview }) {\n  const panel = useRef<HTMLDetailsElement>(null);\n  const [topic, setTopic] = useState<'TODOS' | CostReview['invoices'][number]['topic']>('TODOS');\n  const [page, setPage] = useState(0);\n  useEffect(() => {\n    const readHash = () => {\n      if (window.location.hash !== HASH || !panel.current) return;\n      panel.current.open = true;\n      panel.current.scrollIntoView({ block: 'start' });\n    };\n    readHash();\n    window.addEventListener('hashchange', readHash);\n    return () => window.removeEventListener('hashchange', readHash);\n  }, [review.version]);\n  const invoices = review.invoices.filter(row => topic === 'TODOS' || row.topic === topic);\n  const visible = invoices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);\n  function download() {\n    const url = URL.createObjectURL(new Blob([costReviewCsv(review)], { type: 'text/csv;charset=utf-8' }));\n    const link = document.createElement('a');\n    link.href = url;\n    link.download = 'archivo-revision-pr17-superada-por-pr18.csv';\n    document.body.appendChild(link);\n    link.click();\n    link.remove();\n    setTimeout(() => URL.revokeObjectURL(url), 1000);\n  }\n  return <details id=\"revision-costes\" className=\"panel\" ref={panel}>\n    <summary><strong>Archivo de revisión PR17 · superado por PR18</strong></summary>\n    <p role=\"note\"><strong>ARCHIVO HISTÓRICO · NO VIGENTE.</strong> La decisión de Víctor del 06/12 a las 18:00 sustituye esta propuesta. PR18 casa Zoom por cliente final sin exigir cuenta, licencia ni período; los abonos de Telefónica se quedan en IO y se descartan los escenarios A y B. Abril e IT 5125 se corrigen en el informe PR18.</p>\n    <p className=\"small\">Fuente: {review.sourceLabel} · corte: {review.asOf} · versión: {review.version}.</p>\n    <p>Se conserva únicamente la evidencia y la hipótesis de la revisión anterior a esa decisión. Sus estados pendientes y sus simulaciones no describen PR18. No guarda, aplica ni recalcula cambios. Consulta el resumen vigente y Por producto · Zoom para las cifras actuales.</p>\n    <ul>{review.summary.map((line, index) => <li key={index}>{line}</li>)}</ul>\n    <p className=\"small\">Archivo anterior: Zoom / Westelco proponía casar el coste con su venta, sin mensualizar. Residual de abril e IT de enero–febrero estaban pendientes. Estas limitaciones y la propuesta Telefónica quedaron superadas por la decisión indicada.</p>\n    <h2>Comparativa histórica · hipótesis anterior a la aprobación PR18</h2>\n    <p><strong>Hipótesis histórica, no resultado PR18.</strong> Esta tabla no incluye el mapa completo confirmado después por Víctor ni las correcciones de clasificación. Personal y estimaciones estaban congelados. El cero en «fuentes colocadas» no certificaba coste total ni margen Zoom; no debe utilizarse como comparativa vigente.</p>\n    <div className=\"tablewrap\"><table aria-label=\"Comparativa mensual de propuesta no aplicada\">\n      <thead><tr><th scope=\"col\">Mes</th>{monthColumns.map(([key, label]) => <th scope=\"col\" className=\"n\" key={key}>{label}</th>)}<th scope=\"col\">Nota / pendientes</th></tr></thead>\n      <tbody>{review.months.map(row => <tr key={row.month}><th scope=\"row\">{row.month}</th>{monthColumns.map(([key]) => <td className=\"n\" key={key}>{money(row[key])}</td>)}<td style={{ whiteSpace: 'normal', minWidth: 220 }}>{row.note}</td></tr>)}</tbody>\n    </table></div>\n    <h2>Inventario de facturas · evidencia y propuesta</h2>\n    <p className=\"small\">ACREDITADO describe la evidencia de la fila; no significa que se haya aplicado el cambio. Sólo referencias empresariales mínimas, sin OCR ni datos de líneas personales.</p>\n    <label>Tema <select value={topic} onChange={event => { setTopic(event.target.value as typeof topic); setPage(0); }}>\n      <option value=\"TODOS\">Todos</option>{Object.entries(topicLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}\n    </select></label>\n    <div className=\"tablewrap\"><table aria-label=\"Inventario de facturas de la propuesta\">\n      <thead><tr>{['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto · no aplicado', 'Evidencia', 'Estado de evidencia'].map(label => <th scope=\"col\" key={label}>{label}</th>)}</tr></thead>\n      <tbody>{visible.map((row, index) => <tr key={`${row.topic}-${row.number}-${index}`}>\n        <td>{topicLabels[row.topic]}</td><td>{row.provider}</td><th scope=\"row\">{row.number}</th><td>{row.date}</td><td>{row.client}</td><td className=\"n\">{money(row.base)}</td>\n        <td>{row.currentBlock}</td><td>{row.proposedBlock}</td><td style={{ whiteSpace: 'normal', minWidth: 240 }}>{row.evidence}</td><td>{row.state}</td>\n      </tr>)}{visible.length === 0 && <tr><td colSpan={10}>Sin facturas en este tema.</td></tr>}</tbody>\n    </table></div>\n    <div className=\"row\"><span className=\"small\">{invoices.length} facturas · página {page + 1} de {Math.max(1, Math.ceil(invoices.length / PAGE_SIZE))}</span>\n      <button type=\"button\" disabled={page === 0} onClick={() => setPage(current => current - 1)}>Anterior</button>\n      <button type=\"button\" disabled={(page + 1) * PAGE_SIZE >= invoices.length} onClick={() => setPage(current => current + 1)}>Siguiente</button>\n    </div>\n    <h2>Pendientes registrados en la revisión anterior</h2>\n    <ul>{review.pending.map((line, index) => <li key={index}>{line}</li>)}</ul>\n    <button type=\"button\" onClick={download}>Exportar CSV · propuesta no aplicada</button>\n    <p className=\"small\">Descarga local de la comparativa, todas las facturas y pendientes, sin filtrar; no envía datos ni guarda cambios.</p>\n  </details>;\n}\n";

type Element = React.ReactElement<any>;
type Component = (props: any) => React.ReactNode;
type Kind = 'compact' | 'cost';
const FIELDS = ['income', 'cost', 'margin', 'marginPct', 'afterPersonal', 'afterPersonalMarginPct'] as const;
const HEADINGS = ['Facturación', 'Coste', 'Margen', 'Margen %', 'Después de personal', 'Después de personal %'];
const MONTH_FIELDS = ['zoomIncome', 'zoomCostBefore', 'zoomCostProposed', 'ioAfterBefore', 'ioAfterProposed', 'consolidatedAfterBefore', 'consolidatedAfterProposed'];
const nativeHtml = (node: React.ReactNode) => renderToStaticMarkup(node);

class UnexpectedImport extends Error {}
class UnexpectedIo extends Error {}

/** No generic resolver/native require fallback: exact React/JSX/CSS imports only.
 * Host reads are restricted to selected runtime entry files. VM violations remain
 * observable even when a tested function catches the injected error itself. */
function closedVm(kind: Kind, options: { original?: boolean; hooks?: HookFixture; seam?: ReturnType<typeof anchorSeam> } = {}) {
  const source = options.original ? (kind === 'compact' ? ORIGINAL_COMPACT : ORIGINAL_COST) : readFileSync(PATHS[kind], 'utf8');
  const imports: string[] = [], io: string[] = [], loaded: string[] = [];
  const denyIo = (name: string): never => { io.push(name); throw new UnexpectedIo(`UNEXPECTED_IO:${name}`); };
  const requireExact = (name: string) => {
    loaded.push(name);
    if (name === 'react') return options.hooks?.react ?? React;
    if (name === 'react/jsx-runtime') return nativeJsx;
    if (kind === 'compact' && name === './compact-summary.css') return Object.freeze({});
    imports.push(name);
    throw new UnexpectedImport(`UNEXPECTED_IMPORT:${kind}:${name}`);
  };
  const globals: Record<string, any> = {
    fetch: () => denyIo('fetch'),
    setTimeout: () => denyIo('setTimeout'), clearTimeout: () => denyIo('clearTimeout'),
    setInterval: () => denyIo('setInterval'), clearInterval: () => denyIo('clearInterval'),
    URL: Object.freeze({ createObjectURL: () => denyIo('URL.createObjectURL'), revokeObjectURL: () => denyIo('URL.revokeObjectURL') }),
    Blob: function () { return denyIo('Blob'); },
    XMLHttpRequest: function () { return denyIo('XMLHttpRequest'); },
    WebSocket: function () { return denyIo('WebSocket'); },
    console: Object.freeze({ error: (...args: any[]) => { throw new Error(`VM_CONSOLE_ERROR:${args.join(' ')}`); }, warn: (...args: any[]) => { throw new Error(`VM_CONSOLE_WARN:${args.join(' ')}`); } }),
  };
  for (const name of ['process', 'Buffer', 'window', 'document', 'HTMLDetailsElement']) {
    if (options.seam && name in options.seam.globals) globals[name] = options.seam.globals[name];
    // Contextify can turn a throwing global getter into ReferenceError during
    // identifier lookup. A value proxy records access and propagates the exact
    // independent IO error instead, without exposing any host IO object.
    else globals[name] = new Proxy(function ClosedIoBoundary() { return denyIo(name); }, {
      get: (_target, property) => denyIo(`${name}.${String(property)}`),
      apply: () => denyIo(name), construct: () => denyIo(name),
    });
  }
  const context = vm.createContext(globals, { codeGeneration: { strings: false, wasm: false } });
  function execute(text: string, filename: string): any {
    const compiled = ts.transpileModule(text, {
      fileName: filename, reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    assert.equal((compiled.diagnostics ?? []).filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, `valid TSX: ${filename}`);
    const module = { exports: {} };
    const wrapper = new vm.Script(`(function(require,module,exports){\n${compiled.outputText}\n})`, { filename }).runInContext(context, { timeout: 2000 });
    wrapper(requireExact, module, module.exports);
    return module.exports;
  }
  const exports = execute(source, options.original ? `${kind}-original-literal.tsx` : PATHS[kind]);
  return {
    exports, imports, io, loaded,
    probe: (text: string) => execute(text, 'closed-loader-negative.ts'),
    assertClosed() { assert.deepEqual(imports, [], 'unexpected imports cannot be swallowed'); assert.deepEqual(io, [], 'unexpected IO cannot be swallowed'); },
  };
}

/** Explicit root-only hooks fixture. Descendant details still execute in native
 * React SSR, so a detail throw is not hidden by a synthetic tree walker. */
class HookFixture {
  private cursor = 0;
  private slots: Array<{ tag: string; value?: any; deps?: readonly any[]; effect?: () => any; cleanup?: () => void }> = [];
  private pending = new Set<number>();
  private previousSize?: number;
  readonly updates: Array<{ index: number; value: any }> = [];
  readonly react = {
    ...React,
    useId: () => this.take('id', () => 'fixture-summary-id').value,
    useState: (initial: any) => {
      const index = this.cursor;
      const slot = this.take('state', () => typeof initial === 'function' ? initial() : initial);
      return [slot.value, (change: any) => {
        slot.value = typeof change === 'function' ? change(slot.value) : change;
        this.updates.push({ index, value: slot.value });
      }];
    },
    useRef: (initial: any) => this.take('ref', () => ({ current: initial })).value,
    useEffect: (effect: () => any, deps?: readonly any[]) => {
      const index = this.cursor;
      const slot = this.take('effect');
      const changed = !slot.deps || !deps || deps.length !== slot.deps.length || deps.some((value, i) => !Object.is(value, slot.deps![i]));
      if (changed) { slot.effect = effect; slot.deps = deps?.slice(); this.pending.add(index); }
    },
  };
  private take(tag: string, init?: () => any) {
    const index = this.cursor++;
    let slot = this.slots[index];
    if (!slot) { slot = { tag, value: init?.() }; this.slots[index] = slot; }
    assert.equal(slot.tag, tag, `stable fixture hook order at ${index}`);
    return slot;
  }
  render(component: Component, props: any) {
    this.cursor = 0;
    const tree = component(props);
    if (this.previousSize !== undefined) assert.equal(this.cursor, this.previousSize, 'stable hook count');
    this.previousSize = this.cursor;
    return tree;
  }
  flushEffects() {
    for (const index of this.pending) {
      const slot = this.slots[index]; slot.cleanup?.();
      const cleanup = slot.effect!(); slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
    }
    this.pending.clear();
  }
  cleanup() { for (const slot of this.slots) { slot.cleanup?.(); slot.cleanup = undefined; } }
  stateValues() { return this.slots.filter(slot => slot.tag === 'state').map(slot => slot.value); }
}

function elements(tree: React.ReactNode): Element[] {
  const result: Element[] = [];
  function visit(node: any) {
    if (Array.isArray(node)) { for (const child of node) visit(child); return; }
    if (!React.isValidElement(node)) return;
    result.push(node as Element);
    visit((node.props as any).children);
  }
  visit(tree);
  return result;
}
function one(tree: React.ReactNode, predicate: (element: Element) => boolean, label: string): Element {
  const found = elements(tree).filter(predicate);
  assert.equal(found.length, 1, `one ${label}`);
  return found[0];
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (React.isValidElement(tree)) return text((tree.props as any).children);
  return tree === null || tree === undefined || typeof tree === 'boolean' ? '' : String(tree);
}
function siblingKeys(tree: any) {
  if (Array.isArray(tree)) {
    const keyed = tree.filter(React.isValidElement).filter((element: Element) => element.key !== null).map((element: Element) => element.key);
    assert.equal(new Set(keyed).size, keyed.length, 'unique explicit React keys in each sibling array');
    tree.forEach(siblingKeys);
  } else if (React.isValidElement(tree)) siblingKeys((tree.props as any).children);
}
function htmlWithoutWarnings(tree: React.ReactNode): string {
  const warnings: string[] = [], original = console.error;
  console.error = (...args: any[]) => { warnings.push(args.map(String).join(' ')); };
  try {
    const html = nativeHtml(tree);
    assert.deepEqual(warnings, [], 'native ReactDOM emits no key/render warnings');
    return html;
  } finally { console.error = original; }
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !React.isValidElement(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function summaryFixture() {
  const mounts: Array<{ id: string; metric: any }> = [], calls: Array<{ metric: any; field: string }> = [];
  const classCalls: Array<{ metric: any; field: string }> = [], zeroCalls: any[] = [], selected: string[] = [];
  function RealDetailProbe({ id, metric }: any) {
    mounts.push({ id, metric });
    const [nativeState] = React.useState(`detail-native:${id}`);
    return React.createElement('article', { 'data-real-detail-probe': id }, `${nativeState}:${metric?.income ?? 'pending'}`);
  }
  const metric = (income: number | null, cost: number | null, margin: number | null, marginPct: number | null, afterPersonal: number | null, afterPersonalMarginPct: number | null) =>
    deepFreeze({ income, cost, margin, marginPct, afterPersonal, afterPersonalMarginPct });
  const rootMetric = metric(110.25, 72, 17.4, 31.234, -4.2, -9.876); // supplied margin intentionally not income-cost
  const zeroMetric = metric(0, 0, 0, null, 0, null);
  const negativeMetric = metric(-120, -7.5, -9, -25.4, -14, -41.5);
  const childMetric = metric(31, null, null, null, null, null), grandMetric = metric(-3, 0, -3, 100, -3, 100);
  const make = (id: string, label: string, rowMetric: any, extra: any = {}) => ({
    id, label, metric: rowMetric, detail: React.createElement(RealDetailProbe, { id: label, metric: rowMetric }), ...extra,
  });
  const grand = make('leaf', 'Nested leaf', grandMetric);
  const branch = make('branch', 'Nested branch', childMetric, { subgroups: [grand], onSelect: () => selected.push('branch') });
  const sibling = make('sibling', 'Nested sibling', negativeMetric);
  const installation = make('INSTALACIONES_PROYECTOS', 'Installation root', rootMetric, { subgroups: [branch, sibling], onSelect: () => selected.push('root') });
  const otherBranch = make('branch', 'Other branch same local id', zeroMetric);
  const other = make('OTHER', 'Other root', rootMetric, { subgroups: [otherBranch] });
  const rows = deepFreeze([installation, make('ZERO', 'Zero root', zeroMetric), make('CREDIT', 'Negative root', negativeMetric),
    make('NULL', 'Null metric root', null), make('UNDEFINED', 'Undefined metric root', undefined), make('TOTAL', 'Total root', rootMetric, { total: true }), other]);
  const props = {
    rows, label: 'Offline supplied metrics',
    value: (rowMetric: any, field: string) => {
      calls.push({ metric: rowMetric, field });
      return rowMetric === null ? 'METRIC_NULL' : rowMetric === undefined ? 'METRIC_UNDEFINED' : rowMetric[field] === null ? 'FIELD_NULL' : String(rowMetric[field]);
    },
    classForValue: (rowMetric: any, field: string) => { classCalls.push({ metric: rowMetric, field }); return `supplied-${field}`; },
    zero: (rowMetric: any) => { zeroCalls.push(rowMetric); return rowMetric === zeroMetric; },
  };
  return {
    rows, props, mounts, calls, classCalls, zeroCalls, selected, installation, branch, grand, sibling, other, otherBranch,
    rootMetric, zeroMetric, negativeMetric, childMetric, grandMetric,
    reset() { mounts.length = calls.length = classCalls.length = zeroCalls.length = 0; },
  };
}
function bodyRows(tree: React.ReactNode): Element[] {
  return elements(one(tree, e => e.type === 'tbody', 'summary tbody').props.children).filter(e => e.type === 'tr');
}
function metricRows(tree: React.ReactNode): Element[] { return bodyRows(tree).filter(e => e.props.className?.includes('compact-summary-row')); }
function detailRow(tree: React.ReactNode, id: string): Element {
  return one(tree, e => e.type === 'tr' && e.props['data-summary-detail'] === id, `detail row ${id}`);
}
function toggle(tree: React.ReactNode, label: string) {
  return one(tree, e => e.type === 'button' && e.props['aria-label'] === `Ver detalle de ${label}`, `toggle ${label}`);
}
function suppliedOrder(tree: React.ReactNode, expected: any[], fixture: ReturnType<typeof summaryFixture>) {
  assert.equal(metricRows(tree).length, expected.length);
  assert.equal(fixture.calls.length, expected.length * FIELDS.length);
  assert.equal(fixture.classCalls.length, fixture.calls.length);
  assert.equal(fixture.zeroCalls.length, expected.length);
  expected.forEach((row, index) => {
    const actual = metricRows(tree)[index];
    assert.equal(text(one(actual, e => e.type === 'th', 'row heading').props.children).replace(/\s+/g, ' ').trim(), row.label);
    assert.strictEqual(fixture.zeroCalls[index], row.metric);
    const cells = elements(actual).filter(e => e.type === 'td');
    assert.deepEqual(cells.map(cell => cell.props['data-summary-field']), [...FIELDS]);
    FIELDS.forEach((field, fieldIndex) => {
      const call = fixture.calls[index * FIELDS.length + fieldIndex];
      assert.strictEqual(call.metric, row.metric, 'formatter receives exact metric, including null/undefined');
      assert.equal(call.field, field);
      assert.strictEqual(fixture.classCalls[index * FIELDS.length + fieldIndex].metric, row.metric);
      assert.equal(fixture.classCalls[index * FIELDS.length + fieldIndex].field, field);
      const expectedValue = row.metric === null ? 'METRIC_NULL' : row.metric === undefined ? 'METRIC_UNDEFINED' : row.metric[field] === null ? 'FIELD_NULL' : String(row.metric[field]);
      assert.equal(cells[fieldIndex].props.children, expectedValue, 'supplied numeric/null value is not recomputed or normalized');
    });
  });
}
function uniqueIdsAndOpenTargets(tree: React.ReactNode) {
  const all = elements(tree), ids = all.filter(e => e.props.id).map(e => e.props.id);
  assert.equal(new Set(ids).size, ids.length, 'unique mounted IDs');
  for (const button of all.filter(e => e.type === 'button' && e.props['aria-expanded'] === true)) {
    const targets = String(button.props['aria-controls']).split(' ').filter(Boolean);
    assert.ok(targets.length > 0);
    for (const id of targets) {
      const target = one(tree, e => e.props.id === id, `open aria-controls target ${id}`);
      assert.notEqual(target.props.hidden, true, 'expanded mounted control targets are visible');
    }
  }
  siblingKeys(tree);
}
function assertDetailIdentity(tree: React.ReactNode, row: any, mounted: boolean) {
  const detail = detailRow(tree, row.id);
  const cell = one(detail, e => e.type === 'td', 'detail cell');
  assert.equal(cell.props.colSpan, 7);
  assert.strictEqual(cell.props.children, mounted ? row.detail : null, 'exact supplied React detail reference, or no mounted children');
  assert.equal(detail.props.hidden, !mounted);
}

test('closed VM: only exact React/JSX/CSS imports; import and IO violations survive independent catches', () => {
  const harness = closedVm('compact');
  assert.deepEqual(harness.loaded, ['react/jsx-runtime', 'react', './compact-summary.css']);
  harness.assertClosed();
  for (const spec of ['node:fs', 'fs', 'node:net', '@/lib/prisma', './unexpected', 'react-dom/server', './compact-summary.css?x']) {
    const isolated = closedVm('cost');
    assert.throws(() => isolated.probe(`require(${JSON.stringify(spec)});`), error => error instanceof UnexpectedImport);
    assert.deepEqual(isolated.imports, [spec]);
    assert.deepEqual(isolated.io, []);
    assert.throws(() => isolated.assertClosed(), /unexpected imports/);
  }
  const swallowedImport = closedVm('compact');
  swallowedImport.probe('try { require("node:fs"); } catch {}');
  assert.throws(() => swallowedImport.assertClosed(), /unexpected imports/);
  const swallowedIo = closedVm('cost');
  swallowedIo.probe('try { fetch("https://not-executed.invalid/"); } catch {}');
  assert.deepEqual(swallowedIo.imports, []);
  assert.deepEqual(swallowedIo.io, ['fetch']);
  assert.throws(() => swallowedIo.assertClosed(), /unexpected IO/);
  for (const expression of ['process.env', 'document.createElement("a")', 'setTimeout(() => {}, 1)', 'URL.createObjectURL(null)', 'new Blob([])']) {
    const isolated = closedVm('cost');
    assert.throws(() => isolated.probe(expression), error => error instanceof UnexpectedIo);
    assert.equal(isolated.io.length, 1); assert.deepEqual(isolated.imports, []);
  }
});

test('Compact native SSR: omitted/default false preserves complete original hidden details and subgroups for other consumers', () => {
  const data = summaryFixture(), before = JSON.stringify(data.rows);
  const original = closedVm('compact', { original: true }), candidate = closedVm('compact');
  const expectedRows = [data.installation, data.branch, data.grand, data.sibling, ...data.rows.slice(1, -1), data.other, data.otherBranch];
  const baseline = htmlWithoutWarnings(React.createElement(original.exports.default, data.props));
  assert.equal(data.mounts.length, expectedRows.length, 'original actually mounts hidden detail components');
  suppliedOrderFromCalls(expectedRows, data);
  for (const explicit of [undefined, false]) {
    data.reset();
    const props = explicit === undefined ? data.props : { ...data.props, deferDetails: false };
    const actual = htmlWithoutWarnings(React.createElement(candidate.exports.default, props));
    assert.equal(actual, baseline, 'full native SSR equals fixed original');
    assert.equal(data.mounts.length, expectedRows.length);
    suppliedOrderFromCalls(expectedRows, data);
    assert.match(actual, /data-summary-subgroup="branch"/);
    assert.match(actual, /hidden="" data-summary-detail=/);
    assert.match(actual, /data-personal-scope/);
  }
  assert.equal(JSON.stringify(data.rows), before); original.assertClosed(); candidate.assertClosed();
});
function suppliedOrderFromCalls(expected: any[], fixture: ReturnType<typeof summaryFixture>) {
  assert.equal(fixture.calls.length, expected.length * FIELDS.length);
  expected.forEach((row, index) => FIELDS.forEach((field, fieldIndex) => {
    assert.strictEqual(fixture.calls[index * FIELDS.length + fieldIndex].metric, row.metric);
    assert.equal(fixture.calls[index * FIELDS.length + fieldIndex].field, field);
  }));
}

test('Compact native SSR opt-in: roots/null/zero/negative retained, empty hidden shells but zero detail or subgroup formatting mounts', () => {
  const data = summaryFixture(), before = JSON.stringify(data.rows), harness = closedVm('compact');
  const html = htmlWithoutWarnings(React.createElement(harness.exports.default, { ...data.props, deferDetails: true }));
  assert.equal(data.mounts.length, 0);
  suppliedOrderFromCalls(data.rows, data);
  assert.equal(data.classCalls.length, data.rows.length * 6);
  assert.equal(data.zeroCalls.length, data.rows.length);
  assert.doesNotMatch(html, /data-real-detail-probe|data-summary-subgroup|Nested branch|Nested leaf|Other branch same local id/);
  assert.equal((html.match(/data-summary-detail=/g) ?? []).length, data.rows.length);
  assert.equal((html.match(/hidden="" data-summary-detail=/g) ?? []).length, data.rows.length);
  assert.equal((html.match(/<td colSpan="7"><\/td>/g) ?? []).length, data.rows.length);
  for (const heading of HEADINGS) assert.ok(html.includes(heading));
  for (const literal of ['110.25', '17.4', '-4.2', '-120', '-7.5', 'METRIC_NULL', 'METRIC_UNDEFINED', 'FIELD_NULL']) assert.ok(html.includes(literal), literal);
  assert.match(html, /compact-summary-zero/);
  assert.match(html, /compact-summary-total/);
  assert.equal(JSON.stringify(data.rows), before); harness.assertClosed();
});

test('Compact interaction fixture: root then nested open, references/order/ARIA/keys; close unmounts while expanded state survives reopening', () => {
  const hooks = new HookFixture(), harness = closedVm('compact', { hooks }), originalHooks = new HookFixture();
  const original = closedVm('compact', { original: true, hooks: originalHooks }), data = summaryFixture();
  const props = { ...data.props, deferDetails: true }, before = JSON.stringify(data.rows);
  const render = () => { data.reset(); return hooks.render(harness.exports.default, props); };
  let tree = render();
  suppliedOrder(tree, data.rows, data); uniqueIdsAndOpenTargets(tree);
  for (const row of data.rows) assertDetailIdentity(tree, row, false);
  assert.equal(toggle(tree, data.installation.label).props['aria-expanded'], false);
  const absentSubgroupTarget = String(toggle(tree, data.installation.label).props['aria-controls']).split(' ').find(id => id.endsWith('/branch-row'));
  assert.ok(absentSubgroupTarget); assert.equal(elements(tree).some(e => e.props.id === absentSubgroupTarget), false, 'closed controls may refer to a not-yet-mounted child; no false visible target claim');
  htmlWithoutWarnings(tree); assert.deepEqual(data.mounts, []);
  one(tree, e => e.type === 'button' && e.props.title === `Filtrar documentos de ${data.installation.label}`, 'select root').props.onClick();
  assert.deepEqual(data.selected, ['root']); assert.equal(toggle(tree, data.installation.label).props['aria-expanded'], false);
  toggle(tree, data.installation.label).props.onClick();
  tree = render();
  const firstOpenOrder = [data.installation, data.branch, data.sibling, ...data.rows.slice(1)];
  suppliedOrder(tree, firstOpenOrder, data); uniqueIdsAndOpenTargets(tree);
  assertDetailIdentity(tree, data.installation, true); assertDetailIdentity(tree, data.branch, false); assertDetailIdentity(tree, data.sibling, false);
  assert.equal(elements(tree).some(e => e.props['data-summary-subgroup'] === 'leaf'), false);
  const branchRow = one(tree, e => e.type === 'tr' && e.props['data-summary-subgroup'] === 'branch', 'visible branch');
  assert.equal(branchRow.props.hidden, undefined); assert.equal(branchRow.props['data-summary-parent'], data.installation.id);
  assert.equal(branchRow.props['data-installation-subgroup'], 'branch');
  assert.equal(one(branchRow, e => e.type === 'th', 'branch padding').props.style.paddingLeft, 28);
  htmlWithoutWarnings(tree); assert.deepEqual(data.mounts.map(m => m.id), [data.installation.label]); assert.strictEqual(data.mounts[0].metric, data.rootMetric);
  toggle(tree, data.branch.label).props.onClick();
  tree = render();
  const nestedOrder = [data.installation, data.branch, data.grand, data.sibling, ...data.rows.slice(1)];
  suppliedOrder(tree, nestedOrder, data); uniqueIdsAndOpenTargets(tree);
  assertDetailIdentity(tree, data.installation, true); assertDetailIdentity(tree, data.branch, true); assertDetailIdentity(tree, data.grand, false);
  const grandRow = one(tree, e => e.type === 'tr' && e.props['data-summary-subgroup'] === 'leaf', 'visible grandchild');
  assert.equal(grandRow.props['data-summary-parent'], 'branch'); assert.equal(grandRow.props['data-installation-subgroup'], 'leaf');
  assert.equal(one(grandRow, e => e.type === 'th', 'grandchild padding').props.style.paddingLeft, 44);
  htmlWithoutWarnings(tree); assert.deepEqual(data.mounts.map(m => m.id), [data.installation.label, data.branch.label]); assert.strictEqual(data.mounts[1].metric, data.childMetric);
  // Fixed original receives the same real callback sequence. Visible rows match
  // completely even though the original also contains hidden descendant rows.
  data.reset();
  let oldTree = originalHooks.render(original.exports.default, data.props);
  toggle(oldTree, data.installation.label).props.onClick(); oldTree = originalHooks.render(original.exports.default, data.props);
  toggle(oldTree, data.branch.label).props.onClick(); oldTree = originalHooks.render(original.exports.default, data.props);
  const visibleOriginal = bodyRows(oldTree).filter(row => row.props.hidden !== true).map(nativeHtml);
  const visibleCandidate = bodyRows(tree).filter(row => row.props.hidden !== true).map(nativeHtml);
  assert.deepEqual(visibleCandidate, visibleOriginal, 'all visible row/detail markup equals original, same IDs, values, classes and order');
  toggle(tree, data.branch.label).props.onClick(); tree = render();
  suppliedOrder(tree, firstOpenOrder, data); assertDetailIdentity(tree, data.branch, false);
  assert.equal(elements(tree).some(e => e.props['data-summary-subgroup'] === 'leaf'), false);
  toggle(tree, data.branch.label).props.onClick(); tree = render();
  toggle(tree, data.installation.label).props.onClick(); tree = render();
  suppliedOrder(tree, data.rows, data); uniqueIdsAndOpenTargets(tree);
  assert.equal(elements(tree).some(e => e.props['data-summary-subgroup']), false);
  for (const row of data.rows) assertDetailIdentity(tree, row, false);
  htmlWithoutWarnings(tree); assert.deepEqual(data.mounts, []);
  assert.equal(hooks.stateValues()[0][`${data.installation.id}/branch`], true, 'nested expanded map retains state, despite absent visible descendants');
  toggle(tree, data.installation.label).props.onClick(); tree = render();
  suppliedOrder(tree, nestedOrder, data); uniqueIdsAndOpenTargets(tree);
  assertDetailIdentity(tree, data.branch, true); assert.equal(toggle(tree, data.branch.label).props['aria-expanded'], true);
  // Reused local subgroup ID under another root has a distinct full-path key/ID.
  toggle(tree, data.other.label).props.onClick(); tree = render();
  uniqueIdsAndOpenTargets(tree);
  const branches = elements(tree).filter(e => e.type === 'tr' && e.props['data-summary-subgroup'] === 'branch');
  assert.equal(branches.length, 2); assert.notEqual(branches[0].props.id, branches[1].props.id);
  const fragments = elements(tree).filter(e => e.type === React.Fragment && e.key !== null);
  assert.equal(new Set(fragments.map(e => e.key)).size, fragments.length, 'row fragments have globally unique full-path keys in this fixture');
  htmlWithoutWarnings(tree);
  assert.equal(JSON.stringify(data.rows), before); harness.assertClosed(); original.assertClosed();
});

test('Compact fixture supports personalNote false and no-detail/no-subgroup rows without invented controls', () => {
  const hooks = new HookFixture(), harness = closedVm('compact', { hooks });
  const data = summaryFixture(), props = { ...data.props, personalNote: false, deferDetails: true, rows: [{ id: 'PLAIN', label: 'Plain', metric: data.zeroMetric }] };
  const tree = hooks.render(harness.exports.default, props);
  assert.equal(elements(tree).filter(e => e.type === 'button').length, 0);
  assert.equal(bodyRows(tree).length, 1); assert.equal(elements(tree).some(e => 'data-personal-scope' in e.props), false);
  assert.doesNotMatch(htmlWithoutWarnings(tree), /data-summary-detail|data-personal-scope/); harness.assertClosed();
});

test('Compact real detail/formatter failures propagate by identity; deferral is not a catch/fake pass', () => {
  const sentinel = new Error('SYNTHETIC_REAL_DETAIL_FAILURE');
  function ThrowingDetail() { throw sentinel; }
  const props = { rows: [{ id: 'THROW', label: 'Throw detail', metric: null, detail: React.createElement(ThrowingDetail) }], label: 'Throw test', value: () => 'pending' };
  for (const original of [true, false]) {
    const harness = closedVm('compact', { original });
    assert.throws(() => nativeHtml(React.createElement(harness.exports.default, props)), error => error === sentinel);
    harness.assertClosed();
  }
  const hooks = new HookFixture(), harness = closedVm('compact', { hooks });
  let tree = hooks.render(harness.exports.default, { ...props, deferDetails: true });
  assert.doesNotMatch(nativeHtml(tree), /ThrowingDetail/);
  toggle(tree, 'Throw detail').props.onClick(); tree = hooks.render(harness.exports.default, { ...props, deferDetails: true });
  assert.throws(() => nativeHtml(tree), error => error === sentinel);
  const formatError = new Error('SYNTHETIC_FORMATTER_FAILURE');
  assert.throws(() => nativeHtml(React.createElement(closedVm('compact').exports.default, { ...props, deferDetails: true, value: () => { throw formatError; } })), error => error === formatError);
  harness.assertClosed();
});

function reviewFixture() {
  const topics = ['ZOOM', 'TELEFONICA'] as const;
  return deepFreeze({
    version: '=SUM(1;2)', sourceLabel: 'Fuente; "doble"\r\nlínea', asOf: '2026-12-25', status: 'PROPUESTA_NO_APLICADA',
    summary: [' +SUM(2;3)', '\uFEFF@referencia', '\t-negativo textual', 'Normal; "comillas"\nlínea', ''],
    months: [
      { month: '2026-11', zoomIncome: 125.5, zoomCostBefore: null, zoomCostProposed: 0, ioAfterBefore: -12.5, ioAfterProposed: -0, consolidatedAfterBefore: -25, consolidatedAfterProposed: null, note: 'Pendiente; "sin cierre"\r\ncon salto' },
      { month: '2026-12', zoomIncome: null, zoomCostBefore: -7.25, zoomCostProposed: null, ioAfterBefore: 0, ioAfterProposed: null, consolidatedAfterBefore: null, consolidatedAfterProposed: -5, note: '\uFEFF =hipótesis' },
    ],
    invoices: Array.from({ length: 57 }, (_, index) => ({
      topic: index < 31 ? topics[0] : topics[1], provider: index === 0 ? '=Proveedor; "doble"' : `Provider ${index}`,
      number: index === 0 ? '+Factura' : `INV-${String(index).padStart(3, '0')}`, date: index === 0 ? '-fecha' : '2026-11-25',
      client: index === 0 ? '@Cliente' : `Business ${index}`,
      base: index === 0 ? -12.5 : index === 1 ? null : index === 2 ? 0 : index + 0.25,
      currentBlock: index === 0 ? ' \uFEFF=Bloque' : 'IO_TELECOM', proposedBlock: 'DRAXTON_RECURRENTE',
      evidence: index === 0 ? 'Evidencia; "literal"\r\nsegunda línea' : `Evidence ${index}`, state: index % 3 === 0 ? 'PENDIENTE' : index % 3 === 1 ? 'ACREDITADO' : 'PROPUESTO',
    })),
    pending: ['-pendiente textual', 'No significa cero', ' @sin aplicar'],
  });
}

/** DOM boundary only: refs, location/hash listeners and details.open/scroll.
 * Clicking a real anchor does NOT fabricate a hashchange. The test explicitly
 * delivers the documented native-toggle seam after openReviewAnchor, including
 * repeated clicks while location.hash is unchanged. No jsdom is installed. */
function anchorSeam(initialHash = '') {
  const listeners = new Map<string, Set<() => void>>(), trace: any[] = [];
  class DetailsNode {
    open = false;
    scrollIntoView(options: any) { trace.push(['scroll', JSON.parse(JSON.stringify(options))]); }
  }
  const node = new DetailsNode(), location = { hash: initialHash };
  const globals = {
    HTMLDetailsElement: DetailsNode,
    window: {
      location,
      addEventListener(name: string, callback: () => void) {
        assert.equal(name, 'hashchange'); trace.push(['add', name]);
        if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(callback);
      },
      removeEventListener(name: string, callback: () => void) { assert.equal(name, 'hashchange'); trace.push(['remove', name]); listeners.get(name)?.delete(callback); },
    },
    document: { getElementById(id: string) { assert.equal(id, 'revision-costes'); trace.push(['get', id]); return node; } },
  };
  return {
    globals, node, trace, location,
    attach(tree: React.ReactNode) { const panel = one(tree, e => e.type === 'details' && e.props.id === 'revision-costes', 'cost ref panel'); panel.props.ref.current = node; },
    hashchange(hash: string) { location.hash = hash; for (const callback of listeners.get('hashchange') ?? []) callback(); },
    listenerCount() { return listeners.get('hashchange')?.size ?? 0; },
  };
}
function costTree(hooks: HookFixture, harness: ReturnType<typeof closedVm>, review: any, deferBody = true) {
  return hooks.render(harness.exports.default, { review, deferBody });
}
function costToggle(tree: React.ReactNode, seam: ReturnType<typeof anchorSeam>, open: boolean) {
  seam.node.open = open;
  one(tree, e => e.type === 'details' && e.props.id === 'revision-costes', 'cost toggle panel').props.onToggle({ currentTarget: seam.node });
}
function inventoryRows(tree: React.ReactNode) {
  const table = one(tree, e => e.type === 'table' && e.props['aria-label'] === 'Inventario de facturas de la propuesta', 'inventory');
  return elements(one(table, e => e.type === 'tbody', 'inventory tbody')).filter(e => e.type === 'tr');
}
function pageButton(tree: React.ReactNode, label: string) { return one(tree, e => e.type === 'button' && text(e.props.children) === label, `page button ${label}`); }
function setTopic(tree: React.ReactNode, topic: string) { one(tree, e => e.type === 'select', 'topic selector').props.onChange({ target: { value: topic } }); }
function inventoryAssert(tree: React.ReactNode, expected: any[], count: number, page: number, pages: number) {
  const rows = inventoryRows(tree);
  assert.equal(rows.length, expected.length || 1);
  if (!expected.length) assert.equal(text(rows[0]), 'Sin facturas en este tema.');
  expected.forEach((invoice, index) => {
    const cells = elements(rows[index]).filter(e => e.type === 'td' || e.type === 'th');
    assert.equal(cells.length, 10);
    assert.equal(text(cells[1]), invoice.provider); assert.equal(text(cells[2]), invoice.number);
    assert.equal(text(cells[3]), invoice.date); assert.equal(text(cells[4]), invoice.client);
    const money = invoice.base === null || !Number.isFinite(invoice.base) ? 'pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(invoice.base);
    assert.equal(text(cells[5]), money); assert.equal(text(cells[6]), invoice.currentBlock);
    assert.equal(text(cells[7]), invoice.proposedBlock); assert.equal(text(cells[8]), invoice.evidence); assert.equal(text(cells[9]), invoice.state);
  });
  assert.ok(text(tree).includes(`${count} facturas · página ${page} de ${pages}`));
  assert.equal(pageButton(tree, 'Anterior').props.disabled, page === 1);
  assert.equal(pageButton(tree, 'Siguiente').props.disabled, page === pages);
  siblingKeys(tree); htmlWithoutWarnings(tree);
}

test('CostReview native SSR: omitted/default false preserves exact original full historical body for legacy consumers', () => {
  const review = reviewFixture(), before = JSON.stringify(review), original = closedVm('cost', { original: true }), candidate = closedVm('cost');
  const baseline = htmlWithoutWarnings(React.createElement(original.exports.default, { review }));
  for (const props of [{ review }, { review, deferBody: false }]) {
    const actual = htmlWithoutWarnings(React.createElement(candidate.exports.default, props));
    assert.equal(actual, baseline);
    assert.equal((actual.match(/<table /g) ?? []).length, 2);
    assert.match(actual, /ARCHIVO HISTÓRICO · NO VIGENTE/); assert.match(actual, /Exportar CSV/);
    assert.match(actual, /57 facturas · página 1 de 3/);
    assert.match(actual, /pendiente/);
  }
  assert.equal(JSON.stringify(review), before); original.assertClosed(); candidate.assertClosed();
});

test('CostReview native SSR opt-in: historical summary/anchor retained; no historical tables, body or CSV button while closed', () => {
  const review = reviewFixture(), harness = closedVm('cost');
  const html = htmlWithoutWarnings(React.createElement(harness.exports.default, { review, deferBody: true }));
  assert.equal(html, '<details id="revision-costes" class="panel"><summary><strong>Archivo de revisión PR17 · superado por PR18</strong></summary></details>');
  assert.doesNotMatch(html, /<table|<select|<button|Exportar CSV|ARCHIVO HISTÓRICO|INV-|Fuente;/);
  assert.equal(nativeHtml(React.createElement(harness.exports.CostReviewLink)), '<a href="#revision-costes">Revisión de costes</a>');
  harness.assertClosed();
});

test('CostReview toggle fixture: open body equals original; original filtering/paging and retained state/body after close', () => {
  const review = reviewFixture(), before = JSON.stringify(review), hooks = new HookFixture(), seam = anchorSeam();
  const harness = closedVm('cost', { hooks, seam }), oldHooks = new HookFixture();
  const original = closedVm('cost', { original: true, hooks: oldHooks });
  let tree = costTree(hooks, harness, review);
  seam.attach(tree); hooks.flushEffects(); assert.equal(seam.listenerCount(), 1);
  assert.equal(seam.node.open, false); assert.equal(elements(tree).filter(e => e.type === 'table').length, 0);
  costToggle(tree, seam, false); tree = costTree(hooks, harness, review);
  assert.equal(elements(tree).filter(e => e.type === 'table').length, 0, 'a close event must not activate unopened body');
  costToggle(tree, seam, true); tree = costTree(hooks, harness, review);
  let oldTree = costTree(oldHooks, original, review, false);
  const equivalent = () => assert.equal(htmlWithoutWarnings(tree), htmlWithoutWarnings(oldTree), 'complete opened body equals independently embedded original');
  equivalent(); inventoryAssert(tree, review.invoices.slice(0, 25), 57, 1, 3);
  const monthly = one(tree, e => e.type === 'table' && e.props['aria-label'] === 'Comparativa mensual de propuesta no aplicada', 'month comparison');
  const monthRows = elements(one(monthly, e => e.type === 'tbody', 'monthly tbody')).filter(e => e.type === 'tr');
  assert.equal(monthRows.length, review.months.length);
  review.months.forEach((row: any, index: number) => {
    const cells = elements(monthRows[index]).filter(e => e.type === 'td');
    MONTH_FIELDS.forEach((field, i) => assert.equal(text(cells[i]), row[field] === null ? 'pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(row[field])));
    assert.equal(text(cells[7]), row.note);
  });
  for (const expected of [review.invoices.slice(25, 50), review.invoices.slice(50)]) {
    pageButton(tree, 'Siguiente').props.onClick(); pageButton(oldTree, 'Siguiente').props.onClick();
    tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
    equivalent(); inventoryAssert(tree, expected, 57, expected.length === 25 ? 2 : 3, 3);
  }
  pageButton(tree, 'Anterior').props.onClick(); pageButton(oldTree, 'Anterior').props.onClick();
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  equivalent(); inventoryAssert(tree, review.invoices.slice(25, 50), 57, 2, 3);
  setTopic(tree, 'TELEFONICA'); setTopic(oldTree, 'TELEFONICA');
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  const telephone = review.invoices.filter(row => row.topic === 'TELEFONICA');
  equivalent(); inventoryAssert(tree, telephone.slice(0, 25), 26, 1, 2);
  assert.equal(one(tree, e => e.type === 'select', 'selected topic').props.value, 'TELEFONICA');
  pageButton(tree, 'Siguiente').props.onClick(); pageButton(oldTree, 'Siguiente').props.onClick();
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  equivalent(); inventoryAssert(tree, telephone.slice(25), 26, 2, 2);
  const stateBeforeClose = hooks.stateValues().slice(), htmlBeforeClose = htmlWithoutWarnings(tree);
  costToggle(tree, seam, false); tree = costTree(hooks, harness, review);
  assert.equal(seam.node.open, false); assert.equal(htmlWithoutWarnings(tree), htmlBeforeClose, 'body remains present after close');
  assert.deepEqual(hooks.stateValues(), stateBeforeClose, 'topic/page/opened retained after close');
  assert.equal(elements(tree).filter(e => e.type === 'table').length, 2);
  costToggle(tree, seam, true); tree = costTree(hooks, harness, review);
  assert.deepEqual(hooks.stateValues(), stateBeforeClose); equivalent(); inventoryAssert(tree, telephone.slice(25), 26, 2, 2);
  setTopic(tree, 'CLASIFICACION'); setTopic(oldTree, 'CLASIFICACION');
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  equivalent(); inventoryAssert(tree, [], 0, 1, 1);
  setTopic(tree, 'ZOOM'); setTopic(oldTree, 'ZOOM');
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  equivalent(); inventoryAssert(tree, review.invoices.slice(0, 25), 31, 1, 2);
  setTopic(tree, 'TODOS'); setTopic(oldTree, 'TODOS');
  tree = costTree(hooks, harness, review); oldTree = costTree(oldHooks, original, review, false);
  equivalent(); inventoryAssert(tree, review.invoices.slice(0, 25), 57, 1, 3);
  assert.equal(typeof one(tree, e => e.type === 'button' && text(e).startsWith('Exportar CSV'), 'unexecuted CSV button').props.onClick, 'function');
  hooks.cleanup(); assert.equal(seam.listenerCount(), 0);
  assert.equal(JSON.stringify(review), before); harness.assertClosed(); original.assertClosed();
});

test('CostReview hash/ref/effect fixture: initial hash, hashchange, repeated same-hash link toggle, cleanup and version dependency', () => {
  const review = reviewFixture();
  for (const initialHash of ['#revision-costes', '#otro']) {
    const hooks = new HookFixture(), seam = anchorSeam(initialHash), harness = closedVm('cost', { hooks, seam });
    let tree = costTree(hooks, harness, review);
    assert.equal(elements(tree).filter(e => e.type === 'table').length, 0, 'even initial hash is not read in render/SSR');
    seam.attach(tree); hooks.flushEffects(); tree = costTree(hooks, harness, review);
    assert.equal(seam.node.open, initialHash === '#revision-costes');
    assert.equal(elements(tree).filter(e => e.type === 'table').length, initialHash === '#revision-costes' ? 2 : 0);
    if (initialHash !== '#revision-costes') {
      assert.equal(seam.trace.some(([event]) => event === 'scroll'), false);
      seam.hashchange('#revision-costes'); tree = costTree(hooks, harness, review);
      assert.equal(seam.node.open, true); assert.equal(elements(tree).filter(e => e.type === 'table').length, 2);
    }
    assert.deepEqual(seam.trace.filter(([event]) => event === 'scroll'), [['scroll', { block: 'start' }]]);
    assert.equal(seam.listenerCount(), 1);
    // Same hash stays unchanged: CostReviewLink's REAL click opens the ref node;
    // an explicit native-toggle seam (not invented hashchange) updates opened.
    const link = harness.exports.CostReviewLink();
    for (let attempt = 0; attempt < 2; attempt++) {
      costToggle(tree, seam, false); assert.equal(seam.node.open, false);
      const before = seam.trace.length;
      link.props.onClick(); assert.equal(seam.node.open, true);
      assert.equal(seam.location.hash, '#revision-costes');
      assert.deepEqual(seam.trace.slice(before), [['get', 'revision-costes']], 'anchor click does not fabricate hashchange/scroll');
      costToggle(tree, seam, true); tree = costTree(hooks, harness, review);
      assert.equal(elements(tree).filter(e => e.type === 'table').length, 2);
    }
    const beforeStable = seam.trace.length;
    tree = costTree(hooks, harness, review); seam.attach(tree); hooks.flushEffects();
    assert.equal(seam.trace.length, beforeStable, 'same version does not rerun effect');
    tree = costTree(hooks, harness, { ...review, version: 'new-version' }); seam.attach(tree); hooks.flushEffects();
    assert.deepEqual(seam.trace.slice(beforeStable), [['remove', 'hashchange'], ['scroll', { block: 'start' }], ['add', 'hashchange']]);
    assert.equal(seam.listenerCount(), 1); hooks.cleanup(); assert.equal(seam.listenerCount(), 0);
    harness.assertClosed();
  }
  // A first explicit link click must activate a previously unopened body through
  // the native toggle seam too; retained opened state alone cannot mask a bug.
  const hooks = new HookFixture(), seam = anchorSeam('#revision-costes'), harness = closedVm('cost', { hooks, seam });
  let tree = costTree(hooks, harness, review); seam.attach(tree); // deliberately before effect flush
  harness.exports.CostReviewLink().props.onClick();
  assert.equal(seam.node.open, true); assert.equal(elements(tree).filter(e => e.type === 'table').length, 0);
  costToggle(tree, seam, true); tree = costTree(hooks, harness, review);
  assert.equal(elements(tree).filter(e => e.type === 'table').length, 2); harness.assertClosed(); hooks.cleanup();
});

test('CostReview exported CSV: exact original bytes for all unfiltered invoices; quoting/formulas/null/zero/negative, no download execution', () => {
  const review = reviewFixture(), before = JSON.stringify(review), original = closedVm('cost', { original: true }), harness = closedVm('cost');
  const expected = original.exports.costReviewCsv(review), actual = harness.exports.costReviewCsv(review);
  assert.equal(actual, expected, 'complete CSV byte-for-byte equals independent original function');
  assert.ok(actual.startsWith('\uFEFF')); assert.ok(actual.endsWith('\r\n'));
  assert.ok(actual.includes('"Versión";"\'=SUM(1;2)"\r\n'));
  assert.ok(actual.includes('"Fuente";"Fuente; ""doble""\r\nlínea"\r\n'));
  assert.ok(actual.includes('"Resumen";"\' +SUM(2;3)"\r\n'));
  assert.ok(actual.includes('"Resumen";"\'\uFEFF@referencia"\r\n'));
  assert.ok(actual.includes('"Resumen";"\'\t-negativo textual"\r\n'));
  assert.ok(actual.includes('"2026-11";"125.5";"pendiente";"0";"-12.5";"0";"-25";"pendiente";'));
  assert.ok(actual.includes('"ZOOM";"\'=Proveedor; ""doble""";"\'+Factura";"\'-fecha";"\'@Cliente";"-12.5";"\' \uFEFF=Bloque";"DRAXTON_RECURRENTE";"Evidencia; ""literal""\r\nsegunda línea";"PENDIENTE"'));
  assert.doesNotMatch(actual, /"'-12\.5"|"'0"/);
  for (const invoice of review.invoices.slice(1)) assert.ok(actual.includes(`"${invoice.number}"`), 'CSV includes all pages/topics, not only visible first page');
  const empty = deepFreeze({ ...review, summary: [], months: [], invoices: [], pending: [] });
  assert.equal(harness.exports.costReviewCsv(empty), original.exports.costReviewCsv(empty));
  const edge = deepFreeze({ ...empty, months: [{ ...review.months[0], zoomIncome: Infinity, zoomCostBefore: NaN }], invoices: [{ ...review.invoices[0], provider: '\n\t+formula', base: null }] });
  assert.equal(harness.exports.costReviewCsv(edge), original.exports.costReviewCsv(edge), 'raw CSV numeric nonfinite handling preserved too (UI separately uses pending)');
  assert.equal(JSON.stringify(review), before); original.assertClosed(); harness.assertClosed();
});

test('CostReview real body errors propagate only when mounted; no silent historical body fallback', () => {
  const review = reviewFixture(), sentinel = new Error('SYNTHETIC_REAL_HISTORICAL_BODY_FAILURE');
  const poison = { ...review, months: { map() { throw sentinel; } } };
  for (const original of [true, false]) {
    const harness = closedVm('cost', { original });
    assert.throws(() => nativeHtml(React.createElement(harness.exports.default, { review: poison })), error => error === sentinel);
    harness.assertClosed();
  }
  const hooks = new HookFixture(), seam = anchorSeam(), harness = closedVm('cost', { hooks, seam });
  let tree = costTree(hooks, harness, poison);
  assert.doesNotMatch(nativeHtml(tree), /<table/);
  costToggle(tree, seam, true);
  assert.throws(() => costTree(hooks, harness, poison), error => error === sentinel); harness.assertClosed();
});

test('Fast actual JSX wiring opts in only at the specified Compact and Cost call sites (not a full Fast render claim)', () => {
  const source = readFileSync(PATHS.fast, 'utf8'), ast = ts.createSourceFile(PATHS.fast, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sites: Array<{ name: string; node: ts.JsxSelfClosingElement }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && ts.isIdentifier(node.tagName)) sites.push({ name: node.tagName.text, node });
    ts.forEachChild(node, visit);
  };
  visit(ast);
  for (const [name, prop] of [['CompactBusinessSummary', 'deferDetails'], ['CostReviewPanel', 'deferBody']]) {
    const matches = sites.filter(site => site.name === name); assert.equal(matches.length, 1, `one ${name} call site`);
    const attrs = matches[0].node.attributes.properties.filter(ts.isJsxAttribute).filter(attr => attr.name.getText(ast) === prop);
    assert.equal(attrs.length, 1); assert.equal(attrs[0].initializer, undefined, `${name} opt-in boolean shorthand is true`);
  }
  const invoice = sites.filter(site => site.name === 'InvoiceMissingPanel'); assert.equal(invoice.length, 1);
  assert.deepEqual(invoice[0].node.attributes.properties.map(attr => attr.getText(ast)), ['period={period}', 'compact']);
});
