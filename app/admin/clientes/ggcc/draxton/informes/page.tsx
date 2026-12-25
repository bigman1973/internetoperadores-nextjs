import ReportsPanel from '@/components/admin/grandes-cuentas-informes/ReportsPanel'
import LegacyMonthlyReports from '@/components/admin/grandes-cuentas-informes/LegacyMonthlyReports'
import { canViewHoursReport } from '@/lib/grandes-cuentas-informes/auth'

export const dynamic = 'force-dynamic'

export default async function DraxtonInformesPage() {
  const showHoursReport = await canViewHoursReport()
  return (
    <div className="min-w-0 space-y-8">
      {showHoursReport && <ReportsPanel account="draxton" accountName="Draxton" />}
      <LegacyMonthlyReports />
    </div>
  )
}
