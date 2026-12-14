import { NextRequest, NextResponse } from 'next/server';
import { requireRentabilidadAdmin } from '@/lib/rentabilidad/auth';
import { failure, parseQuery, reply, viewReport } from './_shared';
import { RentabilidadError } from '@/lib/rentabilidad/types';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(req: NextRequest) {
  try {
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    if (req.nextUrl.searchParams.has('period') || req.nextUrl.searchParams.get('view') === 'published-period') {
      const { parsePublishedPeriodQuery } = await import('@/app/admin/rentabilidad/published-period-query');
      let year: string;
      try { year = parsePublishedPeriodQuery(req.nextUrl.searchParams, 'api'); }
      catch { throw new RentabilidadError('PUBLISHED_PERIOD_QUERY_INVALID', 400); }
      const { readPublishedPeriod } = await import('@/lib/rentabilidad/published-period-read');
      return reply(await readPublishedPeriod(year));
    }
    const { month, mode, detalle, clave, vista, snapshot } = parseQuery(req);
    if (detalle && clave && vista && month) {
      const { desglose } = await import('@/lib/rentabilidad/desglose-datos');
      const resultado = await desglose(month, detalle, clave, vista, snapshot);
      return reply(resultado ?? { month, tipo: detalle, clave, vista, snapshot: null, filas: [], notas: ['Aún no hay una proyección preparada para este mes.'], cifraTabla: null, sumaDetalle: null, diferencia: null, cuadra: false, cobertura: {} });
    }
    const report = await viewReport(month, mode);
    // Only the transport changes: gzip decodes to the exact same public JSON DTO.
    if (mode === 'real' && acceptsGzip(req.headers.get('accept-encoding'))) {
      const { productionRuntimePresentationConfigured } = await import('@/lib/rentabilidad/runtime-presentation-production');
      let configured = productionRuntimePresentationConfigured();
      if (!configured) {
        const { runtimePresentationConfigured } = await import('@/lib/rentabilidad/runtime-presentation-store');
        configured = runtimePresentationConfigured();
      }
      if (configured) {
        const { gzipSync } = await import('node:zlib');
        return new NextResponse(gzipSync(JSON.stringify(report)), { headers: {
          'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding',
          'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
        } });
      }
    }
    return reply(report);
  } catch (error) { return failure(error); }
}

function acceptsGzip(value: string | null): boolean {
  return (value ?? '').split(',').some(part => {
    const [name, ...parameters] = part.trim().toLowerCase().split(';');
    if (name.trim() !== 'gzip') return false;
    const q = parameters.find(p => p.trim().startsWith('q='));
    return !q || /^q=(?:1(?:\.0{0,3})?|0(?:\.\d{0,3})?)$/.test(q.trim()) && Number(q.trim().slice(2)) > 0;
  });
}
