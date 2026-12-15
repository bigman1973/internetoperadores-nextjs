import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
const source=fs.readFileSync('lib/rentabilidad/detail-cache-store.ts','utf8');
const stage=fs.readFileSync('lib/rentabilidad/detail-cache-stage.ts','utf8');
const native=stage.match(/export const FAST_HEAD_SQL = `([\s\S]*?)`;/)![1];
const graph='stage-business-blocks-material-get-v1';
const periods=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
const head={revision:'41',id:'11111111-1111-4111-8111-111111111111',version:2,hash:'a'.repeat(64)};
const schema=z.object({revision:z.string().regex(/^[1-9]\d*$/),id:z.string().uuid(),version:z.number().int().positive(),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
function helper(headReader:unknown=async()=>head) {
  const body=source.slice(source.indexOf('async function publicationHeads('),source.indexOf('async function sourcePins('));
  assert(body.startsWith('async function publicationHeads('));
  const js=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  return vm.runInNewContext(js+';publicationHeads;',{FAST_HEAD_SQL:native,GET_GRAPH:graph,detailHeadSchema:schema,head:headReader});
}
function golden() {
  const parts=periods.map((_,i)=>{
    const exact=native.replace('month=$1',`month=$${i+1}`).replace('r.graph=$2','r.graph=$13');
    return `(SELECT $${i+1}::text AS period,h.revision,h.id,h.version,h.hash FROM (${exact}) h)`;
  });
  return `SELECT period,revision,id,version,hash FROM (${parts.join('\nUNION ALL\n')}) publication_heads ORDER BY period LIMIT 12`;
}
const plain=(value:unknown)=>JSON.parse(JSON.stringify(value));
test('twelve heads use exact parenthesized native SELECTs and thirteen independent parameters',async()=>{
  let calls=0;
  const rows=periods.map(period=>({period,...head}));
  const result=await helper()({$queryRawUnsafe:async(sql:string,...args:unknown[])=>{
    calls++;assert.equal(sql,golden());assert.deepEqual(plain(args),[...periods,graph]);
    assert.equal((sql.match(/month=\$13\b/g)||[]).length,0);
    assert.equal((sql.match(/r\.graph=\$13\b/g)||[]).length,12);
    assert.match(sql,/month=\$2\b/);assert.match(sql,/month=\$12\b/);
    return rows;
  }},'STAGING',periods);
  assert.equal(calls,1);assert.deepEqual(plain([...result]),periods.map(period=>[period,head]));
});
test('missing, duplicate, wrong or nonstring periods are rejected before pins or writes',async()=>{
  const valid=periods.map(period=>({period,...head}));
  for(const bad of [valid.slice(1),[...valid,valid[0]],valid.map((r,i)=>i===1?valid[0]:r),valid.map((r,i)=>i===1?{...r,period:'2027-01'}:r),valid.map((r,i)=>i===1?{...r,period:null}:r)]) {
    await assert.rejects(()=>helper()({$queryRawUnsafe:async()=>bad},'STAGING',periods),e=>String((e as Error).message)==='DETAIL_CACHE_SOURCE_CHANGED');
  }
});
test('every native head is parsed with the unchanged schema; invalid revisions ids versions and hashes reject',async()=>{
  for(const change of [{revision:'0'},{revision:41},{id:'bad'},{version:0},{hash:'bad'}]) {
    const rows=periods.map((period,i)=>({period,...head,...(i===11?change:{})}));
    await assert.rejects(()=>helper()({$queryRawUnsafe:async()=>rows},'STAGING',periods),e=>(e as Error).name==='ZodError');
  }
});
test('Production publisher keeps original per-row head calls and preparation never calls batch helper',async()=>{
  const prepare=source.slice(source.indexOf('export async function prepareDetailCacheYear'),source.indexOf('/** Native owner-3-only'));
  assert.doesNotMatch(prepare,/publicationHeads|annualHeads|annualPeriods/);
  const publisher=source.slice(source.indexOf('export async function publishDetailCacheYear'));
  assert.match(publisher,/publicationHeadsMap=p\.environment==='STAGING'\?await publicationHeads/);
  assert.match(publisher,/publicationHeadsMap\?publicationHeadsMap\.get\(r\.period\):await head\(tx,p\.environment,r\.period\)/);
  const seen:string[]=[];
  const result=await helper(async(_tx:unknown,environment:string,period:string)=>{assert.equal(environment,'PRODUCTION');seen.push(period);return head;})({$queryRawUnsafe:()=>{throw Error('BATCH_FORBIDDEN');}},'PRODUCTION',periods);
  assert.deepEqual(plain(seen),periods);assert.deepEqual(plain([...result]),periods.map(period=>[period,head]));
});
test('head CAS pins and owner/lease fences remain before the first INSERT with unchanged timeouts',()=>{
  const publisher=source.slice(source.indexOf('export async function publishDetailCacheYear'));
  const lock=publisher.indexOf('pg_advisory_xact_lock'),installed=publisher.indexOf('if(!await detailCacheInstalled'),heads=publisher.indexOf('const publicationHeadsMap='),cas=publisher.indexOf('sourceHash(h)!==sourceHash(r.head)'),pins=publisher.indexOf('const pins=await sourcePins'),fence=publisher.indexOf('if (beforeInsert)'),insert=publisher.indexOf('INSERT INTO');
  assert(lock>=0&&installed>lock&&heads>installed&&cas>heads&&pins>cas&&fence>pins&&insert>fence);
  assert.match(publisher,/timeout:p\.environment==='STAGING'\?60_000:120_000,maxWait:15_000/);
  assert.doesNotMatch(publisher,/WeakMap|globalThis|process\.env\.[A-Z_]+\s*=/);
});
