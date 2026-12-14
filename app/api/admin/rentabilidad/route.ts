import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parsePersonalLibroQuery, PersonalSourceError } from '@/lib/rentabilidad/isp-libro-personal-source';
import { assertMayoristaRuntime } from '@/lib/rentabilidad/mayorista-store';
import { assertMayoristaSession, parseMayoristaQuery } from '@/lib/rentabilidad/mayorista';
import { RentabilidadError } from '@/lib/rentabilidad/types';
export const dynamic = 'force-dynamic';
const installationMaterialQuery = z.object({
  view: z.literal('instalaciones-material'), year: z.literal('2026'),
  saleId: z.string().regex(/^factura:[1-9]\d{0,9}$/).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.string().regex(/^(?:0|[1-9]\d{0,4})$/).optional(),
}).strict().refine(row => !!row.saleId || row.q === undefined && row.page === undefined);
const installationMaterialIspQuery = z.object({
  view: z.literal('instalaciones-material-isp'), year: z.literal('2026'),
}).strict();
export async function GET(req: NextRequest) {
  // No eager auth/_shared imports: they transitively instantiate Prisma.
  if (['mayorista', 'instalaciones-material', 'instalaciones-material-isp'].includes(req.nextUrl.searchParams.get('view') ?? '')) {
    try { assertMayoristaRuntime(); } catch (error) {
      return NextResponse.json({ error: 'Rentabilidad no está habilitada en este entorno.', code: error instanceof RentabilidadError ? error.code : 'RENTABILIDAD_STAGING_REQUIRED' }, { status: 404, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
  }
  const { failure, parseQuery, reply, viewReport } = await import('./_shared');
  try {
    const { requireRentabilidadAdmin } = await import('@/lib/rentabilidad/auth');
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    if (req.nextUrl.searchParams.has('period') || req.nextUrl.searchParams.get('view') === 'published-period') {
      const { parsePublishedPeriodQuery } = await import('@/app/admin/rentabilidad/published-period-query');
      let year: string;
      try { year = parsePublishedPeriodQuery(req.nextUrl.searchParams, 'api'); }
      catch { throw new RentabilidadError('PUBLISHED_PERIOD_QUERY_INVALID', 400); }
      const { readPublishedPeriod } = await import('@/lib/rentabilidad/published-period-read');
      return reply(await readPublishedPeriod(year));
    }
    if (req.nextUrl.searchParams.get('view') === 'instalaciones-material-isp') {
      assertMayoristaSession(auth);
      if (auth.userId !== 3) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
      const params = req.nextUrl.searchParams;
      if ([...params.keys()].some(key => params.getAll(key).length !== 1)) throw new RentabilidadError('DUPLICATED_PARAMETER');
      installationMaterialIspQuery.parse(Object.fromEntries(params));
      const { getInstallationMaterialIsp } = await import('@/lib/rentabilidad/instalaciones-material-isp');
      return reply(await getInstallationMaterialIsp(2026, auth.userId));
    }
    if (req.nextUrl.searchParams.get('view') === 'instalaciones-material') {
      assertMayoristaSession(auth);
      const params = req.nextUrl.searchParams;
      if ([...params.keys()].some(key => params.getAll(key).length !== 1)) throw new RentabilidadError('DUPLICATED_PARAMETER');
      const query = installationMaterialQuery.parse(Object.fromEntries(params));
      const { getInstallationMaterialPilot, getInstallationMaterialDetail } = await import('@/lib/rentabilidad/instalaciones-material-store');
      return reply(query.saleId
        ? await getInstallationMaterialDetail(query.saleId, auth.userId, { q: query.q ?? '', page: Number(query.page ?? '0') })
        : await getInstallationMaterialPilot(2026, auth.userId));
    }
    if (req.nextUrl.searchParams.get('view') === 'mayorista') {
      assertMayoristaSession(auth);
      const query = parseMayoristaQuery(req.nextUrl.searchParams);
      const { getMayoristaInvoice, getMayoristaCatalog } = await import('@/lib/rentabilidad/mayorista-store');
      return reply('saleId' in query ? await getMayoristaInvoice(query.saleId, auth.userId) : await getMayoristaCatalog(req.nextUrl.searchParams, auth.userId));
    }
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
    const report = await viewReport(month, mode);
    // Browser fetch decodes Content-Encoding before response.json(). Keep the
    // exact public DTO, but avoid sending multi-MB repeated documentary evidence.
    // This transport optimization is staging-only; Production remains unchanged.
    if (mode === 'real' && /(?:^|,)\s*gzip(?:\s*;\s*q=(?!0(?:\.0*)?\s*(?:,|$))[\d.]+)?\s*(?:,|$)/i.test(req.headers.get('accept-encoding') ?? '')) {
      const { runtimePresentationConfigured } = await import('@/lib/rentabilidad/runtime-presentation-store');
      if (runtimePresentationConfigured()) {
        const { gzipSync } = await import('node:zlib');
        const body = gzipSync(JSON.stringify(report));
        console.info('[rentabilidad-runtime]', JSON.stringify({ phase: 'api-compressed', bytes: body.byteLength }));
        return new NextResponse(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding', 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' } });
      }
    }
    return reply(report);
  } catch (error) {
    if (error instanceof PersonalSourceError) return reply({ error:'Consulta de personal no válida.', code:error.code }, 400);
    return failure(error);
  }
}
