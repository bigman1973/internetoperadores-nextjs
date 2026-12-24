import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

/**
 * Offline: pnpm exec tsx scripts/test-area5-nominas-propias.ts
 * Ejecuta el servicio REAL con transpileModule + VM, sin imports de runtime,
 * Prisma real, red, Graph, env, MAC ni ledger. El guard autenticado es una
 * precondición del llamador: estos tests no acreditan su verificación.
 * Los únicos dobles son las cuatro tablas inyectadas; todo acceso imprevisto falla.
 */
const filename = resolve(__dirname, '../lib/area5/nominas-propias.ts');
const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
  fileName: filename,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});
assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0);
const mod = { exports: {} as Record<string, any> };
vm.runInNewContext(compiled.outputText, {
  module: mod,
  exports: mod.exports,
  require: (name: string) => { throw new Error(`Import de runtime no autorizado: ${name}`); },
}, { filename, timeout: 1000 });
const { readOwnPayroll, resolveOwnPayrollDocument } = mod.exports;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const params = (value = '') => new URLSearchParams(value);
type Query = Record<string, any>;
type User = { id: number; activo: boolean; email: string; rol: string };
type Employee = { id: string; nombreCompleto: string; email: string; estado: string; nif: string };
const users: User[] = [
  { id: 3, activo: true, email: 'victor@example.invalid', rol: 'SUPER_ADMIN' },
  { id: 5, activo: true, email: 'jesus@example.invalid', rol: 'VISOR' },
  { id: 7, activo: true, email: 'alejandro@example.invalid', rol: 'VISOR' },
  { id: 52, activo: true, email: 'david.perez@internetoperadores.com', rol: 'GERENTE' },
];
const employees: Employee[] = users.map(user => ({
  id: `emp-${user.id}`, nombreCompleto: ({ 3: 'Víctor', 5: 'Jesús', 7: 'Alejandro', 52: 'David' } as Record<number, string>)[user.id],
  email: user.email.toUpperCase(), estado: 'ACTIVO', nif: `nif-privado-${user.id}`,
}));
const session = (id: unknown = '5', email = 'token-obsoleto@example.invalid', role = 'SUPER_ADMIN') => ({
  user: { id, email, role, roles: ['RRHH'], name: 'Nombre JWT no fiable', userType: 'admin' },
});
const acting = (targetId: unknown = '7', actorId: unknown = '3') => ({
  ...session(targetId), impersonation: { targetId, actorId, actorName: 'Víctor', targetName: 'Alejandro', sessionId: 'guard-fixture', expiresAt: '2099-01-01T00:00:00Z' },
});
const payroll = (owner = 5, id = `nom-${owner}`, extra: Query = {}) => ({
  id, empleadoId: `emp-${owner}`, mes: 12, anio: 2026,
  devengadoTotal: 2000, netoPercibir: 1600, liquidacionNeto: null, liquidacionDevengado: null,
  irpf: 300, ssTrabajador: 100, documentos: [{ driveItemId: `pdf_${owner}`, tipo: 'NOMINA' }], archivoUrl: null,
  email: 'NO-MOSTRAR@example.invalid', nif: 'NO-MOSTRAR-NIF', bank: 'NO-MOSTRAR-IBAN',
  costeTotalEmpresa: 9999, ssEmpresa: 8888, salarioBase: 1234, archivoNombre: 'NO-MOSTRAR.pdf',
  empleado: { id: `emp-${owner}`, email: 'NO-MOSTRAR', nombreCompleto: 'NO-MOSTRAR' },
  ...extra,
});
const expectedSelect = {
  id: true, mes: true, anio: true, devengadoTotal: true, netoPercibir: true,
  liquidacionNeto: true, liquidacionDevengado: true, irpf: true, ssTrabajador: true,
  documentos: { select: { driveItemId: true, tipo: true }, orderBy: { tipo: 'desc' } }, archivoUrl: true,
};
type Options = {
  users?: User[];
  employees?: Employee[];
  rows?: Query[];
  documents?: { driveItemId: string; empleadoId: string | null }[];
  fail?: string;
  principalOverride?: Query;
};
function fixture(options: Options = {}) {
  const calls: { operation: string; query: Query }[] = [];
  const unexpected: string[] = [];
  const liveUsers = options.users ?? users;
  const liveEmployees = options.employees ?? employees;
  const rows = options.rows ?? users.map(user => payroll(user.id));
  const documents = options.documents ?? users.map(user => ({ driveItemId: `pdf_${user.id}`, empleadoId: `emp-${user.id}` }));
  const forbidden = (operation: string): never => { unexpected.push(operation); throw new Error(`Operación inesperada: ${operation}`); };
  function run(operation: string, input: Query): any {
    const query = plain(input);
    calls.push({ operation, query });
    if (options.fail === operation) throw new Error('SQL sintético privado');
    if (operation === 'usuarioAdmin.findUnique') {
      assert.deepEqual(query.select, { id: true, activo: true, email: true });
      assert.deepEqual(Object.keys(query.where), ['id']);
      assert.equal(typeof query.where.id, 'number');
      return options.principalOverride ?? liveUsers.find(user => user.id === query.where.id) ?? null;
    }
    if (operation === 'empleado.findFirst') {
      assert.deepEqual(query.select, { id: true, nombreCompleto: true });
      assert.deepEqual(Object.keys(query.where).sort(), ['email', 'estado']);
      assert.equal(query.where.email.mode, 'insensitive');
      assert.equal(query.where.estado, 'ACTIVO');
      assert.ok(liveUsers.some(user => user.email === query.where.email.equals), 'El email debe proceder de SQL');
      return liveEmployees.find(employee => employee.email.toLowerCase() === query.where.email.equals.toLowerCase() && employee.estado === 'ACTIVO') ?? null;
    }
    if (operation === 'nomina.findMany') {
      assert.deepEqual(Object.keys(query.where), ['empleadoId']);
      assert.deepEqual(query.orderBy, [{ anio: 'desc' }, { mes: 'desc' }, { id: 'desc' }]);
      assert.deepEqual(query.select, expectedSelect);
      assert.equal(query.take, 26);
      assert.ok(Number.isInteger(query.skip) && query.skip >= 0 && query.skip <= 100000);
      return rows.filter(row => row.empleadoId === query.where.empleadoId)
        .sort((a, b) => b.anio - a.anio || b.mes - a.mes || b.id.localeCompare(a.id))
        .slice(query.skip, query.skip + query.take);
    }
    if (operation === 'nominaDocumento.findUnique') {
      assert.deepEqual(Object.keys(query.where), ['driveItemId']);
      assert.equal(typeof query.where.driveItemId, 'string');
      assert.deepEqual(query.select, { nomina: { select: { empleadoId: true } } });
      const document = documents.find(document => document.driveItemId === query.where.driveItemId);
      return document ? { nomina: document.empleadoId === null ? null : { empleadoId: document.empleadoId } } : null;
    }
    if (operation === 'nominaDocumento.findMany') {
      assert.deepEqual(Object.keys(query).sort(), ['select', 'where']);
      assert.deepEqual(Object.keys(query.where), ['driveItemId']);
      assert.deepEqual(Object.keys(query.where.driveItemId), ['in']);
      assert.deepEqual(query.select, { driveItemId: true, nomina: { select: { empleadoId: true } } });
      const ids = query.where.driveItemId.in;
      assert.ok(Array.isArray(ids) && ids.length > 0 && ids.length <= 25);
      assert.ok(ids.every((id: unknown) => typeof id === 'string'));
      assert.equal(new Set(ids).size, ids.length, 'El lote no repite ids');
      return documents.filter(document => ids.includes(document.driveItemId)).map(document => ({
        driveItemId: document.driveItemId,
        nomina: document.empleadoId === null ? null : { empleadoId: document.empleadoId },
      }));
    }
    if (operation === 'nomina.findFirst') {
      assert.deepEqual(Object.keys(query.where).sort(), ['archivoUrl', 'empleadoId']);
      assert.deepEqual(query.select, { id: true });
      assert.equal(typeof query.where.empleadoId, 'string');
      return rows.find(row => row.empleadoId === query.where.empleadoId && row.archivoUrl === query.where.archivoUrl) ?? null;
    }
    return forbidden(operation);
  }
  const model = (name: string, methods: string[]) => new Proxy(Object.fromEntries(methods.map(method => [method, async (query: Query) => run(`${name}.${method}`, query)])), {
    get(target, key) {
      if (typeof key === 'string' && !Object.hasOwn(target, key)) return forbidden(`${name}.${key}`);
      return Reflect.get(target, key);
    },
  });
  const db = new Proxy({
    usuarioAdmin: model('usuarioAdmin', ['findUnique']), empleado: model('empleado', ['findFirst']),
    nomina: model('nomina', ['findMany', 'findFirst']), nominaDocumento: model('nominaDocumento', ['findUnique', 'findMany']),
  }, { get(target, key) { return key in target ? Reflect.get(target, key) : forbidden(String(key)); } });
  return {
    calls, unexpected,
    read: (s: any = session(), q = params()) => readOwnPayroll(db, s, q),
    document: (s: any = session(), fileId: any = 'pdf_5', q = params()) => resolveOwnPayrollDocument(db, s, fileId, q),
  };
}

for (const id of [5, 7, 3, 52]) test(`id ${id}: Jesús/Alejandro y David/Víctor solo ven lo propio, sin importar rol/email JWT`, async () => {
  const f = fixture();
  const result = plain(await f.read(session(String(id), 'otro-empleado@example.invalid', 'ROL-OBSOLETO')));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.empleado, { nombreCompleto: employees.find(employee => employee.id === `emp-${id}`)!.nombreCompleto });
  assert.deepEqual(result.body.nominas.map((row: Query) => row.id), [`nom-${id}`]);
  assert.equal(result.body.isImpersonating, false);
  assert.equal(result.body.hayMas, false);
  assert.equal(result.body.offset, 0);
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany']);
  assert.equal(f.calls[0].query.where.id, id);
  assert.equal(f.calls[1].query.where.email.equals, users.find(user => user.id === id)!.email);
  assert.deepEqual(f.unexpected, []);
});

test('SQL email/rol vivos sustituyen completamente el JWT obsoleto', async () => {
  const changed = { ...users[1], email: 'nueva-identidad@example.invalid', rol: 'VISOR' };
  const f = fixture({ users: [changed], employees: [{ ...employees[1], email: changed.email.toUpperCase() }] });
  const s = session('5', users[0].email, 'SUPER_ADMIN');
  assert.equal((await f.read(s)).status, 200);
  assert.equal(f.calls[1].query.where.email.equals, changed.email);
  assert.deepEqual(plain(await f.document(s)), { ok: true, fileId: 'pdf_5' });
});

test('acting Alejandro RO: identidad 7, no hereda nóminas ni privilegios del owner actor 3', async () => {
  const f = fixture();
  const s = acting();
  const result = await f.read(s);
  assert.equal(result.status, 200);
  assert.equal(result.body.isImpersonating, true);
  assert.deepEqual(plain(result.body.nominas.map((row: Query) => row.id)), ['nom-7']);
  assert.deepEqual(plain(await f.document(s, 'pdf_7')), { ok: true, fileId: 'pdf_7' });
  assert.deepEqual(plain(await f.document(s, 'pdf_3')), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.ok(f.calls.filter(call => call.operation === 'usuarioAdmin.findUnique').every(call => call.query.where.id === 7));
});

for (const actorId of ['52', '3', 'actor-no-usado']) test(`actor ${actorId} nunca se resuelve ni concede autoridad`, async () => {
  const f = fixture();
  assert.equal((await f.read(acting('7', actorId))).status, 200);
  assert.ok(f.calls.filter(call => call.operation === 'usuarioAdmin.findUnique').every(call => call.query.where.id === 7));
});

for (const impersonation of [{}, { targetId: 7 }, { targetId: '07' }, { targetId: '5' }, { targetId: '7\n' }, false, 'acting', []]) {
  test(`acting inválido/mismatch ${JSON.stringify(impersonation)} no toca SQL`, async () => {
    const f = fixture();
    const s = { ...session('7'), impersonation };
    assert.equal((await f.read(s)).status, 403);
    assert.equal((await f.document(s)).status, 403);
    assert.equal(f.calls.length, 0);
  });
}

for (const s of [null, undefined, {}, { user: null }]) test(`sesión ausente ${JSON.stringify(s)}: 401`, async () => {
  const f = fixture();
  // undefined se pasa explícitamente al servicio; los helpers tienen defaults.
  if (s === undefined) {
    const closedDb = new Proxy({}, { get() { throw Error('No debe consultar SQL'); } });
    assert.equal((await readOwnPayroll(closedDb, s, params())).status, 401);
    assert.equal((await resolveOwnPayrollDocument(closedDb, s, 'pdf_5', params())).status, 401);
  } else {
    assert.equal((await f.read(s)).status, 401);
    assert.equal((await f.document(s)).status, 401);
  }
  assert.equal(f.calls.length, 0);
});

for (const id of [undefined, null, 5, '', '0', '-5', '05', '5.0', '5e0', ' 5', '5 ', '5\n', '5x', 'Infinity', 'NaN', '2147483648', '9007199254740993']) {
  test(`id no decimal Prisma válido ${JSON.stringify(id)}: 403 sin SQL`, async () => {
    const f = fixture();
    const s = session(); s.user.id = id;
    assert.equal((await f.read(s)).status, 403);
    assert.equal((await f.document(s)).status, 403);
    assert.equal(f.calls.length, 0);
  });
}
for (const userType of ['cliente', 'ADMIN', '', undefined]) test(`userType ${String(userType)} no se acepta`, async () => {
  const f = fixture(); const s: any = session(); s.user.userType = userType;
  assert.equal((await f.read(s)).status, 403);
  assert.equal((await f.document(s)).status, 403);
  assert.equal(f.calls.length, 0);
});
for (const [label, options] of [
  ['usuario SQL desaparecido', { users: [] }],
  ['usuario SQL inactivo', { users: [{ ...users[1], activo: false }] }],
  ['id SQL discordante', { principalOverride: { ...users[1], id: 7 } }],
  ['email SQL vacío', { users: [{ ...users[1], email: '   ' }] }],
] as [string, Options][]) test(`${label}: 403 sin resolver empleado`, async () => {
  const f = fixture(options);
  assert.equal((await f.read()).status, 403);
  assert.equal((await f.document()).status, 403);
  assert.ok(f.calls.every(call => call.operation === 'usuarioAdmin.findUnique'));
});
for (const estado of ['BAJA', 'EXCEDENCIA', 'SIN-FICHA']) test(`empleado ${estado}: 404 sin nóminas/documentos`, async () => {
  const f = fixture({ employees: estado === 'SIN-FICHA' ? [] : [{ ...employees[1], estado }] });
  assert.equal((await f.read()).status, 404);
  assert.equal((await f.document()).status, 404);
  assert.ok(f.calls.every(call => ['usuarioAdmin.findUnique', 'empleado.findFirst'].includes(call.operation)));
});

for (const value of [
  'as=victor@example.invalid', 'email=victor@example.invalid', 'id=3', 'empleadoId=emp-3',
  'userId=3', 'targetId=3', 'actorId=3', 'rol=SUPER_ADMIN', 'take=1000', 'limit=100',
  'foo=bar', 'offset=0&as=otro', 'offset=0&offset=25', 'offset=', 'offset=-1',
  'offset=1.5', 'offset=1e2', 'offset=NaN', 'offset=Infinity', 'offset=%201',
  'offset=01', 'offset=1%0A', 'offset=100001', 'offset=9007199254740993',
]) test(`consulta de lista rechazada antes de SQL: ${value}`, async () => {
  const f = fixture(); assert.equal((await f.read(session(), params(value))).status, 400); assert.equal(f.calls.length, 0);
});

for (const value of ['', 'abc', 'x'.repeat(221), '../otro', 'a/bc', 'a\\bc', 'a%2fbc', 'abcd?x', 'abcd#x', 'abcd\n', 'https://evil.invalid/x', 5, null]) {
  test(`fileId inválido ${JSON.stringify(value)}: 400 antes de SQL`, async () => {
    const f = fixture(); assert.equal((await f.document(session(), value)).status, 400); assert.equal(f.calls.length, 0);
  });
}
for (const query of ['as=otro', 'offset=0', 'email=otro', 'download=1', '=']) test(`documento no admite query: ${query}`, async () => {
  const f = fixture(); assert.equal((await f.document(session(), 'pdf_5', params(query))).status, 400); assert.equal(f.calls.length, 0);
});

for (const id of [5, 7, 3, 52]) test(`descarga ${id} propia sí; PDF ajeno no, aunque sea owner/revisor`, async () => {
  const f = fixture(); const s = session(String(id));
  assert.deepEqual(plain(await f.document(s, `pdf_${id}`)), { ok: true, fileId: `pdf_${id}` });
  const other = id === 5 ? 7 : 5;
  assert.deepEqual(plain(await f.document(s, `pdf_${other}`)), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.deepEqual(plain(await f.document(s, 'pdf_inexistente')), { ok: false, status: 403, error: 'Acceso no permitido' });
  for (const call of f.calls) {
    if (call.operation === 'nominaDocumento.findUnique') assert.deepEqual(Object.keys(call.query.where), ['driveItemId']);
    if (call.operation === 'nomina.findFirst') assert.equal(call.query.where.empleadoId, `emp-${id}`);
  }
});

test('legacy local exacto se reescribe y autoriza solo por empleadoId SQL', async () => {
  const fileId = 'ABCD!_.~-2026';
  const f = fixture({ rows: [payroll(5, 'nom-5', { documentos: [], archivoUrl: `/api/admin/nominas/download/${fileId}` })], documents: [] });
  const result = await f.read();
  assert.deepEqual(plain(result.body.nominas[0].documentos), [{ url: `/api/empleado/nominas/documento/${encodeURIComponent(fileId)}`, tipo: 'NOMINA' }]);
  assert.deepEqual(plain(await f.document(session(), fileId)), { ok: true, fileId });
  assert.equal((await f.document(session('7'), fileId)).status, 403);
  assert.equal(Object.hasOwn(result.body.nominas[0], 'archivoUrl'), false);
});

for (const archivoUrl of [
  'https://graph.microsoft.com/v1.0/drive/items/pdf_5/content', 'https://evil.invalid/pdf_5',
  '//evil.invalid/pdf_5', 'javascript:alert(1)', '/api/admin/nominas/download/pdf_5?x=1',
  '/api/admin/nominas/download/pdf_5#frag', '/api/admin/nominas/download/pdf_5/',
  '/api/admin/nominas/download/pdf_5\n', '/api/admin/nominas/download/pdf%5F5',
  '/api/admin/nominas/download/abc', `/api/admin/nominas/download/${'a'.repeat(221)}`,
  '/api/admin/nominas/download/../pdf_5',
]) test(`URL arbitraria/legacy no exacta nunca se devuelve ni autoriza: ${JSON.stringify(archivoUrl)}`, async () => {
  const f = fixture({ rows: [payroll(5, 'nom-5', { documentos: [], archivoUrl })], documents: [] });
  const result = await f.read();
  assert.deepEqual(plain(result.body.nominas[0].documentos), []);
  assert.equal((await f.document(session(), 'pdf_5')).status, 403);
  assert.equal(JSON.stringify(result.body).includes(archivoUrl), false);
});

test('proyección positiva incluso si un mock Prisma devuelve campos extras', async () => {
  const f = fixture({ rows: [payroll(5, 'nom-5', {
    documentos: [
      { driveItemId: 'pdf_5', tipo: 'NOMINA', nombre: 'NO-MOSTRAR', url: 'https://evil.invalid' },
      { driveItemId: 'pdf_5', tipo: 'NOMINA' },
      { driveItemId: 'liquidacion_5', tipo: 'LIQUIDACION' },
      { driveItemId: 'https://evil.invalid', tipo: 'NOMINA' },
      { driveItemId: 'pdf_5\n', tipo: 'NOMINA' },
      { driveItemId: 'costes_todos', tipo: 'RESUMEN' },
    ], archivoUrl: '/api/admin/nominas/download/pdf_5',
  })] });
  const result = plain(await f.read());
  assert.deepEqual(Object.keys(result.body).sort(), ['empleado', 'hayMas', 'isImpersonating', 'nominas', 'offset']);
  assert.deepEqual(Object.keys(result.body.nominas[0]).sort(), ['id', 'mes', 'anio', 'devengadoTotal', 'netoPercibir', 'liquidacionNeto', 'liquidacionDevengado', 'irpf', 'ssTrabajador', 'documentos'].sort());
  assert.deepEqual(result.body.empleado, { nombreCompleto: 'Jesús' });
  assert.deepEqual(result.body.nominas[0].documentos, [
    { url: '/api/empleado/nominas/documento/pdf_5', tipo: 'NOMINA' },
    { url: '/api/empleado/nominas/documento/liquidacion_5', tipo: 'LIQUIDACION' },
  ]);
  for (const forbidden of ['empleadoId', 'email', 'nif', 'bank', 'archivoUrl', 'driveItemId', 'NO-MOSTRAR', 'costeTotalEmpresa', 'graph.microsoft', 'https://']) assert.equal(JSON.stringify(result.body).includes(forbidden), false, forbidden);
});

test('paginación 25+1, offset y orden estable anio/mes/id, sin filas ajenas', async () => {
  const ownRows = Array.from({ length: 51 }, (_, i) => payroll(5, `nom-${String(i).padStart(3, '0')}`, { anio: 2024 + Math.floor(i / 24), mes: Math.floor(i / 2) % 12 + 1 }));
  const f = fixture({ rows: [...ownRows, ...Array.from({ length: 30 }, (_, i) => payroll(7, `AJENO-${i}`))] });
  const ordered = [...ownRows].sort((a, b) => b.anio - a.anio || b.mes - a.mes || b.id.localeCompare(a.id));
  for (const offset of [0, 25, 50, 51, 100000]) {
    const result = plain(await f.read(session(), params(`offset=${offset}`)));
    assert.equal(result.status, 200);
    assert.equal(result.body.offset, offset);
    assert.equal(result.body.hayMas, ownRows.length > offset + 25);
    assert.deepEqual(result.body.nominas.map((row: Query) => row.id), ordered.slice(offset, offset + 25).map(row => row.id));
  }
});
for (const count of [0, 24, 25, 26]) test(`${count} filas: hayMas solo cuando existe la fila 26`, async () => {
  const f = fixture({ rows: Array.from({ length: count }, (_, i) => payroll(5, `nom-${i}`)) });
  const result = await f.read();
  assert.equal(result.body.nominas.length, Math.min(count, 25));
  assert.equal(result.body.hayMas, count > 25);
});
for (const operation of ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany', 'nominaDocumento.findUnique', 'nominaDocumento.findMany', 'nomina.findFirst']) test(`fallo ${operation}: se propaga sin fallback JWT, Graph ni otro acceso`, async () => {
  const f = fixture({ fail: operation, rows: [payroll(5, 'nom-5', { archivoUrl: '/api/admin/nominas/download/pdf_5' })] });
  const run = ['nomina.findMany', 'nominaDocumento.findMany'].includes(operation) ? () => f.read() : () => f.document(session(), operation === 'nomina.findFirst' ? 'pdf_ausente' : 'pdf_5');
  await assert.rejects(run(), /SQL sintético privado/);
  assert.equal(f.calls.at(-1)!.operation, operation);
  assert.deepEqual(f.unexpected, []);
});

test('Lorena también puede leer/descargar SOLO sus nóminas, con cualquier rol SQL/JWT', async () => {
  // id 9 exclusivamente sintético: el servicio no contiene listas de trabajadores.
  const lorena: User = { id: 9, activo: true, email: 'lorena@internetoperadores.com', rol: 'RRHH' };
  const f = fixture({
    users: [...users, lorena],
    employees: [...employees, { id: 'emp-9', nombreCompleto: 'Lorena', email: lorena.email.toUpperCase(), estado: 'ACTIVO', nif: 'privado-lorena' }],
    rows: [payroll(9), payroll(5)],
    documents: [{ driveItemId: 'pdf_9', empleadoId: 'emp-9' }, { driveItemId: 'pdf_5', empleadoId: 'emp-5' }],
  });
  const s = session('9', users[0].email, 'SUPER_ADMIN');
  const result = plain(await f.read(s));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.empleado, { nombreCompleto: 'Lorena' });
  assert.deepEqual(result.body.nominas.map((row: Query) => row.id), ['nom-9']);
  assert.deepEqual(plain(await f.document(s, 'pdf_9')), { ok: true, fileId: 'pdf_9' });
  assert.deepEqual(plain(await f.document(s, 'pdf_5')), { ok: false, status: 403, error: 'Acceso no permitido' });
});

for (const fileId of ['abcd', 'x'.repeat(220), 'ABCD!_.~-']) test(`fileId válido de longitud ${fileId.length}`, async () => {
  const f = fixture({ documents: [{ driveItemId: fileId, empleadoId: 'emp-5' }] });
  assert.deepEqual(plain(await f.document(session(), fileId)), { ok: true, fileId });
  assert.equal(f.calls.some(call => call.operation === 'nomina.findFirst'), false, 'Documento vinculado no necesita fallback legacy');
});

for (const id of [5, 7, 3, 52]) test(`contradicción para ${id}: legacy propio nunca autoriza ni publica un canónico ajeno`, async () => {
  const other = id === 5 ? 7 : 5;
  const fileId = `pdf_${other}`;
  const f = fixture({ rows: [payroll(id, `nom-${id}`, { documentos: [], archivoUrl: `/api/admin/nominas/download/${fileId}` })] });
  const s = session(String(id));
  assert.deepEqual(plain(await f.document(s, fileId)), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nominaDocumento.findUnique']);
  f.calls.length = 0;
  const result = plain(await f.read(s));
  assert.equal(result.status, 200);
  assert.equal(result.body.nominas.length, 1, 'No se elimina la nómina ni se altera el paginado');
  assert.deepEqual(result.body.nominas[0].documentos, []);
  assert.equal(JSON.stringify(result.body).includes(fileId), false);
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany', 'nominaDocumento.findMany']);
  assert.deepEqual(f.calls.at(-1)!.query.where, { driveItemId: { in: [fileId] } });
});

for (const empleadoId of [null, '', 'EMP-5', '5', 'emp-05']) test(`canónico sin propiedad propia exacta ${JSON.stringify(empleadoId)}: deny sin fallback ni link legacy`, async () => {
  const fileId = 'legacy_contradictorio';
  const f = fixture({
    rows: [payroll(5, 'nom-5', { documentos: [], archivoUrl: `/api/admin/nominas/download/${fileId}` })],
    documents: [{ driveItemId: fileId, empleadoId }],
  });
  assert.deepEqual(plain(await f.document(session(), fileId)), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.equal(f.calls.some(call => call.operation === 'nomina.findFirst'), false, 'Existencia canónica impide consultar legacy aunque coincidiría');
  const result = plain(await f.read());
  assert.deepEqual(result.body.nominas[0].documentos, []);
  assert.equal(JSON.stringify(result.body).includes(fileId), false);
});

test('canónico ajeno sin legacy también deniega sin consultar fallback', async () => {
  const f = fixture({ rows: [] });
  assert.deepEqual(plain(await f.document(session(), 'pdf_7')), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nominaDocumento.findUnique']);
});

for (const hasLegacy of [false, true]) test(`canónico propio con legacy ${hasLegacy}: autoriza sin fallback`, async () => {
  const fileId = 'AbCd!_.~-2026';
  const f = fixture({
    rows: [payroll(5, 'nom-5', { documentos: [], archivoUrl: hasLegacy ? `/api/admin/nominas/download/${fileId}` : null })],
    documents: [{ driveItemId: fileId, empleadoId: 'emp-5' }],
  });
  assert.deepEqual(plain(await f.document(session(), fileId)), { ok: true, fileId });
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nominaDocumento.findUnique']);
  assert.deepEqual(f.calls.at(-1)!.query.where, { driveItemId: fileId }, 'No transforma el id');
  f.calls.length = 0;
  const result = plain(await f.read());
  assert.deepEqual(result.body.nominas[0].documentos, hasLegacy ? [{ url: `/api/empleado/nominas/documento/${encodeURIComponent(fileId)}`, tipo: 'NOMINA' }] : []);
  assert.equal(f.calls.filter(call => call.operation === 'nominaDocumento.findMany').length, hasLegacy ? 1 : 0);
});

for (const hasLegacy of [false, true]) test(`solo canónico ausente consulta legacy: coincidencia ${hasLegacy}`, async () => {
  const fileId = 'legacy_Ausente!_.~-';
  const f = fixture({
    rows: [payroll(5, 'nom-5', { documentos: [], archivoUrl: hasLegacy ? `/api/admin/nominas/download/${fileId}` : null })],
    documents: [],
  });
  assert.deepEqual(plain(await f.document(session(), fileId)), hasLegacy ? { ok: true, fileId } : { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nominaDocumento.findUnique', 'nomina.findFirst']);
  assert.deepEqual(f.calls.at(-1)!.query.where, { empleadoId: 'emp-5', archivoUrl: `/api/admin/nominas/download/${fileId}` });
  const result = plain(await f.read());
  assert.deepEqual(result.body.nominas[0].documentos, hasLegacy ? [{ url: `/api/empleado/nominas/documento/${encodeURIComponent(fileId)}`, tipo: 'NOMINA' }] : []);
});

test('acting Alejandro no obtiene el canónico de Víctor aunque su legacy propio lo señale', async () => {
  const f = fixture({ rows: [payroll(7, 'nom-7', { documentos: [], archivoUrl: '/api/admin/nominas/download/pdf_3' })] });
  assert.deepEqual(plain(await f.document(acting(), 'pdf_3')), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.equal(f.calls.some(call => call.operation === 'nomina.findFirst'), false);
  const result = plain(await f.read(acting()));
  assert.equal(result.body.isImpersonating, true);
  assert.deepEqual(result.body.nominas[0].documentos, []);
  assert.ok(f.calls.filter(call => call.operation === 'usuarioAdmin.findUnique').every(call => call.query.where.id === 7));
});

test('Lorena no recibe privilegios sobre un canónico ajeno por un legacy propio', async () => {
  const lorena: User = { id: 9, activo: true, email: 'lorena@internetoperadores.com', rol: 'RRHH' };
  const f = fixture({
    users: [...users, lorena],
    employees: [...employees, { id: 'emp-9', nombreCompleto: 'Lorena', email: lorena.email, estado: 'ACTIVO', nif: 'privado-lorena' }],
    rows: [payroll(9, 'nom-9', { documentos: [], archivoUrl: '/api/admin/nominas/download/pdf_5' })],
  });
  assert.deepEqual(plain(await f.document(session('9'), 'pdf_5')), { ok: false, status: 403, error: 'Acceso no permitido' });
  assert.equal(f.calls.some(call => call.operation === 'nomina.findFirst'), false);
  assert.deepEqual(plain((await f.read(session('9'))).body.nominas[0].documentos), []);
});

test('lote legacy mezcla canónicos propios, ajenos y ausentes, sin N+1 ni cambiar offset/25+1', async () => {
  const ownRows = Array.from({ length: 52 }, (_, i) => payroll(5, `nom-${String(i).padStart(3, '0')}`, {
    documentos: [], archivoUrl: `/api/admin/nominas/download/legacy_${i}`,
  }));
  const documents = Array.from({ length: 52 }, (_, i) => ({ driveItemId: `legacy_${i}`, empleadoId: i % 3 === 0 ? 'emp-7' : 'emp-5' }))
    .filter((_, i) => i % 3 !== 2);
  const f = fixture({ rows: [...ownRows, payroll(7, 'AJENO', { archivoUrl: '/api/admin/nominas/download/legacy_ajeno' })], documents });
  const ordered = [...ownRows].sort((a, b) => b.id.localeCompare(a.id));
  for (const offset of [0, 25, 50, 52, 100000]) {
    f.calls.length = 0;
    const result = plain(await f.read(session(), params(`offset=${offset}`)));
    const visible = ordered.slice(offset, offset + 25);
    const visibleIds = visible.map(row => row.archivoUrl.split('/').at(-1));
    assert.equal(result.status, 200);
    assert.equal(result.body.offset, offset);
    assert.equal(result.body.hayMas, ownRows.length > offset + 25);
    assert.deepEqual(result.body.nominas.map((row: Query) => row.id), visible.map(row => row.id));
    assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany', ...(visible.length ? ['nominaDocumento.findMany'] : [])]);
    assert.equal(f.calls[2].query.skip, offset, 'No salta más filas para compensar enlaces denegados');
    assert.equal(f.calls[2].query.take, 26);
    if (visible.length) assert.deepEqual(f.calls[3].query.where, { driveItemId: { in: visibleIds } }, 'Solo ids visibles, nunca la fila testigo ni otras páginas');
    for (const [index, row] of result.body.nominas.entries()) {
      const fileId = visibleIds[index];
      const foreign = documents.some(document => document.driveItemId === fileId && document.empleadoId !== 'emp-5');
      assert.deepEqual(row.documentos, foreign ? [] : [{ url: `/api/empleado/nominas/documento/${fileId}`, tipo: 'NOMINA' }]);
      if (foreign) assert.equal(JSON.stringify(result.body).includes(`/documento/${fileId}"`), false);
    }
  }
});

test('lote legacy deduplica ids de las filas visibles y no emite un enlace canónico ajeno repetido', async () => {
  const f = fixture({ rows: Array.from({ length: 26 }, (_, i) => payroll(5, `nom-${i}`, {
    documentos: [], archivoUrl: '/api/admin/nominas/download/pdf_7',
  })) });
  const result = plain(await f.read());
  assert.equal(result.body.nominas.length, 25);
  assert.equal(result.body.hayMas, true);
  assert.ok(result.body.nominas.every((row: Query) => row.documentos.length === 0));
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany', 'nominaDocumento.findMany']);
  assert.deepEqual(f.calls.at(-1)!.query.where, { driveItemId: { in: ['pdf_7'] } });
});

test('sin legacy válido visible no consulta canónicos aunque la fila 26 tenga un enlace', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => payroll(5, `nom-${String(i + 1).padStart(3, '0')}`, {
    documentos: [], archivoUrl: i % 2 ? null : '/api/admin/nominas/download/pdf_7?x=1',
  }));
  const f = fixture({ rows: [...rows, payroll(5, 'nom-000', { documentos: [], archivoUrl: '/api/admin/nominas/download/pdf_7' })] });
  const result = plain(await f.read());
  assert.equal(result.body.nominas.length, 25);
  assert.equal(result.body.hayMas, true);
  assert.ok(result.body.nominas.every((row: Query) => row.documentos.length === 0));
  assert.deepEqual(f.calls.map(call => call.operation), ['usuarioAdmin.findUnique', 'empleado.findFirst', 'nomina.findMany']);
});
