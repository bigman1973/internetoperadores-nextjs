import Link from 'next/link'
import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { requireArea4VinculosReview } from '@/lib/area4/crm-vinculos-review'
import { area4VinculosBloqueProductionEnabled } from '@/lib/area4/crm-vinculos-production'
import { area4CrmStagingImportEnabled } from '@/lib/area4/crm-staging-import'
import { IoShell } from '@/components/io-ui/kit'
import CrmIspVinculosBloquePanel from '@/components/admin/CrmIspVinculosBloquePanel'
import CrmIspRevisionVinculos from '@/components/admin/CrmIspRevisionVinculos'

export const dynamic = 'force-dynamic'
type PageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> }

export default async function CrmIspVinculosBloquePage({ searchParams }: PageProps = {}) {
  const production = process.env.VERCEL_ENV === 'production'
  if (!(production ? area4VinculosBloqueProductionEnabled() : area4CrmStagingImportEnabled())) notFound()
  if (!production) {
    const url = new URL('https://staging.internetoperadores.com/admin/crm/isp/vinculos-bloque')
    // No quitar selectores ni valores repetidos antes de comprobar el acceso.
    for (const [key, value] of Object.entries(await searchParams ?? {})) {
      for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) url.searchParams.append(key, item)
    }
    const request = new Request(url, { method: 'GET', headers: new Headers(await headers()) })
    const auth = await requireArea4VinculosReview(prisma, request)
    if (!auth.ok) notFound()
  }
  const owner = await requireArea4Owner(prisma)
  const puedeConfirmar = owner.ok && owner.session.impersonation == null
  if (production && !puedeConfirmar) notFound()
  return <IoShell>
    <main className="wrap" style={{ display: 'grid', gap: 18, paddingTop: 24, paddingBottom: 32 }}>
      <div className="area1-vinculos-heading" style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        <Link href="/admin/crm" className="btn small" style={{ justifySelf: 'start' }}>Volver al CRM</Link>
        <h1 style={{ margin: 0, fontFamily: 'var(--f-display)', fontSize: 26, lineHeight: 1.2, fontWeight: 700 }}>Revisar vínculos de clientes</h1>
        <p className="help" style={{ margin: 0 }}>Compara las empresas propuestas; Víctor confirma juntas las coincidencias seguras.</p>
      </div>
      <CrmIspVinculosBloquePanel production={production} puedeConfirmar={puedeConfirmar} />
      {!production && <CrmIspRevisionVinculos />}
    </main>
  </IoShell>
}
