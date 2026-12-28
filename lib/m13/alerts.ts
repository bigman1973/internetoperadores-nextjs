import { detectAlerts, previousMonth } from './core';
import type { Alert, BilledService, Company, Service } from './types';
/** Reading every imported row is not proof that ISP supplied a whole month. Absence stays a review, not a finding. */
export function observedAlerts(companies: Company[], services: Service[], billed: BilledService[], month: string, source: { available: boolean; invalid: boolean }): Alert[] {
  if (!source.available) return [];
  const previous = previousMonth(month);
  return detectAlerts(companies, services, billed, month).flatMap(alert => {
    const rows = (companyId: number, period: string) => billed.filter(row => row.companyId === companyId && row.month === period && row.key.trim().toLowerCase() === alert.serviceKey.trim().toLowerCase());
    if (alert.type === 'QUANTITY' || alert.type === 'PRICE') {
      if (source.invalid) return [];
      return [{ ...alert, title: `${alert.type === 'QUANTITY' ? 'Revisar unidades importadas' : 'Revisar precio importado'}: ${alert.serviceKey}`, detail: `${alert.detail} Comparación de las líneas importadas; no acredita la totalidad de ISP.` }];
    }
    if (alert.type === 'NOT_BILLED') {
      const current = rows(alert.fromCompanyId, month);
      if (!source.invalid && current.length && current.every(row => row.netCents !== null) && current.reduce((sum, row) => sum + row.netCents!, 0) === 0) return [{ ...alert, title: `Importe facturado cero: ${alert.serviceKey}`, detail: 'Las líneas importadas de este servicio suman cero en el mes. Revisa abonos, cantidad y precio antes de concluir que no se factura.' }];
      return [{ ...alert, type: 'UNVERIFIED' as const, severity: 'warning' as const, title: `Revisar facturación: ${alert.serviceKey}`, detail: 'No se puede verificar la facturación completa con la información local. Revisa las líneas y la importación del mes; la falta de una línea importada no demuestra que ISP no haya facturado.', evidence: [`Servicio local: ${alert.serviceKey}`, `Mes revisado: ${month}`, 'Comparación de contratos locales y líneas importadas. No existe censo completo de ISP para este ámbito.'] }];
    }
    if (alert.type === 'TRANSFER') {
      const observed = !source.invalid && alert.toCompanyId !== null && rows(alert.fromCompanyId, previous).length > 0 && rows(alert.fromCompanyId, month).length > 0 && rows(alert.toCompanyId, previous).length > 0 && rows(alert.toCompanyId, month).length > 0;
      if (observed) {
        const observation = (companyId: number, period: string): string => {
          const items = [...new Map(rows(companyId, period).map(row => [row.id, row])).values()];
          const net = items.some(row => row.netCents === null) ? 'Sin datos' : `${items.reduce((sum, row) => sum + row.netCents!, 0)} céntimos`;
          return `Empresa ${companyId}, ${period}: ${items.length} líneas importadas; importe neto ${net}.`;
        };
        return [{ ...alert, detail: 'Cambios observados en las líneas importadas de ambas empresas, compatibles con un posible traslado. Los importes cero son de esas líneas y no acreditan ausencia de facturación en ISP. Estos cambios no prueban identidad del tenant.', evidence: [`Servicio local: ${alert.serviceKey}`, observation(alert.fromCompanyId, previous), observation(alert.fromCompanyId, month), observation(alert.toCompanyId!, previous), observation(alert.toCompanyId!, month)] }];
      }
      return [{ ...alert, type: 'UNVERIFIED' as const, severity: 'warning' as const, title: `Revisar cambio de empresa: ${alert.serviceKey}`, detail: 'Hay indicios locales de un posible cambio de empresa, pero la facturación está incompleta o no acredita la desaparición del servicio. Comprueba origen, destino, unidades y precio antes de dar el traslado por confirmado.', evidence: [`Servicio local: ${alert.serviceKey}`, `Meses comparados: ${previous} → ${month}`, `Empresas candidatas: ${alert.fromCompanyId} → ${alert.toCompanyId}`, 'Traslado no verificado por censo incompleto de facturación.'] }];
    }
    return [alert];
  });
}
