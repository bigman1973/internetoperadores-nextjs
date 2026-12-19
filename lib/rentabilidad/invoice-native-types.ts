/** Preparación privada nativa: contrato UI público; sin dependencias servidor ni datos personales. */
export const INVOICE_SCHEMA = 'rentabilidad-invoice-intake-v1' as const;
export const INVOICE_PROVIDER_KEYS = ['GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN'] as const;
export type InvoiceProviderKey = typeof INVOICE_PROVIDER_KEYS[number];
export const INVOICE_MAX_PDF_BYTES = 4 * 1024 * 1024;
export type InvoiceStatus = 'NO_APLICA'|'ESTIMADO'|'PENDIENTE_PUBLICACION'|'REAL';
export interface InvoiceHumanLine { description:string; netAmount:string; reference?:string; domain?:string }
export interface InvoiceHumanExtraction { humanVerified:true; currency:'EUR'; total:string; lines:InvoiceHumanLine[] }
/** multipart/form-data; single occurrence per field. file: PDF <=4MiB, %PDF- magic.
 * netAmount is exact EUR decimal string. USD needs explicit sourceNetAmount,
 * exchangeRate and conversionReason, no automatic FX. serviceMonth is independent of date.
 * linesJson OR extraction: JSON InvoiceHumanExtraction, optional human verification.
 * No OCR claim. No automatic spreading of annual invoices over twelve months.
 */
export interface InvoiceUploadFields {
  providerKey:InvoiceProviderKey; serviceMonth:string; invoiceNumber:string; invoiceDate:string;
  netAmount:string; reason:string; requestId:string; expectedVersion?:number;
  replacementInvoiceId?:string; extraction?:InvoiceHumanExtraction; linesJson?:string;
  sourceCurrency?:'EUR'|'USD'; sourceNetAmount?:string; exchangeRate?:string; conversionReason?:string;
}
export interface InvoiceMatrixRow {
  providerKey:InvoiceProviderKey; providerLabel:string; serviceMonth:string; status:InvoiceStatus;
  origin?:'IO'|'VOLA'; reinvoiceStatus?:'BILLVOLA_PENDING_REINVOICE'|null;
  version:number; estimatedAmountCents:string|null; estimateBasis:string|null; missing:boolean; notice:string;
  invoices:Array<{id:string;number:string;date:string;imputable:boolean;version?:number;authenticatedWebUrl?:string;receiptId?:string;receiptState?:'ACTIVA'|'ANULACION_PENDIENTE'|'ANULADA';annulmentReason?:string;annulmentActorId?:number;annulmentAt?:string}>;
}
export interface InvoiceMatrixResponse {ok:true;schema:typeof INVOICE_SCHEMA;year:number;canUpload:boolean;canManagePermissions:boolean;rows:InvoiceMatrixRow[]}
export interface InvoiceUploadResponse {
  ok:true;schema:typeof INVOICE_SCHEMA;requestId:string;receiptId:string;invoiceId:string;
  providerKey:InvoiceProviderKey;serviceMonth:string;version:number;status:'PENDIENTE_PUBLICACION';
  idempotent:boolean;authenticatedWebUrl:string;
}
export interface InvoiceErrorResponse {ok:false;code:string;error:string;requestId?:string;recoverable?:boolean;receiptId?:string}
export interface InvoicePermissionGrant {userId:number;allowed:boolean;reason:string;expectedVersion:number}
export interface InvoicePermissionsResponse {ok:true;canUpload:boolean;canManagePermissions:boolean;grants:Array<{userId:number;allowed:boolean;version:number;actorId:number;createdAt:string}>}
export type InvoicePostResponse = InvoiceUploadResponse|InvoiceErrorResponse;
export type InvoiceGetResponse = InvoiceMatrixResponse|InvoiceErrorResponse;
/** Internal pure matrix shape, kept exported for offline fixtures. */
export interface InvoiceMatrixCell {providerKey:InvoiceProviderKey;serviceMonth:string;status:InvoiceStatus;version:number;required:boolean;estimatedNetAmount:string|null;estimateSource:'LAST_KNOWN'|'CONTRACT_RULE'|null;notice:string|null;action:'Adjuntar factura'|null;invoiceId:string|null;invoiceNumber:string|null;authenticatedWebUrl:string|null}
