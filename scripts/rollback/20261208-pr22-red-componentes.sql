-- PR22 rollback MANUAL EXCLUSIVO del namespace nuevo. NO aplicar automáticamente.
-- Antes: PR21 anterior restaurado/READY, backup nuevo restaurado/verificado;
-- detener writers PR22. No ejecutar este script mientras PR22 siga sirviendo.
-- Exportar en archivo local PRIVADO (umask 077), registrar recuento y sha256sum:
--   \copy (SELECT id,kind,stable_key,version,source_hash,payload,actor_id,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_microseconds FROM public.rentabilidad_red_componentes_versiones ORDER BY version LIMIT 100000) TO '/RUTA_PRIVADA_CONFIRMADA/pr22-red-ledger.csv' WITH (FORMAT csv, HEADER true)
-- Conservar CSV, manifest (sha256/rows/fecha UTC/autorización), y código PR21.
-- El ejecutor establece en su sesión SOLO tras verificar el fichero/manifiesto:
--   SELECT set_config('rentabilidad.red_rollback_old_restored','yes',false);
--   SELECT set_config('rentabilidad.red_rollback_export_hashes_verified','yes',false);
--   SELECT set_config('rentabilidad.red_rollback_export_sha256','<SHA256_REAL_DEL_CSV>',false);
--   SELECT set_config('rentabilidad.red_rollback_export_rows','<RECUENTO_REAL>',false);
-- Los recibos del operador no sustituyen la comprobación externa del fichero.
BEGIN;
DO $$ BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres'
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('rentabilidad.red_rollback_old_restored',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.red_rollback_export_hashes_verified',true) IS DISTINCT FROM 'yes'
    OR coalesce(current_setting('rentabilidad.red_rollback_export_sha256',true),'') !~ '^[a-f0-9]{64}$'
    OR coalesce(current_setting('rentabilidad.red_rollback_export_rows',true),'') !~ '^(0|[1-9][0-9]{0,5})$'
  THEN RAISE EXCEPTION 'RED_COMPONENTES_ROLLBACK_EXPORT_AND_IDENTITY_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:red-componentes:production:v1',0));
END $$;
LOCK TABLE public.rentabilidad_red_componentes_versiones IN ACCESS EXCLUSIVE MODE;
DO $$ DECLARE rows_actual bigint; BEGIN
  SELECT count(*) INTO rows_actual FROM public.rentabilidad_red_componentes_versiones LIMIT 1;
  IF rows_actual>100000 OR rows_actual::text IS DISTINCT FROM current_setting('rentabilidad.red_rollback_export_rows',true)
  THEN RAISE EXCEPTION 'RED_COMPONENTES_ROLLBACK_EXPORT_COUNT_MISMATCH'; END IF;
END $$;
-- Sin CASCADE: cualquier dependencia inesperada debe parar la reversión.
DROP TABLE public.rentabilidad_red_componentes_versiones;
DROP FUNCTION public.guard_rentabilidad_red_componentes_versiones();
DROP FUNCTION public.rentabilidad_red_componentes_payload_valid(jsonb);
COMMIT;
-- Revalidar PR21: revisión financiera intacta, cabezas/pins/cache/publicación
-- originales, 11 cerrados y totales certificados. No modificar fuentes ni flags.
