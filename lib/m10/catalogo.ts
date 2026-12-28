/** M10 · funciones puras. No conexiones, escrituras ni llamadas a ISP. */
export const CATALOGO_PAGE_SIZE = 25
export const CATALOGO_EXPORT_LIMIT = 5000
export class CatalogoInputError extends Error {}
export type CatalogoFilters = {
  q: string; categoria: string; estado: 'todas' | 'activas' | 'inactivas';
  coste: 'todos' | 'con' | 'sin'; mes: string; page: number; pageSize: number;
  tarifaId: number | null; detalle: 'clientes' | 'historial' | 'facturacion'; detallePage: number;
}
export function parseCatalogoFilters(params: URLSearchParams, now = new Date()): CatalogoFilters {
  const permitted = new Set(['q', 'categoria', 'estado', 'coste', 'mes', 'page', 'pageSize', 'tarifaId', 'detalle', 'detallePage'])
  for (const key of params.keys()) if (!permitted.has(key) || params.getAll(key).length !== 1) throw new CatalogoInputError('Filtros no válidos.')
  const text = (key: string, max: number) => {
    const value = (params.get(key) ?? '').trim()
    if (value.length > max || /[\u0000-\u001f]/.test(value)) throw new CatalogoInputError('La búsqueda es demasiado larga o no válida.')
    return value
  }
  const choice = <T extends string>(key: string, values: readonly T[], fallback: T): T => {
    const value = params.get(key) ?? fallback
    if (!values.includes(value as T)) throw new CatalogoInputError('Filtro no válido.')
    return value as T
  }
  const integer = (key: string, fallback: number, max: number) => {
    const raw = params.get(key)
    if (raw === null) return fallback
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > max) throw new CatalogoInputError('Página o identificador no válido.')
    return Number(raw)
  }
  const mes = params.get('mes') ?? now.toISOString().slice(0, 7)
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) throw new CatalogoInputError('Selecciona un mes válido.')
  return {
    q: text('q', 100), categoria: text('categoria', 100),
    estado: choice('estado', ['todas', 'activas', 'inactivas'], 'todas'),
    coste: choice('coste', ['todos', 'con', 'sin'], 'todos'), mes,
    page: integer('page', 1, 10000), pageSize: integer('pageSize', CATALOGO_PAGE_SIZE, 100),
    tarifaId: params.has('tarifaId') ? integer('tarifaId', 1, 2147483647) : null,
    detalle: choice('detalle', ['clientes', 'historial', 'facturacion'], 'clientes'), detallePage: integer('detallePage', 1, 10000),
  }
}
export function catalogoNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && !/^-?\d+(?:\.\d+)?$/.test(value)) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
export const catalogoRound = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export function catalogoMargin(sale: number | null, cost: number | null) {
  return { euros: sale === null || cost === null ? null : catalogoRound(sale - cost), pct: sale === null || cost === null || sale <= 0 ? null : catalogoRound((sale - cost) / sale * 100) }
}
/** Private scalar evidence, checked BEFORE choosing an alias. Null/undefined mean absent.
 * Only identical JSON scalar values AND types agree: no numeric/date/boolean casts,
 * trimming or equivalence inference (e.g. 2 vs "2", false vs "false").
 * Labels are static field names, never source values or client identity evidence.
 */
export function catalogoAliases(values: readonly unknown[], label: string, types: readonly string[] = ['string', 'number', 'boolean']): { value: unknown; motivo: string | null } {
  const present = values.filter(v => v !== null && v !== undefined)
  if (present.some(v => !types.includes(typeof v) || (typeof v === 'number' && !Number.isFinite(v)))) {
    return { value: null, motivo: `Aliases de ${label} con tipo JSON no válido; revisión manual sin conversiones.` }
  }
  if (present.some(v => v !== present[0])) {
    return { value: null, motivo: `Aliases de ${label} contradictorios en valor o tipo JSON; revisión manual.` }
  }
  return { value: present[0] ?? null, motivo: null }
}
export function catalogoPeriod(months: number | null) {
  return ({ 1: 'Mensual', 2: 'Bimestral', 3: 'Trimestral', 6: 'Semestral', 12: 'Anual' } as Record<number, string>)[months ?? -1] ?? 'Por revisar'
}
export type CatalogoTarifa = {
  id: number; nombre: string; nombreComercial: string | null; categoria: string; tipoCliente: string;
  activa: boolean; ispGestionId: string | null; venta: number | null; coste: number | null;
  margen: number | null; margenPct: number | null; periodicidad: number | null; precioPeriodo: number | null;
  fechaInicio: string | null; fechaFin: string | null; updatedAt: string;
  clientes: number; contratos: number; ambiguos: number; proveedores: string[];
  /** Latest native contracts with evidenced code and globally unique exact tariff; null = source unavailable. Not local active contracts. */
  contratosNativos: number | null;
  precio2027: number | null; propuestaMin: number | null; propuestaMax: number | null; propuestas: number;
}
export type CatalogoScenario = { id: string; nombre: string; fechaEfecto: string; estado: 'APROBADO' } | null
export type CatalogoResult = {
  items: CatalogoTarifa[]; total: number; page: number; pageSize: number; pages: number;
  resumen: { total: number; activas: number; sinCoste: number }; categorias: string[];
  escenario: CatalogoScenario; mes: string;
}
/** The contract source stores a tariff label, not a FK. Exact, globally unique aliases only. */
export function resolveCatalogoTarifa(label: string, tarifas: Pick<CatalogoTarifa, 'id' | 'nombre' | 'nombreComercial'>[]) {
  const candidates = tarifas.filter(t => label !== '' && (t.nombre === label || t.nombreComercial === label))
  return { id: candidates.length === 1 ? candidates[0].id : null, estado: candidates.length === 1 ? 'EXACTA_UNICA' : 'POR_REVISAR' } as const
}
function record(v: unknown): Record<string, unknown> { return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {} }
export type CatalogoHistory = { id: number; fecha: string; accion: string; antes: number | null; despues: number | null; nota: string }
/** Only explicit audit values are shown. Sync timestamps are not a fabricated price history. */
export function catalogoHistory(row: { id: number; fecha: string; accion: string; cambios: unknown }): CatalogoHistory {
  const change = record(row.cambios)
  const nested = record(change.precioSinIva ?? change.precio_sin_iva)
  const before = record(change.antes ?? change.anterior ?? change.old)
  const after = record(change.despues ?? change.nuevo ?? change.new)
  const antes = catalogoNumber(nested.antes ?? nested.anterior ?? nested.old ?? before.precioSinIva ?? before.precio_sin_iva)
  const despues = catalogoNumber(nested.despues ?? nested.nuevo ?? nested.new ?? after.precioSinIva ?? after.precio_sin_iva)
  return { id: row.id, fecha: row.fecha, accion: row.accion, antes, despues, nota: antes === null || despues === null ? 'El registro no contiene ambos precios; no se reconstruyen.' : 'Precio sin IVA documentado en el historial.' }
}
/** Private reader evidence only: never include these fields in API/Excel DTOs. */
export type CatalogoIdentityInput = {
  facturaId: unknown; facturaIspId: unknown; serieFactura: unknown; numeroDocumento: unknown;
  clientCodeOrigin: unknown; clientCode: unknown; codigoCliente: unknown; codigoClienteFactura: unknown;
  cif: unknown; nifCifFactura: unknown;
}
/** No cast, trim, normalization, numeric client IDs, NIF fallback or fiscal-only matching.
 * Fiscal syntax is plausibility, not certification by AEAT or independent identity evidence.
 * Only the invoice PK/FK are checked as IDs; they never identify the client code namespace.
 */
export function catalogoIdentity(input: CatalogoIdentityInput): { facturaIsp: boolean; identidadExacta: boolean; motivo: string } {
  const nonempty = (v: unknown): v is string => typeof v === 'string' && /\S/u.test(v)
  const pending = (motivo: string, facturaIsp = true) => ({ facturaIsp, identidadExacta: false, motivo })
  if (input.facturaId == null || input.facturaIspId == null || input.facturaId !== input.facturaIspId) {
    return pending('Falta la factura ISP fuente enlazada por f.id = l.factura_isp_id.', false)
  }
  if (!nonempty(input.serieFactura) || !nonempty(input.numeroDocumento)) {
    return pending('La factura ISP fuente no tiene serie y número documentados.', false)
  }
  if (input.clientCodeOrigin !== 'ISP CSV por código de contrato') {
    return pending('Origen del código de cliente no acreditado: se exige ISP CSV por código de contrato en el mismo namespace.')
  }
  if (!nonempty(input.clientCode) || !nonempty(input.codigoCliente)) {
    return pending('Faltan ambos aliases nativos clientCode/codigoCliente como strings no vacíos.')
  }
  if (input.clientCode !== input.codigoCliente) return pending('Los aliases nativos clientCode/codigoCliente son contradictorios.')
  if (!nonempty(input.codigoClienteFactura) || input.clientCode !== input.codigoClienteFactura) {
    return pending('El código nativo no coincide literalmente con f.codigo_cliente; no se normalizan códigos ni se usan IDs de cliente.')
  }
  // Explicit native cif only, including Spanish personal fiscal formats when stored in that field.
  const spanishFiscal = /^(?:[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]|\d{8}[TRWAGMYFPDXBNJZSQVHLCKE]|[XYZ]\d{7}[TRWAGMYFPDXBNJZSQVHLCKE]|[KLM]\d{7}[A-J])$/
  if (!nonempty(input.cif) || !nonempty(input.nifCifFactura) || !spanishFiscal.test(input.cif) || !spanishFiscal.test(input.nifCifFactura)) {
    return pending('Falta CIF nativo o f.nif_cif con formato fiscal español plausible; no se sustituye por un NIF aislado.')
  }
  if (input.cif !== input.nifCifFactura) return pending('El CIF nativo y f.nif_cif son fiscalmente distintos en su literal exacto.')
  return { facturaIsp: true, identidadExacta: true, motivo: 'Identidad condicional acreditada por factura fuente documentada, origen ISP CSV, ambos códigos nativos y fiscal literal exacto.' }
}
export type CatalogoComparisonInput = {
  base: unknown; cantidad: unknown; periodMonths: unknown; desde: string | null; hasta: string | null;
  tarifa: Pick<CatalogoTarifa, 'venta' | 'precioPeriodo' | 'periodicidad' | 'fechaInicio' | 'fechaFin' | 'updatedAt'>;
  contratoInicio: string | null; contratoBaja: string | null; facturaIsp: boolean;
  identidadExacta: boolean; tarifaLineaExacta: boolean; prorrateado: boolean; descuento: unknown;
  motivoAliases?: string | null;
}
export type CatalogoComparison = { estado: 'COINCIDE' | 'DIFERENCIA' | 'POR_REVISAR'; motivo: string; precioUnitario: number | null; precioCatalogo: number | null; diferencia: number | null }
function date(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) return null
  const parsed = new Date(value.slice(0, 10) + 'T00:00:00Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value.slice(0, 10) ? parsed : null
}
/** Compares a documented net service line per unit for one full billing period, never invoice totals. */
export function compareCatalogoLine(input: CatalogoComparisonInput): CatalogoComparison {
  const pending = (motivo: string): CatalogoComparison => ({ estado: 'POR_REVISAR', motivo, precioUnitario: null, precioCatalogo: null, diferencia: null })
  if (!input.facturaIsp) return pending('Falta una factura ISP fuente enlazada y documentada con serie y número.')
  if (!input.identidadExacta) return pending('Falta una identidad inequívoca de cliente entre contrato nativo y factura fuente.')
  if (!input.tarifaLineaExacta) return pending('La tarifa de línea está ausente, es contradictoria o no coincide con la tarifa nativa exacta.')
  if (input.motivoAliases) return pending(input.motivoAliases)
  const cantidad = catalogoNumber(input.cantidad), base = catalogoNumber(input.base), months = catalogoNumber(input.periodMonths)
  if (cantidad === null || cantidad <= 0 || base === null || base < 0) return pending('Falta cantidad positiva o importe neto de línea comparable.')
  if (!months || ![1, 2, 3, 6, 12].includes(months) || months !== input.tarifa.periodicidad) return pending('Periodicidad ausente o distinta de la tarifa.')
  const desde = date(input.desde), hasta = date(input.hasta)
  if (!desde || !hasta || desde > hasta) return pending('Faltan fechas de servicio completas.')
  // A complete period starts on day 1 and ends on the last day after N calendar months.
  const end = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth() + months, 0))
  if (desde.getUTCDate() !== 1 || hasta.getTime() !== end.getTime() || input.prorrateado) return pending('Periodo parcial o prorrateado; revisión manual.')
  const descuento = catalogoNumber(input.descuento)
  if (input.descuento !== null && input.descuento !== undefined && (descuento === null || descuento !== 0)) return pending('Descuento no homogéneo con el precio de catálogo.')
  const update = date(input.tarifa.updatedAt), start = date(input.tarifa.fechaInicio), finish = date(input.tarifa.fechaFin)
  // Current price is not evidence of a past effective price; absence of evidence must not become a false discrepancy.
  if (!update || desde < update || (start && desde < start) || (finish && hasta > finish)) return pending('No está acreditada la vigencia de este precio durante todo el servicio.')
  const cStart = date(input.contratoInicio), cEnd = date(input.contratoBaja)
  if (!cStart || desde < cStart || (cEnd && hasta >= cEnd)) return pending('Alta o baja contractual afecta al periodo; revisar fechas.')
  const expected = input.tarifa.precioPeriodo ?? (months === 1 ? input.tarifa.venta : null)
  if (expected === null || expected < 0) return pending('Falta un precio documentado para este periodo.')
  const unit = base / cantidad, difference = catalogoRound(unit - expected)
  return { estado: Math.abs(unit - expected) < 0.005 ? 'COINCIDE' : 'DIFERENCIA', motivo: 'Importe neto de línea dividido por cantidad; mismo periodo completo y precio vigente.', precioUnitario: catalogoRound(unit), precioCatalogo: expected, diferencia: difference }
}
export type CatalogoClient = { id: number; contratoIspId: number; clienteId: string; cliente: string | null; precioContrato: number | null; inicio: string | null; baja: string | null; codigoRentabilidad: string | null; estado: string }
export type CatalogoBilled = CatalogoComparison & { id: string; contrato: string; fecha: string; mes: string; concepto: string | null; base: number | null; cantidad: number | null; desde: string | null; hasta: string | null; factura: string | null; identidadCliente: boolean }
export type CatalogoDetail = { tarifa: CatalogoTarifa; tipo: CatalogoFilters['detalle']; page: number; pages: number; total: number; clientes: CatalogoClient[]; historial: CatalogoHistory[]; facturacion: CatalogoBilled[] }
