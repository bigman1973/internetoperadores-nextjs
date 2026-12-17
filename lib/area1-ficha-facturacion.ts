/** Área 1 · Facturado exclusivo del libro preparado de ISP. Sin HTTP, importaciones ni fallback. */
import { Prisma } from '@prisma/client'
import type { CuentaIspIdentidad } from './area1-isp-identidad'

export type CoberturaLibroFicha = 'COMPLETA' | 'PARCIAL' | 'NO_VERIFICABLE'
export type FilaLibroFicha = {
  capturaId: string
  ispClienteId: string
  mes: string
  preparadoAt: Date | string
  fechaCorte: string
  cobertura: CoberturaLibroFicha
  identidadVerificada: boolean
  baseNeta: unknown
  documentos: number | null
}
export type FacturacionLibroFicha = {
  fuente: 'LIBRO_COMPLETO_ISP'
  estadoLibro: 'COMPLETO' | 'PARCIAL' | 'SIN_DATO' | 'SIN_VINCULO'
  meses: string[]
  serie: Array<number | null>
  cobertura: CoberturaLibroFicha[]
  facturado12: number | null
  hayFacturas: boolean
  fechaCorte: string | null
  avisoLibro: string
}
/** Subconjunto estructural del contrato estable CompleteBookReadResult (integradora).
 * No importa ni ejecuta el lector/transporte. El ID es el de esta ejecución técnica,
 * no manifestIdentity/captureIdentity ni una afirmación de snapshot atómico.
 */
export type LibroPreparadoFicha = {
  preparedAt: string | null
  asOfDate: string
  clientPeriods: ReadonlyArray<{
    ispClienteId: string
    period: string
    identidadVerificada: boolean
    coverage: CoberturaLibroFicha
    baseNeta: string | null
    documentoCount: number | null
  }>
}
export function mapearLibroPreparadoFicha(libro: LibroPreparadoFicha, capturaId: string): FilaLibroFicha[] {
  if (!capturaId.trim() || libro.preparedAt === null || !Number.isFinite(new Date(libro.preparedAt).getTime())
    || !corteValido(libro.asOfDate)) return []
  return libro.clientPeriods.map(f => ({
    capturaId, ispClienteId: f.ispClienteId, mes: f.period, preparadoAt: libro.preparedAt!, fechaCorte: libro.asOfDate,
    cobertura: f.coverage === 'COMPLETA' && (!f.identidadVerificada || f.baseNeta === null || f.documentoCount === null)
      ? 'NO_VERIFICABLE' : f.coverage,
    identidadVerificada: f.identidadVerificada, baseNeta: f.baseNeta, documentos: f.documentoCount,
  }))
}
const ZONA = 'Europe/Madrid'
const patronMes = /^20\d{2}-(0[1-9]|1[0-2])$/
const patronDia = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
function diaMadrid(d: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  return `${p.find(x => x.type === 'year')!.value}-${p.find(x => x.type === 'month')!.value}-${p.find(x => x.type === 'day')!.value}`
}
export function mesesLibroFicha(hoy: Date): string[] {
  const [y, m] = diaMadrid(hoy).slice(0, 7).split('-').map(Number)
  return Array.from({ length: 12 }, (_, i) => {
    const total = y * 12 + m - 1 - 11 + i
    return `${Math.floor(total / 12)}-${String(total % 12 + 1).padStart(2, '0')}`
  })
}
function idIsp(c: CuentaIspIdentidad): string | null {
  // ID remoto exacto. Nunca convierte el código comercial ni la PK de clientes_web en ID.
  return typeof c.ispClienteId === 'string' && /^[1-9]\d*$/.test(c.ispClienteId) ? c.ispClienteId : null
}
function corteValido(d: string): boolean {
  return patronDia.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d
}
const centimos = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) return null
  return Math.round(n * 100)
}
function sinLibro(hoy: Date, vinculado: boolean): FacturacionLibroFicha {
  const meses = mesesLibroFicha(hoy)
  return { fuente: 'LIBRO_COMPLETO_ISP', estadoLibro: vinculado ? 'SIN_DATO' : 'SIN_VINCULO', meses,
    serie: meses.map(() => null), cobertura: meses.map(() => 'NO_VERIFICABLE'), facturado12: null, hayFacturas: false, fechaCorte: null,
    avisoLibro: vinculado ? 'Falta preparar el libro de facturación.' : 'Vincula la empresa con su cuenta de ISP para ver la facturación.' }
}
/** Una sola captura para todas las cuentas/meses; no rellena huecos con capturas antiguas. */
export function proyectarFacturacionFichaLibro(filas: readonly FilaLibroFicha[], cuentas: readonly CuentaIspIdentidad[], hoy: Date): FacturacionLibroFicha {
  const vacio = sinLibro(hoy, cuentas.length > 0)
  if (!cuentas.length) return vacio
  const ids = [...new Set(cuentas.map(idIsp))]
  if (ids.some(id => !id)) return vacio
  const hoyDia = diaMadrid(hoy)
  const candidatas = filas.filter(f => ids.includes(f.ispClienteId) && vacio.meses.includes(f.mes) && patronMes.test(f.mes)
    && corteValido(f.fechaCorte) && f.fechaCorte <= hoyDia && Number.isFinite(new Date(f.preparadoAt).getTime()) && new Date(f.preparadoAt) <= hoy)
  if (!candidatas.length) return vacio
  const ultima = [...candidatas].sort((a, b) => new Date(b.preparadoAt).getTime() - new Date(a.preparadoAt).getTime())[0]
  const captura = candidatas.filter(f => f.capturaId === ultima.capturaId && f.fechaCorte === ultima.fechaCorte)
  const serie: Array<number | null> = [], cobertura: CoberturaLibroFicha[] = []
  let documentos = 0
  for (const mes of vacio.meses) {
    let suma = 0, completa = true, observada = false
    for (const id of ids) {
      const grupo = captura.filter(f => f.ispClienteId === id && f.mes === mes)
      // Una fila repetida/conflictiva no se suma; cero sólo si el lector lo acredita expresamente.
      const f = grupo.length === 1 ? grupo[0] : null
      const importe = f ? centimos(f.baseNeta) : null
      const ultimoDia = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10)
      const corteSuficiente = f && (mes === hoyDia.slice(0, 7) ? f.fechaCorte >= `${mes}-01` : f.fechaCorte >= ultimoDia)
      const valido = f && f.identidadVerificada && f.cobertura === 'COMPLETA' && importe !== null && corteSuficiente
        && f.documentos !== null && Number.isSafeInteger(f.documentos) && f.documentos >= 0
      observada ||= Boolean(f && f.cobertura !== 'NO_VERIFICABLE')
      if (!valido) completa = false
      else { suma += importe!; documentos += f!.documentos! }
    }
    serie.push(completa ? suma / 100 : null)
    cobertura.push(completa ? 'COMPLETA' : observada ? 'PARCIAL' : 'NO_VERIFICABLE')
  }
  const completa = cobertura.every(c => c === 'COMPLETA')
  const conocidos = serie.filter((v): v is number => v !== null)
  return { ...vacio, serie, cobertura, fechaCorte: ultima.fechaCorte,
    estadoLibro: completa ? 'COMPLETO' : conocidos.length || cobertura.includes('PARCIAL') ? 'PARCIAL' : 'SIN_DATO',
    facturado12: completa ? conocidos.reduce((s, n) => s + Math.round(n * 100), 0) / 100 : null,
    hayFacturas: documentos > 0 || conocidos.length > 0,
    avisoLibro: completa ? `Libro de ISP hasta el ${ultima.fechaCorte.split('-').reverse().join('/')}. El mes actual es provisional.`
      : 'Faltan meses por comprobar; el total de 12 meses aún no está disponible.' }
}
export type DbLibroFicha = Pick<Prisma.TransactionClient, '$queryRaw'>
/** Lectura indexada de la última captura, nunca un barrido de páginas de ISP. */
export async function leerFacturacionFichaLibro(db: DbLibroFicha, cuentas: readonly CuentaIspIdentidad[], hoy: Date): Promise<FacturacionLibroFicha> {
  const vacio = sinLibro(hoy, cuentas.length > 0)
  const ids = [...new Set(cuentas.map(idIsp))]
  if (!ids.length || ids.some(id => !id)) return vacio
  try {
    const filas = await db.$queryRaw<FilaLibroFicha[]>(Prisma.sql`
      SELECT captura_id AS "capturaId", isp_cliente_id AS "ispClienteId", mes,
        preparado_at AS "preparadoAt", fecha_corte AS "fechaCorte", cobertura,
        identidad_verificada AS "identidadVerificada", base_neta AS "baseNeta", documentos
      FROM area1_crm_facturacion_libro
      WHERE captura_id = (
        SELECT captura_id FROM area1_crm_facturacion_libro
        WHERE isp_cliente_id IN (${Prisma.join(ids as string[])})
          AND mes >= ${vacio.meses[0]} AND mes <= ${vacio.meses[11]}
          AND preparado_at <= ${hoy} AND fecha_corte <= ${diaMadrid(hoy)}
        ORDER BY preparado_at DESC, captura_id DESC LIMIT 1
      ) AND isp_cliente_id IN (${Prisma.join(ids as string[])})
        AND mes >= ${vacio.meses[0]} AND mes <= ${vacio.meses[11]}
      ORDER BY mes, isp_cliente_id LIMIT ${ids.length * 12 + 1}
    `)
    return proyectarFacturacionFichaLibro(filas, cuentas, hoy)
  } catch { return vacio }
}
