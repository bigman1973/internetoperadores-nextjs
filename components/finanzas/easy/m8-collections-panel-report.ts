import type { PanelReportData } from '@/components/admin/m11/PanelReports'
import type { Preview } from './PendingCollectionProposals'
import { cents, displayDate } from './easy-contract'

export const m8CollectionMethodLabels = { REFERENCIA: 'Número de factura literal', CLIENTE: 'Nombre completo del cliente', REMESA: 'Remesa documentada', CONFIRMING_DRAXTON: 'Confirming Draxton documentado' }
export const M8_COLLECTIONS_NOTICE = 'Estas propuestas no cambian el saldo ni marcan facturas pagadas. Abre el cobro en Conciliar para revisar su fuente y confirmar explícitamente. Sólo las propuestas altas revalidadas por el servidor pueden entrar en un bloque; las demás necesitan revisión individual.'
export const M8_COLLECTIONS_NO_CANDIDATE = 'No hay un movimiento disponible con referencia o cliente verificables. No se reutilizan movimientos ya asignados.'
export const M8_COLLECTIONS_REVIEW = 'No disponible para confirmación en bloque. Revisa identidad, ambigüedad y evidencia antes de confirmar.'
export const M8_COLLECTIONS_RESIDUAL = 'La tolerancia pequeña es sólo una pista: este residual no se absorbe como comisión ni redondeo y no permite cerrar la factura.'

/** Presentación de la lectura ya validada: no consulta, autoriza, empareja ni confirma. */
export function buildM8CollectionsPanelReport(data: Preview | null): PanelReportData | null {
  if (!data || data.lecturasTruncadas !== false || data.advertencias.length !== 0) return null
  const invoice = data.factura
  if (invoice.stale !== false || invoice.objetivoCentimos === null || !Number.isSafeInteger(invoice.objetivoCentimos)
    || invoice.objetivoCentimos < 0 || !Number.isSafeInteger(invoice.asignadoCentimos)
    || invoice.asignadoCentimos < 0 || invoice.asignadoCentimos > invoice.objetivoCentimos) return null
  if (data.propuestas.some(proposal => proposal.totalFacturasCentimos === null || proposal.residualCentimos === null
    || !Number.isSafeInteger(proposal.totalFacturasCentimos) || !Number.isSafeInteger(proposal.residualCentimos)
    || !Number.isSafeInteger(proposal.importeBancoCentimos) || proposal.importeBancoCentimos <= 0
    || proposal.diferencias.some(difference => !Number.isSafeInteger(difference.importeCentimos)))) return null

  return {
    title: 'Propuestas de cobro de la factura',
    kind: 'treasury',
    filters: [],
    allowClientVersion: false,
    sections: [{ title: 'Nada se confirma automáticamente.', text: [M8_COLLECTIONS_NOTICE], sensitivity: 'internal' },
      ...(!data.propuestas.length ? [{ title: 'Sin candidato', text: [M8_COLLECTIONS_NO_CANDIDATE], sensitivity: 'internal' as const }] : [])],
    tables: [{
      title: 'Factura',
      columns: [
        { key: 'numero', label: 'Factura', sensitivity: 'internal' },
        { key: 'cliente', label: 'Cliente', sensitivity: 'internal' },
        { key: 'emision', label: 'Emisión', sensitivity: 'internal' },
        { key: 'vencimiento', label: 'Vencimiento', sensitivity: 'internal' },
        { key: 'nominal', label: 'Nominal', sensitivity: 'internal' },
        { key: 'pendiente', label: 'Capacidad pendiente B4', sensitivity: 'internal' },
      ],
      rows: [{ numero: invoice.numero ?? 'sin número', cliente: invoice.cliente ?? 'Cliente no informado',
        emision: invoice.fecha ? displayDate(invoice.fecha) : 'No verificable',
        vencimiento: invoice.vencimiento ? displayDate(invoice.vencimiento) : 'No informado',
        nominal: cents(invoice.objetivoCentimos), pendiente: cents(invoice.objetivoCentimos - invoice.asignadoCentimos) }],
    }, {
      title: 'Movimientos propuestos para esta factura',
      columns: [
        { key: 'fechaBanco', label: 'Banco', sensitivity: 'internal' },
        { key: 'concepto', label: 'Concepto', sensitivity: 'internal' },
        { key: 'confianza', label: 'Confianza', sensitivity: 'internal' },
        { key: 'metodo', label: 'Método', sensitivity: 'internal' },
        { key: 'facturas', label: 'Facturas propuestas', sensitivity: 'internal' },
        { key: 'vencimiento', label: 'Vencimiento coincidente (sólo pista)', sensitivity: 'internal' },
        { key: 'importeBanco', label: 'Importe banco', sensitivity: 'internal' },
        { key: 'totalFacturas', label: 'Facturas propuestas · importe', sensitivity: 'internal' },
        { key: 'residual', label: 'Residual sin justificar', sensitivity: 'internal' },
        { key: 'diferencias', label: 'Diferencias explícitas', sensitivity: 'internal' },
        { key: 'revision', label: 'Revisión', sensitivity: 'internal' },
        { key: 'limiteResidual', label: 'Límite del residual', sensitivity: 'internal' },
      ],
      // Allowlist expresa: nunca propagar razones plegadas, IDs, versiones ni evidenciaId.
      rows: data.propuestas.map(proposal => ({
        fechaBanco: displayDate(proposal.fechaBanco), concepto: proposal.concepto || 'Sin concepto publicado',
        confianza: `Confianza ${proposal.confianza.toLocaleLowerCase('es-ES')}`, metodo: m8CollectionMethodLabels[proposal.metodo],
        facturas: `${proposal.facturaIds.length} factura(s)`,
        vencimiento: proposal.vencimientoCoincide ? 'Vencimiento coincidente (sólo pista)' : null,
        importeBanco: cents(proposal.importeBancoCentimos), totalFacturas: cents(proposal.totalFacturasCentimos), residual: cents(proposal.residualCentimos),
        diferencias: proposal.diferencias.length ? proposal.diferencias.map(difference => `${difference.motivo}: ${cents(difference.importeCentimos)}`).join(' · ') : null,
        revision: proposal.confianza !== 'ALTA' ? M8_COLLECTIONS_REVIEW : null,
        limiteResidual: proposal.residualCentimos !== 0 ? M8_COLLECTIONS_RESIDUAL : null,
      })),
    }],
  }
}
