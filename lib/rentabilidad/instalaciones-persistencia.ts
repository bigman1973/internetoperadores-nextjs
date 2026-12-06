import { sourceHash, RentabilidadError } from './types';

export const INSTALLATION_VERSIONS_TABLE = 'rentabilidad_instalaciones_versiones';
export type InstallationVersionRow = { key: string; version: number; hash: string; actorId: number; createdAt: Date | string; payload: any };
export type InstallationQuery = (sql: string, args?: unknown[]) => Promise<any[]>;
export type InstallationEnvironment = 'STAGING' | 'PRODUCTION';
/** Explicit server/native environment only. Never retry/fallback to legacy in Production. */
export function installationVersionsTable(environment:InstallationEnvironment='PRODUCTION') {
  if(environment==='PRODUCTION')return INSTALLATION_VERSIONS_TABLE;
  if(environment==='STAGING')return 'rentabilidad_versiones';
  throw new RentabilidadError('INSTALLATION_ENVIRONMENT_REQUIRED',403);
}
const sha = /^[a-f0-9]{64}$/;
/** Validate the complete descending stream, not just the latest decision per sale.
 * STAGING legacy rows may lack previousHash; exclusive Production never does. */
export function validateInstallationHistory(rows: InstallationVersionRow[], code: string, environment:InstallationEnvironment='PRODUCTION'): void {
  const byKey = new Map<string, InstallationVersionRow[]>();
  for (const r of rows) {
    let valid = false;
    try {
      valid = typeof r.key === 'string' && Number.isSafeInteger(r.version) && r.version > 0 && r.version <= 2147483647
        && (environment==='PRODUCTION'?r.actorId===3:Number.isSafeInteger(r.actorId)&&r.actorId>0)
        && r.payload?.actorId === r.actorId && r.payload?.actorLabel === 'Víctor'
        && (environment==='STAGING'||Object.hasOwn(r.payload,'previousHash'))
        && sha.test(r.hash) && sourceHash(r.payload) === r.hash && Number.isFinite(new Date(r.createdAt).getTime());
    } catch { /* Invalid JSON, date or hash is a closed history failure. */ }
    if (!valid) throw new RentabilidadError(code, 409);
    const list = byKey.get(r.key) ?? [];
    list.push(r); byKey.set(r.key, list);
  }
  for (const list of byKey.values()) {
    for (let i = 0; i < list.length; i++) {
      const r = list[i], previous = list[i + 1];
      if (r.version !== (previous?.version ?? 0) + 1
        || Object.hasOwn(r.payload, 'previousHash') && r.payload.previousHash !== (previous?.hash ?? null)) {
        throw new RentabilidadError(code, 409);
      }
    }
  }
}
export function installationVersionConflict(e: unknown): boolean {
  const error = e as any, code = error?.code, sqlCode = error?.meta?.code;
  return ['P2034', 'P2002', '40001', '23505', '40P01'].includes(code)
    || ['40001', '23505', '40P01'].includes(sqlCode)
    || (code === '23514' || sqlCode === '23514')
      && /(?:INSTALLATION|RENTABILIDAD)_VERSION_CONFLICT/.test(String(error?.meta?.message ?? error?.message ?? ''));
}
