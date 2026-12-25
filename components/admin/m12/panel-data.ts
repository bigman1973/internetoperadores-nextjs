import type { ClientReportData, InternalReportData } from './report-data'
import type { M12Event, M12Header } from '@/lib/m12/types'

export type ReportSensitivity = 'public' | 'internal' | 'payroll'
export type CustomerPanelReportData = {
  title: string
  kind: 'client-file'
  filters: string[]
  sections: { title: string; text: string[]; sensitivity?: ReportSensitivity }[]
  tables: { title: string; columns: { key: string; label: string; sensitivity?: ReportSensitivity }[]; rows: Record<string, string | number | null>[] }[]
  allowClientVersion?: true
}
const columns = (entries: [string, string][], sensitivity: ReportSensitivity = 'public') => entries.map(([key, label]) => ({ key, label, sensitivity }))
const eventLines = (events: M12Event[]) => [...events].sort((a, b) => b.fecha.localeCompare(a.fecha)).map(event => `${event.fecha} · ${event.tipo} · ${event.titulo}\n${event.texto ?? ''}\nAutor: ${event.autor ?? 'Sin dato'} · Fuente: ${event.fuente}`)

/** Todo lo público nace de la proyección cliente, nunca de la respuesta original. */
export function createPanelReport(header: M12Header, client: ClientReportData, internal: InternalReportData | null): CustomerPanelReportData {
  const data: CustomerPanelReportData = {
    title: `Ficha de cliente · ${header.nombre}`, kind: 'client-file', allowClientVersion: true,
    filters: [`Versión ${internal ? 'interna' : 'cliente'}`, `Actualización de cabecera: ${header.actualizado ?? 'Sin dato'}`],
    sections: [{ title: 'Identificación del cliente', sensitivity: 'public', text: [`Nombre: ${header.nombre}`, `Código: ${header.codigo ?? 'Sin dato'}`, `NIF: ${header.nif ?? 'Sin dato'}`, `Estado: ${header.activo ? 'Activo' : 'Inactivo'}`] }], tables: [],
  }
  if (client.datos) data.sections.push({ title: 'Datos del cliente', sensitivity: 'public', text: client.datos.campos.map(([name, value]) => `${name}: ${value ?? 'Sin dato'}`) })
  if (client.contratos) data.tables.push({ title: 'Contratos ISP Gestión', columns: columns([['codigo', 'Contrato'], ['servicio', 'Servicio'], ['estado', 'Estado'], ['cantidad', 'Cantidad'], ['precioUnitario', 'Precio unitario'], ['venta', 'Venta'], ['periodicidad', 'Periodicidad'], ['alta', 'Alta'], ['fin', 'Fin']]), rows: client.contratos.contratos.map(c => ({ ...c })) })
  if (client.facturas) {
    const invoices = client.facturas
    data.tables.push({ title: 'Facturas', columns: columns([['numero', 'Número'], ['fecha', 'Fecha'], ['vencimiento', 'Vencimiento'], ['total', 'Total'], ['pendiente', 'Pendiente'], ['estado', 'Estado']]), rows: invoices.facturas.map(f => ({ ...f })) })
    data.sections.push({ title: 'Saldo pendiente y antigüedad', sensitivity: 'public', text: [`Saldo pendiente según la fuente: ${invoices.deuda.total ?? 'Sin dato'}`, `Criterio: ${invoices.deuda.criterio}`, 'Un dato ausente no equivale a cero.'] })
    data.tables.push({ title: 'Antigüedad del saldo', columns: columns([['etiqueta', 'Tramo'], ['importe', 'Importe']]), rows: invoices.deuda.tramos.map(t => ({ ...t })) })
  }
  if (client.renovaciones) {
    data.tables.push({ title: 'Renovaciones', columns: columns([['contrato', 'Contrato'], ['servicio', 'Servicio'], ['fecha', 'Fecha'], ['tipo', 'Tipo']]), rows: client.renovaciones.renovaciones.map(r => ({ ...r })) })
    data.tables.push({ title: 'Periodos a revisar', columns: columns([['mes', 'Periodo'], ['estado', 'Estado']]), rows: client.renovaciones.periodos.map(p => ({ ...p })) })
    data.sections.push({ title: 'Criterio de revisión', sensitivity: 'public', text: ['Los periodos a revisar no acreditan impago ni interrupción del servicio.'] })
  }
  if (!internal) return data
  if (internal.datos) {
    data.sections.push({ title: 'Campos de la ficha (uso interno)', sensitivity: 'internal', text: internal.datos.campos.map(([name, value]) => `${name}: ${value ?? 'Sin dato'}`) })
    data.tables.push({ title: 'Contactos vinculados (uso interno)', columns: columns([['nombre', 'Nombre'], ['email', 'Email'], ['telefono', 'Teléfono'], ['papel', 'Papel']], 'internal'), rows: internal.datos.contactos.map(c => ({ nombre: c.nombre, email: c.email, telefono: c.telefono, papel: c.papel })) })
  }
  if (internal.contratos) data.tables.push({ title: 'Fuentes de los contratos (uso interno)', columns: columns([['codigo', 'Contrato'], ['fuente', 'Fuente'], ['actualizado', 'Actualizado']], 'internal'), rows: internal.contratos.contratos.map(c => ({ codigo: c.codigo, fuente: c.fuente, actualizado: c.actualizado })) })
  if (internal.facturas) data.tables.push({ title: 'Fuentes de facturación (uso interno)', columns: columns([['numero', 'Número'], ['fuente', 'Fuente']], 'internal'), rows: internal.facturas.facturas.map(f => ({ numero: f.numero, fuente: f.fuente })) })
  if (internal.margen) {
    data.sections.push({ title: 'Periodo de margen (uso interno)', sensitivity: 'internal', text: [internal.margen.mes ?? 'Sin dato', internal.margen.aviso ?? 'Coste registrado y estimado separados.'] })
    data.tables.push({ title: 'Margen por servicio (uso interno)', columns: columns([['contrato', 'Contrato'], ['servicio', 'Servicio'], ['venta', 'Venta'], ['coste', 'Coste registrado'], ['costeEstimado', 'Coste estimado'], ['margen', 'Margen'], ['porcentaje', 'Margen (%)']], 'internal'), rows: [...internal.margen.servicios, ...(internal.margen.total ? [internal.margen.total] : [])].map(m => ({ ...m })) })
  }
  if (internal.renovaciones) data.sections.push({ title: 'Detalle de periodos a revisar (uso interno)', sensitivity: 'internal', text: [internal.renovaciones.aviso, ...internal.renovaciones.periodos.map(p => `${p.mes} · ${p.estado} · ${p.descripcion}`)] })
  if (internal.actividad) {
    data.sections.push({ title: 'Actuaciones (uso interno)', sensitivity: 'internal', text: eventLines(internal.actividad.actuaciones) })
    data.sections.push({ title: 'Notas internas', sensitivity: 'internal', text: eventLines(internal.actividad.notas) })
    data.sections.push({ title: 'Cronología interna', sensitivity: 'internal', text: eventLines(internal.actividad.eventos) })
  }
  if (internal.correos?.visible) data.sections.push({ title: 'Outlook (solo lectura, uso interno)', sensitivity: 'internal', text: eventLines(internal.correos.eventos) })
  for (const [block, value] of Object.entries(internal)) {
    if (value?.aviso) data.sections.push({ title: `Aviso de fuente: ${block}`, sensitivity: 'internal', text: [value.aviso] })
  }
  return data
}
