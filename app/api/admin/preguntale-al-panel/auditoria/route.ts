import { exigirM16 } from '@/lib/m16/auth'
import { leerAuditoriaM16 } from '@/lib/m16/audit'
import { jsonPrivado } from '@/lib/asistente/http'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(req:Request) {
  const acceso=await exigirM16();if(acceso.ok===false)return acceso.response
  if(new URL(req.url).search)return jsonPrivado({error:'El registro sólo muestra tus últimas preguntas.'},400)
  try{return jsonPrivado(await leerAuditoriaM16(acceso.prisma,acceso.principal.id))}
  catch{return jsonPrivado({error:'El registro no está disponible. No se muestra información parcial.'},503)}
}
