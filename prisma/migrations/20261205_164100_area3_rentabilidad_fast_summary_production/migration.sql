-- PRODUCTION ONLY / OPTIONAL EXPLICIT SINGLE FILE. Never prisma migrate deploy.
-- Separate objects from Stage f803; zero source rows copied/updated. Execute this
-- reviewed file inside ONE explicit transaction after operator DSN host/port proof.
DO $$ DECLARE t text; BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR current_setting('port')::int IS DISTINCT FROM 5432
    OR current_setting('session_replication_role')<>'origin' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_PRODUCTION_REQUIRED';
  END IF;
  FOREACH t IN ARRAY ARRAY[
    'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
    'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
    'contratos_proveedor_draxton','personal_contratos_draxton','nominas',
    'guardia_asignaciones','guardia_config','empresas_grupo_draxton','clientes_web',
    'rentabilidad_versiones','rentabilidad_lineas','rentabilidad_snapshots','rentabilidad_versiones_privadas',
    'rentabilidad_publicaciones_analiticas'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND c.relname=t
      AND c.relkind='r' AND r.rolname=current_user) THEN
      RAISE EXCEPTION 'FAST_SUMMARY_DEPENDENCY_OWNER_REQUIRED';
    END IF;
  END LOOP;
END $$;
CREATE TABLE public.rentabilidad_production_fast_revisions (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY CHECK(revision>0),
  graph text NOT NULL CHECK(graph='production-business-blocks-publication-pin18-v1'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION public.rentabilidad_production_fast_bump() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_PRODUCTION_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  INSERT INTO public.rentabilidad_production_fast_revisions(graph) VALUES('production-business-blocks-publication-pin18-v1');
  RETURN NULL;
END $$;
CREATE TABLE public.rentabilidad_production_fast_summaries (
  scope_hash text NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'),
  revision bigint NOT NULL REFERENCES public.rentabilidad_production_fast_revisions(revision),
  period text NOT NULL CHECK(period ~ '^2026-(0[1-9]|1[0-2])$'),
  publication_id uuid NOT NULL,
  publication_version integer NOT NULL CHECK(publication_version>0),
  publication_manifest_hash text NOT NULL CHECK(publication_manifest_hash ~ '^[a-f0-9]{64}$'),
  publication_payload_hash text NOT NULL CHECK(publication_payload_hash ~ '^[a-f0-9]{64}$'),
  source_pin text NOT NULL CHECK(source_pin ~ '^[a-f0-9]{64}$'),
  engine text NOT NULL,
  schema_version text NOT NULL CHECK(schema_version='io-production-fast-summary-20261205-v1'),
  projection_hash text NOT NULL CHECK(projection_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<65536),
  prepared_at timestamptz NOT NULL,
  PRIMARY KEY(scope_hash,revision,period,engine,schema_version)
);
CREATE FUNCTION public.rentabilidad_production_fast_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'FAST_SUMMARY_APPEND_ONLY'; END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['rentabilidad_production_fast_revisions','rentabilidad_production_fast_summaries'] LOOP
    EXECUTE format('CREATE TRIGGER rentabilidad_production_fast_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_production_fast_append_only()',t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER rentabilidad_production_fast_immutable',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY[
    'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
    'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
    'contratos_proveedor_draxton','personal_contratos_draxton','nominas',
    'guardia_asignaciones','guardia_config','empresas_grupo_draxton','clientes_web',
    'rentabilidad_versiones','rentabilidad_lineas','rentabilidad_snapshots','rentabilidad_versiones_privadas',
    'rentabilidad_publicaciones_analiticas'
  ] LOOP
    EXECUTE format('CREATE TRIGGER rentabilidad_production_fast_revision BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_production_fast_bump()',t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER rentabilidad_production_fast_revision',t);
  END LOOP;
END $$;
INSERT INTO public.rentabilidad_production_fast_revisions(graph) VALUES('production-business-blocks-publication-pin18-v1');
REVOKE ALL ON public.rentabilidad_production_fast_revisions,public.rentabilidad_production_fast_summaries FROM PUBLIC;
COMMENT ON TABLE public.rentabilidad_production_fast_summaries IS 'Production only; public aggregate DTO; exact engine/publication/pin18/revision; no source payload, individual costs, PII, documents or new material';
