import { analizarMensaje } from '../asistente/guard'

export type Intencion = 'DEUDA' | 'MARGEN' | 'VENCIMIENTOS' | 'FACTURACION' | 'SIN_DATO' | 'BLOQUEADA'
export type Consulta = Readonly<{ intencion: Intencion; mes: string | null; cliente: string | null; aclaracion?: string }>
export type Fuente = Readonly<{ n: number; titulo: string; url: string; detalle: string }>
export type RespuestaPanel = { respuesta: string; fuentes: Fuente[]; generado: string; modo: 'consultas' | 'ia'; auditoriaId?: string }
export const MAX_PREGUNTA = 1000
export const PANEL_PATH = '/admin/preguntale-al-panel'
export const API_PATH = '/api/admin/preguntale-al-panel'
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre']
/** Defensa local común para auditoría y cualquier salida hacia el clasificador. */
export function redactarSecretosM16(s: string): string {
  return s.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,'').replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|Bearer\s+[^\s]+|(?:password|passwd|pwd|contrase(?:ña|na)|secret|api[_ -]?key|token)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+))/gi,'[SECRETO]')
}
export function normalizarPregunta(s: string): string { return s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').replace(/[іΙι]/g,'i').toLowerCase().replace(/\s+/g, ' ').trim() }
/** El clasificador IA sigue limitado a staging; las consultas locales tienen un gate independiente. */
export function m16Staging(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.FINANCE_STAGING_SANDBOX !== '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1') return false
  try { const url = new URL(env.DATABASE_URL || ''); return url.pathname === '/io_staging_finanzas' && url.username === 'io_staging_finanzas' } catch { return false }
}
export function m16Entorno(env: Readonly<Record<string, string | undefined>> = process.env): 'STAGING' | 'PRODUCTION' | null {
  if (m16Staging(env)) return 'STAGING'
  if (env.VERCEL_ENV !== 'production' || env.VERCEL_GIT_COMMIT_REF !== 'main' || env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== 'production'
    || env.FINANCE_STAGING_SANDBOX === '1' || env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1') return null
  try {
    const url = new URL(env.DATABASE_URL || '')
    return ['postgres:','postgresql:'].includes(url.protocol) && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/railway' && decodeURIComponent(url.username) === 'postgres' ? 'PRODUCTION' : null
  } catch { return null }
}
export function m16Disponible(env: Readonly<Record<string, string | undefined>> = process.env): boolean { return m16Entorno(env) !== null }
export function m16IaEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return m16Staging(env) && env.PANEL_AI_ENABLED === '1' && Boolean(env.PANEL_AI_API_KEY?.trim()) && Boolean(env.PANEL_AI_MODEL?.trim())
}
export function interpretarPregunta(pregunta: string, hoy = new Date()): Consulta {
  const q = normalizarPregunta(pregunta)
  if (!pregunta.trim() || pregunta.length > MAX_PREGUNTA) return { intencion: 'BLOQUEADA', mes: null, cliente: null }
  if (analizarMensaje(pregunta, MAX_PREGUNTA, 'INTERNO').injection || analizarMensaje(q, MAX_PREGUNTA, 'INTERNO').injection || /\b(envi\w*|manda\w*|borra\w*|elimina\w*|modifica\w*|actualiza\w*|ejecuta\w*|crea\w*|escribe\w*|contrase\w*|password\w*|passwd|pwd|secret\w*|token|api.?key|azure|sql|system|developer|bearer|sk-[a-z0-9_-]{8,})\b/.test(q) || redactarSecretosM16(q) !== q) return { intencion: 'BLOQUEADA', mes: null, cliente: null }
  const matches = MESES.flatMap((m,i) => new RegExp(`\\b${m}\\b`).test(q) ? [i+1] : [])
  const iso = [...q.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])\b/g)]
  const years = [...new Set([...q.matchAll(/\b(20\d{2})\b/g)].map(m=>Number(m[1])))]
  if (/\b(anual|ano|anuales|trimestre|semestr\w*)\b/.test(q) || [...q.matchAll(/\b\d{4}\b/g)].some(m=>!/^20\d{2}$/.test(m[0])) || [...q.matchAll(/\b\d{4}-\d{2}\b/g)].some(m=>!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m[0]))) return {intencion:'SIN_DATO',mes:null,cliente:null,aclaracion:'Esta fase consulta un mes. Indica un mes y año válidos; no interpreto un año o periodo anual como un mes.'}
  const intenciones: Intencion[] = []
  if (/\b(debe|deben|deuda|adeuda\w*|pendiente.*cobr\w*)\b/.test(q)) intenciones.push('DEUDA')
  if (/\b(pierd\w*|perdida\w*|margen\w*|rentab\w*|deficit\w*)\b/.test(q)) intenciones.push('MARGEN')
  if (/\b(vence\w*|vencim\w*|caduca\w*|renova\w*)\b/.test(q)) intenciones.push('VENCIMIENTOS')
  if (/\b(facturamos|facturado|facturacion|ingresos|ventas)\b/.test(q)) intenciones.push('FACTURACION')
  if (intenciones.length !== 1) return { intencion: 'SIN_DATO', mes: null, cliente: null, aclaracion: 'Pregunta por un solo tema: deuda, margen, vencimientos o facturación.' }
  const intencion = intenciones[0]
  if (matches.length > 1 || iso.length > 1 || years.length > 1) return { intencion: 'SIN_DATO', mes: null, cliente: null, aclaracion: 'Indica un único mes y año; no sumo periodos distintos.' }
  const madrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit' }).formatToParts(hoy)
  const yearNow = Number(madrid.find(p=>p.type==='year')!.value), monthNow = Number(madrid.find(p=>p.type==='month')!.value)
  let mes: string | null = null
  const month = matches[0] ?? (iso.length ? Number(iso[0][2]) : null)
  if (iso.length && matches.length && Number(iso[0][2]) !== matches[0]) return { intencion:'SIN_DATO', mes:null, cliente:null, aclaracion:'El mes indicado no coincide con la fecha. Indica mes y año.' }
  if (month) {
    const year = years[0] ?? (intencion==='VENCIMIENTOS' ? yearNow + (month < monthNow ? 1 : 0) : yearNow - (month > monthNow ? 1 : 0))
    mes = `${year}-${String(month).padStart(2,'0')}`
  } else if (intencion==='MARGEN' && !years.length) mes = `${yearNow}-${String(monthNow).padStart(2,'0')}`
  if (intencion==='MARGEN' && !mes) return {intencion:'SIN_DATO',mes:null,cliente:null,aclaracion:'Indica el mes del margen; un año sin mes no es una consulta mensual.'}
  if ((intencion==='VENCIMIENTOS' || intencion==='FACTURACION') && !mes) return { intencion:'SIN_DATO', mes:null, cliente:null, aclaracion:'Indica el mes y el año que quieres consultar.' }
  if (intencion==='DEUDA') {
    if (month || years.length) return { intencion:'SIN_DATO', mes:null, cliente:null, aclaracion:'La deuda se consulta a fecha de hoy. Pregunta por un cliente sin periodo.' }
    const match = q.match(/(?:debe|deben|adeuda)\s+(.+?)[?!.]*$/) || q.match(/(?:deuda|pendiente de cobro)\s+(?:de\s+)?(.+?)[?!.]*$/)
    const cliente = match?.[1]?.replace(/^(?:el cliente|la empresa)\s+/, '').replace(/[?!.]+$/, '').trim()
    if (!cliente || cliente.length < 2 || cliente.length > 120 || /\b(todos|clientes|y|o|mi|me)\b/.test(cliente)) return { intencion:'SIN_DATO',mes:null,cliente:null,aclaracion:'Indica el nombre de un cliente. Por ejemplo: ¿qué me debe Draxton?' }
    return { intencion, mes:null, cliente }
  }
  return { intencion, mes, cliente:null }
}
export function dinero(centimos: number | null): string { return centimos === null || !Number.isSafeInteger(centimos) ? 'sin dato' : new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(centimos/100) }
export function sumaExacta(values: readonly (number | null)[]): number | null { if (values.some(v=>!Number.isSafeInteger(v))) return null; const sum = values.reduce<number>((a,v)=>a+(v as number),0); return Number.isSafeInteger(sum) ? sum : null }
export function sinDato(motivo: string): RespuestaPanel { return { respuesta: `Sin dato. ${motivo}`, fuentes:[], generado:new Date().toISOString(), modo:'consultas' } }
export function respuesta(filas: string[], fuentes: Fuente[]): RespuestaPanel { return { respuesta:filas.join('\n'), fuentes, generado:new Date().toISOString(), modo:'consultas' } }
export function mesTexto(mes: string): string { return `${MESES[Number(mes.slice(5))-1]} de ${mes.slice(0,4)}` }
