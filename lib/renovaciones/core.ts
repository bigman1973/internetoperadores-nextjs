export type Periodicidad = 'MENSUAL' | 'TRIMESTRAL' | 'SEMESTRAL' | 'ANUAL' | 'OTRA' | 'SIN_DATO'
export type EstadoAviso = 'SIN_FACTURAR' | 'REVISAR' | 'PENDIENTE' | 'FACTURADO'
export interface ServicioRenovacion {
  id: string; contrato: string | null; cliente: string; clienteClave: string | null; nif: string | null
  producto: string; cantidad: number | null; proveedor: string | null
  inicio: string | null; fin: string | null; renovacionProveedor: string | null
  periodicidadOrigen: Periodicidad; periodicidad: Periodicidad; cambioDesde: string | null
  ventaCentimos: number | null; costeCentimos: number | null; importePrevistoCentimos: number | null
  primeraFactura: string | null; fuente: string; notas: string[]; componentes?: ComponentePrevisto[]
  calendarioConfirmado?: boolean
}
export interface ComponentePrevisto { nombre: string; contrato: string | null; cantidad: number; precioMensualCentimos: number; importeCentimos: number }
export interface EvidenciaFactura {
  id: string; numero: string; contrato: string; clienteClave: string | null; nif: string | null
  mesServicio: string; fecha: string; importeCentimos: number | null; origen: string
  periodoInicio?: string | null; periodoFin?: string | null; periodoValidado?: boolean
}
export interface AvisoRenovacion {
  id: string; servicioId: string; cliente: string; producto: string; contrato: string | null
  tipo: 'FACTURA' | 'RENOVACION'; fecha: string; periodoInicio: string | null; periodoFin: string | null
  dias: number; ventana: 'VENCIDO' | '30_DIAS' | '60_DIAS' | 'MAS_ADELANTE'; estado: EstadoAviso
  importeCentimos: number | null; facturas: { id: string; numero: string; origen: string }[]; mensaje: string
}
export interface RenovacionesDTO {
  version: 'M5_V1'; fecha: string; generado: string; servicios: ServicioRenovacion[]; avisos: AvisoRenovacion[]
  cobertura: { completa: boolean; fuentes: string[]; notas: string[] }; soloLectura: true
}
const DIA = 86400000
export function fechaValida(v: unknown): string | null {
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const t = Date.parse(`${v}T00:00:00Z`)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null
}
export function fechaMadrid(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const get = (type: string) => parts.find(p => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
export function sumarMeses(fecha: string, meses: number): string {
  if (!fechaValida(fecha) || !Number.isInteger(meses)) throw Error('FECHA_INVALIDA')
  const d = new Date(`${fecha}T00:00:00Z`), dia = d.getUTCDate()
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + meses)
  const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(dia, ultimo)); return d.toISOString().slice(0, 10)
}
export function sumarDias(fecha: string, dias: number): string {
  if (!fechaValida(fecha) || !Number.isInteger(dias)) throw Error('FECHA_INVALIDA')
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * DIA).toISOString().slice(0, 10)
}
export function diasEntre(desde: string, hasta: string): number {
  if (!fechaValida(desde) || !fechaValida(hasta)) throw Error('FECHA_INVALIDA')
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / DIA)
}
export function centimos(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'number' && (typeof v !== 'string' || !/^-?\d+(\.\d+)?$/.test(v))) return null
  const n = Number(v), cents = Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100)
  return Number.isFinite(n) && Number.isSafeInteger(cents) ? cents : null
}
export function normalizar(v: unknown): string { return String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '') }
export function periodicidad(v: unknown): Periodicidad {
  const s = normalizar(v)
  if (/TRIMESTR|^3MESES$/.test(s)) return 'TRIMESTRAL'
  if (/SEMESTR|^6MESES$/.test(s)) return 'SEMESTRAL'
  if (/ANUAL|^12MESES$/.test(s)) return 'ANUAL'
  if (/MENSUAL|MESFACTURACION|^1MES$/.test(s)) return 'MENSUAL'
  return s ? 'OTRA' : 'SIN_DATO'
}
export function mesesPeriodo(p: Periodicidad): number | null { return ({ MENSUAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 } as Partial<Record<Periodicidad, number>>)[p] ?? null }
export function ventana(dias: number): AvisoRenovacion['ventana'] { return dias < 0 ? 'VENCIDO' : dias <= 30 ? '30_DIAS' : dias <= 60 ? '60_DIAS' : 'MAS_ADELANTE' }
export function mismaIdentidadCliente(a: { clienteClave: string | null; nif: string | null }, b: { clienteClave: string | null; nif: string | null }): boolean {
  const an = normalizar(a.nif), bn = normalizar(b.nif)
  if (a.clienteClave && b.clienteClave && a.clienteClave !== b.clienteClave) return false
  if (an && bn && an !== bn) return false
  return Boolean((a.clienteClave && a.clienteClave === b.clienteClave) || (an && an === bn))
}
function evidenciaDelServicio(e: EvidenciaFactura, s: ServicioRenovacion, contrato: string): boolean {
  return e.contrato === contrato && mismaIdentidadCliente(s, e)
}
/** Una cabecera de cliente no demuestra que su licencia o su periodo estén facturados. */
export function evaluarFactura(s: ServicioRenovacion, fecha: string, evidencias: readonly EvidenciaFactura[], completa: boolean): Pick<AvisoRenovacion, 'estado' | 'facturas' | 'mensaje'> {
  if (!s.clienteClave && !normalizar(s.nif)) return { estado: 'REVISAR', facturas: [], mensaje: 'Falta identificar el cliente del contrato en la fuente de origen. Comprueba su identidad y su cuota antes de facturar.' }
  const requisitos = s.componentes?.length ? s.componentes : s.contrato ? [{ contrato: s.contrato, importeCentimos: s.importePrevistoCentimos }] : []
  const usadas: EvidenciaFactura[] = []
  let confirmados = requisitos.length > 0, discrepancia = false
  for (const c of requisitos) {
    const rows = c.contrato ? evidencias.filter(e => evidenciaDelServicio(e, s, c.contrato!) && (e.periodoInicio === fecha || (!e.periodoInicio && e.mesServicio === fecha.slice(0, 7)))) : []
    const unique = [...new Map(rows.map(e => [e.id, e])).values()]
    usadas.push(...unique)
    const meses = mesesPeriodo(s.periodicidad)
    const anchor = s.cambioDesde ?? s.primeraFactura ?? s.inicio
    const offset = anchor && meses ? (Number(fecha.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 + Number(fecha.slice(5, 7)) - Number(anchor.slice(5, 7)) : null
    const siguiente = anchor && meses && offset !== null && offset >= 0 && offset % meses === 0 && sumarMeses(anchor, offset) === fecha ? sumarMeses(anchor, offset + meses) : meses ? sumarMeses(fecha, meses) : null
    const fin = siguiente ? sumarDias(siguiente, -1) : null
    const conocidas = unique.length > 0 && unique.every(e => e.importeCentimos !== null && e.importeCentimos > 0 && e.periodoValidado === true && e.periodoInicio === fecha && e.periodoFin === fin)
    const sum = conocidas ? unique.reduce((n, e) => n + e.importeCentimos!, 0) : null
    const coincide = conocidas && (c.importeCentimos === null || sum === c.importeCentimos)
    if (!coincide) confirmados = false
    if (unique.length && !coincide) discrepancia = true
  }
  const sinDetalle = evidencias.filter(e => e.contrato === '' && e.mesServicio === fecha.slice(0, 7) && mismaIdentidadCliente(s, e))
  if (!confirmados) usadas.push(...sinDetalle)
  const facturas = [...new Map(usadas.map(e => [e.id, { id: e.id, numero: e.numero, origen: e.origen }])).values()]
  if (!completa) return { estado: 'REVISAR', facturas, mensaje: 'No se ha podido comprobar toda Facturación. No se da el periodo por facturado.' }
  if (confirmados) return { estado: 'FACTURADO', facturas, mensaje: 'Periodo encontrado en las líneas de Facturación.' }
  if (discrepancia || facturas.length) return { estado: 'REVISAR', facturas, mensaje: 'Hay líneas de Facturación, pero falta confirmar el periodo completo o el importe previsto. Revisa el detalle antes de emitir otra factura.' }
  return { estado: 'PENDIENTE', facturas, mensaje: 'No aparece una línea de este contrato y periodo en Facturación.' }
}
export function construirAvisos(servicios: readonly ServicioRenovacion[], evidencias: readonly EvidenciaFactura[], fecha: string, completa: boolean): AvisoRenovacion[] {
  if (!fechaValida(fecha)) throw Error('FECHA_INVALIDA')
  const out: AvisoRenovacion[] = [], desde = sumarMeses(fecha, -12), hasta = sumarDias(fecha, 60)
  for (const s of servicios) {
    const meses = mesesPeriodo(s.periodicidad)
    const anchor = s.cambioDesde ?? s.primeraFactura ?? s.inicio
    if (s.calendarioConfirmado !== false && meses && anchor && fechaValida(anchor)) {
      // Mantener el día original: 31/01 → 28/02 → 31/03, sin desplazamiento acumulado.
      const approx = Math.max(0, Math.floor(((Number(desde.slice(0, 4)) - Number(anchor.slice(0, 4))) * 12 + Number(desde.slice(5, 7)) - Number(anchor.slice(5, 7))) / meses) - 1)
      for (let i = approx; i < approx + 30; i++) {
        const due = sumarMeses(anchor, i * meses)
        if (due > hasta) break
        if (due < desde || (s.fin && due >= s.fin)) continue
        const state = evaluarFactura(s, due, evidencias, completa), dias = diasEntre(fecha, due)
        // Los cambios a mensual de enero no crean alarmas trimestrales antiguas.
        const estado = state.estado === 'PENDIENTE' && dias < 0 ? 'SIN_FACTURAR' : state.estado
        out.push({ id: `${s.id}:FACTURA:${due}`, servicioId: s.id, cliente: s.cliente, producto: s.producto, contrato: s.contrato, tipo: 'FACTURA', fecha: due, periodoInicio: due, periodoFin: sumarDias(sumarMeses(anchor, (i + 1) * meses), -1), dias, ventana: ventana(dias), estado, importeCentimos: s.importePrevistoCentimos, facturas: state.facturas, mensaje: estado === 'SIN_FACTURAR' ? 'Periodo sin facturar: no aparece en las líneas de Facturación. Comprueba el periodo y emite la factura si corresponde.' : state.mensaje })
      }
    }
    if (s.renovacionProveedor) {
      const dias = diasEntre(fecha, s.renovacionProveedor)
      out.push({ id: `${s.id}:RENOVACION:${s.renovacionProveedor}`, servicioId: s.id, cliente: s.cliente, producto: s.producto, contrato: s.contrato, tipo: 'RENOVACION', fecha: s.renovacionProveedor, periodoInicio: null, periodoFin: null, dias, ventana: ventana(dias), estado: 'PENDIENTE', importeCentimos: null, facturas: [], mensaje: 'Renovación del proveedor. Confirma la continuidad y el coste antes de renovar.' })
    }
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id))
}
