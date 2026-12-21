export const dynamic = "force-dynamic";
import NextAuth from 'next-auth'
import type { NextRequest } from 'next/server'
import { authOptions } from '../../../../lib/auth'
import { preserveStagingLoginReturn } from '../../../../lib/area4/staging-login-return'
import { preserveStagingMicrosoftCallbackBridge } from '../../../../lib/area4/staging-auth-bridge'

const handler = NextAuth(authOptions)

async function stagingHandler(request: NextRequest, context: Parameters<typeof handler>[1]) {
  const bridge = await preserveStagingMicrosoftCallbackBridge(request)
  if (bridge) return bridge
  const response = await handler(request, context)
  return preserveStagingLoginReturn(request, response)
}

export { stagingHandler as GET, stagingHandler as POST }
