import { InvoiceIntakeError } from './invoice-native-helpers';
import { invoiceNativeContext, type NativeInvoiceDestination } from './invoice-native-context';
const BASE='https://graph.microsoft.com/v1.0';
const fail=(code:string,status=409):never=>{throw new InvoiceIntakeError(code,status,true);};
const component=(s:string)=>{if(!s||s!==s.trim()||/[\/\\%?#\x00-\x1f\x7f]/.test(s)||s==='.'||s==='..')fail('INVOICE_NATIVE_FOLDER_COMPONENT');return encodeURIComponent(s);};
type Claim={requestId?:string;payloadHash?:string;annulmentId?:string};
const pinned=(d:NativeInvoiceDestination)=>{const site=process.env.SHAREPOINT_SITE_ID?.trim(),primary=process.env.SHAREPOINT_DRIVE_ID?.trim(),alias=process.env.DRIVE_ID?.trim();if(site!==d.siteId||!(primary||alias)||(primary&&alias&&primary!==alias)||(primary||alias)!==d.driveId)fail('INVOICE_NATIVE_FOLDER_PINS_CHANGED',503);};
/** The real resolver accredits the native root; pending must already exist. Never
 * create either root/pending, discover another drive, or recursively invent parents. */
export async function revalidateInvoiceNativeBase(d:NativeInvoiceDestination,boundary:()=>Promise<void>){
 pinned(d);await boundary();const {resolveInvoiceLibrary,getAccessToken,CARPETAS,FACTURAS_BASE_PATH}=await import('../finanzas/microsoft-graph');
 const library=await resolveInvoiceLibrary();pinned(d);await boundary();
 if(library.siteId!==d.siteId||library.driveId!==d.driveId||library.rootPath!==FACTURAS_BASE_PATH||!d.rootFolderId||library.rootFolderId!==d.rootFolderId)fail('INVOICE_NATIVE_ROOT_CHANGED',503);
 const pendingPath=library.rootPath+'/'+CARPETAS.PENDIENTE_CONTABILIZAR,token=await getAccessToken();
 const r=await fetch(`${BASE}/drives/${component(d.driveId)}/root:/${pendingPath.split('/').map(component).join('/')}?$select=id,name,webUrl,folder,parentReference`,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
 if(!r.ok||r.redirected)fail('INVOICE_NATIVE_PENDING_REQUIRED',503);const pending=await r.json();
 if(!d.pendingFolderId||pending.id!==d.pendingFolderId||!pending.folder||pending.file||pending.name!==CARPETAS.PENDIENTE_CONTABILIZAR||pending.parentReference?.driveId!==d.driveId||pending.parentReference?.id!==library.rootFolderId)fail('INVOICE_NATIVE_PENDING_CHANGED',503);
 const expected=`${pendingPath}/${d.providerKey}/${d.serviceMonth.slice(0,4)}/${d.serviceMonth.slice(5)}`;
 if(d.folderPath!==expected||d.annulledFolderPath!==expected+'/_anuladas')fail('INVOICE_NATIVE_FOLDER_NAMESPACE');
 pinned(d);await boundary();return {library,pendingPath,pending,token};
}
/** Runs only AFTER reserve committed. Recovery is GET-only: an uncertain prior
 * attempt cannot issue another folder POST, PUT or PATCH. */
export async function ensureInvoiceNativeFolders(d:NativeInvoiceDestination,operation:'upload'|'annul',claim:Claim,recoverOnly:boolean,boundary:()=>Promise<void>):Promise<NativeInvoiceDestination>{
 const context=invoiceNativeContext(),path=new URL(context.req.url).pathname;
 if(context.req.method!=='POST'||context.req.headers.get('origin')!==new URL(context.req.url).origin||context.destination?.folderPath!==d.folderPath||!(operation==='upload'?path==='/api/admin/rentabilidad/invoices-native':/^\/api\/admin\/rentabilidad\/invoices-native\/[0-9a-f-]+\/annul$/.test(path)))fail('INVOICE_NATIVE_FOLDER_POST_REQUIRED',403);
 const durable=async()=>{
  await boundary();const {prisma}=await import('../prisma');
  const rows=operation==='upload'?await prisma.$queryRawUnsafe<any[]>("SELECT id::text FROM rentabilidad_intake_native.invoice_receipts WHERE actor_id=$1 AND request_id=$2::uuid AND payload_hash=$3 AND storage_path LIKE $4 AND state='GRAPH_PENDING' LIMIT 1",context.actorId,claim.requestId,claim.payloadHash,d.folderPath+'/%'):
   await prisma.$queryRawUnsafe<any[]>("SELECT id::text FROM rentabilidad_intake_native.invoice_annulments WHERE actor_id=$1 AND id=$2::uuid AND state='MOVE_PENDING' AND original_path LIKE $3 LIMIT 1",context.actorId,claim.annulmentId,d.folderPath+'/%');
  if(rows.length!==1)fail('INVOICE_NATIVE_DURABLE_CLAIM_REQUIRED');
 };
 await durable();const base=await revalidateInvoiceNativeBase(d,boundary),route=`/drives/${component(d.driveId)}`;
 let parentId=base.pending.id,parentPath=base.pendingPath;const seen=new Set<string>([base.library.rootFolderId,parentId]);
 const chain:Array<{id:string;path:string;parentId:string;parentPath:string;name:string}>=[];
 const get=async(path:string)=>{pinned(d);await boundary();const r=await fetch(`${BASE}${route}/root:/${path.split('/').map(component).join('/')}?$select=id,name,webUrl,folder,parentReference`,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${base.token}`},signal:AbortSignal.timeout(10000)});if(r.status===404)return null;if(!r.ok||r.redirected)fail('INVOICE_NATIVE_FOLDER_LOOKUP',502);return r.json();};
 const proof=(item:any,name:string,id:string,parent:string,path:string)=>{
  if(!item?.folder||item.file||typeof item.id!=='string'||!item.id||item.name!==name||item.parentReference?.driveId!==d.driveId||item.parentReference?.id!==id||(item.parentReference?.siteId&&item.parentReference.siteId!==d.siteId))fail('INVOICE_NATIVE_FOLDER_PARENT',502);
  const u=new URL(item.webUrl),p=new URL(parent);if(u.protocol!=='https:'||u.origin!==p.origin||u.username||u.password||u.search||u.hash||decodeURIComponent(u.pathname)!==decodeURIComponent(p.pathname).replace(/\/$/,'')+'/'+name)fail('INVOICE_NATIVE_FOLDER_URL',502);
  if(item.parentReference?.path!==`${route}/root:/${path}`)fail('INVOICE_NATIVE_FOLDER_PARENT',502);return item.id as string;
 };
 let parentUrl=base.pending.webUrl,monthId='',annulledId='';
 for(const name of [d.providerKey,d.serviceMonth.slice(0,4),d.serviceMonth.slice(5),'_anuladas']){
  component(name);const path=parentPath+'/'+name;let item=await get(path);
  if(!item){
   if(recoverOnly)fail('INVOICE_NATIVE_FOLDER_UNCERTAIN_REVIEW');
   await durable();const fresh=await revalidateInvoiceNativeBase(d,boundary);
   if(fresh.pending.id!==base.pending.id)fail('INVOICE_NATIVE_PENDING_CHANGED');
   for(const c of chain){const current=await get(c.path);if(current?.id!==c.id||current.parentReference?.id!==c.parentId||current.parentReference?.driveId!==d.driveId||!current.folder||current.file)fail('INVOICE_NATIVE_FOLDER_PARENT_CHANGED');}
   pinned(d);await boundary();
   const r=await fetch(`${BASE}${route}/items/${component(parentId)}/children`,{method:'POST',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${base.token}`,'content-type':'application/json'},body:JSON.stringify({name,folder:{},'@microsoft.graph.conflictBehavior':'fail'}),signal:AbortSignal.timeout(15000)});
   if(r.redirected||(!r.ok&&r.status!==409))fail('INVOICE_NATIVE_FOLDER_UNCERTAIN_REVIEW',502);
   // Even a successful POST needs an exact metadata read. Never accept rename.
   item=await get(path);if(!item)fail('INVOICE_NATIVE_FOLDER_UNCERTAIN_REVIEW',502);
  }
  const id=proof(item,name,parentId,parentUrl,parentPath);if(seen.has(id))fail('INVOICE_NATIVE_FOLDER_ANCESTRY');seen.add(id);
  chain.push({id,path,parentId,parentPath,name});
  if(name===d.serviceMonth.slice(5))monthId=id;if(name==='_anuladas')annulledId=id;
  parentId=id;parentPath=path;parentUrl=item.webUrl;
 }
 if((d.folderItemId&&d.folderItemId!==monthId)||(d.annulledFolderItemId&&d.annulledFolderItemId!==annulledId))fail('INVOICE_NATIVE_FOLDER_ID_CHANGED');
 return Object.freeze({...d,folderItemId:monthId,annulledFolderItemId:annulledId});
}
