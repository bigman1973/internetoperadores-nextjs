import ReportsPanel from '@/components/admin/grandes-cuentas-informes/ReportsPanel'
import HistoryPanel from '@/components/admin/grandes-cuentas-informes/HistoryPanel'
import { requireReportsPage } from '@/lib/grandes-cuentas-informes/auth'
import LegacyMonthlyReports from './LegacyMonthlyReports'

export const dynamic = 'force-dynamic'

export default async function DraxtonInformesPage() {
  await requireReportsPage()

  return (
    <div className="min-w-0 space-y-6">
      <ReportsPanel account="draxton" accountName="Draxton" />
      <HistoryPanel account="draxton" accountName="Draxton" />
      <details className="min-w-0 rounded-2xl border border-gray-200 bg-white text-gray-900">
        <summary className="min-h-11 cursor-pointer rounded-2xl px-4 py-3 text-base font-semibold hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5300] focus-visible:ring-offset-2 sm:px-6">
          Informes mensuales · Generación anterior
        </summary>
        <div className="min-w-0 border-t border-gray-200 p-3 sm:p-5">
          <p className="mb-4 text-sm leading-6 text-gray-600">Se mantienen la generación, la vista previa y la gestión de los informes mensuales anteriores.</p>
          <LegacyMonthlyReports />
        </div>
      </details>
    </div>
  )
}
