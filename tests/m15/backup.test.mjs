import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  REPO, PUBLIC_KEYS, Deadline, M15Error, checkPath, atomicJSON, readPrivateJSON,
  sourceConnection, childEnvironment, validateConfig, validateProductionOrder,
  validatePublicStatus, publicStatus, verifyFiles, hashFile, runProcess, evidenceMatches,
  validateRestoreLocation, validateRestoreProof,
} from '../../scripts/m15/core.mjs';
import { gate, HELP, collectSequences, collectEvidence, runBackup } from '../../scripts/m15/backup.mjs';
import { verifySavedBackup, validateRecoveryConfig } from '../../scripts/m15/restore-isolated.mjs';

const NOW = Date.parse('2026-12-25T00:00:00.000Z');
const iso = n => new Date(n).toISOString();
const status = (changes = {}) => ({ schema: 'io.m15.backup-status.v1', id: 'm15_test', sourceEnvironment: 'local', createdAt: iso(NOW - 1000), completedAt: iso(NOW - 500), sizeBytes: 0, durationSeconds: 0.5, checksumVerified: true, restoreVerified: true, restoredAt: iso(NOW - 750), withinTenMinutes: true, releaseReady: true, filesCount: 0, tableCount: 0, sequenceCount: 0, largeObjectCount: 0, errorCode: null, ...changes });
const throwsCode = (fn, code) => assert.throws(fn, e => e instanceof M15Error && e.code === code);
const rejectsCode = (fn, code) => assert.rejects(fn, e => e instanceof M15Error && e.code === code);
async function temp(t) { const root = await fs.mkdtemp('/tmp/m15-test-'); await fs.chmod(root, 0o700); t.after(() => fs.rm(root, { recursive: true, force: true })); return root; }
const localConfig = root => ({ sourceEnvironment: 'local', expectedDatabase: 'synthetic', expectedUser: 'ubuntu', outputDir: `${root}/output`, jobs: 2, restoreDrill: true, restoreSocketDir: `${root}/socket`, restoreDataDirectory: `${root}/pgdata`, restoreClusterMarker: `${root}/cluster.json`, restorePort: 55417, restoreExpectedUser: 'ubuntu' });
async function fixture(t) {
  const root = await temp(t), run = path.join(root, 'm15_test'), archive = path.join(run, 'archive');
  await fs.mkdir(run, { mode: 0o700 }); await fs.mkdir(archive, { mode: 0o700 });
  const evidence = { tables: [{ schema: 'synthetic', name: 'partition_parent', kind: 'p', count: '0' }, { schema: 'synthetic', name: 'partition_leaf', kind: 'r', count: '10' }], sequences: [{ schema: 'synthetic', name: 'seq', last_value: '777', is_called: false }], largeObjects: [{ oid: '1234', sizeBytes: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' }] };
  for (const [name, value] of [['source-evidence.json', evidence], ['restore-evidence.json', evidence], ['restore-target.json', { database: 'm15_restore_synthetic' }]]) await atomicJSON(path.join(run, name), value);
  await fs.writeFile(path.join(archive, 'toc.dat'), 'pure-test-not-a-real-archive', { mode: 0o600 });
  await fs.writeFile(path.join(run, 'archive.list'), 'pure test inventory', { mode: 0o600 });
  const files = [];
  for (const relative of ['archive/toc.dat', 'archive.list', 'restore-evidence.json', 'restore-target.json', 'source-evidence.json'].sort()) files.push({ path: relative, ...await hashFile(path.join(run, relative)) });
  const publicFields = status({ sizeBytes: files.reduce((n, f) => n + f.sizeBytes, 0), filesCount: files.length, tableCount: 2, sequenceCount: 1, largeObjectCount: 1 });
  const isolated = { server_addr: null, listen_addresses: '', data_directory: `${root}/pgdata`, system_identifier: '123456789' };
  const restoreDatabase = 'm15_restore_20261225000000000_abcdef01';
  const manifest = { schema: 'io.m15.backup-private.v1', id: 'm15_test', publicStatus: publicFields, identityVerified: true, expectedDatabase: 'synthetic', expectedUser: 'ubuntu', sourceIdentity: { database: 'synthetic', username: 'ubuntu', session_username: 'ubuntu', read_only: 'on', version: '170012', ...isolated }, sourceEvidence: evidence, restore: { restoredAt: publicFields.restoredAt, evidence, database: restoreDatabase, drillExplicit: true, config: localConfig(root), identity: { database: restoreDatabase, username: 'ubuntu', session_username: 'ubuntu', version: '170012', ...isolated } }, commit: 'a'.repeat(40), files };
  const manifestFile = path.join(run, 'private-manifest.json'); await atomicJSON(manifestFile, manifest);
  await atomicJSON(path.join(run, 'public-status.json'), publicFields);
  return { root, run, archive, manifestFile, manifest, evidence };
}

test('public schema whitelist exact; no DB, user, names, paths or credentials leak', () => {
  const redacted = publicStatus({ ...status(), database: 'hidden', username: 'hidden', password: 'hidden', sourcePath: '/private' });
  assert.deepEqual(Object.keys(redacted), PUBLIC_KEYS); assert.equal(JSON.stringify(redacted).includes('hidden'), false);
  assert.equal(validatePublicStatus(redacted, { now: NOW, requireReady: true }).releaseReady, true);
  throwsCode(() => validatePublicStatus({ ...redacted, database: 'not-allowed' }, { now: NOW }), 'MALFORMED_STATUS');
});
test('reject missing, malformed and incorrectly typed public fields', () => {
  const missing = status(); delete missing.restoredAt;
  throwsCode(() => validatePublicStatus(missing, { now: NOW }), 'MALFORMED_STATUS');
  for (const patch of [{ sizeBytes: -1 }, { filesCount: 1.5 }, { checksumVerified: 'true' }, { id: '../escape' }, { schema: 'other' }, { durationSeconds: NaN }, { errorCode: 'password in log' }]) throwsCode(() => validatePublicStatus(status(patch), { now: NOW }), 'MALFORMED_STATUS');
});
test('future, stale, malformed and inconsistent timestamps fail closed', () => {
  throwsCode(() => validatePublicStatus(status({ completedAt: iso(NOW + 1) }), { now: NOW }), 'FUTURE_OR_INVALID_STATUS');
  throwsCode(() => validatePublicStatus(status({ createdAt: iso(NOW + 1) }), { now: NOW }), 'FUTURE_OR_INVALID_STATUS');
  throwsCode(() => validatePublicStatus(status({ createdAt: iso(NOW - 3600000) }), { now: NOW }), 'STALE_MANIFEST');
  throwsCode(() => validatePublicStatus(status({ createdAt: '2026-02-31T00:00:00.000Z' }), { now: NOW }), 'MALFORMED_TIMESTAMP');
  throwsCode(() => validatePublicStatus(status({ createdAt: '2026-12-25' }), { now: NOW }), 'MALFORMED_TIMESTAMP');
  throwsCode(() => validatePublicStatus(status({ durationSeconds: 10 }), { now: NOW }), 'MALFORMED_STATUS');
});
test('gate readiness strict <600, exact environment and production-source copy allowed', () => {
  throwsCode(() => validatePublicStatus(status(), { now: NOW, environment: 'staging' }), 'ENVIRONMENT_MISMATCH');
  assert.equal(validatePublicStatus(status({ sourceEnvironment: 'production' }), { now: NOW, requireReady: true, environment: 'production' }).releaseReady, true);
  const slow = status({ createdAt: iso(NOW - 600000), completedAt: iso(NOW), restoredAt: iso(NOW - 1), durationSeconds: 600, withinTenMinutes: false, releaseReady: false });
  throwsCode(() => validatePublicStatus(slow, { now: NOW, requireReady: true }), 'BACKUP_NOT_RELEASE_READY');
  for (const patch of [{ checksumVerified: false }, { restoreVerified: false, restoredAt: null }]) throwsCode(() => validatePublicStatus(status({ ...patch, releaseReady: false }), { now: NOW, requireReady: true }), 'BACKUP_NOT_RELEASE_READY');
});
test('required source identity, unknown config fields and repository outputs rejected', () => {
  const cfg = localConfig('/tmp/m15-synthetic'); assert.equal(validateConfig(cfg), cfg);
  for (const key of ['expectedDatabase', 'expectedUser', 'sourceEnvironment']) { const c = { ...cfg }; delete c[key]; throwsCode(() => validateConfig(c), 'SOURCE_IDENTITY_REQUIRED'); }
  throwsCode(() => validateConfig({ ...cfg, password: 'synthetic' }), 'UNKNOWN_CONFIG_FIELD');
  throwsCode(() => validateConfig({ ...cfg, outputDir: `${REPO}/data` }), 'PATH_INSIDE_REPOSITORY');
  throwsCode(() => validateConfig({ ...cfg, jobs: 8 }), 'INVALID_CONFIG');
});
test('production order exact expiry <1h required; production-source copy restore ONLY local isolated', () => {
  const order = { messageReference: 'synthetic-approval-reference', issuedAt: iso(NOW - 1000), expiresAt: iso(NOW + 1000) };
  validateProductionOrder(order, NOW);
  throwsCode(() => validateProductionOrder(null, NOW), 'PRODUCTION_ORDER_REQUIRED');
  throwsCode(() => validateProductionOrder({ ...order, extra: true }, NOW), 'PRODUCTION_ORDER_REQUIRED');
  for (const patch of [{ expiresAt: iso(NOW) }, { issuedAt: iso(NOW + 1) }, { expiresAt: iso(NOW - 1000 + 3600000) }]) throwsCode(() => validateProductionOrder({ ...order, ...patch }, NOW), 'PRODUCTION_ORDER_EXPIRED');
  throwsCode(() => validateProductionOrder({ ...order, expiresAt: 'tomorrow' }, NOW), 'MALFORMED_TIMESTAMP');
  const cfg = { sourceEnvironment: 'production', expectedDatabase: 'synthetic', expectedUser: 'reader', outputDir: '/tmp/m15-synthetic/out', productionOrder: order };
  validateConfig(cfg, NOW);
  const local = { ...localConfig('/tmp/m15-synthetic'), ...cfg }; validateConfig(local, NOW);
  throwsCode(() => validateConfig({ ...local, restoreSocketDir: '/var/run/postgresql' }, NOW), 'REMOTE_RESTORE_REJECTED');
  throwsCode(() => validateConfig({ ...local, restoreSocketDir: 'remote.invalid' }, NOW), 'UNSAFE_PATH');
  const noOrder = { ...local }; delete noOrder.productionOrder;
  throwsCode(() => validateConfig(noOrder, NOW), 'PRODUCTION_ORDER_REQUIRED');
});
test('remote restore, deceptive localhost, service injection and unsafe locations rejected', () => {
  const cfg = localConfig('/tmp/m15-synthetic'); validateRestoreLocation(cfg);
  for (const remote of ['127.0.0.1', 'localhost', 'localhost.evil.invalid', '/var/run/postgresql', '/tmp']) throwsCode(() => validateRestoreLocation({ ...cfg, restoreSocketDir: remote }), remote.startsWith('/') ? 'REMOTE_RESTORE_REJECTED' : 'UNSAFE_PATH');
  throwsCode(() => validateConfig({ ...cfg, restoreHost: 'remote.invalid' }), 'UNKNOWN_CONFIG_FIELD');
  throwsCode(() => validateConfig({ ...cfg, service: 'production' }), 'UNKNOWN_CONFIG_FIELD');
  throwsCode(() => validateRestoreLocation({ ...cfg, restoreDataDirectory: '/var/lib/postgresql/17/main' }), 'ISOLATED_CLUSTER_REQUIRED');
  throwsCode(() => validateRestoreLocation({ ...cfg, restoreSocketDir: `${cfg.restoreDataDirectory}/socket` }), 'ISOLATED_CLUSTER_REQUIRED');
});
test('specific source URL only and sanitized child libpq environment', () => {
  throwsCode(() => sourceConnection(undefined), 'SOURCE_URL_REQUIRED');
  for (const query of ['service=production', 'options=-c%20role%3Dadmin', 'password=synthetic', 'host=a&host=b']) throwsCode(() => sourceConnection(`postgresql://ubuntu@localhost/synthetic?${query}`), 'LIBPQ_SERVICE_OR_OPTION_REJECTED');
  throwsCode(() => sourceConnection('https://localhost/db'), 'INVALID_SOURCE_URL');
  const conn = sourceConnection('postgresql://ubuntu@localhost/synthetic?host=%2Ftmp%2Fm15-synthetic%2Fsocket&port=55417&sslmode=disable');
  assert.equal(conn.host, '/tmp/m15-synthetic/socket');
  const env = childEnvironment(conn, '/tmp/m15-synthetic/empty-pass');
  for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGOPTIONS', 'HOME', 'DATABASE_URL', 'M15_SOURCE_DATABASE_URL', 'NODE_OPTIONS']) assert.equal(Object.hasOwn(env, key), false);
  assert.equal(env.PGPASSWORD, ''); assert.equal(env.PGPASSFILE, '/tmp/m15-synthetic/empty-pass');
  assert.ok(HELP.includes('M15_SOURCE_DATABASE_URL')); assert.ok(HELP.includes('Secuencias no son MVCC'));
});
test('read-only evidence comparison preserves seq is_called and LO digest/bytes', () => {
  const source = { tables: [{ count: '0' }, { count: '10000' }], sequences: [{ last_value: '777', is_called: false }], largeObjects: [{ sizeBytes: 3, sha256: 'abc' }] };
  assert.equal(evidenceMatches(source, structuredClone(source)), true);
  for (const mutate of [x => { x.tables[1].count = '9999'; }, x => { x.sequences[0].is_called = true; }, x => { x.sequences[0].last_value = '784'; }, x => { x.largeObjects[0].sha256 = 'def'; }, x => { x.largeObjects[0].sizeBytes = 4; }]) { const dest = structuredClone(source); mutate(dest); assert.equal(evidenceMatches(source, dest), false); }
});
test('foreign tables and RLS permission errors fail before any dump', async () => {
  const deadline = new Deadline(1000);
  try {
    await rejectsCode(() => collectEvidence({ query: async () => ({ rows: [{ oid: '123' }] }) }, deadline), 'FOREIGN_TABLES_UNSUPPORTED');
    await rejectsCode(() => collectEvidence({ query: async () => { throw Object.assign(new Error('private'), { code: '42501' }); } }, deadline), 'INSUFFICIENT_PRIVILEGE_OR_RLS');
  } finally { deadline.dispose(); }
});
test('sequence re-sampling keeps non-MVCC values and safely quotes identifiers', async () => {
  const deadline = new Deadline(1000), statements = [];
  try {
    const client = { query: async sql => { statements.push(sql); return statements.length === 1 ? { rows: [{ schema: 's"x', name: 'q"x' }] } : { rows: [{ last_value: '777', is_called: false }] }; } };
    assert.deepEqual(await collectSequences(client, deadline), [{ schema: 's"x', name: 'q"x', last_value: '777', is_called: false }]);
    assert.ok(statements[1].endsWith('FROM "s""x"."q""x"'));
  } finally { deadline.dispose(); }
});
test('private config 0600 regular file and directories 0700; symlinks/hardlinks reject', async t => {
  const root = await temp(t), file = path.join(root, 'config.json');
  await atomicJSON(file, { synthetic: true }); assert.deepEqual(await readPrivateJSON(file), { synthetic: true });
  await fs.chmod(file, 0o644); await rejectsCode(() => readPrivateJSON(file), 'PRIVATE_PERMISSIONS_REQUIRED'); await fs.chmod(file, 0o600);
  const symlink = path.join(root, 'link.json'); await fs.symlink(file, symlink); await rejectsCode(() => readPrivateJSON(symlink), 'SYMLINK_REJECTED');
  await fs.link(file, path.join(root, 'hardlink')); await rejectsCode(() => readPrivateJSON(file), 'PRIVATE_PERMISSIONS_REQUIRED');
  await rejectsCode(() => checkPath(path.join(root, 'missing')), 'PATH_MISSING');
  await fs.chmod(root, 0o755); await rejectsCode(() => checkPath(root, { type: 'directory' }), 'PRIVATE_PERMISSIONS_REQUIRED'); await fs.chmod(root, 0o700);
});
test('symlink ancestors, insecure parents and malformed JSON reject', async t => {
  const root = await temp(t), dir = path.join(root, 'dir'); await fs.mkdir(dir, { mode: 0o700 });
  const file = path.join(dir, 'config.json'); await fs.writeFile(file, '{not json', { mode: 0o600 }); await rejectsCode(() => readPrivateJSON(file), 'MALFORMED_JSON');
  await fs.symlink(dir, path.join(root, 'alias')); await rejectsCode(() => readPrivateJSON(path.join(root, 'alias', 'config.json')), 'SYMLINK_REJECTED');
  await fs.chmod(dir, 0o777); await rejectsCode(() => readPrivateJSON(file), 'UNSAFE_PARENT_PERMISSIONS'); await fs.chmod(dir, 0o700);
});
test('atomic status refuses an existing symlink, leaves target untouched', async t => {
  const root = await temp(t), target = path.join(root, 'target.json'), link = path.join(root, 'public-status.json');
  await atomicJSON(target, { old: true }); await fs.symlink(target, link);
  await rejectsCode(() => atomicJSON(link, { new: true }), 'SYMLINK_REJECTED'); assert.deepEqual(await readPrivateJSON(target), { old: true });
});
test('gate accepts complete checksum/identity evidence and exact optional commit', async t => {
  const f = await fixture(t); assert.deepEqual(await gate(f.manifestFile, 'local', 'a'.repeat(40), { now: NOW }), { releaseReady: true, id: 'm15_test' });
  await rejectsCode(() => gate(f.manifestFile, 'local', 'b'.repeat(40), { now: NOW }), 'COMMIT_MISMATCH');
  await rejectsCode(() => gate(f.manifestFile, 'staging', undefined, { now: NOW }), 'ENVIRONMENT_MISMATCH');
});
test('gate rejects remote TCP restore proof, non-explicit drill and malformed PG version', async t => {
  const f = await fixture(t);
  for (const patch of [{ server_addr: '127.0.0.1' }, { listen_addresses: 'localhost' }, { data_directory: '/var/lib/postgresql/17/main' }, { version: 'malformed' }, { username: 'different' }]) {
    const manifest = { ...f.manifest, restore: { ...f.manifest.restore, identity: { ...f.manifest.restore.identity, ...patch } } };
    await atomicJSON(f.manifestFile, manifest); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'ISOLATED_CLUSTER_IDENTITY_MISMATCH');
  }
  throwsCode(() => validateRestoreProof({ ...f.manifest.restore, drillExplicit: false }), 'RESTORE_NOT_VERIFIED');
  await atomicJSON(f.manifestFile, { ...f.manifest, sourceIdentity: { ...f.manifest.sourceIdentity, version: 'NaN' } });
  await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'IDENTITY_NOT_VERIFIED');
});
test('pure production-source gate accepts authorized local restore proof; missing order/remote target reject', async t => {
  const f = await fixture(t), pub = { ...f.manifest.publicStatus, sourceEnvironment: 'production' };
  const manifest = { ...f.manifest, publicStatus: pub, productionOrder: { messageReference: 'synthetic-order', issuedAt: iso(NOW - 2000), expiresAt: iso(NOW + 1000) } };
  await atomicJSON(path.join(f.run, 'public-status.json'), pub); await atomicJSON(f.manifestFile, manifest);
  assert.equal((await gate(f.manifestFile, 'production', undefined, { now: NOW })).releaseReady, true);
  await atomicJSON(f.manifestFile, { ...manifest, productionOrder: null }); await rejectsCode(() => gate(f.manifestFile, 'production', undefined, { now: NOW }), 'PRODUCTION_ORDER_REQUIRED');
  await atomicJSON(f.manifestFile, { ...manifest, restore: { ...manifest.restore, identity: { ...manifest.restore.identity, server_addr: '203.0.113.10' } } });
  await rejectsCode(() => gate(f.manifestFile, 'production', undefined, { now: NOW }), 'ISOLATED_CLUSTER_IDENTITY_MISMATCH');
});
test('gate rejects corrupt and missing archived files', async t => {
  const f = await fixture(t), file = path.join(f.archive, 'toc.dat');
  await fs.writeFile(file, 'corrupt'); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'CHECKSUM_MISMATCH');
  await fs.unlink(file); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PATH_MISSING');
});
test('gate requires exact persisted public whitelist and matching status', async t => {
  const f = await fixture(t), file = path.join(f.run, 'public-status.json');
  await atomicJSON(file, { ...f.manifest.publicStatus, database: 'forbidden' }); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'MALFORMED_STATUS');
  await atomicJSON(file, { ...f.manifest.publicStatus, tableCount: 99 }); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PUBLIC_STATUS_MISMATCH');
  await fs.unlink(file); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PATH_MISSING');
});
test('historical integrity allowed for saved recovery but stale publication still denied', async t => {
  const f = await fixture(t), now = NOW + 7_200_000;
  await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now }), 'STALE_MANIFEST');
  const proof = await verifySavedBackup(f.manifestFile, { now }); assert.equal(proof.integrityVerified, true); assert.equal(Object.hasOwn(proof, 'releaseReady'), false);
  await fs.writeFile(path.join(f.archive, 'toc.dat'), 'corrupt'); await rejectsCode(() => verifySavedBackup(f.manifestFile, { now }), 'CHECKSUM_MISMATCH');
  await fs.unlink(path.join(f.archive, 'toc.dat')); await rejectsCode(() => verifySavedBackup(f.manifestFile, { now }), 'PATH_MISSING');
});
test('saved recovery rejects future originals and requires strict private isolated config', async t => {
  const f = await fixture(t); await rejectsCode(() => verifySavedBackup(f.manifestFile, { now: NOW - 10_000 }), 'FUTURE_OR_INVALID_STATUS');
  const base = localConfig(f.root), config = { outputDir: base.outputDir, expectedUser: 'ubuntu', restoreSocketDir: base.restoreSocketDir, restoreDataDirectory: base.restoreDataDirectory, restoreClusterMarker: base.restoreClusterMarker, restorePort: base.restorePort };
  assert.equal(validateRecoveryConfig(config).restoreDrill, true);
  throwsCode(() => validateRecoveryConfig({ ...config, restoreSocketDir: '/var/run/postgresql' }), 'REMOTE_RESTORE_REJECTED');
  throwsCode(() => validateRecoveryConfig({ ...config, restoreSocketDir: '127.0.0.1' }), 'UNSAFE_PATH');
  throwsCode(() => validateRecoveryConfig({ ...config, sourceEnvironment: 'production' }), 'INVALID_RECOVERY_CONFIG');
  const missing = { ...config }; delete missing.expectedUser; throwsCode(() => validateRecoveryConfig(missing), 'INVALID_RECOVERY_CONFIG');
});
test('gate rejects unlisted payloads, symlink archives and loose archive permissions', async t => {
  const f = await fixture(t), extra = path.join(f.archive, 'extra.dat');
  await fs.writeFile(extra, 'extra', { mode: 0o600 }); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PAYLOAD_INVENTORY_MISMATCH'); await fs.unlink(extra);
  await fs.symlink('/etc/hosts', extra); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'SYMLINK_REJECTED'); await fs.unlink(extra);
  await fs.chmod(path.join(f.archive, 'toc.dat'), 0o644); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PRIVATE_PERMISSIONS_REQUIRED');
});
test('gate rejects future/stale/malformed/missing manifests and unverified identity', async t => {
  const f = await fixture(t);
  for (const [patch, code] of [[{ completedAt: iso(NOW + 1) }, 'FUTURE_OR_INVALID_STATUS'], [{ createdAt: iso(NOW - 3600000) }, 'STALE_MANIFEST'], [{ checksumVerified: 'yes' }, 'MALFORMED_STATUS']]) { await atomicJSON(f.manifestFile, { ...f.manifest, publicStatus: { ...f.manifest.publicStatus, ...patch } }); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), code); }
  await atomicJSON(f.manifestFile, { ...f.manifest, identityVerified: false }); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'IDENTITY_NOT_VERIFIED');
  await fs.writeFile(f.manifestFile, '{}'); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'MALFORMED_MANIFEST');
  await fs.unlink(f.manifestFile); await rejectsCode(() => gate(f.manifestFile, 'local', undefined, { now: NOW }), 'PATH_MISSING');
});
test('checksum paths cannot traverse, duplicate or omit payload checksums', async t => {
  const root = await temp(t);
  for (const name of ['../escape', '/absolute', 'a//b', './a']) await rejectsCode(() => verifyFiles(root, [{ path: name, sha256: 'a'.repeat(64), sizeBytes: 0 }]), 'MALFORMED_CHECKSUMS');
  await rejectsCode(() => verifyFiles(root, []), 'MISSING_CHECKSUMS');
  const file = path.join(root, 'a'); await fs.writeFile(file, '', { mode: 0o600 }); const item = { path: 'a', ...await hashFile(file) };
  await rejectsCode(() => verifyFiles(root, [item, item]), 'MALFORMED_CHECKSUMS');
});
test('mkdir lock prevents overlap and never overwrites previous verified pointer', async t => {
  const root = await temp(t), config = localConfig(root); await fs.mkdir(config.outputDir, { mode: 0o700 });
  const configFile = path.join(root, 'config.json'); await atomicJSON(configFile, config);
  const latest = path.join(config.outputDir, 'latest-verified.json'); await atomicJSON(latest, { id: 'previous-good' });
  const lock = path.join(config.outputDir, '.backup.lock'); await fs.mkdir(lock, { mode: 0o700 });
  await rejectsCode(() => runBackup(configFile, undefined), 'BACKUP_LOCK_BUSY');
  assert.deepEqual(await readPrivateJSON(latest), { id: 'previous-good' }); assert.deepEqual((await fs.readdir(config.outputDir)).sort(), ['.backup.lock', 'latest-verified.json']);
});
test('failed backup leaves private redacted evidence and preserves latest, no source connection', async t => {
  const root = await temp(t), config = localConfig(root); await fs.mkdir(config.outputDir, { mode: 0o700 });
  const configFile = path.join(root, 'config.json'); await atomicJSON(configFile, config);
  const latest = path.join(config.outputDir, 'latest-verified.json'); await atomicJSON(latest, { id: 'previous-good' });
  const result = await runBackup(configFile, undefined); assert.equal(result.errorCode, 'SOURCE_URL_REQUIRED'); assert.equal(result.releaseReady, false); assert.equal(result.checksumVerified, false); assert.equal(result.restoredAt, null);
  assert.deepEqual(Object.keys(result), PUBLIC_KEYS); assert.deepEqual(await readPrivateJSON(latest), { id: 'previous-good' });
  const persisted = await readPrivateJSON(path.join(config.outputDir, result.id, 'public-status.json')); assert.deepEqual(persisted, result);
  assert.equal((await fs.readdir(config.outputDir)).includes('.backup.lock'), false);
});
test('cron/total timeout kills shellless process group including grandchild', { timeout: 5000 }, async t => {
  const root = await temp(t), pidfile = path.join(root, 'grandchild.pid');
  const script = `const {spawn}=require('node:child_process'); const fs=require('node:fs'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); fs.writeFileSync(${JSON.stringify(pidfile)},String(child.pid),{mode:384}); process.on('SIGTERM',()=>{}); setInterval(()=>{},1000);`;
  const deadline = new Deadline(350);
  try { await rejectsCode(() => runProcess(process.execPath, ['-e', script], { deadline }), 'TOTAL_TIMEOUT'); } finally { deadline.dispose(); }
  const pid = Number(await fs.readFile(pidfile, 'utf8'));
  const stat = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(() => null);
  assert.ok(stat === null || stat.split(' ')[2] === 'Z', 'grandchild must no longer be running');
});
test('already expired deadline prevents spawn and sanitized child diagnostics', async () => {
  const deadline = new Deadline(1, Date.now() - 2);
  try { await rejectsCode(() => runProcess(process.execPath, ['-e', 'process.exit(0)'], { deadline }), 'TOTAL_TIMEOUT'); } finally { deadline.dispose(); }
  const active = new Deadline(1000);
  try { await rejectsCode(() => runProcess(process.execPath, ['-e', `console.error('postgresql://fake:synthetic@remote/db');process.exit(1)`], { deadline: active, code: 'DUMP_FAILED' }), 'DUMP_FAILED'); } finally { active.dispose(); }
});
test('imports have no executable main side effects', async () => {
  const deadline = new Deadline(2000);
  try {
    const stdout = await runProcess(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL('../../scripts/m15/backup.mjs', import.meta.url).href)}); await import(${JSON.stringify(new URL('../../scripts/m15/run-local-drill.mjs', import.meta.url).href)});console.log('safe-import');`], { deadline });
    assert.equal(stdout.trim(), 'safe-import');
  } finally { deadline.dispose(); }
});
test('backup CLI restore help settles successfully without source or database access', async () => {
  const deadline = new Deadline(2000);
  try {
    const stdout = await runProcess(process.execPath, [path.join(REPO, 'scripts/m15/backup.mjs'), 'restore', '--help'], { deadline });
    assert.ok(stdout.includes('RESTORE_ISOLATED_DATA_RECOVERY'));
    assert.ok(stdout.includes('NO necesita M15_SOURCE_DATABASE_URL'));
  } finally { deadline.dispose(); }
});
test('backup CLI restore config-example settles and returns the exact recovery schema', async () => {
  const deadline = new Deadline(2000);
  try {
    const stdout = await runProcess(process.execPath, [path.join(REPO, 'scripts/m15/backup.mjs'), 'restore', 'config-example'], { deadline });
    assert.deepEqual(Object.keys(JSON.parse(stdout)).sort(), ['outputDir', 'expectedUser', 'restoreSocketDir', 'restoreDataDirectory', 'restoreClusterMarker', 'restorePort'].sort());
  } finally { deadline.dispose(); }
});
