-- FASE 1 STAGING ONLY. Manual reviewed application; never build/deploy automatically.
-- Adds only its own objects. No existing table/function/trigger is altered.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('port')::int<>5432 OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
    OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=3 AND activo AND rol::text='SUPER_ADMIN')
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;

CREATE TABLE public.rentabilidad_runtime_selection_manifests (
  scope_hash text NOT NULL CHECK(scope_hash='cfda52080e7a00d9bb17758d0573e53328005698f7b4d8581147c3c686007d23'),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$'), revision bigint NOT NULL CHECK(revision>0),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'), source_pin text NOT NULL CHECK(source_pin ~ '^[a-f0-9]{64}$'),
  body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<65536),
  actor_id integer NOT NULL CHECK(actor_id=3), created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(scope_hash,digest)
);
CREATE TABLE public.rentabilidad_runtime_selection_events (
  scope_hash text NOT NULL, version bigint NOT NULL CHECK(version>0), previous_hash text CHECK(previous_hash ~ '^[a-f0-9]{64}$'),
  request_id uuid NOT NULL, request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
  action text NOT NULL CHECK(action IN ('ACTIVATE','ROLLBACK')), manifest_digest text NOT NULL,
  observed_revision bigint NOT NULL CHECK(observed_revision>0), observed_source_hash text CHECK(observed_source_hash ~ '^[a-f0-9]{64}$'),
  actor_id integer NOT NULL CHECK(actor_id=3), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),
  created_at timestamptz NOT NULL, event_hash text NOT NULL CHECK(event_hash ~ '^[a-f0-9]{64}$'),
  body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND octet_length(body::text)<8192),
  PRIMARY KEY(scope_hash,version), UNIQUE(scope_hash,request_id), UNIQUE(scope_hash,event_hash),
  FOREIGN KEY(scope_hash,manifest_digest) REFERENCES public.rentabilidad_runtime_selection_manifests(scope_hash,digest)
);
-- Canonical compact sorted JSON for the restricted scalar/integer manifest/event codec.
-- Object keys in this codec are ASCII; COLLATE C agrees with JS lexical ordering.
CREATE FUNCTION public.rentabilidad_selection_canonical(v jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog,public AS $$
DECLARE result text;
BEGIN
  IF jsonb_typeof(v)='object' THEN
    SELECT '{'||coalesce(string_agg(to_jsonb(k)::text||':'||public.rentabilidad_selection_canonical(item),',' ORDER BY k COLLATE "C"),'')||'}'
      INTO result FROM jsonb_each(v) e(k,item);
  ELSIF jsonb_typeof(v)='array' THEN
    SELECT '['||coalesce(string_agg(public.rentabilidad_selection_canonical(item),',' ORDER BY n),'')||']'
      INTO result FROM jsonb_array_elements(v) WITH ORDINALITY e(item,n);
  ELSE result:=v::text; END IF;
  RETURN result;
END $$;
CREATE FUNCTION public.rentabilidad_selection_digest(v jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,public AS $$
  SELECT encode(sha256(convert_to(public.rentabilidad_selection_canonical(v),'UTF8')),'hex')
$$;
CREATE FUNCTION public.rentabilidad_selection_gate() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE n integer;
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('port')::int<>5432 OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo AND rol::text='SUPER_ADMIN' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RUNTIME_SELECTION_OWNER_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT count(*) INTO n FROM pg_trigger WHERE tgenabled='A' AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0 AND (
    (tgrelid=to_regclass('public.rentabilidad_runtime_presentations') AND tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()')
      AND ((tgname='rentabilidad_runtime_immutable' AND tgtype=31) OR (tgname='rentabilidad_runtime_no_truncate' AND tgtype=34)))
    OR (tgrelid=to_regclass('public.rentabilidad_pr25_panel_context') AND tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
      AND ((tgname='rentabilidad_pr25_panel_context_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_pr25_panel_context_no_truncate' AND tgtype=34)))
    OR (tgrelid=to_regclass('public.rentabilidad_reconciliation_events') AND tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
      AND ((tgname='rentabilidad_reconciliation_no_mutation' AND tgtype=31) OR (tgname='rentabilidad_reconciliation_no_truncate' AND tgtype=34)))
    OR (tgrelid=to_regclass('public.rentabilidad_public_detail_reports') AND tgfoid=to_regprocedure('public.rentabilidad_detail_append_only()')
      AND tgname='rentabilidad_detail_immutable' AND tgtype=58)
  );
  IF n<>7 THEN RAISE EXCEPTION 'RUNTIME_SELECTION_INSTALLATION_REQUIRED' USING ERRCODE='55000'; END IF;
  SELECT count(*) INTO n FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace
    WHERE ns.nspname='public' AND t.tgname='rentabilidad_fast_get_revision' AND t.tgenabled='A' AND t.tgtype=62
      AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0 AND t.tgfoid=to_regprocedure('public.rentabilidad_get_revision_bump()')
      AND c.relname=ANY(ARRAY['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
        'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton','empresas_grupo_draxton',
        'clientes_web','contratos_proveedor_draxton','rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
        'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton','imputaciones_coste_cliente',
        'repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora']);
  IF n<>19 THEN RAISE EXCEPTION 'RUNTIME_SELECTION_INSTALLATION_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
CREATE FUNCTION public.rentabilidad_selection_locks() RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE fence text;
BEGIN
  FOREACH fence IN ARRAY ARRAY['rentabilidad:fast-get-revision:v1','rentabilidad:reconciliation:v1',
    'rentabilidad:pr25:panel-context','rentabilidad:writer:v1','rentabilidad:runtime-selection:STAGING:2026:v1']
  LOOP PERFORM pg_advisory_xact_lock(hashtextextended(fence,0)); END LOOP;
END $$;
-- Same exact STAGING source pin contract as tracked readRuntimeSource; null only for genuine native coverage gaps.
CREATE FUNCTION public.rentabilidad_selection_current_source(rev bigint) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE heads jsonb; context jsonb; events jsonb; invoice jsonb; charge jsonb; n integer;
BEGIN
  SELECT count(*),jsonb_agg(to_jsonb(h) ORDER BY h.period) INTO n,heads FROM (
    SELECT m.period,s.id,s.version,s.source_hash AS hash,d.report_hash AS "detailHash",f.projection_hash AS "summaryHash"
    FROM generate_series(1,12) gs(n) CROSS JOIN LATERAL (SELECT '2026-'||lpad(gs.n::text,2,'0') AS period) m
    CROSS JOIN LATERAL (SELECT id,version,source_hash FROM public.rentabilidad_snapshots WHERE month=m.period
      ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1) s
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real' AND d.period=m.period
      AND d.revision=rev AND d.head_id=s.id::uuid AND d.head_version=s.version AND d.head_hash=s.source_hash
      AND d.scope_hash='81160159a2e155738a94f47311d6b60df9c5cccde4180408e0032b5afc6f36da'
      AND d.engine='2026-12-06.business-blocks-v9-pr18-invoice-classification'
      AND d.schema_version='io-rentabilidad-public-detail-20261206-v1' AND d.conversion_version='compact-mode-public-detail-v1'
    JOIN public.rentabilidad_public_month_summaries f ON f.scope_hash='55e29e6c614f2b11c3428c6e95f7648f11e252622c98f83359d70bcde5e71cbd'
      AND f.period=m.period AND f.revision=rev AND f.snapshot_id=s.id AND f.snapshot_version=s.version AND f.snapshot_hash=s.source_hash
    ORDER BY m.period LIMIT 13
  ) h;
  IF n>12 OR (SELECT count(DISTINCT h->>'period') FROM jsonb_array_elements(heads) h)<>n
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_NATIVE_COVERAGE_REQUIRED' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(heads) h WHERE h->>'id' !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    OR h->>'version' !~ '^[1-9][0-9]*$' OR h->>'hash' !~ '^[a-f0-9]{64}$' OR h->>'detailHash' !~ '^[a-f0-9]{64}$'
    OR h->>'summaryHash' !~ '^[a-f0-9]{64}$')
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_NATIVE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  IF n<12 THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]') INTO context FROM
    (SELECT version,source_hash FROM public.rentabilidad_pr25_panel_context WHERE year='2026' ORDER BY version DESC LIMIT 1) c;
  SELECT jsonb_build_array(jsonb_build_object('count',count(*)::text,'hash',md5(coalesce(string_agg(id::text||':'||source_hash,',' ORDER BY id),''))))
    INTO events FROM public.rentabilidad_reconciliation_events;
  SELECT jsonb_build_array(jsonb_build_object('hash',md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')))) INTO invoice FROM (
    SELECT id::text,num_factura,fecha::text,base::text,estado FROM public.facturas_recibidas
    WHERE id::text='f1f5324b-5624-469c-8b44-bcc6567766a1' AND num_factura='231001' AND fecha::date='2026-10-08'::date LIMIT 2) s;
  SELECT jsonb_build_array(jsonb_build_object('hash',md5(coalesce(string_agg(row_to_json(s)::text,',' ORDER BY s.id),'')))) INTO charge FROM (
    SELECT id::text,fecha_operacion::text,fecha_valor::text,importe::text,tercero,conciliado,factura_id::text,duplicado_de_id::text
    FROM public.movimientos_bancarios WHERE id::text='13c60ed8-4044-4dee-bc25-c1b96b541a7d' AND fecha_valor::date='2026-10-27'::date LIMIT 2) s;
  RETURN public.rentabilidad_selection_digest(jsonb_build_object('schema','PR25_RUNTIME_PRESENTATION_V1',
    'scope','6653f7255a9aaa303b229d31787be30860eee70ae55a881c624b1e13962b5cb6','revision',rev::text,
    'heads',heads,'context',context,'events',events,'annualInvoice',invoice,'annualCharge',charge));
END $$;
CREATE FUNCTION public.rentabilidad_selection_manifest_validate(b jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE m jsonb; i integer:=0; n integer;
BEGIN
  IF (SELECT count(*) FROM jsonb_object_keys(b))<>10 OR b->>'schema' IS DISTINCT FROM 'PR25_RUNTIME_SELECTION_MANIFEST_V1'
    OR b->>'environment' IS DISTINCT FROM 'STAGING' OR b->>'year' IS DISTINCT FROM '2026'
    OR b->>'scope' IS DISTINCT FROM 'cfda52080e7a00d9bb17758d0573e53328005698f7b4d8581147c3c686007d23'
    OR NOT (b->>'revision' ~ '^[1-9][0-9]*$') OR NOT (b->>'sourceHash' ~ '^[a-f0-9]{64}$')
    OR NOT (b->>'sourcePin' ~ '^[a-f0-9]{64}$') OR public.rentabilidad_selection_digest(b-'digest') IS DISTINCT FROM b->>'digest'
    OR b->'codec' IS DISTINCT FROM '{"id":"PR25_RUNTIME_SELECTION_STAGE_CODEC_V1","runtimeSchema":"PR25_RUNTIME_PRESENTATION_V1","runtimeScope":"6653f7255a9aaa303b229d31787be30860eee70ae55a881c624b1e13962b5cb6","graph":"stage-business-blocks-material-get-v1","engine":"2026-12-06.business-blocks-v9-pr18-invoice-classification","detailSchema":"io-rentabilidad-public-detail-20261206-v1","detailConversion":"compact-mode-public-detail-v1","detailScope":"81160159a2e155738a94f47311d6b60df9c5cccde4180408e0032b5afc6f36da","summarySchema":"io-stage-fast-summary-20261205-v1","summaryScope":"55e29e6c614f2b11c3428c6e95f7648f11e252622c98f83359d70bcde5e71cbd"}'::jsonb
    OR jsonb_typeof(b->'months') IS DISTINCT FROM 'array' OR jsonb_array_length(b->'months')<>12
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_MANIFEST_INVALID' USING ERRCODE='23514'; END IF;
  FOR m IN SELECT value FROM jsonb_array_elements(b->'months') LOOP
    i:=i+1;
    IF m->>'period' IS DISTINCT FROM '2026-'||lpad(i::text,2,'0') OR (SELECT count(*) FROM jsonb_object_keys(m))<>8
      OR NOT (m->>'version' ~ '^[1-9][0-9]*$') OR NOT (m->>'hash' ~ '^[a-f0-9]{64}$')
    THEN RAISE EXCEPTION 'RUNTIME_SELECTION_COVERAGE_REQUIRED' USING ERRCODE='23514'; END IF;
    SELECT count(*) INTO n FROM public.rentabilidad_runtime_presentations r
    JOIN public.rentabilidad_get_revisions v ON v.revision=r.revision AND v.graph=b#>>'{codec,graph}'
    JOIN public.rentabilidad_snapshots s ON s.id=r.snapshot_id::text AND s.month=r.period AND s.version=r.snapshot_version AND s.source_hash=r.snapshot_hash
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real' AND d.period=r.period AND d.revision=r.revision
      AND d.head_id=r.snapshot_id AND d.head_version=r.snapshot_version AND d.head_hash=r.snapshot_hash
      AND d.scope_hash=b#>>'{codec,detailScope}' AND d.engine=b#>>'{codec,engine}'
      AND d.schema_version=b#>>'{codec,detailSchema}' AND d.conversion_version=b#>>'{codec,detailConversion}'
    JOIN public.rentabilidad_public_month_summaries f ON f.period=r.period AND f.revision=r.revision AND f.snapshot_id=r.snapshot_id::text
      AND f.snapshot_version=r.snapshot_version AND f.snapshot_hash=r.snapshot_hash AND f.scope_hash=b#>>'{codec,summaryScope}'
      AND f.engine=b#>>'{codec,engine}' AND f.schema_version=b#>>'{codec,summarySchema}'
    WHERE r.scope_hash=b#>>'{codec,runtimeScope}' AND r.schema_version=b#>>'{codec,runtimeSchema}' AND r.revision=(b->>'revision')::bigint AND r.source_hash=b->>'sourceHash'
      AND r.period=m->>'period' AND r.snapshot_id=(m->>'id')::uuid AND r.snapshot_version=(m->>'version')::integer AND r.snapshot_hash=m->>'hash'
      AND r.actor_id=3 AND r.summary_hash=m->>'runtimeSummaryHash' AND r.report_hash=m->>'runtimeReportHash'
      AND d.report_hash=m->>'detailHash' AND f.projection_hash=m->>'summaryHash' AND d.source_pin=b->>'sourcePin'
      AND d.payload->>'reportHash'=d.report_hash AND d.payload->>'parityHash'=d.report_hash AND d.payload->>'sourcePin'=d.source_pin
      AND d.payload->>'seal' ~ '^[a-f0-9]{64}$' AND f.payload->>'projectionHash'=f.projection_hash
      AND d.payload->>'schema'=d.schema_version AND d.payload->>'conversion'=d.conversion_version AND d.payload->>'environment'=d.environment
      AND d.payload->>'scope'=d.scope_hash AND d.payload->>'engine'=d.engine AND d.payload->>'period'=d.period AND d.payload->>'mode'=d.mode
      AND d.payload#>>'{head,revision}'=d.revision::text AND d.payload#>>'{head,id}'=d.head_id::text
      AND d.payload#>>'{head,version}'=d.head_version::text AND d.payload#>>'{head,hash}'=d.head_hash
      AND d.payload#>>'{report,snapshot,id}'=r.snapshot_id::text AND d.payload#>>'{report,snapshot,version}'=r.snapshot_version::text
      AND d.payload#>>'{report,snapshot,sourceHash}'=r.snapshot_hash
      AND f.payload->>'schema'=f.schema_version AND f.payload->>'scope'=f.scope_hash AND f.payload->>'engine'=f.engine AND f.payload->>'graph'=v.graph
      AND f.payload->>'period'=r.period AND f.payload->>'revision'=r.revision::text AND f.payload#>>'{snapshot,id}'=r.snapshot_id::text
      AND f.payload#>>'{snapshot,version}'=r.snapshot_version::text AND f.payload#>>'{snapshot,sourceHash}'=r.snapshot_hash
      AND r.summary->>'schema'=f.schema_version AND r.summary->>'scope'=f.scope_hash AND r.summary->>'graph'=v.graph AND r.summary->>'engine'=f.engine
      AND r.summary->>'period'=r.period AND r.summary->>'revision'=r.revision::text AND r.summary#>>'{snapshot,id}'=r.snapshot_id::text
      AND r.summary#>>'{snapshot,version}'=r.snapshot_version::text AND r.summary#>>'{snapshot,sourceHash}'=r.snapshot_hash
      AND r.report->>'period'=r.period AND r.report->>'mode'='real' AND r.report#>>'{snapshot,id}'=r.snapshot_id::text
      AND r.report#>>'{snapshot,version}'=r.snapshot_version::text AND r.report#>>'{snapshot,sourceHash}'=r.snapshot_hash;
    IF n<>1 THEN RAISE EXCEPTION 'RUNTIME_SELECTION_NATIVE_HASH_INVALID' USING ERRCODE='23514'; END IF;
  END LOOP;
END $$;
CREATE FUNCTION public.rentabilidad_selection_manifest_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RUNTIME_SELECTION_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  PERFORM public.rentabilidad_selection_locks(); PERFORM public.rentabilidad_selection_gate();
  IF NEW.body->>'scope' IS DISTINCT FROM NEW.scope_hash OR NEW.body->>'digest' IS DISTINCT FROM NEW.digest
    OR NEW.body->>'revision' IS DISTINCT FROM NEW.revision::text OR NEW.body->>'sourceHash' IS DISTINCT FROM NEW.source_hash
    OR NEW.body->>'sourcePin' IS DISTINCT FROM NEW.source_pin
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_MANIFEST_INVALID' USING ERRCODE='23514'; END IF;
  PERFORM public.rentabilidad_selection_manifest_validate(NEW.body);
  RETURN NEW;
END $$;
CREATE FUNCTION public.rentabilidad_selection_event_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE head public.rentabilidad_runtime_selection_events%ROWTYPE; target public.rentabilidad_runtime_selection_manifests%ROWTYPE;
  b jsonb; current_rev bigint; current_hash text; request jsonb; duplicate public.rentabilidad_runtime_selection_events%ROWTYPE;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RUNTIME_SELECTION_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  PERFORM public.rentabilidad_selection_locks(); PERFORM public.rentabilidad_selection_gate(); b:=NEW.body;
  SELECT * INTO duplicate FROM public.rentabilidad_runtime_selection_events WHERE scope_hash=NEW.scope_hash AND request_id=NEW.request_id;
  IF FOUND THEN
    IF duplicate.body IS DISTINCT FROM b THEN RAISE EXCEPTION 'RUNTIME_SELECTION_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN NULL; -- Exact duplicate never advances the head, even after newer events.
  END IF;
  SELECT * INTO head FROM public.rentabilidad_runtime_selection_events WHERE scope_hash=NEW.scope_hash ORDER BY version DESC LIMIT 1;
  IF NEW.version<>coalesce(head.version,0)+1 OR NEW.previous_hash IS DISTINCT FROM head.event_hash
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_CAS_CONFLICT' USING ERRCODE='40001'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(b))<>13 OR b->>'schema' IS DISTINCT FROM 'PR25_RUNTIME_SELECTION_EVENT_V1'
    OR b->>'scope' IS DISTINCT FROM NEW.scope_hash OR b->>'version' IS DISTINCT FROM NEW.version::text
    OR b->>'previousHash' IS DISTINCT FROM NEW.previous_hash OR b->>'requestId' IS DISTINCT FROM NEW.request_id::text
    OR b->>'requestHash' IS DISTINCT FROM NEW.request_hash OR b->>'action' IS DISTINCT FROM NEW.action
    OR b->>'manifestDigest' IS DISTINCT FROM NEW.manifest_digest OR b->>'actorId' IS DISTINCT FROM '3'
    OR b->>'reason' IS DISTINCT FROM NEW.reason OR (b->>'createdAt')::timestamptz IS DISTINCT FROM NEW.created_at
    OR b->>'hash' IS DISTINCT FROM NEW.event_hash OR public.rentabilidad_selection_digest(b-'hash') IS DISTINCT FROM NEW.event_hash
    OR b#>>'{observedCurrent,revision}' IS DISTINCT FROM NEW.observed_revision::text
    OR b#>>'{observedCurrent,sourceHash}' IS DISTINCT FROM NEW.observed_source_hash
    OR (SELECT count(*) FROM jsonb_object_keys(b->'observedCurrent'))<>2
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_EVENT_INVALID' USING ERRCODE='23514'; END IF;
  request:=jsonb_build_object('requestId',NEW.request_id::text,'action',NEW.action,'manifestDigest',NEW.manifest_digest,'scope',NEW.scope_hash,
    'expectedVersion',(NEW.version-1)::text,'expectedEventHash',NEW.previous_hash,'expectedCurrent',b->'observedCurrent','actorId',3,'reason',NEW.reason);
  IF public.rentabilidad_selection_digest(request) IS DISTINCT FROM NEW.request_hash
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_REQUEST_HASH_INVALID' USING ERRCODE='23514'; END IF;
  SELECT revision INTO current_rev FROM public.rentabilidad_get_revisions WHERE graph='stage-business-blocks-material-get-v1' ORDER BY revision DESC LIMIT 1;
  current_hash:=public.rentabilidad_selection_current_source(current_rev);
  IF current_rev IS NULL OR NEW.observed_revision<>current_rev OR NEW.observed_source_hash IS DISTINCT FROM current_hash
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_SOURCE_CHANGED' USING ERRCODE='40001'; END IF;
  SELECT * INTO target FROM public.rentabilidad_runtime_selection_manifests WHERE scope_hash=NEW.scope_hash AND digest=NEW.manifest_digest;
  IF NOT FOUND OR target.revision>current_rev THEN RAISE EXCEPTION 'RUNTIME_SELECTION_TARGET_INVALID' USING ERRCODE='23514'; END IF;
  IF NEW.action='ACTIVATE' AND (current_hash IS NULL OR target.revision<>current_rev OR target.source_hash<>current_hash)
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_SOURCE_CHANGED' USING ERRCODE='40001'; END IF;
  IF NEW.action='ROLLBACK' AND NOT EXISTS(SELECT 1 FROM public.rentabilidad_runtime_selection_events WHERE scope_hash=NEW.scope_hash AND manifest_digest=NEW.manifest_digest)
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_ROLLBACK_TARGET_REQUIRED' USING ERRCODE='23514'; END IF;
  PERFORM public.rentabilidad_selection_manifest_validate(target.body); -- Recheck ORIGINAL native JOINs now, even for an old manifest.
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_selection_manifest_immutable BEFORE INSERT OR UPDATE OR DELETE
  ON public.rentabilidad_runtime_selection_manifests FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_selection_manifest_guard();
CREATE TRIGGER rentabilidad_selection_manifest_no_truncate BEFORE TRUNCATE
  ON public.rentabilidad_runtime_selection_manifests FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_selection_manifest_guard();
CREATE TRIGGER rentabilidad_selection_event_immutable BEFORE INSERT OR UPDATE OR DELETE
  ON public.rentabilidad_runtime_selection_events FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_selection_event_guard();
CREATE TRIGGER rentabilidad_selection_event_no_truncate BEFORE TRUNCATE
  ON public.rentabilidad_runtime_selection_events FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_selection_event_guard();
ALTER TABLE public.rentabilidad_runtime_selection_manifests ENABLE ALWAYS TRIGGER rentabilidad_selection_manifest_immutable;
ALTER TABLE public.rentabilidad_runtime_selection_manifests ENABLE ALWAYS TRIGGER rentabilidad_selection_manifest_no_truncate;
ALTER TABLE public.rentabilidad_runtime_selection_events ENABLE ALWAYS TRIGGER rentabilidad_selection_event_immutable;
ALTER TABLE public.rentabilidad_runtime_selection_events ENABLE ALWAYS TRIGGER rentabilidad_selection_event_no_truncate;
REVOKE ALL ON public.rentabilidad_runtime_selection_manifests,public.rentabilidad_runtime_selection_events FROM PUBLIC;
REVOKE UPDATE,DELETE,TRUNCATE ON public.rentabilidad_runtime_selection_manifests,public.rentabilidad_runtime_selection_events FROM io_staging_finanzas;
GRANT SELECT,INSERT ON public.rentabilidad_runtime_selection_manifests,public.rentabilidad_runtime_selection_events TO io_staging_finanzas;
REVOKE EXECUTE ON FUNCTION public.rentabilidad_selection_canonical(jsonb),public.rentabilidad_selection_digest(jsonb),public.rentabilidad_selection_gate(),
  public.rentabilidad_selection_locks(),public.rentabilidad_selection_current_source(bigint),public.rentabilidad_selection_manifest_validate(jsonb),public.rentabilidad_selection_manifest_guard(),public.rentabilidad_selection_event_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rentabilidad_selection_canonical(jsonb),public.rentabilidad_selection_digest(jsonb),public.rentabilidad_selection_gate(),
  public.rentabilidad_selection_locks(),public.rentabilidad_selection_current_source(bigint),public.rentabilidad_selection_manifest_validate(jsonb),public.rentabilidad_selection_manifest_guard(),public.rentabilidad_selection_event_guard() TO io_staging_finanzas;
