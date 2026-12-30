-- M8 / DRAXTON 24 — anulación quirúrgica de la copia FI id 509a720a-8ad7-47f0-b23c-23064ca1424e.
-- EJECUCIÓN EXCLUSIVA A4 sobre copia restaurable Railway/PostgreSQL.
-- No ejecutar contra ISP, ni contra Factura nativa, ni contra B4, ni contra usuarios/ACL.
-- A4 debe establecer en ESTA sesión, antes de ejecutar el fichero:
--   SET m8.audit_actor_id = '<id entero del UsuarioAdmin real SUPER_ADMIN activo>';
--   SET m8.release_sha = '<40 hex de la revisión aprobada>';

BEGIN;
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
SET LOCAL search_path TO public;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $m8$
DECLARE
  v_actor_text text := current_setting('m8.audit_actor_id', true);
  v_sha text := current_setting('m8.release_sha', true);
  v_actor integer;
  v_target_id text := '509a720a-8ad7-47f0-b23c-23064ca1424e';
  v_audit_id text := 'm8-drax24-annul-20261229';
  v_before jsonb;
  v_good_before jsonb;
  v_good_after jsonb;
  v_after jsonb;
  v_audit jsonb;
  v_state text;
  v_count integer;
BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M8_DRAX24_DESTINATION_REQUIRED: database=% user=%', current_database(), current_user;
  END IF;
  IF v_actor_text IS NULL OR v_actor_text !~ '^[1-9][0-9]*$' THEN
    RAISE EXCEPTION 'M8_DRAX24_AUDIT_ACTOR_GUC_REQUIRED';
  END IF;
  IF v_sha IS NULL OR v_sha !~ '^[0-9A-Fa-f]{40}$' THEN
    RAISE EXCEPTION 'M8_DRAX24_RELEASE_SHA_GUC_REQUIRED';
  END IF;
  v_actor := v_actor_text::integer;
  IF v_actor <= 0 THEN
    RAISE EXCEPTION 'M8_DRAX24_AUDIT_ACTOR_INVALID';
  END IF;

  -- Actor real ya existente: no se crea ni se busca un sustituto.
  PERFORM 1 FROM public.usuarios_admin
   WHERE id = v_actor AND activo IS TRUE AND rol::text = 'SUPER_ADMIN'
   LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'M8_DRAX24_AUDIT_ACTOR_NOT_ACTIVE_SUPER_ADMIN: %', v_actor;
  END IF;

  -- CAS completo de identidad/preimagen. El lock evita carreras y conserva la fila.
  SELECT to_jsonb(f), f.estado::text
    INTO v_before, v_state
    FROM public.facturas_emitidas f
   WHERE f.id = v_target_id
     AND f.id_externo = '52321'
     AND f.num_factura = 'DRAX26/24'
     AND f.serie = 'DRAX'
     AND f.cliente = 'DRAXTON POWERTRAIN & CHASSIS, S.L.'
     AND f.cif = 'B62926118'
     AND f.fecha = timestamp '2026-04-25 00:00:00'
     AND f.fecha_vencimiento IS NULL
     AND f.base = 3027.07
     AND f.total = 3662.75
     AND f.estado::text IN ('EMITIDA', 'ANULADA')
     AND f.origen_sistema = 'ISPGestion'
     AND f.factura_isp_id IS NULL
     AND f.importe_cobrado = 0
     AND f.fecha_cobro IS NULL
     AND f.forma_cobro IS NULL
     AND f.created_at = timestamp '2026-06-26 14:39:51.659'
     AND (f.estado::text = 'ANULADA' OR f.updated_at = timestamp '2026-06-26 14:39:51.659')
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'M8_DRAX24_CAS_FAILED_OR_TARGET_MISSING';
  END IF;

  -- La factura buena se valida y bloquea con su imagen completa, incluso en NOOP.
  SELECT to_jsonb(f) INTO v_good_before
    FROM public.facturas_emitidas f
   WHERE f.id = '8f9629f1-ad15-4401-9d42-f9ef67bdcd92'
     AND f.id_externo = '52325'
     AND f.num_factura = 'DRAX26/24'
     AND f.serie = 'DRAX'
     AND f.cliente = 'DRAXTON POWERTRAIN & CHASSIS, S.L.'
     AND f.cif = 'B62926118'
     AND f.fecha = timestamp '2026-04-25 00:00:00'
     AND f.fecha_vencimiento IS NULL
     AND f.base = 3164.07
     AND f.total = 3828.52
     AND f.estado::text = 'COBRADA'
     AND f.origen_sistema = 'ISPGestion'
     AND f.factura_isp_id IS NULL
     AND f.importe_cobrado = 3828.52
     AND f.fecha_cobro IS NULL
     AND f.forma_cobro = 'Confirming'
     AND f.created_at = timestamp '2026-07-14 21:47:15.351'
     AND f.updated_at = timestamp '2026-10-22 14:42:07.133'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'M8_DRAX24_GOOD_CAS_FAILED'; END IF;

  -- Reintento seguro: sólo la misma operación, preimagen y postimagen permiten no-op.
  SELECT ra.datos INTO v_audit
    FROM public.rentabilidad_auditoria ra
   WHERE ra.id = v_audit_id
   FOR UPDATE;
  IF FOUND THEN
    SELECT to_jsonb(f) INTO v_after FROM public.facturas_emitidas f WHERE f.id = v_target_id;
    IF v_state = 'ANULADA'
       AND v_audit->>'operation_id' = v_audit_id
       AND v_audit->>'source_isp_id' = '52325'
       AND v_audit->>'missing_isp_id' = '52321'
       AND v_audit->>'release_sha' = v_sha
       AND (v_audit->'actor_id')::text = to_jsonb(v_actor)::text
       AND ((v_audit->'preimage') - 'estado' - 'updated_at') = (v_before - 'estado' - 'updated_at')
       AND v_audit->'preimage'->>'estado' = 'EMITIDA'
       AND v_audit->'preimage'->>'updated_at' = '2026-06-26T14:39:51.659'
       AND v_audit->'postimage' = v_after
       AND v_audit->>'target_id' = v_target_id
       AND v_audit->>'action' = 'ANULAR'
       AND v_audit->>'source_target_id' = '52325'
       AND v_audit->>'source_target_num_factura' = 'DRAX26/24'
       AND v_audit->>'source_target_serie' = 'DRAX'
       AND v_audit->>'source_target_cliente' = 'DRAXTON POWERTRAIN & CHASSIS, S.L.'
       AND v_audit->>'source_target_cif' = 'B62926118'
       AND v_audit->>'source_target_estado' = 'COBRADA'
       AND v_audit->>'missing_target_id' = '52321'
       AND v_audit->>'missing_target_num_factura' = 'DRAX26/24'
       AND v_audit->>'missing_target_serie' = 'DRAX'
       AND v_audit->>'missing_target_cliente' = 'DRAXTON POWERTRAIN & CHASSIS, S.L.'
       AND v_audit->>'missing_target_cif' = 'B62926118'
       AND v_audit->>'missing_target_estado' = 'EMITIDA'
       AND EXISTS (SELECT 1 FROM public.rentabilidad_auditoria x
                    WHERE x.id = v_audit_id AND x.usuario_id = v_actor
                      AND x.accion = 'M8_DRAX24_ANULACION')
    THEN
      RAISE NOTICE 'M8_DRAX24_ALREADY_APPLIED_NO_WRITE';
      RETURN;
    END IF;
    RAISE EXCEPTION 'M8_DRAX24_AUDIT_CONFLICT';
  END IF;
  IF v_state = 'ANULADA' THEN
    RAISE EXCEPTION 'M8_DRAX24_ALREADY_ANULADA_WITHOUT_EXACT_AUDIT';
  END IF;

  -- No tocar una factura que ya tenga cualquier soporte B4, cobro legacy o auditoría.
  SELECT count(*) INTO v_count FROM public.documentos_conciliables d
   WHERE d.factura_emitida_id = v_target_id;
  IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_B4_WRAPPER_PRESENT'; END IF;
  SELECT count(*) INTO v_count FROM public.vinculos_movimiento_documento v
   JOIN public.documentos_conciliables d ON d.id = v.documento_conciliable_id
   WHERE d.factura_emitida_id = v_target_id;
  IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_B4_LINK_PRESENT'; END IF;
  SELECT count(*) INTO v_count FROM public.movimientos_bancarios m
   WHERE m.factura_emitida_id = v_target_id;
  IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_LEGACY_LINK_PRESENT'; END IF;
  SELECT count(*) INTO v_count FROM public.rentabilidad_auditoria ra
   WHERE ra.factura_emitida_id = v_target_id;
  IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_RENTABILIDAD_AUDIT_PRESENT'; END IF;

  -- Bloquea soportes nativos de confirming sólo si existen en este esquema.
  IF to_regclass('public.confirming_lineas') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.confirming_lineas WHERE factura_emitida_id = $1' INTO v_count USING v_target_id;
    IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_CONFIRMING_LINK_PRESENT'; END IF;
  END IF;
  IF to_regclass('public.lineas_liquidacion_confirming') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.lineas_liquidacion_confirming WHERE factura_emitida_id = $1' INTO v_count USING v_target_id;
    IF v_count <> 0 THEN RAISE EXCEPTION 'M8_DRAX24_CONFIRMING_LIQUIDATION_LINK_PRESENT'; END IF;
  END IF;

  -- Única mutación de negocio: estado. updated_at es la única otra columna permitida.
  UPDATE public.facturas_emitidas
     SET estado = 'ANULADA', updated_at = clock_timestamp()
   WHERE id = v_target_id
     AND estado = 'EMITIDA'
     AND id_externo = '52321'
     AND updated_at = timestamp '2026-06-26 14:39:51.659';
  IF NOT FOUND THEN RAISE EXCEPTION 'M8_DRAX24_CAS_DERIVED_DURING_UPDATE'; END IF;

  SELECT to_jsonb(f) INTO v_after FROM public.facturas_emitidas f WHERE f.id = v_target_id;
  IF (v_before - 'estado' - 'updated_at') <> (v_after - 'estado' - 'updated_at')
     OR v_after->>'estado' <> 'ANULADA'
     OR v_after->>'updated_at' = v_before->>'updated_at' THEN
    RAISE EXCEPTION 'M8_DRAX24_POSTIMAGE_INTACT_ASSERT_FAILED';
  END IF;
  SELECT to_jsonb(f) INTO v_good_after FROM public.facturas_emitidas f WHERE f.id = '8f9629f1-ad15-4401-9d42-f9ef67bdcd92';
  IF v_good_after <> v_good_before THEN RAISE EXCEPTION 'M8_DRAX24_GOOD_MUTATED'; END IF;

  INSERT INTO public.rentabilidad_auditoria
    (id, usuario_id, accion, factura_emitida_id, fuente_id, tipo_fuente, datos)
  VALUES
    (v_audit_id, v_actor, 'M8_DRAX24_ANULACION', v_target_id, '52325', 'ISP_GESTION',
     jsonb_build_object(
       'schema', 'io.m8.drax24-annulment.v1',
       'operation_id', v_audit_id,
       'executed_by', 'Manus/A4 SQL autorizado por Víctor/Claude 29/12',
       'operator', 'A4 production SQL solewriter',
       'authorization_reference', 'Víctor/Claude29/12 — duplicada DRAX26/24; ISP 52325 source only; 52321 absent',
       'source_isp_id', '52325', 'missing_isp_id', '52321',
       'target_id', v_target_id, 'action', 'ANULAR',
       'source_target_id', '52325', 'source_target_num_factura', 'DRAX26/24', 'source_target_serie', 'DRAX',
       'source_target_cliente', 'DRAXTON POWERTRAIN & CHASSIS, S.L.', 'source_target_cif', 'B62926118', 'source_target_estado', 'COBRADA',
       'missing_target_id', '52321', 'missing_target_num_factura', 'DRAX26/24', 'missing_target_serie', 'DRAX',
       'missing_target_cliente', 'DRAXTON POWERTRAIN & CHASSIS, S.L.', 'missing_target_cif', 'B62926118', 'missing_target_estado', 'EMITIDA',
       'release_sha', v_sha, 'actor_id', v_actor,
       'reason', 'Anular sólo la copia FI duplicada DRAX26/24; conservar identidad id_externo UNIQUE',
       'preimage', v_before, 'postimage', v_after));

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'M8_DRAX24_AUDIT_INSERT_FAILED'; END IF;
END $m8$;

COMMIT;
