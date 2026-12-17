import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { editable, normalizarGasto, transicion } from '../lib/area5/core';
import type { Actor, GastoRow } from '../lib/area5/server';

/**
 * Ejecuta los handlers REALES, no copias de su lógica. El require del VM está
 * cerrado: jamás carga Prisma, next-auth, sesiones, red ni una base de datos.
 * Solo core (puro) es real; SQL, identidad y respuestas son dobles en memoria.
 * Ejecutar: pnpm exec tsx scripts/test-area5-handlers.ts
 */
const ROOT = resolve(__dirname, '..');
const ORIGIN = 'https://area5.example.invalid';
const GASTO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EMPLEADO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const AJENO_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CIERRE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const fecha = new Date().toISOString().slice(0, 10);
const periodo = fecha.slice(0, 7);

type Cierre = {
  id: string; periodo: string; estado: 'PREPARADO' | 'ENVIADO';
  destinatario: string | null; asunto: string | null; cuerpo: string | null;
  creadoAt: string; enviadoAt: string | null; enviadoPor: string | null;
};
type State = { gasto: GastoRow | null; cierre: Cierre | null; eventos: unknown[]; avisos: unknown[] };
type Sql = { text: string; values: unknown[] };
type Operation = Sql & { kind: 'query' | 'execute'; scope: 'root' | 'tx' };
type Db = { $queryRaw: (query: Sql) => Promise<unknown[]>; $executeRaw: (query: Sql) => Promise<number> };
type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Routes = Record<'GET' | 'PATCH' | 'POST' | 'DELETE', Handler>;
type Options = {
  gasto?: Partial<GastoRow>; missingGasto?: boolean; missingCierre?: boolean;
  beforeTransaction?: (state: State) => void;
  beforeCierreUpdate?: (state: State) => void;
  gastoUpdateResult?: number; cierreUpdateResult?: number; cierreDeleteResult?: number;
};

const sql = (strings: TemplateStringsArray, ...values: unknown[]): Sql => ({
  text: strings.join('?').replace(/\s+/g, ' ').trim(), values,
});
class ApiError extends Error {
  constructor(public code: string, public status = 400, public detail?: string) { super(code); }
}
class NextResponse extends Response {
  static json(body: unknown, init: ResponseInit = {}) {
    return new NextResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...init.headers } });
  }
}
const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});
const failure = (error: unknown) => {
  if (error instanceof ApiError) return reply({ error: error.detail ?? error.code, code: error.code }, error.status);
  // No convertir un fallo del doble en un conflicto válido: debe fallar el test.
  return reply({ error: error instanceof Error ? error.message : String(error), code: 'INTERNAL' }, 500);
};

function compile(relativePath: string) {
  const filename = resolve(ROOT, relativePath);
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    reportDiagnostics: true,
  });
  assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length ?? 0, 0);
  return { filename, source: compiled.outputText };
}
const empleadoSource = compile('app/api/empleado/mis-gastos/[id]/route.ts');
const cierreSource = compile('app/api/admin/area5-gastos/cierres/[id]/route.ts');

function load(source: ReturnType<typeof compile>, mocks: Record<string, unknown>): Routes {
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports, URL, Request, Response, Headers, Error, console,
    require(name: string) {
      if (!Object.prototype.hasOwnProperty.call(mocks, name)) {
        throw new Error(`Import no autorizado en test offline: ${name}`);
      }
      return mocks[name];
    },
  });
  new vm.Script(source.source, { filename: source.filename }).runInContext(context, { timeout: 5000 });
  return module.exports as Routes;
}

function harness(options: Options = {}) {
  const actor: Actor = {
    email: 'trabajador@example.invalid', usuarioId: 101, revisor: false, actuando: false,
    empleado: { id: EMPLEADO_ID, nombreCompleto: 'Trabajador sintético', nif: 'SINTETICO', email: 'trabajador@example.invalid' },
  };
  const state: State = {
    gasto: options.missingGasto ? null : {
      id: GASTO_ID, empleadoId: EMPLEADO_ID, empleadoNombre: 'Trabajador sintético', empleadoNif: 'SINTETICO',
      tipo: 'TICKET', fecha, concepto: 'Ticket sintético', categoria: 'COMIDA', proyecto: null, cliente: null,
      comercio: 'Comercio sintético', cifComercio: null, importe: 12.1, tipoIva: 21, baseImponible: 10,
      importeIva: 2.1, km: null, eurKm: null, ocrEstado: 'OMITIDO', ocrConfianza: null, estado: 'BORRADOR',
      motivo: null, revisorEmail: null, revisadoAt: null, cierreId: null, createdAt: `${fecha}T00:00:00Z`,
      tieneAdjunto: true, ...options.gasto,
    },
    cierre: options.missingCierre ? null : {
      id: CIERRE_ID, periodo, estado: 'PREPARADO', destinatario: null, asunto: null, cuerpo: null,
      creadoAt: `${fecha}T00:00:00Z`, enviadoAt: null, enviadoPor: null,
    },
    eventos: [], avisos: [],
  };
  const operations: Operation[] = [];
  const stats = { transactions: 0, commits: 0, rollbacks: 0, eventoCalls: 0, avisoCalls: 0, gastoReads: 0, unlinkCalls: 0 };

  function database(scope: Operation['scope']): Db {
    return {
      async $queryRaw(query) {
        operations.push({ ...query, kind: 'query', scope });
        if (/^SELECT estado, periodo FROM area5_cierres/.test(query.text)) {
          assert.equal(scope, 'tx', 'El cierre se debe leer dentro de la transacción');
          assert.match(query.text, /WHERE id = \? FOR UPDATE$/);
          assert.deepEqual(query.values, [CIERRE_ID]);
        } else if (!/^SELECT c\.id, c\.periodo, c\.estado/.test(query.text)) {
          throw new Error(`SELECT inesperado: ${query.text}`);
        }
        return state.cierre?.id === query.values.at(-1) ? [structuredClone(state.cierre)] : [];
      },
      async $executeRaw(query) {
        operations.push({ ...query, kind: 'execute', scope });
        if (/^UPDATE area5_gastos SET fecha =/.test(query.text) || /^UPDATE area5_gastos SET estado = 'PENDIENTE'/.test(query.text)) {
          const [id, empleadoId, estado] = query.values.slice(-3);
          const matches = state.gasto?.id === id && state.gasto.empleadoId === empleadoId
            && state.gasto.estado === estado && state.gasto.cierreId === null;
          const result = options.gastoUpdateResult ?? (matches ? 1 : 0);
          if (result === 1 && state.gasto) {
            if (/SET estado = 'PENDIENTE'/.test(query.text)) {
              state.gasto.estado = 'PENDIENTE'; state.gasto.importe = query.values[0] as number;
            } else {
              state.gasto.concepto = query.values[1] as string; state.gasto.importe = query.values[7] as number;
            }
          }
          return result;
        }
        if (/^UPDATE area5_cierres SET /.test(query.text)) {
          options.beforeCierreUpdate?.(state);
          const matches = state.cierre?.id === query.values.at(-1) && state.cierre.estado === 'PREPARADO';
          const result = options.cierreUpdateResult ?? (matches ? 1 : 0);
          if (result === 1 && state.cierre) {
            if (/SET estado = 'ENVIADO'/.test(query.text)) state.cierre.estado = 'ENVIADO';
            else {
              [state.cierre.destinatario, state.cierre.asunto, state.cierre.cuerpo] = query.values.slice(0, 3) as (string | null)[];
            }
          }
          return result;
        }
        if (/^INSERT INTO area5_gasto_eventos /.test(query.text)) {
          if (query.text.includes(' SELECT id,')) {
            if (state.gasto?.cierreId === query.values.at(-1)) state.eventos.push(structuredClone(query.values));
          } else state.eventos.push(structuredClone(query.values));
          return 1;
        }
        if (/^INSERT INTO area5_avisos /.test(query.text)) {
          state.avisos.push(structuredClone(query.values)); return 1;
        }
        if (/^UPDATE area5_gastos SET cierre_id = NULL/.test(query.text)) {
          stats.unlinkCalls++;
          if (state.gasto?.cierreId === query.values[0]) { state.gasto.cierreId = null; return 1; }
          return 0;
        }
        if (/^DELETE FROM area5_cierres /.test(query.text)) {
          const matches = state.cierre?.id === query.values[0] && state.cierre.estado === 'PREPARADO';
          const result = options.cierreDeleteResult ?? (matches ? 1 : 0);
          if (result === 1) state.cierre = null;
          return result;
        }
        throw new Error(`Escritura SQL inesperada: ${query.text}`);
      },
    };
  }
  const tx = database('tx');
  const prisma = {
    ...database('root'),
    async $transaction(callback: (db: Db) => Promise<unknown>) {
      stats.transactions++;
      // Cambio concurrente posterior a la lectura inicial; no se revierte con nuestro rollback.
      options.beforeTransaction?.(state);
      const snapshot = structuredClone(state);
      try {
        const result = await callback(tx); stats.commits++; return result;
      } catch (error) {
        Object.assign(state, snapshot); stats.rollbacks++; throw error;
      }
    },
  };
  const server = {
    ApiError, reply, failure,
    idSchema: { parse(id: string) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw new ApiError('VALIDATION', 400);
      return id;
    } },
    async actorActual() { return actor; },
    async actorRevisor() { return { ...actor, email: 'revisor@example.invalid', revisor: true }; },
    actorTrabajador(a: Actor) {
      if (!a.empleado) throw new ApiError('SIN_FICHA', 403);
      return a.empleado;
    },
    async gastoPorId(id: string) {
      stats.gastoReads++;
      return state.gasto?.id === id ? structuredClone(state.gasto) : null;
    },
    filaComoEntrada(g: GastoRow) {
      return g.tipo === 'KILOMETRAJE'
        ? { tipo: g.tipo, fecha: g.fecha, concepto: g.concepto, proyecto: g.proyecto, cliente: g.cliente, km: g.km, eurKm: g.eurKm }
        : { tipo: g.tipo, fecha: g.fecha, concepto: g.concepto, categoria: g.categoria, proyecto: g.proyecto, cliente: g.cliente,
          comercio: g.comercio, cifComercio: g.cifComercio, importe: g.importe, tipoIva: g.tipoIva, importeIva: null };
    },
    async readJson(req: Request) {
      if (req.headers.get('origin') !== new URL(req.url).origin) throw new ApiError('ORIGIN_NOT_ALLOWED', 403);
      if (req.headers.get('content-type') !== 'application/json') throw new ApiError('JSON_REQUIRED', 415);
      return req.json();
    },
    async evento(db: Db, id: string, email: string, accion: string, texto?: string | null) {
      stats.eventoCalls++;
      await db.$executeRaw(sql`INSERT INTO area5_gasto_eventos (gasto_id, actor_email, accion, texto) VALUES (${id}, ${email}, ${accion}, ${texto ?? null})`);
    },
    async avisarRevisores(db: Db, _excluir: string, tipo: string, texto: string, id: string) {
      stats.avisoCalls++;
      await db.$executeRaw(sql`INSERT INTO area5_avisos (destinatario_email, gasto_id, tipo, texto) VALUES (${'revisor@example.invalid'}, ${id}, ${tipo}, ${texto})`);
    },
    eur: (importe: number) => `${importe.toFixed(2)} EUR`,
  };
  const mocks = {
    'next/server': { NextRequest: Request, NextResponse },
    '@prisma/client': { Prisma: { sql } },
    '@/lib/prisma': { prisma },
    '@/lib/area5/core': { editable, normalizarGasto, transicion },
    '@/lib/area5/server': server,
  };
  return { state, stats, operations, empleado: load(empleadoSource, mocks), cierre: load(cierreSource, mocks) };
}

function request(method: string, body?: unknown, origin = ORIGIN) {
  return new Request(`${ORIGIN}/api/synthetic`, {
    method, headers: { origin, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const paramsPromise = (id: string) => ({ params: Promise.resolve({ id }) });
async function responseIs(response: Response, status: number, code?: string) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  if (code) assert.equal(body.code, code);
  return body;
}
function noEventsOrNotices(h: ReturnType<typeof harness>) {
  assert.equal(h.stats.eventoCalls, 0, 'No se debe llamar a evento');
  assert.equal(h.stats.avisoCalls, 0, 'No se debe llamar a avisarRevisores');
  assert.deepEqual(h.state.eventos, []);
  assert.deepEqual(h.state.avisos, []);
  assert.ok(!h.operations.some(op => /^INSERT INTO area5_(gasto_eventos|avisos)/.test(op.text)));
}
function guardedGastoUpdate(h: ReturnType<typeof harness>, estado = 'BORRADOR') {
  const writes = h.operations.filter(op => op.kind === 'execute' && /^UPDATE area5_gastos SET (fecha|estado)/.test(op.text));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].scope, 'tx');
  assert.match(writes[0].text, /WHERE id = \? AND empleado_id = \? AND estado = \? AND cierre_id IS NULL$/);
  assert.deepEqual(writes[0].values.slice(-3), [GASTO_ID, EMPLEADO_ID, estado]);
}
function lockedCierre(h: ReturnType<typeof harness>) {
  const reads = h.operations.filter(op => op.kind === 'query');
  assert.equal(reads.length, 1, 'DELETE no debe cargar un cierre fuera de la transacción');
  assert.equal(reads[0].scope, 'tx');
  assert.equal(reads[0].text, 'SELECT estado, periodo FROM area5_cierres WHERE id = ? FOR UPDATE');
  assert.deepEqual(reads[0].values, [CIERRE_ID]);
}
let passed = 0;
async function ok(name: string, run: () => Promise<void>) {
  await run(); passed++; console.log(`ok ${passed} - ${name}`);
}

async function main() {
  await ok('PATCH empleado: estado obsoleto, updated=0 → 409 sin evento ni aviso', async () => {
    const h = harness({ beforeTransaction: state => { state.gasto!.estado = 'PENDIENTE'; } });
    await responseIs(await h.empleado.PATCH(request('PATCH', { concepto: 'Corrección sintética', importe: 24.2 }), paramsPromise(GASTO_ID)), 409, 'ESTADO');
    guardedGastoUpdate(h); noEventsOrNotices(h);
    assert.equal(h.state.gasto!.estado, 'PENDIENTE');
    assert.equal(h.state.gasto!.concepto, 'Ticket sintético');
    assert.equal(h.state.gasto!.importe, 12.1);
    assert.equal(h.stats.rollbacks, 1); assert.equal(h.stats.commits, 0); assert.equal(h.stats.gastoReads, 1);
  });
  for (const race of ['estado', 'cierre', 'propietario'] as const) {
    await ok(`POST empleado: envío updated=0 por ${race} concurrente → 409 sin evento ni aviso`, async () => {
      const h = harness({ beforeTransaction: state => {
        if (race === 'estado') state.gasto!.estado = 'PENDIENTE';
        if (race === 'cierre') state.gasto!.cierreId = CIERRE_ID;
        if (race === 'propietario') state.gasto!.empleadoId = AJENO_ID;
      } });
      await responseIs(await h.empleado.POST(request('POST', { accion: 'enviar' }), paramsPromise(GASTO_ID)), 409, 'ESTADO');
      guardedGastoUpdate(h); noEventsOrNotices(h);
      assert.equal(h.stats.rollbacks, 1); assert.equal(h.stats.commits, 0); assert.equal(h.stats.gastoReads, 1);
    });
  }
  for (const method of ['PATCH', 'POST'] as const) {
    await ok(`${method} empleado: updated=2 también se rechaza (exige exactamente 1)`, async () => {
      const h = harness({ gastoUpdateResult: 2 });
      const body = method === 'PATCH' ? { concepto: 'Corrección sintética' } : { accion: 'enviar' };
      await responseIs(await h.empleado[method](request(method, body), paramsPromise(GASTO_ID)), 409, 'ESTADO');
      guardedGastoUpdate(h); noEventsOrNotices(h); assert.equal(h.stats.rollbacks, 1);
    });
  }
  for (const method of ['PATCH', 'POST'] as const) {
    await ok(`${method} empleado: propietario ajeno → 404 sin transacción ni escrituras`, async () => {
      const h = harness({ gasto: { empleadoId: AJENO_ID } });
      await responseIs(await h.empleado[method](request(method, { accion: 'enviar', concepto: 'Ajeno' }), paramsPromise(GASTO_ID)), 404, 'NO_ENCONTRADO');
      assert.equal(h.stats.transactions, 0); assert.deepEqual(h.operations, []); noEventsOrNotices(h);
    });
  }
  await ok('PATCH empleado válido → 200, importe sintético y EDITADO dentro de tx', async () => {
    const h = harness();
    const body = await responseIs(await h.empleado.PATCH(request('PATCH', { concepto: 'Corrección sintética', importe: 24.2 }), paramsPromise(GASTO_ID)), 200);
    guardedGastoUpdate(h); assert.equal(body.gasto.importe, 24.2);
    assert.equal(body.gasto.concepto, 'Corrección sintética'); assert.equal(h.stats.eventoCalls, 1); assert.equal(h.stats.avisoCalls, 0);
    assert.equal(h.state.eventos.length, 1); assert.equal(h.stats.commits, 1);
    assert.ok(h.operations.filter(op => op.kind === 'execute').every(op => op.scope === 'tx'));
  });
  for (const estado of ['BORRADOR', 'ACLARACION'] as const) {
    await ok(`POST empleado válido desde ${estado} → 200, evento y aviso dentro de tx`, async () => {
      const h = harness({ gasto: { estado } });
      const body = await responseIs(await h.empleado.POST(request('POST', { accion: 'enviar', texto: 'Respuesta sintética' }), paramsPromise(GASTO_ID)), 200);
      guardedGastoUpdate(h, estado); assert.equal(body.gasto.estado, 'PENDIENTE'); assert.equal(body.gasto.importe, 12.1);
      assert.equal(h.stats.eventoCalls, 1); assert.equal(h.stats.avisoCalls, 1); assert.equal(h.stats.commits, 1);
      const event = h.operations.find(op => /^INSERT INTO area5_gasto_eventos/.test(op.text))!;
      assert.equal(event.values[2], estado === 'ACLARACION' ? 'ACLARACION_RESPONDIDA' : 'ENVIADO');
      assert.ok(h.operations.filter(op => op.kind === 'execute').every(op => op.scope === 'tx'));
    });
  }
  await ok('DELETE cierre: ENVIADO al adquirir bloqueo → 409 sin desvincular gastos', async () => {
    const h = harness({ gasto: { estado: 'APROBADO', cierreId: CIERRE_ID }, beforeTransaction: state => { state.cierre!.estado = 'ENVIADO'; } });
    await responseIs(await h.cierre.DELETE(request('DELETE'), paramsPromise(CIERRE_ID)), 409, 'YA_ENVIADO');
    lockedCierre(h); assert.equal(h.stats.unlinkCalls, 0); noEventsOrNotices(h);
    assert.equal(h.operations.filter(op => op.kind === 'execute').length, 0);
    assert.equal(h.state.gasto!.cierreId, CIERRE_ID); assert.equal(h.state.cierre!.estado, 'ENVIADO');
    assert.equal(h.stats.rollbacks, 1); assert.equal(h.stats.commits, 0);
  });
  for (const accion of ['borrador', 'marcar_enviado'] as const) {
    await ok(`PATCH cierre ${accion}: updated=0 → 409 con WHERE PREPARADO`, async () => {
      const h = harness({ beforeCierreUpdate: state => { state.cierre!.estado = 'ENVIADO'; } });
      await responseIs(await h.cierre.PATCH(request('PATCH', { accion, destinatario: 'gestoria@example.invalid', asunto: 'Sintético', cuerpo: 'Sintético' }), paramsPromise(CIERRE_ID)), 409, 'ESTADO');
      const writes = h.operations.filter(op => op.kind === 'execute');
      assert.equal(writes.length, 1); assert.match(writes[0].text, /WHERE id = \? AND estado = 'PREPARADO'$/);
      assert.equal(writes[0].values.at(-1), CIERRE_ID);
      assert.equal(h.operations.filter(op => op.kind === 'query').length, 1, 'No se debe recargar tras updated=0');
      assert.equal(h.state.cierre!.asunto, null); noEventsOrNotices(h);
    });
    await ok(`PATCH cierre ${accion}: updated=2 → 409 (exige exactamente 1)`, async () => {
      const h = harness({ cierreUpdateResult: 2 });
      await responseIs(await h.cierre.PATCH(request('PATCH', { accion }), paramsPromise(CIERRE_ID)), 409, 'ESTADO');
      assert.equal(h.operations.filter(op => op.kind === 'query').length, 1); noEventsOrNotices(h);
    });
  }
  for (const deleted of [0, 2]) {
    await ok(`DELETE cierre: deleted=${deleted} → 409 y rollback de eventos/desvinculado`, async () => {
      const h = harness({ gasto: { estado: 'APROBADO', cierreId: CIERRE_ID }, cierreDeleteResult: deleted });
      await responseIs(await h.cierre.DELETE(request('DELETE'), paramsPromise(CIERRE_ID)), 409, 'ESTADO');
      lockedCierre(h);
      const writes = h.operations.filter(op => op.kind === 'execute');
      assert.equal(writes.length, 3); assert.ok(writes.every(op => op.scope === 'tx'));
      assert.match(writes[2].text, /^DELETE FROM area5_cierres WHERE id = \? AND estado = 'PREPARADO'$/);
      assert.deepEqual(writes[2].values, [CIERRE_ID]);
      assert.equal(h.stats.unlinkCalls, 1); assert.equal(h.state.gasto!.cierreId, CIERRE_ID);
      assert.deepEqual(h.state.eventos, []); assert.deepEqual(h.state.avisos, []);
      assert.equal(h.state.cierre!.estado, 'PREPARADO'); assert.equal(h.stats.rollbacks, 1); assert.equal(h.stats.commits, 0);
    });
  }
  await ok('DELETE cierre PREPARADO válido → 200 y desvinculado/evento confirmados', async () => {
    const h = harness({ gasto: { estado: 'APROBADO', cierreId: CIERRE_ID } });
    await responseIs(await h.cierre.DELETE(request('DELETE'), paramsPromise(CIERRE_ID)), 200);
    lockedCierre(h); assert.equal(h.state.cierre, null); assert.equal(h.state.gasto!.cierreId, null);
    assert.equal(h.state.gasto!.estado, 'APROBADO'); assert.equal(h.state.eventos.length, 1);
    assert.equal(h.stats.commits, 1); assert.equal(h.stats.rollbacks, 0);
  });
  await ok('PATCH cierre válido: guarda borrador y marca enviado con parámetros Promise', async () => {
    const h = harness();
    const body = await responseIs(await h.cierre.PATCH(request('PATCH', {
      accion: 'borrador', destinatario: ' gestoria@example.invalid ', asunto: ' Cierre sintético ', cuerpo: ' Texto sintético ',
    }), paramsPromise(CIERRE_ID)), 200);
    assert.equal(body.cierre.destinatario, 'gestoria@example.invalid'); assert.equal(body.cierre.asunto, 'Cierre sintético');
    const sent = await responseIs(await h.cierre.PATCH(request('PATCH', { accion: 'marcar_enviado' }), paramsPromise(CIERRE_ID)), 200);
    assert.equal(sent.cierre.estado, 'ENVIADO'); noEventsOrNotices(h);
    for (const op of h.operations.filter(op => op.kind === 'execute')) assert.match(op.text, /WHERE id = \? AND estado = 'PREPARADO'$/);
  });
  await ok('DELETE cierre inexistente → 404 bajo bloqueo y sin escrituras', async () => {
    const h = harness({ missingCierre: true });
    await responseIs(await h.cierre.DELETE(request('DELETE'), paramsPromise(CIERRE_ID)), 404, 'NO_ENCONTRADO');
    lockedCierre(h); assert.equal(h.operations.filter(op => op.kind === 'execute').length, 0);
  });
  await ok('DELETE cierre origen ajeno → 403 antes de abrir transacción', async () => {
    const h = harness();
    await responseIs(await h.cierre.DELETE(request('DELETE', undefined, 'https://ajeno.example.invalid'), paramsPromise(CIERRE_ID)), 403, 'ORIGIN_NOT_ALLOWED');
    assert.equal(h.stats.transactions, 0); assert.deepEqual(h.operations, []);
  });
  console.log(`\n${passed} pruebas de handlers reales del Área 5 correctas (SQL/auth en memoria; sin sesión, red ni BD).`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
