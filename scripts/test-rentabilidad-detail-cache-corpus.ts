import assert from 'node:assert/strict';
import fs from 'node:fs';
import { projectPublicDetailReport, sealDetailReport, detailCacheReport } from '../lib/rentabilidad/detail-cache';
import { sourceHash } from '../lib/rentabilidad/types';
import { BUSINESS_BLOCKS_ENGINE } from '../lib/rentabilidad/bloques';
/** Explicit corpus path only. Transport evidence is NOT twelve-month legacy or
 * financial-policy parity. Never reads an env file, connection, user or session. */
const arg=process.argv.slice(2);
if(arg.length!==1||!arg[0].startsWith('/'))throw Error('EXPLICIT_PRIVATE_CORPUS_REQUIRED');
const corpus=JSON.parse(fs.readFileSync(arg[0],'utf8'));
assert.equal(corpus.sourceWrites,0);assert.equal(corpus.cacheWrites,0);
const sourceReports=[corpus.input.report,...corpus.publishedSnapshots.map((s:any)=>s.payload)];
const head={revision:'1',id:'00000000-0000-4000-8000-000000000001',version:1,hash:'a'.repeat(64)};
const results=[];
for(const raw of sourceReports) {
 const before=JSON.stringify(raw),report=projectPublicDetailReport(raw);
 if(raw.businessBlocks?.engine&&raw.businessBlocks.engine!==BUSINESS_BLOCKS_ENGINE) {
  assert.throws(()=>sealDetailReport(raw,{environment:'PRODUCTION',period:raw.period,mode:raw.mode??'real',head,sourcePin:'b'.repeat(64),preparedAt:'2026-12-06T14:00:00.000Z'}));
  assert.deepEqual(projectPublicDetailReport(JSON.parse(JSON.stringify(report))),report);
  assert.equal(JSON.stringify(raw),before);
  results.push({period:raw.period,bytes:Buffer.byteLength(JSON.stringify(report)),reportHash:sourceHash(report),historicalEngineRejected:true,exactTransport:true});
  continue;
 }
 const sealed=sealDetailReport(raw,{environment:'PRODUCTION',period:raw.period,mode:raw.mode??'real',head,sourcePin:'b'.repeat(64),preparedAt:'2026-12-06T14:00:00.000Z'});
 assert.deepEqual(detailCacheReport(JSON.parse(JSON.stringify(sealed))),report);
 assert.equal(JSON.stringify(raw),before);
 for(const k of ['summary','clients','products','comparison']) {
  // Hashes-only errors: accepted legacy cost sources may contain assignmentIds,
  // which the explicit public redaction intentionally removes. Compare the
  // accepted section through exactly that projection, never print private rows.
  if(Object.prototype.hasOwnProperty.call(raw,k))assert.equal(sourceHash(report[k]),sourceHash(projectPublicDetailReport({[k]:raw[k]})[k]),`${raw.period}:${k}:public transport mismatch`);
 }
 results.push({period:raw.period,clients:report.clients?.length,products:report.products?.length,bytes:Buffer.byteLength(JSON.stringify(report)),reportHash:sourceHash(report),exactTransport:true});
}
console.log(JSON.stringify({verified:'REAL_CORPUS_TRANSPORT_ONLY_NOT_ANNUAL_LEGACY',sourceWrites:0,cacheWrites:0,rows:results}));
