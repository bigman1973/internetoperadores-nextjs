import { NextRequest, NextResponse } from 'next/server'
import { prisma } from './prisma'
import { requireArea4Capability } from './area4/live-admin'
import { ACTUACIONES_AREA, ACTUACIONES_API } from './draxton-actuaciones-contract'
import { ActuacionesError, assertActuacionesEnvironment, assertActuacionesWritable } from './draxton-actuaciones-store'
import { ZodError } from 'zod'
import { ActuacionValidationError } from './draxton-actuaciones-core'
export const actuacionesHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
export async function requireActuacionesRequest(req: NextRequest, action?:string, exporting=false): Promise<number> {
  assertActuacionesEnvironment()
  if(req.headers.has('x-io-acting-session')||req.headers.has('next-action'))throw new ActuacionesError('Sal de Actuar como para acceder a Actuaciones.',403)
  if(req.method==='POST'){
    assertActuacionesWritable()
    const url=new URL(req.url)
    if(url.protocol!=='https:'||req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')!=='same-origin'||req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw new ActuacionesError('Esta acción requiere HTTPS, JSON y origen propio.',403)
  }
  const auth=await requireArea4Capability(prisma,ACTUACIONES_AREA,'lectura',req.nextUrl.pathname)
  if('response' in auth)throw new ActuacionesError(auth.response.status===401?'No autorizado.':'Sin permiso para Actuaciones.',auth.response.status)
  if(auth.session.impersonation)throw new ActuacionesError('Sal de Actuar como para acceder a Actuaciones.',403)
  const caps:('escritura'|'confirmar'|'exportar')[]=[]
  if(req.method==='POST')caps.push('escritura')
  if(action==='albaran'||action==='facturar')caps.push('confirmar')
  if(exporting||action==='albaran')caps.push('exportar')
  for(const cap of caps){const check=await requireArea4Capability(prisma,ACTUACIONES_AREA,cap,req.nextUrl.pathname);if(!check.ok||check.session.impersonation||check.principal.id!==auth.principal.id)throw new ActuacionesError('Sin permiso para esta acción.',403)}
  return auth.principal.id
}
export async function boundedActuacionesJson(req:NextRequest):Promise<unknown> {
  const limit=64*1024
  if(Number(req.headers.get('content-length')||0)>limit)throw new ActuacionesError('Petición demasiado grande.',413)
  const reader=req.body?.getReader();if(!reader)throw new ActuacionesError('Falta el cuerpo JSON.')
  const chunks:Uint8Array[]=[];let size=0
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>limit){await reader.cancel();throw new ActuacionesError('Petición demasiado grande.',413)}chunks.push(part.value)}}finally{reader.releaseLock()}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw new ActuacionesError('JSON no válido.')}
}
export function actuacionesErrorResponse(error:unknown) {
  if(error instanceof ActuacionesError)return NextResponse.json({error:error.message},{status:error.status,headers:actuacionesHeaders})
  if(error instanceof ActuacionValidationError)return NextResponse.json({error:error.message},{status:400,headers:actuacionesHeaders})
  if(error instanceof ZodError)return NextResponse.json({error:'Revisa los campos y formatos de la actuación.'},{status:400,headers:actuacionesHeaders})
  // Nunca devolver errores SQL, registros de personal ni respuesta de proveedor.
  return NextResponse.json({error:'No se pudo completar la operación de Actuaciones.'},{status:500,headers:actuacionesHeaders})
}
