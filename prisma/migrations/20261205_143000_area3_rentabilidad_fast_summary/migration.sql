-- STAGING ONLY. Explicit single-file execution after review; never migrate deploy.
-- Additive ledger, not a mutable source counter. No source/personal data is copied.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR inet_server_port()<>5432 THEN
    RAISE EXCEPTION 'FAST_SUMMARY_STAGING_REQUIRED';
  END IF;
END $$;
CREATE TABLE rentabilidad_get_revisions (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY CHECK(revision>0),
  graph text NOT NULL CHECK(graph='stage-business-blocks-material-get-v1'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION rentabilidad_get_revision_bump() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_STAGING_REQUIRED';
  END IF;
  -- Shared source writer order. Lock held to COMMIT: later committed revisions
  -- cannot overtake an uncommitted revision. IDENTITY remains monotonic even for
  -- an old RR writer, without forcing otherwise-valid source writes to fail.
  -- Rolled-back statements may leave sequence gaps, never visible ledger rows.
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0));
  INSERT INTO public.rentabilidad_get_revisions(graph)
    VALUES('stage-business-blocks-material-get-v1');
  RETURN NULL;
END $$;
CREATE TABLE rentabilidad_public_month_summaries (
  scope_hash text NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'),
  revision bigint NOT NULL REFERENCES rentabilidad_get_revisions(revision),
  period text NOT NULL CHECK(period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  snapshot_id text NOT NULL,
  snapshot_version integer NOT NULL CHECK(snapshot_version>0),
  snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
  engine text NOT NULL,
  schema_version text NOT NULL CHECK(schema_version='io-stage-fast-summary-20261205-v1'),
  projection_hash text NOT NULL CHECK(projection_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<65536),
  prepared_at timestamptz NOT NULL,
  PRIMARY KEY(scope_hash,revision,period,engine,schema_version)
);
CREATE FUNCTION rentabilidad_fast_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'FAST_SUMMARY_APPEND_ONLY'; END $$;
CREATE TRIGGER rentabilidad_get_revisions_immutable BEFORE UPDATE OR DELETE ON rentabilidad_get_revisions FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_fast_append_only();
CREATE TRIGGER rentabilidad_get_revisions_no_truncate BEFORE TRUNCATE ON rentabilidad_get_revisions FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_fast_append_only();
CREATE TRIGGER rentabilidad_public_month_summaries_immutable BEFORE UPDATE OR DELETE ON rentabilidad_public_month_summaries FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_fast_append_only();
CREATE TRIGGER rentabilidad_public_month_summaries_no_truncate BEFORE TRUNCATE ON rentabilidad_public_month_summaries FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_fast_append_only();
-- ONLY actual GET dependencies (reader + installation material overlay). Payroll,
-- private people/config used solely by REBUILD are deliberately absent.
-- rentabilidad_versiones covers contract classification, mayorista/material heads,
-- cost alias reservations. Snapshots cover inserts AND hypothetical in-place edits.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
    'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
    'empresas_grupo_draxton','clientes_web','contratos_proveedor_draxton',
    'rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
    'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton',
    'imputaciones_coste_cliente','repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora'
  ] LOOP
    EXECUTE format('CREATE TRIGGER rentabilidad_fast_get_revision BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_get_revision_bump()',t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ALWAYS TRIGGER rentabilidad_fast_get_revision',t);
  END LOOP;
END $$;
INSERT INTO rentabilidad_get_revisions(graph) VALUES('stage-business-blocks-material-get-v1');
REVOKE ALL ON rentabilidad_get_revisions,rentabilidad_public_month_summaries FROM PUBLIC;
COMMENT ON TABLE rentabilidad_public_month_summaries IS 'Stage-only strict public allowlist; twelve monthly rows per revision; no source snapshot, documents, OCR or private people';
