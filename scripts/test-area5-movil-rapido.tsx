import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ResumenGastos from '../components/area5/ResumenGastos';

// Código real de los dos componentes; sin navegador, sesión, red ni base de datos.
// Los hooks, inputs nativos y respuestas HTTP son dobles. No prueba una cámara real.
const empleado = 'app/empleado/mis-gastos/page.tsx';
const revision = 'components/area5/GastosNominasClient.tsx';
const hoy = new Date().toISOString().slice(0, 10);
const gasto = { id: 'ticket-test', tipo: 'TICKET', fecha: hoy, concepto: 'Comida de visita', categoria: null, proyecto: null, cliente: null,
  comercio: 'Comercio de prueba', cifComercio: null, importe: 12.1, tipoIva: null, importeIva: null, km: null, eurKm: null,
  ocrEstado: 'OK', estado: 'BORRADOR', motivo: null, cierreId: null, tieneAdjunto: true };
type Request = { url: string; method: string; body: any };
const response = (data: any, ok = true) => ({ ok, json: async () => data });
const noNetwork = () => { throw new Error('Red real prohibida en esta prueba'); };
let confirmaciones = 0;
function load(file: string, hooks: any = React, fetchDouble: any = noNetwork) {
  const mod: any = { exports: {} };
  const extra = file === empleado ? '\nexports.Editor = Editor;' : '\nexports.Revisar = Revisar;';
  const code = ts.transpileModule(readFileSync(file, 'utf8') + extra, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { module: mod, exports: mod.exports, FormData, URLSearchParams, fetch: fetchDouble,
    window: { location: { search: '' } }, document: { activeElement: null },
    confirm: () => { confirmaciones++; return true; },
    require(name: string) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name.endsWith('ResumenGastos')) return { default: ResumenGastos };
      if (name.endsWith('AvisosGastos')) return { default: () => null };
      if (name === '@heroicons/react/24/outline') return new Proxy({}, { get: () => () => null });
      throw new Error(`Importación inesperada: ${name}`);
    },
  }, { filename: file });
  return mod.exports;
}
function mount(file: string, key: string, fetchDouble: any, props: any = {}) {
  const slots: any[] = []; let cursor = 0; let dirty = false; let effects: (() => void)[] = [];
  const changed = (old: any[] | undefined, deps: any[]) => !old || !deps || deps.some((v, i) => !Object.is(v, old[i]));
  const hooks = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; dirty = true; }];
    },
    useRef(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useCallback(fn: any, deps: any[]) {
      const i = cursor++; if (changed(slots[i]?.deps, deps)) slots[i] = { fn, deps }; return slots[i].fn;
    },
    useEffect(fn: () => void, deps: any[]) { const i = cursor++; if (changed(slots[i], deps)) effects.push(fn); slots[i] = deps; },
  };
  const Component = load(file, hooks, fetchDouble)[key];
  let tree: any;
  function render() { cursor = 0; dirty = false; tree = Component(props); return tree; }
  async function flush() {
    for (let i = 0; i < 12; i++) {
      render(); const pending = effects; effects = []; pending.forEach(fn => fn());
      await new Promise(resolve => setImmediate(resolve));
      if (!dirty && effects.length === 0) return tree;
    }
    throw new Error('El doble de hooks no se ha estabilizado');
  }
  return { render, flush, get tree() { return tree; } };
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement(tree)) return [];
  return [tree, ...nodes((tree.props as any).children)];
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (React.isValidElement(tree)) return text((tree.props as any).children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
const by = (tree: any, predicate: (n: any) => boolean) => nodes(tree).filter(predicate);
function button(tree: any, title: string) {
  const found = by(tree, n => n.type === 'button' && text(n) === title)[0];
  assert.ok(found, `Botón ${title} presente`); return found;
}
function field(tree: any, title: string) {
  const label = by(tree, n => n.type === 'label' && text(n).startsWith(title))[0];
  assert.ok(label, `Campo ${title} presente`);
  return by(label, n => n.type === 'input' || n.type === 'textarea')[0];
}
const writes = (calls: Request[]) => calls.filter(c => c.method !== 'GET');
function record(calls: Request[], url: string, opts: any = {}) { calls.push({ url, method: opts.method || 'GET', body: opts.body }); }
let pruebas = 0;
async function test(title: string, fn: () => any) { await fn(); pruebas++; console.log(`ok ${pruebas} - ${title}`); }

async function main() {
  await test('SSR: foto con capture trasero, galería y PDF separados; tres pasos, sin modal previo', () => {
    const html = renderToStaticMarkup(React.createElement(load(empleado).default));
    assert.match(html, /accept="image\/\*" capture="environment"/);
    assert.match(html, /Foto de la galería/); assert.match(html, /accept="application\/pdf"/);
    assert.match(html, /Tres pasos para enviar un gasto/); assert.match(html, /revisa los datos propuestos y confirma/);
    assert.match(html, /Si falta algún dato, complétalo antes de enviar/);
    assert.doesNotMatch(html, /role="dialog"/);
    assert.match(html, /#FF5300/); assert.match(html, /#2D2A26/); assert.match(html, /Roboto/);
    assert.equal((html.match(/<dt /g) || []).length, 4);
    const admin = renderToStaticMarkup(React.createElement(load(revision).default));
    assert.match(admin, /Gastos del personal y nóminas/); assert.doesNotMatch(admin, /role="dialog"/);
  });

  await test('foto directa: un clic invoca input nativo, cancelar no escribe y subir solo crea borrador', async () => {
    const calls: Request[] = []; let uploaded = false; let release: (v: any) => void;
    const pending = new Promise(resolve => { release = resolve; });
    const fetchDouble = async (url: string, opts: any = {}) => {
      record(calls, url, opts);
      if (opts.method === 'POST') {
        assert.ok(opts.body instanceof FormData); assert.ok(opts.body.get('file') instanceof Blob);
        await pending; uploaded = true; return response({ gasto });
      }
      return response({ gastos: uploaded ? [gasto] : [], empleado: { nombreCompleto: 'Persona sintética' } });
    };
    const page = mount(empleado, 'default', fetchDouble); await page.flush();
    const input = by(page.tree, n => n.type === 'input' && n.props.capture === 'environment')[0];
    assert.equal(input.props.accept, 'image/*');
    let clicks = 0; input.props.ref.current = { click() { clicks++; }, value: 'foto.jpg' };
    button(page.tree, 'Subir foto del gasto').props.onClick();
    assert.equal(clicks, 1); assert.equal(writes(calls).length, 0);
    assert.equal(by(page.render(), n => n.props.role === 'dialog' || n.type?.name === 'Editor').length, 0);
    await input.props.onChange({ target: { files: [] } }); assert.equal(writes(calls).length, 0);
    const upload = input.props.onChange({ target: { files: [new File(['synthetic'], 'foto.jpg', { type: 'image/jpeg' })] } });
    page.render(); assert.equal(button(page.tree, 'Leyendo el ticket…').props.disabled, true);
    assert.match(text(page.tree), /No se enviará automáticamente/);
    assert.ok(by(page.tree, n => n.type === 'input' && n.props.type === 'file').every(n => n.props.disabled));
    release!(null); await upload; await page.flush();
    const editor = by(page.tree, n => n.type?.name === 'Editor')[0]; assert.ok(editor);
    assert.equal(editor.props.gasto.estado, 'BORRADOR');
    assert.equal(writes(calls).length, 1); assert.equal(writes(calls)[0].url, '/api/empleado/mis-gastos');
    assert.equal(input.props.ref.current.value, '');
    const gallery = by(page.tree, n => n.type === 'input' && n.props['aria-label'] === 'Foto de la galería')[0];
    assert.equal(gallery.props.capture, undefined);
  });

  await test('OCR propone, no autoenvía: confirmar revisión ejecuta PATCH y después enviar, sin confirmación extra', async () => {
    const calls: Request[] = []; let closed = 0;
    const editor = mount(empleado, 'Editor', async (url: string, opts: any = {}) => {
      record(calls, url, opts); return response({ eventos: [] });
    }, { gasto, cerrar: () => closed++ });
    await editor.flush();
    assert.match(text(editor.tree), /solo sugiere datos/); assert.match(text(editor.tree), /has revisado los datos/);
    assert.equal(writes(calls).length, 0);
    assert.equal(field(editor.tree, 'Importe total').props.value, '12.1');
    assert.ok(by(editor.tree, n => n.type === 'details').every(n => !n.props.open));
    await button(editor.tree, 'Confirmar revisión y enviar').props.onClick(); await editor.flush();
    assert.deepEqual(writes(calls).map(c => c.method), ['PATCH', 'POST']);
    const body = JSON.parse(writes(calls)[0].body);
    assert.equal(body.importe, gasto.importe); assert.equal(body.fecha, gasto.fecha); assert.equal(body.tipoIva, null);
    assert.equal(JSON.parse(writes(calls)[1].body).accion, 'enviar'); assert.equal(closed, 1);
    assert.equal(confirmaciones, 0);
  });

  await test('OCR sin datos: no inventa valores; completar a mano no envía hasta confirmar', async () => {
    const calls: Request[] = [];
    const editor = mount(empleado, 'Editor', async (url: string, opts: any = {}) => {
      record(calls, url, opts); return response({ eventos: [] });
    }, { gasto: { ...gasto, fecha: '', concepto: '', importe: 0, ocrEstado: 'ERROR' }, cerrar() {} });
    await editor.flush();
    assert.match(text(editor.tree), /lectura automática no ha completado/);
    for (const name of ['Fecha', 'Concepto', 'Importe total']) assert.equal(field(editor.tree, name).props.value, '');
    await button(editor.tree, 'Confirmar revisión y enviar').props.onClick(); await editor.flush();
    assert.match(text(editor.tree), /Indica la fecha/); assert.equal(writes(calls).length, 0);
    for (const [name, value] of [['Fecha', hoy], ['Concepto', 'Revisión manual'], ['Importe total', '15,50']]) {
      field(editor.tree, name).props.onChange({ target: { value } }); editor.render();
    }
    assert.equal(writes(calls).length, 0);
    await button(editor.tree, 'Confirmar revisión y enviar').props.onClick(); await editor.flush();
    assert.equal(JSON.parse(writes(calls)[0].body).importe, 15.5);
    assert.equal(JSON.parse(writes(calls)[0].body).concepto, 'Revisión manual');
    assert.equal(writes(calls).length, 2);
  });

  const invalidos: [string, object, RegExp][] = [
    ['fecha vacía', { fecha: '' }, /Indica la fecha/], ['fecha imposible', { fecha: '2026-02-31' }, /Revisa la fecha/],
    ['fecha futura', { fecha: '2099-01-01' }, /no puede ser futura/], ['más de 18 meses', { fecha: '2020-01-01' }, /18 meses/],
    ['concepto vacío', { concepto: '  ' }, /Indica el concepto/], ['importe cero', { importe: 0 }, /mayor que cero/],
    ['importe negativo', { importe: -1 }, /mayor que cero/], ['importe fuera de límite', { importe: 20001 }, /20.000/],
    ['importe no finito', { importe: Infinity }, /mayor que cero/], ['sin adjunto', { tieneAdjunto: false }, /Falta la foto/],
    ['aclaración sin responder', { estado: 'ACLARACION' }, /Escribe la aclaración/],
  ];
  for (const [title, changes, expected] of invalidos) await test(`validación conservada: ${title}`, async () => {
    const calls: Request[] = [];
    const editor = mount(empleado, 'Editor', async (url: string, opts: any = {}) => {
      record(calls, url, opts); return response({ eventos: [] });
    }, { gasto: { ...gasto, ...changes }, cerrar() { assert.fail('No debe cerrar'); } });
    await editor.flush();
    const title = changes['estado'] === 'ACLARACION' ? 'Confirmar aclaración y reenviar' : 'Confirmar revisión y enviar';
    await button(editor.tree, title).props.onClick(); await editor.flush();
    assert.match(text(editor.tree), expected); assert.equal(writes(calls).length, 0);
  });

  await test('guardar borrador nunca envía; un error PATCH tampoco permite enviar', async () => {
    for (const fallo of [false, true]) {
      const calls: Request[] = [];
      const editor = mount(empleado, 'Editor', async (url: string, opts: any = {}) => {
        record(calls, url, opts); return opts.method === 'PATCH' && fallo ? response({ error: 'Error de prueba al guardar' }, false) : response({ eventos: [] });
      }, { gasto, cerrar() {} });
      await editor.flush();
      await button(editor.tree, fallo ? 'Confirmar revisión y enviar' : 'Guardar borrador').props.onClick(); await editor.flush();
      assert.deepEqual(writes(calls).map(c => c.method), ['PATCH']);
      if (fallo) assert.match(text(editor.tree), /Error de prueba al guardar/);
    }
  });

  const ajeno = { ...gasto, estado: 'PENDIENTE', empleadoId: 'persona-ajena', empleadoNombre: 'Persona ajena', propio: false };
  const propio = { ...ajeno, id: 'propio-test', empleadoId: 'persona-propia', empleadoNombre: 'Persona propia', propio: true };
  const lista = (gastos: any[]) => ({ gastos, resumen: [{ estado: 'PENDIENTE', n: gastos.length }], empleados: [] });
  await test('aprobar en un clic, sin modal ni confirm; pending, duplicados bloqueados y propio sin acción', async () => {
    const calls: Request[] = []; let release: (v: any) => void; let approved = false;
    const pending = new Promise(resolve => { release = resolve; });
    const view = mount(revision, 'Revisar', async (url: string, opts: any = {}) => {
      record(calls, url, opts);
      if (opts.method === 'POST') { await pending; approved = true; return response({}); }
      return response(lista(approved ? [propio] : [ajeno, propio]));
    });
    await view.flush();
    assert.equal(by(view.tree, n => n.type === 'button' && text(n) === 'Aprobar gasto').length, 1);
    const ownArticle = by(view.tree, n => n.type === 'article' && text(n).includes('Persona propia'))[0];
    assert.doesNotMatch(text(ownArticle), /Aprobar gasto/); assert.match(text(ownArticle), /Es tu gasto/);
    assert.ok(by(view.tree, n => n.type === 'details').every(n => !n.props.open));
    const approve = button(view.tree, 'Aprobar gasto'); const action = approve.props.onClick();
    approve.props.onClick(); // Incluso con el handler anterior al siguiente render.
    view.render(); assert.equal(writes(calls).length, 1);
    assert.equal(JSON.parse(writes(calls)[0].body).accion, 'aprobar');
    assert.equal(button(view.tree, 'Aprobando…').props.disabled, true);
    assert.ok(by(view.tree, n => n.type === 'article' && n.props['aria-busy'] === true).length === 1);
    assert.match(text(view.tree), /Aprobando gasto/);
    assert.equal(by(view.tree, n => n.props.role === 'dialog').length, 0); assert.equal(confirmaciones, 0);
    release!(null); await action; await view.flush();
    assert.match(text(view.tree), /Gasto aprobado/); assert.match(text(view.tree), /abono en nómina se comprueba por separado/);
    assert.equal(writes(calls).length, 1);
  });

  await test('error de aprobación visible y reintento disponible, sin falso éxito', async () => {
    const calls: Request[] = []; let fail = true;
    const view = mount(revision, 'Revisar', async (url: string, opts: any = {}) => {
      record(calls, url, opts);
      if (opts.method === 'POST') return fail ? response({ error: 'No se aprobó: prueba sintética' }, false) : response({});
      return response(lista([ajeno]));
    });
    await view.flush(); await button(view.tree, 'Aprobar gasto').props.onClick(); await view.flush();
    assert.match(text(view.tree), /No se aprobó: prueba sintética/); assert.doesNotMatch(text(view.tree), /Gasto aprobado\./);
    assert.equal(button(view.tree, 'Aprobar gasto').props.disabled, false);
    fail = false; await button(view.tree, 'Aprobar gasto').props.onClick(); await view.flush();
    assert.match(text(view.tree), /Gasto aprobado\./); assert.equal(writes(calls).length, 2); assert.equal(confirmaciones, 0);
  });
  console.log(JSON.stringify({ ok: true, pruebas, evidencia: 'COMPONENTES_REALES_SSR_E_INTERACCION_CON_DOBLES', navegador: false, camaraReal: false, red: false, sesiones: false, databaseWrites: false }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
