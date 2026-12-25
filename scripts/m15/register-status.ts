#!/usr/bin/env node
/** M15: registra exclusivamente metadatos redactados en staging. No copia datos. */
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { resolve, isAbsolute, sep, dirname, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { parseBackupStatus } from '../../lib/m15/model'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export function readPrivateStatus(file: string) {
  if (!isAbsolute(file)) throw new Error('M15_PRIVATE_FILE_REQUIRED')
  const absolute = resolve(file)
  const stat = lstatSync(absolute)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (process.getuid && stat.uid !== process.getuid()) || (stat.mode & 0o777) !== 0o600 || realpathSync(absolute) !== absolute || absolute.startsWith(ROOT + sep) || stat.size > 10000) throw new Error('M15_PRIVATE_FILE_UNSAFE')
  const status = parseBackupStatus(JSON.parse(readFileSync(absolute, 'utf8')))
  if (!status) throw new Error('M15_INVALID_STATUS')
  const now = Date.now()
  if (Date.parse(status.createdAt) > now || Date.parse(status.completedAt) > now || (status.restoredAt && Date.parse(status.restoredAt) > now)) throw new Error('M15_INVALID_DATE')
  return status
}
export async function registerStatus(file: string, connectionString: string) {
  const status = readPrivateStatus(file)
  if (!connectionString) throw new Error('M15_METADATA_CONNECTION_REQUIRED')
  if (status.releaseReady) {
    if (basename(dirname(file)) !== status.id) throw new Error('M15_MANIFEST_ID_REQUIRED')
    const { gate } = await import('./backup.mjs')
    const result = await gate(join(dirname(file), 'private-manifest.json'), status.sourceEnvironment)
    if (result.id !== status.id || result.releaseReady !== true) throw new Error('M15_ARCHIVE_VERIFICATION_REQUIRED')
  }
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000, query_timeout: 5000, application_name: 'm15-staging-metadata' })
  try {
    await client.connect()
    await client.query('BEGIN')
    const identity = await client.query('SELECT current_database() AS database, current_user AS "user" LIMIT 1')
    if (identity.rows[0]?.database !== 'io_staging_finanzas' || identity.rows[0]?.user !== 'io_staging_finanzas') throw new Error('M15_STAGING_IDENTITY_REQUIRED')
    const found = await client.query('SELECT status FROM public.m15_copias_seguridad WHERE id = $1 LIMIT 1', [status.id])
    if (found.rows.length && JSON.stringify(parseBackupStatus(found.rows[0].status)) !== JSON.stringify(status)) throw new Error('M15_STATUS_IMMUTABLE')
    await client.query('INSERT INTO public.m15_copias_seguridad (id, status) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING', [status.id, JSON.stringify(status)])
    await client.query('COMMIT')
    return { ok: true, id: status.id, destination: 'staging', dataCopied: false }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally { await client.end().catch(() => undefined) }
}
async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 2 || args[0] !== '--status') throw new Error('M15_USAGE_STATUS_PRIVATE_PATH')
  console.log(JSON.stringify(await registerStatus(args[1], process.env.M15_METADATA_DATABASE_URL || '')))
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.log(JSON.stringify({ ok: false, code: /^M15_[A-Z_]+$/.test(error.message) ? error.message : 'M15_REGISTER_FAILED' })); process.exitCode = 1 })
}
