import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { downloadCostesFile } from '@/lib/microsoft-graph';
import { requireArea4PayrollAccess } from '@/lib/area4/payroll-live';
import { area4CanReadOwnPayrollDocument } from '@/lib/area4/payroll-access';
import { resolverAccesoPersonal } from '@/lib/area5/personal-acceso';

export async function GET(_req: Request, { params }: { params: Promise<{ fileId: string }> }) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || session.user.userType !== 'admin') return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    if (session.impersonation != null) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    const { principal, puedeVerSalarios } = await resolverAccesoPersonal(prisma, session);
    if (!principal) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    const { fileId } = await params;
    if (!/^[A-Za-z0-9!_.~-]{4,220}$/.test(fileId)) return NextResponse.json({ error: 'Archivo no válido' }, { status: 400 });
    const path = `/api/admin/nominas/download/${encodeURIComponent(fileId)}`;
    // Proyecciones explícitas: preservan las consultas del helper y permiten
    // inferir las relaciones de Prisma sin casts ni conversiones de IDs.
    const own = await area4CanReadOwnPayrollDocument({
      empleado: { findFirst: args => prisma.empleado.findFirst({ where: args.where, select: { id: true } }) },
      nominaDocumento: { findUnique: args => prisma.nominaDocumento.findUnique({
        where: args.where, select: { nomina: { select: { empleadoId: true } } },
      }) },
      nomina: { findFirst: args => prisma.nomina.findFirst({ where: args.where, select: { empleadoId: true } }) },
    }, principal.email, fileId);
    // La propiedad se consulta de forma independiente; una ACL denegada nunca
    // se interpreta como permiso propio ni concede el padre Personal.
    if (!own) {
      if (!puedeVerSalarios) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
      const auth = await requireArea4PayrollAccess(prisma, { path, capability: 'lectura' });
      if (auth.ok === false) return auth.response.status === 401
        ? NextResponse.json({ error: 'No autorizado' }, { status: 403 }) : auth.response;
      const document = await prisma.nominaDocumento.findUnique({ where: { driveItemId: fileId }, select: { nomina: { select: { empleadoId: true } } } });
      const legacy = document ? null : await prisma.nomina.findFirst({ where: { archivoUrl: path }, select: { empleadoId: true } });
      if (!document?.nomina.empleadoId && !legacy?.empleadoId) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    }
    const pdf = await downloadCostesFile(fileId);
    return new NextResponse(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (e) {
    console.error('Error descargando nómina', e);
    return NextResponse.json({ error: 'No se ha podido recuperar el PDF' }, { status: 502 });
  }
}
