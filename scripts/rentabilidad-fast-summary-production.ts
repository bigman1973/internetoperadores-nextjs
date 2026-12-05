import { performance } from 'node:perf_hooks';
import { assertFastSummaryProduction, prepareProductionFastSummaryYear, publishProductionFastSummaryYear, readProductionFastSummary } from '../lib/rentabilidad/fast-summary-production';
/** OFFLINE OPERATOR ONLY. No .env loader, secrets, schema installer, provider, HTTP,
 * native source writer, automatic retries, cron or changes to global guards.
 * The parent reviews/applies exactly the separate additive SQL first. */
async function main() {
  const args=process.argv.slice(2);
  const seed=['--seed-production-2026','--actor=3','--order=VICTOR_20261205_1641_RESUMEN_RAPIDO'];
  const measure=['--measure-production-readonly','--month=2026-11'];
  if (![seed,measure].some(a=>JSON.stringify(a)===JSON.stringify(args))) throw Error('EXPLICIT_PRODUCTION_OPERATION_REQUIRED');
  assertFastSummaryProduction(args[0]===seed[0]);
  if (args[0]===seed[0]) {
    const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false} as const,start=performance.now();
    const prepared=await prepareProductionFastSummaryYear('2026',principal);
    console.log(JSON.stringify({phase:'prepared',periods:prepared.rows.length,revision:prepared.revision,seal:prepared.seal,ms:performance.now()-start,maxBytes:Math.max(...prepared.rows.map(r=>Buffer.byteLength(JSON.stringify(r))))}));
    console.log(JSON.stringify({phase:'published',...await publishProductionFastSummaryYear(prepared,principal),ms:performance.now()-start}));
  } else {
    const samples:number[]=[];
    for(let i=0;i<30;i++) {
      const start=performance.now(),row=await readProductionFastSummary('2026-11');
      if(!row)throw Error('SUMMARY_NOT_READY');samples.push(performance.now()-start);
      if(i===0)console.log(JSON.stringify({ready:true,period:row.period,bytes:Buffer.byteLength(JSON.stringify(row)),revision:row.revision}));
    }
    samples.sort((a,b)=>a-b);
    console.log(JSON.stringify({component:'Production native summary RO identity/installation/triggers/head/JSON; NOT HTTP/ACL/SSR',n:samples.length,p50:samples[14],p95:samples[28]}));
  }
  const {prisma}=await import('../lib/prisma');await prisma.$disconnect();
}
main().catch(error=>{console.error('FAST_SUMMARY_STOP',/^[A-Z_]+$/.test(error?.message)?error.message:'DETAIL_REDACTED');process.exit(1);});
