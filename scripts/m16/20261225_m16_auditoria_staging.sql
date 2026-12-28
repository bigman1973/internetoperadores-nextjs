-- M16: ejecutar ÚNICAMENTE por el canal de integración staging.
-- No ejecuta Prisma migrate deploy ni afecta ISP, usuarios o producción.
BEGIN;
DO $m16$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M16 exige base y usuario io_staging_finanzas';
  END IF;
END $m16$;
CREATE TABLE IF NOT EXISTS public.m16_preguntas_auditoria (
  id uuid PRIMARY KEY,
  consulta_id uuid NOT NULL,
  actor_id integer NOT NULL CHECK (actor_id > 0),
  fecha timestamptz NOT NULL DEFAULT now(),
  pregunta text NOT NULL CHECK (length(pregunta) <= 1000),
  respuesta text CHECK (length(respuesta) <= 16000),
  estado text NOT NULL CHECK (estado IN ('PREGUNTA','RESPUESTA','ERROR')),
  modo text NOT NULL CHECK (modo IN ('consultas','ia')),
  fuentes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fuentes)='array')
);
CREATE UNIQUE INDEX IF NOT EXISTS m16_audit_pregunta_unica ON public.m16_preguntas_auditoria(consulta_id) WHERE estado='PREGUNTA';
CREATE UNIQUE INDEX IF NOT EXISTS m16_audit_resultado_unico ON public.m16_preguntas_auditoria(consulta_id) WHERE estado IN ('RESPUESTA','ERROR');
CREATE INDEX IF NOT EXISTS m16_audit_actor_fecha ON public.m16_preguntas_auditoria(actor_id,fecha DESC) WHERE estado='PREGUNTA';
CREATE OR REPLACE FUNCTION public.m16_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $m16$
BEGIN RAISE EXCEPTION 'M16 auditoría inmutable: sólo INSERT'; END $m16$;
DROP TRIGGER IF EXISTS m16_audit_no_update_delete ON public.m16_preguntas_auditoria;
CREATE TRIGGER m16_audit_no_update_delete BEFORE UPDATE OR DELETE ON public.m16_preguntas_auditoria FOR EACH ROW EXECUTE FUNCTION public.m16_audit_append_only();
DROP TRIGGER IF EXISTS m16_audit_no_truncate ON public.m16_preguntas_auditoria;
CREATE TRIGGER m16_audit_no_truncate BEFORE TRUNCATE ON public.m16_preguntas_auditoria FOR EACH STATEMENT EXECUTE FUNCTION public.m16_audit_append_only();
REVOKE ALL ON public.m16_preguntas_auditoria FROM PUBLIC;
COMMIT;
-- Verificación RO de la integradora:
-- SELECT current_database(),current_user,to_regclass('public.m16_preguntas_auditoria') LIMIT 1;
