-- Reversión controlada únicamente del namespace de contexto de prueba PR25.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
DROP TABLE public.rentabilidad_pr25_panel_context;
DROP FUNCTION public.rentabilidad_pr25_panel_context_append_only();
