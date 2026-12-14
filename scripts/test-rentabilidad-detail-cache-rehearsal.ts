import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { detailCacheEnvironment, prepareDetailCacheYear, publishDetailCacheYear, readDetailCache } from '../lib/rentabilidad/detail-cache-store';
import { validatePreparedDetailCacheYear, type DetailMode } from '../lib/rentabilidad/detail-cache';
import { verifyDetailCacheYearParity } from '../lib/rentabilidad/detail-cache-parity';
import assert from 'node:assert/strict';
import test from 'node:test';
/** Operator-only CLI. No dotenv/env file loader, no schema application, no native
 * publication/rebuild/source write, no HTTP, no user/session, no guard toggle.
 * Caller supplies its ALREADY VERIFIED environment and local/remote connection.
 * NEVER execute --publish until restored-copy parity and migration review pass. */
const native = { detailCacheEnvironment, prepareDetailCacheYear, publishDetailCacheYear, readDetailCache, verifyDetailCacheYearParity };
async function main(args = process.argv.slice(2), adapters: typeof native = native, env = process.env,
  emit: (value: string) => void = console.log, setExit: (value: number) => void = value => { process.exitCode = value; }) {
  const { detailCacheEnvironment, prepareDetailCacheYear, publishDetailCacheYear, readDetailCache, verifyDetailCacheYearParity } = adapters;
  const a=[...args],op=a.shift(),options=Object.fromEntries(a.map(arg=>{const m=/^--([a-z-]+)=(.+)$/.exec(arg);if(!m)throw Error('DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED');return [m[1],m[2]];}));
  const mode=options.mode??'real';if(!['real','contratado'].includes(mode))throw Error('DETAIL_CACHE_MODE_INVALID');
  const principal={actorId:3 as const,principalId:3 as const,isImpersonating:false as const,globalReadOnly:env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||env.IO_PRODUCTION_READ_ONLY==='1'};
  if(options.actor!=='3'||!detailCacheEnvironment(env))throw Error('DETAIL_CACHE_EXACT_ENVIRONMENT_OWNER_REQUIRED');
  const allowed=op==='--prepare'?['actor','mode','year','out']:op==='--verify'?['actor','input']:op==='--publish'?['actor','input','ack']:op==='--read'?['actor','mode','month']:[];
  if(!allowed.length||Object.keys(options).some(k=>!allowed.includes(k)))throw Error('DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED');
  const start=performance.now();
  if(op==='--prepare') {
    if(!options.out||!options.out.startsWith('/')||!/^20\d{2}$/.test(options.year??''))throw Error('DETAIL_CACHE_OUTPUT_YEAR_REQUIRED');
    const prepared=await prepareDetailCacheYear(options.year,principal,mode as DetailMode);
    fs.writeFileSync(options.out,JSON.stringify(prepared)+'\n',{mode:0o600,flag:'wx'});
    emit(JSON.stringify({phase:'prepared_READ_ONLY_NOT_PARITY_VERIFIED',environment:prepared.environment,revision:prepared.revision,periods:prepared.rows.map(r=>r.period),sourcePin:prepared.sourcePin,ms:performance.now()-start}));
  } else if(op==='--verify'||op==='--publish') {
    if(!options.input?.startsWith('/'))throw Error('DETAIL_CACHE_INPUT_REQUIRED');
    const prepared=validatePreparedDetailCacheYear(JSON.parse(fs.readFileSync(options.input,'utf8')));
    if(op==='--verify')emit(JSON.stringify({phase:'legacy-parity',...await verifyDetailCacheYearParity(prepared),ms:performance.now()-start}));
    else {
      if(options.ack!=='CACHE_ONLY_APPEND_12')throw Error('DETAIL_CACHE_PUBLICATION_ACK_REQUIRED');
      emit(JSON.stringify({phase:'cache-published',...await publishDetailCacheYear(prepared,principal),ms:performance.now()-start}));
    }
  } else {
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(options.month??''))throw Error('DETAIL_CACHE_MONTH_REQUIRED');
    const row=await readDetailCache(options.month,mode as DetailMode);
    emit(JSON.stringify({phase:'read',hit:!!row,period:options.month,mode,revision:row?.revision??null,parityHash:row?.parityHash??null,bytes:row?Buffer.byteLength(JSON.stringify(row.report)):null,ms:performance.now()-start}));
    if(!row)setExit(2);
  }
}
if (process.env.NODE_TEST_CONTEXT && process.argv.slice(2).length === 0) {
  const forbidden = async (): Promise<never> => { throw Error('TEST_OPERATIONAL_IO_FORBIDDEN'); };
  const closed: typeof native = { detailCacheEnvironment: () => 'STAGING', prepareDetailCacheYear: forbidden,
    publishDetailCacheYear: forbidden, readDetailCache: forbidden, verifyDetailCacheYearParity: forbidden };
  test('rehearsal exact owner/environment guard rejects before any operational IO', async () => {
    for (const args of [[], ['--read','--actor=4','--month=2026-11']]) await assert.rejects(() => main(args, closed), /DETAIL_CACHE_EXACT_ENVIRONMENT_OWNER_REQUIRED/);
    await assert.rejects(() => main(['--read','--actor=3','--month=2026-11'], { ...closed, detailCacheEnvironment: () => null }), /DETAIL_CACHE_EXACT_ENVIRONMENT_OWNER_REQUIRED/);
  });
  test('rehearsal explicit operations, paths, mode and month reject before read or write', async () => {
    for (const [args, error] of [
      [['--unknown','--actor=3'], /DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED/],
      [['--read','--actor=3','--month=2026-11','--extra=1'], /DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED/],
      [['--read','--actor=3','--month=2026-13'], /DETAIL_CACHE_MONTH_REQUIRED/],
      [['--read','--actor=3','--mode=other','--month=2026-11'], /DETAIL_CACHE_MODE_INVALID/],
      [['--prepare','--actor=3','--year=2026','--out=relative.json'], /DETAIL_CACHE_OUTPUT_YEAR_REQUIRED/],
      [['--verify','--actor=3','--input=relative.json'], /DETAIL_CACHE_INPUT_REQUIRED/],
      [['--publish','--actor=3','--input=relative.json','--ack=CACHE_ONLY_APPEND_12'], /DETAIL_CACHE_INPUT_REQUIRED/],
    ] as const) await assert.rejects(() => main([...args], closed), error);
  });
  test('rehearsal read HIT exposes metadata only and no payload, publication or parity', async () => {
    const output: string[] = [], exits: number[] = [], calls: string[][] = [];
    const adapters: typeof native = { ...closed, readDetailCache: async (month, mode) => {
      calls.push([month, mode ?? 'real']); return { revision: '12', parityHash: 'a'.repeat(64), report: { marker: 'PRIVATE_SYNTHETIC_REPORT' } } as any;
    } };
    await main(['--read','--actor=3','--month=2026-11','--mode=contratado'], adapters, process.env, s => output.push(s), n => exits.push(n));
    assert.deepEqual(calls, [['2026-11','contratado']]); assert.deepEqual(exits, []);
    const result = JSON.parse(output[0]); assert.equal(result.hit, true); assert.equal(result.revision, '12');
    assert.ok(result.bytes > 0); assert.doesNotMatch(output[0], /PRIVATE_SYNTHETIC_REPORT|"report"/);
  });
  test('rehearsal read MISS remains explicit exit 2 without build or write', async () => {
    const output: string[] = [], exits: number[] = [];
    await main(['--read','--actor=3','--month=2026-11'], { ...closed, readDetailCache: async () => null }, process.env, s => output.push(s), n => exits.push(n));
    assert.deepEqual(exits, [2]); const result = JSON.parse(output[0]);
    assert.equal(result.hit, false); assert.equal(result.revision, null); assert.equal(result.bytes, null);
  });
} else main().catch(error=>{console.error('DETAIL_CACHE_STOP',/^[A-Z_0-9-]+$/.test(error?.message)?error.message:'DETAIL_REDACTED');process.exitCode=1;}).finally(async()=>{
  // Only load/disconnect if a configured operation was allowed to connect.
  if(detailCacheEnvironment()){try{const {prisma}=await import('../lib/prisma');await prisma.$disconnect();}catch{}}
});
