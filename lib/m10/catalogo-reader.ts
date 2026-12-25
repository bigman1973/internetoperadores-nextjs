import { Prisma } from '@prisma/client'
import {
  CATALOGO_EXPORT_LIMIT, catalogoAliases, catalogoHistory, catalogoIdentity, catalogoMargin, catalogoNumber, compareCatalogoLine,
  type CatalogoDetail, type CatalogoFilters, type CatalogoResult, type CatalogoScenario, type CatalogoTarifa,
} from './catalogo'
import { M10Error } from './runtime'

type Tx = Pick<Prisma.TransactionClient, '$queryRaw'>
const iso = (v: unknown): string | null => v == null ? null : v instanceof Date ? v.toISOString() : String(v)
const exactAlias = Prisma.sql`cs.tarifa <> '' AND (cs.tarifa = t.nombre OR cs.tarifa = t.nombre_comercial)`
// Global uniqueness is intentional: filtering the catalogue must never disambiguate a contract.
const uniqueAlias = Prisma.sql`(SELECT count(*) FROM tarifas all_t WHERE all_t.nombre = cs.tarifa OR all_t.nombre_comercial = cs.tarifa) = 1`
const nativeAlias = Prisma.sql`native.tarifa <> '' AND (native.tarifa = t.nombre OR native.tarifa = t.nombre_comercial)
  AND (SELECT count(*) FROM tarifas all_t WHERE all_t.nombre = native.tarifa OR all_t.nombre_comercial = native.tarifa) = 1`
// Rebuilt inside this RO request, not cached. UNION counts each tariff once even
// when both names coincide; all tariffs participate, including filtered-out ones.
const nativeAliases = Prisma.sql`aliases AS MATERIALIZED (
  SELECT all_t.id, all_t.nombre AS alias FROM tarifas all_t WHERE all_t.nombre <> ''
  UNION
  SELECT all_t.id, all_t.nombre_comercial AS alias FROM tarifas all_t WHERE all_t.nombre_comercial <> ''
), alias_counts AS MATERIALIZED (
  SELECT alias, count(*)::int AS n FROM aliases GROUP BY alias
)`
// Pick the latest version BEFORE validating evidence; never fall back to an older matching payload.
const versions = Prisma.sql`rv AS (
  SELECT DISTINCT ON (stable_key) stable_key, contrato_servicio_id, payload
  FROM rentabilidad_versiones WHERE kind = 'contract'
  ORDER BY stable_key, version DESC
), native AS (
  SELECT rv.*, COALESCE(payload->>'tariff', payload->>'tarifa') AS tarifa
  FROM rv WHERE stable_key <> ''
    AND (payload->>'codigoContratoIsp' = stable_key OR payload->>'contractCode' = stable_key)
    AND (payload->>'codigoContratoIsp' IS NULL OR payload->>'codigoContratoIsp' = stable_key)
    AND (payload->>'contractCode' IS NULL OR payload->>'contractCode' = stable_key)
    AND (payload->>'tariff' IS NULL OR payload->>'tarifa' IS NULL OR payload->>'tariff' = payload->>'tarifa')
)`
const localVersions = Prisma.sql`${versions}, links AS (
  SELECT contrato_servicio_id, min(stable_key) AS code, count(*)::int AS n
  FROM native WHERE contrato_servicio_id IS NOT NULL GROUP BY contrato_servicio_id
)`
function where(f: CatalogoFilters): Prisma.Sql {
  const clauses: Prisma.Sql[] = [Prisma.sql`true`]
  if (f.q) clauses.push(Prisma.sql`(strpos(lower(t.nombre), lower(${f.q})) > 0 OR strpos(lower(COALESCE(t.nombre_comercial, '')), lower(${f.q})) > 0 OR strpos(lower(COALESCE(t.isp_gestion_id, '')), lower(${f.q})) > 0)`)
  if (f.categoria) clauses.push(Prisma.sql`t.categoria = ${f.categoria}`)
  if (f.estado !== 'todas') clauses.push(Prisma.sql`t.activa = ${f.estado === 'activas'}`)
  if (f.coste !== 'todos') clauses.push(f.coste === 'sin' ? Prisma.sql`t.coste_operador IS NULL` : Prisma.sql`t.coste_operador IS NOT NULL`)
  if (f.tarifaId !== null) clauses.push(Prisma.sql`t.id = ${f.tarifaId}`)
  return Prisma.join(clauses, ' AND ')
}
const columns = Prisma.sql`t.id, t.nombre, t.nombre_comercial AS "nombreComercial", t.categoria, t.tipo_cliente AS "tipoCliente",
  t.activa, t.isp_gestion_id AS "ispGestionId", t.precio_sin_iva::text AS venta, t.coste_operador::text AS coste,
  t.tipo_periodicidad AS periodicidad, t.precio_periodo::text AS "precioPeriodo",
  t.fecha_inicio AS "fechaInicio", t.fecha_fin AS "fechaFin", t.updated_at AS "updatedAt",
  (SELECT count(*)::int FROM contratos_servicio cs WHERE cs.activo AND ${exactAlias} AND ${uniqueAlias}) AS contratos,
  (SELECT count(DISTINCT cs.cliente_id)::int FROM contratos_servicio cs WHERE cs.activo AND ${exactAlias} AND ${uniqueAlias}) AS clientes,
  (SELECT count(*)::int FROM contratos_servicio cs WHERE cs.activo AND ${exactAlias} AND NOT (${uniqueAlias})) AS ambiguos`
function tariff(row: any): CatalogoTarifa {
  const venta = catalogoNumber(row.venta), coste = catalogoNumber(row.coste), margin = catalogoMargin(venta, coste)
  return {
    id: row.id, nombre: row.nombre, nombreComercial: row.nombreComercial, categoria: row.categoria, tipoCliente: row.tipoCliente,
    activa: row.activa, ispGestionId: row.ispGestionId, venta, coste, margen: margin.euros, margenPct: margin.pct,
    periodicidad: row.periodicidad, precioPeriodo: catalogoNumber(row.precioPeriodo), fechaInicio: iso(row.fechaInicio), fechaFin: iso(row.fechaFin),
    updatedAt: iso(row.updatedAt)!, contratos: Number(row.contratos), clientes: Number(row.clientes), ambiguos: Number(row.ambiguos),
    contratosNativos: null, proveedores: [], precio2027: null, propuestaMin: null, propuestaMax: null, propuestas: 0,
  }
}
/** Schema discovery is bounded and precedes optional reads: missing optional tables do not abort the RO transaction. */
export async function readCatalogoSources(tx: Tx) {
  const rows = await tx.$queryRaw<Array<{ versiones: boolean; lineas: boolean; escenarios: boolean }>>(Prisma.sql`
    SELECT to_regclass('public.rentabilidad_versiones') IS NOT NULL AS versiones,
      to_regclass('public.rentabilidad_lineas') IS NOT NULL AS lineas,
      to_regclass('public.area2_subida_escenarios') IS NOT NULL AS escenarios LIMIT 1`)
  return rows[0] ?? { versiones: false, lineas: false, escenarios: false }
}
type Sources = Awaited<ReturnType<typeof readCatalogoSources>>
export async function readCatalogoScenario(tx: Tx, sources: Sources): Promise<CatalogoScenario> {
  if (!sources.escenarios) return null
  const rows = await tx.$queryRaw<Array<{ id: string; nombre: string; fechaEfecto: string }>>(Prisma.sql`
    SELECT id, nombre, fecha_efecto::text AS "fechaEfecto" FROM area2_subida_escenarios
    WHERE estado_aprobacion = 'APROBADO' AND fecha_efecto >= '2027-01-01'::date AND fecha_efecto < '2028-01-01'::date
      AND resultado IS NOT NULL
    ORDER BY aprobado_at DESC NULLS LAST, id DESC LIMIT 1`)
  return rows[0] ? { ...rows[0], estado: 'APROBADO' } : null
}
async function enrich(tx: Tx, items: CatalogoTarifa[], sources: Sources, scenario: CatalogoScenario) {
  if (!items.length || !sources.versiones) return
  // The existing simulator freezes only approved results. Draft percentages are NOT a stored tariff price.
  const proposal = scenario ? Prisma.sql`LEFT JOIN LATERAL (
    SELECT count(*)::int AS n, min(CASE WHEN (x->>'precioNuevoMes') ~ '^[0-9]+([.][0-9]+)?$' THEN (x->>'precioNuevoMes')::numeric END) AS price
    FROM area2_subida_escenarios e,
      jsonb_array_elements(CASE WHEN jsonb_typeof(e.resultado->'precios') = 'array' THEN e.resultado->'precios' ELSE '[]'::jsonb END) x
    WHERE e.id = ${scenario.id} AND x->>'contrato' = native.stable_key AND x->>'tarifa' = native.tarifa
  ) p ON true` : Prisma.sql`LEFT JOIN LATERAL (SELECT 0::int AS n, NULL::numeric AS price LIMIT 1) p ON true`
  const rows = await tx.$queryRaw<any[]>(Prisma.sql`WITH ${versions}, ${nativeAliases}, catalogo_native AS MATERIALIZED (
      SELECT native.stable_key, native.tarifa,
        COALESCE(NULLIF(native.payload->>'provider', ''), NULLIF(native.payload->>'proveedor', '')) AS proveedor
      FROM native
    )
    SELECT t.id, count(*)::int AS "contratosNativos",
      array_remove(array_agg(DISTINCT native.proveedor), NULL) AS proveedores,
      min(p.price) FILTER (WHERE p.n = 1) AS minimo, max(p.price) FILTER (WHERE p.n = 1) AS maximo,
      count(p.price) FILTER (WHERE p.n = 1)::int AS propuestas
    FROM tarifas t JOIN aliases ON aliases.id = t.id
      JOIN alias_counts ON alias_counts.alias = aliases.alias AND alias_counts.n = 1
      JOIN catalogo_native AS native ON native.tarifa = aliases.alias ${proposal}
    WHERE t.id IN (${Prisma.join(items.map(t => t.id))}) GROUP BY t.id ORDER BY t.id LIMIT ${items.length}`)
  for (const item of items) {
    item.contratosNativos = 0
    const row = rows.find(r => r.id === item.id)
    if (!row) continue
    item.contratosNativos = Number(row.contratosNativos)
    item.proveedores = row.proveedores ?? []
    item.propuestaMin = catalogoNumber(row.minimo)
    item.propuestaMax = catalogoNumber(row.maximo)
    item.propuestas = Number(row.propuestas)
    item.precio2027 = scenario && item.contratosNativos > 0 && item.propuestas === item.contratosNativos && item.propuestaMin === item.propuestaMax ? item.propuestaMin : null
  }
}
/** Caller owns a single m10Read RR/RO transaction, including all export pages. */
async function readCatalogoPage(tx: Tx, filters: CatalogoFilters, escenario: CatalogoScenario,
  metadata?: Pick<CatalogoResult, 'resumen' | 'categorias'>): Promise<CatalogoResult> {
  let total: number
  if (metadata) {
    // Reuse business metadata only within this export's RR/RO snapshot, never its total or authority.
    const totals = await tx.$queryRaw<any[]>(Prisma.sql`SELECT count(*)::int AS total FROM tarifas t WHERE ${where(filters)} LIMIT 1`)
    total = Number(totals[0]?.total ?? 0)
  } else {
    const rows = await tx.$queryRaw<Array<{ total: number; globalTotal: number; activas: number; sinCoste: number; categorias: string[] }>>(Prisma.sql`
      SELECT count(*) FILTER (WHERE ${where(filters)})::int AS total, count(*)::int AS "globalTotal",
        count(*) FILTER (WHERE t.activa)::int AS activas, count(*) FILTER (WHERE t.coste_operador IS NULL)::int AS "sinCoste",
        ARRAY(SELECT DISTINCT categoria FROM tarifas ORDER BY categoria LIMIT 501) AS categorias FROM tarifas t LIMIT 1`)
    const row = rows[0]
    total = Number(row?.total ?? 0)
    metadata = { resumen: { total: row?.globalTotal ?? 0, activas: row?.activas ?? 0, sinCoste: row?.sinCoste ?? 0 }, categorias: row?.categorias ?? [] }
    if (metadata.categorias.length > 500) throw new M10Error('CATALOGO_CATEGORIES_LIMIT', 409, 'Hay demasiadas categorías; revisa las fuentes.')
  }
  const raw = await tx.$queryRaw<any[]>(Prisma.sql`SELECT ${columns} FROM tarifas t
    WHERE ${where(filters)} ORDER BY t.nombre ASC, t.id ASC LIMIT ${filters.pageSize} OFFSET ${(filters.page - 1) * filters.pageSize}`)
  const items = raw.map(tariff)
  return { items, total, page: filters.page, pageSize: filters.pageSize, pages: Math.max(1, Math.ceil(total / filters.pageSize)), resumen: metadata.resumen, categorias: metadata.categorias, escenario, mes: filters.mes }
}
export async function readCatalogo(tx: Tx, filters: CatalogoFilters, context?: { sources: Sources; scenario: CatalogoScenario }): Promise<CatalogoResult> {
  const sources = context?.sources ?? await readCatalogoSources(tx)
  const escenario = context ? context.scenario : await readCatalogoScenario(tx, sources)
  const result = await readCatalogoPage(tx, filters, escenario)
  const items = result.items
  await enrich(tx, items, sources, escenario)
  return result
}
export async function readCatalogoExport(tx: Tx, filters: CatalogoFilters) {
  const sources = await readCatalogoSources(tx), scenario = await readCatalogoScenario(tx, sources)
  const fixed = { ...filters, tarifaId: null, page: 1, pageSize: 100 }
  const first = await readCatalogoPage(tx, fixed, scenario)
  if (first.total > CATALOGO_EXPORT_LIMIT) throw new M10Error('CATALOGO_EXPORT_LIMIT', 422, `La exportación admite hasta ${CATALOGO_EXPORT_LIMIT} tarifas. Acota los filtros.`)
  const items = [...first.items]
  for (let page = 2; page <= first.pages; page++) {
    const result = await readCatalogoPage(tx, { ...fixed, page }, scenario, first)
    if (result.total !== first.total) throw new M10Error('CATALOGO_SNAPSHOT_CHANGED', 409, 'Reintenta la exportación.')
    items.push(...result.items)
  }
  if (items.length !== first.total || new Set(items.map(t => t.id)).size !== first.total) throw new M10Error('CATALOGO_EXPORT_INCOMPLETE', 409, 'No se pudo completar la exportación. Reintenta.')
  await enrich(tx, items, sources, scenario)
  return { ...first, items, page: 1, pageSize: items.length, pages: 1 }
}

export async function readCatalogoDetail(tx: Tx, filters: CatalogoFilters): Promise<CatalogoDetail> {
  if (!filters.tarifaId) throw new M10Error('CATALOGO_ID_REQUIRED', 400, 'Selecciona una tarifa.')
  const sources = await readCatalogoSources(tx)
  const catalog = await readCatalogo(tx, { ...filters, q: '', categoria: '', estado: 'todas', coste: 'todos', page: 1 }, { sources, scenario: await readCatalogoScenario(tx, sources) })
  const item = catalog.items[0]
  if (!item) throw new M10Error('CATALOGO_NOT_FOUND', 404, 'La tarifa no está disponible.')
  const pageSize = 20, offset = (filters.detallePage - 1) * pageSize
  const result: CatalogoDetail = { tarifa: item, tipo: filters.detalle, page: filters.detallePage, pages: 1, total: 0, clientes: [], historial: [], facturacion: [] }
  if (filters.detalle === 'historial') {
    const counts = await tx.$queryRaw<any[]>(Prisma.sql`SELECT count(*)::int AS n FROM historial_cambios WHERE tarifa_id = ${item.id} LIMIT 1`)
    const rows = await tx.$queryRaw<any[]>(Prisma.sql`SELECT id, created_at AS fecha, accion, cambios FROM historial_cambios
      WHERE tarifa_id = ${item.id} ORDER BY created_at DESC, id DESC LIMIT ${pageSize} OFFSET ${offset}`)
    result.total = Number(counts[0]?.n ?? 0)
    result.historial = rows.map(r => catalogoHistory({ ...r, fecha: iso(r.fecha)! }))
  } else if (filters.detalle === 'clientes') {
    const counts = await tx.$queryRaw<any[]>(Prisma.sql`SELECT count(*)::int AS n FROM tarifas t JOIN contratos_servicio cs ON ${exactAlias} WHERE t.id = ${item.id} AND cs.activo LIMIT 1`)
    const linkJoin = sources.versiones ? Prisma.sql`LEFT JOIN links ON links.contrato_servicio_id = cs.id` : Prisma.sql``
    const code = sources.versiones ? Prisma.sql`CASE WHEN links.n = 1 THEN links.code ELSE NULL END` : Prisma.sql`NULL::text`
    const rows = await tx.$queryRaw<any[]>(Prisma.sql`${sources.versiones ? Prisma.sql`WITH ${localVersions}` : Prisma.sql``}
      SELECT cs.id, cs.isp_gestion_contrato_id AS "contratoIspId", cs.cliente_id AS "clienteId", cs.precio::text AS "precioContrato",
        cs.fecha_inicio AS inicio, cs.fecha_baja AS baja, ${uniqueAlias} AS exacta,
        (SELECT CASE WHEN count(*) = 1 THEN min(cw.nombre) ELSE NULL END FROM clientes_web cw WHERE cw.cliente_id_isp = cs.cliente_id) AS cliente,
        ${code} AS "codigoRentabilidad"
      FROM tarifas t JOIN contratos_servicio cs ON ${exactAlias} ${linkJoin}
      WHERE t.id = ${item.id} AND cs.activo ORDER BY cs.cliente_id, cs.id LIMIT ${pageSize} OFFSET ${offset}`)
    result.total = Number(counts[0]?.n ?? 0)
    result.clientes = rows.map(r => ({ id: r.id, contratoIspId: r.contratoIspId, clienteId: r.clienteId, cliente: r.cliente,
      precioContrato: catalogoNumber(r.precioContrato), inicio: iso(r.inicio), baja: iso(r.baja), codigoRentabilidad: r.codigoRentabilidad,
      estado: r.exacta && r.cliente ? 'Relación local exacta y única' : 'Por revisar: tarifa o cliente local sin identidad única' }))
  } else if (sources.versiones && sources.lineas) {
    const from = Prisma.sql`FROM tarifas t JOIN native ON ${nativeAlias}
      JOIN rentabilidad_lineas l ON l.codigo_contrato_isp = native.stable_key
      LEFT JOIN facturas f ON f.id = l.factura_isp_id
      WHERE t.id = ${item.id} AND l.mes_servicio = ${filters.mes}`
    const counts = await tx.$queryRaw<any[]>(Prisma.sql`WITH ${versions} SELECT count(*)::int AS n ${from} LIMIT 1`)
    // Private evidence is selected, never spread into the response. JSON -> preserves native
    // types: ->> would turn numeric client codes into strings and fabricate string evidence.
    // The LEFT JOIN and all row gates stay unchanged: unaccredited real lines remain visible.
    const rows = await tx.$queryRaw<any[]>(Prisma.sql`WITH ${versions}
      SELECT l.id, l.codigo_contrato_isp AS contrato, l.fecha_fuente AS fecha, l.mes_servicio AS mes,
        l.importe_base_decimal AS base, f.id AS "facturaId", l.factura_isp_id AS "facturaIspId",
        f.serie_factura || '-' || f.numero_documento AS factura,
        f.serie_factura AS "serieFactura", f.numero_documento AS "numeroDocumento",
        f.codigo_cliente AS "codigoClienteFactura", f.nif_cif AS "nifCifFactura",
        native.payload->'clientCodeOrigin' AS "clientCodeOrigin", native.payload->'clientCode' AS "clientCode",
        native.payload->'codigoCliente' AS "codigoCliente", native.payload->'cif' AS cif,
        native.payload->'startDate' AS "contratoInicio", native.payload->'fechaAlta' AS "contratoFechaAlta", native.payload->'fechaInicio' AS "contratoFechaInicio",
        native.payload->'endDate' AS "contratoBaja", native.payload->'fechaBaja' AS "contratoFechaBaja", native.payload->'fechaFin' AS "contratoFechaFin",
        native.tarifa AS "tarifaNativa",
        COALESCE(l.payload->>'concepto', l.payload->>'concept') AS concepto,
        COALESCE(l.payload->>'tarifa', l.payload->>'tariff') AS "tarifaLinea",
        (l.payload->>'tarifa' IS NULL OR l.payload->>'tariff' IS NULL OR l.payload->>'tarifa' = l.payload->>'tariff') AS "aliasLineaCoherentes",
        l.payload->'cantidad' AS cantidad, l.payload->'quantity' AS quantity,
        l.payload->'periodMonths' AS "periodMonths", l.payload->'periodicityMonths' AS "periodicityMonths", l.payload->'periodicidadMeses' AS "periodicidadMeses",
        l.payload->'periodStart' AS desde, l.payload->'serviceStart' AS "serviceStart", l.payload->'fechaInicioServicio' AS "fechaInicioServicio",
        l.payload->'periodEnd' AS hasta, l.payload->'serviceEnd' AS "serviceEnd", l.payload->'fechaFinServicio' AS "fechaFinServicio",
        l.payload->'prorrateado' AS prorrateado, l.payload->'prorated' AS prorated,
        l.payload->'descuento' AS descuento, l.payload->'discount' AS discount
      ${from} ORDER BY l.fecha_fuente DESC, l.id DESC LIMIT ${pageSize} OFFSET ${offset}`)
    result.total = Number(counts[0]?.n ?? 0)
    result.facturacion = rows.map(r => {
      const identity = catalogoIdentity({ facturaId: r.facturaId, facturaIspId: r.facturaIspId, serieFactura: r.serieFactura, numeroDocumento: r.numeroDocumento,
        clientCodeOrigin: r.clientCodeOrigin, clientCode: r.clientCode, codigoCliente: r.codigoCliente, codigoClienteFactura: r.codigoClienteFactura,
        cif: r.cif, nifCifFactura: r.nifCifFactura })
      // Select only whitelisted scalar fields, never a complete (possibly PII-bearing) payload.
      // Check every alternative before choosing; even apparently equivalent mixed types fail closed.
      const cantidad = catalogoAliases([r.cantidad, r.quantity], 'cantidad/quantity', ['string', 'number'])
      const months = catalogoAliases([r.periodMonths, r.periodicityMonths, r.periodicidadMeses], 'periodMonths/periodicityMonths/periodicidadMeses', ['string', 'number'])
      const start = catalogoAliases([r.desde, r.serviceStart, r.fechaInicioServicio], 'periodStart/serviceStart/fechaInicioServicio', ['string'])
      const end = catalogoAliases([r.hasta, r.serviceEnd, r.fechaFinServicio], 'periodEnd/serviceEnd/fechaFinServicio', ['string'])
      const prorated = catalogoAliases([r.prorrateado, r.prorated], 'prorrateado/prorated')
      const discount = catalogoAliases([r.descuento, r.discount], 'descuento/discount', ['string', 'number'])
      const contractStart = catalogoAliases([r.contratoInicio, r.contratoFechaAlta, r.contratoFechaInicio], 'startDate/fechaAlta/fechaInicio', ['string'])
      const contractEnd = catalogoAliases([r.contratoBaja, r.contratoFechaBaja, r.contratoFechaFin], 'endDate/fechaBaja/fechaFin', ['string'])
      const motivoAliases = [cantidad, months, start, end, prorated, discount, contractStart, contractEnd].find(a => a.motivo !== null)?.motivo
      const desde = typeof start.value === 'string' ? start.value : null, hasta = typeof end.value === 'string' ? end.value : null
      const comparison = compareCatalogoLine({ base: r.base, cantidad: cantidad.value, periodMonths: months.value, desde, hasta,
        tarifa: item, contratoInicio: typeof contractStart.value === 'string' ? contractStart.value : null,
        contratoBaja: typeof contractEnd.value === 'string' ? contractEnd.value : null, facturaIsp: identity.facturaIsp,
        identidadExacta: identity.identidadExacta,
        tarifaLineaExacta: r.aliasLineaCoherentes === true && typeof r.tarifaLinea === 'string' && r.tarifaLinea !== '' && r.tarifaLinea === r.tarifaNativa,
        prorrateado: prorated.value != null && prorated.value !== false && prorated.value !== 0 && prorated.value !== 'false' && prorated.value !== '0',
        descuento: discount.value, motivoAliases })
      return { id: r.id, contrato: r.contrato, fecha: iso(r.fecha)!, mes: r.mes, concepto: r.concepto,
        base: catalogoNumber(r.base), cantidad: catalogoNumber(cantidad.value), desde, hasta, factura: r.factura,
        identidadCliente: identity.identidadExacta, ...comparison,
        motivo: identity.identidadExacta ? comparison.motivo : identity.motivo }
    })
  }
  result.pages = Math.max(1, Math.ceil(result.total / pageSize))
  return result
}
