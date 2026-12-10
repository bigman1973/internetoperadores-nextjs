-- PR25 shared rollback propuesto, NO aplicado. Nunca borrar o reescribir eventos.
-- Si ya existen decisiones shared, aborta: desplegar primero código compatible.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  IF EXISTS(SELECT 1 FROM public.rentabilidad_reconciliation_events WHERE payload#>>'{target,kind}'='shared' LIMIT 1)
  THEN RAISE EXCEPTION 'RECONCILIATION_SHARED_ROLLBACK_BLOCKED' USING ERRCODE='55000'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.rentabilidad_reconciliation_target_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(target)='object' AND CASE target->>'kind'
    WHEN 'contract' THEN public.rentabilidad_reconciliation_text_valid(target->'contractCode')
      AND ((target) - ARRAY['kind','contractCode'])='{}'::jsonb
    WHEN 'native_sale' THEN provider='ZOOM' AND public.rentabilidad_reconciliation_text_valid(target->'saleId')
      AND ((target) - ARRAY['kind','saleId'])='{}'::jsonb
    WHEN 'internal' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    WHEN 'no_sale' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    ELSE false END,false)
$$;
DROP FUNCTION public.rentabilidad_reconciliation_shared_valid(jsonb,text);
