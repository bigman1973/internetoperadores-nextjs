import { z } from 'zod'
import { exigirM16 } from '@/lib/m16/auth'
import { esMismoOrigen,jsonPrivado,leerJsonLimitado } from '@/lib/asistente/http'
import { consultaConProveedor } from '@/lib/m16/provider'
import { registrarPreguntaM16,registrarRespuestaM16 } from '@/lib/m16/audit'
import { leerRespuestaM16 } from '@/lib/m16/data'
import { sinDato } from '@/lib/m16/core'
import { diagnosticoAuditoriaM16 } from '@/lib/m16/diagnostics'
import { m16QuestionPostAllowed } from '@/lib/m16/boundary'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=60
const entrada=z.object({pregunta:z.string().trim().min(1).max(1000)}).strict()
export async function POST(req:Request) {
  const acceso=await exigirM16(); if(acceso.ok===false) return acceso.response
  if(!esMismoOrigen(req) || !m16QuestionPostAllowed({method:req.method,nextUrl:new URL(req.url),headers:req.headers},process.env) || req.headers.has('next-action') || req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json' || new URL(req.url).search) return jsonPrivado({error:'Usa el cuadro de esta misma página.'},403)
  const body=await leerJsonLimitado(req,4096),parsed=entrada.safeParse(body.ok?body.datos:null)
  if(!parsed.success) return jsonPrivado({error:'Escribe una pregunta de hasta 1.000 caracteres.'},400)
  const actorId=acceso.principal.id
  let id:string
  try { id=await registrarPreguntaM16(acceso.prisma,actorId,parsed.data.pregunta) }
  catch(error) {
    const limited=error instanceof Error && error.message==='M16_RATE_LIMIT'
    if(!limited) console.error('M16_AUDITORIA_FALLO',diagnosticoAuditoriaM16(error,'PREGUNTA'))
    return jsonPrivado({error:limited?'Has hecho muchas preguntas. Espera un minuto.':'No puedo registrar la pregunta para auditoría. No se ha consultado el panel.'},limited?429:503)
  }
  try {
    const selection=await consultaConProveedor(parsed.data.pregunta)
    const result=await acceso.prisma.$transaction(async tx=>{
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      // Revalidación de la identidad viva dentro de la foto de datos; el rol
      // del JWT y la sesión anterior nunca bastan si se ha revocado entretanto.
      const {isArea4Owner}=await import('@/lib/area4/policy')
      const principal=await tx.usuarioAdmin.findUnique({where:{id:actorId},select:{id:true,activo:true,rol:true}})
      if(!principal || !isArea4Owner(principal)) throw Error('M16_ACCESS_REVOKED')
      return leerRespuestaM16(tx,selection.consulta)
    },{isolationLevel:'RepeatableRead',timeout:20000,maxWait:5000})
    result.modo=selection.modo
    await registrarRespuestaM16(acceso.prisma,actorId,id,result)
    return jsonPrivado({...result,auditoriaId:id})
  } catch(error) {
    const revoked=error instanceof Error && error.message==='M16_ACCESS_REVOKED'
    const result=sinDato(revoked?'Tu acceso ha cambiado. No se muestran datos.':'No he podido comprobar las fuentes completas. No doy cifras parciales.')
    try { await registrarRespuestaM16(acceso.prisma,actorId,id,result,'ERROR') }
    catch(auditError) { console.error('M16_AUDITORIA_FALLO',diagnosticoAuditoriaM16(auditError,'RESPUESTA')) }
    return jsonPrivado({error:result.respuesta,auditoriaId:id},revoked?403:503)
  }
}
