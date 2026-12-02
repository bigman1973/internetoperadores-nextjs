/**
 * PERSONAL del libro ISP. Núcleo puro: sin imports, I/O, reloj, BD, red ni entorno.
 * Los importes son céntimos enteros (bigint o texto), nunca salarios en el resultado.
 * Contratos: fotografía acreditada de fechaBaja === null, reutilizada por mes;
 * no se reconstruye una vigencia histórica ni se infiere de la facturación.
 */
export type CentimosPersonal = string | bigint
export type AmbitoPersonal =
  | 'TELECOM_INTERNET_OPERADORES'
  | 'INTERNET_DRAXTON_EUROPA'
  | 'INTERNET_DRAXTON_ASIA'
  | 'EXTERNALIZACION_DRAXTON'
  | 'FUERA_AMBITO'

export interface ContratoPersonal {
  contratoId: string
  clienteId: string
  ambito: AmbitoPersonal
  /** null explícito acredita el criterio del encargo; undefined NO acredita vigencia. */
  fechaBaja: string | null
}
export interface LineaPersonal {
  lineaId: string
  clienteId: string
  ambito: AmbitoPersonal
  baseFacturadaCentimos: CentimosPersonal
  /** Ya calculado por el libro; se conserva, incluso si es negativo o pendiente. */
  margenContribucionCentimos: CentimosPersonal | null
}
export interface MesPersonal {
  mes: string
  /** Inputs privados del mes exacto, sin promedios ni fallback automático. */
  costeDavidCentimos?: CentimosPersonal | null
  costeEsteveCentimos?: CentimosPersonal | null
  /** Porcentaje YA imputado en Draxton, en unidades 0..100; ningún valor por defecto. */
  porcentajeDavidYaDraxton?: string | number | null
  /** Evita descontar de nuevo la misma bolsa si el libro ya la ha contabilizado. */
  bolsaPersonalYaIncluidaEnContribucion: boolean
  lineas: readonly LineaPersonal[]
}
export interface EntradaPersonal {
  /** Catálogo opcional: permite representar clientes sin factura ni contrato. */
  clientes?: readonly { clienteId: string }[]
  contratos: readonly ContratoPersonal[]
  meses: readonly MesPersonal[]
}
export type MotivoPendientePersonal =
  | 'COSTES_PERSONAL_INCOMPLETOS'
  | 'PORCENTAJE_DRAXTON_PENDIENTE'
  | 'FECHA_BAJA_NO_ACREDITADA'
  | 'EJE_FACTURACION_SIN_BASE'
  | 'EJE_CONTRATOS_SIN_VIGENTES'
  | 'PERSONAL_YA_CONTABILIZADO'
  | 'MARGEN_CONTRIBUCION_PENDIENTE'
export interface TotalesPersonal {
  baseFacturadaCentimos: string
  margenContribucionCentimos: string | null
  /** Bolsa conjunta, jamás sus componentes individuales. */
  bolsaPersonalCentimos: string | null
  personalImputadoCentimos: string | null
  /** Conservación: bolsa = imputado + sin imputar, si ambos son conocidos. */
  personalSinImputarCentimos: string | null
  margenDespuesPersonalCentimos: string | null
}
export interface ClienteMesPersonal {
  clienteId: string
  mes: string
  estado: 'CALCULADO' | 'PENDIENTE'
  motivosPendiente: MotivoPendientePersonal[]
  baseFacturadaCentimos: string
  margenContribucionCentimos: string | null
  /** Imputación firmada: puede ser negativa por la fórmula literal de pesos netos. */
  personalImputadoCentimos: string | null
  margenDespuesPersonalCentimos: string | null
}
export interface ResultadoMesPersonal {
  mes: string
  estado: 'CALCULADO' | 'PENDIENTE'
  motivosPendiente: MotivoPendientePersonal[]
  clientes: ClienteMesPersonal[]
  totales: TotalesPersonal
}
export interface ResultadoPersonal {
  estado: 'CALCULADO' | 'PENDIENTE'
  meses: ResultadoMesPersonal[]
  global: TotalesPersonal
}

/** Mensajes/códigos fijos: nunca interpolar datos de los inputs privados. */
export class PersonalInputError extends Error {
  constructor(public readonly code: string) {
    super(code)
    this.name = 'PersonalInputError'
  }
}
const fail = (code: string): never => { throw new PersonalInputError(code) }
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const included = (ambito: AmbitoPersonal): boolean => {
  switch (ambito) {
    case 'TELECOM_INTERNET_OPERADORES':
    case 'INTERNET_DRAXTON_EUROPA':
    case 'INTERNET_DRAXTON_ASIA': return true
    case 'EXTERNALIZACION_DRAXTON':
    case 'FUERA_AMBITO': return false
    default: return fail('AMBITO_PERSONAL_INVALIDO')
  }
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 240) fail('IDENTIDAD_PERSONAL_INVALIDA')
  return value as string
}
function cents(value: unknown, nonNegative = false): bigint {
  if (typeof value !== 'bigint' && (typeof value !== 'string' || !/^-?\d+$/.test(value))) fail('CENTIMOS_PERSONAL_INVALIDOS')
  const result = BigInt(value as string | bigint)
  if (nonNegative && result < BigInt(0)) fail('COSTE_PERSONAL_NEGATIVO')
  return result
}
function percent(value: unknown): { numerator: bigint; denominator: bigint } | null {
  if (value == null) return null
  if (typeof value !== 'string' && typeof value !== 'number') fail('PORCENTAJE_DRAXTON_INVALIDO')
  const text = String(value)
  if (!/^\d+(?:\.\d{1,40})?$/.test(text)) fail('PORCENTAJE_DRAXTON_INVALIDO')
  const [whole, decimal = ''] = text.split('.')
  const scale = BigInt(10) ** BigInt(decimal.length)
  const numerator = BigInt(whole) * scale + BigInt(decimal || '0')
  const denominator = BigInt(100) * scale
  if (numerator > denominator) fail('PORCENTAJE_DRAXTON_INVALIDO')
  return { numerator, denominator }
}
function date(value: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) fail('FECHA_BAJA_INVALIDA')
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail('FECHA_BAJA_INVALIDA')
}
type Acc = { clienteId: string; base: bigint; margen: bigint | null; contratos: bigint; vigenciaPendiente: boolean }
const sumKnown = (values: readonly (string | null)[]): string | null =>
  values.some(v => v === null) ? null : values.reduce<bigint>((sum, v) => sum + BigInt(v!), BigInt(0)).toString()
const uniqueReasons = (values: readonly MotivoPendientePersonal[]): MotivoPendientePersonal[] => [...new Set(values)].sort(compare)

/** Denominador positivo: floor Euclídeo, no truncamiento hacia cero de BigInt. */
function floorShare(numerator: bigint, denominator: bigint): { amount: bigint; remainder: bigint } {
  const quotient = numerator / denominator
  const remainder = numerator % denominator
  return remainder < BigInt(0)
    ? { amount: quotient - BigInt(1), remainder: remainder + denominator }
    : { amount: quotient, remainder }
}

/**
 * Fórmula: costeDavid * (100 - porcentajeYAenDraxton) / 100 + costeEsteve.
 * Lorena no es input ni se procesa; su estructura permanece donde ya se costeó.
 * Redondeo único de la bolsa conjunta al céntimo más cercano, empate hacia arriba.
 * Reparto literal 50% base neta del mes + 50% número de contratos sin fechaBaja.
 * Pesos con signo, también si la base total es negativa: una imputación puede ser negativa.
 * Cuotas racionales exactas, floor Euclídeo y restos mayores con denominador positivo;
 * empate por clienteId (orden UTF-16), nunca por orden de llegada.
 * No se usa valor absoluto de la base ni se renormaliza el 50/50; eje vacío pendiente.
 */
export function calcularPersonalLibroIsp(entrada: EntradaPersonal): ResultadoPersonal {
  const catalogo = new Set<string>()
  for (const cliente of entrada.clientes ?? []) {
    const key = id(cliente.clienteId)
    if (catalogo.has(key)) fail('CLIENTE_PERSONAL_DUPLICADO')
    catalogo.add(key)
  }
  const contractIds = new Set<string>()
  const contracts: ContratoPersonal[] = []
  for (const contrato of entrada.contratos) {
    if (!included(contrato.ambito)) continue
    const key = id(contrato.contratoId)
    id(contrato.clienteId)
    if (contractIds.has(key)) fail('CONTRATO_PERSONAL_DUPLICADO')
    contractIds.add(key)
    if (contrato.fechaBaja != null) {
      if (typeof contrato.fechaBaja !== 'string') fail('FECHA_BAJA_INVALIDA')
      date(contrato.fechaBaja)
    }
    contracts.push(contrato)
    catalogo.add(contrato.clienteId)
  }
  const monthIds = new Set<string>()
  for (const month of entrada.meses) {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month.mes)) fail('MES_PERSONAL_INVALIDO')
    if (monthIds.has(month.mes)) fail('MES_PERSONAL_DUPLICADO')
    monthIds.add(month.mes)
    if (typeof month.bolsaPersonalYaIncluidaEnContribucion !== 'boolean') fail('CERTIFICACION_NO_DUPLICIDAD_PENDIENTE')
    for (const linea of month.lineas) if (included(linea.ambito)) catalogo.add(id(linea.clienteId))
  }
  const meses = [...entrada.meses].sort((a, b) => compare(a.mes, b.mes)).map(month => {
    const reasons: MotivoPendientePersonal[] = []
    const p = percent(month.porcentajeDavidYaDraxton)
    // Validar incluso un componente presente si el otro falta; nunca devolverlo.
    const david = month.costeDavidCentimos == null ? null : cents(month.costeDavidCentimos, true)
    const esteve = month.costeEsteveCentimos == null ? null : cents(month.costeEsteveCentimos, true)
    if (david === null || esteve === null) reasons.push('COSTES_PERSONAL_INCOMPLETOS')
    if (p === null) reasons.push('PORCENTAJE_DRAXTON_PENDIENTE')
    const bolsa = david === null || esteve === null || p === null ? null :
      (david * (p.denominator - p.numerator) + esteve * p.denominator + p.denominator / BigInt(2)) / p.denominator
    if (month.bolsaPersonalYaIncluidaEnContribucion) reasons.push('PERSONAL_YA_CONTABILIZADO')
    const acc = new Map<string, Acc>()
    const get = (key: string): Acc => {
      let row = acc.get(key)
      if (!row) { row = { clienteId: key, base: BigInt(0), margen: BigInt(0), contratos: BigInt(0), vigenciaPendiente: false }; acc.set(key, row) }
      return row
    }
    for (const key of catalogo) get(key)
    for (const contrato of contracts) {
      const row = get(contrato.clienteId)
      if (contrato.fechaBaja === null) row.contratos += BigInt(1)
      else if (contrato.fechaBaja === undefined) row.vigenciaPendiente = true
    }
    const lineIds = new Set<string>()
    for (const linea of month.lineas) {
      if (!included(linea.ambito)) continue
      const key = id(linea.lineaId)
      if (lineIds.has(key)) fail('LINEA_PERSONAL_DUPLICADA')
      lineIds.add(key)
      const row = get(id(linea.clienteId))
      row.base += cents(linea.baseFacturadaCentimos)
      const margin = linea.margenContribucionCentimos === null ? null : cents(linea.margenContribucionCentimos)
      row.margen = row.margen === null || margin === null ? null : row.margen + margin
    }
    const rows = [...acc.values()].sort((a, b) => compare(a.clienteId, b.clienteId))
    const base = rows.reduce((sum, row) => sum + row.base, BigInt(0))
    const n = rows.reduce((sum, row) => sum + row.contratos, BigInt(0))
    if (rows.some(row => row.vigenciaPendiente)) reasons.push('FECHA_BAJA_NO_ACREDITADA')
    // Incluso con bolsa cero, un eje sin denominador no define la fórmula literal.
    if (base === BigInt(0)) reasons.push('EJE_FACTURACION_SIN_BASE')
    if (n === BigInt(0)) reasons.push('EJE_CONTRATOS_SIN_VIGENTES')
    const blocked = reasons.length > 0
    const allocated = new Map<string, bigint>()
    if (!blocked && bolsa !== null) {
      if (bolsa === BigInt(0)) for (const row of rows) allocated.set(row.clienteId, BigInt(0))
      else {
        // Normalizar ambos signos conserva baseCliente/baseTotal, no convierte bases a abs.
        const sign = base < BigInt(0) ? -BigInt(1) : BigInt(1)
        const denominator = BigInt(2) * base * n * sign
        const shares = rows.map(row => {
          const numerator = bolsa * (row.base * n + row.contratos * base) * sign
          return { clienteId: row.clienteId, ...floorShare(numerator, denominator) }
        })
        let missing = bolsa - shares.reduce((sum, row) => sum + row.amount, BigInt(0))
        shares.sort((a, b) => a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : compare(a.clienteId, b.clienteId))
        for (const share of shares) {
          if (missing > BigInt(0) && share.remainder > BigInt(0)) { share.amount += BigInt(1); missing -= BigInt(1) }
          allocated.set(share.clienteId, share.amount)
        }
        if (missing !== BigInt(0)) fail('CONSERVACION_PERSONAL_INVALIDA')
      }
    }
    const clientes: ClienteMesPersonal[] = rows.map(row => {
      // Cero sólo si se sabe que no tiene ni base neta ni contrato vigente.
      const inactive = row.base === BigInt(0) && row.contratos === BigInt(0) && !row.vigenciaPendiente
      const amount = blocked ? (inactive ? BigInt(0) : null) : allocated.get(row.clienteId) ?? BigInt(0)
      const contribution = row.margen?.toString() ?? null
      const after = amount === null || row.margen === null ? null : (row.margen - amount).toString()
      const pending = uniqueReasons([
        ...(amount === null ? reasons : []),
        ...(row.margen === null ? ['MARGEN_CONTRIBUCION_PENDIENTE' as const] : []),
      ])
      return { clienteId: row.clienteId, mes: month.mes, estado: pending.length ? 'PENDIENTE' : 'CALCULADO',
        motivosPendiente: pending, baseFacturadaCentimos: row.base.toString(), margenContribucionCentimos: contribution,
        personalImputadoCentimos: amount?.toString() ?? null, margenDespuesPersonalCentimos: after }
    })
    if (clientes.some(row => row.margenContribucionCentimos === null)) reasons.push('MARGEN_CONTRIBUCION_PENDIENTE')
    const imputado = blocked ? null : sumKnown(clientes.map(row => row.personalImputadoCentimos))
    const pending = uniqueReasons(reasons)
    const totales: TotalesPersonal = {
      baseFacturadaCentimos: base.toString(),
      margenContribucionCentimos: sumKnown(clientes.map(row => row.margenContribucionCentimos)),
      bolsaPersonalCentimos: bolsa?.toString() ?? null,
      personalImputadoCentimos: imputado,
      // Reparto bloqueado: bolsa conocida entera permanece sin imputar, nunca se pierde.
      personalSinImputarCentimos: bolsa === null ? null : (bolsa - BigInt(imputado ?? '0')).toString(),
      margenDespuesPersonalCentimos: blocked ? null : sumKnown(clientes.map(row => row.margenDespuesPersonalCentimos)),
    }
    return { mes: month.mes, estado: pending.length ? 'PENDIENTE' as const : 'CALCULADO' as const,
      motivosPendiente: pending, clientes, totales }
  })
  const total = (field: keyof TotalesPersonal) => sumKnown(meses.map(month => month.totales[field]))
  const global: TotalesPersonal = {
    baseFacturadaCentimos: total('baseFacturadaCentimos')!,
    margenContribucionCentimos: total('margenContribucionCentimos'),
    bolsaPersonalCentimos: total('bolsaPersonalCentimos'),
    personalImputadoCentimos: total('personalImputadoCentimos'),
    personalSinImputarCentimos: total('personalSinImputarCentimos'),
    margenDespuesPersonalCentimos: total('margenDespuesPersonalCentimos'),
  }
  return { estado: meses.some(month => month.estado === 'PENDIENTE') ? 'PENDIENTE' : 'CALCULADO', meses, global }
}
