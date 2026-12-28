-- Apply ONLY by A4 after the exact production identity, schema and fresh restorable backup have been confirmed.
-- Derived from 20261225000500_m10_cierre_mes: only target guards and comments change.
-- No changes to users, ISP, financial sources, roles, grants or existing tables.
DO $$ BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M10_PRODUCTION_REQUIRED';
  END IF;
END; $$;

CREATE TABLE m10_cierres_mensuales (
  id uuid PRIMARY KEY,
  period text NOT NULL CHECK (period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  version integer NOT NULL CHECK (version > 0),
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'),
  source_fingerprint text NOT NULL CHECK (source_fingerprint ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK ((jsonb_typeof(payload)='object' AND payload->>'schema'='M10_CIERRE_MENSUAL_V1' AND payload->>'state'='BORRADOR' AND payload->>'period'=period AND payload->>'sourceFingerprint'=source_fingerprint AND payload#>>'{preparedMail,enabled}'='false') IS TRUE),
  actor_id integer NOT NULL REFERENCES usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  origin text NOT NULL CHECK (origin IN ('MANUAL','CRON')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (period,version),
  UNIQUE (id,period,version,snapshot_hash)
);
CREATE UNIQUE INDEX m10_cierre_cron_period_unique ON m10_cierres_mensuales(period) WHERE origin='CRON';
CREATE INDEX m10_cierre_period_latest ON m10_cierres_mensuales(period,version DESC);
CREATE TABLE m10_cierre_auditoria (
  id uuid PRIMARY KEY,
  cierre_id uuid NOT NULL,
  period text NOT NULL,
  snapshot_version integer NOT NULL,
  snapshot_hash text NOT NULL,
  action text NOT NULL CHECK (action IN ('GENERADO','REVISADO')),
  actor_id integer NOT NULL REFERENCES usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (cierre_id,period,snapshot_version,snapshot_hash) REFERENCES m10_cierres_mensuales(id,period,version,snapshot_hash) ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE (cierre_id,action)
);
CREATE INDEX m10_cierre_audit_period ON m10_cierre_auditoria(period,created_at DESC);

CREATE FUNCTION m10_cierre_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'M10_IMMUTABLE';
END; $$;
CREATE TRIGGER m10_cierre_no_change BEFORE UPDATE OR DELETE ON m10_cierres_mensuales FOR EACH ROW EXECUTE FUNCTION m10_cierre_append_only();
CREATE TRIGGER m10_cierre_no_truncate BEFORE TRUNCATE ON m10_cierres_mensuales FOR EACH STATEMENT EXECUTE FUNCTION m10_cierre_append_only();
CREATE TRIGGER m10_cierre_audit_no_change BEFORE UPDATE OR DELETE ON m10_cierre_auditoria FOR EACH ROW EXECUTE FUNCTION m10_cierre_append_only();
CREATE TRIGGER m10_cierre_audit_no_truncate BEFORE TRUNCATE ON m10_cierre_auditoria FOR EACH STATEMENT EXECUTE FUNCTION m10_cierre_append_only();

CREATE FUNCTION m10_cierre_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest_version integer;
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR NEW.actor_id<>3 OR NOT EXISTS(SELECT 1 FROM usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN') THEN
    RAISE EXCEPTION 'M10_OWNER_PRODUCTION_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('m10:cierre:' || NEW.period,0));
  SELECT max(version) INTO latest_version FROM m10_cierres_mensuales WHERE period=NEW.period;
  IF TG_TABLE_NAME='m10_cierres_mensuales' THEN
    IF NEW.version<>coalesce(latest_version,0)+1 THEN RAISE EXCEPTION 'M10_SNAPSHOT_CONFLICT'; END IF;
  ELSE
    IF NEW.action='REVISADO' AND NEW.snapshot_version<>latest_version THEN RAISE EXCEPTION 'M10_SNAPSHOT_CONFLICT'; END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER m10_cierre_insert_check BEFORE INSERT ON m10_cierres_mensuales FOR EACH ROW EXECUTE FUNCTION m10_cierre_insert_guard();
CREATE TRIGGER m10_cierre_audit_insert_check BEFORE INSERT ON m10_cierre_auditoria FOR EACH ROW EXECUTE FUNCTION m10_cierre_insert_guard();
COMMENT ON TABLE m10_cierres_mensuales IS 'M10 production. Immutable provisional monthly snapshots. Review is append-only evidence, never a final accounting declaration.';
COMMENT ON TABLE m10_cierre_auditoria IS 'No payroll identities or salaries. Exact snapshot/version/hash review by active owner Victor (3).';
