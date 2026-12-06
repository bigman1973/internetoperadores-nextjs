-- OPTIONAL OPERATOR ROLLBACK ONLY. First roll back application usage / drain writers.
-- Explicit ONE transaction. Drops ONLY the newly introduced disposable cache objects.
-- Never disable an append-only trigger, delete source data, or revert a fast revision.
DO $$ BEGIN
  IF NOT ((current_database()='railway' AND current_user='postgres') OR
    (current_database()='io_staging_finanzas' AND current_user='io_staging_finanzas'))
    OR current_setting('port')::int IS DISTINCT FROM 5432
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('rentabilidad.detail_rollback_old_restored',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.detail_rollback_publishers_stopped',true) IS DISTINCT FROM 'yes'
    THEN RAISE EXCEPTION 'DETAIL_CACHE_DATABASE_REQUIRED'; END IF;
END $$;
DROP TABLE public.rentabilidad_public_detail_reports;
DROP FUNCTION public.rentabilidad_detail_insert_guard();
DROP FUNCTION public.rentabilidad_detail_append_only();
