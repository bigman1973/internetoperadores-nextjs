-- M15: ejecutar únicamente en el canal exclusivo de STAGING.
-- No modifica Prisma, permisos, usuarios, ISP, Azure ni datos de producción.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M15_STAGING_IDENTITY_REQUIRED';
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
-- Verificación de identidad y existencia, sin leer datos de negocio:
SELECT current_database() AS database, current_user AS "user", to_regclass('public.m15_copias_seguridad') AS registry LIMIT 1;
