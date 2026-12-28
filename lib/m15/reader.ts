import type { PrismaClient } from '@prisma/client'
import { m15RuntimeEnvironment } from './access'
import { parseBackupStatus, type BackupScreenModel } from './model'

export type M15ReadClient = Pick<PrismaClient, '$transaction'>
export const M15_DATABASE_IDENTITIES = Object.freeze({
  staging: { database: 'io_staging_finanzas', user: 'io_staging_finanzas' },
  // Identidad Production ya fijada en main por finance-environment/runtime-safety.
  production: { database: 'railway', user: 'postgres' },
})

/** No crea conexiones: el caller aporta el Prisma común ya existente. */
export async function readM15BackupStatusWithClient(
  client: M15ReadClient,
  env: Record<string, string | undefined> = process.env,
  now: () => Date = () => new Date(),
): Promise<BackupScreenModel> {
  const base: BackupScreenModel = { state: 'unavailable', latest: null, localDrill: null, checkedAt: now().toISOString() }
  const environment = m15RuntimeEnvironment(env)
  if (!environment) return base
  const expected = M15_DATABASE_IDENTITIES[environment]
  try {
    return await client.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const identities = await tx.$queryRaw<Array<{ database: string; user: string }>>`
        SELECT current_database() AS database, current_user AS "user" LIMIT 1`
      if (identities.length !== 1 || identities[0].database !== expected.database || identities[0].user !== expected.user) return base
      const rows = await tx.$queryRaw<Array<{ status: unknown }>>`
        SELECT status FROM public.m15_copias_seguridad ORDER BY registered_at DESC, id DESC LIMIT 20`
      const statuses = rows.map(row => parseBackupStatus(row.status)).filter(status => status !== null)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      if (rows.length > 0 && statuses.length === 0) return base
      const latest = statuses.find(status => status.sourceEnvironment !== 'local') || null
      const localDrill = statuses.find(status => status.sourceEnvironment === 'local') || null
      return { ...base, state: latest || localDrill ? 'available' : 'empty', latest, localDrill }
    }, { timeout: 5000, maxWait: 3000 })
  } catch {
    // Tabla pendiente, incompatible o conexión caída: no se inventa una copia.
    return base
  }
}
