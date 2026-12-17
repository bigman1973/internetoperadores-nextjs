import { readFileSync, writeFileSync } from 'node:fs'
import { Client } from 'pg'
import { normalizePersonName } from '../lib/area4/approved-roles'

/** Never accepts a DSN from arguments or falls back to an application/Production URL. */
async function main() {
  const file = process.env.AREA4_STAGING_ACCESS_FILE
  if (!file) throw new Error('Falta el archivo privado de acceso a staging.')
  const access = JSON.parse(readFileSync(file, 'utf8'))
  const url = new URL(access.DATABASE_URL)
  if (access.production !== false || access.environment !== 'STAGING_ONLY'
    || url.username !== 'io_staging_finanzas' || url.pathname !== '/io_staging_finanzas') throw new Error('Destino no autorizado.')
  const apply = process.argv.includes('--deactivate')
  if (apply && !process.argv.includes('--confirmed')) throw new Error('Confirma explícitamente las dos bajas de staging.')
  const db = new Client({ connectionString: access.DATABASE_URL })
  await db.connect()
  try {
    await db.query(apply ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN READ ONLY')
    const identity = (await db.query("SELECT current_database() AS db,current_user AS usr,current_setting('session_replication_role') AS replication,inet_server_port() AS port LIMIT 1")).rows[0]
    if (identity.db !== access.expectedDatabase || identity.usr !== access.expectedUser
      || identity.replication !== access.expectedReplication || identity.port !== access.expectedServerPort) throw new Error('La identidad de staging no coincide.')
    const users = (await db.query(`SELECT id,nombre,rol,roles,activo,perfil_asignado,permisos_area4_vivos,updated_at FROM usuarios_admin ORDER BY id LIMIT 1000${apply ? ' FOR UPDATE' : ''}`)).rows
    if (users.length === 1000) throw new Error('La lista requiere paginación.')
    const ownerId = Number(process.env.AREA4_OWNER_USER_ID)
    const owner = users.find(u => u.id === ownerId)
    if (!owner?.activo || owner.rol !== 'SUPER_ADMIN') throw new Error('El propietario vivo no está autorizado.')
    const targets = ['ivan', 'bot'].map(key => {
      const matches = users.filter(u => key === 'bot' ? normalizePersonName(u.nombre) === 'tutorial bot' : /^ivan perez(?: |$)/.test(normalizePersonName(u.nombre)))
      if (matches.length !== 1 || matches[0].id === ownerId) throw new Error('Cuenta de baja no identificada de forma unívoca.')
      return matches[0]
    })
    const result: { id: number; activeBefore: boolean; activeAfter: boolean; auditId?: string }[] = []
    for (const before of targets) {
      if (apply && before.activo) {
        const changed = await db.query('UPDATE usuarios_admin SET activo=false,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND activo=true RETURNING id', [before.id])
        if (changed.rowCount !== 1) throw new Error('La cuenta cambió; no se reintenta.')
        const event = await db.query(`INSERT INTO auditoria_permisos_area4(actor_id,objetivo_usuario_id,operacion,area_codigo,antes,despues,origen)
          VALUES($1,$2,'USUARIO_BAJA','admin.usuarios',$3::jsonb,$4::jsonb,'area4-staging-accounts:20261217') RETURNING id`,
          [ownerId, before.id, JSON.stringify({ ...before, updated_at: before.updated_at.toISOString() }), JSON.stringify({ id: before.id, activo: false, rol: before.rol, roles: before.roles, perfilAsignado: before.perfil_asignado })])
        result.push({ id: before.id, activeBefore: true, activeAfter: false, auditId: event.rows[0].id })
      } else result.push({ id: before.id, activeBefore: before.activo, activeAfter: before.activo })
    }
    if (apply) await db.query('COMMIT'); else await db.query('ROLLBACK')
    const report = { environment: 'STAGING_ONLY', applied: apply, ownerId, result, users: users.map(u => ({ id: u.id, role: u.rol, active: result.find(t => t.id === u.id)?.activeAfter ?? u.activo })) }
    if (process.env.AREA4_ACCOUNTS_REPORT) writeFileSync(process.env.AREA4_ACCOUNTS_REPORT, JSON.stringify(report, null, 2) + '\n')
    console.log(JSON.stringify(report))
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {})
    throw error
  } finally { await db.end() }
}
main().catch(error => { console.error(error instanceof Error && !('code' in error) ? error.message : 'No se pudo completar la operación de staging.'); process.exitCode = 1 })
