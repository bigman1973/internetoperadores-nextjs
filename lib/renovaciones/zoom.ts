import { readZoomInvoiceMonthCosts } from '@/lib/rentabilidad/meeting-reader'
import { isWestTelcoZoomProvider } from '@/lib/rentabilidad/pr18-zoom'
import { centimos, fechaValida, type ServicioRenovacion } from './core'
import type { RenovacionesQuery } from './store'
// Literales del casado vigente reconciliation-store; no ampliar coincidencias de clientes.
function sameInvoiceCustomer(a:string) {
  const nif=(f:string)=>`regexp_replace(upper(coalesce(${f},'')),'[^A-Z0-9]','','g')`,name=(f:string)=>`btrim(regexp_replace(upper(coalesce(${f},'')),'[[:space:]]+',' ','g'))`;
  return `((${nif(`${a}.cif`)}<>'' AND ${nif('f.nif_cif')}<>'' AND ${nif(`${a}.cif`)}=${nif('f.nif_cif')}) OR ((${nif(`${a}.cif`)}='' OR ${nif('f.nif_cif')}='') AND ${name(`${a}.cliente`)}<>'' AND ${name(`${a}.cliente`)}=${name('f.nombre_completo')}))`;
}
function nativeMirrorConflict(a:string){return `(${a}.num_factura<>f.numero_documento OR ${a}.fecha::date<>f.fecha OR ${a}.base::numeric<>f.base OR round(${a}.total::numeric,2)<>f.total OR (${a}.serie IS NOT NULL AND ${a}.serie<>f.serie_factura) OR NOT ${sameInvoiceCustomer(a)})`;}
/** Reutiliza la política PR18 de compra/venta; no añade coste ni modifica la proyección financiera. */
export async function leerInventarioZoom(query: RenovacionesQuery, fecha: string): Promise<ServicioRenovacion[]> {
  const year = fecha.slice(0, 4), sales: any[] = []
  for (let offset = 0; offset < 50000; offset += 500) {
    const page = await query(`SELECT f.id::text AS id,f.numero_documento AS number,f.serie_factura AS series,f.fecha::text AS date,
      f.base::text AS base,f.total::text AS total,f.codigo_cliente AS "clientCode",f.nombre_completo AS "clientName",
      f.id_cliente AS "idCliente",e.id AS "issuedId",e.estado::text AS state,
      ((e.id IS NOT NULL AND ${nativeMirrorConflict('e')}) OR EXISTS(SELECT 1 FROM facturas_emitidas m WHERE m.factura_isp_id IS NULL AND (m.id_externo=f.isp_gestion_id::text OR (m.num_factura=f.numero_documento AND coalesce(m.serie,'')=f.serie_factura AND m.fecha::date=f.fecha AND ${sameInvoiceCustomer('m')})) AND ${nativeMirrorConflict('m')})) AS "identityConflict"
      FROM facturas f LEFT JOIN facturas_emitidas e ON e.factura_isp_id=f.id
      WHERE f.fecha >= $1::date AND f.fecha < $2::date AND f.serie_factura='ZOOM'
      AND f.situacion NOT IN ('ANULADA','RECHAZADA') ORDER BY f.id LIMIT 500 OFFSET ${offset}`, [`${year}-01-01`, `${Number(year) + 1}-01-01`])
    sales.push(...page.map(p => ({ ...p, id: `factura:${p.id}`, nativeId: Number(p.id) })))
    if (page.length < 500) break
    if (offset === 49500) throw Error('ZOOM_INCOMPLETO')
  }
  if (new Set(sales.map(s => s.id)).size !== sales.length) throw Error('ZOOM_IDENTIDAD_AMBIGUA')
  const captured: Record<string, any>[] = []
  const costs = await readZoomInvoiceMonthCosts(async (sql, args = []) => { const page = await query(sql, args); captured.push(...page); return page }, year, sales)
  const allocations = Object.values(costs).flatMap(m => m.customerAllocations ?? [])
  const ids = [...new Set(allocations.flatMap(a => a.purchases.map(p => p.sourceId)))], details: Record<string, any>[] = []
  if (ids.length) {
    for (let offset = 0; offset < 50000; offset += 500) {
      const page = await query(`SELECT r.id::text AS invoice_id,d.ordinality::text AS ordinal,
        d.value->>'sku' AS sku,coalesce(d.value->>'cantidad',d.value->>'quantity') AS cantidad,
        coalesce(d.value->>'periodStart',d.value->>'fechaInicio') AS inicio,
        coalesce(d.value->>'periodEnd',d.value->>'fechaFin') AS fin,
        r.estado::text AS estado,r.calidad::text AS calidad
        FROM facturas_recibidas r CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN r.lineas_detalle IS JSON ARRAY THEN r.lineas_detalle::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY AS d(value,ordinality)
        WHERE r.id::text=ANY($1::text[]) ORDER BY r.id,d.ordinality LIMIT 500 OFFSET ${offset}`, [ids])
      details.push(...page)
      if (page.length < 500) break
      if (offset === 49500) throw Error('ZOOM_DETALLE_INCOMPLETO')
    }
  }
  const result: ServicioRenovacion[] = []
  for (const a of allocations) {
    // Un coste compartido por varios documentos sólo se presenta por documento; no se multiplica por SKU.
    for (const p of a.purchases) {
      const raw = captured.find(r => String(r.id) === p.sourceId)
      if (!raw || !isWestTelcoZoomProvider(raw.provider)) continue
      const own = details.filter(d => d.invoice_id === p.sourceId)
      const confirmed = own.filter(d => d.estado === 'VALIDADA' && d.calidad === 'VALIDA')
      const periods = [...new Set(confirmed.map(d => `${fechaValida(d.inicio) ?? ''}/${fechaValida(d.fin) ?? ''}`).filter(k => !k.startsWith('/') && !k.endsWith('/')))]
      const [inicio, fin] = periods.length === 1 ? periods[0].split('/') : [null, null]
      const cantidades = confirmed.map(d => d.cantidad !== null && /^\d+$/.test(String(d.cantidad)) && Number(d.cantidad) > 0 ? Number(d.cantidad) : null)
      const qty = confirmed.length === 1 && cantidades.length === 1 ? cantidades[0] : null
      const notas = [p.number ? `Compra proveedor ${p.number}. Origen: factura recibida nativa y casado PR18 del panel.` : 'Compra proveedor sin número.',
        a.sale ? `Venta relacionada ${a.sale.number} (${a.sale.month}). El mes y la venta no acreditan por sí solos la vigencia de la licencia.` : 'No hay venta de cliente relacionada inequívocamente. Revisa Facturación antes de emitir.',
        'No se reparte el coste entre meses, ni se atribuye una cantidad por el importe. Las vigencias sin detalle validado se muestran como sin dato.']
      if (!inicio || !fin) notas.push('Faltan inicio y fin de cobertura validados. No se calcula una renovación a partir de la fecha de factura.')
      result.push({ id: `zoom:${p.sourceId}`, contrato: null, cliente: a.customer || 'Cliente pendiente de identificar', clienteClave: null, nif: null, producto: 'Zoom', cantidad: qty, proveedor: 'West Telco', inicio, fin: null, renovacionProveedor: fin,
        periodicidadOrigen: 'SIN_DATO', periodicidad: 'ANUAL', cambioDesde: null, ventaCentimos: a.purchases.length === 1 ? centimos(a.income) : null,
        costeCentimos: p.status === 'REAL' ? centimos(p.cost) : null, importePrevistoCentimos: null, primeraFactura: null, calendarioConfirmado: false,
        fuente: 'Facturas Zoom / West Telco del panel · casado PR18', notas })
    }
    if (!a.purchases.length && a.sale) result.push({ id: `zoom:venta:${a.sale.id}`, contrato: null, cliente: a.customer || 'Cliente pendiente de identificar', clienteClave: null, nif: null, producto: 'Zoom', cantidad: null, proveedor: 'West Telco', inicio: null, fin: null, renovacionProveedor: null,
      periodicidadOrigen: 'SIN_DATO', periodicidad: 'ANUAL', cambioDesde: null, ventaCentimos: centimos(a.income), costeCentimos: null, importePrevistoCentimos: null, primeraFactura: null, calendarioConfirmado: false, fuente: 'Venta nativa Zoom del panel', notas: [`Venta ${a.sale.number}. Falta compra proveedor relacionada y vigencia confirmada.`] })
  }
  if (new Set(result.map(r => r.id)).size !== result.length) throw Error('ZOOM_IDENTIDAD_AMBIGUA')
  return result
}
