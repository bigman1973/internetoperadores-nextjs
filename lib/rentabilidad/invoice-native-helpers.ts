import { createHash } from 'node:crypto';
import { z } from 'zod';
import { invoiceNativeDestinationContext } from './invoice-native-context';
import { INVOICE_MAX_PDF_BYTES, INVOICE_PROVIDER_KEYS, type InvoiceUploadFields, type InvoiceMatrixCell, type InvoiceProviderKey } from './invoice-native-types';

export class InvoiceIntakeError extends Error {
  constructor(public code: string, public status = 400, public recoverable = false, public receiptId?: string, public graphEvidence?: GraphEvidence) { super(code); }
}
export interface GraphEvidence { driveId: string; itemId: string; authenticatedWebUrl: string }
export interface ValidatedInvoice extends InvoiceUploadFields { expectedVersion: number; bytes: Buffer; fileHash: string }
const decimal = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/);
export function exactInvoiceCents(value: string): bigint {
  if (!decimal.safeParse(value).success) throw new InvoiceIntakeError('INVOICE_AMOUNT_INVALID');
  const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
}
export function invoiceDecimal(value: string): string { const c = exactInvoiceCents(value); return `${c / BigInt(100)}.${(c % BigInt(100)).toString().padStart(2, '0')}`; }
const date = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/).refine(s => { const d = new Date(s+'T00:00:00Z'); return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === s; });
const invoiceBaseSchema = z.object({
  providerKey: z.enum(INVOICE_PROVIDER_KEYS), serviceMonth: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  invoiceNumber: z.string().transform(s=>s.normalize('NFKC').trim().toUpperCase()).pipe(z.string().min(1).max(120)).refine(s => !/[\x00-\x1f]/.test(s)), invoiceDate: date,
  netAmount: decimal, reason: z.string().trim().min(3).max(1000), requestId: z.string().uuid(),
  expectedVersion: z.number().int().min(0).max(2147483646).default(0), replacementInvoiceId: z.string().uuid().optional(),
  extraction: z.object({ humanVerified: z.literal(true), currency: z.literal('EUR'), total: decimal,
    lines: z.array(z.object({ description: z.string().trim().min(1).max(1000), netAmount: decimal, reference: z.string().trim().max(240).optional(), domain: z.string().trim().max(240).optional() }).strict()).min(1).max(200) }).strict().optional(),
  sourceCurrency: z.enum(['EUR','USD']).default('EUR'), sourceNetAmount: decimal.optional(),
  exchangeRate: z.string().regex(/^(?:0|[1-9]\d{0,3})(?:\.\d{1,8})?$/).optional(), conversionReason: z.string().trim().min(3).max(1000).optional(),
}).strict();
export const invoiceFieldsSchema = invoiceBaseSchema.superRefine((v,c) => {
  if (v.extraction && (exactInvoiceCents(v.extraction.total) !== exactInvoiceCents(v.netAmount)
    || v.extraction.lines.reduce((s,l)=>s+exactInvoiceCents(l.netAmount),BigInt(0)) !== exactInvoiceCents(v.netAmount))) c.addIssue({code:'custom',message:'INVOICE_LINES_CONSERVATION'});
  if (v.sourceCurrency === 'USD') {
    if (!v.sourceNetAmount || !v.exchangeRate || !v.conversionReason) { c.addIssue({code:'custom',message:'INVOICE_USD_HUMAN_CONVERSION_REQUIRED'}); return; }
    const [a,b=''] = v.exchangeRate.split('.'); const scale = BigInt(10)**BigInt(b.length); const rate = BigInt(a)*scale+BigInt(b || '0');
    if (rate<=BigInt(0) || (exactInvoiceCents(v.sourceNetAmount)*rate+scale/BigInt(2))/scale !== exactInvoiceCents(v.netAmount)) c.addIssue({code:'custom',message:'INVOICE_USD_CONVERSION_MISMATCH'});
  } else if (v.sourceNetAmount || v.exchangeRate || v.conversionReason) c.addIssue({code:'custom',message:'INVOICE_CONVERSION_UNEXPECTED'});
  if(v.providerKey==='DACAST' && v.invoiceNumber==='231001') c.addIssue({code:'custom',message:'DACAST_231001_NON_IMPUTABLE'});
});
export async function parseInvoiceForm(form: FormData): Promise<ValidatedInvoice> {
  const obj: Record<string,unknown> = {};
  for (const key of Array.from(form.keys())) { if(form.getAll(key).length!==1) throw new InvoiceIntakeError('INVOICE_DUPLICATED_FIELD'); if(key!=='file') obj[key]=form.get(key); }
  if(obj.expectedVersion!==undefined) { if(typeof obj.expectedVersion!=='string'||!/^\d+$/.test(obj.expectedVersion)) throw new InvoiceIntakeError('INVOICE_VERSION_INVALID'); obj.expectedVersion=Number(obj.expectedVersion); }
  if(obj.linesJson!==undefined) { if(obj.extraction!==undefined) throw new InvoiceIntakeError('INVOICE_EXTRACTION_DUPLICATE'); obj.extraction=obj.linesJson; delete obj.linesJson; }
  if(obj.extraction!==undefined) { if(typeof obj.extraction!=='string'||obj.extraction.length>65536) throw new InvoiceIntakeError('INVOICE_EXTRACTION_INVALID'); try {obj.extraction=JSON.parse(obj.extraction);}catch{throw new InvoiceIntakeError('INVOICE_EXTRACTION_INVALID');} }
  const parsed=invoiceFieldsSchema.safeParse(obj); if(!parsed.success) throw new InvoiceIntakeError('INVOICE_FIELDS_INVALID');
  const file=form.get('file'); if(!file||typeof file==='string'||file.type!=='application/pdf'||!file.name.toLowerCase().endsWith('.pdf')) throw new InvoiceIntakeError('INVOICE_PDF_REQUIRED',415);
  if(file.size<8||file.size>INVOICE_MAX_PDF_BYTES) throw new InvoiceIntakeError('INVOICE_PDF_SIZE',413);
  const bytes=Buffer.from(await file.arrayBuffer()); if(bytes.length!==file.size||bytes.subarray(0,5).toString('ascii')!=='%PDF-') throw new InvoiceIntakeError('INVOICE_PDF_MAGIC',415);
  const fields=parsed.data as InvoiceUploadFields & {expectedVersion:number};
  return {...fields,netAmount:invoiceDecimal(fields.netAmount),bytes,fileHash:createHash('sha256').update(bytes).digest('hex')};
}
export function invoicePayloadHash(actorId:number,input:ValidatedInvoice):string { const {bytes,...fields}=input; return createHash('sha256').update(JSON.stringify({actorId,...fields})).digest('hex'); }
export function invoiceStoragePath(input:InvoiceUploadFields,hash:string):string {
  if(!/^[a-f0-9]{64}$/.test(hash)||!INVOICE_PROVIDER_KEYS.includes(input.providerKey)||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.serviceMonth)) throw new InvoiceIntakeError('INVOICE_PATH_INVALID');
  const number=input.invoiceNumber.normalize('NFKD').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)||'factura';
  const d=invoiceNativeDestinationContext();
  if(d.providerKey!==input.providerKey||d.serviceMonth!==input.serviceMonth)throw new InvoiceIntakeError('INVOICE_NATIVE_DESTINATION_CONTEXT_REQUIRED',409);
  return `${d.folderPath}/${input.invoiceDate}_${number}_${hash}.pdf`;
}
export interface MatrixSource { providerKey:InvoiceProviderKey; serviceMonth:string; version:number; required:boolean; invoiceId:string|null; invoiceNumber:string|null; authenticatedWebUrl:string|null; estimatedNetAmount:string|null; estimateSource:'LAST_KNOWN'|'CONTRACT_RULE'|null; valid:boolean; publicationCompleted:boolean; received:boolean }
export function buildInvoiceMatrixCell(s:MatrixSource):InvoiceMatrixCell {
  const status=!s.required&&!s.received?'NO_APLICA':!s.received?'ESTIMADO':!s.valid?'ESTIMADO':!s.publicationCompleted?'PENDIENTE_PUBLICACION':'REAL';
  return {providerKey:s.providerKey,serviceMonth:s.serviceMonth,version:s.version,required:s.required,status,estimatedNetAmount:s.estimatedNetAmount,estimateSource:s.estimateSource,
    notice:status==='ESTIMADO'?`Falta factura ${s.providerKey} · ${s.serviceMonth}`:null,action:status==='ESTIMADO'?'Adjuntar factura':null,
    invoiceId:s.invoiceId,invoiceNumber:s.invoiceNumber,authenticatedWebUrl:s.authenticatedWebUrl};
}
/** Metadata-only upload cannot become REAL, even after a job completes. */
export function invoiceHumanCoverageValid(extraction:unknown,amount:string):boolean { const r=invoiceBaseSchema.shape.extraction.safeParse(extraction); return !!r.success&&!!r.data&&exactInvoiceCents(r.data.total)===exactInvoiceCents(amount)&&r.data.lines.reduce((s,l)=>s+exactInvoiceCents(l.netAmount),BigInt(0))===exactInvoiceCents(amount); }
