import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { detailCacheEnvironment, prepareDetailCacheYear, publishDetailCacheYear, readDetailCache } from '../lib/rentabilidad/detail-cache-store';
import { validatePreparedDetailCacheYear, type DetailMode } from '../lib/rentabilidad/detail-cache';
import { verifyDetailCacheYearParity } from '../lib/rentabilidad/detail-cache-parity';
/** Operator-only CLI. No dotenv/env file loader, no schema application, no native
 * publication/rebuild/source write, no HTTP, no user/session, no guard toggle.
 * Caller supplies its ALREADY VERIFIED environment and local/remote connection.
 * NEVER execute --publish until restored-copy parity and migration review pass. */
async function main() {
  const a=process.argv.slice(2),op=a.shift(),options=Object.fromEntries(a.map(arg=>{const m=/^--([a-z-]+)=(.+)$/.exec(arg);if(!m)throw Error('DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED');return [m[1],m[2]];}));
  const mode=options.mode??'real';if(!['real','contratado'].includes(mode))throw Error('DETAIL_CACHE_MODE_INVALID');
  const principal={actorId:3 as const,principalId:3 as const,isImpersonating:false as const,globalReadOnly:process.env.FINANCE_DEPLOYMENT_READ_ONLY==='1'||process.env.IO_PRODUCTION_READ_ONLY==='1'};
  if(options.actor!=='3'||!detailCacheEnvironment())throw Error('DETAIL_CACHE_EXACT_ENVIRONMENT_OWNER_REQUIRED');
  const allowed=op==='--prepare'?['actor','mode','year','out']:op==='--verify'?['actor','input']:op==='--publish'?['actor','input','ack']:op==='--read'?['actor','mode','month']:[];
  if(!allowed.length||Object.keys(options).some(k=>!allowed.includes(k)))throw Error('DETAIL_CACHE_EXPLICIT_ARGUMENTS_REQUIRED');
  const start=performance.now();
  if(op==='--prepare') {
    if(!options.out||!options.out.startsWith('/')||!/^20\d{2}$/.test(options.year??''))throw Error('DETAIL_CACHE_OUTPUT_YEAR_REQUIRED');
    const prepared=await prepareDetailCacheYear(options.year,principal,mode as DetailMode);
    fs.writeFileSync(options.out,JSON.stringify(prepared)+'\n',{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({phase:'prepared_READ_ONLY_NOT_PARITY_VERIFIED',environment:prepared.environment,revision:prepared.revision,periods:prepared.rows.map(r=>r.period),sourcePin:prepared.sourcePin,ms:performance.now()-start}));
  } else if(op==='--verify'||op==='--publish') {
    if(!options.input?.startsWith('/'))throw Error('DETAIL_CACHE_INPUT_REQUIRED');
    const prepared=validatePreparedDetailCacheYear(JSON.parse(fs.readFileSync(options.input,'utf8')));
    if(op==='--verify')console.log(JSON.stringify({phase:'legacy-parity',...await verifyDetailCacheYearParity(prepared),ms:performance.now()-start}));
    else {
      if(options.ack!=='CACHE_ONLY_APPEND_12')throw Error('DETAIL_CACHE_PUBLICATION_ACK_REQUIRED');
      console.log(JSON.stringify({phase:'cache-published',...await publishDetailCacheYear(prepared,principal),ms:performance.now()-start}));
    }
  } else {
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(options.month??''))throw Error('DETAIL_CACHE_MONTH_REQUIRED');
    const row=await readDetailCache(options.month,mode as DetailMode);
    console.log(JSON.stringify({phase:'read',hit:!!row,period:options.month,mode,revision:row?.revision??null,parityHash:row?.parityHash??null,bytes:row?Buffer.byteLength(JSON.stringify(row.report)):null,ms:performance.now()-start}));
    if(!row)process.exitCode=2;
  }
}
main().catch(error=>{console.error('DETAIL_CACHE_STOP',/^[A-Z_0-9-]+$/.test(error?.message)?error.message:'DETAIL_REDACTED');process.exitCode=1;}).finally(async()=>{
  // Only load/disconnect if a configured operation was allowed to connect.
  if(detailCacheEnvironment()){try{const {prisma}=await import('../lib/prisma');await prisma.$disconnect();}catch{}}
});
