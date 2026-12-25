import type { Session } from 'next-auth'
import { isArea4Owner, type Area4Principal } from '@/lib/area4/policy'

export const M15_PREVIEW_BRANCH = 'feat/m15-copias-vuelta-atras'
export function m15StagingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.VERCEL_ENV !== 'preview') return false
  return env.VERCEL_GIT_COMMIT_REF === 'staging'
    || (env.VERCEL_GIT_COMMIT_REF === M15_PREVIEW_BRANCH && env.M15_PREVIEW_ISOLATED === '1')
}
export function canReadM15(session: Session | null, principal: Area4Principal | null, env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(session?.user?.userType === 'admin' && !session.impersonation && principal
    && Number(session.user.id) === principal.id && isArea4Owner(principal, env))
}
