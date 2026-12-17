/** Inert on import. Only live, same-origin invoice POST can call this provider.
 * No production invoice path, download capability, move, rename or overwrite.
 */
import { InvoiceIntakeError, invoiceStoragePath, type GraphEvidence, type ValidatedInvoice } from './invoice-helpers';
import { assertInvoiceProviderAuthority, assertInvoiceRuntime } from './invoice-permissions';
export type InvoiceGraphAdapter = (input:ValidatedInvoice,hash:string,recoverOnly:boolean)=>Promise<GraphEvidence>;
const BASE='https://graph.microsoft.com/v1.0';
const component=(s:string)=>{if(!s||/[\/\\\x00-\x1f]/.test(s))throw new InvoiceIntakeError('INVOICE_GRAPH_COMPONENT');return encodeURIComponent(s);};
export function invoiceGraphUrl(path:string):URL {const u=new URL(BASE+path);if(!path.startsWith('/')||path.startsWith('//')||u.origin!=='https://graph.microsoft.com'||u.username||u.password||u.hash||!u.pathname.startsWith('/v1.0/'))throw new InvoiceIntakeError('INVOICE_GRAPH_URL');return u;}
export function invoiceAuthenticatedUrl(value:unknown,host:string):value is string {try{const u=new URL(String(value));return u.protocol==='https:'&&u.hostname===host&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}}
async function boundary(){
  assertInvoiceRuntime(true);
  if(process.env.NODE_ENV!=='production')throw new InvoiceIntakeError('INVOICE_PROVIDER_RUNTIME_REQUIRED',503);
  await assertInvoiceProviderAuthority();
  const {assertFinanceRuntimeReady}=await import('../finanzas/finance-runtime-safety');await assertFinanceRuntimeReady();
}
/** No blanket external-actions override: independent explicit panel authority only. */
export const uploadInvoiceToStaging:InvoiceGraphAdapter=async(input,hash,recoverOnly)=>{
  await boundary();
  // Central B1 configuration helpers; require pins BEFORE they can discover.
  if(!process.env.SHAREPOINT_SITE_ID?.trim()||!(process.env.SHAREPOINT_DRIVE_ID?.trim()||process.env.DRIVE_ID?.trim()))throw new InvoiceIntakeError('INVOICE_B1_PINS_REQUIRED',503);
  const {findSharePointSite,getSiteDrive,getAccessToken}=await import('../finanzas/microsoft-graph');
  const site=await findSharePointSite();await boundary();const driveId=await getSiteDrive(site.siteId);await boundary();const token=await getAccessToken();
  const request=async(path:string,init:RequestInit={method:'GET'})=>{await boundary();return fetch(invoiceGraphUrl(path),{...init,headers:{Authorization:`Bearer ${token}`,...init.headers},redirect:'error'});};
  const siteResponse=await request(`/sites/${component(site.siteId)}`);if(!siteResponse.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_SITE',502);const s=await siteResponse.json();
  if(s.id!==site.siteId||typeof s.webUrl!=='string')throw new InvoiceIntakeError('INVOICE_GRAPH_SITE',502);
  const su=new URL(s.webUrl);if(!invoiceAuthenticatedUrl(s.webUrl,su.hostname))throw new InvoiceIntakeError('INVOICE_GRAPH_SITE',502);
  const drive=await request(`/sites/${component(site.siteId)}/drives/${component(driveId)}`);if(!drive.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_DRIVE',502);const d=await drive.json();
  if(d.id!==driveId||(d.parentReference?.siteId&&d.parentReference.siteId!==site.siteId))throw new InvoiceIntakeError('INVOICE_GRAPH_DRIVE',502);
  const path=invoiceStoragePath(input,input.fileHash);const parts=path.split('/');const name=parts.pop()!;
  const at=async(p:string)=>{const r=await request(`/drives/${component(driveId)}/root:/${p.split('/').map(component).join('/')}`);if(r.status===404)return null;if(!r.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_LOOKUP',502);return r.json();};
  const evidence=(item:any):GraphEvidence=>{
    if(typeof item?.id!=='string'||!item.id||item.name!==name||!invoiceAuthenticatedUrl(item.webUrl,su.hostname))throw new InvoiceIntakeError('INVOICE_GRAPH_EVIDENCE',502);
    return {driveId,itemId:item.id,authenticatedWebUrl:item.webUrl};
  };
  const existing=await at(path);
  if(existing){
    const e=evidence(existing);
    // Metadata recovery is accepted only with a provider-attested SHA256, not filename/size alone.
    if(recoverOnly&&existing.size===input.bytes.length&&String(existing.file?.hashes?.sha256Hash??'').toLowerCase()===input.fileHash)return e;
    throw new InvoiceIntakeError('INVOICE_GRAPH_COLLISION_REVIEW',409,true,undefined,e);
  }
  if(recoverOnly)throw new InvoiceIntakeError('INVOICE_GRAPH_UNCERTAIN_REVIEW',409,true);
  let parentId:string|undefined;
  for(let i=0;i<parts.length;i++){
    const partial=parts.slice(0,i+1).join('/');let item=await at(partial);
    if(!item){
      const r=await request(parentId?`/drives/${component(driveId)}/items/${component(parentId)}/children`:`/drives/${component(driveId)}/root/children`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:parts[i],folder:{},'@microsoft.graph.conflictBehavior':'fail'})});
      if(r.status===409)item=await at(partial);else if(!r.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_FOLDER',502);else item=await r.json();
    }
    if(!item?.folder||typeof item.id!=='string'||item.name!==parts[i]||(parentId&&item.parentReference?.id!==parentId))throw new InvoiceIntakeError('INVOICE_GRAPH_NAMESPACE',502);
    parentId=item.id;
  }
  // Re-resolve exact dedicated path immediately before PUT; no stale parent authority.
  const parent=await at(parts.join('/'));if(!parent?.folder||parent.id!==parentId||parent.name!==parts[parts.length-1])throw new InvoiceIntakeError('INVOICE_GRAPH_NAMESPACE',502);
  const put=await request(`/drives/${component(driveId)}/items/${component(parentId!)}:/${component(name)}:/content?%40microsoft.graph.conflictBehavior=fail`,{method:'PUT',headers:{'content-type':'application/pdf','if-none-match':'*'},body:Uint8Array.from(input.bytes).buffer as ArrayBuffer});
  if(put.status===409||put.status===412)throw new InvoiceIntakeError('INVOICE_GRAPH_COLLISION_REVIEW',409,true);
  if(!put.ok)throw new InvoiceIntakeError('INVOICE_GRAPH_UPLOAD_UNCERTAIN',502,true);
  const item=await put.json();return evidence(item);
};
