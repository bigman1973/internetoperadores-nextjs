-- ROLLBACK MANUAL EXACTO de 20261206_113400_area3_instalaciones_versiones.
-- Sólo objetos nuevos; no CASCADE, archivo BD adicional, fuente, ledger o caché histórica.
-- ORDEN OBLIGATORIO:
-- 1. Restaurar/quiescer el código anterior y detener los writers de Instalaciones.
-- 2. Revertir primero la dependencia de caché con su archivo de rollback exacto.
-- 3. Exportar TODAS las 8 columnas de la tabla nueva a un archivo externo PRIVADO:
--    id,kind,stable_key,version,source_hash,payload,actor_id,created_at.
--    Leer con LIMIT/OFFSET o pg_dump de esta tabla; conservar bytes y SHA256.
--    Verificar en Node sourceHash(payload)===source_hash y actor_id===payload.actorId===3,
--    contigüidad 1..head y previousHash por stable_key. No digest(jsonb::text) para SHA JS.
-- 4. Obtener el manifiesto SQL de TRANSPORTE siguiente (no sustituye source_hash):
--    SELECT count(id) AS rows, encode(sha256(convert_to(coalesce(string_agg(
--      jsonb_build_array(id,kind,stable_key,version,source_hash,payload,actor_id,
--        to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US'))::text,
--      E'\n' ORDER BY stable_key,version),''),'UTF8')),'hex') AS manifest
--    FROM public.rentabilidad_instalaciones_versiones LIMIT 1;
-- 5. Ejecutar en UNA transacción, después de verificar realmente archivo/hash/manifiesto:
--    BEGIN;
--    SET LOCAL rentabilidad.inst_rollback_old_restored='yes';
--    SET LOCAL rentabilidad.inst_rollback_dependencies_removed='yes';
--    SET LOCAL rentabilidad.inst_rollback_export_hashes_verified='yes';
--    SET LOCAL rentabilidad.inst_rollback_export_sha256='<SHA256 real del archivo privado>';
--    SET LOCAL rentabilidad.inst_rollback_export_manifest='<manifest verificado>';
--    SET LOCAL rentabilidad.inst_rollback_export_rows='<rows verificado>';
--    \i docs/areas/sql/20261206-instalaciones-versiones-rollback.sql
--    COMMIT;
-- Ante fallo, ROLLBACK. El archivo externo privado se conserva, nunca se elimina.
-- Restaurar new posteriormente requiere un plan explícito de replay desde ese archivo:
-- no re-ejecutar forward a ciegas ni perder la historia posterior a la migración.

DO $$ BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres'
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'INSTALLATION_ROLLBACK_PRODUCTION_IDENTITY_REQUIRED'; END IF;
  IF current_setting('rentabilidad.inst_rollback_old_restored',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.inst_rollback_dependencies_removed',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.inst_rollback_export_hashes_verified',true) IS DISTINCT FROM 'yes'
    OR coalesce(current_setting('rentabilidad.inst_rollback_export_sha256',true),'') !~ '^[a-f0-9]{64}$'
  THEN RAISE EXCEPTION 'INSTALLATION_ROLLBACK_RESTORE_DEPENDENCIES_EXPORT_REQUIRED'; END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.rentabilidad_instalaciones_versiones'::regclass
    AND tgname='rentabilidad_production_fast_revision' AND NOT tgisinternal LIMIT 1)
  THEN RAISE EXCEPTION 'INSTALLATION_ROLLBACK_CACHE_DEPENDENCY_STILL_PRESENT'; END IF;
END $$;
LOCK TABLE public.rentabilidad_instalaciones_versiones IN ACCESS EXCLUSIVE MODE;
DO $$ DECLARE n bigint; manifest text;
BEGIN
  SELECT count(id),encode(sha256(convert_to(coalesce(string_agg(
    jsonb_build_array(id,kind,stable_key,version,source_hash,payload,actor_id,
      to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US'))::text,
    E'\n' ORDER BY stable_key,version),''),'UTF8')),'hex') INTO n,manifest
  FROM public.rentabilidad_instalaciones_versiones LIMIT 1;
  IF current_setting('rentabilidad.inst_rollback_export_manifest',true) IS DISTINCT FROM manifest
    OR current_setting('rentabilidad.inst_rollback_export_rows',true) IS DISTINCT FROM n::text
  THEN RAISE EXCEPTION 'INSTALLATION_ROLLBACK_EXPORT_CHANGED'; END IF;
END $$;
-- RESTRICT aborta si queda cualquier dependencia no retirada; elimina sólo los objetos nuevos.
DROP TRIGGER rentabilidad_instalaciones_versiones_no_truncate ON public.rentabilidad_instalaciones_versiones;
DROP TRIGGER rentabilidad_instalaciones_versiones_append_only ON public.rentabilidad_instalaciones_versiones;
DROP TABLE public.rentabilidad_instalaciones_versiones RESTRICT;
DROP FUNCTION public.guard_rentabilidad_instalaciones_versiones() RESTRICT;
DROP FUNCTION public.rentabilidad_instalaciones_payload_valid(text,jsonb) RESTRICT;
