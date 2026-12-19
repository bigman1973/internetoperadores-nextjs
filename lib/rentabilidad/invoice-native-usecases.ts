import { invoiceNativeRuntime } from './invoice-native-runtime';
import { invoiceLiveAccess, invoiceNativeEndpointRequest, assertInvoiceRequest } from './invoice-native-permissions';
import { withInvoiceNativeContext, type NativeInvoiceDestination, type NativeInvoiceContext } from './invoice-native-context';
import type { InvoiceProviderKey } from './invoice-native-types';
import { InvoiceIntakeError } from './invoice-native-helpers';
const fail=(code:string,status=409):never=>{throw new InvoiceIntakeError(code,status);};
/** Every call takes a fresh server session, native RR/RO source/pin18 and trusted
 * Graph configuration. No browser actor, head, path or pins may be supplied. */
export async function withNativeInvoiceUsecase<T>(actorId:number,provider:InvoiceProviderKey|null,month:string|null,receiptId:string|null,fn:()=>Promise<T>,request?:Request):Promise<T>{
 if(invoiceNativeRuntime(false).environment!=='PRODUCTION')fail('INVOICE_NATIVE_PRODUCTION_REQUIRED',404);
 const req=request??invoiceNativeEndpointRequest();assertInvoiceRequest(req,req.method==='POST');
 const [{getServerSession},{authOptions},{prisma},{readProductionRuntimeSource},{readBlocksSourcePin}]=await Promise.all([import('next-auth'),import('../auth'),import('../prisma'),import('./runtime-presentation-production'),import('./production-blocks-publication')]);
 const session=await getServerSession(authOptions) as unknown as {user?:{id?:string;userType?:string};impersonation?:unknown}|null;
 if(!session?.user||session.user.userType!=='admin'||Number(session.user.id)!==actorId)fail('INVOICE_SESSION_REQUIRED',401);
 if(session.impersonation)fail('INVOICE_IMPERSONATION_FORBIDDEN',403);
 const prepared=await prisma.$transaction(async tx=>{
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');const q=(s:string,a:any[]=[])=>tx.$queryRawUnsafe<any[]>(s,...a);await invoiceLiveAccess(q,actorId);
  let existing:any=null;
  if(receiptId){const rows=await q('SELECT provider_key,service_month,storage_path FROM rentabilidad_intake_native.invoice_receipts WHERE id=$1::uuid LIMIT 1',[receiptId]);if(rows.length!==1)fail('INVOICE_RECEIPT_REQUIRED',404);existing=rows[0];provider=existing.provider_key;month=existing.service_month;}
  const source=await readProductionRuntimeSource(q),pin=await readBlocksSourcePin(tx);
  return {expected:{revision:source.revision,publication:source.publication,sourceHash:source.sourceHash,sourcePin18:pin},existing,provider,month};
 },{isolationLevel:'RepeatableRead',timeout:30000});
 let destination:NativeInvoiceDestination|null=null;
 if(prepared.provider&&prepared.month){
  const {resolveInvoiceLibrary,getAccessToken,CARPETAS}=await import('../finanzas/microsoft-graph');
  const library=await resolveInvoiceLibrary();
  const folderPath=prepared.existing?prepared.existing.storage_path.split('/').slice(0,-1).join('/'):`${library.rootPath}/${CARPETAS.PENDIENTE_CONTABILIZAR}/${prepared.provider}/${prepared.month.slice(0,4)}/${prepared.month.slice(5)}`;
  if(!folderPath.startsWith(library.rootPath+'/'))fail('INVOICE_PRODUCTION_DESTINATION_REQUIRED');
  const token=await getAccessToken(),get=async(p:string)=>{const r=await fetch(`https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(library.driveId)}/root:/${p.split('/').map(encodeURIComponent).join('/')}?$select=id,name,webUrl,folder,parentReference`,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});if(r.status===404&&req.method==='POST')return null;if(!r.ok||r.redirected)fail('INVOICE_NATIVE_EXISTING_DESTINATION_REQUIRED');return r.json();};
  const pending=await get(library.rootPath+'/'+CARPETAS.PENDIENTE_CONTABILIZAR);if(!pending?.folder||pending.file||pending.parentReference?.id!==library.rootFolderId||pending.parentReference?.driveId!==library.driveId)fail('INVOICE_NATIVE_PENDING_REQUIRED');
  const folder=await get(folderPath),annulled=await get(folderPath+'/_anuladas');
  destination={rootFolderId:library.rootFolderId,pendingFolderId:pending.id,siteId:library.siteId,driveId:library.driveId,folderItemId:folder?.id??'',folderPath,annulledFolderItemId:annulled?.id??'',annulledFolderPath:folderPath+'/_anuladas',providerKey:prepared.provider,serviceMonth:prepared.month};
 }
 return withInvoiceNativeContext({req,actorId,destination,expected:prepared.expected},fn);
}
