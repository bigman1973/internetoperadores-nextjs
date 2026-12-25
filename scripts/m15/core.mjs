import { promises as fs, constants } from 'node:fs';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BIN = '/usr/lib/postgresql/17/bin';
export const PUBLIC_KEYS = ['schema', 'id', 'sourceEnvironment', 'createdAt', 'completedAt', 'sizeBytes', 'durationSeconds', 'checksumVerified', 'restoreVerified', 'restoredAt', 'withinTenMinutes', 'releaseReady', 'filesCount', 'tableCount', 'sequenceCount', 'largeObjectCount', 'errorCode'];
export const ENVIRONMENTS = ['local', 'staging', 'production'];
export class M15Error extends Error {
  constructor(code) { super(code); this.name = 'M15Error'; this.code = code; }
}
export function fail(code) { throw new M15Error(code); }
export function errorCode(error) { return error instanceof M15Error ? error.code : 'OPERATION_FAILED'; }
export function quoteIdent(value) { return '"' + String(value).replaceAll('"', '""') + '"'; }
export function isWithin(root, target) { return target === root || target.startsWith(root + path.sep); }
export function externalPath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0') || path.normalize(value) !== value) fail('UNSAFE_PATH');
  if (isWithin(REPO, value)) fail('PATH_INSIDE_REPOSITORY');
  return value;
}
export async function checkPath(value, { type = 'file', mode = type === 'file' ? 0o600 : 0o700, allowMissing = false } = {}) {
  externalPath(value);
  const parts = value.split(path.sep).filter(Boolean);
  let cursor = '/';
  for (let i = 0; i < parts.length; i++) {
    cursor = path.join(cursor, parts[i]);
    let st;
    try { st = await fs.lstat(cursor); } catch (e) {
      if (e.code === 'ENOENT' && allowMissing && i === parts.length - 1) return null;
      fail(e.code === 'ENOENT' ? 'PATH_MISSING' : 'PATH_UNREADABLE');
    }
    if (st.isSymbolicLink()) fail('SYMLINK_REJECTED');
    if (i < parts.length - 1) {
      if (!st.isDirectory()) fail('UNSAFE_PATH');
      // Shared /tmp is allowed only with its sticky bit; untrusted ancestors are not.
      if ((st.mode & 0o022) && !(cursor === '/tmp' && (st.mode & 0o1000))) fail('UNSAFE_PARENT_PERMISSIONS');
    } else {
      if (type === 'file' ? !st.isFile() : !st.isDirectory()) fail('WRONG_PATH_TYPE');
      if (st.uid !== process.getuid() || (st.mode & 0o777) !== mode || (type === 'file' && st.nlink !== 1)) fail('PRIVATE_PERMISSIONS_REQUIRED');
      return st;
    }
  }
  fail('UNSAFE_PATH');
}
export async function readPrivateJSON(file) {
  await checkPath(file);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600 || st.nlink !== 1) fail('PRIVATE_PERMISSIONS_REQUIRED');
    if (st.size > 32 * 1024 * 1024) fail('JSON_TOO_LARGE');
    try { return JSON.parse(await handle.readFile('utf8')); } catch { fail('MALFORMED_JSON'); }
  } finally { await handle.close(); }
}
export async function atomicJSON(file, value) {
  await checkPath(path.dirname(file), { type: 'directory' });
  await checkPath(file, { allowMissing: true });
  const temp = path.join(path.dirname(file), `.tmp-${randomBytes(8).toString('hex')}`);
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
    await checkPath(file, { allowMissing: true });
    await fs.rename(temp, file);
    const dir = await fs.open(path.dirname(file), constants.O_RDONLY); try { await dir.sync(); } finally { await dir.close(); }
  } finally { await fs.unlink(temp).catch(() => {}); }
}
export function strictDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail('MALFORMED_TIMESTAMP');
  const n = Date.parse(value);
  if (!Number.isFinite(n) || new Date(n).toISOString() !== value) fail('MALFORMED_TIMESTAMP');
  return n;
}
export function validatePublicStatus(status, { now = Date.now(), requireReady = false, environment } = {}) {
  if (!status || typeof status !== 'object' || Array.isArray(status) || Object.keys(status).sort().join('|') !== [...PUBLIC_KEYS].sort().join('|')) fail('MALFORMED_STATUS');
  if (status.schema !== 'io.m15.backup-status.v1' || !/^[a-zA-Z0-9_-]{1,100}$/.test(status.id) || !ENVIRONMENTS.includes(status.sourceEnvironment)) fail('MALFORMED_STATUS');
  const start = strictDate(status.createdAt), end = strictDate(status.completedAt);
  if (start > now || end > now || end < start) fail('FUTURE_OR_INVALID_STATUS');
  if (now - start >= 3_600_000) fail('STALE_MANIFEST');
  for (const key of ['sizeBytes', 'filesCount', 'tableCount', 'sequenceCount', 'largeObjectCount']) if (!Number.isSafeInteger(status[key]) || status[key] < 0) fail('MALFORMED_STATUS');
  if (!Number.isFinite(status.durationSeconds) || status.durationSeconds < 0 || Math.abs((end - start) / 1000 - status.durationSeconds) > 0.01) fail('MALFORMED_STATUS');
  for (const key of ['checksumVerified', 'restoreVerified', 'withinTenMinutes', 'releaseReady']) if (typeof status[key] !== 'boolean') fail('MALFORMED_STATUS');
  if (status.errorCode !== null && (typeof status.errorCode !== 'string' || !/^[A-Z0-9_]{1,80}$/.test(status.errorCode))) fail('MALFORMED_STATUS');
  if (status.restoredAt !== null) {
    const restored = strictDate(status.restoredAt);
    if (restored < start || restored > end) fail('MALFORMED_STATUS');
  }
  if (status.restoreVerified !== (status.restoredAt !== null) || status.withinTenMinutes !== (status.durationSeconds < 600)) fail('MALFORMED_STATUS');
  const ready = status.checksumVerified && status.restoreVerified && status.withinTenMinutes && status.errorCode === null;
  if (status.releaseReady !== ready) fail('MALFORMED_STATUS');
  if (environment && status.sourceEnvironment !== environment) fail('ENVIRONMENT_MISMATCH');
  if (requireReady && !ready) fail('BACKUP_NOT_RELEASE_READY');
  return status;
}
export function publicStatus(fields) {
  const out = {};
  for (const key of PUBLIC_KEYS) out[key] = fields[key];
  return out;
}
export function validateProductionOrder(order, now = Date.now()) {
  if (!order || Object.keys(order).sort().join('|') !== 'expiresAt|issuedAt|messageReference' || typeof order.messageReference !== 'string' || !order.messageReference.trim() || order.messageReference.length > 256) fail('PRODUCTION_ORDER_REQUIRED');
  const issued = strictDate(order.issuedAt), expires = strictDate(order.expiresAt);
  if (issued > now || expires <= now || expires <= issued || expires - issued >= 3_600_000 || expires - now >= 3_600_000) fail('PRODUCTION_ORDER_EXPIRED');
}
export function validateRestoreLocation(config) {
  const socket = externalPath(config.restoreSocketDir);
  if (!(isWithin('/tmp', socket) && socket !== '/tmp') && socket !== '/home/ubuntu/m15-isolated/socket') fail('REMOTE_RESTORE_REJECTED');
  const data = externalPath(config.restoreDataDirectory);
  if (!(isWithin('/tmp', data) && data !== '/tmp') && !isWithin('/home/ubuntu/m15-isolated', data)) fail('ISOLATED_CLUSTER_REQUIRED');
  if (socket === data || isWithin(data, socket)) fail('ISOLATED_CLUSTER_REQUIRED');
  externalPath(config.restoreClusterMarker);
  if (!Number.isInteger(config.restorePort) || config.restorePort < 1024 || config.restorePort > 65535 || typeof config.restoreExpectedUser !== 'string' || !config.restoreExpectedUser) fail('INVALID_RESTORE_CONFIG');
}
export function validateRestoreProof(restore) {
  if (!restore || restore.drillExplicit !== true || !restore.config) fail('RESTORE_NOT_VERIFIED');
  validateRestoreLocation(restore.config);
  const identity = restore.identity, version = Number(identity?.version);
  if (!identity || !Number.isInteger(version) || version < 170000 || version >= 180000 ||
      identity.server_addr !== null || identity.listen_addresses !== '' ||
      identity.data_directory !== restore.config.restoreDataDirectory ||
      identity.username !== restore.config.restoreExpectedUser || identity.session_username !== restore.config.restoreExpectedUser ||
      !/^\d+$/.test(identity.system_identifier) || !/^m15_restore_\d{17}_[a-f0-9]{8}$/.test(restore.database) ||
      identity.database !== restore.database) fail('ISOLATED_CLUSTER_IDENTITY_MISMATCH');
  return restore;
}
export function validateConfig(config, now = Date.now()) {
  const keys = ['sourceEnvironment', 'expectedDatabase', 'expectedUser', 'outputDir', 'jobs', 'restoreDrill', 'restoreSocketDir', 'restoreDataDirectory', 'restoreClusterMarker', 'restorePort', 'restoreExpectedUser', 'productionOrder', 'commit'];
  if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).some(k => !keys.includes(k))) fail('UNKNOWN_CONFIG_FIELD');
  if (!ENVIRONMENTS.includes(config.sourceEnvironment) || typeof config.expectedDatabase !== 'string' || !config.expectedDatabase || typeof config.expectedUser !== 'string' || !config.expectedUser) fail('SOURCE_IDENTITY_REQUIRED');
  externalPath(config.outputDir);
  if (![undefined, 2, 4].includes(config.jobs) || ![undefined, true, false].includes(config.restoreDrill)) fail('INVALID_CONFIG');
  if (config.commit !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(config.commit)) fail('INVALID_COMMIT');
  if (config.sourceEnvironment === 'production') {
    validateProductionOrder(config.productionOrder, now);
  } else if (config.productionOrder !== undefined) fail('INVALID_CONFIG');
  if (config.restoreDrill || config.sourceEnvironment === 'local') validateRestoreLocation(config);
  return config;
}
export function sourceConnection(value) {
  if (typeof value !== 'string' || !value) fail('SOURCE_URL_REQUIRED');
  let url; try { url = new URL(value); } catch { fail('INVALID_SOURCE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hash) fail('INVALID_SOURCE_URL');
  const allowed = ['host', 'port', 'sslmode'];
  if ([...url.searchParams.keys()].some(k => !allowed.includes(k)) || allowed.some(k => url.searchParams.getAll(k).length > 1)) fail('LIBPQ_SERVICE_OR_OPTION_REJECTED');
  const host = url.searchParams.get('host') || url.hostname;
  const port = Number(url.searchParams.get('port') || url.port || 5432);
  let user, database, password;
  try { user = decodeURIComponent(url.username); password = decodeURIComponent(url.password); database = decodeURIComponent(url.pathname.slice(1)); } catch { fail('INVALID_SOURCE_URL'); }
  if (!host || !user || !database || database.includes('/') || !Number.isInteger(port) || port < 1 || port > 65535 || [host, user, database, password].some(s => s.includes('\0'))) fail('INVALID_SOURCE_URL');
  if (/[\s,=]/.test(host)) fail('INVALID_SOURCE_URL');
  const sslmode = url.searchParams.get('sslmode') || (host.startsWith('/') || ['localhost', '127.0.0.1', '[::1]'].includes(host) ? 'disable' : 'verify-full');
  if (!['disable', 'require', 'verify-full'].includes(sslmode)) fail('UNSUPPORTED_SSL_MODE');
  // Node and libpq use the same strict verification; 'require' is deliberately upgraded.
  return { host, port, user, database, password, ssl: sslmode === 'disable' ? false : { rejectUnauthorized: true }, sslmode: sslmode === 'require' ? 'verify-full' : sslmode };
}
export function childEnvironment(connection, passfile) {
  const env = { PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', PGHOST: connection.host, PGPORT: String(connection.port), PGUSER: connection.user, PGDATABASE: connection.database, PGPASSWORD: connection.password || '', PGSSLMODE: connection.sslmode || 'disable', PGPASSFILE: passfile, PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'm15-backup' };
  if (env.PGSSLMODE !== 'disable') Object.assign(env, { PGSSLROOTCERT: 'system', PGSSLCERT: `${passfile}.no-cert`, PGSSLKEY: `${passfile}.no-key`, PGSSLCRL: `${passfile}.no-crl`, PGSSLCRLDIR: `${passfile}.no-crls` });
  return env;
}
export class Deadline {
  constructor(milliseconds = 600_000, startedAt = Date.now()) {
    this.startedAt = startedAt; this.endsAt = startedAt + milliseconds; this.expired = false; this.children = new Set(); this.clients = new Set();
    this.timer = setTimeout(() => this.expire(), Math.max(1, this.endsAt - Date.now())); this.timer.unref();
  }
  remaining() { const n = this.endsAt - Date.now(); if (n <= 0 || this.expired) fail('TOTAL_TIMEOUT'); return n; }
  trackClient(client) { this.remaining(); this.clients.add(client); return client; }
  expire() {
    this.expired = true;
    for (const child of this.children) terminateGroup(child);
    for (const client of this.clients) { client.connection?.stream?.destroy(); }
  }
  dispose() { clearTimeout(this.timer); }
}
export function terminateGroup(child) {
  if (!child.pid) return;
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 200);
  timer.unref();
}
export async function runProcess(binary, args, { deadline, env = { PATH: '/usr/bin:/bin' }, stdoutFile, code = 'CHILD_PROCESS_FAILED' } = {}) {
  const remaining = deadline.remaining();
  const output = stdoutFile ? await fs.open(stdoutFile, 'wx', 0o600) : null;
  let child;
  try {
    return await new Promise((resolve, reject) => {
      child = spawn(binary, args, { shell: false, detached: true, env, stdio: ['ignore', output ? output.fd : 'pipe', 'pipe'] });
      deadline.children.add(child);
      let stdout = '', timedOut = false;
      // Child diagnostics are deliberately never surfaced: PostgreSQL errors can include identifiers or credentials.
      child.stderr.on('data', () => {});
      if (!output) child.stdout.on('data', chunk => { if (stdout.length < 65536) stdout += chunk.toString().slice(0, 65536 - stdout.length); });
      const timer = setTimeout(() => { timedOut = true; deadline.expire(); }, remaining);
      const done = () => { clearTimeout(timer); deadline.children.delete(child); };
      child.once('error', () => { done(); reject(new M15Error(deadline.expired ? 'TOTAL_TIMEOUT' : code)); });
      child.once('close', status => { done(); if (timedOut || deadline.expired) reject(new M15Error('TOTAL_TIMEOUT')); else if (status !== 0) reject(new M15Error(code)); else resolve(stdout); });
    });
  } finally { if (output) { await output.sync(); await output.close(); } }
}
export async function hashFile(file, deadline) {
  deadline?.remaining();
  await checkPath(file);
  const hash = createHash('sha256');
  const input = createReadStream(file, { flags: constants.O_RDONLY | constants.O_NOFOLLOW });
  let sizeBytes = 0;
  for await (const chunk of input) { deadline?.remaining(); sizeBytes += chunk.length; hash.update(chunk); }
  return { sizeBytes, sha256: hash.digest('hex') };
}
export async function payloadFiles(root, deadline) {
  await checkPath(root, { type: 'directory' });
  const files = [];
  async function visit(dir) {
    for (const entry of (await fs.readdir(dir)).sort()) {
      deadline?.remaining();
      const full = path.join(dir, entry), st = await fs.lstat(full);
      if (st.isSymbolicLink()) fail('SYMLINK_REJECTED');
      if (st.isDirectory()) { await checkPath(full, { type: 'directory' }); await visit(full); }
      else if (st.isFile()) files.push({ path: path.relative(root, full), ...await hashFile(full, deadline) });
      else fail('UNSAFE_ARCHIVE_FILE');
    }
  }
  await visit(root);
  return files;
}
export async function verifyFiles(root, files, deadline) {
  await checkPath(root, { type: 'directory' });
  if (!Array.isArray(files) || !files.length) fail('MISSING_CHECKSUMS');
  const seen = new Set();
  for (const item of files) {
    deadline?.remaining();
    if (!item || Object.keys(item).sort().join('|') !== 'path|sha256|sizeBytes' || typeof item.path !== 'string' || !item.path || path.isAbsolute(item.path) || item.path.split('/').some(p => !p || p === '.' || p === '..') || seen.has(item.path) || !/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0) fail('MALFORMED_CHECKSUMS');
    seen.add(item.path);
    const full = path.join(root, item.path);
    if (!isWithin(root, full)) fail('UNSAFE_PATH');
    const actual = await hashFile(full, deadline);
    if (actual.sha256 !== item.sha256 || actual.sizeBytes !== item.sizeBytes) fail('CHECKSUM_MISMATCH');
  }
  return true;
}
export function evidenceMatches(source, restored) {
  return JSON.stringify(source) === JSON.stringify(restored);
}
