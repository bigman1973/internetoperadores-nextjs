import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireArea4Capability } from '@/lib/area4/live-admin'
import { area4RegisteredSurface } from '@/lib/area4/section-registry'
import { authorizeDraxtonOperationalRequest } from '@/lib/area4/draxton-page-server'
import {
  readDraxtonOperational, mutateDraxtonOperational, DraxtonOperationalError,
  draxtonOperationalErrorResponse, draxtonOperationalHeaders,
} from '@/lib/area4/draxton-operational'
import {
  actualizacionesPrivateDataAllowed, actualizacionesPrivateHeaders,
  projectActualizacionEjecucion, projectActualizacionPlanificacion, projectActualizacionTarifa,
} from '@/lib/draxton-actualizaciones-privacy'
export const dynamic = 'force-dynamic'

async function requireMutationAccess(req: NextRequest) {
  const headers = actualizacionesPrivateHeaders
  if (req.headers.has('x-io-acting-session') || req.headers.has('next-action')) return { response: NextResponse.json({ error: 'Sal de Actuar como para acceder a Actualizaciones.' }, { status: 403, headers }) }
  const path = req.nextUrl.pathname
  const match = area4RegisteredSurface(path, 'api')
  if (!match || match.section.key !== 'draxton-actualizaciones' || !match.surface.actions.includes('V') || !match.surface.actions.includes('E')) return { response: NextResponse.json({ error: 'Sin permiso para Actualizaciones.' }, { status: 403, headers }) }
  const lectura = await requireArea4Capability(prisma, match.section.areaCode, 'lectura', path)
  if ('response' in lectura) return { response: NextResponse.json({ error: lectura.response.status === 401 ? 'No autorizado.' : 'Sin permiso para Actualizaciones.' }, { status: lectura.response.status, headers }) }
  if (lectura.session.impersonation) return { response: NextResponse.json({ error: 'Sal de Actuar como para acceder a Actualizaciones.' }, { status: 403, headers }) }
  const escritura = await requireArea4Capability(prisma, match.section.areaCode, 'escritura', path)
  if ('response' in escritura) return { response: NextResponse.json({ error: escritura.response.status === 401 ? 'No autorizado.' : 'Sin permiso para Actualizaciones.' }, { status: escritura.response.status, headers }) }
  if (escritura.session.impersonation || escritura.principal.id !== lectura.principal.id) return { response: NextResponse.json({ error: 'Sin permiso para Actualizaciones.' }, { status: 403, headers }) }
  return { principal: escritura.principal }
}

// GET: Obtener planificaciones, ejecuciones, imputaciones, tarifas y balance
export async function GET(req: NextRequest) {
  try {
    const operational = await authorizeDraxtonOperationalRequest(prisma, req, 'lectura')
    if (operational) {
      if (operational.ok === false) return operational.response
      if (new URL(req.url).searchParams.size !== 0) throw new DraxtonOperationalError(400)
      return NextResponse.json(await readDraxtonOperational(prisma, 'actualizaciones'), { headers: draxtonOperationalHeaders })
    }
  } catch (error: unknown) {
    return draxtonOperationalErrorResponse(error)
  }
  try {
    const headers = actualizacionesPrivateHeaders
    if (req.headers.has('x-io-acting-session') || req.headers.has('next-action')) {
      return NextResponse.json({ error: 'Sal de Actuar como para acceder a Actualizaciones.' }, { status: 403, headers })
    }
    const path = req.nextUrl.pathname
    const match = area4RegisteredSurface(path, 'api')
    if (!match || match.section.key !== 'draxton-actualizaciones' || !match.surface.actions.includes('V')) {
      return NextResponse.json({ error: 'Sin permiso para Actualizaciones.' }, { status: 403, headers })
    }
    const auth = await requireArea4Capability(prisma, match.section.areaCode, 'lectura', path)
    if ('response' in auth) {
      return NextResponse.json({ error: auth.response.status === 401 ? 'No autorizado.' : 'Sin permiso para Actualizaciones.' }, { status: auth.response.status, headers })
    }
    if (auth.session.impersonation) {
      return NextResponse.json({ error: 'Sal de Actuar como para acceder a Actualizaciones.' }, { status: 403, headers })
    }
    const canSeeCosts = actualizacionesPrivateDataAllowed(auth.principal)
    const { searchParams } = new URL(req.url)
    const anio = parseInt(searchParams.get('anio') || new Date().getFullYear().toString())
    const section = searchParams.get('section') || 'all'

    // Planificaciones activas (pendientes + programadas)
    const planificaciones = await prisma.actualizacionPlanificada.findMany({
      where: { estado: { in: ['pendiente', 'programada'] } },
      include: { ejecuciones: { select: { id: true, fecha: true, horasDedicadas: true } } },
      orderBy: { fechaPropuesta: 'asc' }
    })

    // Planificaciones completadas/canceladas
    const planificacionesHistorico = await prisma.actualizacionPlanificada.findMany({
      where: { estado: { in: ['ejecutada', 'cancelada'] } },
      include: { ejecuciones: { select: { id: true, fecha: true, horasDedicadas: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 20
    })

    // Ejecuciones del año (o todas si se pide)
    const inicioAnio = new Date(anio, 0, 1)
    const finAnio = new Date(anio, 11, 31)
    const ejecuciones = await prisma.actualizacionEjecucion.findMany({
      where: { fecha: { gte: inicioAnio, lte: finAnio } },
      include: {
        imputaciones: true,
        planificacion: { select: { titulo: true } }
      },
      orderBy: { fecha: 'desc' }
    })

    // Técnicos asignados a Draxton (para selector)
    const personalDraxton = await prisma.personalContratoDraxton.findMany({
      where: { activo: true },
      select: { empleado: { select: { id: true, nombreCompleto: true } }, nivelTecnico: true, rol: true }
    })
    const tecnicosMap: Record<string, { id: string; nombre: string; nivel: number | null }> = {}
    personalDraxton.forEach(p => {
      tecnicosMap[p.empleado.id] = { id: p.empleado.id, nombre: p.empleado.nombreCompleto || '', nivel: p.nivelTecnico }
    })
    const tecnicos = Object.values(tecnicosMap)

    // Solo contratos por horas; las horas residuales de un recurso no son capacidad contractual.
    const contratos = await prisma.contratoDraxton.findMany({
      where: {
        estado: { in: ['Activo', 'activo', 'renovacion', 'Renovacion'] },
        modalidadContrato: 'horas',
        horasContratadas: { gt: 0 },
      },
      select: { id: true, titulo: true, codigoContrato: true, tipo: true, horasContratadas: true, precioHoraContrato: true, importeMensual: true, fechaInicio: true, fechaFin: true },
      orderBy: { titulo: 'asc' }
    })

    // Calcular horas ya imputadas a cada contrato (de todas las ejecuciones, no solo del año)
    const imputacionesPorContrato: Record<string, number> = {}
    const todasImputaciones = await prisma.actualizacionImputacion.findMany({
      select: { contratoId: true, horas: true }
    })
    todasImputaciones.forEach(i => {
      imputacionesPorContrato[i.contratoId] = (imputacionesPorContrato[i.contratoId] || 0) + i.horas
    })

    // Tarifas de conversión (con histórico)
    const tarifasConversion = await prisma.actualizacionTarifaConversion.findMany({
      orderBy: [{ concepto: 'asc' }, { fechaDesde: 'desc' }]
    })

    // Factor de conversión vigente (el principal, normalmente n2_remoto)
    const factorVigente = tarifasConversion.find(t => t.fechaHasta === null)?.factorConversion || 1

    // Obtener saldo real de cada contrato desde balance-mensual (misma lógica que seguimiento)
    const contratosConPersonal = await prisma.contratoDraxton.findMany({
      where: { id: { in: contratos.map(c => c.id) } },
      select: {
        id: true,
        horasContratadas: true,
        nivelContratado: true,
        fechaInicio: true,
        fechaFin: true,
        personalAsignado: {
          select: { porcentajeDedicacion: true, nivelTecnico: true, fechaInicio: true, fechaFin: true }
        }
      }
    })

    // Calcular saldo acumulado por contrato (horas equivalentes cubiertas - comprometidas)
    const HORAS_NETAS_MES = 128.67
    function diasLaborablesMes(a: number, m: number): number {
      let count = 0;
      const dias = new Date(a, m, 0).getDate();
      for (let d = 1; d <= dias; d++) { const day = new Date(a, m - 1, d).getDay(); if (day !== 0 && day !== 6) count++; }
      return count;
    }
    function diasLaborablesActivos(a: number, m: number, fi: Date | null, ff: Date | null): number {
      const p1 = new Date(a, m - 1, 1); const p2 = new Date(a, m, 0);
      let inicio = fi && fi > p1 ? fi : p1; let fin = ff && ff < p2 ? ff : p2;
      if (fin < inicio) return 0;
      let count = 0; const cur = new Date(inicio);
      while (cur <= fin) { const day = cur.getDay(); if (day !== 0 && day !== 6) count++; cur.setDate(cur.getDate() + 1); }
      return count;
    }

    const mesActual = new Date().getMonth() + 1
    const saldosPorContrato: Record<string, number> = {}
    const previsionesPorContrato: Record<string, number> = {}
    for (const cp of contratosConPersonal) {
      const hContratadas = Number(cp.horasContratadas) || 0
      const nivelContratado = cp.nivelContratado || 1
      let saldoAcum = 0
      // Calcular saldo hasta mes actual
      for (let m = 1; m <= mesActual; m++) {
        const diasLab = diasLaborablesMes(anio, m)
        let horasEquivMes = 0
        for (const p of cp.personalAsignado) {
          const fi = p.fechaInicio ? new Date(p.fechaInicio) : null
          const ff = p.fechaFin ? new Date(p.fechaFin) : null
          const diasAct = diasLaborablesActivos(anio, m, fi, ff)
          const proporcion = diasLab > 0 ? diasAct / diasLab : 0
          const horasBase = HORAS_NETAS_MES * (p.porcentajeDedicacion / 100) * proporcion
          const mult = (p.nivelTecnico || 1) / nivelContratado
          horasEquivMes += horasBase * mult
        }
        saldoAcum += horasEquivMes - hContratadas
      }
      saldosPorContrato[cp.id] = Math.round(saldoAcum * 10) / 10
      // Previsión fin año: proyectar meses futuros con personal actual asignado (misma lógica que seguimiento)
      let saldoPrevisto = saldoAcum
      const fechaFinContrato = cp.fechaFin ? new Date(cp.fechaFin) : null
      for (let m = mesActual + 1; m <= 12; m++) {
        // Si el contrato termina antes de este mes, no proyectar
        if (fechaFinContrato && fechaFinContrato < new Date(anio, m - 1, 1)) break
        const diasLab = diasLaborablesMes(anio, m)
        let horasEquivMes = 0
        for (const p of cp.personalAsignado) {
          const fi = p.fechaInicio ? new Date(p.fechaInicio) : null
          const ff = p.fechaFin ? new Date(p.fechaFin) : null
          const diasAct = diasLaborablesActivos(anio, m, fi, ff)
          const proporcion = diasLab > 0 ? diasAct / diasLab : 0
          const horasBase = HORAS_NETAS_MES * (p.porcentajeDedicacion / 100) * proporcion
          const mult = (p.nivelTecnico || 1) / nivelContratado
          horasEquivMes += horasBase * mult
        }
        saldoPrevisto += horasEquivMes - hContratadas
      }
      previsionesPorContrato[cp.id] = Math.round(saldoPrevisto * 10) / 10
    }

    // Balance por contrato: saldo real del seguimiento
    const balanceContratos = contratos.map(c => {
      const horasMes = Number(c.horasContratadas) || 0
      const precioHora = Number(c.precioHoraContrato) || (horasMes > 0 && c.importeMensual ? Number(c.importeMensual) / horasMes : 0)
      const saldoContrato = saldosPorContrato[c.id] || 0
      const horasImputadasConFactor = (imputacionesPorContrato[c.id] || 0) * factorVigente
      const previsionFinAnio = previsionesPorContrato[c.id] || 0
      return {
        ...c,
        horasMes,
        precioHoraContrato: Math.round(precioHora * 100) / 100,
        saldoContrato: Math.round(saldoContrato * 10) / 10,
        previsionFinAnio,
        horasImputadasActualizaciones: imputacionesPorContrato[c.id] || 0,
        horasImputadasConFactor: Math.round(horasImputadasConFactor * 10) / 10,
        horasDisponibles: Math.round(saldoContrato - horasImputadasConFactor),
      }
    })

    // KPIs con factor de conversión
    const totalHoras = ejecuciones.reduce((s, e) => s + e.horasDedicadas, 0)
    const totalHorasContrato = totalHoras * factorVigente // horas equivalentes de contrato
    const totalCoste = ejecuciones.reduce((s, e) => s + (e.costeTotal || 0), 0)
    const horasImputadas = ejecuciones.reduce((s, e) => s + e.totalImputado, 0)
    const horasImputadasContrato = horasImputadas * factorVigente
    const horasPendientes = totalHoras - horasImputadas
    const horasPendientesContrato = horasPendientes * factorVigente

    // Sugerencia de imputación: contrato donde MÁS debemos al cliente (más horas pendientes de absorber)
    const contratoSugerido = balanceContratos.sort((a, b) => b.horasDisponibles - a.horasDisponibles)[0] || null

    return NextResponse.json({
      planificaciones: planificaciones.map(p => projectActualizacionPlanificacion(p, canSeeCosts)),
      planificacionesHistorico: planificacionesHistorico.map(p => projectActualizacionPlanificacion(p, canSeeCosts)),
      ejecuciones: ejecuciones.map(e => projectActualizacionEjecucion(e, canSeeCosts)),
      contratos: balanceContratos,
      tecnicos,
      factorVigente,
      tarifasConversion: tarifasConversion.map(t => projectActualizacionTarifa({ ...t, vigente: t.fechaHasta === null }, canSeeCosts)),
      contratoSugerido,
      kpis: {
        totalHoras: Math.round(totalHoras * 10) / 10,
        totalHorasContrato: Math.round(totalHorasContrato * 10) / 10,
        ...(canSeeCosts ? { totalCoste: Math.round(totalCoste * 100) / 100 } : {}),
        horasImputadas: Math.round(horasImputadas * 10) / 10,
        horasImputadasContrato: Math.round(horasImputadasContrato * 10) / 10,
        horasPendientes: Math.round(horasPendientes * 10) / 10,
        horasPendientesContrato: Math.round(horasPendientesContrato * 10) / 10,
        totalEjecuciones: ejecuciones.length,
        planificacionesPendientes: planificaciones.filter(p => p.estado === 'pendiente').length,
        factorVigente,
      }
    }, { headers: actualizacionesPrivateHeaders })
  } catch (error: any) {
    console.error('Error GET actualizaciones:', error)
    return NextResponse.json({ error: 'No se pudieron obtener las actualizaciones.' }, { status: 500, headers: actualizacionesPrivateHeaders })
  }
}

// POST: CRUD de planificaciones, ejecuciones, imputaciones y tarifas
export async function POST(req: NextRequest) {
  try {
    const operational = await authorizeDraxtonOperationalRequest(prisma, req, 'escritura')
    if (operational) {
      if (operational.ok === false) return operational.response
      if (new URL(req.url).searchParams.size !== 0) throw new DraxtonOperationalError(400)
      let body: unknown
      try { body = await req.json() } catch { throw new DraxtonOperationalError(400) }
      return NextResponse.json(await mutateDraxtonOperational(prisma, 'actualizaciones', body), { headers: draxtonOperationalHeaders })
    }
  } catch (error: unknown) {
    return draxtonOperationalErrorResponse(error)
  }
  try {
    const access = await requireMutationAccess(req)
    if ('response' in access) return access.response
    const canSeeCosts = actualizacionesPrivateDataAllowed(access.principal)
    const body = await req.json()
    const { action } = body
    if (!canSeeCosts && body.costeHora !== undefined) return NextResponse.json({ error: 'No puedes modificar costes.' }, { status: 403, headers: actualizacionesPrivateHeaders })

    switch (action) {
      // === PLANIFICACIONES ===
      case 'crearPlanificacion': {
        const plan = await prisma.actualizacionPlanificada.create({
          data: {
            titulo: body.titulo,
            descripcion: body.descripcion || null,
            prioridad: body.prioridad || 'normal',
            estado: body.estado || 'pendiente',
            fechaPropuesta: body.fechaPropuesta ? new Date(body.fechaPropuesta) : null,
            servidoresAfectados: body.servidoresAfectados || null,
            plantasAfectadas: body.plantasAfectadas || null,
            solicitadoPor: body.solicitadoPor || null,
            tecnicoAsignado: body.tecnicoAsignado || null,
            notas: body.notas || null,
          }
        })
        return NextResponse.json({ success: true, planificacion: plan })
      }

      case 'actualizarPlanificacion': {
        const plan = await prisma.actualizacionPlanificada.update({
          where: { id: body.planificacionId },
          data: {
            titulo: body.titulo,
            descripcion: body.descripcion,
            prioridad: body.prioridad,
            estado: body.estado,
            fechaPropuesta: body.fechaPropuesta ? new Date(body.fechaPropuesta) : undefined,
            servidoresAfectados: body.servidoresAfectados,
            plantasAfectadas: body.plantasAfectadas,
            solicitadoPor: body.solicitadoPor,
            tecnicoAsignado: body.tecnicoAsignado,
            notas: body.notas,
          }
        })
        return NextResponse.json({ success: true, planificacion: plan })
      }

      // === EJECUCIONES ===
      case 'crearEjecucion': {
        const costeHora = body.costeHora ? parseFloat(body.costeHora) : null
        const horas = parseFloat(body.horasDedicadas)
        const costeTotal = costeHora ? horas * costeHora : null

        const ejec = await prisma.actualizacionEjecucion.create({
          data: {
            planificacionId: body.planificacionId || null,
            fecha: new Date(body.fecha),
            tecnicoId: body.tecnicoId || null,
            tecnicoNombre: body.tecnicoNombre || null,
            nivelTecnico: parseInt(body.nivelTecnico) || 2,
            horasDedicadas: horas,
            tipo: body.tipo || 'remoto',
            plantasAfectadas: body.plantasAfectadas || null,
            descripcion: body.descripcion || null,
            costeHora,
            costeTotal,
            totalImputado: 0,
            pendienteImputar: horas,
          }
        })

        if (body.planificacionId && body.marcarEjecutada) {
          await prisma.actualizacionPlanificada.update({
            where: { id: body.planificacionId },
            data: { estado: 'ejecutada' }
          })
        }

        return NextResponse.json({ success: true, ejecucion: projectActualizacionEjecucion(ejec, canSeeCosts) }, { headers: actualizacionesPrivateHeaders })
      }

      case 'actualizarEjecucion': {
        const costeHora = body.costeHora !== undefined ? (body.costeHora ? parseFloat(body.costeHora) : null) : undefined
        const horas = body.horasDedicadas ? parseFloat(body.horasDedicadas) : undefined
        const costeTotal = costeHora !== undefined && horas ? horas * (costeHora || 0) : undefined

        // Recalcular pendienteImputar si cambian las horas
        let pendienteImputar = undefined
        if (horas !== undefined) {
          const ejActual = await prisma.actualizacionEjecucion.findUnique({ where: { id: body.ejecucionId } })
          if (ejActual) {
            pendienteImputar = horas - ejActual.totalImputado
          }
        }

        const ejec = await prisma.actualizacionEjecucion.update({
          where: { id: body.ejecucionId },
          data: {
            fecha: body.fecha ? new Date(body.fecha) : undefined,
            tecnicoId: body.tecnicoId !== undefined ? body.tecnicoId : undefined,
            tecnicoNombre: body.tecnicoNombre !== undefined ? body.tecnicoNombre : undefined,
            nivelTecnico: body.nivelTecnico !== undefined ? parseInt(body.nivelTecnico) : undefined,
            horasDedicadas: horas,
            tipo: body.tipo !== undefined ? body.tipo : undefined,
            plantasAfectadas: body.plantasAfectadas !== undefined ? body.plantasAfectadas : undefined,
            descripcion: body.descripcion !== undefined ? body.descripcion : undefined,
            costeHora,
            costeTotal: costeTotal !== undefined ? costeTotal : undefined,
            pendienteImputar,
          }
        })
        return NextResponse.json({ success: true, ejecucion: projectActualizacionEjecucion(ejec, canSeeCosts) }, { headers: actualizacionesPrivateHeaders })
      }

      // === IMPUTACIONES ===
      case 'imputarHoras': {
        const ejecucion = await prisma.actualizacionEjecucion.findUnique({
          where: { id: body.ejecucionId },
          include: { imputaciones: true }
        })
        if (!ejecucion) return NextResponse.json({ error: 'Ejecucion no encontrada' }, { status: 404 })

        const imputaciones = body.imputaciones as { contratoId: string; horas: number; notas?: string }[]
        const totalNuevo = imputaciones.reduce((s, i) => s + i.horas, 0)
        const totalExistente = ejecucion.imputaciones.reduce((s, i) => s + i.horas, 0)

        if (totalExistente + totalNuevo > ejecucion.horasDedicadas + 0.01) {
          return NextResponse.json({ error: `No puedes imputar mas de ${ejecucion.horasDedicadas}h (ya imputadas: ${totalExistente}h)` }, { status: 400 })
        }

        // Validar el lote completo antes de crear ninguna imputación o actualizar la ejecución.
        const destinos = await prisma.contratoDraxton.findMany({
          where: { id: { in: [...new Set(imputaciones.map(i => i.contratoId))] } },
          select: { id: true, modalidadContrato: true, horasContratadas: true },
        })
        const destinosPorId = new Map(destinos.map(c => [c.id, c]))
        if (imputaciones.some(i => {
          const contrato = destinosPorId.get(i.contratoId)
          return !contrato || contrato.modalidadContrato !== 'horas' || !(Number(contrato.horasContratadas) > 0)
        })) {
          return NextResponse.json({ error: 'Solo se pueden imputar horas a contratos de modalidad horas con horas contratadas.' }, { status: 400, headers: actualizacionesPrivateHeaders })
        }

        for (const imp of imputaciones) {
          await prisma.actualizacionImputacion.create({
            data: {
              ejecucionId: body.ejecucionId,
              contratoId: imp.contratoId,
              horas: imp.horas,
              notas: imp.notas || null,
            }
          })
        }

        const nuevoTotal = totalExistente + totalNuevo
        await prisma.actualizacionEjecucion.update({
          where: { id: body.ejecucionId },
          data: {
            totalImputado: nuevoTotal,
            pendienteImputar: ejecucion.horasDedicadas - nuevoTotal,
          }
        })

        return NextResponse.json({ success: true })
      }

      case 'eliminarImputacion': {
        const imp = await prisma.actualizacionImputacion.findUnique({ where: { id: body.imputacionId } })
        if (!imp) return NextResponse.json({ error: 'Imputacion no encontrada' }, { status: 404 })

        await prisma.actualizacionImputacion.delete({ where: { id: body.imputacionId } })

        const ejec = await prisma.actualizacionEjecucion.findUnique({
          where: { id: imp.ejecucionId },
          include: { imputaciones: true }
        })
        if (ejec) {
          const total = ejec.imputaciones.reduce((s, i) => s + i.horas, 0)
          await prisma.actualizacionEjecucion.update({
            where: { id: ejec.id },
            data: { totalImputado: total, pendienteImputar: ejec.horasDedicadas - total }
          })
        }

        return NextResponse.json({ success: true })
      }

      // === PREVIEW BALANCE (no guarda, solo calcula) ===
      case 'previewImputacion': {
        const ejecucion = await prisma.actualizacionEjecucion.findUnique({
          where: { id: body.ejecucionId },
          include: { imputaciones: true }
        })
        if (!ejecucion) return NextResponse.json({ error: 'Ejecucion no encontrada' }, { status: 404 })

        const contratoId = body.contratoId
        const horasAImputar = parseFloat(body.horas)

        // Obtener contrato
        const contrato = await prisma.contratoDraxton.findUnique({
          where: { id: contratoId },
          select: { id: true, titulo: true, modalidadContrato: true, horasContratadas: true }
        })
        if (!contrato) return NextResponse.json({ error: 'Contrato no encontrado' }, { status: 404 })
        if (contrato.modalidadContrato !== 'horas' || !(Number(contrato.horasContratadas) > 0)) {
          return NextResponse.json({ error: 'Solo se pueden imputar horas a contratos de modalidad horas con horas contratadas.' }, { status: 400, headers: actualizacionesPrivateHeaders })
        }

        // Horas ya imputadas a este contrato (de todas las ejecuciones)
        const imputacionesContrato = await prisma.actualizacionImputacion.findMany({
          where: { contratoId },
          select: { horas: true }
        })
        const horasYaImputadas = imputacionesContrato.reduce((s, i) => s + i.horas, 0)
        const horasContratadasNum = Number(contrato.horasContratadas) || 0

        return NextResponse.json({
          success: true,
          preview: {
            contrato: contrato.titulo,
            horasContratadas: horasContratadasNum,
            horasYaImputadas: Math.round(horasYaImputadas * 10) / 10,
            horasAImputar: horasAImputar,
            balanceActual: Math.round((horasContratadasNum - horasYaImputadas) * 10) / 10,
            balanceDespues: Math.round((horasContratadasNum - horasYaImputadas - horasAImputar) * 10) / 10,
          }
        })
      }

      // === TARIFAS DE CONVERSIÓN ===
      case 'addTarifaConversion': {
        // Cerrar tarifa anterior del mismo concepto
        const anterior = await prisma.actualizacionTarifaConversion.findFirst({
          where: { concepto: body.concepto, fechaHasta: null }
        })
        if (anterior) {
          const fechaDesde = new Date(body.fechaDesde)
          fechaDesde.setDate(fechaDesde.getDate() - 1)
          await prisma.actualizacionTarifaConversion.update({
            where: { id: anterior.id },
            data: { fechaHasta: fechaDesde }
          })
        }
        const tarifa = await prisma.actualizacionTarifaConversion.create({
          data: {
            concepto: body.concepto,
            factorConversion: parseFloat(body.factorConversion) || 1.0,
            costeHora: body.costeHora ? parseFloat(body.costeHora) : null,
            precioFacturacion: body.precioFacturacion ? parseFloat(body.precioFacturacion) : null,
            fechaDesde: new Date(body.fechaDesde),
            notas: body.notas || null,
          }
        })
        return NextResponse.json({ success: true, tarifa: projectActualizacionTarifa(tarifa, canSeeCosts) }, { headers: actualizacionesPrivateHeaders })
      }

      case 'updateTarifaConversion': {
        const updated = await prisma.actualizacionTarifaConversion.update({
          where: { id: body.tarifaId },
          data: {
            ...(body.costeHora !== undefined && { costeHora: body.costeHora ? parseFloat(body.costeHora) : null }),
            ...(body.precioFacturacion !== undefined && { precioFacturacion: body.precioFacturacion ? parseFloat(body.precioFacturacion) : null }),
            ...(body.factorConversion !== undefined && { factorConversion: parseFloat(body.factorConversion) || 1.0 }),
            ...(body.notas !== undefined && { notas: body.notas || null }),
          }
        })
        return NextResponse.json({ success: true, tarifa: projectActualizacionTarifa(updated, canSeeCosts) }, { headers: actualizacionesPrivateHeaders })
      }

      case 'deleteTarifaConversion': {
        await prisma.actualizacionTarifaConversion.delete({ where: { id: body.tarifaId } })
        return NextResponse.json({ success: true })
      }

      default:
        return NextResponse.json({ error: `Accion no reconocida: ${action}` }, { status: 400 })
    }
  } catch (error: any) {
    console.error('Error POST actualizaciones:', error)
    return NextResponse.json({ error: 'No se pudo completar la operación de Actualizaciones.' }, { status: 500, headers: actualizacionesPrivateHeaders })
  }
}

// DELETE
export async function DELETE(req: NextRequest) {
  try {
    const operational = await authorizeDraxtonOperationalRequest(prisma, req, 'escritura')
    if (operational) {
      if (operational.ok === false) return operational.response
      return draxtonOperationalErrorResponse(new DraxtonOperationalError(403))
    }
  } catch (error: unknown) {
    return draxtonOperationalErrorResponse(error)
  }
  try {
    const access = await requireMutationAccess(req)
    if ('response' in access) return access.response
    const { searchParams } = new URL(req.url)
    const type = searchParams.get('type')
    const id = searchParams.get('id')

    if (!type || !id) return NextResponse.json({ error: 'Faltan type e id' }, { status: 400, headers: actualizacionesPrivateHeaders })

    switch (type) {
      case 'planificacion':
        await prisma.actualizacionPlanificada.delete({ where: { id } })
        break
      case 'ejecucion':
        await prisma.actualizacionEjecucion.delete({ where: { id } })
        break
      default:
        return NextResponse.json({ error: `Tipo no reconocido: ${type}` }, { status: 400, headers: actualizacionesPrivateHeaders })
    }

    return NextResponse.json({ success: true }, { headers: actualizacionesPrivateHeaders })
  } catch (error: any) {
    console.error('Error DELETE actualizaciones:', error)
    return NextResponse.json({ error: 'No se pudo completar la operación de Actualizaciones.' }, { status: 500, headers: actualizacionesPrivateHeaders })
  }
}
