import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { redactarPIILocal } from '../asistente/pii'
import { m16Disponible, redactarSecretosM16, type RespuestaPanel } from './core'
import { verificarIdentidadM16 } from './data'
export function preguntaAuditable(s:string):string {
  return redactarSecretosM16(redactarPIILocal(s)).slice(0,1000)
}
export async function registrarPreguntaM16(db:PrismaClient,actorId:number,pregunta:string):Promise<string> {
  if (!m16Disponible()) throw Error('M16_ENVIRONMENT_REQUIRED')
  const consultaId = randomUUID()
  await db.$transaction(async tx=>{
    await verificarIdentidadM16(tx)
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(1616,$1::integer)::text AS lock_result',actorId)
    const rows = await tx.$queryRawUnsafe<Array<{minute:number;day:number}>>("SELECT count(*) FILTER (WHERE fecha >= now()-interval '1 minute')::integer AS minute,count(*)::integer AS day FROM m16_preguntas_auditoria WHERE actor_id=$1 AND estado='PREGUNTA' AND fecha >= now()-interval '1 day' LIMIT 1",actorId)
    if (rows[0]?.minute>=10 || rows[0]?.day>=200) throw Error('M16_RATE_LIMIT')
    const inserted = await tx.$executeRawUnsafe("INSERT INTO m16_preguntas_auditoria(id,consulta_id,actor_id,pregunta,estado,modo,fuentes) VALUES ($1::uuid,$1::uuid,$2,$3,'PREGUNTA','consultas','[]'::jsonb)",consultaId,actorId,preguntaAuditable(pregunta))
    if (inserted !== 1) throw Error('M16_AUDIT_RECEIPT_REQUIRED')
  },{timeout:5000,maxWait:5000})
  return consultaId
}
export async function registrarRespuestaM16(db:PrismaClient,actorId:number,consultaId:string,result:RespuestaPanel,estado='RESPUESTA'):Promise<void> {
  if (!m16Disponible()) throw Error('M16_ENVIRONMENT_REQUIRED')
  await db.$transaction(async tx=>{
    await verificarIdentidadM16(tx)
    const inserted = await tx.$executeRawUnsafe("INSERT INTO m16_preguntas_auditoria(id,consulta_id,actor_id,pregunta,respuesta,estado,modo,fuentes) SELECT $1::uuid,$2::uuid,$3,'',$4,$5,$6,$7::jsonb WHERE EXISTS (SELECT 1 FROM m16_preguntas_auditoria WHERE id=$2::uuid AND actor_id=$3 AND estado='PREGUNTA' LIMIT 1)",randomUUID(),consultaId,actorId,redactarPIILocal(result.respuesta).slice(0,16000),estado,result.modo,JSON.stringify(result.fuentes))
    if (inserted !== 1) throw Error('M16_AUDIT_RECEIPT_REQUIRED')
  },{timeout:5000,maxWait:5000})
}
export async function leerAuditoriaM16(db:PrismaClient,actorId:number) {
  return db.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    await verificarIdentidadM16(tx,true)
    const rows = await tx.$queryRawUnsafe<Array<{id:string;fecha:Date;pregunta:string;respuesta:string;estado:string}>>("SELECT p.id,p.fecha,p.pregunta,coalesce(r.respuesta,'Consulta sin respuesta registrada') AS respuesta,coalesce(r.estado,'PREGUNTA') AS estado FROM m16_preguntas_auditoria p LEFT JOIN m16_preguntas_auditoria r ON r.consulta_id=p.consulta_id AND r.estado IN ('RESPUESTA','ERROR') WHERE p.estado='PREGUNTA' AND p.actor_id=$1 ORDER BY p.fecha DESC,p.id DESC LIMIT 50",actorId)
    return {preguntas:rows.map(r=>({...r,fecha:r.fecha.toISOString()}))}
  },{timeout:5000,maxWait:5000})
}
