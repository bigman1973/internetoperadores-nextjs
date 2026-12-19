import { NextRequest, NextResponse } from 'next/server';
import { InvoiceIntakeError } from '@/lib/rentabilidad/invoice-native-helpers';
import { assertInvoiceRequest, requireInvoiceAccess, invoiceFailure, invoiceHeaders, withInvoiceDestinationEndpoint } from '@/lib/rentabilidad/invoice-native-permissions';
import { getInvoiceDestination } from '@/lib/rentabilidad/invoice-native-destination';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(req:NextRequest){try{
  assertInvoiceRequest(req);
  const access=await requireInvoiceAccess();
  if('error' in access)return access.error;
  if(req.nextUrl.searchParams.size)throw new InvoiceIntakeError('INVOICE_QUERY_INVALID');
  const destination=await withInvoiceDestinationEndpoint(req,access,getInvoiceDestination);
  return NextResponse.json(destination,{headers:invoiceHeaders});
}catch(error){return invoiceFailure(error);}}
