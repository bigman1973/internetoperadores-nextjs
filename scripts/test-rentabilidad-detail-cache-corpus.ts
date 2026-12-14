import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { projectPublicDetailReport, sealDetailReport, detailCacheReport } from '../lib/rentabilidad/detail-cache';
import { sourceHash } from '../lib/rentabilidad/types';
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
/** Explicit corpus path only. Transport evidence is NOT twelve-month legacy or
 * financial-policy parity. Never reads an env file, connection, user or session. */
function verifyCorpus(file: string) {
  assert.ok(file.startsWith('/'), 'EXPLICIT_PRIVATE_CORPUS_REQUIRED');
  const corpus = JSON.parse(fs.readFileSync(file, 'utf8'));
  let sourceReports: any[];
  if (Array.isArray(corpus) || Array.isArray(corpus.reports)) {
    sourceReports = Array.isArray(corpus) ? corpus : corpus.reports;
    assert.ok(sourceReports.length >= 12, 'REAL_TWELVE_FULL_REPORT_CORPUS_REQUIRED');
  } else {
    assert.equal(corpus.sourceWrites, 0);
    assert.equal(corpus.cacheWrites, 0);
    assert.ok(corpus.input?.report && Array.isArray(corpus.publishedSnapshots), 'REAL_TRANSPORT_CORPUS_REQUIRED');
    sourceReports = [corpus.input.report, ...corpus.publishedSnapshots.map((s: any) => s.payload)];
  }
  const head = { revision: '1', id: '00000000-0000-4000-8000-000000000001', version: 1, hash: 'a'.repeat(64) };
  const results = [];
  for (const raw of sourceReports) {
    const before = sourceHash(raw), report = projectPublicDetailReport(raw);
    if (raw.businessBlocks?.engine && raw.businessBlocks.engine !== BUSINESS_BLOCKS_ENGINE) {
      assert.throws(() => sealDetailReport(raw, { environment: 'PRODUCTION', period: raw.period, mode: raw.mode ?? 'real', head, sourcePin: 'b'.repeat(64), preparedAt: '2026-12-06T14:00:00.000Z' }));
      assert.equal(sourceHash(projectPublicDetailReport(JSON.parse(JSON.stringify(report)))), sourceHash(report));
      assert.equal(sourceHash(raw), before);
      results.push({ period: raw.period, bytes: Buffer.byteLength(JSON.stringify(report)), reportHash: sourceHash(report), historicalEngineRejected: true, exactTransport: true });
      continue;
    }
    const sealed = sealDetailReport(raw, { environment: 'PRODUCTION', period: raw.period, mode: raw.mode ?? 'real', head, sourcePin: 'b'.repeat(64), preparedAt: '2026-12-06T14:00:00.000Z' });
    assert.equal(sourceHash(detailCacheReport(JSON.parse(JSON.stringify(sealed)))), sourceHash(report));
    assert.equal(sourceHash(raw), before);
    for (const k of ['summary', 'clients', 'products', 'comparison']) {
      // Compare the same public redaction; hashes-only failures never print private rows.
      if (Object.prototype.hasOwnProperty.call(raw, k)) assert.equal(sourceHash(report[k]), sourceHash(projectPublicDetailReport({ [k]: raw[k] })[k]), `${raw.period}:${k}:public transport mismatch`);
    }
    results.push({ period: raw.period, clients: report.clients?.length, products: report.products?.length, bytes: Buffer.byteLength(JSON.stringify(report)), reportHash: sourceHash(report), exactTransport: true });
  }
  assert.ok(results.length > 0, 'REAL_CORPUS_EMPTY');
  return { verified: 'REAL_CORPUS_TRANSPORT_ONLY_NOT_ANNUAL_LEGACY', sourceWrites: 0, cacheWrites: 0, rows: results };
}
const args = process.argv.slice(2);
if (process.env.NODE_TEST_CONTEXT && args.length === 0) {
  test('explicit REAL private corpus preserves public transport and source hashes without DB/writes', () => {
    const file = process.env.RENTABILIDAD_DETAIL_CACHE_CORPUS;
    assert.ok(file?.startsWith('/'), 'EXPLICIT_PRIVATE_CORPUS_REQUIRED');
    const result = verifyCorpus(file!);
    assert.equal(result.sourceWrites, 0); assert.equal(result.cacheWrites, 0);
    console.log('REAL_DETAIL_CACHE_CORPUS_TRANSPORT_VERIFIED', result.rows.length);
  });
  test('corpus verifier rejects relative or absent paths before reading', () => {
    for (const file of ['', 'relative.json']) assert.throws(() => verifyCorpus(file), /EXPLICIT_PRIVATE_CORPUS_REQUIRED/);
  });
} else {
  if (args.length !== 1 || !args[0].startsWith('/')) throw Error('EXPLICIT_PRIVATE_CORPUS_REQUIRED');
  console.log(JSON.stringify(verifyCorpus(args[0])));
}
