import assert from 'node:assert/strict';

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
// Test-only, fail-closed allowlist: pin both complete SELECTs, not safe fragments.
// The old Zoom query remains exact. Raw metadata is permitted only for the
// new human-panel namespace, and the guarded reader never exports that metadata.
const zoomIdentitySelect = normalize(`SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,estado::text AS state,
  calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS copy_of_id,conflicto_identidad AS identity_conflict,duplicado_externo AS external_duplicate,
  regexp_replace(replace(coalesce(nullif(archivo_onedrive,''),onedrive_ruta_actual,''),chr(92),'/'),'^.*/','') AS original_filename,
  ARRAY(SELECT DISTINCT field.value #>> '{}' FROM jsonb_array_elements(
    (CASE WHEN lineas_detalle IS JSON ARRAY THEN lineas_detalle::jsonb ELSE '[]'::jsonb END)
    || (CASE WHEN datos_ocr_raw IS JSON OBJECT THEN CASE WHEN jsonb_typeof(datos_ocr_raw::jsonb->'lineas')='array'
      THEN datos_ocr_raw::jsonb->'lineas' ELSE '[]'::jsonb END ELSE '[]'::jsonb END)
  ) AS line(value) CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(line.value)='object' THEN line.value ELSE '{}'::jsonb END) AS field(key,value)
  WHERE lower(regexp_replace(field.key,'[ _-]+','','g')) IN ('cliente','client','customer','clientefinal','referencia','reference')
    AND jsonb_typeof(field.value)='string' AND btrim(field.value #>> '{}')<>'' LIMIT 100) AS customer_hints
  FROM facturas_recibidas WHERE fecha >= $1::date AND fecha < $2::date
  AND btrim(regexp_replace(lower(proveedor),'[^a-z0-9]+',' ','g')) IN ('west telco','westelco','west telco europe','west telco europa s l')
  ORDER BY id LIMIT 500 OFFSET <page>`);
const humanPanelMaterialSelect = normalize(`SELECT id,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,concepto AS concept,
  estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS "copyOfId",
  conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",updated_at::text AS "sourceVersion",
  (nullif(archivo_url,'') IS NOT NULL AND nullif(onedrive_item_id,'') IS NOT NULL AND nullif(onedrive_drive_id,'') IS NOT NULL) AS "hasPdf",
  lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw"
  FROM facturas_recibidas WHERE coalesce(archivo_onedrive,'') LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/%'
  ORDER BY id LIMIT 500 OFFSET <page>`);

export function assertRentabilidadSqlPrivacy(sql: string): void {
  assert.doesNotMatch(sql, /empleados|nominas|usuarios|password|secret|SELECT\s+(?:\w+\.)?\*/i);
  if (/datos_ocr_raw|lineas_detalle|archivo_onedrive|onedrive_ruta_actual|original_filename|customer_hints/i.test(sql)) {
    const statement = normalize(sql).replace(/ OFFSET \d+$/, ' OFFSET <page>');
    assert.ok(statement === zoomIdentitySelect || statement === humanPanelMaterialSelect,
      'Sólo se admiten Zoom mínimo o material humano del namespace exacto; nunca otra consulta OCR');
  }
}
