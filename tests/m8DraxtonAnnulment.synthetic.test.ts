/**
 * Fixtures sintéticos únicamente: PostgreSQL 16 local efímero, sin .env, ISP ni BD real.
 * Verifica el SQL de producción sin relajarlo ni saltarlo.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
const { Client } = createRequire(import.meta.url)('pg');
const bin = '/usr/lib/postgresql/16/bin';
const sql = readFileSync(new URL('../scripts/m8/20261229-draxton24-anulacion-production.sql', import.meta.url), 'utf8');
const target = '509a720a-8ad7-47f0-b23c-23064ca1424e';
const good = '8f9629f1-ad15-4401-9d42-f9ef67bdcd92';
const sha = '0123456789abcdef0123456789abcdef01234567';

async function freePort() {
  const s = createServer();
  await new Promise<void>((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  const p = (s.address() as any).port;
  await new Promise<void>((resolve, reject) => s.close(e => e ? reject(e) : resolve()));
  return p;
}
function expectError(error: any, text: string) {
  assert.match(String(error?.message ?? error), new RegExp(text));
}

async function fixture(c: any) {
  await c.query(`
    CREATE TABLE usuarios_admin(id integer PRIMARY KEY, rol text NOT NULL, activo boolean NOT NULL);
    CREATE TABLE facturas_emitidas(
      id text PRIMARY KEY, cliente text NOT NULL, cif text NOT NULL, num_factura text NOT NULL, serie text, fecha timestamp NOT NULL,
      fecha_vencimiento timestamp,
      base double precision NOT NULL, total double precision NOT NULL, estado text NOT NULL,
      origen_sistema text, id_externo text UNIQUE, factura_isp_id integer, importe_cobrado double precision NOT NULL,
      fecha_cobro timestamp, forma_cobro text, created_at timestamp NOT NULL, updated_at timestamp NOT NULL,
      concepto text, datos_extra jsonb NOT NULL DEFAULT '{}'::jsonb);
    CREATE TABLE rentabilidad_auditoria(
      id text PRIMARY KEY, usuario_id integer NOT NULL, accion text NOT NULL, factura_emitida_id text NOT NULL,
      fuente_id text NOT NULL, tipo_fuente text NOT NULL, datos jsonb NOT NULL, created_at timestamp NOT NULL DEFAULT now());
    CREATE TABLE documentos_conciliables(id uuid PRIMARY KEY, factura_emitida_id text);
    CREATE TABLE vinculos_movimiento_documento(id uuid PRIMARY KEY, documento_conciliable_id uuid);
    CREATE TABLE movimientos_bancarios(id text PRIMARY KEY, factura_emitida_id text);
    CREATE TABLE confirming_lineas(id uuid PRIMARY KEY, factura_emitida_id text);
    CREATE TABLE lineas_liquidacion_confirming(id uuid PRIMARY KEY, factura_emitida_id text);
    INSERT INTO usuarios_admin VALUES (3, 'SUPER_ADMIN', true), (4, 'SUPER_ADMIN', false), (5, 'GERENTE', true);
    INSERT INTO facturas_emitidas VALUES
      ('${target}', 'DRAXTON POWERTRAIN & CHASSIS, S.L.', 'B62926118', 'DRAX26/24', 'DRAX', '2026-04-25', NULL, 3027.07, 3662.75, 'EMITIDA', 'ISPGestion', '52321', NULL, 0, NULL, NULL, '2026-06-26 14:39:51.659', '2026-06-26 14:39:51.659', 'duplicada', '{"sentinel":"target"}'),
      ('${good}', 'DRAXTON POWERTRAIN & CHASSIS, S.L.', 'B62926118', 'DRAX26/24', 'DRAX', '2026-04-25', NULL, 3164.07, 3828.52, 'COBRADA', 'ISPGestion', '52325', NULL, 3828.52, NULL, 'Confirming', '2026-07-14 21:47:15.351', '2026-10-22 14:42:07.133', 'buena', '{"sentinel":"good"}'),
      ('FI-OTHER', 'OTRO', 'X00000000', 'X/1', 'X', '2026-01-01', NULL, 1, 1.21, 'EMITIDA', 'Manual', 'OTHER', NULL, 0, NULL, NULL, '2026-01-01', '2026-01-01', 'otra', '{"sentinel":"other"}');
  `);
}
async function run(c: any, actor = '3', release = sha) {
  await c.query(`SET m8.audit_actor_id = '${actor}'`);
  if (release === null as any) await c.query('RESET m8.release_sha');
  else await c.query(`SET m8.release_sha = '${release}'`);
  return c.query(sql);
}

test('M8 DRAX24 SQL sintético: anula una vez, audita una vez, segundo pase no escribe', async () => {
  assert.ok(readFileSync(new URL('../scripts/m8/20261229-draxton24-anulacion-production.sql', import.meta.url), 'utf8').includes('SERIALIZABLE'));
  assert.ok(require('node:fs').existsSync(join(bin, 'initdb')), 'PG16 local obligatorio; no SKIP');
  const root = mkdtempSync(join(tmpdir(), 'm8-drax24-sql-')); const data = join(root, 'data'); const port = await freePort();
  let started = false; let c: any;
  try {
    execFileSync(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '-E', 'UTF8']);
    execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${root}`, '-w', 'start']); started = true;
    c = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres' }); await c.connect();
    await c.query('CREATE DATABASE railway'); await c.end();
    c = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'railway' }); await c.connect(); await fixture(c);
    const beforeGood = (await c.query('SELECT row_to_json(f) row FROM facturas_emitidas f WHERE id=$1', [good])).rows[0].row;
    const beforeTargetPhysical = (await c.query('SELECT ctid, xmin FROM facturas_emitidas WHERE id=$1', [target])).rows[0];
    await run(c);
    let row = (await c.query('SELECT estado, id_externo, importe_cobrado, fecha_cobro, forma_cobro, datos_extra, updated_at FROM facturas_emitidas WHERE id=$1', [target])).rows[0];
    assert.equal(row.estado, 'ANULADA'); assert.equal(row.id_externo, '52321'); assert.equal(row.importe_cobrado, 0); assert.equal(row.fecha_cobro, null); assert.equal(row.forma_cobro, null);
    assert.notEqual(row.updated_at.toISOString(), '2026-06-26T14:39:51.659Z', 'La anulación se fecha ahora, no se retrodata al alta original');
    assert.deepEqual((await c.query('SELECT row_to_json(f) row FROM facturas_emitidas f WHERE id=$1', [good])).rows[0].row, beforeGood);
    assert.equal((await c.query('SELECT count(*)::int n FROM rentabilidad_auditoria')).rows[0].n, 1);
    const audit = (await c.query('SELECT datos, usuario_id, accion, factura_emitida_id, fuente_id FROM rentabilidad_auditoria')).rows[0];
    assert.equal(audit.usuario_id, 3); assert.equal(audit.accion, 'M8_DRAX24_ANULACION'); assert.equal(audit.factura_emitida_id, target); assert.equal(audit.fuente_id, '52325');
    assert.equal(audit.datos.target_id, target); assert.equal(audit.datos.action, 'ANULAR');
    const afterTargetPhysical = (await c.query('SELECT ctid, xmin FROM facturas_emitidas WHERE id=$1', [target])).rows[0];
    assert.notDeepEqual(afterTargetPhysical, beforeTargetPhysical);
    const auditDatos = audit.datos;
    await c.query(`UPDATE rentabilidad_auditoria SET datos = jsonb_set(datos, '{postimage,concepto}', '"ALTERADA"') WHERE id='m8-drax24-annul-20261229'`);
    await assert.rejects(run(c), e => (expectError(e, 'AUDIT_CONFLICT'), true)); await c.query('ROLLBACK').catch(() => {});
    await c.query('UPDATE rentabilidad_auditoria SET datos=$1 WHERE id=\'m8-drax24-annul-20261229\'', [auditDatos]);
    await run(c);
    assert.equal((await c.query('SELECT count(*)::int n FROM rentabilidad_auditoria')).rows[0].n, 1);
    assert.equal((await c.query('SELECT estado FROM facturas_emitidas WHERE id=$1', [target])).rows[0].estado, 'ANULADA');
    assert.deepEqual((await c.query('SELECT ctid, xmin FROM facturas_emitidas WHERE id=$1', [target])).rows[0], afterTargetPhysical);
    writeFileSync('/tmp/m8-drax24-sql-pass.log', 'PASS success=1 audit=1 idempotent_second_pass=0_writes invariants=preserved\n');
  } finally { if (c) await c.end(); if (started) execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']); rmSync(root, { recursive: true, force: true }); }
});

test('M8 DRAX24 SQL sintético: rechaza actor/SHA/destino/enlace/CAS y revierte todo', async () => {
  const root = mkdtempSync(join(tmpdir(), 'm8-drax24-sql-')); const data = join(root, 'data'); const port = await freePort(); let started = false; let c: any;
  try {
    execFileSync(join(bin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-locale', '-E', 'UTF8']);
    execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -k ${root}`, '-w', 'start']); started = true;
    c = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres' }); await c.connect(); await c.query('CREATE DATABASE railway');
    const wrong = c; await assert.rejects(async () => { await wrong.query(`SET m8.audit_actor_id='3'; SET m8.release_sha='${sha}'; ${sql}`); }, e => (expectError(e, 'M8_DRAX24_DESTINATION_REQUIRED'), true)); await wrong.end();
    c = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'railway' }); await c.connect(); await fixture(c);
    await assert.rejects(run(c, '4'), e => (expectError(e, 'NOT_ACTIVE_SUPER_ADMIN'), true)); await c.query('ROLLBACK').catch(() => {});
    await assert.rejects(run(c, '5'), e => (expectError(e, 'NOT_ACTIVE_SUPER_ADMIN'), true)); await c.query('ROLLBACK').catch(() => {});
    await assert.rejects(run(c, '3', null as any), e => (expectError(e, 'RELEASE_SHA_GUC_REQUIRED'), true)); await c.query('ROLLBACK').catch(() => {});
    await c.query("INSERT INTO documentos_conciliables VALUES ('00000000-0000-0000-0000-000000000001',$1)", [target]);
    await assert.rejects(run(c), e => (expectError(e, 'B4_WRAPPER_PRESENT'), true)); await c.query('ROLLBACK').catch(() => {});
    await c.query('DELETE FROM documentos_conciliables');
    await c.query("UPDATE facturas_emitidas SET base=3027.08 WHERE id=$1", [target]);
    await assert.rejects(run(c), e => (expectError(e, 'CAS_FAILED'), true)); await c.query('ROLLBACK').catch(() => {});
    await c.query('UPDATE facturas_emitidas SET base=3027.07 WHERE id=$1', [target]);
    await c.query(`CREATE FUNCTION mutate_good() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE facturas_emitidas SET concepto='MUTATED' WHERE id='${good}'; RETURN NEW; END $$`);
    await c.query(`CREATE TRIGGER mutate_good_before BEFORE UPDATE ON facturas_emitidas FOR EACH ROW WHEN (OLD.id='${target}') EXECUTE FUNCTION mutate_good()`);
    await assert.rejects(run(c), e => (expectError(e, 'GOOD_MUTATED'), true)); await c.query('ROLLBACK').catch(() => {});
    assert.equal((await c.query('SELECT estado FROM facturas_emitidas WHERE id=$1', [target])).rows[0].estado, 'EMITIDA');
    assert.equal((await c.query('SELECT concepto FROM facturas_emitidas WHERE id=$1', [good])).rows[0].concepto, 'buena');
    writeFileSync('/tmp/m8-drax24-sql-guards.log', 'PASS actor_invalid=blocked inactive=blocked sha_missing=blocked destination_wrong=blocked b4_link=blocked cas_drift=blocked\n');
  } finally { if (c) await c.end(); if (started) execFileSync(join(bin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop']); rmSync(root, { recursive: true, force: true }); }
});
