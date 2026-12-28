import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, chmod, symlink, rm, stat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STAGING_DOMAIN, APPLY_COMMAND, RollbackError, validateConfig, validatePrivatePath,
  validateBackupStatus, validateDeployment, validateAlias, createRollbackPlan,
  parseArguments, runRollback, runCli } from '../../scripts/m15/rollback.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(REPO, 'scripts/m15/rollback.mjs');
const NOW = Date.parse('2026-12-25T00:00:00.000Z');
// A fake credential only: tests never read any existing environment credential.
const FAKE_ACCESS = 'fixture-only-sensitive-marker';
let privateRoot;
let baseConfig;

before(async () => {
  privateRoot = await mkdtemp(join(tmpdir(), 'm15-rollback-tests-'));
  await chmod(privateRoot, 0o700);
  baseConfig = { schemaVersion: 1, environment: 'staging', domain: STAGING_DOMAIN,
    expectedProjectId: 'prj_TestM15', expectedTeamId: 'team_TestM15',
    currentDeploymentId: 'dpl_Current', previousDeploymentId: 'dpl_Previous',
    backupStatusFile: join(privateRoot, 'm15-fixture', 'public-status.json'),
    backupManifestFile: join(privateRoot, 'm15-fixture', 'private-manifest.json'),
    privateOutputDir: join(privateRoot, 'output') };
  await mkdir(join(privateRoot, 'm15-fixture'), { mode: 0o700 });
  await mkdir(baseConfig.privateOutputDir, { mode: 0o700 });
  await writeFile(baseConfig.backupStatusFile, JSON.stringify(backup()), { mode: 0o600 });
});
after(async () => { await rm(privateRoot, { recursive: true, force: true }); });

function config(changes = {}) { return { ...baseConfig, ...changes }; }
function backup(changes = {}) {
  const completed = Number.isFinite(Date.parse(changes.completedAt)) ? Date.parse(changes.completedAt) : NOW - 60_000;
  const duration = Number.isFinite(changes.durationSeconds) && changes.durationSeconds >= 0 ? changes.durationSeconds : 15;
  return { schema: 'io.m15.backup-status.v1', id: 'm15-fixture', sourceEnvironment: 'staging',
    createdAt: new Date(completed - duration * 1000).toISOString(),
    completedAt: new Date(completed).toISOString(), restoredAt: new Date(completed).toISOString(),
    sizeBytes: 4096, filesCount: 7, tableCount: 3, sequenceCount: 2, largeObjectCount: 1,
    checksumVerified: true, restoreVerified: true, withinTenMinutes: true,
    durationSeconds: 15, releaseReady: true, errorCode: null, ...changes };
}
function deployment(id, changes = {}) {
  return { id, projectId: 'prj_TestM15', team: { id: 'team_TestM15' },
    target: null, readyState: 'READY', gitSource: { ref: 'staging' },
    meta: { githubCommitRef: 'staging' },
    createdAt: id === 'dpl_Previous' ? NOW - 600_000 : NOW - 300_000, ...changes };
}
function alias(id = 'dpl_Current', changes = {}) {
  return { alias: STAGING_DOMAIN, projectId: 'prj_TestM15', deploymentId: id,
    deployment: { id }, ...changes };
}
function response(data, ok = true) { return { ok, json: async () => structuredClone(data) }; }
function harness({ aliases = ['dpl_Current', 'dpl_Current', 'dpl_Previous'],
  previous = {}, current = {}, backupChanges = {}, onRequest, readBackupStatus } = {}) {
  const calls = [];
  let aliasIndex = 0;
  let tokenReads = 0;
  let backupReads = 0;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    calls.push({ url, ...init });
    assert.equal(url.origin, 'https://api.vercel.com');
    assert.equal(url.searchParams.get('teamId'), 'team_TestM15');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers.Authorization, `Bearer ${FAKE_ACCESS}`);
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(url.toString().includes(FAKE_ACCESS), false);
    assert.equal((init.body ?? '').includes(FAKE_ACCESS), false);
    if (onRequest) {
      const special = await onRequest(url, init, calls.length);
      if (special) return special;
    }
    if (init.method === 'POST') {
      assert.equal(url.pathname, '/v2/deployments/dpl_Previous/aliases');
      assert.deepEqual(JSON.parse(init.body), { alias: STAGING_DOMAIN });
      return response({ alias: STAGING_DOMAIN, oldDeploymentId: 'dpl_Current', uid: 'alias_fixture' });
    }
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    if (url.pathname.startsWith('/v13/deployments/')) {
      assert.equal(url.searchParams.get('withGitRepoInfo'), 'true');
      const id = url.pathname.split('/').at(-1);
      assert.ok(['dpl_Current', 'dpl_Previous'].includes(id));
      return response(deployment(id, id === 'dpl_Previous' ? previous : current));
    }
    assert.equal(url.pathname, `/v4/aliases/${STAGING_DOMAIN}`);
    assert.equal(url.searchParams.get('projectId'), 'prj_TestM15');
    const entry = aliases[Math.min(aliasIndex++, aliases.length - 1)];
    return response(typeof entry === 'string' ? alias(entry) : entry);
  };
  return { calls,
    deps: { fetchImpl, getAccessToken: () => { tokenReads++; return FAKE_ACCESS; }, now: () => NOW,
      withLock: async (_config, work) => work(),
      verifyArchive: async (path, environment) => {
        assert.equal(path, baseConfig.backupManifestFile);
        assert.equal(environment, 'staging');
        return { releaseReady: true, id: 'm15-fixture' };
      },
      readBackupStatus: async (path) => {
        backupReads++;
        return readBackupStatus ? readBackupStatus(path, backupReads) : backup(backupChanges);
      } },
    get tokenReads() { return tokenReads; }, get backupReads() { return backupReads; } };
}
function code(expected) { return (error) => error instanceof RollbackError && error.code === expected && error.message === expected; }

// Pure validation and plan (no HTTP, env lookup, or IO).
test('pure plan has a fixed operator command, no shell, no mutation, no full metadata', () => {
  const frozen = validateConfig(config());
  assert.ok(Object.isFrozen(frozen));
  const result = createRollbackPlan(frozen);
  assert.equal(result.mode, 'plan');
  assert.equal(result.domain, STAGING_DOMAIN);
  assert.equal(result.command, APPLY_COMMAND);
  assert.equal(result.command, 'node scripts/m15/rollback.mjs --config /ruta/privada/m15-vuelta-atras.json --apply');
  assert.equal(result.mutationPerformed, false);
  assert.equal(result.requiresLiveValidation, true);
  assert.equal(result.dataRestored, false);
  assert.equal(JSON.stringify(result).includes(FAKE_ACCESS), false);
  assert.equal('config' in result, false);
});

for (const [name, changes, expected] of [
  ['wrong domain', { domain: 'internetoperadores.com' }, 'CONFIG_DOMAIN'],
  ['domain URL', { domain: `https://${STAGING_DOMAIN}` }, 'CONFIG_DOMAIN'],
  ['domain case', { domain: STAGING_DOMAIN.toUpperCase() }, 'CONFIG_DOMAIN'],
  ['domain suffix', { domain: `${STAGING_DOMAIN}.example` }, 'CONFIG_DOMAIN'],
  ['production config', { environment: 'production' }, 'CONFIG_ENVIRONMENT'],
  ['project path injection', { expectedProjectId: 'prj_x/../../production' }, 'CONFIG_PROJECT'],
  ['missing project', { expectedProjectId: undefined }, 'CONFIG_PROJECT'],
  ['wrong team ID syntax', { expectedTeamId: 'team_x?other=1' }, 'CONFIG_TEAM'],
  ['missing team', { expectedTeamId: undefined }, 'CONFIG_TEAM'],
  ['unsafe previous', { previousDeploymentId: 'dpl_x/aliases' }, 'CONFIG_DEPLOYMENT'],
  ['unsafe current', { currentDeploymentId: 'https://example.test' }, 'CONFIG_DEPLOYMENT'],
  ['same IDs', { previousDeploymentId: 'dpl_Current' }, 'CONFIG_SAME_DEPLOYMENT'],
  ['invalid schema', { schemaVersion: 2 }, 'CONFIG_SCHEMA'],
  ['arbitrary script', { script: 'bash arbitrary.sh' }, 'CONFIG_SCHEMA'],
  ['credential in JSON', { token: FAKE_ACCESS }, 'CONFIG_SCHEMA'],
  ['config API origin override', { apiOrigin: 'https://example.test' }, 'CONFIG_SCHEMA'],
  ['production URL config field', { productionUrl: 'https://example.test' }, 'CONFIG_SCHEMA'],
]) {
  test(`config rejects ${name} before any credential or external endpoint`, async () => {
    const h = harness();
    assert.throws(() => validateConfig(config(changes)), code(expected));
    await assert.rejects(runRollback(config(changes), h.deps), code(expected));
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

test('private paths reject relative, repository, traversal into repository, and null byte', () => {
  for (const path of ['relative/status.json', REPO, join(REPO, 'config.json'),
    resolve(REPO, '..', basename(REPO), 'config.json'), '/tmp/bad\0.json']) {
    assert.throws(() => validatePrivatePath(path), code('PRIVATE_PATH'));
  }
  assert.equal(validatePrivatePath(join(privateRoot, 'test.json')), join(privateRoot, 'test.json'));
});

for (const [name, changes, expected] of [
  ['missing', null, 'BACKUP_SCHEMA'],
  ['wrong schema', { schema: 'other.v1' }, 'BACKUP_SCHEMA'],
  ['extra field', { token: FAKE_ACCESS }, 'BACKUP_SCHEMA'],
  ['unverified status', { releaseReady: false }, 'BACKUP_UNVERIFIED'],
  ['error code', { errorCode: 'RESTORE_FAILED' }, 'BACKUP_UNVERIFIED'],
  ['wrong environment', { sourceEnvironment: 'local' }, 'BACKUP_ENVIRONMENT'],
  ['production environment', { sourceEnvironment: 'production' }, 'BACKUP_ENVIRONMENT'],
  ['unchecked checksum', { checksumVerified: false }, 'BACKUP_UNVERIFIED'],
  ['missing checksum', { checksumVerified: undefined }, 'BACKUP_UNVERIFIED'],
  ['unchecked restore', { restoreVerified: false }, 'BACKUP_UNVERIFIED'],
  ['unchecked ten-minute flag', { withinTenMinutes: false }, 'BACKUP_UNVERIFIED'],
  ['truthy checksum not boolean', { checksumVerified: 'true' }, 'BACKUP_UNVERIFIED'],
  ['600 seconds', { durationSeconds: 600 }, 'BACKUP_DURATION'],
  ['negative duration', { durationSeconds: -1 }, 'BACKUP_DURATION'],
  ['string duration', { durationSeconds: '12' }, 'BACKUP_DURATION'],
  ['infinite duration', { durationSeconds: Infinity }, 'BACKUP_DURATION'],
  ['stale', { completedAt: new Date(NOW - 3_600_001).toISOString() }, 'BACKUP_STALE'],
  ['future', { completedAt: new Date(NOW + 1).toISOString() }, 'BACKUP_FUTURE'],
  ['corrupt time', { completedAt: 'not-a-time' }, 'BACKUP_TIMESTAMP'],
  ['invalid calendar date', { completedAt: '2026-02-30T00:00:00.000Z' }, 'BACKUP_TIMESTAMP'],
  ['missing timestamp', { completedAt: undefined }, 'BACKUP_TIMESTAMP'],
]) {
  test(`apply rejects backup ${name} before token or HTTP, without bypass`, async () => {
    const h = harness({ readBackupStatus: async () => changes === null ? null : backup(changes) });
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code(expected));
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

test('backup must be less than one hour old; zero duration and matching local environment are allowed', () => {
  assert.throws(() => validateBackupStatus(backup({ durationSeconds: 0,
    completedAt: new Date(NOW - 3_600_000).toISOString() }), 'staging', NOW), code('BACKUP_STALE'));
  assert.equal(validateBackupStatus(backup({ durationSeconds: 0,
    completedAt: new Date(NOW - 3_599_999).toISOString() }), 'staging', NOW).verified, true);
  assert.equal(validateBackupStatus(backup({ sourceEnvironment: 'local' }), 'local', NOW).verified, true);
  assert.throws(() => validateBackupStatus(backup(), 'local', NOW), code('BACKUP_ENVIRONMENT'));
});

for (const [name, changes, expected] of [
  ['ID mismatch', { id: 'dpl_Unrelated' }, 'DEPLOYMENT_ID'],
  ['project mismatch', { projectId: 'prj_Other' }, 'DEPLOYMENT_PROJECT'],
  ['conflicting nested project', { project: { id: 'prj_Other' } }, 'DEPLOYMENT_PROJECT'],
  ['missing project', { projectId: undefined }, 'DEPLOYMENT_PROJECT'],
  ['team mismatch', { team: { id: 'team_Other' } }, 'DEPLOYMENT_TEAM'],
  ['conflicting team', { teamId: 'team_Other' }, 'DEPLOYMENT_TEAM'],
  ['missing team', { team: undefined }, 'DEPLOYMENT_TEAM'],
  ['production target', { target: 'production' }, 'DEPLOYMENT_TARGET'],
  ['missing target', { target: undefined }, 'DEPLOYMENT_TARGET'],
  ['unknown target', { target: 'PRODUCTION' }, 'DEPLOYMENT_TARGET'],
  ['promoted substate', { readySubstate: 'PROMOTED' }, 'DEPLOYMENT_TARGET'],
  ['not ready', { readyState: 'BUILDING' }, 'DEPLOYMENT_NOT_READY'],
  ['wrong git branch', { gitSource: { ref: 'main' } }, 'DEPLOYMENT_BRANCH'],
  ['wrong meta branch', { meta: { githubCommitRef: 'production' } }, 'DEPLOYMENT_BRANCH'],
  ['missing branch', { gitSource: undefined, meta: undefined }, 'DEPLOYMENT_BRANCH'],
  ['branch case', { gitSource: { ref: 'Staging' } }, 'DEPLOYMENT_BRANCH'],
  ['missing createdAt', { createdAt: undefined }, 'DEPLOYMENT_TIME'],
]) {
  for (const role of ['previous', 'current']) {
    test(`live ${role} rejects ${name}; no POST`, async () => {
      const h = harness({ [role]: changes });
      await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code(expected));
      assert.equal(h.calls.filter((call) => call.method === 'POST').length, 0);
    });
  }
}

test('branch can be proven by gitSource.ref OR meta.githubCommitRef, not by unrelated metadata', () => {
  assert.equal(validateDeployment(deployment('dpl_Previous', { meta: undefined }), config(), 'dpl_Previous').id, 'dpl_Previous');
  assert.equal(validateDeployment(deployment('dpl_Previous', { gitSource: undefined }), config(), 'dpl_Previous').id, 'dpl_Previous');
  assert.throws(() => validateDeployment(deployment('dpl_Previous', {
    gitSource: undefined, meta: { gitlabCommitRef: 'staging' } }), config(), 'dpl_Previous'), code('DEPLOYMENT_BRANCH'));
});

test('previous must be older than current, not merely have a different ID', async () => {
  const h = harness({ previous: { createdAt: NOW - 100_000 } });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('PREVIOUS_NOT_OLDER'));
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

for (const [name, changes, expected] of [
  ['wrong domain', { alias: 'internetoperadores.com' }, 'ALIAS_DOMAIN'],
  ['wrong project', { projectId: 'prj_Other' }, 'ALIAS_PROJECT'],
  ['missing project', { projectId: null }, 'ALIAS_PROJECT'],
  ['wrong optional team', { teamId: 'team_Other' }, 'ALIAS_TEAM'],
  ['unexpected deployment', { deploymentId: 'dpl_Unrelated', deployment: { id: 'dpl_Unrelated' } }, 'ALIAS_DEPLOYMENT'],
  ['conflicting IDs', { deployment: { id: 'dpl_Unrelated' } }, 'ALIAS_DEPLOYMENT'],
  ['missing deployment', { deploymentId: null }, 'ALIAS_DEPLOYMENT'],
  ['redirect', { redirect: 'example.test' }, 'ALIAS_REDIRECT'],
  ['deleted alias', { deletedAt: NOW - 1000 }, 'ALIAS_REDIRECT'],
]) {
  test(`live alias rejects ${name}; no POST`, async () => {
    const h = harness({ aliases: [alias('dpl_Current', changes)] });
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code(expected));
    assert.equal(h.calls.some((call) => call.method === 'POST'), false);
  });
}

test('strict standalone alias validation expects configured current deployment', () => {
  assert.equal(validateAlias(alias(), config()), 'dpl_Current');
  assert.throws(() => validateAlias(alias('dpl_Previous'), config()), code('ALIAS_DEPLOYMENT'));
});

test('default plan is entirely offline, never reads backup or credential, and emits only aggregate', async () => {
  const h = harness();
  const result = await runRollback(config(), h.deps);
  assert.equal(result.status, 'planned');
  assert.equal(result.mode, 'plan');
  assert.equal(result.command, APPLY_COMMAND);
  assert.equal(result.backupVerified, false);
  assert.equal(result.archiveVerified, false);
  assert.equal(result.deploymentsVerified, false);
  assert.equal(result.aliasVerified, false);
  assert.equal(result.requiresLiveValidation, true);
  assert.equal(result.mutationAttempted, false);
  assert.equal(h.calls.length, 0);
  assert.equal(h.tokenReads, 0);
  assert.equal(h.backupReads, 0);
  assert.equal(JSON.stringify(result).includes(FAKE_ACCESS), false);
  for (const key of ['meta', 'gitSource', 'token', 'url', 'config', 'payload', 'headers']) assert.equal(key in result, false);
});

test('apply assigns exactly the fixed domain once and verifies live readback', async () => {
  const h = harness();
  const result = await runRollback(config(), { ...h.deps, apply: true });
  assert.equal(result.status, 'applied');
  assert.equal(result.mutationAttempted, true);
  assert.equal(result.mutationPerformed, true);
  assert.equal(result.aliasVerified, true);
  assert.equal(result.dataRestored, false);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
  assert.equal(h.calls.length, 8);
  assert.equal(h.backupReads, 3);
  assert.equal(h.calls.at(-1).url.pathname, `/v4/aliases/${STAGING_DOMAIN}`);
});

test('idempotent apply confirms configured previous alias without any POST; backups still required', async () => {
  const h = harness({ aliases: ['dpl_Previous'] });
  const result = await runRollback(config(), { ...h.deps, apply: true });
  assert.equal(result.status, 'already-applied');
  assert.equal(result.aliasVerified, true);
  assert.equal(result.mutationPerformed, false);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 0);
  assert.equal(h.calls.filter((call) => call.url.pathname.startsWith('/v4/')).length, 3);
  const stale = harness({ aliases: ['dpl_Previous'], backupChanges: { restoreVerified: false } });
  await assert.rejects(runRollback(config(), { ...stale.deps, apply: true }), code('BACKUP_UNVERIFIED'));
});

test('alias race to previous before POST fails closed instead of overriding another operator', async () => {
  const h = harness({ aliases: ['dpl_Current', 'dpl_Previous'] });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('ALIAS_RACE'));
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

test('alias race to unrelated deployment before POST also fails closed', async () => {
  const h = harness({ aliases: ['dpl_Current', 'dpl_Unrelated'] });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('ALIAS_DEPLOYMENT'));
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

test('changed deployment metadata during apply is verified again before POST', async () => {
  let previousReads = 0;
  const h = harness({ onRequest: (url) => {
    if (url.pathname.endsWith('/dpl_Previous') && ++previousReads === 2)
      return response(deployment('dpl_Previous', { target: 'production' }));
  } });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('DEPLOYMENT_TARGET'));
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

test('backup is loaded again before apply and cannot become stale midflight', async () => {
  for (const invalidAt of [2, 3]) {
    const h = harness({ readBackupStatus: async (_path, count) => backup(count >= invalidAt
      ? { completedAt: new Date(NOW - 3_600_001).toISOString() } : {}) });
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('BACKUP_STALE'));
    assert.equal(h.calls.some((call) => call.method === 'POST'), false);
  }
});

test('readback mismatch after POST fails with mutation uncertainty, no blind retry', async () => {
  const h = harness({ aliases: ['dpl_Current', 'dpl_Current', 'dpl_Current'] });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), (error) => {
    assert.equal(error.code, 'ALIAS_READBACK');
    assert.equal(error.mutationAttempted, true);
    return true;
  });
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

test('server-reported alias ownership race is not claimed as success', async () => {
  const h = harness({ onRequest: (_url, init) => init.method === 'POST'
    ? response({ alias: STAGING_DOMAIN, oldDeploymentId: 'dpl_Unrelated' }) : undefined });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('API_ASSIGNMENT'));
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

for (const failure of ['http', 'redirect', 'network', 'json', 'payload']) {
  test(`API ${failure} errors are safe and never include server error or token`, async () => {
    const h = harness({ onRequest: async () => {
      if (failure === 'network') throw new Error(`untrusted ${FAKE_ACCESS}`);
      if (failure === 'json') return { ok: true, json: async () => { throw new Error(FAKE_ACCESS); } };
      if (failure === 'payload') return response(null);
      return response({ error: { code: FAKE_ACCESS, message: FAKE_ACCESS } }, false);
    } });
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), (error) => {
      assert.ok(['API_HTTP', 'API_NETWORK', 'API_JSON'].includes(error.code));
      assert.equal(error.message.includes(FAKE_ACCESS), false);
      return true;
    });
    assert.equal(h.calls.some((call) => call.method === 'POST'), false);
  });
}

test('POST failure is not retried and reports that mutation was attempted', async () => {
  const h = harness({ onRequest: (_url, init) => init.method === 'POST' ? response({ message: FAKE_ACCESS }, false) : undefined });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), (error) => error.code === 'API_HTTP' && error.mutationAttempted === true);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

test('missing access fails without fetching; no fallback credential source', async () => {
  const h = harness();
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true, getAccessToken: () => undefined }), code('ACCESS_MISSING'));
  assert.equal(h.calls.length, 0);
});

for (const args of [[], ['--apply'], ['--config'], ['--config', '/tmp/x', '--apply', '--apply'],
  ['--config', '/tmp/x', '--config', '/tmp/y'], ['--config', '/tmp/x', '--force'],
  ['--config', '/tmp/x', '--command', 'bash arbitrary.sh'], ['--token', FAKE_ACCESS],
  ['--config', '/tmp/x', '--production'], ['--config', '/tmp/x', '--ignore-backup'], ['--help', '--apply']]) {
  test(`CLI rejects unsupported or duplicate arguments (${args[0] ?? 'empty'}; ${args.length} args)`, () => {
    assert.throws(() => parseArguments(args), code('CLI_ARGUMENTS'));
  });
}

test('CLI default is plan and apply is explicit', () => {
  assert.deepEqual(parseArguments(['--config', '/tmp/config.json']), { configPath: '/tmp/config.json', apply: false });
  assert.deepEqual(parseArguments(['--apply', '--config', '/tmp/config.json']), { configPath: '/tmp/config.json', apply: true });
});

async function cliFixture(name, configChanges = {}, { mode = 0o600, text } = {}) {
  const path = join(privateRoot, `${name}.json`);
  await writeFile(path, text ?? JSON.stringify(config(configChanges)), { mode });
  await chmod(path, mode);
  return path;
}

test('CLI plan stdout and private 0600 report contain only aggregate, never secrets', async () => {
  const path = await cliFixture('plan');
  const h = harness();
  let stdout = '';
  const exit = await runCli(['--config', path], { ...h.deps, stdout: (text) => { stdout += text; } });
  assert.equal(exit, 0);
  assert.equal(stdout.trim().split('\n').length, 1);
  const result = JSON.parse(stdout);
  assert.equal(result.status, 'planned');
  assert.equal(stdout.includes(FAKE_ACCESS), false);
  assert.equal(stdout.includes(path), false);
  assert.equal(stdout.includes('Authorization'), false);
  const reportPath = join(baseConfig.privateOutputDir, 'rollback-result.json');
  assert.equal((await stat(reportPath)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(reportPath, 'utf8')), result);
  assert.deepEqual((await readdir(baseConfig.privateOutputDir)).sort(), ['rollback-result.json']);
});

test('CLI apply stdout reports success and verified readback with stubbed network only', async () => {
  const path = await cliFixture('apply');
  const h = harness();
  let output = '';
  const exit = await runCli(['--config', path, '--apply'], { ...h.deps, stdout: (text) => { output += text; } });
  assert.equal(exit, 0);
  assert.equal(JSON.parse(output).status, 'applied');
  assert.equal(output.includes(FAKE_ACCESS), false);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

test('CLI failures suppress arbitrary exceptions and token-bearing server payloads', async () => {
  const path = await cliFixture('error');
  const h = harness({ onRequest: () => response({ token: FAKE_ACCESS, message: FAKE_ACCESS }, false) });
  let output = '';
  assert.equal(await runCli(['--config', path, '--apply'], { ...h.deps, stdout: (text) => { output += text; } }), 1);
  assert.equal(JSON.parse(output).code, 'API_HTTP');
  assert.equal(output.includes(FAKE_ACCESS), false);
  assert.equal(output.includes('headers'), false);
  assert.equal(output.includes('stack'), false);
  let invalid = '';
  assert.equal(await runCli(['--command', FAKE_ACCESS], { stdout: (text) => { invalid += text; } }), 1);
  assert.equal(invalid.includes(FAKE_ACCESS), false);
});

for (const [name, options, expected] of [
  ['world-readable config', { mode: 0o644 }, 'PRIVATE_MODE'],
  ['corrupt config', { text: '{invalid' }, 'PRIVATE_JSON'],
  ['oversized config', { text: 'x'.repeat(65_537) }, 'PRIVATE_FILE'],
]) {
  test(`CLI rejects ${name} before fetching`, async () => {
    const path = await cliFixture(name.replaceAll(' ', '-'), {}, options);
    const h = harness();
    let output = '';
    assert.equal(await runCli(['--config', path], { ...h.deps, stdout: (text) => { output += text; } }), 1);
    assert.equal(JSON.parse(output).code, expected);
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

test('CLI refuses symlink config, missing config and config in repository', async () => {
  const target = await cliFixture('symlink-target');
  const linked = join(privateRoot, 'symlink-config.json');
  await symlink(target, linked);
  for (const [path, expected] of [[linked, 'PRIVATE_FILE'], [join(privateRoot, 'absent.json'), 'PRIVATE_FILE'],
    [join(REPO, 'package.json'), 'PRIVATE_PATH']]) {
    const h = harness();
    let output = '';
    assert.equal(await runCli(['--config', path], { ...h.deps, stdout: (text) => { output += text; } }), 1);
    assert.equal(JSON.parse(output).code, expected);
    assert.equal(h.calls.length, 0);
  }
});

for (const [name, setup, expected] of [
  ['missing backup', async (path) => { await rm(path, { force: true }); }, 'PRIVATE_FILE'],
  ['corrupt backup', async (path) => writeFile(path, '{corrupt', { mode: 0o600 }), 'PRIVATE_JSON'],
  ['public backup', async (path) => { await writeFile(path, JSON.stringify(backup()), { mode: 0o600 }); await chmod(path, 0o644); }, 'PRIVATE_MODE'],
]) {
  test(`real private-file adapter rejects ${name}, no HTTP`, async () => {
    const backupPath = join(privateRoot, 'm15-fixture', `${name.replaceAll(' ', '-')}.json`);
    await setup(backupPath);
    const path = await cliFixture(`config-${name.replaceAll(' ', '-')}`, { backupStatusFile: backupPath });
    const h = harness();
    const deps = { ...h.deps };
    delete deps.readBackupStatus;
    let output = '';
    assert.equal(await runCli(['--config', path, '--apply'], { ...deps, stdout: (text) => { output += text; } }), 1);
    assert.equal(JSON.parse(output).code, expected);
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

test('CLI requires private output before HTTP; output may not point inside repository', async () => {
  const publicDir = join(privateRoot, 'public-output');
  await mkdir(publicDir, { mode: 0o755 });
  const path = await cliFixture('public-output-config', { privateOutputDir: publicDir });
  const h = harness();
  let output = '';
  assert.equal(await runCli(['--config', path], { ...h.deps, stdout: (text) => { output += text; } }), 1);
  assert.equal(JSON.parse(output).code, 'PRIVATE_MODE');
  assert.equal(h.calls.length, 0);
  assert.throws(() => validateConfig(config({ privateOutputDir: join(REPO, 'output') })), code('PRIVATE_PATH'));
});

test('canonical local lock rejects a concurrent operator even with a different output directory', async () => {
  let entered;
  let release;
  const enteredPromise = new Promise((done) => { entered = done; });
  const releasePromise = new Promise((done) => { release = done; });
  const first = harness({ onRequest: async (_url, _init, count) => {
    if (count === 1) { entered(); await releasePromise; }
  } });
  const firstDeps = { ...first.deps };
  delete firstDeps.withLock;
  const running = runRollback(config(), { ...firstDeps, apply: true });
  await enteredPromise;
  try {
    const second = harness();
    const secondDeps = { ...second.deps };
    delete secondDeps.withLock;
    await assert.rejects(runRollback(config({ privateOutputDir: join(privateRoot, 'different-output') }), { ...secondDeps, apply: true }), code('LOCK_BUSY'));
    assert.equal(second.calls.length, 0);
    assert.equal(second.tokenReads, 0);
  } finally { release(); }
  assert.equal((await running).status, 'applied');
  const next = harness();
  const nextDeps = { ...next.deps };
  delete nextDeps.withLock;
  assert.equal((await runRollback(config(), { ...nextDeps, apply: true })).status, 'applied');
});

test('lock is released after validation failure', async () => {
  const failed = harness({ backupChanges: { restoreVerified: false } });
  const failedDeps = { ...failed.deps };
  delete failedDeps.withLock;
  await assert.rejects(runRollback(config(), { ...failedDeps, apply: true }), code('BACKUP_UNVERIFIED'));
  const next = harness();
  const nextDeps = { ...next.deps };
  delete nextDeps.withLock;
  assert.equal((await runRollback(config(), { ...nextDeps, apply: true })).status, 'applied');
});

test('CLI executable help and invalid script args do not read access or fetch', () => {
  // Explicit minimal environment: never copy or inspect the task environment.
  const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8', env: {}, timeout: 5000 });
  assert.equal(help.status, 0);
  assert.equal(help.stderr, '');
  assert.equal(JSON.parse(help.stdout).status, 'help');
  const invalid = spawnSync(process.execPath, [SCRIPT, '--command', 'bash arbitrary.sh'], { encoding: 'utf8', env: {}, timeout: 5000 });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, '');
  assert.equal(JSON.parse(invalid.stdout).code, 'CLI_ARGUMENTS');
});

test('importing the module does not execute CLI or access the network', () => {
  const source = `globalThis.fetch = () => { throw new Error('network forbidden'); };\n` +
    `process.argv[1] = 'not-the-cli.mjs';\n` +
    `const mod = await import(${JSON.stringify(new URL('../../scripts/m15/rollback.mjs', import.meta.url).href)});\n` +
    `if (typeof mod.validateConfig !== 'function') throw new Error('missing export');\n`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', env: {}, timeout: 5000 });
  assert.equal(child.status, 0);
  assert.equal(child.stdout, '');
  assert.equal(child.stderr, '');
});

// Archive verification is mandatory in apply, independent of the UI's status flags.
test('apply without verifyArchive cannot obtain a token or make any request', async () => {
  const h = harness();
  const deps = { ...h.deps, apply: true };
  delete deps.verifyArchive;
  await assert.rejects(runRollback(config(), deps), code('BACKUP_ARCHIVE_REQUIRED'));
  assert.equal(h.calls.length, 0);
  assert.equal(h.tokenReads, 0);
});

test('offline plan does not need an archive verifier or read any backup file', async () => {
  const result = await runRollback(config(), {
    fetchImpl: () => { throw new Error('network forbidden'); },
    getAccessToken: () => { throw new Error('credential access forbidden'); },
    readBackupStatus: () => { throw new Error('file access forbidden'); },
    withLock: () => { throw new Error('lock access forbidden'); },
  });
  assert.equal(result.status, 'planned');
  assert.equal(result.requiresLiveValidation, true);
});

for (const [name, verifyArchive, expected] of [
  ['throwing gate', async () => { throw new Error(FAKE_ACCESS); }, 'BACKUP_ARCHIVE'],
  ['unready archive', async () => ({ releaseReady: false, id: 'm15-fixture' }), 'BACKUP_ARCHIVE'],
  ['empty gate receipt', async () => null, 'BACKUP_ARCHIVE'],
  ['wrong backup ID', async () => ({ releaseReady: true, id: 'other-backup' }), 'BACKUP_ID'],
  ['missing backup ID', async () => ({ releaseReady: true }), 'BACKUP_ID'],
]) {
  test(`archive ${name} blocks apply before any HTTP or token lookup`, async () => {
    const h = harness();
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true, verifyArchive }), (error) => {
      assert.equal(error.code, expected);
      assert.equal(error.message.includes(FAKE_ACCESS), false);
      return true;
    });
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

test('status, manifest, run directory and gate receipt must identify the very same backup', async () => {
  const h = harness({ backupChanges: { id: 'other-backup' } });
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code('BACKUP_ID'));
  assert.equal(h.calls.length, 0);
  assert.equal(h.tokenReads, 0);
  assert.throws(() => validateConfig(config({ backupManifestFile: join(privateRoot, 'other-run', 'private-manifest.json') })), code('PRIVATE_PATH'));
  assert.throws(() => validateConfig(config({ backupManifestFile: baseConfig.backupStatusFile })), code('PRIVATE_PATH'));
  assert.throws(() => validateConfig(config({ backupManifestFile: undefined })), code('PRIVATE_PATH'));
  assert.throws(() => validateConfig(config({ backupManifestFile: join(REPO, 'private-manifest.json') })), code('PRIVATE_PATH'));
});

test('archive gate receives the exact private manifest and source environment twice, including before POST', async () => {
  const h = harness();
  const checks = [];
  const result = await runRollback(config(), { ...h.deps, apply: true,
    verifyArchive: async (path, environment) => {
      checks.push({ path, environment, requestsBeforeGate: h.calls.length });
      return { releaseReady: true, id: 'm15-fixture' };
    } });
  assert.equal(result.status, 'applied');
  assert.equal(result.archiveVerified, true);
  assert.equal(checks.length, 2);
  assert.equal(checks[0].requestsBeforeGate, 0);
  assert.equal(checks[1].requestsBeforeGate, 5);
  for (const check of checks) {
    assert.equal(check.path, baseConfig.backupManifestFile);
    assert.equal(check.environment, 'staging');
  }
});

test('archive becoming corrupt before POST cannot be bypassed by earlier good verification', async () => {
  const h = harness();
  let checks = 0;
  await assert.rejects(runRollback(config(), { ...h.deps, apply: true,
    verifyArchive: async () => {
      if (++checks === 2) throw new Error('checksum failed');
      return { releaseReady: true, id: 'm15-fixture' };
    } }), code('BACKUP_ARCHIVE'));
  assert.equal(checks, 2);
  assert.equal(h.calls.some((call) => call.method === 'POST'), false);
});

test('local backup cannot apply a staging alias rollback or access locks, files, credentials or HTTP', async () => {
  const h = harness({ backupChanges: { sourceEnvironment: 'local' } });
  let archiveReads = 0, statusReads = 0, lockCalls = 0;
  await assert.rejects(runRollback(config({ environment: 'local' }), { ...h.deps, apply: true,
    verifyArchive: async () => { archiveReads++; throw new Error('must not access archive'); },
    readBackupStatus: async () => { statusReads++; throw new Error('must not access status'); },
    withLock: async () => { lockCalls++; throw new Error('must not lock'); },
  }), code('APPLY_STAGING_ONLY'));
  assert.equal(archiveReads, 0);
  assert.equal(statusReads, 0);
  assert.equal(lockCalls, 0);
  assert.equal(h.calls.length, 0);
  assert.equal(h.tokenReads, 0);
});

for (const [name, changes, expected] of [
  ['missing counter', { tableCount: undefined }, 'BACKUP_SCHEMA'],
  ['negative size', { sizeBytes: -1 }, 'BACKUP_SCHEMA'],
  ['empty archive', { sizeBytes: 0 }, 'BACKUP_SCHEMA'],
  ['unsafe count', { filesCount: Number.MAX_SAFE_INTEGER + 1 }, 'BACKUP_SCHEMA'],
  ['invalid ID', { id: '../run' }, 'BACKUP_SCHEMA'],
  ['future start', { createdAt: new Date(NOW + 1).toISOString() }, 'BACKUP_FUTURE'],
  ['future restore', { restoredAt: new Date(NOW + 1).toISOString() }, 'BACKUP_FUTURE'],
  ['missing restore time', { restoredAt: null }, 'BACKUP_TIMESTAMP'],
  ['restore outside interval', { restoredAt: new Date(NOW - 120_000).toISOString() }, 'BACKUP_TIMESTAMP'],
  ['inconsistent duration', { createdAt: new Date(NOW - 120_000).toISOString() }, 'BACKUP_DURATION'],
  ['old start despite recent finish', { createdAt: new Date(NOW - 3_600_001).toISOString() }, 'BACKUP_DURATION'],
]) {
  test(`strict public backup schema rejects ${name} without HTTP`, async () => {
    const h = harness({ backupChanges: changes });
    await assert.rejects(runRollback(config(), { ...h.deps, apply: true }), code(expected));
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  });
}

for (const stage of ['fetch', 'body']) {
  test(`each API ${stage} is bounded at 30 seconds, including a fetch stub ignoring abort`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = harness();
    let signal;
    const pending = runRollback(config(), { ...h.deps, apply: true,
      fetchImpl: async (_url, init) => {
        signal = init.signal;
        if (stage === 'fetch') return new Promise(() => {});
        return { ok: true, json: () => new Promise(() => {}) };
      } });
    const rejected = assert.rejects(pending, code('API_TIMEOUT'));
    await new Promise(setImmediate);
    assert.ok(signal instanceof AbortSignal);
    t.mock.timers.tick(29_999);
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(1);
    await rejected;
    assert.equal(signal.aborted, true);
  });
}

test('CLI default archive adapter calls real backup gate and refuses a missing manifest before HTTP', async () => {
  const manifestFile = join(privateRoot, 'm15-fixture', 'missing-private-manifest.json');
  const path = await cliFixture('real-gate-config', { backupManifestFile: manifestFile });
  const h = harness();
  const deps = { ...h.deps };
  delete deps.verifyArchive;
  let output = '';
  assert.equal(await runCli(['--config', path, '--apply'], { ...deps,
    stdout: (text) => { output += text; } }), 1);
  assert.equal(JSON.parse(output).code, 'BACKUP_ARCHIVE');
  assert.equal(h.calls.length, 0);
  assert.equal(h.tokenReads, 0);
  assert.equal(output.includes(manifestFile), false);
  assert.equal(output.includes(FAKE_ACCESS), false);
});

test('CLI uncertain readback error reports mutationAttempted without claiming a verified mutation', async () => {
  const path = await cliFixture('uncertain-readback');
  const h = harness({ aliases: ['dpl_Current', 'dpl_Current', 'dpl_Current'] });
  let output = '';
  assert.equal(await runCli(['--config', path, '--apply'], { ...h.deps,
    stdout: (text) => { output += text; } }), 1);
  const result = JSON.parse(output);
  assert.equal(result.code, 'ALIAS_READBACK');
  assert.equal(result.mutationAttempted, true);
  assert.equal(result.mutationPerformed, false);
  assert.equal(result.aliasVerified, false);
  assert.equal(output.includes(FAKE_ACCESS), false);
  assert.equal(h.calls.filter((call) => call.method === 'POST').length, 1);
});

test('a private report failure after verified apply does not erase the mutation fact', async () => {
  const path = await cliFixture('report-failed-after-apply');
  const h = harness();
  let output = '';
  assert.equal(await runCli(['--config', path, '--apply'], { ...h.deps,
    persistResult: async () => { throw new RollbackError('OUTPUT_FAILED'); },
    stdout: (text) => { output += text; } }), 1);
  const result = JSON.parse(output);
  assert.equal(result.code, 'OUTPUT_FAILED');
  assert.equal(result.mutationAttempted, true);
  assert.equal(result.mutationPerformed, true);
  assert.equal(output.includes(FAKE_ACCESS), false);
});

test('CLI config-example is safe JSON and neither needs credentials nor accesses HTTP', () => {
  const result = spawnSync(process.execPath, [SCRIPT, '--config-example'], { encoding: 'utf8', env: {}, timeout: 5000 });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const example = JSON.parse(result.stdout);
  assert.equal(example.domain, STAGING_DOMAIN);
  assert.equal(example.environment, 'staging');
  assert.ok(example.backupStatusFile.endsWith('/m15-backup-id/public-status.json'));
  assert.ok(example.backupManifestFile.endsWith('/m15-backup-id/private-manifest.json'));
  assert.equal('token' in example, false);
  assert.equal(result.stdout.includes('Authorization'), false);
  assert.ok(validateConfig(example));
});

test('private loader rejects symlink parents and insecure writable ancestors before HTTP', async () => {
  const actual = join(privateRoot, 'actual-parent');
  const linked = join(privateRoot, 'linked-parent');
  const insecure = join(privateRoot, 'insecure-parent');
  await mkdir(actual, { mode: 0o700 });
  await symlink(actual, linked);
  await mkdir(insecure, { mode: 0o700 });
  await chmod(insecure, 0o777);
  await writeFile(join(actual, 'config.json'), JSON.stringify(config()), { mode: 0o600 });
  await writeFile(join(insecure, 'config.json'), JSON.stringify(config()), { mode: 0o600 });
  for (const [path, expected] of [[join(linked, 'config.json'), 'PRIVATE_FILE'], [join(insecure, 'config.json'), 'PRIVATE_MODE']]) {
    const h = harness();
    let output = '';
    assert.equal(await runCli(['--config', path], { ...h.deps, stdout: (text) => { output += text; } }), 1);
    assert.equal(JSON.parse(output).code, expected);
    assert.equal(h.calls.length, 0);
    assert.equal(h.tokenReads, 0);
  }
});
