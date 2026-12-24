import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { authorizeArea4OwnPayrollRequest } from '@/lib/area4/own-payroll';
import { resolveOwnPayrollDocument } from '@/lib/area5/nominas-propias';
import { downloadCostesFile } from '@/lib/microsoft-graph';

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };

/** No concede permisos administrativos: siempre exige documento del empleado efectivo. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const auth = await authorizeArea4OwnPayrollRequest(prisma, req);
    if (auth.ok === false) return auth.response;
    const { fileId } = await params;
    const own = await resolveOwnPayrollDocument(prisma, auth.session, fileId, req.nextUrl.searchParams);
    if (own.ok === false) return NextResponse.json({ error: own.error }, { status: own.status, headers: PRIVATE_HEADERS });
    const pdf = await downloadCostesFile(own.fileId);
    return new NextResponse(new Uint8Array(pdf), { headers: {
      ...PRIVATE_HEADERS, 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="nomina.pdf"',
    } });
  } catch {
    return NextResponse.json({ error: 'No se ha podido recuperar tu documento.' }, { status: 502, headers: PRIVATE_HEADERS });
  }
}
