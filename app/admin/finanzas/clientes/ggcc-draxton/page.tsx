import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'

export const dynamic = 'force-dynamic'

export default async function LegacyDraxtonFinancePage() {
  const auth = await requireArea4Owner(prisma)
  if (auth.ok === false) redirect('/admin')
  redirect('/admin/clientes/ggcc/draxton/finanzas')
}
