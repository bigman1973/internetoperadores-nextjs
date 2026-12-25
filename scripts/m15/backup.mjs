#!/usr/bin/env node
import pg from 'pg';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  BIN, M15Error, fail, errorCode, quoteIdent, Deadline, checkPath, readPrivateJSON,
  atomicJSON, validateConfig, validateProductionOrder, sourceConnection, childEnvironment,
  runProcess, payloadFiles, hashFile, verifyFiles, evidenceMatches, publicStatus,
  validatePublicStatus, validateRestoreLocation, validateRestoreProof, strictDate,
} from './core.mjs';

export const HELP = `M15 — backup completo PostgreSQL 17, evidencia privada y ensayo aislado.

  node scripts/m15/backup.mjs help
  node scripts/m15/backup.mjs config-example
  M15_SOURCE_DATABASE_URL=<suministrada externamente> node scripts/m15/backup.mjs --config /ruta/externa/config.json
  M15_SOURCE_DATABASE_URL=<suministrada externamente> node scripts/m15/backup.mjs backup --config /ruta/externa/config.json
  node scripts/m15/backup.mjs gate --manifest /ruta/externa/run/private-manifest.json --source-environment local [--commit SHA-exacto]
  node scripts/m15/backup.mjs restore --manifest /ruta/externa/run/private-manifest.json --config /ruta/externa/restore.json
  node scripts/m15/backup.mjs restore config-example

restore recupera una copia GUARDADA, sin conexión al origen ni URL: acepta
integridad histórica sin autorizar publicación. SOLO RESTORE_ISOLATED_DATA_RECOVERY,
releaseReady:false/dataRestoredToProduction:false; nueva base y nueva evidencia.
node scripts/m15/backup.mjs restore --help para contrato/config de recuperación.

Contrato: config JSON regular del usuario actual 0600, outputDir existente 0700,
ambos FUERA del repositorio; sin symlinks ni ancestros escribibles por terceros
(solo /tmp sticky permitido). Nunca URLs/contraseñas en argumentos o logs.
La única fuente de conexión es M15_SOURCE_DATABASE_URL; no se usan PG*, service,
.pgpass, HOME o opciones libpq del entorno global. --config no acepta secretos.
Requiere pg instalado, /usr/lib/postgresql/17/bin/{pg_dump,pg_restore} y servidores
PG17. BEGIN REPEATABLE READ READ ONLY + snapshot exportado; pg_dump -Fd -j2/4
--compress=gzip:1 sin filtros, sin excluir datos, sin --enable-row-security.
Foreign tables se rechazan: no se certifica copia remota. Un usuario sin permisos
SELECT/LO/secuencias o bypass RLS falla cerrado, sin grants ni creación de usuarios.
Secuencias no son MVCC: una modificación concurrente puede invalidar el ensayo.

restoreDrill debe ser true explícito. Solo socket Unix aislado (subdirectorio de
/tmp o /home/ubuntu/m15-isolated/socket), sin TCP/listen_addresses, marcador de
cluster 0600 y data directory 0700 verificados contra pg_control_system().
Se crea SOLO una base NUEVA m15_restore_<timestamp> aleatoria, template0;
pg_restore -j2 --exit-on-error --no-owner --no-acl. Nunca --clean/--create/drop.
El archivo conserva ACL, owners, defaults, secuencias y LOs; el ensayo omite
owner/ACL, no valida equivalencia de permisos. No ejecuta código no confiable:
restaurar un dump puede ejecutar funciones SQL; use solo fuente autorizada.
Producción: solo backup de lectura, orden de referencia con issuedAt y expiresAt
ISO exactos, ventana estrictamente <1h; protocolo sin firma. Se permite verificar
una COPIA de production en el destino local aislado, nunca sobre la FUENTE ni
sobre staging/producción compartida. El origen siempre es READ ONLY, sin DDL.
No se ejecutan fuentes production/staging en la demo. Local exige marcador
aislado también para la fuente. El entorno del estado identifica al ORIGEN.

Plazo TOTAL 600s desde inicio (incluye verificación/restore); watchdog a 599s
reserva 1s de limpieza: grupo SIGTERM y SIGKILL a los 200ms. Un bloqueo del SO
puede retrasar finalización, pero nunca aprobar duración >=600s.
Lock mkdir sin recuperación automática de stale lock.
Fallos dejan evidencia, no actualizan latest-verified.json. El gate re-hashea TODOS
los payloads, rechaza faltantes/extras, fechas futuras/stale >=1h y exige identidad,
checksum+restore, duración <600, entorno y commit opcional EXACTOS. No firma ni
almacenamiento WORM; no sustituye aprobación humana ni prueba ACL de producción.

Run privado: archive/, archive.list, source-evidence.json, restore-evidence.json,
private-manifest.json y public-status.json. Todos 0600/directorios 0700; SHA256
streaming de TODOS los payloads (no auto-hash de manifiestos ni empty-pass).
public-status.json usa exclusivamente io.m15.backup-status.v1, sin nombres,
DB, usuarios, paths, host, referencia de orden o secretos. stdout solo ese estado;
stderr solo código estable. gate stdout: {releaseReady:true,id}; exit 0 si pasa,
exit 1 para fallo operativo/gate; uso inválido exit 2. Salidas privadas no se borran.
`;
export const CONFIG_EXAMPLE = {
  sourceEnvironment: 'local', expectedDatabase: 'm15_fixture', expectedUser: 'ubuntu',
  outputDir: '/tmp/m15-example/evidence', jobs: 2, restoreDrill: true,
  restoreSocketDir: '/tmp/m15-example/socket', restoreDataDirectory: '/tmp/m15-example/pgdata',
  restoreClusterMarker: '/tmp/m15-example/cluster.json', restorePort: 55417, restoreExpectedUser: 'ubuntu',
};

function clientOptions(connection, deadline) {
  return {
    host: connection.host, port: connection.port, database: connection.database, user: connection.user,
    password: () => connection.password || '', ssl: connection.ssl || false, options: '',
    application_name: 'm15-backup', connectionTimeoutMillis: Math.min(10_000, deadline.remaining()),
    statement_timeout: Math.min(590_000, deadline.remaining()), query_timeout: deadline.remaining(),
  };
}
export async function connectClient(connection, deadline) {
  const client = deadline.trackClient(new pg.Client(clientOptions(connection, deadline)));
  client.on('error', () => {});
  try { await client.connect(); deadline.remaining(); return client; }
  catch { client.connection?.stream?.destroy(); deadline.clients.delete(client); fail(deadline.expired ? 'TOTAL_TIMEOUT' : 'CONNECTION_FAILED'); }
}
async function closeClient(client, deadline) {
  if (!client) return;
  deadline.clients.delete(client);
  if (deadline.expired) { client.connection?.stream?.destroy(); return; }
  await client.end().catch(() => {});
}
export async function query(client, text, values = [], deadline) {
  deadline.remaining();
  try { const result = await client.query(text, values); deadline.remaining(); return result; }
  catch (e) {
    if (deadline.expired) fail('TOTAL_TIMEOUT');
    if (e.code === '42501') fail('INSUFFICIENT_PRIVILEGE_OR_RLS');
    fail('DATABASE_QUERY_FAILED');
  }
}
async function sourceIdentity(client, config, deadline) {
  const { rows: [identity] } = await query(client, `SELECT current_database() AS database, current_user AS username,
    session_user AS session_username, current_setting('server_version_num') AS version,
    current_setting('transaction_read_only') AS read_only, inet_server_addr()::text AS server_addr`, [], deadline);
  if (Number(identity.version) < 170000 || Number(identity.version) >= 180000) fail('POSTGRESQL_17_REQUIRED');
  if (identity.database !== config.expectedDatabase || identity.username !== config.expectedUser || identity.session_username !== config.expectedUser || identity.read_only !== 'on') fail('SOURCE_IDENTITY_MISMATCH');
  return identity;
}
async function isolatedIdentity(client, config, deadline, expectedDatabase) {
  validateRestoreLocation(config);
  await checkPath(config.restoreSocketDir, { type: 'directory' });
  await checkPath(config.restoreDataDirectory, { type: 'directory' });
  const marker = await readPrivateJSON(config.restoreClusterMarker);
  if (marker.schema !== 'io.m15.isolated-cluster.v1' || marker.dataDirectory !== config.restoreDataDirectory || marker.socketDirectory !== config.restoreSocketDir || marker.port !== config.restorePort || marker.user !== config.restoreExpectedUser || !/^\d+$/.test(marker.systemIdentifier)) fail('ISOLATED_CLUSTER_REQUIRED');
  const { rows: [identity] } = await query(client, `SELECT current_database() AS database, current_user AS username,
    session_user AS session_username, current_setting('server_version_num') AS version,
    inet_server_addr()::text AS server_addr, current_setting('data_directory') AS data_directory,
    current_setting('listen_addresses') AS listen_addresses,
    (SELECT system_identifier::text FROM pg_control_system()) AS system_identifier`, [], deadline);
  if (Number(identity.version) < 170000 || Number(identity.version) >= 180000) fail('POSTGRESQL_17_REQUIRED');
  if (identity.server_addr !== null || identity.listen_addresses !== '' || identity.data_directory !== config.restoreDataDirectory || identity.system_identifier !== marker.systemIdentifier || identity.username !== config.restoreExpectedUser || identity.session_username !== config.restoreExpectedUser || identity.database !== expectedDatabase) fail('ISOLATED_CLUSTER_IDENTITY_MISMATCH');
  return identity;
}
export async function collectSequences(client, deadline) {
  const { rows: sequences } = await query(client, `SELECT n.nspname AS schema, c.relname AS name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='S' AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
    ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"`, [], deadline);
  const sequenceEvidence = [];
  for (const sequence of sequences) {
    const { rows: [value] } = await query(client, `SELECT last_value::text AS last_value, is_called FROM ${quoteIdent(sequence.schema)}.${quoteIdent(sequence.name)}`, [], deadline);
    sequenceEvidence.push({ ...sequence, ...value });
  }
  return sequenceEvidence;
}
export async function collectEvidence(client, deadline) {
  const foreign = await query(client, `SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind='f' AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' LIMIT 1`, [], deadline);
  if (foreign.rows.length) fail('FOREIGN_TABLES_UNSUPPORTED');
  const { rows: tables } = await query(client, `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p','m') AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
    ORDER BY n.nspname COLLATE "C", c.relname COLLATE "C"`, [], deadline);
  const tableEvidence = [];
  for (const table of tables) {
    const relation = `${quoteIdent(table.schema)}.${quoteIdent(table.name)}`;
    const { rows: [row] } = await query(client, `SELECT count(*)::text AS count FROM ${table.kind === 'm' ? '' : 'ONLY '}${relation}`, [], deadline);
    tableEvidence.push({ ...table, count: row.count });
  }
  const sequenceEvidence = await collectSequences(client, deadline);
  const largeObjects = [];
  let after = '0';
  while (true) {
    const { rows } = await query(client, 'SELECT oid::text AS oid FROM pg_largeobject_metadata WHERE oid > $1::oid ORDER BY oid LIMIT 100', [after], deadline);
    if (!rows.length) break;
    for (const row of rows) {
      const { rows: [opened] } = await query(client, 'SELECT lo_open($1::oid, 262144) AS fd', [row.oid], deadline);
      const { rows: [length] } = await query(client, 'SELECT lo_lseek64($1::int, 0, 2)::text AS bytes', [opened.fd], deadline);
      await query(client, 'SELECT lo_close($1::int)', [opened.fd], deadline);
      const sizeBytes = Number(length.bytes);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) fail('LARGE_OBJECT_TOO_LARGE');
      const hash = createHash('sha256');
      for (let offset = 0; offset < sizeBytes; offset += 1_048_576) {
        const count = Math.min(1_048_576, sizeBytes - offset);
        const { rows: [data] } = await query(client, 'SELECT lo_get($1::oid, $2::bigint, $3::integer) AS data', [row.oid, offset, count], deadline);
        if (!Buffer.isBuffer(data.data) || data.data.length !== count) fail('LARGE_OBJECT_READ_FAILED');
        hash.update(data.data);
      }
      largeObjects.push({ oid: row.oid, sizeBytes, sha256: hash.digest('hex') });
      after = row.oid;
    }
  }
  return { tables: tableEvidence, sequences: sequenceEvidence, largeObjects };
}
async function validateBinaries(deadline) {
  for (const binary of ['pg_dump', 'pg_restore']) {
    const result = await runProcess(path.join(BIN, binary), ['--version'], { deadline });
    if (!new RegExp(`^${binary} \\(PostgreSQL\\) 17(?:\\.|\\s)`).test(result.trim())) fail('POSTGRESQL_17_REQUIRED');
  }
}
export async function restoreArchive(config, archive, passfile, evidence, deadline, runDir) {
  if (config.restoreDrill !== true) fail('EXPLICIT_RESTORE_REQUIRED');
  validateRestoreLocation(config);
  const connection = { host: config.restoreSocketDir, port: config.restorePort, user: config.restoreExpectedUser, database: 'postgres', password: '', ssl: false, sslmode: 'disable' };
  let admin, restored;
  const database = `m15_restore_${new Date().toISOString().replace(/[^0-9]/g, '')}_${randomBytes(4).toString('hex')}`;
  try {
    admin = await connectClient(connection, deadline);
    await isolatedIdentity(admin, config, deadline, 'postgres');
    await atomicJSON(path.join(runDir, 'restore-target.json'), { schema: 'io.m15.restore-target.v1', database, state: 'creating-new-isolated-database' });
    await query(admin, `CREATE DATABASE ${quoteIdent(database)} TEMPLATE template0`, [], deadline);
    restored = await connectClient({ ...connection, database }, deadline);
    const identity = await isolatedIdentity(restored, config, deadline, database);
    await runProcess(path.join(BIN, 'pg_restore'), ['--format=directory', '-j2', '--exit-on-error', '--no-password', '--no-owner', '--no-acl', `--dbname=${database}`, archive], {
      deadline, env: childEnvironment({ ...connection, database }, passfile), code: 'RESTORE_FAILED',
    });
    await query(restored, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', [], deadline);
    const restoredEvidence = await collectEvidence(restored, deadline);
    await query(restored, 'COMMIT', [], deadline);
    await atomicJSON(path.join(runDir, 'restore-evidence.json'), restoredEvidence);
    if (!evidenceMatches(evidence, restoredEvidence)) fail('RESTORE_EVIDENCE_MISMATCH');
    const proofConfig = Object.fromEntries(['restoreSocketDir', 'restoreDataDirectory', 'restoreClusterMarker', 'restorePort', 'restoreExpectedUser'].map(k => [k, config[k]]));
    return { identity, database, config: proofConfig, drillExplicit: true, evidence: restoredEvidence, restoredAt: new Date().toISOString() };
  } finally { await closeClient(restored, deadline); await closeClient(admin, deadline); }
}
async function currentPayloads(runDir, deadline) {
  const files = [];
  for (const name of ['archive', 'archive.list', 'source-evidence.json', 'restore-evidence.json', 'restore-target.json']) {
    const full = path.join(runDir, name);
    const st = await fs.lstat(full).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (!st) continue;
    if (name === 'archive') {
      for (const item of await payloadFiles(full, deadline)) files.push({ ...item, path: `archive/${item.path}` });
    } else files.push({ path: name, ...await hashFile(full, deadline) });
  }
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}
export async function runBackup(configFile, sourceURL, { startedAt = Date.now() } = {}) {
  const deadline = new Deadline(599_000, startedAt);
  let config, runDir, lock, lockOwned = false, source, sourceIdentityResult, snapshot, sourceEvidence, restore;
  let files = [], checksumVerified = false, failure = null, identityVerified = false;
  let finalStatus, finalManifest;
  const createdAt = new Date(startedAt).toISOString();
  const id = `m15_${createdAt.replace(/[^0-9]/g, '')}_${randomBytes(6).toString('hex')}`;
  try {
    config = validateConfig(await readPrivateJSON(configFile));
    await checkPath(config.outputDir, { type: 'directory' });
    lock = path.join(config.outputDir, '.backup.lock');
    try { await fs.mkdir(lock, { mode: 0o700 }); lockOwned = true; } catch (e) { fail(e.code === 'EEXIST' ? 'BACKUP_LOCK_BUSY' : 'LOCK_FAILED'); }
    const candidate = path.join(config.outputDir, id);
    await fs.mkdir(candidate, { mode: 0o700 });
    runDir = candidate;
    const passfile = path.join(runDir, 'empty-pass');
    await fs.writeFile(passfile, '', { flag: 'wx', mode: 0o600 });
    const connection = sourceConnection(sourceURL);
    if (config.sourceEnvironment === 'local') {
      validateRestoreLocation(config);
      if (connection.host !== config.restoreSocketDir || connection.port !== config.restorePort || connection.user !== config.restoreExpectedUser) fail('LOCAL_SOURCE_NOT_ISOLATED');
    }
    await validateBinaries(deadline);
    source = await connectClient(connection, deadline);
    await query(source, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', [], deadline);
    sourceIdentityResult = await sourceIdentity(source, config, deadline);
    if (config.sourceEnvironment === 'local') sourceIdentityResult = { ...sourceIdentityResult, ...await isolatedIdentity(source, config, deadline, config.expectedDatabase) };
    identityVerified = true;
    const { rows: [exported] } = await query(source, 'SELECT pg_export_snapshot() AS snapshot', [], deadline);
    snapshot = exported.snapshot;
    if (!/^[A-F0-9-]+$/i.test(snapshot)) fail('INVALID_SNAPSHOT');
    sourceEvidence = await collectEvidence(source, deadline);
    await atomicJSON(path.join(runDir, 'source-evidence.json'), sourceEvidence);
    if (config.sourceEnvironment === 'production') validateProductionOrder(config.productionOrder);
    const archive = path.join(runDir, 'archive');
    await runProcess(path.join(BIN, 'pg_dump'), ['--format=directory', `-j${config.jobs || 2}`, '--compress=gzip:1', '--large-objects', '--no-password', '--lock-wait-timeout=10000', `--snapshot=${snapshot}`, `--file=${archive}`], {
      deadline, env: childEnvironment(connection, passfile), code: 'DUMP_FAILED',
    });
    if (!evidenceMatches(sourceEvidence.sequences, await collectSequences(source, deadline))) fail('SEQUENCE_MOVED_DURING_BACKUP');
    if (config.sourceEnvironment === 'production') validateProductionOrder(config.productionOrder);
    await query(source, 'COMMIT', [], deadline);
    await closeClient(source, deadline); source = null;
    await runProcess(path.join(BIN, 'pg_restore'), ['--list', archive], { deadline, stdoutFile: path.join(runDir, 'archive.list'), code: 'ARCHIVE_LIST_FAILED' });
    files = await currentPayloads(runDir, deadline);
    if (!files.some(file => file.path === 'archive/toc.dat') || !files.some(file => file.path === 'archive.list')) fail('INCOMPLETE_ARCHIVE');
    await verifyFiles(runDir, files, deadline);
    checksumVerified = true;
    if (config.restoreDrill) restore = await restoreArchive(config, archive, passfile, sourceEvidence, deadline, runDir);
    files = await currentPayloads(runDir, deadline);
    checksumVerified = false;
    await verifyFiles(runDir, files, deadline);
    checksumVerified = true;
    deadline.remaining();
  } catch (e) {
    failure = deadline.expired ? 'TOTAL_TIMEOUT' : errorCode(e);
    // Never bless a partial dump. Any previously verified payloads are verified again by the gate.
  } finally {
    await closeClient(source, deadline);
  }
  if (!runDir) {
    deadline.dispose();
    if (lockOwned) await fs.rmdir(lock).catch(() => {});
    throw new M15Error(failure || 'OPERATION_FAILED');
  }
  try {
    const completedAt = new Date().toISOString();
    const durationSeconds = (Date.parse(completedAt) - startedAt) / 1000;
    const withinTenMinutes = durationSeconds < 600;
    const restoreVerified = Boolean(restore);
    const releaseReady = checksumVerified && restoreVerified && withinTenMinutes && identityVerified && !failure && Date.now() - startedAt < 3_600_000;
    const status = publicStatus({ schema: 'io.m15.backup-status.v1', id, sourceEnvironment: config.sourceEnvironment,
      createdAt, completedAt, sizeBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0), durationSeconds,
      checksumVerified, restoreVerified, restoredAt: restore?.restoredAt || null, withinTenMinutes, releaseReady,
      filesCount: files.length, tableCount: sourceEvidence?.tables.length || 0, sequenceCount: sourceEvidence?.sequences.length || 0,
      largeObjectCount: sourceEvidence?.largeObjects.length || 0, errorCode: failure,
    });
    const manifest = { schema: 'io.m15.backup-private.v1', id, publicStatus: status, identityVerified,
      expectedDatabase: config.expectedDatabase, expectedUser: config.expectedUser, sourceIdentity: sourceIdentityResult || null,
      snapshot: snapshot || null, commit: config.commit || null, sourceEvidence: sourceEvidence || null, restore: restore || null,
      files, productionOrder: config.productionOrder || null,
    };
    finalStatus = status; finalManifest = manifest;
    await atomicJSON(path.join(runDir, 'private-manifest.json'), manifest);
    await atomicJSON(path.join(runDir, 'public-status.json'), status);
    if (releaseReady) {
      // Re-check persisted evidence before replacing the last good pointer.
      try {
        await gate(path.join(runDir, 'private-manifest.json'), config.sourceEnvironment, config.commit, { deadline });
        deadline.remaining();
      } catch (e) {
        status.releaseReady = false;
        status.errorCode = deadline.expired ? 'TOTAL_TIMEOUT' : errorCode(e);
        if (status.errorCode === 'CHECKSUM_MISMATCH') status.checksumVerified = false;
        status.completedAt = new Date().toISOString();
        status.durationSeconds = (Date.parse(status.completedAt) - startedAt) / 1000;
        status.withinTenMinutes = status.durationSeconds < 600;
        await atomicJSON(path.join(runDir, 'private-manifest.json'), { ...manifest, publicStatus: status });
        await atomicJSON(path.join(runDir, 'public-status.json'), status);
        return status;
      }
      status.completedAt = new Date().toISOString();
      status.durationSeconds = (Date.parse(status.completedAt) - startedAt) / 1000;
      status.withinTenMinutes = status.durationSeconds < 600;
      status.releaseReady = status.withinTenMinutes;
      if (!status.releaseReady) status.errorCode = 'TOTAL_TIMEOUT';
      await atomicJSON(path.join(runDir, 'private-manifest.json'), { ...manifest, publicStatus: status });
      await atomicJSON(path.join(runDir, 'public-status.json'), status);
      deadline.remaining();
      if (!status.releaseReady) return status;
      await atomicJSON(path.join(config.outputDir, 'latest-verified.json'), { schema: 'io.m15.latest-verified.v1', id, manifest: path.join(runDir, 'private-manifest.json') });
    }
    return status;
  } catch (e) {
    if (!finalStatus || !finalManifest) throw e;
    finalStatus.errorCode = deadline.expired ? 'TOTAL_TIMEOUT' : errorCode(e);
    finalStatus.releaseReady = false;
    finalStatus.completedAt = new Date().toISOString();
    finalStatus.durationSeconds = (Date.parse(finalStatus.completedAt) - startedAt) / 1000;
    finalStatus.withinTenMinutes = finalStatus.durationSeconds < 600;
    await atomicJSON(path.join(runDir, 'private-manifest.json'), { ...finalManifest, publicStatus: finalStatus }).catch(() => {});
    await atomicJSON(path.join(runDir, 'public-status.json'), finalStatus).catch(() => {});
    return finalStatus;
  } finally { deadline.dispose(); if (lockOwned) await fs.rmdir(lock).catch(() => {}); }
}
export async function gate(manifestFile, environment, commit, options = {}) {
  const now = options.now ?? Date.now(), deadline = options.deadline ?? new Deadline();
  try {
    if (!['local', 'staging', 'production'].includes(environment)) fail('ENVIRONMENT_REQUIRED');
    if (commit !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) fail('INVALID_COMMIT');
    const manifest = await readPrivateJSON(manifestFile);
    if (!manifest || manifest.schema !== 'io.m15.backup-private.v1') fail('MALFORMED_MANIFEST');
    const status = validatePublicStatus(manifest.publicStatus, { now, requireReady: true, environment });
    if (status.sourceEnvironment === 'production') {
      validateProductionOrder(manifest.productionOrder, Date.parse(status.createdAt));
      validateProductionOrder(manifest.productionOrder, Date.parse(status.completedAt));
    }
    const version = Number(manifest.sourceIdentity?.version);
    if (manifest.identityVerified !== true || manifest.id !== status.id || path.basename(path.dirname(manifestFile)) !== status.id || typeof manifest.expectedDatabase !== 'string' || !manifest.expectedDatabase || typeof manifest.expectedUser !== 'string' || !manifest.expectedUser || manifest.sourceIdentity?.database !== manifest.expectedDatabase || manifest.sourceIdentity?.username !== manifest.expectedUser || manifest.sourceIdentity?.session_username !== manifest.expectedUser || manifest.sourceIdentity?.read_only !== 'on' || !Number.isInteger(version) || version < 170000 || version >= 180000) fail('IDENTITY_NOT_VERIFIED');
    if (commit !== undefined && manifest.commit !== commit) fail('COMMIT_MISMATCH');
    if (!manifest.restore || manifest.restore.restoredAt !== status.restoredAt || !evidenceMatches(manifest.sourceEvidence, manifest.restore.evidence)) fail('RESTORE_NOT_VERIFIED');
    validateRestoreProof(manifest.restore);
    if (status.sourceEnvironment === 'local' && (manifest.sourceIdentity.server_addr !== null || manifest.sourceIdentity.listen_addresses !== '' || manifest.sourceIdentity.data_directory !== manifest.restore.identity.data_directory || manifest.sourceIdentity.system_identifier !== manifest.restore.identity.system_identifier)) fail('LOCAL_SOURCE_NOT_ISOLATED');
    strictDate(manifest.restore.restoredAt);
    if (!manifest.sourceEvidence || !['tables', 'sequences', 'largeObjects'].every(k => Array.isArray(manifest.sourceEvidence[k]))) fail('MALFORMED_EVIDENCE');
    if (manifest.sourceEvidence.tables.length !== status.tableCount || manifest.sourceEvidence.sequences.length !== status.sequenceCount || manifest.sourceEvidence.largeObjects.length !== status.largeObjectCount) fail('EVIDENCE_COUNT_MISMATCH');
    const root = path.dirname(manifestFile);
    await verifyFiles(root, manifest.files, deadline);
    const actual = await currentPayloads(root, deadline);
    if (JSON.stringify(actual) !== JSON.stringify(manifest.files)) fail('PAYLOAD_INVENTORY_MISMATCH');
    if (!actual.some(f => f.path === 'archive/toc.dat') || !actual.some(f => f.path === 'archive.list') || !actual.some(f => f.path === 'source-evidence.json') || !actual.some(f => f.path === 'restore-evidence.json') || !actual.some(f => f.path === 'restore-target.json')) fail('INCOMPLETE_ARCHIVE');
    if (actual.length !== status.filesCount || actual.reduce((n, f) => n + f.sizeBytes, 0) !== status.sizeBytes) fail('PAYLOAD_SIZE_MISMATCH');
    const source = await readPrivateJSON(path.join(root, 'source-evidence.json'));
    const restored = await readPrivateJSON(path.join(root, 'restore-evidence.json'));
    if (!evidenceMatches(source, manifest.sourceEvidence) || !evidenceMatches(restored, manifest.restore.evidence)) fail('EVIDENCE_FILE_MISMATCH');
    const published = await readPrivateJSON(path.join(root, 'public-status.json'));
    validatePublicStatus(published, { now: options.now ?? Date.now(), requireReady: true, environment });
    if (!evidenceMatches(published, status)) fail('PUBLIC_STATUS_MISMATCH');
    return { releaseReady: true, id: status.id };
  } finally { if (!options.deadline) deadline.dispose(); }
}
function parseFlags(args, allowed) {
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || result[args[i]] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) fail('INVALID_CLI_USAGE');
    result[args[i]] = args[i + 1];
  }
  return result;
}
export async function main(args = process.argv.slice(2)) {
  const startedAt = Date.now();
  process.umask(0o077);
  try {
    if (args[0] === '--config') args = ['backup', ...args];
    const [command, ...rest] = args;
    if (command === 'help' || command === '--help' || command === undefined) { if (rest.length) fail('INVALID_CLI_USAGE'); console.log(HELP); return 0; }
    if (command === 'config-example') { if (rest.length) fail('INVALID_CLI_USAGE'); console.log(JSON.stringify(CONFIG_EXAMPLE, null, 2)); return 0; }
    if (command === 'restore') return (await import('./restore-isolated.mjs')).main(rest);
    if (command === 'backup') {
      const flags = parseFlags(rest, ['--config']); if (!flags['--config']) fail('INVALID_CLI_USAGE');
      const status = await runBackup(flags['--config'], process.env.M15_SOURCE_DATABASE_URL, { startedAt });
      console.log(JSON.stringify(status)); return status.errorCode ? 1 : 0;
    }
    if (command === 'gate') {
      const flags = parseFlags(rest, ['--manifest', '--source-environment', '--commit']);
      if (!flags['--manifest'] || !flags['--source-environment']) fail('INVALID_CLI_USAGE');
      console.log(JSON.stringify(await gate(flags['--manifest'], flags['--source-environment'], flags['--commit']))); return 0;
    }
    fail('INVALID_CLI_USAGE');
  } catch (e) { const code = errorCode(e); console.error(code); return code === 'INVALID_CLI_USAGE' ? 2 : 1; }
}
// Finish module evaluation before dynamically importing the recovery module,
// which reuses the archive verifier exported by this module.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code; });
}
