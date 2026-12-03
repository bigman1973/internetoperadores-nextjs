import { NextRequest, NextResponse } from 'next/server'
import { readActuacionDelivery, ActuacionesError } from '@/lib/draxton-actuaciones-store'
import { buildDeliveryPdf, buildDeliveryXlsx } from '@/lib/draxton-actuaciones-export'
import { requireActuacionesRequest, actuacionesErrorResponse, actuacionesHeaders } from '@/lib/draxton-actuaciones-auth'
export const dynamic='force-dynamic'
export const runtime='nodejs'
export async function GET(req:NextRequest,context:{params:Promise<{id:string}>}){
  try{
    const actorId=await requireActuacionesRequest(req,undefined,true)
    const format=req.nextUrl.searchParams.get('formato')
    if(format!=='pdf'&&format!=='xlsx')throw new ActuacionesError('Selecciona PDF o Excel.')
    const {id}=await context.params
    const delivery=await readActuacionDelivery(actorId,id)
    const bytes=format==='pdf'?await buildDeliveryPdf(delivery):buildDeliveryXlsx(delivery)
    return new NextResponse(Buffer.from(bytes),{headers:{...actuacionesHeaders,'Content-Type':format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${delivery.numero}.${format}"`}})
  }catch(error){return actuacionesErrorResponse(error)}
}
