import { detailCacheEnvironment } from './detail-cache-store';
import { effectiveRedComponentesConfig, RED_COMPONENTES_SCHEMA } from './red-componentes';
import { readRedComponentesVersions, networkReferences } from './red-componentes-store';
import { decorateRedCostPresentation, redPresentationRuleHash } from './red-cost-presentation';

/** Call only after the existing live admin/page ACL. Staging-only metadata read:
 * no financial projection, cache write, provider request or production adapter. */
export async function readRedCostPresentation<T extends Record<string, any>>(report: T): Promise<T> {
  if (detailCacheEnvironment() !== 'STAGING' || report.mode !== 'real' || report.controls?.redComponentes?.engine !== RED_COMPONENTES_SCHEMA) return report;
  const { prisma } = await import('../prisma');
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const rows = await tx.$queryRawUnsafe<Array<{ db: string; usr: string; ro: string; isolation: string }>>("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation LIMIT 1");
    if (rows.length !== 1 || rows[0].db !== 'io_staging_finanzas' || rows[0].usr !== 'io_staging_finanzas' || rows[0].ro !== 'on' || rows[0].isolation !== 'repeatable read') throw Error('RED_PRESENTATION_STAGING_IDENTITY_REQUIRED');
    const versions = await readRedComponentesVersions((sql, args = []) => tx.$queryRawUnsafe(sql, ...args));
    // Only saved policy can accredit zero; never the unpersisted default matrix.
    if (!versions.length) return report;
    const config = effectiveRedComponentesConfig(networkReferences(versions), String(report.period));
    const savedVersion = Math.max(0, ...versions.filter(v => redPresentationRuleHash(v.payload.config) === redPresentationRuleHash(config)).map(v => v.version));
    return decorateRedCostPresentation(report, config, savedVersion);
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000, maxWait: 10_000 });
}
