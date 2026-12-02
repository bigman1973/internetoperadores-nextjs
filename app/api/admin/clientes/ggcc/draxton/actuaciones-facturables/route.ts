import { NextRequest, NextResponse } from 'next/server'
import { readActuaciones, mutateActuaciones, ActuacionesError } from '@/lib/draxton-actuaciones-store'
import { requireActuacionesRequest, boundedActuacionesJson, actuacionesErrorResponse, actuacionesHeaders } from '@/lib/draxton-actuaciones-auth'
export const dynamic='force-dynamic'
export const runtime='nodejs'
export async function GET(req:NextRequest){
  try{
    const actorId=await requireActuacionesRequest(req)
    const q=req.nextUrl.searchParams
    const data=await readActuaciones(actorId,{anio:q.get('anio')||undefined,estado:q.get('estado')||undefined,tecnico:q.get('tecnico')||undefined})
    return NextResponse.json(data,{headers:actuacionesHeaders})
  }catch(error){return actuacionesErrorResponse(error)}
}
export async function POST(req:NextRequest){
  try{
    // Guardas antes de leer un cuerpo acotado; las capacidades C/X se repiten por comando.
    const actor=await requireActuacionesRequest(req)
    const raw=await boundedActuacionesJson(req)
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new ActuacionesError('Comando no válido.')
    const body=raw as Record<string,unknown>
    if(typeof body.action!=='string'||'accion' in body||req.nextUrl.searchParams.has('action')||req.nextUrl.searchParams.has('accion'))throw new ActuacionesError('Comando ambiguo o no válido.')
    const actor2=await requireActuacionesRequest(req,body.action)
    if(actor!==actor2)throw new ActuacionesError('La sesión ha cambiado.',403)
    return NextResponse.json(await mutateActuaciones(actor,raw),{headers:actuacionesHeaders})
  }catch(error){return actuacionesErrorResponse(error)}
}
