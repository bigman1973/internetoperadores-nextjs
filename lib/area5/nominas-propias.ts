import type { Prisma, PrismaClient } from '@prisma/client';
import type { Session } from 'next-auth';

export type OwnPayrollDatabase = Pick<PrismaClient, 'usuarioAdmin' | 'empleado' | 'nomina' | 'nominaDocumento'>;

type Denied = { ok: false; status: number; error: string };
export type OwnPayrollDocumentResult = { ok: true; fileId: string } | Denied;
type OwnEmployee = { id: string; nombreCompleto: string };
type OwnContext = { ok: true; empleado: OwnEmployee; isImpersonating: boolean } | Denied;

const PAGE_SIZE = 25;
const FILE_ID = /^[A-Za-z0-9!_.~-]{4,220}$/;
const LEGACY_URL = /^\/api\/admin\/nominas\/download\/([A-Za-z0-9!_.~-]{4,220})$/;
const DOCUMENT_PREFIX = '/api/empleado/nominas/documento/';
const PAYROLL_SELECT = {
  id: true,
  mes: true,
  anio: true,
  devengadoTotal: true,
  netoPercibir: true,
  liquidacionNeto: true,
  liquidacionDevengado: true,
  irpf: true,
  ssTrabajador: true,
  documentos: { select: { driveItemId: true, tipo: true }, orderBy: { tipo: 'desc' } },
  // Solo para reconocer el enlace local legacy; nunca se devuelve este campo.
  archivoUrl: true,
} satisfies Prisma.NominaSelect;

type PayrollRecord = Prisma.NominaGetPayload<{ select: typeof PAYROLL_SELECT }>;
export type OwnPayrollRow = Pick<PayrollRecord,
  'id' | 'mes' | 'anio' | 'devengadoTotal' | 'netoPercibir' | 'liquidacionNeto' |
  'liquidacionDevengado' | 'irpf' | 'ssTrabajador'
> & { documentos: { url: string; tipo: string }[] };
export type OwnPayrollBody = {
  empleado: { nombreCompleto: string };
  nominas: OwnPayrollRow[];
  isImpersonating: boolean;
  hayMas: boolean;
  offset: number;
};
export type OwnPayrollReadResult =
  | { status: 200; body: OwnPayrollBody }
  | { status: number; body: { error: string } };

const deny = (status: number, error: string): Denied => ({ ok: false, status, error });
const forbidden = (): Denied => deny(403, 'Acceso no permitido');

function decimalUserId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) return null;
  const id = Number(raw);
  // Prisma Int es int32. La comparación canónica también rechaza el salto final
  // que el ancla $ de JavaScript puede aceptar en una expresión regular.
  return Number.isSafeInteger(id) && id <= 2_147_483_647 && String(id) === raw ? id : null;
}

function validFileId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = FILE_ID.exec(value);
  return match !== null && match[0] === value;
}

/**
 * Precondición: el guard A4 del llamador ya autenticó Session y verificó el
 * MAC/ledger de impersonation. Este servicio NO verifica esa procedencia y no
 * sustituye al guard. Solo reconoce el target efectivo, nunca al actor original.
 * Los errores SQL se propagan al llamador, que debe responder sin sus detalles.
 */
async function ownContext(db: OwnPayrollDatabase, session: Session): Promise<OwnContext> {
  if (!session?.user) return deny(401, 'Sesión no disponible');
  const id = decimalUserId(session.user.id);
  if (session.user.userType !== 'admin' || id === null) return forbidden();

  const acting = session.impersonation;
  if (acting != null && (
    typeof acting !== 'object' || Array.isArray(acting) ||
    decimalUserId(acting.targetId) === null || acting.targetId !== session.user.id
  )) return forbidden();

  // Ni email/rol del JWT ni los permisos de David/Víctor son autoridad aquí.
  const principal = await db.usuarioAdmin.findUnique({
    where: { id },
    select: { id: true, activo: true, email: true },
  });
  if (!principal || principal.id !== id || principal.activo !== true ||
    typeof principal.email !== 'string' || principal.email.trim() === '') return forbidden();

  const empleado = await db.empleado.findFirst({
    // Empleado no tiene activo: el campo vivo del esquema es estado.
    where: { email: { equals: principal.email, mode: 'insensitive' }, estado: 'ACTIVO' },
    select: { id: true, nombreCompleto: true },
  });
  if (!empleado) return deny(404, 'Perfil de empleado no disponible');
  return { ok: true, empleado, isImpersonating: acting != null };
}

function readOffset(query: URLSearchParams): number | null {
  for (const key of query.keys()) if (key !== 'offset') return null;
  const offsets = query.getAll('offset');
  if (offsets.length === 0) return 0;
  if (offsets.length !== 1 || !/^(?:0|[1-9][0-9]{0,5})$/.test(offsets[0])) return null;
  const offset = Number(offsets[0]);
  return Number.isSafeInteger(offset) && offset <= 100_000 && String(offset) === offsets[0] ? offset : null;
}

function legacyDocumentId(archivoUrl: PayrollRecord['archivoUrl']): string | null {
  if (typeof archivoUrl !== 'string') return null;
  const legacy = LEGACY_URL.exec(archivoUrl);
  return legacy && legacy[0] === archivoUrl ? legacy[1] : null;
}

function projectPayroll(row: PayrollRecord, allowedLegacyId: string | null): OwnPayrollRow {
  const documentos: OwnPayrollRow['documentos'] = [];
  const seen = new Set<string>();
  const add = (fileId: string, tipo: string) => {
    if (!validFileId(fileId) || seen.has(fileId) || (tipo !== 'NOMINA' && tipo !== 'LIQUIDACION')) return;
    seen.add(fileId);
    documentos.push({ url: DOCUMENT_PREFIX + encodeURIComponent(fileId), tipo });
  };
  for (const document of row.documentos) add(document.driveItemId, document.tipo);
  if (allowedLegacyId !== null) add(allowedLegacyId, 'NOMINA');
  // Proyección positiva: nunca spread de filas Prisma ni URL original.
  return {
    id: row.id,
    mes: row.mes,
    anio: row.anio,
    devengadoTotal: row.devengadoTotal,
    netoPercibir: row.netoPercibir,
    liquidacionNeto: row.liquidacionNeto,
    liquidacionDevengado: row.liquidacionDevengado,
    irpf: row.irpf,
    ssTrabajador: row.ssTrabajador,
    documentos,
  };
}

/** Lectura propia, sin selectores de identidad; offset canónico entre 0 y 100000. */
export async function readOwnPayroll(
  db: OwnPayrollDatabase,
  session: Session,
  query: URLSearchParams,
): Promise<OwnPayrollReadResult> {
  const offset = readOffset(query);
  if (offset === null) return { status: 400, body: { error: 'Consulta no válida' } };
  const context = await ownContext(db, session);
  if (context.ok === false) return { status: context.status, body: { error: context.error } };

  const rows = await db.nomina.findMany({
    where: { empleadoId: context.empleado.id },
    orderBy: [{ anio: 'desc' }, { mes: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: PAGE_SIZE + 1,
    select: PAYROLL_SELECT,
  });
  const visibleRows = rows.slice(0, PAGE_SIZE);
  const legacyIds = visibleRows.map(row => legacyDocumentId(row.archivoUrl));
  const uniqueLegacyIds = [...new Set(legacyIds.filter((id): id is string => id !== null))];
  const foreignLegacyIds = new Set<string>();
  if (uniqueLegacyIds.length > 0) {
    // Una sola consulta, como máximo 25 ids; la fila testigo no se proyecta ni consulta.
    const canonicalDocuments = await db.nominaDocumento.findMany({
      where: { driveItemId: { in: uniqueLegacyIds } },
      select: { driveItemId: true, nomina: { select: { empleadoId: true } } },
    });
    for (const document of canonicalDocuments) {
      if (document.nomina?.empleadoId !== context.empleado.id) foreignLegacyIds.add(document.driveItemId);
    }
  }
  return {
    status: 200,
    body: {
      empleado: { nombreCompleto: context.empleado.nombreCompleto },
      nominas: visibleRows.map((row, index) => projectPayroll(
        row, legacyIds[index] !== null && !foreignLegacyIds.has(legacyIds[index]) ? legacyIds[index] : null,
      )),
      isImpersonating: context.isImpersonating,
      hayMas: rows.length > PAGE_SIZE,
      offset,
    },
  };
}

/** Solo autoriza el id; no descarga bytes, no consulta Graph ni devuelve URL externa. */
export async function resolveOwnPayrollDocument(
  db: OwnPayrollDatabase,
  session: Session,
  fileId: string,
  query: URLSearchParams,
): Promise<OwnPayrollDocumentResult> {
  // Debe ocurrir antes de cualquier consulta SQL, incluso de identidad.
  if (query.size !== 0 || !validFileId(fileId)) return deny(400, 'Solicitud de documento no válida');
  const context = await ownContext(db, session);
  if (context.ok === false) return context;

  const document = await db.nominaDocumento.findUnique({
    where: { driveItemId: fileId },
    select: { nomina: { select: { empleadoId: true } } },
  });
  // La existencia canónica es definitiva: un archivo ajeno nunca recurre a legacy.
  if (document) return document.nomina?.empleadoId === context.empleado.id ? { ok: true, fileId } : forbidden();

  const legacy = await db.nomina.findFirst({
    where: {
      empleadoId: context.empleado.id,
      archivoUrl: `/api/admin/nominas/download/${fileId}`,
    },
    select: { id: true },
  });
  return legacy ? { ok: true, fileId } : forbidden();
}
