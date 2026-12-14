import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { assertAutomationEnabled, runRentabilidadDaily } from '@/lib/rentabilidad/automation';
import { createDailyObservation, DAILY_CORRELATION_HEADER, type DailyObservationCode } from '@/lib/rentabilidad/daily-observability';
export const dynamic='force-dynamic';
export const maxDuration=300;
export async function GET(request:NextRequest) {
  const observation=createDailyObservation(request.headers.get(DAILY_CORRELATION_HEADER));
  const headers={'Cache-Control':'private, no-store',...observation.headers};
  const mark=(phase:Parameters<typeof observation.mark>[0])=>console.info(JSON.stringify(observation.mark(phase)));
  const rejected=(body:unknown,status:number,code:DailyObservationCode)=>{
    console.info(JSON.stringify(observation.event({result:'rejected',code,httpStatus:status})));
    return NextResponse.json(body,{status,headers});
  };
  const resolved=(body:any,status=200,blocked=false)=>{
    mark('response'); console.info(JSON.stringify(observation.finish(blocked?'blocked':'ok',status)));
    return NextResponse.json(body,{status,headers});
  };
  mark('received'); mark('guard');
  try { assertAutomationEnabled(); } catch(error) {
    console.error(JSON.stringify(observation.fail(error,'RENTABILIDAD_DISABLED',404)));
    return NextResponse.json({error:'Rentabilidad no está habilitada en este entorno.'},{status:404,headers});
  }
  mark('auth');
  const expected=process.env.RENTABILIDAD_STAGING_CRON_SECRET,actual=request.headers.get('authorization')||'';
  if(!expected||Buffer.byteLength(actual)!==Buffer.byteLength(`Bearer ${expected}`)||!timingSafeEqual(Buffer.from(actual),Buffer.from(`Bearer ${expected}`)))return rejected({error:'No autorizado.'},401,'CRON_UNAUTHORIZED');
  mark('actor');
  const actorId=Number(process.env.RENTABILIDAD_SYSTEM_ACTOR_ID);
  if(!Number.isSafeInteger(actorId)||actorId<=0)return rejected({error:'Falta configurar el superadmin responsable del proceso.'},503,'SYSTEM_ACTOR_REQUIRED');
  // Un intento de seco mal formado nunca debe caer en la ejecución con efectos.
  if(request.nextUrl.searchParams.get('modo')==='diario-seco'&&!request.nextUrl.searchParams.has('diagnostico'))return rejected({codigo:'INVALID_DIAGNOSTIC'},400,'ISP_ADVANCED_DIAGNOSTIC_FAILED');
  // Rama explícita RO: mismo endpoint y Bearer; no diario, importadores, sesiones
  // ni escritores. El camino sin diagnóstico conserva su fuente legacy.
  if (request.nextUrl.searchParams.has('diagnostico')) {
    mark('diagnostic');
    const { probeRequestGate, runIspAdvancedProbe } = await import('@/lib/area1/isp-advanced-probe');
    const gate=probeRequestGate(request);
    if(gate)return rejected({codigo:gate.code},gate.status,'ISP_ADVANCED_DIAGNOSTIC_FAILED');
    try {
      const [{ default: prisma }, { Prisma }] = await Promise.all([
        import('@/lib/prisma'), import('@prisma/client'),
      ]);
      const tenant=await prisma.$queryRaw<{db:string;usuario:string}[]>(Prisma.sql`SELECT current_database() AS db, current_user AS usuario LIMIT 1`);
      if(tenant.length!==1||tenant[0].db!=='io_staging_finanzas'||tenant[0].usuario!=='io_staging_finanzas')return rejected({codigo:'STAGING_REQUIRED'},404,'STAGING_REQUIRED');
      const actor=await prisma.usuarioAdmin.findUnique({where:{id:actorId},select:{id:true,activo:true,rol:true}});
      // Actor de servicio YA configurado; solo se lee, sin sesión ni actuación.
      if(!actor?.activo||actor.rol!=='SUPER_ADMIN'||actor.id!==actorId)return rejected({codigo:'SYSTEM_ACTOR_REQUIRED'},403,'SYSTEM_ACTOR_REQUIRED');
      const { createIspAdvancedClient, IspAdvancedError } = await import('@/lib/area1/isp-advanced-client');
      if(request.nextUrl.searchParams.get('modo')==='diario-seco') {
        const {runAdvancedDailyPreflight}=await import('@/lib/rentabilidad/advanced-daily-preflight');
        // Un GET cerrado de 25 documentos PR25, sin retries ni ciclo diario.
        // Sin manifiestos privados/censos/políticas inyectados: muestra provisional.
        const reader=createIspAdvancedClient({sampleLimit:3,maxRetries:0,timeoutMs:20_000});
        const result=await runAdvancedDailyPreflight({
          plan:{periodo:request.nextUrl.searchParams.get('periodo')!,pagina:Number(request.nextUrl.searchParams.get('pagina'))},
          readers:{readPage:(operation,page)=>reader.readBookPage(operation,page)},
        });
        return resolved(result.body,result.status,result.body.estado!=='READ_ONLY_DRY_RUN');
      }
      const client=createIspAdvancedClient({sampleLimit:3});
      try {
        const result=await runIspAdvancedProbe(request,(operation,query)=>client.read(operation,{query}),process.env,fetch,
          (operation,page)=>client.readComparisonPage(operation,page),
          (operation,page)=>client.readBookPage(operation,page),
          params=>client.readMaterialTarget(params));
        return resolved(result.body,result.status,result.status!==200);
      } catch(error) {
        console.error(JSON.stringify(observation.fail(error,'ISP_ADVANCED_DIAGNOSTIC_FAILED',502)));
        return NextResponse.json({codigo:error instanceof IspAdvancedError?error.code:'ISP_ADVANCED_DIAGNOSTIC_FAILED',
          evidenciaRespuesta:error instanceof IspAdvancedError?error.responseEvidence:undefined,
          escriturasISP:0,importaciones:0,recalculos:0},{status:502,headers});
      }
    } catch(error) {
      console.error(JSON.stringify(observation.fail(error,'ISP_ADVANCED_GUARD_FAILED',503)));
      return NextResponse.json({codigo:'ISP_ADVANCED_GUARD_FAILED'},{status:503,headers});
    }
  }
  mark('daily');
  try {
    const result=await runRentabilidadDaily(actorId);
    return resolved(result,200,!['COMPLETADO','PROVISIONAL'].includes(result.isp?.estado));
  } catch(error) {
    console.error(JSON.stringify(observation.fail(error,'RENTABILIDAD_DAILY_FAILED',500)));
    return NextResponse.json({error:'No se pudo completar el proceso. Revisa el estado en Rentabilidad.'},{status:500,headers});
  }
}
