-- M17: aplicar UNA vez, sólo si faltan LAS TRES tablas. Nunca migrate deploy global.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M17: sólo staging aislado';
  END IF;
  IF to_regclass('public.m17_diagnosticos') IS NOT NULL
    OR to_regclass('public.m17_revision_auditoria') IS NOT NULL
    OR to_regclass('public.m17_rate_limits') IS NOT NULL THEN
    RAISE EXCEPTION 'M17: ya existe alguna tabla; comprobar estado, no repetir DDL';
  END IF;
END $$;
CREATE TABLE public.m17_diagnosticos (
  id UUID PRIMARY KEY,
  contacto_id TEXT NOT NULL REFERENCES public.crm_registros_hubspot(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  kind TEXT NOT NULL CHECK (kind IN ('ahorro', 'ciberseguridad', 'diagnostico')),
  answers JSONB NOT NULL,
  result JSONB NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  summary TEXT NOT NULL,
  draft TEXT NOT NULL CHECK (length(draft) BETWEEN 20 AND 100000),
  status TEXT NOT NULL DEFAULT 'BORRADOR' CHECK (status IN ('BORRADOR', 'REVISADO')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  reviewed_at TIMESTAMPTZ(6),
  reviewed_by INTEGER,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT m17_review_consistent CHECK (
    (status = 'BORRADOR' AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status = 'REVISADO' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  )
);
CREATE INDEX m17_diagnosticos_created_at_id_idx ON public.m17_diagnosticos(created_at DESC, id);
CREATE INDEX m17_diagnosticos_contacto_id_idx ON public.m17_diagnosticos(contacto_id);
CREATE TABLE public.m17_revision_auditoria (
  id UUID PRIMARY KEY,
  diagnostico_id UUID NOT NULL REFERENCES public.m17_diagnosticos(id) ON DELETE RESTRICT,
  actor_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('EDITAR', 'REVISAR', 'REABRIR')),
  version INTEGER NOT NULL CHECK (version > 1),
  previous_draft TEXT NOT NULL,
  next_draft TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  next_status TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT m17_revision_auditoria_diagnostico_id_version_key UNIQUE (diagnostico_id, version)
);
CREATE TABLE public.m17_rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 1 CHECK (count > 0),
  expires_at TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX m17_rate_limits_expires_at_idx ON public.m17_rate_limits(expires_at);
COMMIT;
-- Revisión posterior en NUEVA transacción READ ONLY. No datos personales.
BEGIN READ ONLY;
SELECT current_database() AS db, current_user AS usr LIMIT 1;
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_name IN ('m17_diagnosticos', 'm17_revision_auditoria', 'm17_rate_limits')
ORDER BY table_name LIMIT 3;
COMMIT;
