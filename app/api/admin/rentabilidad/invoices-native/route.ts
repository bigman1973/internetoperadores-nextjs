import { NextRequest, NextResponse } from 'next/server';
import { INVOICE_MAX_PDF_BYTES } from '@/lib/rentabilidad/invoice-native-types';
import { InvoiceIntakeError, parseInvoiceForm } from '@/lib/rentabilidad/invoice-native-helpers';
import { assertInvoiceRequest, requireInvoiceAccess, invoiceFailure, invoiceHeaders, withInvoiceEndpoint } from '@/lib/rentabilidad/invoice-native-permissions';
import { createInvoice, getInvoiceMatrix } from '@/lib/rentabilidad/invoice-native-store';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){try{
 assertInvoiceRequest(req);const a=await requireInvoiceAccess();if('error' in a)return a.error;
 const p=req.nextUrl.searchParams;if(Array.from(p.keys()).some(k=>k!=='year'||p.getAll(k).length!==1))throw new InvoiceIntakeError('INVOICE_QUERY_INVALID');
 const year=p.get('year')??'2026';if(!/^20\d{2}$/.test(year))throw new InvoiceIntakeError('INVOICE_YEAR_INVALID');
 return NextResponse.json(await getInvoiceMatrix(Number(year),a.actorId),{headers:invoiceHeaders});
}catch(e){return invoiceFailure(e);}}
export async function POST(req:NextRequest){try{
 assertInvoiceRequest(req,true);const a=await requireInvoiceAccess({write:true});if('error' in a)return a.error;
 if(req.nextUrl.searchParams.size)throw new InvoiceIntakeError('INVOICE_QUERY_INVALID');
 if(!req.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;'))throw new InvoiceIntakeError('INVOICE_MULTIPART_REQUIRED',415);
 const cap=INVOICE_MAX_PDF_BYTES+65536,declared=req.headers.get('content-length');if(declared&&(!/^\d+$/.test(declared)||Number(declared)>cap))throw new InvoiceIntakeError('INVOICE_REQUEST_TOO_LARGE',413);
 const reader=req.body?.getReader();if(!reader)throw new InvoiceIntakeError('INVOICE_BODY_REQUIRED');
 const chunks:Uint8Array[]=[];let size=0;try{for(;;){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>cap){await reader.cancel();throw new InvoiceIntakeError('INVOICE_REQUEST_TOO_LARGE',413);}chunks.push(p.value);}}finally{reader.releaseLock();}
 const form=await new Request(req.url,{method:'POST',headers:{'content-type':req.headers.get('content-type')!},body:Uint8Array.from(Buffer.concat(chunks)).buffer as ArrayBuffer}).formData();
 let metadataBytes=0;for(const [key,value] of form.entries()){metadataBytes+=Buffer.byteLength(key)+ (typeof value==='string'?Buffer.byteLength(value):0);}if(metadataBytes>65536)throw new InvoiceIntakeError('INVOICE_METADATA_TOO_LARGE',413);
 const input=await parseInvoiceForm(form);
 const result=await withInvoiceEndpoint(req,a,()=>createInvoice(a.actorId,input));
 return NextResponse.json(result,{status:result.idempotent?200:201,headers:invoiceHeaders});
}catch(e){return invoiceFailure(e);}}
