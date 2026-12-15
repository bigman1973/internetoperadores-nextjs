-- PR25: regresión de metadatos durables y cola; exclusivamente copia aislada STAGING.
-- Cargar TODO este archivo con client.query(sql), sin parámetros SQL posicionales.
-- El harness debe abrir ANTES una transacción REPEATABLE READ READ ONLY sobre
-- el socket Unix de la copia existente; ejecutar ROLLBACK al terminar o fallar.
-- No conectar a Railway, Production ni bases reales. Este archivo no conecta,
-- no publica, no encola, no crea fixtures/tablas temporales y no cambia settings.
--
-- Montaje externo permitido, dentro de esa MISMA transacción:
--   SET LOCAL pr25_test.expected_pending = 'true';   -- X < Y, antes del runtime Y
--   SET LOCAL pr25_test.expected_served = '40';      -- opcional: X observado
--   SET LOCAL pr25_test.expected_current = '42';     -- opcional: Y observado
--   SET LOCAL pr25_test.expected_phase = 'DETAIL';   -- opcional: fase observada
-- Después de publicar Y con el harness nativo autorizado, abrir OTRA RR/RO:
--   expected_pending='false', expected_served=Y, expected_current=Y,
--   expected_phase='COMPLETED'. No reutilizar el snapshot RR anterior.
-- El escenario false exige el checkpoint COMPLETED del worker: no es el estado
-- de bootstrap (paquete previo ya presente con trabajo recién creado en DETAIL).
-- Los números anteriores son ejemplos, no constantes de selección. Los únicos
-- GUC aceptados son expectativas; nunca sustituyen identidad, fuente o guardas.
-- expected_pending es obligatorio para evitar un éxito sin escenario definido.
--
-- Alcance: misma selección/orden numérico, joins históricos y comparaciones de
-- hashes/metadatos que durable-runtime-read.ts (rama STAGING). El hash de fuente
-- ACTUAL se reconstruye con bytes canónicos EXACTOS de readRuntimeSource; no se
-- usa jsonb::text como sustituto de canonicalJson. No se equiparan los hashes
-- runtime con los nativos: los DTO runtime incluyen overlays publicados.
-- No se duplica la validación/canonicalización de los DTO financieros completos;
-- su hash, bytes originales, privacidad y validación pertenecen a los tests TS.
-- No certifica que getReconciliation entregue publicationStatus ni que su handler
-- rechace escrituras mientras pending: comprobarlo con harness nativo + tests TS.
-- Caso cubierto: factura nueva que AVANZA el ledger X->Y y publicación posterior.
-- No certifica runtime_invalidated a igual revisión; aunque se compara la fuente
-- actual exactamente, la matriz de generaciones/reintentos de ese caso es TS.
-- Tampoco certifica autenticación de usuarios/sesiones ni integridad del backup:
-- el harness debe verificar la copia y autorizar su acceso SIN crear identidades.
-- Una excepción aborta la transacción: no capturarla como éxito ni imprimir datos.

DO $pr25_identity$
BEGIN
  IF pg_catalog.current_database() IS DISTINCT FROM 'io_staging_finanzas'
     OR current_user IS DISTINCT FROM 'io_staging_finanzas'
     OR pg_catalog.current_setting('port') IS DISTINCT FROM '5432'
     OR pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'on'
     OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'repeatable read'
     OR pg_catalog.current_setting('session_replication_role') IS DISTINCT FROM 'origin'
     OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.inet_client_addr() IS NOT NULL
  THEN
    RAISE EXCEPTION 'PR25_TEST_ISOLATED_STAGING_RR_RO_SOCKET_REQUIRED'
      USING ERRCODE = '55000';
  END IF;
END
$pr25_identity$ LANGUAGE plpgsql;

DO $pr25_regression$
DECLARE
  c_graph CONSTANT text := 'stage-business-blocks-material-get-v1';
  runtime_schema CONSTANT text := 'PR25_RUNTIME_PRESENTATION_V1';
  runtime_scope CONSTANT text := '6653f7255a9aaa303b229d31787be30860eee70ae55a881c624b1e13962b5cb6';
  fast_schema CONSTANT text := 'io-stage-fast-summary-20261205-v1';
  fast_scope CONSTANT text := '55e29e6c614f2b11c3428c6e95f7648f11e252622c98f83359d70bcde5e71cbd';
  detail_schema CONSTANT text := 'io-rentabilidad-public-detail-20261206-v1';
  detail_conversion CONSTANT text := 'compact-mode-public-detail-v1';
  detail_scope CONSTANT text := '81160159a2e155738a94f47311d6b60df9c5cccde4180408e0032b5afc6f36da';
  c_engine CONSTANT text := '2026-12-06.business-blocks-v9-pr18-invoice-classification';
  sha CONSTANT text := '^[a-f0-9]{64}$';
  uuid_pattern CONSTANT text := '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
  periods CONSTANT text[] := ARRAY['2026-01','2026-02','2026-03','2026-04',
    '2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12'];
  dependencies CONSTANT text[] := ARRAY['facturas','facturas_emitidas','facturas_recibidas',
    'vinculaciones_facturas','componentes_venta_servicio','proveedores_venta_referencia',
    'contratos_draxton','empresas_grupo_draxton','clientes_web','contratos_proveedor_draxton',
    'rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
    'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton',
    'imputaciones_coste_cliente','repartos_coste_cliente','documentos_coste_operadora',
    'fuentes_coste_operadora'];
  required_tables CONSTANT text[] := ARRAY['public.rentabilidad_get_revisions',
    'public.rentabilidad_runtime_presentations','public.rentabilidad_snapshots',
    'public.rentabilidad_public_detail_reports','public.rentabilidad_public_month_summaries',
    'public.rentabilidad_pr25_panel_context','public.rentabilidad_reconciliation_events',
    'public.facturas_recibidas','public.movimientos_bancarios'];
  expected_pending text := pg_catalog.current_setting('pr25_test.expected_pending', true);
  expected_served text := nullif(pg_catalog.current_setting('pr25_test.expected_served', true),'');
  expected_current text := nullif(pg_catalog.current_setting('pr25_test.expected_current', true),'');
  expected_phase text := nullif(pg_catalog.current_setting('pr25_test.expected_phase', true),'');
  table_name text;
  expected_revision text;
  current_revision bigint;
  served_revision bigint;
  served_source_hash text;
  current_source_hash text;
  selected_source_pin text;
  source_text text;
  heads_text text;
  context_text text;
  events_text text;
  annual_invoice_text text;
  annual_charge_text text;
  head record;
  candidate record;
  package_metadata record;
  job record;
  n integer;
  head_count integer := 0;
  last_period text := '';
  native_current_complete boolean;
  pending boolean;
  status_phase text;
  package_found boolean := false;
  page_offset integer := 0;
  page_count integer;
BEGIN
  -- Guardas repetidas: este bloque tampoco es ejecutable aislado fuera de RR/RO.
  IF pg_catalog.current_database() IS DISTINCT FROM 'io_staging_finanzas'
     OR current_user IS DISTINCT FROM 'io_staging_finanzas'
     OR pg_catalog.current_setting('port') IS DISTINCT FROM '5432'
     OR pg_catalog.current_setting('transaction_read_only') IS DISTINCT FROM 'on'
     OR pg_catalog.current_setting('transaction_isolation') IS DISTINCT FROM 'repeatable read'
     OR pg_catalog.current_setting('session_replication_role') IS DISTINCT FROM 'origin'
     OR pg_catalog.inet_server_addr() IS NOT NULL
     OR pg_catalog.inet_client_addr() IS NOT NULL
  THEN
    RAISE EXCEPTION 'PR25_TEST_ISOLATED_STAGING_RR_RO_SOCKET_REQUIRED' USING ERRCODE='55000';
  END IF;

  IF expected_pending IS NULL OR expected_pending NOT IN ('true','false') THEN
    RAISE EXCEPTION 'PR25_TEST_EXPECTED_PENDING_TRUE_OR_FALSE_REQUIRED' USING ERRCODE='22023';
  END IF;
  FOREACH expected_revision IN ARRAY ARRAY[expected_served,expected_current] LOOP
    IF expected_revision IS NOT NULL THEN
      IF expected_revision !~ '^[1-9][0-9]{0,18}$' THEN
        RAISE EXCEPTION 'PR25_TEST_EXPECTED_REVISION_INVALID' USING ERRCODE='22023';
      END IF;
      IF expected_revision::numeric > 9223372036854775807::numeric THEN
        RAISE EXCEPTION 'PR25_TEST_EXPECTED_REVISION_OUT_OF_BIGINT' USING ERRCODE='22023';
      END IF;
    END IF;
  END LOOP;
  IF expected_phase IS NOT NULL AND expected_phase NOT IN ('DETAIL','SUMMARY','RUNTIME','COMPLETED','ERROR') THEN
    RAISE EXCEPTION 'PR25_TEST_EXPECTED_PHASE_INVALID' USING ERRCODE='22023';
  END IF;

  IF pg_catalog.to_regclass('rentabilidad_derived.publication_jobs') IS NULL
     OR pg_catalog.to_regclass('public.rentabilidad_derived_publication_jobs') IS NOT NULL
     OR pg_catalog.to_regprocedure('rentabilidad_derived.enqueue(bigint,boolean)') IS NULL
  THEN
    RAISE EXCEPTION 'PR25_TEST_DERIVED_NAMESPACE_INVALID' USING ERRCODE='55000';
  END IF;
  FOREACH table_name IN ARRAY required_tables LOOP
    IF pg_catalog.to_regclass(table_name) IS NULL THEN
      RAISE EXCEPTION 'PR25_TEST_NATIVE_INSTALLATION_MISSING' USING ERRCODE='55000';
    END IF;
  END LOOP;

  -- Anclas append-only existentes; se inspeccionan, nunca se modifican.
  SELECT count(*)::integer INTO n FROM pg_catalog.pg_trigger t
  WHERE t.tgenabled='A' AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
    AND (
      (t.tgrelid=pg_catalog.to_regclass('public.rentabilidad_runtime_presentations')
       AND t.tgfoid=pg_catalog.to_regprocedure('public.rentabilidad_runtime_append_only()')
       AND ((t.tgname='rentabilidad_runtime_immutable' AND t.tgtype=31)
         OR (t.tgname='rentabilidad_runtime_no_truncate' AND t.tgtype=34)))
      OR (t.tgrelid=pg_catalog.to_regclass('public.rentabilidad_pr25_panel_context')
       AND t.tgfoid=pg_catalog.to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
       AND ((t.tgname='rentabilidad_pr25_panel_context_no_mutation' AND t.tgtype=31)
         OR (t.tgname='rentabilidad_pr25_panel_context_no_truncate' AND t.tgtype=34)))
      OR (t.tgrelid=pg_catalog.to_regclass('public.rentabilidad_reconciliation_events')
       AND t.tgfoid=pg_catalog.to_regprocedure('public.rentabilidad_reconciliation_append_only()')
       AND ((t.tgname='rentabilidad_reconciliation_no_mutation' AND t.tgtype=31)
         OR (t.tgname='rentabilidad_reconciliation_no_truncate' AND t.tgtype=34)))
    ) LIMIT 1;
  IF n IS DISTINCT FROM 6 THEN
    RAISE EXCEPTION 'PR25_TEST_RUNTIME_SOURCE_IMMUTABILITY_INVALID' USING ERRCODE='55000';
  END IF;
  SELECT count(*)::integer INTO n FROM pg_catalog.pg_trigger t
  WHERE t.tgrelid=pg_catalog.to_regclass('public.rentabilidad_public_detail_reports')
    AND t.tgname='rentabilidad_detail_immutable' AND t.tgenabled='A' AND t.tgtype=58
    AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
    AND t.tgfoid=pg_catalog.to_regprocedure('public.rentabilidad_detail_append_only()') LIMIT 1;
  IF n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'PR25_TEST_DETAIL_IMMUTABILITY_INVALID' USING ERRCODE='55000';
  END IF;
  SELECT count(*)::integer INTO n FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
  JOIN pg_catalog.pg_namespace ns ON ns.oid=c.relnamespace
  WHERE ns.nspname='public' AND c.relname=ANY(dependencies)
    AND t.tgname='rentabilidad_fast_get_revision' AND t.tgenabled='A' AND t.tgtype=62
    AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
    AND t.tgfoid=pg_catalog.to_regprocedure('public.rentabilidad_get_revision_bump()') LIMIT 1;
  IF n IS DISTINCT FROM pg_catalog.cardinality(dependencies) THEN
    RAISE EXCEPTION 'PR25_TEST_LEDGER_DEPENDENCIES_INVALID' USING ERRCODE='55000';
  END IF;

  -- Valor bigint real del ledger cualificado; nunca MAX(revision::text).
  SELECT v.revision INTO current_revision FROM public.rentabilidad_get_revisions v
  WHERE v.graph=c_graph ORDER BY v.revision DESC LIMIT 1;
  IF current_revision IS NULL OR current_revision<=0 THEN
    RAISE EXCEPTION 'PR25_TEST_CURRENT_REVISION_MISSING' USING ERRCODE='55000';
  END IF;
  IF expected_current IS NOT NULL AND current_revision IS DISTINCT FROM expected_current::bigint THEN
    RAISE EXCEPTION 'PR25_TEST_CURRENT_REVISION_UNEXPECTED' USING ERRCODE='23514';
  END IF;

  -- Fuente actual idéntica a readRuntimeSource. Aquí SÍ se usa el head actual;
  -- en los paquetes históricos, más abajo, exclusivamente el head ORIGINAL.
  heads_text := '[';
  FOR head IN
    SELECT m.period,s.id,s.version,s.source_hash AS hash,
      d.report_hash AS detail_hash,f.projection_hash AS summary_hash
    FROM pg_catalog.unnest(periods) AS m(period)
    CROSS JOIN LATERAL (
      SELECT s0.id,s0.version,s0.source_hash FROM public.rentabilidad_snapshots s0
      WHERE s0.month=m.period
      ORDER BY CASE WHEN s0.kind='PROYECCION' THEN 0 ELSE 1 END,s0.kind ASC,s0.version DESC LIMIT 1
    ) s
    JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real'
      AND d.period=m.period AND d.revision=current_revision AND d.head_id=s.id::uuid
      AND d.head_version=s.version AND d.head_hash=s.source_hash AND d.scope_hash=detail_scope
      AND d.engine=c_engine AND d.schema_version=detail_schema AND d.conversion_version=detail_conversion
    JOIN public.rentabilidad_public_month_summaries f ON f.scope_hash=fast_scope AND f.period=m.period
      AND f.revision=current_revision AND f.snapshot_id=s.id AND f.snapshot_version=s.version
      AND f.snapshot_hash=s.source_hash
    ORDER BY m.period LIMIT 13
  LOOP
    -- Un subconjunto ordenado es un gap normal; duplicados/corrupción NO son gap.
    IF head.period IS NULL OR NOT head.period=ANY(periods) OR head.period<=last_period
       OR (head.id ~* uuid_pattern) IS NOT TRUE OR head.version IS NULL OR head.version<=0
       OR (head.hash ~ sha) IS NOT TRUE OR (head.detail_hash ~ sha) IS NOT TRUE
       OR (head.summary_hash ~ sha) IS NOT TRUE
    THEN
      RAISE EXCEPTION 'PR25_TEST_CURRENT_NATIVE_HEAD_CORRUPT' USING ERRCODE='23514';
    END IF;
    head_count := head_count+1;
    IF head_count>1 THEN heads_text := heads_text||','; END IF;
    heads_text := heads_text||'{"detailHash":'||pg_catalog.to_json(head.detail_hash)::text
      ||',"hash":'||pg_catalog.to_json(head.hash)::text||',"id":'||pg_catalog.to_json(head.id)::text
      ||',"period":'||pg_catalog.to_json(head.period)::text
      ||',"summaryHash":'||pg_catalog.to_json(head.summary_hash)::text
      ||',"version":'||head.version::text||'}';
    last_period := head.period;
  END LOOP;
  heads_text := heads_text||']';
  native_current_complete := head_count=12;
  IF head_count>12 THEN
    RAISE EXCEPTION 'PR25_TEST_CURRENT_NATIVE_COVERAGE_INVALID' USING ERRCODE='23514';
  END IF;

  IF native_current_complete THEN
    SELECT '['||coalesce(pg_catalog.string_agg(x.body,','),'')||']' INTO context_text
    FROM (
      SELECT '{"source_hash":'||pg_catalog.to_json(c.source_hash)::text
        ||',"version":'||c.version::text||'}' AS body
      FROM public.rentabilidad_pr25_panel_context c WHERE c.year='2026'
      ORDER BY c.version DESC LIMIT 1
    ) x LIMIT 1;
    SELECT '[{"count":'||pg_catalog.to_json(count(*)::text)::text
      ||',"hash":'||pg_catalog.to_json(pg_catalog.md5(coalesce(
        pg_catalog.string_agg(e.id::text||':'||e.source_hash,',' ORDER BY e.id),'')))::text||'}]'
    INTO events_text FROM public.rentabilidad_reconciliation_events e LIMIT 1;
    -- Son los dos probes acotados EXACTOS del producto; sólo sale su digest.
    SELECT '[{"hash":'||pg_catalog.to_json(pg_catalog.md5(coalesce(
      pg_catalog.string_agg(pg_catalog.row_to_json(s)::text,',' ORDER BY s.id),'')))::text||'}]'
    INTO annual_invoice_text FROM (
      SELECT i.id::text,i.num_factura,i.fecha::text,i.base::text,i.estado
      FROM public.facturas_recibidas i
      WHERE i.id::text='f1f5324b-5624-469c-8b44-bcc6567766a1'
        AND i.num_factura='231001' AND i.fecha::date='2026-10-08'::date LIMIT 2
    ) s LIMIT 1;
    SELECT '[{"hash":'||pg_catalog.to_json(pg_catalog.md5(coalesce(
      pg_catalog.string_agg(pg_catalog.row_to_json(s)::text,',' ORDER BY s.id),'')))::text||'}]'
    INTO annual_charge_text FROM (
      SELECT b.id::text,b.fecha_operacion::text,b.fecha_valor::text,b.importe::text,
        b.tercero,b.conciliado,b.factura_id::text,b.duplicado_de_id::text
      FROM public.movimientos_bancarios b
      WHERE b.id::text='13c60ed8-4044-4dee-bc25-c1b96b541a7d'
        AND b.fecha_valor::date='2026-10-27'::date LIMIT 2
    ) s LIMIT 1;
    source_text := '{"annualCharge":'||annual_charge_text||',"annualInvoice":'||annual_invoice_text
      ||',"context":'||context_text||',"events":'||events_text||',"heads":'||heads_text
      ||',"revision":'||pg_catalog.to_json(current_revision::text)::text
      ||',"schema":'||pg_catalog.to_json(runtime_schema)::text
      ||',"scope":'||pg_catalog.to_json(runtime_scope)::text||'}';
    current_source_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(source_text,'UTF8')),'hex');
    IF (current_source_hash ~ sha) IS NOT TRUE THEN
      RAISE EXCEPTION 'PR25_TEST_CURRENT_SOURCE_HASH_INVALID' USING ERRCODE='23514';
    END IF;
  END IF;

  -- Paginación por PAQUETE, nunca por mes. Una publicación parcial más nueva
  -- no desplaza el paquete anterior; una completa corrupta NO se oculta.
  LOOP
    page_count := 0;
    FOR candidate IN
      SELECT r.revision,r.source_hash,max(r.prepared_at) AS completed_at
      FROM public.rentabilidad_runtime_presentations r
      WHERE r.scope_hash=runtime_scope AND r.schema_version=runtime_schema
        AND r.period=ANY(periods) AND r.revision<=current_revision
      GROUP BY r.revision,r.source_hash
      HAVING count(*)=12 AND count(DISTINCT r.period)=12
      ORDER BY r.revision DESC,max(r.prepared_at) DESC,r.source_hash DESC LIMIT 25 OFFSET page_offset
    LOOP
      page_count := page_count+1;
      IF candidate.revision IS NULL OR candidate.revision<=0 OR (candidate.source_hash ~ sha) IS NOT TRUE THEN
        RAISE EXCEPTION 'PR25_TEST_PACKAGE_HEAD_MISMATCH' USING ERRCODE='23514';
      END IF;
      SELECT count(*)::integer AS rows,pg_catalog.array_agg(x.period ORDER BY x.period) AS months,
        min(x.source_pin) AS source_pin,count(DISTINCT x.source_pin)::integer AS pins,
        pg_catalog.bool_and(x.valid IS TRUE) AS valid
      INTO package_metadata FROM (
        SELECT r.period,d.source_pin,
          (r.actor_id=3 AND r.snapshot_id::text ~* uuid_pattern AND r.snapshot_version>0
           AND r.snapshot_hash ~ sha AND d.report_hash ~ sha AND f.projection_hash ~ sha
           AND r.summary_hash ~ sha AND r.report_hash ~ sha AND d.source_pin ~ sha
           AND d.payload->>'seal' ~ sha
           AND d.payload->>'reportHash'=d.report_hash AND d.payload->>'parityHash'=d.report_hash
           AND d.payload->>'sourcePin'=d.source_pin AND f.payload->>'projectionHash'=f.projection_hash
           -- DETAIL: scalars/payload contra columnas nativas de la revisión original.
           AND d.payload->>'schema'=d.schema_version AND d.payload->>'conversion'=d.conversion_version
           AND d.payload->>'environment'=d.environment AND d.payload->>'scope'=d.scope_hash
           AND d.payload->>'engine'=d.engine AND d.payload->>'period'=d.period AND d.payload->>'mode'=d.mode
           AND d.payload#>>'{head,revision}'=d.revision::text AND d.payload#>>'{head,id}'=d.head_id::text
           AND d.payload#>>'{head,version}'=d.head_version::text AND d.payload#>>'{head,hash}'=d.head_hash
           AND d.payload#>>'{report,snapshot,id}'=r.snapshot_id::text
           AND d.payload#>>'{report,snapshot,version}'=r.snapshot_version::text
           AND d.payload#>>'{report,snapshot,sourceHash}'=r.snapshot_hash
           -- SUMMARY nativo: su projectionHash, NO el hash del DTO runtime.
           AND f.payload->>'schema'=f.schema_version AND f.payload->>'scope'=f.scope_hash
           AND f.payload->>'engine'=f.engine AND f.payload->>'graph'=c_graph
           AND f.payload->>'period'=r.period AND f.payload->>'revision'=r.revision::text
           AND f.payload#>>'{snapshot,id}'=r.snapshot_id::text
           AND f.payload#>>'{snapshot,version}'=r.snapshot_version::text
           AND f.payload#>>'{snapshot,sourceHash}'=r.snapshot_hash
           -- DTO runtime original, nunca reetiquetado con current_revision.
           AND r.summary->>'schema'=fast_schema AND r.summary->>'scope'=fast_scope
           AND r.summary->>'engine'=c_engine AND r.summary->>'graph'=c_graph
           AND r.summary->>'period'=r.period AND r.summary->>'revision'=r.revision::text
           AND r.summary#>>'{snapshot,id}'=r.snapshot_id::text
           AND r.summary#>>'{snapshot,version}'=r.snapshot_version::text
           AND r.summary#>>'{snapshot,sourceHash}'=r.snapshot_hash
           AND r.report->>'period'=r.period AND r.report->>'mode'='real'
           AND r.report#>>'{snapshot,id}'=r.snapshot_id::text
           AND r.report#>>'{snapshot,version}'=r.snapshot_version::text
           AND r.report#>>'{snapshot,sourceHash}'=r.snapshot_hash) AS valid
        FROM public.rentabilidad_runtime_presentations r
        JOIN public.rentabilidad_get_revisions v ON v.revision=r.revision AND v.graph=c_graph
        JOIN public.rentabilidad_snapshots s ON s.id=r.snapshot_id::text AND s.month=r.period
          AND s.version=r.snapshot_version AND s.source_hash=r.snapshot_hash
        JOIN public.rentabilidad_public_detail_reports d ON d.environment='STAGING' AND d.mode='real'
          AND d.period=r.period AND d.revision=r.revision AND d.head_id=r.snapshot_id
          AND d.head_version=r.snapshot_version AND d.head_hash=r.snapshot_hash AND d.scope_hash=detail_scope
          AND d.engine=c_engine AND d.schema_version=detail_schema AND d.conversion_version=detail_conversion
        JOIN public.rentabilidad_public_month_summaries f ON f.period=r.period AND f.revision=r.revision
          AND f.snapshot_id=r.snapshot_id::text AND f.snapshot_version=r.snapshot_version
          AND f.snapshot_hash=r.snapshot_hash AND f.scope_hash=fast_scope AND f.engine=c_engine
          AND f.schema_version=fast_schema
        WHERE r.scope_hash=runtime_scope AND r.schema_version=runtime_schema
          AND r.revision=candidate.revision AND r.source_hash=candidate.source_hash
          AND r.period=ANY(periods) ORDER BY r.period LIMIT 13
      ) x LIMIT 1;
      -- Exactamente como producto: cobertura nativa incompleta descarta TODO el paquete.
      IF package_metadata.rows<12 THEN CONTINUE; END IF;
      IF package_metadata.rows IS DISTINCT FROM 12 OR package_metadata.months IS DISTINCT FROM periods THEN
        RAISE EXCEPTION 'PR25_TEST_PACKAGE_COVERAGE_MISMATCH' USING ERRCODE='23514';
      END IF;
      IF package_metadata.valid IS DISTINCT FROM true OR package_metadata.pins IS DISTINCT FROM 1 THEN
        RAISE EXCEPTION 'PR25_TEST_PACKAGE_HASH_METADATA_MISMATCH' USING ERRCODE='23514';
      END IF;
      served_revision := candidate.revision;
      served_source_hash := candidate.source_hash;
      selected_source_pin := package_metadata.source_pin;
      package_found := true;
      EXIT;
    END LOOP;
    EXIT WHEN package_found;
    IF page_count<25 THEN
      RAISE EXCEPTION 'PR25_TEST_COMPLETE_DURABLE_PACKAGE_MISSING' USING ERRCODE='55000';
    END IF;
    page_offset := page_offset+25;
  END LOOP;

  IF served_revision>current_revision OR (selected_source_pin ~ sha) IS NOT TRUE THEN
    RAISE EXCEPTION 'PR25_TEST_SERVED_PACKAGE_INVALID' USING ERRCODE='23514';
  END IF;
  IF expected_served IS NOT NULL AND served_revision IS DISTINCT FROM expected_served::bigint THEN
    RAISE EXCEPTION 'PR25_TEST_SERVED_REVISION_UNEXPECTED' USING ERRCODE='23514';
  END IF;
  -- undefined currentSourceHash del producto equivale aquí a NULL, y SIEMPRE pending.
  pending := served_revision<>current_revision OR current_source_hash IS DISTINCT FROM served_source_hash;
  status_phase := CASE WHEN NOT pending THEN NULL WHEN current_source_hash IS NULL
    THEN 'CURRENT_NATIVE_BASE_PENDING' ELSE 'DERIVED_PUBLICATION_PENDING' END;
  IF pending IS DISTINCT FROM (expected_pending='true') THEN
    RAISE EXCEPTION 'PR25_TEST_PENDING_UNEXPECTED' USING ERRCODE='23514';
  END IF;
  IF expected_pending='true' AND served_revision>=current_revision THEN
    RAISE EXCEPTION 'PR25_TEST_INVOICE_LEDGER_ADVANCE_SCENARIO_REQUIRED' USING ERRCODE='23514';
  END IF;
  IF NOT pending AND (served_revision IS DISTINCT FROM current_revision
     OR NOT native_current_complete OR current_source_hash IS DISTINCT FROM served_source_hash) THEN
    RAISE EXCEPTION 'PR25_TEST_PUBLISHED_SOURCE_NOT_CURRENT' USING ERRCODE='23514';
  END IF;

  SELECT count(*)::integer AS rows,pg_catalog.bool_and(NOT j.superseded) AS nonsuperseded,
    min(j.phase) AS phase,pg_catalog.bool_and(j.generation>0 AND j.desired_generation>=j.generation) AS generations_valid,
    pg_catalog.bool_and(j.generation=j.desired_generation) AS generation_complete,
    pg_catalog.bool_and(j.lease_token IS NULL AND j.lease_expires_at IS NULL) AS no_lease,
    min(j.checkpoint#>>'{runtime,sourceHash}') AS checkpoint_source_hash
  INTO job FROM (
    SELECT j0.phase,j0.superseded,j0.generation,j0.desired_generation,
      j0.lease_token,j0.lease_expires_at,j0.checkpoint
    FROM rentabilidad_derived.publication_jobs j0
    WHERE j0.environment='STAGING' AND j0.graph=c_graph AND j0.revision=current_revision LIMIT 2
  ) j LIMIT 1;
  IF job.rows IS DISTINCT FROM 1 OR job.nonsuperseded IS DISTINCT FROM true
     OR job.generations_valid IS DISTINCT FROM true
     OR job.phase IS NULL OR job.phase NOT IN ('DETAIL','SUMMARY','RUNTIME','COMPLETED','ERROR') THEN
    RAISE EXCEPTION 'PR25_TEST_CURRENT_JOB_INVALID_OR_SUPERSEDED' USING ERRCODE='23514';
  END IF;
  IF expected_phase IS NOT NULL AND job.phase IS DISTINCT FROM expected_phase THEN
    RAISE EXCEPTION 'PR25_TEST_JOB_PHASE_UNEXPECTED' USING ERRCODE='23514';
  END IF;
  IF pending AND job.phase='COMPLETED' THEN
    RAISE EXCEPTION 'PR25_TEST_PENDING_JOB_FALSE_COMPLETION' USING ERRCODE='23514';
  END IF;
  IF NOT pending AND (job.phase IS DISTINCT FROM 'COMPLETED'
     OR job.generation_complete IS DISTINCT FROM true OR job.no_lease IS DISTINCT FROM true
     OR job.checkpoint_source_hash IS DISTINCT FROM served_source_hash) THEN
    RAISE EXCEPTION 'PR25_TEST_COMPLETED_JOB_PUBLICATION_MISMATCH' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM rentabilidad_derived.publication_jobs j
    WHERE j.environment='STAGING' AND j.graph=c_graph
      AND ((j.revision<current_revision AND NOT j.superseded) OR j.revision>current_revision) LIMIT 1
  ) THEN
    RAISE EXCEPTION 'PR25_TEST_JOB_SUPERSESSION_OR_FUTURE_REVISION_INVALID' USING ERRCODE='23514';
  END IF;

  -- Sólo scalars de control; ningún DTO, fuente financiera ni dato personal se emite.
  RAISE NOTICE 'PR25_TEST_PASS servedRevision=% currentRevision=% pending=% statusPhase=% jobPhase=% runtimeMonths=12',
    served_revision,current_revision,pending,coalesce(status_phase,'NONE'),job.phase;
END
$pr25_regression$ LANGUAGE plpgsql;
