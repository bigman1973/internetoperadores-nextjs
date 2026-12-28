import { jsonPrivado } from '../asistente/http'
import { m16Disponible } from './core'
export async function exigirM16() {
  if (!m16Disponible()) return {ok:false as const,response:jsonPrivado({error:'Pregúntale al panel no está disponible en este entorno.'},404)}
  const [{prisma},{requireArea4Owner}] = await Promise.all([import('../prisma'),import('../area4/live-admin')])
  const auth = await requireArea4Owner(prisma)
  if (auth.ok === false) { auth.response.headers.set('Cache-Control','private, no-store'); return auth }
  return {...auth,prisma}
}
