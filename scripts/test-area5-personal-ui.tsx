import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

// Ejecutar: node_modules/.bin/tsx scripts/test-area5-personal-ui.tsx
// Componentes reales, React SSR real; hooks, Next, sesión y HTTP son dobles.
// No navegador, JWT real, red, Prisma ni cambios de permisos/base de datos.
const listado = 'app/admin/empleados/page.tsx';
const detalle = 'app/admin/empleados/[id]/page.tsx';
const rrhh = { id: 'persona-1', nombreCompleto: 'Persona sintética', email: 'persona@example.invalid', departamento: 'Operaciones', categoria: 'Técnica', estado: 'ACTIVO', fechaAlta: '2026-01-02T00:00:00.000Z', fechaBaja: null };
const nomina = { id: 'nomina-1', mes: 2, anio: 2026, devengadoTotal: 2000, netoPercibir: 1500, irpf: 300, ssTrabajador: 200, ssEmpresa: 600, costeTotalEmpresa: 2600, gastosDesplazamiento: 0, liquidacionCoste: null, archivoUrl: null, documentos: [{ driveItemId: 'pdf-sintetico', tipo: 'NOMINA' }] };
const salarial = { ...rrhh, nif: 'NIF-SINTETICO', codigoNomina: 'P1', costeHoraActual: 21.5, numAfiliacionSS: null, nominas: [nomina], entregasACuenta: [{ id: 'entrega-1', importe: 50, tipoEntrega: 'coste_empresa' }], condicionesSalariales: [{ id: 'condicion-1', fechaEfectiva: '2026-01-02T00:00:00Z', brutoAnual: 24000 }], _count: { asignaciones: 1, imputaciones: 0 }, asignaciones: [{ id: 'asignacion-1', rol: 'Técnica', porcentaje: 100, proyecto: { id: 'proyecto-1', nombre: 'Proyecto sintético', codigo: 'S1' } }] };
const totales = { totalEmpleados: 1, totalActivos: 1, totalCosteEmpresa: 2650, totalDevengado: 2000, totalNeto: 1500, totalIRPF: 300, totalSSTrabajador: 200, totalSSEmpresa: 600, totalOtrosCostesEmpresa: 50, totalAnticipos: 0, mesesConDatos: 1 };
const resumenAnual = { mesesRegistrados: 1, totalCosteEmpresa: 2600, totalNeto: 1500, totalSSEmpresa: 600, totalIRPF: 300, promedioCosteEmpresaMensual: 2600 };
const listaRrhh = { vista: 'rrhh', empleados: [rrhh], totales: { totalEmpleados: 1, totalActivos: 1 } };
const fichaRrhh = { vista: 'rrhh', empleado: rrhh };
const listaSalarial = { empleados: [salarial], totales };
const fichaSalarial = { empleado: salarial, resumenAnual };
const response = (data: unknown, ok = true) => ({ ok, json: async () => data });
const superAdmin = { user: { role: 'SUPER_ADMIN', email: 'token-no-es-autoridad@example.invalid' } };
const roleRrhh = { user: { role: 'RRHH', email: 'otro-token@example.invalid' } };
const prohibido = /Coste|coste|Nómina|nómina|Devengado|Salario|salario|Anticipos|Simular|Escenarios|NIF-SINTETICO|pdf-sintetico|documentos-privados/;

function load(file: string, hooks: any, fetchDouble: any, session: any, route: { id: string }) {
  const mod: any = { exports: {} };
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, {
    module: mod, exports: mod.exports, URLSearchParams, fetch: fetchDouble,
    console: { error() {} }, confirm: () => true,
    require(name: string) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (name === 'next-auth/react') return { useSession: () => ({ data: session }) };
      if (name === 'next/navigation') return { useParams: () => ({ ...route }), useRouter: () => ({ back() {} }) };
      if (name === 'next/link') return { default: (props: any) => React.createElement('a', props) };
      if (name === 'next/dynamic') return { default: () => function SalarySimulationDouble() { return React.createElement('aside', { 'data-simulation': true }); } };
      if (name.endsWith('EmployeePrivateDocuments')) return { default: () => React.createElement('aside', { 'data-private-documents': true }, 'documentos-privados') };
      if (name === '@heroicons/react/24/outline') return new Proxy({}, { get: () => () => null });
      throw new Error(`Importación no prevista: ${name}`);
    },
  }, { filename: file });
  return mod.exports.default;
}

function mount(file: string, fetchDouble: any, session = superAdmin) {
  const slots: any[] = []; let cursor = 0; let dirty = false; let effects: (() => void)[] = [];
  const route = { id: rrhh.id };
  const changed = (old: any[] | undefined, deps: any[]) => !old || !deps || old.length !== deps.length || deps.some((value, i) => !Object.is(value, old[i]));
  const hooks = {
    useState(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], (value: any) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; dirty = true; }]; },
    useRef(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = { current: initial }; return slots[i]; },
    useMemo(fn: any, deps: any[]) { const i = cursor++; if (changed(slots[i]?.deps, deps)) slots[i] = { value: fn(), deps }; return slots[i].value; },
    useEffect(fn: () => any, deps: any[]) { const i = cursor++; if (changed(slots[i]?.deps, deps)) effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
  };
  const Component = load(file, hooks, fetchDouble, session, route);
  let tree: any;
  function render() { cursor = 0; dirty = false; tree = Component(); return tree; }
  async function flush() {
    for (let i = 0; i < 16; i++) {
      render(); const pending = effects; effects = []; pending.forEach(fn => fn());
      await new Promise(resolve => setImmediate(resolve));
      if (!dirty && effects.length === 0) return tree;
    }
    throw new Error('Hooks sintéticos sin estabilizar');
  }
  return { render, flush, route, get tree() { return tree; } };
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!React.isValidElement(tree)) return [];
  return [tree, ...nodes((tree.props as any).children)];
}
const by = (tree: any, predicate: (node: any) => boolean) => nodes(tree).filter(predicate);
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (React.isValidElement(tree)) return text((tree.props as any).children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
const html = (tree: any) => renderToStaticMarkup(tree);
function field(tree: any, name: string) {
  const label = by(tree, node => node.type === 'label' && text(node).startsWith(name))[0];
  assert.ok(label, `Campo ${name}`);
  return by(label, node => node.type === 'input' || node.type === 'select')[0];
}
function noSalary(tree: any) { assert.doesNotMatch(html(tree), prohibido); }
function stateFilter(tree: any) { return by(tree, node => node.type === 'select' && node.props.value === 'todos')[0]; }
const deferred = () => { let release!: (data: any) => void; const promise = new Promise<any>(resolve => { release = resolve; }); return { promise, release }; };
let pruebas = 0;
async function test(title: string, fn: () => any) { await fn(); pruebas++; console.log(`ok ${pruebas} - ${title}`); }

async function main() {
  await test('SSR inicial real: no datos ni CTA salariales antes de respuesta del servidor', () => {
    for (const file of [listado, detalle]) {
      const Component = load(file, React, () => assert.fail('SSR no debe pedir red'), superAdmin, { id: rrhh.id });
      const output = renderToStaticMarkup(React.createElement(Component));
      assert.match(output, /Cargando/); assert.doesNotMatch(output, prohibido);
    }
  });
  await test('RRHH con token SUPER_ADMIN: listado de ocho campos sin salarios, importación ni simulación', async () => {
    const page = mount(listado, async (url: string, options: any) => { assert.match(url, /^\/api\/admin\/empleados\?/); assert.equal(options.cache, 'no-store'); return response(listaRrhh); });
    await page.flush(); noSalary(page.tree);
    assert.equal(by(page.tree, node => node.type === 'th').length, 8);
    for (const expected of ['Persona sintética', 'persona@example.invalid', 'Operaciones', 'Técnica', 'ACTIVO', '2026-01-02', 'persona-1']) assert.match(text(page.tree), new RegExp(expected));
    assert.match(html(page.tree), /href="\/admin\/empleados\/persona-1"/);
    assert.equal(by(page.tree, node => node.type === 'select').length, 1);
    stateFilter(page.tree).props.onChange({ target: { value: 'BAJA' } });
    noSalary(page.render()); assert.doesNotMatch(text(page.tree), /Persona sintética/);
    await page.flush(); noSalary(page.tree);
  });
  await test('RRHH detalle SSR sin relaciones: ocho campos y solo tres controles administrativos', async () => {
    const page = mount(detalle, async () => response(fichaRrhh)); await page.flush();
    noSalary(page.tree); assert.equal(by(page.tree, node => node.type === 'dt').length, 8);
    assert.equal(by(page.tree, node => node.type === 'input' || node.type === 'select').length, 3);
    assert.match(text(page.tree), /Fecha de alta2026-01-02/);
    assert.equal(field(page.tree, 'Departamento').props.value, rrhh.departamento);
    assert.deepEqual(by(field(page.tree, 'Estado'), node => node.type === 'option').map(node => node.props.value), ['ACTIVO', 'BAJA', 'EXCEDENCIA']);
  });
  await test('PATCH administrativo interactivo: allowlist exacta, nulos y éxito solo tras respuesta', async () => {
    const calls: any[] = []; const pending = deferred();
    const page = mount(detalle, async (url: string, options: any = {}) => {
      calls.push({ url, ...options });
      return options.method === 'PATCH' ? pending.promise : response(fichaRrhh);
    }); await page.flush();
    field(page.tree, 'Departamento').props.onChange({ target: { value: 'Redes' } }); page.render();
    field(page.tree, 'Categoría').props.onChange({ target: { value: '' } }); page.render();
    field(page.tree, 'Estado').props.onChange({ target: { value: 'BAJA' } }); page.render();
    const action = by(page.tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} });
    page.render(); assert.match(text(page.tree), /Guardando/); assert.doesNotMatch(text(page.tree), /Datos administrativos guardados/);
    assert.equal(by(page.tree, node => node.type === 'fieldset')[0].props.disabled, true);
    const patch = calls.find(call => call.method === 'PATCH');
    assert.deepEqual(JSON.parse(patch.body), { departamento: 'Redes', categoria: null, estado: 'BAJA' });
    assert.equal(patch.url, `/api/admin/empleados/${rrhh.id}`);
    pending.release(response({ vista: 'rrhh', empleado: { ...rrhh, departamento: 'Redes', categoria: null, estado: 'BAJA' } }));
    await action; await page.flush(); noSalary(page.tree); assert.match(text(page.tree), /Datos administrativos guardados/);
    assert.equal(calls.filter(call => call.method === 'PATCH').length, 1);
  });
  await test('revisor conserva tabla, KPIs, filtros y enlaces de importación sin autoridad de email/rol JWT', async () => {
    const page = mount(listado, async () => response(listaSalarial), roleRrhh); await page.flush();
    assert.match(html(page.tree), /Costes de Personal/); assert.match(html(page.tree), /Coste Empresa/);
    assert.match(html(page.tree), /href="\/admin\/empleados\/nominas"/);
    assert.equal(by(page.tree, node => node.type === 'th').length, 10);
    assert.equal(by(page.tree, node => node.type === 'select').length, 3);
    const period = by(page.tree, node => node.type === 'select' && node.props.value === 'mes')[0];
    period.props.onChange({ target: { value: 'anual' } }); await page.flush();
    assert.equal(by(page.tree, node => node.type === 'th').length, 13);
    assert.match(text(page.tree), /Bruto Pactado/); assert.match(text(page.tree), /TOTAL/);
  });
  await test('revisor SUPER_ADMIN conserva escenarios y simulador, también tras recarga', async () => {
    const page = mount(listado, async () => response(listaSalarial)); await page.flush();
    assert.match(html(page.tree), /href="\/admin\/empleados\/escenarios-salariales"/);
    by(page.tree, node => node.type === 'select' && node.props.value === 'mes')[0].props.onChange({ target: { value: 'anual' } }); await page.flush();
    const salaryCell = by(page.tree, node => node.type === 'td' && typeof node.props.onClick === 'function')[0]; assert.ok(salaryCell);
    salaryCell.props.onClick(); page.render();
    assert.match(text(page.tree), /Simulación y condiciones salariales/);
    const panel = by(page.tree, node => typeof node.props.onRegistered === 'function')[0]; assert.ok(panel);
    await panel.props.onRegistered(); await page.flush(); assert.match(text(page.tree), /Simulación y condiciones salariales/);
  });
  await test('detalle revisor conserva asignaciones, resumen, documentos y PDF de nómina', async () => {
    const page = mount(detalle, async () => response(fichaSalarial), roleRrhh); await page.flush();
    const output = html(page.tree);
    for (const expected of ['Proyecto sintético', 'Resumen Anual 2026', 'Historial de Nóminas', 'Coste/Hora', 'documentos-privados', '/api/admin/nominas/download/pdf-sintetico']) assert.ok(output.includes(expected), expected);
    assert.equal(by(page.tree, node => node.type === 'form').length, 0);
  });
  await test('vacíos auténticos: RRHH no finge nóminas cero; revisor mantiene estados sin nóminas', async () => {
    const rrhhPage = mount(listado, async () => response({ ...listaRrhh, empleados: [], totales: { totalEmpleados: 0, totalActivos: 0 } })); await rrhhPage.flush(); noSalary(rrhhPage.tree); assert.match(text(rrhhPage.tree), /No hay empleados/);
    const page = mount(detalle, async () => response({ ...fichaSalarial, empleado: { ...salarial, nominas: [], asignaciones: [] }, resumenAnual: { ...resumenAnual, mesesRegistrados: 0 } })); await page.flush();
    assert.match(text(page.tree), /No hay nóminas registradas/); assert.doesNotMatch(text(page.tree), /Proyectos Asignados/);
  });

  for (const file of [listado, detalle]) {
    const valid = file === listado ? listaSalarial : fichaSalarial;
    const badRelations = file === listado ? { ...listaSalarial, empleados: [{ ...salarial, nominas: undefined }] } : { ...fichaSalarial, empleado: { ...salarial, asignaciones: undefined } };
    const missingOwn = file === listado ? { ...listaSalarial, empleados: [{ ...salarial, costeHoraActual: undefined }] } : { ...fichaSalarial, empleado: { ...salarial, costeHoraActual: undefined } };
    const nested = file === listado ? { ...listaSalarial, empleados: [{ ...salarial, condicionesSalariales: [{}] }] } : { ...fichaSalarial, empleado: { ...salarial, nominas: [{ ...nomina, documentos: { length: 1 } }] } };
    const inherited = Object.create(file === listado ? listaRrhh : fichaRrhh);
    const cases: [string, () => any][] = [
      ['HTTP 403 aunque cuerpo parezca salarial', () => response(valid, false)],
      ['error en cuerpo HTTP 200', () => response({ ...valid, error: 'Denegado' })],
      ['JSON inválido', () => ({ ok: true, json: async () => { throw new Error('JSON'); } })],
      ['red fallida', () => { throw new Error('offline'); }],
      ['sin relaciones obligatorias', () => response(badRelations)],
      ['campo salarial propio inválido', () => response(missingOwn)],
      ['relación anidada malformada', () => response(nested)],
      ['indicador RRHH incoherente con relaciones', () => response({ ...valid, vista: 'rrhh' })],
      ['contrato vacío', () => response(null)],
      ['propiedades heredadas no son contrato HTTP', () => response(inherited)],
    ];
    for (const [title, invalid] of cases) await test(`${file}: ${title} falla cerrado tras una vista válida`, async () => {
      const invalidPage = mount(file, async () => invalid()); await invalidPage.flush(); noSalary(invalidPage.tree);
      assert.equal(by(invalidPage.tree, node => node.props.role === 'alert').length, 1);
      let fail = false;
      const page = mount(file, async () => fail ? invalid() : response(valid)); await page.flush();
      assert.match(text(page.tree), /Persona sintética/); fail = true;
      if (file === listado) stateFilter(page.tree).props.onChange({ target: { value: 'ACTIVO' } });
      else page.route.id = 'persona-2';
      page.render(); assert.doesNotMatch(text(page.tree), /Persona sintética/);
      await page.flush(); noSalary(page.tree); assert.doesNotMatch(text(page.tree), /Persona sintética/);
      assert.equal(by(page.tree, node => node.props.role === 'alert').length, 1);
    });
  }
  for (const bad of [response({ error: 'Sin permiso' }, false), response({ ...fichaRrhh, error: 'No guardado' }), response(fichaSalarial)]) await test('PATCH fallido o contrato inesperado elimina la ficha y no anuncia éxito', async () => {
    const page = mount(detalle, async (_url: string, options: any = {}) => options.method === 'PATCH' ? bad : response(fichaRrhh)); await page.flush();
    await by(page.tree, node => node.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await page.flush();
    noSalary(page.tree); assert.match(text(page.tree), /No se pudo guardar/); assert.doesNotMatch(text(page.tree), /Persona sintética|Datos administrativos guardados/);
  });
  for (const file of [listado, detalle]) await test(`${file}: una respuesta salarial antigua no reemplaza RRHH reciente`, async () => {
    const old = deferred(); let calls = 0;
    const page = mount(file, async () => {
      calls++;
      if (calls === 1) return old.promise;
      return response(file === listado ? listaRrhh : { vista: 'rrhh', empleado: { ...rrhh, id: 'persona-2' } });
    });
    await page.flush();
    if (file === listado) {
      // La petición inicial aún no ofrece controles; cambiar la dependencia usando el hook sintético no es necesario:
      // se resuelve inicialmente RRHH y se prueba carrera mediante dos cambios rápidos del filtro abajo.
      old.release(response(listaRrhh)); await page.flush();
      const stale = deferred(); let n = 0;
      const race = mount(listado, async () => { n++; return n === 1 ? response(listaSalarial) : n === 2 ? stale.promise : response(listaRrhh); }); await race.flush();
      const filter = stateFilter(race.tree); filter.props.onChange({ target: { value: 'ACTIVO' } }); await race.flush();
      filter.props.onChange({ target: { value: 'BAJA' } }); await race.flush(); noSalary(race.tree);
      stale.release(response(listaSalarial)); await race.flush(); noSalary(race.tree); assert.match(text(race.tree), /Datos administrativos/);
    } else {
      page.route.id = 'persona-2'; await page.flush(); noSalary(page.tree);
      old.release(response(fichaSalarial)); await page.flush(); noSalary(page.tree); assert.match(text(page.tree), /persona-2/);
    }
  });
  console.log(JSON.stringify({ ok: true, pruebas, evidencia: 'COMPONENTES_REALES_SSR_E_INTERACCION_CON_DOBLES', navegador: false, red: false, sesionesReales: false, databaseWrites: false }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
