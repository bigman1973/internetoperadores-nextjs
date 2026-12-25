import { constants } from 'node:fs';
import { open, realpath, mkdir, stat, lstat, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

/**
 * STAGING ONLY. An alias snapshot is not a database restore.
 * Config (JSON, 0600, outside this repository; no credentials):
 * { schemaVersion: 1, environment: 'local'|'staging',
 *   domain: 'staging.internetoperadores.com', expectedProjectId: 'prj_...',
 *   expectedTeamId: 'team_...', currentDeploymentId: 'dpl_...',
 *   previousDeploymentId: 'dpl_...', backupStatusFile: '/private/public-status.json',
 *   backupManifestFile: '/private/private-manifest.json',
 *   privateOutputDir: '/private/results' }
 * Backup status (JSON, 0600, outside repository):
 * The exact public schema io.m15.backup-status.v1 from backup.mjs; environment
 * must match config and checksumVerified, restoreVerified, withinTenMinutes,
 * releaseReady must all be true, errorCode null, durationSeconds < 600.
 * All dates must be consistent, less than one hour old and never in the future.
 * Status and manifest must be in the same private run directory, named by id.
 * CLI --apply also calls backup.mjs gate to verify real archive SHA checksums
 * and matching isolated-restore evidence, not just a status flag. Apply requires
 * environment staging and a staging backup; local is permitted only offline plan.
 * No env files are loaded; only the CLI's HTTP adapter obtains the externally
 * supplied M15_VERCEL_ACCESS, lazily. Imports and pure validation do not read it.
 */
export const STAGING_DOMAIN = 'staging.internetoperadores.com';
export const APPLY_COMMAND = 'node scripts/m15/rollback.mjs --config /ruta/privada/m15-vuelta-atras.json --apply';
export const CONFIG_EXAMPLE = Object.freeze({ schemaVersion: 1, environment: 'staging', domain: STAGING_DOMAIN,
  expectedProjectId: 'prj_REEMPLAZAR', expectedTeamId: 'team_REEMPLAZAR',
  currentDeploymentId: 'dpl_ACTUAL', previousDeploymentId: 'dpl_ANTERIOR',
  backupStatusFile: '/ruta/privada/m15-backup-id/public-status.json',
  backupManifestFile: '/ruta/privada/m15-backup-id/private-manifest.json',
  privateOutputDir: '/ruta/privada/m15-rollback-output' });
const API_ORIGIN = 'https://api.vercel.com';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CALL_TIMEOUT_MS = 30_000;
const MAX_JSON_BYTES = 65_536;
const CONFIG_KEYS = new Set(['schemaVersion', 'environment', 'domain', 'expectedProjectId',
  'expectedTeamId', 'currentDeploymentId', 'previousDeploymentId', 'backupStatusFile',
  'backupManifestFile', 'privateOutputDir']);
const BACKUP_KEYS = ['schema', 'id', 'sourceEnvironment', 'createdAt', 'completedAt', 'sizeBytes',
  'durationSeconds', 'checksumVerified', 'restoreVerified', 'restoredAt', 'withinTenMinutes',
  'releaseReady', 'filesCount', 'tableCount', 'sequenceCount', 'largeObjectCount', 'errorCode'];
const SAFE_CODES = new Set(['CONFIG_SCHEMA', 'CONFIG_ENVIRONMENT', 'CONFIG_DOMAIN', 'CONFIG_PROJECT',
  'CONFIG_TEAM', 'CONFIG_DEPLOYMENT', 'CONFIG_SAME_DEPLOYMENT', 'PRIVATE_PATH', 'PRIVATE_MODE',
  'PRIVATE_FILE', 'PRIVATE_JSON', 'PRIVATE_OUTPUT', 'LOCK_BUSY', 'LOCK_FAILED', 'BACKUP_SCHEMA',
  'BACKUP_ENVIRONMENT', 'BACKUP_UNVERIFIED', 'BACKUP_DURATION', 'BACKUP_TIMESTAMP', 'BACKUP_FUTURE',
  'BACKUP_STALE', 'BACKUP_ID', 'BACKUP_ARCHIVE', 'BACKUP_ARCHIVE_REQUIRED',
  'APPLY_STAGING_ONLY',
  'DEPLOYMENT_ID', 'DEPLOYMENT_PROJECT', 'DEPLOYMENT_TEAM', 'DEPLOYMENT_TARGET',
  'DEPLOYMENT_NOT_READY', 'DEPLOYMENT_BRANCH', 'DEPLOYMENT_TIME', 'PREVIOUS_NOT_OLDER',
  'ALIAS_DOMAIN', 'ALIAS_PROJECT', 'ALIAS_TEAM', 'ALIAS_DEPLOYMENT', 'ALIAS_REDIRECT',
  'ALIAS_RACE', 'ALIAS_READBACK', 'ACCESS_MISSING', 'API_TIMEOUT', 'API_NETWORK', 'API_HTTP',
  'API_JSON', 'API_ASSIGNMENT', 'CLI_ARGUMENTS', 'OUTPUT_FAILED', 'INTERNAL_ERROR']);

export class RollbackError extends Error {
  constructor(code, mutationAttempted = false) {
    const safeCode = SAFE_CODES.has(code) ? code : 'INTERNAL_ERROR';
    super(safeCode);
    this.name = 'RollbackError';
    this.code = safeCode;
    this.mutationAttempted = mutationAttempted;
  }
}
const fail = (code) => { throw new RollbackError(code); };
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const safeId = (value, prefix) => typeof value === 'string' &&
  new RegExp(`^${prefix}_[A-Za-z0-9]{1,100}$`).test(value);
const outside = (path, repoRoot) => {
  const part = relative(repoRoot, path);
  return part !== '' && (part === '..' || part.startsWith(`..${sep}`) || isAbsolute(part));
};

export function validatePrivatePath(value, repoRoot = REPO_ROOT) {
  if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0') ||
      !outside(resolve(value), resolve(repoRoot))) fail('PRIVATE_PATH');
  return resolve(value);
}

export function validateConfig(config, { repoRoot = REPO_ROOT } = {}) {
  if (!object(config) || config.schemaVersion !== 1 ||
      Object.keys(config).some((key) => !CONFIG_KEYS.has(key))) fail('CONFIG_SCHEMA');
  if (!['local', 'staging'].includes(config.environment)) fail('CONFIG_ENVIRONMENT');
  if (config.domain !== STAGING_DOMAIN) fail('CONFIG_DOMAIN');
  if (!safeId(config.expectedProjectId, 'prj')) fail('CONFIG_PROJECT');
  if (!safeId(config.expectedTeamId, 'team')) fail('CONFIG_TEAM');
  if (!safeId(config.currentDeploymentId, 'dpl') ||
      !safeId(config.previousDeploymentId, 'dpl')) fail('CONFIG_DEPLOYMENT');
  if (config.previousDeploymentId === config.currentDeploymentId) fail('CONFIG_SAME_DEPLOYMENT');
  const backupStatusFile = validatePrivatePath(config.backupStatusFile, repoRoot);
  const backupManifestFile = validatePrivatePath(config.backupManifestFile, repoRoot);
  const privateOutputDir = validatePrivatePath(config.privateOutputDir, repoRoot);
  if (backupStatusFile === privateOutputDir || backupManifestFile === backupStatusFile ||
      dirname(backupStatusFile) !== dirname(backupManifestFile)) fail('PRIVATE_PATH');
  return Object.freeze({ ...config, backupStatusFile, backupManifestFile, privateOutputDir });
}

export function validateBackupStatus(status, environment, now = Date.now()) {
  if (!object(status) || Object.keys(status).sort().join('|') !== [...BACKUP_KEYS].sort().join('|') ||
      status.schema !== 'io.m15.backup-status.v1' || typeof status.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(status.id)) fail('BACKUP_SCHEMA');
  if (!['local', 'staging'].includes(environment) || status.sourceEnvironment !== environment) fail('BACKUP_ENVIRONMENT');
  for (const key of ['sizeBytes', 'filesCount', 'tableCount', 'sequenceCount', 'largeObjectCount']) {
    if (!Number.isSafeInteger(status[key]) || status[key] < 0) fail('BACKUP_SCHEMA');
  }
  if (status.sizeBytes === 0) fail('BACKUP_SCHEMA');
  if (status.checksumVerified !== true || status.restoreVerified !== true ||
      status.withinTenMinutes !== true || status.releaseReady !== true || status.errorCode !== null) fail('BACKUP_UNVERIFIED');
  if (typeof status.durationSeconds !== 'number' || !Number.isFinite(status.durationSeconds) ||
      status.durationSeconds < 0 || status.durationSeconds >= 600) fail('BACKUP_DURATION');
  const dates = ['createdAt', 'completedAt', 'restoredAt'].map((key) => {
    const value = status[key];
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) fail('BACKUP_TIMESTAMP');
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !==
        value.replace(/Z$/, value.includes('.') ? 'Z' : '.000Z')) fail('BACKUP_TIMESTAMP');
    return parsed;
  });
  if (!Number.isFinite(now)) fail('BACKUP_TIMESTAMP');
  const [created, completed, restored] = dates;
  if (dates.some((date) => date > now)) fail('BACKUP_FUTURE');
  if (completed < created || restored < created || restored > completed) fail('BACKUP_TIMESTAMP');
  if (Math.abs((completed - created) / 1000 - status.durationSeconds) > 0.01) fail('BACKUP_DURATION');
  if (now - created >= 3_600_000) fail('BACKUP_STALE');
  return Object.freeze({ verified: true, ageSeconds: Math.floor((now - created) / 1000) });
}

function matchingIds(payload, keys, expected, code, required = true) {
  const ids = keys.map((get) => get(payload)).filter((id) => id !== undefined && id !== null);
  if ((required && ids.length === 0) || ids.some((id) => id !== expected)) fail(code);
}

export function validateDeployment(payload, config, expectedId) {
  if (!object(payload) || !safeId(expectedId, 'dpl') || payload.id !== expectedId) fail('DEPLOYMENT_ID');
  matchingIds(payload, [(d) => d.projectId, (d) => d.project?.id], config.expectedProjectId, 'DEPLOYMENT_PROJECT');
  matchingIds(payload, [(d) => d.teamId, (d) => d.team?.id], config.expectedTeamId, 'DEPLOYMENT_TEAM');
  // Require explicit metadata; an omitted/unknown target is not evidence of preview.
  if (!own(payload, 'target') || ![null, 'staging', 'preview'].includes(payload.target) ||
      ['PROMOTED', 'ROLLING'].includes(payload.readySubstate)) fail('DEPLOYMENT_TARGET');
  if (payload.readyState !== 'READY') fail('DEPLOYMENT_NOT_READY');
  const refs = [payload.gitSource?.ref, payload.meta?.githubCommitRef]
    .filter((ref) => ref !== undefined && ref !== null);
  if (!refs.length || refs.some((ref) => ref !== 'staging')) fail('DEPLOYMENT_BRANCH');
  if (!Number.isSafeInteger(payload.createdAt) || payload.createdAt <= 0) fail('DEPLOYMENT_TIME');
  return Object.freeze({ id: expectedId, createdAt: payload.createdAt });
}

export function validateAlias(payload, config, allowedDeploymentIds = [config.currentDeploymentId]) {
  if (!object(payload) || payload.alias !== STAGING_DOMAIN) fail('ALIAS_DOMAIN');
  matchingIds(payload, [(a) => a.projectId], config.expectedProjectId, 'ALIAS_PROJECT');
  // The alias API normally omits team metadata; every request is team-scoped.
  matchingIds(payload, [(a) => a.teamId, (a) => a.team?.id], config.expectedTeamId, 'ALIAS_TEAM', false);
  if (payload.redirect != null || payload.deletedAt != null) fail('ALIAS_REDIRECT');
  if (!safeId(payload.deploymentId, 'dpl') || !allowedDeploymentIds.includes(payload.deploymentId) ||
      (payload.deployment?.id !== undefined && payload.deployment.id !== payload.deploymentId)) fail('ALIAS_DEPLOYMENT');
  return payload.deploymentId;
}

/** Pure plan: no files, environment access, HTTP, shell, or mutation. */
export function createRollbackPlan(config) {
  validateConfig(config);
  return Object.freeze({ schemaVersion: 1, operation: 'staging-alias-rollback', mode: 'plan',
    status: 'planned', domain: STAGING_DOMAIN, branch: 'staging', mutationAttempted: false,
    mutationPerformed: false, deploymentsVerified: false, backupVerified: false,
    archiveVerified: false, aliasVerified: false, dataRestored: false,
    requiresLiveValidation: true, command: APPLY_COMMAND });
}

async function checkPrivateAncestors(path, allowMissing = false) {
  const parts = path.split(sep).filter(Boolean);
  let cursor = sep;
  for (let i = 0; i < parts.length; i++) {
    cursor = join(cursor, parts[i]);
    let info;
    try { info = await lstat(cursor); }
    catch (error) {
      if (allowMissing && error?.code === 'ENOENT') return;
      fail('PRIVATE_FILE');
    }
    if (info.isSymbolicLink()) fail('PRIVATE_FILE');
    if (i < parts.length - 1) {
      if (!info.isDirectory()) fail('PRIVATE_PATH');
      if ((info.mode & 0o022) && !(cursor === tmpdir() && (info.mode & 0o1000))) fail('PRIVATE_MODE');
    }
  }
}

async function readPrivateJson(path, repoRoot = REPO_ROOT) {
  validatePrivatePath(path, repoRoot);
  let file;
  try {
    await checkPrivateAncestors(path);
    const actual = await realpath(path);
    validatePrivatePath(actual, repoRoot);
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_JSON_BYTES || info.nlink !== 1) fail('PRIVATE_FILE');
    if ((info.mode & 0o7777) !== 0o600 || info.uid !== process.getuid()) fail('PRIVATE_MODE');
    const text = await file.readFile('utf8');
    if (Buffer.byteLength(text) > MAX_JSON_BYTES) fail('PRIVATE_FILE');
    try { return JSON.parse(text); } catch { fail('PRIVATE_JSON'); }
  } catch (error) {
    if (error instanceof RollbackError) throw error;
    fail('PRIVATE_FILE');
  } finally { await file?.close(); }
}

async function privateDirectory(path) {
  validatePrivatePath(path);
  try {
    await checkPrivateAncestors(path, true);
    await mkdir(path, { mode: 0o700, recursive: true });
    await checkPrivateAncestors(path);
    const actual = await realpath(path);
    validatePrivatePath(actual);
    const info = await stat(actual);
    if (!info.isDirectory() || (info.mode & 0o7777) !== 0o700 || info.uid !== process.getuid()) fail('PRIVATE_MODE');
    return actual;
  } catch (error) {
    if (error instanceof RollbackError) throw error;
    fail('PRIVATE_OUTPUT');
  }
}

async function withLocalLock(config, work) {
  // A canonical per-user lock cannot be bypassed with a different output directory.
  const directory = await privateDirectory(join(tmpdir(), `m15-rollback-${process.getuid()}`));
  const key = createHash('sha256').update(STAGING_DOMAIN).digest('hex').slice(0, 24);
  const path = join(directory, `${key}.lock`);
  let lock;
  try { lock = await open(path, 'wx', 0o600); }
  catch (error) { fail(error?.code === 'EEXIST' ? 'LOCK_BUSY' : 'LOCK_FAILED'); }
  let result;
  let failure;
  try {
    await lock.writeFile(`${JSON.stringify({ schemaVersion: 1, pid: process.pid })}\n`);
    result = await work();
    return result;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      try { await lock.close(); }
      finally { await unlink(path); }
    } catch {
      if (!failure) throw new RollbackError('LOCK_FAILED', result?.mutationAttempted === true);
    }
    // Do not auto-steal stale locks: another operator may still be running.
  }
}

async function writePrivateResult(directory, result) {
  const actual = await privateDirectory(directory);
  const temporary = join(actual, `.rollback-${randomUUID()}.json`);
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(`${JSON.stringify(result)}\n`); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, join(actual, 'rollback-result.json'));
  } catch { fail('OUTPUT_FAILED'); }
  finally { await unlink(temporary).catch(() => {}); }
}

function apiAdapter(config, { fetchImpl, getAccessToken }) {
  const access = getAccessToken();
  if (typeof access !== 'string' || !access.trim() || /[\r\n]/.test(access)) fail('ACCESS_MISSING');
  return async (path, { method = 'GET', body, alias = false } = {}) => {
    const url = new URL(path, API_ORIGIN);
    url.searchParams.set('teamId', config.expectedTeamId);
    if (alias) url.searchParams.set('projectId', config.expectedProjectId);
    if (path.startsWith('/v13/')) url.searchParams.set('withGitRepoInfo', 'true');
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new RollbackError('API_TIMEOUT')); }, CALL_TIMEOUT_MS);
    });
    try {
      return await Promise.race([timeout, (async () => {
        let response;
        try {
          response = await fetchImpl(url.toString(), { method, redirect: 'manual',
            signal: controller.signal, headers: { Authorization: `Bearer ${access}`,
              Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {}) });
        } catch { fail(controller.signal.aborted ? 'API_TIMEOUT' : 'API_NETWORK'); }
        if (!response.ok) fail('API_HTTP');
        try {
          const data = await response.json();
          if (!object(data)) fail('API_JSON');
          return data;
        } catch { fail('API_JSON'); }
      })()]);
    } finally { clearTimeout(timer); }
  };
}

/** Dependency injection is for offline tests, never exposed as CLI options. */
export async function runRollback(input, { apply = false, fetchImpl = globalThis.fetch,
  getAccessToken = () => process.env.M15_VERCEL_ACCESS, now = () => Date.now(),
  readBackupStatus = readPrivateJson, withLock = withLocalLock, verifyArchive } = {}) {
  const config = validateConfig(input);
  if (typeof apply !== 'boolean') fail('CLI_ARGUMENTS');
  if (!apply) return createRollbackPlan(config);
  if (config.environment !== 'staging') fail('APPLY_STAGING_ONLY');
  if (typeof verifyArchive !== 'function') fail('BACKUP_ARCHIVE_REQUIRED');
  return withLock(config, async () => {
    let mutationAttempted = false;
    try {
      const verifiedArchive = async () => {
        const status = await readBackupStatus(config.backupStatusFile);
        validateBackupStatus(status, config.environment, now());
        if (basename(dirname(config.backupManifestFile)) !== status.id) fail('BACKUP_ID');
        let receipt;
        try { receipt = await verifyArchive(config.backupManifestFile, config.environment); }
        catch { fail('BACKUP_ARCHIVE'); }
        if (!object(receipt) || receipt.releaseReady !== true) fail('BACKUP_ARCHIVE');
        if (receipt.id !== status.id) fail('BACKUP_ID');
        validateBackupStatus(status, config.environment, now());
        return status;
      };
      // Validate the local backup before even obtaining the HTTP credential.
      await verifiedArchive();
      const api = apiAdapter(config, { fetchImpl, getAccessToken });
      const readDeployment = async (id) => validateDeployment(
        await api(`/v13/deployments/${id}`), config, id);
      const current = await readDeployment(config.currentDeploymentId);
      const previous = await readDeployment(config.previousDeploymentId);
      if (previous.createdAt >= current.createdAt) fail('PREVIOUS_NOT_OLDER');
      const readAlias = () => api(`/v4/aliases/${STAGING_DOMAIN}`, { alias: true });
      const allowed = [config.currentDeploymentId, config.previousDeploymentId];
      const initial = validateAlias(await readAlias(), config, allowed);
      const base = { ...createRollbackPlan(config), mode: 'apply',
        deploymentsVerified: true, backupVerified: true, archiveVerified: true, aliasVerified: true,
        requiresLiveValidation: false };

      // Re-read backup from disk and deployments, then alias immediately before POST.
      // There is no ignore-backup/force/promote/production/shell option.
      validateBackupStatus(await readBackupStatus(config.backupStatusFile), config.environment, now());
      const freshCurrent = await readDeployment(config.currentDeploymentId);
      const freshPrevious = await readDeployment(config.previousDeploymentId);
      if (freshPrevious.createdAt >= freshCurrent.createdAt) fail('PREVIOUS_NOT_OLDER');
      const freshBackup = await verifiedArchive();
      const before = validateAlias(await readAlias(), config, allowed);
      if (initial !== before) fail('ALIAS_RACE');
      validateBackupStatus(freshBackup, config.environment, now());
      if (before === config.previousDeploymentId) {
        validateAlias(await readAlias(), config, [config.previousDeploymentId]);
        return { ...base, status: 'already-applied' };
      }
      // Check freshness again after network checks; elapsed time cannot bypass it.
      mutationAttempted = true;
      const assigned = await api(`/v2/deployments/${config.previousDeploymentId}/aliases`,
        { method: 'POST', body: { alias: STAGING_DOMAIN } });
      if (assigned.alias !== STAGING_DOMAIN ||
          (assigned.oldDeploymentId != null && assigned.oldDeploymentId !== config.currentDeploymentId)) fail('API_ASSIGNMENT');
      try { validateAlias(await readAlias(), config, [config.previousDeploymentId]); }
      catch (error) {
        if (error instanceof RollbackError && error.code.startsWith('ALIAS_')) fail('ALIAS_READBACK');
        throw error;
      }
      return { ...base, status: 'applied', mutationAttempted: true, mutationPerformed: true };
    } catch (error) {
      if (error instanceof RollbackError) {
        error.mutationAttempted ||= mutationAttempted;
        throw error;
      }
      throw new RollbackError('INTERNAL_ERROR', mutationAttempted);
    }
  });
}

export const executeRollback = runRollback;

export function parseArguments(args) {
  if (args.length === 1 && args[0] === '--help') return { help: true };
  if (args.length === 1 && args[0] === '--config-example') return { configExample: true };
  let configPath;
  let apply = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' && configPath === undefined && args[i + 1] && !args[i + 1].startsWith('--')) {
      configPath = args[++i];
    } else if (args[i] === '--apply' && !apply) apply = true;
    else fail('CLI_ARGUMENTS');
  }
  if (!configPath) fail('CLI_ARGUMENTS');
  validatePrivatePath(configPath);
  return { configPath, apply };
}

/** One safe JSON object on stdout. No raw exceptions, config, API payload or token. */
export async function runCli(args, { stdout = (text) => process.stdout.write(text),
  loadConfig = readPrivateJson, persistResult = writePrivateResult,
  verifyArchive = async (path, environment) => {
    const { gate } = await import('./backup.mjs');
    return gate(path, environment);
  }, ...dependencies } = {}) {
  let config;
  let mode = 'plan';
  let result;
  try {
    const parsed = parseArguments(args);
    if (parsed.help) {
      stdout(`${JSON.stringify({ schemaVersion: 1, operation: 'staging-alias-rollback',
        status: 'help', command: APPLY_COMMAND, defaultMode: 'plan', defaultPlanOffline: true,
        configExampleCommand: 'node scripts/m15/rollback.mjs --config-example',
        configMode: '0600', outputDirectoryMode: '0700', backupGateRequired: true, dataRestored: false })}\n`);
      return 0;
    }
    if (parsed.configExample) {
      stdout(`${JSON.stringify(CONFIG_EXAMPLE)}\n`);
      return 0;
    }
    mode = parsed.apply ? 'apply' : 'plan';
    config = validateConfig(await loadConfig(parsed.configPath));
    // Check private output before any external operation.
    await privateDirectory(config.privateOutputDir);
    result = await runRollback(config, { ...dependencies, verifyArchive, apply: parsed.apply });
    await persistResult(config.privateOutputDir, result);
  } catch (error) {
    result = { schemaVersion: 1, operation: 'staging-alias-rollback', mode, status: 'failed',
      domain: STAGING_DOMAIN, code: error instanceof RollbackError ? error.code : 'INTERNAL_ERROR',
      mutationAttempted: result?.mutationAttempted === true || error?.mutationAttempted === true,
      mutationPerformed: result?.mutationPerformed === true, aliasVerified: false, dataRestored: false };
    if (config) await persistResult(config.privateOutputDir, result).catch(() => {});
  }
  stdout(`${JSON.stringify(result)}\n`);
  return result.status === 'failed' ? 1 : 0;
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) process.exitCode = await runCli(process.argv.slice(2));
