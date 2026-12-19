import { NextRequest, NextResponse } from 'next/server';
import { InvoiceIntakeError } from '@/lib/rentabilidad/invoice-native-helpers';
import { assertInvoiceRequest, requireInvoiceAccess, invoiceFailure, invoiceHeaders, getInvoicePermissions, setInvoicePermission } from '@/lib/rentabilidad/invoice-native-permissions';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){try{
 assertInvoiceRequest(req);if(req.nextUrl.searchParams.size)throw new InvoiceIntakeError('INVOICE_QUERY_INVALID');
 const a=await requireInvoiceAccess();if('error' in a)return a.error;
 return NextResponse.json(await getInvoicePermissions(a.actorId),{headers:invoiceHeaders});
}catch(e){return invoiceFailure(e);}}
export async function POST(req:NextRequest){try{
 assertInvoiceRequest(req,true);const a=await requireInvoiceAccess({write:true});if('error' in a)return a.error;
 if(!a.canManagePermissions)throw new InvoiceIntakeError('INVOICE_OWNER_REQUIRED',403);
 if(req.nextUrl.searchParams.size||req.headers.get('content-type')?.split(';')[0]!=='application/json')throw new InvoiceIntakeError('INVOICE_JSON_REQUIRED',415);
 const reader=req.body?.getReader();if(!reader)throw new InvoiceIntakeError('INVOICE_BODY_REQUIRED');const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>8192){await reader.cancel();throw new InvoiceIntakeError('INVOICE_REQUEST_TOO_LARGE',413);}chunks.push(p.value);}}finally{reader.releaseLock();}
 let input:unknown;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new InvoiceIntakeError('INVOICE_GRANT_INVALID');}
 return NextResponse.json(await setInvoicePermission(input,a.actorId,req),{headers:invoiceHeaders});
}catch(e){return invoiceFailure(e);}}
