import { notFound } from 'next/navigation'
import { requireM10Access, M10Error } from '@/lib/m10/runtime'
import { getMonthlyClose } from '@/lib/m10/cierre-store'
import { cierrePeriod, type SavedCierre } from '@/lib/m10/cierre'
import CierreMesClient from '@/components/admin/m10/CierreMesClient'
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export default async function CierreMesPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  let access: Awaited<ReturnType<typeof requireM10Access>>
  try { access = await requireM10Access('cierre') } catch { notFound() }
  const params = await searchParams
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  const year = Number(parts.find(p => p.type === 'year')!.value), month = Number(parts.find(p => p.type === 'month')!.value)
  const fallback = `${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, '0')}`
  const parsed = cierrePeriod.safeParse(params.period ?? fallback)
  if (!parsed.success) notFound()
  let initial: SavedCierre | null = null, initialError = ''
  try { initial = await getMonthlyClose(parsed.data) } catch (error) { initialError = error instanceof M10Error ? error.message : 'No se pudo leer el cierre. Las fuentes no se han modificado.' }
  return <CierreMesClient initialPeriod={parsed.data} initial={initial} canReview={access.canReview} initialError={initialError} />
}
