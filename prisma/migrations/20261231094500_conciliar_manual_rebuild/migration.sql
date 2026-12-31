-- M8: DDL ONLY. Aplicación manual autorizada SOLO STAGING; no ejecutar aquí,
-- desde un handler, build, importador, preparación ni trabajo automático.
-- No crea grants, actores, permisos, datos financieros, triggers ni tareas.
CREATE TABLE public.recibos_reconstruccion_conciliar (
  id uuid NOT NULL,
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  actor_real_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  actor_real_display text NOT NULL CHECK (length(btrim(actor_real_display)) BETWEEN 1 AND 240),
  actor_effective_display text NOT NULL CHECK (length(btrim(actor_effective_display)) BETWEEN 1 AND 240),
  idempotency_key uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  estado text NOT NULL CHECK (estado='RECONSTRUIDA'),
  resultado jsonb NOT NULL CHECK (COALESCE(
    jsonb_typeof(resultado)='object'
    AND resultado->>'action'='reconstruir_bandeja'
    AND resultado->>'operationId'=id::text
    AND resultado->'confirmed'='0'::jsonb
    AND resultado->'idempotent'='false'::jsonb
    AND jsonb_typeof(resultado->'rows')='number'
    AND jsonb_typeof(resultado->'emitted')='number'
    AND resultado->>'rows' ~ '^(0|[1-9][0-9]*)$'
    AND resultado->>'emitted' ~ '^(0|[1-9][0-9]*)$'
    AND (resultado->>'rows')::numeric<=9007199254740991
    AND (resultado->>'emitted')::numeric<=9007199254740991
    AND jsonb_typeof(resultado->'rebuiltAt')='string'
    AND jsonb_typeof(resultado->'projectionVersion')='string'
    AND resultado->>'projectionVersion'=projection_version_after::text
    AND resultado ?& ARRAY['action','operationId','rows','emitted','rebuiltAt','projectionVersion','confirmed','idempotent']
    AND (resultado - ARRAY['action','operationId','rows','emitted','rebuiltAt','projectionVersion','confirmed','idempotent'])='{}'::jsonb
  ,false)),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  projection_version_before bigint NOT NULL CHECK (projection_version_before>=0),
  projection_version_after bigint NOT NULL CHECK (projection_version_after>projection_version_before),
  CONSTRAINT recibos_reconstruccion_conciliar_pkey PRIMARY KEY (id),
  CONSTRAINT recibos_reconstruccion_conciliar_actor_key_uk UNIQUE (actor_id,idempotency_key)
);
CREATE INDEX recibos_reconstruccion_conciliar_actor_created_idx
  ON public.recibos_reconstruccion_conciliar(actor_id,created_at DESC,id DESC);
