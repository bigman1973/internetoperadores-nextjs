import type { M12Event, M12Header } from '@/lib/m12/types'
import type { CustomerReportBlocks } from './report-data'
import { blockAllowed } from './contract'

export function relatedCustomerEvents(header: M12Header, blocks: CustomerReportBlocks): M12Event[] {
  const events: M12Event[] = []
  if (blockAllowed(header, 'facturas') && blocks.facturas) {
    for (const invoice of blocks.facturas.datos.facturas) events.push({
      id: `factura:${invoice.id}`, fecha: invoice.fecha, tipo: 'FACTURA', titulo: `Factura ${invoice.numero} emitida`,
      texto: `Estado según la fuente: ${invoice.estado}.`, autor: null, fuente: invoice.fuente,
    })
  }
  if (blockAllowed(header, 'contratos') && blocks.contratos) {
    for (const contract of blocks.contratos.datos.contratos) {
      if (!contract.actualizado) continue
      events.push({ id: `contrato:${contract.id}`, fecha: contract.actualizado, tipo: 'CONTRATO', titulo: `Contrato ${contract.codigo} actualizado`, texto: `${contract.servicio} · ${contract.estado}`, autor: null, fuente: contract.fuente })
    }
  }
  return events
}

export function mergeCustomerTimeline(...groups: M12Event[][]): M12Event[] {
  return [...new Map(groups.flat().map(event => [event.id, event])).values()].sort((a, b) => b.fecha.localeCompare(a.fecha))
}
