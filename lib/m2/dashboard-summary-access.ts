import type { Session } from 'next-auth'
import { isArea4Owner, type Area4Principal } from '@/lib/area4/policy'

/** Business summary only. Never enables any sync, provider, user or production action. */
export function m2DashboardStagingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === 'preview' && ['staging', 'feat/m2-dashboard-summary-staging-20261228'].includes(env.VERCEL_GIT_COMMIT_REF || '')
}

export function canRecalculateM2Dashboard(session: Session | null, principal: Area4Principal | null): boolean {
  return Boolean(session?.user?.userType === 'admin' && !session.impersonation && principal
    && Number(session.user.id) === principal.id && principal.rol === 'SUPER_ADMIN' && isArea4Owner(principal))
}
