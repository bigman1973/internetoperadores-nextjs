import assert from 'node:assert/strict';

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();
// Test-only, fail-closed allowlist: pin the complete Zoom SELECT, not just the
// presence of safe fragments. Any extra raw column (including comma/AS/alias),
// broader JSON key, missing type/limit guard or unsanitized filename must fail.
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

export function assertRentabilidadSqlPrivacy(sql: string): void {
  assert.doesNotMatch(sql, /empleados|nominas|usuarios|password|secret|SELECT\s+(?:\w+\.)?\*/i);
  if (/datos_ocr_raw|lineas_detalle|archivo_onedrive|onedrive_ruta_actual|original_filename|customer_hints/i.test(sql)) {
    assert.equal(normalize(sql).replace(/ OFFSET \d+$/, ' OFFSET <page>'), zoomIdentitySelect,
      'Sólo se admite la proyección mínima de identidad Zoom; nunca OCR completo');
  }
}
