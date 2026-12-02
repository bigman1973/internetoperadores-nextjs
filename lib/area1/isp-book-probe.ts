import { createHash } from 'node:crypto'
import { projectComparisonRecords } from './isp-advanced-probe'

/** Víctor 02/12/2026. Inspector RO previo al mapeo del libro completo.
 * Sólo formas y escalares de negocio acreditados. Una clave desconocida puede
 * ser un dato personal: se identifica por hash, nunca se publica literalmente.
 * No desciende en contenedores sensibles; metadatos y muestras acotados.
 */
const DETAIL_FIELDS = new Set(('id id_factura factura id_albaran id_linea id_articulo id_producto id_servicio contrato id_contrato conm_id cliente clienteid codigo codigo_cliente serie numero_documento numero_operacion fecha fecha_inicio fecha_fin periodo mes_servicio unidades cantidad precio precio_unitario precio_producto precio_total total_linea base base_imponible iva importe_iva total descuento total_descuento fecha_baja fechainicio periodicidad efectos_forma_pago').split(' '))
const TEXT_FIELDS = new Set(['concepto', 'concepto_facturacion', 'descripcion', 'product_name', 'nombre_tarifa', 'titulo', 'tarifa'])
const CONTAINERS = new Set(['detalle','detalles','lineas','items','articulos','productos','servicios','cabecera','datos','data'])
const KNOWN_FIELDS = new Set([...DETAIL_FIELDS,...TEXT_FIELDS,...CONTAINERS,...('iva_operacion base_imponible_operacion total_impuesto documento tipo tipo_documento serie_factura serie_facturacion fecha_alta fecha_modificacion fecha_factura fecha_vencimiento fecha_cobro fecha_creacion id_cliente id_tarifa estado situacion anulado factura_rectificativa rectificada coste cuota precio_periodo importe importe_pendiente total_pendiente proviene_cuota forma_cobro moneda_facturacion nombrecompleto nombre_comercial nombre_cliente personafisica categoria baneado').split(' ')])
const FORBIDDEN = /(?:password|passwd|secret|token|credencial|authorization|banco|iban|domicilio|email|correo|telefono|movil|nif|cif|cuenta)/i
function safeFieldName(key:string):string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/.test(key)||FORBIDDEN.test(key))return '<campo-privado>'
  return KNOWN_FIELDS.has(key.toLowerCase())?key:`campo_no_catalogado_${createHash('sha256').update(key).digest('hex').slice(0,16)}`
}
function detailRow(row:Record<string,unknown>) {
  const out:Record<string,unknown>={}
  for (const [key,value] of Object.entries(row)) {
    const k=key.toLowerCase()
    if (DETAIL_FIELDS.has(k) && (value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&value.length<=160&&!/[<>\r\n]/.test(value))) out[k]=value
    if(TEXT_FIELDS.has(k) && typeof value==='string') out[`${k}_hash`]=createHash('sha256').update(value).digest('hex')
  }
  return out
}
export function projectBookInspection(records:readonly Readonly<Record<string,unknown>>[]) {
  const bounded=records.slice(0,100)
  const fields=[...new Set(bounded.flatMap(row=>Object.keys(row)))].slice(0,100).map(safeFieldName).filter(k=>k!=='<campo-privado>')
  const structures=bounded.map((row,index)=>({index,fields:Object.entries(row).filter(([key,v])=>!FORBIDDEN.test(key)&&v!==null&&typeof v==='object').slice(0,10).map(([key,value])=>({
    campo:safeFieldName(key),tipo:Array.isArray(value)?'ARRAY':'OBJECT',filas:Array.isArray(value)?value.length:null,
    claves:(Array.isArray(value)?[...new Set(value.slice(0,5).flatMap(v=>v&&typeof v==='object'&&!Array.isArray(v)?Object.keys(v):[]))]:Object.keys(value as object)).slice(0,50).map(safeFieldName),
    muestra:Array.isArray(value)&&CONTAINERS.has(key.toLowerCase())?value.slice(0,5).filter(v=>v&&typeof v==='object'&&!Array.isArray(v)).map(v=>detailRow(v)):undefined,
  }))}))
  return {registros:projectComparisonRecords(bounded),campos:fields,estructuras:structures}
}
