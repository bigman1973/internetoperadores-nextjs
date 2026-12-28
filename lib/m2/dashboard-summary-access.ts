import type { Session } from 'next-auth'
import { isArea4Owner, type Area4Principal } from '@/lib/area4/policy'

/** Explicit releases only. No environment override, user grant or provider action. */
export function m2DashboardSummaryEnvironment(env: Record<string, string | undefined> = process.env): 'STAGING' | 'PRODUCTION' | null {
  if (env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === 'main'
    && (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'production')
    && env.FINANCE_STAGING_SANDBOX !== '1') return 'PRODUCTION'
  if (env.VERCEL_ENV === 'preview'
    && ['staging', 'feat/m2-dashboard-summary-staging-20261228'].includes(env.VERCEL_GIT_COMMIT_REF || '')
    && (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'preview')) return 'STAGING'
  return null
}

export function m2DashboardSummaryEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return m2DashboardSummaryEnvironment(env) !== null
}

export function canRecalculateM2Dashboard(session: Session | null, principal: Area4Principal | null): boolean {
  return Boolean(session?.user?.userType === 'admin' && !session.impersonation && principal
    && Number(session.user.id) === principal.id && principal.rol === 'SUPER_ADMIN' && isArea4Owner(principal))
}
