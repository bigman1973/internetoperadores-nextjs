import { privateTreasuryJson, requireTreasuryAccess } from '@/lib/tesoreria/access'
import { readTreasurySnapshot } from '@/lib/tesoreria/db'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  try {
    const access = await requireTreasuryAccess()
    if (!access.ok) return access.response
    const snapshot = await readTreasurySnapshot()
    // Vercel limits function responses to 4.5 MB. Never silently truncate a
    // financial population or return partial aggregates as if they were complete.
    if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 4 * 1024 * 1024) {
      return privateTreasuryJson({ error: 'Hay demasiados documentos para esta consulta. No se muestran totales incompletos.' }, 503)
    }
    return privateTreasuryJson(snapshot)
  } catch {
    // Do not leak SQL, database names, invoice data or configuration on failure.
    return privateTreasuryJson({ error: 'No se ha podido consultar Tesorería. No se muestran totales incompletos. Vuelve a intentarlo.' }, 503)
  }
}
