import { rentabilidadAutomationStatus } from './status';
import { projectPublicDetailReport } from './detail-cache';

/** Existing bounded readers only; no snapshot payload or business-block graph.
 * These histories/status can change without a financial revision, so they are
 * always fetched live and NEVER persisted in the detail cache. */
export async function readDetailLivePresentation() {
  const {listRecentRuns,getRuleHistory,getExternalCostHistory,listResolvedExceptions}=await import('./store');
  const [runs,ruleHistory,externalCostHistory,resolved]=await Promise.all([
    listRecentRuns(50),getRuleHistory(undefined,100),getExternalCostHistory(undefined,100),listResolvedExceptions(100),
  ]);
  const flatten=(rows:any[])=>rows.map(r=>({...r.payload,key:r.key,version:r.version,kind:r.kind,actorId:r.actorId,createdAt:r.createdAt,sourceHash:r.sourceHash}));
  const liveRuns=runs.map(r=>({...r.payload,id:r.id,process:r.process,sourceHash:r.sourceHash,createdAt:r.createdAt})).reverse();
  return {readOnly:process.env.VERCEL_ENV==='production',runs:liveRuns,syncStatus:rentabilidadAutomationStatus(runs),
    ruleHistory:flatten(ruleHistory),externalCostHistory:flatten(externalCostHistory),resolvedExceptions:flatten(resolved)};
}
/** Sanitizes arbitrary legacy run/history payloads using exactly the same private
 * object exclusion as financial DTOs. root `references` is only a temporary carrier. */
export function publicDetailLivePresentation(live:any) {
  const scrub=(value:any)=>projectPublicDetailReport({references:[value]}).references[0]??{};
  return Object.fromEntries(Object.entries(live).map(([k,v])=>[k,Array.isArray(v)?projectPublicDetailReport({references:v}).references:scrub(v)]));
}
