import { z } from 'zod';
import type { GroupCommand } from './types';
import { productionConfigured, type M13DatabaseIdentity } from './runtime';
export const M13_AREA = 'admin.finanzas.grupos';
export const M13_PATH = '/api/admin/finanzas/grupos';
export class M13Error extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
export function stagingConfigured(env: Record<string, string | undefined>): boolean {
  try { const url = new URL(env.DATABASE_URL ?? ''); return ['postgres:', 'postgresql:'].includes(url.protocol) && decodeURIComponent(url.username) === 'io_staging_finanzas' && url.pathname === '/io_staging_finanzas' && env.FINANCE_STAGING_SANDBOX === '1' && env.VERCEL_ENV !== 'production' && env.IO_PRODUCTION_READ_ONLY !== '1'; } catch { return false; }
}
export function configuredIdentity(env: Record<string, string | undefined>): M13DatabaseIdentity | null {
  if (stagingConfigured(env)) return { db: 'io_staging_finanzas', usr: 'io_staging_finanzas' };
  if (productionConfigured(env)) return { db: 'railway', usr: 'postgres' };
  return null;
}
export function assertConfiguration(): M13DatabaseIdentity {
  const identity = configuredIdentity(process.env);
  if (!identity) throw new M13Error(404, 'M13_RUNTIME_DISABLED', 'Grupos no está disponible en este entorno.');
  return identity;
}
const id = z.string().uuid();
const name = z.string().trim().min(2).max(120);
const notes = z.string().trim().max(2000).default('');
const companyIds = z.array(z.number().int().positive().safe()).min(2).max(50).refine(ids => new Set(ids).size === ids.length, 'No repitas empresas.');
const version = z.number().int().min(1).max(2147483646);
const proposalKey = z.string().min(1).max(160);
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), name, notes, companyIds }).strict(),
  z.object({ action: z.literal('update'), id, version, name, notes, companyIds }).strict(),
  z.object({ action: z.literal('delete'), id, version }).strict(),
  z.object({ action: z.literal('confirm'), proposalKey, name, notes }).strict(),
  z.object({ action: z.literal('dismiss'), proposalKey }).strict(),
]);
export function parseCommand(value: unknown): GroupCommand { const parsed = command.safeParse(value); if (!parsed.success) throw new M13Error(400, 'M13_INVALID_COMMAND', 'Revisa el nombre, las empresas y la versión del grupo.'); return parsed.data as GroupCommand; }
export function checkedId(value: string): string { const parsed = id.safeParse(value); if (!parsed.success) throw new M13Error(400, 'M13_INVALID_ID', 'Grupo no válido.'); return parsed.data; }
export function checkedMonth(value: string | null): string { const month = value || new Date().toISOString().slice(0, 7); if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new M13Error(400, 'M13_INVALID_MONTH', 'Selecciona un mes válido.'); return month; }
export async function readCommand(request: Request): Promise<GroupCommand> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new M13Error(415, 'M13_JSON_REQUIRED', 'La solicitud debe ser JSON.');
  const reader = request.body?.getReader(); if (!reader) throw new M13Error(400, 'M13_EMPTY_BODY', 'Faltan los datos.');
  const chunks: Uint8Array[] = []; let bytes = 0;
  try { for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > 16384) { await reader.cancel(); throw new M13Error(413, 'M13_BODY_TOO_LARGE', 'La solicitud es demasiado grande.'); } chunks.push(part.value); } } finally { reader.releaseLock(); }
  let body: unknown; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new M13Error(400, 'M13_INVALID_JSON', 'No se pudieron leer los datos.'); }
  return parseCommand(body);
}
