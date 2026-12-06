-- Rollback ONLY of the new regenerable public full-report cache.
-- Run inside ONE explicit transaction after the previous deployment is restored
-- and full-report cache publishers are stopped. No source or historical ledger.
DO $guard$
BEGIN
  IF current_database() NOT IN ('railway','io_staging_finanzas')
    OR current_database()='railway' AND current_user<>'postgres'
    OR current_database()='io_staging_finanzas' AND current_user<>'io_staging_finanzas'
    OR current_setting('port')::int<>5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('rentabilidad.detail_rollback_old_restored',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.detail_rollback_publishers_stopped',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'DETAIL_CACHE_ROLLBACK_PRECONDITIONS_REQUIRED'; END IF;
END
$guard$;
DROP TABLE public.rentabilidad_public_detail_reports;
DROP FUNCTION public.rentabilidad_detail_insert_guard();
DROP FUNCTION public.rentabilidad_detail_append_only();
