import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import DraxtonFinanzasClient from './DraxtonFinanzasClient'

export const dynamic = 'force-dynamic'

export default async function DraxtonFinanzasPage() {
  const auth = await requireArea4Owner(prisma)
  if (auth.ok === false) redirect('/admin')
  return <DraxtonFinanzasClient />
}
