-- PRIVATE FINAL SQL: no deployment authorization; transaction-owned callable DDL.
-- Base private composition a32fe967cab934b757443626f7e630e04c81c6b4; source d55a92ab7c0cb23d63e844b33b74786e472f6e41.
-- Caller MUST open its transaction. Local QA always ROLLBACKs. No BEGIN/COMMIT here.
-- No financial writes, native trigger changes, stage namespace, configured parent, secrets or bypass.
DO $native_preflight$ BEGIN
 IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
   OR current_setting('session_replication_role')<>'origin'
   OR current_setting('transaction_read_only')<>'off'
   OR to_regclass('public.facturas_recibidas') IS NULL
   OR to_regclass('public.usuarios_admin') IS NULL
   OR to_regclass('public.rentabilidad_production_fast_revisions') IS NULL
   OR to_regclass('rentabilidad_derived.publication_jobs') IS NULL
   OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=to_regclass('public.facturas_recibidas')
     AND tgname='rentabilidad_production_fast_revision' AND tgenabled='A' AND tgtype=62
     AND tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()'))
   OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=to_regclass('public.rentabilidad_production_fast_revisions')
     AND tgname='rentabilidad_derived_revision' AND tgenabled='A'
     AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))
 THEN RAISE EXCEPTION 'INVOICE_NATIVE_PREREQUISITES_REQUIRED'; END IF;
END $native_preflight$;
CREATE SCHEMA rentabilidad_intake_native;
REVOKE ALL ON SCHEMA rentabilidad_intake_native FROM PUBLIC;
CREATE FUNCTION rentabilidad_intake_native.storage_path_matches(p text, provider text, month text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT provider IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')
 AND month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
 AND p ~ '^.+/[A-Z_0-9]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$'
 AND p !~ '(^/|//$|//|[?#[:cntrl:]]|(^|/)\.\.?(/|$))'
 AND position('..' IN regexp_replace(p,'^.*/',''))=0
 AND right(regexp_replace(p,'/[^/]+$',''),length(provider || '/' || replace(month,'-','/'))) = provider || '/' || replace(month,'-','/')
$$;
CREATE FUNCTION rentabilidad_intake_native.configured_storage_path_matches(p text, provider text, month text, configured_parent text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,rentabilidad_intake_native AS $$
 SELECT length(btrim(configured_parent))>0
 AND configured_parent !~ '(^/|/$|//|[?#[:cntrl:]]|(^|/)\.\.?(/|$))'
 AND rentabilidad_intake_native.storage_path_matches(p,provider,month)
 AND regexp_replace(p,'/[A-Z_0-9]+/20[0-9]{2}/(0[1-9]|1[0-2])/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.pdf$','')=configured_parent
$$;
CREATE TABLE rentabilidad_intake_native.invoice_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK(version>0), allowed boolean NOT NULL,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT CHECK(actor_id=3),
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,version)
);

CREATE FUNCTION rentabilidad_intake_native.assert_live_acl(a integer, manage boolean) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
BEGIN
 IF current_database()<>'railway' OR current_user<>'postgres'
   OR session_user<>'postgres' OR current_setting('session_replication_role')<>'origin'
   OR current_setting('transaction_read_only')<>'off'
 THEN RAISE EXCEPTION 'INVOICE_NATIVE_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:invoice-acl:v1',0));
 PERFORM id FROM public.usuarios_admin WHERE id=a AND activo LIMIT 1 FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin u WHERE u.id=a AND u.activo
   AND ((manage AND a=3 AND u.rol::text='SUPER_ADMIN') OR (NOT manage AND
     (u.rol::text='SUPER_ADMIN' OR COALESCE((SELECT g.allowed FROM rentabilidad_intake_native.invoice_grants g
       WHERE g.user_id=a ORDER BY g.version DESC LIMIT 1),false)))))
 THEN RAISE EXCEPTION 'INVOICE_NATIVE_LIVE_ACL_REQUIRED'; END IF;
 -- The server must ALSO resolve configuredArea4OwnerId()===3 for grant management.
 -- DB actor_id is audit evidence, not authentication of the caller/session.
END $$;
CREATE TABLE rentabilidad_intake_native.invoice_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_key text NOT NULL,
  year integer NOT NULL CHECK(year BETWEEN 2000 AND 2099), version integer NOT NULL CHECK(version>0),
  due_months integer[] NOT NULL CHECK(cardinality(due_months) BETWEEN 0 AND 12 AND due_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]),
  estimated_cents bigint CHECK(estimated_cents>=0), estimate_basis text,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(provider_key IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')),
  UNIQUE(provider_key,year,version)
);
CREATE TABLE rentabilidad_intake_native.invoice_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL, payload_hash text NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
  file_hash text NOT NULL CHECK(file_hash ~ '^[a-f0-9]{64}$'), storage_path text NOT NULL UNIQUE,
  provider_key text NOT NULL CHECK(provider_key IN ('GOOGLE_WORKSPACE','CLOUD_101','ACENS','DACAST','TELEFONICA','MOVISTAR','XFERA','YOIGO','AIRE','WILDIX','STARLINK','NOMINALIA','SHEETGO','ZOOM','COGENT','TEMPLUS','XOC','RIPE','DE_CIX','VAN')),
  service_month text NOT NULL CHECK(service_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=250000
    AND COALESCE(jsonb_typeof(payload->'invoiceNumber')='string',false)
    AND length(btrim(payload->>'invoiceNumber')) BETWEEN 1 AND 240),
  state text NOT NULL DEFAULT 'RESERVED' CHECK(state IN ('RESERVED','GRAPH_PENDING','GRAPH_STORED','COMPLETE','REVIEW_REQUIRED')),
  drive_id text, item_id text, authenticated_web_url text, invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  revision bigint REFERENCES public.rentabilidad_production_fast_revisions(revision),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_id,request_id), UNIQUE(drive_id,item_id),
  CONSTRAINT invoice_receipts_storage_path_check CHECK(rentabilidad_intake_native.storage_path_matches(storage_path,provider_key,service_month)),
  CHECK((drive_id IS NULL)=(item_id IS NULL)), CHECK((item_id IS NULL)=(authenticated_web_url IS NULL)),
  CHECK(drive_id IS NULL OR (length(drive_id)>0 AND length(item_id)>0 AND authenticated_web_url ~ '^https://[A-Za-z0-9-]+\.sharepoint\.com/[^?#[:space:]]+$')),
  CHECK(state='COMPLETE' OR (invoice_id IS NULL AND revision IS NULL)),
  CHECK(state NOT IN ('GRAPH_STORED','COMPLETE') OR item_id IS NOT NULL),
  CHECK(state<>'COMPLETE' OR (invoice_id IS NOT NULL AND revision IS NOT NULL))
);
CREATE TABLE rentabilidad_intake_native.invoice_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), receipt_id uuid NOT NULL UNIQUE REFERENCES rentabilidad_intake_native.invoice_receipts(id) ON DELETE RESTRICT,
  invoice_id text NOT NULL UNIQUE REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  provider_key text NOT NULL, service_month text NOT NULL CHECK(service_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  version integer NOT NULL CHECK(version>0), net_cents bigint NOT NULL CHECK(net_cents>=0), currency text NOT NULL CHECK(currency='EUR'),
  human_verified boolean NOT NULL, extraction jsonb, replacement_invoice_id text REFERENCES public.facturas_recibidas(id) ON DELETE RESTRICT,
  revision bigint NOT NULL REFERENCES public.rentabilidad_production_fast_revisions(revision), actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(provider_key,service_month,version)
);
CREATE TABLE rentabilidad_intake_native.invoice_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), receipt_id uuid REFERENCES rentabilidad_intake_native.invoice_receipts(id) ON DELETE RESTRICT,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK(action IN ('RESERVED','GRAPH_PENDING','GRAPH_STORED','REVIEW_REQUIRED','FINALIZED','REPLACED')),
  detail jsonb NOT NULL CHECK(jsonb_typeof(detail)='object' AND octet_length(detail::text)<=16384),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION rentabilidad_intake_native.invoice_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
BEGIN RAISE EXCEPTION 'INVOICE_APPEND_ONLY'; END $$;
CREATE FUNCTION rentabilidad_intake_native.invoice_native_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
BEGIN
 IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres' OR current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'INVOICE_NATIVE_REQUIRED'; END IF;
 IF TG_TABLE_NAME='invoice_receipts' THEN
 IF TG_OP='INSERT' AND NEW.state<>'RESERVED' THEN
   RAISE EXCEPTION 'INVOICE_INITIAL_STATE_REQUIRED';
 END IF;
 IF TG_OP='UPDATE' THEN
   IF NOT ((OLD.state='RESERVED' AND NEW.state IN ('GRAPH_PENDING','REVIEW_REQUIRED'))
     OR (OLD.state='GRAPH_PENDING' AND NEW.state IN ('GRAPH_STORED','REVIEW_REQUIRED'))
     OR (OLD.state='GRAPH_STORED' AND NEW.state IN ('COMPLETE','REVIEW_REQUIRED'))
     OR NEW IS NOT DISTINCT FROM OLD) THEN RAISE EXCEPTION 'INVOICE_STATE_REGRESSION'; END IF;
   IF NEW.id IS DISTINCT FROM OLD.id OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.storage_path IS DISTINCT FROM OLD.storage_path OR NEW.file_hash IS DISTINCT FROM OLD.file_hash
     OR NEW.provider_key IS DISTINCT FROM OLD.provider_key OR NEW.service_month IS DISTINCT FROM OLD.service_month
     OR (OLD.item_id IS NOT NULL AND (NEW.item_id IS DISTINCT FROM OLD.item_id OR NEW.drive_id IS DISTINCT FROM OLD.drive_id OR NEW.authenticated_web_url IS DISTINCT FROM OLD.authenticated_web_url))
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.state IN ('COMPLETE','REVIEW_REQUIRED') AND NEW IS DISTINCT FROM OLD)
     THEN RAISE EXCEPTION 'INVOICE_RECEIPT_IMMUTABLE_EVIDENCE'; END IF;
 END IF;
 END IF; -- receipt-only branch
 IF TG_TABLE_NAME='invoice_audit' THEN
   IF NEW.action NOT IN ('GRAPH_STORED','REVIEW_REQUIRED') THEN PERFORM rentabilidad_intake_native.assert_live_acl(NEW.actor_id,false); END IF;
   IF NEW.receipt_id IS NULL OR NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_receipts r
     WHERE r.id=NEW.receipt_id AND r.actor_id=NEW.actor_id
       AND ((NEW.action='RESERVED' AND r.state='RESERVED') OR (NEW.action='GRAPH_PENDING' AND r.state='GRAPH_PENDING')
        OR (NEW.action='GRAPH_STORED' AND r.state='GRAPH_STORED') OR (NEW.action='REVIEW_REQUIRED' AND r.state='REVIEW_REQUIRED')
        OR (NEW.action='FINALIZED' AND r.state='COMPLETE')
        OR (NEW.action='REPLACED' AND r.state IN ('GRAPH_STORED','COMPLETE'))))
     THEN RAISE EXCEPTION 'INVOICE_AUDIT_STATE_ACTOR_REQUIRED'; END IF;
 ELSIF TG_TABLE_NAME='invoice_receipts' THEN
   IF TG_OP='INSERT' OR NEW.state NOT IN ('GRAPH_STORED','REVIEW_REQUIRED') THEN
     PERFORM rentabilidad_intake_native.assert_live_acl(NEW.actor_id,false);
   END IF;
 ELSIF TG_TABLE_NAME<>'invoice_grants' THEN
   PERFORM rentabilidad_intake_native.assert_live_acl(NEW.actor_id,false);
 END IF;
 IF TG_TABLE_NAME='invoice_grants' THEN
   PERFORM rentabilidad_intake_native.assert_live_acl(NEW.actor_id,true);
   PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:invoice-acl:v1',0));
   IF NEW.actor_id<>3 OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=3 AND activo AND rol::text='SUPER_ADMIN')
     OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=NEW.user_id AND activo)
     OR NEW.version<>COALESCE((SELECT max(version) FROM rentabilidad_intake_native.invoice_grants WHERE user_id=NEW.user_id),0)+1
     THEN RAISE EXCEPTION 'INVOICE_GRANT_AUTHORITY_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invoice_no_delete BEFORE DELETE ON rentabilidad_intake_native.invoice_receipts FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_append_only();
CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON rentabilidad_intake_native.invoice_receipts FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_append_only();
ALTER TABLE rentabilidad_intake_native.invoice_receipts ENABLE ALWAYS TRIGGER invoice_no_delete;
ALTER TABLE rentabilidad_intake_native.invoice_receipts ENABLE ALWAYS TRIGGER invoice_no_truncate;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['invoice_grants','invoice_requirements','invoice_periods','invoice_audit'] LOOP
   EXECUTE format('CREATE TRIGGER invoice_immutable BEFORE UPDATE OR DELETE ON rentabilidad_intake_native.%I FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_append_only()',t);
   EXECUTE format('CREATE TRIGGER invoice_no_truncate BEFORE TRUNCATE ON rentabilidad_intake_native.%I FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_append_only()',t);
   EXECUTE format('ALTER TABLE rentabilidad_intake_native.%I ENABLE ALWAYS TRIGGER invoice_immutable',t);
   EXECUTE format('ALTER TABLE rentabilidad_intake_native.%I ENABLE ALWAYS TRIGGER invoice_no_truncate',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['invoice_grants','invoice_requirements','invoice_periods','invoice_audit','invoice_receipts'] LOOP
   EXECUTE format('CREATE TRIGGER invoice_native_guard BEFORE INSERT OR UPDATE ON rentabilidad_intake_native.%I FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_native_guard()',t);
   EXECUTE format('ALTER TABLE rentabilidad_intake_native.%I ENABLE ALWAYS TRIGGER invoice_native_guard',t);
   EXECUTE format('REVOKE ALL ON rentabilidad_intake_native.%I FROM PUBLIC',t);
 END LOOP;
END $$;

-- All receipt states reserve identity, including annulled and uncertain Graph operations.
CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_pdf ON rentabilidad_intake_native.invoice_receipts(file_hash);
CREATE UNIQUE INDEX rentabilidad_invoice_receipts_unique_identity ON rentabilidad_intake_native.invoice_receipts(provider_key,upper(btrim(payload->>'invoiceNumber')))
  WHERE jsonb_typeof(payload->'invoiceNumber')='string';
CREATE TABLE rentabilidad_intake_native.invoice_annulments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL UNIQUE REFERENCES rentabilidad_intake_native.invoice_receipts(id) ON DELETE RESTRICT,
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
  CHECK (rentabilidad_intake_native.storage_path_matches(original_path,source_provider_key,source_service_month)),
  CHECK (annulled_path=regexp_replace(original_path,'/[^/]+$','') || '/_anuladas/' || regexp_replace(original_path,'^.*/','')),
  CHECK ((graph_move_id IS NULL)=(graph_target_path IS NULL) AND (graph_move_id IS NULL)=(graph_target_name IS NULL)
    AND (graph_move_id IS NULL)=(graph_web_url IS NULL) AND (graph_move_id IS NULL)=(checkpoint_at IS NULL)),
  CHECK (graph_move_id IS NULL OR (graph_move_id=original_item_id AND graph_target_path=annulled_path
    AND graph_target_name=regexp_replace(original_path,'^.*/','')
    AND graph_web_url ~ '^https://[A-Za-z0-9-]+\.sharepoint\.com/[^?#[:space:]]+$')),
  CHECK (state<>'MOVE_PENDING' OR graph_move_id IS NULL),
  CHECK (graph_move_id IS NULL OR move_attempted),
  CHECK (state NOT IN ('MOVED','COMPLETE') OR graph_move_id IS NOT NULL),
  CHECK ((state='COMPLETE')=(completed_at IS NOT NULL))
);
CREATE INDEX rentabilidad_invoice_annulments_state_idx ON rentabilidad_intake_native.invoice_annulments(state,created_at);
CREATE TABLE rentabilidad_intake_native.invoice_annulment_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  annulment_id uuid NOT NULL REFERENCES rentabilidad_intake_native.invoice_annulments(id) ON DELETE RESTRICT,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('RESERVED','MOVE_REQUESTED','MOVED','REVIEW_REQUIRED','FINALIZED')),
  detail jsonb NOT NULL CHECK (jsonb_typeof(detail)='object' AND octet_length(detail::text)<=32768),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(annulment_id,action)
);
CREATE FUNCTION rentabilidad_intake_native.invoice_annulment_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
BEGIN RAISE EXCEPTION 'INVOICE_ANNULMENT_APPEND_ONLY'; END $$;
CREATE FUNCTION rentabilidad_intake_native.invoice_annulment_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
DECLARE a integer; action_name text;
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres' OR current_setting('session_replication_role')<>'origin'
    THEN RAISE EXCEPTION 'INVOICE_NATIVE_REQUIRED'; END IF;
  IF TG_TABLE_NAME='invoice_annulment_audit' THEN
    SELECT actor_id INTO a FROM rentabilidad_intake_native.invoice_annulments WHERE id=NEW.annulment_id;
    IF a IS DISTINCT FROM NEW.actor_id THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_AUDIT_ACTOR_REQUIRED'; END IF;
    IF NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_annulments n WHERE n.id=NEW.annulment_id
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
      IF NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_receipts r
        JOIN rentabilidad_intake_native.invoice_periods p ON p.receipt_id=r.id JOIN public.facturas_recibidas f ON f.id=p.invoice_id
        WHERE r.id=NEW.receipt_id AND r.state='COMPLETE' AND r.invoice_id=NEW.invoice_id AND p.invoice_id=NEW.invoice_id
          AND p.replacement_invoice_id IS NOT DISTINCT FROM NEW.replacement_invoice_id AND p.version=NEW.source_period_version
          AND r.revision=p.revision AND p.actor_id=r.actor_id
          AND r.provider_key=NEW.source_provider_key AND r.service_month=NEW.source_service_month
          AND p.provider_key=NEW.source_provider_key AND p.service_month=NEW.source_service_month
          AND f.estado::text=NEW.source_invoice_state AND f.updated_at::text=NEW.source_version
          AND r.drive_id=NEW.original_drive_id AND r.item_id=NEW.original_item_id AND r.storage_path=NEW.original_path
          AND r.file_hash=NEW.source_file_hash AND r.authenticated_web_url=NEW.source_web_url
          AND NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_periods newer WHERE newer.provider_key=p.provider_key
            AND newer.service_month=p.service_month AND newer.version>p.version))
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_SOURCE_SNAPSHOT_REQUIRED'; END IF;
      IF NEW.substituted_invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.facturas_recibidas f
        JOIN rentabilidad_intake_native.invoice_audit aud ON aud.receipt_id=NEW.receipt_id AND aud.action='REPLACED'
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
      IF (to_jsonb(NEW)-ARRAY['state','move_attempted','graph_move_id','graph_target_path','graph_target_name','graph_web_url','checkpoint_at','completed_at','updated_at','final_revision'])
        IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','move_attempted','graph_move_id','graph_target_path','graph_target_name','graph_web_url','checkpoint_at','completed_at','updated_at','final_revision'])
        OR (OLD.state IN ('COMPLETE','REVIEW_REQUIRED') AND NEW IS DISTINCT FROM OLD)
        OR (OLD.graph_move_id IS NOT NULL AND ROW(NEW.graph_move_id,NEW.graph_target_path,NEW.graph_target_name,NEW.graph_web_url,NEW.checkpoint_at)
          IS DISTINCT FROM ROW(OLD.graph_move_id,OLD.graph_target_path,OLD.graph_target_name,OLD.graph_web_url,OLD.checkpoint_at))
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_IMMUTABLE_SNAPSHOT'; END IF;
      IF NOT ((OLD.state='MOVE_PENDING' AND NEW.state IN ('MOVED','REVIEW_REQUIRED')) OR (OLD.state='MOVED' AND NEW.state IN ('COMPLETE','REVIEW_REQUIRED'))
        OR (OLD.state='MOVE_PENDING' AND NEW.state='MOVE_PENDING' AND NOT OLD.move_attempted AND NEW.move_attempted) OR NEW IS NOT DISTINCT FROM OLD)
        THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_STATE_REGRESSION'; END IF;
      IF NOT OLD.move_attempted AND NEW.move_attempted THEN action_name:='MOVE_REQUESTED'; END IF;
      IF NEW.state='COMPLETE' AND OLD.state<>'COMPLETE' THEN
        action_name:='FINALIZED';
        IF (SELECT count(*) FROM pg_trigger WHERE tgenabled='A' AND
          ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_production_fast_revision'
            AND tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()') AND (tgtype & 16)=16)
           OR (tgrelid=to_regclass('public.rentabilidad_production_fast_revisions') AND tgname='rentabilidad_derived_revision'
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
      AND (u.rol::text='SUPER_ADMIN' OR COALESCE((SELECT g.allowed FROM rentabilidad_intake_native.invoice_grants g WHERE g.user_id=a ORDER BY g.version DESC LIMIT 1),false)))
      THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_LIVE_ACTOR_REQUIRED'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_annulment_no_delete BEFORE DELETE ON rentabilidad_intake_native.invoice_annulments FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_no_truncate BEFORE TRUNCATE ON rentabilidad_intake_native.invoice_annulments FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_guard BEFORE INSERT OR UPDATE ON rentabilidad_intake_native.invoice_annulments FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_guard();
CREATE TRIGGER invoice_annulment_audit_no_update BEFORE UPDATE OR DELETE ON rentabilidad_intake_native.invoice_annulment_audit FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_audit_no_truncate BEFORE TRUNCATE ON rentabilidad_intake_native.invoice_annulment_audit FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_append_only();
CREATE TRIGGER invoice_annulment_audit_guard BEFORE INSERT ON rentabilidad_intake_native.invoice_annulment_audit FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_annulment_guard();
ALTER TABLE rentabilidad_intake_native.invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_no_delete;
ALTER TABLE rentabilidad_intake_native.invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_no_truncate;
ALTER TABLE rentabilidad_intake_native.invoice_annulments ENABLE ALWAYS TRIGGER invoice_annulment_guard;
ALTER TABLE rentabilidad_intake_native.invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_no_update;
ALTER TABLE rentabilidad_intake_native.invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_no_truncate;
ALTER TABLE rentabilidad_intake_native.invoice_annulment_audit ENABLE ALWAYS TRIGGER invoice_annulment_audit_guard;
REVOKE ALL ON rentabilidad_intake_native.invoice_annulments, rentabilidad_intake_native.invoice_annulment_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION rentabilidad_intake_native.invoice_annulment_guard(), rentabilidad_intake_native.invoice_annulment_append_only() FROM PUBLIC;
-- Native invoice UPDATE revision/derived publication triggers remain intact. No invented revision or worker POST.


ALTER TABLE rentabilidad_intake_native.invoice_annulments
 ADD COLUMN source_revision bigint NOT NULL REFERENCES public.rentabilidad_production_fast_revisions(revision) ON DELETE RESTRICT,
 ADD COLUMN final_revision bigint REFERENCES public.rentabilidad_production_fast_revisions(revision) ON DELETE RESTRICT,
 ADD CHECK (state<>'COMPLETE' OR final_revision IS NOT NULL);
CREATE FUNCTION rentabilidad_intake_native.invoice_revision_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
DECLARE rev bigint; rev_xid xid; invoice_xid xid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
 SELECT revision,xmin INTO rev,rev_xid FROM public.rentabilidad_production_fast_revisions
 WHERE graph='production-business-blocks-publication-pin18-v1' ORDER BY revision DESC LIMIT 1;
 IF rev IS NULL THEN RAISE EXCEPTION 'INVOICE_NATIVE_SOURCE_REVISION_REQUIRED'; END IF;
 IF TG_TABLE_NAME='invoice_annulments' THEN
   IF TG_OP='INSERT' AND NEW.source_revision IS DISTINCT FROM rev THEN RAISE EXCEPTION 'INVOICE_SOURCE_CHANGED'; END IF;
   IF TG_OP='UPDATE' AND NEW.source_revision IS DISTINCT FROM OLD.source_revision THEN RAISE EXCEPTION 'INVOICE_IMMUTABLE_SOURCE_REVISION'; END IF;
   IF NEW.state='COMPLETE' AND (NEW.final_revision IS DISTINCT FROM rev OR NEW.final_revision<=NEW.source_revision)
     THEN RAISE EXCEPTION 'INVOICE_FINAL_SOURCE_REVISION_REQUIRED'; END IF;
   IF NEW.state='COMPLETE' THEN
     SELECT xmin INTO invoice_xid FROM public.facturas_recibidas WHERE id=NEW.invoice_id;
     IF rev_xid IS DISTINCT FROM pg_current_xact_id()::text::xid OR invoice_xid IS DISTINCT FROM pg_current_xact_id()::text::xid
       THEN RAISE EXCEPTION 'INVOICE_NATIVE_CAUSAL_WRITE_REQUIRED'; END IF;
   END IF;
 ELSE
   IF TG_TABLE_NAME='invoice_receipts' THEN
     IF NEW.state='COMPLETE' THEN
       SELECT xmin INTO invoice_xid FROM public.facturas_recibidas WHERE id=NEW.invoice_id;
       IF rev_xid IS DISTINCT FROM pg_current_xact_id()::text::xid OR invoice_xid IS DISTINCT FROM pg_current_xact_id()::text::xid
         THEN RAISE EXCEPTION 'INVOICE_NATIVE_CAUSAL_WRITE_REQUIRED'; END IF;
     END IF;
   END IF;
   IF NEW.revision IS NOT NULL AND NEW.revision IS DISTINCT FROM rev THEN RAISE EXCEPTION 'INVOICE_SOURCE_CHANGED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invoice_native_revision BEFORE INSERT OR UPDATE ON rentabilidad_intake_native.invoice_receipts
 FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_revision_guard();
CREATE TRIGGER invoice_native_revision BEFORE INSERT ON rentabilidad_intake_native.invoice_periods
 FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_revision_guard();
CREATE TRIGGER invoice_native_revision BEFORE INSERT OR UPDATE ON rentabilidad_intake_native.invoice_annulments
 FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_revision_guard();
ALTER TABLE rentabilidad_intake_native.invoice_receipts ENABLE ALWAYS TRIGGER invoice_native_revision;
ALTER TABLE rentabilidad_intake_native.invoice_periods ENABLE ALWAYS TRIGGER invoice_native_revision;
ALTER TABLE rentabilidad_intake_native.invoice_annulments ENABLE ALWAYS TRIGGER invoice_native_revision;
-- Source/Graph/financial updates MUST be one authorized transaction with native locks;
-- no synthetic bump, native trigger replacement, enqueue or worker invocation here.
CREATE FUNCTION rentabilidad_intake_native.invoice_integrity_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,rentabilidad_intake_native AS $$
DECLARE r rentabilidad_intake_native.invoice_receipts%ROWTYPE;
 n rentabilidad_intake_native.invoice_annulments%ROWTYPE; action_name text;
BEGIN
 IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
   OR current_setting('session_replication_role')<>'origin' THEN RAISE EXCEPTION 'INVOICE_NATIVE_REQUIRED'; END IF;
 IF TG_TABLE_NAME='invoice_audit' THEN
   IF NEW.action='REPLACED' AND NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_receipts receipt_row
     JOIN rentabilidad_intake_native.invoice_periods p ON p.receipt_id=receipt_row.id
     JOIN public.facturas_recibidas old_invoice ON old_invoice.id=p.replacement_invoice_id
     WHERE receipt_row.id=NEW.receipt_id AND receipt_row.state='COMPLETE' AND receipt_row.actor_id=NEW.actor_id
       AND p.invoice_id=receipt_row.invoice_id AND NEW.detail->>'oldInvoiceId'=old_invoice.id
       AND NEW.detail->>'newInvoiceId'=receipt_row.invoice_id AND NEW.detail->>'after'='RECHAZADA'
       AND old_invoice.estado::text='RECHAZADA') THEN RAISE EXCEPTION 'INVOICE_NATIVE_ATOMIC_REPLACEMENT_REQUIRED'; END IF;
   RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='invoice_receipts' THEN
   SELECT * INTO r FROM rentabilidad_intake_native.invoice_receipts WHERE id=NEW.id;
   action_name:=CASE NEW.state WHEN 'COMPLETE' THEN 'FINALIZED' ELSE NEW.state END;
   IF NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_audit aud
     WHERE aud.receipt_id=NEW.id AND aud.actor_id=NEW.actor_id AND aud.action=action_name)
     THEN RAISE EXCEPTION 'INVOICE_NATIVE_ATOMIC_RECEIPT_AUDIT_REQUIRED'; END IF;
   IF r.state='COMPLETE' AND NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_periods p
     JOIN public.facturas_recibidas f ON f.id=p.invoice_id
     WHERE p.receipt_id=r.id AND p.invoice_id=r.invoice_id AND p.revision=r.revision AND p.actor_id=r.actor_id
       AND p.provider_key=r.provider_key AND p.service_month=r.service_month AND p.human_verified
       AND f.estado::text IN ('VALIDADA','PENDIENTE_REVISION')
       AND f.archivo_url=r.authenticated_web_url AND f.onedrive_item_id=r.item_id
       AND f.onedrive_drive_id=r.drive_id AND f.onedrive_ruta_actual=r.storage_path
       AND upper(btrim(f.num_factura))=upper(btrim(r.payload->>'invoiceNumber')))
     THEN RAISE EXCEPTION 'INVOICE_NATIVE_ATOMIC_FINALIZATION_REQUIRED'; END IF;
   IF EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_audit aud WHERE aud.receipt_id=r.id AND aud.action='REPLACED')
     AND (r.state<>'COMPLETE' OR NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_periods p
       JOIN public.facturas_recibidas old_invoice ON old_invoice.id=p.replacement_invoice_id
       JOIN rentabilidad_intake_native.invoice_audit aud ON aud.receipt_id=r.id AND aud.action='REPLACED'
       WHERE p.receipt_id=r.id AND aud.actor_id=r.actor_id AND aud.detail->>'oldInvoiceId'=old_invoice.id
         AND aud.detail->>'newInvoiceId'=r.invoice_id AND aud.detail->>'after'='RECHAZADA'
         AND old_invoice.estado::text='RECHAZADA')) THEN RAISE EXCEPTION 'INVOICE_NATIVE_ATOMIC_REPLACEMENT_REQUIRED'; END IF;
 ELSIF TG_TABLE_NAME='invoice_periods' THEN
   IF NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_receipts receipt_row
     WHERE receipt_row.id=NEW.receipt_id AND receipt_row.state='COMPLETE' AND receipt_row.invoice_id=NEW.invoice_id AND receipt_row.revision=NEW.revision
       AND receipt_row.actor_id=NEW.actor_id AND receipt_row.provider_key=NEW.provider_key AND receipt_row.service_month=NEW.service_month)
     THEN RAISE EXCEPTION 'INVOICE_PERIOD_RECEIPT_EXACT_REQUIRED'; END IF;
 ELSIF TG_TABLE_NAME='invoice_annulments' THEN
   SELECT * INTO n FROM rentabilidad_intake_native.invoice_annulments WHERE id=NEW.id;
   action_name:=CASE NEW.state WHEN 'MOVE_PENDING' THEN 'RESERVED' WHEN 'MOVED' THEN 'MOVED'
     WHEN 'COMPLETE' THEN 'FINALIZED' ELSE 'REVIEW_REQUIRED' END;
   IF TG_OP='UPDATE' AND NOT OLD.move_attempted AND NEW.move_attempted THEN action_name:='MOVE_REQUESTED'; END IF;
   IF NOT EXISTS (SELECT 1 FROM rentabilidad_intake_native.invoice_annulment_audit aud
     WHERE aud.annulment_id=NEW.id AND aud.actor_id=NEW.actor_id AND aud.action=action_name)
     THEN RAISE EXCEPTION 'INVOICE_NATIVE_ATOMIC_ANNULMENT_AUDIT_REQUIRED'; END IF;
   IF n.state='COMPLETE' AND NOT EXISTS (SELECT 1 FROM public.facturas_recibidas f
     WHERE f.id=n.invoice_id AND f.estado::text='RECHAZADA'
       AND f.archivo_url=n.graph_web_url AND f.onedrive_ruta_actual=n.annulled_path)
     THEN RAISE EXCEPTION 'INVOICE_ANNULMENT_FINAL_NATIVE_STATE_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER invoice_audit_exact_integrity AFTER INSERT ON rentabilidad_intake_native.invoice_audit
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_integrity_guard();
ALTER TABLE rentabilidad_intake_native.invoice_audit ENABLE ALWAYS TRIGGER invoice_audit_exact_integrity;
CREATE CONSTRAINT TRIGGER invoice_period_exact_integrity AFTER INSERT ON rentabilidad_intake_native.invoice_periods
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_integrity_guard();
ALTER TABLE rentabilidad_intake_native.invoice_periods ENABLE ALWAYS TRIGGER invoice_period_exact_integrity;
CREATE CONSTRAINT TRIGGER invoice_native_atomic_integrity AFTER INSERT OR UPDATE ON rentabilidad_intake_native.invoice_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_integrity_guard();
CREATE CONSTRAINT TRIGGER invoice_native_atomic_integrity AFTER INSERT OR UPDATE ON rentabilidad_intake_native.invoice_annulments
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rentabilidad_intake_native.invoice_integrity_guard();
ALTER TABLE rentabilidad_intake_native.invoice_receipts ENABLE ALWAYS TRIGGER invoice_native_atomic_integrity;
ALTER TABLE rentabilidad_intake_native.invoice_annulments ENABLE ALWAYS TRIGGER invoice_native_atomic_integrity;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rentabilidad_intake_native FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA rentabilidad_intake_native FROM PUBLIC;
