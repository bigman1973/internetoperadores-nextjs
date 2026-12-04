import { NextResponse, NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
export const dynamic = 'force-dynamic';

function formatCurrency(n: number | null | undefined): string {
  if (!n && n !== 0) return '0,00€';
  return n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '€';
}

function formatDate(d: Date | string | null): string {
  if (!d) return '—';
  const date = new Date(d);
  return date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const tipo = searchParams.get('tipo') || 'interno';
    const baseUrl = new URL(req.url).origin;

    const contratos = await prisma.contratoDraxton.findMany({
      where: { estado: 'Activo' },
      orderBy: { createdAt: 'desc' },
      include: {
        contratosProveedor: { where: { estado: 'Activo' } },
      },
    });

    // Obtener TODO el personal (activo e inactivo) para calcular balance histórico del año
    const personalAsignadoRaw = await prisma.personalContratoDraxton.findMany({
      include: {
        empleado: {
          select: {
            id: true,
            nombreCompleto: true,
            categoria: true,
            costeHoraActual: true,
            nominas: {
              where: { anio: new Date().getFullYear() },
              orderBy: { mes: 'desc' },
              take: 6,
              select: {
                costeTotalEmpresa: true,
                gastosDesplazamiento: true,
              },
            },
          },
        },
      },
    });

    // Calcular costeMensualImputado para cada asignación (misma lógica que personal-contrato)
    const personalAsignado = personalAsignadoRaw.map(a => {
      const nominas = a.empleado.nominas || [];
      let costeMensualSinDesplaz = 0;

      if (nominas.length > 0) {
        const totalSinDesplaz = nominas.reduce((sum: number, n: any) => {
          const costeEmpresa = Number(n.costeTotalEmpresa) || 0;
          const desplazamiento = Number(n.gastosDesplazamiento) || 0;
          return sum + (costeEmpresa - desplazamiento);
        }, 0);
        costeMensualSinDesplaz = totalSinDesplaz / nominas.length;
      } else if (a.empleado.costeHoraActual) {
        costeMensualSinDesplaz = a.empleado.costeHoraActual * 143.33;
      }

      const costeMensualImputado = costeMensualSinDesplaz * ((a.porcentajeDedicacion || 0) / 100);

      return {
        ...a,
        costeMensualImputado,
        costeMensualTotal: costeMensualSinDesplaz,
      };
    });

    const proyectos = await prisma.proyectoContratoDraxton.findMany({
      where: { activo: true },
      include: {
        responsable: { select: { id: true, nombreCompleto: true } },
      },
      orderBy: [{ categoria: 'asc' }, { orden: 'asc' }],
    });

    const fecha = new Date().toLocaleDateString('es-ES', { year: 'numeric', month: 'long', day: 'numeric' });

    let totalMensual = 0;
    let totalCostes = 0;
    let totalMargen = 0;

    const contratosData = await Promise.all(contratos.map(async (c) => {
      const mensual = Number(c.importeMensual) || 0;
      const costeProveedores = c.contratosProveedor.reduce((s, p) => s + (Number(p.importeMensual) || 0), 0);
      const personalDelContrato = personalAsignado.filter(p => p.contratoDraxtonId === c.id);
      const hoy = new Date();
      const personalActivo = personalDelContrato.filter(p => p.activo && (!p.fechaFin || new Date(p.fechaFin) >= hoy));
      const costePersonal = personalActivo.reduce((s, p) => s + (Number(p.costeMensualImputado) || 0), 0);
      const costeTotal = costeProveedores + costePersonal;
      const margen = mensual - costeTotal;
      const margenPct = mensual > 0 ? ((margen / mensual) * 100).toFixed(1) : '0';

      let balanceHoras = null;
      let actualizacionesInfo = null;
      if (c.modalidadContrato === 'horas' && c.horasContratadas) {
        const nivelContratado = c.nivelContratado || 1;
        const HORAS_NETAS_MES = 128.67;
        const mesActual = new Date().getMonth() + 1;
        const anioActual = new Date().getFullYear();
        let saldoAcumulado = 0;
        
        // Calcular mes a mes desde enero hasta mes actual
        for (let m = 1; m <= mesActual; m++) {
          let horasEquivMes = 0;
          // Contar días laborables del mes
          let diasLab = 0;
          const diasEnMes = new Date(anioActual, m, 0).getDate();
          for (let d = 1; d <= diasEnMes; d++) {
            const day = new Date(anioActual, m - 1, d).getDay();
            if (day !== 0 && day !== 6) diasLab++;
          }
          
          for (const p of personalDelContrato) {
            const fechaInicioAsig = p.fechaInicio ? new Date(p.fechaInicio) : null;
            const fechaFinAsig = p.fechaFin ? new Date(p.fechaFin) : null;
            
            // Calcular días activos en este mes
            const primerDiaMes = new Date(anioActual, m - 1, 1);
            const ultimoDiaMes = new Date(anioActual, m, 0);
            let inicio = primerDiaMes;
            let fin = ultimoDiaMes;
            if (fechaInicioAsig && fechaInicioAsig > primerDiaMes) inicio = fechaInicioAsig;
            if (fechaFinAsig && fechaFinAsig < ultimoDiaMes) fin = fechaFinAsig;
            
            let diasActivos = 0;
            if (fin >= inicio) {
              const current = new Date(inicio);
              while (current <= fin) {
                const day = current.getDay();
                if (day !== 0 && day !== 6) diasActivos++;
                current.setDate(current.getDate() + 1);
              }
            }
            
            const proporcion = diasLab > 0 ? diasActivos / diasLab : 0;
            const horasBase = HORAS_NETAS_MES * ((p.porcentajeDedicacion || 0) / 100) * proporcion;
            const multiplicador = (p.nivelTecnico || 1) / nivelContratado;
            horasEquivMes += horasBase * multiplicador;
          }
          
          saldoAcumulado += (horasEquivMes - c.horasContratadas);
        }
        
        const horasConsumidas = c.horasContratadas * mesActual - saldoAcumulado; // horas que faltan por cubrir
        // saldoAcumulado ya es el balance real (positivo = a favor, negativo = debemos)
        // Obtener actualizaciones imputadas a este contrato
        const imputActualiz = await prisma.actualizacionImputacion.findMany({
          where: { contratoId: c.id },
          include: { ejecucion: { select: { fecha: true, horasDedicadas: true, tecnicoNombre: true } } }
        });
        const tarifaVig = await prisma.actualizacionTarifaConversion.findFirst({ where: { fechaHasta: null }, orderBy: { fechaDesde: 'desc' } });
        const factor = tarifaVig?.factorConversion || 1;
        const totalHorasActualiz = imputActualiz.reduce((s, i) => s + i.horas, 0);
        const totalHorasEquiv = totalHorasActualiz * factor;
        if (totalHorasActualiz > 0) {
          actualizacionesInfo = { totalHoras: totalHorasActualiz, totalHorasEquiv: Math.round(totalHorasEquiv * 10) / 10, factor };
        }
        balanceHoras = {
          contratadas: c.horasContratadas * mesActual, // total comprometidas hasta hoy
          consumidas: Math.round((c.horasContratadas * mesActual + saldoAcumulado) * 10) / 10, // horas equiv cubiertas
          balance: Math.round(saldoAcumulado * 10) / 10, // saldo real (+ = a favor, - = debemos)
          actualizaciones: actualizacionesInfo,
        };
      }

      totalMensual += mensual;
      totalCostes += costeTotal;
      totalMargen += margen;

      return { ...c, mensual, costeProveedores, costePersonal, costeTotal, margen, margenPct, personalDelContrato, personalActivo, balanceHoras };
    }));

    // Calcular personas sobreasignadas (>100% dedicación total)
    const dedicacionPorEmpleado: Record<string, { nombre: string; totalDedicacion: number; contratos: string[] }> = {};
    personalAsignado.forEach(p => {
      const empId = p.empleadoId;
      if (!dedicacionPorEmpleado[empId]) {
        dedicacionPorEmpleado[empId] = { nombre: p.empleado?.nombreCompleto || 'Sin nombre', totalDedicacion: 0, contratos: [] };
      }
      dedicacionPorEmpleado[empId].totalDedicacion += (p.porcentajeDedicacion || 0);
      const contrato = contratos.find(c => c.id === p.contratoDraxtonId);
      if (contrato) dedicacionPorEmpleado[empId].contratos.push(contrato.titulo);
    });
    const dedicacionEmpleados = Object.values(dedicacionPorEmpleado).sort((a, b) => b.totalDedicacion - a.totalDedicacion);

    const logoUrl = `${baseUrl}/images/logo-internetoperadores.png`;
    const html = tipo === 'interno'
      ? generarHTMLInterno(contratosData, totalMensual, totalCostes, totalMargen, fecha, logoUrl, dedicacionEmpleados, proyectos)
      : generarHTMLCliente(contratosData, fecha, logoUrl, proyectos);

    return new NextResponse(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

function estilosBase(): string {
  return `
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap');
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, sans-serif;
      font-size: 10px;
      line-height: 1.6;
      color: #1f2937;
      background: white;
    }
    @page {
      size: A4 portrait;
      margin: 0;
    }
    @media print {
      body { margin: 0; padding: 0; }
      .page { page-break-after: always; page-break-inside: avoid; }
      .page:last-child { page-break-after: auto; }
      .no-print { display: none !important; }
    }
    .page {
      width: 210mm;
      min-height: 297mm;
      margin: 0 auto;
      padding: 20mm 18mm 25mm 18mm;
      position: relative;
      background: white;
    }
    .page-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 14px;
      border-bottom: 2px solid #E87A2E;
      margin-bottom: 20px;
    }
    .page-header img {
      height: 36px;
      object-fit: contain;
    }
    .page-header-right {
      text-align: right;
      font-size: 9px;
      color: #6b7280;
    }
    .page-footer {
      position: absolute;
      bottom: 12mm;
      left: 18mm;
      right: 18mm;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 8px;
      color: #9ca3af;
      border-top: 1px solid #e5e7eb;
      padding-top: 8px;
    }
    h1 { font-size: 20px; font-weight: 800; color: #111827; margin-bottom: 4px; }
    h2 { font-size: 13px; font-weight: 700; color: #374151; margin: 18px 0 10px; padding-bottom: 6px; border-bottom: 1px solid #f3f4f6; }
    h3 { font-size: 11px; font-weight: 600; color: #1f2937; margin: 0; }
    .badge {
      display: inline-block;
      font-size: 8px;
      font-weight: 600;
      padding: 2px 8px;
      border-radius: 10px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    .badge-orange { background: #FFF3E8; color: #E87A2E; }
    .badge-red { background: #FEF2F2; color: #dc2626; }
    .badge-green { background: #F0FDF4; color: #16a34a; }
    .badge-gray { background: #f3f4f6; color: #6b7280; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 20px;
    }
    .kpi-box {
      padding: 14px;
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      text-align: center;
    }
    .kpi-label {
      font-size: 8px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #6b7280;
      margin-bottom: 4px;
    }
    .kpi-value {
      font-size: 20px;
      font-weight: 800;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9px;
      margin-bottom: 16px;
    }
    thead th {
      background: #1f2937;
      color: white;
      padding: 8px 10px;
      text-align: left;
      font-weight: 600;
      font-size: 8px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    tbody td {
      padding: 7px 10px;
      border-bottom: 1px solid #f3f4f6;
    }
    tbody tr:nth-child(even) { background: #fafafa; }
    tbody tr:last-child td { border-bottom: none; }
    .total-row {
      background: #f3f4f6 !important;
      font-weight: 700;
    }
    .total-row td { border-top: 2px solid #e5e7eb; }
    .contract-card {
      margin-bottom: 14px;
      padding: 14px;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      border-left: 4px solid #E87A2E;
    }
    .contract-meta {
      display: flex;
      gap: 14px;
      margin-top: 6px;
      font-size: 9px;
      color: #6b7280;
    }
    .sub-table {
      width: 100%;
      margin-top: 8px;
      border-collapse: collapse;
      font-size: 9px;
    }
    .sub-table th {
      background: #f9fafb;
      color: #374151;
      padding: 5px 8px;
      text-align: left;
      font-weight: 600;
      font-size: 8px;
      border-bottom: 1px solid #e5e7eb;
    }
    .sub-table td {
      padding: 4px 8px;
      border-bottom: 1px solid #f3f4f6;
    }
    .balance-box {
      margin-top: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      font-size: 9px;
      font-weight: 500;
    }
    .balance-positive { background: #f0fdfa; border: 1px solid #99f6e4; }
    .balance-negative { background: #fef2f2; border: 1px solid #fecaca; }
    .print-btn {
      position: fixed;
      top: 16px;
      right: 16px;
      padding: 10px 20px;
      background: #E87A2E;
      color: white;
      border: none;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      z-index: 1000;
      box-shadow: 0 4px 12px rgba(232,122,46,0.3);
    }
    .print-btn:hover { background: #d06a1f; }
  `;
}

function generarHTMLInterno(contratos: any[], totalMensual: number, totalCostes: number, totalMargen: number, fecha: string, logoUrl: string, dedicacionEmpleados: { nombre: string; totalDedicacion: number; contratos: string[] }[] = [], proyectos: any[] = []): string {
  const margenPctTotal = totalMensual > 0 ? ((totalMargen / totalMensual) * 100).toFixed(1) : '0';

  const filasContratos = contratos.map(c => `
    <tr>
      <td style="font-weight:500;">${c.titulo}</td>
      <td style="text-align:center;"><span class="badge badge-gray">${c.tipo || '—'}</span></td>
      <td style="text-align:right;font-weight:600;">${formatCurrency(c.mensual)}</td>
      <td style="text-align:right;color:#dc2626;">${formatCurrency(c.costeTotal)}</td>
      <td style="text-align:right;color:#16a34a;font-weight:600;">${formatCurrency(c.margen)}</td>
      <td style="text-align:center;font-weight:600;color:${Number(c.margenPct) >= 30 ? '#16a34a' : Number(c.margenPct) >= 15 ? '#d97706' : '#dc2626'};">${c.margenPct}%</td>
      <td style="text-align:center;font-weight:600;color:${c.balanceHoras ? (c.balanceHoras.balance >= 0 ? '#0d9488' : '#dc2626') : '#9ca3af'};">${c.balanceHoras ? `${c.balanceHoras.balance >= 0 ? '+' : ''}${c.balanceHoras.balance.toFixed(1)}h` : '—'}</td>
    </tr>
  `).join('');

  const detalleContratos = contratos.map(c => {
    const proveedoresHtml = c.contratosProveedor.length > 0 ? `
      <table class="sub-table">
        <thead><tr><th>Proveedor</th><th style="text-align:right;">Coste/mes</th></tr></thead>
        <tbody>
          ${c.contratosProveedor.map((p: any) => `
            <tr><td>${p.proveedor || '—'}</td><td style="text-align:right;color:#dc2626;font-weight:500;">${formatCurrency(p.importeMensual)}</td></tr>
          `).join('')}
        </tbody>
      </table>
    ` : '';

    const personalHtml = c.personalDelContrato.length > 0 ? `
      <table class="sub-table">
        <thead><tr><th>Recurso</th><th style="text-align:center;">Nivel</th><th style="text-align:center;">Dedicación</th><th style="text-align:right;">Coste imputado</th></tr></thead>
        <tbody>
          ${c.personalDelContrato.map((p: any) => `
            <tr><td>${p.empleado?.nombreCompleto || '—'}</td><td style="text-align:center;">N${p.nivelTecnico || 1}</td><td style="text-align:center;">${p.porcentajeDedicacion}%</td><td style="text-align:right;color:#dc2626;font-weight:500;">${formatCurrency(p.costeMensualImputado)}</td></tr>
          `).join('')}
        </tbody>
      </table>
    ` : '';

    const actualizHtml = c.balanceHoras?.actualizaciones ? `
      <div style="margin-top:6px;padding:8px 12px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:6px;font-size:11px;">
        <strong style="color:#4338ca;">Actualizaciones programadas imputadas:</strong> ${c.balanceHoras.actualizaciones.totalHoras}h reales x${c.balanceHoras.actualizaciones.factor} = <strong>${c.balanceHoras.actualizaciones.totalHorasEquiv}h equivalentes</strong>
      </div>
    ` : '';
    const balanceHtml = c.balanceHoras ? `
      <div class="balance-box ${c.balanceHoras.balance >= 0 ? 'balance-positive' : 'balance-negative'}">
        <strong>Balance de horas:</strong> ${c.balanceHoras.contratadas}h contratadas − ${c.balanceHoras.consumidas.toFixed(1)}h consumidas = 
        <span style="font-weight:800;color:${c.balanceHoras.balance >= 0 ? '#0d9488' : '#dc2626'};">${c.balanceHoras.balance >= 0 ? '+' : ''}${c.balanceHoras.balance.toFixed(1)}h</span>
        ${c.balanceHoras.actualizaciones ? `<br><span style="font-size:10px;color:#4338ca;">+ ${c.balanceHoras.actualizaciones.totalHorasEquiv}h de actualizaciones imputadas (${c.balanceHoras.actualizaciones.totalHoras}h reales x${c.balanceHoras.actualizaciones.factor})</span>` : ''}
      </div>
      ${actualizHtml}
    ` : '';

    return `
      <div class="contract-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3>${c.titulo}</h3>
          <div style="display:flex;gap:6px;align-items:center;">
            <span class="badge badge-orange">${c.tipo}</span>
            <span style="font-size:12px;font-weight:700;color:#16a34a;">${formatCurrency(c.margen)}/mes</span>
          </div>
        </div>
        <div class="contract-meta">
          <span>Inicio: ${formatDate(c.fechaInicio)}</span>
          <span>Fin: ${formatDate(c.fechaFin)}</span>
          <span>Facturación: ${formatCurrency(c.mensual)}/mes</span>
          ${c.modalidadContrato ? `<span>Modalidad: ${c.modalidadContrato === 'horas' ? 'Por Horas' : 'Por Recurso'}</span>` : ''}
          ${c.modalidadContrato === 'horas' && c.horasContratadas ? `<span>${c.horasContratadas}h/mes (N${c.nivelContratado || 1})</span>` : ''}
        </div>
        ${proveedoresHtml}
        ${personalHtml}
        ${balanceHtml}
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Informe Interno - Contratos Draxton</title>
  <style>${estilosBase()}</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">⬇ Imprimir / Guardar PDF</button>

  <!-- PÁGINA 1: Resumen ejecutivo -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME INTERNO</div>
        <div>${fecha}</div>
        <div style="color:#dc2626;font-weight:700;margin-top:4px;">⚠ CONFIDENCIAL</div>
      </div>
    </div>

    <h1>Informe de Rentabilidad</h1>
    <p style="font-size:11px;color:#6b7280;margin-bottom:20px;">Contratos activos con Draxton — Análisis de márgenes y recursos</p>

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Facturación mensual</div>
        <div class="kpi-value" style="color:#1f2937;">${formatCurrency(totalMensual)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Costes mensuales</div>
        <div class="kpi-value" style="color:#dc2626;">${formatCurrency(totalCostes)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Margen mensual</div>
        <div class="kpi-value" style="color:#16a34a;">${formatCurrency(totalMargen)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">% Rentabilidad</div>
        <div class="kpi-value" style="color:${Number(margenPctTotal) >= 30 ? '#16a34a' : '#d97706'};">${margenPctTotal}%</div>
      </div>
    </div>

    ${dedicacionEmpleados.length > 0 ? `
    <div style="background:${dedicacionEmpleados.some(e => e.totalDedicacion > 100) ? '#fef2f2' : '#f0fdf4'};border:1px solid ${dedicacionEmpleados.some(e => e.totalDedicacion > 100) ? '#fecaca' : '#bbf7d0'};border-radius:6px;padding:12px 14px;margin-bottom:16px;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
        <span style="font-size:14px;">${dedicacionEmpleados.some(e => e.totalDedicacion > 100) ? '⚠️' : '👥'}</span>
        <span style="font-size:10px;font-weight:700;color:${dedicacionEmpleados.some(e => e.totalDedicacion > 100) ? '#b91c1c' : '#166534'};text-transform:uppercase;">Dedicación de recursos (${dedicacionEmpleados.length})${dedicacionEmpleados.filter(e => e.totalDedicacion > 100).length > 0 ? ` · ${dedicacionEmpleados.filter(e => e.totalDedicacion > 100).length} sobreasignado${dedicacionEmpleados.filter(e => e.totalDedicacion > 100).length > 1 ? 's' : ''}` : ''}</span>
      </div>
      <table class="sub-table" style="margin:0;">
        <thead><tr><th>Recurso</th><th style="text-align:center;">Dedicación total</th><th>Contratos asignados</th></tr></thead>
        <tbody>
          ${dedicacionEmpleados.map(s => `
            <tr>
              <td style="font-weight:600;">${s.nombre}</td>
              <td style="text-align:center;font-weight:700;color:${s.totalDedicacion > 100 ? '#dc2626' : s.totalDedicacion === 100 ? '#16a34a' : '#2563eb'};">${s.totalDedicacion}%</td>
              <td style="font-size:9px;color:#6b7280;">${s.contratos.join(', ')}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>` : ''}

    <h2>Resumen de Contratos</h2>
    <table>
      <thead>
        <tr>
          <th>Contrato</th>
          <th style="text-align:center;">Tipo</th>
          <th style="text-align:right;">Facturación</th>
          <th style="text-align:right;">Coste</th>
          <th style="text-align:right;">Margen</th>
          <th style="text-align:center;">%</th>
          <th style="text-align:center;">Balance h.</th>
        </tr>
      </thead>
      <tbody>
        ${filasContratos}
        <tr class="total-row">
          <td>TOTAL</td>
          <td></td>
          <td style="text-align:right;">${formatCurrency(totalMensual)}</td>
          <td style="text-align:right;color:#dc2626;">${formatCurrency(totalCostes)}</td>
          <td style="text-align:right;color:#16a34a;">${formatCurrency(totalMargen)}</td>
          <td style="text-align:center;color:#16a34a;">${margenPctTotal}%</td>
          <td></td>
        </tr>
      </tbody>
    </table>

    <div class="page-footer">
      <span>Internet Operadores S.L. — Documento confidencial</span>
      <span>Página 1</span>
    </div>
  </div>

  <!-- PÁGINA 2+: Detalle por contrato -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME INTERNO</div>
        <div>${fecha}</div>
      </div>
    </div>

    <h2>Detalle por Contrato</h2>
    ${detalleContratos}

    <div class="page-footer">
      <span>Internet Operadores S.L. — Documento confidencial</span>
      <span>Página 2</span>
    </div>
  </div>

  ${proyectos.length > 0 ? `
  <!-- PÁGINA 3: Proyectos Internos -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME INTERNO</div>
        <div>${fecha}</div>
      </div>
    </div>

    <h2 style="border-bottom:2px solid #059669;">Proyectos Internos</h2>
    <p style="font-size:9px;color:#6b7280;margin-bottom:14px;">Proyectos, mejoras ejecutadas y propuestas de mejora futura vinculados a los contratos activos.</p>

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px;">
      <div class="kpi-box" style="border-left:3px solid #059669;">
        <div class="kpi-label">Proyectos activos</div>
        <div class="kpi-value" style="color:#059669;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'proyecto').length}</div>
      </div>
      <div class="kpi-box" style="border-left:3px solid #2563eb;">
        <div class="kpi-label">Mejoras ejecutadas</div>
        <div class="kpi-value" style="color:#2563eb;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'mejora_ejecutada').length}</div>
      </div>
      <div class="kpi-box" style="border-left:3px solid #d97706;">
        <div class="kpi-label">Propuestas futuras</div>
        <div class="kpi-value" style="color:#d97706;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'propuesta_futura').length}</div>
      </div>
    </div>

    ${['proyecto', 'mejora_ejecutada', 'propuesta_futura'].map(cat => {
      const items = proyectos.filter((p: any) => p.categoria === cat);
      if (items.length === 0) return '';
      const catLabel = cat === 'proyecto' ? '🚀 Proyectos en Curso' : cat === 'mejora_ejecutada' ? '✅ Mejoras Ejecutadas' : '💡 Propuestas Futuras';
      const catColor = cat === 'proyecto' ? '#059669' : cat === 'mejora_ejecutada' ? '#2563eb' : '#d97706';
      return `
        <h3 style="color:${catColor};margin:14px 0 8px;font-size:11px;">${catLabel} (${items.length})</h3>
        <table class="sub-table">
          <thead><tr><th>Proyecto</th><th style="text-align:center;">Estado</th><th style="text-align:center;">Prioridad</th><th>Responsable</th></tr></thead>
          <tbody>
            ${items.map((p: any) => `
              <tr>
                <td style="font-weight:500;">
                  ${p.titulo}
                  ${p.descripcion ? `<div style="font-size:8px;color:#6b7280;margin-top:2px;max-width:300px;">${p.descripcion.substring(0, 120)}${p.descripcion.length > 120 ? '...' : ''}</div>` : ''}
                  ${p.impacto ? `<div style="font-size:8px;color:#059669;margin-top:1px;font-style:italic;">→ ${p.impacto.substring(0, 100)}${p.impacto.length > 100 ? '...' : ''}</div>` : ''}
                </td>
                <td style="text-align:center;"><span class="badge ${p.estado === 'completado' ? 'badge-green' : p.estado === 'en_curso' ? 'badge-orange' : 'badge-gray'}">${p.estado === 'en_curso' ? 'En curso' : p.estado === 'completado' ? 'Completado' : p.estado === 'planificado' ? 'Planificado' : 'Pausado'}</span></td>
                <td style="text-align:center;"><span class="badge ${p.prioridad === 'alta' ? 'badge-red' : 'badge-gray'}">${p.prioridad}</span></td>
                <td style="font-size:9px;">${p.responsable?.nombreCompleto || '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }).join('')}

    <div class="page-footer">
      <span>Internet Operadores S.L. — Documento confidencial</span>
      <span>Página 3</span>
    </div>
  </div>` : ''}
</body>
</html>`;
}

function generarHTMLCliente(contratos: any[], fecha: string, logoUrl: string, proyectos: any[] = []): string {
  const totalMensual = contratos.reduce((s, c) => s + c.mensual, 0);
  const totalRecursos = contratos.reduce((s, c) => s + c.personalDelContrato.length, 0);

  const filasContratos = contratos.map(c => `
    <tr>
      <td style="font-weight:500;">${c.titulo}</td>
      <td style="text-align:center;"><span class="badge badge-orange">${c.tipo || '—'}</span></td>
      <td style="text-align:center;">${c.modalidadContrato === 'horas' ? 'Por Horas' : c.modalidadContrato === 'recurso' ? 'Por Recurso' : '—'}</td>
      <td style="text-align:center;">${c.personalDelContrato.length || '—'}</td>
      <td style="text-align:center;">${c.modalidadContrato === 'horas' && c.horasContratadas ? c.horasContratadas + 'h' : '—'}</td>
      <td style="text-align:right;font-weight:600;">${formatCurrency(c.mensual)}</td>
    </tr>
  `).join('');

  const detalleContratos = contratos.map(c => {
    const serviciosHtml = c.contratosProveedor.length > 0 ? `
      <table class="sub-table">
        <thead><tr><th>Servicio / Tecnología</th><th>Descripción</th></tr></thead>
        <tbody>
          ${c.contratosProveedor.map((p: any) => `
            <tr><td>${p.proveedor || '—'}</td><td>${p.titulo || p.descripcion || '—'}</td></tr>
          `).join('')}
        </tbody>
      </table>
    ` : '';

    const personalHtml = c.personalDelContrato.length > 0 ? `
      <table class="sub-table">
        <thead><tr><th>Recurso asignado</th><th style="text-align:center;">Nivel técnico</th><th style="text-align:center;">Dedicación</th><th>Rol / Función</th><th style="text-align:center;">Período</th></tr></thead>
        <tbody>
          ${c.personalDelContrato.map((p: any) => {
            const hoy = new Date();
            const estaActivo = p.activo && (!p.fechaFin || new Date(p.fechaFin) >= hoy);
            const periodo = estaActivo ? '<span style="color:#059669;font-weight:600;">Activo</span>' : `${formatDate(p.fechaInicio)} - ${formatDate(p.fechaFin)}`;
            const estilo = estaActivo ? '' : 'opacity:0.7;';
            return `<tr style="${estilo}"><td>${p.empleado?.nombreCompleto || '\u2014'}</td><td style="text-align:center;">Nivel ${p.nivelTecnico || 1}</td><td style="text-align:center;">${p.porcentajeDedicacion}%</td><td>${p.rol || '\u2014'}</td><td style="text-align:center;font-size:9px;">${periodo}</td></tr>`;
          }).join('')}
        </tbody>
      </table>
    ` : '';

    const actualizClienteHtml = c.balanceHoras?.actualizaciones && c.balanceHoras.actualizaciones.totalHoras > 0 ? `
      <div style="margin-top:6px;padding:8px 12px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:6px;font-size:11px;">
        <strong style="color:#4338ca;">Actualizaciones programadas imputadas:</strong> ${c.balanceHoras.actualizaciones.totalHoras}h reales x${c.balanceHoras.actualizaciones.factor} = <strong>${c.balanceHoras.actualizaciones.totalHorasEquiv}h equivalentes</strong>
        <br><span style="font-size:9px;color:#6366f1;">Tecnico N2 (x2) + Fuera de horario laboral (x2) = Factor x${c.balanceHoras.actualizaciones.factor}</span>
      </div>
    ` : `
      <div style="margin-top:6px;padding:8px 12px;background:#f5f3ff;border:1px solid #e9d5ff;border-radius:6px;font-size:10px;color:#7c3aed;">
        Horas de actualizaciones programadas imputadas: 0h
      </div>
    `;

    const horasHtml = c.balanceHoras ? `
      <div class="balance-box ${c.balanceHoras.balance >= 0 ? 'balance-positive' : 'balance-negative'}">
        <strong>Balance de horas:</strong> ${c.balanceHoras.contratadas}h contratadas \u2014 ${c.balanceHoras.consumidas.toFixed(1)}h consumidas = 
        <span style="font-weight:800;color:${c.balanceHoras.balance >= 0 ? '#0d9488' : '#dc2626'};">${c.balanceHoras.balance >= 0 ? '+' : ''}${c.balanceHoras.balance.toFixed(1)}h disponibles</span>
        \u2014 Nivel tecnico base: N${c.nivelContratado || 1}
        ${c.balanceHoras.actualizaciones ? `<br><span style="font-size:10px;color:#4338ca;">+ ${c.balanceHoras.actualizaciones.totalHorasEquiv}h de actualizaciones imputadas (${c.balanceHoras.actualizaciones.totalHoras}h reales x${c.balanceHoras.actualizaciones.factor})</span>` : ''}
      </div>
      ${actualizClienteHtml}
    ` : '';

    return `
      <div class="contract-card">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h3>${c.titulo}</h3>
          <span class="badge badge-orange">${c.tipo}</span>
        </div>
        <div class="contract-meta">
          <span>Inicio: ${formatDate(c.fechaInicio)}</span>
          <span>Fin: ${formatDate(c.fechaFin)}</span>
          <span>Importe: ${formatCurrency(c.mensual)}/mes</span>
          ${c.modalidadContrato ? `<span>Modalidad: ${c.modalidadContrato === 'horas' ? 'Por Horas' : 'Por Recurso'}</span>` : ''}
        </div>
        ${serviciosHtml}
        ${personalHtml}
        ${horasHtml}
      </div>
    `;
  }).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Informe de Servicios - Draxton</title>
  <style>${estilosBase()}</style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">⬇ Imprimir / Guardar PDF</button>

  <!-- PÁGINA 1: Resumen -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME DE SERVICIOS</div>
        <div>Cliente: <strong>Draxton</strong></div>
        <div>${fecha}</div>
      </div>
    </div>

    <h1>Servicios Contratados</h1>
    <p style="font-size:11px;color:#6b7280;margin-bottom:20px;">Resumen de servicios activos, recursos asignados y cobertura técnica</p>

    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
      <div class="kpi-box">
        <div class="kpi-label">Contratos activos</div>
        <div class="kpi-value" style="color:#1f2937;">${contratos.length}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Recursos asignados</div>
        <div class="kpi-value" style="color:#E87A2E;">${totalRecursos}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Inversión mensual</div>
        <div class="kpi-value" style="color:#1f2937;">${formatCurrency(totalMensual)}</div>
      </div>
    </div>

    <h2>Resumen de Servicios</h2>
    <table>
      <thead>
        <tr>
          <th>Servicio</th>
          <th style="text-align:center;">Tipo</th>
          <th style="text-align:center;">Modalidad</th>
          <th style="text-align:center;">Recursos</th>
          <th style="text-align:center;">Horas/mes</th>
          <th style="text-align:right;">Importe/mes</th>
        </tr>
      </thead>
      <tbody>
        ${filasContratos}
        <tr class="total-row">
          <td colspan="3">TOTAL</td>
          <td style="text-align:center;">${totalRecursos}</td>
          <td></td>
          <td style="text-align:right;">${formatCurrency(totalMensual)}</td>
        </tr>
      </tbody>
    </table>

    <div class="page-footer">
      <span>Internet Operadores S.L. — www.internetoperadores.com</span>
      <span>Página 1</span>
    </div>
  </div>

  <!-- PÁGINA 2+: Detalle -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME DE SERVICIOS</div>
        <div>Cliente: <strong>Draxton</strong></div>
        <div>${fecha}</div>
      </div>
    </div>

    <h2>Detalle de Servicios</h2>
    ${detalleContratos}

    <div style="margin-top:30px;padding:16px;background:#f9fafb;border-radius:8px;border:1px solid #e5e7eb;">
      <h3 style="margin-bottom:8px;">Contacto de soporte</h3>
      <div style="font-size:10px;color:#6b7280;line-height:1.8;">
        <div><strong>Email:</strong> soporte@internetoperadores.com</div>
        <div><strong>Teléfono:</strong> 900 730 034</div>
        <div><strong>Horario:</strong> L-V 8:00 - 18:00</div>
        <div><strong>Portal:</strong> www.internetoperadores.com</div>
      </div>
    </div>

    <div class="page-footer">
      <span>Internet Operadores S.L. — www.internetoperadores.com</span>
      <span>Página 2</span>
    </div>
  </div>

  ${proyectos.length > 0 ? `
  <!-- PÁGINA 3: Proyectos y Mejora Continua -->
  <div class="page">
    <div class="page-header">
      <img src="${logoUrl}" alt="Internet Operadores" />
      <div class="page-header-right">
        <div style="font-size:10px;font-weight:600;color:#1f2937;">INFORME DE SERVICIOS</div>
        <div>Cliente: <strong>Draxton</strong></div>
        <div>${fecha}</div>
      </div>
    </div>

    <h2 style="border-bottom:2px solid #059669;">Proyectos y Mejora Continua</h2>
    <p style="font-size:9px;color:#6b7280;margin-bottom:14px;">Resumen de proyectos activos, mejoras implementadas y propuestas de optimización en curso para los servicios contratados.</p>

    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px;">
      <div class="kpi-box" style="border-left:3px solid #059669;">
        <div class="kpi-label">Proyectos activos</div>
        <div class="kpi-value" style="color:#059669;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'proyecto').length}</div>
      </div>
      <div class="kpi-box" style="border-left:3px solid #2563eb;">
        <div class="kpi-label">Mejoras implementadas</div>
        <div class="kpi-value" style="color:#2563eb;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'mejora_ejecutada').length}</div>
      </div>
      <div class="kpi-box" style="border-left:3px solid #d97706;">
        <div class="kpi-label">Propuestas de mejora</div>
        <div class="kpi-value" style="color:#d97706;font-size:18px;">${proyectos.filter((p: any) => p.categoria === 'propuesta_futura').length}</div>
      </div>
    </div>

    ${['proyecto', 'mejora_ejecutada', 'propuesta_futura'].map(cat => {
      const items = proyectos.filter((p: any) => p.categoria === cat);
      if (items.length === 0) return '';
      const catLabel = cat === 'proyecto' ? '\ud83d\ude80 Proyectos en Curso' : cat === 'mejora_ejecutada' ? '\u2705 Mejoras Implementadas' : '\ud83d\udca1 Propuestas de Optimización';
      const catColor = cat === 'proyecto' ? '#059669' : cat === 'mejora_ejecutada' ? '#2563eb' : '#d97706';
      return `
        <h3 style="color:${catColor};margin:14px 0 8px;font-size:11px;">${catLabel} (${items.length})</h3>
        <table class="sub-table">
          <thead><tr><th>Proyecto</th><th style="text-align:center;">Estado</th><th style="text-align:center;">Prioridad</th></tr></thead>
          <tbody>
            ${items.map((p: any) => `
              <tr>
                <td style="font-weight:500;">
                  ${p.titulo}
                  ${p.descripcion ? `<div style="font-size:8px;color:#6b7280;margin-top:2px;max-width:350px;">${p.descripcion.substring(0, 150)}${p.descripcion.length > 150 ? '...' : ''}</div>` : ''}
                  ${p.impacto ? `<div style="font-size:8px;color:#059669;margin-top:1px;font-style:italic;">\u2192 ${p.impacto.substring(0, 120)}${p.impacto.length > 120 ? '...' : ''}</div>` : ''}
                </td>
                <td style="text-align:center;"><span class="badge ${p.estado === 'completado' ? 'badge-green' : p.estado === 'en_curso' ? 'badge-orange' : 'badge-gray'}">${p.estado === 'en_curso' ? 'En curso' : p.estado === 'completado' ? 'Completado' : p.estado === 'planificado' ? 'Planificado' : 'Pausado'}</span></td>
                <td style="text-align:center;"><span class="badge ${p.prioridad === 'alta' ? 'badge-red' : 'badge-gray'}">${p.prioridad}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }).join('')}

    <div class="page-footer">
      <span>Internet Operadores S.L. — www.internetoperadores.com</span>
      <span>Página 3</span>
    </div>
  </div>` : ''}
</body>
</html>`;
}
