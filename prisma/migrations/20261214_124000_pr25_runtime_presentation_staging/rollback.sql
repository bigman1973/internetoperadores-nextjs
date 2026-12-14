-- Controlled rollback only; no financial source, native DETAIL or SUMMARY is touched.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
DROP TABLE public.rentabilidad_runtime_presentations;
DROP FUNCTION public.rentabilidad_runtime_append_only();
