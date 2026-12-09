import { isDeepStrictEqual } from 'node:util';
import { RentabilidadError, sourceHash } from './types';
import { detailHeadSchema, projectPublicDetailReport, type DetailHead, type DetailMode } from './detail-cache';
import { applyRedComponentesToReport, canonicalRedComponentesConfig, effectiveRedComponentesConfig } from './red-componentes';
import { readProductionRedComponentesVersions, readProductionRedComponentesBasis } from './red-componentes-production';
import { acceptedProductionRedSourceStageVersion } from './red-componentes-production-source';
import { decorateRedCostPresentation } from './red-cost-presentation';

export const PRODUCTION_RED_PROJECTION_SCHEMA = 'io-production-red-components-projection-v1' as const;
export type ProductionRedQuery = (sql: string, args?: any[]) => Promise<any[]>;
export type ProductionRedTransaction = { $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]> };
export interface ProductionRedProjectionContext {
  head: DetailHead; sourcePin: string; reportHash: string; mode: DetailMode; period: string;
}
const sha = /^[a-f0-9]{64}$/;
const pending = () => new RentabilidadError('RED_COMPONENTES_PRODUCTION_PENDING', 503);
export const productionRedReferences = (versions: readonly any[]) => versions.map(v => ({ ...v.payload, version: v.version }));

/** No implicit default policy in Production, including months before the first saved policy.
 * The native reader validates the append-only history; these checks also protect pure callers. */
export function productionRedConfig(versions: readonly any[], month: string) {
  if (!/^2026-(0[1-9]|1[0-2])$/.test(month) || !versions.length) throw pending();
  const seen = new Set<number>();
  for (const v of versions) {
    if (!Number.isSafeInteger(v.version) || v.version < 1 || seen.has(v.version) || !sha.test(v.hash)
      || v.payload?.kind !== 'network_components_config' || sourceHash(v.payload) !== v.hash) throw pending();
    seen.add(v.version);
    canonicalRedComponentesConfig(v.payload.config);
  }
  if (!versions.some(v => v.payload.config.effectiveFrom <= month)) throw pending();
  return effectiveRedComponentesConfig(productionRedReferences(versions), month);
}
const protectedProduct = (p: any) => typeof p?.product === 'string' && (p.product === 'Dominios' || p.product.startsWith('Draxton'));
function protectedEvidence(report: any) {
  return {
    products: (report.products ?? []).filter(protectedProduct),
    monthly: (report.monthly ?? []).map((m: any) => ({ month: m.month, products: (m.products ?? []).filter(protectedProduct) })),
    contracts: [...(report.contracts ?? []), ...(report.clients ?? []).flatMap((c: any) => c.contracts ?? [])].filter(protectedProduct),
  };
}
/** Semantic comparison, not a cast or reassignment of potentially changed financial fields. */
export function assertProductionRedFinancialInvariants(base: any, projected: any) {
  const same=(a:any,b:any)=>isDeepStrictEqual(JSON.parse(JSON.stringify({value:a})),JSON.parse(JSON.stringify({value:b})));
  for (const key of ['summary', 'businessBlocks', 'consolidated', 'imputaciones', 'businessBlockMonthlyCosts', 'draxtonProjects', 'draxtonBillingSource']) {
    if (!same(base[key], projected[key])) throw pending();
  }
  if (!same(protectedEvidence(base), protectedEvidence(projected))) throw pending();
}

/** Pure REAL projection. The sealed public base is never mutated and the resulting hash
 * is not the base hash. Metadata contains commitments only, never the private matrix. */
export function projectProductionRedReal(base: any, context: ProductionRedProjectionContext, versions: readonly any[]) {
  const h = detailHeadSchema.parse(context.head);
  if (context.mode !== 'real' || base?.mode !== 'real' || base.period !== context.period
    || !sha.test(context.sourcePin) || !sha.test(context.reportHash) || sourceHash(base) !== context.reportHash) throw pending();
  const config = productionRedConfig(versions, context.period);
  const allocated = applyRedComponentesToReport(JSON.parse(JSON.stringify(base)), config);
  const sourceStageVersion = acceptedProductionRedSourceStageVersion(versions, context.period);
  const projected = decorateRedCostPresentation(allocated, config, sourceStageVersion ?? 0);
  assertProductionRedFinancialInvariants(base, projected);
  return { report: projected, head: h, configHash: sourceHash(config) };
}

/** Apply only differences caused by the REAL network overlay, never unrelated REAL
 * PR21 presentation adjustments to an independently sealed signed base. A changed
 * preimage must match the signed base; drift is pending, never overwritten. */
export function applyProductionRedSignedDelta(signed: any, before: any, after: any) {
  const equal=(a:any,b:any)=>sourceHash(JSON.parse(JSON.stringify({value:a})))===sourceHash(JSON.parse(JSON.stringify({value:b})));
  function patch(target:any, old:any, next:any):any {
    if(equal(old,next))return target;
    if(Array.isArray(old)&&Array.isArray(next)) {
      const key=['contractCode','clientCode','month','product'].find(k=>[...old,...next].every(r=>r&&typeof r==='object'&&typeof r[k]==='string')
        &&new Set(old.map(r=>r[k])).size===old.length&&new Set(next.map(r=>r[k])).size===next.length);
      if(!key) {if(!equal(target,old))throw pending();return next;}
      if(!Array.isArray(target))throw pending();
      const map=(rows:any[])=>{const result=new Map(rows.map(r=>[r[key],r]));if(result.size!==rows.length)throw pending();return result;};
      const previous=map(old),updated=map(next),base=map(target);
      if([...previous.keys()].some(k=>!updated.has(k)))throw pending();
      return [...target.map(r=>updated.has(r[key])?patch(r,previous.get(r[key]),updated.get(r[key])):r),
        ...next.filter(r=>!previous.has(r[key])).map(r=>{if(base.has(r[key]))throw pending();return r;})];
    }
    if(old&&next&&typeof old==='object'&&typeof next==='object'&&!Array.isArray(old)&&!Array.isArray(next)) {
      if(!target||typeof target!=='object'||Array.isArray(target))throw pending();
      const result={...target};
      for(const key of new Set([...Object.keys(old),...Object.keys(next)])) {
        if(equal(old[key],next[key]))continue;
        result[key]=patch(target[key],old[key],next[key]);
      }
      return result;
    }
    if(!equal(target,old))throw pending();
    return next;
  }
  const result=JSON.parse(JSON.stringify(signed));
  for(const key of ['products','clients','monthly'])result[key]=patch(result[key],before[key],after[key]);
  result.controls={...(result.controls??{}),redComponentes:after.controls?.redComponentes,
    ...(after.controls?.productAdjustments?{productAdjustments:after.controls.productAdjustments}:{})};
  return result;
}

/** Caller owns one existing RepeatableRead / READ ONLY transaction. An annual caller
 * supplies its one native history read as `versions`; no process/global cache or writes. */
export async function projectProductionRedComponentesFromTransaction(
  tx: ProductionRedTransaction, report: any, context: ProductionRedProjectionContext, versions?: readonly any[],
) {
  try {
    const q: ProductionRedQuery = (sql, args = []) => tx.$queryRawUnsafe(sql, ...args);
    const history = versions ?? await readProductionRedComponentesVersions(q);
    const overlayHead = [...history].sort((a, b) => b.version - a.version)[0];
    if (!overlayHead || !['real', 'contratado'].includes(context.mode) || report?.mode !== context.mode
      || report.period !== context.period || sourceHash(report) !== context.reportHash) throw pending();
    let baseReal = report, baseRealHash = context.reportHash;
    if (context.mode === 'contratado') {
      // Never feed signed DTO quotas to the REAL allocator or infer billing from quotas.
      const basis = await readProductionRedComponentesBasis(q, context.period);
      if (sourceHash(detailHeadSchema.parse(basis.head)) !== sourceHash(detailHeadSchema.parse(context.head))
        || basis.sourcePin !== context.sourcePin) throw pending();
      baseReal = basis.report; baseRealHash = basis.reportHash;
    }
    const real = projectProductionRedReal(baseReal, { ...context, mode: 'real', reportHash: baseRealHash }, history);
    let projected = real.report;
    if (context.mode === 'contratado') {
      const { applyReportMode } = await import('./report');
      const { businessBlocks: _realBlocks, ...realForSigned } = projected;
      const { businessBlocks: _baseBlocks, ...baseForSigned } = baseReal;
      const before=projectPublicDetailReport(applyReportMode(JSON.parse(JSON.stringify(baseForSigned)), 'contratado'));
      const after=projectPublicDetailReport(applyReportMode(realForSigned, 'contratado'));
      projected = applyProductionRedSignedDelta(report,before,after);
      // Only REAL-derived Red changes reach the separately sealed signed base.
      assertProductionRedFinancialInvariants(report, projected);
    }
    const commitment = {
      schema: PRODUCTION_RED_PROJECTION_SCHEMA, environment: 'PRODUCTION', period: context.period, mode: context.mode,
      financialHead: real.head, baseSourcePin: context.sourcePin, baseReportHash: context.reportHash, baseRealHash,
      ...(context.mode === 'contratado' ? { baseSignedHash: context.reportHash } : {}),
      overlayHead: { version: overlayHead.version, hash: overlayHead.hash }, effectiveConfigHash: real.configHash,
    };
    const derivedSourceHash = sourceHash(commitment);
    projected = projectPublicDetailReport({ ...projected, controls: { ...(projected.controls ?? {}),
      sourceHash: derivedSourceHash, redComponentesProductionProjection: { ...commitment, derivedSourceHash },
    } });
    assertProductionRedFinancialInvariants(report, projected);
    const reportHash = sourceHash(projected);
    return { report: projected, reportHash, parityHash: reportHash, baseReportHash: context.reportHash,
      baseRealHash, derivedSourceHash, sourcePin: context.sourcePin };
  } catch {
    // No SQL errors, private policy or source contents are exposed to public readers.
    throw pending();
  }
}
