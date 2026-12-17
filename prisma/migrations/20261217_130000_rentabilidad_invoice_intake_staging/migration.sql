-- Fase 1, ONLY explicit reviewed staging application. NEVER migrate deploy.
BEGIN;
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('port')::int<>5432 OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'INVOICE_STAGING_REQUIRED'; END IF;
  IF to_regclass('public.facturas_recibidas') IS NULL OR to_regclass('public.usuarios_admin') IS NULL
    OR to_regclass('public.rentabilidad_get_revisions') IS NULL OR to_regclass('rentabilidad_derived.publication_jobs') IS NULL
    OR to_regprocedure('rentabilidad_derived.enqueue(bigint,boolean)') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.facturas_recibidas'::regclass
      AND tgname='rentabilidad_fast_get_revision' AND tgenabled='A' AND tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()'))
    OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.rentabilidad_get_revisions'::regclass
      AND tgname='rentabilidad_derived_revision' AND tgenabled='A' AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))
    THEN RAISE EXCEPTION 'INVOICE_EXISTING_CHAIN_REQUIRED'; END IF;
END $$;
CREATE TABLE public.rentabilidad_invoice_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK(version>0), allowed boolean NOT NULL,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT CHECK(actor_id=3),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,version)
);
CREATE TABLE public.rentabilidad_invoice_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_key text NOT NULL,
  year integer NOT NULL CHECK(year BETWEEN 2000 AND 2099), version integer NOT NULL CHECK(version>0),
  due_months integer[] NOT NULL CHECK(cardinality(due_months) BETWEEN 0 AND 12 AND due_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]),
  estimated_cents bigint CHECK(estimated_cents>=0), estimate_basis text,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(provider_key IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')),
  UNIQUE(provider_key,year,version)
);
CREATE TABLE public.rentabilidad_invoice_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL, payload_hash text NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
  file_hash text NOT NULL CHECK(file_hash ~ '^[a-f0-9]{64}$'), storage_path text NOT NULL UNIQUE,
  provider_key text NOT NULL CHECK(provider_key IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')),
  service_month text NOT NULL CHECK(service_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=250000),
  state text NOT NULL DEFAULT 'RESERVED' CHECK(state IN ('RESERVED','GRAPH_PENDING','GRAPH_STORED','COMPLETE','REVIEW_REQUIRED')),
  drive_id text, item_id text, authenticated_web_url text, invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  revision bigint REFERENCES public.rentabilidad_get_revisions(revision),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id,request_id), UNIQUE(drive_id,item_id),
  CHECK(storage_path ~ '^STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/[A-Za-z_]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_.-]+\.pdf$'),
  CHECK((drive_id IS NULL)=(item_id IS NULL)), CHECK((item_id IS NULL)=(authenticated_web_url IS NULL)),
  CHECK(state NOT IN ('GRAPH_STORED','COMPLETE') OR item_id IS NOT NULL),
  CHECK(state<>'COMPLETE' OR (invoice_id IS NOT NULL AND revision IS NOT NULL))
);
CREATE TABLE public.rentabilidad_invoice_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), receipt_id uuid NOT NULL UNIQUE REFERENCES public.rentabilidad_invoice_receipts(id) ON DELETE RESTRICT,
  invoice_id text NOT NULL UNIQUE REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  provider_key text NOT NULL, service_month text NOT NULL CHECK(service_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  version integer NOT NULL CHECK(version>0), net_cents bigint NOT NULL CHECK(net_cents>=0), currency text NOT NULL CHECK(currency='EUR'),
  human_verified boolean NOT NULL, extraction jsonb, replacement_invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  revision bigint NOT NULL REFERENCES public.rentabilidad_get_revisions(revision), actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(provider_key,service_month,version)
);
CREATE TABLE public.rentabilidad_invoice_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), receipt_id uuid REFERENCES public.rentabilidad_invoice_receipts(id) ON DELETE RESTRICT,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK(action IN ('RESERVED','GRAPH_PENDING','GRAPH_STORED','REVIEW_REQUIRED','FINALIZED','REPLACED')),
  detail jsonb NOT NULL CHECK(jsonb_typeof(detail)='object' AND octet_length(detail::text)<=16384),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION public.rentabilidad_invoice_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'INVOICE_APPEND_ONLY'; END $$;
CREATE FUNCTION public.rentabilidad_invoice_staging_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas' OR current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'INVOICE_STAGING_REQUIRED'; END IF;
 IF TG_TABLE_NAME='rentabilidad_invoice_receipts' AND TG_OP='UPDATE' THEN
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.file_hash IS DISTINCT FROM OLD.file_hash
     OR NEW.provider_key IS DISTINCT FROM OLD.provider_key OR NEW.service_month IS DISTINCT FROM OLD.service_month
     OR (OLD.item_id IS NOT NULL AND (NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.drive_id IS DISTINCT FROM OLD.drive_id OR NEW.authenticated_web_url IS DISTINCT FROM OLD.authenticated_web_url))
     OR (OLD.state='COMPLETE' AND NEW IS DISTINCT FROM OLD)
     THEN RAISE EXCEPTION 'INVOICE_RECEIPT_IMMUTABLE_EVIDENCE'; END IF;
 END IF;
 IF TG_TABLE_NAME='rentabilidad_invoice_grants' THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:invoice-acl:v1',0));
   IF NEW.actor_id<>3 OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=3 AND activo AND rol::text='SUPER_ADMIN')
     OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=NEW.user_id AND activo)
     OR NEW.version<>COALESCE((SELECT max(version) FROM public.rentabilidad_invoice_grants WHERE user_id=NEW.user_id),0)+1
     THEN RAISE EXCEPTION 'INVOICE_GRANT_AUTHORITY_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invoice_no_delete BEFORE DELETE ON public.rentabilidad_invoice_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_append_only();
CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON public.rentabilidad_invoice_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_append_only();
ALTER TABLE public.rentabilidad_invoice_receipts ENABLE ALWAYS TRIGGER invoice_no_delete;
ALTER TABLE public.rentabilidad_invoice_receipts ENABLE ALWAYS TRIGGER invoice_no_truncate;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['rentabilidad_invoice_grants','rentabilidad_invoice_requirements','rentabilidad_invoice_periods','rentabilidad_invoice_audit'] LOOP
   EXECUTE format('CREATE TRIGGER invoice_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_append_only()',t);
   EXECUTE format('CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_append_only()',t);
   EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER invoice_immutable',t);
   EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER invoice_no_truncate',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['rentabilidad_invoice_grants','rentabilidad_invoice_requirements','rentabilidad_invoice_periods','rentabilidad_invoice_audit','rentabilidad_invoice_receipts'] LOOP
   EXECUTE format('CREATE TRIGGER invoice_staging_guard BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_invoice_staging_guard()',t);
   EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER invoice_staging_guard',t);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 END LOOP;
END $$;
-- Only declared annual due months. Never auto-twelve Dacast/Sheetgo/Wildix.
-- Mixed Acens services remain monthly unless owner declares a narrower requirement.
INSERT INTO public.rentabilidad_invoice_requirements(provider_key,year,version,due_months,estimated_cents,estimate_basis,actor_id,reason)
SELECT p,2026,1,CASE p WHEN 'DACAST' THEN ARRAY[10] WHEN 'SHEETGO' THEN ARRAY[7] WHEN 'WILDIX' THEN ARRAY[]::integer[] WHEN 'NOMINALIA' THEN ARRAY[]::integer[] WHEN 'VAN' THEN ARRAY[8,9,10,11,12] ELSE ARRAY[1,2,3,4,5,6,7,8,9,10,11,12] END,
 CASE p WHEN 'DACAST' THEN 183458 WHEN 'SHEETGO' THEN 41404 ELSE NULL END,
 CASE WHEN p IN ('DACAST','SHEETGO') THEN 'DECLARACION_VICTOR_COSTE_ANUAL_NO_DEVENGO' ELSE NULL END,3,
 'Fase 1: calendario documental declarado; ningún documento ni publicación REAL se infiere.'
FROM unnest(ARRAY['GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN']) p;
COMMENT ON TABLE public.rentabilidad_invoice_receipts IS 'Staging-only recoverable PDF saga. GRAPH_PENDING forbids repeated PUT; retain Graph IDs after failed final transaction.';
COMMENT ON TABLE public.rentabilidad_invoice_periods IS 'Human-declared service month sidecar. Not additive financial cost. REAL requires valid native invoice and current completed full publication.';
COMMIT;
