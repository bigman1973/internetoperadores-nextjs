import Link from 'next/link'
import { notFound } from 'next/navigation'
import prisma from '@/lib/prisma'
import { requireArea4Owner } from '@/lib/area4/live-admin'
import { area4VinculosBloqueProductionEnabled } from '@/lib/area4/crm-vinculos-production'
import { area4CrmStagingImportEnabled } from '@/lib/area4/crm-staging-import'
import { IoShell } from '@/components/io-ui/kit'
import CrmIspVinculosBloquePanel from '@/components/admin/CrmIspVinculosBloquePanel'

export const dynamic = 'force-dynamic'

export default async function CrmIspVinculosBloquePage() {
  const production = process.env.VERCEL_ENV === 'production'
  if (!(production ? area4VinculosBloqueProductionEnabled() : area4CrmStagingImportEnabled())) notFound()
  const owner = await requireArea4Owner(prisma)
  if (!owner.ok) notFound()
  if (owner.session.impersonation !== undefined && owner.session.impersonation !== null) notFound()
  const puedeConfirmar = owner.ok && owner.session.impersonation == null
  return <IoShell>
    <main className="wrap" style={{ display: 'grid', gap: 18, paddingTop: 24, paddingBottom: 32 }}>
      <div className="area1-vinculos-heading" style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        <Link href="/admin/crm" className="btn small" style={{ justifySelf: 'start' }}>Volver al CRM</Link>
        <h1 style={{ margin: 0, fontFamily: 'var(--f-display)', fontSize: 26, lineHeight: 1.2, fontWeight: 700 }}>Revisar vínculos de clientes</h1>
        <p className="help" style={{ margin: 0 }}>Compara las empresas propuestas; Víctor confirma juntas las coincidencias seguras.</p>
      </div>
      <CrmIspVinculosBloquePanel production={production} puedeConfirmar={puedeConfirmar} />
    </main>
  </IoShell>
}
