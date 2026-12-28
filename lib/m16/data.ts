import type { Prisma } from '@prisma/client'
import { readBankInvoicingPopulation } from '../finanzas/bank-invoicing-db'
import { exactSourceCents, type InvoiceSettlement } from '../finanzas/bank-invoicing-core'
import { leerFuentesRenovaciones } from '../renovaciones/store'
import { fechaValida, type AvisoRenovacion } from '../renovaciones/core'
import { dinero, m16Entorno, mesTexto, normalizarPregunta, respuesta, sinDato, sumaExacta, type Consulta, type Fuente, type RespuestaPanel } from './core'

type Reader = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>
export async function verificarIdentidadM16(tx: Reader, soloLectura = false): Promise<void> {
  const entorno = m16Entorno()
  if (!entorno) throw Error('M16_ENVIRONMENT_REQUIRED')
  const db = entorno === 'PRODUCTION' ? 'railway' : 'io_staging_finanzas', usr = entorno === 'PRODUCTION' ? 'postgres' : db
  const rows = await tx.$queryRawUnsafe<Array<{db:string;usr:string;ro:string}>>("SELECT current_database() AS db, current_user AS usr, current_setting('transaction_read_only') AS ro LIMIT 1")
  if (rows.length !== 1 || rows[0].db !== db || rows[0].usr !== usr || soloLectura && rows[0].ro !== 'on') throw Error(entorno === 'PRODUCTION' ? 'M16_PRODUCTION_REQUIRED' : 'M16_STAGING_REQUIRED')
}
async function banco(tx: Reader) {
  return readBankInvoicingPopulation(tx, { enabled:true, assertIsolatedStaging:()=>verificarIdentidadM16(tx,true) })
}
function fuente(n: number, titulo: string, url: string, detalle: string): Fuente { return {n,titulo,url,detalle} }
export function responderDeuda(filas: InvoiceSettlement[], cliente: string, cobertura: string): RespuestaPanel {
  if (!filas.length) return sinDato('No encuentro facturas de ese cliente en la población consultada. No significa que su deuda sea cero.')
  const total = sumaExacta(filas.map(f=>f.remainingCents))
  const unknown = filas.filter(f=>f.remainingCents===null).length
  const url = `/admin/finanzas/facturas-emitidas?buscar=${encodeURIComponent(cliente)}`
  const fuentes = [fuente(1,'Facturas emitidas: cobro documental',url,`Cliente exacto: ${cliente}. Pendiente = total de factura menos cobro documental confirmado B4/B6. Incluye remesas y abonos firmados. Cobertura bancaria: ${cobertura}. No utiliza el estado de cobro ISP ni importeCobrado legacy.`)]
  if (total===null) return respuesta([`${cliente}: pendiente de cobro, sin dato; hay ${unknown} facturas en revisión o importes no exactos. [1]`,'No sumo sólo la parte conocida ni la presento como deuda total.'],fuentes)
  return respuesta([`${cliente}: ${dinero(total)} pendientes de confirmación documental de cobro, en ${filas.length} facturas. [1]`, `La cobertura bancaria es ${cobertura === 'KNOWN' ? 'conocida' : 'incompleta o sin dato'}; este saldo no demuestra que no existan cobros todavía sin importar. [1]`],fuentes)
}
export function responderMargen(payload: any, mes: string, meta: {version:number;fecha:string}, origen = 'Snapshot PROYECCION guardado'): RespuestaPanel {
  if (!Array.isArray(payload?.clients) || !payload.clients.length || payload.period !== mes) return sinDato('No hay un informe de clientes válido para ese mes. No recalculo ni genero una nueva proyección.')
  const clients = payload.clients
  const conocidos = clients.filter((c:any)=>c && c.pending===false && !c.pendingCost && !c.incomePending && !c.estimatedCostUnallocated && exactSourceCents(c.estimatedCost)===0 && exactSourceCents(c.margin)!==null && typeof c.clientName==='string')
  const perdidas = conocidos.filter((c:any)=>exactSourceCents(c.margin)! < 0).sort((a:any,b:any)=>exactSourceCents(a.margin)!-exactSourceCents(b.margin)!)
  const fuentes = [fuente(1,`Rentabilidad · ${mesTexto(mes)}`,`/admin/rentabilidad?month=${mes}`,`${origen}, versión ${meta.version}, generado ${meta.fecha}. Margen conocido del mes de servicio = ingresos menos costes. Excluyo clientes pendientes, costes estimados o sin asignar; no es un resultado anual ni un cierre definitivo.`)]
  const lineas = [`En ${mesTexto(mes)}, ${perdidas.length} clientes tienen margen negativo conocido en la foto del panel. [1]`]
  for (const c of perdidas.slice(0,20)) lineas.push(`${c.clientName.slice(0,160)}: ${dinero(exactSourceCents(c.margin))}. [1]`)
  if (perdidas.length>20) lineas.push('La lista se limita a los primeros veinte; abre la fuente para ver el resto. [1]')
  const desconocidos = clients.length-conocidos.length
  if (desconocidos) lineas.push(`${desconocidos} clientes: sin dato fiable de margen; no los clasifico como rentables ni como pérdidas. [1]`)
  if (!conocidos.length) lineas[0] = `Margen de clientes de ${mesTexto(mes)}: sin dato fiable en la foto disponible. [1]`
  return respuesta(lineas,fuentes)
}
/** Consume fechas y periodos nativos M5; no reconstruye recurrencias ni emite facturas. */
export function seleccionarCalendarioM16(avisos: readonly AvisoRenovacion[], mes: string) {
  const desde = fechaValida(`${mes}-01`)
  if (!desde) throw Error('M16_MES_INVALIDO')
  const hasta = new Date(Date.UTC(Number(mes.slice(0,4)),Number(mes.slice(5)),1)).toISOString().slice(0,10)
  const enMes = (a: AvisoRenovacion) => a && typeof a.fecha==='string' && a.fecha>=desde && a.fecha<hasta
  const renovaciones = avisos.filter(a=>a?.tipo==='RENOVACION' && enMes(a) && fechaValida(a.fecha))
  const candidatas = avisos.filter(a=>a?.tipo==='FACTURA' && enMes(a))
  const valida = (a: AvisoRenovacion) =>
    typeof a.id==='string' && Boolean(a.id.trim()) && typeof a.servicioId==='string' && Boolean(a.servicioId.trim()) &&
    typeof a.cliente==='string' && Boolean(a.cliente.trim()) && typeof a.producto==='string' && Boolean(a.producto.trim()) &&
    Boolean(fechaValida(a.fecha)) && a.periodoInicio===a.fecha && Boolean(fechaValida(a.periodoFin)) && a.periodoFin!>=a.fecha &&
    ['PENDIENTE','REVISAR','SIN_FACTURAR','FACTURADO'].includes(a.estado)
  return {
    renovaciones,
    facturacion: candidatas.filter(a=>valida(a) && a.estado!=='FACTURADO'),
    incompletas: candidatas.filter(a=>!valida(a)).length,
  }
}
export async function leerRespuestaM16(tx: Reader, consulta: Consulta): Promise<RespuestaPanel> {
  await verificarIdentidadM16(tx,true)
  if (consulta.intencion==='BLOQUEADA') return sinDato('Este asistente sólo consulta datos del panel. No ejecuta acciones, no envía correos y no escribe en ISP.')
  if (consulta.intencion==='SIN_DATO') return sinDato(consulta.aclaracion || 'No reconozco esa consulta en esta primera fase.')
  if (consulta.intencion==='DEUDA') {
    const client = consulta.cliente!
    const pattern = `%${client.replace(/[\\%_]/g, '\\$&')}%`
    const names = await tx.$queryRawUnsafe<Array<{cliente:string;cif:string|null}>>("SELECT DISTINCT cliente,cif FROM facturas_emitidas WHERE cliente ILIKE $1 ESCAPE '\\' ORDER BY cliente,cif LIMIT 31",pattern)
    if (names.length>=31) return sinDato('Hay demasiadas coincidencias para verificar la identidad completa. Indica el nombre exacto del cliente; no uso una lista truncada.')
    const exact = names.filter(n=>normalizarPregunta(n.cliente)===normalizarPregunta(client))
    const candidates = exact.length ? exact : names
    if (candidates.length !== 1) return sinDato(candidates.length ? `El nombre coincide con varias identidades. Indica el cliente exacto: ${[...new Set(candidates.map(n=>n.cliente))].slice(0,5).join('; ')}. No junto empresas por parecido.` : 'No encuentro ese cliente. Indica su nombre exacto; no supongo una deuda de cero.')
    const chosen = candidates[0]
    if (!chosen.cif?.trim()) return sinDato('El cliente no tiene una identidad fiscal comprobable en esta fuente. No junto ni sumo facturas por nombre solamente.')
    const population = await banco(tx)
    return responderDeuda(population.invoices.filter(f=>f.cliente===chosen.cliente),chosen.cliente,population.bankCoverage.status)
  }
  if (consulta.intencion==='MARGEN') {
    // Mismas condiciones de disponibilidad de la pantalla nativa. El owner ya
    // se ha acreditado antes del lector y nunca se usa su ACL durante actuación.
    const entorno = m16Entorno()
    if (entorno === 'STAGING' && (process.env.RENTABILIDAD_ENABLED !== '1' || process.env.RENTABILIDAD_STAGING_ONLY !== '1')) return sinDato('Rentabilidad no está disponible para consultar en este entorno.')
    const { detailCacheEnvironment } = await import('../rentabilidad/detail-cache-store')
    const nativeEnvironment = detailCacheEnvironment()
    if (entorno === 'PRODUCTION' && (nativeEnvironment !== 'PRODUCTION' || !/^2026-/.test(consulta.mes!))) return sinDato('No hay una publicación nativa de Rentabilidad disponible para ese periodo en producción. No recalculo ni uso una proyección antigua.')
    if (nativeEnvironment === entorno && /^2026-/.test(consulta.mes!)) {
      // Lector nativo: selección/pins/sellos de la misma publicación visible.
      // Su transacción también es READ ONLY; jamás reconstruye ni publica.
      const { readDurableRuntimePresentation } = await import('../rentabilidad/durable-runtime-read')
      const presentation = await readDurableRuntimePresentation(consulta.mes!, 'report')
      if (!presentation || presentation.publicationStatus.pending) return sinDato('La publicación de Rentabilidad está pendiente de actualizar. No doy un margen antiguo como si fuera vigente.')
      const meta = presentation.payload?.snapshot
      if (!meta || !Number.isSafeInteger(meta.version) || !meta.createdAt) return sinDato('La foto de Rentabilidad no tiene una referencia verificable.')
      return responderMargen(presentation.payload, consulta.mes!, {version:meta.version,fecha:String(meta.createdAt)}, 'Publicación nativa de Rentabilidad guardada')
    }
    const rows = await tx.$queryRawUnsafe<Array<{payload:any;version:number;fecha:string}>>("SELECT payload,version,created_at::text AS fecha FROM rentabilidad_snapshots WHERE month=$1 AND kind='PROYECCION' ORDER BY version DESC LIMIT 1",consulta.mes)
    if (rows.length!==1) return sinDato(`No hay una proyección guardada para ${mesTexto(consulta.mes!)}. No recalculo ni genero una nueva.`)
    return responderMargen(rows[0].payload,consulta.mes!,rows[0])
  }
  if (consulta.intencion==='FACTURACION') {
    // La definición se explicita: facturas emitidas, no cobros ni ingreso por
    // mes de servicio. Nunca se suman dos espejos ISP/manual de la misma venta.
    const rows = await tx.$queryRawUnsafe<Array<{id:string;base:string;total:string}>>("SELECT id,base::text,total::text FROM facturas_emitidas WHERE fecha >= $1::date AND fecha < ($1::date + INTERVAL '1 month') AND estado::text <> 'ANULADA' ORDER BY fecha,id LIMIT 25001",`${consulta.mes}-01`)
    if (!rows.length) return sinDato(`No hay facturas emitidas de ${mesTexto(consulta.mes!)} en esta fuente. No equivale a facturación cero ni demuestra que la importación esté completa.`)
    if (rows.length>25000) return sinDato('La población supera el límite seguro. No doy una suma parcial.')
    const base = sumaExacta(rows.map(r=>exactSourceCents(r.base))),total=sumaExacta(rows.map(r=>exactSourceCents(r.total)))
    const fuentes=[fuente(1,`Facturas emitidas · ${mesTexto(consulta.mes!)}`,`/admin/finanzas/facturas-emitidas?fechaDesde=${consulta.mes}-01&fechaHasta=${finDeMes(consulta.mes!)}`,`Suma de la base imponible y del total de las facturas emitidas locales por fecha de emisión, excluidas ANULADA. Abonos con su signo. Una sola población canónica; no suma cabeceras ISP adicionales. No es cobro confirmado ni ingreso por mes de servicio. La ausencia de importaciones no se puede demostrar desde este dato.`)]
    return respuesta([`En ${mesTexto(consulta.mes!)}, facturas emitidas registradas: ${dinero(base)} de base imponible y ${dinero(total)} de total de factura, en ${rows.length} facturas. [1]`,'Son datos guardados en el panel; no aseguran que todas las facturas externas estén importadas. [1]'],fuentes)
  }
  const population = await banco(tx)
  const due = population.invoices.filter(f=>f.fechaVencimientoISO?.slice(0,7)===consulta.mes && f.remainingCents!==0)
  const renovation = await leerFuentesRenovaciones((sql,args=[])=>tx.$queryRawUnsafe(sql,...args),`${consulta.mes}-01`)
  const {renovaciones:events,facturacion,incompletas} = seleccionarCalendarioM16(renovation.avisos,consulta.mes!)
  const fuentes=[fuente(1,'Vencimientos de facturas emitidas',`/admin/finanzas/facturas-emitidas?estado=VENCIDA`,`Fecha de vencimiento registrada de ${mesTexto(consulta.mes!)} y saldo documental distinto de cero o en revisión. No se ejecuta ninguna reclamación.`),fuente(2,'Renovaciones y próxima facturación contractual','/admin/renovaciones',`Calendario M5 de ${mesTexto(consulta.mes!)} con contratos, inventarios y planificación ya guardados. FACTURA: periodo contractual previsto pendiente o en revisión; no acredita una factura emitida, deuda ni cobro. Importe previsto sin IVA, nunca sumado al saldo documental. RENOVACION: fecha de proveedor, categoría separada. Sincronizaciones y escrituras ISP: ninguna. Cobertura de evidencia de Facturación: ${renovation.cobertura.completa ? 'completa' : 'incompleta; revisar pantalla'}; no acredita todas las obligaciones.`)]
  const lineas=[`En ${mesTexto(consulta.mes!)} hay ${due.length} facturas con vencimiento registrado y saldo pendiente o en revisión. Pendiente documental: ${due.length ? dinero(sumaExacta(due.map(f=>f.remainingCents))) : 'sin dato; no hay coincidencias en esta fuente'}. [1]`]
  for (const f of due.slice(0,10)) lineas.push(`${f.fechaVencimientoISO} · ${f.cliente || 'Cliente sin dato'} · ${f.numFactura || 'Factura sin dato'}: ${dinero(f.remainingCents)}. [1]`)
  lineas.push(`Hay ${facturacion.length} avisos de próxima facturación contractual pendiente o en revisión. [2]`)
  for (const a of facturacion.slice(0,10)) lineas.push(`${a.fecha} · ${a.cliente} · ${a.producto} · periodo ${a.periodoInicio} a ${a.periodoFin} · ${a.estado==='REVISAR' ? 'revisar Facturación; puede haber líneas sin confirmar' : a.estado==='SIN_FACTURAR' ? 'periodo sin facturar según la fuente' : 'pendiente según la fuente'} · previsión sin IVA: ${dinero(a.importeCentimos)}. [2]`)
  lineas.push(`Hay ${events.length} avisos de renovación en el calendario consultado. [2]`)
  for(const e of events.slice(0,10)) lineas.push(`${e.fecha} · ${e.cliente} · ${e.producto}: ${dinero(e.importeCentimos)}. [2]`)
  if (due.length>10 || events.length>10 || facturacion.length>10) lineas.push('Se muestran los primeros diez de cada lista; abre las fuentes para ver el resto. [1] [2]')
  if (incompletas) lineas.push(`${incompletas} avisos de facturación contractual tienen fecha, periodo o estado sin dato fiable; no los cuento como pendientes confirmados. [2]`)
  if (!renovation.cobertura.completa) lineas.push('Otros vencimientos o importes sin evidencia: sin dato. No interpretes la ausencia de avisos como ausencia de obligaciones. [2]')
  else lineas.push('Los avisos son planificación, no facturas emitidas. No interpretes la ausencia de avisos como ausencia de obligaciones. [2]')
  return respuesta(lineas,fuentes)
}
function finDeMes(mes:string):string { return new Date(Date.UTC(Number(mes.slice(0,4)),Number(mes.slice(5)),0)).toISOString().slice(0,10) }
