-- STAGING ONLY. Evidence can never be deleted by rollback; no CASCADE.
BEGIN;
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('session_replication_role')<>'origin' OR current_setting('transaction_read_only')<>'off'
    THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_STAGING_REQUIRED'; END IF;
  -- Socket connections and external proxy ports do not determine database identity.
  LOCK TABLE public.rentabilidad_invoice_annulments, public.rentabilidad_invoice_annulment_audit IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.rentabilidad_invoice_annulments LIMIT 1)
    OR EXISTS (SELECT 1 FROM public.rentabilidad_invoice_annulment_audit LIMIT 1)
    THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_ROLLBACK_FORBIDDEN_EVIDENCE_EXISTS'; END IF;
  LOCK TABLE public.rentabilidad_invoice_receipts IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.rentabilidad_invoice_receipts
    WHERE storage_path !~ '^STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/[A-Za-z_]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_.-]+\.pdf$' LIMIT 1)
    THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_ROLLBACK_PATH_INCOMPATIBLE'; END IF;
END $$;
DROP INDEX IF EXISTS public.rentabilidad_invoice_receipts_unique_pdf;
DROP INDEX IF EXISTS public.rentabilidad_invoice_receipts_unique_identity;
ALTER TABLE public.rentabilidad_invoice_receipts DROP CONSTRAINT rentabilidad_invoice_receipts_storage_path_check;
ALTER TABLE public.rentabilidad_invoice_receipts ADD CONSTRAINT rentabilidad_invoice_receipts_storage_path_check
  CHECK(storage_path ~ '^STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/[A-Za-z_]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_.-]+\.pdf$');
DROP TABLE public.rentabilidad_invoice_annulment_audit;
DROP TABLE public.rentabilidad_invoice_annulments;
DROP FUNCTION public.rentabilidad_invoice_annulment_guard();
DROP FUNCTION public.rentabilidad_invoice_annulment_append_only();
COMMIT;
