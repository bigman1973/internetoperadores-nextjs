-- ONE additive non-monetary reservation ledger. Manual reviewed application only.
-- NOT executed by this task. No Prisma generate/migrate/deploy is required.
BEGIN;
DO $$ BEGIN
  IF NOT ((current_database()='io_staging_finanzas' AND current_user='io_staging_finanzas')
       OR (current_database()='railway' AND current_user='postgres')) THEN
    RAISE EXCEPTION 'CONFIRMING_ATTACHMENT_DDL_RUNTIME_NOT_APPROVED';
  END IF;
  IF to_regclass('public.confirming_adjuntos_documentales') IS NOT NULL THEN
    RAISE EXCEPTION 'CONFIRMING_ATTACHMENT_DDL_ALREADY_EXISTS_REVIEW_REQUIRED';
  END IF;
END $$;
CREATE TABLE public.confirming_adjuntos_documentales (
  id uuid PRIMARY KEY,
  namespace text NOT NULL CHECK (namespace IN ('staging','production')),
  site_id text NOT NULL,
  drive_id text NOT NULL,
  carpeta_id text NOT NULL,
  ruta_carpeta text NOT NULL,
  banco text NOT NULL CHECK (banco IN ('BBVA','Caixabank')),
  fecha_indicada date,
  nombre_original varchar(180) NOT NULL,
  nombre_key varchar(512) NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  bytes integer NOT NULL CHECK (bytes BETWEEN 8 AND 4194304),
  hash_binario char(64) NOT NULL CHECK (hash_binario ~ '^[a-f0-9]{64}$'),
  bundle_hash char(64) NOT NULL CHECK (bundle_hash ~ '^[a-f0-9]{64}$'),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT,
  catalogo_id text NOT NULL UNIQUE,
  estado text NOT NULL DEFAULT 'RESERVADO' CHECK (estado IN ('RESERVADO','ARCHIVADO')),
  onedrive_item_id text,
  reservado_at timestamptz NOT NULL DEFAULT now(),
  archivado_at timestamptz,
  UNIQUE(namespace,drive_id,carpeta_id,nombre_key),
  UNIQUE(namespace,drive_id,carpeta_id,hash_binario),
  UNIQUE(drive_id,onedrive_item_id),
  CHECK ((estado='RESERVADO' AND onedrive_item_id IS NULL AND archivado_at IS NULL)
      OR (estado='ARCHIVADO' AND onedrive_item_id IS NOT NULL AND archivado_at IS NOT NULL)),
  CHECK ((namespace='staging' AND ruta_carpeta LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/%')
      OR (namespace='production' AND ruta_carpeta LIKE '2. Contabilidad y finanzas/%'))
);
COMMENT ON TABLE public.confirming_adjuntos_documentales IS 'Reserva original sin movimiento ni importes: RESERVADO no se reintenta automáticamente. ARCHIVADO no acredita C11 ni cobro.';
COMMIT;
