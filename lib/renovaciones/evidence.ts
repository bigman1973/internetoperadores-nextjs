import { centimos, fechaValida, type EvidenciaFactura } from './core'
export function periodoExplicito(p: Record<string, unknown>): Pick<EvidenciaFactura, 'periodoInicio' | 'periodoFin' | 'periodoValidado'> {
  const inicio = fechaValida(p.periodStart ?? p.periodoInicio ?? p.fechaInicio), fin = fechaValida(p.periodEnd ?? p.periodoFin ?? p.fechaFin)
  return { periodoInicio: inicio, periodoFin: fin, periodoValidado: Boolean(inicio && fin && inicio <= fin && p.periodoValidado !== false && p.periodoConflictivo !== true && p.periodConflict !== true) }
}
const code = (p: Record<string, unknown>) => {
  const values = [p.contractCode, p.codigoContratoIsp, p.codigoContrato, p.contratoCodigo].filter(v => typeof v === 'string' || typeof v === 'number').map(String).filter(Boolean)
  return new Set(values).size === 1 && /^\d+$/.test(values[0]) ? values[0] : null
}
export function evidenciaManualFactura(row: Record<string, unknown>): { evidencias: EvidenciaFactura[]; detalleInvalido: boolean } {
  if (['ANULADA', 'RECHAZADA', 'BORRADOR', 'CANCELADA', 'PROFORMA'].includes(String(row.estado))) return { evidencias: [], detalleInvalido: false }
  const fecha = fechaValida(row.fecha), nif = typeof row.nif === 'string' ? row.nif : null
  if (!fecha || !nif || !row.lineas) return { evidencias: [], detalleInvalido: false }
  let raw: unknown = row.lineas
  try { if (typeof raw === 'string') raw = JSON.parse(raw) } catch { return { evidencias: [], detalleInvalido: true } }
  if (!Array.isArray(raw)) return { evidencias: [], detalleInvalido: true }
  const out: EvidenciaFactura[] = []
  for (const [i, line] of raw.entries()) {
    if (!line || typeof line !== 'object' || Array.isArray(line)) continue
    const p = line as Record<string, unknown>, contrato = code(p)
    if (!contrato) continue
    const periodo = periodoExplicito(p)
    out.push({ id: `emitida:${row.id}:${i}`, numero: String(row.numero ?? ''), contrato, clienteClave: null, nif, fecha,
      mesServicio: periodo.periodoInicio?.slice(0, 7) ?? fecha.slice(0, 7), importeCentimos: centimos(p.importeBase ?? p.importe ?? p.netAmount), origen: 'Línea de factura emitida del panel', ...periodo })
  }
  return { evidencias: out, detalleInvalido: false }
}
