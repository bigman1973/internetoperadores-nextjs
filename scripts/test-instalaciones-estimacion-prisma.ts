import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** No PrismaClient is constructed: the real module instruments this terminal-only sink.
 * No request/session override, connection, environment file or SQL execution exists. */
const middleware: any[] = [], delivered: any[] = [];
const sink: any = {
  $use(fn: any) { middleware.push(fn); },
  async $transaction(callback: any) { return callback(tx); },
};
async function dispatch(action: string, args: unknown[]) {
  let index = 0;
  const next = async (params: any): Promise<any> => index < middleware.length
    ? middleware[index++](params, next)
    : (delivered.push(params), 1);
  return next({ action, args, runInTransaction: true });
}
const tx: any = {
  $executeRawUnsafe: (...args: any[]) => dispatch('executeRaw', args),
  $queryRawUnsafe: (...args: any[]) => dispatch('queryRaw', args),
};
(globalThis as any).prisma = sink;
const actual = import('../lib/prisma');
function insertFrom(path: string) {
  const source = readFileSync(path, 'utf8');
  const match = source.match(/\$executeRawUnsafe\("(INSERT INTO rentabilidad_instalaciones_versiones[^"\n]+)"/);
  assert.ok(match, 'Use the exact production INSERT, not a substitute SQL template');
  return match[1];
}

test('real lib/prisma singleton middleware: both exact exclusive installation INSERTs pass ISP guard without exceptions', async () => {
  const core = await actual;
  assert.equal(core.prisma, sink);
  assert.equal(middleware.length, 1);
  for (const [path, key] of [
    ['lib/rentabilidad/instalaciones-estimacion-store.ts', 'installation-estimates:config:v1'],
    ['lib/rentabilidad/instalaciones-native-base-store.ts', 'inst-native-base:factura:1'],
  ]) {
    const sql = insertFrom(path);
    assert.equal(core.classifyPrisma5RawSqlStatement([sql]), 'mutating');
    const before = delivered.length;
    await sink.$transaction(async (transaction: any) => {
      assert.equal(core.currentImpersonationTransactionClient(), transaction);
      await transaction.$executeRawUnsafe(sql, 'synthetic-id', key, 1, 'a'.repeat(64), '{}', 3);
    });
    assert.equal(delivered.length, before + 1);
    assert.equal(delivered.at(-1).args[0], sql);
  }
  assert.equal(core.currentImpersonationTransactionClient(), null);
});

test('real installed ISP raw guard still rejects source writes, mixed CTE, malformed/multiple SQL', async () => {
  await actual;
  for (const sql of [
    'INSERT INTO facturas (id,total) VALUES ($1,$2)',
    'UPDATE facturas_emitidas SET base=$1 WHERE id=$2',
    'DELETE FROM facturas WHERE id=$1',
    'WITH x AS (DELETE FROM facturas RETURNING id) INSERT INTO rentabilidad_versiones(id) SELECT id FROM x',
    'INSERT INTO rentabilidad_versiones(id) VALUES ($1); DELETE FROM facturas',
    'INSERT /* opaque */ INTO rentabilidad_versiones(id) VALUES ($1)',
  ]) {
    const before = delivered.length;
    await assert.rejects(() => sink.$transaction((transaction: any) => transaction.$executeRawUnsafe(sql)), /ISP_ORIGEN_NO_EDITABLE/, sql);
    assert.equal(delivered.length, before);
  }
});

test('real impersonation guard denies invalid signed context before reference INSERT; no bypass via table', async () => {
  const core = await actual;
  for (const path of ['lib/rentabilidad/instalaciones-estimacion-store.ts', 'lib/rentabilidad/instalaciones-native-base-store.ts']) {
    let called = false;
    await assert.rejects(() => core.guardPrismaImpersonationMutation(
      { action: 'executeRaw', args: [insertFrom(path)] },
      async () => { called = true; return 1; },
      { requestContext: { status: 'invalid' }, transaction: tx },
    ), /IMPERSONATION_WRITE_CONTEXT_INVALID/);
    assert.equal(called, false);
  }
});
