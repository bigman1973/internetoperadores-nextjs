import { AsyncLocalStorage } from 'node:async_hooks';
import { NextResponse } from 'next/server';
import { invoiceNativeRuntime, assertInvoiceNativeIdentity } from './invoice-native-runtime';
import { assertInvoiceNativeInstallation, assertInvoiceNativePreparedRuntime } from './invoice-native-installation';
import { InvoiceIntakeError } from './invoice-native-helpers';
import type { InvoicePermissionsResponse } from './invoice-native-types';
import { configuredArea4OwnerId } from '../area4/policy';
import { z } from 'zod';
export type InvoiceQuery = (sql:string,args?:unknown[])=>Promise<any[]>;
export interface InvoiceAccess {actorId:number;canUpload:boolean;canManagePermissions:boolean}
type InvoiceOperation = 'upload'|'annul';
const scope = new AsyncLocalStorage<{req:Request;actorId:number;operation:InvoiceOperation}>();
const destinationScope = new AsyncLocalStorage<{req:Request;actorId:number}>();
export function assertInvoiceRuntime(write=false,env:Record<string,string|undefined>=process.env):void {
  if(env!==process.env)throw new InvoiceIntakeError('INVOICE_NATIVE_TRUSTED_ENV_REQUIRED',403);
  assertInvoiceNativePreparedRuntime(write);
}
export async function assertInvoiceIdentity(q:InvoiceQuery):Promise<void> {
  invoiceNativeRuntime(false);
  const r=await q("SELECT current_database() AS db,current_user AS usr,session_user AS session_user,current_setting('session_replication_role') AS replication LIMIT 1");
  if(r.length!==1||r[0].db!=='railway'||r[0].usr!=='postgres'||r[0].session_user!=='postgres'||r[0].replication!=='origin')throw new InvoiceIntakeError('INVOICE_NATIVE_IDENTITY_REQUIRED',404);
}
export async function invoiceLiveAccess(q:InvoiceQuery,actorId:number,lock=false):Promise<InvoiceAccess> {
  await assertInvoiceIdentity(q);
  if(!Number.isSafeInteger(actorId)||actorId<=0)throw new InvoiceIntakeError('INVOICE_SESSION_REQUIRED',401);
  if(lock) await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text AS locked',['rentabilidad:invoice-acl:v1']);
  const a=await q(`SELECT id,rol::text AS role FROM public.usuarios_admin WHERE id=$1 AND activo=true LIMIT 1${lock?' FOR SHARE':''}`,[actorId]);
  if(a.length!==1)throw new InvoiceIntakeError('INVOICE_ACCESS_DENIED',403);
  const sa=a[0].role==='SUPER_ADMIN';
  const g=sa?[]:await q('SELECT allowed FROM rentabilidad_intake_native.invoice_grants WHERE user_id=$1 ORDER BY version DESC LIMIT 1',[actorId]);
  if(!sa&&g[0]?.allowed!==true)throw new InvoiceIntakeError('INVOICE_ACCESS_DENIED',403);
  return {actorId,canUpload:true,canManagePermissions:sa&&actorId===3&&configuredArea4OwnerId()===3};
}
export const invoiceHeaders={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff'};
export function invoiceFailure(e:unknown):NextResponse {
  const err=e instanceof InvoiceIntakeError?e:new InvoiceIntakeError('INVOICE_OPERATION_FAILED',503);
  const duplicate=['INVOICE_NUMBER_DUPLICATE','INVOICE_NATIVE_DUPLICATE_REVIEW','INVOICE_PDF_DUPLICATE'].includes(err.code);
  const error=duplicate?(err.code==='INVOICE_PDF_DUPLICATE'?'Este PDF ya existe o tiene una recepción reservada en el destino nativo. Subida bloqueada.':'Ya existe una factura o recepción de este proveedor con ese número en el destino nativo, aunque tenga otra fecha. Subida bloqueada.'):err.recoverable?(err.code.startsWith('INVOICE_ANNULMENT')?'Se conserva la solicitud de anulación. El movimiento del PDF o su finalización pueden estar pendientes; reintenta con el mismo motivo y requestId o solicita revisión.':'Se conserva la reserva de la operación; el almacenamiento del PDF puede no estar confirmado. Reintenta el mismo PDF y metadatos con el mismo requestId o solicita revisión.'):'No se pudo completar la operación. Revisa los permisos, el entorno y los campos.';
  return NextResponse.json({ok:false,code:err.code,error,recoverable:err.recoverable,...(err.receiptId?{receiptId:err.receiptId}:{})},{status:err.status,headers:invoiceHeaders});
}
export async function requireInvoiceAccess({write=false}:{write?:boolean}={}):Promise<InvoiceAccess|{error:NextResponse}> {
  try {
    assertInvoiceRuntime(write);const [{getServerSession},{authOptions}]=await Promise.all([import('next-auth'),import('../auth')]);const session=await getServerSession(authOptions) as unknown as {user?:{id?:string;userType?:string};impersonation?:unknown}|null;
    if(!session?.user||session.user.userType!=='admin')throw new InvoiceIntakeError('INVOICE_SESSION_REQUIRED',401);
    if(session.impersonation)throw new InvoiceIntakeError('INVOICE_IMPERSONATION_FORBIDDEN',403);
    const {prisma}=await import('../prisma');
    return await invoiceLiveAccess((s,a=[])=>prisma.$queryRawUnsafe(s,...a),Number(session.user.id));
  }catch(e){return {error:invoiceFailure(e)};}
}
export function assertInvoiceRequest(req:Request,post=false):void {
  for(const k of ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id'])if(req.headers.has(k))throw new InvoiceIntakeError('INVOICE_IMPERSONATION_FORBIDDEN',403);
  if(post && req.headers.get('origin')!==new URL(req.url).origin)throw new InvoiceIntakeError('INVOICE_ORIGIN_REQUIRED',403);
}
/** Only the actual invoice endpoint establishes a non-transferable provider scope. */
export async function withInvoiceEndpoint<T>(req:Request,access:InvoiceAccess,fn:()=>Promise<T>):Promise<T> {
  assertInvoiceRequest(req,true);
  const path=new URL(req.url).pathname;
  const operation:InvoiceOperation|null=path==='/api/admin/rentabilidad/invoices-native'?'upload':/^\/api\/admin\/rentabilidad\/invoices-native\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/annul$/i.test(path)?'annul':null;
  if(req.method!=='POST'||!operation)throw new InvoiceIntakeError('INVOICE_ENDPOINT_REQUIRED',403);
  return scope.run({req,actorId:access.actorId,operation},fn);
}
export async function assertInvoiceProviderAuthority(operation:InvoiceOperation='upload'):Promise<number> {
  assertInvoiceRuntime(true);const s=scope.getStore();if(!s||s.operation!==operation)throw new InvoiceIntakeError('INVOICE_ENDPOINT_REQUIRED',403);
  assertInvoiceRequest(s.req,true);const a=await requireInvoiceAccess({write:true});
  if('error' in a||a.actorId!==s.actorId||!a.canUpload)throw new InvoiceIntakeError('INVOICE_ACCESS_REVOKED',403);
  return a.actorId;
}
/** Read-only authority is separate: it can never authorize an upload or move. */
export async function withInvoiceDestinationEndpoint<T>(req:Request,access:InvoiceAccess,fn:()=>Promise<T>):Promise<T> {
  assertInvoiceRequest(req);
  const url=new URL(req.url);
  if(req.method!=='GET'||url.pathname!=='/api/admin/rentabilidad/invoices-native/destination'||url.search)throw new InvoiceIntakeError('INVOICE_ENDPOINT_REQUIRED',403);
  return destinationScope.run({req,actorId:access.actorId},fn);
}
export async function assertInvoiceDestinationAuthority():Promise<number> {
  assertInvoiceRuntime();
  const s=destinationScope.getStore();
  if(!s)throw new InvoiceIntakeError('INVOICE_ENDPOINT_REQUIRED',403);
  assertInvoiceRequest(s.req);
  const a=await requireInvoiceAccess();
  if('error' in a||a.actorId!==s.actorId||!a.canUpload)throw new InvoiceIntakeError('INVOICE_ACCESS_REVOKED',403);
  return a.actorId;
}
export const invoiceGrantSchema=z.object({userId:z.number().int().positive(),allowed:z.boolean(),reason:z.string().trim().min(3).max(1000),expectedVersion:z.number().int().min(0).max(2147483646)}).strict();
export async function getInvoicePermissions(actorId:number):Promise<InvoicePermissionsResponse> {
  const {prisma}=await import('../prisma');return prisma.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');const q:InvoiceQuery=(s,a=[])=>tx.$queryRawUnsafe(s,...a);const access=await invoiceLiveAccess(q,actorId);
    const grants=access.canManagePermissions?await q('SELECT DISTINCT ON(user_id) user_id AS "userId",allowed,version,actor_id AS "actorId",created_at AS "createdAt" FROM rentabilidad_intake_native.invoice_grants ORDER BY user_id,version DESC LIMIT 500'):[];
    if(grants.length===500)throw new InvoiceIntakeError('INVOICE_GRANTS_COVERAGE_REQUIRED',409);
    return {ok:true,canUpload:access.canUpload,canManagePermissions:access.canManagePermissions,grants:grants.map(g=>({...g,createdAt:new Date(g.createdAt).toISOString()}))};
  },{isolationLevel:'RepeatableRead'});
}
async function setInvoicePermissionInternal(raw:unknown,actorId:number):Promise<{ok:true;version:number}> {
  const p=invoiceGrantSchema.safeParse(raw);if(!p.success)throw new InvoiceIntakeError('INVOICE_GRANT_INVALID');assertInvoiceRuntime(true);
  const {prisma}=await import('../prisma');return prisma.$transaction(async tx=>{
    const q:InvoiceQuery=(s,a=[])=>tx.$queryRawUnsafe(s,...a);await assertInvoiceNativeInstallation(tx);const a=await invoiceLiveAccess(q,actorId,true);
    if(!a.canManagePermissions)throw new InvoiceIntakeError('INVOICE_OWNER_REQUIRED',403);
    const target=await q('SELECT id FROM public.usuarios_admin WHERE id=$1 AND activo=true LIMIT 1 FOR SHARE',[p.data.userId]);if(target.length!==1)throw new InvoiceIntakeError('INVOICE_TARGET_REQUIRED',404);
    const old=await q('SELECT version FROM rentabilidad_intake_native.invoice_grants WHERE user_id=$1 ORDER BY version DESC LIMIT 1',[p.data.userId]);
    if((old[0]?.version??0)!==p.data.expectedVersion)throw new InvoiceIntakeError('INVOICE_VERSION_CONFLICT',409);
    const version=p.data.expectedVersion+1;
    await tx.$executeRawUnsafe('INSERT INTO rentabilidad_intake_native.invoice_grants(user_id,version,allowed,actor_id,reason) VALUES($1,$2,$3,$4,$5)',p.data.userId,version,p.data.allowed,actorId,p.data.reason);
    return {ok:true,version};
  },{isolationLevel:'Serializable'});
}

export function invoiceNativeEndpointRequest(): Request {const s=scope.getStore();if(!s)throw new InvoiceIntakeError("INVOICE_ENDPOINT_REQUIRED",403);return s.req;}

export async function setInvoicePermission(raw:unknown,actorId:number,req?:Request){const {withNativeInvoiceUsecase}=await import("./invoice-native-usecases");return withNativeInvoiceUsecase(actorId,null,null,null,()=>setInvoicePermissionInternal(raw,actorId),req);}
