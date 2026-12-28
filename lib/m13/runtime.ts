export type M13Environment = Record<string, string | undefined>;
export type M13DatabaseIdentity = Readonly<{ db: string; usr: string }>;

/** Server configuration only. No request field, credential fallback or connection is used here. */
export function productionConfigured(env: M13Environment): boolean {
  if (env.VERCEL_ENV !== 'production' || env.FINANCE_STAGING_SANDBOX === '1') return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/railway' && decodeURIComponent(url.username) === 'postgres';
  } catch { return false; }
}

/** Both existing read-only switches block local M13 writes, never authenticated reads. */
export function m13ReadOnly(env: M13Environment): boolean {
  return env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || env.IO_PRODUCTION_READ_ONLY === '1';
}

export function m13IdentityMatches(rows: readonly M13DatabaseIdentity[], expected: M13DatabaseIdentity): boolean {
  return rows.length === 1 && rows[0].db === expected.db && rows[0].usr === expected.usr;
}
