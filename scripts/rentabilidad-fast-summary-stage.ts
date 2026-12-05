import { assertFastSummaryStage, prepareFastSummaryYear, publishFastSummaryYear, readFastSummary } from '../lib/rentabilidad/fast-summary-store';
import { performance } from 'node:perf_hooks';
/** No env loader or connection until explicit local CLI flags and exact runtime checks.
 * Parent supplies its existing Stage environment; NEVER point this at Production. */
async function main() {
  const args = process.argv.slice(2);
  if (JSON.stringify(args) !== JSON.stringify(['--seed-stage-2026','--actor=3'])
    && JSON.stringify(args) !== JSON.stringify(['--measure-stage-readonly','--month=2026-11'])) throw Error('EXPLICIT_STAGE_OPERATION_REQUIRED');
  assertFastSummaryStage();
  if (args[0] === '--seed-stage-2026') {
    const start = performance.now();
    const prepared = await prepareFastSummaryYear('2026',3);
    console.log(JSON.stringify({phase:'prepared',periods:prepared.length,ms:performance.now()-start,maxBytes:Math.max(...prepared.map(r=>Buffer.byteLength(JSON.stringify(r))))}));
    const result = await publishFastSummaryYear(prepared,3);
    console.log(JSON.stringify({phase:'published',...result,ms:performance.now()-start}));
  } else {
    const samples: number[]=[];
    for(let i=0;i<30;i++) {
      const start=performance.now(),row=await readFastSummary('2026-11');
      if(!row)throw Error('SUMMARY_NOT_READY');
      samples.push(performance.now()-start);
      if(i===0)console.log(JSON.stringify({ready:true,period:row.period,bytes:Buffer.byteLength(JSON.stringify(row)),revision:row.revision}));
    }
    samples.sort((a,b)=>a-b);
    console.log(JSON.stringify({component:'native-summary-store RO including identity/head/month JSON; NOT HTTP/ACL/SSR',n:samples.length,p50:samples[14],p95:samples[28]}));
  }
  const {prisma}=await import('../lib/prisma');await prisma.$disconnect();
}
main().catch(error=>{console.error('FAST_SUMMARY_STOP',/^[A-Z_]+$/.test(error?.message)?error.message:'DETAIL_REDACTED');process.exit(1);});
