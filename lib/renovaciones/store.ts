import { centimos, construirAvisos, fechaMadrid, fechaValida, normalizar, sumarMeses, type EvidenciaFactura, type RenovacionesDTO } from './core'
import { construirInventario, type ContratoOrigen, type ContratoProyeccion } from './inventario'
import { evidenciaManualFactura, periodoExplicito } from './evidence'
import { leerInventarioZoom } from './zoom'
export type RenovacionesQuery = (sql: string, args?: unknown[]) => Promise<Record<string, any>[]>
const PAGE = 500
async function paginas(query: RenovacionesQuery, sql: string, args: unknown[] = []): Promise<Record<string, any>[]> {
  const rows: Record<string, any>[] = []
  for (let offset = 0; offset < 50000; offset += PAGE) {
    const page = await query(`${sql} LIMIT ${PAGE} OFFSET ${offset}`, args)
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
  throw Error('INVENTARIO_INCOMPLETO')
}
const dia = (v: unknown) => fechaValida(v instanceof Date ? v : typeof v === 'string' ? v.slice(0, 10) : null)
export function renovacionesProduccion(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  try {
    const url = new URL(env.DATABASE_URL || '')
    return env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === 'main'
      && (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'production')
      && env.FINANCE_STAGING_SANDBOX !== '1'
      && ['postgres:', 'postgresql:'].includes(url.protocol)
      && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/railway' && decodeURIComponent(url.username) === 'postgres'
  } catch { return false }
}
/** No importa el transporte ISP ni sincronizadores. Todas las consultas son SELECT, con LIMIT explícito. */
export async function leerFuentesRenovaciones(query: RenovacionesQuery, fecha = fechaMadrid()): Promise<RenovacionesDTO> {
  if (!fechaValida(fecha)) throw Error('FECHA_INVALIDA')
  const identity = await query("SELECT current_database() AS db, current_user AS usr, current_setting('transaction_read_only') AS ro LIMIT 1")
  if (identity.length !== 1 || identity[0].db !== 'railway' || identity[0].usr !== 'postgres' || identity[0].ro !== 'on') throw Error('PRODUCTION_REQUERIDO')
  const tables = await query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name LIMIT 10", [['contratos_servicio', 'clientes_web', 'area1_isp_contratos', 'area1_isp_clientes', 'rentabilidad_snapshots', 'rentabilidad_versiones', 'rentabilidad_lineas', 'facturas', 'facturas_emitidas']])
  const existe = (table: string) => tables.some(t => t.table_name === table), notas: string[] = [], fuentes: string[] = []
  if (!existe('contratos_servicio') || !existe('clientes_web')) throw Error('CONTRATOS_NO_DISPONIBLES')
  const native = await paginas(query, `SELECT cs.isp_gestion_contrato_id::text AS contrato, cs.cliente_id AS cliente_clave,
    coalesce(cw.nombre, 'Cliente ISP ' || cs.cliente_id) AS cliente, coalesce(cw.nif, cw.cif) AS nif,
    cs.titulo AS producto, cs.tarifa, cs.precio::text AS venta, cs.fecha_inicio::date::text AS inicio,
    cs.fecha_baja::date::text AS fin, cs.concepto_facturacion AS concepto
    FROM contratos_servicio cs LEFT JOIN clientes_web cw ON cw.cliente_id_isp=cs.cliente_id
    WHERE cs.activo=true ORDER BY cs.isp_gestion_contrato_id, cs.id`)
  fuentes.push('Contratos ISP guardados en el panel')
  const contratos: ContratoOrigen[] = native.map(c => ({ id: c.contrato, contrato: c.contrato, cliente: c.cliente, clienteClave: c.cliente_clave, nif: c.nif, producto: c.producto || c.tarifa || 'Servicio sin nombre', proveedor: null, inicio: dia(c.inicio), fin: dia(c.fin), periodicidad: null, concepto: c.concepto, cantidad: null, venta: c.venta, fuente: 'Contrato ISP guardado en el panel' }))
  if (existe('area1_isp_contratos') && existe('area1_isp_clientes')) {
    const rows = await paginas(query, `SELECT c.isp_contrato_id::text AS contrato,c.cliente_nombre_fichero AS cliente,
      cl.codigo AS codigo_cliente,cw.cliente_id_isp AS cliente_clave,c.doc_normalizado AS nif,c.descripcion,c.tarifa,
      c.importe_sin_iva::text AS venta,c.fecha_alta::text AS inicio,c.fecha_baja::text AS fin,c.periodicidad,c.proveedor
      FROM area1_isp_contratos c LEFT JOIN area1_isp_clientes cl ON cl.id=c.isp_cliente_row_id
      LEFT JOIN clientes_web cw ON cw.id=cl.cliente_web_id
      WHERE c.activo=true AND c.presente_en_ultimo_fichero=true ORDER BY c.isp_contrato_id,c.id`)
    for (const c of rows) {
      const idx = contratos.findIndex(x => x.contrato === c.contrato), old = idx >= 0 ? contratos[idx] : null
      const key = c.cliente_clave || old?.clienteClave || null
      const same = !old || ((!c.cliente_clave || !old.clienteClave || c.cliente_clave === old.clienteClave) && (!c.nif || !old.nif || String(c.nif).replace(/[^A-Z0-9]/gi, '').toUpperCase() === String(old.nif).replace(/[^A-Z0-9]/gi, '').toUpperCase()))
      if (!same) throw Error('CONTRATO_CLIENTE_CONFLICTO')
      const picked: ContratoOrigen = { id: c.contrato, contrato: c.contrato, cliente: c.cliente || old?.cliente || 'Cliente sin nombre', clienteClave: key, nif: c.nif || old?.nif || null, producto: c.descripcion || c.tarifa || old?.producto || 'Servicio sin nombre', proveedor: c.proveedor, inicio: dia(c.inicio) || old?.inicio || null, fin: dia(c.fin), periodicidad: c.periodicidad, concepto: old?.concepto || null, cantidad: null, venta: c.venta ?? old?.venta ?? null, fuente: 'Último inventario ISP importado en el panel' }
      if (idx >= 0) contratos[idx] = picked; else contratos.push(picked)
    }
    fuentes.push('Último inventario ISP importado')
  } else notas.push('El inventario ISP adicional no está disponible; se leen los contratos ya guardados.')
  const proyecciones: ContratoProyeccion[] = []
  if (existe('rentabilidad_snapshots')) {
    const snaps = await query("SELECT id,month,version FROM rentabilidad_snapshots WHERE kind='PROYECCION' AND month <= $1 ORDER BY month DESC,version DESC LIMIT 1", [fecha.slice(0, 7)])
    if (snaps.length === 1) {
      const rows = await paginas(query, `SELECT c->>'contractCode' AS contrato,c->>'clientCode' AS codigo_cliente,c->>'clientCif' AS nif,
        c->>'product' AS producto,c->>'quantity' AS cantidad,c->>'cost' AS coste,c->>'contractedIncome' AS venta,
        c->>'periodicity' AS periodicidad,c->>'startDate' AS inicio,c->>'endDate' AS fin
        FROM rentabilidad_snapshots s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'contracts')='array' THEN s.payload->'contracts' ELSE '[]'::jsonb END) AS c
        WHERE s.id=$1 ORDER BY c->>'contractCode'`, [snaps[0].id])
      for (const r of rows) proyecciones.push({ contrato: r.contrato, clienteClave: null, nif: r.nif, producto: r.producto, cantidad: r.cantidad, coste: r.coste, venta: r.venta, periodicidad: r.periodicidad, inicio: dia(r.inicio), fin: dia(r.fin) })
      fuentes.push(`Proyección del panel ${snaps[0].month}, versión ${snaps[0].version}`)
    } else notas.push('No hay proyección de licencias disponible; las cantidades y costes sin fuente se muestran como sin dato.')
  }
  if (existe('rentabilidad_versiones')) {
    const rows = await paginas(query, `SELECT contrato,periodicidad FROM (SELECT DISTINCT ON(stable_key) stable_key,payload->>'contractCode' AS contrato,
      payload->>'periodicity' AS periodicidad FROM rentabilidad_versiones WHERE kind='contract' ORDER BY stable_key,version DESC) v ORDER BY stable_key`)
    for (const p of proyecciones) { const match = rows.filter(r => r.contrato === p.contrato); if (match.length === 1 && match[0].periodicidad) p.periodicidad = match[0].periodicidad }
  }
  const servicios = construirInventario(contratos, proyecciones)
  const evidencias: EvidenciaFactura[] = []
  const facturaNativa = new Map<string, string>()
  let completa = existe('rentabilidad_lineas') && existe('facturas') && existe('facturas_emitidas')
  if (existe('rentabilidad_lineas') && existe('facturas')) {
    const codes = [...new Set(servicios.flatMap(s => [s.contrato, ...(s.componentes?.map(c => c.contrato) ?? [])]).filter(Boolean))]
    const rows = await paginas(query, `SELECT l.id,l.codigo_contrato_isp AS contrato,l.mes_servicio AS mes,l.importe_base_decimal AS importe,
      f.id::text AS factura_id,f.numero_documento AS numero,f.fecha::text AS fecha,cw.cliente_id_isp AS cliente_clave,f.nif_cif AS nif,
      coalesce(l.payload->>'periodStart',l.payload->>'periodoInicio',l.payload->>'fechaInicio') AS "periodStart",
      coalesce(l.payload->>'periodEnd',l.payload->>'periodoFin',l.payload->>'fechaFin') AS "periodEnd",
      l.payload->'periodoValidado' AS "periodoValidado",l.payload->'periodoConflictivo' AS "periodoConflictivo",l.payload->'periodConflict' AS "periodConflict"
      FROM rentabilidad_lineas l JOIN facturas f ON f.id=l.factura_isp_id
      LEFT JOIN clientes_web cw ON cw.codigo=f.codigo_cliente
      WHERE l.codigo_contrato_isp=ANY($1::text[]) AND l.mes_servicio >= $2 AND l.mes_servicio <= $3
      AND f.situacion NOT IN ('ANULADA','RECHAZADA') ORDER BY l.id`, [codes, sumarMeses(fecha, -12).slice(0, 7), sumarMeses(fecha, 2).slice(0, 7)])
    for (const r of rows) {
      const date = dia(r.fecha)
      if (date && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.mes)) {
        const id = String(r.id)
        facturaNativa.set(id, String(r.factura_id))
        evidencias.push({ id, numero: r.numero, contrato: r.contrato, clienteClave: r.cliente_clave, nif: r.nif, mesServicio: r.mes, fecha: date, importeCentimos: centimos(r.importe), origen: 'Línea ISP de Facturación', ...periodoExplicito(r) })
      } else completa = false
    }
    fuentes.push('Líneas de Facturación vinculadas a su factura ISP')
    notas.push('La ausencia se comprueba en las líneas importadas de Facturación, no en un acceso directo a ISP. Una cabecera sin detalle del contrato no cierra el aviso.')
  } else notas.push('No se pueden comprobar las líneas de Facturación. Los periodos quedan en revisión, nunca se dan por facturados.')
  const nifs = [...new Set(servicios.map(s => s.nif).filter(Boolean))]
  if (existe('facturas')) {
    const headers = await paginas(query, `SELECT f.id::text AS id,f.numero_documento AS numero,f.fecha::text AS fecha,f.nif_cif AS nif,cw.cliente_id_isp AS cliente_clave
      FROM facturas f LEFT JOIN clientes_web cw ON cw.codigo=f.codigo_cliente WHERE f.nif_cif=ANY($1::text[])
      AND f.fecha >= $2::date AND f.fecha <= $3::date AND f.situacion NOT IN ('ANULADA','RECHAZADA') ORDER BY f.id`, [nifs, sumarMeses(fecha, -12), sumarMeses(fecha, 2)])
    for (const h of headers) { const date = dia(h.fecha); if (date) evidencias.push({ id: `cabecera:${h.id}`, numero: h.numero, contrato: '', clienteClave: h.cliente_clave, nif: h.nif, fecha: date, mesServicio: date.slice(0, 7), importeCentimos: null, origen: 'Cabecera ISP sin detalle suficiente del periodo' }) }
  }
  if (existe('facturas_emitidas')) {
    const manuales = await paginas(query, `SELECT id::text AS id,num_factura AS numero,fecha::date::text AS fecha,cif AS nif,lineas,estado::text AS estado,factura_isp_id
      FROM facturas_emitidas WHERE cif=ANY($1::text[]) AND fecha >= $2::date AND fecha <= $3::date AND estado::text<>'ANULADA' ORDER BY id`, [nifs, sumarMeses(fecha, -12), sumarMeses(fecha, 2)])
    for (const row of manuales) {
      const e = evidenciaManualFactura(row); if (e.detalleInvalido) completa = false
      // Completar un espejo exige factura/cliente/fecha/importe exactos; nunca resolver un conflicto sumando dos ventas.
      for (const contrato of new Set(e.evidencias.map(n => n.contrato))) {
        const propias = e.evidencias.filter(n => n.contrato === contrato)
        const nativas = evidencias.filter(n => facturaNativa.has(n.id) && n.contrato === contrato && n.numero === row.numero && n.fecha === row.fecha && normalizar(n.nif) === normalizar(row.nif) && (row.factura_isp_id == null || facturaNativa.get(n.id) === String(row.factura_isp_id)))
        const ids = new Set(nativas.map(n => facturaNativa.get(n.id)))
        const conocidos = [...nativas, ...propias].every(n => n.importeCentimos !== null && n.importeCentimos > 0)
        const mismaSuma = conocidos && nativas.reduce((t, n) => t + n.importeCentimos!, 0) === propias.reduce((t, n) => t + n.importeCentimos!, 0)
        const compatibles = nativas.every(n => n.periodoValidado && propias.every(p => p.periodoValidado && p.periodoInicio === n.periodoInicio && p.periodoFin === n.periodoFin))
        if (nativas.length && ids.size === 1 && mismaSuma && compatibles) continue
        if (nativas.length && ids.size === 1 && mismaSuma && nativas.every(n => !n.periodoValidado) && propias.every(n => n.periodoValidado)) {
          const retirar = new Set(nativas.map(n => n.id))
          for (let i = evidencias.length - 1; i >= 0; i--) if (retirar.has(evidencias[i].id)) evidencias.splice(i, 1)
          for (const p of propias) facturaNativa.set(p.id, [...ids][0]!)
        }
        evidencias.push(...propias)
      }
      const date = dia(row.fecha); if (date) evidencias.push({ id: `cabecera-emitida:${row.id}`, numero: row.numero, contrato: '', clienteClave: null, nif: row.nif, fecha: date, mesServicio: date.slice(0, 7), importeCentimos: null, origen: 'Cabecera de factura emitida sin detalle suficiente del periodo' })
    }
    fuentes.push('Líneas y cabeceras de facturas emitidas del panel')
  }
  const received = await query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name='facturas_recibidas' LIMIT 1")
  if (received.length === 1 && existe('facturas') && existe('facturas_emitidas')) {
    servicios.push(...await leerInventarioZoom(query, fecha)); fuentes.push('Zoom / West Telco: compras y ventas nativas con casado PR18')
  } else notas.push('No está disponible el detalle nativo de Zoom / West Telco; no se calculan fechas o costes sin fuente.')
  return { version: 'M5_V1', fecha, generado: new Date().toISOString(), servicios, avisos: construirAvisos(servicios, evidencias, fecha, completa), cobertura: { completa, fuentes, notas }, soloLectura: true }
}
export async function leerRenovaciones(): Promise<RenovacionesDTO> {
  if (!renovacionesProduccion()) throw Error('PRODUCTION_REQUERIDO')
  const { prisma } = await import('../prisma')
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    return leerFuentesRenovaciones((sql, args = []) => tx.$queryRawUnsafe<Record<string, any>[]>(sql, ...args))
  }, { isolationLevel: 'RepeatableRead', timeout: 20000, maxWait: 5000 })
}
