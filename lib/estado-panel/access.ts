import type { Session } from 'next-auth'
import type { Area4Principal } from '@/lib/area4/policy'
import { isArea4Owner } from '@/lib/area4/policy'

/** Same live owner boundary as Sistemas; never an additional grant or ACL write. */
export function canReadPanelStatus(session: Session | null, principal: Area4Principal | null): boolean {
  return Boolean(session?.user?.userType === 'admin' && !session.impersonation && principal
    && Number(session.user.id) === principal.id && isArea4Owner(principal))
}

/** M3 read-only release: staging or the authorized Main production deployment; no variables changed. */
export function panelStatusStagingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'staging') return true
  return env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === 'main'
    && (env.VERCEL_TARGET_ENV === undefined || env.VERCEL_TARGET_ENV === 'production')
}
