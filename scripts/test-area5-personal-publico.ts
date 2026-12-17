import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as personalPublico from '../lib/area5/personal-publico';

const CAMPOS_RRHH = ['id', 'nombreCompleto', 'email', 'departamento', 'categoria', 'estado', 'fechaAlta', 'fechaBaja'];
const CAMPOS_PROYECTO = ['id', 'nombreCompleto', 'departamento'];
const CAMPOS_CARRERA = ['id', 'nombreCompleto', 'categoria', 'estado', 'fechaAlta'];
const PRIVADOS = ['nif', 'codigoNomina', 'numAfiliacionSS', 'tarifaCotizacion', 'costeHoraActual', 'nominas', 'condicionesSalariales', 'imputaciones', 'entregasACuenta', '_count'];
const routeFile = 'app/api/admin/empleados/route.ts';
const routeJs = ts.transpileModule(readFileSync(routeFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

// Datos exclusivamente ficticios; el mock aplica el select antes de devolver filas.
const empleadosFicticios = ['ACTIVO', 'BAJA'].map((estado, index) => ({
  id: `ficticio-${index}`,
  nombreCompleto: `Persona ficticia ${index}`,
  email: `persona-${index}@example.invalid`,
  departamento: 'Departamento ficticio',
  categoria: 'Categoría ficticia',
  estado,
  fechaAlta: new Date('2026-01-02T00:00:00Z'),
  fechaBaja: estado === 'BAJA' ? new Date('2026-02-28T00:00:00Z') : null,
  nif: 'IDENTIFICADOR_PRIVADO_FICTICIO',
  codigoNomina: 'CODIGO_PRIVADO_FICTICIO',
  numAfiliacionSS: 'SS_PRIVADA_FICTICIA',
  tarifaCotizacion: 9,
  costeHoraActual: 91,
  nominas: [{ anio: 2026, mes: 2, costeTotalEmpresa: 300, devengadoTotal: 200, netoPercibir: 150, irpf: 20, ssTrabajador: 30, ssEmpresa: 100 }],
  condicionesSalariales: [{ salarioBase: 999 }],
  imputaciones: [{ coste: 888 }],
  entregasACuenta: [{ importe: -10, tipoEntrega: 'coste_empresa' }, { importe: -5, tipoEntrega: 'anticipo' }],
  _count: { imputaciones: 1, asignaciones: 1 },
}));

type HarnessOptions = {
  email?: string | null;
  role?: string;
  roles?: string[];
  userType?: string;
  noSession?: boolean;
  denied?: boolean;
  error?: Error;
  impersonation?: unknown;
};

function harness(options: HarnessOptions = {}) {
  const session = options.noSession ? null : { user: {
    id: '123',
    email: options.email === undefined ? 'lorena.gimeno@internetoperadores.com' : options.email,
    userType: options.userType || 'admin',
    role: options.role || 'CONTABILIDAD',
    roles: options.roles || ['RRHH'],
  }, ...(options.impersonation !== undefined && { impersonation: options.impersonation }) };
  const events: string[] = [];
  const consultas: any[] = [];
  const checks: any[] = [];
  const logs: unknown[][] = [];
  const prisma = new Proxy({ empleado: { findMany: async (query: any) => {
    events.push('findMany');
    consultas.push(plain(query));
    if (options.error) throw options.error;
    const rows = empleadosFicticios.filter(e => !query.where?.estado || e.estado === query.where.estado);
    if (!query.select) return rows;
    return rows.map(row => Object.fromEntries(Object.entries(query.select)
      .filter(([, selected]) => selected)
      .map(([key]) => [key, row[key as keyof typeof row]])));
  } } }, { get(target, key) {
    if (key !== 'empleado') throw new Error(`UNEXPECTED_DB_ACCESS:${String(key)}`);
    return target.empleado;
  } });
  const imports: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    'next-auth': { getServerSession: async () => { events.push('session'); return session; } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { default: prisma, __esModule: true },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: async (area: string, roles: string[], existingSession: unknown) => {
      events.push('check');
      checks.push(plain({ area, roles, session: existingSession }));
      return options.denied ? Response.json({ error: 'Sin permiso de lectura' }, { status: 403 }) : null;
    } },
    '@/lib/area5/personal-publico': personalPublico,
  };
  const module = { exports: {} as { GET: (req: { url: string }) => Promise<Response> } };
  runInNewContext(routeJs, {
    module, exports: module.exports, URL, Date, Set, process,
    console: { error: (...args: unknown[]) => logs.push(args) },
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`UNEXPECTED_IMPORT:${name}`);
      return imports[name];
    },
  }, { filename: routeFile });
  return { consultas, checks, events, logs, session,
    get: (query = '') => module.exports.GET({ url: `https://example.invalid/api/admin/empleados${query}` }),
  };
}

function assertSelectPlano(query: any, campos: readonly string[]) {
  assert.deepEqual(Object.keys(query.select).sort(), [...campos].sort());
  assert.ok(Object.values(query.select).every(value => value === true));
  assert.equal(query.include, undefined);
  assert.ok(PRIVADOS.every(key => !(key in query.select)));
}

function assertSinPrivados(rows: Record<string, unknown>[]) {
  for (const row of rows) {
    for (const key of PRIVADOS) assert.equal(key in row, false, `Campo privado inesperado: ${key}`);
  }
}

test('helper RRHH: select explícito de ocho campos, sin salarios ni relaciones', () => {
  assertSelectPlano({ select: personalPublico.seleccionPersonalRrhh }, CAMPOS_RRHH);
  assert.equal(Object.isFrozen(personalPublico.seleccionPersonalRrhh), true);
});

test('revisión: solo emails de David/Víctor; no roles ni ampliaciones del entorno', () => {
  for (const email of ['david.perez@internetoperadores.com', ' David.Perez@InternetOperadores.com ', 'victor@internetoperadores.com', 'VICTOR@LFGD.ES']) {
    assert.equal(personalPublico.esRevisorPersonal(email), true, email);
  }
  const previous = process.env.AREA5_REVISORES;
  process.env.AREA5_REVISORES = 'lorena.gimeno@internetoperadores.com,lorena@internetoperadores.com,admin@example.invalid';
  try {
    for (const email of [null, undefined, '', 'lorena@internetoperadores.com', 'lorena.gimeno@internetoperadores.com', 'lorena@lfgd.es', 'admin@example.invalid', 'david@internetoperadores.com', 'victor@otro.invalid', 'david.perez@internetoperadores.com.evil.invalid']) {
      assert.equal(personalPublico.esRevisorPersonal(email), false, String(email));
    }
  } finally {
    if (previous === undefined) delete process.env.AREA5_REVISORES;
    else process.env.AREA5_REVISORES = previous;
  }
});

test('proyecto: identifica Lorena por email normalizado, nunca por rol', () => {
  for (const email of ['lorena@internetoperadores.com', ' Lorena.Gimeno@InternetOperadores.com ', 'lorena.otro.apellido@internetoperadores.com', 'lorena@lfgd.es']) {
    assert.equal(personalPublico.esLorenaPersonal(email), true);
    assertSelectPlano({ select: personalPublico.seleccionPersonalProyecto(email) }, CAMPOS_PROYECTO);
  }
  for (const email of ['victor@lfgd.es', 'otro@internetoperadores.com', 'lorenamaria@internetoperadores.com', 'lorena.gimeno@otro.invalid']) {
    assert.equal(personalPublico.esLorenaPersonal(email), false);
    assert.deepEqual(Object.keys(personalPublico.seleccionPersonalProyecto(email)).sort(), [...CAMPOS_PROYECTO, 'costeHoraActual'].sort());
  }
});

for (const actor of [
  { email: 'lorena.gimeno@internetoperadores.com', role: 'CONTABILIDAD', roles: ['RRHH'] },
  { email: 'LORENA@internetoperadores.com', role: 'SUPER_ADMIN' },
  { email: 'lorena.gimeno@internetoperadores.com', role: 'ADMIN' },
  { email: 'otra.persona@internetoperadores.com', role: 'SUPER_ADMIN' },
]) test(`default sin salarios: ${actor.email} con rol ${actor.role}`, async () => {
  const h = harness(actor);
  const response = await h.get('?periodo=anual&mes=2&anio=2026');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Object.keys(body).sort(), ['empleados', 'totales', 'vista']);
  assert.equal(body.vista, 'rrhh');
  assert.deepEqual(body.totales, { totalEmpleados: 2, totalActivos: 1 });
  assertSinPrivados(body.empleados);
  assert.deepEqual(Object.keys(body.empleados[0]).sort(), [...CAMPOS_RRHH].sort());
  assert.equal(h.consultas.length, 1);
  assertSelectPlano(h.consultas[0], CAMPOS_RRHH);
  assert.deepEqual(h.consultas[0].where, {});
  assert.deepEqual(h.consultas[0].orderBy, { nombreCompleto: 'asc' });
  assert.deepEqual(h.events, ['session', 'check', 'findMany']);
  assert.deepEqual(h.checks, [{ area: 'admin.empleados', roles: ['CONTABILIDAD', 'RRHH'], session: h.session }]);
});

test('RRHH respeta estado y computa solo los dos totales de la población filtrada', async () => {
  for (const [estado, totalActivos] of [['ACTIVO', 1], ['BAJA', 0]] as const) {
    const h = harness();
    const body = await (await h.get(`?estado=${estado}`)).json();
    assert.deepEqual(h.consultas[0].where, { estado });
    assert.deepEqual(body.totales, { totalEmpleados: 1, totalActivos });
    assert.ok(body.empleados.every((e: any) => e.estado === estado));
  }
});

test('listado: actuar como David/Víctor no recupera salarios ni relaciones', async () => {
  for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com']) {
    const h = harness({ email, impersonation: { synthetic: true } });
    const response = await h.get();
    const body = await response.json();
    assert.equal(body.vista, 'rrhh');
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assertSinPrivados(body.empleados);
    assertSelectPlano(h.consultas[0], CAMPOS_RRHH);
  }
});

for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
  test(`revisor ${email}: conserva relaciones, filtros y totales salariales originales`, async () => {
    const h = harness({ email, role: 'RRHH' });
    const body = await (await h.get('?periodo=mes&mes=2&anio=2026&estado=ACTIVO')).json();
    assert.deepEqual(Object.keys(body).sort(), ['empleados', 'totales']);
    assert.equal(body.empleados[0].costeHoraActual, 91);
    assert.equal(body.empleados[0].condicionesSalariales[0].salarioBase, 999);
    assert.deepEqual(body.totales, {
      totalEmpleados: 1, totalActivos: 1, totalCosteEmpresa: 310, totalDevengado: 200,
      totalNeto: 150, totalIRPF: 20, totalSSTrabajador: 30, totalSSEmpresa: 100,
      totalOtrosCostesEmpresa: 10, totalAnticipos: 5, mesesConDatos: 1,
    });
    assert.equal(h.consultas[0].select, undefined);
    assert.deepEqual(h.consultas[0].where, { estado: 'ACTIVO' });
    assert.deepEqual(Object.keys(h.consultas[0].include).sort(), ['nominas', 'entregasACuenta', 'condicionesSalariales', '_count'].sort());
    assert.deepEqual(h.consultas[0].include.nominas, { where: { anio: 2026, mes: { in: [2] } }, orderBy: [{ anio: 'desc' }, { mes: 'desc' }] });
    assert.deepEqual(h.consultas[0].include.condicionesSalariales, { orderBy: { fechaEfectiva: 'desc' } });
    assert.deepEqual(h.consultas[0].include._count, { select: { imputaciones: true, asignaciones: true } });
    assert.deepEqual(Object.keys(h.consultas[0].include.entregasACuenta.select).sort(), ['id', 'importe', 'tipoEntrega', 'concepto', 'fechaOperacion'].sort());
    assert.deepEqual(h.events, ['session', 'check', 'findMany']);
  });
}

test('project-select de Lorena no consulta coste; mantiene wrapper y guardia de proyectos', async () => {
  for (const email of ['lorena@internetoperadores.com', 'lorena.gimeno@internetoperadores.com', 'LORENA@lfgd.es']) {
    const h = harness({ email, role: 'SUPER_ADMIN' });
    const response = await h.get('?view=project-select');
    const body = await response.json();
    assert.deepEqual(Object.keys(body), ['empleados']);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assertSelectPlano(h.consultas[0], CAMPOS_PROYECTO);
    assertSinPrivados(body.empleados);
    assert.deepEqual(h.checks, [{ area: 'admin.proyectos', roles: [], session: h.session }]);
    assert.deepEqual(h.events, ['session', 'check', 'findMany']);
  }
});

test('project-select de los demás actores conserva costeHoraActual y su contrato original', async () => {
  for (const email of ['david.perez@internetoperadores.com', 'victor@lfgd.es', 'otra.persona@internetoperadores.com']) {
    const h = harness({ email });
    const body = await (await h.get('?view=project-select')).json();
    assert.deepEqual(Object.keys(body), ['empleados']);
    assert.deepEqual(Object.keys(h.consultas[0].select).sort(), [...CAMPOS_PROYECTO, 'costeHoraActual'].sort());
    assert.deepEqual(Object.keys(body.empleados[0]).sort(), [...CAMPOS_PROYECTO, 'costeHoraActual'].sort());
    assert.equal(body.empleados[0].costeHoraActual, 91);
    assert.equal(h.consultas[0].include, undefined);
  }
});

test('career-select conserva su contrato seguro para Lorena y revisores', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'david.perez@internetoperadores.com']) {
    const h = harness({ email });
    const body = await (await h.get('?view=career-select')).json();
    assert.deepEqual(Object.keys(body), ['empleados']);
    assertSelectPlano(h.consultas[0], CAMPOS_CARRERA);
    assert.deepEqual(h.consultas[0].where, { estado: 'ACTIVO' });
    assert.equal(body.empleados.length, 1);
    assertSinPrivados(body.empleados);
    assert.deepEqual(h.checks, [{ area: 'admin.empleados', roles: ['CONTABILIDAD', 'RRHH'], session: h.session }]);
  }
});

test('guardia existente denegada: ninguna consulta ni bypass por revisor o rol', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'david.perez@internetoperadores.com']) {
    for (const query of ['', '?view=project-select', '?view=career-select']) {
      const h = harness({ email, role: 'SUPER_ADMIN', denied: true });
      const response = await h.get(query);
      assert.equal(response.status, 403);
      assert.deepEqual(h.consultas, []);
      assert.deepEqual(h.events, ['session', 'check']);
    }
  }
});

test('sin sesión, sin email o usuario no admin: 401 antes de guardias y consultas', async () => {
  for (const options of [{ noSession: true }, { email: null }, { userType: 'empleado' }]) {
    const h = harness(options);
    assert.equal((await h.get()).status, 401);
    assert.deepEqual(h.checks, []);
    assert.deepEqual(h.consultas, []);
  }
});

test('fallos de cualquier rama devuelven error genérico, nunca error.message ni SQL', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'david.perez@internetoperadores.com']) {
    for (const query of ['', '?view=project-select', '?view=career-select']) {
      const h = harness({ email, error: new Error('SQL SELECT salarioBase FROM condiciones_salariales; SECRET_FICTICIO') });
      const response = await h.get(query);
      assert.equal(response.status, 500);
      const body = await response.json();
      assert.deepEqual(body, { error: 'No se pudo cargar el listado de empleados' });
      assert.doesNotMatch(JSON.stringify(body), /SELECT|SQL|salarioBase|SECRET_FICTICIO|condiciones_salariales/);
      assert.equal(h.logs.length, 1);
    }
  }
});

// Detalle: aislamiento adicional para que ninguna prueba cargue Prisma, auth o una BD real.
const detalleRouteFile = 'app/api/admin/empleados/[id]/route.ts';
const detalleRouteJs = ts.transpileModule(readFileSync(detalleRouteFile, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const actuacionFicticia = {
  sessionId: 'actuacion-ficticia', actorId: '456', actorName: 'Actor ficticio',
  targetId: '123', targetName: 'Destino ficticio', expiresAt: '2026-12-31T00:00:00Z',
};

type DetalleHarnessOptions = HarnessOptions & { impersonation?: unknown; noEmpleado?: boolean };

function detalleHarness(options: DetalleHarnessOptions = {}) {
  const session = options.noSession ? null : {
    user: {
      id: '123',
      email: options.email === undefined ? 'lorena.gimeno@internetoperadores.com' : options.email,
      userType: options.userType || 'admin', role: options.role || 'CONTABILIDAD', roles: options.roles || ['RRHH'],
    },
    ...(options.impersonation !== undefined && { impersonation: options.impersonation }),
  };
  let fila = {
    ...empleadosFicticios[0],
    documentosLaborales: [{ id: 'documento-privado-ficticio' }],
    asignaciones: [{ activa: true, proyecto: { nombre: 'Proyecto ficticio' } }],
    nominas: [
      { ...empleadosFicticios[0].nominas[0], documentos: [{ driveItemId: 'documento-nomina-ficticio', tipo: 'NOMINA' }] },
      { anio: 2025, mes: 12, costeTotalEmpresa: 999, devengadoTotal: 999, netoPercibir: 999, irpf: 999, ssTrabajador: 999, ssEmpresa: 999, documentos: [] },
    ],
  };
  const events: string[] = [];
  const consultas: any[] = [];
  const checks: any[] = [];
  const logs: unknown[][] = [];
  const consultar = (operacion: 'findUnique' | 'update', query: any) => {
    events.push(operacion);
    consultas.push({ operacion, ...plain(query) });
    if (options.error) throw options.error;
    if (options.noEmpleado) return null;
    if (operacion === 'update') fila = { ...fila, ...query.data };
    if (!query.select) return fila;
    return Object.fromEntries(Object.entries(query.select)
      .filter(([, selected]) => selected)
      .map(([key]) => [key, fila[key as keyof typeof fila]]));
  };
  const prisma = new Proxy({ empleado: {
    findUnique: async (query: any) => consultar('findUnique', query),
    update: async (query: any) => consultar('update', query),
  } }, { get(target, key) {
    if (key !== 'empleado') throw new Error(`UNEXPECTED_DB_ACCESS:${String(key)}`);
    return target.empleado;
  } });
  const guardia = (metodo: 'read' | 'write') => async (area: string, roles: string[], existingSession: unknown) => {
    events.push(metodo);
    checks.push(plain({ metodo, area, roles, session: existingSession }));
    return options.denied ? Response.json({ error: `Sin permiso de ${metodo}` }, { status: 403 }) : null;
  };
  const imports: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    'next-auth': { getServerSession: async () => { events.push('session'); return session; } },
    '@/lib/auth': { authOptions: {} },
    '@/lib/prisma': { default: prisma, __esModule: true },
    '@/lib/api-admin-area-read': { checkAdminAreaRead: guardia('read'), checkAdminAreaWrite: guardia('write') },
    '@/lib/area5/personal-publico': personalPublico,
  };
  type Handler = (req: unknown, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  const module = { exports: {} as { GET: Handler; PATCH: Handler } };
  runInNewContext(detalleRouteJs, {
    module, exports: module.exports, URL, Date, Set, process,
    console: { error: (...args: unknown[]) => logs.push(args) },
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`UNEXPECTED_IMPORT:${name}`);
      return imports[name];
    },
  }, { filename: detalleRouteFile });
  const context = { params: Promise.resolve({ id: 'ficticio-0' }) };
  return {
    consultas, checks, events, logs, session,
    get: () => module.exports.GET({ url: 'https://example.invalid/api/admin/empleados/ficticio-0' }, context),
    patch: (body: unknown) => module.exports.PATCH({ json: async () => { events.push('json'); return body; } }, context),
  };
}

function assertFichaRrhh(body: any) {
  assert.deepEqual(Object.keys(body).sort(), ['empleado', 'vista']);
  assert.equal(body.vista, 'rrhh');
  assert.deepEqual(Object.keys(body.empleado).sort(), [...CAMPOS_RRHH].sort());
  assertSinPrivados([body.empleado]);
  assert.equal('documentosLaborales' in body.empleado, false);
  assert.equal('asignaciones' in body.empleado, false);
  assert.equal('resumenAnual' in body, false);
}

function assertGuardiaDetalle(h: ReturnType<typeof detalleHarness>, metodo: 'read' | 'write') {
  assert.deepEqual(h.checks, [{ metodo, area: 'admin.empleados', roles: ['CONTABILIDAD', 'RRHH'], session: h.session }]);
}

test('detalle: la revisión nativa exige allowlist base y ausencia de impersonation', () => {
  for (const email of ['david.perez@internetoperadores.com', ' VICTOR@LFGD.ES ']) {
    assert.equal(personalPublico.esRevisorPersonalNativo(email), true);
    assert.equal(personalPublico.esRevisorPersonalNativo(email, null), true);
    for (const impersonation of [actuacionFicticia, {}, false, 'actuacion-ficticia']) {
      assert.equal(personalPublico.esRevisorPersonalNativo(email, impersonation), false);
    }
  }
  for (const email of [null, undefined, 'lorena.gimeno@internetoperadores.com', 'admin@example.invalid']) {
    assert.equal(personalPublico.esRevisorPersonalNativo(email), false);
  }
});

test('detalle: allowlist del PATCH RRHH coincide exactamente con el handler administrativo', () => {
  assert.deepEqual([...personalPublico.camposPatchPersonalRrhh], ['departamento', 'categoria', 'estado']);
  assert.equal(Object.isFrozen(personalPublico.camposPatchPersonalRrhh), true);
  for (const body of [{}, { departamento: null }, { categoria: 'Categoría ficticia', estado: 'ACTIVO' }]) {
    assert.equal(personalPublico.esPatchPersonalRrhh(body), true);
  }
  for (const campo of [...PRIVADOS, 'documentosLaborales', 'salarioBase', 'costeTotalEmpresa', 'resumenAnual', 'nombreCompleto']) {
    assert.equal(personalPublico.esPatchPersonalRrhh({ departamento: 'Departamento ficticio', [campo]: undefined }), false, campo);
  }
});

for (const actor of [
  { email: 'lorena.gimeno@internetoperadores.com', role: 'CONTABILIDAD', roles: ['RRHH'] },
  { email: 'LORENA@internetoperadores.com', role: 'SUPER_ADMIN' },
  { email: 'otra.persona@internetoperadores.com', role: 'GERENTE' },
  { email: 'david.perez@internetoperadores.com', role: 'SUPER_ADMIN', impersonation: actuacionFicticia },
  { email: 'victor@internetoperadores.com', impersonation: actuacionFicticia },
]) test(`GET detalle RRHH: ${actor.email}, actuación=${'impersonation' in actor}`, async () => {
  const h = detalleHarness(actor);
  const response = await h.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assertFichaRrhh(await response.json());
  assert.equal(h.consultas.length, 1);
  assert.equal(h.consultas[0].operacion, 'findUnique');
  assert.deepEqual(h.consultas[0].where, { id: 'ficticio-0' });
  assertSelectPlano(h.consultas[0], CAMPOS_RRHH);
  assertGuardiaDetalle(h, 'read');
  assert.deepEqual(h.events, ['session', 'read', 'findUnique']);
});

for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
  test(`GET detalle salarial nativo ${email}: conserva include, respuesta y cálculo de 2026`, async () => {
    const h = detalleHarness({ email, role: 'RRHH' });
    const response = await h.get();
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ['empleado', 'resumenAnual']);
    assert.equal(body.empleado.costeHoraActual, 91);
    assert.equal(body.empleado.nominas[0].documentos[0].driveItemId, 'documento-nomina-ficticio');
    assert.deepEqual(body.resumenAnual, {
      mesesRegistrados: 1, totalCosteEmpresa: 300, totalDevengado: 200, totalNeto: 150,
      totalSSEmpresa: 100, totalSSTrabajador: 30, totalIRPF: 20, promedioCosteEmpresaMensual: 300,
    });
    assert.equal(h.consultas[0].select, undefined);
    assert.deepEqual(h.consultas[0].include, {
      nominas: {
        orderBy: [{ anio: 'desc' }, { mes: 'desc' }],
        include: { documentos: { select: { driveItemId: true, tipo: true }, orderBy: { tipo: 'desc' } } },
      },
      asignaciones: { include: { proyecto: true }, where: { activa: true } },
      imputaciones: { orderBy: { fecha: 'desc' }, take: 50, include: { proyecto: { select: { nombre: true, codigo: true } } } },
    });
    assertGuardiaDetalle(h, 'read');
  });
}

test('GET detalle: 404 sin empleado tanto en la ficha RRHH como en la rama salarial', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'victor@lfgd.es']) {
    const h = detalleHarness({ email, noEmpleado: true });
    const response = await h.get();
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Empleado no encontrado' });
    assert.equal(h.consultas.length, 1);
  }
});

test('PATCH administrativo: actualiza solo departamento/categoria/estado y devuelve la misma ficha RRHH', async () => {
  for (const actor of [
    { email: 'lorena.gimeno@internetoperadores.com' },
    { email: 'otra.persona@internetoperadores.com', role: 'SUPER_ADMIN' },
    { email: 'david.perez@internetoperadores.com', impersonation: actuacionFicticia },
  ]) {
    const h = detalleHarness(actor);
    const data = { departamento: 'Departamento nuevo ficticio', categoria: null, estado: 'BAJA' };
    const response = await h.patch(data);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    const body = await response.json();
    assertFichaRrhh(body);
    assert.equal(body.empleado.departamento, data.departamento);
    assert.equal(body.empleado.categoria, null);
    assert.equal(body.empleado.estado, 'BAJA');
    assert.equal(h.consultas.length, 1);
    assert.deepEqual(h.consultas[0].data, data);
    assert.deepEqual(h.consultas[0].where, { id: 'ficticio-0' });
    assertSelectPlano(h.consultas[0], CAMPOS_RRHH);
    assertGuardiaDetalle(h, 'write');
    assert.deepEqual(h.events, ['session', 'write', 'json', 'update']);
  }
});

test('PATCH sin revisión nativa: cualquier salario/relación/campo extra devuelve 403, no se elimina ni actualiza parcialmente', async () => {
  for (const actor of [
    { email: 'lorena.gimeno@internetoperadores.com', role: 'SUPER_ADMIN' },
    { email: 'otra.persona@internetoperadores.com', role: 'GERENTE' },
    { email: 'david.perez@internetoperadores.com', impersonation: actuacionFicticia },
    { email: 'victor@lfgd.es', impersonation: actuacionFicticia },
  ]) {
    for (const campo of [...PRIVADOS, 'documentosLaborales', 'salarioBase', 'costeTotalEmpresa', 'resumenAnual', 'nombreCompleto']) {
      for (const valor of [0, null, undefined, { set: 999 }]) {
        const h = detalleHarness(actor);
        const response = await h.patch({ departamento: 'No debe actualizarse', [campo]: valor });
        assert.equal(response.status, 403, `${actor.email}: ${campo}`);
        assert.deepEqual(await response.json(), { error: 'Solo se permiten campos administrativos' });
        assert.deepEqual(h.consultas, []);
        assertGuardiaDetalle(h, 'write');
        assert.deepEqual(h.events, ['session', 'write', 'json']);
      }
    }
  }
});

test('PATCH costeHoraActual nativo: mantiene actualización, valor cero/nulo y respuesta original de David/Víctor', async () => {
  for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
    for (const costeHoraActual of [42, 0, null]) {
      const h = detalleHarness({ email, role: 'RRHH' });
      const response = await h.patch({ departamento: 'Departamento ficticio actualizado', costeHoraActual });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(Object.keys(body), ['empleado']);
      assert.equal(body.empleado.costeHoraActual, costeHoraActual);
      assert.equal(h.consultas.length, 1);
      assert.deepEqual(h.consultas[0].data, { departamento: 'Departamento ficticio actualizado', costeHoraActual });
      assert.equal(h.consultas[0].select, undefined);
      assert.equal(h.consultas[0].include, undefined);
      assertGuardiaDetalle(h, 'write');
      assert.deepEqual(h.events, ['session', 'write', 'json', 'update']);
    }
  }
});

test('detalle: AREA5_REVISORES no amplía GET salarial ni autoriza PATCH de coste', async () => {
  const previous = process.env.AREA5_REVISORES;
  process.env.AREA5_REVISORES = 'lorena.gimeno@internetoperadores.com,admin@example.invalid';
  try {
    for (const email of ['lorena.gimeno@internetoperadores.com', 'admin@example.invalid']) {
      const lectura = detalleHarness({ email, role: 'SUPER_ADMIN' });
      assertFichaRrhh(await (await lectura.get()).json());
      const escritura = detalleHarness({ email, role: 'SUPER_ADMIN' });
      assert.equal((await escritura.patch({ costeHoraActual: 42 })).status, 403);
      assert.deepEqual(escritura.consultas, []);
    }
  } finally {
    if (previous === undefined) delete process.env.AREA5_REVISORES;
    else process.env.AREA5_REVISORES = previous;
  }
});

test('detalle: guardia Área4 denegada bloquea GET/PATCH incluso al revisor nativo antes de leer JSON o consultar', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'david.perez@internetoperadores.com']) {
    for (const metodo of ['read', 'write'] as const) {
      const h = detalleHarness({ email, role: 'SUPER_ADMIN', denied: true });
      const response = metodo === 'read' ? await h.get() : await h.patch({ costeHoraActual: 42 });
      assert.equal(response.status, 403);
      assert.deepEqual(h.consultas, []);
      assertGuardiaDetalle(h, metodo);
      assert.deepEqual(h.events, ['session', metodo]);
    }
  }
});

test('detalle: sin sesión/email o identidad no admin devuelve 401 sin guardias ni BD', async () => {
  for (const options of [{ noSession: true }, { email: null }, { userType: 'cliente' }]) {
    for (const metodo of ['GET', 'PATCH']) {
      const h = detalleHarness(options);
      const response = metodo === 'GET' ? await h.get() : await h.patch({ estado: 'BAJA' });
      assert.equal(response.status, 401);
      assert.deepEqual(h.checks, []);
      assert.deepEqual(h.consultas, []);
      assert.deepEqual(h.events, ['session']);
    }
  }
});

test('detalle: PATCH no objeto se rechaza sin consultar', async () => {
  for (const body of [null, [], 'texto', 42, true]) {
    const h = detalleHarness();
    const response = await h.patch(body);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Datos no válidos' });
    assert.deepEqual(h.consultas, []);
    assertGuardiaDetalle(h, 'write');
  }
});

test('detalle: GET/PATCH devuelven errores genéricos, nunca error.message ni SQL', async () => {
  for (const email of ['lorena.gimeno@internetoperadores.com', 'david.perez@internetoperadores.com']) {
    for (const metodo of ['GET', 'PATCH']) {
      const h = detalleHarness({ email, error: new Error('SQL SELECT salarioBase FROM condiciones_salariales; SECRET_FICTICIO') });
      const response = metodo === 'GET' ? await h.get() : await h.patch({ estado: 'BAJA' });
      assert.equal(response.status, 500);
      const body = await response.json();
      assert.deepEqual(body, { error: metodo === 'GET' ? 'No se pudo cargar la ficha del empleado' : 'No se pudo actualizar la ficha del empleado' });
      assert.doesNotMatch(JSON.stringify(body), /SELECT|SQL|salarioBase|SECRET_FICTICIO|condiciones_salariales/);
      assert.equal(h.logs.length, 1);
    }
  }
});
