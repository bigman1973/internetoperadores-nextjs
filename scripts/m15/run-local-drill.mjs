#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { userInfo } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { BIN, Deadline, runProcess, atomicJSON, fail, errorCode, terminateGroup } from './core.mjs';
import { connectClient, query, gate } from './backup.mjs';

const FIXTURE = `
CREATE SCHEMA alpha;
CREATE SCHEMA beta;
CREATE SCHEMA "datos_ñ";
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE SEQUENCE alpha.record_seq INCREMENT BY 3 START WITH 101 CACHE 1;
CREATE SEQUENCE beta.not_called_seq INCREMENT BY 7 MINVALUE -100 START WITH 14 CACHE 1 CYCLE;
SELECT setval('beta.not_called_seq', 777, false);
CREATE TABLE alpha.reference (id bigint PRIMARY KEY DEFAULT nextval('alpha.record_seq'), label text NOT NULL UNIQUE, CHECK(length(label)>0));
ALTER SEQUENCE alpha.record_seq OWNED BY alpha.reference.id;
INSERT INTO alpha.reference(label) SELECT 'referencia-sintética-' || g FROM generate_series(1,100) g;
CREATE TABLE alpha.events (id integer NOT NULL, bucket integer NOT NULL, label text NOT NULL,
  reference_id bigint REFERENCES alpha.reference(id), PRIMARY KEY(bucket,id)) PARTITION BY RANGE(bucket);
CREATE TABLE alpha.events_low PARTITION OF alpha.events FOR VALUES FROM (1) TO (5001);
CREATE TABLE alpha.events_high PARTITION OF alpha.events FOR VALUES FROM (5001) TO (10001);
INSERT INTO alpha.events SELECT g,g,'sintético ñ 漢字 ' || g,101 FROM generate_series(1,10000) g;
CREATE TABLE beta.checks (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, event_id integer NOT NULL CHECK(event_id>0), payload bytea NOT NULL);
INSERT INTO beta.checks(event_id,payload) SELECT g,decode('00ff10','hex') FROM generate_series(1,20) g;
CREATE TABLE "datos_ñ"."muestras_合成" (id integer PRIMARY KEY, value text NOT NULL, enabled boolean DEFAULT true);
INSERT INTO "datos_ñ"."muestras_合成" VALUES (1,'Sólo fixture: ningún usuario real'),(2,'línea\\nUnicode ✅');
CREATE VIEW beta.event_view AS SELECT id,label FROM alpha.events WHERE id<10;
CREATE MATERIALIZED VIEW beta.summary AS SELECT count(*) AS total, min(id) AS minimum, max(id) AS maximum FROM alpha.events;
CREATE FUNCTION alpha.double_value(x integer) RETURNS integer LANGUAGE sql IMMUTABLE AS 'SELECT x * 2';
SELECT lo_from_bytea(0,decode(repeat('00ffab',450000),'hex'));
SELECT lo_from_bytea(0,''::bytea);
`;
export async function stopServer(server) {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const stopped = once(server, 'close');
  try { process.kill(-server.pid, 'SIGINT'); } catch {}
  const timer = setTimeout(() => { try { process.kill(-server.pid, 'SIGKILL'); } catch {} }, 5000);
  try { await stopped; } finally { clearTimeout(timer); }
}
export async function runLocalDrill() {
  if (process.getuid() === 0 || userInfo().username !== 'ubuntu') fail('DRILL_REQUIRES_CURRENT_UBUNTU_USER');
  process.umask(0o077);
  const startedAt = Date.now(), deadline = new Deadline(600_000, startedAt);
  const root = await fs.mkdtemp('/tmp/m15-drill-');
  const data = path.join(root, 'pgdata'), socket = path.join(root, 'socket'), evidence = path.join(root, 'evidence');
  const configFile = path.join(root, 'config.json'), markerFile = path.join(root, 'cluster.json');
  const port = 55417; // Unix sockets are unique per fresh root; no TCP port is bound.
  let server, admin, logfile, status, failure;
  try {
    await fs.mkdir(socket, { mode: 0o700 }); await fs.mkdir(evidence, { mode: 0o700 });
    await runProcess(path.join(BIN, 'initdb'), ['-D', data, '--username=ubuntu', '--auth-local=trust', '--auth-host=reject', '--encoding=UTF8', '--locale=C.UTF-8', '--no-instructions'], { deadline, env: { PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, code: 'INITDB_FAILED' });
    logfile = await fs.open(path.join(root, 'postgres.log'), 'wx', 0o600);
    server = spawn(path.join(BIN, 'postgres'), ['-D', data, '-c', 'listen_addresses=', '-c', `unix_socket_directories=${socket}`, '-c', `port=${port}`, '-c', 'unix_socket_permissions=0700', '-c', 'max_connections=20', '-c', 'shared_buffers=32MB'], {
      detached: true, shell: false, env: { PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, stdio: ['ignore', logfile.fd, logfile.fd],
    });
    server.on('error', () => {}); deadline.children.add(server);
    const connection = { host: socket, port, user: 'ubuntu', database: 'postgres', password: '', ssl: false };
    for (let attempt = 0; attempt < 200; attempt++) {
      deadline.remaining();
      if (server.exitCode !== null || server.signalCode !== null) fail('ISOLATED_SERVER_FAILED');
      if (await fs.lstat(path.join(socket, `.s.PGSQL.${port}`)).then(() => true).catch(() => false)) {
        try { admin = await connectClient(connection, deadline); break; } catch {}
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!admin) fail('ISOLATED_SERVER_START_TIMEOUT');
    const { rows: [cluster] } = await query(admin, `SELECT system_identifier::text AS id FROM pg_control_system()`, [], deadline);
    await atomicJSON(markerFile, { schema: 'io.m15.isolated-cluster.v1', dataDirectory: data, socketDirectory: socket, port, user: 'ubuntu', systemIdentifier: cluster.id, createdAt: new Date().toISOString() });
    await query(admin, 'CREATE DATABASE m15_fixture TEMPLATE template0', [], deadline);
    await admin.end(); deadline.clients.delete(admin); admin = null;
    const fixture = await connectClient({ ...connection, database: 'm15_fixture' }, deadline);
    try { await query(fixture, FIXTURE, [], deadline); } finally { await fixture.end(); deadline.clients.delete(fixture); }
    const config = { sourceEnvironment: 'local', expectedDatabase: 'm15_fixture', expectedUser: 'ubuntu', outputDir: evidence, jobs: 2, restoreDrill: true, restoreSocketDir: socket, restoreDataDirectory: data, restoreClusterMarker: markerFile, restorePort: port, restoreExpectedUser: 'ubuntu' };
    await atomicJSON(configFile, config);
    const sourceURL = `postgresql://ubuntu@localhost/m15_fixture?host=${encodeURIComponent(socket)}&port=${port}&sslmode=disable`;
    const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'backup.mjs');
    const result = await runProcess(process.execPath, [cli, '--config', configFile], { deadline, env: { PATH: `${BIN}:/usr/bin:/bin`, LANG: 'C.UTF-8', M15_SOURCE_DATABASE_URL: sourceURL }, code: 'LOCAL_BACKUP_FAILED' });
    try { status = JSON.parse(result); } catch { fail('INVALID_DRILL_STATUS'); }
    if (!status.releaseReady || status.sourceEnvironment !== 'local') fail('LOCAL_DRILL_NOT_VERIFIED');
    await gate(path.join(evidence, status.id, 'private-manifest.json'), 'local', undefined, { deadline });
    await atomicJSON(path.join(root, 'drill-result.json'), { schema: 'io.m15.local-drill.v1', scope: 'synthetic-isolated-local-only-not-a-production-release', publicStatus: status });
  } catch (e) {
    failure = deadline.expired ? 'TOTAL_TIMEOUT' : errorCode(e);
    await atomicJSON(path.join(root, 'drill-failure.json'), { schema: 'io.m15.local-drill-failure.v1', errorCode: failure, createdAt: new Date().toISOString() }).catch(() => {});
  } finally {
    if (admin) { admin.connection?.stream?.destroy(); deadline.clients.delete(admin); }
    await stopServer(server); if (server) deadline.children.delete(server);
    if (logfile) { await logfile.sync().catch(() => {}); await logfile.close(); }
    deadline.dispose();
  }
  return { root, configFile, evidence, status: status || null, errorCode: failure || null };
}
export async function main(args = process.argv.slice(2)) {
  if (args[0] === '--help' && args.length === 1) { console.log('node scripts/m15/run-local-drill.mjs\nCrea únicamente cluster PG17 nuevo /tmp/m15-drill-*, socket Unix sin TCP, fixture sintética ~10k filas y LOs. Ejecuta backup+restore nuevos y gate; detiene PostgreSQL en finally, nunca borra evidencia. No requiere URL, secretos ni DB existente. Resultado solo local: NO aprobación ni publicación de staging/production.'); return 0; }
  if (args.length) { console.error('INVALID_CLI_USAGE'); return 2; }
  try { const result = await runLocalDrill(); console.log(JSON.stringify(result)); return result.errorCode ? 1 : 0; }
  catch (e) { console.error(errorCode(e)); return 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = await main();
