import { sourceHash } from './types';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { PRODUCTION_GET_GRAPH } from './fast-summary';
import { validateProductionAnalyticalPayload } from './production-publication-read';

type Tx={ $queryRawUnsafe:(sql:string,...args:any[])=>Promise<any[]> };
/** The accepted historical pin18 list is copied EXACTLY, not extended. The
 * installations ledger is a separate derived cache pin just as in accepted main. */
const HISTORICAL_PIN_TABLES=[
  'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
  'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
  'contratos_proveedor_draxton','personal_contratos_draxton','nominas',
  'guardia_asignaciones','guardia_config','empresas_grupo_draxton','clientes_web',
  'rentabilidad_versiones','rentabilidad_lineas','rentabilidad_snapshots','rentabilidad_versiones_privadas',
] as const;
export const DETAIL_PRODUCTION_DEPENDENCIES=[...HISTORICAL_PIN_TABLES,'rentabilidad_publicaciones_analiticas','rentabilidad_instalaciones_versiones'] as const;
export const FAST_PRODUCTION_HEAD_SQL=`SELECT r.revision::text AS revision,p.id,p.version,p.manifest_hash AS hash
  FROM rentabilidad_production_fast_revisions r CROSS JOIN LATERAL (
    SELECT id,version,manifest_hash FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1
  ) p WHERE r.graph=$1 ORDER BY r.revision DESC LIMIT 1`;
export async function productionFastSummaryInstalled(tx:Tx):Promise<boolean> {
  const available=await tx.$queryRawUnsafe(`SELECT to_regclass('public.rentabilidad_production_fast_revisions') IS NOT NULL
    AND to_regclass('public.rentabilidad_publicaciones_analiticas') IS NOT NULL
    AND to_regclass('public.rentabilidad_instalaciones_versiones') IS NOT NULL
    AND to_regprocedure('public.rentabilidad_production_fast_bump()') IS NOT NULL AS installed LIMIT 1`);
  if(available[0]?.installed!==true)return false;
  const coverage=await tx.$queryRawUnsafe(`SELECT count(t.oid)::int AS count FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND t.tgname='rentabilidad_production_fast_revision' AND t.tgenabled='A'
      AND t.tgtype=62 AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()') AND c.relname=ANY($1::text[]) LIMIT 1`,[...DETAIL_PRODUCTION_DEPENDENCIES]);
  return coverage[0]?.count===DETAIL_PRODUCTION_DEPENDENCIES.length;
}
async function fingerprint(tx:Tx,table:typeof DETAIL_PRODUCTION_DEPENDENCIES[number]) {
  const rows=await tx.$queryRawUnsafe(`SELECT count(*)::text AS rows,
    md5(coalesce(string_agg(s.row_text,'' ORDER BY s.row_text COLLATE "C"),'')) AS fingerprint
    FROM (SELECT row_to_json(r)::text AS row_text FROM ${table==='rentabilidad_instalaciones_versiones'
      ?'(SELECT id,stable_key,version,source_hash,payload,actor_id,created_at FROM public.rentabilidad_instalaciones_versiones)'
      :`public."${table}"`} r) s LIMIT 1`);
  if(rows.length!==1||!/^\d+$/.test(rows[0].rows)||!Number.isSafeInteger(Number(rows[0].rows))||!/^[a-f0-9]{32}$/.test(rows[0].fingerprint))throw Error('DETAIL_CACHE_PIN_INVALID');
  return {table,rows:Number(rows[0].rows),fingerprint:rows[0].fingerprint};
}
export async function readProductionFastSourcePin(tx:Tx) {
  const pins=[];
  for(const table of HISTORICAL_PIN_TABLES)pins.push(await fingerprint(tx,table));
  const historicalSourcePin=sourceHash(pins),installationsSourceHash=sourceHash(await fingerprint(tx,'rentabilidad_instalaciones_versiones'));
  const sourcePin=sourceHash({schema:'io-production-fast-source-pin-installations-v1',engine:BUSINESS_BLOCKS_ENGINE,historicalSourcePin,installationsSourceHash});
  return {historicalSourcePin,installationsSourceHash,sourcePin};
}
export async function readDetailProductionPublication(tx:Tx) {
  const rows=await tx.$queryRawUnsafe(`SELECT id,version,manifest_hash AS "manifestHash",payload
    FROM rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1`);
  if(rows.length!==1)throw Error('DETAIL_CACHE_PUBLICATION_REQUIRED');
  const row=rows[0];validateProductionAnalyticalPayload(row.payload);
  return {head:{id:row.id,version:row.version,manifestHash:row.manifestHash,payloadHash:sourceHash(row.payload)},payload:row.payload};
}
