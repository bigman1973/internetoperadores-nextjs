/** Inert on import. Metadata only; no document upload, download, folder creation or move. */
import { InvoiceIntakeError } from './invoice-helpers';
import { assertInvoiceDestinationAuthority, assertInvoiceRuntime } from './invoice-permissions';

const BASE='https://graph.microsoft.com/v1.0';
export const INVOICE_STAGING_FOLDER='STAGING_FINANZAS_NO_CONTABILIZAR/Facturas';
export interface InvoiceDestination {
  ok:true;
  site:{name:string;webUrl:string};
  library:{name:string;webUrl:string};
  folderPath:string;
  folderExists:boolean;
  fileNamePattern:string;
  stagingOnly:true;
}
const component=(value:string)=>{
  if(!value||/[\/\\\x00-\x1f]/.test(value))throw new InvoiceIntakeError('INVOICE_B1_PINS_REQUIRED',503);
  return encodeURIComponent(value);
};
function pins(){
  const siteId=process.env.SHAREPOINT_SITE_ID?.trim();
  const primary=process.env.SHAREPOINT_DRIVE_ID?.trim(),alias=process.env.DRIVE_ID?.trim();
  if(!siteId||!(primary||alias)||(primary&&alias&&primary!==alias))throw new InvoiceIntakeError('INVOICE_B1_PINS_REQUIRED',503);
  return {siteId,driveId:(primary||alias)!};
}
function safeWebUrl(value:unknown,host?:string):URL {
  if(typeof value!=='string')throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  const u=new URL(value);
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||!u.hostname.endsWith('.sharepoint.com')||(host&&u.hostname!==host))throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  return u;
}
function name(value:unknown):string {
  if(typeof value!=='string'||!value.trim()||value.length>256)throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  return value;
}
export async function getInvoiceDestination():Promise<InvoiceDestination> {
  assertInvoiceRuntime();
  if(process.env.NODE_ENV!=='production')throw new InvoiceIntakeError('INVOICE_PROVIDER_RUNTIME_REQUIRED',503);
  const expected=pins();
  const boundary=async()=>{
    assertInvoiceRuntime();
    await assertInvoiceDestinationAuthority();
    const {assertFinanceRuntimeReady}=await import('../finanzas/finance-runtime-safety');
    await assertFinanceRuntimeReady();
    const current=pins();
    if(current.siteId!==expected.siteId||current.driveId!==expected.driveId)throw new InvoiceIntakeError('INVOICE_DESTINATION_CHANGED',409);
  };
  await boundary();
  const {getAccessToken}=await import('../finanzas/microsoft-graph');
  const token=await getAccessToken();
  const get=async(path:string)=>{
    await boundary();
    return fetch(`${BASE}${path}`,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(10000)});
  };
  const sr=await get(`/sites/${component(expected.siteId)}?$select=id,displayName,name,webUrl`);
  if(!sr.ok||sr.redirected)throw new InvoiceIntakeError('INVOICE_DESTINATION_UNAVAILABLE',502);
  const site=await sr.json();
  if(site.id!==expected.siteId)throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  const siteUrl=safeWebUrl(site.webUrl);
  const dr=await get(`/sites/${component(expected.siteId)}/drives/${component(expected.driveId)}?$select=id,name,webUrl`);
  if(!dr.ok||dr.redirected)throw new InvoiceIntakeError('INVOICE_DESTINATION_UNAVAILABLE',502);
  const drive=await dr.json();
  const driveUrl=safeWebUrl(drive.webUrl,siteUrl.hostname);
  if(drive.id!==expected.driveId||(drive.parentReference?.siteId&&drive.parentReference.siteId!==expected.siteId)||!decodeURIComponent(driveUrl.pathname).startsWith(`${decodeURIComponent(siteUrl.pathname).replace(/\/$/,'')}/`))throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  const fr=await get(`/drives/${component(expected.driveId)}/root:/${INVOICE_STAGING_FOLDER.split('/').map(component).join('/')}?$select=id,name,folder,parentReference,webUrl`);
  if(fr.redirected||(fr.status!==404&&!fr.ok))throw new InvoiceIntakeError('INVOICE_DESTINATION_UNAVAILABLE',502);
  if(fr.ok){
    const folder=await fr.json();
    if(typeof folder.id!=='string'||!folder.id||!folder.folder||folder.name!=='Facturas'||folder.parentReference?.driveId!==expected.driveId)throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
    const folderUrl=safeWebUrl(folder.webUrl,siteUrl.hostname);
    if(decodeURIComponent(folderUrl.pathname)!==`${decodeURIComponent(driveUrl.pathname).replace(/\/$/,'')}/${INVOICE_STAGING_FOLDER}`)throw new InvoiceIntakeError('INVOICE_DESTINATION_INVALID',502);
  }
  await boundary();
  return {ok:true,site:{name:name(site.displayName||site.name),webUrl:siteUrl.href},library:{name:name(drive.name),webUrl:driveUrl.href},folderPath:`${INVOICE_STAGING_FOLDER}/{proveedor}/{año_servicio}/{mes_servicio}`,folderExists:fr.ok,fileNamePattern:'{fecha_emisión_YYYY-MM-DD}_{número_sanitizado}_{SHA256_PDF_64}.pdf',stagingOnly:true};
}
