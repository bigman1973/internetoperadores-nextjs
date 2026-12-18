-- Ejecutar entero dentro de una transacción explícita y con identidad autorizada.
-- No cambia permisos, guardas de entorno, sumas, tipos, fuentes ni el publicador.
-- Sólo permite que un PDF Caixa con detalle completo explícitamente validado
-- sustituya al XLS; PDF completo + XLS simultáneos se rechazan.
DO $adapt_confirming_pdf$
DECLARE
  native_definition text;
  old_condition constant text := $old_condition$IF docs<>1 OR (l.banco='CAIXABANK'::"BancoLiquidacionConfirming" AND details<>1)$old_condition$;
  new_condition constant text := $new_condition$IF docs<>1 OR (l.banco='CAIXABANK'::"BancoLiquidacionConfirming" AND
       CASE WHEN l.fuente_snapshot @> '{"detalleFacturasEnPdf":true}'::jsonb
         THEN details<>0 ELSE details<>1 END)
     OR (l.fuente_snapshot @> '{"detalleFacturasEnPdf":true}'::jsonb
         AND l.banco<>'CAIXABANK'::"BancoLiquidacionConfirming")$new_condition$;
BEGIN
  IF current_database() NOT IN ('io_staging_finanzas','railway')
     OR (current_database()='io_staging_finanzas' AND current_user<>'io_staging_finanzas')
     OR (current_database()='railway' AND current_user<>'postgres')
     OR current_setting('session_replication_role')<>'origin' THEN
    RAISE EXCEPTION 'CONFIRMING_PDF_ADAPTATION_NON_APPROVED_IDENTITY' USING ERRCODE='42501';
  END IF;
  SELECT pg_get_functiondef(p.oid) INTO native_definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname='c11_assert_liquidacion_cargada'
      AND p.oid='public.c11_assert_liquidacion_cargada(uuid)'::regprocedure LIMIT 1;
  IF native_definition IS NULL
     OR strpos(native_definition,'C11_CONFIRMING_LIQUIDATION_NON_APPROVED_DATABASE')=0
     OR strpos(native_definition,'line_total<>l.nominal_centimos')=0
     OR strpos(native_definition,'C11_BBVA_DETALLE_NO_SUMA_RESUMEN')=0 THEN
    RAISE EXCEPTION 'CONFIRMING_PDF_NATIVE_CONTRACT_NOT_RECOGNIZED' USING ERRCODE='23514';
  END IF;
  IF strpos(native_definition,new_condition)>0 THEN RETURN; END IF;
  IF (length(native_definition)-length(replace(native_definition,old_condition,''))) <> length(old_condition) THEN
    RAISE EXCEPTION 'CONFIRMING_PDF_NATIVE_CONDITION_NOT_UNIQUE' USING ERRCODE='23514';
  END IF;
  EXECUTE replace(native_definition,old_condition,new_condition);
END $adapt_confirming_pdf$;
