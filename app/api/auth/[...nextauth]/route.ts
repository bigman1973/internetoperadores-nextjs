export const dynamic = "force-dynamic";
import NextAuth from 'next-auth'
import { authOptions } from '../../../../lib/auth'
import type { NextRequest } from 'next/server'
import { preserveProductionLoginReturn } from '../../../../lib/area4/login-return'

const handler = NextAuth(authOptions)

async function productionHandler(request: NextRequest, context: { params: Promise<{ nextauth: string[] }> }) {
  const response: Response = await handler(request, context)
  return preserveProductionLoginReturn(request, response)
}

export { productionHandler as GET, productionHandler as POST }
