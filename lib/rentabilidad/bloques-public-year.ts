import { imputacionesInScope } from './imputaciones';

/** Víctor 05/12: analytical estimate only. Never changes payroll, configuration or snapshots. */
export const PUBLIC_YEAR_PERSONAL_POLICY = '2026-12-05.public-personal-858760-50-50-v1';
export type PublicYearPersonal = { poolCents: string; ioTelecomCents: string; draxtonGroupCents: string; estimated: true; basis: string };
const amount = (value: unknown): number | null => value !== null && value !== undefined && value !== '' && typeof value !== 'boolean' && Number.isFinite(Number(value)) ? Number(value) : null;
const rawIncome = (row: any) => amount(Object.prototype.hasOwnProperty.call(row ?? {}, 'rawIncome') ? row.rawIncome : row?.income);
const code = (row: any) => String(row.contractCode ?? row.codigoContratoIsp ?? '');
const scope = { telecomIO: true, internetDraxton: true };

/** Same 50% revenue / 50% current-without-end-date contracts rule each month.
 * Missing historical start dates make this an explicit estimate, not a certified historical census.
 * Only public contract identities/dates/classification and product revenue enter this helper. */
export function projectEstimatedPublicPersonal(months: readonly any[], nativeContracts: readonly any[], classified: readonly any[]): Record<string, PublicYearPersonal> {
  const result: Record<string, PublicYearPersonal> = {};
  const classification = new Map(classified.map(c => [code(c), c]));
  for (const monthly of months) {
    const month = String(monthly.month ?? '');
    if (!/^2026-(0[1-9]|1[0-2])$/.test(month)) continue;
    const last = new Date(Date.UTC(2026, Number(month.slice(5)), 0)).toISOString().slice(0, 10);
    const contracts = { io: 0, draxton: 0 };
    const seen = new Set<string>();
    for (const native of nativeContracts) {
      const key = code(native), anchor = classification.get(key);
      const row = { ...native, product: anchor?.product ?? native.product ?? native.productoId,
        description: anchor?.description ?? native.description ?? native.descripcion,
        tariff: anchor?.tariff ?? native.tariff ?? native.tarifa };
      if (!key || seen.has(key) || !imputacionesInScope(row, scope)) continue;
      seen.add(key);
      // Same active census rule as native imputaciones: any supplied termination means historical, not current.
      const end = Object.prototype.hasOwnProperty.call(native, 'endDate') ? native.endDate : native.fechaBaja;
      if (end !== null || native.active === false || native.activo === false) continue;
      const start = String(native.startDate ?? native.fechaAlta ?? '').slice(0, 10);
      if (start && start > last) continue;
      contracts[row.product === 'Draxton telecomunicaciones' ? 'draxton' : 'io']++;
    }
    let ioIncome = 0, draxtonIncome = 0;
    for (const product of monthly.products ?? []) {
      const value = rawIncome(product);
      if (value === null) continue;
      // The aggregated Internet product has no detail. Explicit service/scope
      // descriptions must nevertheless pass the same restrictive scope rule.
      if (product.product === 'Draxton telecomunicaciones') {
        const hasDetail = ['description','descripcion','tariff','tarifa','ambito','scope'].some(k => product[k] != null && product[k] !== '');
        if (!hasDetail || imputacionesInScope(product, scope)) draxtonIncome += value;
      }
      else if (imputacionesInScope(product, scope)) ioIncome += value;
    }
    const ioCents = BigInt(Math.max(0, Math.round(ioIncome * 100)));
    const draxtonCents = BigInt(Math.max(0, Math.round(draxtonIncome * 100)));
    const totalRevenue = ioCents + draxtonCents, totalContracts = BigInt(contracts.io + contracts.draxton);
    // No arbitrary 50/50 BLOCK split or another month's revenue. If one axis is absent, withhold the split.
    if (totalRevenue === BigInt(0) || totalContracts === BigInt(0)) continue;
    const pool = BigInt(858760), denominator = BigInt(2) * totalRevenue * totalContracts;
    const numerator = pool * (draxtonCents * totalContracts + BigInt(contracts.draxton) * totalRevenue);
    const allocatedDraxton = (numerator + denominator / BigInt(2)) / denominator;
    result[month] = { poolCents: pool.toString(), ioTelecomCents: (pool - allocatedDraxton).toString(), draxtonGroupCents: allocatedDraxton.toString(), estimated: true,
      basis: `ESTIMADO · bolsa 8.587,60 €/mes autorizada por Víctor 05/12; 50 % facturación del ámbito y 50 % contratos vigentes sin baja. Base mensual IO ${Number(ioCents) / 100} € / Internet Draxton ${Number(draxtonCents) / 100} €; contratos ${contracts.io} / ${contracts.draxton}. Censo actual y fechas disponibles como referencia estimada, no plantilla ni cierre histórico.` };
  }
  return result;
}

/** Narrow review classification requested by Víctor, not documentary proof of a project or service period.
 * Full tuple must match: no fuzzy amount/name matching, no invoice update, no allocation to Atxondo. */
export function reviewedDraxtonOneOff(row: { isp_gestion_id?: unknown; number?: unknown; series?: unknown; date?: unknown; base?: unknown; total?: unknown; client_name?: unknown }) {
  if (Number(row.isp_gestion_id) !== 53494 || row.number !== 'DRAX26/71' || row.series !== 'DRAX'
    || String(row.date).slice(0, 10) !== '2026-08-15' || amount(row.base) !== 17600 || amount(row.total) !== 21296
    || row.client_name !== 'DRAXTON POWERTRAIN & CHASSIS, S.L.') return undefined;
  return { subgroup: 'Draxton no recurrente · detalle pendiente',
    note: 'Clasificación PROVISIONAL por revisión de Víctor 05/12: DRAX26/71 separada de las doce cuotas DRAX26/72–83 de agosto. Cabecera API archivada sin contrato; naturaleza y periodo del detalle pendientes. No se acredita proyecto, instalación, varios meses ni Atxondo. Ingreso visible en Instalaciones y proyectos, excluido del margen mientras su coste sea pendiente.' };
}
