import prisma from '@/lib/prisma'
import { m15StagingEnabled } from './access'
import { parseBackupStatus, type BackupScreenModel } from './model'

/** Nunca conecta al proveedor, lee un dump ni ejecuta una restauración desde Vercel. */
export async function readM15BackupStatus(): Promise<BackupScreenModel> {
  const base: BackupScreenModel = { state: 'unavailable', latest: null, localDrill: null, checkedAt: new Date().toISOString() }
  if (!m15StagingEnabled()) return base
  try {
    return await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const identities = await tx.$queryRaw<Array<{ database: string; user: string }>>`
        SELECT current_database() AS database, current_user AS "user" LIMIT 1`
      if (identities[0]?.database !== 'io_staging_finanzas' || identities[0]?.user !== 'io_staging_finanzas') return base
      const rows = await tx.$queryRaw<Array<{ status: unknown }>>`
        SELECT status FROM public.m15_copias_seguridad ORDER BY registered_at DESC, id DESC LIMIT 20`
      const statuses = rows.map(row => parseBackupStatus(row.status)).filter(status => status !== null)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      const latest = statuses.find(status => status.sourceEnvironment !== 'local') || null
      const localDrill = statuses.find(status => status.sourceEnvironment === 'local') || null
      return { ...base, state: latest || localDrill ? 'available' : 'empty', latest, localDrill }
    }, { timeout: 5000, maxWait: 3000 })
  } catch {
    // Tabla pendiente o conexión no disponible: nunca se inventa una copia buena.
    return base
  }
}
