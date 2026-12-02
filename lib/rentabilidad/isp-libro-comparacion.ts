/** Comparación analítica offline. Sin BD, red, reloj, entorno ni escrituras.
 * Las cabeceras no son líneas ni acreditan periodos, producto, costes o margen.
 * Todos los importes derivados son céntimos enteros BigInt; null nunca es cero.
 */
export type SourceRow = Record<string, unknown>
export type HeaderCapture = {
  period: string; status: string; records: SourceRow[]; count?: number; unique?: number; at?: string
}
export type BaselineSnapshot = {
  id: string; month: string; kind: string; version: number; created_at: string
  summary: { month?: SourceRow }; clients?: SourceRow[]
}
export class IspComparacionError extends Error {
  constructor(public readonly code: string) { super(code); this.name = 'IspComparacionError' }
}
const fail = (code: string): never => { throw new IspComparacionError(code) }
const absent = (x: unknown) => x === undefined || x === null || x === ''
function literal(x: unknown, code = 'IDENTIDAD_FALTA'): string {
  if (typeof x === 'number' && !Number.isSafeInteger(x)) return fail(code)
  if ((typeof x !== 'string' && typeof x !== 'number') || !String(x).trim()) return fail(code)
  return String(x).trim()
}
/** Decimal sin separadores de millares ni conversión implícita de monedas. No redondea. */
export function exactCents(value: unknown): bigint {
  if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER / 100)) return fail('MONEDA_NUMERO_INSEGURO')
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  const match = /^([+-]?)(\d+)(?:[.,](\d{1,2}))?$/.exec(text)
  if (!match) return fail('MONEDA_INVALIDA_O_PRECISION_NO_CENTIMOS')
  const amount = BigInt(match[2]) * BigInt('100') + BigInt((match[3] || '').padEnd(2, '0'))
  return match[1] === '-' ? -amount : amount
}
export function optionalCents(value: unknown): bigint | null { return absent(value) ? null : exactCents(value) }
export function moneyText(value: bigint | null): string {
  if (value === null) return ''
  const magnitude = value < BigInt('0') ? -value : value
  return `${value < BigInt('0') ? '-' : ''}${magnitude / BigInt('100')}.${String(magnitude % BigInt('100')).padStart(2, '0')}`
}
export function difference(after: bigint | null, before: bigint | null): bigint | null {
  return after === null || before === null ? null : after - before
}
export function validMonth(month: string): string {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return fail('MES_INVALIDO')
  return month
}
export function emissionMonth(value: unknown): string {
  const date = literal(value, 'FECHA_FALTA')
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date)) return fail('FECHA_INVALIDA')
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return fail('FECHA_INVALIDA')
  return validMonth(date.slice(0, 7))
}
/** La API sobrescribe id con el cliente. No leer id para identificar una factura. */
export function documentIdentity(row: SourceRow): string {
  const parts = [literal(row.documento), literal(row.serie), literal(row.factura)]
  if (parts.some(x => x.includes('|'))) return fail('IDENTIDAD_SEPARADOR_AMBIGUO')
  return parts.join('|')
}
function canonical(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(typeof value === 'bigint' ? value.toString() : value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as SourceRow)[k])}`).join(',')}}`
}
export type Census = {
  clientsByRemote: Map<string, { remote: string; ispId: string; code: string }>
  clientsByIspId: Map<string, { remote: string; ispId: string; code: string }>
  contractsById: Map<string, string>
}
export function buildCensus(clients: SourceRow[], contracts: SourceRow[]): Census {
  const clientsByRemote: Census['clientsByRemote'] = new Map(), clientsByIspId: Census['clientsByIspId'] = new Map()
  for (const c of clients) {
    const value = { remote: literal(c.clienteid), ispId: literal(c.id), code: literal(c.codigo) }
    for (const [index, key] of [[clientsByRemote, value.remote], [clientsByIspId, value.ispId]] as const) {
      const old = index.get(key)
      if (old && canonical(old) !== canonical(value)) fail('CENSO_CLIENTE_DUPLICADO_DISCORDANTE')
      index.set(key, value)
    }
  }
  const contractsById: Census['contractsById'] = new Map()
  for (const c of contracts) {
    const key = literal(c.id), remote = literal(c.clienteid), old = contractsById.get(key)
    if (old !== undefined && old !== remote) fail('CENSO_CONTRATO_DUPLICADO_DISCORDANTE')
    contractsById.set(key, remote)
  }
  return { clientsByRemote, clientsByIspId, contractsById }
}
export type CodeBridge = { bySource: Map<string, string>; rejected: Map<string, string>; evidence: string | null }
/** Puente específico de códigos realmente observados en la fuente.
 * La equivalencia numérica exige acreditación explícita del origen numérico y un
 * único candidato en TODO el censo; jamás se rellena a una anchura arbitraria.
 */
export function buildSourceCodeBridge(census: Census, sourceCodes: string[], numericSourceEvidence?: string): CodeBridge {
  const bySource = new Map<string, string>(), rejected = new Map<string, string>()
  const all = [...census.clientsByRemote.values()]
  for (const sourceCode of new Set(sourceCodes)) {
    if (!sourceCode.trim()) { rejected.set(sourceCode, 'CODIGO_FALTA'); continue }
    const numeric = !!numericSourceEvidence && /^\d+$/.test(sourceCode)
    const candidates = all.filter(c => numeric
      ? /^\d+$/.test(c.code) && BigInt(c.code) === BigInt(sourceCode)
      : c.code === sourceCode)
    if (candidates.length !== 1) { rejected.set(sourceCode, candidates.length ? 'CODIGO_CENSAL_AMBIGUO' : 'CODIGO_NO_CENSADO'); continue }
    bySource.set(sourceCode, candidates[0].remote)
  }
  return { bySource, rejected, evidence: numericSourceEvidence || null }
}
export function selectBefore(snapshots: BaselineSnapshot[], month: string): BaselineSnapshot | null {
  validMonth(month)
  const same = snapshots.filter(s => s.month === month)
  const preferred = same.filter(s => s.kind === 'PROYECCION')
  const eligible = preferred.length ? preferred : same.filter(s => s.kind === 'CIERRE')
  for (const s of eligible) if (!Number.isFinite(Date.parse(s.created_at)) || !Number.isSafeInteger(s.version)) fail('FOTO_METADATA_INVALIDA')
  eligible.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.version - a.version)
  const best = eligible[0]
  if (!best) return null
  if (eligible.slice(1).some(s => s.created_at === best.created_at && s.version === best.version && canonical(s) !== canonical(best))) fail('FOTO_EMPATE_DISCORDANTE')
  return best
}
export type Totals = { base: bigint | null; vat: bigint | null; total: bigint | null }
export type BookClient = Totals & { remote: string; code: string; ispId: string; documents: number; series: string[] }
export type BookMonth = {
  month: string; status: 'COMPLETE_HEADERS_ONLY' | 'INCOMPLETO' | 'SIN_CAPTURA'
  totals: Totals; observed: Totals; documents: number; duplicates: number
  clients: Map<string, BookClient>; unidentifiedDocuments: number; unidentifiedBase: bigint | null
  identityViaContract: number; identityViaHeader: number; missingCurrency: number; currency: string | null
  basePairsVerified: number; missingBasePairs: number; totalEquationDifferences: number; negativeDocuments: number
}
const emptyTotals = (): Totals => ({ base: BigInt('0'), vat: BigInt('0'), total: BigInt('0') })
function add(t: Totals, r: Totals) {
  for (const k of ['base', 'vat', 'total'] as const) t[k] = t[k] === null || r[k] === null ? null : t[k]! + r[k]!
}
export function aggregateBook(month: string, capture: HeaderCapture | null | undefined, census: Census, expectedCurrency?: string): BookMonth {
  validMonth(month)
  const result: BookMonth = {
    month, status: !capture ? 'SIN_CAPTURA' : 'INCOMPLETO', totals: { base: null, vat: null, total: null }, observed: emptyTotals(),
    documents: 0, duplicates: 0, clients: new Map(), unidentifiedDocuments: 0, unidentifiedBase: BigInt('0'),
    identityViaContract: 0, identityViaHeader: 0, missingCurrency: 0, currency: null,
    basePairsVerified: 0, missingBasePairs: 0, totalEquationDifferences: 0, negativeDocuments: 0,
  }
  if (!capture) { result.observed = { base: null, vat: null, total: null }; result.unidentifiedBase = null; return result }
  if (capture.period !== month) fail('CAPTURA_MES_DISCORDANTE')
  const currencies = new Set<string>(), seen = new Map<string, string>()
  for (const row of capture.records) {
    const key = documentIdentity(row)
    if (emissionMonth(row.fecha) !== month) fail('CABECERA_FUERA_MES_EMISION')
    const operationBase = optionalCents(row.base_imponible_operacion), headerBase = optionalCents(row.base_imponible)
    if (operationBase !== null && headerBase !== null && operationBase !== headerBase) fail('BASE_CABECERA_OPERACION_DISCORDANTE')
    // Ambas columnas deben poder verificarse; no sustituir una ausente con otra.
    const values: Totals = { base: operationBase !== null && headerBase !== null ? operationBase : null, vat: optionalCents(row.iva_operacion), total: optionalCents(row.total) }
    const currency = absent(row.moneda_facturacion) ? null : literal(row.moneda_facturacion).toUpperCase()
    if (currency !== null && expectedCurrency && currency !== expectedCurrency) fail('MONEDA_NO_COMPARABLE')
    const remoteHeader = absent(row.clienteid) ? null : literal(row.clienteid)
    const contractId = absent(row.contrato) || String(row.contrato) === '0' ? null : literal(row.contrato)
    const fingerprint = canonical({ ...row, id: undefined, base_imponible: headerBase, base_imponible_operacion: operationBase, iva_operacion: values.vat, total: values.total, moneda_facturacion: currency })
    const old = seen.get(key)
    if (old !== undefined) { if (old !== fingerprint) fail('DOCUMENTO_DUPLICADO_DISCORDANTE'); result.duplicates++; continue }
    seen.set(key, fingerprint)
    result.documents++
    if (operationBase !== null && headerBase !== null) result.basePairsVerified++; else result.missingBasePairs++
    if (currency === null) result.missingCurrency++; else currencies.add(currency)
    if (currencies.size > 1) fail('MONEDAS_MEZCLADAS_SIN_CONVERSION')
    if (values.base !== null && values.base < BigInt('0')) result.negativeDocuments++
    if (values.base !== null && values.vat !== null && values.total !== null && values.base + values.vat !== values.total) result.totalEquationDifferences++
    add(result.observed, values)
    const remoteContract = contractId === null ? null : census.contractsById.get(contractId) || null
    if (remoteContract && remoteHeader && remoteContract !== remoteHeader) fail('IDENTIDAD_CONTRATO_CABECERA_DISCORDANTE')
    const remote = contractId === null ? remoteHeader : remoteContract // contrato desconocido: no inventar vínculo por cabecera
    const client = remote === null ? undefined : census.clientsByRemote.get(remote)
    if (client && !absent(row.codigo) && literal(row.codigo) !== client.code) fail('CODIGO_CABECERA_CENSO_DISCORDANTE')
    if (!client) {
      result.unidentifiedDocuments++
      result.unidentifiedBase = result.unidentifiedBase === null || values.base === null ? null : result.unidentifiedBase + values.base
      continue
    }
    if (remoteContract) result.identityViaContract++; else result.identityViaHeader++
    const aggregate = result.clients.get(client.remote) || { ...emptyTotals(), ...client, documents: 0, series: [] }
    add(aggregate, values); aggregate.documents++
    if (!aggregate.series.includes(literal(row.serie))) aggregate.series.push(literal(row.serie))
    aggregate.series.sort(); result.clients.set(client.remote, aggregate)
  }
  result.currency = currencies.size === 1 && result.missingCurrency === 0 ? [...currencies][0] : null
  if (capture.count !== undefined && capture.count !== capture.records.length) fail('CAPTURA_CONTEO_DISCORDANTE')
  if (capture.unique !== undefined && capture.unique !== result.documents) fail('CAPTURA_UNICOS_DISCORDANTE')
  if (capture.status === 'COMPLETE_HEADERS_ONLY') { result.status = 'COMPLETE_HEADERS_ONLY'; result.totals = { ...result.observed } }
  return result
}
export type BeforeClient = { sourceCode: string; remote: string | null; income: bigint | null }
export type MonthComparison = {
  month: string; temporalState: 'EN_CURSO' | 'MES_ANTERIOR_NO_CERTIFICA_CIERRE'; before: BaselineSnapshot | null
  beforeIncome: bigint | null; beforeClientsSum: bigint | null; beforeUnassigned: bigint | null
  beforeClients: Map<string, BeforeClient>; unmappedBefore: number; book: BookMonth; delta: bigint | null
  beforeBasis: 'FOTO_RENTABILIDAD_DEVENGO_FUENTE299_MAS_SERIES_NO_EQUIVALENTE_EMISION'
  afterBasis: 'CABECERAS_POR_EMISION_TODAS_SERIES'; marginNew: null; uplift2027: null
}
export function compareMonth(input: { month: string; asOf: string; snapshots: BaselineSnapshot[]; capture?: HeaderCapture | null; census: Census; bridge: CodeBridge; expectedCurrency?: string }): MonthComparison {
  const { month, snapshots, census, bridge } = input
  if (validMonth(month) > emissionMonth(input.asOf)) fail('MES_FUTURO')
  const before = selectBefore(snapshots, month), book = aggregateBook(month, input.capture, census, input.expectedCurrency)
  const beforeClients = new Map<string, BeforeClient>(), bySource = new Map<string, string>()
  let beforeClientsSum: bigint | null = before && before.clients ? BigInt('0') : null, unmappedBefore = 0
  for (const row of before?.clients || []) {
    const code = literal(row.clientCode), income = optionalCents(row.income), signature = canonical(row), old = bySource.get(code)
    if (old !== undefined) { if (old !== signature) fail('BEFORE_CLIENTE_DUPLICADO_DISCORDANTE'); continue }
    bySource.set(code, signature)
    beforeClientsSum = beforeClientsSum === null || income === null ? null : beforeClientsSum + income
    const remote = bridge.bySource.get(code) || null
    if (!remote) unmappedBefore++
    else {
      if (beforeClients.has(remote)) fail('BEFORE_DOS_CODIGOS_MISMO_CLIENTE')
      beforeClients.set(remote, { sourceCode: code, remote, income })
    }
  }
  const beforeIncome = optionalCents(before?.summary.month?.income)
  return { month, temporalState: month === input.asOf.slice(0, 7) ? 'EN_CURSO' : 'MES_ANTERIOR_NO_CERTIFICA_CIERRE', before, beforeIncome,
    beforeClientsSum, beforeUnassigned: difference(beforeIncome, beforeClientsSum), beforeClients, unmappedBefore, book,
    delta: difference(book.totals.base, beforeIncome), beforeBasis: 'FOTO_RENTABILIDAD_DEVENGO_FUENTE299_MAS_SERIES_NO_EQUIVALENTE_EMISION',
    afterBasis: 'CABECERAS_POR_EMISION_TODAS_SERIES', marginNew: null, uplift2027: null }
}
export type RankedClient = { remote: string; code: string; ispId: string; before: bigint; after: bigint; delta: bigint; months: string[]; series: string[]; sourceCode: string }
/** Ranking por |diferencia neta| en una ventana fija. Exige dato en ambos lados
 * en TODOS los meses de la ventana; no rellena clientes/meses ausentes con cero.
 */
export function topClientDifferences(comparisons: MonthComparison[], requiredMonths: string[], limit = 20): { rows: RankedClient[]; eligible: number; excluded: number } {
  if (!Number.isSafeInteger(limit) || limit < 0 || !requiredMonths.length || new Set(requiredMonths).size !== requiredMonths.length) fail('RANKING_PARAMETROS_INVALIDOS')
  const selected = requiredMonths.map(m => comparisons.find(c => c.month === validMonth(m)))
  if (selected.some(c => !c)) fail('RANKING_MES_FALTA')
  const candidates = new Set(selected.flatMap(c => [...c!.beforeClients.keys(), ...c!.book.clients.keys()]))
  const eligible: RankedClient[] = []
  for (const remote of candidates) {
    const parts = selected.map(c => ({ before: c!.beforeClients.get(remote), after: c!.book.clients.get(remote), complete: c!.book.status === 'COMPLETE_HEADERS_ONLY' && c!.book.unidentifiedDocuments === 0 }))
    if (parts.some(p => !p.complete || !p.before || p.before.income === null || !p.after || p.after.base === null)) continue
    const first = parts[0], before = parts.reduce((s, p) => s + p.before!.income!, BigInt('0')), after = parts.reduce((s, p) => s + p.after!.base!, BigInt('0'))
    eligible.push({ remote, code: first.after!.code, ispId: first.after!.ispId, before, after, delta: after - before,
      months: [...requiredMonths], series: [...new Set(parts.flatMap(p => p.after!.series))].sort(), sourceCode: first.before!.sourceCode })
  }
  const abs = (v: bigint) => v < BigInt('0') ? -v : v
  eligible.sort((a, b) => abs(a.delta) === abs(b.delta) ? a.code.localeCompare(b.code) : abs(a.delta) > abs(b.delta) ? -1 : 1)
  return { rows: eligible.slice(0, limit), eligible: eligible.length, excluded: candidates.size - eligible.length }
}
