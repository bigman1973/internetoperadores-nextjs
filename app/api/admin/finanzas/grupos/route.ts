import { NextRequest, NextResponse } from 'next/server';
import { requireM13Access } from '@/lib/m13/access';
import { M13Error, checkedId, checkedMonth, readCommand } from '@/lib/m13/contract';
import { readWorkspace, readDetail } from '@/lib/m13/read';
import { executeCommand } from '@/lib/m13/write';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(error: unknown) {
  if (error instanceof M13Error) return json({ error: error.message, code: error.code }, error.status);
  const code = (error as { code?: string })?.code;
  if (code === 'P2034' || code === 'P2002') return json({ error: 'Otro cambio se ha guardado a la vez. Actualiza la pantalla y vuelve a intentarlo.', code: 'M13_CONCURRENT_CHANGE' }, 409);
  return json({ error: 'No se ha podido completar la operación de grupos. Actualiza la pantalla; no se muestran datos parciales ni se modifica ISP.', code: 'M13_UNAVAILABLE' }, 503);
}
export async function GET(request: NextRequest) {
  try {
    const access = await requireM13Access();
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(k => !['id', 'month'].includes(k)) || params.getAll('id').length > 1 || params.getAll('month').length > 1) throw new M13Error(400, 'M13_INVALID_QUERY', 'Los filtros no son válidos.');
    const id = params.get('id');
    return json(id ? await readDetail(checkedId(id), checkedMonth(params.get('month')), access) : await readWorkspace(access));
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    const access = await requireM13Access(true);
    if (request.nextUrl.search || request.headers.get('origin') !== request.nextUrl.origin || !['same-origin', null].includes(request.headers.get('sec-fetch-site'))) throw new M13Error(403, 'M13_ORIGIN_DENIED', 'La solicitud no procede de esta pantalla.');
    const command = await readCommand(request);
    return json(await executeCommand(command, access));
  } catch (error) { return failure(error); }
}
