import { sourceHash } from './types';
import { projectPublicDetailReport, validatePreparedDetailCacheYear, type PreparedDetailCacheYear } from './detail-cache';

/** Explicit offline rehearsal only. No persistence, recalculation, source write or
 * synthetic fixture substituted for real parity. The caller must keep sources
 * quiescent and run this against its freshly restored copy. A mismatch aborts.
 * Timestamp/status/live histories are absent from the public financial projection. */
export async function verifyDetailCacheYearParity(raw:PreparedDetailCacheYear) {
  const p=validatePreparedDetailCacheYear(raw),{getRentabilidadReport}=await import('./report');
  const rows=[];
  for(const row of p.rows) {
    const legacy=projectPublicDetailReport(await getRentabilidadReport(row.period,row.mode));
    const legacyHash=sourceHash(legacy);
    if(legacyHash!==row.reportHash)throw Error(`DETAIL_CACHE_LEGACY_PARITY_MISMATCH_${row.period}`);
    rows.push({period:row.period,mode:row.mode,legacyHash,cacheHash:row.reportHash,exact:true as const});
  }
  return {verified:true as const,environment:p.environment,revision:p.revision,sourcePin:p.sourcePin,rows};
}
