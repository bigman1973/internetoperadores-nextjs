-- Reviewed staging-only rollback. Does NOT undo native invoices or RECHAZADA decisions.
-- Export durable receipts/audit first; fail closed if any upload was attempted.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
   OR current_setting('port')::int<>5432 OR current_setting('transaction_read_only')<>'off'
   OR current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'INVOICE_STAGING_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public.rentabilidad_invoice_receipts LIMIT 1)
   OR EXISTS(SELECT 1 FROM public.rentabilidad_invoice_grants LIMIT 1)
   THEN RAISE EXCEPTION 'INVOICE_DOWN_REQUIRES_EMPTY_LEDGER_EXPORT_REVIEW'; END IF;
END $$;
DROP TABLE public.rentabilidad_invoice_audit;
DROP TABLE public.rentabilidad_invoice_periods;
DROP TABLE public.rentabilidad_invoice_receipts;
DROP TABLE public.rentabilidad_invoice_requirements;
DROP TABLE public.rentabilidad_invoice_grants;
DROP FUNCTION public.rentabilidad_invoice_staging_guard();
DROP FUNCTION public.rentabilidad_invoice_append_only();
COMMIT;
