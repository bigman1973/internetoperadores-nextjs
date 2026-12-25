import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'
import { buildHoursReport, createHoursReportPeriod, type BuildHoursReportInput } from '../lib/grandes-cuentas-informes/report-core'
import { renderHoursReportPdf } from '../lib/grandes-cuentas-informes/report-pdf'

// Explicit synthetic 2026 fixture. No session, production data, database connection or Graph.
test('PDF sintético anual2026 real: doce meses, cabecera cliente, guardia/actuación/pendientes y privacidad', async () => {
  const input: BuildHoursReportInput = {
    periodo: createHoursReportPeriod('2026-01', '2026-12'), generadoEn: new Date('2026-12-24T21:00:00.000Z'),
    contratos: [{ id: 'annual-contract', codigoContrato: 'ANUAL-SINTETICO', titulo: 'Servicio sintético anual', estado: 'Activo', modalidadContrato: 'horas', horasContratadas: 100, nivelContratado: 1, fechaInicio: '2026-01-01', fechaInicioServicio: null, fechaFin: '2026-12-31' }],
    asignaciones: [{ id: 'annual-assignment', contratoDraxtonId: 'annual-contract', porcentajeDedicacion: 100, nivelTecnico: 1, fechaInicio: '2026-01-01', fechaFin: '2026-12-31', activo: true, empleado: { nombreCompleto: 'Persona sintética anual', fechaBaja: null } }],
    actualizaciones: [{ id: 'annual-update', fecha: '2026-12-20', horasDedicadas: 2, nivelTecnico: 1, tipo: 'remoto', descripcion: 'PARCHE_ANUAL_VISIBLE. Margen ANUAL_SECRET_MARGIN. Sueldo ANUAL_SECRET_SALARY.', plantasAfectadas: 'Planta sintética' }],
    imputaciones: [{ id: 'annual-imputation', ejecucionId: 'annual-update', contratoId: 'annual-contract', horas: 2 }],
    conversiones: [{ concepto: 'n1_remoto', factorConversion: 1, fechaDesde: '2026-01-01', fechaHasta: null }],
    guardias: [{ id: 'annual-guard', fechaHora: '2026-01-02', duracionMinutos: 30, resumen: 'GUARDIA_ANUAL_VISIBLE', descripcion: 'Servicio restaurado.', estado: 'resuelta', planta: null }],
    actuaciones: [{ id: 'annual-action', fecha: '2026-06-15', minutos: 60, tipo: 'remoto', descripcion: 'ACTUACION_ANUAL_VISIBLE. Comisión ANUAL_SECRET_COMMISSION.', estado: 'pendiente', actualizacionId: null, incidenciaId: null }],
    planificaciones: [{ id: 'annual-plan', titulo: 'PENDIENTE_ANUAL_VISIBLE', descripcion: 'Comprobar copia.', estado: 'pendiente', fechaPropuesta: '2026-12-30' }], tareas: [],
  }
  const report = buildHoursReport(input)
  assert.equal(report.contratos[0].meses.length, 12)
  const bytes = await renderHoursReportPdf(report)
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  const pdf = await PDFDocument.load(bytes)
  assert.equal(pdf.getTitle(), 'Draxton · Informe de horas y actuaciones')
  assert.ok(pdf.getPageCount() > 1)
  const extracted = spawnSync('pdftotext', ['-layout', '-', '-'], { input: bytes, maxBuffer: 8 * 1024 * 1024 })
  assert.equal(extracted.status, 0, extracted.stderr.toString())
  const text = extracted.stdout.toString()
  for (const month of input.periodo.meses) assert.ok(text.includes(month), month)
  for (const visible of ['PARCHE_ANUAL_VISIBLE', 'GUARDIA_ANUAL_VISIBLE', 'ACTUACION_ANUAL_VISIBLE', 'PENDIENTE_ANUAL_VISIBLE']) assert.ok(text.includes(visible), visible)
  assert.doesNotMatch(text, /ANUAL_SECRET_MARGIN|ANUAL_SECRET_SALARY|ANUAL_SECRET_COMMISSION/)
  assert.match(text, /ESTIMADA/)
})
