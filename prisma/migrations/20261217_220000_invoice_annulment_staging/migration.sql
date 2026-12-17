-- STAGING ONLY. Additive ledger; never apply to production or through migrate deploy.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas'
     OR current_setting('session_replication_role') <> 'origin' OR current_setting('transaction_read_only') <> 'off'
  THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_STAGING_REQUIRED'; END IF;
  -- Database/user/origin are the boundary. No client/proxy port or inet_server_port check: sockets are valid.
  IF to_regclass('public.rentabilidad_invoice_receipts') IS NULL
     OR to_regclass('public.rentabilidad_invoice_periods') IS NULL OR to_regclass('public.rentabilidad_invoice_audit') IS NULL
     OR to_regclass('public.facturas_recibidas') IS NULL OR to_regclass('public.usuarios_admin') IS NULL
     OR (SELECT count(*) FROM pg_trigger WHERE tgenabled='A' AND
       ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_fast_get_revision'
         AND tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()') AND (tgtype & 16)=16)
        OR (tgrelid=to_regclass('public.rentabilidad_get_revisions') AND tgname='rentabilidad_derived_revision'
         AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()')))) <> 2
  THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_PREREQUISITES_REQUIRED'; END IF;
END $$;
-- Correct CLOUD_101 while tightening the path to the existing provider/month identity.
ALTER TABLE public.rentabilidad_invoice_receipts DROP CONSTRAINT rentabilidad_invoice_receipts_storage_path_check;
ALTER TABLE public.rentabilidad_invoice_receipts ADD CONSTRAINT rentabilidad_invoice_receipts_storage_path_check
  CHECK (storage_path ~ '^STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/(GOOGLE_WORKSPACE|CLOUD_101|ACENS|DACAST|TELEFONICA|MOVISTAR|XFERA|YOIGO|AIRE|WILDIX|STARLINK|NOMINALIA|SHEETGO|ZOOM|COGENT|TEMPLUS|XOC|RIPE|DE_CIX|VAN)/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_.-]+\.pdf$'
    AND position('..' IN storage_path)=0 AND split_part(storage_path,'/',3)=provider_key
    AND split_part(storage_path,'/',4)=left(service_month,4) AND split_part(storage_path,'/',5)=right(service_month,2));
-- All receipt states reserve identity, including annulled and uncertain Graph operations.
CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_pdf ON public.rentabilidad_invoice_receipts(file_hash);
CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_identity ON public.rentabilidad_invoice_receipts(provider_key,upper(btrim(payload->>'invoiceNumber')))
  WHERE jsonb_typeof(payload->'invoiceNumber')='string';
CREATE TABLE public.rentabilidad_invoice_annulments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL UNIQUE REFERENCES public.rentabilidad_invoice_receipts(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL UNIQUE,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (reason=btrim(reason) AND length(reason) BETWEEN 3 AND 1000),
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('MOVE_PENDING','MOVED','COMPLETE','REVIEW_REQUIRED')),
  move_attempted boolean NOT NULL DEFAULT false,
  invoice_id text NOT NULL UNIQUE REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  replacement_invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  source_version text NOT NULL CHECK (length(source_version)>0),
  source_invoice_state text NOT NULL CHECK (source_invoice_state IN ('VALIDADA','PENDIENTE_REVISION')),
  source_period_version integer NOT NULL CHECK (source_period_version>0),
  source_provider_key text NOT NULL CHECK (source_provider_key IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')),
  source_service_month text NOT NULL CHECK (source_service_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  source_context_hash text NOT NULL CHECK (source_context_hash ~ '^[a-f0-9]{64}$'),
  original_drive_id text NOT NULL CHECK (length(original_drive_id)>0),
  original_item_id text NOT NULL CHECK (length(original_item_id)>0),
  original_path text NOT NULL, annulled_path text NOT NULL,
  source_web_url text NOT NULL CHECK (source_web_url ~ '^https://[A-Za-z0-9-]+\.sharepoint\.com/[^?#[:space:]]+$'),
  source_file_hash text NOT NULL CHECK (source_file_hash ~ '^[a-f0-9]{64}$'),
  -- graph_move_id is the unchanged Graph item ID, not an invented movement ID.
  graph_move_id text, graph_target_path text, graph_target_name text, graph_web_url text,
  substituted_invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  substituted_previous_state text CHECK (substituted_previous_state IN ('VALIDADA','PENDIENTE_REVISION','RECHAZADA')),
  substituted_source_version text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), checkpoint_at timestamptz,
  completed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (replacement_invoice_id IS NOT DISTINCT FROM substituted_invoice_id),
  CHECK ((substituted_invoice_id IS NULL)=(substituted_previous_state IS NULL)
    AND (substituted_invoice_id IS NULL)=(substituted_source_version IS NULL)),
  CHECK (substituted_invoice_id IS NULL OR (substituted_invoice_id<>invoice_id AND length(substituted_source_version)>0)),
  CHECK (original_path ~ '^STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/[A-Z_0-9]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$'
    AND position('..' IN original_path)=0
    AND split_part(original_path,'/',3)=source_provider_key
    AND split_part(original_path,'/',4)=left(source_service_month,4)
    AND split_part(original_path,'/',5)=right(source_service_month,2)),
  CHECK (annulled_path=regexp_replace(original_path,'/[^/]+$','') || '/_anuladas/' || split_part(original_path,'/',6)),
  CHECK ((graph_move_id IS NULL)=(graph_target_path IS NULL) AND (graph_move_id IS NULL)=(graph_target_name IS NULL)
    AND (graph_move_id IS NULL)=(graph_web_url IS NULL) AND (graph_move_id IS NULL)=(checkpoint_at IS NULL)),
  CHECK (graph_move_id IS NULL OR (graph_move_id=original_item_id AND graph_target_path=annulled_path
    AND graph_target_name=split_part(original_path,'/',6)
    AND graph_web_url ~ '^https://[A-Za-z0-9-]+\.sharepoint\.com/[^?#[:space:]]+$')),
  CHECK (state<>'MOVE_PENDING' OR graph_move_id IS NULL),
  CHECK (state NOT IN ('MOVED','COMPLETE') OR graph_move_id IS NOT NULL),
  CHECK ((state='COMPLETE')=(completed_at IS NOT NULL))
);
CREATE INDEX rentabilidad_invoice_annulments_state_idx ON public.rentabilidad_invoice_annulments(state,created_at);
CREATE TABLE public.rentabilidad_invoice_annulment_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  annulment_id uuid NOT NULL REFERENCES public.rentabilidad_invoice_annulments(id) ON DELETE RESTRICT,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('RESERVED','MOVE_REQUESTED','MOVED','REVIEW_REQUIRED','FINALIZED')),
  detail jsonb NOT NULL CHECK (jsonb_typeof(detail)='object' AND octet_length(detail::text)<=32768),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(annulment_id,action)
);
CREATE FUNCTION public.rentabilidad_invoice_annulment_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'INVOICE_ANNULMENT_APPEND_ONLY'; END $$;
CREATE FUNCTION public.rentabilidad_invoice_annulment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE a integer; action_name text;
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas' OR current_setting('session_replication_role')<>'origin'
    THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_STAGING_REQUIRED'; END IF;
  IF TG_TABLE_NAME='rentabilidad_invoice_annulment_audit' THEN
    SELECT actor_id INTO a FROM public.rentabilidad_invoice_annulments WHERE id=NEW.annulment_id;
    IF a IS DISTINCT FROM NEW.actor_id THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_AUDIT_ACTOR_REQUIRED'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.rentabilidad_invoice_annulments n WHERE n.id=NEW.annulment_id
      AND NEW.detail->>'reason'=n.reason AND NEW.detail->>'requestId'=n.request_id::text
      AND ((NEW.action='RESERVED' AND n.state='MOVE_PENDING') OR (NEW.action='MOVED' AND n.state='MOVED')
        OR (NEW.action='MOVE_REQUESTED' AND n.state='MOVE_PENDING' AND n.move_attempted)
        OR (NEW.action='REVIEW_REQUIRED' AND n.state='REVIEW_REQUIRED') OR (NEW.action='FINALIZED' AND n.state='COMPLETE')))
      THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_AUDIT_STATE_REQUIRED'; END IF;
    action_name:=NEW.action;
  ELSE
    a:=NEW.actor_id;
    IF TG_OP='INSERT' THEN
      IF NEW.state<>'MOVE_PENDING' OR NEW.move_attempted OR NEW.graph_move_id IS NOT NULL OR NEW.completed_at IS NOT NULL
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_INITIAL_STATE_REQUIRED'; END IF;
      action_name:='RESERVED';
      PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:invoice-period:' || NEW.source_provider_key || ':' || NEW.source_service_month,0));
      IF NOT EXISTS (SELECT 1 FROM public.rentabilidad_invoice_receipts r
        JOIN public.rentabilidad_invoice_periods p ON p.receipt_id=r.id JOIN public.facturas_recibidas f ON f.id=p.invoice_id
        WHERE r.id=NEW.receipt_id AND r.state='COMPLETE' AND r.invoice_id=NEW.invoice_id AND p.invoice_id=NEW.invoice_id
          AND p.replacement_invoice_id IS NOT DISTINCT FROM NEW.replacement_invoice_id AND p.version=NEW.source_period_version
          AND r.provider_key=NEW.source_provider_key AND r.service_month=NEW.source_service_month
          AND p.provider_key=NEW.source_provider_key AND p.service_month=NEW.source_service_month
          AND f.estado::text=NEW.source_invoice_state AND f.updated_at::text=NEW.source_version
          AND r.drive_id=NEW.original_drive_id AND r.item_id=NEW.original_item_id AND r.storage_path=NEW.original_path
          AND r.file_hash=NEW.source_file_hash AND r.authenticated_web_url=NEW.source_web_url
          AND NOT EXISTS (SELECT 1 FROM public.rentabilidad_invoice_periods newer WHERE newer.provider_key=p.provider_key
            AND newer.service_month=p.service_month AND newer.version>p.version))
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_SOURCE_SNAPSHOT_REQUIRED'; END IF;
      IF NEW.substituted_invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.facturas_recibidas f
        JOIN public.rentabilidad_invoice_audit aud ON aud.receipt_id=NEW.receipt_id AND aud.action='REPLACED'
        WHERE f.id=NEW.substituted_invoice_id AND f.estado::text='RECHAZADA' AND f.updated_at::text=NEW.substituted_source_version
          AND aud.detail->>'oldInvoiceId'=f.id AND aud.detail->>'newInvoiceId'=NEW.invoice_id
          AND aud.detail->>'before'=NEW.substituted_previous_state AND aud.detail->>'after'='RECHAZADA')
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_REPLACEMENT_SNAPSHOT_REQUIRED'; END IF;
    ELSE
      IF (OLD.move_attempted AND NOT NEW.move_attempted)
        OR (NEW.move_attempted IS DISTINCT FROM OLD.move_attempted AND
          (OLD.state<>'MOVE_PENDING' OR NEW.state<>'MOVE_PENDING'
            OR (to_jsonb(NEW)-'move_attempted') IS DISTINCT FROM (to_jsonb(OLD)-'move_attempted')))
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_MOVE_ATTEMPT_INVALID'; END IF;
      IF (to_jsonb(NEW)-ARRAY['state','move_attempted','graph_move_id','graph_target_path','graph_target_name','graph_web_url','checkpoint_at','completed_at','updated_at'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','move_attempted','graph_move_id','graph_target_path','graph_target_name','graph_web_url','checkpoint_at','completed_at','updated_at'])
        OR (OLD.state IN ('COMPLETE','REVIEW_REQUIRED') AND NEW IS DISTINCT FROM OLD)
        OR (OLD.graph_move_id IS NOT NULL AND ROW(NEW.graph_move_id,NEW.graph_target_path,NEW.graph_target_name,NEW.graph_web_url,NEW.checkpoint_at)
          IS DISTINCT FROM ROW(OLD.graph_move_id,OLD.graph_target_path,OLD.graph_target_name,OLD.graph_web_url,OLD.checkpoint_at))
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_IMMUTABLE_SNAPSHOT'; END IF;
      IF NOT ((OLD.state='MOVE_PENDING' AND NEW.state IN ('MOVED','REVIEW_REQUIRED')) OR (OLD.state='MOVED' AND NEW.state='COMPLETE')
        OR (OLD.state='MOVE_PENDING' AND NEW.state='MOVE_PENDING' AND NOT OLD.move_attempted AND NEW.move_attempted) OR NEW IS NOT DISTINCT FROM OLD)
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_STATE_REGRESSION'; END IF;
      IF NOT OLD.move_attempted AND NEW.move_attempted THEN action_name:='MOVE_REQUESTED'; END IF;
      IF NEW.state='COMPLETE' AND OLD.state<>'COMPLETE' THEN
        action_name:='FINALIZED';
        IF (SELECT count(*) FROM pg_trigger WHERE tgenabled='A' AND
          ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_fast_get_revision'
            AND tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()') AND (tgtype & 16)=16)
           OR (tgrelid=to_regclass('public.rentabilidad_get_revisions') AND tgname='rentabilidad_derived_revision'
            AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))))<>2
          THEN RAISE EXCEPTION 'INVOICE_PUBLICATION_CHAIN_REQUIRED'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.facturas_recibidas f WHERE f.id=NEW.invoice_id AND f.estado::text='RECHAZADA'
          AND f.archivo_url=NEW.graph_web_url AND f.onedrive_ruta_actual=NEW.annulled_path)
          OR (NEW.substituted_invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.facturas_recibidas f
            WHERE f.id=NEW.substituted_invoice_id AND f.estado::text=NEW.substituted_previous_state))
          THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_FINAL_NATIVE_STATE_REQUIRED'; END IF;
      END IF;
    END IF;
  END IF;
  -- Checkpoints are forensic only: actor identity remains recorded if its ACL is revoked during Graph.
  -- Reservations, move attempts and economic finalizations require live authority under the native ACL lock.
  IF action_name IN ('RESERVED','MOVE_REQUESTED','FINALIZED') THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:invoice-acl:v1',0));
    PERFORM id FROM public.usuarios_admin WHERE id=a AND activo FOR SHARE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.usuarios_admin u WHERE u.id=a AND u.activo
      AND (u.rol::text='SUPER_ADMIN' OR COALESCE((SELECT g.allowed FROM public.rentabilidad_invoice_grants g WHERE g.user_id=a ORDER BY g.version DESC LIMIT 1),false)))
      THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_LIVE_ACTOR_REQUIRED'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_annulment_no_delete BEFORE DELETE ON public.rentabilidad_invoice_annulments FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_no_truncate BEFORE TRUNCATE ON public.rentabilidad_invoice_annulments FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_guard BEFORE INSERT OR UPDATE ON public.rentabilidad_invoice_annulments FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_invoice_annulment_guard();
CREATE TRIGGER invoice_annulment_audit_no_update BEFORE UPDATE OR DELETE ON public.rentabilidad_invoice_annulment_audit FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_audit_no_truncate BEFORE TRUNCATE ON public.rentabilidad_invoice_annulment_audit FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_audit_guard BEFORE INSERT ON public.rentabilidad_invoice_annulment_audit FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_invoice_annulment_guard();
ALTER TABLE public.rentabilidad_invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_no_delete;
ALTER TABLE public.rentabilidad_invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_no_truncate;
ALTER TABLE public.rentabilidad_invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_guard;
ALTER TABLE public.rentabilidad_invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_no_update;
ALTER TABLE public.rentabilidad_invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_no_truncate;
ALTER TABLE public.rentabilidad_invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_guard;
REVOKE ALL ON public.rentabilidad_invoice_annulments, public.rentabilidad_invoice_annulment_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rentabilidad_invoice_annulment_guard(), public.rentabilidad_invoice_annulment_append_only() FROM PUBLIC;
-- Native invoice UPDATE revision/derived publication triggers remain intact. No invented revision or worker POST.
COMMIT;
