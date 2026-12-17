import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as personalPublico from '../lib/area5/personal-publico';
import * as personalAccesoReal from '../lib/area5/personal-acceso';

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
  id?: string | null;
  email?: string | null;
  role?: string | null;
  roles?: string[];
  userType?: string;
  noSession?: boolean;
  denied?: boolean;
  error?: Error;
  principalError?: Error;
  sqlPrincipal?: PrincipalFicticio | null;
  impersonation?: unknown;
};

type PrincipalFicticio = { id: number; activo: boolean; rol: string; email: string };
const SELECT_PRINCIPAL = Object.freeze({ id: true, activo: true, rol: true, email: true });
// IDs y estado SQL ficticios: David/Víctor son GERENTE; Lorena no es propietaria.
// Ningún fixture de handler es el propietario canónico real de Área 4.
const OWNER_FICTICIO_ID = 900001; // Solo aserción de fixtures; no decide autoridad.
const principalLorena: PrincipalFicticio = { id: 123, activo: true, rol: 'CONTABILIDAD', email: 'lorena.gimeno@internetoperadores.com' };
const principalDavid: PrincipalFicticio = { id: 456, activo: true, rol: 'GERENTE', email: 'david.perez@internetoperadores.com' };
const principalesFicticios: readonly PrincipalFicticio[] = [
  principalLorena,
  principalDavid,
  { id: 789, activo: true, rol: 'GERENTE', email: 'victor@internetoperadores.com' },
  { id: 790, activo: true, rol: 'GERENTE', email: 'victor@lfgd.es' },
  { id: 321, activo: true, rol: 'GERENTE', email: 'otra.persona@internetoperadores.com' },
  { id: 322, activo: true, rol: 'SUPER_ADMIN', email: 'admin@example.invalid' },
];

function fixtureId(email: string | null | undefined): number {
  const normalizado = email?.trim().toLowerCase();
  return principalesFicticios.find(principal => principal.email === normalizado)?.id ?? 123;
}

function crearSession(options: HarnessOptions) {
  return options.noSession ? null : { user: {
    id: options.id === undefined ? String(fixtureId(options.email)) : options.id,
    email: options.email === undefined ? 'lorena.gimeno@internetoperadores.com' : options.email,
    userType: options.userType || 'admin',
    role: options.role === undefined ? 'CONTABILIDAD' : options.role,
    roles: options.roles || ['RRHH'],
  }, ...(options.impersonation !== undefined && { impersonation: options.impersonation }) };
}

function mockUsuarioAdmin(options: HarnessOptions, events: string[], consultasPrincipal: any[]) {
  const porId = new Map(principalesFicticios.map(principal => [principal.id, principal]));
  if (options.sqlPrincipal) porId.set(options.sqlPrincipal.id, options.sqlPrincipal);
  return { findUnique: async (query: any) => {
    events.push('principal.findUnique');
    consultasPrincipal.push(plain(query));
    assert.deepEqual(plain(query), { where: { id: query.where?.id }, select: SELECT_PRINCIPAL });
    assert.equal(Number.isSafeInteger(query.where.id) && query.where.id > 0, true);
    if (options.principalError) throw options.principalError;
    const principal = options.sqlPrincipal === null ? null : porId.get(query.where.id);
    return principal ? Object.fromEntries(Object.keys(query.select).map(key => [key, principal[key as keyof PrincipalFicticio]])) : null;
  } };
}

// Resolver REAL y predicado REAL de Área 4; solo SQL/auth son dobles cerrados.
const personalAccesoTemporal = personalAccesoReal;

function assertPrincipalSql(h: { consultasPrincipal: any[]; events: string[] }, id: number) {
  assert.deepEqual(h.consultasPrincipal, [{ where: { id }, select: SELECT_PRINCIPAL }]);
  const index = h.events.indexOf('principal.findUnique');
  assert.equal(index, h.events.indexOf('session') + 1);
  for (const event of ['check', 'read', 'write', 'json', 'findMany', 'findUnique', 'update']) {
    const siguienteIndex = h.events.indexOf(event);
    if (siguienteIndex !== -1) assert.ok(index < siguienteIndex, 'El principal SQL se resuelve antes del ACL, JSON y empleados');
  }
}

function harness(options: HarnessOptions = {}) {
  const session = crearSession(options);
  const events: string[] = [];
  const consultas: any[] = [];
  const consultasPrincipal: any[] = [];
  const checks: any[] = [];
  const logs: unknown[][] = [];
  const prisma = new Proxy({ usuarioAdmin: mockUsuarioAdmin(options, events, consultasPrincipal), empleado: { findMany: async (query: any) => {
    events.push('findMany');
    consultas.push(plain(query));
    if (options.error) throw options.error;
    const rows = empleadosFicticios.filter(e => !query.where?.estado || e.estado === query.where.estado);
    if (!query.select) return rows;
    return rows.map(row => Object.fromEntries(Object.entries(query.select)
      .filter(([, selected]) => selected)
      .map(([key]) => [key, row[key as keyof typeof row]])));
  } } }, { get(target, key) {
    if (key !== 'empleado' && key !== 'usuarioAdmin') throw new Error(`UNEXPECTED_DB_ACCESS:${String(key)}`);
    return target[key];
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
    '@/lib/area5/personal-acceso': personalAccesoTemporal,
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
  return { consultas, consultasPrincipal, checks, events, logs, session,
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

test('predicado legacy de revisión: solo emails base de David/Víctor; no sustituye la autoridad SQL', () => {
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

test('proyecto: selector booleano solo incluye coste con puedeVerSalarios; identificación legacy de Lorena no autoriza', () => {
  for (const email of ['lorena@internetoperadores.com', ' Lorena.Gimeno@InternetOperadores.com ', 'lorena.otro.apellido@internetoperadores.com', 'lorena@lfgd.es']) {
    assert.equal(personalPublico.esLorenaPersonal(email), true);
  }
  for (const email of ['victor@lfgd.es', 'otro@internetoperadores.com', 'lorenamaria@internetoperadores.com', 'lorena.gimeno@otro.invalid']) {
    assert.equal(personalPublico.esLorenaPersonal(email), false);
  }
  assertSelectPlano({ select: personalPublico.seleccionPersonalProyecto(false) }, CAMPOS_PROYECTO);
  assert.deepEqual(plain(personalPublico.seleccionPersonalProyecto(true)), { id: true, nombreCompleto: true, departamento: true, costeHoraActual: true });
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
  assertPrincipalSql(h, Number(h.session!.user.id));
  assert.deepEqual(h.events, ['session', 'principal.findUnique', 'check', 'findMany']);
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
    const h = harness({ email, role: 'GERENTE' });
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
    assertPrincipalSql(h, fixtureId(email));
    assert.deepEqual(h.events, ['session', 'principal.findUnique', 'check', 'findMany']);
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
    assertPrincipalSql(h, 123);
    assert.deepEqual(h.events, ['session', 'principal.findUnique', 'check', 'findMany']);
  }
});

test('project-select de revisores SQL GERENTE conserva costeHoraActual y su contrato original', async () => {
  for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
    const h = harness({ email, role: 'GERENTE' });
    const body = await (await h.get('?view=project-select')).json();
    assert.deepEqual(Object.keys(body), ['empleados']);
    assert.deepEqual(Object.keys(h.consultas[0].select).sort(), [...CAMPOS_PROYECTO, 'costeHoraActual'].sort());
    assert.deepEqual(Object.keys(body.empleados[0]).sort(), [...CAMPOS_PROYECTO, 'costeHoraActual'].sort());
    assert.equal(body.empleados[0].costeHoraActual, 91);
    assert.equal(h.consultas[0].include, undefined);
    assertPrincipalSql(h, fixtureId(email));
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
      assertPrincipalSql(h, fixtureId(email));
      assert.deepEqual(h.events, ['session', 'principal.findUnique', 'check']);
    }
  }
});

test('sin sesión o usuario no admin: 401 antes de guardias y consultas SQL o de empleados', async () => {
  for (const options of [{ noSession: true }, { userType: 'empleado' }]) {
    for (const query of ['', '?view=project-select', '?view=career-select']) {
      const h = harness(options);
      assert.equal((await h.get(query)).status, 401);
      assert.deepEqual(h.checks, []);
      assert.deepEqual(h.consultas, []);
      assert.deepEqual(h.consultasPrincipal, []);
      assert.deepEqual(h.events, ['session']);
    }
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
  const session = crearSession(options);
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
  const consultasPrincipal: any[] = [];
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
  const prisma = new Proxy({ usuarioAdmin: mockUsuarioAdmin(options, events, consultasPrincipal), empleado: {
    findUnique: async (query: any) => consultar('findUnique', query),
    update: async (query: any) => consultar('update', query),
  } }, { get(target, key) {
    if (key !== 'empleado' && key !== 'usuarioAdmin') throw new Error(`UNEXPECTED_DB_ACCESS:${String(key)}`);
    return target[key];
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
    '@/lib/area5/personal-acceso': personalAccesoTemporal,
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
    consultas, consultasPrincipal, checks, events, logs, session,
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

test('predicado legacy de detalle: allowlist base y ausencia de impersonation; no autoriza por JWT', () => {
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
  assertPrincipalSql(h, Number(h.session!.user.id));
  assert.deepEqual(h.events, ['session', 'principal.findUnique', 'read', 'findUnique']);
});

for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
  test(`GET detalle salarial nativo ${email}: conserva include, respuesta y cálculo de 2026`, async () => {
    const h = detalleHarness({ email, role: 'GERENTE' });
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
    assertPrincipalSql(h, fixtureId(email));
    assert.deepEqual(h.events, ['session', 'principal.findUnique', 'read', 'findUnique']);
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
    assertPrincipalSql(h, Number(h.session!.user.id));
    assert.deepEqual(h.events, ['session', 'principal.findUnique', 'write', 'json', 'update']);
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
        assertPrincipalSql(h, Number(h.session!.user.id));
        assert.deepEqual(h.events, ['session', 'principal.findUnique', 'write', 'json']);
      }
    }
  }
});

test('PATCH costeHoraActual nativo: mantiene actualización, valor cero/nulo y respuesta original de David/Víctor', async () => {
  for (const email of ['david.perez@internetoperadores.com', 'victor@internetoperadores.com', 'victor@lfgd.es']) {
    for (const costeHoraActual of [42, 0, null]) {
      const h = detalleHarness({ email, role: 'GERENTE' });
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
      assertPrincipalSql(h, fixtureId(email));
      assert.deepEqual(h.events, ['session', 'principal.findUnique', 'write', 'json', 'update']);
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
      assertPrincipalSql(h, fixtureId(email));
      assert.deepEqual(h.events, ['session', 'principal.findUnique', metodo]);
    }
  }
});

test('detalle: sin sesión o identidad no admin devuelve 401 sin guardias ni BD', async () => {
  for (const options of [{ noSession: true }, { userType: 'cliente' }]) {
    for (const metodo of ['GET', 'PATCH']) {
      const h = detalleHarness(options);
      const response = metodo === 'GET' ? await h.get() : await h.patch({ estado: 'BAJA' });
      assert.equal(response.status, 401);
      assert.deepEqual(h.checks, []);
      assert.deepEqual(h.consultas, []);
      assert.deepEqual(h.consultasPrincipal, []);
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

// Segunda tanda: 37 pruebas originales adaptadas + 12 regresiones = 49 esperadas.
// Ejecutar solo cuando el padre integre handlers, selector booleano y helper real.
function solicitudesPersonal(options: HarnessOptions) {
  const listado = harness(options);
  const proyecto = harness(options);
  const carrera = harness(options);
  const detalle = detalleHarness(options);
  const patch = detalleHarness(options);
  return [
    { nombre: 'lista default', h: listado, invoke: () => listado.get() },
    { nombre: 'project-select', h: proyecto, invoke: () => proyecto.get('?view=project-select') },
    { nombre: 'career-select', h: carrera, invoke: () => carrera.get('?view=career-select') },
    { nombre: 'GET detalle', h: detalle, invoke: () => detalle.get() },
    { nombre: 'PATCH coste', h: patch, invoke: () => patch.patch({ departamento: 'No actualizar parcialmente', costeHoraActual: 42 }) },
  ];
}

async function assertAccesoRrhhSql(options: HarnessOptions, idSql: number) {
  const listado = harness(options);
  const respuestaListado = await listado.get('?periodo=mes&mes=2&anio=2026');
  const lista = await respuestaListado.json();
  assert.equal(respuestaListado.status, 200);
  assert.equal(respuestaListado.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(lista.vista, 'rrhh');
  assert.deepEqual(lista.totales, { totalEmpleados: 2, totalActivos: 1 });
  assertSinPrivados(lista.empleados);
  assertSelectPlano(listado.consultas[0], CAMPOS_RRHH);
  assertPrincipalSql(listado, idSql);
  assert.deepEqual(listado.events, ['session', 'principal.findUnique', 'check', 'findMany']);

  const detalle = detalleHarness(options);
  const respuestaDetalle = await detalle.get();
  assert.equal(respuestaDetalle.status, 200);
  assert.equal(respuestaDetalle.headers.get('Cache-Control'), 'private, no-store');
  assertFichaRrhh(await respuestaDetalle.json());
  assertSelectPlano(detalle.consultas[0], CAMPOS_RRHH);
  assertPrincipalSql(detalle, idSql);
  assertGuardiaDetalle(detalle, 'read');
  assert.deepEqual(detalle.events, ['session', 'principal.findUnique', 'read', 'findUnique']);

  const patch = detalleHarness(options);
  const respuestaPatch = await patch.patch({ departamento: 'No actualizar parcialmente', costeHoraActual: 42 });
  assert.equal(respuestaPatch.status, 403);
  assert.deepEqual(await respuestaPatch.json(), { error: 'Solo se permiten campos administrativos' });
  assert.deepEqual(patch.consultas, []);
  assertPrincipalSql(patch, idSql);
  assertGuardiaDetalle(patch, 'write');
  assert.deepEqual(patch.events, ['session', 'principal.findUnique', 'write', 'json']);

  const proyecto = harness(options);
  const respuestaProyecto = await proyecto.get('?view=project-select');
  const bodyProyecto = await respuestaProyecto.json();
  assert.equal(respuestaProyecto.status, 200);
  assert.equal(respuestaProyecto.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Object.keys(bodyProyecto), ['empleados']);
  assertSelectPlano(proyecto.consultas[0], CAMPOS_PROYECTO);
  assertSinPrivados(bodyProyecto.empleados);
  assert.ok(bodyProyecto.empleados.every((fila: any) => Object.keys(fila).sort().join() === [...CAMPOS_PROYECTO].sort().join()));
  assertPrincipalSql(proyecto, idSql);
  assert.deepEqual(proyecto.checks, [{ area: 'admin.proyectos', roles: [], session: proyecto.session }]);
  assert.deepEqual(proyecto.events, ['session', 'principal.findUnique', 'check', 'findMany']);
}

async function assertAccesoSalarialSql(options: HarnessOptions, idSql: number) {
  const listado = harness(options);
  const respuestaListado = await listado.get('?periodo=mes&mes=2&anio=2026&estado=ACTIVO');
  const lista = await respuestaListado.json();
  assert.equal(respuestaListado.status, 200);
  assert.deepEqual(Object.keys(lista).sort(), ['empleados', 'totales']);
  assert.equal(lista.empleados[0].costeHoraActual, 91);
  assert.equal(lista.empleados[0].condicionesSalariales[0].salarioBase, 999);
  assert.equal(lista.totales.totalCosteEmpresa, 310);
  assert.equal(listado.consultas[0].select, undefined);
  assert.ok(listado.consultas[0].include.nominas);
  assertPrincipalSql(listado, idSql);
  assert.deepEqual(listado.events, ['session', 'principal.findUnique', 'check', 'findMany']);

  const detalle = detalleHarness(options);
  const respuestaDetalle = await detalle.get();
  const ficha = await respuestaDetalle.json();
  assert.equal(respuestaDetalle.status, 200);
  assert.deepEqual(Object.keys(ficha).sort(), ['empleado', 'resumenAnual']);
  assert.equal(ficha.empleado.costeHoraActual, 91);
  assert.equal(ficha.resumenAnual.totalCosteEmpresa, 300);
  assert.equal(detalle.consultas[0].select, undefined);
  assert.ok(detalle.consultas[0].include.nominas);
  assertPrincipalSql(detalle, idSql);
  assertGuardiaDetalle(detalle, 'read');

  const patch = detalleHarness(options);
  const respuestaPatch = await patch.patch({ costeHoraActual: 0 });
  assert.equal(respuestaPatch.status, 200);
  const actualizado = await respuestaPatch.json();
  assert.deepEqual(Object.keys(actualizado), ['empleado']);
  assert.equal(actualizado.empleado.costeHoraActual, 0);
  assert.deepEqual(patch.consultas[0].data, { costeHoraActual: 0 });
  assert.equal(patch.consultas[0].select, undefined);
  assertPrincipalSql(patch, idSql);
  assertGuardiaDetalle(patch, 'write');
  assert.deepEqual(patch.events, ['session', 'principal.findUnique', 'write', 'json', 'update']);

  const proyecto = harness(options);
  const respuestaProyecto = await proyecto.get('?view=project-select');
  const bodyProyecto = await respuestaProyecto.json();
  assert.equal(respuestaProyecto.status, 200);
  assert.deepEqual(Object.keys(bodyProyecto), ['empleados']);
  assert.deepEqual(proyecto.consultas[0].select, { id: true, nombreCompleto: true, departamento: true, costeHoraActual: true });
  assert.equal(proyecto.consultas[0].include, undefined);
  assert.equal(bodyProyecto.empleados[0].costeHoraActual, 91);
  assertPrincipalSql(proyecto, idSql);
  assert.deepEqual(proyecto.events, ['session', 'principal.findUnique', 'check', 'findMany']);
}

async function assertActorRechazado(options: HarnessOptions, idSql?: number) {
  for (const { nombre, h, invoke } of solicitudesPersonal(options)) {
    const respuesta = await invoke();
    assert.equal(respuesta.status, 403, nombre);
    assert.deepEqual(Object.keys(await respuesta.json()), ['error'], nombre);
    assert.deepEqual(h.consultas, [], `${nombre}: no debe consultar empleados`);
    assert.deepEqual(h.checks, [], `${nombre}: principal inválido se rechaza antes de ACL`);
    assert.deepEqual(h.events, idSql === undefined ? ['session'] : ['session', 'principal.findUnique'], nombre);
    if (idSql === undefined) assert.deepEqual(h.consultasPrincipal, []);
    else assertPrincipalSql(h, idSql);
  }
}

test('SQL vs JWT obsoleto: JWT David/SUPER_ADMIN pero ID de Lorena no obtiene salarios ni coste en ninguna rama', async () => {
  await assertAccesoRrhhSql({ id: String(principalLorena.id), email: principalDavid.email, role: 'SUPER_ADMIN', roles: ['GERENTE', 'RRHH'] }, principalLorena.id);
});

test('SQL vs JWT obsoleto: mismo email base con rol SQL revocado no obtiene salarios ni coste', async () => {
  for (const principal of principalesFicticios.filter(fila => fila.rol === 'GERENTE' && personalPublico.esRevisorPersonal(fila.email))) {
    for (const rol of ['RRHH', 'CONTABILIDAD', 'SUPER_ADMIN']) {
      await assertAccesoRrhhSql({ id: String(principal.id), email: principal.email, role: 'GERENTE', roles: ['GERENTE'], sqlPrincipal: { ...principal, rol } }, principal.id);
    }
  }
});

test('SQL vs JWT inverso: JWT Lorena/CONTABILIDAD pero ID de David GERENTE conserva salarios y coste', async () => {
  await assertAccesoSalarialSql({ id: String(principalDavid.id), email: principalLorena.email, role: 'CONTABILIDAD', roles: ['RRHH'] }, principalDavid.id);
});

test('Prisma principal: select explícito de id/activo/rol/email y una resolución SQL por solicitud en las cinco ramas', async () => {
  for (const principal of [principalLorena, principalDavid]) {
    for (const { h, invoke } of solicitudesPersonal({ id: String(principal.id), email: principal.email, role: principal.rol })) {
      await invoke();
      assertPrincipalSql(h, principal.id);
      assert.equal(h.consultasPrincipal[0].include, undefined);
      assert.deepEqual(Object.keys(h.consultasPrincipal[0].select).sort(), ['activo', 'email', 'id', 'rol']);
      assert.ok(Object.values(h.consultasPrincipal[0].select).every(value => value === true));
      assert.notEqual(principal.id, OWNER_FICTICIO_ID);
    }
  }
});

test('JWT sin email ni rol no suplanta SQL: sesión admin con ID válido conserva la decisión del principal SQL', async () => {
  for (const email of [null, '']) {
    await assertAccesoRrhhSql({ id: String(principalLorena.id), email, role: null, roles: [] }, principalLorena.id);
    await assertAccesoSalarialSql({ id: String(principalDavid.id), email, role: null, roles: [] }, principalDavid.id);
  }
});

test('principal SQL no encontrado: 403 en lista, selectores, GET y PATCH antes de ACL, JSON o empleados', async () => {
  await assertActorRechazado({ id: '999999', email: principalDavid.email, role: 'GERENTE' }, 999999);
  await assertActorRechazado({ id: String(principalDavid.id), email: principalDavid.email, role: 'GERENTE', sqlPrincipal: null }, principalDavid.id);
});

test('principal SQL inactivo: 403 en lista, selectores, GET y PATCH aunque JWT conserve David GERENTE', async () => {
  for (const principal of [principalLorena, principalDavid]) {
    await assertActorRechazado({ id: String(principal.id), email: principalDavid.email, role: 'GERENTE', sqlPrincipal: { ...principal, activo: false } }, principal.id);
  }
});

test('ID de actor inválido: 403 en todas las ramas sin ACL, JSON, consulta de principal ni empleados', async () => {
  for (const id of [null, '', ' ', '0', '-1', 'no-numero', '123.5', 'NaN', 'Infinity', '9007199254740992']) {
    await assertActorRechazado({ id, email: principalDavid.email, role: 'SUPER_ADMIN', roles: ['GERENTE'] });
  }
});

test('project-select de cualquier principal activo no revisor excluye coste, no solo Lorena', async () => {
  for (const principal of principalesFicticios.filter(fila => !personalPublico.esRevisorPersonal(fila.email))) {
    const h = harness({ id: String(principal.id), email: principalDavid.email, role: 'SUPER_ADMIN' });
    const respuesta = await h.get('?view=project-select');
    const body = await respuesta.json();
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(Object.keys(body), ['empleados']);
    assertSelectPlano(h.consultas[0], CAMPOS_PROYECTO);
    assertSinPrivados(body.empleados);
    assertPrincipalSql(h, principal.id);
    assert.deepEqual(h.checks, [{ area: 'admin.proyectos', roles: [], session: h.session }]);
  }
});

test('actuación no nula: David/Víctor SQL GERENTE nunca recuperan salarios ni PATCH/selector de coste, incluso con false o vacío', async () => {
  for (const principal of [principalDavid, principalesFicticios.find(fila => fila.id === 790)!]) {
    for (const impersonation of [actuacionFicticia, {}, false, '', 0, 'actuacion-ficticia']) {
      await assertAccesoRrhhSql({ id: String(principal.id), email: principal.email, role: 'GERENTE', impersonation }, principal.id);
    }
  }
});

test('actuación ausente o null: principal SQL David GERENTE sí conserva salarios y coste', async () => {
  for (const impersonation of [undefined, null]) {
    await assertAccesoSalarialSql({ id: String(principalDavid.id), email: principalDavid.email, role: 'GERENTE', impersonation }, principalDavid.id);
  }
});

test('error al resolver principal SQL: 500 genérico en todas las ramas, sin ACL, JSON ni consulta de empleados', async () => {
  const principalError = new Error('SQL SELECT email, rol FROM usuarioAdmin; SECRET_PRINCIPAL_FICTICIO');
  for (const { nombre, h, invoke } of solicitudesPersonal({ id: String(principalDavid.id), email: principalDavid.email, role: 'GERENTE', principalError })) {
    const respuesta = await invoke();
    assert.equal(respuesta.status, 500, nombre);
    const error = nombre === 'GET detalle' ? 'No se pudo cargar la ficha del empleado'
      : nombre === 'PATCH coste' ? 'No se pudo actualizar la ficha del empleado'
      : 'No se pudo cargar el listado de empleados';
    const body = await respuesta.json();
    assert.deepEqual(body, { error });
    assert.doesNotMatch(JSON.stringify(body), /SQL|SELECT|usuarioAdmin|SECRET_PRINCIPAL_FICTICIO/);
    assert.deepEqual(h.consultas, []);
    assert.deepEqual(h.checks, []);
    assert.deepEqual(h.events, ['session', 'principal.findUnique']);
    assertPrincipalSql(h, principalDavid.id);
    assert.equal(h.logs.length, 1);
  }
});
