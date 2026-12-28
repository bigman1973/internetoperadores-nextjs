-- M15: ejecutar exclusivamente por A4 en el pase Production autorizado.
-- Cuerpo DDL idéntico al original staging; sólo guarda/identidad y comentarios de destino cambian.
-- A4 comprueba compatibilidad existente y aplica sólo faltantes tras la copia única restaurable.
-- No inserta registros de copia, datos de negocio, roles, permisos ni usuarios.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M15_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.m15_copias_seguridad (
  id varchar(120) PRIMARY KEY,
  status jsonb NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT m15_status_schema CHECK (status->>'schema' = 'io.m15.backup-status.v1'),
  CONSTRAINT m15_status_id CHECK (status->>'id' = id),
  CONSTRAINT m15_status_environment CHECK (status->>'sourceEnvironment' IN ('local','staging','production'))
);
CREATE INDEX IF NOT EXISTS m15_copias_registered_at_idx ON public.m15_copias_seguridad (registered_at DESC, id DESC);
COMMIT;
-- Lectura estructural posterior, sin consultar status ni datos de negocio.
SELECT current_database() AS database, current_user AS "user", to_regclass('public.m15_copias_seguridad') AS registry LIMIT 1;
