import { InvoiceIntakeError, invoiceStoragePath, type GraphEvidence, type ValidatedInvoice } from './invoice-native-helpers';
import { assertInvoiceProviderAuthority } from './invoice-native-permissions';
import { invoiceNativeDestinationContext } from './invoice-native-context';
import { readInvoiceNativeDestination } from './invoice-native-destination';
import { assertInvoiceNativeProviderInstallation } from './invoice-native-installation';
import { ensureInvoiceNativeFolders, revalidateInvoiceNativeBase } from './invoice-native-folders';
export type InvoiceGraphAdapter=(input:ValidatedInvoice,hash:string,recoverOnly:boolean)=>Promise<GraphEvidence>;
const component=(s:string)=>{if(!s||s!==s.trim()||/[\/\\%?#\x00-\x1f\x7f]/.test(s)||s==='.'||s==='..')throw new InvoiceIntakeError('INVOICE_GRAPH_COMPONENT');return encodeURIComponent(s);};
/** One PUT, fail-on-conflict, no overwrite. Folder creation requires a prior durable claim. Ambiguous retries
 * only GET metadata, require provider SHA256 and never reissue PUT. */
export const uploadInvoiceToNative:InvoiceGraphAdapter=async(input,_hash,recoverOnly)=>{
 const initial=invoiceNativeDestinationContext(),boundary=async()=>{await assertInvoiceProviderAuthority('upload');await assertInvoiceNativeProviderInstallation();};
 await boundary();const d=await ensureInvoiceNativeFolders(initial,'upload',{requestId:input.requestId,payloadHash:_hash},recoverOnly,boundary);const {metadata}=await readInvoiceNativeDestination(d,boundary);
 const {getAccessToken}=await import('../finanzas/microsoft-graph');const token=await getAccessToken();
 const path=invoiceStoragePath(input,input.fileHash),name=path.split('/').at(-1)!;
 const drivePath=decodeURIComponent(new URL(metadata.drive.webUrl).pathname).replace(/\/$/,'');
 const request=async(route:string,init:RequestInit={method:'GET'})=>{await boundary();const r=await fetch('https://graph.microsoft.com/v1.0'+route,{...init,redirect:'error',cache:'no-store',headers:{...init.headers,Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(15000)});if(r.redirected)throw new InvoiceIntakeError('INVOICE_GRAPH_REDIRECT',502);return r;};
 const route=`/drives/${component(d.driveId)}`;
 const at=async()=>{const r=await request(`${route}/root:/${path.split('/').map(component).join('/')}`);if(r.status===404)return null;if(!r.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_LOOKUP',502);return r.json();};
 const evidence=(item:any,providerHash=false):GraphEvidence=>{
  let u:URL;try{u=new URL(item.webUrl);}catch{throw new InvoiceIntakeError('INVOICE_GRAPH_EVIDENCE',502);}
  if(typeof item.id!=='string'||!item.id||!item.file||item.folder||item.name!==name||item.size!==input.bytes.length||item.parentReference?.driveId!==d.driveId||item.parentReference?.id!==d.folderItemId||u.origin!==new URL(metadata.drive.webUrl).origin||u.search||u.hash||u.username||u.password||decodeURIComponent(u.pathname)!==`${drivePath}/${path}`)throw new InvoiceIntakeError('INVOICE_GRAPH_EVIDENCE',502);
  const hash=item.file.hashes?.sha256Hash;if((providerHash&&String(hash??'').toLowerCase()!==input.fileHash)||(hash&&String(hash).toLowerCase()!==input.fileHash))throw new InvoiceIntakeError('INVOICE_GRAPH_HASH_REQUIRED',409,true);
  return {driveId:d.driveId,itemId:item.id,authenticatedWebUrl:item.webUrl};
 };
 const existing=await at();if(existing){const e=evidence(existing,recoverOnly);if(recoverOnly)return e;throw new InvoiceIntakeError('INVOICE_GRAPH_COLLISION_REVIEW',409,true,undefined,e);}
 if(recoverOnly)throw new InvoiceIntakeError('INVOICE_GRAPH_UNCERTAIN_REVIEW',409,true);
 await revalidateInvoiceNativeBase(d,boundary);await readInvoiceNativeDestination(d,boundary);
 const put=await request(`${route}/items/${component(d.folderItemId)}:/${component(name)}:/content?%40microsoft.graph.conflictBehavior=fail`,{method:'PUT',headers:{'content-type':'application/pdf','if-none-match':'*'},body:Uint8Array.from(input.bytes).buffer as ArrayBuffer});
 if(!put.ok)throw new InvoiceIntakeError(put.status===409||put.status===412?'INVOICE_GRAPH_COLLISION_REVIEW':'INVOICE_GRAPH_UPLOAD_UNCERTAIN',502,true);
 const item=await put.json(),e=evidence(item);
 try{const confirmed=await at();const proof=evidence(confirmed);if(proof.itemId!==e.itemId)throw Error('ID_CHANGED');return proof;}catch{throw new InvoiceIntakeError('INVOICE_GRAPH_UPLOAD_UNCERTAIN',502,true,undefined,e);}
};
