import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { financeEnvironment } from './finance-environment'

export type M9Runtime = 'staging' | 'production'
export type M9RuntimeInput = Readonly<{
  stagingSandbox?: string
  vercelEnvironment?: string
  gitCommitRef?: string
  easyProductionEnabled?: string
  modelProductionEnabled?: string
  automaticLinksDisabled?: string
  productionReadOnly?: string
  databaseUrl?: string
}>
export type M9RuntimeContext = Readonly<{ runtime: M9Runtime; stagingOnly: boolean }>
export type M9RuntimeIdentityClient = Pick<Prisma.TransactionClient, '$queryRaw'>

/** Public errors never include configuration, database identity or driver errors. */
export class M9RuntimeError extends Error {
  readonly code: 'M9_RUNTIME_DISABLED' | 'M9_WRITE_DISABLED'
  constructor(readonly status: 404 | 403 = 404) {
    super(status === 403 ? 'La escritura M9 no está habilitada.' : 'M9 no está habilitado para este entorno financiero.')
    this.name = 'M9RuntimeError'
    this.code = status === 403 ? 'M9_WRITE_DISABLED' : 'M9_RUNTIME_DISABLED'
  }
}

function validDatabaseUrl(value: string | undefined): boolean {
  try {
    if (!value || value !== value.trim() || /[\u0000-\u0020\u007f]/.test(value)) return false
    // WHATWG URL preserves malformed percent escapes in credentials. Reject them
    // (also in passwords/path/query) before the shared classifier can decode.
    decodeURIComponent(value)
    const url = new URL(value)
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.hash) return false
    // No alternate schema or connection-target override may sidestep URL identity.
    // Normal Prisma connection tuning does not change the approved DB/user/host.
    const connectionOptions = new Set([
      'schema', 'sslmode', 'sslaccept', 'connection_limit', 'pool_timeout',
      'connect_timeout', 'socket_timeout', 'statement_cache_size', 'pgbouncer', 'application_name',
    ])
    const seen = new Set<string>()
    for (const [key, option] of url.searchParams) {
      if (!connectionOptions.has(key) || seen.has(key) || (key === 'schema' && option !== 'public')) return false
      seen.add(key)
    }
    return true
  } catch {
    return false
  }
}

/** Pure server configuration only: no request/Host fallback, flags or DB effects. */
export function classifyM9Runtime(input: M9RuntimeInput): M9Runtime | null {
  if (!validDatabaseUrl(input.databaseUrl) || input.productionReadOnly === '1') return null
  let runtime: M9Runtime | null
  try {
    runtime = financeEnvironment({
      stagingSandbox: input.stagingSandbox,
      vercelEnvironment: input.vercelEnvironment,
      productionEnabled: input.modelProductionEnabled,
      automaticLinksDisabled: input.automaticLinksDisabled,
      databaseUrl: input.databaseUrl,
    })
  } catch {
    return null
  }
  if (runtime === 'staging') {
    // Keep the literal environment fence of m9-stage-boundary.ts: preview on
    // staging, sandbox=1, both production opt-ins absent/0, no private RO executor.
    // Do not inherit the broader non-production fallback of prototype-staging.
    return input.stagingSandbox === '1'
      && input.vercelEnvironment === 'preview'
      && input.gitCommitRef === 'staging'
      && [input.easyProductionEnabled, input.modelProductionEnabled]
        .every(value => value === undefined || value === '0')
      ? 'staging' : null
  }
  if (runtime !== 'production') return null
  return input.vercelEnvironment === 'production'
    && input.gitCommitRef === 'main'
    && (input.stagingSandbox === undefined || input.stagingSandbox === '0')
    && input.modelProductionEnabled === '1'
    && input.automaticLinksDisabled === '1'
    ? 'production' : null
}

function runtimeInputFromProcess(): M9RuntimeInput {
  return {
    stagingSandbox: process.env.FINANCE_STAGING_SANDBOX,
    vercelEnvironment: process.env.VERCEL_ENV,
    gitCommitRef: process.env.VERCEL_GIT_COMMIT_REF,
    easyProductionEnabled: process.env.FINANCE_EASY_PRODUCTION_ENABLED,
    modelProductionEnabled: process.env.FINANCE_MODEL_PRODUCTION_ENABLED,
    automaticLinksDisabled: process.env.FINANCE_AUTOMATIC_LINKS_DISABLED,
    productionReadOnly: process.env.IO_PRODUCTION_READ_ONLY,
    databaseUrl: process.env.DATABASE_URL,
  }
}

/**
 * Read-only deployments never write, including M9 cache. The existing two exact
 * Stage POSTs retain their external-action eligibility; proxy m9StagePostAllowed
 * and HTTP request/actor checks must still enforce that scope. Never an exemption
 * for production, other paths, mail, automation or any external mutation.
 */
export function assertM9WriteAllowed(): void {
  if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1') {
    throw new M9RuntimeError(403)
  }
  if (process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1'
    && classifyM9Runtime(runtimeInputFromProcess()) !== 'staging') throw new M9RuntimeError(403)
}

/**
 * M9 only. Configuration and optional write flags fail closed before any SQL.
 * The one fresh identity SELECT always uses the caller's client/transaction;
 * never a cache, a second connection or an identity borrowed from another tx.
 * This grants no actor permission and changes no global proxy. M9 cache writes
 * still require existing deployment/external/Prisma barriers and handler actor ACL.
 * No mail, cron, sync worker, ISP mutation, grants or users are enabled here.
 */
export async function assertM9Runtime(
  database: M9RuntimeIdentityClient = prisma,
  write = false,
): Promise<M9RuntimeContext> {
  const runtime = classifyM9Runtime(runtimeInputFromProcess())
  if (!runtime) throw new M9RuntimeError()
  if (write) assertM9WriteAllowed()
  const expected = runtime === 'staging'
    ? { databaseName: 'io_staging_finanzas', databaseUser: 'io_staging_finanzas' }
    : { databaseName: 'railway', databaseUser: 'postgres' }
  try {
    const rows = await database.$queryRaw<Array<{ database_name: string; database_user: string; session_user: string }>>`
      SELECT current_database() AS database_name, current_user AS database_user, session_user AS session_user LIMIT 1
    `
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.database_name !== expected.databaseName
      || rows[0]?.database_user !== expected.databaseUser || rows[0]?.session_user !== expected.databaseUser) {
      throw new M9RuntimeError()
    }
  } catch {
    throw new M9RuntimeError()
  }
  return { runtime, stagingOnly: runtime === 'staging' }
}
