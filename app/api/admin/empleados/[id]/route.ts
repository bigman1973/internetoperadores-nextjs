import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { checkAdminAreaRead, checkAdminAreaWrite } from '@/lib/api-admin-area-read';
import { esPatchPersonalRrhh, seleccionPersonalRrhh } from '@/lib/area5/personal-publico';
import { resolverAccesoPersonal } from '@/lib/area5/personal-acceso';

/**
 * GET /api/admin/empleados/[id]
 * Ficha RRHH; nóminas, imputaciones y resumen solo para revisores nativos.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || session.user.userType !== 'admin') {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }
    const acceso = await resolverAccesoPersonal(prisma, session);
    if (!acceso.principal) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    const denied = await checkAdminAreaRead('admin.empleados', ['CONTABILIDAD', 'RRHH'], session);
    if (denied) return denied;

    const { id } = await params;

    if (!acceso.puedeVerSalarios) {
      const empleado = await prisma.empleado.findUnique({
        where: { id },
        select: seleccionPersonalRrhh,
      });
      if (!empleado) {
        return NextResponse.json({ error: 'Empleado no encontrado' }, { status: 404 });
      }
      return NextResponse.json({ empleado, vista: 'rrhh' }, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const empleado = await prisma.empleado.findUnique({
      where: { id },
      include: {
        nominas: {
          orderBy: [{ anio: 'desc' }, { mes: 'desc' }],
          include: { documentos: { select: { driveItemId: true, tipo: true }, orderBy: { tipo: 'desc' } } },
        },
        asignaciones: {
          include: {
            proyecto: true,
          },
          where: { activa: true },
        },
        imputaciones: {
          orderBy: { fecha: 'desc' },
          take: 50,
          include: {
            proyecto: {
              select: { nombre: true, codigo: true },
            },
          },
        },
      },
    });

    if (!empleado) {
      return NextResponse.json({ error: 'Empleado no encontrado' }, { status: 404 });
    }

    // Calcular resumen de costes anuales
    const nominasAnio = empleado.nominas.filter(n => n.anio === 2026);
    const resumenAnual = {
      mesesRegistrados: nominasAnio.length,
      totalCosteEmpresa: nominasAnio.reduce((sum, n) => sum + (n.costeTotalEmpresa || 0), 0),
      totalDevengado: nominasAnio.reduce((sum, n) => sum + (n.devengadoTotal || 0), 0),
      totalNeto: nominasAnio.reduce((sum, n) => sum + n.netoPercibir, 0),
      totalSSEmpresa: nominasAnio.reduce((sum, n) => sum + (n.ssEmpresa || 0), 0),
      totalSSTrabajador: nominasAnio.reduce((sum, n) => sum + (n.ssTrabajador || 0), 0),
      totalIRPF: nominasAnio.reduce((sum, n) => sum + (n.irpf || 0), 0),
      promedioCosteEmpresaMensual: 0,
    };
    if (resumenAnual.mesesRegistrados > 0) {
      resumenAnual.promedioCosteEmpresaMensual = resumenAnual.totalCosteEmpresa / resumenAnual.mesesRegistrados;
    }

    return NextResponse.json({ empleado, resumenAnual });
  } catch (error: any) {
    console.error('Error en GET /api/admin/empleados/[id]:', error);
    return NextResponse.json({ error: 'No se pudo cargar la ficha del empleado' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/empleados/[id]
 * Actualizar datos de un empleado
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || session.user.userType !== 'admin') {
      return NextResponse.json({ error: 'No autenticado' }, { status: 401 });
    }
    const acceso = await resolverAccesoPersonal(prisma, session);
    if (!acceso.principal) return NextResponse.json({ error: 'No autorizado' }, { status: 403 });
    const denied = await checkAdminAreaWrite('admin.empleados', ['CONTABILIDAD', 'RRHH'], session);
    if (denied) return denied;

    const { id } = await params;
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Datos no válidos' }, { status: 400 });
    }
    const revisorNativo = acceso.puedeVerSalarios;
    if (!revisorNativo && !esPatchPersonalRrhh(body)) {
      return NextResponse.json({ error: 'Solo se permiten campos administrativos' }, { status: 403 });
    }
    const { departamento, categoria, estado, costeHoraActual } = body;

    if (!revisorNativo) {
      const empleado = await prisma.empleado.update({
        where: { id },
        data: {
          ...(departamento !== undefined && { departamento }),
          ...(categoria !== undefined && { categoria }),
          ...(estado !== undefined && { estado }),
        },
        select: seleccionPersonalRrhh,
      });
      return NextResponse.json({ empleado, vista: 'rrhh' }, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const empleado = await prisma.empleado.update({
      where: { id },
      data: {
        ...(departamento !== undefined && { departamento }),
        ...(categoria !== undefined && { categoria }),
        ...(estado !== undefined && { estado }),
        ...(costeHoraActual !== undefined && { costeHoraActual }),
      },
    });

    return NextResponse.json({ empleado });
  } catch (error: any) {
    console.error('Error en PATCH /api/admin/empleados/[id]:', error);
    return NextResponse.json({ error: 'No se pudo actualizar la ficha del empleado' }, { status: 500 });
  }
}
