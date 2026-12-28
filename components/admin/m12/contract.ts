import { z } from 'zod'
import type { M12Block, M12Header, M12Response } from '@/lib/m12/types'

const text = z.string()
const nullableText = text.nullable()
const nullableNumber = z.number().finite().nullable()
const event = z.object({ id: text, fecha: text, tipo: text, titulo: text, texto: nullableText, autor: nullableText, fuente: text })
const margin = z.object({ contrato: text, servicio: text, venta: nullableNumber, coste: nullableNumber, costeEstimado: nullableNumber, margen: nullableNumber, porcentaje: nullableNumber })
export const headerSchema = z.object({
  id: text, nombre: text, codigo: nullableText, nif: nullableText, activo: z.boolean(), empresaId: nullableText,
  clienteIds: z.array(z.number().int()), actualizado: nullableText,
  permissions: z.object({ clientes: z.boolean(), contactos: z.boolean(), crm: z.boolean(), finanzas: z.boolean(), margen: z.boolean(), exportar: z.boolean(), notas: z.boolean(), correos: z.boolean() }),
})
const schemas = {
  datos: z.object({ campos: z.array(z.tuple([text, nullableText])), contactos: z.array(z.object({ id: text, nombre: text, email: nullableText, telefono: nullableText, papel: nullableText })), completa: z.boolean().optional(), aviso: text.optional() }),
  contratos: z.object({ contratos: z.array(z.object({ id: text, codigo: text, servicio: text, estado: text, cantidad: nullableNumber, precioUnitario: nullableNumber, venta: nullableNumber, periodicidad: nullableText, alta: nullableText, fin: nullableText, fuente: text, actualizado: nullableText })), completa: z.boolean(), aviso: text.optional() }),
  facturas: z.object({ facturas: z.array(z.object({ id: text, numero: text, fecha: text, vencimiento: nullableText, total: z.number().finite(), pendiente: nullableNumber, estado: text, fuente: text })), deuda: z.object({ total: nullableNumber, completa: z.boolean(), criterio: text, tramos: z.array(z.object({ etiqueta: text, importe: z.number().finite() })) }), completa: z.boolean(), aviso: text.optional() }),
  margen: z.object({ mes: nullableText, servicios: z.array(margin), total: margin.nullable(), aviso: text.optional() }),
  renovaciones: z.object({ renovaciones: z.array(z.object({ contrato: text, servicio: text, fecha: text, tipo: text })), periodos: z.array(z.object({ mes: text, estado: z.literal('REVISAR'), descripcion: text })), completa: z.boolean().optional(), aviso: text }),
  actividad: z.object({ eventos: z.array(event), notas: z.array(event), actuaciones: z.array(event), completa: z.boolean(), aviso: text.optional() }),
  correos: z.object({ visible: z.boolean(), eventos: z.array(event), aviso: text.optional() }),
}

export const BLOCK_LABELS: Record<M12Block, string> = {
  datos: 'Datos y contactos', contratos: 'Contratos ISP Gestión', facturas: 'Facturas y saldo pendiente',
  margen: 'Margen por servicio', renovaciones: 'Renovaciones y periodos', actividad: 'Actividad y notas', correos: 'Correos de Outlook',
}
export const BLOCK_ORDER: M12Block[] = ['datos', 'contratos', 'facturas', 'margen', 'renovaciones', 'actividad', 'correos']

/** Sólo presentación: la API sigue siendo la autoridad de cada bloque. */
export function blockAllowed(header: M12Header, block: M12Block): boolean {
  const p = header.permissions
  switch (block) {
    case 'datos': return p.clientes || p.crm
    case 'contratos': case 'renovaciones': return p.clientes
    case 'facturas': return p.clientes && p.finanzas
    case 'margen': return p.clientes && p.margen
    case 'actividad': return p.crm
    case 'correos': return p.crm && p.contactos && p.correos
  }
}

export function parseHeader(value: unknown, id: string): M12Header {
  // Principal admite el envelope de la API o la cabecera directa del contrato.
  const envelope = value as { bloque?: unknown; datos?: unknown } | null
  const candidate = envelope?.bloque === 'principal' ? envelope.datos : value
  const header = headerSchema.parse(candidate) as M12Header
  if (header.id !== id) throw new Error('La cabecera no corresponde a este cliente.')
  return header
}

export function parseBlock<K extends M12Block>(block: K, value: unknown): M12Response<K> {
  const response = z.object({ bloque: z.literal(block), datos: schemas[block], actualizado: text }).parse(value)
  return response as M12Response<K>
}

/** Los eventos duplicados nunca eluden la puerta específica de notas/Outlook. */
export function filterInternalEvents(header: M12Header, data: M12Response<'actividad'>['datos']) {
  const noteIds = new Set(data.notas.map(event => event.id))
  const allowed = (entry: typeof data.eventos[number]) =>
    (header.permissions.notas || (!noteIds.has(entry.id) && !/nota|note/i.test(entry.tipo)))
    && (header.permissions.correos || !/outlook/i.test(entry.fuente))
  return {
    ...data,
    eventos: header.permissions.crm ? data.eventos.filter(allowed) : [],
    actuaciones: header.permissions.crm ? data.actuaciones.filter(allowed) : [],
    notas: header.permissions.notas ? data.notas.filter(allowed) : [],
  }
}
