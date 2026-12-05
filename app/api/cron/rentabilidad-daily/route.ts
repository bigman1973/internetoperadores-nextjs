import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { assertAutomationEnabled, runRentabilidadDaily } from '@/lib/rentabilidad/automation';
export const dynamic='force-dynamic';
export const maxDuration=300;
export async function GET(request:NextRequest) {
  const headers={'Cache-Control':'private, no-store'};
  try { assertAutomationEnabled(); } catch { return NextResponse.json({error:'Rentabilidad no está habilitada en este entorno.'},{status:404,headers}); }
  const expected=process.env.RENTABILIDAD_STAGING_CRON_SECRET,actual=request.headers.get('authorization')||'';
  if(!expected||Buffer.byteLength(actual)!==Buffer.byteLength(`Bearer ${expected}`)||!timingSafeEqual(Buffer.from(actual),Buffer.from(`Bearer ${expected}`)))return NextResponse.json({error:'No autorizado.'},{status:401,headers});
  const actorId=Number(process.env.RENTABILIDAD_SYSTEM_ACTOR_ID);
  if(!Number.isSafeInteger(actorId)||actorId<=0)return NextResponse.json({error:'Falta configurar el superadmin responsable del proceso.'},{status:503,headers});
  // Autorización 30/11: rama explícita de diagnóstico RO. No llama al diario,
  // a sus escritores, a los importadores CRM ni a ningún proveedor distinto de ISP.
  // No cambia ni adopta superficies/ACL: mismo endpoint y Bearer nativos.
  if (request.nextUrl.searchParams.has('diagnostico')) {
    const { probeRequestGate, runIspAdvancedProbe } = await import('@/lib/area1/isp-advanced-probe');
    const gate=probeRequestGate(request);
    if(gate)return NextResponse.json({codigo:gate.code},{status:gate.status,headers});
    try {
      const [{ default: prisma }, { Prisma }] = await Promise.all([
        import('@/lib/prisma'), import('@prisma/client'),
      ]);
      const tenant=await prisma.$queryRaw<{db:string;usuario:string}[]>(Prisma.sql`SELECT current_database() AS db, current_user AS usuario LIMIT 1`);
      if(tenant.length!==1||tenant[0].db!=='io_staging_finanzas'||tenant[0].usuario!=='io_staging_finanzas')return NextResponse.json({codigo:'STAGING_REQUIRED'},{status:404,headers});
      const actor=await prisma.usuarioAdmin.findUnique({where:{id:actorId},select:{id:true,activo:true,rol:true}});
      // Actor de servicio YA configurado en el cron; no sesión ni actuación.
      if(!actor?.activo||actor.rol!=='SUPER_ADMIN'||actor.id!==actorId)return NextResponse.json({codigo:'SYSTEM_ACTOR_REQUIRED'},{status:403,headers});
      const { createIspAdvancedClient, IspAdvancedError } = await import('@/lib/area1/isp-advanced-client');
      const client=createIspAdvancedClient({sampleLimit:3});
      try {
        const result=await runIspAdvancedProbe(request,(operation,query)=>client.read(operation,{query}),process.env,fetch,
          (operation,page)=>client.readComparisonPage(operation,page),
          (operation,page)=>client.readBookPage(operation,page),
          params=>client.readMaterialTarget(params));
        return NextResponse.json(result.body,{status:result.status,headers});
      } catch(error) {
        return NextResponse.json({codigo:error instanceof IspAdvancedError?error.code:'ISP_ADVANCED_DIAGNOSTIC_FAILED',
          evidenciaRespuesta:error instanceof IspAdvancedError?error.responseEvidence:undefined,
          escriturasISP:0,importaciones:0,recalculos:0},{status:502,headers});
      }
    } catch { return NextResponse.json({codigo:'ISP_ADVANCED_GUARD_FAILED'},{status:503,headers}); }
  }
  try { return NextResponse.json(await runRentabilidadDaily(actorId),{headers}); }
  catch { return NextResponse.json({error:'No se pudo completar el proceso. Revisa el estado en Rentabilidad.'},{status:500,headers}); }
}
