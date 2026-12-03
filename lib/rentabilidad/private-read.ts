import { Prisma } from '@prisma/client';
import { assertRentabilidadReadConfiguration, assertRentabilidadReadIdentity } from './store';
import { actorSchema, RentabilidadError } from './types';

export type PrivateReadTx = Pick<Prisma.TransactionClient, '$queryRaw'>;
const FORBIDDEN = /;|--|\/\*|\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL|DO|GRANT|REVOKE|LOCK|INTO|FOR|pg_advisory\w*|set_config|nextval|setval|pg_notify|dblink|lo_import|lo_export)\b/i;
/** Static parameterized SELECT only. No execute, unsafe-query, ORM or write capability escapes. */
export function assertPrivateSelect(sql: string) {
  if (!/^\s*SELECT\b/i.test(sql) || !/\bLIMIT\b/i.test(sql) || FORBIDDEN.test(sql)) throw new RentabilidadError('RENTABILIDAD_PRIVATE_SELECT_ONLY',403);
}
export function assertPrivateReadEnvironment(env: Record<string,string|undefined> = process.env) {
  const mode=assertRentabilidadReadConfiguration(env);
  if (env.RENTABILIDAD_ENABLED!=='1' || (mode==='staging' && (env.VERCEL_ENV!=='preview' || env.VERCEL_GIT_COMMIT_REF!=='staging'))) throw new RentabilidadError('RENTABILIDAD_READ_CONFIGURATION_REQUIRED',404);
  return mode;
}
export function assertPrivateRequestHeaders(headers: Pick<Headers,'has'>) {
  for (const name of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id']) {
    if (headers.has(name)) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
  }
}
/** Caller must first requireRentabilidadAdmin (principal active SA, no acting-as).
 * Rechecks identity, readonly and the living principal in the same RepeatableRead transaction. */
export async function withPrivateRentabilidadRead<T>(actorId:number, op:(tx:PrivateReadTx,mode:ReturnType<typeof assertPrivateReadEnvironment>)=>Promise<T>):Promise<T> {
  const mode=assertPrivateReadEnvironment(); actorSchema.parse(actorId);
  const {prisma}=await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SET TRANSACTION READ ONLY`);
    if (await assertRentabilidadReadIdentity(tx)!==mode) throw new RentabilidadError('RENTABILIDAD_READ_CONFIGURATION_REQUIRED',404);
    const readonly=await tx.$queryRaw<Array<{readonly:string}>>(Prisma.sql`SELECT current_setting('transaction_read_only') AS readonly LIMIT 1`);
    if (readonly.length!==1 || readonly[0].readonly!=='on') throw new RentabilidadError('RENTABILIDAD_PRIVATE_READ_ONLY_REQUIRED',404);
    const actors=await tx.$queryRaw<Array<{id:number}>>(Prisma.sql`SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1`);
    if (actors.length!==1 || Number(actors[0].id)!==actorId) throw new RentabilidadError('RENTABILIDAD_SUPERADMIN_REQUIRED',403);
    const reader:PrivateReadTx={ $queryRaw: ((sql:Prisma.Sql) => {
      if (!sql || !Array.isArray(sql.strings)) throw new RentabilidadError('RENTABILIDAD_PRIVATE_SELECT_ONLY',403);
      assertPrivateSelect(sql.strings.join('?'));
      return tx.$queryRaw(sql);
    }) as PrivateReadTx['$queryRaw'] };
    return op(reader,mode);
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:90000,maxWait:10000});
}
