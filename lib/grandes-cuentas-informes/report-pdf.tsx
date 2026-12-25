import React from 'react'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Document, Page, View, Text, Image, StyleSheet, renderToBuffer } from '@react-pdf/renderer'
import { MAX_REPORT_BYTES, ReportsError } from './core'
import { sanitizeReportText, type HoursReportDTO, type ContractReportDTO, type ContractMonthDTO } from './report-core'

const orange = '#ef7d00'
const styles = StyleSheet.create({
  page: { fontFamily: 'Helvetica', fontSize: 9, lineHeight: 1.4, paddingTop: 88, paddingBottom: 52, paddingHorizontal: 34, color: '#25313d' },
  header: { position: 'absolute', top: 24, left: 34, right: 34, height: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottom: `2 solid ${orange}`, paddingBottom: 8 },
  logo: { width: 142, height: 35, objectFit: 'contain' }, headerText: { fontSize: 8, color: '#56616e', textAlign: 'right', maxWidth: 260 },
  footer: { position: 'absolute', top: 795, left: 34, right: 34, height: 23, flexDirection: 'row', justifyContent: 'space-between', color: '#697583', fontSize: 8, borderTop: '1 solid #dce1e7', paddingTop: 7 },
  title: { fontSize: 21, fontFamily: 'Helvetica-Bold', color: '#182431', marginBottom: 8 }, subtitle: { fontSize: 12, color: orange, fontFamily: 'Helvetica-Bold', marginBottom: 12 },
  h2: { fontSize: 13, fontFamily: 'Helvetica-Bold', color: orange, marginTop: 16, marginBottom: 8 }, h3: { fontSize: 10, fontFamily: 'Helvetica-Bold', marginTop: 10, marginBottom: 5 },
  paragraph: { marginBottom: 7 }, note: { fontSize: 8, color: '#56616e', marginBottom: 6 },
  box: { backgroundColor: '#fff5ea', borderLeft: `3 solid ${orange}`, padding: 10, marginBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }, metric: { width: '50%', paddingVertical: 7, paddingRight: 12 }, metricLabel: { fontSize: 8, color: '#56616e' }, metricValue: { fontSize: 14, fontFamily: 'Helvetica-Bold' },
  tableHead: { flexDirection: 'row', backgroundColor: '#ef7d00', color: '#ffffff', fontFamily: 'Helvetica-Bold', fontSize: 8, paddingVertical: 7 },
  tableRow: { flexDirection: 'row', borderBottom: '1 solid #dce1e7', fontSize: 8, paddingVertical: 6 }, cell: { paddingHorizontal: 4 },
  entry: { flexShrink: 0, paddingLeft: 9, paddingBottom: 9, marginBottom: 8 }, entryLabel: { fontSize: 9, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
})
const fmt = (n: number | null): string => n === null ? 'No calculado' : n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const text = (s: string | null): string => sanitizeReportText(s) || 'Sin texto público disponible'
const chunk = <T,>(rows: T[], size: number): T[][] => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size))
const pageChunks = <T,>(rows: T[], size: number): T[][] => rows.length ? chunk(rows, size) : [[]]

function Chrome({ report, logo }: { report: HoursReportDTO; logo: string }) {
  return <>
    <View style={styles.header} fixed><Image src={logo} style={styles.logo} /><Text style={styles.headerText}>Draxton · Informe de horas y actuaciones{'\n'}{report.periodo.desde} a {report.periodo.hasta}</Text></View>
    <View style={styles.footer} fixed><Text>Internet Operadores · Cobertura estimada y registros de actividad</Text></View>
    <Text fixed style={{ position: 'absolute', top: 802, right: 34, width: 58, fontSize: 8, textAlign: 'right', color: '#697583' }} render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
  </>
}
function Metric({ label, value }: { label: string; value: string }) { return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text style={styles.metricValue}>{value}</Text></View> }
function Section({ children }: { children: React.ReactNode }) { return <Text style={styles.h2} minPresenceAhead={55}>{children}</Text> }
function MonthsTable({ rows }: { rows: ContractMonthDTO[] }) {
  const widths = ['13%', '14%', '15%', '15%', '15%', '14%', '14%']
  const headings = ['Mes', 'Compromiso h', 'Cobertura est. h', 'Equivalente est. h', 'Actualiz. equiv. h', 'Saldo mes h', 'Acumulado h']
  return <View>
    <View style={styles.tableHead} wrap={false}>{headings.map((title, i) => <Text key={title} style={[styles.cell, { width: widths[i] }]}>{title}</Text>)}</View>
    {rows.map(row => <View key={row.mes} style={styles.tableRow} wrap={false}>
      {[row.mes, row.vigente ? fmt(row.horasComprometidas) : 'No aplica', row.vigente ? fmt(row.coberturaEstimada) : 'No aplica', row.vigente ? fmt(row.coberturaEquivalenteEstimada) : 'No aplica', fmt(row.actualizacionesEquivalentes), row.vigente ? fmt(row.saldoMes) : 'No aplica', fmt(row.saldoAcumuladoPeriodo)].map((value, i) => <Text key={i} style={[styles.cell, { width: widths[i] }]}>{value}</Text>)}
    </View>)}
  </View>
}
function ContractSummary({ contract }: { contract: ContractReportDTO }) {
  return <>
    <Text style={styles.subtitle}>{text(contract.titulo)}</Text>
    <Text style={styles.paragraph}>Código: {contract.codigo || 'No registrado'} · Estado: {contract.estado} · Modalidad: {contract.modalidad || 'No registrada'}</Text>
    <Text style={styles.paragraph}>Vigencia registrada: {contract.inicio || 'Inicio no registrado'} a {contract.fin || 'Sin fin registrado'}. Horas mensuales: {fmt(contract.horasMensuales)}. Nivel: {contract.nivel === null ? 'No registrado' : `N${contract.nivel}`}.</Text>
    {!contract.calculado && <View style={styles.box}><Text>Balance no calculado: consultar las observaciones y los datos disponibles por mes.</Text></View>}
    {contract.observacionesPublicas.map((note, i) => <Text key={i} style={styles.note}>{note}</Text>)}
  </>
}

/** Renderer accepts ONLY the explicit public HoursReportDTO; no serialization of raw source objects. */
export function HoursReportDocument({ report, logo }: { report: HoursReportDTO; logo: string }) {
  return <Document title="Draxton · Informe de horas y actuaciones" author="Internet Operadores" subject="Cobertura estimada, horas y actividad registrada" language="es-ES">
    <Page size="A4" style={styles.page}><Chrome report={report} logo={logo} />
      <Text style={styles.title}>Informe de horas y actuaciones</Text><Text style={styles.subtitle}>Draxton · {report.periodo.desde} — {report.periodo.hasta}</Text>
      <Text style={styles.note}>Emisión: {report.generadoEn.slice(0, 10)} · Periodo mensual inclusivo · Fuentes de seguimiento registradas</Text>
      <View style={styles.box}><Text>La cobertura es ESTIMADA. No representa horas ejecutadas reales ni un registro de presencia. El saldo acumulado corresponde exclusivamente al periodo solicitado.</Text></View>
      <Section>Resumen del periodo</Section><View style={styles.grid}>
        <Metric label="Contratos por horas" value={String(report.resumen.contratosPorHoras)} /><Metric label="Horas comprometidas" value={fmt(report.resumen.comprometidas)} />
        <Metric label="Cobertura estimada h" value={fmt(report.resumen.coberturaEstimada)} /><Metric label="Cobertura equivalente estimada h" value={fmt(report.resumen.equivalentesEstimadas)} />
        <Metric label="Actualizaciones ejecutadas h" value={fmt(report.resumen.actualizacionesEjecutadas)} /><Metric label="Actualizaciones imputadas h (sin conversión)" value={fmt(report.resumen.actualizacionesImputadas)} />
        <Metric label="Saldo del periodo h" value={fmt(report.resumen.saldoPeriodo)} /><Metric label="Actuaciones no duplicadas h" value={fmt(report.resumen.horasActuacionesNoDuplicadas)} />
        <Metric label="Intervenciones de guardia / actuaciones" value={`${report.resumen.guardias} / ${report.resumen.actuaciones}`} /><Metric label="Elementos pendientes" value={String(report.resumen.pendientes)} />
      </View>
      {report.advertencias.length > 0 && <><Section>Observaciones de calidad</Section>{report.advertencias.map((w, i) => <Text key={i} style={styles.paragraph}>{w}</Text>)}</>}
      <Text style={styles.note}>Los totales no calculados no se sustituyen por cero. Una lista vacía indica ausencia verificada de registros en las fuentes consultadas, no una fuente omitida.</Text>
    </Page>
    <Page size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Metodología y alcance</Text>
      {report.metodologia.map((m, i) => <View key={i} style={styles.entry}><Text style={styles.entryLabel}>{i + 1}. Criterio de cálculo y lectura</Text><Text orphans={2} widows={2}>{m}</Text></View>)}
    </Page>
    {report.contratos.length === 0 && <Page size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Contratos</Text><Text>No hay contratos con vigencia registrada que coincidan con el periodo.</Text></Page>}
    {report.contratos.flatMap(contract => chunk(contract.meses, 12).map((months, index) => <Page key={`${contract.id}-${index}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} />
      <Text style={styles.title}>Detalle de contrato{index ? ' · continuación' : ''}</Text><ContractSummary contract={contract} />
      <Section>Balance mes a mes</Section><MonthsTable rows={months} />
      <Text style={styles.note}>Cobertura y equivalencia estimadas. Actualizaciones equivalentes = únicamente imputaciones registradas. Acumulado del periodo con inicio en cero. Fuera de vigencia: no aplica.</Text>
      {index === 0 && <><Section>Totales del contrato en el periodo</Section><View style={styles.grid}>
        <Metric label="Comprometidas h" value={fmt(contract.totales.comprometidas)} /><Metric label="Cobertura estimada h" value={fmt(contract.totales.coberturaEstimada)} />
        <Metric label="Cobertura equivalente estimada h" value={fmt(contract.totales.equivalentesEstimadas)} /><Metric label="Actualizaciones equivalentes imputadas h" value={fmt(contract.totales.actualizacionesEquivalentes)} />
        <Metric label="Saldo del periodo h" value={fmt(contract.totales.saldoPeriodo)} />
      </View></>}
    </Page>))}
    {report.contratos.flatMap(c => chunk(c.meses.flatMap(m => m.asignaciones.map(a => ({ mes: m.mes, dias: m.diasLaborables, asignacion: a }))), 6).map((entries, page) => <Page key={`${c.id}-coverage-${page}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} />
      <Text style={styles.title}>Detalle de cobertura estimada</Text><Text style={styles.subtitle}>{text(c.titulo)}</Text>
      {entries.map(({ mes, dias, asignacion: a }, index) => <View key={index} style={styles.entry}><Text style={styles.h3} minPresenceAhead={45}>{mes} · {dias} días L–V</Text>
        <Text style={styles.entryLabel}>{a.nombre || 'Nombre no disponible'}</Text><Text>Dedicación: {fmt(a.dedicacion)} % · Nivel: {a.nivel === null ? 'No registrado' : `N${a.nivel}`} · Días activos: {a.diasActivos === null ? 'No calculado' : a.diasActivos}</Text><Text>Horas estimadas: {fmt(a.horasEstimadas)} · Equivalentes estimadas: {fmt(a.horasEquivalentesEstimadas)}</Text>
      </View>)}
    </Page>))}
    {pageChunks(report.actualizaciones, 4).map((updates, page) => <Page key={`updates-${page}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Actualizaciones{page ? ' · continuación' : ''}</Text>
      <Text style={styles.paragraph}>Horas ejecutadas e imputaciones registradas. No se aplica ninguna conversión económica.</Text>
      {report.actualizaciones.length === 0 && <Text>No hay ejecuciones registradas en el periodo.</Text>}
      {updates.map(u => <View key={u.id} style={styles.entry}>
        <Text style={styles.entryLabel} minPresenceAhead={35}>{u.fecha} · {fmt(u.horasEjecutadas)} h ejecutadas</Text><Text orphans={2} widows={2}>{text(u.descripcion)}</Text>
        {u.plantas && <Text>Ámbito: {u.plantas}</Text>}<Text>Conversión histórica: {u.conceptoConversion} · Factor: {u.factorConversion === null ? 'No disponible' : fmt(u.factorConversion)} · Equivalentes: {fmt(u.horasEquivalentes)} h</Text>
        <Text>Pendientes de imputar: {fmt(u.horasPendientesImputar)} h</Text>
        {u.imputaciones.length === 0 ? <Text style={styles.note}>Sin imputación contractual registrada.</Text> : u.imputaciones.map((i, index) => <Text key={index} style={styles.note}>Contrato: {report.contratos.find(c => c.id === i.contratoId)?.codigo || report.contratos.find(c => c.id === i.contratoId)?.titulo || 'Contrato fuera del balance mostrado'} · {fmt(i.horas)} h · {fmt(i.horasEquivalentes)} h equivalentes</Text>)}
      </View>)}
    </Page>)}
    {pageChunks(report.guardias, 6).map((guards, page) => <Page key={`guards-${page}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Guardias{page ? ' · continuación' : ''}</Text>
      <View style={styles.box}><Text>Intervenciones registradas, separadas del balance contractual. Duración tomada exclusivamente de los minutos registrados; no se deduce de la descripción ni del horario.</Text></View>
      {report.guardias.length === 0 && <Text>No hay intervenciones registradas en el periodo.</Text>}
      {guards.map(g => <View key={g.id} style={styles.entry}><Text style={styles.entryLabel} minPresenceAhead={35}>{g.fecha} · {g.estado} · {g.duracionMinutos === null ? 'Duración no registrada' : `${g.duracionMinutos} min`}</Text><Text orphans={2} widows={2}>{text(g.resumen)}</Text>{g.planta && <Text style={styles.note}>Planta: {g.planta}</Text>}</View>)}
    </Page>)}
    {pageChunks(report.actuaciones, 6).map((actions, page) => <Page key={`actions-${page}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Actuaciones{page ? ' · continuación' : ''}</Text>
      <Text style={styles.paragraph}>Listado público separado del saldo. Las actuaciones enlazadas a actualizaciones no se agregan de nuevo al total de horas no duplicadas. Los desplazamientos y gastos no se consideran ejecución técnica.</Text>
      {report.actuaciones.length === 0 && <Text>No hay actuaciones registradas en el periodo.</Text>}
      {actions.map(a => <View key={a.id} style={styles.entry}><Text style={styles.entryLabel} minPresenceAhead={35}>{a.fecha} · {a.tipo} · {a.estado}</Text><Text orphans={2} widows={2}>{text(a.descripcion)}</Text><Text>Duración: {a.horas === null ? 'No registrada' : `${fmt(a.horas)} h`}</Text>{a.actualizacionId && <Text style={styles.note}>{a.contabilizadaEnActualizaciones ? 'Enlazada a una actualización del listado: no sumada de nuevo.' : 'Enlace no verificable dentro del periodo: excluida del total no duplicado.'}</Text>}</View>)}
    </Page>)}
    {pageChunks(report.pendientes, 8).map((pending, page) => <Page key={`pending-${page}`} size="A4" style={styles.page}><Chrome report={report} logo={logo} /><Text style={styles.title}>Pendientes{page ? ' · continuación' : ''}</Text><Text style={styles.paragraph}>Estado actual registrado. Incluye elementos del periodo y tareas o planificaciones sin fecha; no equivale a una fotografía histórica del cierre del periodo.</Text>
      {report.pendientes.length === 0 && <Text>No hay elementos pendientes registrados según este alcance.</Text>}
      {pending.map(p => <View key={`${p.origen}-${p.id}`} style={styles.entry}><Text style={styles.entryLabel} minPresenceAhead={35}>{p.origen} · {p.fecha || 'Sin fecha registrada'} · {p.estado}</Text><Text orphans={2} widows={2}>{text(p.titulo)}</Text></View>)}
    </Page>)}
  </Document>
}

/** Local logo and standard embedded PDF Helvetica: no remote assets or new dependency. */
export async function renderHoursReportPdf(report: HoursReportDTO): Promise<Buffer> {
  try {
    const logoBytes = await readFile(path.join(process.cwd(), 'public/images/logo-internetoperadores.png'))
    const logo = `data:image/png;base64,${logoBytes.toString('base64')}`
    const buffer = await renderToBuffer(<HoursReportDocument report={report} logo={logo} />)
    if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new ReportsError('No se pudo producir un PDF válido.', 500)
    if (buffer.length > MAX_REPORT_BYTES) throw new ReportsError('El informe supera 8 MB; reduce el periodo para descargarlo.', 413)
    return buffer
  } catch (error: unknown) {
    if (error instanceof ReportsError) throw error
    throw new ReportsError('No se pudo generar el PDF del informe.', 500)
  }
}
