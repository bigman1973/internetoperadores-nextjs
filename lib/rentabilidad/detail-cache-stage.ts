/** Exact Stage GET revision contract, isolated so the Production candidate never
 * needs to port the Stage-only FastSummary writer or alter its schema. */
export const GET_DEPENDENCIES = ['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
  'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton','empresas_grupo_draxton',
  'clientes_web','contratos_proveedor_draxton','rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
  'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton','imputaciones_coste_cliente',
  'repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora'];
export const FAST_HEAD_SQL = `SELECT r.revision::text AS revision,s.id,s.version,s.source_hash AS hash
  FROM rentabilidad_get_revisions r CROSS JOIN LATERAL (
    SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=$1
    ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1
  ) s WHERE r.graph=$2 ORDER BY r.revision DESC LIMIT 1`;
