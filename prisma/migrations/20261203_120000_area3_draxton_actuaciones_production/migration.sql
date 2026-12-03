-- Víctor 03/12/2026, 11:24 y 11:32 CET: Actuaciones facturables en Production.
-- SQL explícito de lista blanca. No se ejecuta desde build ni migrate deploy.
-- No modifica el trigger readonly de Rentabilidad ni fuentes, facturas o nóminas.
DO $$ BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
END $$;
CREATE TABLE public.draxton_actuaciones_eventos (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('tarifa','actuacion','albaran','request','importacion')),
  entity_key text NOT NULL CHECK (length(entity_key) BETWEEN 1 AND 150),
  version integer NOT NULL CHECK (version > 0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(kind,entity_key,version)
);
CREATE INDEX draxton_actuaciones_eventos_heads_idx ON public.draxton_actuaciones_eventos(kind,entity_key,version DESC);
CREATE FUNCTION public.guard_draxton_actuaciones_eventos_production() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE expected_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_APPEND_ONLY';
  END IF;
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usuarios_admin WHERE id = NEW.actor_id AND activo = true) THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_LIVE_ACTOR_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'));
  SELECT COALESCE(MAX(version),0)+1 INTO expected_version FROM public.draxton_actuaciones_eventos WHERE kind=NEW.kind AND entity_key=NEW.entity_key;
  IF NEW.version <> expected_version THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_CONSECUTIVE_VERSION_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER draxton_actuaciones_append_only BEFORE INSERT OR UPDATE OR DELETE ON public.draxton_actuaciones_eventos FOR EACH ROW EXECUTE FUNCTION public.guard_draxton_actuaciones_eventos_production();
CREATE TRIGGER draxton_actuaciones_no_truncate BEFORE TRUNCATE ON public.draxton_actuaciones_eventos FOR EACH STATEMENT EXECUTE FUNCTION public.guard_draxton_actuaciones_eventos_production();
