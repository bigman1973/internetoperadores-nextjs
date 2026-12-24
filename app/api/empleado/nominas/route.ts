import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { authorizeArea4OwnPayrollRequest } from '@/lib/area4/own-payroll';
import { readOwnPayroll } from '@/lib/area5/nominas-propias';

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };

/** El guard A4 verifica la sesión efectiva y, en actuación, MAC/ledger/scope. */
export async function GET(req: NextRequest) {
  try {
    const auth = await authorizeArea4OwnPayrollRequest(prisma, req);
    if (auth.ok === false) return auth.response;
    const result = await readOwnPayroll(prisma, auth.session, req.nextUrl.searchParams);
    return NextResponse.json(result.body, { status: result.status, headers: PRIVATE_HEADERS });
  } catch {
    return NextResponse.json({ error: 'No se han podido consultar tus nóminas.' }, { status: 503, headers: PRIVATE_HEADERS });
  }
}
