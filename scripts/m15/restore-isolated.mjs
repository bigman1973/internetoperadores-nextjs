#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Deadline, fail, errorCode, readPrivateJSON, atomicJSON, checkPath, validateRestoreLocation, strictDate, hashFile, isWithin, payloadFiles, verifyFiles } from './core.mjs';
import { gate, restoreArchive } from './backup.mjs';

export const RESTORE_HELP = `Recuperación histórica M15: SOLO RESTORE_ISOLATED_DATA_RECOVERY.
  node scripts/m15/backup.mjs restore --manifest /privado/run/private-manifest.json --config /privado/restore.json
  node scripts/m15/restore-isolated.mjs --manifest /privado/run/private-manifest.json --config /privado/restore.json
  node scripts/m15/restore-isolated.mjs config-example
Config JSON externo 0600: outputDir 0700, expectedUser, restoreSocketDir,
restoreDataDirectory, restoreClusterMarker y restorePort. Mismo protocolo de
cluster aislado Unix PG17 sin TCP, marcador vigente, identidad exacta; solo base
NUEVA, sin drop/clean/grants/users, --no-owner --no-acl para ensayo explícito.
NO necesita M15_SOURCE_DATABASE_URL ni conecta al origen. Solo copia previamente
completa y verificada; integridad histórica re-hashea archivos y manifiestos,
rechaza fechas futuras, pero permite antigüedad >1h SOLO para recuperación.
El gate de publicación sigue rechazando >=1h. Nunca autoriza publicar, sustituir
conexiones ni restaurar sobre producción; releaseReady:false y
 dataRestoredToProduction:false siempre. Plazo total 600s, watchdog 599s.
Nueva evidencia privada inmutable fuera del archivo original; no altera backup.
`;
export const RESTORE_CONFIG_EXAMPLE = { outputDir: '/tmp/m15-recovery/evidence', expectedUser: 'ubuntu', restoreSocketDir: '/tmp/m15-isolated/socket', restoreDataDirectory: '/tmp/m15-isolated/pgdata', restoreClusterMarker: '/tmp/m15-isolated/cluster.json', restorePort: 55417 };
export function validateRecoveryConfig(config) {
  const allowed = ['outputDir', 'expectedUser', 'restoreSocketDir', 'restoreDataDirectory', 'restoreClusterMarker', 'restorePort'];
  if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).sort().join('|') !== allowed.sort().join('|') || typeof config.expectedUser !== 'string' || !config.expectedUser) fail('INVALID_RECOVERY_CONFIG');
  const translated = { ...config, restoreExpectedUser: config.expectedUser, restoreDrill: true };
  validateRestoreLocation(translated);
  return translated;
}
export async function verifySavedBackup(manifestFile, { now = Date.now(), deadline } = {}) {
  const manifest = await readPrivateJSON(manifestFile);
  const start = strictDate(manifest.publicStatus?.createdAt), end = strictDate(manifest.publicStatus?.completedAt);
  if (start > now || end > now) fail('FUTURE_OR_INVALID_STATUS');
  // Historical integrity is NOT a release gate: validate at the recorded completion
  // instant, then return only integrityVerified. No caller receives releaseReady:true.
  await gate(manifestFile, manifest.publicStatus.sourceEnvironment, undefined, { now: end, ...(deadline ? { deadline } : {}) });
  const manifestHash = await hashFile(manifestFile, deadline);
  const statusHash = await hashFile(path.join(path.dirname(manifestFile), 'public-status.json'), deadline);
  return { integrityVerified: true, manifest, manifestHash, statusHash };
}
export async function recoverSavedBackup(manifestFile, configFile) {
  const startedAt = Date.now(), deadline = new Deadline(599_000, startedAt);
  process.umask(0o077);
  let config;
  try {
    config = validateRecoveryConfig(await readPrivateJSON(configFile));
    await checkPath(config.outputDir, { type: 'directory' });
    if (isWithin(path.dirname(manifestFile), config.outputDir)) fail('UNSAFE_RECOVERY_OUTPUT');
  } catch (e) { deadline.dispose(); throw e; }
  const lock = path.join(config.outputDir, '.restore.lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); } catch (e) { deadline.dispose(); fail(e.code === 'EEXIST' ? 'RESTORE_LOCK_BUSY' : 'LOCK_FAILED'); }
  let runDir, restored, saved, files = [], failure = null, checksumVerified = false;
  const id = `m15_recovery_${new Date(startedAt).toISOString().replace(/[^0-9]/g, '')}_${randomBytes(6).toString('hex')}`;
  try {
    const candidate = path.join(config.outputDir, id); await fs.mkdir(candidate, { mode: 0o700 }); runDir = candidate;
    saved = await verifySavedBackup(manifestFile, { deadline });
    const passfile = path.join(runDir, 'empty-pass'); await fs.writeFile(passfile, '', { flag: 'wx', mode: 0o600 });
    restored = await restoreArchive({ ...config, sourceEnvironment: saved.manifest.publicStatus.sourceEnvironment }, path.join(path.dirname(manifestFile), 'archive'), passfile, saved.manifest.sourceEvidence, deadline, runDir);
    await verifySavedBackup(manifestFile, { deadline });
    if (JSON.stringify(saved.manifestHash) !== JSON.stringify(await hashFile(manifestFile, deadline)) || JSON.stringify(saved.statusHash) !== JSON.stringify(await hashFile(path.join(path.dirname(manifestFile), 'public-status.json'), deadline))) fail('ORIGINAL_MANIFEST_CHANGED');
    files = await payloadFiles(runDir, deadline); await verifyFiles(runDir, files, deadline);
    checksumVerified = true; deadline.remaining();
  } catch (e) { failure = deadline.expired ? 'TOTAL_TIMEOUT' : errorCode(e); }
  try {
    if (!runDir) fail(failure || 'RECOVERY_FAILED');
    const completedAt = new Date().toISOString(), durationSeconds = (Date.parse(completedAt) - startedAt) / 1000;
    if (durationSeconds >= 600) failure = 'TOTAL_TIMEOUT';
    const status = { schema: 'io.m15.isolated-recovery-status.v1', scope: 'RESTORE_ISOLATED_DATA_RECOVERY', id, createdAt: new Date(startedAt).toISOString(), completedAt, durationSeconds, checksumVerified, restoreVerified: Boolean(restored) && checksumVerified && !failure, releaseReady: false, dataRestoredToProduction: false, errorCode: failure };
    await atomicJSON(path.join(runDir, 'recovery-manifest.json'), { schema: 'io.m15.isolated-recovery.v1', publicStatus: status, originalManifest: manifestFile, originalManifestHash: saved?.manifestHash || null, originalStatusHash: saved?.statusHash || null, originalBackupId: saved?.manifest.id || null, restore: restored || null, files });
    await atomicJSON(path.join(runDir, 'recovery-status.json'), status);
    return status;
  } finally { deadline.dispose(); await fs.rmdir(lock).catch(() => {}); }
}
export async function main(args = process.argv.slice(2)) {
  try {
    if (args.length === 1 && ['--help', 'help'].includes(args[0])) { console.log(RESTORE_HELP); return 0; }
    if (args.length === 1 && args[0] === 'config-example') { console.log(JSON.stringify(RESTORE_CONFIG_EXAMPLE, null, 2)); return 0; }
    const flags = {};
    for (let i = 0; i < args.length; i += 2) { if (!['--manifest', '--config'].includes(args[i]) || flags[args[i]] || !args[i + 1] || args[i + 1].startsWith('--')) fail('INVALID_CLI_USAGE'); flags[args[i]] = args[i + 1]; }
    if (!flags['--manifest'] || !flags['--config']) fail('INVALID_CLI_USAGE');
    const status = await recoverSavedBackup(flags['--manifest'], flags['--config']); console.log(JSON.stringify(status)); return status.errorCode ? 1 : 0;
  } catch (e) { const code = errorCode(e); console.error(code); return code === 'INVALID_CLI_USAGE' ? 2 : 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = await main();
