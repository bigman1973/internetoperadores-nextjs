import { verifyInvoiceProductionDestination, invoiceNativeRuntime, type InvoiceDestinationMetadata } from './invoice-native-runtime';
import type { NativeInvoiceDestination } from './invoice-native-context';
import { InvoiceIntakeError } from './invoice-native-helpers';
import { assertInvoiceDestinationAuthority } from './invoice-native-permissions';
import { configuredArea4OwnerId } from '../area4/policy';
const BASE='https://graph.microsoft.com/v1.0';
const fail=(code:string):never=>{throw new InvoiceIntakeError(code,503);};
const component=(s:string)=>{if(!s||s!==s.trim()||/[\/\\%?#\x00-\x1f\x7f]/.test(s)||s==='.'||s==='..')fail('INVOICE_NATIVE_DESTINATION_INVALID');return encodeURIComponent(s);};
/** A qualified path must come from the current native library. No new env/path
 * fallback, discovery, folder creation or Stage pins can enter this read. */
export async function readInvoiceNativeDestination(config: NativeInvoiceDestination, boundary:()=>Promise<void>): Promise<{ destination:NativeInvoiceDestination; metadata:InvoiceDestinationMetadata }> {
  if(invoiceNativeRuntime(false).environment!=='PRODUCTION')fail('INVOICE_NATIVE_PRODUCTION_REQUIRED');
  const { FACTURAS_BASE_PATH,getAccessToken }=await import('../finanzas/microsoft-graph');
  if(!config.folderPath.startsWith(FACTURAS_BASE_PATH+'/')||config.annulledFolderPath!==config.folderPath+'/_anuladas'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(config.serviceMonth))fail('INVOICE_PRODUCTION_DESTINATION_REQUIRED');
  const pins=()=>{const site=process.env.SHAREPOINT_SITE_ID?.trim(),primary=process.env.SHAREPOINT_DRIVE_ID?.trim(),alias=process.env.DRIVE_ID?.trim();if(site!==config.siteId||!(primary||alias)||(primary&&alias&&primary!==alias)||(primary||alias)!==config.driveId)fail('INVOICE_PRODUCTION_DESTINATION_REQUIRED');};
  pins();await boundary();const token=await getAccessToken();
  const read=async(path:string)=>{pins();await boundary();const r=await fetch(BASE+path,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},signal:AbortSignal.timeout(10000)});if(!r.ok||r.redirected)fail('INVOICE_DESTINATION_UNAVAILABLE');return r.json();};
  const site=await read(`/sites/${component(config.siteId)}?$select=id,webUrl`);
  const drive=await read(`/sites/${component(config.siteId)}/drives/${component(config.driveId)}?$select=id,webUrl,parentReference`);
  const folder=await read(`/drives/${component(config.driveId)}/root:/${config.folderPath.split('/').map(component).join('/')}?$select=id,name,webUrl,folder,parentReference`);
  const annulledFolder=await read(`/drives/${component(config.driveId)}/root:/${config.annulledFolderPath.split('/').map(component).join('/')}?$select=id,name,webUrl,folder,parentReference`);
  const metadata={site,drive,folder,annulledFolder};
  verifyInvoiceProductionDestination(config,metadata);pins();await boundary();
  return {destination:Object.freeze({...config}),metadata};
}
/** Native server GET only; credentials remain in Vercel. Never installs intake,
 * creates children or claims a physical provider/month namespace exists. */
export async function getInvoiceDestination(){
  const boundary=async()=>{if(await assertInvoiceDestinationAuthority()!==3||configuredArea4OwnerId()!==3)throw new InvoiceIntakeError('INVOICE_OWNER_REQUIRED',403);};
  await boundary();const {resolveInvoiceLibrary,CARPETAS,getAccessToken}=await import('../finanzas/microsoft-graph');
  const library=await resolveInvoiceLibrary();await boundary();
  const pendingPath=`${library.rootPath}/${CARPETAS.PENDIENTE_CONTABILIZAR}`,token=await getAccessToken();
  const r=await fetch(`${BASE}/drives/${component(library.driveId)}/root:/${pendingPath.split('/').map(component).join('/')}?$select=id,name,webUrl,folder,parentReference`,{method:'GET',redirect:'error',cache:'no-store',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(10000)});
  if(!r.ok||r.redirected)fail('INVOICE_DESTINATION_UNAVAILABLE');const pending=await r.json();
  if(!pending.folder||pending.name!==CARPETAS.PENDIENTE_CONTABILIZAR||pending.parentReference?.driveId!==library.driveId)fail('INVOICE_NATIVE_DESTINATION_INVALID');
  await boundary();return {ok:true,native:true,stagingOnly:false,site:{name:library.siteName},library:{name:library.driveName},rootPath:library.rootPath,rootFolderId:library.rootFolderId,pendingPath,pendingFolderId:pending.id,folderPath:`${pendingPath}/{proveedor}/{año_servicio}/{mes_servicio}`,folderExists:false,namespaceVerified:false,fileNamePattern:'{fecha_emisión_YYYY-MM-DD}_{número_sanitizado}_{SHA256_PDF_64}.pdf'};
}
