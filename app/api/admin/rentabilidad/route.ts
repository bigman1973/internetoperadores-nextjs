import { NextRequest } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { failure, parseQuery, reply, viewReport } from './_shared';
import { parsePersonalLibroQuery, PersonalSourceError } from '@/lib/rentabilidad/isp-libro-personal-source';
export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  try {
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    if (req.nextUrl.searchParams.has('personal')) {
      const month = parsePersonalLibroQuery(req.nextUrl.searchParams);
      const { readMonthlyPersonalLibro } = await import('@/lib/rentabilidad/isp-libro-personal-reader');
      return reply(await readMonthlyPersonalLibro(month, auth.userId));
    }
    const { month, mode, detalle, clave, vista, snapshot } = parseQuery(req);
    if (detalle && clave && vista && month) {
      const { desglose } = await import('@/lib/rentabilidad/desglose-datos');
      const resultado = await desglose(month, detalle, clave, vista, snapshot);
      return reply(resultado ?? { month, tipo: detalle, clave, vista, snapshot: null, filas: [], notas: ['Aún no hay una proyección preparada para este mes.'], cifraTabla: null, sumaDetalle: null, diferencia: null, cuadra: false, cobertura: {} });
    }
    return reply(await viewReport(month, mode));
  } catch (error) {
    if (error instanceof PersonalSourceError) return reply({ error:'Consulta de personal no válida.', code:error.code }, 400);
    return failure(error);
  }
}
