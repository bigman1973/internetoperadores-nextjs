import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { InvoiceIntakeError } from '@/lib/rentabilidad/invoice-native-helpers';
import { assertInvoiceRequest, requireInvoiceAccess, invoiceFailure, invoiceHeaders, withInvoiceEndpoint } from '@/lib/rentabilidad/invoice-native-permissions';
import { createAnnulment } from '@/lib/rentabilidad/invoice-native-annulment-store';
import { moveInvoiceToAnnulledNative } from '@/lib/rentabilidad/invoice-native-annulment-graph';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const bodySchema=z.object({requestId:z.string().uuid(),reason:z.string().trim().min(3).max(1000)}).strict();
export async function POST(req:NextRequest,context:{params:Promise<{receiptId:string}>}) {try {
  assertInvoiceRequest(req,true);
  const access=await requireInvoiceAccess({write:true});if('error' in access)return access.error;
  if(req.nextUrl.searchParams.size)throw new InvoiceIntakeError('INVOICE_QUERY_INVALID');
  const {receiptId}=await context.params;
  if(!z.string().uuid().safeParse(receiptId).success)throw new InvoiceIntakeError('INVOICE_RECEIPT_INVALID');
  if(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')throw new InvoiceIntakeError('INVOICE_JSON_REQUIRED',415);
  const declared=req.headers.get('content-length');if(declared&&(!/^\d+$/.test(declared)||Number(declared)>8192))throw new InvoiceIntakeError('INVOICE_REQUEST_TOO_LARGE',413);
  const reader=req.body?.getReader();if(!reader)throw new InvoiceIntakeError('INVOICE_BODY_REQUIRED');
  const chunks:Uint8Array[]=[];let length=0;
  try {for(;;){const next=await reader.read();if(next.done)break;length+=next.value.length;if(length>8192){await reader.cancel();throw new InvoiceIntakeError('INVOICE_REQUEST_TOO_LARGE',413);}chunks.push(next.value);}}finally{reader.releaseLock();}
  let raw:unknown;try{raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new InvoiceIntakeError('INVOICE_ANNULMENT_INVALID');}
  const parsed=bodySchema.safeParse(raw);if(!parsed.success)throw new InvoiceIntakeError('INVOICE_ANNULMENT_INVALID');
  if(typeof parsed.data.requestId!=='string'||typeof parsed.data.reason!=='string')throw new InvoiceIntakeError('INVOICE_ANNULMENT_INVALID');
  const result=await withInvoiceEndpoint(req,access,()=>createAnnulment(access.actorId,{receiptId,requestId:parsed.data.requestId,reason:parsed.data.reason},moveInvoiceToAnnulledNative));
  return NextResponse.json({ok:true,status:'ANULADA',receiptId,requestId:parsed.data.requestId,restoredInvoiceId:result.restoredInvoiceId,authenticatedWebUrl:result.authenticatedWebUrl,pendingPublication:result.pendingpublication},{headers:invoiceHeaders});
}catch(error){return invoiceFailure(error);}}
