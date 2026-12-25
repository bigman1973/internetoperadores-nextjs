import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import type { Prisma, PrismaClient } from '@prisma/client'
import { ReportsError } from '../lib/grandes-cuentas-informes/core'
import { buildHoursReport, createHoursReportPeriod, parseHoursReportQuery, sanitizeReportText, ESTIMATED_MONTHLY_HOURS, type BuildHoursReportInput } from '../lib/grandes-cuentas-informes/report-core'
import { renderHoursReportPdf } from '../lib/grandes-cuentas-informes/report-pdf'
import { readHoursReport, readPublicReportActions, assertCompleteReportSource, hoursReportContractSelect, hoursReportAssignmentSelect, hoursReportUpdateSelect, hoursReportImputationSelect, hoursReportConversionSelect, hoursReportGuardSelect } from '../lib/grandes-cuentas-informes/report-reader'

/** All names, IDs and hours below are EXPLICIT SYNTHETIC fixtures, never session or production data. */
function fixture(desde = '2026-01', hasta = desde): BuildHoursReportInput {
  return {
    periodo: createHoursReportPeriod(desde, hasta), generadoEn: new Date('2026-12-24T15:00:00.000Z'),
    contratos: [{ id: 'contract-fixture', codigoContrato: 'TEST-ONLY', titulo: 'Contrato sintético', estado: 'Activo', modalidadContrato: 'horas', horasContratadas: 100, nivelContratado: 1, fechaInicio: '2026-01-01', fechaInicioServicio: null, fechaFin: '2026-12-31' }],
    asignaciones: [{ id: 'assignment-fixture', contratoDraxtonId: 'contract-fixture', porcentajeDedicacion: 100, nivelTecnico: 2, fechaInicio: '2026-01-01', fechaFin: '2026-12-31', activo: true, empleado: { nombreCompleto: 'Persona sintética', fechaBaja: null } }],
    actualizaciones: [], imputaciones: [], conversiones: [{ concepto: 'n2_remoto', factorConversion: 2, fechaDesde: '2026-01-01', fechaHasta: null }],
    guardias: [], actuaciones: [], planificaciones: [], tareas: [],
  }
}
const rounded = (n: number) => Math.round(n * 100) / 100
function addUpdate(input: BuildHoursReportInput, id = 'update-fixture', fecha = '2026-01-20', horas = 4, imputadas = 3) {
  input.actualizaciones.push({ id, fecha, horasDedicadas: horas, nivelTecnico: 2, tipo: 'remoto', descripcion: 'Reinicio técnico sintético', plantasAfectadas: 'Planta sintética' })
  if (imputadas > 0) input.imputaciones.push({ id: `imp-${id}`, ejecucionId: id, contratoId: 'contract-fixture', horas: imputadas })
}

test('periodo estricto: formato, claves cerradas, duplicados, orden, límite 24 y cambio de año', () => {
  const period = parseHoursReportQuery(new URLSearchParams('desde=2025-12&hasta=2026-01'))
  assert.deepEqual(period.meses, ['2025-12', '2026-01'])
  assert.equal(period.inicio.toISOString(), '2025-12-01T00:00:00.000Z')
  assert.equal(period.finExclusivo.toISOString(), '2026-02-01T00:00:00.000Z')
  assert.equal(createHoursReportPeriod('2025-01', '2026-12').meses.length, 24)
  for (const query of ['desde=2026-1&hasta=2026-01', 'desde=2026-00&hasta=2026-01', 'desde=2026-13&hasta=2026-01', 'desde=2026-02&hasta=2026-01', 'desde=2024-01&hasta=2026-01', 'desde=2026-01&desde=2026-01&hasta=2026-01', 'desde=2026-01', 'desde=2026-01&hasta=2026-01&tarifa=1', 'desde=%202026-01&hasta=2026-01', 'desde=0000-01&hasta=0000-01']) assert.throws(() => parseHoursReportQuery(new URLSearchParams(query)), ReportsError)
})

test('cobertura estimada, equivalencia por nivel y saldo mensual: solo resta imputación explícita', () => {
  const input = fixture(); addUpdate(input)
  const result = buildHoursReport(input), month = result.contratos[0].meses[0]
  assert.equal(month.coberturaEstimada, ESTIMATED_MONTHLY_HOURS)
  assert.equal(month.coberturaEquivalenteEstimada, rounded(ESTIMATED_MONTHLY_HOURS * 2))
  assert.equal(month.actualizacionesImputadas, 3)
  assert.equal(month.actualizacionesEquivalentes, 6)
  assert.equal(month.saldoMes, rounded(ESTIMATED_MONTHLY_HOURS * 2 - 100 - 3 * 2))
  assert.equal(result.actualizaciones[0].horasEjecutadas, 4)
  assert.equal(result.actualizaciones[0].horasPendientesImputar, 1)
  assert.match(result.metodologia.join(' '), /ESTIMADA, no horas ejecutadas reales/)
})

test('conversiones históricas inclusivas por ejecución, no tarifa vigente económica', () => {
  const input = fixture('2026-06', '2026-07')
  input.conversiones = [{ concepto: 'n2_remoto', factorConversion: 2, fechaDesde: '2026-01-01', fechaHasta: '2026-06-30' }, { concepto: 'n2_remoto', factorConversion: 3, fechaDesde: '2026-07-01', fechaHasta: null }]
  addUpdate(input, 'u-june', '2026-06-30', 1, 1); addUpdate(input, 'u-july', '2026-07-01', 1, 1)
  const result = buildHoursReport(input)
  assert.deepEqual(result.actualizaciones.map(u => u.factorConversion), [2, 3])
  assert.deepEqual(result.contratos[0].meses.map(m => m.actualizacionesEquivalentes), [2, 3])
})

test('histórico inactivo y vigencia parcial: no cobra meses anteriores/posteriores; días L–V recortados', () => {
  const input = fixture('2026-01', '2026-02')
  input.contratos[0].estado = 'Finalizado'; input.contratos[0].fechaFin = '2026-01-15'
  input.asignaciones[0].activo = false; input.asignaciones[0].fechaFin = '2026-01-15'
  const result = buildHoursReport(input), [january, february] = result.contratos[0].meses
  assert.equal(january.diasLaborables, 22)
  assert.equal(january.asignaciones[0].diasActivos, 11)
  assert.equal(january.coberturaEstimada, rounded(ESTIMATED_MONTHLY_HOURS * 11 / 22))
  assert.equal(january.horasComprometidas, 100)
  assert.equal(february.vigente, false)
  assert.equal(february.horasComprometidas, null)
  assert.equal(result.resumen.comprometidas, 100)
})

test('inicio de servicio y baja de persona recortan cobertura sin asumir fin contractual', () => {
  const input = fixture()
  input.contratos[0].fechaInicioServicio = '2026-01-12'
  input.asignaciones[0].empleado.fechaBaja = '2026-01-15'
  const result = buildHoursReport(input)
  assert.equal(result.contratos[0].inicio, '2026-01-12')
  assert.equal(result.contratos[0].meses[0].asignaciones[0].diasActivos, 4)
  assert.equal(result.contratos[0].meses[0].coberturaEstimada, rounded(ESTIMATED_MONTHLY_HOURS * 4 / 22))
})

test('horas/nivel/fechas desconocidos no se convierten en cero o nivel 1', () => {
  for (const change of [(i: BuildHoursReportInput) => { i.contratos[0].horasContratadas = null }, (i: BuildHoursReportInput) => { i.contratos[0].nivelContratado = null }, (i: BuildHoursReportInput) => { i.contratos[0].fechaInicio = null }, (i: BuildHoursReportInput) => { i.asignaciones[0].nivelTecnico = null }, (i: BuildHoursReportInput) => { i.asignaciones[0].fechaInicio = null }, (i: BuildHoursReportInput) => { i.contratos[0].estado = 'Inactivo'; i.contratos[0].fechaFin = null }]) {
    const input = fixture(); change(input)
    const result = buildHoursReport(input)
    assert.equal(result.contratos[0].calculado, false)
    assert.equal(result.resumen.saldoPeriodo, null)
  }
  const resource = fixture(); resource.contratos[0].modalidadContrato = 'recurso'; resource.contratos[0].horasContratadas = null
  const result = buildHoursReport(resource)
  assert.equal(result.contratos[0].totales.comprometidas, null)
  assert.equal(result.resumen.contratosPorHoras, 0)
})

test('asignación inactiva sin fecha de fin no presume vigencia; sin actualizaciones no exige conversión', () => {
  const input = fixture()
  input.asignaciones[0].activo = false; input.asignaciones[0].fechaFin = null
  input.conversiones = []
  const result = buildHoursReport(input)
  assert.equal(result.contratos[0].meses[0].coberturaEstimada, null)
  assert.equal(result.resumen.saldoPeriodo, null)
  assert.ok(!result.advertencias.some(w => /Conversión histórica/.test(w)))
  const emptyConversions = fixture(); emptyConversions.conversiones = []
  assert.equal(buildHoursReport(emptyConversions).contratos[0].calculado, true)
})

test('conversión ausente o solapada: equivalentes/saldo no calculado; sin default 1', () => {
  for (const overlap of [false, true]) {
    const input = fixture(); addUpdate(input)
    input.conversiones = overlap ? [...input.conversiones, { concepto: 'n2_remoto', factorConversion: 3, fechaDesde: '2026-01-01', fechaHasta: null }] : []
    const result = buildHoursReport(input)
    assert.equal(result.actualizaciones[0].factorConversion, null)
    assert.equal(result.actualizaciones[0].horasEquivalentes, null)
    assert.equal(result.contratos[0].meses[0].saldoMes, null)
    assert.equal(result.resumen.saldoPeriodo, null)
    assert.ok(result.advertencias.some(w => /Conversión histórica/.test(w)))
  }
})

test('guardias y actuaciones no alteran saldo, actualización enlazada no se cuenta dos veces', () => {
  const input = fixture(); addUpdate(input)
  input.guardias = [{ id: 'guard-fixture', fechaHora: '2026-01-20', duracionMinutos: 120, resumen: 'Incidencia sintética', descripcion: 'Reinicio confirmado', estado: 'resuelta', planta: null }]
  input.actuaciones = [{ id: 'action-linked', fecha: '2026-01-20', minutos: 240, tipo: 'actualizacion', descripcion: 'Enlace sintético', estado: 'informativo', actualizacionId: 'update-fixture', incidenciaId: null }, { id: 'action-standalone', fecha: '2026-01-21', minutos: 60, tipo: 'remoto', descripcion: 'Actividad sintética', estado: 'pendiente', actualizacionId: null, incidenciaId: null }]
  const result = buildHoursReport(input)
  assert.equal(result.resumen.saldoPeriodo, rounded(ESTIMATED_MONTHLY_HOURS * 2 - 100 - 6))
  assert.equal(result.resumen.actualizacionesEjecutadas, 4)
  assert.equal(result.resumen.horasActuacionesNoDuplicadas, 1)
  assert.equal(result.actuaciones[0].contabilizadaEnActualizaciones, true)
  assert.equal(result.guardias[0].duracionMinutos, 120)
  assert.equal(result.pendientes[0].origen, 'Actuación')
})

test('duración no registrada y enlace no disponible no inventan horas de guardia/actuación', () => {
  const input = fixture()
  input.guardias.push({ id: 'g-null', fechaHora: '2026-01-20', duracionMinutos: null, resumen: 'Incidencia', descripcion: 'Duró toda la noche', estado: 'abierta', planta: null })
  input.actuaciones.push({ id: 'a-null', fecha: '2026-01-20', minutos: null, tipo: 'remoto', descripcion: 'Trabajo', estado: 'pendiente', actualizacionId: null, incidenciaId: null }, { id: 'a-unverified', fecha: '2026-01-21', minutos: 90, tipo: 'actualizacion', descripcion: 'Trabajo', estado: 'informativo', actualizacionId: 'unavailable-update', incidenciaId: null })
  const result = buildHoursReport(input)
  assert.equal(result.guardias[0].duracionMinutos, null)
  assert.equal(result.actuaciones[0].horas, null)
  assert.equal(result.resumen.horasActuacionesNoDuplicadas, null)
  assert.ok(result.advertencias.some(w => /actualización no disponible/.test(w)))
})

test('pendientes actuales: fecha del periodo o sin fecha; títulos depurados; no histórico inventado', () => {
  const input = fixture()
  input.planificaciones = [{ id: 'p-in', titulo: 'Actualización sintética', descripcion: 'Comisión privada 777 EUR. Aplicar parches.', estado: 'programada', fechaPropuesta: '2026-01-15' }, { id: 'p-undated', titulo: 'Revisión sintética', descripcion: null, estado: 'pendiente', fechaPropuesta: null }, { id: 'p-out', titulo: 'Fuera', descripcion: null, estado: 'pendiente', fechaPropuesta: '2026-02-01' }]
  input.tareas = [{ id: 'task-fixture', contratoId: 'contract-fixture', descripcion: 'Revisar servidor. Sueldo secreto 999.' }]
  const result = buildHoursReport(input)
  assert.equal(result.pendientes.length, 3)
  assert.equal(result.pendientes[0].fecha, '2026-01-15')
  assert.ok(result.pendientes.every(p => !/777|999|Comisión|Sueldo/.test(p.titulo)))
})

test('privacidad: frases sensibles eliminadas y DTO cerrado incluso con extras en fixtures', () => {
  const input = fixture(); addUpdate(input)
  const secret = 'Reinicio seguro. Coste interno COST_SENTINEL 3.5 EUR. Margen MARGIN_SENTINEL. Comisiones COMM_SENTINEL. Sueldo SALARY_SENTINEL. Descuento DISCOUNT_SENTINEL. Notas privadas PRIVATE_SENTINEL. Parches verificados.'
  input.actualizaciones[0].descripcion = secret
  Object.assign(input.actualizaciones[0], { costeHora: 777, costeTotal: 888, notas: 'SECRET_NOTES', ingresosFactura: 999 })
  Object.assign(input.contratos[0], { importeMensual: 222, facturasVinculadas: [{ total: 1234 }], notas: 'CONTRACT_PRIVATE' })
  input.guardias.push({ id: 'g-private', fechaHora: '2026-01-20', duracionMinutos: 15, resumen: 'Incidencia pública', descripcion: secret, estado: 'resuelta', planta: null })
  input.actuaciones.push({ id: 'a-private', fecha: '2026-01-20', minutos: 30, tipo: 'remoto', descripcion: secret, estado: 'informativo', actualizacionId: null, incidenciaId: null })
  const result = buildHoursReport(input), serialized = JSON.stringify(result)
  assert.equal(result.actualizaciones[0].descripcion, 'Reinicio seguro. Parches verificados')
  assert.match(result.guardias[0].resumen, /Incidencia pública/)
  assert.match(result.guardias[0].resumen, /Parches verificados/)
  for (const forbidden of ['COST_SENTINEL', 'MARGIN_SENTINEL', 'COMM_SENTINEL', 'SALARY_SENTINEL', 'DISCOUNT_SENTINEL', 'PRIVATE_SENTINEL', 'SECRET_NOTES', 'CONTRACT_PRIVATE', 'costeHora', 'costeTotal', 'importeMensual', 'ingresosFactura', 'facturasVinculadas']) assert.ok(!serialized.includes(forbidden), forbidden)
})

test('redacción determinista: HTML, entidades, Unicode y saltos; elimina frase completa sin sustitución', () => {
  const source = '<p>Reinicio confirmado.</p><p>Comisi&#243;n interna SECRETO.</p>Coste 3.5 EUR; Ｓｕｅｌｄｏ oculto\nParches aplicados.'
  assert.equal(sanitizeReportText(source), 'Reinicio confirmado. Parches aplicados')
  assert.equal(sanitizeReportText('Margen 20%. Descuento secreto.'), '')
  assert.equal(sanitizeReportText(sanitizeReportText(source)), sanitizeReportText(source))
})

test('entradas inconsistentes y fuentes ausentes fallan explícitamente', () => {
  const invalidDate = fixture(); addUpdate(invalidDate, 'date-bad', '2026-02-30')
  assert.throws(() => buildHoursReport(invalidDate), ReportsError)
  const tooManyHours = fixture(); addUpdate(tooManyHours, 'over', '2026-01-20', 1, 2)
  assert.throws(() => buildHoursReport(tooManyHours), ReportsError)
  const negative = fixture(); negative.asignaciones[0].porcentajeDedicacion = -1
  assert.throws(() => buildHoursReport(negative), ReportsError)
  const duplicate = fixture(); duplicate.contratos.push({ ...duplicate.contratos[0] })
  assert.throws(() => buildHoursReport(duplicate), ReportsError)
  const missing = fixture(); Object.assign(missing, { guardias: undefined })
  assert.throws(() => buildHoursReport(missing), ReportsError)
  assert.throws(() => assertCompleteReportSource([1, 2, 3], 2, 'fixture'), ReportsError)
})

test('selects de Prisma no incluyen importes, facturas, notas, salarios ni payloads completos', () => {
  const selects = JSON.stringify([hoursReportContractSelect, hoursReportAssignmentSelect, hoursReportUpdateSelect, hoursReportImputationSelect, hoursReportConversionSelect, hoursReportGuardSelect])
  for (const prohibited of ['importe', 'precio', 'coste', 'factura', 'notas', 'salario', 'nomina', 'observaciones', 'payload']) assert.ok(!selects.toLowerCase().includes(prohibited), prohibited)
})

function fakeDatabase(input: BuildHoursReportInput, options: { ready?: boolean; fail?: boolean } = {}) {
  const statements: string[] = [], selects: object[] = [], transactions: object[] = []
  const model = (rows: unknown[]) => ({ findMany: async (args: { select: object; take: number }) => { selects.push(args.select); assert.ok(args.take > 0); return rows } })
  const tx = {
    $executeRaw: async (sql: Prisma.Sql) => { statements.push(sql.sql); assert.equal(sql.sql, 'SET TRANSACTION READ ONLY'); return 0 },
    $queryRaw: async (sql: Prisma.Sql) => {
      statements.push(sql.sql)
      if (options.fail) throw new Error('driver credentials SECRET_DATABASE_ERROR')
      if (sql.sql.includes('to_regclass')) return [{ ok: options.ready !== false }]
      assert.ok(sql.sql.includes('jsonb_build_object'))
      assert.ok(!/SELECT\s+(?:\w+\.)?payload\b/i.test(sql.sql))
      assert.ok(!sql.sql.includes("kind = 'tarifa'"))
      return input.actuaciones.map(publicRow => ({ publicRow }))
    },
    contratoDraxton: model(input.contratos), personalContratoDraxton: model(input.asignaciones), actualizacionEjecucion: model(input.actualizaciones), actualizacionImputacion: model(input.imputaciones), actualizacionTarifaConversion: model(input.conversiones), guardiaConfig: model([{ id: 'config-fixture' }]), guardiaIncidencia: model(input.guardias), actualizacionPlanificada: model(input.planificaciones), personalContratoTarea: model(input.tareas.map(t => ({ id: t.id, descripcion: t.descripcion, personalContrato: { contratoDraxtonId: t.contratoId } }))),
  }
  type FakeTransaction = typeof tx
  const database = { $transaction: async (callback: (transaction: FakeTransaction) => Promise<unknown>, config: object) => { transactions.push(config); return callback(tx) } } as unknown as Pick<PrismaClient, '$transaction'>
  return { database, statements, transactions, selects }
}

test('lector usa snapshot RepeatableRead, READ ONLY primero y proyección SQL permitida', async () => {
  const input = fixture(); addUpdate(input)
  const fake = fakeDatabase(input)
  const result = await readHoursReport(fake.database, input.periodo, input.generadoEn)
  assert.equal(result.resumen.actualizacionesEjecutadas, 4)
  assert.equal(fake.statements[0], 'SET TRANSACTION READ ONLY')
  assert.equal((fake.transactions[0] as { isolationLevel: string }).isolationLevel, 'RepeatableRead')
  const eventSql = fake.statements.find(s => s.includes('jsonb_build_object'))!
  assert.match(eventSql, /DISTINCT ON \(entity_key\)/)
  assert.match(eventSql, /version DESC/)
  assert.match(eventSql, /LIMIT \? OFFSET \?/)
  for (const prohibited of ['rate', 'tarifa', 'sueld', 'privateCost', 'observaciones', 'pagadoNomina', 'amountCents']) assert.ok(!eventSql.includes(prohibited), prohibited)
})

test('lector: fuente custom ausente o error de DB no produce informe falso ni expone detalles', async () => {
  const input = fixture()
  await assert.rejects(readHoursReport(fakeDatabase(input, { ready: false }).database, input.periodo), (e: unknown) => e instanceof ReportsError && e.status === 409)
  await assert.rejects(readHoursReport(fakeDatabase(input, { fail: true }).database, input.periodo), (e: unknown) => e instanceof ReportsError && e.status === 503 && !e.message.includes('SECRET_DATABASE_ERROR'))
})

test('paginación de actuaciones take+1 sin doble conteo y rechazo si supera límite completo', async () => {
  const rows = Array.from({ length: 251 }, (_, i) => ({ publicRow: { id: `a-${i}`, fecha: '2026-01-20', minutos: 60, tipo: 'remoto', descripcion: 'Fixture explícita', estado: 'informativo', actualizacionId: null, incidenciaId: null } }))
  const offsets: number[] = []
  const tx = { $queryRaw: async (sql: Prisma.Sql) => { const offset = Number(sql.values.at(-1)); offsets.push(offset); return rows.slice(offset, offset + Number(sql.values.at(-2))) } } as unknown as Prisma.TransactionClient
  const result = await readPublicReportActions(tx)
  assert.equal(result.length, 251); assert.equal(new Set(result.map(a => a.id)).size, 251); assert.deepEqual(offsets, [0, 250])
  const endless = { $queryRaw: async () => Array.from({ length: 251 }, (_, i) => ({ publicRow: { ...rows[0].publicRow, id: `a-${i}` } })) } as unknown as Prisma.TransactionClient
  await assert.rejects(readPublicReportActions(endless), ReportsError)
})

test('PDF real, paginación efectiva, última actuación y privacidad en texto extraído', async () => {
  const input = fixture('2025-01', '2026-12'); addUpdate(input)
  input.contratos[0].fechaInicio = '2025-01-01'
  input.asignaciones[0].fechaInicio = '2025-01-01'
  input.actualizaciones[0].descripcion = 'Parches públicos. Sueldo PDF_SECRET_SALARY 999 EUR. Reinicio validado.'
  input.guardias.push({ id: 'guard-pdf', fechaHora: '2026-01-20', duracionMinutos: null, resumen: 'Incidencia pública PDF', descripcion: 'Coste PDF_SECRET_COST. Servicio restaurado.', estado: 'abierta', planta: 'Planta sintética' })
  input.actuaciones = Array.from({ length: 140 }, (_, i) => ({ id: `pdf-action-${i}`, fecha: '2026-01-21', minutos: 60, tipo: 'remoto', descripcion: `ACTUACION_SINTETICA_${i.toString().padStart(3, '0')}. Se verifica el servicio y se aplica la corrección documentada para esta fixture, sin datos reales.`, estado: 'informativo', actualizacionId: null, incidenciaId: null }))
  const buffer = await renderHoursReportPdf(buildHoursReport(input))
  if (process.env.M6_REPORT_PDF_PREVIEW) await writeFile(process.env.M6_REPORT_PDF_PREVIEW, buffer)
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-')
  const pdf = await PDFDocument.load(buffer)
  assert.ok(pdf.getPageCount() >= 10, `Paginas: ${pdf.getPageCount()}`)
  const extracted = spawnSync('pdftotext', ['-layout', '-', '-'], { input: buffer, maxBuffer: 8 * 1024 * 1024 })
  assert.equal(extracted.status, 0, extracted.stderr.toString())
  const content = extracted.stdout.toString()
  assert.match(content, /ACTUACION_SINTETICA_139/)
  assert.equal((content.match(/ACTUACION_SINTETICA_[0-9]{3}/g) || []).length, 140)
  for (const month of input.periodo.meses) assert.ok(content.includes(month), month)
  assert.match(content, /Cobertura/)
  assert.match(content, /Duración no registrada/)
  assert.ok(!content.includes('PDF_SECRET_SALARY'))
  assert.ok(!content.includes('PDF_SECRET_COST'))
  assert.match(content, /Servicio restaurado/)
  assert.match(content, new RegExp(`1\\s*/\\s*${pdf.getPageCount()}`))
  assert.match(content, new RegExp(`${pdf.getPageCount()}\\s*/\\s*${pdf.getPageCount()}`))
  assert.equal(pdf.getTitle(), 'Draxton · Informe de horas y actuaciones')
})

test('ruta PDF protege dos veces al mismo actor, usa PDF y no imprime HTML ni muta fuentes', async () => {
  const route = await readFile(new URL('../lib/grandes-cuentas-informes/hours-http.ts', import.meta.url), 'utf8')
  assert.equal((route.match(/await requireReportsRequest\(req\)/g) || []).length, 2)
  assert.match(route, /refreshed.id !== principal.id/)
  assert.match(route, /query.getAll\('formato'\).length !== 1/)
  assert.match(route, /query.get\('formato'\) !== 'horas'/)
  assert.match(route, /query.delete\('formato'\)/)
  assert.match(route, /application\/pdf/)
  assert.match(route, /Content-Disposition/)
  assert.ok(!/window\.print|text\/html|prisma\.[a-zA-Z]+\.(create|update|delete)\(/.test(route))
})
